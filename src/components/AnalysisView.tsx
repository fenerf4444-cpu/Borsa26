import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, RefreshCw, Search, X } from 'lucide-react';
import {
  AppSettings,
  Candle,
  DerivativesData,
  MacroData,
  OnChainWhaleData,
  ProbabilityCalibrationModel,
  ScannerCoinRow,
  SignalAssessment,
  Ticker24h,
  Timeframe,
} from '../types/nexus';
import { evaluateSignalEngine } from '../engine/signalEngine';
import { ScoreboardMetrics } from '../engine/outcomeResolver';
import { fetchDerivativesData, fetchFuturesKlines } from '../services/marketData';
import { FALLBACK_TOP_200_SYMBOLS } from '../services/universe';
import { formatCompactUsd, formatPct, formatPrice } from '../utils/format';
import { CoinLogo } from './CoinLogo';

interface AnalysisViewProps {
  symbol: string;
  assessment: SignalAssessment | null;
  candles: Candle[];
  derivatives: DerivativesData | null;
  onChain: OnChainWhaleData | null;
  settings: AppSettings;
  universe?: string[];
  tickers?: Map<string, Ticker24h>;
  macro?: MacroData | null;
  scannerRows?: ScannerCoinRow[];
  calibrationModel?: ProbabilityCalibrationModel | null;
  scoreboard?: ScoreboardMetrics | null;
  onSelectSymbol?: (sym: string) => void;
  onOpenCoin?: (sym: string) => void;
}

const MATRIX_TFS: Timeframe[] = ['15m', '30m', '1h', '4h', '1d', '1w'];
const QUICK_COINS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];

export const AnalysisView: React.FC<AnalysisViewProps> = ({
  symbol,
  assessment,
  candles,
  derivatives,
  onChain,
  settings,
  universe = FALLBACK_TOP_200_SYMBOLS,
  tickers,
  macro,
  scannerRows,
  calibrationModel,
  scoreboard,
  onSelectSymbol,
  onOpenCoin,
}) => {
  const [analysisSymbol, setAnalysisSymbol] = useState<string>(symbol);
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchFocused, setSearchFocused] = useState<boolean>(false);

  const [matrix, setMatrix] = useState<Record<string, SignalAssessment>>({});
  const [coinCandles1h, setCoinCandles1h] = useState<Candle[]>([]);
  const [btcCandles1h, setBtcCandles1h] = useState<Candle[]>([]);
  const [coinDerivatives, setCoinDerivatives] = useState<DerivativesData | null>(null);
  const [loadingMatrix, setLoadingMatrix] = useState<boolean>(false);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  // Sync if user picks a new symbol globally in ChartWorkspace
  useEffect(() => {
    setAnalysisSymbol(symbol);
  }, [symbol]);

  const symbolPool = useMemo(() => {
    const merged = new Set<string>([...universe, ...FALLBACK_TOP_200_SYMBOLS]);
    if (tickers) {
      for (const k of tickers.keys()) merged.add(k);
    }
    return Array.from(merged);
  }, [universe, tickers]);

  // Smart >= 3-character ranked autocomplete suggestions
  const suggestions = useMemo(() => {
    const raw = searchInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (raw.length < 3) return [];

    const scored: { sym: string; score: number; ticker?: Ticker24h }[] = [];
    for (const sym of symbolPool) {
      const base = sym.replace(/USDT$/, '');
      let s = 0;
      if (sym === raw || base === raw) s = 220;
      else if (base.startsWith(raw)) s = 150;
      else if (sym.startsWith(raw)) s = 130;
      else if (base.includes(raw) || sym.includes(raw)) s = 60;
      else continue;

      const t = tickers?.get(sym);
      const volBoost = t?.quoteVolume ? Math.min(30, Math.log10(Math.max(1, t.quoteVolume)) * 2.5) : 0;
      scored.push({ sym, score: s + volBoost, ticker: t });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 8);
  }, [searchInput, symbolPool, tickers]);

  const handleChooseCoin = (nextSym: string) => {
    const clean = nextSym.trim().toUpperCase();
    if (!clean) return;
    setAnalysisSymbol(clean);
    setSearchInput('');
    setSearchFocused(false);
    onSelectSymbol?.(clean);
  };

  // Independent 6-TF + Derivatives + BTC Correlation fetch & full engine evaluation
  useEffect(() => {
    let active = true;
    setLoadingMatrix(true);

    const klinePromises = MATRIX_TFS.map((tf) => fetchFuturesKlines(analysisSymbol, tf, 240));
    const btcPromise =
      analysisSymbol === 'BTCUSDT' ? Promise.resolve(null) : fetchFuturesKlines('BTCUSDT', '1h', 180);
    const derivPromise = fetchDerivativesData(analysisSymbol);

    Promise.all([Promise.allSettled(klinePromises), Promise.allSettled([btcPromise, derivPromise])]).then(
      ([tfResults, extraResults]) => {
        if (!active) return;

        const candleMap: Partial<Record<Timeframe, Candle[]>> = {};
        for (let i = 0; i < MATRIX_TFS.length; i++) {
          const r = tfResults[i];
          if (r.status === 'fulfilled' && r.value.candles.length >= 40) {
            candleMap[MATRIX_TFS[i]] = r.value.candles;
          }
        }

        const btcRes = extraResults[0];
        const btcData =
          analysisSymbol === 'BTCUSDT'
            ? candleMap['1h'] || []
            : btcRes.status === 'fulfilled' && btcRes.value
            ? btcRes.value.candles
            : [];

        const derivRes = extraResults[1];
        const resolvedDeriv =
          derivRes.status === 'fulfilled' && derivRes.value
            ? derivRes.value
            : analysisSymbol === symbol
            ? derivatives
            : null;

        const c4h = candleMap['4h'];
        const c1d = candleMap['1d'];

        const nextMatrix: Record<string, SignalAssessment> = {};
        for (const tf of MATRIX_TFS) {
          const cs = candleMap[tf];
          if (cs && cs.length >= 40) {
            nextMatrix[tf] = evaluateSignalEngine({
              symbol: analysisSymbol,
              timeframe: tf,
              candles: cs,
              candles4H: c4h,
              candles1D: c1d,
              btcCandles: analysisSymbol === 'BTCUSDT' ? undefined : btcData,
              derivatives: resolvedDeriv,
              onChain,
              macro,
              scannerRows,
              calibrationModel,
              scoreboard,
              weights: settings.weights,
              params: settings.indicatorParams,
              confidenceThreshold: settings.confidenceThreshold,
              aggressiveness: settings.aggressiveness,
              accountBalanceUsdt: settings.accountBalanceUsdt,
              riskPerTradePct: settings.riskPerTradePct,
            });
          }
        }

        setCoinCandles1h(candleMap['1h'] || []);
        setBtcCandles1h(btcData);
        setCoinDerivatives(resolvedDeriv);
        setMatrix(nextMatrix);
        setLoadingMatrix(false);
      }
    );

    return () => {
      active = false;
    };
  }, [analysisSymbol, refreshNonce, macro, onChain, settings]);

  const activeCandles = coinCandles1h.length >= 40 ? coinCandles1h : analysisSymbol === symbol ? candles : [];
  const primaryAssessment: SignalAssessment | null = useMemo(() => {
    if (matrix['1h']) return matrix['1h'];
    if (matrix['4h']) return matrix['4h'];
    if (analysisSymbol === symbol) return assessment;
    const anyTf = Object.values(matrix)[0];
    return anyTf || null;
  }, [matrix, analysisSymbol, symbol, assessment]);

  const activeDeriv = coinDerivatives || (analysisSymbol === symbol ? derivatives : null);
  const ticker = tickers?.get(analysisSymbol);

  // Rolling 60-bar Pearson Correlation vs BTC
  const btcCorrelation = useMemo(() => {
    if (analysisSymbol === 'BTCUSDT') return 1.0;
    if (activeCandles.length < 40 || btcCandles1h.length < 40) return null;
    const mapBtc = new Map<number, number>();
    for (let i = 1; i < btcCandles1h.length; i++) {
      const prevClose = btcCandles1h[i - 1].close;
      const curClose = btcCandles1h[i].close;
      if (prevClose > 0 && curClose > 0) {
        mapBtc.set(btcCandles1h[i].time, Math.log(curClose / prevClose));
      }
    }
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = Math.max(1, activeCandles.length - 60); i < activeCandles.length; i++) {
      const bRet = mapBtc.get(activeCandles[i].time);
      const prevC = activeCandles[i - 1].close;
      const curC = activeCandles[i].close;
      if (bRet !== undefined && prevC > 0 && curC > 0) {
        xs.push(Math.log(curC / prevC));
        ys.push(bRet);
      }
    }
    if (xs.length < 15) return null;
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < xs.length; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      dx += (xs[i] - mx) ** 2;
      dy += (ys[i] - my) ** 2;
    }
    const den = Math.sqrt(dx * dy);
    return den > 1e-12 ? Number((num / den).toFixed(2)) : null;
  }, [activeCandles, btcCandles1h, analysisSymbol]);

  const tradeGuidance = useMemo(() => {
    if (!primaryAssessment) return null;
    const dir4h = matrix['4h']?.finalClass || '';
    const dir1d = matrix['1d']?.finalClass || '';
    const dir1w = matrix['1w']?.finalClass || '';

    const isBuy = primaryAssessment.unifiedScore >= 55 || primaryAssessment.finalClass.includes('AL');
    const isSell = primaryAssessment.unifiedScore <= 45 || primaryAssessment.finalClass.includes('SAT');

    const htfBullAligned = dir4h.includes('AL') && (dir1d.includes('AL') || dir1w.includes('AL'));
    const htfBearAligned = dir4h.includes('SAT') && (dir1d.includes('SAT') || dir1w.includes('SAT'));

    const isLongHorizon = (isBuy && htfBullAligned) || (isSell && htfBearAligned);
    const horizonText = isLongHorizon
      ? 'Orta / Uzun Süreli (Ana Trend Uyumu)'
      : 'Kısa Süreli (Scalp / Gün İçi)';

    const macroIntel = macro?.intelligence;
    let directionAdvice = 'Piyasa kararsız bölgede — net kırılım veya 4H/1D teyidi beklemek güvenli.';
    if (primaryAssessment.finalClass === 'GÜÇLÜ AL' || primaryAssessment.finalClass === 'AL') {
      directionAdvice = isLongHorizon
        ? 'Tüm ana periyotlarda alım uyumu güçlü; kademeli giriş ile orta-uzun vade yukarı trend taşınabilir.'
        : '1H alım sinyali aktif; yüksek zaman dilimi henüz tam dönmediği için TP1 sonrası kâr kilitlemeli kısa vade değerlendirilmeli.';
    } else if (primaryAssessment.finalClass === 'ERKEN AL') {
      directionAdvice =
        'Erken dönüş öncüsü (BUB3/TDI/Early Pulse) pozitif; teyit gelene kadar düşük kaldıraç veya destekten kademeli alım önerilir.';
    } else if (primaryAssessment.finalClass === 'GÜÇLÜ SAT' || primaryAssessment.finalClass === 'SAT') {
      directionAdvice = isLongHorizon
        ? 'Yüksek zaman dilimleri (4H/1D) ve momentum satış baskısında; kısa pozisyon (SHORT) veya risk azaltma öncelikli.'
        : 'Kısa vadeli satış sinyali aktif; direnç retestinde TP1 odaklı kısa süreli SHORT fırsatı veriyor.';
    } else if (primaryAssessment.finalClass === 'ERKEN SAT') {
      directionAdvice =
        'Tepe yorgunluğu ve erken satış uyarısı oluştu; uzun pozisyonlarda stopları sıkılaştırmak gerekir.';
    }

    let macroSteering = 'Makro rejim dengeli — teknik seviye ve hacim teyidi öncelikli.';
    if (macroIntel) {
      const baseNote =
        analysisSymbol === 'BTCUSDT'
          ? macroIntel.btcEffectNote
          : `${macroIntel.regimeTitle}: ${macroIntel.altcoinEffectNote}`;
      const liqPart = macroIntel.liquidityPulse ? ` · Likidite: ${macroIntel.liquidityPulse.label}` : '';
      const rotPart = macroIntel.rotationPhase ? ` · ${macroIntel.rotationPhase.label}` : '';
      const icfPart = primaryAssessment.nqSuite?.ichimokuFusion
        ? ` · Kumo-Fusion: ${primaryAssessment.nqSuite.ichimokuFusion.cloudPos} / ${primaryAssessment.nqSuite.ichimokuFusion.momentumLabel}`
        : '';
      macroSteering = `${baseNote}${liqPart}${rotPart}${icfPart}`;
    }

    return { horizonText, isLongHorizon, directionAdvice, macroSteering };
  }, [primaryAssessment, matrix, macro, analysisSymbol]);

  const cleanSearchLen = searchInput.trim().replace(/[^A-Za-z0-9]/g, '').length;

  return (
    <div className="space-y-4">
      {/* Smart >= 3 Char Search Header */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Kapsamlı Coin Analizi &amp; Akıllı Arama ({analysisSymbol})
            </h2>
            <p className="text-[11px] font-mono text-slate-500">
              En az 3 harf yazın — canlı tahminler arasından seçip 6-TF, türev, balina ve makro uyumunu görün
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setRefreshNonce((n) => n + 1)}
              disabled={loadingMatrix}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingMatrix ? 'animate-spin' : ''}`} />
              <span>Yenile</span>
            </button>
            {onOpenCoin && (
              <button
                type="button"
                onClick={() => onOpenCoin(analysisSymbol)}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
              >
                <span>Grafikte Aç</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Search Input + Dropdown Predictions (>=3 chars) */}
        <div className="relative">
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3 h-11 focus-within:border-sky-500">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={searchInput}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setSearchInput(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (suggestions.length > 0) {
                    handleChooseCoin(suggestions[0].sym);
                  } else if (cleanSearchLen >= 3) {
                    const q = searchInput.trim().toUpperCase();
                    handleChooseCoin(q.endsWith('USDT') ? q : `${q}USDT`);
                  }
                }
              }}
              placeholder="Coin ara (en az 3 harf, örn: SOL, AVA, PEPE, RENDER)..."
              className="w-full bg-transparent text-xs font-mono focus:outline-none text-slate-900 dark:text-white"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Aramayı temizle"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {searchFocused && cleanSearchLen > 0 && cleanSearchLen < 3 && (
            <div className="mt-1 text-[11px] font-mono text-slate-500 px-1">
              Tahminlerin açılması için en az {3 - cleanSearchLen} karakter daha yazın...
            </div>
          )}

          {searchFocused && cleanSearchLen >= 3 && (
            <div className="absolute left-0 right-0 top-12 z-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] shadow-xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
              {suggestions.length === 0 ? (
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    const q = searchInput.trim().toUpperCase();
                    handleChooseCoin(q.endsWith('USDT') ? q : `${q}USDT`);
                  }}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-mono text-sky-500 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                >
                  <span>
                    &quot;{searchInput.trim().toUpperCase()}&quot; sembolünü doğrudan analiz et
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                suggestions.map((item) => (
                  <button
                    key={item.sym}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleChooseCoin(item.sym);
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 min-h-[44px] hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CoinLogo symbol={item.sym} size={22} />
                      <div className="min-w-0">
                        <div className="text-xs font-bold font-mono text-slate-900 dark:text-white">
                          {item.sym}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {item.ticker ? `24s Hacim ${formatCompactUsd(item.ticker.quoteVolume)}` : 'Binance Futures'}
                        </div>
                      </div>
                    </div>
                    {item.ticker && (
                      <div className="text-right font-mono text-xs tabular-nums shrink-0">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          ${formatPrice(item.ticker.lastPrice)}
                        </div>
                        <div
                          className={
                            item.ticker.priceChangePercent >= 0 ? 'text-emerald-500' : 'text-rose-500'
                          }
                        >
                          {formatPct(item.ticker.priceChangePercent)}
                        </div>
                      </div>
                    )}
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Quick Select Major Coins */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {QUICK_COINS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => handleChooseCoin(q)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                analysisSymbol === q
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {q.replace('USDT', '')}
            </button>
          ))}
        </div>
      </div>

      {!primaryAssessment ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-8 text-center text-xs text-slate-500 font-mono">
          {analysisSymbol} için 6 zaman dilimi, türev ve makro verileri analiz ediliyor...
        </div>
      ) : (
        <>
          {/* Comprehensive Verdict & Steering Hero Card */}
          {(() => {
            const sigColor = primaryAssessment.finalClass.includes('AL')
              ? 'text-emerald-500'
              : primaryAssessment.finalClass.includes('SAT')
              ? 'text-rose-500'
              : 'text-amber-500';
            const bullProb = Math.min(80, Math.max(15, primaryAssessment.unifiedScore));
            const bearProb = Math.min(80, Math.max(15, 100 - primaryAssessment.unifiedScore));
            const rangeProb = Math.max(10, Math.round(100 - Math.abs(bullProb - bearProb)));
            const totalP = bullProb + bearProb + rangeProb;
            const normBull = Math.round((bullProb / totalP) * 100);
            const normBear = Math.round((bearProb / totalP) * 100);
            const normRange = 100 - normBull - normBear;

            return (
              <>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <CoinLogo symbol={analysisSymbol} size={34} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-bold font-mono text-slate-900 dark:text-white">
                            {analysisSymbol}
                          </span>
                          <span className="text-sm font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                            ${formatPrice(primaryAssessment.price)}
                          </span>
                          {ticker && (
                            <span
                              className={`text-xs font-mono font-bold ${
                                ticker.priceChangePercent >= 0 ? 'text-emerald-500' : 'text-rose-500'
                              }`}
                            >
                              {formatPct(ticker.priceChangePercent)}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          Rejim: {primaryAssessment.regime} · {tradeGuidance?.horizonText} ·{' '}
                          {primaryAssessment.htfAlignmentLabel}
                        </div>
                      </div>
                    </div>

                    <div className="text-right font-mono shrink-0">
                      <div className={`text-base font-bold ${sigColor}`}>
                        {primaryAssessment.finalClass} · %{primaryAssessment.confidence}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Birleşik Skor: {primaryAssessment.unifiedScore}/100 · R:R{' '}
                        {primaryAssessment.tradePlan.riskReward}
                      </div>
                    </div>
                  </div>

                  {tradeGuidance && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 space-y-1">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                          Net Yönlendirme &amp; Vade Stratejisi
                        </div>
                        <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                          {tradeGuidance.directionAdvice}
                        </p>
                        {primaryAssessment.tradePlan.direction !== 'BEKLE' && (
                          <div className="pt-1 font-mono text-[11px] text-slate-500">
                            Giriş ${formatPrice(primaryAssessment.tradePlan.entry)} · SL $
                            {formatPrice(primaryAssessment.tradePlan.stopLoss)} · TP1 $
                            {formatPrice(primaryAssessment.tradePlan.tp1)} · TP2 $
                            {formatPrice(primaryAssessment.tradePlan.tp2)}
                          </div>
                        )}
                      </div>

                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 space-y-1">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                          Makro · Korelasyon &amp; Akış Okuması
                        </div>
                        <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                          {tradeGuidance.macroSteering}
                        </p>
                        <div className="pt-1 font-mono text-[11px] text-slate-500">
                          {primaryAssessment.simpleVerdict.pillars.trend} ·{' '}
                          {primaryAssessment.simpleVerdict.pillars.whale}
                        </div>
                      </div>
                    </div>
                  )}

                  {primaryAssessment.reasons.length > 0 && (
                    <div className="text-[11px] font-mono text-slate-500 border-t border-slate-100 dark:border-slate-800 pt-2">
                      Gerekçeler: {primaryAssessment.reasons.slice(0, 4).join(' · ')}
                    </div>
                  )}
                </div>

                {/* Multi-TF Matrix */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-x-auto">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <h2 className="text-xs font-bold tracking-wide text-slate-500">
                      {analysisSymbol} ÇOKLU ZAMAN DİLİMİ MATRİSİ (6 TF)
                    </h2>
                    {loadingMatrix && <span className="text-[11px] text-sky-500 font-mono">Güncelleniyor...</span>}
                  </div>
                  <table className="w-full text-xs font-mono tabular-nums whitespace-nowrap">
                    <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="text-left px-3 py-2">TF</th>
                        <th className="text-left px-3 py-2">Karar</th>
                        <th className="text-right px-3 py-2">Skor</th>
                        <th className="text-right px-3 py-2">Güven</th>
                        <th className="text-left px-3 py-2">Rejim</th>
                        <th className="text-right px-3 py-2">RSI</th>
                        <th className="text-right px-3 py-2">ADX</th>
                        <th className="text-left px-3 py-2">BUB3</th>
                        <th className="text-left px-3 py-2">Mum Formasyonu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {MATRIX_TFS.map((tf) => {
                        const m = matrix[tf];
                        if (!m) {
                          return (
                            <tr key={tf}>
                              <td className="px-3 py-2 font-bold">{tf}</td>
                              <td colSpan={8} className="px-3 py-2 text-slate-400">
                                {loadingMatrix ? 'Yükleniyor...' : 'Yetersiz veri'}
                              </td>
                            </tr>
                          );
                        }
                        return (
                          <tr key={tf}>
                            <td className="px-3 py-2 font-bold">{tf}</td>
                            <td
                              className={`px-3 py-2 font-bold ${
                                m.finalClass.includes('AL')
                                  ? 'text-emerald-500'
                                  : m.finalClass.includes('SAT')
                                  ? 'text-rose-500'
                                  : 'text-slate-400'
                              }`}
                            >
                              {m.finalClass}
                            </td>
                            <td className="px-3 py-2 text-right">{m.unifiedScore}</td>
                            <td className="px-3 py-2 text-right">%{m.confidence}</td>
                            <td className="px-3 py-2">{m.regime}</td>
                            <td className="px-3 py-2 text-right">{m.keyMetrics.rsi}</td>
                            <td className="px-3 py-2 text-right">{m.keyMetrics.adx}</td>
                            <td className="px-3 py-2">
                              {m.bub3.stateLabel} ({m.bub3.currentValue})
                            </td>
                            <td className="px-3 py-2 text-slate-500">
                              {m.keyMetrics.patternCurrent
                                ? `${m.keyMetrics.patternCurrent.name} (${m.keyMetrics.patternCurrent.direction})`
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Levels, Volume Profile & Candle Pattern Story */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
                    <h3 className="text-xs font-bold tracking-wide text-slate-500">DESTEK · DİRENÇ · HACİM PROFİLİ</h3>
                    <div className="space-y-1.5 text-xs font-mono tabular-nums">
                      <div className="flex flex-wrap justify-between gap-1">
                        <span className="text-slate-500">POC (Yoğun Hacim)</span>
                        <span className="font-bold text-amber-500">${formatPrice(primaryAssessment.keyMetrics.poc)}</span>
                      </div>
                      <div className="flex flex-wrap justify-between gap-1">
                        <span className="text-slate-500">Value Area (VAL – VAH)</span>
                        <span>
                          ${formatPrice(primaryAssessment.keyMetrics.val)} – $
                          {formatPrice(primaryAssessment.keyMetrics.vah)}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between gap-1 border-t border-slate-200 dark:border-slate-800 pt-1.5">
                        <span className="text-rose-500">Dirençler</span>
                        <span className="text-right">
                          {primaryAssessment.keyMetrics.resistances.length > 0
                            ? primaryAssessment.keyMetrics.resistances.map((p) => `$${formatPrice(p)}`).join(' · ')
                            : '—'}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between gap-1">
                        <span className="text-emerald-500">Destekler</span>
                        <span className="text-right">
                          {primaryAssessment.keyMetrics.supports.length > 0
                            ? primaryAssessment.keyMetrics.supports.map((p) => `$${formatPrice(p)}`).join(' · ')
                            : '—'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
                    <h3 className="text-xs font-bold tracking-wide text-slate-500">1D &amp; 4H MUM FORMASYONU YORUMU</h3>
                    <div className="space-y-2 text-xs">
                      <div className="rounded-lg bg-slate-50 dark:bg-[#090d16] p-2.5">
                        <div className="font-mono font-bold">
                          1D:{' '}
                          {primaryAssessment.keyMetrics.pattern1D
                            ? `${primaryAssessment.keyMetrics.pattern1D.name} → ${
                                primaryAssessment.keyMetrics.pattern1D.direction === 'AL'
                                  ? 'yukarı yönlü'
                                  : primaryAssessment.keyMetrics.pattern1D.direction === 'SAT'
                                  ? 'aşağı yönlü'
                                  : 'nötr'
                              }`
                            : 'Belirgin 1D formasyonu yok'}
                        </div>
                        {primaryAssessment.keyMetrics.pattern1D && (
                          <div className="text-slate-500 mt-0.5">
                            {primaryAssessment.keyMetrics.pattern1D.contextNote}
                          </div>
                        )}
                      </div>

                      <div className="rounded-lg bg-slate-50 dark:bg-[#090d16] p-2.5">
                        <div className="font-mono font-bold">
                          4H:{' '}
                          {primaryAssessment.keyMetrics.pattern4H
                            ? `${primaryAssessment.keyMetrics.pattern4H.name} → ${
                                primaryAssessment.keyMetrics.pattern4H.direction === 'AL'
                                  ? 'yukarı yönlü'
                                  : primaryAssessment.keyMetrics.pattern4H.direction === 'SAT'
                                  ? 'aşağı yönlü'
                                  : 'nötr'
                              }`
                            : 'Belirgin 4H formasyonu yok'}
                        </div>
                        {primaryAssessment.keyMetrics.pattern4H && (
                          <div className="text-slate-500 mt-0.5">
                            {primaryAssessment.keyMetrics.pattern4H.contextNote}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
                    <h3 className="text-xs font-bold tracking-wide text-slate-500">SENARYOLAR &amp; BTC KORELASYONU</h3>
                    <div className="space-y-1.5 text-xs font-mono">
                      <div className="flex justify-between">
                        <span className="text-emerald-500">Boğa Senaryosu</span>
                        <span className="font-bold">%{normBull}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-rose-500">Ayı Senaryosu</span>
                        <span className="font-bold">%{normBear}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Yatay Konsolidasyon</span>
                        <span className="font-bold">%{normRange}</span>
                      </div>
                    </div>
                    <div className="border-t border-slate-200 dark:border-slate-800 pt-2 text-xs text-slate-500 space-y-1">
                      <div>
                        BTC Korelasyonu (60 mum):{' '}
                        <strong className="font-mono text-slate-900 dark:text-white">
                          {btcCorrelation !== null ? btcCorrelation : 'Veri yok'}
                        </strong>
                        {primaryAssessment.keyMetrics.rsVsBtc !== null && (
                          <span className="ml-2 font-mono">
                            · RS/BTC: {primaryAssessment.keyMetrics.rsVsBtc >= 0 ? '+' : ''}
                            {primaryAssessment.keyMetrics.rsVsBtc}
                          </span>
                        )}
                      </div>
                      <div>
                        Türev Hikâyesi:{' '}
                        {activeDeriv
                          ? `${activeDeriv.oiPriceRegime} · FR ${(activeDeriv.fundingRate * 100).toFixed(4)}% · L/S ${activeDeriv.longShortAccountRatio.toFixed(2)} · Basis ${activeDeriv.basisPct.toFixed(3)}%`
                          : 'Türev verisi yükleniyor'}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            );
          })()}
        </>
      )}
    </div>
  );
};
