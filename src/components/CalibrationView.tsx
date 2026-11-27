import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  Play,
  RefreshCw,
  Shuffle,
  Sliders,
  Sparkles,
} from 'lucide-react';
import {
  AppSettings,
  BacktestResult,
  Candle,
  GlobalCalibrationSummary,
  IndicatorParams,
  LayerWeights,
  MacroData,
  ProbabilityCalibrationModel,
  Ticker24h,
  Timeframe,
  TrackedSignalRecord,
} from '../types/nexus';
import {
  buildCalibrationModelFromTradesAndLedger,
  calibrateSettingsFromFeedback,
  optimizeGlobalAcrossTokens,
  optimizeWeightsWalkForward,
  runWalkForwardBacktest,
} from '../engine/backtest';
import { fetchFuturesKlines } from '../services/marketData';
import { signalManager } from '../services/SignalManager';
import {
  clearGlobalCalibration,
  DEFAULT_SETTINGS,
  loadGlobalCalibration,
  saveGlobalCalibration,
} from '../utils/storage';
import { formatPrice, formatShortDateTime } from '../utils/format';

interface CalibrationViewProps {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  ledger: TrackedSignalRecord[];
  calibrationModel?: ProbabilityCalibrationModel | null;
  onUpdateCalibrationModel?: (model: ProbabilityCalibrationModel) => void;
  onApplyAuditedSignals?: (updates: TrackedSignalRecord[]) => void;
  macro?: MacroData | null;
  allSymbols?: string[];
  tickers?: Map<string, Ticker24h>;
  onSelectSymbol?: (sym: string) => void;
  onSelectTimeframe?: (tf: Timeframe) => void;
}

const CALIBRATION_TIMEFRAMES: Timeframe[] = ['15m', '30m', '1h', '4h', '1d'];

export const CalibrationView: React.FC<CalibrationViewProps> = ({
  symbol,
  timeframe,
  candles,
  settings,
  onUpdateSettings,
  ledger,
  calibrationModel,
  onUpdateCalibrationModel,
  onApplyAuditedSignals,
  macro,
  allSymbols,
  tickers,
  onSelectSymbol,
  onSelectTimeframe,
}) => {
  const macroBiasNorm = useMemo(() => {
    const macroIntel = macro?.intelligence;
    if (!macroIntel) return 0;
    const isBtcSymbol = symbol === 'BTCUSDT';
    const macroBiasRaw = isBtcSymbol
      ? macroIntel.btcBuyBoost - macroIntel.btcSellBoost
      : macroIntel.altBuyBoost - macroIntel.altSellBoost;
    return Math.max(-1, Math.min(1, macroBiasRaw / 14));
  }, [macro, symbol]);

  const lastBar = candles[candles.length - 1];
  const lastBarKey = lastBar ? `${lastBar.time}-${lastBar.close}-${lastBar.isClosed ? 1 : 0}` : 'empty';

  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(() =>
    candles.length >= 120
      ? runWalkForwardBacktest(
          symbol,
          timeframe,
          candles,
          settings.weights,
          settings.indicatorParams,
          settings.confidenceThreshold,
          macroBiasNorm
        )
      : null
  );
  const [statusNote, setStatusNote] = useState<{ kind: 'success' | 'info' | 'warn'; text: string } | null>(
    null
  );
  const [globalCalibration, setGlobalCalibration] = useState<GlobalCalibrationSummary | null>(() =>
    loadGlobalCalibration()
  );
  const [multiCalProgress, setMultiCalProgress] = useState<{
    running: boolean;
    done: number;
    total: number;
    currentSymbol: string;
  }>({ running: false, done: 0, total: 20, currentSymbol: '' });
  const [showTokenDetails, setShowTokenDetails] = useState<boolean>(false);
  const [auditingLedger, setAuditingLedger] = useState<boolean>(false);
  const [auditStatusNote, setAuditStatusNote] = useState<string | null>(null);

  // Sync backtest automatically whenever coin, timeframe, live candles, sliders, or macro bias change
  useEffect(() => {
    if (candles.length < 120) {
      setBacktestResult(null);
      return;
    }
    const res = runWalkForwardBacktest(
      symbol,
      timeframe,
      candles,
      settings.weights,
      settings.indicatorParams,
      settings.confidenceThreshold,
      macroBiasNorm
    );
    setBacktestResult(res);
  }, [
    symbol,
    timeframe,
    candles,
    candles.length,
    lastBarKey,
    settings.weights,
    settings.indicatorParams,
    settings.confidenceThreshold,
    macroBiasNorm,
  ]);

  const runBacktest = () => {
    if (candles.length < 120) {
      setBacktestResult(null);
      setStatusNote({
        kind: 'warn',
        text: `Backtest için en az 120 mum gerekiyor (mevcut: ${candles.length}). Lütfen verilerin yüklenmesini bekleyin.`,
      });
      return;
    }
    const res = runWalkForwardBacktest(
      symbol,
      timeframe,
      candles,
      settings.weights,
      settings.indicatorParams,
      settings.confidenceThreshold,
      macroBiasNorm
    );
    setBacktestResult(res);
    const fitted = buildCalibrationModelFromTradesAndLedger(res.trades, ledger, timeframe);
    onUpdateCalibrationModel?.(fitted);
    setStatusNote({
      kind: res.verificationStatus === 'DOĞRULANDI' ? 'success' : 'info',
      text: `${symbol} (${timeframe}) için ${candles.length} mumda Araştırma Tekrarı & Platt kalibrasyonu güncellendi · ${res.totalTrades} işlem · Başarı %${res.winRate} · PF ${res.profitFactor ?? '—'} · Brier ${fitted.brierScore.toFixed(4)} (${res.verificationStatus ?? 'DOĞRULANMADI'}).`,
    });
  };

  const runOptimization = () => {
    if (candles.length < 150) {
      setStatusNote({
        kind: 'warn',
        text: `Walk-Forward optimizasyon için en az 150 mum gerekiyor (mevcut: ${candles.length}).`,
      });
      return;
    }
    const { bestWeights, bestParams, bestThreshold, result } = optimizeWeightsWalkForward(
      symbol,
      timeframe,
      candles,
      settings.weights,
      settings.indicatorParams,
      settings.confidenceThreshold,
      macroBiasNorm
    );
    onUpdateSettings({
      ...settings,
      weights: bestWeights,
      indicatorParams: bestParams,
      confidenceThreshold: bestThreshold,
    });
    setBacktestResult(result);
    const fitted = buildCalibrationModelFromTradesAndLedger(result.trades, ledger, timeframe);
    onUpdateCalibrationModel?.(fitted);
    setStatusNote({
      kind: result.winRate >= 70 ? 'success' : 'info',
      text: `Walk-Forward kalibrasyonu uygulandı: Başarı %${result.winRate} (OOS %${result.outOfSampleWinRate}) · Beklenti ${result.expectancyR}R · ATR ×${bestParams.atrMultiplier} · Eşik %${bestThreshold} · Brier ${fitted.brierScore.toFixed(4)}`,
    });
  };

  const runHistoricalSignalAudit = async () => {
    if (auditingLedger || ledger.length === 0) return;
    setAuditingLedger(true);
    setAuditStatusNote(null);
    try {
      const pairs = new Map<string, { sym: string; tf: Timeframe }>();
      for (const sig of ledger) {
        if (sig.status === 'AÇIK' || sig.status === 'TP1 VURDU' || !sig.audit) {
          pairs.set(`${sig.symbol}_${sig.timeframe}`, { sym: sig.symbol, tf: sig.timeframe });
        }
      }

      const candleMap = new Map<string, Candle[]>();
      if (candles.length >= 20) {
        candleMap.set(`${symbol}_${timeframe}`, candles);
      }

      const missingPairs = Array.from(pairs.entries()).filter(([k]) => !candleMap.has(k));
      for (let i = 0; i < missingPairs.length; i += 4) {
        const batch = missingPairs.slice(i, i + 4);
        const fetched = await Promise.allSettled(
          batch.map(async ([k, { sym, tf }]) => {
            const res = await fetchFuturesKlines(sym, tf, 350);
            return { k, candles: res.candles };
          })
        );
        for (const r of fetched) {
          if (r.status === 'fulfilled' && r.value.candles.length > 0) {
            candleMap.set(r.value.k, r.value.candles);
          }
        }
      }

      const updates: TrackedSignalRecord[] = [];
      const nextLedgerSnapshot: TrackedSignalRecord[] = ledger.map((sig) => {
        const pairCandles = candleMap.get(`${sig.symbol}_${sig.timeframe}`) || [];
        const markPrice = tickers?.get(sig.symbol)?.lastPrice;
        if (pairCandles.length === 0 && !markPrice) return sig;
        const { updated, changed } = signalManager.evaluateSignalAgainstCandles(
          sig,
          pairCandles,
          markPrice
        );
        if (changed) updates.push(updated);
        return updated;
      });

      if (updates.length > 0) {
        onApplyAuditedSignals?.(updates);
      }
      const fitted = buildCalibrationModelFromTradesAndLedger(
        backtestResult?.trades || [],
        nextLedgerSnapshot,
        timeframe
      );
      onUpdateCalibrationModel?.(fitted);

      const summary = signalManager.summarizeLedgerPerformance(nextLedgerSnapshot);
      setAuditStatusNote(
        `${nextLedgerSnapshot.length} sinyal denetlendi (${updates.length} güncellendi) · Doğruluk %${summary.accuracyPct} · ${summary.correctCount} DOĞRU / ${summary.partialCount} KISMİ / ${summary.wrongCount} HATALI.`
      );
    } finally {
      setAuditingLedger(false);
    }
  };

  const runFeedbackCalibration = () => {
    const out = calibrateSettingsFromFeedback(
      symbol,
      timeframe,
      candles,
      settings,
      ledger,
      macroBiasNorm
    );
    onUpdateSettings({
      ...settings,
      weights: out.weights,
      indicatorParams: out.indicatorParams,
      confidenceThreshold: out.confidenceThreshold,
    });
    setBacktestResult(out.backtestResult);
    onUpdateCalibrationModel?.(out.calibrationModel);
    setStatusNote({
      kind: out.calibrationModel.beatsBaseline || out.adjustments.length > 0 ? 'success' : 'info',
      text: out.summaryNote,
    });
  };

  // Top-Volume Random 20-Token Calibration & Lock as Global Signal Preset
  const run20TokenGlobalCalibration = async () => {
    if (multiCalProgress.running) return;

    // 1. Build top-60 volume universe
    const candidateSymbols = (allSymbols && allSymbols.length > 0 ? allSymbols : [symbol]).slice();
    if (tickers && tickers.size > 0) {
      candidateSymbols.sort(
        (a, b) => (tickers.get(b)?.quoteVolume ?? 0) - (tickers.get(a)?.quoteVolume ?? 0)
      );
    }
    const topPool = candidateSymbols.slice(0, Math.min(60, candidateSymbols.length));

    // 2. Fisher-Yates shuffle to sample 20 random high-volume tokens
    for (let i = topPool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [topPool[i], topPool[j]] = [topPool[j], topPool[i]];
    }
    const picked20 = topPool.slice(0, Math.min(20, topPool.length));
    const calTf: Timeframe = CALIBRATION_TIMEFRAMES.includes(timeframe) ? timeframe : '4h';

    setMultiCalProgress({
      running: true,
      done: 0,
      total: picked20.length,
      currentSymbol: picked20[0] || '',
    });
    setStatusNote({
      kind: 'info',
      text: `En hacimli 60 coin içinden rastgele seçilen ${picked20.length} token (${calTf}) analiz ediliyor...`,
    });

    const loadedItems: { symbol: string; candles: Candle[] }[] = [];
    const batchSize = 5;

    try {
      for (let i = 0; i < picked20.length; i += batchSize) {
        const batch = picked20.slice(i, i + batchSize);
        const batchRes = await Promise.allSettled(
          batch.map(async (sym) => {
            const res = await fetchFuturesKlines(sym, calTf, 800);
            return { symbol: sym, candles: res.candles };
          })
        );
        for (const r of batchRes) {
          if (r.status === 'fulfilled' && r.value.candles.length >= 150) {
            loadedItems.push(r.value);
          }
        }
        setMultiCalProgress({
          running: true,
          done: Math.min(picked20.length, i + batch.length),
          total: picked20.length,
          currentSymbol: batch[batch.length - 1] || '',
        });
      }

      if (loadedItems.length < 5) {
        setStatusNote({
          kind: 'warn',
          text: `Yeterli token verisi alınamadı (${loadedItems.length}/20). Lütfen bağlantıyı kontrol edip tekrar deneyin.`,
        });
        return;
      }

      const summary = optimizeGlobalAcrossTokens(
        loadedItems,
        calTf,
        settings.weights,
        settings.indicatorParams,
        settings.confidenceThreshold,
        0
      );

      // Pin/Lock calibrated parameters globally across all views & future defaults
      saveGlobalCalibration(summary);
      setGlobalCalibration(summary);
      if (summary.calibrationModel) {
        onUpdateCalibrationModel?.(summary.calibrationModel);
      }
      setShowTokenDetails(true);
      onUpdateSettings({
        ...settings,
        weights: summary.weights,
        indicatorParams: summary.indicatorParams,
        confidenceThreshold: summary.confidenceThreshold,
      });

      setStatusNote({
        kind: summary.verificationStatus === 'DOĞRULANDI' ? 'success' : 'info',
        text: `${summary.tokenCount} token kalibrasyonu tamamlandı (${summary.verificationStatus ?? 'DOĞRULANMADI'}) · Havuz Başarısı %${summary.pooledWinRate} (OOS %${summary.pooledOutOfSampleWinRate}) · PF ${summary.pooledProfitFactor ?? '—'} · ${summary.pooledTrades} işlem · Güven Eşiği %${summary.confidenceThreshold}.`,
      });
    } finally {
      setMultiCalProgress((p) => ({ ...p, running: false }));
    }
  };

  const pinCurrentAsGlobalBaseline = () => {
    const derivedStatus = backtestResult?.verificationStatus ?? 'DOĞRULANMADI';
    const derivedFailing =
      backtestResult?.failingCriteria ??
      (derivedStatus !== 'DOĞRULANDI' ? ['Tek parite önayar — çoklu-token doğrulama yürütülmedi'] : []);
    const summary: GlobalCalibrationSummary = {
      updatedAt: Date.now(),
      timeframe,
      tokenCount: globalCalibration?.tokenCount ?? 1,
      requestedTokenCount: globalCalibration?.requestedTokenCount ?? 1,
      tokens: globalCalibration?.tokens ?? [symbol],
      droppedTokens: globalCalibration?.droppedTokens ?? [],
      evaluationMode: 'RESEARCH_REPLAY',
      verificationStatus: globalCalibration?.verificationStatus ?? derivedStatus,
      failingCriteria: globalCalibration?.failingCriteria ?? derivedFailing,
      isInsufficientSample:
        (globalCalibration?.pooledTrades ?? backtestResult?.totalTrades ?? 0) < 30,
      pooledTrades: globalCalibration?.pooledTrades ?? backtestResult?.totalTrades ?? 0,
      pooledWins: globalCalibration?.pooledWins ?? backtestResult?.wins ?? 0,
      pooledWinRate: globalCalibration?.pooledWinRate ?? backtestResult?.winRate ?? 0,
      pooledOutOfSampleWinRate:
        globalCalibration?.pooledOutOfSampleWinRate ?? backtestResult?.outOfSampleWinRate ?? 0,
      pooledProfitFactor: globalCalibration?.pooledProfitFactor ?? backtestResult?.profitFactor ?? null,
      pooledExpectancyR: globalCalibration?.pooledExpectancyR ?? backtestResult?.expectancyR ?? 0,
      pooledNetReturnPct: globalCalibration?.pooledNetReturnPct ?? backtestResult?.netReturnPct ?? 0,
      weights: { ...settings.weights },
      indicatorParams: { ...settings.indicatorParams },
      confidenceThreshold: settings.confidenceThreshold,
      tokenResults: globalCalibration?.tokenResults ?? [],
    };
    saveGlobalCalibration(summary);
    setGlobalCalibration(summary);
    setStatusNote({
      kind: summary.verificationStatus === 'DOĞRULANDI' ? 'success' : 'info',
      text:
        summary.verificationStatus === 'DOĞRULANDI'
          ? 'Doğrulanmış ayarlar Genel Sinyalizasyon Varsayılanı olarak sabitlendi.'
          : `${summary.verificationStatus} — Aday önayar olarak kaydedildi (Doğrulama kapıları tamamlanmadı).`,
    });
  };

  const ledgerAuditSummary = useMemo(
    () => signalManager.summarizeLedgerPerformance(ledger),
    [ledger]
  );

  const activeProbModel = calibrationModel || backtestResult?.calibrationModel || null;

  const ledgerStats = useMemo(() => {
    const resolved = ledger.filter((r) => r.status !== 'AÇIK');
    const wins = resolved.filter((r) => r.resultR > 0).length;
    const totalR = resolved.reduce((a, b) => a + b.resultR, 0);
    return {
      total: ledger.length,
      open: ledger.length - resolved.length,
      resolved: resolved.length,
      winRate: resolved.length > 0 ? ((wins / resolved.length) * 100).toFixed(1) : '—',
      totalR: totalR.toFixed(2),
    };
  }, [ledger]);

  const updateWeight = (k: keyof LayerWeights, val: number) => {
    onUpdateSettings({
      ...settings,
      weights: { ...settings.weights, [k]: val },
    });
  };

  const updateIndicatorParam = (k: keyof IndicatorParams, val: number) => {
    onUpdateSettings({
      ...settings,
      indicatorParams: { ...settings.indicatorParams, [k]: val },
    });
  };

  // Non-clipping Equity Curve SVG geometry inside 600x120 viewBox
  const equityChart = useMemo(() => {
    const curve = backtestResult?.equityCurve || [];
    if (curve.length < 2) return null;

    const values = curve.map((p) => p.equity);
    const minEq = Math.min(...values, 100);
    const maxEq = Math.max(...values, 100);
    const rawSpan = maxEq - minEq;
    const pad = Math.max(rawSpan * 0.12, 0.5);
    const low = minEq - pad;
    const high = maxEq + pad;
    const span = Math.max(high - low, 1);

    const topY = 10;
    const innerH = 98; // y stays strictly within [10, 108]
    const toY = (val: number) => topY + innerH - ((val - low) / span) * innerH;

    const pts = curve.map((p, idx) => {
      const x = (idx / (curve.length - 1)) * 592 + 4;
      const y = toY(p.equity);
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    });

    const linePath = pts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x},${pt.y}`).join(' ');
    const areaPath = `${linePath} L${pts[pts.length - 1].x},112 L${pts[0].x},112 Z`;
    const baselineY = Number(Math.max(8, Math.min(110, toY(100))).toFixed(1));
    const lastEq = values[values.length - 1];

    return {
      linePath,
      areaPath,
      baselineY,
      minEq: Number(minEq.toFixed(2)),
      maxEq: Number(maxEq.toFixed(2)),
      lastEq: Number(lastEq.toFixed(2)),
      isPositive: lastEq >= 100,
    };
  }, [backtestResult]);

  const symbolOptions = useMemo(() => {
    const base = allSymbols && allSymbols.length > 0 ? allSymbols.slice(0, 40) : [symbol];
    return base.includes(symbol) ? base : [symbol, ...base];
  }, [allSymbols, symbol]);

  return (
    <div className="space-y-4">
      {/* Header, Symbol/TF Selector & Actions */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Kalibrasyon & Walk-Forward Backtest ({symbol} · {timeframe})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              TDI Pro + EarlyPulse + 5P Diverjans + Supertrend/UT Bot + Makro Rejim birleşik motoru; {candles.length} geçmiş mumda komisyon (%0.10) ve kademeli TP1/Breakeven disipliniyle ölçülür.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={run20TokenGlobalCalibration}
              disabled={multiCalProgress.running}
              className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
            >
              <Shuffle className={`w-3.5 h-3.5 ${multiCalProgress.running ? 'animate-spin' : ''}`} />
              <span>
                {multiCalProgress.running
                  ? `20 Token Taranıyor (${multiCalProgress.done}/${multiCalProgress.total})`
                  : 'Top 20 Rastgele Tokenle Kalibre Et & Sabitle'}
              </span>
            </button>
            <button
              type="button"
              onClick={runBacktest}
              className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Backtest Çalıştır</span>
            </button>
            <button
              type="button"
              onClick={runOptimization}
              className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-sky-500/40 text-sky-500 hover:bg-sky-500/10 text-xs font-semibold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Tek Parite Optimize</span>
            </button>
          </div>
        </div>

        {multiCalProgress.running && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>Yüksek Hacimli 20 Rastgele Token Kalibrasyonu: {multiCalProgress.currentSymbol}</span>
              <span>
                {multiCalProgress.done}/{multiCalProgress.total}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${Math.round((multiCalProgress.done / Math.max(1, multiCalProgress.total)) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {(onSelectSymbol || onSelectTimeframe) && (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
              <div className="flex items-center justify-between gap-2">
                {onSelectSymbol && (
                  <select
                    aria-label="Backtest Paritesi"
                    value={symbol}
                    onChange={(e) => onSelectSymbol(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] text-xs font-mono font-semibold text-slate-800 dark:text-slate-100"
                  >
                    {symbolOptions.map((sym) => (
                      <option key={sym} value={sym}>
                        {sym}
                      </option>
                    ))}
                  </select>
                )}

                <div className="sm:hidden text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Makro:{' '}
                  <span
                    className={
                      macroBiasNorm > 0.12
                        ? 'text-emerald-500 font-bold'
                        : macroBiasNorm < -0.12
                        ? 'text-rose-500 font-bold'
                        : 'text-slate-400 font-semibold'
                    }
                  >
                    {macroBiasNorm >= 0 ? '+' : ''}
                    {Math.round(macroBiasNorm * 100)}%
                  </span>
                </div>
              </div>

              {onSelectTimeframe && (
                <div className="grid grid-cols-5 sm:flex items-center gap-1 w-full sm:w-auto">
                  {CALIBRATION_TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => onSelectTimeframe(tf)}
                      className={`py-1.5 sm:px-2.5 rounded-md text-center text-xs font-mono font-semibold cursor-pointer transition-colors ${
                        timeframe === tf
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="hidden sm:block text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
              Makro Rejim Etkisi:{' '}
              <span
                className={
                  macroBiasNorm > 0.12
                    ? 'text-emerald-500 font-bold'
                    : macroBiasNorm < -0.12
                    ? 'text-rose-500 font-bold'
                    : 'text-slate-400 font-semibold'
                }
              >
                {macroBiasNorm >= 0 ? '+' : ''}
                {Math.round(macroBiasNorm * 100)}%
              </span>
            </div>
          </div>
        )}
      </div>

      {statusNote && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            statusNote.kind === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : statusNote.kind === 'warn'
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
              : 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400'
          }`}
        >
          {statusNote.text}
        </div>
      )}

      {/* Pinned 20-Token Global Calibration Banner & Breakdown */}
      {globalCalibration && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Lock className="w-4 h-4 text-emerald-500 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                  <span>Sabitlenmiş Genel Sinyalizasyon Ayarı</span>
                  <span className="text-[10.5px] font-mono text-emerald-500">
                    ({globalCalibration.tokenCount}
                    {globalCalibration.requestedTokenCount ? `/${globalCalibration.requestedTokenCount}` : ''} Token ·{' '}
                    {globalCalibration.timeframe})
                  </span>
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                      globalCalibration.verificationStatus === 'DOĞRULANDI'
                        ? 'border-emerald-500/35 text-emerald-500 bg-emerald-500/10'
                        : globalCalibration.verificationStatus === 'KÂRLI_DOĞRULANMADI'
                        ? 'border-amber-500/35 text-amber-500 bg-amber-500/10'
                        : 'border-rose-500/35 text-rose-500 bg-rose-500/10'
                    }`}
                  >
                    {globalCalibration.verificationStatus === 'KÂRLI_DOĞRULANMADI'
                      ? 'KÂRLI (DOĞRULANMADI)'
                      : globalCalibration.verificationStatus || 'ADAY ÖNAYAR'}
                  </span>
                  {globalCalibration.evaluationMode === 'RESEARCH_REPLAY' && (
                    <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      · Araştırma Tekrarı
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Havuz Başarısı: <strong className="text-emerald-500">%{globalCalibration.pooledWinRate}</strong> · OOS:{' '}
                  <strong>%{globalCalibration.pooledOutOfSampleWinRate}</strong> · {globalCalibration.pooledTrades} İşlem · PF{' '}
                  <strong>{globalCalibration.pooledProfitFactor ?? '—'}</strong> · Ort. Net{' '}
                  <strong className={globalCalibration.pooledNetReturnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                    {globalCalibration.pooledNetReturnPct >= 0 ? '+' : ''}
                    {globalCalibration.pooledNetReturnPct}%
                  </strong>
                  {globalCalibration.pooledTrades < 30 ? ' · YETERSİZ ÖRNEKLEM (<30)' : ''}
                </div>
                {globalCalibration.droppedTokens && globalCalibration.droppedTokens.length > 0 && (
                  <div className="text-[10px] font-mono text-amber-500 mt-0.5">
                    {globalCalibration.droppedTokens.length} token yetersiz mum nedeniyle elendi:{' '}
                    {globalCalibration.droppedTokens.map((d) => d.symbol).join(', ')}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {globalCalibration.tokenResults.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowTokenDetails((v) => !v)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {showTokenDetails ? 'Listeyi Gizle' : `20 Token Raporu (${globalCalibration.tokenResults.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  clearGlobalCalibration();
                  setGlobalCalibration(null);
                  setStatusNote({
                    kind: 'info',
                    text: 'Sabitlenmiş genel kalibrasyon kilidi kaldırıldı.',
                  });
                }}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[10.5px] font-mono text-slate-500 hover:text-rose-500 cursor-pointer"
              >
                Kilidi Kaldır
              </button>
            </div>
          </div>

          {showTokenDetails && globalCalibration.tokenResults.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b101b]">
              <table className="w-full text-[11px] font-mono tabular-nums whitespace-nowrap">
                <thead className="bg-slate-50 dark:bg-[#0f1626] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-2.5 py-1.5">#</th>
                    <th className="text-left px-2.5 py-1.5">Token</th>
                    <th className="text-right px-2.5 py-1.5">İşlem</th>
                    <th className="text-right px-2.5 py-1.5">Başarı %</th>
                    <th className="text-right px-2.5 py-1.5">OOS %</th>
                    <th className="text-right px-2.5 py-1.5">PF</th>
                    <th className="text-right px-2.5 py-1.5">Net %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {globalCalibration.tokenResults.map((tr, i) => (
                    <tr
                      key={tr.symbol}
                      onClick={() => onSelectSymbol?.(tr.symbol)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                    >
                      <td className="px-2.5 py-1.5 text-slate-400">{i + 1}</td>
                      <td className="px-2.5 py-1.5 font-bold text-slate-800 dark:text-slate-100">{tr.symbol}</td>
                      <td className="px-2.5 py-1.5 text-right">{tr.trades}</td>
                      <td
                        className={`px-2.5 py-1.5 text-right font-bold ${
                          tr.trades === 0
                            ? 'text-slate-400'
                            : tr.winRate >= 70
                            ? 'text-emerald-500'
                            : 'text-amber-500'
                        }`}
                      >
                        {tr.trades > 0 ? `%${tr.winRate}` : '—'}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-slate-500">
                        {tr.trades > 0 ? `%${tr.outOfSampleWinRate}` : '—'}
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        {tr.trades > 0 && tr.profitFactor !== null ? tr.profitFactor : '—'}
                      </td>
                      <td
                        className={`px-2.5 py-1.5 text-right font-semibold ${
                          tr.netReturnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {tr.netReturnPct >= 0 ? '+' : ''}
                        {tr.netReturnPct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Backtest KPIs & Statistical Verification Banner */}
      {backtestResult ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-3.5 py-2 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`font-bold px-2 py-0.5 rounded border ${
                  backtestResult.verificationStatus === 'DOĞRULANDI'
                    ? 'border-emerald-500/35 text-emerald-500 bg-emerald-500/10'
                    : backtestResult.verificationStatus === 'KÂRLI_DOĞRULANMADI'
                    ? 'border-amber-500/35 text-amber-500 bg-amber-500/10'
                    : 'border-rose-500/35 text-rose-500 bg-rose-500/10'
                }`}
              >
                {backtestResult.verificationStatus === 'KÂRLI_DOĞRULANMADI'
                  ? 'KÂRLI (DOĞRULANMADI)'
                  : backtestResult.verificationStatus ?? 'DOĞRULANMADI'}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                {backtestResult.evaluationMode === 'RESEARCH_REPLAY'
                  ? 'Araştırma Tekrarı · Kalibre Aday'
                  : 'Canlı Kayıt'}
                {backtestResult.purgedWalkForward ? ` · Purged WF (${backtestResult.purgeBars ?? 6} bar)` : ''}
              </span>
              {backtestResult.isInsufficientSample && (
                <span className="font-bold text-amber-500">· YETERSİZ ÖRNEKLEM (&lt;30)</span>
              )}
            </div>
            {backtestResult.failingCriteria && backtestResult.failingCriteria.length > 0 && (
              <span className="text-[10.5px] text-amber-500 truncate max-w-full">
                Eksik Kriter: {backtestResult.failingCriteria.join(' · ')}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
            {[
              {
                lbl: 'İşlem Sayısı',
                val: `${backtestResult.totalTrades}`,
                tone: backtestResult.totalTrades < 30 ? 'warn' : 'neutral',
              },
              {
                lbl: 'Başarı Oranı',
                val: `%${backtestResult.winRate}`,
                tone:
                  backtestResult.totalTrades === 0
                    ? 'neutral'
                    : backtestResult.winRate >= 70
                    ? 'good'
                    : backtestResult.winRate >= 55
                    ? 'warn'
                    : 'bad',
              },
              {
                lbl: 'In-Sample',
                val: `%${backtestResult.inSampleWinRate}`,
                tone: backtestResult.inSampleWinRate >= 70 ? 'good' : 'neutral',
              },
              {
                lbl: 'Out-of-Sample',
                val: `%${backtestResult.outOfSampleWinRate}`,
                tone: backtestResult.outOfSampleWinRate >= 70 ? 'good' : 'neutral',
              },
              {
                lbl: 'Profit Factor',
                val: backtestResult.profitFactor !== null ? `${backtestResult.profitFactor}` : '—',
                tone:
                  backtestResult.profitFactor === null
                    ? backtestResult.wins > 0
                      ? 'good'
                      : 'neutral'
                    : backtestResult.profitFactor >= 1.5
                    ? 'good'
                    : backtestResult.profitFactor >= 1
                    ? 'neutral'
                    : 'bad',
              },
              {
                lbl: 'Beklenti (R)',
                val: `${backtestResult.expectancyR}R`,
                tone: backtestResult.expectancyR > 0 ? 'good' : backtestResult.expectancyR < 0 ? 'bad' : 'neutral',
              },
              { lbl: 'Max Drawdown', val: `%${backtestResult.maxDrawdownPct}`, tone: 'neutral' },
              {
                lbl: 'Net Getiri',
                val: `%${backtestResult.netReturnPct}`,
                tone: backtestResult.netReturnPct > 0 ? 'good' : backtestResult.netReturnPct < 0 ? 'bad' : 'neutral',
              },
            ].map(({ lbl, val, tone }) => (
              <div
                key={lbl}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3"
              >
                <div className="text-[11px] text-slate-500">{lbl}</div>
                <div
                  className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                    tone === 'good'
                      ? 'text-emerald-500'
                      : tone === 'warn'
                      ? 'text-amber-500'
                      : tone === 'bad'
                      ? 'text-rose-500'
                      : ''
                  }`}
                >
                  {val}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 text-xs text-slate-500">
          Backtest verisi hesaplanıyor veya seçili parite için yeterli mum yok (en az 120 mum gerekli, mevcut: {candles.length}).
        </div>
      )}

      {/* Equity Curve + Weight & Chart Calibration Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold tracking-wide text-slate-500">SERMAYE EĞRİSİ (1.5% RİSK MODELİ)</h3>
            <span className="font-mono text-xs text-slate-400">
              {backtestResult && backtestResult.totalTrades < 30
                ? 'Sharpe — (Örneklem < 30)'
                : `Sharpe ${backtestResult?.sharpeRatio ?? 0}`}
            </span>
          </div>
          {equityChart ? (
            <div className="space-y-1.5">
              <svg
                viewBox="0 0 600 120"
                preserveAspectRatio="none"
                className="w-full h-36 bg-slate-50 dark:bg-[#090d16] rounded-lg border border-slate-200/70 dark:border-slate-800/80"
              >
                <defs>
                  <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={equityChart.isPositive ? '#10b981' : '#f43f5e'} stopOpacity="0.28" />
                    <stop offset="100%" stopColor={equityChart.isPositive ? '#10b981' : '#f43f5e'} stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                <line
                  x1="0"
                  y1={equityChart.baselineY}
                  x2="600"
                  y2={equityChart.baselineY}
                  stroke="rgba(148,163,184,0.35)"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                <path d={equityChart.areaPath} fill="url(#eqFill)" />
                <path
                  d={equityChart.linePath}
                  fill="none"
                  stroke={equityChart.isPositive ? '#10b981' : '#0ea5e9'}
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </svg>
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-mono text-slate-400">
                <span>Dip: ${equityChart.minEq}</span>
                <span>Başlangıç: $100.00</span>
                <span className={equityChart.isPositive ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                  Bitiş: ${equityChart.lastEq} (Zirve: ${equityChart.maxEq})
                </span>
              </div>
            </div>
          ) : (
            <div className="h-36 flex items-center justify-center text-xs text-slate-500">
              Eğri için en az 2 backtest işlemi gerekiyor.
            </div>
          )}

          {/* Live Ledger Summary */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <span>Canlı Sinyal Defteri: {ledgerStats.total} kayıt ({ledgerStats.open} açık)</span>
            <span>
              Gerçekleşen Başarı: <strong>%{ledgerStats.winRate}</strong> · Net: <strong>{ledgerStats.totalR}R</strong>
            </span>
          </div>
        </div>

        {/* Layer Weights & Direct Chart Indicator Calibration */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold tracking-wide text-slate-500">KATMAN AĞIRLIKLARI & EŞİK DEĞERLERİ</h3>
              {backtestResult && (
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                  Canlı Önizleme:{' '}
                  <strong className={backtestResult.winRate >= 70 ? 'text-emerald-500' : 'text-amber-500'}>
                    Başarı %{backtestResult.winRate}
                  </strong>
                  {' · '}PF <strong>{backtestResult.profitFactor ?? '—'}</strong>
                  {' · '}
                  {backtestResult.totalTrades} işlem{backtestResult.totalTrades < 30 ? ' (<30)' : ''}
                  {' · '}
                  <strong className={backtestResult.netReturnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                    {backtestResult.netReturnPct >= 0 ? '+' : ''}
                    {backtestResult.netReturnPct}%
                  </strong>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-mono text-slate-400">Eşik: %{settings.confidenceThreshold}</span>
              <button
                type="button"
                onClick={pinCurrentAsGlobalBaseline}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-500/40 bg-emerald-500/10 text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
                title="Mevcut ayarları tüm uygulama için sabit genel varsayılan yap"
              >
                <CheckCircle2 className="w-3 h-3" />
                <span>Genel Olarak Sabitle</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const pinned = loadGlobalCalibration();
                  if (pinned) {
                    onUpdateSettings({
                      ...settings,
                      confidenceThreshold: pinned.confidenceThreshold,
                      weights: { ...pinned.weights },
                      indicatorParams: { ...pinned.indicatorParams },
                    });
                    setStatusNote({
                      kind: 'success',
                      text: `Sabitlenmiş ${pinned.tokenCount}-token kalibrasyon ayarlarına geri dönüldü.`,
                    });
                  } else {
                    onUpdateSettings({
                      ...settings,
                      confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
                      weights: { ...DEFAULT_SETTINGS.weights },
                      indicatorParams: { ...DEFAULT_SETTINGS.indicatorParams },
                    });
                    setStatusNote({
                      kind: 'info',
                      text: 'Tüm katman ağırlıkları ve indikatör eşikleri kalibreli varsayılan değerlere döndürüldü.',
                    });
                  }
                }}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Varsayılan
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {(
              [
                ['trendB', 'B. Trend Katmanı', 40],
                ['momentumC', 'C. Momentum / TDI / BUB3', 45],
                ['volumeD', 'D. Hacim / CVD / OBV', 35],
                ['derivativesE', 'E. Vadeli Türev', 30],
                ['contextF', 'F. HTF & Makro', 30],
                ['whaleG', 'G. Balina / Smart Money', 25],
                ['orderFlowH', 'H. Order Book Akışı', 25],
                ['onChainI', 'I. On-Chain Döngü', 20],
              ] as [keyof LayerWeights, string, number][]
            ).map(([k, lbl, max]) => (
              <label key={k} className="space-y-1 block">
                <div className="flex justify-between font-mono">
                  <span className="text-slate-600 dark:text-slate-300">{lbl}</span>
                  <span className="font-bold">{settings.weights[k]}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={max}
                  value={settings.weights[k]}
                  onChange={(e) => updateWeight(k, Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </label>
            ))}
          </div>

          {/* Direct Live Chart Indicator Calibration */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-500">
                <Sliders className="w-3.5 h-3.5 text-sky-500" />
                <span>CANLI GRAFİK İNDİKATÖR KALİBRASYONU</span>
              </div>
              <span className="text-[10px] font-mono text-emerald-500">Backtest & Grafiğe Anlık Yansır</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1 block">
                <div className="flex justify-between font-mono">
                  <span className="text-slate-600 dark:text-slate-300">ATR Stop Çarpanı</span>
                  <span className="font-bold">{settings.indicatorParams.atrMultiplier}x</span>
                </div>
                <input
                  type="range"
                  min={1.4}
                  max={2.6}
                  step={0.1}
                  value={settings.indicatorParams.atrMultiplier}
                  onChange={(e) => updateIndicatorParam('atrMultiplier', Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between font-mono">
                  <span className="text-slate-600 dark:text-slate-300">NW Bant Genişliği</span>
                  <span className="font-bold">{settings.indicatorParams.nwBandwidth}</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={14}
                  step={0.5}
                  value={settings.indicatorParams.nwBandwidth}
                  onChange={(e) => updateIndicatorParam('nwBandwidth', Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between font-mono">
                  <span className="text-slate-600 dark:text-slate-300">NW Zarf Çarpanı</span>
                  <span className="font-bold">{settings.indicatorParams.nwMultiplier}</span>
                </div>
                <input
                  type="range"
                  min={1.5}
                  max={3.5}
                  step={0.1}
                  value={settings.indicatorParams.nwMultiplier}
                  onChange={(e) => updateIndicatorParam('nwMultiplier', Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between font-mono">
                  <span className="text-slate-600 dark:text-slate-300">Sinyal Güven Eşiği</span>
                  <span className="font-bold">%{settings.confidenceThreshold}</span>
                </div>
                <input
                  type="range"
                  min={62}
                  max={86}
                  step={1}
                  value={settings.confidenceThreshold}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, confidenceThreshold: Number(e.target.value) })
                  }
                  className="w-full accent-sky-500"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between font-mono">
                  <span className="text-slate-600 dark:text-slate-300">BUB3 / Erken Uyarı Yumuşatma</span>
                  <span className="font-bold">{settings.indicatorParams.bub3Smoothing}</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={6}
                  step={1}
                  value={settings.indicatorParams.bub3Smoothing}
                  onChange={(e) => updateIndicatorParam('bub3Smoothing', Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between font-mono">
                  <span className="text-slate-600 dark:text-slate-300">İşaretler Arası Min. Mum</span>
                  <span className="font-bold">{settings.indicatorParams.minBarsBetweenMarkers}</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={12}
                  step={1}
                  value={settings.indicatorParams.minBarsBetweenMarkers}
                  onChange={(e) => updateIndicatorParam('minBarsBetweenMarkers', Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Platt Probability Calibration & Historical Signal Audit (SignalManager Feedback Loop) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-800 dark:text-slate-100 uppercase">
              <ClipboardCheck className="w-4 h-4 text-sky-500" />
              <span>Geçmiş Sinyal Doğrulama &amp; Olasılık Kalibrasyonu (SignalManager)</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Kaydedilen sinyaller gerçekleşen OHLC mumlarıyla (MFE/MAE) denetlenir; DOĞRU / KISMİ DOĞRU / HATALI teşhisi kalibrasyona geri beslenir.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={runHistoricalSignalAudit}
              disabled={auditingLedger || ledger.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 disabled:opacity-50 text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${auditingLedger ? 'animate-spin' : ''}`} />
              <span>{auditingLedger ? 'Denetleniyor...' : 'Geçmiş Sinyalleri Doğrula & Analiz Et'}</span>
            </button>
            <button
              type="button"
              onClick={runFeedbackCalibration}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Geçmiş + Backtest Oto-Kalibre Et</span>
            </button>
          </div>
        </div>

        {auditStatusNote && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-mono text-sky-600 dark:text-sky-300">
            {auditStatusNote}
          </div>
        )}

        {/* Audit KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] p-2.5">
            <div className="text-[10.5px] text-slate-500">Kayıtlı Sinyal</div>
            <div className="font-mono font-bold text-sm mt-0.5">
              {ledgerAuditSummary.total}{' '}
              <span className="text-[11px] font-normal text-slate-400">({ledgerAuditSummary.openCount} açık)</span>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] p-2.5">
            <div className="text-[10.5px] text-slate-500">Canlı Doğruluk</div>
            <div
              className={`font-mono font-bold text-sm mt-0.5 ${
                ledgerAuditSummary.accuracyPct >= 65
                  ? 'text-emerald-500'
                  : ledgerAuditSummary.accuracyPct >= 50
                  ? 'text-amber-500'
                  : ledgerAuditSummary.total === 0
                  ? ''
                  : 'text-rose-500'
              }`}
            >
              %{ledgerAuditSummary.accuracyPct}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] p-2.5">
            <div className="text-[10.5px] text-slate-500">Doğru / Kısmi / Hatalı</div>
            <div className="font-mono font-bold text-sm mt-0.5 tabular-nums">
              <span className="text-emerald-500">{ledgerAuditSummary.correctCount}</span>
              <span className="text-slate-400"> / </span>
              <span className="text-amber-500">{ledgerAuditSummary.partialCount}</span>
              <span className="text-slate-400"> / </span>
              <span className="text-rose-500">{ledgerAuditSummary.wrongCount}</span>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] p-2.5">
            <div className="text-[10.5px] text-slate-500">Gerçekleşen Net R</div>
            <div
              className={`font-mono font-bold text-sm mt-0.5 ${
                ledgerAuditSummary.netR >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {ledgerAuditSummary.netR >= 0 ? '+' : ''}
              {ledgerAuditSummary.netR}R
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] p-2.5">
            <div className="text-[10.5px] text-slate-500">Ort. MFE / MAE</div>
            <div className="font-mono font-bold text-sm mt-0.5 tabular-nums">
              <span className="text-emerald-500">+{ledgerAuditSummary.avgMfeR}R</span>
              <span className="text-slate-400"> / </span>
              <span className="text-rose-500">-{ledgerAuditSummary.avgMaeR}R</span>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] p-2.5">
            <div className="text-[10.5px] text-slate-500">Platt Brier Skor</div>
            <div
              className={`font-mono font-bold text-sm mt-0.5 ${
                activeProbModel?.beatsBaseline ? 'text-emerald-500' : 'text-amber-500'
              }`}
            >
              {activeProbModel ? activeProbModel.brierScore.toFixed(4) : '—'}
            </div>
          </div>
        </div>

        {/* Platt Calibration Reliability Curve + Factor Accuracy */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Reliability Curve */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0b101b] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                PLATT OLASILIK KALİBRASYON EĞRİSİ
              </span>
              {activeProbModel ? (
                <span className="font-mono text-[11px]">
                  N={activeProbModel.sampleCount} · BSS{' '}
                  <strong className={activeProbModel.beatsBaseline ? 'text-emerald-500' : 'text-amber-500'}>
                    {(activeProbModel.brierSkillScore * 100).toFixed(1)}%
                  </strong>{' '}
                  ({activeProbModel.beatsBaseline ? 'Bazı Geçti' : 'Örneklem Artıyor'})
                </span>
              ) : (
                <span className="text-[11px] font-mono text-slate-400">Henüz kalibre edilmedi</span>
              )}
            </div>

            {activeProbModel && activeProbModel.bins.some((b) => b.count > 0) ? (
              <div className="space-y-1.5">
                {activeProbModel.bins
                  .filter((b) => b.count > 0)
                  .map((b) => {
                    const predPct = Math.round(b.meanPredicted * 100);
                    const empPct = Math.round(b.empiricalWinRate * 100);
                    return (
                      <div key={b.binIndex} className="space-y-0.5 text-[10.5px] font-mono">
                        <div className="flex items-center justify-between text-slate-500">
                          <span>
                            Kova %{(b.low * 100).toFixed(0)}–%{(b.high * 100).toFixed(0)} (n={b.count})
                          </span>
                          <span>
                            Tahmin <strong>%{predPct}</strong> vs Gerçek{' '}
                            <strong className={empPct >= predPct - 6 ? 'text-emerald-500' : 'text-amber-500'}>
                              %{empPct}
                            </strong>
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden relative">
                          <div
                            className="h-full bg-sky-500/45 absolute left-0 top-0"
                            style={{ width: `${Math.min(100, predPct)}%` }}
                          />
                          <div
                            className="h-full bg-emerald-500 absolute left-0 top-0 opacity-80"
                            style={{ width: `${Math.min(100, empPct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-4 text-center">
                Kalibrasyon eğrisi görmek için Backtest çalıştırın veya geçmiş sinyalleri doğrulayın.
              </div>
            )}
          </div>

          {/* Evidence Factor Accuracy Matrix + Top Failure Causes */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0b101b] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                KANIT &amp; İNDİKATÖR İSABET MATRİSİ
              </span>
              <span className="text-[11px] font-mono text-slate-400">Canlı Defter</span>
            </div>

            {ledgerAuditSummary.evidencePerformance.length > 0 ? (
              <div className="max-h-40 overflow-auto space-y-1 text-[11px] font-mono">
                {ledgerAuditSummary.evidencePerformance.slice(0, 7).map((ep) => (
                  <div
                    key={ep.factor}
                    className="flex items-center justify-between gap-2 rounded border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-2.5 py-1"
                  >
                    <span className="truncate text-slate-700 dark:text-slate-200">{ep.factor}</span>
                    <span className="shrink-0 tabular-nums">
                      <span className={ep.accuracyPct >= 60 ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                        %{ep.accuracyPct}
                      </span>{' '}
                      <span className="text-slate-400">
                        ({ep.correct}/{ep.total}) · {ep.avgR >= 0 ? '+' : ''}
                        {ep.avgR}R
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-4 text-center">
                Sonuçlanmış canlı sinyaller biriktikçe faktör bazlı doğruluk oranları listelenir.
              </div>
            )}

            {ledgerAuditSummary.topFailureReasons.length > 0 && (
              <div className="pt-1 border-t border-slate-200 dark:border-slate-800 text-[10.5px] font-mono text-rose-500">
                Başlıca Hata Nedenleri:{' '}
                {ledgerAuditSummary.topFailureReasons.map((f) => `${f.tag} (${f.count})`).join(' · ')}
              </div>
            )}
          </div>
        </div>

        {/* Historical Audited Signals Table */}
        {ledger.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-[11px] font-mono tabular-nums whitespace-nowrap">
              <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-2.5 py-2">Parite / TF</th>
                  <th className="text-left px-2.5 py-2">Sinyal</th>
                  <th className="text-right px-2.5 py-2">Giriş / SL / TP1</th>
                  <th className="text-right px-2.5 py-2">Durum (R)</th>
                  <th className="text-right px-2.5 py-2">MFE / MAE</th>
                  <th className="text-left px-2.5 py-2">Değerlendirme</th>
                  <th className="text-left px-2.5 py-2">Teşhis / Kök Neden</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {ledger.slice(0, 20).map((sig) => {
                  const v = sig.audit?.verdict || (sig.status === 'AÇIK' ? 'BEKLİYOR' : sig.resultR > 0 ? 'DOĞRU' : 'HATALI');
                  const vColor =
                    v === 'DOĞRU'
                      ? 'text-emerald-500'
                      : v === 'KISMİ DOĞRU'
                      ? 'text-amber-500'
                      : v === 'HATALI'
                      ? 'text-rose-500'
                      : 'text-slate-400';
                  return (
                    <tr
                      key={sig.id}
                      onClick={() => onSelectSymbol?.(sig.symbol)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                      title={sig.audit?.lessonNote || ''}
                    >
                      <td className="px-2.5 py-1.5">
                        <span className="font-bold text-slate-800 dark:text-slate-100">{sig.symbol}</span>{' '}
                        <span className="text-slate-400">({sig.timeframe})</span>
                        <div className="text-[10px] text-slate-400">{formatShortDateTime(sig.time)}</div>
                      </td>
                      <td className={`px-2.5 py-1.5 font-bold ${sig.direction === 'AL' ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {sig.direction} %{sig.confidence}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-slate-600 dark:text-slate-300">
                        ${formatPrice(sig.entryPrice)} / ${formatPrice(sig.stopLoss)} / ${formatPrice(sig.tp1)}
                      </td>
                      <td className={`px-2.5 py-1.5 text-right font-semibold ${sig.resultR > 0 ? 'text-emerald-500' : sig.resultR < 0 ? 'text-rose-500' : 'text-slate-400'}`}>
                        {sig.status} ({sig.resultR >= 0 ? '+' : ''}
                        {sig.resultR}R)
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        {sig.audit ? (
                          <>
                            <span className="text-emerald-500">+{sig.audit.mfeR}R</span>
                            <span className="text-slate-400"> / </span>
                            <span className="text-rose-500">-{sig.audit.maeR}R</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={`px-2.5 py-1.5 font-bold ${vColor}`}>{v}</td>
                      <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                        {sig.audit ? `${sig.audit.rootCauseTag} — ${sig.audit.lessonNote}` : sig.reasons[0] || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Backtest Trades */}
      {backtestResult && backtestResult.trades.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-500">
            SON BACKTEST İŞLEMLERİ
          </div>
          <table className="w-full text-xs font-mono tabular-nums whitespace-nowrap">
            <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-3 py-2">Giriş</th>
                <th className="text-left px-3 py-2">Yön</th>
                <th className="text-right px-3 py-2">Giriş Fiyatı</th>
                <th className="text-right px-3 py-2">Çıkış Fiyatı</th>
                <th className="text-right px-3 py-2">Sonuç</th>
                <th className="text-right px-3 py-2">Net %</th>
                <th className="text-right px-3 py-2">R</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {backtestResult.trades.slice(0, 15).map((t, i) => (
                <tr key={`${t.entryTime}-${i}`}>
                  <td className="px-3 py-2 text-slate-500">{formatShortDateTime(t.entryTime)}</td>
                  <td className={`px-3 py-2 font-bold ${t.direction === 'AL' ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {t.direction}
                  </td>
                  <td className="px-3 py-2 text-right">${formatPrice(t.entryPrice)}</td>
                  <td className="px-3 py-2 text-right">${formatPrice(t.exitPrice)}</td>
                  <td className="px-3 py-2 text-right">{t.outcome}</td>
                  <td className={`px-3 py-2 text-right ${t.pnlPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {t.pnlPct >= 0 ? '+' : ''}
                    {t.pnlPct}%
                  </td>
                  <td className={`px-3 py-2 text-right font-bold ${t.rMultiple >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {t.rMultiple >= 0 ? '+' : ''}
                    {t.rMultiple}R
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
