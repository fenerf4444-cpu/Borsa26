import {
  AggressivenessProfile,
  Candle,
  CoreTrendSignal,
  ChartSignalMarker,
  DerivativesData,
  DirectionalEvidenceSummary,
  EarlyRadarChecklistItem,
  EvidenceItem,
  GateStatus,
  IndicatorParams,
  IndicatorVote,
  LayerWeights,
  MacroData,
  MarketRegime,
  NexusFeatureFlags,
  OnChainWhaleData,
  ProbabilityCalibrationModel,
  ScannerCoinRow,
  SignalAssessment,
  SignalClass,
  SimpleDecisionVerdict,
  Timeframe,
  TradePlan,
  TrendDirection,
  UtNadarayaComboSummary,
} from '../types/nexus';
import { DEFAULT_FEATURE_FLAGS, hashSignalInputs } from '../config/nexusConfig';
import { buildDualEngineComparison, evaluateAdaptiveV3 } from './adaptiveV3/adaptiveEngine';
import { computeBub3 } from './bub3';
import { computeCalibratedConfluence } from './calibratedCore';
import { computeAutoChartGeometry } from './chartGeometry';
import { buildChartReadout } from './chartReadout';
import { evaluateCommanderV3 } from './commanderV3';
import {
  ConfirmedDivergenceEvent,
  DivergenceEngine,
  DivergenceEngineResult,
  RsiDivergence5PKind,
} from './divergenceEngine';
import { computeDynamicAtrSeries, computeEarlyPulse } from './earlyPulse';
import { ScoreboardMetrics } from './outcomeResolver';
import {
  computeMarketRegimeSeries,
  computeQQEMod,
  computeQuantumTrendOscillator,
  computeSchaffTrendCycle,
  computeSmartFlowOscillator,
  computeSubPanelConfluence,
} from './quantumOscillators';
import { computeNqSuite } from './nqSubPanels';
import { computeNxOmegaAssessment } from './nxOmega';
import { computeTdiPro } from './tdiPro';
import { computeTimeframeRankings } from './timeframeRanker';
import { computeUtNadarayaCombo } from './utNadarayaCombo';
import { evaluateBigVolumeGate } from './volumeImpulseGuard';
import {
  SeriesArrays,
  analyzeStructureAndSR,
  calcADX,
  calcATR,
  calcAnchoredSwingVWAP,
  calcAtrPercentile,
  calcBollinger,
  calcCCI,
  calcCMF,
  calcCVD,
  calcChoppiness,
  calcConnorsRSI,
  calcEMA,
  calcHullSuite,
  calcIchimoku,
  calcInverseFisherRSI,
  calcKaufmanER,
  calcLorentzianScore,
  calcMACD,
  calcMcGinley,
  calcNonRepaintingNW,
  calcOBV,
  calcParkinsonVolatility,
  calcRSI,
  calcRVOL,
  calcRelativeStrengthVsBtc,
  calcSSLHybrid,
  calcSqueezeMomentum,
  calcStochRSI,
  calcSupertrend,
  calcUTBot,
  calcVolumeProfile,
  calcWaveTrend,
  candlesToArrays,
  detectBarAbsorption,
  detectCandlePatterns,
  detectDivergence,
  detectOrderBlocksAndFVG,
} from './indicators';

export interface SignalEngineContext {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  candles4H?: Candle[];
  candles1D?: Candle[];
  btcCandles?: Candle[];
  derivatives?: DerivativesData | null;
  onChain?: OnChainWhaleData | null;
  macro?: MacroData | null;
  weights: LayerWeights;
  params: IndicatorParams;
  confidenceThreshold: number;
  aggressiveness: AggressivenessProfile;
  accountBalanceUsdt: number;
  riskPerTradePct: number;
  featureFlags?: NexusFeatureFlags;
  calibrationModel?: ProbabilityCalibrationModel | null;
  scoreboard?: ScoreboardMetrics | null;
  scannerRows?: ScannerCoinRow[];
  shadowModeOverride?: boolean;
  scanLite?: boolean;
}

export { DivergenceEngine };
export type { ConfirmedDivergenceEvent, DivergenceEngineResult, RsiDivergence5PKind };

function getEstimatedDuration(tf: Timeframe): string {
  switch (tf) {
    case '1m':
      return '10 – 45 dk';
    case '5m':
      return '30 dk – 2 sa';
    case '15m':
      return '1.5 – 6 sa';
    case '30m':
      return '3 – 12 sa';
    case '1h':
      return '6 – 24 sa';
    case '4h':
      return '1 – 4 gün';
    case '1d':
      return '4 – 14 gün';
    case '1w':
      return '2 – 6 hafta';
  }
}

function getCooldownBars(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 8;
    case '5m':
      return 6;
    case '15m':
      return 5;
    case '30m':
      return 4;
    case '1h':
      return 4;
    case '4h':
      return 3;
    case '1d':
      return 2;
    case '1w':
      return 2;
  }
}

export interface MacroImpactMultiplierResult {
  multiplier: number;
  scoreDelta: number;
  confidenceDelta: number;
  veto: boolean;
  status: 'GÜÇLENDİRİCİ' | 'VETO' | 'NÖTR';
  regimeSummary: string;
  detail: string;
}

/**
 * Makro Etki Çarpanı: BTC Dominansı (BTC.D), USDT.D ve DXY verilerini kullanarak
 * piyasa rejimi analizi yapar ve AL/SAT sinyallerine güven çarpanı / veto uygular.
 */
export function calculateMacroImpactMultiplier(
  symbol: string,
  direction: TrendDirection,
  macro: MacroData | null | undefined,
  strongDivergenceRecovery = false,
  scannerBreadthNorm = 0
): MacroImpactMultiplierResult {
  if (!macro || direction === 'NÖTR') {
    return {
      multiplier: 1.0,
      scoreDelta: 0,
      confidenceDelta: 0,
      veto: false,
      status: 'NÖTR',
      regimeSummary: macro?.intelligence?.regimeTitle || 'Nötr Makro Rejim',
      detail: 'Makro etki çarpanı nötr (×1.00)',
    };
  }

  const intel = macro.intelligence;
  const isBtc = symbol === 'BTCUSDT';

  const btcdomTrend = intel?.assets.BTCDOM?.trend ?? 'YATAY';
  const usdtdTrend = intel?.assets.USDTD?.trend ?? 'YATAY';
  const dxyTrend = intel?.assets.DXY?.trend ?? 'YATAY';
  const btcTrend = intel?.assets.BTC?.trend ?? 'YATAY';

  // Raw macro shift from BTC.D + USDT.D + DXY triad
  let triadBias = 0;

  if (!isBtc) {
    if (direction === 'AL') {
      triadBias += btcdomTrend === 'DÜŞÜŞ' ? 6 : btcdomTrend === 'YÜKSELİŞ' ? -6 : 0;
      triadBias += usdtdTrend === 'DÜŞÜŞ' ? 5 : usdtdTrend === 'YÜKSELİŞ' ? -6 : 0;
      triadBias += dxyTrend === 'DÜŞÜŞ' ? 4 : dxyTrend === 'YÜKSELİŞ' ? -4 : 0;
      if (btcTrend === 'YÜKSELİŞ' && btcdomTrend === 'DÜŞÜŞ') triadBias += 3;
      if (btcTrend === 'DÜŞÜŞ' && btcdomTrend === 'YÜKSELİŞ') triadBias -= 3;
    } else {
      triadBias += btcdomTrend === 'YÜKSELİŞ' ? 5 : btcdomTrend === 'DÜŞÜŞ' ? -5 : 0;
      triadBias += usdtdTrend === 'YÜKSELİŞ' ? 6 : usdtdTrend === 'DÜŞÜŞ' ? -5 : 0;
      triadBias += dxyTrend === 'YÜKSELİŞ' ? 4 : dxyTrend === 'DÜŞÜŞ' ? -4 : 0;
    }
  } else {
    if (direction === 'AL') {
      triadBias += usdtdTrend === 'DÜŞÜŞ' ? 6 : usdtdTrend === 'YÜKSELİŞ' ? -6 : 0;
      triadBias += dxyTrend === 'DÜŞÜŞ' ? 5 : dxyTrend === 'YÜKSELİŞ' ? -5 : 0;
      triadBias += btcdomTrend === 'YÜKSELİŞ' ? 2 : 0;
    } else {
      triadBias += usdtdTrend === 'YÜKSELİŞ' ? 6 : usdtdTrend === 'DÜŞÜŞ' ? -6 : 0;
      triadBias += dxyTrend === 'YÜKSELİŞ' ? 5 : dxyTrend === 'DÜŞÜŞ' ? -5 : 0;
    }
  }

  if (!intel) {
    if (macro.usdtDominance !== null && macro.usdtDominance >= 6.5) {
      triadBias += direction === 'AL' ? -4 : 4;
    }
    if (!isBtc && macro.btcDominance !== null && macro.btcDominance >= 62) {
      triadBias += direction === 'AL' ? -3 : 2;
    }
  } else {
    const intelBoost =
      direction === 'AL'
        ? isBtc
          ? intel.btcBuyBoost
          : intel.altBuyBoost
        : isBtc
        ? intel.btcSellBoost
        : intel.altSellBoost;
    triadBias = Math.round(triadBias * 0.45 + intelBoost * 0.55);

    // Integrate Liquidity Pulse (-100..+100), Rotation Phase, Horizon 1D/1W, and Correlation lead-lag
    const liqScore = intel.liquidityPulse?.score ?? 0;
    const dirSign = direction === 'AL' ? 1 : -1;
    if (liqScore * dirSign >= 35) triadBias += 3;
    else if (liqScore * dirSign <= -35) triadBias -= 4;

    if (!isBtc && intel.rotationPhase) {
      if (direction === 'AL' && intel.rotationPhase.altcoinExposure === 'YÜKSEK') triadBias += 2;
      else if (direction === 'AL' && intel.rotationPhase.altcoinExposure === 'DEFANSİF') triadBias -= 3;
      else if (direction === 'SAT' && intel.rotationPhase.altcoinExposure === 'DEFANSİF') triadBias += 2;
    }

    const hd = intel.horizonDiagnosis;
    if (hd && (hd.fourHour || hd.daily || hd.weekly)) {
      const h4Score = hd.fourHour?.score ?? hd.daily?.score ?? 50;
      const dScore = hd.daily?.score ?? 50;
      const wScore = hd.weekly?.score ?? 50;
      const hScoreNorm = ((h4Score - 50) * 0.25 + (dScore - 50) * 0.45 + (wScore - 50) * 0.30) / 25;
      if (hScoreNorm * dirSign >= 0.45) triadBias += 2;
      else if (hScoreNorm * dirSign <= -0.45) triadBias -= 2;
    }

    if (intel.correlations && intel.correlations.btcVsUsdtD <= -0.55 && usdtdTrend === 'YÜKSELİŞ') {
      triadBias += direction === 'AL' ? -2 : 2;
    }
  }

  // Fear & Greed / Altcoin Season extreme guard
  if (macro.fearGreedValue !== null && macro.fearGreedValue !== undefined) {
    if (direction === 'AL' && macro.fearGreedValue >= 82) triadBias -= 2;
    if (direction === 'AL' && macro.fearGreedValue <= 20 && intel?.assets.USDTD?.trend === 'DÜŞÜŞ') triadBias += 2;
  }

  // Tarayıcı market breadth cross-tab nudge (-3..+3)
  if (Math.abs(scannerBreadthNorm) >= 0.25) {
    const breadthSign = direction === 'AL' ? scannerBreadthNorm : -scannerBreadthNorm;
    triadBias += Math.round(Math.max(-3, Math.min(3, breadthSign * 3.2)));
  }

  triadBias = Math.max(-20, Math.min(20, triadBias));

  const multiplier = Number(Math.max(0.68, Math.min(1.30, 1 + triadBias * 0.015)).toFixed(2));
  const rawScoreDelta = Math.round(triadBias * 0.58);
  const scoreDelta = direction === 'AL' ? rawScoreDelta : -rawScoreDelta;
  const confidenceDelta = Math.max(-16, Math.min(15, Math.round(triadBias * 0.78)));
  const veto = triadBias <= -11 && !strongDivergenceRecovery;

  const status: 'GÜÇLENDİRİCİ' | 'VETO' | 'NÖTR' =
    veto || triadBias <= -7 ? 'VETO' : triadBias >= 5 ? 'GÜÇLENDİRİCİ' : 'NÖTR';

  const liqTag = intel?.liquidityPulse ? ` · Likidite ${intel.liquidityPulse.label}` : '';
  const regimeSummary = intel?.regimeTitle || `BTC.D:${btcdomTrend} · USDT.D:${usdtdTrend} · DXY:${dxyTrend}`;
  const detail =
    status === 'GÜÇLENDİRİCİ'
      ? `${regimeSummary}${liqTag} · ×${multiplier.toFixed(2)} çarpan (+${confidenceDelta} güven)`
      : status === 'VETO'
      ? `${veto ? 'Makro Veto' : 'Ters Rüzgar'}: ${regimeSummary}${liqTag} · ×${multiplier.toFixed(2)} (${confidenceDelta} güven)`
      : `${regimeSummary}${liqTag} · ×1.00 nötr`;

  return {
    multiplier,
    scoreDelta,
    confidenceDelta,
    veto,
    status,
    regimeSummary,
    detail,
  };
}

export function buildTradePlan(
  direction: 'AL' | 'SAT' | 'NÖTR',
  price: number,
  atr: number,
  atrMult: number,
  supports: number[],
  resistances: number[],
  timeframe: Timeframe,
  balanceUsdt: number,
  riskPct: number
): TradePlan {
  if (direction === 'NÖTR' || price <= 0 || atr <= 0) {
    return {
      direction: 'BEKLE',
      entry: price,
      retestZoneLow: price,
      retestZoneHigh: price,
      stopLoss: price,
      tp1: price,
      tp2: price,
      tp3: price,
      riskReward: 0,
      estimatedDuration: getEstimatedDuration(timeframe),
      invalidation: 'Net teyit yok — işlem planı pasif',
      positionSizeUsdt: 0,
      positionQty: 0,
      riskAmountUsdt: 0,
    };
  }

  const slDistAtr = atr * Math.max(1.5, Math.min(2.6, atrMult));
  let stopLoss: number;
  let tp1: number;
  let tp2: number;
  let tp3: number;

  if (direction === 'AL') {
    const nearestSup = supports[0] && supports[0] < price ? supports[0] : price - slDistAtr;
    const structStop = nearestSup - atr * 0.35;
    stopLoss = Math.min(price - slDistAtr * 0.92, Math.max(price - atr * 2.6, structStop));
    const risk = Math.max(price - stopLoss, atr * 0.9);
    const nearestRes = resistances[0] && resistances[0] > price + risk * 1.4 ? resistances[0] : price + risk * 1.65;
    tp1 = price + risk * 0.7; // High-probability TP1 scale-out + breakeven lock
    tp2 = Math.max(price + risk * 1.65, nearestRes);
    tp3 = price + risk * 2.8;
  } else {
    const nearestRes = resistances[0] && resistances[0] > price ? resistances[0] : price + slDistAtr;
    const structStop = nearestRes + atr * 0.35;
    stopLoss = Math.max(price + slDistAtr * 0.92, Math.min(price + atr * 2.6, structStop));
    const risk = Math.max(stopLoss - price, atr * 0.9);
    const nearestSup = supports[0] && supports[0] < price - risk * 1.4 ? supports[0] : price - risk * 1.65;
    tp1 = price - risk * 0.7; // High-probability TP1 scale-out + breakeven lock
    tp2 = Math.min(price - risk * 1.65, nearestSup);
    tp3 = price - risk * 2.8;
  }

  const riskDist = Math.abs(price - stopLoss);
  const rewardDist = Math.abs(tp2 - price);
  const riskReward = riskDist > 1e-12 ? Number((rewardDist / riskDist).toFixed(2)) : 0;

  const riskAmountUsdt = (balanceUsdt * riskPct) / 100;
  const stopPct = riskDist / price;
  const positionSizeUsdt = stopPct > 0.0005 ? riskAmountUsdt / stopPct : 0;
  const positionQty = price > 0 ? positionSizeUsdt / price : 0;

  return {
    direction: direction === 'AL' ? 'LONG' : 'SHORT',
    entry: price,
    retestZoneLow: direction === 'AL' ? price - atr * 0.35 : price - atr * 0.15,
    retestZoneHigh: direction === 'AL' ? price + atr * 0.15 : price + atr * 0.35,
    stopLoss,
    tp1,
    tp2,
    tp3,
    riskReward,
    estimatedDuration: getEstimatedDuration(timeframe),
    invalidation:
      direction === 'AL'
        ? `${timeframe} mum kapanışı ${stopLoss.toFixed(price >= 10 ? 2 : 4)} altı → iptal`
        : `${timeframe} mum kapanışı ${stopLoss.toFixed(price >= 10 ? 2 : 4)} üstü → iptal`,
    positionSizeUsdt: Number(positionSizeUsdt.toFixed(2)),
    positionQty: Number(positionQty.toFixed(4)),
    riskAmountUsdt: Number(riskAmountUsdt.toFixed(2)),
  };
}

function sliceToLastClosedCandles(candles: Candle[]): {
  closedCandles: Candle[];
  evalIdx: number;
  isPreview: boolean;
} {
  const n = candles.length;
  if (n === 0) return { closedCandles: [], evalIdx: 0, isPreview: false };
  let evalIdx = n - 1;
  while (evalIdx > 0 && !candles[evalIdx].isClosed) evalIdx--;
  const isPreview = Boolean(candles[n - 1] && !candles[n - 1].isClosed);
  return {
    closedCandles: candles.slice(0, evalIdx + 1),
    evalIdx,
    isPreview,
  };
}

function classifyDirectionFromCandles(candles?: Candle[]): TrendDirection {
  if (!candles || candles.length < 30) return 'NÖTR';
  const { closedCandles } = sliceToLastClosedCandles(candles);
  if (closedCandles.length < 30) return 'NÖTR';
  const arr = candlesToArrays(closedCandles);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const idx = arr.n - 1;
  const score =
    (arr.close[idx] > ema50[idx] ? 1 : -1) +
    (ema21[idx] > ema50[idx] ? 1 : -1) +
    st.direction[idx];
  if (score >= 2) return 'AL';
  if (score <= -2) return 'SAT';
  return 'NÖTR';
}

interface CachedHeavySignalBundle {
  vp: ReturnType<typeof calcVolumeProfile>;
  nw: ReturnType<typeof calcNonRepaintingNW>;
  rsi: Float64Array;
  connorsRsi: Float64Array;
  invFisherRsi: Float64Array;
  stoch: ReturnType<typeof calcStochRSI>;
  macd: ReturnType<typeof calcMACD>;
  wt: ReturnType<typeof calcWaveTrend>;
  cci: Float64Array;
  squeeze: ReturnType<typeof calcSqueezeMomentum>;
  obv: Float64Array;
  obvEma: Float64Array;
  cmf: Float64Array;
  cvdDeltaArr: Float64Array;
  cvd: Float64Array;
  absorptionSignal: ReturnType<typeof detectBarAbsorption>;
  smcZones: ReturnType<typeof detectOrderBlocksAndFVG>;
  rsVsBtc: number | null;
  struct: ReturnType<typeof analyzeStructureAndSR>;
  divRsi: ReturnType<typeof detectDivergence>;
  divMacd: ReturnType<typeof detectDivergence>;
  divEngineRes: DivergenceEngineResult;
  div5PByConfirmIdx: Map<number, ConfirmedDivergenceEvent>;
  lorentzian: ReturnType<typeof calcLorentzianScore>;
  bub3: ReturnType<typeof computeBub3>;
  tdiPro: ReturnType<typeof computeTdiPro>;
  earlyPulse: ReturnType<typeof computeEarlyPulse>;
  qqeMod: ReturnType<typeof computeQQEMod>;
  stcSummary: ReturnType<typeof computeSchaffTrendCycle>;
  smartFlow: ReturnType<typeof computeSmartFlowOscillator>;
  quantumTrend: ReturnType<typeof computeQuantumTrendOscillator>;
  marketRegimeSub: ReturnType<typeof computeMarketRegimeSeries>;
  hullSuite: ReturnType<typeof calcHullSuite>;
  sslHybrid: ReturnType<typeof calcSSLHybrid>;
  anchoredVwap: ReturnType<typeof calcAnchoredSwingVWAP>;
  mcGinley: Float64Array;
  ichi: ReturnType<typeof calcIchimoku>;
  calibratedConfluence: ReturnType<typeof computeCalibratedConfluence>;
  patternCurrent: ReturnType<typeof detectCandlePatterns>;
  pattern4H: ReturnType<typeof detectCandlePatterns> | null;
  pattern1D: ReturnType<typeof detectCandlePatterns> | null;
  nqSuite: ReturnType<typeof computeNqSuite>;
  subPanelConfluence: ReturnType<typeof computeSubPanelConfluence>;
  utNadarayaCombo: UtNadarayaComboSummary;
  autoFibGeo: ReturnType<typeof computeAutoChartGeometry>;
  temporalRankings: ReturnType<typeof computeTimeframeRankings> | null;
}

const SIGNAL_HEAVY_CACHE = new Map<string, CachedHeavySignalBundle>();
const MAX_HEAVY_CACHE_ENTRIES = 32;

export function evaluateSignalEngine(ctx: SignalEngineContext): SignalAssessment {
  const { timeframe, symbol } = ctx;
  const rawCandles = ctx.candles;
  const liveIdx = rawCandles.length - 1;
  const { closedCandles: candles, evalIdx, isPreview } = sliceToLastClosedCandles(rawCandles);
  const n = candles.length;
  const arr: SeriesArrays = candlesToArrays(candles);

  const closedCandles4H = ctx.candles4H ? sliceToLastClosedCandles(ctx.candles4H).closedCandles : undefined;
  const closedCandles1D = ctx.candles1D ? sliceToLastClosedCandles(ctx.candles1D).closedCandles : undefined;
  const closedBtcCandles = ctx.btcCandles ? sliceToLastClosedCandles(ctx.btcCandles).closedCandles : undefined;

  const evalClose = arr.close[evalIdx] || 0;
  const liveMarkPrice = (liveIdx >= 0 ? rawCandles[liveIdx]?.close : undefined) || evalClose;

  // STEP 1 (Priority Core Fast Path): Compute core trend, volatility & regime FIRST
  const ema9 = calcEMA(arr.close, 9);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const ema200 = calcEMA(arr.close, 200);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const ut = calcUTBot(arr.high, arr.low, arr.close, 1.8, 10, 3);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);
  const er = calcKaufmanER(arr.close, 10);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const bb = calcBollinger(arr.close, 20, 2);
  const rvol = calcRVOL(arr.volume, 20);
  const parkinson = calcParkinsonVolatility(arr.high, arr.low, 20);
  const { dynamicAtr: dynamicAtrSeries, parkinsonRatio } = computeDynamicAtrSeries(arr, atr, parkinson);
  const atrPercentile = calcAtrPercentile(atr, arr.close, evalIdx, 100);

  // ATR% & Parkinson-Volatility Dynamic ATR + 50-bar sigma shock check (prioritized before heavy indicators)
  const atrVal = atr[evalIdx] || 0;
  const dynamicAtrVal = dynamicAtrSeries[evalIdx] || atrVal;
  const parkinsonRatioVal = parkinsonRatio[evalIdx] || 1;
  const atrPct = evalClose > 0 ? (atrVal / evalClose) * 100 : 0;
  let atrMean = 0;
  const atrWin = Math.min(50, evalIdx + 1);
  for (let i = evalIdx - atrWin + 1; i <= evalIdx; i++) {
    atrMean += arr.close[i] > 0 ? (atr[i] / arr.close[i]) * 100 : 0;
  }
  atrMean /= Math.max(1, atrWin);
  let atrVar = 0;
  for (let i = evalIdx - atrWin + 1; i <= evalIdx; i++) {
    const p = arr.close[i] > 0 ? (atr[i] / arr.close[i]) * 100 : 0;
    atrVar += (p - atrMean) * (p - atrMean);
  }
  const atrStd = Math.sqrt(atrVar / Math.max(1, atrWin));
  const volShock = atrPct > atrMean + 3 * Math.max(atrStd, 0.05);

  const adxVal = adxRes.adx[evalIdx] || 0;
  const chopVal = chop[evalIdx] ?? 50;
  const erVal = er[evalIdx] || 0;
  const rvolVal = rvol[evalIdx] || 1;
  const squeeze = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);

  // Layer A: Regime Gate (computed upfront so heavy cache & lookbacks adapt automatically)
  let regime: MarketRegime = 'RANGE';
  let regimeModeNote = 'Bant uçlarında ortalamaya dönüş modu';
  if (volShock || (bb.widthPct[evalIdx] > bb.widthPct[Math.max(0, evalIdx - 10)] * 1.45 && adxVal > 26)) {
    regime = 'EXPANSION';
    regimeModeNote = 'Yüksek volatilite genişlemesi — sıkı risk yönetimi';
  } else if (chopVal > 61.8 && adxVal < 19 && erVal < 0.22) {
    regime = 'CHOP';
    regimeModeNote =
      squeeze.squeezeOn[evalIdx] === 1
        ? 'Yatay sıkışma (Squeeze) — boşalım bekleniyor'
        : 'Yatay/gürültülü piyasa — sinyal üretimi durduruldu';
  } else if (adxVal >= 23 && chopVal < 55) {
    regime = 'TREND';
    regimeModeNote = 'Trend modu — yalnızca trend yönünde geri çekilme girişleri';
  }

  const isHighVolatility =
    volShock ||
    regime === 'EXPANSION' ||
    atrPct >= 1.45 ||
    rvolVal >= 1.75 ||
    timeframe === '1m' ||
    timeframe === '5m';

  // Macro + Horizon + Tarayıcı directional bias normalized (-1..+1)
  const macroIntel = ctx.macro?.intelligence;
  const isBtcSymbol = symbol === 'BTCUSDT';
  const macroBiasRaw = macroIntel
    ? isBtcSymbol
      ? macroIntel.btcBuyBoost - macroIntel.btcSellBoost
      : macroIntel.altBuyBoost - macroIntel.altSellBoost
    : 0;
  const liqPulseNorm = macroIntel?.liquidityPulse ? macroIntel.liquidityPulse.score / 100 : 0;
  const horizonBiasNorm = macroIntel?.horizonDiagnosis
    ? Math.max(
        -1,
        Math.min(
          1,
          (((macroIntel.horizonDiagnosis.fourHour?.score ?? macroIntel.horizonDiagnosis.daily?.score ?? 50) - 50) * 0.25 +
            ((macroIntel.horizonDiagnosis.daily?.score ?? 50) - 50) * 0.45 +
            ((macroIntel.horizonDiagnosis.weekly?.score ?? 50) - 50) * 0.3) /
            24
        )
      )
    : 0;
  const scannerList = ctx.scannerRows && ctx.scannerRows.length >= 10 ? ctx.scannerRows : null;
  const scannerBuyCount = scannerList ? scannerList.filter((r) => r.primaryScore >= 58).length : 0;
  const scannerSellCount = scannerList ? scannerList.filter((r) => r.primaryScore <= 42).length : 0;
  const scannerBreadthNorm = scannerList
    ? Math.max(-1, Math.min(1, ((scannerBuyCount - scannerSellCount) / scannerList.length) * 1.9))
    : 0;
  const scannerSymbolRow = ctx.scannerRows?.find((r) => r.symbol === symbol) ?? null;

  const macroBiasNorm = Math.max(
    -1,
    Math.min(1, (macroBiasRaw / 14) * 0.62 + liqPulseNorm * 0.24 + horizonBiasNorm * 0.14)
  );

  // HTF Context (4H & 1D) resolved early
  const stVoteFast: TrendDirection = st.direction[evalIdx] === 1 ? 'AL' : 'SAT';
  const utVoteFast: TrendDirection = ut.direction[evalIdx] === 1 ? 'AL' : 'SAT';
  const dir4H = closedCandles4H
    ? classifyDirectionFromCandles(closedCandles4H)
    : timeframe === '4h'
    ? stVoteFast === utVoteFast
      ? stVoteFast
      : 'NÖTR'
    : 'NÖTR';
  const dir1D = closedCandles1D
    ? classifyDirectionFromCandles(closedCandles1D)
    : timeframe === '1d'
    ? stVoteFast === utVoteFast
      ? stVoteFast
      : 'NÖTR'
    : 'NÖTR';

  // STEP 2 (Closed-Bar Heavy Metric Cache): Reuse less-critical heavy geometry & suite series on rapid ticks & high volatility
  const last4HT = closedCandles4H?.[closedCandles4H.length - 1]?.time ?? 0;
  const last1DT = closedCandles1D?.[closedCandles1D.length - 1]?.time ?? 0;
  const btcLastT = closedBtcCandles?.[closedBtcCandles.length - 1]?.time ?? 0;
  const derivImbBucket = ctx.derivatives
    ? Math.round(ctx.derivatives.bidAskImbalance * (isHighVolatility ? 4 : 10))
    : 0;
  const heavyCacheKey = `${symbol}|${timeframe}|${n}|${evalIdx}|${arr.time[evalIdx]}|${arr.close[evalIdx]}|${last4HT}|${last1DT}|${btcLastT}|${regime}|${Math.round(macroBiasNorm * 20)}|${Math.round(scannerBreadthNorm * 20)}|${dir4H}|${dir1D}|${ctx.params.nwBandwidth}|${ctx.params.nwMultiplier}|${ctx.params.bub3Smoothing}|${ctx.params.minBarsBetweenMarkers}|${ctx.confidenceThreshold}|${Math.round(ctx.weights.trendB * 10)}|${Math.round(ctx.weights.momentumC * 10)}|${Math.round(ctx.weights.volumeD * 10)}|${Math.round(ctx.weights.derivativesE * 10)}|${Math.round(ctx.weights.contextF * 10)}|${Math.round(ctx.weights.whaleG * 10)}|${Math.round(ctx.weights.orderFlowH * 10)}|${Math.round(ctx.weights.onChainI * 10)}|${derivImbBucket}|${isHighVolatility ? 1 : 0}|${ctx.scanLite ? 1 : 0}`;

  const cachedHeavy = SIGNAL_HEAVY_CACHE.get(heavyCacheKey);
  let heavy: CachedHeavySignalBundle;
  if (cachedHeavy) {
    heavy = cachedHeavy;
  } else {
    const vpLookback = isHighVolatility ? 90 : 120;
    const smcLookback = isHighVolatility ? 56 : 80;
    const vp = calcVolumeProfile(candles, vpLookback, 24);
    const nw = calcNonRepaintingNW(
      arr.high,
      arr.low,
      arr.close,
      ctx.params.nwBandwidth,
      ctx.params.nwMultiplier
    );
    const rsi = calcRSI(arr.close, 14);
    const connorsRsi = calcConnorsRSI(arr.close, 3, 2, 100);
    const invFisherRsi = calcInverseFisherRSI(arr.close, 5, 9);
    const stoch = calcStochRSI(arr.close, 14, 14, 3, 3);
    const macd = calcMACD(arr.close, 12, 26, 9);
    const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
    const cci = calcCCI(arr.high, arr.low, arr.close, 20);
    const obv = calcOBV(arr.close, arr.volume);
    const obvEma = calcEMA(obv, 10);
    const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
    const { delta: cvdDeltaArr, cvd } = calcCVD(arr.volume, arr.takerBuy);
    const absorptionSignal = detectBarAbsorption(arr.open, arr.high, arr.low, arr.close, rvol, evalIdx);
    const smcZones = detectOrderBlocksAndFVG(candles, smcLookback);
    const rsVsBtc = symbol === 'BTCUSDT' ? 50 : calcRelativeStrengthVsBtc(candles, closedBtcCandles);
    const struct = analyzeStructureAndSR(arr.high, arr.low, arr.close, atr, 3);
    const divRsi = detectDivergence(arr.high, arr.low, rsi, 3);
    const divMacd = detectDivergence(arr.high, arr.low, macd.hist, 3);
    const divergenceEngine = new DivergenceEngine(5, 5);
    const divEngineRes = divergenceEngine.detect(candles, rsi);
    const div5PByConfirmIdx = new Map<number, ConfirmedDivergenceEvent>();
    for (const ev of divEngineRes.events) {
      div5PByConfirmIdx.set(ev.confirmIndex, ev);
    }
    const lorentzian = calcLorentzianScore(arr.close, rsi, wt.wt1, cci, adxRes.adx, evalIdx);
    const bub3 = computeBub3(
      candles,
      arr,
      ctx.params.bub3Smoothing,
      ctx.params.minBarsBetweenMarkers
    );
    const tdiPro = computeTdiPro(candles, arr);
    const earlyPulse = computeEarlyPulse(candles, arr, macroBiasNorm);
    const qqeMod = computeQQEMod(candles, arr);
    const stcSummary = computeSchaffTrendCycle(candles, arr);
    const smartFlow = computeSmartFlowOscillator(candles, arr);
    const quantumTrend = computeQuantumTrendOscillator(candles, arr);
    const marketRegimeSub = computeMarketRegimeSeries(candles, arr);
    const hullSuite = calcHullSuite(arr.close, 55);
    const sslHybrid = calcSSLHybrid(arr.high, arr.low, arr.close, 60);
    const anchoredVwap = calcAnchoredSwingVWAP(arr.high, arr.low, arr.close, arr.volume, 140);
    const mcGinley = calcMcGinley(arr.close, 14);
    const ichi = calcIchimoku(arr.high, arr.low);

    const calibratedConfluence = computeCalibratedConfluence(
      candles,
      ctx.weights,
      ctx.params,
      ctx.confidenceThreshold,
      macroBiasNorm,
      {
        arr,
        ema21,
        ema50,
        ema200,
        st,
        ut,
        adx: adxRes,
        chop,
        atr,
        dynamicAtr: dynamicAtrSeries,
        rsi,
        crsi: connorsRsi,
        macd,
        obv,
        obvEma,
        cmf,
        cvd,
        rvol,
        wt,
        sqz: squeeze,
        nw,
        bub3,
        tdiPro,
        earlyPulse,
        divEngineRes,
        qqeMod,
        stcSummary,
        smartFlow,
      }
    );

    const patternCurrent = detectCandlePatterns(candles, timeframe);
    const pattern4H = closedCandles4H ? detectCandlePatterns(closedCandles4H, '4h') : timeframe === '4h' ? patternCurrent : null;
    const pattern1D = closedCandles1D ? detectCandlePatterns(closedCandles1D, '1d') : timeframe === '1d' ? patternCurrent : null;

    const nqSuite = computeNqSuite(candles, ctx.derivatives, regime, {
      macroBiasNorm,
      htfDir4H: dir4H,
      htfDir1D: dir1D,
      liquidityPulseScore: macroIntel?.liquidityPulse?.score,
      scannerBreadthNorm,
    });

    const utNadarayaCombo = computeUtNadarayaCombo({
      candles,
      arr,
      nwBandwidth: ctx.params.nwBandwidth,
      nwMultiplier: ctx.params.nwMultiplier,
      derivatives: ctx.derivatives,
    });

    const subPanelConfluence = computeSubPanelConfluence({
      candles,
      compositeReversal: calibratedConfluence.series.compositeReversal,
      quantumTrend,
      smartFlow,
      qqeMod,
      stcSummary,
      marketRegimeSub,
      macroBiasNorm,
      ichimokuFusion: nqSuite.ichimokuFusion,
      utNadarayaCombo,
      scannerBreadthNorm,
    });

    const autoFibGeo = ctx.scanLite
      ? null
      : computeAutoChartGeometry(candles, timeframe, null, subPanelConfluence);
    const temporalRankings =
      !ctx.scanLite && candles.length >= 65
        ? computeTimeframeRankings(candles, timeframe, utNadarayaCombo)
        : null;

    heavy = {
      vp,
      nw,
      rsi,
      connorsRsi,
      invFisherRsi,
      stoch,
      macd,
      wt,
      cci,
      squeeze,
      obv,
      obvEma,
      cmf,
      cvdDeltaArr,
      cvd,
      absorptionSignal,
      smcZones,
      rsVsBtc,
      struct,
      divRsi,
      divMacd,
      divEngineRes,
      div5PByConfirmIdx,
      lorentzian,
      bub3,
      tdiPro,
      earlyPulse,
      qqeMod,
      stcSummary,
      smartFlow,
      quantumTrend,
      marketRegimeSub,
      hullSuite,
      sslHybrid,
      anchoredVwap,
      mcGinley,
      ichi,
      calibratedConfluence,
      patternCurrent,
      pattern4H,
      pattern1D,
      nqSuite,
      subPanelConfluence,
      utNadarayaCombo,
      autoFibGeo,
      temporalRankings,
    };

    if (SIGNAL_HEAVY_CACHE.size >= MAX_HEAVY_CACHE_ENTRIES) {
      const oldestKey = SIGNAL_HEAVY_CACHE.keys().next().value;
      if (oldestKey !== undefined) SIGNAL_HEAVY_CACHE.delete(oldestKey);
    }
    SIGNAL_HEAVY_CACHE.set(heavyCacheKey, heavy);
  }

  const {
    vp,
    nw,
    rsi,
    connorsRsi,
    invFisherRsi,
    stoch,
    macd,
    wt,
    obv,
    obvEma,
    cmf,
    cvdDeltaArr,
    cvd,
    absorptionSignal,
    smcZones,
    rsVsBtc,
    struct,
    divRsi,
    divMacd,
    divEngineRes,
    div5PByConfirmIdx,
    lorentzian,
    bub3,
    tdiPro,
    earlyPulse,
    qqeMod,
    stcSummary,
    smartFlow,
    hullSuite,
    sslHybrid,
    anchoredVwap,
    mcGinley,
    ichi,
    calibratedConfluence,
    patternCurrent,
    pattern4H,
    pattern1D,
    nqSuite,
    subPanelConfluence,
    utNadarayaCombo,
    autoFibGeo,
    temporalRankings,
  } = heavy;

  // Streamlined 4-Pillar Model: (1) Rejim + (2) Trend + (3) Momentum + (4) Whale G-Katmanı
  const dirToNum = (d: TrendDirection) => (d === 'AL' ? 1 : d === 'SAT' ? -1 : 0);
  const votes: IndicatorVote[] = [];
  const addVote = (
    name: string,
    group: IndicatorVote['group'],
    valueText: string,
    vote: TrendDirection,
    weight: number,
    strengthPct?: number
  ) => {
    votes.push({ name, group, valueText, vote, strengthPct, weight });
  };

  // --- Key Base Metrics Needed Across Pillars & KeyMetrics ---
  const rsiVal = rsi[evalIdx];
  const sk = stoch.k[evalIdx];
  const macdHistVal = macd.hist[evalIdx];
  const macdHistPrev = macd.hist[Math.max(0, evalIdx - 1)];
  const wtVal = wt.wt1[evalIdx];
  const ifrVal = invFisherRsi[evalIdx];
  const obvSlopeDir: 'UP' | 'DOWN' | 'FLAT' =
    obv[evalIdx] > obvEma[evalIdx] * 1.0001 ? 'UP' : obv[evalIdx] < obvEma[evalIdx] * 0.9999 ? 'DOWN' : 'FLAT';
  const obvVote: TrendDirection = obvSlopeDir === 'UP' ? 'AL' : obvSlopeDir === 'DOWN' ? 'SAT' : 'NÖTR';
  const cvdDeltaRecent = cvd[evalIdx] - cvd[Math.max(0, evalIdx - 5)];
  const cvdVote: TrendDirection = cvdDeltaRecent > 0 ? 'AL' : cvdDeltaRecent < 0 ? 'SAT' : 'NÖTR';

  // --- PILLAR 2 (CORE TREND): Supertrend + UT Bot + EMA 21/50 + HTF ---
  const stVote: TrendDirection = st.direction[evalIdx] === 1 ? 'AL' : 'SAT';
  const utVote: TrendDirection = ut.direction[evalIdx] === 1 ? 'AL' : 'SAT';
  const stUtAligned = stVote === utVote;
  const ema21v50: TrendDirection = ema21[evalIdx] > ema50[evalIdx] ? 'AL' : ema21[evalIdx] < ema50[evalIdx] ? 'SAT' : 'NÖTR';
  const priceVs50: TrendDirection = arr.close[evalIdx] > ema50[evalIdx] ? 'AL' : 'SAT';
  const ema9v21: TrendDirection = ema9[evalIdx] > ema21[evalIdx] ? 'AL' : ema9[evalIdx] < ema21[evalIdx] ? 'SAT' : 'NÖTR';
  const safeAtr = Math.max(dynamicAtrVal, arr.close[evalIdx] * 0.002);

  // Individual Supertrend strength % (clean 55..98)
  let stStr = 68;
  const stDistAtr = Math.abs(arr.close[evalIdx] - st.line[evalIdx]) / safeAtr;
  if (stDistAtr >= 0.4 && stDistAtr <= 3.5) stStr += 8;
  if (adxVal >= 22 && ((stVote === 'AL' && adxRes.diPlus[evalIdx] > adxRes.diMinus[evalIdx]) || (stVote === 'SAT' && adxRes.diMinus[evalIdx] > adxRes.diPlus[evalIdx]))) {
    stStr += 8;
  }
  if (priceVs50 === stVote && ema21v50 === stVote) stStr += 7;
  if (stUtAligned) stStr += 5;
  if (chopVal > 60 && adxVal < 20) stStr -= 12;
  const stStrength = Math.max(50, Math.min(98, Math.round(stStr)));
  const supertrendSignal: CoreTrendSignal = {
    direction: stVote,
    strength: stStrength,
    text: `${stVote} %${stStrength}`,
  };

  // Individual UT Bot strength % (clean 55..98)
  let utStr = 68;
  const utDistAtr = Math.abs(arr.close[evalIdx] - ut.stop[evalIdx]) / safeAtr;
  if (utDistAtr >= 0.35 && utDistAtr <= 3.5) utStr += 8;
  if (obvVote === utVote || cvdVote === utVote) utStr += 7;
  if (ema9v21 === utVote) utStr += 6;
  if (stUtAligned) utStr += 6;
  if (chopVal > 60 && adxVal < 20) utStr -= 12;
  const utStrength = Math.max(50, Math.min(98, Math.round(utStr)));
  const utBotSignal: CoreTrendSignal = {
    direction: utVote,
    strength: utStrength,
    text: `${utVote} %${utStrength}`,
  };

  addVote('Supertrend (10,3)', 'Trend', supertrendSignal.text, stVote, 3.0, stStrength);
  addVote('UT Bot (Adaptif)', 'Trend', utBotSignal.text, utVote, 2.8, utStrength);

  const emaStructDir: TrendDirection =
    priceVs50 === 'AL' && ema21v50 === 'AL'
      ? 'AL'
      : priceVs50 === 'SAT' && ema21v50 === 'SAT'
      ? 'SAT'
      : 'NÖTR';
  const emaStructStrength = emaStructDir !== 'NÖTR' ? (ema9v21 === emaStructDir ? 88 : 74) : 50;
  addVote(
    'EMA 21/50 Trend Yapısı',
    'Trend',
    emaStructDir === 'NÖTR' ? 'NÖTR' : `${emaStructDir} %${emaStructStrength}`,
    emaStructDir,
    2.2,
    emaStructStrength
  );

  const hullDir: TrendDirection = hullSuite.trend[evalIdx] === 1 ? 'AL' : 'SAT';
  const sslDir: TrendDirection =
    sslHybrid.hlv[evalIdx] === 1 && arr.close[evalIdx] >= sslHybrid.baseline[evalIdx]
      ? 'AL'
      : sslHybrid.hlv[evalIdx] === -1 && arr.close[evalIdx] <= sslHybrid.baseline[evalIdx]
      ? 'SAT'
      : 'NÖTR';
  const hullSslVote: TrendDirection =
    hullDir === sslDir ? hullDir : sslDir === 'NÖTR' ? hullDir : 'NÖTR';
  const hullSslStrength = hullDir === sslDir ? 88 : hullSslVote !== 'NÖTR' ? 70 : 50;
  addVote(
    'Hull Suite (HMA 55) & SSL Hybrid',
    'Trend',
    hullSslVote === 'NÖTR' ? 'NÖTR (Geçiş)' : `${hullSslVote} %${hullSslStrength}`,
    hullSslVote,
    2.4,
    hullSslStrength
  );

  // Ichimoku Kumo + WaveTrend + CVD/RVOL Erken AL/SAT Sinyali
  const ichiTurns: { barIndex: number; time: number; direction: 'AL' | 'SAT'; price: number; reason: string }[] = [];
  let lastIchiTurnIdx = -99;
  let lastBullIchiTurnIdx = -99;
  let lastBearIchiTurnIdx = -99;
  const ichiScanStart = Math.max(52, evalIdx - 240);
  for (let i = ichiScanStart; i <= evalIdx; i++) {
    const cloudTop = Math.max(ichi.spanA[i], ichi.spanB[i]);
    const cloudBot = Math.min(ichi.spanA[i], ichi.spanB[i]);
    const prevTenkan = ichi.tenkan[Math.max(0, i - 1)];
    const prevKijun = ichi.kijun[Math.max(0, i - 1)];
    const prevClose = arr.close[Math.max(0, i - 1)];
    const prevWt1 = wt.wt1[Math.max(0, i - 1)];
    const prevWt2 = wt.wt2[Math.max(0, i - 1)];

    const bullCross =
      arr.close[i] > ichi.tenkan[i] &&
      (prevClose <= prevTenkan || (arr.close[i] > ichi.kijun[i] && prevClose <= prevKijun));
    const kumoSupportBounce =
      arr.low[i] <= cloudTop * 1.006 && arr.close[i] > cloudBot * 0.996 && arr.close[i] > ichi.tenkan[i];
    const wtBullTurn =
      wt.wt1[i] > wt.wt2[i] && (prevWt1 <= prevWt2 || wt.wt1[i] > prevWt1) && wt.wt1[i] < 25;
    const flowBull = cvdDeltaArr[i] > 0 || rvol[i] >= 1.05;
    const bullEarly = (bullCross || kumoSupportBounce) && wtBullTurn && flowBull && arr.close[i] > arr.open[i];

    const bearCross =
      arr.close[i] < ichi.tenkan[i] &&
      (prevClose >= prevTenkan || (arr.close[i] < ichi.kijun[i] && prevClose >= prevKijun));
    const kumoReject =
      arr.high[i] >= cloudBot * 0.994 && arr.close[i] < cloudTop * 1.004 && arr.close[i] < ichi.tenkan[i];
    const wtBearTurn =
      wt.wt1[i] < wt.wt2[i] && (prevWt1 >= prevWt2 || wt.wt1[i] < prevWt1) && wt.wt1[i] > -25;
    const flowBear = cvdDeltaArr[i] < 0 || rvol[i] >= 1.05;
    const bearEarly = (bearCross || kumoReject) && wtBearTurn && flowBear && arr.close[i] < arr.open[i];

    if (bullEarly && !bearEarly && i - lastIchiTurnIdx >= 10 && i - lastBullIchiTurnIdx >= 16) {
      lastIchiTurnIdx = i;
      lastBullIchiTurnIdx = i;
      ichiTurns.push({
        barIndex: i,
        time: arr.time[i],
        direction: 'AL',
        price: arr.close[i],
        reason: kumoSupportBounce
          ? 'Kumo alt desteği + WaveTrend yukarı dönüş'
          : 'Tenkan/Kijun üstü kırılım + WaveTrend AL',
      });
    } else if (bearEarly && !bullEarly && i - lastIchiTurnIdx >= 10 && i - lastBearIchiTurnIdx >= 16) {
      lastIchiTurnIdx = i;
      lastBearIchiTurnIdx = i;
      ichiTurns.push({
        barIndex: i,
        time: arr.time[i],
        direction: 'SAT',
        price: arr.close[i],
        reason: kumoReject
          ? 'Kumo direnç reddi + WaveTrend aşağı dönüş'
          : 'Tenkan/Kijun altı kırılım + WaveTrend SAT',
      });
    }
  }

  const evalCloudTop = Math.max(ichi.spanA[evalIdx], ichi.spanB[evalIdx]);
  const evalCloudBot = Math.min(ichi.spanA[evalIdx], ichi.spanB[evalIdx]);
  const latestIchiTurn = ichiTurns.length > 0 ? ichiTurns[ichiTurns.length - 1] : null;
  const recentIchiTurn = latestIchiTurn && evalIdx - latestIchiTurn.barIndex <= 2 ? latestIchiTurn : null;

  let ichiEarlyDir: TrendDirection = 'NÖTR';
  let ichiEarlyLabel = 'Kumo Nötr';
  let ichiEarlyStrength = 50;
  let ichiEarlyReason = 'Fiyat Kumo bulutu içinde dengeleniyor';

  if (recentIchiTurn) {
    ichiEarlyDir = recentIchiTurn.direction;
    ichiEarlyLabel = recentIchiTurn.direction === 'AL' ? 'KUMO ERKEN AL' : 'KUMO ERKEN SAT';
    ichiEarlyStrength = Math.min(94, 78 + (rvolVal >= 1.15 ? 8 : 0) + (arr.close[evalIdx] > evalCloudTop || arr.close[evalIdx] < evalCloudBot ? 6 : 0));
    ichiEarlyReason = recentIchiTurn.reason;
  } else if (arr.close[evalIdx] > evalCloudTop && ichi.tenkan[evalIdx] >= ichi.kijun[evalIdx] && wt.wt1[evalIdx] > wt.wt2[evalIdx]) {
    ichiEarlyDir = 'AL';
    ichiEarlyLabel = 'Kumo Üstü + WT AL';
    ichiEarlyStrength = 80;
    ichiEarlyReason = 'Kumo bulutu üstünde Tenkan ≥ Kijun ve WaveTrend yukarı';
  } else if (arr.close[evalIdx] < evalCloudBot && ichi.tenkan[evalIdx] <= ichi.kijun[evalIdx] && wt.wt1[evalIdx] < wt.wt2[evalIdx]) {
    ichiEarlyDir = 'SAT';
    ichiEarlyLabel = 'Kumo Altı + WT SAT';
    ichiEarlyStrength = 80;
    ichiEarlyReason = 'Kumo bulutu altında Tenkan ≤ Kijun ve WaveTrend aşağı';
  }

  addVote(
    'Ichimoku Kumo & WaveTrend (İkincil)',
    'Trend',
    ichiEarlyDir === 'NÖTR' ? 'NÖTR (Bulut İçi)' : `${ichiEarlyLabel} %${ichiEarlyStrength}`,
    ichiEarlyDir,
    1.2,
    ichiEarlyStrength
  );

  // Primary Early Combo: UT Bot + Nadaraya-Watson (Band Fusion + Multi-Indicator Cross-Talk)
  const utNwLatest = utNadarayaCombo.latestSignal;
  const utNwRecent = utNwLatest && evalIdx - utNwLatest.barIndex <= 5 ? utNwLatest : null;
  const utNwVote: TrendDirection = utNwRecent ? utNwRecent.direction : utNadarayaCombo.currentDirection;
  const utNwStrength = utNwRecent ? utNwRecent.confidence : utNadarayaCombo.strength;
  const utNwFused = Boolean(utNwRecent?.isBandFusion || utNwRecent?.kind === 'COMBO_BUY' || utNwRecent?.kind === 'COMBO_SELL');
  addVote(
    'UT Bot + Nadaraya Kanal Kombinasyonu',
    'Trend',
    utNwRecent
      ? `${utNwRecent.label} %${utNwRecent.confidence}${
          utNwRecent.alignedIndicators?.length ? ` (${utNwRecent.alignedIndicators.slice(0, 3).join('+')})` : ''
        }`
      : utNwVote === 'NÖTR'
      ? `NÖTR (${utNadarayaCombo.currentZone})`
      : `${utNwVote} · ${utNadarayaCombo.currentZone} %${utNwStrength}`,
    utNwVote,
    utNwFused ? 3.6 : 3.0,
    utNwStrength
  );

  // NQ-Ichimoku-Fusion (Optional Secondary Context)
  const icf = nqSuite.ichimokuFusion;
  const icfLatest = icf?.latestSignal ?? null;
  const icfRecentEntry =
    icfLatest &&
    (icfLatest.kind === 'ENTRY_LONG' || icfLatest.kind === 'ENTRY_SHORT') &&
    evalIdx - icfLatest.barIndex <= 4
      ? icfLatest
      : null;
  const icfActivePt = icf?.series[evalIdx];
  const icfVote: TrendDirection =
    icfRecentEntry?.kind === 'ENTRY_LONG' ||
    (icfActivePt?.cloudPos === 'BULUT ÜSTÜ' && icfActivePt?.momentumDir === 'BULL')
      ? 'AL'
      : icfRecentEntry?.kind === 'ENTRY_SHORT' ||
        (icfActivePt?.cloudPos === 'BULUT ALTI' && icfActivePt?.momentumDir === 'BEAR')
      ? 'SAT'
      : 'NÖTR';
  const icfStrength =
    icfRecentEntry
      ? icfRecentEntry.confidence
      : icfVote === 'AL'
      ? icfActivePt?.ttmColor === 'LIME'
        ? 84
        : 76
      : icfVote === 'SAT'
      ? icfActivePt?.ttmColor === 'RED'
        ? 84
        : 76
      : 50;
  addVote(
    'NQ-Ichimoku-Fusion (İkincil)',
    'Trend',
    icfRecentEntry
      ? icfRecentEntry.label
      : icfVote === 'NÖTR'
      ? `NÖTR (${icf?.cloudPos ?? 'Bulut İçi'})`
      : `${icfVote} · KUMO %${icfStrength}`,
    icfVote,
    1.3,
    icfStrength
  );

  // --- PILLAR 1 (REJİM): Market Regime + ADX/DI + Macro Triad ---
  const diDir: TrendDirection =
    adxVal >= 20 ? (adxRes.diPlus[evalIdx] >= adxRes.diMinus[evalIdx] ? 'AL' : 'SAT') : 'NÖTR';
  const regimeStrength =
    regime === 'TREND' ? Math.min(96, Math.round(68 + (adxVal - 20) * 1.4)) : regime === 'EXPANSION' ? 80 : regime === 'RANGE' ? 62 : 35;
  addVote(
    'Piyasa Rejimi & ADX',
    'Volatilite',
    regime === 'CHOP' ? 'YATAY (CHOP)' : `${regime} · ADX ${adxVal.toFixed(0)}`,
    diDir,
    2.5,
    regimeStrength
  );

  // --- PILLAR 3 (MOMENTUM): TDI Pro (with Market Volatility Band width filter) + 5-Pivot DivergenceEngine ---
  const tdiPoint = tdiPro.series[evalIdx];
  const tdiPlVal = tdiPoint?.rsiPl ?? 50;
  const tdiTslVal = tdiPoint?.tsl ?? 50;
  const tdiMblVal = tdiPoint?.mbl ?? 50;
  const tdiVbWidth = tdiPoint?.vbWidth ?? Math.max(0, (tdiPoint?.vbHigh ?? 65) - (tdiPoint?.vbLow ?? 35));
  const tdiVbQuality = tdiPro.vbVolatilityQuality ?? (tdiVbWidth < 13.5 ? 'DÜŞÜK' : tdiVbWidth >= 24 ? 'YÜKSEK' : 'NORMAL');
  // Market Volatility Band (VB) width confidence factor: suppresses weak signals in compressed volatility
  const vbConfFactor =
    tdiVbWidth < 11.5
      ? 0.56
      : tdiVbWidth < 14.5
      ? 0.78
      : tdiVbWidth >= 23
      ? Math.min(1.14, 1.0 + (tdiVbWidth - 23) * 0.01)
      : 1.0;

  const recentTdiBullDiv =
    tdiPro.recentDivergence &&
    tdiPro.recentDivergence.barsAgo <= 10 &&
    (tdiPro.recentDivergence.type === 'BULL' || tdiPro.recentDivergence.type === 'H-BULL');
  const recentTdiBearDiv =
    tdiPro.recentDivergence &&
    tdiPro.recentDivergence.barsAgo <= 10 &&
    (tdiPro.recentDivergence.type === 'BEAR' || tdiPro.recentDivergence.type === 'H-BEAR');
  const recentTdiDip = tdiPro.lastSignal?.type === 'DİP' && tdiPro.lastSignal.barsAgo <= 5;
  const recentTdiTepe = tdiPro.lastSignal?.type === 'TEPE' && tdiPro.lastSignal.barsAgo <= 5;
  const div5PLatest = divEngineRes.latest;
  const div5PBull = div5PLatest?.direction === 'AL' && div5PLatest.barsAgo <= 15;
  const div5PBear = div5PLatest?.direction === 'SAT' && div5PLatest.barsAgo <= 15;

  const tdiOutsideVbBull = tdiPlVal <= (tdiPoint?.vbLow ?? 35) + 2;
  const tdiOutsideVbBear = tdiPlVal >= (tdiPoint?.vbHigh ?? 65) - 2;

  let tdiVote: TrendDirection =
    (tdiPlVal > tdiTslVal && (tdiPlVal > tdiMblVal || tdiOutsideVbBull)) ||
    recentTdiBullDiv ||
    recentTdiDip
      ? 'AL'
      : (tdiPlVal < tdiTslVal && (tdiPlVal < tdiMblVal || tdiOutsideVbBear)) ||
        recentTdiBearDiv ||
        recentTdiTepe
      ? 'SAT'
      : 'NÖTR';

  // Filter out weak TDI crossovers produced inside low-volatility VB squeeze unless extreme VB pierce or 5P divergence
  if (
    tdiVbWidth < 12.0 &&
    !tdiOutsideVbBull &&
    !tdiOutsideVbBear &&
    !div5PBull &&
    !div5PBear
  ) {
    tdiVote = 'NÖTR';
  }

  const rawTdiStr =
    tdiVote === 'NÖTR'
      ? 50
      : (72 +
          Math.min(14, Math.abs(tdiPlVal - tdiTslVal) * 1.5) +
          (recentTdiBullDiv || recentTdiBearDiv || recentTdiDip || recentTdiTepe ? 7 : 0) +
          (div5PBull && tdiVote === 'AL' ? 5 : div5PBear && tdiVote === 'SAT' ? 5 : 0)) *
        vbConfFactor;
  const tdiStrength = tdiVote === 'NÖTR' ? 50 : Math.max(45, Math.min(97, Math.round(rawTdiStr)));
  addVote(
    'TDI Pro (VB) & 5P Diverjans',
    'Momentum',
    tdiVote === 'NÖTR' ? (tdiVbQuality === 'DÜŞÜK' ? 'NÖTR (Düşük VB)' : 'NÖTR') : `${tdiVote} %${tdiStrength}`,
    tdiVote,
    2.7,
    tdiStrength
  );

  if (div5PLatest && div5PLatest.barsAgo <= 15) {
    addVote(
      'RSI 5-Pivot Diverjans',
      'Momentum',
      `${div5PLatest.direction} %${div5PLatest.strength}`,
      div5PLatest.direction,
      2.3,
      div5PLatest.strength
    );
  }

  // Connors RSI + Parkinson Volatility weighted reversal trigger (-1 .. +1)
  const crsiVal = connorsRsi[evalIdx];
  const crsiPrev = connorsRsi[Math.max(0, evalIdx - 1)];
  const crsiCurl = crsiVal - crsiPrev;
  const adxBearDomEval =
    adxVal >= 24 &&
    adxRes.diMinus[evalIdx] > adxRes.diPlus[evalIdx] * 1.25 &&
    arr.close[evalIdx] < ema21[evalIdx];
  const adxBullDomEval =
    adxVal >= 24 &&
    adxRes.diPlus[evalIdx] > adxRes.diMinus[evalIdx] * 1.25 &&
    arr.close[evalIdx] > ema21[evalIdx];

  let connorsParkinsonRaw = 0;
  if (crsiVal <= 22) {
    if (crsiCurl > 0 && (!adxBearDomEval || arr.close[evalIdx] > arr.open[evalIdx])) {
      const depth = (25 - crsiVal) / 25;
      const parkinsonScale = parkinsonRatioVal >= 1.05 ? 1.18 : 0.92;
      connorsParkinsonRaw = Math.min(1, (depth * 0.65 + 0.35) * parkinsonScale);
    } else if (adxBearDomEval) {
      connorsParkinsonRaw = -0.26;
    }
  } else if (crsiVal >= 78) {
    if (crsiCurl < 0 && (!adxBullDomEval || arr.close[evalIdx] < arr.open[evalIdx])) {
      const depth = (crsiVal - 75) / 25;
      const parkinsonScale = parkinsonRatioVal >= 1.05 ? 1.18 : 0.92;
      connorsParkinsonRaw = -Math.min(1, (depth * 0.65 + 0.35) * parkinsonScale);
    } else if (adxBullDomEval) {
      connorsParkinsonRaw = 0.26;
    }
  } else if (crsiVal <= 35 && crsiCurl >= 4 && !adxBearDomEval) {
    connorsParkinsonRaw = 0.38;
  } else if (crsiVal >= 65 && crsiCurl <= -4 && !adxBullDomEval) {
    connorsParkinsonRaw = -0.38;
  } else if (crsiVal > 52 && crsiCurl > 2 && !adxBearDomEval) {
    connorsParkinsonRaw = 0.28;
  } else if (crsiVal < 48 && crsiCurl < -2 && !adxBullDomEval) {
    connorsParkinsonRaw = -0.28;
  }

  const crsiVote: TrendDirection =
    connorsParkinsonRaw >= 0.25 ? 'AL' : connorsParkinsonRaw <= -0.25 ? 'SAT' : 'NÖTR';
  const crsiStrength = crsiVote === 'NÖTR' ? 50 : Math.min(95, Math.round(68 + Math.abs(connorsParkinsonRaw) * 26));
  addVote(
    'Connors RSI + Parkinson',
    'Momentum',
    crsiVote === 'NÖTR' ? 'NÖTR' : `${crsiVote} %${crsiStrength}`,
    crsiVote,
    2.2,
    crsiStrength
  );

  // Unified EarlyPulse + OBV/CVD institutional flow vote with Genuine Price Breakout vs FOMO Volume discrimination
  const epDir: TrendDirection =
    earlyPulse.phase === 'YÜKSELİŞ ÖNCÜSÜ' || earlyPulse.phase === 'DİP BİRİKİM'
      ? 'AL'
      : earlyPulse.phase === 'DÜŞÜŞ ÖNCÜSÜ' || earlyPulse.phase === 'TEPE DAĞITIM'
      ? 'SAT'
      : 'NÖTR';
  const barRangeEval = Math.max(arr.high[evalIdx] - arr.low[evalIdx], safeAtr * 0.15);
  const closePosEval = (arr.close[evalIdx] - arr.low[evalIdx]) / barRangeEval;
  const distEma21BullAtr = (arr.close[evalIdx] - ema21[evalIdx]) / safeAtr;
  const distEma21BearAtr = (ema21[evalIdx] - arr.close[evalIdx]) / safeAtr;

  const isHighVolBurst = rvolVal >= 2.05;
  const highContinuityBull =
    stVote === 'AL' &&
    utVote === 'AL' &&
    arr.close[evalIdx] > ema21[evalIdx] &&
    adxVal >= 20 &&
    adxRes.diPlus[evalIdx] > adxRes.diMinus[evalIdx] &&
    closePosEval >= 0.56 &&
    distEma21BullAtr <= 1.45 &&
    rsiVal <= 68;
  const highContinuityBear =
    stVote === 'SAT' &&
    utVote === 'SAT' &&
    arr.close[evalIdx] < ema21[evalIdx] &&
    adxVal >= 20 &&
    adxRes.diMinus[evalIdx] > adxRes.diPlus[evalIdx] &&
    closePosEval <= 0.44 &&
    distEma21BearAtr <= 1.45 &&
    rsiVal >= 32;

  const isFomoVolumeSpike =
    isHighVolBurst &&
    ((obvVote === 'AL' && !highContinuityBull) ||
      (obvVote === 'SAT' && !highContinuityBear) ||
      (obvVote === 'NÖTR' && chopVal > 56));
  const isGenuineVolumeBreakout =
    rvolVal >= 1.2 &&
    ((obvVote === 'AL' && highContinuityBull) || (obvVote === 'SAT' && highContinuityBear));

  const cmfValEval = cmf[evalIdx] ?? 0;
  const cmfDirNum = cmfValEval >= 0.04 ? 1 : cmfValEval <= -0.04 ? -1 : 0;
  const sqzReleaseBull = squeeze.squeezeOn[Math.max(0, evalIdx - 1)] === 1 && squeeze.squeezeOn[evalIdx] === 0 && squeeze.momentum[evalIdx] > 0;
  const sqzReleaseBear = squeeze.squeezeOn[Math.max(0, evalIdx - 1)] === 1 && squeeze.squeezeOn[evalIdx] === 0 && squeeze.momentum[evalIdx] < 0;

  let flowConsensusScore =
    dirToNum(epDir) * 0.36 +
    dirToNum(obvVote) * 0.28 +
    dirToNum(cvdVote) * 0.22 +
    cmfDirNum * 0.14;
  if (sqzReleaseBull) flowConsensusScore = Math.min(1, flowConsensusScore + 0.16);
  else if (sqzReleaseBear) flowConsensusScore = Math.max(-1, flowConsensusScore - 0.16);

  if (isFomoVolumeSpike) {
    // Dampen FOMO climax volume lacking trend continuity
    flowConsensusScore *= 0.25;
  } else if (isGenuineVolumeBreakout) {
    // Amplify genuine trend-continuation breakout volume
    flowConsensusScore = Math.max(-1, Math.min(1, flowConsensusScore * 1.18 + (highContinuityBull ? 0.14 : -0.14)));
  }

  const flowVote: TrendDirection =
    isFomoVolumeSpike
      ? 'NÖTR'
      : flowConsensusScore >= 0.33
      ? 'AL'
      : flowConsensusScore <= -0.33
      ? 'SAT'
      : 'NÖTR';
  const flowStrength =
    flowVote === 'NÖTR'
      ? 50
      : Math.min(97, Math.round((isGenuineVolumeBreakout ? 72 : 65) + Math.abs(flowConsensusScore) * 28));
  addVote(
    'Öncü Motor & OBV/CVD Akışı',
    'Hacim',
    isFomoVolumeSpike
      ? `NÖTR (FOMO Hacmi ${rvolVal.toFixed(1)}×)`
      : flowVote === 'NÖTR'
      ? 'NÖTR'
      : isGenuineVolumeBreakout
      ? `${flowVote} %${flowStrength} (Gerçek Kırılım)`
      : `${flowVote} %${flowStrength}`,
    flowVote,
    2.4,
    flowStrength
  );

  const evalBullCandle = arr.close[evalIdx] > arr.open[evalIdx] && closePosEval >= 0.52;
  const evalBearCandle = arr.close[evalIdx] < arr.open[evalIdx] && closePosEval <= 0.48;

  const nwVote: TrendDirection =
    arr.close[evalIdx] <= nw.lower[evalIdx] && evalBullCandle && (!adxBearDomEval || cmfValEval > 0)
      ? 'AL'
      : arr.close[evalIdx] >= nw.upper[evalIdx] && evalBearCandle && (!adxBullDomEval || cmfValEval < 0)
      ? 'SAT'
      : 'NÖTR';
  const bub3Cur = bub3.series[evalIdx]?.bub3 ?? 0;
  const bub3Prev = bub3.series[Math.max(0, evalIdx - 1)]?.bub3 ?? bub3Cur;
  const bub3Sig = bub3.series[evalIdx]?.signal ?? null;
  const bub3Vote: TrendDirection =
    bub3Sig === 'DİP' ||
    (bub3Cur <= -30 && bub3Cur > bub3Prev + 1.2 && evalBullCandle && (!adxBearDomEval || cmfValEval > 0))
      ? 'AL'
      : bub3Sig === 'TEPE' ||
        (bub3Cur >= 30 && bub3Cur < bub3Prev - 1.2 && evalBearCandle && (!adxBullDomEval || cmfValEval < 0))
      ? 'SAT'
      : 'NÖTR';

  const compRev = calibratedConfluence.series.compositeReversal;
  const compVal = compRev.currentComposite;
  const compSl = compRev.currentSignalLine;
  const compSigRecent = compRev.lastSignal && compRev.lastSignal.barsAgo <= 4 ? compRev.lastSignal.type : null;
  const compVote: TrendDirection =
    (compSigRecent === 'DİP AL' && (!adxBearDomEval || evalBullCandle)) ||
    (compVal > compSl + 2 && compVal <= 48 && rsiVal <= 65 && !adxBearDomEval)
      ? 'AL'
      : (compSigRecent === 'TEPE SAT' && (!adxBullDomEval || evalBearCandle)) ||
        (compVal < compSl - 2 && compVal >= -48 && rsiVal >= 35 && !adxBullDomEval)
      ? 'SAT'
      : 'NÖTR';
  const compStrength =
    compVote === 'NÖTR'
      ? 50
      : Math.min(97, Math.round(70 + Math.min(18, Math.abs(compVal - compSl) * 1.4) + (compSigRecent ? 9 : 0)));
  addVote(
    'Bileşik Tepe/Dip (RSI·MACD·WT·OBV)',
    'Momentum',
    compSigRecent
      ? `${compSigRecent} %${compStrength}`
      : compVote === 'NÖTR'
      ? `DENGE (${compVal})`
      : `${compVote} %${compStrength}`,
    compVote,
    2.8,
    compStrength
  );

  const qqePt = qqeMod.series[evalIdx];
  const qqeVote: TrendDirection =
    qqePt?.zone === 'BULL_BREAKOUT' ? 'AL' : qqePt?.zone === 'BEAR_BREAKOUT' ? 'SAT' : 'NÖTR';
  const qqeStrength =
    qqeVote === 'NÖTR'
      ? 50
      : Math.min(96, Math.round(72 + Math.min(20, Math.abs((qqePt?.hist ?? 0) - (qqePt?.qqeLine ?? 0)) * 0.8)));
  addVote(
    'QQE Mod (RSI·ATR·BB)',
    'Momentum',
    qqeVote === 'NÖTR' ? 'NÖTR (Sıkışma)' : `${qqeVote} %${qqeStrength}`,
    qqeVote,
    2.2,
    qqeStrength
  );

  const stcVal = stcSummary.currentStc;
  const stcPrev = stcSummary.series[Math.max(0, evalIdx - 1)]?.stc ?? stcVal;
  const stcRecent = stcSummary.lastSignal && stcSummary.lastSignal.barsAgo <= 4 ? stcSummary.lastSignal.type : null;
  const stcVote: TrendDirection =
    stcRecent === 'STC AL' || (stcVal > stcPrev + 1.2 && stcVal <= 68 && stcVal >= 12)
      ? 'AL'
      : stcRecent === 'STC SAT' || (stcVal < stcPrev - 1.2 && stcVal >= 32 && stcVal <= 88)
      ? 'SAT'
      : stcVal >= 60
      ? 'AL'
      : stcVal <= 40
      ? 'SAT'
      : 'NÖTR';
  const stcStrength =
    stcVote === 'NÖTR'
      ? 50
      : Math.min(95, Math.round(68 + Math.min(18, Math.abs(stcVal - 50) * 0.4) + (stcRecent ? 8 : 0)));
  addVote(
    'Schaff Trend Cycle (STC)',
    'Momentum',
    stcRecent ? `${stcRecent} (${stcVal.toFixed(0)})` : `${stcVote} (${stcVal.toFixed(0)})`,
    stcVote,
    2.1,
    stcStrength
  );

  const avwapHighVal = anchoredVwap.avwapHigh[evalIdx];
  const avwapLowVal = anchoredVwap.avwapLow[evalIdx];
  const mgVal = mcGinley[evalIdx] || evalClose;
  const aboveAvwapLow = Number.isFinite(avwapLowVal) ? arr.close[evalIdx] >= avwapLowVal : true;
  const aboveAvwapHigh = Number.isFinite(avwapHighVal) ? arr.close[evalIdx] >= avwapHighVal : false;
  const belowAvwapLow = Number.isFinite(avwapLowVal) ? arr.close[evalIdx] < avwapLowVal : false;
  const avwapVote: TrendDirection =
    aboveAvwapLow && aboveAvwapHigh && arr.close[evalIdx] > mgVal
      ? 'AL'
      : belowAvwapLow && arr.close[evalIdx] < mgVal
      ? 'SAT'
      : aboveAvwapLow && arr.close[evalIdx] > mgVal
      ? 'AL'
      : !aboveAvwapHigh && arr.close[evalIdx] < mgVal
      ? 'SAT'
      : 'NÖTR';
  const avwapStrength = avwapVote === 'NÖTR' ? 50 : aboveAvwapLow && aboveAvwapHigh ? 86 : belowAvwapLow ? 84 : 70;
  addVote(
    'Oto Swing AVWAP & McGinley',
    'Yapı',
    avwapVote === 'NÖTR' ? 'NÖTR (Kanal İçi)' : `${avwapVote} %${avwapStrength}`,
    avwapVote,
    2.0,
    avwapStrength
  );

  const activeFib = autoFibGeo?.fib ?? null;

  // --- INSTITUTIONAL NQ4 SUITE, CHART FORMATIONS, AUTOFIB & TEMPORAL ACCURACY FUSION ---
  // 1) NQ4 Institutional Trend + Momentum + Flow Fusion
  const nqVecScore = Math.max(-1, Math.min(1, nqSuite.vectorTrend?.currentScore ?? 0));
  const nqUtFast = nqSuite.utFusionX?.fastDir ?? 0;
  const nqUtSlow = nqSuite.utFusionX?.slowDir ?? 0;
  const nqUtVecRaw = Math.max(-1, Math.min(1, nqUtFast * 0.32 + nqUtSlow * 0.42 + nqVecScore * 0.26));
  const nqUtVecVote: TrendDirection = nqUtVecRaw >= 0.25 ? 'AL' : nqUtVecRaw <= -0.25 ? 'SAT' : 'NÖTR';
  const nqUtVecStrength =
    nqUtVecVote === 'NÖTR' ? 50 : Math.min(96, Math.round(68 + Math.abs(nqUtVecRaw) * 27));
  addVote(
    'NQ-UT Fusion X & Vektör Trend',
    'Trend',
    nqUtVecVote === 'NÖTR' ? 'NÖTR' : `${nqUtVecVote} %${nqUtVecStrength}`,
    nqUtVecVote,
    2.7,
    nqUtVecStrength
  );

  const nqMomVal = Math.max(-1, Math.min(1, nqSuite.momentumVector?.currentM ?? 0));
  const nqFlowVal = Math.max(-1, Math.min(1, (nqSuite.flowPulse?.currentFlowScore ?? 0) / 100));
  const nqRevNet = Math.max(
    -1,
    Math.min(
      1,
      ((nqSuite.reversalMatrix?.currentBottomScore ?? 0) - (nqSuite.reversalMatrix?.currentTopScore ?? 0)) / 60
    )
  );
  const nqKernelReentryBonus =
    nqSuite.kernelFusion?.lastReentry?.type === 'BULL'
      ? 0.14
      : nqSuite.kernelFusion?.lastReentry?.type === 'BEAR'
      ? -0.14
      : 0;
  const nqImpulseVal = Math.max(-1, Math.min(1, nqSuite.impulseCompression?.currentComposite ?? 0));
  const nqMomFlowRaw = Math.max(
    -1,
    Math.min(
      1,
      nqMomVal * 0.34 + nqFlowVal * 0.32 + nqRevNet * 0.20 + nqImpulseVal * 0.14 + nqKernelReentryBonus
    )
  );
  const nqMomFlowVote: TrendDirection = nqMomFlowRaw >= 0.22 ? 'AL' : nqMomFlowRaw <= -0.22 ? 'SAT' : 'NÖTR';
  const nqMomFlowStrength =
    nqMomFlowVote === 'NÖTR' ? 50 : Math.min(96, Math.round(68 + Math.abs(nqMomFlowRaw) * 26));
  addVote(
    'NQ-FlowPulse & Momentum Vektörü',
    'Momentum',
    nqMomFlowVote === 'NÖTR' ? 'NÖTR' : `${nqMomFlowVote} %${nqMomFlowStrength}`,
    nqMomFlowVote,
    2.6,
    nqMomFlowStrength
  );

  // 2) Active Chart Formations & BOS/CHoCH Structure Forecast (K3: Yalnızca TAMAMLANDI formasyonlar oy kullanır)
  const activeFormations = autoFibGeo?.formations ?? [];
  const confirmedFormations = activeFormations.filter(
    (fm) => fm.stage === 'TAMAMLANDI' && fm.confidence > 0 && fm.predictedDirection !== 'NÖTR'
  );
  let formationWeightedSum = 0;
  let formationWeightDen = 0;
  for (const fm of confirmedFormations) {
    const fDir = fm.predictedDirection === 'YUKARI' ? 1 : -1;
    const confW = Math.max(55, Math.min(95, fm.confidence)) / 100;
    formationWeightedSum += fDir * confW;
    formationWeightDen += confW;
  }
  const structPred = autoFibGeo?.structureForecast?.predictedDirection;
  if (structPred === 'YUKARI' || structPred === 'AŞAĞI') {
    const sDir = structPred === 'YUKARI' ? 1 : -1;
    const sW = Math.max(0.35, Math.min(0.75, (autoFibGeo?.structureForecast?.strengthPct ?? 55) / 110));
    formationWeightedSum += sDir * sW;
    formationWeightDen += sW;
  }
  const formationScoreRaw =
    formationWeightDen > 0 ? Math.max(-1, Math.min(1, formationWeightedSum / Math.max(1, formationWeightDen))) : 0;
  const formationVote: TrendDirection =
    formationScoreRaw >= 0.25 ? 'AL' : formationScoreRaw <= -0.25 ? 'SAT' : 'NÖTR';
  const topFormation = confirmedFormations[0] ?? activeFormations[0] ?? null;
  const formationStrength =
    formationVote === 'NÖTR'
      ? 50
      : Math.min(95, Math.round(68 + Math.abs(formationScoreRaw) * 26));
  addVote(
    'Yapı & Çoklu Mum Formasyonları',
    'Formasyon',
    topFormation
      ? `${topFormation.name} (${formationVote} %${formationStrength})`
      : formationVote === 'NÖTR'
      ? 'NÖTR (Net Formasyon Yok)'
      : `${autoFibGeo?.structureForecast?.headline || 'BOS/CHoCH'} (${formationVote})`,
    formationVote,
    2.6,
    formationStrength
  );

  // 3) AutoFibonacci Golden Zone & Key Level Reaction
  let fibScoreRaw = 0;
  let fibAlignmentSummary = 'Nötr bölge';
  if (activeFib) {
    const inGolden =
      evalClose >= activeFib.goldenZoneBottom * 0.996 && evalClose <= activeFib.goldenZoneTop * 1.004;
    const nearRatio = activeFib.nearestLevel?.ratio ?? -1;
    const closeToLevel = activeFib.distanceAtr <= 0.9;
    if (inGolden || (closeToLevel && (nearRatio === 0.618 || nearRatio === 0.5 || nearRatio === 0.786))) {
      fibScoreRaw = activeFib.direction === 'RETRACE_DOWN' ? 0.78 : -0.78;
      fibAlignmentSummary = `Altın Bölge (%${Math.round(nearRatio * 1000) / 10}) ${
        fibScoreRaw > 0 ? 'AL Desteği' : 'SAT Direnci'
      }`;
    } else if (closeToLevel && nearRatio === 0.382) {
      fibScoreRaw = activeFib.direction === 'RETRACE_DOWN' ? 0.45 : -0.45;
      fibAlignmentSummary = `Fib %38.2 ${fibScoreRaw > 0 ? 'AL Tepkisi' : 'SAT Tepkisi'}`;
    }
  }
  const fibVote: TrendDirection = fibScoreRaw >= 0.3 ? 'AL' : fibScoreRaw <= -0.3 ? 'SAT' : 'NÖTR';
  const fibStrength = fibVote === 'NÖTR' ? 50 : Math.min(92, Math.round(68 + Math.abs(fibScoreRaw) * 24));
  addVote(
    'AutoFib Altın Bölge (0.50–0.618)',
    'Yapı',
    fibVote === 'NÖTR' ? 'NÖTR' : `${fibVote} · ${fibAlignmentSummary}`,
    fibVote,
    2.0,
    fibStrength
  );

  // 4) Temporal Accuracy Leaders (Zamansal Başarı Liderleri)
  const mapTemporalKeyVote = (key: string): { label: string; vote: TrendDirection } => {
    switch (key) {
      case 'COMPOSITE_REVERSAL':
        return { label: 'Bileşik Tepe/Dip', vote: compVote };
      case 'NQ_REVERSAL_MATRIX': {
        const diff = (nqSuite.reversalMatrix?.currentBottomScore ?? 0) - (nqSuite.reversalMatrix?.currentTopScore ?? 0);
        return { label: 'NQ-Reversal Matrix', vote: diff >= 18 ? 'AL' : diff <= -18 ? 'SAT' : 'NÖTR' };
      }
      case 'NQ_FLOW_PULSE':
        return { label: 'NQ-FlowPulse', vote: (nqSuite.flowPulse?.currentFlowScore ?? 0) >= 18 ? 'AL' : (nqSuite.flowPulse?.currentFlowScore ?? 0) <= -18 ? 'SAT' : 'NÖTR' };
      case 'NQ_MOMENTUM_VECTOR':
        return { label: 'NQ-Momentum Vektörü', vote: (nqSuite.momentumVector?.currentM ?? 0) >= 0.2 ? 'AL' : (nqSuite.momentumVector?.currentM ?? 0) <= -0.2 ? 'SAT' : 'NÖTR' };
      case 'NQ_IMPULSE_COMPRESSION':
        return { label: 'NQ-İmpuls Sıkışma', vote: (nqSuite.impulseCompression?.currentComposite ?? 0) >= 0.22 ? 'AL' : (nqSuite.impulseCompression?.currentComposite ?? 0) <= -0.22 ? 'SAT' : 'NÖTR' };
      case 'TDI_PRO':
        return { label: 'TDI Pro (VB)', vote: tdiVote };
      case 'STC':
        return { label: 'Schaff Trend Cycle', vote: stcVote };
      case 'QQE_MOD':
        return { label: 'QQE Mod', vote: qqeVote };
      case 'EARLY_PULSE':
        return { label: 'Öncü Motor', vote: epDir };
      case 'SMART_FLOW':
      case 'OBV_CVD':
        return { label: 'OBV/CVD Akıllı Akış', vote: flowVote };
      case 'utNadaraya':
        return { label: 'UT + Nadaraya', vote: utNwVote };
      case 'nqUtFusionX':
        return { label: 'NQ-UT Fusion X', vote: nqUtVecVote };
      case 'nqVectorTrend':
        return { label: 'NQ-Vektör Trend', vote: nqVecScore >= 0.25 ? 'AL' : nqVecScore <= -0.25 ? 'SAT' : 'NÖTR' };
      case 'nqKernelFusion':
        return { label: 'NQ-Kernel Fusion', vote: (nqSuite.kernelFusion?.currentZ ?? 0) <= -1.4 ? 'AL' : (nqSuite.kernelFusion?.currentZ ?? 0) >= 1.4 ? 'SAT' : 'NÖTR' };
      case 'nqIchimokuFusion':
        return { label: 'NQ-Ichimoku Fusion', vote: icfVote };
      case 'supertrend':
        return { label: 'Supertrend', vote: stVote };
      case 'utBot':
        return { label: 'UT Bot', vote: utVote };
      case 'hullSuite':
      case 'sslHybrid':
        return { label: 'Hull & SSL Trend', vote: hullSslVote };
      case 'patternOverlay':
        return { label: 'Mum Formasyonu', vote: formationVote };
      case 'fibonacci':
        return { label: 'AutoFibonacci', vote: fibVote };
      default:
        return { label: key, vote: 'NÖTR' };
    }
  };

  const temporalTopIndicators: { key: string; label: string; accuracyPct: number; vote: TrendDirection }[] = [];
  let temporalWeightSum = 0;
  let temporalVoteSum = 0;
  if (temporalRankings) {
    const candidates = [
      ...temporalRankings.subPanels.slice(0, 4),
      ...temporalRankings.overlays.slice(0, 3),
    ];
    const seenLabels = new Set<string>();
    for (const item of candidates) {
      const mapped = mapTemporalKeyVote(item.key);
      if (seenLabels.has(mapped.label)) continue;
      seenLabels.add(mapped.label);
      temporalTopIndicators.push({
        key: item.key,
        label: mapped.label,
        accuracyPct: item.accuracyPct,
        vote: mapped.vote,
      });
      if (mapped.vote !== 'NÖTR' && item.accuracyPct >= 50) {
        const wAcc = Math.max(0.3, (item.accuracyPct - 40) / 50);
        temporalVoteSum += dirToNum(mapped.vote) * wAcc;
        temporalWeightSum += wAcc;
      }
    }
    temporalTopIndicators.sort((a, b) => b.accuracyPct - a.accuracyPct);
  }
  const temporalLeaderBias =
    temporalWeightSum > 0 ? Math.max(-1, Math.min(1, temporalVoteSum / Math.max(1, temporalWeightSum))) : 0;
  const temporalLeaderVote: TrendDirection =
    temporalLeaderBias >= 0.28 ? 'AL' : temporalLeaderBias <= -0.28 ? 'SAT' : 'NÖTR';
  const temporalLeaderStrength =
    temporalLeaderVote === 'NÖTR' ? 50 : Math.min(95, Math.round(68 + Math.abs(temporalLeaderBias) * 26));
  if (temporalTopIndicators.length > 0) {
    const topLeader = temporalTopIndicators[0];
    addVote(
      `Zamansal Başarı Liderleri (${timeframe})`,
      'Yapı',
      `${topLeader.label} %${topLeader.accuracyPct} → ${temporalLeaderVote}`,
      temporalLeaderVote,
      2.5,
      temporalLeaderStrength
    );
  }

  // --- PILLAR 4 (ON-CHAIN AĞ & ORDER FLOW + MACRO) ---
  const deriv = ctx.derivatives;
  const hasOnChainData = Boolean(
    ctx.onChain &&
      (ctx.onChain.mvrvZScore !== undefined ||
        ctx.onChain.sopr !== undefined ||
        ctx.onChain.nupl !== undefined)
  );
  let whaleScoreRaw = 0;
  if (hasOnChainData && ctx.onChain) {
    const mvrvVal = ctx.onChain.mvrvZScore;
    const soprVal = ctx.onChain.sopr;
    const soprComp =
      soprVal !== undefined ? Math.max(-1, Math.min(1, (soprVal - 1.0) * 14)) : 0;
    const mvrvComp =
      mvrvVal !== undefined
        ? mvrvVal >= 3.2
          ? -0.65
          : mvrvVal <= 0.5
          ? 0.65
          : 0
        : 0;
    whaleScoreRaw = Math.max(-1, Math.min(1, soprComp * 0.6 + mvrvComp * 0.4));
    const ocVote: TrendDirection =
      whaleScoreRaw >= 0.2 ? 'AL' : whaleScoreRaw <= -0.2 ? 'SAT' : 'NÖTR';
    const ocStrength = ocVote === 'NÖTR' ? 50 : Math.min(94, Math.round(68 + Math.abs(whaleScoreRaw) * 26));
    const ocLabel =
      mvrvVal !== undefined
        ? `MVRV-Z ${mvrvVal.toFixed(2)}`
        : soprVal !== undefined
        ? `SOPR ${soprVal.toFixed(3)}`
        : 'NÖTR';
    addVote(
      'G Katmanı (On-Chain · MVRV/SOPR)',
      'On-Chain',
      ocVote === 'NÖTR' ? `NÖTR (${ocLabel})` : `${ocVote} %${ocStrength}`,
      ocVote,
      2.2,
      ocStrength
    );
  }

  let derivScoreRaw = 0;
  let orderFlowRaw = 0;
  if (deriv) {
    derivScoreRaw =
      (deriv.fundingZScore < -1.5 ? 0.35 : deriv.fundingZScore > 1.5 ? -0.35 : 0) +
      (deriv.takerBuySellRatio > 1.1 ? 0.35 : deriv.takerBuySellRatio < 0.9 ? -0.35 : 0) +
      (deriv.longShortAccountRatio < 0.75 ? 0.2 : deriv.longShortAccountRatio > 2.2 ? -0.2 : 0) +
      (deriv.basisMomentumPct > 0.015 ? 0.1 : deriv.basisMomentumPct < -0.015 ? -0.1 : 0);
    const imbNorm = deriv.imbalanceScore !== undefined ? deriv.imbalanceScore / 100 : deriv.bidAskImbalance;
    orderFlowRaw = Math.max(-1, Math.min(1, imbNorm * 0.65 + deriv.bidAskImbalance * 0.75));
    const flowCombined = orderFlowRaw * 0.65 + derivScoreRaw * 0.35;
    const bookVote: TrendDirection = flowCombined >= 0.22 ? 'AL' : flowCombined <= -0.22 ? 'SAT' : 'NÖTR';
    const bookStrength = bookVote === 'NÖTR' ? 50 : Math.min(95, Math.round(68 + Math.abs(flowCombined) * 27));
    addVote(
      'Emir Defteri & Türev Akışı',
      'Türev',
      bookVote === 'NÖTR' ? 'NÖTR' : `${bookVote} %${bookStrength}`,
      bookVote,
      2.0,
      bookStrength
    );
  }

  if (macroIntel) {
    const macroVote: TrendDirection = macroBiasRaw >= 4 ? 'AL' : macroBiasRaw <= -4 ? 'SAT' : 'NÖTR';
    const macroStrength = macroVote === 'NÖTR' ? 50 : Math.min(95, Math.round(68 + (Math.abs(macroBiasRaw) / 14) * 26));
    addVote(
      'Makro Rejim (BTC.D/USDT.D/DXY)',
      'Makro',
      macroVote === 'NÖTR' ? 'NÖTR' : `${macroVote} %${macroStrength}`,
      macroVote,
      2.4,
      macroStrength
    );
  }

  // HTF Context (4H & 1D) already resolved above; resolve active structural pattern
  const activePattern = pattern4H || pattern1D || patternCurrent;

  // Streamlined 4-Pillar Raw Scores (-1 .. +1) fusing NQ4 institutional engines, formations, AutoFib & temporal winners
  const fullTrendAligned = stUtAligned && emaStructDir === stVote;
  const trendScoreRaw = Math.max(
    -1,
    Math.min(
      1,
      dirToNum(stVote) * 0.25 +
        dirToNum(utVote) * 0.22 +
        dirToNum(emaStructDir) * 0.14 +
        nqUtVecRaw * 0.14 +
        formationScoreRaw * 0.09 +
        dirToNum(icfVote) * 0.06 +
        dirToNum(dir4H) * 0.09 +
        dirToNum(dir1D) * 0.05 +
        (fullTrendAligned ? dirToNum(stVote) * 0.08 : 0)
    )
  );

  const tdiNet =
    (dirToNum(tdiVote) * 0.24 +
      (recentTdiBullDiv || recentTdiDip ? 0.10 : 0) -
      (recentTdiBearDiv || recentTdiTepe ? 0.10 : 0)) *
      Math.min(1.12, vbConfFactor) +
    divEngineRes.directionalScore * 0.15;
  const rawMomCalc = Math.max(
    -1,
    Math.min(
      1,
      tdiNet +
        connorsParkinsonRaw * 0.15 +
        flowConsensusScore * 0.20 +
        nqMomFlowRaw * 0.18 +
        temporalLeaderBias * 0.13 +
        fibScoreRaw * 0.08 +
        dirToNum(compVote) * 0.11 +
        dirToNum(bub3Vote) * 0.05 +
        dirToNum(nwVote) * 0.05 +
        lorentzian * 0.05
    )
  );

  const momScoreRaw =
    fullTrendAligned && adxVal >= 20
      ? Math.max(-1, Math.min(1, rawMomCalc * 0.80 + dirToNum(stVote) * 0.20))
      : rawMomCalc;

  const regimeDirBias = Math.max(
    -1,
    Math.min(
      1,
      dirToNum(diDir) * 0.30 +
        dirToNum(dir4H) * 0.26 +
        dirToNum(dir1D) * 0.16 +
        Math.max(-0.4, Math.min(0.4, macroBiasNorm * 0.42)) +
        Math.max(-0.2, Math.min(0.2, scannerBreadthNorm * 0.18))
    )
  );

  const whaleCompositeRaw = Math.max(
    -1,
    Math.min(
      1,
      hasOnChainData && deriv
        ? whaleScoreRaw * 0.6 + orderFlowRaw * 0.25 + derivScoreRaw * 0.15
        : hasOnChainData
        ? whaleScoreRaw
        : deriv
        ? orderFlowRaw * 0.65 + derivScoreRaw * 0.35
        : 0
    )
  );

  const w = ctx.weights;
  const wTrend = Math.max(10, w.trendB);
  const wMom = Math.max(10, w.momentumC + w.volumeD * 0.5);
  const wRegime = Math.max(8, w.contextF);
  const wWhaleG = (hasOnChainData ? w.whaleG : 0) + (deriv ? w.orderFlowH + w.derivativesE * 0.5 : 0);

  const totalWeight = wTrend + wMom + wRegime + wWhaleG;
  const weightedSum =
    trendScoreRaw * wTrend +
    momScoreRaw * wMom +
    regimeDirBias * wRegime +
    whaleCompositeRaw * wWhaleG;

  const normScore = totalWeight > 0 ? weightedSum / totalWeight : 0; // -1 to +1
  let unifiedScore = Math.round(Math.max(0, Math.min(100, (normScore + 1) * 50)));
  const trendScore = Math.round(Math.max(0, Math.min(100, (trendScoreRaw + 1) * 50)));

  const trendLabel: SignalClass =
    trendScore >= 72
      ? 'GÜÇLÜ AL'
      : trendScore >= 58
      ? 'AL'
      : trendScore <= 28
      ? 'GÜÇLÜ SAT'
      : trendScore <= 42
      ? 'SAT'
      : 'NÖTR';

  // Early Radar (AL or SAT) — requires genuine turn/candle confirmation, never falling oversold catches
  const rsiPrevEval = rsi[Math.max(0, evalIdx - 1)] ?? rsiVal;
  const sd = stoch.d[evalIdx] ?? sk;
  const wtPrevEval = wt.wt1[Math.max(0, evalIdx - 1)] ?? wtVal;
  const bullChecklist: EarlyRadarChecklistItem[] = [
    {
      label: 'BUB3 / TDI dip bölgesi dönüşü',
      met:
        bub3.series[evalIdx]?.signal === 'DİP' ||
        (bub3Cur <= -25 && bub3Cur > bub3Prev + 1.2) ||
        Boolean(recentTdiDip),
    },
    {
      label: 'Alt NW veya BB bant teması',
      met:
        (arr.close[evalIdx] <= nw.lower[evalIdx] * 1.003 || arr.close[evalIdx] <= bb.lower[evalIdx] * 1.003) &&
        (evalBullCandle || closePosEval >= 0.45),
    },
    {
      label: 'RSI/TDI/WT aşırı satım dönüşü',
      met:
        (rsiVal < 40 && rsiVal > rsiPrevEval) ||
        (sk < 30 && sk > sd) ||
        (wtVal < -40 && wtVal > wtPrevEval) ||
        (tdiPlVal <= (tdiPoint?.vbLow ?? 35) + 2 && tdiPlVal > tdiTslVal),
    },
    { label: 'OBV veya CVD pozitif teyit', met: obvSlopeDir === 'UP' || cvdDeltaRecent > 0 },
    {
      label: 'Akıllı Boğa Diverjansı (TDI/RSI)',
      met: divRsi.bullish || divMacd.bullish || Boolean(recentTdiBullDiv) || struct.sweepBullish,
    },
  ];
  const bearChecklist: EarlyRadarChecklistItem[] = [
    {
      label: 'BUB3 / TDI tepe bölgesi dönüşü',
      met:
        bub3.series[evalIdx]?.signal === 'TEPE' ||
        (bub3Cur >= 25 && bub3Cur < bub3Prev - 1.2) ||
        Boolean(recentTdiTepe),
    },
    {
      label: 'Üst NW veya BB bant teması',
      met:
        (arr.close[evalIdx] >= nw.upper[evalIdx] * 0.997 || arr.close[evalIdx] >= bb.upper[evalIdx] * 0.997) &&
        (evalBearCandle || closePosEval <= 0.55),
    },
    {
      label: 'RSI/TDI/WT aşırı alım dönüşü',
      met:
        (rsiVal > 60 && rsiVal < rsiPrevEval) ||
        (sk > 70 && sk < sd) ||
        (wtVal > 40 && wtVal < wtPrevEval) ||
        (tdiPlVal >= (tdiPoint?.vbHigh ?? 65) - 2 && tdiPlVal < tdiTslVal),
    },
    { label: 'OBV veya CVD negatif teyit', met: obvSlopeDir === 'DOWN' || cvdDeltaRecent < 0 },
    {
      label: 'Akıllı Ayı Diverjansı (TDI/RSI)',
      met: divRsi.bearish || divMacd.bearish || Boolean(recentTdiBearDiv) || struct.sweepBearish,
    },
  ];

  const bullMet = bullChecklist.filter((i) => i.met).length;
  const bearMet = bearChecklist.filter((i) => i.met).length;
  let radarLabel: 'ERKEN AL' | 'ERKEN SAT' | 'YOK' = 'YOK';
  let radarChecklist: EarlyRadarChecklistItem[] = bullChecklist;
  let radarStatusText = 'Belirgin erken dönüş koşulu yok';
  const cmfEvalVal = cmf[evalIdx] ?? 0;
  const compEvalPt = calibratedConfluence.series.compositeReversal.series[evalIdx];
  const recent5PDivBull = divEngineRes.events.some(
    (ev) => ev.direction === 'AL' && ev.confirmIndex >= evalIdx - 6 && ev.confirmIndex <= evalIdx
  );
  const recent5PDivBear = divEngineRes.events.some(
    (ev) => ev.direction === 'SAT' && ev.confirmIndex >= evalIdx - 6 && ev.confirmIndex <= evalIdx
  );
  const hasBullDivProof = divRsi.bullish || divMacd.bullish || Boolean(recentTdiBullDiv) || recent5PDivBull;
  const hasBearDivProof = divRsi.bearish || divMacd.bearish || Boolean(recentTdiBearDiv) || recent5PDivBear;
  const earlyVolOk = rvolVal >= 0.65;

  if (
    earlyVolOk &&
    cmfEvalVal > -0.06 &&
    ((bullMet >= 3 && bullMet > bearMet && (!adxBearDomEval || (evalBullCandle && (bullMet >= 4 || hasBullDivProof)))) ||
      (compEvalPt?.signal === 'DİP AL' && (obvSlopeDir === 'UP' || cmfEvalVal >= 0.01) && (evalBullCandle || hasBullDivProof)))
  ) {
    radarLabel = 'ERKEN AL';
    radarChecklist = bullChecklist;
    radarStatusText =
      compEvalPt?.signal === 'DİP AL'
        ? 'Bileşik dip motoru + para akışı erken yükselişi işaret ediyor'
        : bullMet >= 4
        ? 'Dip birikimi güçleniyor — hacim/yapı teyidi bekleniyor'
        : 'Birikim teyidi bekleniyor';
  } else if (
    earlyVolOk &&
    cmfEvalVal < 0.06 &&
    ((bearMet >= 3 && bearMet > bullMet && (!adxBullDomEval || (evalBearCandle && (bearMet >= 4 || hasBearDivProof)))) ||
      (compEvalPt?.signal === 'TEPE SAT' && (obvSlopeDir === 'DOWN' || cmfEvalVal <= -0.01) && (evalBearCandle || hasBearDivProof)))
  ) {
    radarLabel = 'ERKEN SAT';
    radarChecklist = bearChecklist;
    radarStatusText =
      compEvalPt?.signal === 'TEPE SAT'
        ? 'Bileşik tepe motoru + çıkış akışı erken düşüşü işaret ediyor'
        : bearMet >= 4
        ? 'Tepe dağıtımı güçleniyor — kırılım teyidi bekleniyor'
        : 'Dağıtım teyidi bekleniyor';
  } else if (utNwRecent && earlyVolOk) {
    radarLabel = utNwRecent.direction === 'AL' ? 'ERKEN AL' : 'ERKEN SAT';
    radarChecklist = utNwRecent.direction === 'AL' ? bullChecklist : bearChecklist;
    radarStatusText = `UT + Nadaraya (${utNwRecent.label}): ${utNwRecent.reason}`;
  } else if (icfRecentEntry && earlyVolOk) {
    radarLabel = icfRecentEntry.kind === 'ENTRY_LONG' ? 'ERKEN AL' : 'ERKEN SAT';
    radarChecklist = icfRecentEntry.kind === 'ENTRY_LONG' ? bullChecklist : bearChecklist;
    radarStatusText = `NQ-Ichimoku-Fusion: ${icfRecentEntry.reason}`;
  } else if (recentIchiTurn && earlyVolOk) {
    radarLabel = recentIchiTurn.direction === 'AL' ? 'ERKEN AL' : 'ERKEN SAT';
    radarChecklist = recentIchiTurn.direction === 'AL' ? bullChecklist : bearChecklist;
    radarStatusText = `Ichimoku Kumo + WaveTrend: ${recentIchiTurn.reason}`;
  }

  // Raw desired direction before gates
  let rawDir: TrendDirection = unifiedScore >= 58 ? 'AL' : unifiedScore <= 42 ? 'SAT' : 'NÖTR';
  if (rawDir === 'NÖTR' && radarLabel === 'ERKEN AL' && (!adxBearDomEval || hasBullDivProof)) rawDir = 'AL';
  if (rawDir === 'NÖTR' && radarLabel === 'ERKEN SAT' && (!adxBullDomEval || hasBearDivProof)) rawDir = 'SAT';

  // Hard Veto Gates (Section 5.3)
  const gates: GateStatus[] = [];
  let vetoed = false;
  let isCounterTrend = false;

  // 1. HTF Contradiction
  const htfHardContra =
    (rawDir === 'AL' && dir4H === 'SAT' && dir1D === 'SAT') ||
    (rawDir === 'SAT' && dir4H === 'AL' && dir1D === 'AL');
  const strongDipRecovery =
    rawDir === 'AL' &&
    (divRsi.bullish || divMacd.bullish || Boolean(recentTdiBullDiv)) &&
    (obvSlopeDir === 'UP' || cvdDeltaRecent > 0) &&
    rvolVal >= 1.1;
  const strongTopRecovery =
    rawDir === 'SAT' &&
    (divRsi.bearish || divMacd.bearish || Boolean(recentTdiBearDiv)) &&
    (obvSlopeDir === 'DOWN' || cvdDeltaRecent < 0) &&
    rvolVal >= 1.1;

  if (htfHardContra) {
    if ((rawDir === 'AL' && strongDipRecovery) || (rawDir === 'SAT' && strongTopRecovery)) {
      isCounterTrend = true;
      gates.push({
        name: 'HTF Çelişkisi (4H/1D)',
        passed: true,
        veto: false,
        detail: 'Karşı-trend dönüş — güven düşürüldü',
      });
    } else {
      vetoed = true;
      gates.push({
        name: 'HTF Çelişkisi (4H/1D)',
        passed: false,
        veto: true,
        detail: `4H (${dir4H}) ve 1D (${dir1D}) yönü ters`,
      });
    }
  } else {
    gates.push({
      name: 'HTF Uyumu (4H/1D)',
      passed: true,
      veto: false,
      detail: `4H: ${dir4H} · 1D: ${dir1D}`,
    });
  }

  // 2. Liquidity / Volume Gate
  const lowLiqVeto = rvolVal < 0.4;
  if (lowLiqVeto) vetoed = true;
  gates.push({
    name: 'Likidite / Hacim (RVOL ≥ 0.4)',
    passed: !lowLiqVeto,
    veto: lowLiqVeto,
    detail: `RVOL ${rvolVal.toFixed(2)}x`,
  });

  // 3. Volatility Shock Gate
  if (volShock) vetoed = true;
  gates.push({
    name: 'Volatilite Şoku (<3σ)',
    passed: !volShock,
    veto: volShock,
    detail: volShock ? `ATR% (${atrPct.toFixed(2)}%) 3σ üstünde — kaçın` : `ATR% ${atrPct.toFixed(2)}% normal`,
  });

  // 4. Trend vs Trigger Contradiction Test
  const trendContra =
    (rawDir === 'AL' && trendScore <= 35) ||
    (rawDir === 'SAT' && trendScore >= 65);
  if (trendContra) isCounterTrend = true;
  gates.push({
    name: 'Trend / Tetik Tutarlılığı',
    passed: !trendContra,
    veto: false,
    detail: trendContra ? 'KARŞI-TREND — yalnızca ERKEN seviyesi' : 'Trend ve tetikleyici uyumlu',
  });

  // 5. Regime Chop Gate
  const chopVeto = regime === 'CHOP' && ctx.aggressiveness !== 'AGGRESSIVE';
  if (chopVeto) vetoed = true;
  gates.push({
    name: 'Rejim Kapısı',
    passed: !chopVeto,
    veto: chopVeto,
    detail: `${regime} — ${regimeModeNote}`,
  });

  // 6. Layer H: Smart Order Book Wall & Imbalance Control (WS @depth20 + REST snapshot)
  let wallVeto = false;
  let wallConfDelta = 0;
  let wallDetail = 'Emir defteri engeli yok';
  let orderBookWallNote = '';
  if (deriv) {
    const nearAskWall = deriv.askWalls?.find(
      (w) => w.price >= evalClose && w.price <= evalClose * 1.008 && w.strength >= 2.6
    );
    const nearBidWall = deriv.bidWalls?.find(
      (w) => w.price <= evalClose && w.price >= evalClose * 0.992 && w.strength >= 2.6
    );
    const askWallThick = Boolean(nearAskWall) || ((deriv.askWallStrength ?? 1) >= 3.2 && deriv.bidAskImbalance < -0.2);
    const bidWallThick = Boolean(nearBidWall) || ((deriv.bidWallStrength ?? 1) >= 3.2 && deriv.bidAskImbalance > 0.2);

    if (rawDir === 'AL' && askWallThick && rvolVal < 1.15) {
      wallVeto = true;
      wallDetail = `Üstte kalın satış duvarı (×${(nearAskWall?.strength ?? deriv.askWallStrength ?? 1).toFixed(1)}) + yetersiz hacim`;
      orderBookWallNote = wallDetail;
    } else if (rawDir === 'SAT' && bidWallThick && rvolVal < 1.15) {
      wallVeto = true;
      wallDetail = `Altta kalın alış duvarı (×${(nearBidWall?.strength ?? deriv.bidWallStrength ?? 1).toFixed(1)}) + yetersiz hacim`;
      orderBookWallNote = wallDetail;
    } else if (rawDir === 'AL' && nearBidWall && deriv.bidAskImbalance >= 0.12) {
      wallConfDelta = 4;
      wallDetail = `Güçlü alış duvarı desteği ($${nearBidWall.price.toFixed(2)}, ×${nearBidWall.strength})`;
      orderBookWallNote = wallDetail;
    } else if (rawDir === 'SAT' && nearAskWall && deriv.bidAskImbalance <= -0.12) {
      wallConfDelta = 4;
      wallDetail = `Güçlü satış duvarı direnci ($${nearAskWall.price.toFixed(2)}, ×${nearAskWall.strength})`;
      orderBookWallNote = wallDetail;
    }
  }
  if (wallVeto) vetoed = true;
  gates.push({
    name: 'Order Book Duvar Kontrolü',
    passed: !wallVeto,
    veto: wallVeto,
    detail: wallDetail,
  });

  // 7. Layer G: Live On-Chain Valuation (BGeometrics MVRV-Z / SOPR / NUPL) + Taker Flow Veto/Booster Multiplier
  const high20 = Math.max(...Array.from(arr.high.slice(Math.max(0, evalIdx - 20), evalIdx + 1)));
  const low20 = Math.min(...Array.from(arr.low.slice(Math.max(0, evalIdx - 20), evalIdx + 1)));
  const near20High = arr.close[evalIdx] >= high20 * 0.992;
  const near20Low = arr.close[evalIdx] <= low20 * 1.008;

  let layerGStatus: 'GÜÇLENDİRİCİ' | 'VETO' | 'NÖTR' = 'NÖTR';
  let layerGMultiplier = 1.0;
  let layerGAnomaly: 'EXCHANGE_INFLOW' | 'EXCHANGE_OUTFLOW' | 'WHALE_EUPHORIA' | 'SMART_ACCUMULATION' | 'NORMAL' = 'NORMAL';
  let layerGScoreDelta = 0;
  let layerGConfDelta = 0;
  let layerGDetail = 'On-chain MVRV/SOPR & ağ akışı dengeli';

  if (
    ctx.onChain &&
    (ctx.onChain.mvrvZScore !== undefined || ctx.onChain.sopr !== undefined || ctx.onChain.nupl !== undefined)
  ) {
    const mvrvVal = ctx.onChain.mvrvZScore;
    const soprVal = ctx.onChain.sopr;
    const nuplVal = ctx.onChain.nupl;
    const takerRatio = deriv?.takerBuySellRatio ?? 1;

    const euphoriaOverheat =
      ((mvrvVal !== undefined && mvrvVal >= 3.4) || (nuplVal !== undefined && nuplVal >= 0.72)) &&
      ((deriv?.fundingZScore ?? 0) >= 1.5 || near20High);
    const distributionPressure =
      soprVal !== undefined && soprVal >= 1.06 && near20High && takerRatio < 0.95;
    const accumulationDiscount =
      ((mvrvVal !== undefined && mvrvVal <= 0.6) || (soprVal !== undefined && soprVal <= 0.975)) &&
      near20Low;

    if (euphoriaOverheat) layerGAnomaly = 'WHALE_EUPHORIA';
    else if (distributionPressure) layerGAnomaly = 'EXCHANGE_INFLOW';
    else if (accumulationDiscount) layerGAnomaly = 'SMART_ACCUMULATION';

    if (rawDir === 'AL' && (euphoriaOverheat || distributionPressure)) {
      layerGStatus = 'VETO';
      layerGMultiplier = 0.28;
      layerGConfDelta = -10;
      layerGDetail =
        mvrvVal !== undefined && mvrvVal >= 3.4
          ? `MVRV-Z aşırı ısınma (${mvrvVal.toFixed(2)}) — AL 0.28× veto`
          : `Zirve kar realizasyonu (SOPR ${soprVal?.toFixed(3) ?? '—'}) — AL 0.28× veto`;
      vetoed = true;
    } else if (rawDir === 'SAT' && accumulationDiscount && takerRatio >= 1.02) {
      layerGStatus = 'VETO';
      layerGMultiplier = 0.28;
      layerGConfDelta = -10;
      layerGDetail = `Dip bölgesinde on-chain birikim (SOPR ${soprVal?.toFixed(3) ?? '—'}) — SAT 0.28× veto`;
      vetoed = true;
    } else if (
      rawDir === 'AL' &&
      (accumulationDiscount ||
        (soprVal !== undefined && soprVal >= 1.005 && soprVal <= 1.045 && (mvrvVal === undefined || mvrvVal < 2.8) && takerRatio >= 1.03))
    ) {
      layerGStatus = 'GÜÇLENDİRİCİ';
      layerGMultiplier = accumulationDiscount ? 1.25 : 1.15;
      layerGConfDelta = accumulationDiscount ? 8 : 5;
      layerGDetail = `On-Chain AL onayı (MVRV-Z ${mvrvVal?.toFixed(2) ?? '—'} · SOPR ${soprVal?.toFixed(3) ?? '—'}) · ×${layerGMultiplier.toFixed(2)}`;
    } else if (
      rawDir === 'SAT' &&
      (distributionPressure || (mvrvVal !== undefined && mvrvVal >= 2.8 && takerRatio <= 0.96))
    ) {
      layerGStatus = 'GÜÇLENDİRİCİ';
      layerGMultiplier = 1.18;
      layerGConfDelta = 6;
      layerGDetail = `On-Chain dağıtım teyidi (MVRV-Z ${mvrvVal?.toFixed(2) ?? '—'} · SOPR ${soprVal?.toFixed(3) ?? '—'}) · ×1.18`;
    } else {
      layerGDetail = `MVRV-Z ${mvrvVal !== undefined ? mvrvVal.toFixed(2) : '—'} · SOPR ${soprVal !== undefined ? soprVal.toFixed(3) : '—'} · ×1.00`;
    }
  }

  // Apply Layer G multiplicative factor to directional deviation from 50
  const preLayerGScore = unifiedScore;
  unifiedScore = Math.round(Math.max(0, Math.min(100, 50 + (preLayerGScore - 50) * layerGMultiplier)));
  layerGScoreDelta = unifiedScore - preLayerGScore;

  gates.push({
    name: 'G Katmanı (On-Chain Akışı)',
    passed: layerGStatus !== 'VETO',
    veto: layerGStatus === 'VETO',
    detail: layerGDetail,
  });

  // 8. Makro Etki Çarpanı (BTC.D + USDT.D + DXY + Likidite Nabzı + Horizon + Tarayıcı Genişliği)
  const macroMult = calculateMacroImpactMultiplier(
    symbol,
    rawDir,
    ctx.macro,
    rawDir === 'AL' ? strongDipRecovery : strongTopRecovery,
    scannerBreadthNorm
  );
  if (macroMult.scoreDelta !== 0) {
    unifiedScore = Math.round(Math.max(0, Math.min(100, unifiedScore + macroMult.scoreDelta)));
  }
  const macroScoreDelta = macroMult.scoreDelta;
  const macroConfDelta = macroMult.confidenceDelta;
  const macroVeto = macroMult.veto;
  if (macroVeto) vetoed = true;
  gates.push({
    name: 'Makro Etki Çarpanı',
    passed: !macroVeto && macroMult.status !== 'VETO',
    veto: macroVeto,
    detail: macroMult.detail,
  });

  // Compute Streamlined 4-Pillar Confidence (Rejim + Trend + Momentum + Whale G-Katmanı)
  const voteSummary = votes.reduce(
    (acc, v) => {
      if (v.vote === 'AL') acc.buy++;
      else if (v.vote === 'SAT') acc.sell++;
      else acc.neutral++;
      return acc;
    },
    { buy: 0, sell: 0, neutral: 0 }
  );

  const htfAligned =
    (rawDir === 'AL' && dir4H === 'AL' && dir1D !== 'SAT') ||
    (rawDir === 'SAT' && dir4H === 'SAT' && dir1D !== 'AL');

  let confidence = 0;
  if (rawDir !== 'NÖTR') {
    const dirSign = rawDir === 'AL' ? 1 : -1;
    // 1. Rejim Pillar (max 25 pts)
    let regimePts =
      regime === 'TREND'
        ? adxVal >= 24
          ? 22
          : 19
        : regime === 'EXPANSION'
        ? 18
        : regime === 'RANGE'
        ? 13
        : 0;
    if (htfAligned) regimePts += 3;
    else if (dir4H !== 'NÖTR' && dir4H !== rawDir) regimePts -= 8;
    if (macroMult.status === 'GÜÇLENDİRİCİ') regimePts += 3;
    else if (macroMult.status === 'VETO') regimePts -= 9;
    regimePts = Math.max(0, Math.min(26, regimePts));

    // 2. Trend Pillar (max 32 pts): Supertrend + UT Bot + EMA21/50
    const trendAlignMag = Math.max(0, trendScoreRaw * dirSign);
    let trendPts = trendAlignMag * 26;
    if (stVote === rawDir && utVote === rawDir) trendPts += 6;
    else if (stVote !== rawDir && utVote !== rawDir) trendPts = 0;
    trendPts = Math.max(0, Math.min(32, trendPts));

    // 3. Momentum Pillar (max 28 pts): TDI Pro + Connors/Parkinson + Composite + EarlyPulse/OBV/CVD
    const momAlignMag = Math.max(0, momScoreRaw * dirSign);
    let momPts = momAlignMag * 23;
    if (obvVote === rawDir && cvdVote === rawDir) momPts += 4;
    if (
      compSigRecent &&
      ((rawDir === 'AL' && compSigRecent === 'DİP AL') || (rawDir === 'SAT' && compSigRecent === 'TEPE SAT'))
    ) {
      momPts += 3;
    }
    if ((rawDir === 'AL' && absorptionSignal === 'BULL_ABSORB') || (rawDir === 'SAT' && absorptionSignal === 'BEAR_ABSORB')) {
      momPts += 2;
    }
    if (subPanelConfluence.direction === rawDir && subPanelConfluence.alignedCount >= 4) {
      momPts += 2;
    } else if (subPanelConfluence.direction !== 'NÖTR' && subPanelConfluence.direction !== rawDir) {
      momPts -= 2;
    }
    if (utNwVote === rawDir) {
      momPts += utNwFused ? 6 : utNwRecent ? 4 : 2;
      if (utNwFused && subPanelConfluence.direction === rawDir) {
        trendPts = Math.min(32, trendPts + 3);
      }
    } else if (utNwVote !== 'NÖTR' && utNwVote !== rawDir) {
      momPts -= utNwFused ? 4 : 3;
    }
    if (icfVote === rawDir) {
      momPts += icfRecentEntry ? 2 : 1;
    } else if (icfVote !== 'NÖTR' && icfVote !== rawDir) {
      momPts -= 1;
    }
    if (temporalLeaderVote === rawDir) {
      momPts += 4;
    } else if (temporalLeaderVote !== 'NÖTR' && temporalLeaderVote !== rawDir) {
      momPts -= 4;
    }
    if (formationVote === rawDir) {
      momPts += topFormation?.stage === 'TAMAMLANDI' ? 4 : 2;
    } else if (formationVote !== 'NÖTR' && formationVote !== rawDir) {
      momPts -= topFormation?.stage === 'TAMAMLANDI' ? 4 : 2;
    }
    if (fibVote === rawDir) {
      momPts += 3;
    } else if (fibVote !== 'NÖTR' && fibVote !== rawDir) {
      momPts -= 2;
    }
    if (nqUtVecVote === rawDir && nqMomFlowVote === rawDir) {
      momPts += 3;
    } else if (nqUtVecVote !== 'NÖTR' && nqUtVecVote !== rawDir && nqMomFlowVote !== rawDir) {
      momPts -= 3;
    }
    momPts = Math.max(0, Math.min(30, momPts));

    // 4. Whale G-Katmanı & Order Flow Pillar (max 16 pts)
    let whalePts = 8; // neutral baseline when on-chain / book has no contradiction
    if (layerGStatus === 'GÜÇLENDİRİCİ') whalePts += layerGMultiplier >= 1.28 ? 7 : 5;
    else if (layerGStatus === 'VETO') whalePts = 0;
    if (wallConfDelta > 0) whalePts += 2;
    if (
      deriv?.imbalanceScore !== undefined &&
      ((rawDir === 'AL' && deriv.imbalanceScore >= 22) || (rawDir === 'SAT' && deriv.imbalanceScore <= -22))
    ) {
      whalePts += 2;
    }
    whalePts = Math.max(0, Math.min(16, whalePts));

    confidence = Math.round(
      Math.max(0, Math.min(98, (regimePts + trendPts + momPts + whalePts) * Math.min(1.06, macroMult.multiplier)))
    );
  }
  if (isCounterTrend) confidence = Math.min(confidence, 68);
  if (regime === 'CHOP') confidence = Math.min(confidence, 55);

  // Integrate calibrated walk-forward confluence trigger on evalIdx (or previous closed bar)
  const latestCalSig =
    calibratedConfluence.signals[evalIdx] ||
    (evalIdx > 0 ? calibratedConfluence.signals[evalIdx - 1] : null);
  if (
    latestCalSig &&
    (rawDir === 'NÖTR' || latestCalSig.direction === rawDir) &&
    !vetoed &&
    regime !== 'CHOP'
  ) {
    rawDir = latestCalSig.direction;
    confidence = Math.max(confidence, Math.min(98, latestCalSig.confidence + (macroMult.status === 'GÜÇLENDİRİCİ' ? 4 : 0)));
    if (macroMult.status === 'VETO') {
      confidence = Math.max(45, confidence + macroMult.confidenceDelta);
    }
  }

  // Build Trade Plan using closed-bar evalClose & Dynamic ATR and check R:R >= 1.5
  const plan = buildTradePlan(
    rawDir,
    evalClose,
    dynamicAtrVal,
    ctx.params.atrMultiplier,
    struct.supports,
    struct.resistances,
    timeframe,
    ctx.accountBalanceUsdt,
    ctx.riskPerTradePct
  );

  const rrVeto = rawDir !== 'NÖTR' && plan.riskReward < 1.5;
  if (rrVeto) vetoed = true;
  gates.push({
    name: 'Minimum R:R ≥ 1.5',
    passed: !rrVeto,
    veto: rrVeto,
    detail: rawDir === 'NÖTR' ? 'Bekle' : `R:R ${plan.riskReward}`,
  });

  // High-Accuracy Gate calibrated with user's threshold (balanced at >= 72..85 across confluence pillars)
  const MIN_CALIBRATED_CONF = Math.max(72, ctx.confidenceThreshold);
  const effThreshold =
    ctx.aggressiveness === 'CONSERVATIVE'
      ? Math.min(92, Math.max(85, MIN_CALIBRATED_CONF + 6))
      : ctx.aggressiveness === 'AGGRESSIVE'
      ? MIN_CALIBRATED_CONF
      : Math.max(76, MIN_CALIBRATED_CONF);

  const bigVolGate =
    rawDir === 'AL' || rawDir === 'SAT'
      ? evaluateBigVolumeGate({
          idx: evalIdx,
          side: rawDir,
          candles,
          arr,
          atr,
          ema21,
          rvol,
          obv,
          obvEma,
          cvd,
          cmf,
          rsi,
          nwUpper: nw.upper,
          nwLower: nw.lower,
          derivatives: deriv,
          isLiveEvalBar: true,
        })
      : null;

  if (bigVolGate && !bigVolGate.allowed) {
    vetoed = true;
    gates.push({
      name: 'Hacim İmpuls & Kovalama Koruması',
      passed: false,
      veto: true,
      detail: bigVolGate.reason,
    });
  } else if (bigVolGate && bigVolGate.isConfirmedBigVolume) {
    confidence = Math.min(98, confidence + bigVolGate.confidenceBonus);
    gates.push({
      name: 'Hacim İmpuls & Kovalama Koruması',
      passed: true,
      veto: false,
      detail: bigVolGate.reason,
    });
  } else {
    gates.push({
      name: 'Hacim İmpuls & Kovalama Koruması',
      passed: true,
      veto: false,
      detail: 'Geç hacim kovalaması yok — sağlıklı giriş zemini',
    });
  }

  const calSigAligned = Boolean(latestCalSig && latestCalSig.direction === rawDir && latestCalSig.confidence >= ctx.confidenceThreshold);
  const stUtConfirmed = (stVote === rawDir && utVote === rawDir) || calSigAligned;
  const emaPositionalOk =
    rawDir === 'AL'
      ? arr.close[evalIdx] > ema21[evalIdx] && !(utVote === 'SAT' && obvVote !== 'AL')
      : rawDir === 'SAT'
      ? arr.close[evalIdx] < ema21[evalIdx] && !(utVote === 'AL' && obvVote !== 'SAT')
      : false;
  const fomoVolBlocked = (isFomoVolumeSpike && !calSigAligned) || Boolean(bigVolGate && !bigVolGate.allowed);

  const htfHardConflict =
    (rawDir === 'AL' && dir4H === 'SAT' && dir1D === 'SAT') ||
    (rawDir === 'SAT' && dir4H === 'AL' && dir1D === 'AL');
  const htf4HOpposite =
    (rawDir === 'AL' && dir4H === 'SAT') ||
    (rawDir === 'SAT' && dir4H === 'AL');

  let finalClass: SignalClass = 'NÖTR';
  if (
    !vetoed &&
    !isCounterTrend &&
    !fomoVolBlocked &&
    !htfHardConflict &&
    !htf4HOpposite &&
    macroMult.status !== 'VETO' &&
    regime !== 'CHOP' &&
    rawDir !== 'NÖTR' &&
    stUtConfirmed &&
    emaPositionalOk &&
    (confidence >= effThreshold || calSigAligned)
  ) {
    if (confidence >= 88 && htfAligned) {
      finalClass = rawDir === 'AL' ? 'GÜÇLÜ AL' : 'GÜÇLÜ SAT';
    } else {
      finalClass = rawDir === 'AL' ? 'AL' : 'SAT';
    }
  } else if (
    (radarLabel !== 'YOK' || (stUtConfirmed && htf4HOpposite && !htfHardConflict)) &&
    !vetoed &&
    regime !== 'CHOP'
  ) {
    if (
      (radarLabel === 'ERKEN AL' || (rawDir === 'AL' && htf4HOpposite)) &&
      arr.close[evalIdx] > ema21[evalIdx] * 0.992 &&
      obvVote !== 'SAT'
    ) {
      finalClass = 'ERKEN AL';
    } else if (
      (radarLabel === 'ERKEN SAT' || (rawDir === 'SAT' && htf4HOpposite)) &&
      arr.close[evalIdx] < ema21[evalIdx] * 1.008 &&
      obvVote !== 'AL'
    ) {
      finalClass = 'ERKEN SAT';
    }
  }

  const finalPlan: TradePlan =
    finalClass === 'NÖTR'
      ? { ...plan, direction: 'BEKLE' }
      : finalClass.includes('AL') && plan.direction !== 'LONG'
      ? buildTradePlan('AL', evalClose, dynamicAtrVal, ctx.params.atrMultiplier, struct.supports, struct.resistances, timeframe, ctx.accountBalanceUsdt, ctx.riskPerTradePct)
      : finalClass.includes('SAT') && plan.direction !== 'SHORT'
      ? buildTradePlan('SAT', evalClose, dynamicAtrVal, ctx.params.atrMultiplier, struct.supports, struct.resistances, timeframe, ctx.accountBalanceUsdt, ctx.riskPerTradePct)
      : plan;

  // Risk note for Trend vs Reversal clarity
  let riskNote = 'Trend ve momentum katmanları uyumlu.';
  if (isCounterTrend) {
    riskNote = `Ana trend ${trendLabel}, ancak kısa vadeli dönüş radarı ${radarLabel} gösteriyor (karşı-trend, riskli).`;
  } else if (vetoed) {
    const failedGate = gates.find((g) => g.veto);
    riskNote = `Veto aktif (${failedGate?.name || 'Filtre'}): teyitli sinyal bastırıldı.`;
  }

  // Explainability reasons
  const reasons: string[] = [];
  if (nwVote === rawDir && rawDir !== 'NÖTR') {
    reasons.push(rawDir === 'AL' ? 'Alt NW bandı dönüşü' : 'Üst NW bandı reddi');
  }
  if (bub3Vote === rawDir && rawDir !== 'NÖTR') {
    reasons.push(`BUB3 ${rawDir === 'AL' ? 'dip' : 'tepe'} (${bub3Cur.toFixed(0)})`);
  }
  if (obvSlopeDir === (rawDir === 'AL' ? 'UP' : 'DOWN')) {
    reasons.push(rawDir === 'AL' ? 'OBV yükseliyor' : 'OBV düşüyor');
  }
  if (div5PLatest && div5PLatest.direction === rawDir && div5PLatest.barsAgo <= 15) {
    reasons.push(`5-Pivot RSI Diverjans (${div5PLatest.label} · %${div5PLatest.strength})`);
  } else if ((rawDir === 'AL' && divRsi.bullish) || (rawDir === 'SAT' && divRsi.bearish)) {
    reasons.push(divRsi.note);
  }
  if (rawDir === 'AL' && (recentTdiBullDiv || recentTdiDip)) {
    reasons.push(
      recentTdiBullDiv
        ? `TDI Pro ${tdiPro.recentDivergence!.type} diverjansı (%${tdiPro.recentDivergence!.strength})`
        : `TDI Pro DİP dönüşü (%${tdiPro.lastSignal!.strength})`
    );
  }
  if (rawDir === 'SAT' && (recentTdiBearDiv || recentTdiTepe)) {
    reasons.push(
      recentTdiBearDiv
        ? `TDI Pro ${tdiPro.recentDivergence!.type} diverjansı (%${tdiPro.recentDivergence!.strength})`
        : `TDI Pro TEPE dönüşü (%${tdiPro.lastSignal!.strength})`
    );
  }
  if (activePattern && activePattern.direction === rawDir) {
    reasons.push(`${activePattern.timeframe.toUpperCase()} ${activePattern.name}`);
  }
  if (deriv && Math.abs(deriv.fundingZScore) >= 1.5) {
    reasons.push(`Aşırı funding (z:${deriv.fundingZScore.toFixed(1)})`);
  }
  if (layerGStatus !== 'NÖTR') {
    reasons.push(`G Katmanı (${layerGStatus}): ${layerGDetail}`);
  }
  if (orderBookWallNote) {
    reasons.push(orderBookWallNote);
  }
  if (utNwVote === rawDir && rawDir !== 'NÖTR') {
    reasons.push(
      utNwRecent
        ? `UT + Nadaraya ${utNwRecent.label} (%${utNwRecent.confidence}): ${utNwRecent.reason}`
        : utNadarayaCombo.headline
    );
  }
  if (bigVolGate?.isConfirmedBigVolume) {
    reasons.push(bigVolGate.reason);
  }
  if (icfVote === rawDir && rawDir !== 'NÖTR') {
    reasons.push(
      icfRecentEntry
        ? `NQ-Ichimoku-Fusion ${icfRecentEntry.label}: ${icfRecentEntry.reason}`
        : `NQ-Ichimoku-Fusion Kumo + TTM Squeeze ${rawDir} uyumu`
    );
  }
  if (macroIntel && rawDir !== 'NÖTR') {
    const liqBit = macroIntel.liquidityPulse ? ` · Likidite: ${macroIntel.liquidityPulse.label}` : '';
    reasons.push(
      macroMult.status === 'GÜÇLENDİRİCİ'
        ? `Makro Çarpan ×${macroMult.multiplier.toFixed(2)} (${macroIntel.regimeTitle}${liqBit})`
        : macroMult.status === 'VETO'
        ? `Makro Ters Rüzgar ×${macroMult.multiplier.toFixed(2)} (${macroIntel.regimeTitle}${liqBit})`
        : `Makro ${macroIntel.marketTone}${liqBit}`
    );
  } else if (ctx.macro?.btcDominance && rawDir !== 'NÖTR') {
    reasons.push(`BTC.D ${ctx.macro.btcDominance.toFixed(1)}%`);
  }
  if (scannerList && rawDir !== 'NÖTR') {
    const breadthPct = Math.round(((scannerBuyCount - scannerSellCount) / scannerList.length) * 100);
    if (Math.abs(breadthPct) >= 15) {
      reasons.push(
        `Tarayıcı Piyasa Genişliği: ${scannerBuyCount} AL / ${scannerSellCount} SAT (${breadthPct >= 0 ? '+' : ''}%${breadthPct})${
          scannerSymbolRow ? ` · Çoklu TF %${scannerSymbolRow.tfAlignmentScore}` : ''
        }`
      );
    }
  }
  if (rawDir === 'AL' && connorsParkinsonRaw >= 0.35) {
    reasons.push(`Connors RSI (${crsiVal.toFixed(0)}) + Parkinson ATR dip dönüşü`);
  } else if (rawDir === 'SAT' && connorsParkinsonRaw <= -0.35) {
    reasons.push(`Connors RSI (${crsiVal.toFixed(0)}) + Parkinson ATR tepe dönüşü`);
  }
  if (epDir === rawDir && rawDir !== 'NÖTR') {
    reasons.push(`Öncü Motor: ${earlyPulse.phase}`);
  }
  if ((rawDir === 'AL' && cmfValEval >= 0.05) || (rawDir === 'SAT' && cmfValEval <= -0.05)) {
    reasons.push(`CMF Para Akışı (${cmfValEval >= 0 ? '+' : ''}${cmfValEval.toFixed(2)})`);
  }
  if ((rawDir === 'AL' && sqzReleaseBull) || (rawDir === 'SAT' && sqzReleaseBear)) {
    reasons.push('TTM Squeeze Volatilite Patlaması');
  }
  if ((rawDir === 'AL' && struct.sweepBullish) || (rawDir === 'SAT' && struct.sweepBearish)) {
    reasons.push(rawDir === 'AL' ? 'Likidite Süpürme (Dip Sweep) Teyidi' : 'Likidite Süpürme (Tepe Sweep) Teyidi');
  }
  if (rawDir === 'AL' && compSigRecent === 'DİP AL') {
    reasons.push(`Bileşik Motor DİP AL (${compRev.lastSignal!.barsAgo} mum önce · %${compRev.lastSignal!.strength})`);
  } else if (rawDir === 'SAT' && compSigRecent === 'TEPE SAT') {
    reasons.push(`Bileşik Motor TEPE SAT (${compRev.lastSignal!.barsAgo} mum önce · %${compRev.lastSignal!.strength})`);
  }
  if (temporalLeaderVote === rawDir && temporalTopIndicators.length > 0 && rawDir !== 'NÖTR') {
    const alignedTop = temporalTopIndicators.filter((t) => t.vote === rawDir).slice(0, 2);
    if (alignedTop.length > 0) {
      reasons.push(
        `Zamansal Liderler (${timeframe}): ${alignedTop.map((t) => `${t.label} %${t.accuracyPct}`).join(' · ')} ${rawDir} teyidi`
      );
    }
  }
  if (topFormation && formationVote === rawDir && rawDir !== 'NÖTR') {
    reasons.push(`Formasyon Teyidi: ${topFormation.name} (${topFormation.stage} · %${topFormation.confidence})`);
  }
  if (nqUtVecVote === rawDir && nqMomFlowVote === rawDir && rawDir !== 'NÖTR') {
    reasons.push(`NQ4 Kurumsal Onay: UT Fusion X + FlowPulse + Momentum Vektörü ${rawDir}`);
  }
  if (activeFib && rawDir !== 'NÖTR') {
    const inGoldenZone =
      evalClose >= activeFib.goldenZoneBottom * 0.996 && evalClose <= activeFib.goldenZoneTop * 1.004;
    if (
      inGoldenZone &&
      ((rawDir === 'AL' && activeFib.direction === 'RETRACE_DOWN') ||
        (rawDir === 'SAT' && activeFib.direction === 'RETRACE_UP'))
    ) {
      reasons.push('AutoFib Altın Bölge (0.50–0.618) Reaksiyonu');
    } else if (activeFib.nearestLevel && Math.abs(evalClose - activeFib.nearestLevel.price) <= atrVal * 0.95) {
      reasons.push(`AutoFib ${activeFib.nearestLevel.label} Teması`);
    }
    const ext1618 = activeFib.extensionLevels?.find((e) => e.ratio === 1.618);
    if (ext1618) {
      reasons.push(`AutoFib Uzatma Hedefi ${ext1618.label}: $${ext1618.price.toFixed(evalClose >= 10 ? 2 : 4)}`);
    }
  }
  if (reasons.length === 0) {
    reasons.push(`${voteSummary.buy} AL / ${voteSummary.sell} SAT gösterge konsensüsü`);
  }

  // Historical & Live Non-Repainting Chart Markers:
  // Directly driven by the calibrated TDI Pro + EarlyPulse + 5P-Div + ST/UT + OBV/CVD + Macro confluence engine
  const markers: ChartSignalMarker[] = [];
  const cooldown = Math.max(ctx.params.minBarsBetweenMarkers, getCooldownBars(timeframe) + 1, 6);
  const flipCooldown = Math.max(3, Math.floor(cooldown / 2));
  let lastMarkerIdx = -999;
  let lastMarkerDir: 'AL' | 'SAT' | null = null;
  const startScan = Math.max(55, n - (isHighVolatility ? 160 : 260));

  for (let i = startScan; i < n; i++) {
    const isClosedBar = candles[i].isClosed;
    const calSig = calibratedConfluence.signals[i];
    if (!calSig) continue;

    const reqGap = lastMarkerDir && calSig.direction !== lastMarkerDir ? flipCooldown : cooldown;
    if (i - lastMarkerIdx < reqGap) continue;

    const barDynAtr = calSig.dynamicAtr || atr[i];
    const lookStart = Math.max(0, i - 36);
    let causalLow = arr.low[i];
    let causalHigh = arr.high[i];
    for (let k = lookStart; k <= i; k++) {
      if (arr.low[k] < causalLow) causalLow = arr.low[k];
      if (arr.high[k] > causalHigh) causalHigh = arr.high[k];
    }
    const causalSupports = causalLow < arr.close[i] ? [causalLow] : [];
    const causalResistances = causalHigh > arr.close[i] ? [causalHigh] : [];

    const barPlan = buildTradePlan(
      calSig.direction,
      arr.close[i],
      barDynAtr,
      ctx.params.atrMultiplier,
      causalSupports,
      causalResistances,
      timeframe,
      ctx.accountBalanceUsdt,
      ctx.riskPerTradePct
    );

    const baseReasons = calSig.reasons.length > 0 ? [...calSig.reasons] : ['Kalibreli Çoklu İndikatör Uyumu'];
    let markerConf = calSig.confidence;
    if (i >= evalIdx - 2 && macroIntel) {
      if (macroMult.status === 'GÜÇLENDİRİCİ') {
        markerConf = Math.min(98, markerConf + 3);
        baseReasons.push(`Makro Çarpan Onayı (×${macroMult.multiplier.toFixed(2)})`);
      } else if (macroMult.status === 'VETO') {
        markerConf = Math.max(45, markerConf - 5);
        baseReasons.push(`Makro Ters Rüzgar Uyarısı (×${macroMult.multiplier.toFixed(2)})`);
      }
    }

    markers.push({
      time: arr.time[i],
      barIndex: i,
      position: calSig.direction === 'AL' ? 'belowBar' : 'aboveBar',
      direction: calSig.direction,
      label: `${calSig.direction} %${markerConf}`,
      score: markerConf,
      confidence: markerConf,
      isEarly: false,
      isCandidate: !isClosedBar,
      isCounterTrend: false,
      reasons: baseReasons,
      plan: barPlan,
    });
    lastMarkerIdx = i;
    lastMarkerDir = calSig.direction;
  }

  // Find latest volume spike (>= 2.2x)
  let volumeSpikeRatio = rvolVal;
  let volumeSpikeTime: number | null = null;
  for (let i = Math.max(0, evalIdx - 48); i <= evalIdx; i++) {
    if (rvol[i] >= 2.0) {
      volumeSpikeRatio = rvol[i];
      volumeSpikeTime = arr.time[i];
    }
  }

  const entryQuality: 'YÜKSEK' | 'ORTA' | 'DÜŞÜK' =
    !vetoed && !isCounterTrend && confidence >= 85 && plan.riskReward >= 1.8
      ? 'YÜKSEK'
      : !vetoed && confidence >= 72
      ? 'ORTA'
      : 'DÜŞÜK';

  // Crisp 'Az ve Öz' Simple Decision Verdict
  const simpleAction: 'AL' | 'SAT' | 'BEKLE' =
    finalClass === 'GÜÇLÜ AL' || finalClass === 'AL'
      ? 'AL'
      : finalClass === 'GÜÇLÜ SAT' || finalClass === 'SAT'
      ? 'SAT'
      : 'BEKLE';

  const badgeText =
    simpleAction === 'AL'
      ? `AL %${confidence}`
      : simpleAction === 'SAT'
      ? `SAT %${confidence}`
      : 'BEKLE';

  const confidenceLabel = `Güven %${confidence}`;

  const trendPillar = `${regime} · ${subPanelConfluence.consensus}`;

  const whalePillar =
    layerGStatus === 'VETO'
      ? `VETO (×${layerGMultiplier.toFixed(2)})`
      : layerGStatus === 'GÜÇLENDİRİCİ'
      ? `GÜÇLENDİRİCİ (×${layerGMultiplier.toFixed(2)})`
      : 'NÖTR';

  const imbVal = deriv?.imbalanceScore ?? (deriv ? Math.round(deriv.bidAskImbalance * 100) : null);
  const orderBookPillar =
    imbVal === null
      ? 'NÖTR'
      : wallVeto
      ? 'DUVAR ENGELİ'
      : `${imbVal >= 0 ? '+' : ''}${imbVal}`;

  const headline =
    simpleAction === 'AL'
      ? `${symbol} · ${badgeText}`
      : simpleAction === 'SAT'
      ? `${symbol} · ${badgeText}`
      : `${symbol} · BEKLE`;

  const summary = '';
  const safetyNote = '';

  const simpleVerdict: SimpleDecisionVerdict = {
    action: simpleAction,
    badgeText,
    headline,
    summary,
    confidenceLabel,
    pillars: {
      trend: trendPillar,
      whale: whalePillar,
      orderBook: orderBookPillar,
    },
    safetyNote,
  };

  const formatLvl = (p: number) => (p >= 100 ? p.toFixed(2) : p >= 1 ? p.toFixed(3) : p.toFixed(5));

  // Build 7-dimension Orthogonal Directional Evidence (Strict Closed-Bar Invariant)
  const rawEvidenceItems: Omit<EvidenceItem, 'stance'>[] = [];

  // 1. Trend (Supertrend, UT Bot, Hull, SSL, EMA21/50)
  const trendBullVotes =
    (stVote === 'AL' ? 1 : 0) +
    (utVote === 'AL' ? 1 : 0) +
    (hullDir === 'AL' ? 1 : 0) +
    (sslDir === 'AL' ? 1 : 0) +
    (emaStructDir === 'AL' ? 1 : 0);
  const trendBearVotes =
    (stVote === 'SAT' ? 1 : 0) +
    (utVote === 'SAT' ? 1 : 0) +
    (hullDir === 'SAT' ? 1 : 0) +
    (sslDir === 'SAT' ? 1 : 0) +
    (emaStructDir === 'SAT' ? 1 : 0);
  const trendEvDir: TrendDirection =
    trendBullVotes >= 4 || (stVote === 'AL' && utVote === 'AL' && trendBullVotes >= 3)
      ? 'AL'
      : trendBearVotes >= 4 || (stVote === 'SAT' && utVote === 'SAT' && trendBearVotes >= 3)
      ? 'SAT'
      : trendBullVotes >= 3
      ? 'AL'
      : trendBearVotes >= 3
      ? 'SAT'
      : 'NÖTR';
  const trendAgreeCount = Math.max(trendBullVotes, trendBearVotes);
  const trendRel = Math.round(
    Math.min(96, 48 + trendAgreeCount * 8 + (adxVal >= 22 ? 8 : 0) - (chopVal >= 60 ? 12 : 0))
  );
  rawEvidenceItems.push({
    id: 'ev-trend',
    dimension: 'Trend',
    title: 'Ana Trend Omurgası (Hull · SSL · EMA · ADX)',
    detail: `Hull ${hullDir}, SSL ${sslDir}, EMA21/50 ${emaStructDir} (ADX ${adxVal.toFixed(1)}, Chop ${chopVal.toFixed(0)})`,
    direction: trendEvDir,
    impactWeight: 10,
    reliabilityPct: Math.max(35, trendRel),
    actionCue:
      trendEvDir === 'AL'
        ? `EMA21 ($${formatLvl(ema21[evalIdx])}) korundukça alım trendi geçerli.`
        : trendEvDir === 'SAT'
        ? `EMA21 ($${formatLvl(ema21[evalIdx])}) altında satış baskısı sürüyor.`
        : `Fiyat $${formatLvl(ema21[evalIdx])} kırılımı beklemeli.`,
  });

  // 2. HTF (4H & 1D Alignment)
  const htfEvDir: TrendDirection =
    dir4H === 'AL' && dir1D !== 'SAT'
      ? 'AL'
      : dir4H === 'SAT' && dir1D !== 'AL'
      ? 'SAT'
      : dir1D !== 'NÖTR' && dir4H === 'NÖTR'
      ? dir1D
      : dir4H !== 'NÖTR' && dir1D === 'NÖTR'
      ? dir4H
      : 'NÖTR';
  const htfBothMatch = dir4H !== 'NÖTR' && dir4H === dir1D;
  rawEvidenceItems.push({
    id: 'ev-htf',
    dimension: 'HTF',
    title: 'Üst Zaman Dilimi Uyumu (4H & 1D)',
    detail: `4H ${dir4H} · 1D ${dir1D} · Mevcut periyot ${timeframe.toUpperCase()}`,
    direction: htfEvDir,
    impactWeight: 9,
    reliabilityPct: htfBothMatch ? 92 : htfEvDir !== 'NÖTR' ? 74 : 45,
    actionCue: htfBothMatch
      ? `4H ve 1D aynı yönde (${htfEvDir}) — ana akımla hizalı.`
      : dir4H !== dir1D && dir4H !== 'NÖTR' && dir1D !== 'NÖTR'
      ? `4H (${dir4H}) ile 1D (${dir1D}) ayrışıyor — kısa hedefli/kademeli kal.`
      : '4H yön netleşene kadar risk düşük tutulmalı.',
  });

  // 3. Momentum (Collapsed single non-double-counted momentum check: TDI Pro + Composite + STC + QQE + 5P Div)
  const momBullCount =
    (tdiVote === 'AL' ? 1 : 0) +
    (compVote === 'AL' ? 1 : 0) +
    (stcVote === 'AL' ? 1 : 0) +
    (qqeVote === 'AL' ? 1 : 0) +
    (div5PBull ? 1 : 0);
  const momBearCount =
    (tdiVote === 'SAT' ? 1 : 0) +
    (compVote === 'SAT' ? 1 : 0) +
    (stcVote === 'SAT' ? 1 : 0) +
    (qqeVote === 'SAT' ? 1 : 0) +
    (div5PBear ? 1 : 0);
  const momEvDir: TrendDirection =
    momBullCount - momBearCount >= 2 ? 'AL' : momBearCount - momBullCount >= 2 ? 'SAT' : 'NÖTR';
  const momSpread = Math.abs(momBullCount - momBearCount);
  const vbPenalty = tdiVbQuality === 'DÜŞÜK' ? 12 : 0;
  const momRel = Math.max(38, Math.min(94, Math.round(52 + momSpread * 10 - vbPenalty + (div5PBull || div5PBear ? 6 : 0))));
  rawEvidenceItems.push({
    id: 'ev-momentum',
    dimension: 'Momentum',
    title: 'Momentum & Alt Panel Kümesi (TDI · QQE · STC)',
    detail: `TDI ${tdiVote} · Bileşik ${compVote} · STC ${stcVal.toFixed(0)} · RSI ${rsiVal.toFixed(1)} · Alt Panel ${subPanelConfluence.alignedCount}/${subPanelConfluence.totalCount} ${subPanelConfluence.direction}${div5PLatest && div5PLatest.barsAgo <= 12 ? ` · ${div5PLatest.label}` : ''}`,
    direction: momEvDir,
    impactWeight: 8,
    reliabilityPct: momRel,
    actionCue:
      tdiVbQuality === 'DÜŞÜK'
        ? 'TDI volatilite bandı dar — kırılım hacmi görülmeden agresif giriş yapma.'
        : momEvDir === 'AL'
        ? 'Osilatör ivmesi yukarı; geri çekilmeler alım fırsatı verir.'
        : momEvDir === 'SAT'
        ? 'Momentum aşağı kırıldı; tepki yükselişleri dirençte zayıflayabilir.'
        : 'Osilatörler kararsız bölgede — net kesişim bekle.',
  });

  // 4. Hacim & Akış (OBV, CVD, CMF, RVOL, Absorption)
  const volEvDir: TrendDirection = flowVote;
  const volRel = isFomoVolumeSpike
    ? 42
    : isGenuineVolumeBreakout
    ? 91
    : volEvDir !== 'NÖTR'
    ? Math.min(86, Math.round(62 + Math.min(20, rvolVal * 10)))
    : 48;
  rawEvidenceItems.push({
    id: 'ev-volume',
    dimension: 'Hacim',
    title: 'Hacim & Emir Akışı (OBV · CVD · CMF · RVOL)',
    detail: `OBV ${obvSlopeDir}, CMF ${cmfValEval >= 0 ? '+' : ''}${cmfValEval.toFixed(2)}, RVOL ${rvolVal.toFixed(2)}x${isFomoVolumeSpike ? ' (FOMO Spike Riski)' : isGenuineVolumeBreakout ? ' (Gerçek Kırılım)' : ''}`,
    direction: volEvDir,
    impactWeight: 8,
    reliabilityPct: volRel,
    actionCue: isFomoVolumeSpike
      ? 'Hacim sıçraması aşırı uzamayla geldi — FOMO kovalaması yapma, retest bekle.'
      : rvolVal < 0.75
      ? `Hacim zayıf (${rvolVal.toFixed(2)}x) — kırılımın kalıcılığı için RVOL ≥ 1.1x gerekir.`
      : volEvDir === 'AL'
      ? 'Alıcı hacmi ve CVD akışı yukarı hareketi destekliyor.'
      : volEvDir === 'SAT'
      ? 'Satış hacmi ve para çıkışı baskın.'
      : 'Hacim dengede — yön teyidi için RVOL artışı bekleniyor.',
  });

  // 5. Yapı & Seviye (AutoFib, S/R, SMC OB/FVG, Volume Profile POC, AVWAP)
  const nearSup = struct.supports[0];
  const nearRes = struct.resistances[0];
  const nearBullSmc = smcZones.find(
    (z) => (z.type === 'BULL_OB' || z.type === 'BULL_FVG') && evalClose >= z.bottom * 0.992 && evalClose <= z.top * 1.008
  );
  const nearBearSmc = smcZones.find(
    (z) => (z.type === 'BEAR_OB' || z.type === 'BEAR_FVG') && evalClose >= z.bottom * 0.992 && evalClose <= z.top * 1.008
  );
  const fibDir: TrendDirection =
    activeFib && evalClose >= activeFib.goldenZoneBottom * 0.995 && evalClose <= activeFib.goldenZoneTop * 1.005
      ? activeFib.direction === 'RETRACE_DOWN'
        ? 'AL'
        : 'SAT'
      : 'NÖTR';
  const structVoteScore =
    (avwapVote === 'AL' ? 1 : avwapVote === 'SAT' ? -1 : 0) +
    (nearBullSmc ? 1 : 0) -
    (nearBearSmc ? 1 : 0) +
    (fibDir === 'AL' ? 1 : fibDir === 'SAT' ? -1 : 0) +
    (evalClose > vp.poc ? 0.5 : -0.5);
  const structEvDir: TrendDirection =
    structVoteScore >= 1.2 ? 'AL' : structVoteScore <= -1.2 ? 'SAT' : 'NÖTR';
  const distResPct = nearRes && evalClose > 0 ? ((nearRes - evalClose) / evalClose) * 100 : 99;
  const distSupPct = nearSup && evalClose > 0 ? ((evalClose - nearSup) / evalClose) * 100 : 99;
  rawEvidenceItems.push({
    id: 'ev-structure',
    dimension: 'Yapı',
    title: 'Fiyat Yapısı (AVWAP · Fib · SMC · POC)',
    detail: `POC $${formatLvl(vp.poc)}${nearBullSmc ? ' · Boğa OB/FVG içinde' : nearBearSmc ? ' · Ayı OB/FVG direncinde' : ''}${activeFib ? ` · Fib ${activeFib.nearestLevel?.label || ''}` : ''}`,
    direction: structEvDir,
    impactWeight: 7,
    reliabilityPct: Math.min(92, 60 + (nearBullSmc || nearBearSmc ? 14 : 0) + (fibDir !== 'NÖTR' ? 12 : 0)),
    actionCue:
      nearRes && distResPct <= 1.2 && distResPct > 0
        ? `Fiyat $${formatLvl(nearRes)} direncine çok yakın (%${distResPct.toFixed(1)}) — kırılım veya reddi bekle.`
        : nearSup && distSupPct <= 1.2 && distSupPct > 0
        ? `Fiyat $${formatLvl(nearSup)} desteğine yaslandı (%${distSupPct.toFixed(1)}) — tepki bölgesi.`
        : `Ana denge (POC) $${formatLvl(vp.poc)} üzerinde/altında kapanış belirleyici.`,
  });

  // 6. Türev & Emir Defteri (Funding Z, OI-Fiyat rejimi, Top Trader, Order Book Imbalance)
  let derivEvDir: TrendDirection = 'NÖTR';
  let derivEvDetail = 'Vadeli türev & emir defteri verisi bekleniyor';
  let derivEvRel = 40;
  let derivActionCue = 'Türev verisi gelene kadar yalnızca spot/mum yapısına güven.';
  if (deriv) {
    const oiVote =
      Math.abs(deriv.openInterestDeltaPct) >= 0.8
        ? evalClose >= (arr.close[Math.max(0, evalIdx - 1)] || evalClose)
          ? deriv.openInterestDeltaPct > 0
            ? 1
            : 0.3
          : deriv.openInterestDeltaPct > 0
          ? -1
          : -0.3
        : 0;
    const totalDerivBias = orderFlowRaw * 0.5 + derivScoreRaw * 0.3 + oiVote * 0.2;
    derivEvDir = wallVeto
      ? rawDir === 'AL'
        ? 'SAT'
        : rawDir === 'SAT'
        ? 'AL'
        : 'NÖTR'
      : totalDerivBias >= 0.18
      ? 'AL'
      : totalDerivBias <= -0.18
      ? 'SAT'
      : 'NÖTR';
    derivEvRel = wallVeto ? 88 : deriv.spreadBps !== undefined && deriv.spreadBps <= 15 ? 82 : 66;
    derivEvDetail = `Funding z:${deriv.fundingZScore.toFixed(2)} · OIΔ ${deriv.openInterestDeltaPct >= 0 ? '+' : ''}${deriv.openInterestDeltaPct.toFixed(1)}% · Taker ${deriv.takerBuySellRatio.toFixed(2)} · L2 ${deriv.imbalanceScore ?? Math.round(deriv.bidAskImbalance * 100)}`;
    derivActionCue = wallVeto
      ? orderBookWallNote || 'Emir defterinde karşıt kalın duvar tespit edildi — duvar erimeden giriş riskli.'
      : derivEvDir === 'AL'
      ? 'Alış baskısı ve vadeli akış uzun pozisyon lehine.'
      : derivEvDir === 'SAT'
      ? 'Satış emirleri ve türev baskısı kısa pozisyon lehine.'
      : 'Türev/order-book dengeli, sert kaldıraç sıkışması yok.';
  }
  rawEvidenceItems.push({
    id: 'ev-derivatives',
    dimension: 'Türev/Emir',
    title: 'Türev & L2 Emir Defteri Baskısı',
    detail: derivEvDetail,
    direction: derivEvDir,
    impactWeight: wallVeto ? 9 : 7,
    reliabilityPct: derivEvRel,
    actionCue: derivActionCue,
  });

  // 7. Makro & Balina & Tarayıcı (Macro Triad + Liquidity Pulse + Horizon + Tarayıcı Breadth + Layer G)
  const macroBiasDir: TrendDirection = macroBiasNorm >= 0.22 ? 'AL' : macroBiasNorm <= -0.22 ? 'SAT' : 'NÖTR';
  const onChainBiasDir: TrendDirection =
    whaleScoreRaw >= 0.2 ? 'AL' : whaleScoreRaw <= -0.2 ? 'SAT' : 'NÖTR';
  const scannerEvNorm = scannerBreadthNorm;
  const ctxNetScore =
    (macroBiasDir === 'AL' ? 1 : macroBiasDir === 'SAT' ? -1 : 0) * 0.55 +
    (onChainBiasDir === 'AL' ? 1 : onChainBiasDir === 'SAT' ? -1 : 0) * 0.25 +
    scannerEvNorm * 0.20;
  const ctxEvDir: TrendDirection =
    layerGStatus === 'VETO'
      ? rawDir === 'AL'
        ? 'SAT'
        : rawDir === 'SAT'
        ? 'AL'
        : 'NÖTR'
      : ctxNetScore >= 0.30
      ? 'AL'
      : ctxNetScore <= -0.30
      ? 'SAT'
      : 'NÖTR';
  const ctxEvRel = layerGStatus === 'VETO' || macroMult.status === 'VETO' ? 88 : ctxEvDir !== 'NÖTR' ? 80 : 50;
  const liqNote = macroIntel?.liquidityPulse ? ` · Likidite ${macroIntel.liquidityPulse.label} (${macroIntel.liquidityPulse.score})` : '';
  const breadthNote = scannerList ? ` · Tarayıcı ${scannerBuyCount}AL/${scannerSellCount}SAT` : '';
  const mvrvNote = ctx.onChain?.mvrvZScore !== undefined ? ` (MVRV-Z ${ctx.onChain.mvrvZScore.toFixed(2)})` : '';
  rawEvidenceItems.push({
    id: 'ev-macro-whale',
    dimension: 'Makro/Balina',
    title: 'Makro Rejim, Likidite & On-Chain Akış',
    detail: `${macroIntel?.regimeTitle || 'Makro Nötr'}${liqNote}${breadthNote} · On-Chain ${layerGStatus}${mvrvNote}`,
    direction: ctxEvDir,
    impactWeight: layerGStatus === 'VETO' || macroMult.status === 'VETO' ? 9 : 8,
    reliabilityPct: ctxEvRel,
    actionCue:
      layerGStatus === 'VETO'
        ? layerGDetail
        : macroMult.status === 'VETO'
        ? macroMult.detail
        : ctxEvDir === 'AL'
        ? 'Makro likidite nabzı, piyasa genişliği ve on-chain veriler yükselişi destekliyor.'
        : ctxEvDir === 'SAT'
        ? 'Makro risk-off baskısı veya on-chain aşırı ısınma satış yönlü baskı yaratıyor.'
        : 'Makro/on-chain ekseni nötr — teknik kırılım belirleyici.',
  });

  // Compute Net Directional Edge (-100..+100) from the 7 orthogonal dimensions
  let weightedDirSum = 0;
  let totalDimWeight = 0;
  let bullDimWeight = 0;
  let bearDimWeight = 0;
  let qualityWeightedSum = 0;

  for (const item of rawEvidenceItems) {
    const effW = item.impactWeight * (item.reliabilityPct / 100);
    totalDimWeight += item.impactWeight;
    qualityWeightedSum += item.reliabilityPct * item.impactWeight;
    if (item.direction === 'AL') {
      weightedDirSum += effW;
      bullDimWeight += effW;
    } else if (item.direction === 'SAT') {
      weightedDirSum -= effW;
      bearDimWeight += effW;
    }
  }

  const netDirectionalEdge = Math.round(
    Math.max(-100, Math.min(100, totalDimWeight > 0 ? (weightedDirSum / totalDimWeight) * 125 : 0))
  );
  const evidenceQualityScore = Math.round(
    totalDimWeight > 0 ? qualityWeightedSum / totalDimWeight : 50
  );

  // Dominant direction determination (also respects active confirmed signal or clear edge)
  const actionBias: 'AL' | 'SAT' | 'BEKLE' =
    finalClass === 'AL' || finalClass === 'GÜÇLÜ AL'
      ? 'AL'
      : finalClass === 'SAT' || finalClass === 'GÜÇLÜ SAT'
      ? 'SAT'
      : netDirectionalEdge >= 16
      ? 'AL'
      : netDirectionalEdge <= -16
      ? 'SAT'
      : 'BEKLE';

  const dominantDirection: DirectionalEvidenceSummary['dominantDirection'] =
    actionBias === 'AL' ? 'YUKARI (AL)' : actionBias === 'SAT' ? 'AŞAĞI (SAT)' : 'KARARSIZ (BEKLE)';

  // Reference direction used to classify confirming vs conflicting forces cleanly even in BEKLE state
  const refDirection: 'AL' | 'SAT' =
    actionBias !== 'BEKLE' ? actionBias : bullDimWeight >= bearDimWeight ? 'AL' : 'SAT';

  const taggedItems: EvidenceItem[] = rawEvidenceItems.map((item) => {
    const stance: EvidenceItem['stance'] =
      item.direction === 'NÖTR'
        ? 'NÖTR'
        : item.direction === refDirection
        ? 'TEYİT'
        : 'ÇELİŞKİ';
    return { ...item, stance };
  });

  const sortWeight = (a: EvidenceItem, b: EvidenceItem) =>
    b.impactWeight * b.reliabilityPct - a.impactWeight * a.reliabilityPct;

  const confirmingItems = taggedItems.filter((i) => i.stance === 'TEYİT').sort(sortWeight);
  const conflictingItems = taggedItems.filter((i) => i.stance === 'ÇELİŞKİ').sort(sortWeight);
  const neutralItems = taggedItems.filter((i) => i.stance === 'NÖTR').sort(sortWeight);

  const confirmingScore = Math.round(
    Math.min(
      100,
      (confirmingItems.reduce((s, it) => s + it.impactWeight * (it.reliabilityPct / 100), 0) /
        Math.max(1, totalDimWeight)) *
        135
    )
  );
  const conflictingScore = Math.round(
    Math.min(
      100,
      (conflictingItems.reduce((s, it) => s + it.impactWeight * (it.reliabilityPct / 100), 0) /
        Math.max(1, totalDimWeight)) *
        135
    )
  );

  const topConflict = conflictingItems[0];
  const failedGate = gates.find((g) => g.veto);

  let guidanceHeadline = '';
  let guidanceAction = '';
  let conflictResolutionTrigger = '';

  if (actionBias === 'AL' && !vetoed && conflictingItems.length === 0) {
    guidanceHeadline = `Net YUKARI Konsensüs (${confirmingItems.length}/7 katman teyitli)`;
    guidanceAction = `Ana akım AL lehine — $${formatLvl(finalPlan.stopLoss)} stop ile $${formatLvl(finalPlan.tp1)} / $${formatLvl(finalPlan.tp2)} hedefleri izlenebilir.`;
    conflictResolutionTrigger = 'Aktif çelişen katman yok; EMA21 üzeri kapanışlar pozisyonu korur.';
  } else if (actionBias === 'SAT' && !vetoed && conflictingItems.length === 0) {
    guidanceHeadline = `Net AŞAĞI Konsensüs (${confirmingItems.length}/7 katman teyitli)`;
    guidanceAction = `Ana akım SAT lehine — $${formatLvl(finalPlan.stopLoss)} stop ile $${formatLvl(finalPlan.tp1)} / $${formatLvl(finalPlan.tp2)} hedefleri izlenebilir.`;
    conflictResolutionTrigger = 'Aktif çelişen katman yok; EMA21 altı kapanışlar baskıyı sürdürür.';
  } else if (actionBias !== 'BEKLE') {
    const dirWord = actionBias === 'AL' ? 'YUKARI' : 'AŞAĞI';
    guidanceHeadline = vetoed
      ? `${dirWord} Eğilim Var Ancak Veto Aktif (${failedGate?.name || 'Filtre'})`
      : `${dirWord} Eğilim Önde (${confirmingItems.length} Teyit · ${conflictingItems.length} Çelişki)`;
    guidanceAction = vetoed
      ? `Ana gösterge ${dirWord} yönüne baksa da ${failedGate?.name || 'güvenlik kapısı'} işlem açmayı engelliyor — tam uyum bekle.`
      : topConflict
      ? `${actionBias} yönü ağırlıkta fakat "${topConflict.dimension}" karşı duruyor; kademeli giriş veya $${formatLvl(actionBias === 'AL' ? (nearRes || evalClose * 1.008) : (nearSup || evalClose * 0.992))} kırılımı tercih edilmeli.`
      : `${actionBias} yönünde disiplinli stop ile takip edilmeli.`;
    conflictResolutionTrigger = topConflict
      ? `${topConflict.dimension} çelişkisinin çözülmesi: ${topConflict.actionCue}`
      : 'RVOL ≥ 1.1x ile kapanış teyidi.';
  } else {
    guidanceHeadline = `Piyasa Kararsız · Yön Savaşı (${confirmingItems.length} ${refDirection} vs ${conflictingItems.length} ${refDirection === 'AL' ? 'SAT' : 'AL'})`;
    guidanceAction =
      chopVal >= 58
        ? 'Testere/yatay rejimde erken pozisyon alma — bant kırılımında hacimli mum kapanışını bekle.'
        : 'Alıcı ve satıcı katmanları birbirini dengeliyor; net yön kırılımı olmadan işlem açma.';
    const upBreak = nearRes || evalClose + safeAtr * 1.1;
    const dnBreak = nearSup || evalClose - safeAtr * 1.1;
    conflictResolutionTrigger = `$${formatLvl(upBreak)} üstü hacimli kapanış → YUKARI (AL) | $${formatLvl(dnBreak)} altı kapanış → AŞAĞI (SAT)`;
  }

  const directionalEvidence: DirectionalEvidenceSummary = {
    dominantDirection,
    actionBias,
    netDirectionalEdge,
    confirmingScore,
    conflictingScore,
    evidenceQualityScore,
    confirmingItems,
    conflictingItems,
    neutralItems,
    guidanceHeadline,
    guidanceAction,
    conflictResolutionTrigger,
  };

  // nqSuite already computed above with HTF, Macro, Liquidity, and Scanner context
  const nxOmega = computeNxOmegaAssessment({
    symbol,
    timeframe,
    closedCandles: candles,
    isPreview,
    atrSeries: dynamicAtrSeries,
    regime,
    finalClass,
    action: simpleVerdict.action,
    unifiedScore,
    confidence,
    gates,
    tradePlan: finalPlan,
    zScore: nqSuite?.kernelFusion?.currentZ ?? null,
    nearestResistance: nearRes ?? null,
    nearestSupport: nearSup ?? null,
    btcCandles: closedBtcCandles,
    derivatives: deriv,
    onChain: ctx.onChain,
    macro: ctx.macro,
  });

  const baseAssessment: SignalAssessment = {
    symbol,
    timeframe,
    timestamp: arr.time[evalIdx] || Math.floor(Date.now() / 1000),
    price: liveMarkPrice,
    isPreview,
    regime,
    regimeModeNote,
    trendLabel,
    trendScore,
    supertrendSignal,
    utBotSignal,
    radarLabel,
    radarStatusText,
    radarChecklist,
    finalClass,
    unifiedScore,
    confidence,
    isCounterTrend,
    riskNote,
    htfAlignmentLabel: `4H ${dir4H} · 1D ${dir1D}`,
    htfAligned,
    reasons,
    gates,
    votes,
    voteSummary,
    tradePlan: finalPlan,
    markers,
    bub3,
    tdiPro,
    earlyPulse,
    smcZones,
    layerG: {
      status: layerGStatus,
      multiplier: layerGMultiplier,
      anomalyType: layerGAnomaly,
      scoreDelta: layerGScoreDelta,
      confidenceDelta: layerGConfDelta,
      whaleIndex: ctx.onChain?.whaleIndex,
      netflowBias: ctx.onChain?.whaleNetflowBias,
      netflowPct: ctx.onChain?.whaleNetflowPct,
      detail: layerGDetail,
    },
    orderBookWallNote: orderBookWallNote || undefined,
    imbalanceScore: deriv?.imbalanceScore,
    macroImpact: macroIntel || ctx.macro
      ? {
          regimeCode: macroIntel?.regimeCode || 'MIXED',
          regimeTitle: macroMult.regimeSummary,
          marketTone: macroIntel?.marketTone || 'NÖTR',
          macroScore: macroIntel?.macroScore ?? 50,
          multiplier: macroMult.multiplier,
          status: macroMult.status,
          scoreDelta: macroScoreDelta,
          confidenceDelta: macroConfDelta,
          note: macroIntel
            ? isBtcSymbol
              ? macroIntel.btcEffectNote
              : macroIntel.altcoinEffectNote
            : macroMult.detail,
        }
      : undefined,
    simpleVerdict,
    directionalEvidence,
    keyMetrics: {
      rsi: Number(rsiVal.toFixed(1)),
      connorsRsi: Number(crsiVal.toFixed(1)),
      inverseFisherRsi: Number(ifrVal.toFixed(2)),
      stochK: Number(sk.toFixed(1)),
      macdHistDir: macdHistVal > macdHistPrev ? 'UP' : macdHistVal < macdHistPrev ? 'DOWN' : 'FLAT',
      adx: Number(adxVal.toFixed(1)),
      atr: atrVal,
      dynamicAtr: dynamicAtrVal,
      atrPct: Number(atrPct.toFixed(2)),
      atrPercentile,
      parkinsonVolPct: Number((parkinson[evalIdx] || 0).toFixed(2)),
      connorsParkinsonScore: Number((connorsParkinsonRaw * 100).toFixed(0)),
      choppiness: Number(chopVal.toFixed(1)),
      er: Number(erVal.toFixed(2)),
      obvSlope: obvSlopeDir,
      cvdDelta: Number(cvdDeltaArr[evalIdx]?.toFixed(2) || 0),
      rvol: Number(rvolVal.toFixed(2)),
      absorptionSignal,
      rsVsBtc,
      volumeSpikeRatio: Number(volumeSpikeRatio.toFixed(2)),
      volumeSpikeTime,
      lorentzianScore: Number(lorentzian.toFixed(2)),
      pattern1D,
      pattern4H,
      patternCurrent,
      poc: vp.poc,
      vah: vp.vah,
      val: vp.val,
      supports: struct.supports,
      resistances: struct.resistances,
      entryQuality,
      tdiVbWidth: Number(tdiVbWidth.toFixed(2)),
      tdiVbQuality,
      rsiDivergence5P: div5PLatest
        ? {
            type: div5PLatest.type,
            direction: div5PLatest.direction,
            strength: div5PLatest.strength,
            barsAgo: div5PLatest.barsAgo,
            detail: `${div5PLatest.label} (RSI ${div5PLatest.prevOscValue}→${div5PLatest.oscValue})`,
          }
        : null,
    },
    nqSuite,
    nxOmega,
    structureForecast: autoFibGeo?.structureForecast,
    formations: autoFibGeo?.formations,
    subPanelConfluence,
    utNadarayaCombo,
    temporalTopIndicators: temporalTopIndicators.slice(0, 5),
    fibAlignmentSummary,
    ichimokuEarly: {
      direction: ichiEarlyDir,
      label: ichiEarlyLabel,
      strength: ichiEarlyStrength,
      reason: ichiEarlyReason,
      turns: ichiTurns.slice(-10),
    },
  };

  const effFlags = ctx.featureFlags ?? DEFAULT_FEATURE_FLAGS;
  const snapshotId = hashSignalInputs({
    symbol,
    timeframe,
    barTime: arr.time[evalIdx] || 0,
    close: evalClose,
    finalClass,
  });

  const chartReadout = buildChartReadout({
    symbol,
    timeframe,
    candles,
    atrValue: dynamicAtrVal || atrVal,
    regime,
    htfAligned,
    geometry: autoFibGeo,
    nqSuite,
    nxOmega,
    smcZones,
    pocPrice: vp.poc,
    supports: struct.supports,
    resistances: struct.resistances,
    stopLoss: finalPlan.stopLoss,
    snapshotId,
  });

  let adaptiveV3Out = baseAssessment.adaptiveV3;
  if (effFlags.adaptiveV3Enabled) {
    try {
      adaptiveV3Out = evaluateAdaptiveV3({
        symbol,
        timeframe,
        candles: rawCandles,
        candles1D: closedCandles1D,
        derivatives: deriv,
        onChain: ctx.onChain,
        macro: ctx.macro,
        geometry: autoFibGeo,
        htfDir4H: dir4H,
        htfDir1D: dir1D,
        rsVsBtc,
        wallVeto,
        layerGVeto: layerGStatus === 'VETO',
        riskPerTradePct: ctx.riskPerTradePct,
        featureFlags: effFlags,
        calibrationModel: ctx.calibrationModel,
        legacyBaseline: baseAssessment,
      });
    } catch {
      adaptiveV3Out = undefined;
    }
  }

  const commanderV3 = evaluateCommanderV3({
    symbol,
    timeframe,
    action: simpleVerdict.action,
    finalClass,
    confidence,
    regime,
    htfAligned,
    htfDir4H: dir4H,
    htfDir1D: dir1D,
    rvol: rvolVal,
    atr: dynamicAtrVal || atrVal,
    tradePlan: finalPlan,
    chartReadout,
    directionalEvidence,
    adaptiveV3: adaptiveV3Out,
    calibrationModel: ctx.calibrationModel,
    derivatives: deriv,
    macroStatus: macroMult.status,
    macroNote: macroMult.detail,
    layerGVeto: layerGStatus === 'VETO',
    scoreboard: ctx.scoreboard,
    shadowModeOverride: ctx.shadowModeOverride,
  });

  // Unbypassable INVARIANT_CORE enforcement
  let guardedFinalClass = baseAssessment.finalClass;
  let guardedAction = baseAssessment.simpleVerdict.action;
  let guardedPlan = baseAssessment.tradePlan;
  if (!commanderV3.invariantPassed && guardedAction !== 'BEKLE') {
    guardedAction = 'BEKLE';
    guardedFinalClass =
      commanderV3.statusLabel === 'İZLE (HTF / REJİM)' && baseAssessment.finalClass.includes('AL')
        ? 'ERKEN AL'
        : commanderV3.statusLabel === 'İZLE (HTF / REJİM)' && baseAssessment.finalClass.includes('SAT')
        ? 'ERKEN SAT'
        : 'NÖTR';
    guardedPlan = { ...baseAssessment.tradePlan, direction: 'BEKLE' };
  }

  return {
    ...baseAssessment,
    finalClass: guardedFinalClass,
    tradePlan: guardedPlan,
    simpleVerdict: {
      ...baseAssessment.simpleVerdict,
      action: guardedAction,
      badgeText: guardedAction === 'BEKLE' ? 'BEKLE' : `${guardedAction} %${baseAssessment.confidence}`,
      headline: `${symbol} · ${
        guardedAction === 'BEKLE' ? commanderV3.statusLabel : `${guardedAction} %${baseAssessment.confidence}`
      }`,
      safetyNote: commanderV3.disclaimer,
    },
    dataQuality: adaptiveV3Out?.dataQuality,
    adaptiveV3: adaptiveV3Out,
    dualComparison: adaptiveV3Out ? buildDualEngineComparison(baseAssessment, adaptiveV3Out) : undefined,
    chartReadout,
    commanderV3,
  };
}
