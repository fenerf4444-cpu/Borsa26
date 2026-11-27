import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CandlestickChart,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  Minus,
} from 'lucide-react';
import {
  AiAnalysisReport,
  AiTemporalItem,
  AppSettings,
  Candle,
  DerivativesData,
  MacroData,
  OnChainWhaleData,
  SignalAssessment,
  Ticker24h,
  Timeframe,
  TrendDirection,
} from '../types/nexus';
import { evaluateSignalEngine } from '../engine/signalEngine';
import { computeAutoChartGeometry } from '../engine/chartGeometry';
import { computeQQEMod, computeSchaffTrendCycle } from '../engine/quantumOscillators';
import { fetchDerivativesData, fetchFuturesKlines } from '../services/marketData';
import { CoinLogo } from './CoinLogo';
import { formatPct, formatPrice, formatShortDateTime, formatTimeAgo } from '../utils/format';

interface AiAnalysisViewProps {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  candles4H: Candle[];
  candles1D: Candle[];
  assessment: SignalAssessment | null;
  derivatives: DerivativesData | null;
  onChain: OnChainWhaleData | null;
  macro: MacroData | null;
  settings: AppSettings;
  allSymbols: string[];
  tickers: Map<string, Ticker24h>;
  aiReports: Record<string, AiAnalysisReport>;
  onSaveReport: (report: AiAnalysisReport) => void;
  onDeleteReport: (sym: string) => void;
  onSelectSymbol: (sym: string) => void;
  onOpenCoinChart: (sym: string) => void;
}

const MTF_ORDER: Timeframe[] = ['15m', '30m', '1h', '4h', '1d', '1w'];

function getVerdictClasses(verdict: AiAnalysisReport['overallVerdict']): {
  text: string;
  border: string;
  bar: string;
} {
  if (verdict === 'GÜÇLÜ AL' || verdict === 'AL') {
    return {
      text: 'text-emerald-600 dark:text-emerald-400',
      border: 'border-emerald-500/40',
      bar: 'bg-emerald-500',
    };
  }
  if (verdict === 'GÜÇLÜ SAT' || verdict === 'SAT') {
    return {
      text: 'text-rose-600 dark:text-rose-400',
      border: 'border-rose-500/40',
      bar: 'bg-rose-500',
    };
  }
  return {
    text: 'text-amber-600 dark:text-amber-400',
    border: 'border-amber-500/35',
    bar: 'bg-amber-500',
  };
}

function getBiasMeta(bias: AiTemporalItem['bias']) {
  if (bias === 'YUKARI') {
    return {
      color: 'text-emerald-600 dark:text-emerald-400',
      borderTop: 'border-t-emerald-500',
      Icon: TrendingUp,
    };
  }
  if (bias === 'AŞAĞI') {
    return {
      color: 'text-rose-600 dark:text-rose-400',
      borderTop: 'border-t-rose-500',
      Icon: TrendingDown,
    };
  }
  return {
    color: 'text-amber-600 dark:text-amber-400',
    borderTop: 'border-t-amber-500',
    Icon: Minus,
  };
}

function getDirColor(dir: TrendDirection): string {
  if (dir === 'AL') return 'text-emerald-600 dark:text-emerald-400';
  if (dir === 'SAT') return 'text-rose-600 dark:text-rose-400';
  return 'text-slate-500 dark:text-slate-400';
}

export const AiAnalysisView: React.FC<AiAnalysisViewProps> = ({
  symbol,
  timeframe,
  candles,
  candles4H,
  candles1D,
  assessment,
  derivatives,
  onChain,
  macro,
  settings,
  allSymbols,
  tickers,
  aiReports,
  onSaveReport,
  onDeleteReport,
  onSelectSymbol,
  onOpenCoinChart,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [loadingSymbol, setLoadingSymbol] = useState<string | null>(null);
  const [loadingStage, setLoadingStage] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showNumericDetails, setShowNumericDetails] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (target && !dropdownRef.current?.contains(target)) {
        setDropdownOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setDropdownOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [dropdownOpen]);

  const savedList = useMemo(
    () =>
      Object.values(aiReports).sort((a, b) => b.generatedAt - a.generatedAt),
    [aiReports]
  );

  const activeReport = aiReports[symbol] || null;
  const activeTicker = tickers.get(symbol);
  const livePrice =
    activeTicker?.lastPrice ||
    (candles.length > 0 ? candles[candles.length - 1].close : undefined) ||
    activeReport?.priceAtAnalysis ||
    0;
  const liveChange24h = activeTicker?.priceChangePercent ?? activeReport?.change24hAtAnalysis ?? null;

  const filteredSymbols = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    if (!q) return allSymbols.slice(0, 40);
    return allSymbols.filter((s) => s.includes(q)).slice(0, 40);
  }, [allSymbols, searchQuery]);

  const isRunning = loadingSymbol === symbol;

  const handleRunAnalysis = async () => {
    const targetSym = symbol;
    setLoadingSymbol(targetSym);
    setErrorMsg(null);
    setLoadingStage('Çoklu zaman dilimi verileri (15m – 1W) toplanıyor...');

    try {
      const [r15m, r30m, r1h, r4h, r1d, r1w, derivRes] = await Promise.allSettled([
        timeframe === '15m' && candles.length >= 60 ? Promise.resolve({ candles }) : fetchFuturesKlines(targetSym, '15m', 140),
        timeframe === '30m' && candles.length >= 60 ? Promise.resolve({ candles }) : fetchFuturesKlines(targetSym, '30m', 140),
        timeframe === '1h' && candles.length >= 80 ? Promise.resolve({ candles }) : fetchFuturesKlines(targetSym, '1h', 220),
        candles4H.length >= 60 && assessment?.symbol === targetSym
          ? Promise.resolve({ candles: candles4H })
          : fetchFuturesKlines(targetSym, '4h', 150),
        candles1D.length >= 60 && assessment?.symbol === targetSym
          ? Promise.resolve({ candles: candles1D })
          : fetchFuturesKlines(targetSym, '1d', 140),
        timeframe === '1w' && candles.length >= 40 ? Promise.resolve({ candles }) : fetchFuturesKlines(targetSym, '1w', 90),
        derivatives && assessment?.symbol === targetSym
          ? Promise.resolve(derivatives)
          : fetchDerivativesData(targetSym),
      ]);

      const tfCandles: Partial<Record<Timeframe, Candle[]>> = {
        '15m': r15m.status === 'fulfilled' ? r15m.value.candles : undefined,
        '30m': r30m.status === 'fulfilled' ? r30m.value.candles : undefined,
        '1h': r1h.status === 'fulfilled' ? r1h.value.candles : undefined,
        '4h': r4h.status === 'fulfilled' ? r4h.value.candles : undefined,
        '1d': r1d.status === 'fulfilled' ? r1d.value.candles : undefined,
        '1w': r1w.status === 'fulfilled' ? r1w.value.candles : undefined,
      };

      const activeTf: Timeframe =
        tfCandles[timeframe] && tfCandles[timeframe]!.length >= 40
          ? timeframe
          : tfCandles['1h'] && tfCandles['1h']!.length >= 40
          ? '1h'
          : '4h';

      const mainCandles = tfCandles[activeTf] || candles;
      if (!mainCandles || mainCandles.length < 40) {
        throw new Error(`${targetSym} için yeterli mum verisi alınamadı.`);
      }

      const c4h = tfCandles['4h'];
      const c1d = tfCandles['1d'];
      const resolvedDeriv = derivRes.status === 'fulfilled' ? derivRes.value : null;

      setLoadingStage('Tüm indikatörler & Fibonacci geometrisi hesaplanıyor...');

      const mainAssess = evaluateSignalEngine({
        symbol: targetSym,
        timeframe: activeTf,
        candles: mainCandles,
        candles4H: c4h,
        candles1D: c1d,
        derivatives: resolvedDeriv,
        onChain,
        macro,
        weights: settings.weights,
        params: settings.indicatorParams,
        confidenceThreshold: settings.confidenceThreshold,
        aggressiveness: settings.aggressiveness,
        accountBalanceUsdt: settings.accountBalanceUsdt,
        riskPerTradePct: settings.riskPerTradePct,
      });

      const mtfSummary = MTF_ORDER.map((tfKey) => {
        const list = tfCandles[tfKey];
        if (!list || list.length < 40) {
          return { tf: tfKey, direction: 'NÖTR' as TrendDirection, score: 50, confidence: 0, regime: '—' };
        }
        const res =
          tfKey === activeTf
            ? mainAssess
            : evaluateSignalEngine({
                symbol: targetSym,
                timeframe: tfKey,
                candles: list,
                candles4H: c4h,
                candles1D: c1d,
                derivatives: resolvedDeriv,
                onChain,
                macro,
                weights: settings.weights,
                params: settings.indicatorParams,
                confidenceThreshold: settings.confidenceThreshold,
                aggressiveness: settings.aggressiveness,
                accountBalanceUsdt: settings.accountBalanceUsdt,
                riskPerTradePct: settings.riskPerTradePct,
              });
        const dir: TrendDirection = res.finalClass.includes('AL')
          ? 'AL'
          : res.finalClass.includes('SAT')
          ? 'SAT'
          : 'NÖTR';
        return {
          tf: tfKey,
          direction: dir,
          score: res.unifiedScore,
          confidence: res.confidence,
          regime: res.regime,
        };
      });

      const stcSummary = computeSchaffTrendCycle(mainCandles);
      const qqeSummary = computeQQEMod(mainCandles);
      const geo = computeAutoChartGeometry(mainCandles, activeTf, mainAssess);

      const hd = macro?.intelligence?.horizonDiagnosis;
      const horizonSummary = hd
        ? [hd.daily, hd.weekly, hd.monthly]
            .map((h) => `${h.label}: ${h.direction} (${h.score}/100)`)
            .join(' | ')
        : undefined;

      setLoadingStage('Yapay zeka zamansal & indikatör sentezini üretiyor...');

      const response = await fetch('/api/gemini/deep-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          symbol: targetSym,
          timeframe: activeTf,
          price: livePrice || mainAssess.price,
          change24h: liveChange24h,
          finalClass: mainAssess.finalClass,
          unifiedScore: mainAssess.unifiedScore,
          confidence: mainAssess.confidence,
          regime: mainAssess.regime,
          htfAlignmentLabel: mainAssess.htfAlignmentLabel,
          votes: mainAssess.votes,
          mtfSummary,
          keyMetrics: mainAssess.keyMetrics,
          oscillators: {
            stcValue: stcSummary.currentStc,
            stcZone: stcSummary.zone,
            qqeHist: qqeSummary.currentHist,
            qqeZone: qqeSummary.zone,
          },
          geometry: {
            patternLabel: geo?.geometryPatternLabel,
            fibStatus: geo?.fib?.status,
            goldenZoneBottom: geo?.fib?.goldenZoneBottom,
            goldenZoneTop: geo?.fib?.goldenZoneTop,
            pivotPrice: geo?.pivotPrice,
            r1Price: geo?.r1Price,
            s1Price: geo?.s1Price,
            confirmCount: geo?.confirmCount,
            conflictCount: geo?.conflictCount,
          },
          derivatives: {
            fundingZScore: resolvedDeriv?.fundingZScore,
            oiDeltaPct: resolvedDeriv?.openInterestDeltaPct,
            longShortRatio: resolvedDeriv?.longShortAccountRatio,
            takerRatio: resolvedDeriv?.takerBuySellRatio,
            imbalanceScore: resolvedDeriv?.imbalanceScore,
          },
          layerG: mainAssess.layerG,
          macro: {
            regimeTitle: macro?.intelligence?.regimeTitle,
            marketTone: macro?.intelligence?.marketTone,
            macroScore: macro?.intelligence?.macroScore,
            btcDominance: macro?.btcDominance,
            usdtDominance: macro?.usdtDominance,
            dxyPrice: macro?.intelligence?.assets?.DXY?.lastValue,
            fearGreedValue: macro?.fearGreedValue,
            horizonSummary,
          },
          tradePlan: mainAssess.tradePlan,
          reasons: mainAssess.reasons,
        }),
      });

      const rawText = await response.text();
      let payload: { ok?: boolean; analysis?: any; model?: string; generatedAt?: number; error?: string } | null = null;
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = null;
      }
      if (!response.ok || !payload?.ok || !payload?.analysis) {
        const fallbackMsg =
          response.status >= 500
            ? `AI derin analiz servisi geçici olarak yanıt veremedi (HTTP ${response.status}). Lütfen tekrar deneyin.`
            : 'AI analizi oluşturulurken sunucu hatası oluştu.';
        throw new Error(payload?.error || fallbackMsg);
      }

      const ai = payload.analysis;
      const report: AiAnalysisReport = {
        symbol: targetSym,
        timeframe: activeTf,
        generatedAt: Number(payload.generatedAt) || Date.now(),
        priceAtAnalysis: livePrice || mainAssess.price,
        change24hAtAnalysis: liveChange24h,
        model: String(payload.model || 'gemini-4-hydrogen'),
        headline: String(ai.headline || `${targetSym} Çoklu İndikatör Raporu`),
        overallVerdict: ai.overallVerdict || 'BEKLE',
        confidenceScore: Math.max(0, Math.min(100, Number(ai.confidenceScore) || mainAssess.confidence)),
        executiveSummary: String(ai.executiveSummary || ''),
        temporalAnalysis: {
          shortTerm: ai.temporalAnalysis?.shortTerm || {
            horizon: 'Kısa Vade (15m – 1h)',
            bias: 'YATAY',
            title: 'Kısa Vadeli Görünüm',
            summary: '',
          },
          mediumTerm: ai.temporalAnalysis?.mediumTerm || {
            horizon: 'Orta Vade (4h)',
            bias: 'YATAY',
            title: 'Orta Vadeli Görünüm',
            summary: '',
          },
          longTerm: ai.temporalAnalysis?.longTerm || {
            horizon: 'Uzun Vade (1D – 1W)',
            bias: 'YATAY',
            title: 'Uzun Vadeli Görünüm',
            summary: '',
          },
        },
        indicatorSynthesis: String(ai.indicatorSynthesis || ''),
        fibonacciAndStructure: String(ai.fibonacciAndStructure || ''),
        macroAndWhaleImpact: String(ai.macroAndWhaleImpact || ''),
        actionPlan: String(ai.actionPlan || ''),
        riskWarnings: Array.isArray(ai.riskWarnings) ? ai.riskWarnings.map(String).slice(0, 4) : [],
        snapshotIndicators: {
          finalClass: mainAssess.finalClass,
          unifiedScore: mainAssess.unifiedScore,
          confidence: mainAssess.confidence,
          regime: mainAssess.regime,
          rsi: mainAssess.keyMetrics.rsi,
          adx: mainAssess.keyMetrics.adx,
          stcValue: stcSummary.currentStc,
          qqeHist: qqeSummary.currentHist,
          mtfSummary: mtfSummary.map(({ tf, direction, score, confidence: conf }) => ({
            tf,
            direction,
            score,
            confidence: conf,
          })),
        },
      };

      onSaveReport(report);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI derin analiz isteği başarısız oldu.');
    } finally {
      setLoadingSymbol(null);
      setLoadingStage('');
    }
  };

  const priceDeltaPct =
    activeReport && activeReport.priceAtAnalysis > 0 && livePrice > 0
      ? ((livePrice - activeReport.priceAtAnalysis) / activeReport.priceAtAnalysis) * 100
      : null;

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Control Header & Token Selector */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Active Token Identity & Search Picker */}
          <div className="flex flex-wrap items-center gap-3">
            <div ref={dropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setDropdownOpen((v) => !v)}
                className="flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] px-3 py-2 hover:border-sky-500/60 transition-colors cursor-pointer"
              >
                <CoinLogo symbol={symbol} size={26} />
                <div className="text-left">
                  <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-white leading-none">
                    {symbol}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    ${formatPrice(livePrice)} ·{' '}
                    <span className={liveChange24h !== null && liveChange24h >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                      {formatPct(liveChange24h)}
                    </span>
                  </div>
                </div>
                <Search className="w-3.5 h-3.5 text-slate-400 ml-1" />
              </button>

              {dropdownOpen && (
                <div className="absolute left-0 top-full mt-1.5 z-50 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] shadow-xl p-2 space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Token ara (örn: BTC, ETH, SOL)..."
                      autoFocus
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                    {filteredSymbols.map((sym) => {
                      const t = tickers.get(sym);
                      const hasSaved = Boolean(aiReports[sym]);
                      return (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => {
                            onSelectSymbol(sym);
                            setDropdownOpen(false);
                            setSearchQuery('');
                            setErrorMsg(null);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 text-xs hover:bg-slate-100 dark:hover:bg-slate-800/60 cursor-pointer ${
                            sym === symbol ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400 font-bold' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <CoinLogo symbol={sym} size={18} />
                            <span className="truncate">{sym}</span>
                            {hasSaved && (
                              <span className="text-[10px] font-mono text-amber-500 shrink-0">● Kayıtlı</span>
                            )}
                          </div>
                          <span className="font-mono tabular-nums text-[11px] text-slate-500">
                            {t ? `$${formatPrice(t.lastPrice)}` : '—'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              Aktif Grafik: <strong className="text-slate-800 dark:text-slate-200">{timeframe}</strong>
              {activeReport && (
                <>
                  {' '}
                  · Kayıtlı analiz korunuyor ({formatTimeAgo(activeReport.generatedAt)})
                </>
              )}
            </div>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenCoinChart(symbol)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <CandlestickChart className="w-3.5 h-3.5 text-sky-500" />
              <span>Grafikte Aç</span>
            </button>

            <button
              type="button"
              onClick={handleRunAnalysis}
              disabled={Boolean(loadingSymbol)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-bold tracking-wide transition-colors cursor-pointer"
            >
              {isRunning ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {isRunning
                  ? 'Analiz Ediliyor...'
                  : activeReport
                  ? 'Analizi Güncelle'
                  : 'AI Analizi Başlat'}
              </span>
            </button>
          </div>
        </div>

        {/* Preserved Token History Strip */}
        {savedList.length > 0 && (
          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800/80 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span className="font-semibold uppercase tracking-wider">
                Kayıtlı Token Analizleri ({savedList.length})
              </span>
              <span className="font-mono hidden sm:inline">
                Sekme veya token değişiminde korunur · Siz güncellemedikçe değişmez
              </span>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {savedList.map((rep) => {
                const isSelected = rep.symbol === symbol;
                const vCls = getVerdictClasses(rep.overallVerdict);
                return (
                  <div
                    key={rep.symbol}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs shrink-0 transition-colors ${
                      isSelected
                        ? 'border-sky-500 bg-sky-500/10 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSymbol(rep.symbol);
                        setErrorMsg(null);
                      }}
                      className="flex items-center gap-1.5 cursor-pointer"
                    >
                      <CoinLogo symbol={rep.symbol} size={16} />
                      <span className="font-bold">{rep.symbol.replace('USDT', '')}</span>
                      <span className={`font-mono text-[11px] font-bold ${vCls.text}`}>
                        {rep.overallVerdict}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {formatShortDateTime(Math.floor(rep.generatedAt / 1000))}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteReport(rep.symbol);
                      }}
                      title={`${rep.symbol} kaydını sil`}
                      aria-label={`${rep.symbol} kaydını sil`}
                      className="ml-0.5 p-0.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Loading Status Banner */}
      {loadingSymbol && (
        <div className="rounded-xl border border-sky-500/40 bg-sky-500/5 p-5 flex items-center gap-3 text-xs">
          <RefreshCw className="w-4 h-4 text-sky-500 animate-spin shrink-0" />
          <div className="space-y-0.5">
            <div className="font-bold text-slate-900 dark:text-white">
              {loadingSymbol} için kapsamlı AI &amp; indikatör analizi hazırlanıyor
            </div>
            <div className="font-mono text-slate-500">{loadingStage}</div>
          </div>
        </div>
      )}

      {/* Error State */}
      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-rose-500 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={handleRunAnalysis}
            className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-500 cursor-pointer"
          >
            Tekrar Dene
          </button>
        </div>
      )}

      {/* Empty State when no report saved yet for selected symbol */}
      {!activeReport && !loadingSymbol && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-8 sm:p-10 text-center space-y-3">
          <Sparkles className="w-7 h-7 text-amber-500 mx-auto" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {symbol} için Kayıtlı AI Analizi Yok
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-xl mx-auto leading-relaxed">
            Supertrend, UT Bot, Hull Suite &amp; SSL Hybrid, QQE Mod, Schaff Trend Cycle (STC), TDI Pro,
            Oto Swing AVWAP, AutoFib ve Makro (BTC.D / USDT.D) verilerini çoklu zaman diliminde (15m – 1W)
            sentezleyip kalıcı zamansal rapor oluşturmak için analizi başlatın.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={handleRunAnalysis}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold tracking-wide cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>{symbol} AI Analizi Başlat</span>
            </button>
          </div>
        </div>
      )}

      {/* Saved AI Report Content */}
      {activeReport && (
        <div className="space-y-3 sm:space-y-4">
          {/* 1. Executive Header Card */}
          {(() => {
            const vCls = getVerdictClasses(activeReport.overallVerdict);
            return (
              <section className={`rounded-xl border ${vCls.border} bg-white dark:bg-[#0f1626] p-4 sm:p-5 space-y-3`}>
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500">
                      <span className={`font-extrabold text-sm ${vCls.text}`}>
                        {activeReport.overallVerdict}
                      </span>
                      <span>·</span>
                      <span>Analiz Fiyatı: ${formatPrice(activeReport.priceAtAnalysis)}</span>
                      {priceDeltaPct !== null && (
                        <>
                          <span>·</span>
                          <span className={priceDeltaPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                            Sonradan Fark: {formatPct(priceDeltaPct)}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatShortDateTime(Math.floor(activeReport.generatedAt / 1000))} ({activeReport.timeframe})
                      </span>
                    </div>
                    <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                      {activeReport.headline}
                    </h1>
                  </div>

                  <div className="w-full md:w-52 shrink-0 space-y-1.5 pt-1 md:pt-0">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-slate-500">AI Sentez Güveni</span>
                      <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                        %{activeReport.confidenceScore}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${vCls.bar}`}
                        style={{ width: `${Math.max(5, Math.min(100, activeReport.confidenceScore))}%` }}
                      />
                    </div>
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  {activeReport.executiveSummary}
                </p>
              </section>
            );
          })()}

          {/* 2. 3-Column Temporal Commentary ("Zamansal Yorumlar") */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              activeReport.temporalAnalysis.shortTerm,
              activeReport.temporalAnalysis.mediumTerm,
              activeReport.temporalAnalysis.longTerm,
            ].map((item, idx) => {
              const meta = getBiasMeta(item.bias);
              const BiasIcon = meta.Icon;
              return (
                <article
                  key={`${item.horizon}-${idx}`}
                  className={`rounded-xl border border-slate-200 dark:border-slate-800 border-t-2 ${meta.borderTop} bg-white dark:bg-[#0f1626] p-4 space-y-2`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-mono">
                    <span className="font-semibold text-slate-500 dark:text-slate-400">
                      {item.horizon}
                    </span>
                    <span className={`inline-flex items-center gap-1 font-extrabold ${meta.color}`}>
                      <BiasIcon className="w-3.5 h-3.5" />
                      {item.bias}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">{item.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {item.summary}
                  </p>
                </article>
              );
            })}
          </section>

          {/* 3. Somut İşlem Planı & Destek/Direnç Yönlendirmesi (Primary Action) */}
          <article className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Somut İşlem Planı, Destek/Direnç Girişi &amp; İptal Uyarıları</span>
            </div>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {activeReport.actionPlan}
            </p>
            {activeReport.riskWarnings.length > 0 && (
              <ul className="pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-1 text-xs text-rose-600 dark:text-rose-400">
                {activeReport.riskWarnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <span className="font-mono font-bold">•</span>
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            )}
          </article>

          {/* 4. Collapsible Technical Snapshot & Detailed Breakdown */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowNumericDetails((v) => !v)}
              aria-expanded={showNumericDetails}
              className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Teknik Detaylar &amp; Çoklu Zaman Dilimi (MTF)
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  · {activeReport.snapshotIndicators.finalClass} · Rejim {activeReport.snapshotIndicators.regime}
                </span>
              </div>
              {showNumericDetails ? (
                <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </button>

            {showNumericDetails && (
              <div className="p-4 pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Analiz Anındaki Çoklu Zaman Dilimi Fotoğrafı
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    Skor {activeReport.snapshotIndicators.unifiedScore}/100 · RSI {activeReport.snapshotIndicators.rsi} · ADX{' '}
                    {activeReport.snapshotIndicators.adx}
                    {activeReport.snapshotIndicators.stcValue !== undefined
                      ? ` · STC ${activeReport.snapshotIndicators.stcValue}`
                      : ''}
                    {activeReport.snapshotIndicators.qqeHist !== undefined
                      ? ` · QQE ${activeReport.snapshotIndicators.qqeHist}`
                      : ''}
                  </span>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 font-mono tabular-nums text-xs">
                  {activeReport.snapshotIndicators.mtfSummary.map((cell) => (
                    <div
                      key={cell.tf}
                      className="border-l-2 border-slate-200 dark:border-slate-700 pl-2.5 py-1 flex flex-col gap-0.5"
                    >
                      <span className="text-[11px] text-slate-500 uppercase">{cell.tf}</span>
                      <span className={`font-extrabold ${getDirColor(cell.direction)}`}>{cell.direction}</span>
                      <span className="text-[11px] text-slate-400">
                        Skor {cell.score} · %{cell.confidence}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  <article className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                      <Activity className="w-3.5 h-3.5" />
                      <span>İndikatör Özeti</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {activeReport.indicatorSynthesis}
                    </p>
                  </article>

                  <article className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                      <Layers className="w-3.5 h-3.5" />
                      <span>Destek / Direnç &amp; Fib</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {activeReport.fibonacciAndStructure}
                    </p>
                  </article>

                  <article className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      <span>Makro &amp; Balina Akışı</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {activeReport.macroAndWhaleImpact}
                    </p>
                  </article>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
