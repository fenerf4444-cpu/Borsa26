import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Clock,
  Code2,
  Copy,
  Cpu,
  Database,
  History,
  Layers,
  Radar,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Target,
  TrendingUp,
} from 'lucide-react';
import {
  AiAnalysisReport,
  DerivativesData,
  MacroData,
  OrderBookDepthSnapshot,
  QuantAnalysisBundle,
  QuantDecisionEnum,
  QuantGateResult,
  QuantIndicatorMetric,
  QuantMarketType,
  QuantProfile,
  QuantRegime,
  QuantSubViewKey,
  QuantTimeframe,
  QuantWatchlistScanRow,
  SignalAssessment,
  Ticker24h,
  TrackedSignalRecord,
} from '../types/nexus';
import {
  fetchQuantProfileBundle,
  QUANT_PROFILE_TIMEFRAMES,
  QuantTfFetchResult,
} from '../services/marketData';
import {
  bundleToWatchlistScanRow,
  computeQuantReplayAtBar,
  evaluateQuantIntelligence,
  QUANT_ALGO_VERSION,
} from '../engine/quantIntelligenceEngine';
import { formatPrice } from '../utils/format';

interface QuantIntelligenceViewProps {
  symbol: string;
  watchlist: string[];
  allSymbols: string[];
  tickers: Map<string, Ticker24h>;
  orderBook: OrderBookDepthSnapshot | null;
  derivatives: DerivativesData | null;
  macro: MacroData | null;
  assessment: SignalAssessment | null;
  aiReports: AiAnalysisReport[];
  ledger: TrackedSignalRecord[];
  onSelectSymbol: (symbol: string) => void;
  onOpenCoinChart: (symbol: string) => void;
}

const SUB_TABS: { key: QuantSubViewKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'MARKET_DECISION', label: 'Market Decision', icon: Target },
  { key: 'TEMPORAL_ANALYSIS', label: 'Temporal Analysis', icon: Clock },
  { key: 'INDICATOR_INTELLIGENCE', label: 'Indicator Intelligence', icon: Activity },
  { key: 'BUY_SELL_ZONES', label: 'Buy/Sell Zones', icon: Layers },
  { key: 'MARKET_STRUCTURE', label: 'Market Structure', icon: TrendingUp },
  { key: 'HISTORICAL_REPLAY', label: 'Historical Replay', icon: History },
  { key: 'DECISION_EVIDENCE', label: 'Decision Evidence', icon: ShieldCheck },
  { key: 'PREDICTION_CALIBRATION', label: 'Prediction Calibration', icon: Scale },
  { key: 'DATA_HEALTH', label: 'Data Health', icon: Database },
];

const PROFILE_META: Record<QuantProfile, { label: string; desc: string }> = {
  scalp: { label: 'Scalp', desc: 'Trend 1h/30m · Setup 5m/3m · Tetik 1m' },
  intraday: { label: 'Intraday', desc: 'Trend 4h/2h/1h · Setup 30m/15m · Tetik 5m' },
  swing: { label: 'Swing', desc: 'Trend 1w/1d/12h · Setup 6h/4h · Tetik 2h/1h' },
};

const MARKET_META: Record<QuantMarketType, { label: string; note: string }> = {
  futures: { label: 'Vadeli (Futures)', note: 'SELL = Sanal short yönü · 8 bps RT fee baz' },
  spot: { label: 'Spot', note: 'SELL = Pozisyon azaltma / çıkış · 20 bps RT fee baz' },
  dex: { label: 'DEX', note: 'Havuz/holder/kontrat verisi yoksa zorunlu NO TRADE' },
};

function decisionBadgeStyle(decision: QuantDecisionEnum): string {
  switch (decision) {
    case 'STRONG BUY':
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40';
    case 'BUY':
      return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
    case 'STRONG SELL':
      return 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/40';
    case 'SELL':
      return 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30';
    case 'WAIT':
      return 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30';
    case 'NO TRADE':
      return 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-400/40';
  }
}

function regimeLabelTr(regime: QuantRegime): string {
  switch (regime) {
    case 'TREND_UP':
      return 'Yükseliş Trendi (TREND_UP)';
    case 'TREND_DOWN':
      return 'Düşüş Trendi (TREND_DOWN)';
    case 'RANGE':
      return 'Yatay Bant (RANGE)';
    case 'COMPRESSION':
      return 'Sıkışma (COMPRESSION)';
    case 'EXPANSION':
      return 'Genişleme (EXPANSION)';
    case 'UNCLEAR':
      return 'Belirsiz / Aşırı Volatilite (UNCLEAR)';
  }
}

function gateStatusBadge(status: QuantGateResult['status']): { cls: string; text: string } {
  switch (status) {
    case 'PASS':
      return { cls: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30', text: 'GEÇTİ' };
    case 'FAIL':
      return { cls: 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/30', text: 'KALDI' };
    case 'NOT_EVALUATED':
      return { cls: 'text-slate-500 dark:text-slate-400 bg-slate-500/10 border-slate-500/25', text: 'TETİK YOK' };
    case 'UNKNOWN':
      return { cls: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/30', text: 'UNKNOWN' };
  }
}

export const QuantIntelligenceView: React.FC<QuantIntelligenceViewProps> = ({
  symbol,
  watchlist,
  allSymbols,
  tickers,
  orderBook,
  derivatives,
  macro,
  assessment,
  aiReports,
  ledger,
  onSelectSymbol,
  onOpenCoinChart,
}) => {
  const [profile, setProfile] = useState<QuantProfile>('intraday');
  const [marketType, setMarketType] = useState<QuantMarketType>('futures');
  const [subTab, setSubTab] = useState<QuantSubViewKey>('MARKET_DECISION');
  const [frames, setFrames] = useState<Partial<Record<QuantTimeframe, QuantTfFetchResult>>>({});
  const [refVenue, setRefVenue] = useState<{ close: number | null; exchange: string | null }>({
    close: null,
    exchange: null,
  });
  const [loading, setLoading] = useState(false);
  const [fetchErr, setFetchErr] = useState<string | null>(null);
  const [symbolQuery, setSymbolQuery] = useState('');
  const [showSymbolDropdown, setShowSymbolDropdown] = useState(false);
  const [indFamilyFilter, setIndFamilyFilter] = useState<'ALL' | QuantIndicatorMetric['family']>('ALL');
  const [indSearch, setIndSearch] = useState('');
  const [replayOffset, setReplayOffset] = useState<number>(20);
  const [scanRows, setScanRows] = useState<QuantWatchlistScanRow[]>([]);
  const [scanningWatchlist, setScanningWatchlist] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  const loadTokenRef = useRef(0);

  const loadSymbolData = useCallback(async () => {
    const token = ++loadTokenRef.current;
    setLoading(true);
    setFetchErr(null);
    try {
      const res = await fetchQuantProfileBundle(symbol, profile, marketType);
      if (token !== loadTokenRef.current) return;
      setFrames(res.frames);
      setRefVenue({ close: res.referenceClose, exchange: res.referenceExchange });
    } catch (e) {
      if (token !== loadTokenRef.current) return;
      setFetchErr(e instanceof Error ? e.message : 'Veri akışı yüklenemedi');
    } finally {
      if (token === loadTokenRef.current) setLoading(false);
    }
  }, [symbol, profile, marketType]);

  useEffect(() => {
    void loadSymbolData();
  }, [loadSymbolData]);

  const bundle: QuantAnalysisBundle | null = useMemo(() => {
    if (Object.keys(frames).length === 0 && marketType !== 'dex') return null;
    return evaluateQuantIntelligence({
      symbol,
      profile,
      marketType,
      frames,
      referenceClose: refVenue.close,
      referenceExchange: refVenue.exchange,
      orderBook,
      derivatives,
      macro,
      assessment,
      aiReports,
      ledger,
      ticker24h: tickers.get(symbol) ?? null,
      decisionTimeMs: Date.now(),
      isReplay: false,
    });
  }, [
    symbol,
    profile,
    marketType,
    frames,
    refVenue,
    orderBook,
    derivatives,
    macro,
    assessment,
    aiReports,
    ledger,
    tickers,
  ]);

  const setupTf = QUANT_PROFILE_TIMEFRAMES[profile].setup[0];
  const setupClosedCandles = useMemo(() => {
    return (frames[setupTf]?.candles ?? []).filter((c) => c.isClosed);
  }, [frames, setupTf]);

  const replayPoint = useMemo(() => {
    if (subTab !== 'HISTORICAL_REPLAY' || setupClosedCandles.length < 85 || !bundle) return null;
    const maxIdx = setupClosedCandles.length - 2;
    const targetIdx = Math.max(70, maxIdx - replayOffset);
    return computeQuantReplayAtBar({
      symbol,
      profile,
      marketType,
      frames,
      barIndex: targetIdx,
      calibration: bundle.calibration,
    });
  }, [subTab, setupClosedCandles.length, replayOffset, symbol, profile, marketType, frames, bundle]);

  const runWatchlistScan = useCallback(async () => {
    const targets = Array.from(new Set([symbol, ...watchlist.slice(0, 12)])).slice(0, 12);
    setScanningWatchlist(true);
    try {
      const results = await Promise.all(
        targets.map(async (sym) => {
          const data = await fetchQuantProfileBundle(sym, profile, marketType);
          const evaluated = evaluateQuantIntelligence({
            symbol: sym,
            profile,
            marketType,
            frames: data.frames,
            referenceClose: data.referenceClose,
            referenceExchange: data.referenceExchange,
            orderBook: sym === symbol ? orderBook : null,
            derivatives: sym === symbol ? derivatives : null,
            macro,
            assessment: sym === symbol ? assessment : null,
            aiReports,
            ledger,
            ticker24h: tickers.get(sym) ?? null,
            decisionTimeMs: Date.now(),
            isReplay: false,
          });
          const lastPrice =
            tickers.get(sym)?.lastPrice ??
            data.frames[QUANT_PROFILE_TIMEFRAMES[profile].setup[0]]?.candles.slice(-1)[0]?.close ??
            0;
          return bundleToWatchlistScanRow(evaluated, lastPrice);
        })
      );

      results.sort((a, b) => {
        const expA = a.validatedExpectancyR ?? -99;
        const expB = b.validatedExpectancyR ?? -99;
        if (expB !== expA) return expB - expA;
        return Math.abs(b.score ?? 0) - Math.abs(a.score ?? 0);
      });
      setScanRows(results);
    } finally {
      setScanningWatchlist(false);
    }
  }, [symbol, watchlist, profile, marketType, orderBook, derivatives, macro, assessment, aiReports, ledger, tickers]);

  const filteredSymbols = useMemo(() => {
    const q = symbolQuery.trim().toUpperCase();
    const base = allSymbols.length > 0 ? allSymbols : watchlist;
    if (!q) return base.slice(0, 18);
    return base.filter((s) => s.includes(q)).slice(0, 18);
  }, [symbolQuery, allSymbols, watchlist]);

  const filteredIndicators = useMemo(() => {
    if (!bundle) return [];
    const q = indSearch.trim().toLowerCase();
    return bundle.indicators.filter((ind) => {
      if (indFamilyFilter !== 'ALL' && ind.family !== indFamilyFilter) return false;
      if (!q) return true;
      return (
        ind.name.toLowerCase().includes(q) ||
        ind.signalState.toLowerCase().includes(q) ||
        ind.formulaNote.toLowerCase().includes(q)
      );
    });
  }, [bundle, indFamilyFilter, indSearch]);

  const correlationClusterWarnings = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const row of scanRows) {
      if (row.decision === 'BUY' || row.decision === 'STRONG BUY' || row.decision === 'SELL' || row.decision === 'STRONG SELL') {
        const arr = groups.get(row.correlationGroup) ?? [];
        arr.push(row.symbol);
        groups.set(row.correlationGroup, arr);
      }
    }
    return Array.from(groups.entries()).filter(([, syms]) => syms.length >= 2);
  }, [scanRows]);

  const handleCopyJson = async () => {
    if (!bundle) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(bundle.schema, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const s = bundle?.schema ?? null;

  return (
    <div className="w-full space-y-4">
      {/* Top Control Bar: WATCH MODE Header + Symbol + Profile + Market Type */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-lg border border-sky-500/30 bg-sky-500/10 flex items-center justify-center shrink-0">
              <Cpu className="w-4 h-4 text-sky-500" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
                  QUANT INTELLIGENCE
                </h1>
                <span className="text-[10.5px] font-mono font-semibold px-2 py-0.5 rounded border border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400">
                  WATCH MODE · Salt Okunur (Emir / İmza Yok)
                </span>
                <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                  v{QUANT_ALGO_VERSION}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Deterministik, yalnızca kapanmış mum bazlı karar motoru · {PROFILE_META[profile].desc} · {MARKET_META[marketType].note}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Symbol Selector */}
            <div className="relative">
              <div className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16]">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={symbolQuery || symbol}
                  onFocus={() => setShowSymbolDropdown(true)}
                  onChange={(e) => {
                    setSymbolQuery(e.target.value.toUpperCase());
                    setShowSymbolDropdown(true);
                  }}
                  onBlur={() => setTimeout(() => setShowSymbolDropdown(false), 180)}
                  placeholder="Coin ara..."
                  className="w-28 bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none"
                />
              </div>
              {showSymbolDropdown && (
                <div className="absolute right-0 mt-1 w-48 max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] shadow-lg z-30 p-1">
                  {filteredSymbols.map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onMouseDown={() => {
                        setSymbolQuery('');
                        setShowSymbolDropdown(false);
                        onSelectSymbol(sym);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded text-xs font-mono flex items-center justify-between cursor-pointer ${
                        sym === symbol
                          ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400 font-bold'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{sym}</span>
                      {tickers.get(sym)?.lastPrice && (
                        <span className="text-[10px] text-slate-500 tabular-nums">
                          ${formatPrice(tickers.get(sym)!.lastPrice)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Profile Selector */}
            <div className="flex items-center bg-slate-100 dark:bg-[#090d16] p-1 rounded-lg">
              {(['scalp', 'intraday', 'swing'] as QuantProfile[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setProfile(p)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    profile === p
                      ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {PROFILE_META[p].label}
                </button>
              ))}
            </div>

            {/* Market Type Selector */}
            <div className="flex items-center bg-slate-100 dark:bg-[#090d16] p-1 rounded-lg">
              {(['futures', 'spot', 'dex'] as QuantMarketType[]).map((mt) => (
                <button
                  key={mt}
                  type="button"
                  onClick={() => setMarketType(mt)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold uppercase whitespace-nowrap shrink-0 cursor-pointer ${
                    marketType === mt
                      ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {mt}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void loadSymbolData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-500 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Yenile</span>
            </button>
          </div>
        </div>

        {/* 9 Sub-View Navigation */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 border-t border-slate-200 dark:border-slate-800 pt-2.5">
          {SUB_TABS.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setSubTab(t.key)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/30'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {fetchErr && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-500 font-medium">
          DATA UNAVAILABLE: {fetchErr}
        </div>
      )}

      {!bundle && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          {loading
            ? `${symbol} için ${profile.toUpperCase()} profili gerçek çoklu zaman dilimi verileri indiriliyor...`
            : 'Veri bekleniyor.'}
        </div>
      )}

      {/* =================================================================== */}
      {/* 1. MARKET DECISION                                                  */}
      {/* =================================================================== */}
      {bundle && s && subTab === 'MARKET_DECISION' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-[1.45fr_1fr] gap-4 items-start">
            {/* Large Primary Decision Card */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3.5">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenCoinChart(s.symbol)}
                      className="text-lg font-extrabold font-mono text-slate-900 dark:text-white hover:text-sky-500 cursor-pointer"
                    >
                      {s.symbol}
                    </button>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-[#090d16] text-slate-600 dark:text-slate-300 uppercase">
                      {s.exchange} · {s.market_type} · {s.profile}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Durum: <strong>{s.state}</strong>
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Rejim: <strong className="text-slate-700 dark:text-slate-200">{regimeLabelTr(s.regime)}</strong> ·{' '}
                    Setup: <strong className="text-slate-700 dark:text-slate-200">{s.setup ?? 'TETİK YOK'}</strong> ·{' '}
                    Hesaplama: {bundle.computeDurationMs} ms
                  </div>
                </div>

                <div className="text-right space-y-1">
                  <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-sm font-extrabold font-mono ${decisionBadgeStyle(s.decision)}`}>
                    <span>{s.decision}</span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Skor: <strong className="text-slate-900 dark:text-white">{s.score !== null ? `${s.score}/100` : 'NULL'}</strong>
                    {' · '}
                    {s.validated_probability !== null
                      ? `Kalibre Olasılık: %${(s.validated_probability * 100).toFixed(1)}`
                      : 'Kalibre Olasılık: NULL (Skor ≠ Olasılık)'}
                  </div>
                </div>
              </div>

              {/* Provisional open candle notice */}
              {bundle.isProvisionalPresent && bundle.provisionalNote && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-mono text-amber-700 dark:text-amber-300">
                  {bundle.provisionalNote}
                </div>
              )}

              {/* Risk Plan Row: Entry Zone, Stop, Targets, Net R:R, Expiry */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-2.5">
                  <div className="text-[10px] font-mono text-slate-500 uppercase">Giriş Aralığı</div>
                  <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {s.entry_zone ? `$${formatPrice(s.entry_zone[0])} – $${formatPrice(s.entry_zone[1])}` : 'NULL'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-2.5">
                  <div className="text-[10px] font-mono text-slate-500 uppercase">İptal (Stop)</div>
                  <div className="font-mono font-bold tabular-nums text-rose-500 mt-0.5">
                    {s.stop !== null ? `$${formatPrice(s.stop)}` : 'NULL'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-2.5">
                  <div className="text-[10px] font-mono text-slate-500 uppercase">Hedefler (TP1/TP2)</div>
                  <div className="font-mono font-bold tabular-nums text-emerald-500 mt-0.5">
                    {s.targets && s.targets.length > 0
                      ? s.targets.map((t) => `$${formatPrice(t)}`).join(' / ')
                      : 'NULL'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-2.5">
                  <div className="text-[10px] font-mono text-slate-500 uppercase">Net R:R (Maliyet Sonrası)</div>
                  <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {s.net_rr !== null ? `${s.net_rr.toFixed(2)}R` : 'NULL'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-2.5">
                  <div className="text-[10px] font-mono text-slate-500 uppercase">Veri Tazeliği</div>
                  <div className={`font-mono font-bold mt-0.5 ${s.data_freshness.overall_ok ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {s.data_freshness.overall_ok
                      ? `TAZE (${s.data_freshness.age_seconds ?? 0}s)`
                      : 'STALE / EKSİK'}
                  </div>
                </div>
              </div>

              {/* Reason Codes & What Would Change Decision */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 space-y-1.5">
                  <div className="text-[11px] font-bold font-mono text-slate-700 dark:text-slate-200">
                    NEDEN KODLARI &amp; KARARI NE DEĞİŞTİRİR?
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {s.reason_codes.map((rc) => (
                      <span
                        key={rc}
                        className="text-[10px] font-mono px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                      >
                        {rc}
                      </span>
                    ))}
                  </div>
                  <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 pt-1">
                    {s.what_would_change_decision.map((item, i) => (
                      <li key={i}>• {item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 space-y-1.5">
                  <div className="text-[11px] font-bold font-mono text-slate-700 dark:text-slate-200">
                    ÇELİŞKİLER &amp; İPTAL KOŞULLARI
                  </div>
                  {s.contradictions.length > 0 ? (
                    <ul className="space-y-1 text-[11px] text-amber-600 dark:text-amber-400">
                      {s.contradictions.map((c, i) => (
                        <li key={i}>• {c}</li>
                      ))}
                    </ul>
                  ) : (
                    <div className="text-[11px] text-slate-500">Aktif çoklu-TF veya model çelişkisi yok.</div>
                  )}
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    {s.invalidation_conditions.map((inv, i) => (
                      <div key={i}>İptal: {inv}</div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Evidence For vs Against (Top 5 each) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/[0.03] p-3 space-y-1.5">
                  <div className="text-[11px] font-bold font-mono text-emerald-600 dark:text-emerald-400">
                    LEHTE EN GÜÇLÜ KANITLAR (TOP 5)
                  </div>
                  {s.evidence_for.length > 0 ? (
                    <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                      {s.evidence_for.map((e, i) => (
                        <li key={i}>+ {e}</li>
                      ))}
                    </ul>
                  ) : (
                    <div className="text-[11px] text-slate-500">Belirgin pozitif kanıt eşiği aşılmadı.</div>
                  )}
                </div>

                <div className="rounded-lg border border-rose-500/20 bg-rose-500/[0.03] p-3 space-y-1.5">
                  <div className="text-[11px] font-bold font-mono text-rose-600 dark:text-rose-400">
                    ALEYHTE EN GÜÇLÜ KANITLAR (TOP 5)
                  </div>
                  {s.evidence_against.length > 0 ? (
                    <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                      {s.evidence_against.map((e, i) => (
                        <li key={i}>− {e}</li>
                      ))}
                    </ul>
                  ) : (
                    <div className="text-[11px] text-slate-500">Belirgin negatif kanıt eşiği tetiklenmedi.</div>
                  )}
                </div>
              </div>

              {/* Multi-Timeframe Alignment Matrix */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold font-mono text-slate-700 dark:text-slate-200">
                    ÇOKLU ZAMAN DİLİMİ HİZALANMA MATRİSİ (TOP-DOWN)
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Trend: <strong>{s.timeframe_alignment.trend_bias}</strong> · Setup:{' '}
                    <strong>{s.timeframe_alignment.setup_bias}</strong> · Tetik:{' '}
                    <strong>{s.timeframe_alignment.trigger_bias}</strong>
                    {s.timeframe_alignment.countertrend ? ' · KARŞI-TREND' : ''}
                  </span>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-[11px] font-mono tabular-nums">
                    <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="text-left px-2.5 py-2">TF</th>
                        <th className="text-left px-2.5 py-2">Rol (%Pay)</th>
                        <th className="text-left px-2.5 py-2">Rejim</th>
                        <th className="text-left px-2.5 py-2">Yön / Skor</th>
                        <th className="text-left px-2.5 py-2">ADX · RSI · RVOL</th>
                        <th className="text-left px-2.5 py-2">Kapanmış Mum (UTC)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {s.timeframe_alignment.matrix.map((row) => (
                        <tr key={row.timeframe}>
                          <td className="px-2.5 py-2 font-bold text-slate-900 dark:text-white">{row.timeframe}</td>
                          <td className="px-2.5 py-2 text-slate-500">
                            {row.role} ({Math.round(row.weight * 100)}%)
                          </td>
                          <td className="px-2.5 py-2">{row.regime}</td>
                          <td
                            className={`px-2.5 py-2 font-bold ${
                              row.bias === 'BUY'
                                ? 'text-emerald-500'
                                : row.bias === 'SELL'
                                ? 'text-rose-500'
                                : 'text-amber-500'
                            }`}
                          >
                            {row.bias} ({row.score ?? '—'})
                          </td>
                          <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300">
                            {row.adx ?? '—'} · {row.rsi14 ?? '—'} · {row.rvol !== null ? `${row.rvol}×` : '—'}
                          </td>
                          <td className="px-2.5 py-2 text-slate-500">
                            {row.isStale ? (
                              <span className="text-rose-500 font-bold">STALE</span>
                            ) : (
                              row.lastClosedTimeUtc?.slice(11, 19) || '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Right Column: Mandatory Gates Summary + Watchlist Scanner */}
            <div className="space-y-4">
              {/* 5-Family Weighted Score Formula */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold font-mono text-slate-900 dark:text-white">
                    AİLE BAZLI SKOR FORMÜLÜ (Σ Ağırlık × Medyan)
                  </span>
                  <span className="font-mono font-bold tabular-nums text-sky-500">
                    S = {s.score !== null ? s.score : 'NULL'}
                  </span>
                </div>
                <div className="space-y-2">
                  {bundle.families.map((f) => (
                    <div key={f.family} className="text-xs space-y-1">
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-slate-700 dark:text-slate-200">
                          {f.family} ({f.weight}%{f.mandatory ? '' : ' ops.'})
                        </span>
                        <span
                          className={`font-bold tabular-nums ${
                            f.weightedContribution > 0
                              ? 'text-emerald-500'
                              : f.weightedContribution < 0
                              ? 'text-rose-500'
                              : 'text-slate-500'
                          }`}
                        >
                          {f.weightedContribution >= 0 ? `+${f.weightedContribution}` : f.weightedContribution} puan
                        </span>
                      </div>
                      <div className="text-[10.5px] text-slate-500 dark:text-slate-400">{f.detail}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Compact Mandatory Gates Card */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold font-mono text-slate-900 dark:text-white">ZORUNLU KAPILAR (9 KONTROL)</span>
                  <button
                    type="button"
                    onClick={() => setSubTab('DECISION_EVIDENCE')}
                    className="text-[11px] font-mono text-sky-500 hover:underline cursor-pointer"
                  >
                    Kanıtlar &amp; JSON →
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {bundle.gates.map((g) => {
                    const badge = gateStatusBadge(g.status);
                    return (
                      <div
                        key={g.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">{g.label}</div>
                          <div className="text-[10px] font-mono text-slate-500 truncate">{g.observedText}</div>
                        </div>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold shrink-0 ${badge.cls}`}>
                          {badge.text}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Watchlist Quant Scanner */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-bold font-mono text-slate-900 dark:text-white">
                      İZLEME LİSTESİ QUANT TARAYICISI
                    </h2>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      Doğrulanmış beklentiye (R) göre sıralar · Korelasyon risk grubu uyarısı verir
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void runWatchlistScan()}
                    disabled={scanningWatchlist}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    <Radar className={`w-3.5 h-3.5 ${scanningWatchlist ? 'animate-spin' : ''}`} />
                    <span>{scanningWatchlist ? 'Taranıyor...' : 'Listeyi Tara'}</span>
                  </button>
                </div>

                {correlationClusterWarnings.length > 0 && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-700 dark:text-amber-300">
                    <strong>Korelasyon Risk Grubu Uyarısı:</strong>{' '}
                    {correlationClusterWarnings
                      .map(([grp, syms]) => `${grp} (${syms.join(', ')}) tek risk grubu sayılır`)
                      .join(' · ')}
                  </div>
                )}

                {scanRows.length === 0 ? (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 py-3 text-center">
                    İzleme listesindeki sembolleri gerçek {profile} verisiyle taramak için &ldquo;Listeyi Tara&rdquo;ya basın.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-[11px] font-mono tabular-nums">
                      <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="text-left px-2.5 py-2">Coin</th>
                          <th className="text-left px-2.5 py-2">Karar</th>
                          <th className="text-right px-2.5 py-2">Skor</th>
                          <th className="text-right px-2.5 py-2">OOS Exp(R)</th>
                          <th className="text-left px-2.5 py-2">Grup</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {scanRows.map((r) => (
                          <tr
                            key={r.symbol}
                            onClick={() => onSelectSymbol(r.symbol)}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                          >
                            <td className="px-2.5 py-1.5 font-bold text-slate-900 dark:text-white">{r.symbol}</td>
                            <td className="px-2.5 py-1.5">
                              <span className={`px-1.5 py-0.5 rounded border text-[10px] ${decisionBadgeStyle(r.decision)}`}>
                                {r.decision}
                              </span>
                            </td>
                            <td className="px-2.5 py-1.5 text-right">{r.score ?? '—'}</td>
                            <td className="px-2.5 py-1.5 text-right">
                              {r.validatedExpectancyR !== null ? `${r.validatedExpectancyR}R` : '—'}
                            </td>
                            <td className="px-2.5 py-1.5 text-slate-500 text-[10px]">{r.correlationGroup}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 2. TEMPORAL ANALYSIS                                                */}
      {/* =================================================================== */}
      {bundle && subTab === 'TEMPORAL_ANALYSIS' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Zamansal Yapı &amp; Momentum Soruları (Sayısal Kanıt · {setupTf})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Yalnızca kapanmış mum serileri ve ardışık delta/ivme ölçümleriyle yanıtlanır.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {bundle.temporalQuestions.map((q) => (
                <div
                  key={q.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{q.question}</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold shrink-0 ${
                        q.verdict === 'EVET'
                          ? 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
                          : q.verdict === 'KISMİ'
                          ? 'text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10'
                          : 'text-slate-500 border-slate-500/30 bg-slate-500/10'
                      }`}
                    >
                      {q.verdict}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-sky-600 dark:text-sky-400">{q.numericEvidence}</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">{q.detail}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold font-mono text-slate-900 dark:text-white">
                SAAT &amp; GÜN ETKİLERİ (CONTEXT_ONLY — OOS DOĞRULANMADAN SKORA KATILMAZ)
              </h3>
              <span className="text-[10.5px] font-mono text-slate-500">{bundle.closedBarsCount} kapanmış mum</span>
            </div>
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-xs font-mono tabular-nums">
                <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-3 py-2">Gün</th>
                    <th className="text-left px-3 py-2">UTC Penceresi</th>
                    <th className="text-right px-3 py-2">Örnek</th>
                    <th className="text-right px-3 py-2">Ort. Mum Getirisi</th>
                    <th className="text-left px-3 py-2">Durum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {bundle.sessionStats.map((st, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-bold">{st.dayOfWeekTr}</td>
                      <td className="px-3 py-2">{st.utcHourBucket}</td>
                      <td className="px-3 py-2 text-right">{st.sampleCount}</td>
                      <td
                        className={`px-3 py-2 text-right font-bold ${
                          (st.avgClosedReturnPct ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {st.avgClosedReturnPct !== null
                          ? `${st.avgClosedReturnPct >= 0 ? '+' : ''}${st.avgClosedReturnPct}%`
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-[10.5px] text-slate-500">{st.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 3. INDICATOR INTELLIGENCE                                           */}
      {/* =================================================================== */}
      {bundle && subTab === 'INDICATOR_INTELLIGENCE' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-[#090d16] p-1 rounded-lg">
              {(['ALL', 'Trend', 'Momentum', 'Volatility', 'Volume'] as const).map((fam) => (
                <button
                  key={fam}
                  type="button"
                  onClick={() => setIndFamilyFilter(fam)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    indFamilyFilter === fam
                      ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {fam}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={indSearch}
                onChange={(e) => setIndSearch(e.target.value)}
                placeholder="İndikatör filtrele..."
                className="w-full bg-transparent text-xs focus:outline-none"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-[11px] font-mono tabular-nums">
              <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-2.5 py-2">İndikatör (Aile)</th>
                  <th className="text-right px-2.5 py-2">Değer / Önceki</th>
                  <th className="text-right px-2.5 py-2">Δ · ROC% · İvme</th>
                  <th className="text-right px-2.5 py-2">ATR Eğim · Pct500</th>
                  <th className="text-left px-2.5 py-2">Durum · Yaş</th>
                  <th className="text-left px-2.5 py-2">1·3·5·10·20 Seyir</th>
                  <th className="text-left px-2.5 py-2">Formül &amp; Warm-up</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {filteredIndicators.map((ind) => (
                  <tr key={ind.id} className="align-top hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-2.5 py-2">
                      <div className="font-bold text-slate-900 dark:text-white">{ind.name}</div>
                      <div className="text-[10px] text-slate-500">
                        {ind.family} · {ind.timeframe} ·{' '}
                        <span className={ind.warmupReady ? 'text-emerald-500' : 'text-amber-500'}>
                          {ind.warmupReady ? 'WARMUP OK' : 'KISA GEÇMİŞ'}
                        </span>
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {ind.value !== null ? ind.value : 'NaN / NULL'}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        prev: {ind.prevValue !== null ? ind.prevValue : '—'}
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      <div className={(ind.delta ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                        {ind.delta !== null ? `${ind.delta >= 0 ? '+' : ''}${ind.delta}` : '—'}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {ind.rocPct !== null ? `${ind.rocPct}%` : '—'} · ivme {ind.acceleration ?? '—'}
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      <div>{ind.atrNormalizedSlope !== null ? `${ind.atrNormalizedSlope} ATR` : '—'}</div>
                      <div className="text-[10px] text-slate-500">
                        {ind.percentile500 !== null ? `%${ind.percentile500} (500b)` : '—'}
                      </div>
                    </td>
                    <td className="px-2.5 py-2">
                      <div className="font-bold text-slate-800 dark:text-slate-200">{ind.signalState}</div>
                      <div className="text-[10px] text-slate-500">
                        {ind.direction} · yaş: {ind.signalAgeBars} mum
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-[10px] text-slate-500 max-w-[170px] truncate">
                      {ind.trail1_3_5_10_20.map((v) => (v !== null ? v : '—')).join(' / ')}
                    </td>
                    <td className="px-2.5 py-2 text-[10px] font-sans text-slate-500 dark:text-slate-400 max-w-[240px]">
                      <div>{ind.formulaNote}</div>
                      <div className="font-mono text-[9.5px] text-slate-400 mt-0.5">{ind.initAndWarmup}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 4. BUY / SELL ZONES                                                 */}
      {/* =================================================================== */}
      {bundle && subTab === 'BUY_SELL_ZONES' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Doğrulanmış 0.5 ATR Pivot Kümesi Bölgeleri
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Yalnızca 3L/3R ile kesinleşmiş tarihsel pivot kümelerinden üretilir; her bölgenin iptal seviyesi tanımlıdır.
              </p>
            </div>
            <div className="space-y-2">
              {bundle.zones
                .filter((z) => z.sourceType === 'VERIFIED_PIVOT_CLUSTER')
                .map((z) => (
                  <div
                    key={z.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-mono font-bold ${
                          z.kind === 'DEMAND' || z.kind === 'SUPPORT' ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {z.kind} · ${formatPrice(z.low)} – ${formatPrice(z.high)}
                      </span>
                      <span className="text-[10.5px] font-mono text-slate-500">
                        {z.touches} temas · yaş {z.ageBars} bar{z.htfSupported ? ' · HTF DESTEKLİ' : ''}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                      <span>İptal: ${formatPrice(z.invalidationPrice)}</span>
                      <span>Onay UTC: {z.confirmedTimeUtc.slice(0, 19).replace('T', ' ')}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">{z.note}</div>
                  </div>
                ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Potansiyel Canlı Dönüş Bölgeleri (Ayrı Katman)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Sağ kenar adaylarıdır; mutlak dip veya tepe iddiası taşımaz. Baskı azalması, reclaim/yapı kırılımı ve hacim teyidi gerekir.
              </p>
            </div>
            <div className="space-y-2">
              {bundle.zones.filter((z) => z.sourceType === 'LIVE_POTENTIAL_REVERSAL').length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center">
                  Fiyat yakın kenarda potansiyel dönüş eşiğinde değil.
                </div>
              ) : (
                bundle.zones
                  .filter((z) => z.sourceType === 'LIVE_POTENTIAL_REVERSAL')
                  .map((z) => (
                    <div
                      key={z.id}
                      className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono">
                        <span className="font-bold text-amber-600 dark:text-amber-400">
                          {z.kind} ADAYI · ${formatPrice(z.low)} – ${formatPrice(z.high)}
                        </span>
                        <span className="text-[10.5px] text-slate-500">İptal: ${formatPrice(z.invalidationPrice)}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">{z.note}</div>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 5. MARKET STRUCTURE                                                 */}
      {/* =================================================================== */}
      {bundle && subTab === 'MARKET_STRUCTURE' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Nedensel 3L / 3R Pivot Dizilimi (pivot_time ≠ confirmed_time)
            </h2>
            <div className="overflow-x-auto max-h-[420px] rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-[11px] font-mono tabular-nums">
                <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="text-left px-2.5 py-2">Etiket</th>
                    <th className="text-right px-2.5 py-2">Fiyat</th>
                    <th className="text-left px-2.5 py-2">Pivot Zamanı</th>
                    <th className="text-left px-2.5 py-2">Onay Zamanı (+3 bar)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {[...bundle.pivots].reverse().map((p) => (
                    <tr key={`${p.barIndex}-${p.kind}`}>
                      <td
                        className={`px-2.5 py-1.5 font-bold ${
                          p.kind === 'HIGH' ? 'text-rose-500' : 'text-emerald-500'
                        }`}
                      >
                        {p.structureTag} ({p.kind})
                      </td>
                      <td className="px-2.5 py-1.5 text-right">${formatPrice(p.price)}</td>
                      <td className="px-2.5 py-1.5 text-slate-500">{p.pivotTimeUtc.slice(5, 19).replace('T', ' ')}</td>
                      <td className="px-2.5 py-1.5 text-slate-500">{p.confirmedTimeUtc.slice(5, 19).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Algılanan Yapısal Olaylar (BOS · CHoCH · Sweep · Retest · Tükenme)
            </h2>
            <div className="space-y-2 max-h-[420px] overflow-y-auto">
              {[...bundle.structureEvents].reverse().map((ev, i) => (
                <div
                  key={`${ev.type}-${ev.barIndex}-${i}`}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{ev.label}</div>
                    <div className="text-[10.5px] font-mono text-slate-500">{ev.type}</div>
                  </div>
                  <div className="text-right font-mono text-[10.5px] text-slate-500">
                    <div>${formatPrice(ev.levelPrice)}</div>
                    <div>{ev.confirmedTimeUtc.slice(5, 19).replace('T', ' ')}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 6. HISTORICAL REPLAY                                                */}
      {/* =================================================================== */}
      {bundle && subTab === 'HISTORICAL_REPLAY' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Historical Point-in-Time Replay ({symbol} · {setupTf} · {profile})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Canlı motorla birebir aynı karar kodu seçili andaki dilimlenmiş veriyle (available_at ≤ decision_time) çalıştırılır.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono">
              <span className="text-slate-500">Geçmişe Git (Mum):</span>
              <input
                type="range"
                min={2}
                max={Math.max(5, Math.min(240, setupClosedCandles.length - 80))}
                value={replayOffset}
                onChange={(e) => setReplayOffset(Number(e.target.value))}
                className="w-40 accent-sky-500"
              />
              <span className="font-bold text-slate-900 dark:text-white w-14 text-right">
                -{replayOffset} bar
              </span>
            </div>
          </div>

          {!replayPoint ? (
            <div className="text-xs text-slate-500 py-6 text-center">Replay için yeterli kapanmış mum yok.</div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between font-mono">
                  <span className="font-bold text-slate-900 dark:text-white">
                    Karar Anı: {replayPoint.decisionTimeUtc.slice(0, 19).replace('T', ' ')} UTC
                  </span>
                  <span className={`px-2 py-0.5 rounded border font-bold ${decisionBadgeStyle(replayPoint.decision.decision)}`}>
                    {replayPoint.decision.decision}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                  <div>Kapanış: ${formatPrice(replayPoint.closePrice)}</div>
                  <div>Skor: {replayPoint.decision.score ?? 'NULL'}/100</div>
                  <div>Rejim: {replayPoint.decision.regime}</div>
                  <div>Setup: {replayPoint.decision.setup ?? 'YOK'}</div>
                  <div>
                    Giriş:{' '}
                    {replayPoint.decision.entry_zone
                      ? `$${formatPrice(replayPoint.decision.entry_zone[0])}–$${formatPrice(replayPoint.decision.entry_zone[1])}`
                      : 'NULL'}
                  </div>
                  <div>Stop: {replayPoint.decision.stop ? `$${formatPrice(replayPoint.decision.stop)}` : 'NULL'}</div>
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  Neden Kodları: {replayPoint.decision.reason_codes.join(', ')}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between font-mono">
                  <span className="font-bold text-slate-900 dark:text-white">SONRAKİ MUMARDA GERÇEKLEŞEN SONUÇ</span>
                  <span
                    className={`font-bold ${
                      replayPoint.forwardOutcome.status === 'TARGET_HIT'
                        ? 'text-emerald-500'
                        : replayPoint.forwardOutcome.status === 'STOP_HIT'
                        ? 'text-rose-500'
                        : 'text-amber-500'
                    }`}
                  >
                    {replayPoint.forwardOutcome.status}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                  <div>
                    Dolum Fiyatı:{' '}
                    {replayPoint.forwardOutcome.entryFillPrice !== null
                      ? `$${formatPrice(replayPoint.forwardOutcome.entryFillPrice)}`
                      : 'Dolmadı'}
                  </div>
                  <div>
                    Çıkış:{' '}
                    {replayPoint.forwardOutcome.exitPrice !== null
                      ? `$${formatPrice(replayPoint.forwardOutcome.exitPrice)}`
                      : '—'}
                  </div>
                  <div>Brüt R: {replayPoint.forwardOutcome.grossR ?? '—'}R</div>
                  <div>Maliyet R: {replayPoint.forwardOutcome.costR ?? '—'}R</div>
                  <div
                    className={`font-bold ${
                      (replayPoint.forwardOutcome.netR ?? 0) > 0
                        ? 'text-emerald-500'
                        : (replayPoint.forwardOutcome.netR ?? 0) < 0
                        ? 'text-rose-500'
                        : ''
                    }`}
                  >
                    Net R: {replayPoint.forwardOutcome.netR ?? '—'}R
                  </div>
                  <div>Tutma: {replayPoint.forwardOutcome.holdingBars ?? '—'} bar</div>
                  <div>MFE: {replayPoint.forwardOutcome.mfeR ?? '—'}R</div>
                  <div>MAE: {replayPoint.forwardOutcome.maeR ?? '—'}R</div>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  {replayPoint.forwardOutcome.subTfResolutionNote}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* 7. DECISION EVIDENCE (9 GATES + DETERMINISTIC JSON SCHEMA)          */}
      {/* =================================================================== */}
      {bundle && s && subTab === 'DECISION_EVIDENCE' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">9 Zorunlu Karar Kapısı Denetimi</h2>
            <div className="space-y-2">
              {bundle.gates.map((g) => {
                const badge = gateStatusBadge(g.status);
                return (
                  <div
                    key={g.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {g.label} <span className="font-mono text-[10px] text-slate-500">({g.reasonCode})</span>
                      </span>
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${badge.cls}`}>
                        {badge.text}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">{g.detail}</div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                      <span>Eşik: {g.thresholdText}</span>
                      <span>Gözlenen: {g.observedText}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-sky-500" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Zorunlu JSON Çıktı Şeması</h2>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyJson()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-mono hover:border-sky-500 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>{copiedJson ? 'Kopyalandı' : 'JSON Kopyala'}</span>
              </button>
            </div>
            <div className="text-[10.5px] font-mono text-slate-500">
              signal_id: {s.signal_id} · config_hash: {s.config_hash} · data_hash: {s.data_hash}
            </div>
            <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 text-[10.5px] font-mono overflow-x-auto max-h-[540px] text-slate-800 dark:text-slate-200">
              {JSON.stringify(s, null, 2)}
            </pre>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 8. PREDICTION CALIBRATION (WALK-FORWARD & BENCHMARKS)               */}
      {/* =================================================================== */}
      {bundle && subTab === 'PREDICTION_CALIBRATION' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Purged Walk-Forward Doğrulama &amp; Setup Kabul Kapısı
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {bundle.calibration.holdoutNote}
                </p>
              </div>
              <span className="text-xs font-mono font-bold text-sky-500">
                Durum: {bundle.calibration.status} ({bundle.calibration.resolvedOosSamples} OOS örnek)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3">
                <div className="text-[10px] font-mono text-slate-500">OLASIK KALİBRASYON KAPISI (≥300 OOS)</div>
                <div className="font-mono font-bold text-slate-900 dark:text-white mt-1">
                  {bundle.calibration.resolvedOosSamples} / {bundle.calibration.requiredOosForProbability} örnek
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Brier: {bundle.calibration.brierScore ?? '—'} vs Baz: {bundle.calibration.baselineBrier ?? '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3">
                <div className="text-[10px] font-mono text-slate-500">GÖLGE SİNYAL KAYDI</div>
                <div className="font-mono font-bold text-amber-500 mt-1">
                  {bundle.calibration.shadowSignalCount} doğrulanmamış gölge işlem
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Kabul kapısını geçmeyen setup canlı AL/SAT olarak verilmez.
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3">
                <div className="text-[10px] font-mono text-slate-500">SURVIVORSHIP &amp; YANLILIK NOTU</div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 leading-snug">
                  {bundle.calibration.survivorshipBiasNote}
                </div>
              </div>
            </div>

            {/* Setup Acceptance Table */}
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-[11px] font-mono tabular-nums">
                <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-2.5 py-2">Setup</th>
                    <th className="text-left px-2.5 py-2">Durum</th>
                    <th className="text-right px-2.5 py-2">OOS</th>
                    <th className="text-right px-2.5 py-2">Win% · Prec%</th>
                    <th className="text-right px-2.5 py-2">PF · Exp(R)</th>
                    <th className="text-right px-2.5 py-2">Boot95 Alt</th>
                    <th className="text-right px-2.5 py-2">Sharpe · dSharpe</th>
                    <th className="text-right px-2.5 py-2">MFE / MAE</th>
                    <th className="text-left px-2.5 py-2">Not</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {bundle.calibration.setupRows.map((row) => (
                    <tr key={row.setup}>
                      <td className="px-2.5 py-2 font-bold text-slate-900 dark:text-white">{row.setup}</td>
                      <td
                        className={`px-2.5 py-2 font-bold ${
                          row.status === 'VALIDATED'
                            ? 'text-emerald-500'
                            : row.status === 'VALIDATION FAILED'
                            ? 'text-rose-500'
                            : 'text-amber-500'
                        }`}
                      >
                        {row.status}
                      </td>
                      <td className="px-2.5 py-2 text-right">{row.oosTrades}</td>
                      <td className="px-2.5 py-2 text-right">
                        {row.winRatePct ?? '—'}% / {row.precisionPct ?? '—'}%
                      </td>
                      <td className="px-2.5 py-2 text-right">
                        {row.profitFactor ?? '—'} · {row.expectancyR ?? '—'}R
                      </td>
                      <td className="px-2.5 py-2 text-right">{row.bootstrap95LowerR ?? '—'}R</td>
                      <td className="px-2.5 py-2 text-right">
                        {row.sharpe ?? '—'} / {row.deflatedSharpe ?? '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right">
                        {row.avgMfeR ?? '—'}R / {row.avgMaeR ?? '—'}R
                      </td>
                      <td className="px-2.5 py-2 font-sans text-slate-500 max-w-[230px]">{row.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Walk-Forward Benchmarks */}
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-[11px] font-mono tabular-nums">
                <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-3 py-2">OOS Kıyas Stratejisi</th>
                    <th className="text-right px-3 py-2">İşlem</th>
                    <th className="text-right px-3 py-2">Net Getiri / R Toplamı</th>
                    <th className="text-right px-3 py-2">Beklenti (R)</th>
                    <th className="text-right px-3 py-2">Sharpe</th>
                    <th className="text-right px-3 py-2">Max DD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {bundle.calibration.benchmarks.map((bm) => (
                    <tr key={bm.name}>
                      <td className="px-3 py-2 font-bold text-slate-900 dark:text-white">{bm.name}</td>
                      <td className="px-3 py-2 text-right">{bm.trades}</td>
                      <td className={`px-3 py-2 text-right font-bold ${bm.netReturnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {bm.netReturnPct >= 0 ? '+' : ''}
                        {bm.netReturnPct}
                      </td>
                      <td className="px-3 py-2 text-right">{bm.expectancyR !== null ? `${bm.expectancyR}R` : '—'}</td>
                      <td className="px-3 py-2 text-right">{bm.sharpe ?? '—'}</td>
                      <td className="px-3 py-2 text-right">{bm.maxDrawdownPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 9. DATA HEALTH & MANDATORY DATA CATALOG                             */}
      {/* =================================================================== */}
      {bundle && subTab === 'DATA_HEALTH' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Zorunlu Veri Envanteri (Data Catalog · USED / CONTEXT / EXCLUDED)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Her veri ailesinin sağlayıcısı, geçmiş derinliği, gecikmesi, kalite puanı ve kullanım durumu dürüstçe raporlanır.
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              Çapraz Borsa Farkı:{' '}
              {s?.data_freshness.cross_venue_divergence_bps !== null &&
              s?.data_freshness.cross_venue_divergence_bps !== undefined
                ? `${s.data_freshness.cross_venue_divergence_bps} bps (limit ≤50 bps)`
                : 'UNKNOWN'}
            </span>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-[11px] font-mono">
              <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-3 py-2">Veri Ailesi</th>
                  <th className="text-left px-3 py-2">Durum</th>
                  <th className="text-left px-3 py-2">Sağlayıcı · Sıklık</th>
                  <th className="text-left px-3 py-2">Derinlik · Gecikme</th>
                  <th className="text-right px-3 py-2">Kalite</th>
                  <th className="text-left px-3 py-2">Kullanım / Yoksa Davranış</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {bundle.dataCatalog.map((entry) => (
                  <tr key={entry.family} className="align-top">
                    <td className="px-3 py-2 font-sans font-bold text-slate-900 dark:text-white">{entry.family}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                          entry.status === 'USED'
                            ? 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10'
                            : entry.status === 'CONTEXT'
                            ? 'text-sky-500 border-sky-500/30 bg-sky-500/10'
                            : 'text-rose-500 border-rose-500/30 bg-rose-500/10'
                        }`}
                      >
                        {entry.status}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <div>{entry.provider}</div>
                      <div className="text-[10px] text-slate-500">{entry.cadence}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div>{entry.historyDepth}</div>
                      <div className="text-[10px] text-slate-500">{entry.latencyInfo}</div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{(entry.qualityScore * 100).toFixed(0)}%</td>
                    <td className="px-3 py-2 font-sans text-slate-600 dark:text-slate-300 max-w-[260px]">
                      <div>{entry.usageNote}</div>
                      <div className="font-mono text-[10px] text-slate-500 mt-0.5">
                        Yoksa: {entry.unavailableBehavior}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
