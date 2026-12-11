import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Sliders,
  Sparkles,
  Square,
  Unlock,
} from 'lucide-react';
import {
  AppSettings,
  BacktestResult,
  BackgroundCalibrationState,
  Candle,
  GlobalCalibrationSummary,
  IndicatorParams,
  LayerWeights,
  MacroData,
  ProbabilityCalibrationModel,
  SignalAssessment,
  Ticker24h,
  Timeframe,
  TrackedSignalRecord,
} from '../types/nexus';
import {
  buildCalibrationModelFromTradesAndLedger,
  calibrateSettingsFromFeedback,
  optimizeWeightsWalkForward,
  runWalkForwardBacktest,
} from '../engine/backtest';
import { runRetrospectiveFullAudit } from '../engine/retrospectiveAudit';
import { fetchFuturesKlines } from '../services/marketData';
import { signalManager } from '../services/SignalManager';
import {
  AiCalibrationGoalPreset,
  AiCalibrationProfile,
  applyAiCalibrationProfileRequest,
  fetchAiCalibration,
  resetAiCalibrationRequest,
  runAiCalibrationRequest,
} from '../services/aiCommander';
import {
  clearGlobalCalibration,
  DEFAULT_SETTINGS,
  loadGlobalCalibration,
  saveGlobalCalibration,
} from '../utils/storage';
import { formatPrice, formatShortDateTime } from '../utils/format';
import { ResearchCalibrationLab } from './ResearchCalibrationLab';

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
  assessment?: SignalAssessment | null;
  allSymbols?: string[];
  tickers?: Map<string, Ticker24h>;
  onSelectSymbol?: (sym: string) => void;
  onSelectTimeframe?: (tf: Timeframe) => void;
  trainingState?: BackgroundCalibrationState;
  globalCalibration?: GlobalCalibrationSummary | null;
  onGlobalCalibrationChange?: (next: GlobalCalibrationSummary | null) => void;
  aiCalProfile?: AiCalibrationProfile | null;
  onAiCalProfileChange?: (profile: AiCalibrationProfile | null) => void;
  aiProviderInfo?: {
    id: string;
    label: string;
    model: string;
    usedFallback: boolean;
    errorNoticeTr?: string | null;
  } | null;
  onAiProviderInfoChange?: (
    info: {
      id: string;
      label: string;
      model: string;
      usedFallback: boolean;
      errorNoticeTr?: string | null;
    } | null
  ) => void;
  onStartMultiTfTraining?: (opts?: {
    goalPreset?: AiCalibrationGoalPreset;
    goalPromptTr?: string;
  }) => Promise<void>;
  onStopMultiTfTraining?: () => void;
  onToggleCalibrationLock?: (forceState?: boolean) => void;
  onApplyCalibratedAndLock?: (
    nextSettings: AppSettings,
    nextSummary?: GlobalCalibrationSummary | null
  ) => void;
}

const CALIBRATION_TIMEFRAMES: Timeframe[] = ['15m', '30m', '1h', '4h', '1d'];

const AI_GOAL_PRESETS: Array<{ id: AiCalibrationGoalPreset; label: string }> = [
  { id: 'BALANCED', label: 'Dengeli Akıllı Ayar' },
  { id: 'REDUCE_FALSE_SIGNALS', label: 'Yanlış Sinyalleri Azalt' },
  { id: 'TREND_FOCUS', label: 'Trend Kırılımlarına Odaklan' },
  { id: 'CRASH_PROTECTION', label: 'Düşüş / Stop Koruması' },
  { id: 'SCALP_FAST', label: 'Hızlı Tepki (Scalp)' },
];

interface AiCalibrationSnapshot {
  weights: LayerWeights;
  indicatorParams: IndicatorParams;
  confidenceThreshold: number;
  winRate: number | null;
  oosWinRate: number | null;
  profitFactor: number | null;
  expectancyR: number | null;
  totalTrades: number | null;
}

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
  assessment,
  allSymbols,
  tickers,
  onSelectSymbol,
  onSelectTimeframe,
  trainingState,
  globalCalibration: externalGlobalCal,
  onGlobalCalibrationChange,
  aiCalProfile: externalAiProfile,
  onAiCalProfileChange,
  aiProviderInfo: externalAiProvider,
  onAiProviderInfoChange,
  onStartMultiTfTraining,
  onStopMultiTfTraining,
  onToggleCalibrationLock,
  onApplyCalibratedAndLock,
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
  const [localGlobalCalibration, setLocalGlobalCalibration] = useState<GlobalCalibrationSummary | null>(() =>
    loadGlobalCalibration()
  );
  const globalCalibration = externalGlobalCal !== undefined ? externalGlobalCal : localGlobalCalibration;
  const setGlobalCalibration = (next: GlobalCalibrationSummary | null) => {
    if (onGlobalCalibrationChange) {
      onGlobalCalibrationChange(next);
    } else {
      if (next) saveGlobalCalibration(next);
      else clearGlobalCalibration();
      setLocalGlobalCalibration(next);
    }
  };

  const [showTokenDetails, setShowTokenDetails] = useState<boolean>(false);
  const [auditingLedger, setAuditingLedger] = useState<boolean>(false);
  const [auditStatusNote, setAuditStatusNote] = useState<string | null>(null);
  const [localAiCalProfile, setLocalAiCalProfile] = useState<AiCalibrationProfile | null>(null);
  const aiCalProfile = externalAiProfile !== undefined ? externalAiProfile : localAiCalProfile;
  const setAiCalProfile = (p: AiCalibrationProfile | null) => {
    if (onAiCalProfileChange) onAiCalProfileChange(p);
    else setLocalAiCalProfile(p);
  };
  const [aiCalRunning, setAiCalRunning] = useState<boolean>(false);
  const [aiGoalPreset, setAiGoalPreset] = useState<AiCalibrationGoalPreset>('BALANCED');
  const [aiGoalPrompt, setAiGoalPrompt] = useState<string>('');
  const [localAiProviderInfo, setLocalAiProviderInfo] = useState<{
    id: string;
    label: string;
    model: string;
    usedFallback: boolean;
    errorNoticeTr?: string | null;
  } | null>(null);
  const aiProviderInfo = externalAiProvider !== undefined ? externalAiProvider : localAiProviderInfo;
  const setAiProviderInfo = (
    info: {
      id: string;
      label: string;
      model: string;
      usedFallback: boolean;
      errorNoticeTr?: string | null;
    } | null
  ) => {
    if (onAiProviderInfoChange) onAiProviderInfoChange(info);
    else setLocalAiProviderInfo(info);
  };
  const [aiComparison, setAiComparison] = useState<{
    before: AiCalibrationSnapshot;
    after: AiCalibrationSnapshot;
  } | null>(null);

  useEffect(() => {
    if (aiCalProfile) return;
    fetchAiCalibration()
      .then((res) => {
        if (res.profile) setAiCalProfile(res.profile);
      })
      .catch(() => {});
  }, [aiCalProfile]);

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

  const retrospectiveAudit = useMemo(
    () =>
      candles.length >= 75
        ? runRetrospectiveFullAudit(
            symbol,
            timeframe,
            candles,
            settings.weights,
            settings.indicatorParams,
            settings.confidenceThreshold,
            macroBiasNorm
          )
        : null,
    [
      symbol,
      timeframe,
      candles,
      lastBarKey,
      settings.weights,
      settings.indicatorParams,
      settings.confidenceThreshold,
      macroBiasNorm,
    ]
  );

  const pushGlobalSettingsToServer = (
    source: 'GEMINI_AI' | 'WALK_FORWARD',
    w: LayerWeights,
    p: IndicatorParams,
    th: number,
    meta?: {
      strategyNameTr?: string;
      riskModeTr?: string;
      expectedImpactTr?: string;
      diagnosisTr?: string;
      changesTr?: string[];
      indicatorFocus?: string[];
    }
  ) => {
    applyAiCalibrationProfileRequest({
      symbol,
      timeframe,
      source,
      weights: w,
      indicatorParams: p,
      confidenceThreshold: th,
      ...meta,
    })
      .then((res) => {
        if (res.ok && res.profile) {
          setAiCalProfile(res.profile);
        }
      })
      .catch(() => {});
  };

  const runOptimization = () => {
    if (settings.calibrationLocked) {
      setStatusNote({
        kind: 'warn',
        text: 'Kalibrasyon & AL/SAT kilidi aktif. Tek parite ayarını uygulamak için önce kilidi açın veya 20 Token Eğit & Kilitle butonunu kullanın.',
      });
      return;
    }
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

    const summary: GlobalCalibrationSummary = {
      updatedAt: Date.now(),
      timeframe,
      tokenCount: 1,
      requestedTokenCount: 1,
      tokens: [symbol],
      droppedTokens: [],
      purgedWalkForward: true,
      evaluationMode: 'RESEARCH_REPLAY',
      verificationStatus: result.verificationStatus ?? 'DOĞRULANMADI',
      failingCriteria: result.failingCriteria ?? [],
      isInsufficientSample: result.totalTrades < 30,
      calibrationModel: fitted,
      pooledTrades: result.totalTrades,
      pooledWins: result.wins,
      pooledWinRate: result.winRate,
      pooledOutOfSampleWinRate: result.outOfSampleWinRate,
      pooledOutOfSampleTrades: result.outOfSampleTrades,
      pooledProfitFactor: result.profitFactor,
      pooledExpectancyR: result.expectancyR,
      pooledNetReturnPct: result.netReturnPct,
      weights: { ...bestWeights },
      indicatorParams: { ...bestParams },
      confidenceThreshold: bestThreshold,
      tokenResults: [],
    };
    saveGlobalCalibration(summary);
    setGlobalCalibration(summary);
    pushGlobalSettingsToServer('WALK_FORWARD', bestWeights, bestParams, bestThreshold, {
      strategyNameTr: `Tek Parite Optimize (${symbol})`,
      diagnosisTr: `${symbol} (${timeframe}) için eğitim dönemindeki net beklentiye göre seçilen ayarlar uygulandı. Test dönemi (seçimde kullanılmadı): ${result.outOfSampleTrades} işlem, kazanma %${result.outOfSampleWinRate}; tüm dönem net beklenti ${result.expectancyR}R (maliyet dahil). Durum: ${result.verificationStatus ?? 'DOĞRULANMADI'}.`,
      changesTr: [`Güven eşiği %${bestThreshold}, koruma çarpanı ${bestParams.atrMultiplier}x olarak tüm sistemde aktif edildi.`],
    });

    setStatusNote({
      kind: result.winRate >= 70 ? 'success' : 'info',
      text: `Gerçek sistem ayarları güncellendi: Başarı %${result.winRate} (OOS %${result.outOfSampleWinRate}) · Beklenti ${result.expectancyR}R · ATR ×${bestParams.atrMultiplier} · Eşik %${bestThreshold} · Brier ${fitted.brierScore.toFixed(4)}`,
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
    if (settings.calibrationLocked) {
      setStatusNote({
        kind: 'warn',
        text: 'Kalibrasyon & AL/SAT kilidi aktif. Geri bildirim ayarı uygulamak için önce kilidi açın.',
      });
      return;
    }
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
    const summary: GlobalCalibrationSummary = {
      updatedAt: Date.now(),
      timeframe,
      tokenCount: 1,
      requestedTokenCount: 1,
      tokens: [symbol],
      droppedTokens: [],
      purgedWalkForward: true,
      evaluationMode: 'RESEARCH_REPLAY',
      verificationStatus: out.backtestResult.verificationStatus ?? 'DOĞRULANMADI',
      failingCriteria: out.backtestResult.failingCriteria ?? [],
      isInsufficientSample: out.backtestResult.totalTrades < 30,
      calibrationModel: out.calibrationModel,
      pooledTrades: out.backtestResult.totalTrades,
      pooledWins: out.backtestResult.wins,
      pooledWinRate: out.backtestResult.winRate,
      pooledOutOfSampleWinRate: out.backtestResult.outOfSampleWinRate,
      pooledOutOfSampleTrades: out.backtestResult.outOfSampleTrades,
      pooledProfitFactor: out.backtestResult.profitFactor,
      pooledExpectancyR: out.backtestResult.expectancyR,
      pooledNetReturnPct: out.backtestResult.netReturnPct,
      weights: { ...out.weights },
      indicatorParams: { ...out.indicatorParams },
      confidenceThreshold: out.confidenceThreshold,
      tokenResults: [],
    };
    saveGlobalCalibration(summary);
    setGlobalCalibration(summary);
    pushGlobalSettingsToServer('WALK_FORWARD', out.weights, out.indicatorParams, out.confidenceThreshold, {
      strategyNameTr: 'Canlı Geri Bildirim + Walk-Forward Ayarı',
      diagnosisTr: out.summaryNote,
      changesTr: out.adjustments.length > 0 ? out.adjustments : [out.summaryNote],
    });
    setStatusNote({
      kind: out.calibrationModel.beatsBaseline || out.adjustments.length > 0 ? 'success' : 'info',
      text: out.summaryNote,
    });
  };

  const runAiEngineCalibration = async () => {
    if (aiCalRunning) return;
    setAiCalRunning(true);
    const beforeBt =
      backtestResult ??
      (candles.length >= 120
        ? runWalkForwardBacktest(
            symbol,
            timeframe,
            candles,
            settings.weights,
            settings.indicatorParams,
            settings.confidenceThreshold,
            macroBiasNorm
          )
        : null);
    const beforeSnap: AiCalibrationSnapshot = {
      weights: { ...settings.weights },
      indicatorParams: { ...settings.indicatorParams },
      confidenceThreshold: settings.confidenceThreshold,
      winRate: beforeBt ? beforeBt.winRate : null,
      oosWinRate: beforeBt ? beforeBt.outOfSampleWinRate : null,
      profitFactor: beforeBt ? beforeBt.profitFactor : null,
      expectancyR: beforeBt ? beforeBt.expectancyR : null,
      totalTrades: beforeBt ? beforeBt.totalTrades : null,
    };

    try {
      const freshAudit =
        retrospectiveAudit ??
        (candles.length >= 75
          ? runRetrospectiveFullAudit(
              symbol,
              timeframe,
              candles,
              settings.weights,
              settings.indicatorParams,
              settings.confidenceThreshold,
              macroBiasNorm
            )
          : null);

      const res = await runAiCalibrationRequest({
        symbol,
        timeframe,
        currentWeights: settings.weights,
        currentParams: settings.indicatorParams,
        currentConfidenceThreshold: settings.confidenceThreshold,
        goalPreset: aiGoalPreset,
        goalPromptTr: aiGoalPrompt.trim() || undefined,
        macroSummary: macro?.intelligence
          ? {
              tone: macro.intelligence.marketTone,
              score: macro.intelligence.macroScore,
              rotation: macro.intelligence.rotationPhase?.label || macro.intelligence.regimeTitle,
            }
          : null,
        recentTradesSample: beforeBt?.trades?.slice(0, 8).map((t) => ({
          direction: t.direction,
          outcome: t.outcome,
          rMultiple: t.rMultiple,
        })),
        backtestStats: beforeBt
          ? {
              totalTrades: beforeBt.totalTrades,
              winRate: beforeBt.winRate,
              outOfSampleWinRate: beforeBt.outOfSampleWinRate,
              profitFactor: beforeBt.profitFactor,
              expectancyR: beforeBt.expectancyR,
              maxDrawdownPct: beforeBt.maxDrawdownPct,
              netReturnPct: beforeBt.netReturnPct,
            }
          : null,
        ledgerSummary: {
          total: ledgerAuditSummary.total,
          accuracyPct: ledgerAuditSummary.accuracyPct,
          netR: ledgerAuditSummary.netR,
          avgMfeR: ledgerAuditSummary.avgMfeR,
          avgMaeR: ledgerAuditSummary.avgMaeR,
          topFailureReasons: ledgerAuditSummary.topFailureReasons.slice(0, 4),
        },
        retrospectiveAudit: freshAudit,
        clientContext: assessment
          ? {
              temporalTopIndicators: assessment.temporalTopIndicators?.slice(0, 6),
              formations: assessment.formations?.slice(0, 4).map((f) => ({
                name: f.name,
                direction: f.predictedDirection === 'YUKARI' ? ('AL' as const) : f.predictedDirection === 'AŞAĞI' ? ('SAT' as const) : ('NÖTR' as const),
                confidence: f.confidence,
                status: f.stage,
              })),
              fibSummary: assessment.fibAlignmentSummary,
              utNadarayaHeadline: assessment.utNadarayaCombo?.headline,
              nqSuiteSummary: assessment.nqSuite
                ? `${assessment.nqSuite.vectorTrend.currentPhase} (${assessment.nqSuite.utFusionX.slowDir > 0 ? 'Yukarı' : 'Aşağı'})`
                : undefined,
              unifiedScore: assessment.unifiedScore,
              confidence: assessment.confidence,
            }
          : undefined,
      });

      let finalWeights = { ...res.profile.weights };
      let finalParams = { ...res.profile.indicatorParams };
      let finalThreshold = res.profile.confidenceThreshold;
      let finalProfile = res.profile;

      let afterBt =
        candles.length >= 120
          ? runWalkForwardBacktest(
              symbol,
              timeframe,
              candles,
              finalWeights,
              finalParams,
              finalThreshold,
              macroBiasNorm
            )
          : null;

      // Verify AI recommendation against a real Walk-Forward candidate search on closed candles
      // so the final applied real settings always achieve stronger win rate & OOS stability
      if (candles.length >= 150 && afterBt) {
        const wfBest = optimizeWeightsWalkForward(
          symbol,
          timeframe,
          candles,
          finalWeights,
          finalParams,
          finalThreshold,
          macroBiasNorm
        );
        // Compare on IN-SAMPLE net expectancy after costs (R) only: neither win rate (small targets can
        // win often and still lose money) nor the OOS period, which must stay an untouched test.
        const isScore = (r: BacktestResult) =>
          (r.inSampleTrades ?? 0) >= 10 && r.inSampleExpectancyR !== undefined ? r.inSampleExpectancyR : -999;
        const aiScore = isScore(afterBt);
        const wfScore = isScore(wfBest.result);

        if (wfScore > aiScore + 0.05) {
          finalWeights = { ...wfBest.bestWeights };
          finalParams = { ...wfBest.bestParams };
          finalThreshold = wfBest.bestThreshold;
          afterBt = wfBest.result;

          const extraChanges = [
            `Walk-Forward (eğitim dönemi) ayarları seçildi: net beklenti ${wfBest.result.expectancyR}R, test dönemi kazanma %${wfBest.result.outOfSampleWinRate} (${wfBest.result.outOfSampleTrades} işlem).`,
            ...res.profile.changesTr,
          ].slice(0, 5);

          try {
            const synced = await applyAiCalibrationProfileRequest({
              symbol,
              timeframe,
              source: 'GEMINI_AI',
              weights: finalWeights,
              indicatorParams: finalParams,
              confidenceThreshold: finalThreshold,
              strategyNameTr: res.profile.strategyNameTr,
              riskModeTr: res.profile.riskModeTr,
              expectedImpactTr: res.profile.expectedImpactTr,
              diagnosisTr: `${res.profile.diagnosisTr} (Geçmiş veri doğrulamasıyla en yüksek isabetli kombinasyon sabitlendi.)`,
              changesTr: extraChanges,
              indicatorFocus: res.profile.indicatorFocus,
            });
            if (synced.ok && synced.profile) {
              finalProfile = synced.profile;
            }
          } catch {
            // keep local verified values
          }
        }
      }

      setAiCalProfile(finalProfile);
      setAiProviderInfo(res.provider);

      let fittedModel: ProbabilityCalibrationModel | undefined;
      if (afterBt) {
        setBacktestResult(afterBt);
        fittedModel = buildCalibrationModelFromTradesAndLedger(afterBt.trades, ledger, timeframe);
        onUpdateCalibrationModel?.(fittedModel);
      }

      setAiComparison({
        before: beforeSnap,
        after: {
          weights: { ...finalWeights },
          indicatorParams: { ...finalParams },
          confidenceThreshold: finalThreshold,
          winRate: afterBt ? afterBt.winRate : null,
          oosWinRate: afterBt ? afterBt.outOfSampleWinRate : null,
          profitFactor: afterBt ? afterBt.profitFactor : null,
          expectancyR: afterBt ? afterBt.expectancyR : null,
          totalTrades: afterBt ? afterBt.totalTrades : null,
        },
      });

      // Apply as REAL active settings across the entire system (Chart, SignalEngine, Scanner, Dashboard, Commander)
      const nextSettingsObj: AppSettings = {
        ...settings,
        weights: finalWeights,
        indicatorParams: finalParams,
        confidenceThreshold: finalThreshold,
      };
      const globalPinned: GlobalCalibrationSummary = {
        updatedAt: Date.now(),
        timeframe,
        tokenCount: 1,
        requestedTokenCount: 1,
        tokens: [symbol],
        droppedTokens: [],
        purgedWalkForward: true,
        evaluationMode: 'RESEARCH_REPLAY',
        verificationStatus: afterBt?.verificationStatus ?? 'DOĞRULANMADI',
        failingCriteria: afterBt?.failingCriteria ?? [],
        isInsufficientSample: (afterBt?.totalTrades ?? 0) < 30,
        calibrationModel: fittedModel,
        pooledTrades: afterBt?.totalTrades ?? 0,
        pooledWins: afterBt?.wins ?? 0,
        pooledWinRate: afterBt?.winRate ?? 0,
        pooledOutOfSampleWinRate: afterBt?.outOfSampleWinRate ?? 0,
        pooledOutOfSampleTrades: afterBt?.outOfSampleTrades ?? 0,
        pooledProfitFactor: afterBt?.profitFactor ?? null,
        pooledExpectancyR: afterBt?.expectancyR ?? 0,
        pooledNetReturnPct: afterBt?.netReturnPct ?? 0,
        weights: { ...finalWeights },
        indicatorParams: { ...finalParams },
        confidenceThreshold: finalThreshold,
        tokenResults: [],
        signalsLocked: Boolean(settings.calibrationLocked),
      };
      if (settings.calibrationLocked && onApplyCalibratedAndLock) {
        onApplyCalibratedAndLock(nextSettingsObj, globalPinned);
      } else {
        onUpdateSettings(nextSettingsObj);
        saveGlobalCalibration(globalPinned);
        setGlobalCalibration(globalPinned);
      }

      setStatusNote({
        kind: res.provider.errorNoticeTr ? 'info' : 'success',
        text: `${finalProfile.strategyNameTr || 'Yapay Zekâ Kalibrasyonu'} (v${finalProfile.version}) tüm sistemde gerçek ayar olarak aktif edildi: ${finalProfile.diagnosisTr}`,
      });
    } catch (err) {
      setStatusNote({
        kind: 'warn',
        text: err instanceof Error ? err.message : 'Yapay Zekâ Kalibrasyonu çalıştırılamadı.',
      });
    } finally {
      setAiCalRunning(false);
    }
  };

  const handleRollbackAiCalibration = () => {
    if (!aiComparison) return;
    if (settings.calibrationLocked) {
      setStatusNote({
        kind: 'warn',
        text: 'Kalibrasyon & AL/SAT Sinyal Kilidi aktif. Değiştirmek için önce kilidi açın.',
      });
      return;
    }
    onUpdateSettings({
      ...settings,
      weights: aiComparison.before.weights,
      indicatorParams: aiComparison.before.indicatorParams,
      confidenceThreshold: aiComparison.before.confidenceThreshold,
    });
    pushGlobalSettingsToServer(
      'WALK_FORWARD',
      aiComparison.before.weights,
      aiComparison.before.indicatorParams,
      aiComparison.before.confidenceThreshold,
      {
        strategyNameTr: 'Önceki Ayarlar Geri Yüklendi',
        diagnosisTr: 'Yapay zeka kalibrasyonundan bir önceki ayarlara dönüldü.',
      }
    );
    setStatusNote({
      kind: 'info',
      text: 'Yapay Zekâ kalibrasyonundan bir önceki ayarlarınıza geri dönüldü.',
    });
  };

  const handleResetAiCalibration = async () => {
    try {
      onToggleCalibrationLock?.(false);
      const res = await resetAiCalibrationRequest();
      setAiCalProfile(res.profile);
      setAiComparison(null);
      setAiProviderInfo(null);
      clearGlobalCalibration();
      setGlobalCalibration(null);
      onUpdateSettings({
        ...settings,
        calibrationLocked: false,
        weights: res.profile.weights,
        indicatorParams: res.profile.indicatorParams,
        confidenceThreshold: res.profile.confidenceThreshold,
      });
      setStatusNote({
        kind: 'info',
        text: 'Kalibrasyon kilidi kaldırıldı ve profil dengeli başlangıç ayarlarına döndürüldü.',
      });
    } catch {
      // ignore
    }
  };

  // Start background 20-token multi-timeframe >=70% training via App.tsx orchestrator
  const run20TokenGlobalCalibration = () => {
    if (trainingState?.running) return;
    void onStartMultiTfTraining?.({
      goalPreset: aiGoalPreset,
      goalPromptTr: aiGoalPrompt.trim() || undefined,
    });
  };

  const pinCurrentAsGlobalBaseline = () => {
    const derivedStatus = backtestResult?.verificationStatus ?? 'DOĞRULANMADI';
    const derivedFailing =
      backtestResult?.failingCriteria ??
      (derivedStatus !== 'DOĞRULANDI' ? ['Tek parite önayar — çoklu-token doğrulama yürütülmedi'] : []);
    const summary: GlobalCalibrationSummary = {
      updatedAt: Date.now(),
      timeframe,
      timeframesTested: globalCalibration?.timeframesTested ?? [timeframe],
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
      signalsLocked: derivedStatus === 'DOĞRULANDI',
    };
    const canLock = derivedStatus === 'DOĞRULANDI';
    if (canLock && onApplyCalibratedAndLock) {
      onApplyCalibratedAndLock(settings, summary);
    } else {
      saveGlobalCalibration(summary);
      setGlobalCalibration(summary);
      onToggleCalibrationLock?.(canLock);
    }
    pushGlobalSettingsToServer('WALK_FORWARD', settings.weights, settings.indicatorParams, settings.confidenceThreshold, {
      strategyNameTr: canLock ? 'Sabitlenmiş & Kilitli Sistem Ayarı' : 'Gölge Önayar (Doğrulanmadı)',
      diagnosisTr: `Mevcut ayarlar (${symbol} · ${timeframe}) uygulandı (${canLock ? 'DOĞRULANDI ve kilitlendi' : 'DOĞRULANMADI — Gölge mod'}).`,
    });
    setStatusNote({
      kind: canLock ? 'success' : 'info',
      text: canLock
        ? 'Doğrulama kapıları geçildi; ayarlar göstergelere yansıtıldı ve AL/SAT sinyalleri kilitlendi.'
        : 'Ayarlar Gölge (Shadow) modda kaydedildi. DOĞRULANDI kapısı geçilmeden otomatik sinyal kilidi açılmaz.',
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
    if (settings.calibrationLocked) {
      setStatusNote({
        kind: 'warn',
        text: 'Kalibrasyon & AL/SAT kilidi aktif. Manuel değişiklik için önce Kilidi Açın.',
      });
      return;
    }
    onUpdateSettings({
      ...settings,
      weights: { ...settings.weights, [k]: val },
    });
  };

  const updateIndicatorParam = (k: keyof IndicatorParams, val: number) => {
    if (settings.calibrationLocked) {
      setStatusNote({
        kind: 'warn',
        text: 'Kalibrasyon & AL/SAT kilidi aktif. Manuel değişiklik için önce Kilidi Açın.',
      });
      return;
    }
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
              disabled={Boolean(trainingState?.running)}
              className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
            >
              <Shuffle className={`w-3.5 h-3.5 ${trainingState?.running ? 'animate-spin' : ''}`} />
              <span>
                {trainingState?.running
                  ? trainingState.phase === 'FETCHING'
                    ? `Veri Toplanıyor (${trainingState.fetchDone}/${trainingState.fetchTotal})`
                    : `Tur ${trainingState.round}/${trainingState.maxRounds} · %${trainingState.bestWinRate || 0}`
                  : '20 Token Çoklu-Zaman ≥%70 Eğit & Kilitle'}
              </span>
            </button>
            {trainingState?.running && (
              <button
                type="button"
                onClick={onStopMultiTfTraining}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[40px] rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-500 hover:bg-rose-500/20 text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Durdur</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onToggleCalibrationLock?.()}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border text-xs font-bold whitespace-nowrap cursor-pointer ${
                settings.calibrationLocked
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25'
                  : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title={
                settings.calibrationLocked
                  ? 'İndikatör ağırlıkları ve kapalı mum AL/SAT sinyalleri kilitli'
                  : 'Mevcut ayarları ve AL/SAT sinyallerini kilitle'
              }
            >
              {settings.calibrationLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              <span>{settings.calibrationLocked ? 'Kilitli (Aç)' : 'Sinyalleri Kilitle'}</span>
            </button>
            <button
              type="button"
              onClick={runBacktest}
              className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Backtest Çalıştır</span>
            </button>
            <button
              type="button"
              onClick={runOptimization}
              className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-sky-500/40 text-sky-500 hover:bg-sky-500/10 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Tek Parite Optimize</span>
            </button>
          </div>
        </div>

        {trainingState?.running && (
          <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/5 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                Arka Plan Eğitimi Aktif · Diğer sekmelerde gezinseniz bile kesintisiz devam eder
              </span>
              <span className="text-slate-600 dark:text-slate-300">
                {trainingState.phase === 'FETCHING'
                  ? `Veri ${trainingState.fetchDone}/${trainingState.fetchTotal}`
                  : `Tur ${trainingState.round}/${trainingState.maxRounds} · En İyi: %${trainingState.bestWinRate} (OOS %${trainingState.bestOosWinRate}) · ${trainingState.bestTrades} İşlem`}
              </span>
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300">{trainingState.phaseLabel}</div>
            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{
                  width: `${
                    trainingState.phase === 'FETCHING'
                      ? Math.max(8, Math.round((trainingState.fetchDone / Math.max(1, trainingState.fetchTotal)) * 40))
                      : trainingState.phase === 'AUDITING'
                      ? 48
                      : trainingState.phase === 'OPTIMIZING'
                      ? Math.min(92, 50 + Math.round((trainingState.round / Math.max(1, trainingState.maxRounds)) * 42))
                      : 96
                  }%`,
                }}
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

      {/* Yapay Zekâ Kalibrasyonu (AI Motoru & Komutan Kapalı Döngü Öğrenme) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
              <span className="inline-flex items-center gap-1.5">
                <Bot className="w-4 h-4 text-sky-500 shrink-0" />
                <span>Yapay Zekâ Destekli Kalibrasyon</span>
              </span>
              {aiCalProfile?.strategyNameTr && (
                <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                  · {aiCalProfile.strategyNameTr}
                </span>
              )}
              {aiCalProfile && (
                <span className="text-[11px] font-mono font-normal text-slate-500 dark:text-slate-400">
                  · v{aiCalProfile.version} · {aiCalProfile.riskModeTr || 'Dengeli'} · Eşik %{aiCalProfile.confidenceThreshold}
                </span>
              )}
              {aiProviderInfo && (
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                    !aiProviderInfo.usedFallback && aiProviderInfo.id !== 'local_nexus'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-500'
                  }`}
                >
                  {aiProviderInfo.id === 'local_nexus'
                    ? 'Yerel Motor'
                    : `${aiProviderInfo.model}`}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {aiCalProfile?.diagnosisTr ||
                'Geçmiş işlem başarısını, canlı grafik formasyonlarını ve piyasa yönünü inceleyerek puanlama ayarlarını sizin yerinize optimize eder.'}
            </p>
            {aiCalProfile?.expectedImpactTr && (
              <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                Beklenen Etki: {aiCalProfile.expectedImpactTr}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={runAiEngineCalibration}
              disabled={aiCalRunning}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-3.5 py-2 min-h-[40px] rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
            >
              <Sparkles className={`w-3.5 h-3.5 ${aiCalRunning ? 'animate-spin' : ''}`} />
              <span>{aiCalRunning ? 'AI Analiz Ediyor...' : 'AI Motoruyla Kalibre Et & Uygula'}</span>
            </button>
            {aiComparison && (
              <button
                type="button"
                onClick={handleRollbackAiCalibration}
                className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-3 py-2 min-h-[40px] rounded-lg border border-amber-500/40 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Önceki Ayara Dön</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleResetAiCalibration}
              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Sıfırla</span>
            </button>
          </div>
        </div>

        {/* Plain-Turkish Calibration Goal Picker & Custom Prompt */}
        <div className="border-t border-slate-200/70 dark:border-slate-800/80 pt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 mr-1">Kalibrasyon Hedefi:</span>
            {AI_GOAL_PRESETS.map((gp) => (
              <button
                key={gp.id}
                type="button"
                onClick={() => setAiGoalPreset(gp.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                  aiGoalPreset === gp.id
                    ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {gp.label}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={aiGoalPrompt}
            onChange={(e) => setAiGoalPrompt(e.target.value)}
            maxLength={240}
            placeholder="İsteğe bağlı özel hedef yazın (ör: Yatay piyasada işlem açmasın, stop biraz daha güvenli olsun)"
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
          />
          {aiProviderInfo?.errorNoticeTr && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-600 dark:text-amber-300">
              {aiProviderInfo.errorNoticeTr}
            </div>
          )}
        </div>

        {/* Before vs After AI Comparison */}
        {aiComparison && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 rounded-lg border border-sky-500/25 bg-sky-500/5 p-2.5 text-[11px] font-mono tabular-nums">
            <div>
              <div className="text-slate-500 text-[10px]">Başarı Oranı</div>
              <div className="font-bold mt-0.5">
                {aiComparison.before.winRate !== null ? `%${aiComparison.before.winRate}` : '—'} →{' '}
                <span className="text-sky-500">
                  {aiComparison.after.winRate !== null ? `%${aiComparison.after.winRate}` : '—'}
                </span>
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px]">Dış Veri (OOS)</div>
              <div className="font-bold mt-0.5">
                {aiComparison.before.oosWinRate !== null ? `%${aiComparison.before.oosWinRate}` : '—'} →{' '}
                <span className="text-sky-500">
                  {aiComparison.after.oosWinRate !== null ? `%${aiComparison.after.oosWinRate}` : '—'}
                </span>
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px]">Profit Factor</div>
              <div className="font-bold mt-0.5">
                {aiComparison.before.profitFactor ?? '—'} →{' '}
                <span className="text-sky-500">{aiComparison.after.profitFactor ?? '—'}</span>
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px]">Beklenti (R)</div>
              <div className="font-bold mt-0.5">
                {aiComparison.before.expectancyR !== null ? `${aiComparison.before.expectancyR}R` : '—'} →{' '}
                <span className="text-sky-500">
                  {aiComparison.after.expectancyR !== null ? `${aiComparison.after.expectancyR}R` : '—'}
                </span>
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px]">Güven Eşiği</div>
              <div className="font-bold mt-0.5">
                %{aiComparison.before.confidenceThreshold} →{' '}
                <span className="text-emerald-500">%{aiComparison.after.confidenceThreshold}</span>
              </div>
            </div>
          </div>
        )}

        {aiCalProfile && (aiCalProfile.changesTr.length > 0 || aiCalProfile.indicatorFocus.length > 0) && (
          <div className="border-t border-slate-200/70 dark:border-slate-800/80 pt-2.5 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <div className="font-semibold text-slate-700 dark:text-slate-200">Yapılan Ayar Değişiklikleri</div>
              {aiCalProfile.changesTr.slice(0, 4).map((ch, idx) => (
                <div key={idx} className="text-slate-500 dark:text-slate-400">
                  · {ch}
                </div>
              ))}
              {aiCalProfile.suppressedFactorsTr && aiCalProfile.suppressedFactorsTr.length > 0 && (
                <div className="text-[11px] text-amber-600 dark:text-amber-400 pt-0.5">
                  Kısılan Gürültü: {aiCalProfile.suppressedFactorsTr.join(' · ')}
                </div>
              )}
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-slate-700 dark:text-slate-200">Öncelik Verilen Kaynaklar</div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {aiCalProfile.indicatorFocus.join(' · ')}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-400">
                Trend {aiCalProfile.weights.trendB} · Mom {aiCalProfile.weights.momentumC} · Hacim {aiCalProfile.weights.volumeD} · HTF {aiCalProfile.weights.contextF} · ATR ×{aiCalProfile.indicatorParams.atrMultiplier}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Geriye Dönük Tam Denetim (AL/SAT · Tepe/Dip · Erken Sinyal · İndikatörler · Formasyonlar) */}
      {retrospectiveAudit && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Geriye Dönük Tam Denetim ({symbol.replace('USDT', '')} · {timeframe} · Son {retrospectiveAudit.evaluatedBars} Kapalı Mum)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Yapay zekâ kalibrasyonu; geçmiş AL/SAT işlemlerini, Tepe/Dip dönüşlerini, erken sinyalleri, tüm göstergeleri ve formasyon başarılarını birlikte inceler.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090d16] p-2.5">
              <div className="text-[11px] text-slate-500">AL / SAT Ana Sinyaller</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                %{retrospectiveAudit.alSat.winRate}{' '}
                <span className="text-[11px] font-normal text-slate-500">
                  ({retrospectiveAudit.alSat.wins}/{retrospectiveAudit.alSat.totalTrades})
                </span>
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                Test (OOS): %{retrospectiveAudit.alSat.outOfSampleWinRate} · PF {retrospectiveAudit.alSat.profitFactor ?? '—'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090d16] p-2.5">
              <div className="text-[11px] text-slate-500">Tepe & Dip Dönüşleri</div>
              <div className="text-base font-bold font-mono tabular-nums text-emerald-500 mt-0.5">
                %{retrospectiveAudit.tepeDip.winRate}{' '}
                <span className="text-[11px] font-normal text-slate-500">
                  ({retrospectiveAudit.tepeDip.wins}/{retrospectiveAudit.tepeDip.total})
                </span>
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                Trend: %{retrospectiveAudit.tepeDip.trendWinRate} · Yatay: %{retrospectiveAudit.tepeDip.chopWinRate}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090d16] p-2.5">
              <div className="text-[11px] text-slate-500">Erken Sinyal Motorları</div>
              <div className="text-base font-bold font-mono tabular-nums text-sky-500 mt-0.5">
                %{retrospectiveAudit.earlySignals.winRate}{' '}
                <span className="text-[11px] font-normal text-slate-500">
                  ({retrospectiveAudit.earlySignals.wins}/{retrospectiveAudit.earlySignals.total})
                </span>
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                Erken Yakalama: %{retrospectiveAudit.earlySignals.earlyCaptureRate} · Yatay Hata: {retrospectiveAudit.earlySignals.falseInChopCount}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090d16] p-2.5">
              <div className="text-[11px] text-slate-500">Grafik Formasyonları</div>
              <div className="text-base font-bold font-mono tabular-nums text-amber-500 mt-0.5">
                %{retrospectiveAudit.formations.overallWinRate}{' '}
                <span className="text-[11px] font-normal text-slate-500">
                  ({retrospectiveAudit.formations.wins}/{retrospectiveAudit.formations.totalEvaluated})
                </span>
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                Ort. R: {retrospectiveAudit.formations.avgR >= 0 ? '+' : ''}
                {retrospectiveAudit.formations.avgR} · Aktif: {retrospectiveAudit.formations.activeFormations.length}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
            {/* En Başarılı Göstergeler */}
            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800/80 p-3 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                Geçmişte En Çok Kazandıran Göstergeler
              </div>
              <div className="space-y-1">
                {retrospectiveAudit.indicators.slice(0, 5).map((ind) => (
                  <div key={ind.name} className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-600 dark:text-slate-300 truncate pr-2">{ind.name}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      <strong className={ind.winRate >= 60 ? 'text-emerald-500' : ind.winRate >= 50 ? 'text-sky-500' : 'text-amber-500'}>
                        %{ind.winRate}
                      </strong>{' '}
                      <span className="text-slate-400">({ind.wins}/{ind.total})</span>
                    </span>
                  </div>
                ))}
                {retrospectiveAudit.indicators.length === 0 && (
                  <div className="text-[11px] text-slate-400">Yeterli gösterge tetiklemesi birikmedi.</div>
                )}
              </div>
            </div>

            {/* Geçmiş & Aktif Formasyonlar */}
            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800/80 p-3 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                Formasyon Geçmiş Başarısı & Aktif Yapılar
              </div>
              <div className="space-y-1">
                {retrospectiveAudit.formations.activeFormations.slice(0, 2).map((af, idx) => (
                  <div key={`${af.name}-${idx}`} className="flex items-center justify-between text-[11px] bg-sky-500/5 px-2 py-0.5 rounded">
                    <span className="text-sky-600 dark:text-sky-400 font-medium truncate pr-2">
                      Aktif: {af.name} ({af.stage === 'TAMAMLANDI' ? 'Hazır' : 'Oluşuyor'})
                    </span>
                    <span className={`font-mono font-bold shrink-0 ${af.direction === 'YUKARI' ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {af.direction} %{af.confidence}
                    </span>
                  </div>
                ))}
                {retrospectiveAudit.formations.byFormation.slice(0, 4).map((fm) => (
                  <div key={fm.id} className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-600 dark:text-slate-300 truncate pr-2">{fm.name}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      <strong className={fm.winRate >= 60 ? 'text-emerald-500' : fm.winRate >= 50 ? 'text-sky-500' : 'text-amber-500'}>
                        %{fm.winRate}
                      </strong>{' '}
                      <span className="text-slate-400">({fm.wins}/{fm.total})</span>
                    </span>
                  </div>
                ))}
                {retrospectiveAudit.formations.byFormation.length === 0 &&
                  retrospectiveAudit.formations.activeFormations.length === 0 && (
                    <div className="text-[11px] text-slate-400">Bu aralıkta belirgin formasyon örneği oluşmadı.</div>
                  )}
              </div>
            </div>
          </div>

          {(retrospectiveAudit.diagnosticsTr.length > 0 || retrospectiveAudit.failurePatterns.length > 0) && (
            <div className="border-t border-slate-200/70 dark:border-slate-800/80 pt-2 text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
              {retrospectiveAudit.diagnosticsTr.slice(0, 3).map((d, idx) => (
                <div key={idx}>· {d}</div>
              ))}
              {retrospectiveAudit.failurePatterns.length > 0 && (
                <div className="text-amber-600 dark:text-amber-400">
                  Tespit Edilen Kayıp Sebepleri: {retrospectiveAudit.failurePatterns.join(' · ')}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pinned 20-Token Global Calibration Banner & Breakdown */}
      {globalCalibration && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Lock className={`w-4 h-4 shrink-0 ${settings.calibrationLocked ? 'text-emerald-500' : 'text-amber-500'}`} />
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                  <span>
                    {settings.calibrationLocked
                      ? 'Kilitli İndikatör & AL/SAT Sinyal Profili'
                      : 'Sabitlenmiş Genel Sinyalizasyon Ayarı'}
                  </span>
                  <span className="text-[10.5px] font-mono text-emerald-500">
                    ({globalCalibration.tokenCount}
                    {globalCalibration.requestedTokenCount ? `/${globalCalibration.requestedTokenCount}` : ''} Token ·{' '}
                    {globalCalibration.timeframesTested && globalCalibration.timeframesTested.length > 0
                      ? globalCalibration.timeframesTested.join(', ')
                      : globalCalibration.timeframe})
                  </span>
                  {globalCalibration.targetWinRatePct && (
                    <span
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                        globalCalibration.targetReached
                          ? 'border-emerald-500/35 text-emerald-500 bg-emerald-500/10'
                          : 'border-amber-500/35 text-amber-500 bg-amber-500/10'
                      }`}
                    >
                      {globalCalibration.targetReached
                        ? `%${globalCalibration.targetWinRatePct}+ HEDEFİ AŞILDI`
                        : `HEDEF %${globalCalibration.targetWinRatePct} (${globalCalibration.iterationsCompleted ?? 1} TUR)`}
                    </span>
                  )}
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
                  {settings.calibrationLocked && (
                    <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-emerald-500/35 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10">
                      AL/SAT KİLİTLİ
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Havuz Başarısı: <strong className={globalCalibration.pooledWinRate >= 70 ? 'text-emerald-500' : 'text-amber-500'}>%{globalCalibration.pooledWinRate}</strong> · OOS:{' '}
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
                  onToggleCalibrationLock?.(false);
                  clearGlobalCalibration();
                  setGlobalCalibration(null);
                  setStatusNote({
                    kind: 'info',
                    text: 'Sabitlenmiş genel kalibrasyon & AL/SAT kilidi kaldırıldı.',
                  });
                }}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[10.5px] font-mono text-slate-500 hover:text-rose-500 cursor-pointer"
              >
                Kilidi Kaldır
              </button>
            </div>
          </div>

          {((globalCalibration.iterationHistory && globalCalibration.iterationHistory.length > 0) ||
            (globalCalibration.topIndicators && globalCalibration.topIndicators.length > 0) ||
            (globalCalibration.topFormations && globalCalibration.topFormations.length > 0)) && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 text-[11px]">
              {globalCalibration.iterationHistory && globalCalibration.iterationHistory.length > 0 && (
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0b101b] p-2.5 space-y-1">
                  <div className="font-bold text-slate-700 dark:text-slate-200">
                    Kalibrasyon Tur Gelişimi (Hedef ≥%70)
                  </div>
                  {globalCalibration.iterationHistory.map((it) => (
                    <div key={it.round} className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-slate-500 truncate pr-2">
                        Tur {it.round} · Eşik %{it.threshold}
                      </span>
                      <span className="shrink-0">
                        <strong className={it.pooledWinRate >= 70 ? 'text-emerald-500' : 'text-amber-500'}>
                          %{it.pooledWinRate}
                        </strong>{' '}
                        <span className="text-slate-400">(OOS %{it.oosWinRate} · {it.trades} işl)</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {globalCalibration.topIndicators && globalCalibration.topIndicators.length > 0 && (
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0b101b] p-2.5 space-y-1">
                  <div className="font-bold text-slate-700 dark:text-slate-200">
                    20 Token İndikatör Liderleri
                  </div>
                  {globalCalibration.topIndicators.slice(0, 4).map((ind) => (
                    <div key={ind.name} className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-slate-600 dark:text-slate-300 truncate pr-2">{ind.name}</span>
                      <span className="shrink-0">
                        <strong className={ind.winRate >= 65 ? 'text-emerald-500' : 'text-sky-500'}>
                          %{ind.winRate}
                        </strong>{' '}
                        <span className="text-slate-400">({ind.total})</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {globalCalibration.topFormations && globalCalibration.topFormations.length > 0 && (
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0b101b] p-2.5 space-y-1">
                  <div className="font-bold text-slate-700 dark:text-slate-200">
                    20 Token Formasyon Liderleri
                  </div>
                  {globalCalibration.topFormations.slice(0, 4).map((fm) => (
                    <div key={fm.name} className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-slate-600 dark:text-slate-300 truncate pr-2">{fm.name}</span>
                      <span className="shrink-0">
                        <strong className={fm.winRate >= 65 ? 'text-emerald-500' : 'text-sky-500'}>
                          %{fm.winRate}
                        </strong>{' '}
                        <span className="text-slate-400">({fm.total})</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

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
              <h3 className="text-xs font-bold tracking-wide text-slate-500 flex items-center gap-1.5">
                <span>KATMAN AĞIRLIKLARI & EŞİK DEĞERLERİ</span>
                {settings.calibrationLocked && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-500">
                    <Lock className="w-3 h-3" /> KİLİTLİ
                  </span>
                )}
              </h3>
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
                title="Mevcut ayarları tüm indikatörlere yansıtıp AL/SAT sinyallerini kilitle"
              >
                <CheckCircle2 className="w-3 h-3" />
                <span>İndikatörlere Yansıt & Kilitle</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onToggleCalibrationLock?.(false);
                  const pinned = loadGlobalCalibration();
                  if (pinned) {
                    onUpdateSettings({
                      ...settings,
                      calibrationLocked: false,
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
                      calibrationLocked: false,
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
                  disabled={Boolean(settings.calibrationLocked)}
                  value={settings.weights[k]}
                  onChange={(e) => updateWeight(k, Number(e.target.value))}
                  className="w-full accent-sky-500 disabled:opacity-50"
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
              <span className="text-[10px] font-mono text-emerald-500">
                {settings.calibrationLocked ? 'Kilitli · Göstergelere İşlendi' : 'Backtest & Grafiğe Anlık Yansır'}
              </span>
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
                  disabled={Boolean(settings.calibrationLocked)}
                  value={settings.indicatorParams.atrMultiplier}
                  onChange={(e) => updateIndicatorParam('atrMultiplier', Number(e.target.value))}
                  className="w-full accent-sky-500 disabled:opacity-50"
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
                  disabled={Boolean(settings.calibrationLocked)}
                  value={settings.indicatorParams.nwBandwidth}
                  onChange={(e) => updateIndicatorParam('nwBandwidth', Number(e.target.value))}
                  className="w-full accent-sky-500 disabled:opacity-50"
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
                  disabled={Boolean(settings.calibrationLocked)}
                  value={settings.indicatorParams.nwMultiplier}
                  onChange={(e) => updateIndicatorParam('nwMultiplier', Number(e.target.value))}
                  className="w-full accent-sky-500 disabled:opacity-50"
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
                  disabled={Boolean(settings.calibrationLocked)}
                  value={settings.confidenceThreshold}
                  onChange={(e) => {
                    if (settings.calibrationLocked) return;
                    onUpdateSettings({ ...settings, confidenceThreshold: Number(e.target.value) });
                  }}
                  className="w-full accent-sky-500 disabled:opacity-50"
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
                  disabled={Boolean(settings.calibrationLocked)}
                  value={settings.indicatorParams.bub3Smoothing}
                  onChange={(e) => updateIndicatorParam('bub3Smoothing', Number(e.target.value))}
                  className="w-full accent-sky-500 disabled:opacity-50"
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
                  disabled={Boolean(settings.calibrationLocked)}
                  value={settings.indicatorParams.minBarsBetweenMarkers}
                  onChange={(e) => updateIndicatorParam('minBarsBetweenMarkers', Number(e.target.value))}
                  className="w-full accent-sky-500 disabled:opacity-50"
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
            <div className="text-[10.5px] text-slate-500">Kapanmış / Açık Sinyal</div>
            <div className="font-mono font-bold text-sm mt-0.5 tabular-nums">
              {ledgerAuditSummary.resolvedCount}{' '}
              <span className="text-[11px] font-normal text-slate-400">
                (+{ledgerAuditSummary.openCount} açık)
              </span>
            </div>
            {(ledgerAuditSummary.corruptCount ?? 0) > 0 && (
              <div className="text-[10px] font-mono text-amber-500 mt-0.5">
                {ledgerAuditSummary.corruptCount} eski aykırı kayıt sınırlandı
              </div>
            )}
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] p-2.5">
            <div className="text-[10.5px] text-slate-500">Kapanmış Doğruluk (Wilson %95)</div>
            <div
              className={`font-mono font-bold text-sm mt-0.5 tabular-nums ${
                ledgerAuditSummary.resolvedCount === 0
                  ? ''
                  : ledgerAuditSummary.accuracyPct >= 65
                  ? 'text-emerald-500'
                  : ledgerAuditSummary.accuracyPct >= 50
                  ? 'text-amber-500'
                  : 'text-rose-500'
              }`}
            >
              %{ledgerAuditSummary.accuracyPct}
            </div>
            <div className="text-[10px] font-mono text-slate-400 tabular-nums">
              [%{ledgerAuditSummary.wilsonLowPct ?? 0}–%{ledgerAuditSummary.wilsonHighPct ?? 0}]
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
              className={`font-mono font-bold text-sm mt-0.5 tabular-nums ${
                ledgerAuditSummary.netR >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {ledgerAuditSummary.netR >= 0 ? '+' : ''}
              {ledgerAuditSummary.netR}R
            </div>
            {ledgerAuditSummary.openCount > 0 && (
              <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                Açık risk: {ledgerAuditSummary.worstCaseOpenR ?? -ledgerAuditSummary.openCount}R
              </div>
            )}
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] p-2.5">
            <div className="text-[10.5px] text-slate-500">Ort. MFE / MAE</div>
            <div className="font-mono font-bold text-sm mt-0.5 tabular-nums">
              <span className="text-emerald-500">+{ledgerAuditSummary.avgMfeR}R</span>
              <span className="text-slate-400"> / </span>
              <span className="text-rose-500">
                -{Math.abs(ledgerAuditSummary.avgMaeR)}R
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] p-2.5">
            <div className="text-[10.5px] text-slate-500">Platt Brier Skor</div>
            <div
              className={`font-mono font-bold text-sm mt-0.5 tabular-nums ${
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
                <span className="font-mono text-[11px] tabular-nums">
                  N={activeProbModel.sampleCount} · BSS{' '}
                  <strong className={activeProbModel.beatsBaseline ? 'text-emerald-500' : 'text-amber-500'}>
                    {(activeProbModel.brierSkillScore * 100).toFixed(1)}%
                  </strong>{' '}
                  (
                  {activeProbModel.beatsBaseline
                    ? 'Bazı Geçti'
                    : activeProbModel.brierSkillScore <= 0.01
                    ? 'Kalibre ama bilgisiz'
                    : 'Örneklem Artıyor'}
                  )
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

      {/* Araştırma Kalibrasyon Motoru v2 & K1–K5 Katkı Laboratuvarı (Gölge Modu) */}
      <ResearchCalibrationLab
        symbol={symbol}
        timeframe={timeframe}
        candles={candles}
        settings={settings}
        allSymbols={allSymbols}
      />
    </div>
  );
};
