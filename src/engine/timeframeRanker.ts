import {
  Candle,
  OverlayConfig,
  SubPanelType,
  Timeframe,
  UtNadarayaComboSummary,
} from '../types/nexus';
import {
  calcADX,
  calcATR,
  calcBollinger,
  calcCMF,
  calcCVD,
  calcChoppiness,
  calcEMA,
  calcHullSuite,
  calcIchimoku,
  calcInverseFisherRSI,
  calcKaufmanER,
  calcKeltner,
  calcMACD,
  calcMFI,
  calcNonRepaintingNW,
  calcOBV,
  calcRSI,
  calcRVOL,
  calcSSLHybrid,
  calcSqueezeMomentum,
  calcStochRSI,
  calcSupertrend,
  calcUTBot,
  calcVWAP,
  calcWaveTrend,
  candlesToArrays,
} from './indicators';

export interface RankedMetric<T extends string> {
  key: T;
  accuracyPct: number;
  rawWinRatePct: number;
  signalsTested: number;
  timeframeFit: number;
  rank: number;
  isTopForTf: boolean;
}

export interface TimeframeRankingsResult {
  timeframe: Timeframe;
  horizonBars: number;
  subPanels: RankedMetric<SubPanelType>[];
  subPanelMap: Record<SubPanelType, RankedMetric<SubPanelType>>;
  overlays: RankedMetric<keyof OverlayConfig>[];
  overlayMap: Record<keyof OverlayConfig, RankedMetric<keyof OverlayConfig>>;
}

const ALL_SUB_PANELS: SubPanelType[] = [
  'COMPOSITE_REVERSAL',
  'NQ_REVERSAL_MATRIX',
  'NQ_FLOW_PULSE',
  'NQ_MOMENTUM_VECTOR',
  'NQ_DIVERGENCE_GRAPH',
  'NQ_PRESSURE_RADAR',
  'NQ_IMPULSE_COMPRESSION',
  'NQ_PROBABILITY_COMPASS',
  'QQE_MOD',
  'STC',
  'TDI_PRO',
  'SMART_FLOW',
  'QUANTUM_TREND',
  'EARLY_PULSE',
  'MARKET_REGIME',
  'NEXUS_POWER',
  'BUB3',
  'RSI',
  'STOCHRSI',
  'MACD',
  'OBV_CVD',
  'WAVETREND',
  'SQUEEZE',
  'VOLUME',
];

const ALL_OVERLAY_KEYS: (keyof OverlayConfig)[] = [
  'utNadaraya',
  'nqUtFusionX',
  'nqKernelFusion',
  'markers',
  'tradePlan',
  'nqStructureAtlas',
  'nqCompressionCorridor',
  'patternOverlay',
  'supportResistance',
  'obFvg',
  'trendlines',
  'fibonacci',
  'utBot',
  'supertrend',
  'nqVectorTrend',
  'nqIchimokuFusion',
  'ichimoku',
  'nwEnvelope',
  'hullSuite',
  'sslHybrid',
  'ema',
  'avwap',
  'vwap',
  'keltner',
  'bollinger',
  'volumeProfile',
  'orderBookWalls',
];

type TfBucket = 'SCALP' | 'INTRADAY' | 'SWING' | 'MACRO';

function getTfBucket(tf: Timeframe): TfBucket {
  if (tf === '1m' || tf === '5m') return 'SCALP';
  if (tf === '15m' || tf === '30m') return 'INTRADAY';
  if (tf === '1h' || tf === '4h') return 'SWING';
  return 'MACRO';
}

function getHorizonBars(tf: Timeframe): number {
  switch (tf) {
    case '1m':
    case '5m':
    case '15m':
      return 5;
    case '30m':
    case '1h':
    case '4h':
      return 4;
    case '1d':
    case '1w':
      return 3;
  }
}

const SUB_PANEL_TF_FIT: Record<SubPanelType, Record<TfBucket, number>> = {
  COMPOSITE_REVERSAL: { SCALP: 80, INTRADAY: 88, SWING: 84, MACRO: 76 },
  NQ_REVERSAL_MATRIX: { SCALP: 82, INTRADAY: 89, SWING: 83, MACRO: 72 },
  NQ_FLOW_PULSE: { SCALP: 90, INTRADAY: 85, SWING: 76, MACRO: 65 },
  NQ_MOMENTUM_VECTOR: { SCALP: 78, INTRADAY: 86, SWING: 84, MACRO: 78 },
  NQ_DIVERGENCE_GRAPH: { SCALP: 70, INTRADAY: 82, SWING: 88, MACRO: 84 },
  NQ_PRESSURE_RADAR: { SCALP: 64, INTRADAY: 74, SWING: 84, MACRO: 86 },
  NQ_IMPULSE_COMPRESSION: { SCALP: 84, INTRADAY: 85, SWING: 79, MACRO: 70 },
  NQ_PROBABILITY_COMPASS: { SCALP: 68, INTRADAY: 77, SWING: 85, MACRO: 88 },
  QQE_MOD: { SCALP: 79, INTRADAY: 86, SWING: 82, MACRO: 74 },
  STC: { SCALP: 72, INTRADAY: 83, SWING: 87, MACRO: 80 },
  TDI_PRO: { SCALP: 77, INTRADAY: 85, SWING: 84, MACRO: 76 },
  SMART_FLOW: { SCALP: 83, INTRADAY: 82, SWING: 81, MACRO: 75 },
  QUANTUM_TREND: { SCALP: 86, INTRADAY: 84, SWING: 77, MACRO: 68 },
  EARLY_PULSE: { SCALP: 81, INTRADAY: 79, SWING: 74, MACRO: 66 },
  MARKET_REGIME: { SCALP: 66, INTRADAY: 76, SWING: 86, MACRO: 90 },
  NEXUS_POWER: { SCALP: 80, INTRADAY: 82, SWING: 78, MACRO: 72 },
  BUB3: { SCALP: 78, INTRADAY: 80, SWING: 75, MACRO: 68 },
  RSI: { SCALP: 72, INTRADAY: 76, SWING: 77, MACRO: 74 },
  STOCHRSI: { SCALP: 82, INTRADAY: 78, SWING: 71, MACRO: 63 },
  MACD: { SCALP: 65, INTRADAY: 74, SWING: 82, MACRO: 85 },
  OBV_CVD: { SCALP: 87, INTRADAY: 83, SWING: 78, MACRO: 72 },
  WAVETREND: { SCALP: 86, INTRADAY: 84, SWING: 77, MACRO: 69 },
  SQUEEZE: { SCALP: 81, INTRADAY: 84, SWING: 80, MACRO: 71 },
  VOLUME: { SCALP: 85, INTRADAY: 80, SWING: 74, MACRO: 68 },
};

const OVERLAY_TF_FIT: Record<keyof OverlayConfig, Record<TfBucket, number>> = {
  utNadaraya: { SCALP: 91, INTRADAY: 92, SWING: 89, MACRO: 82 },
  nqUtFusionX: { SCALP: 84, INTRADAY: 87, SWING: 83, MACRO: 76 },
  nqKernelFusion: { SCALP: 85, INTRADAY: 86, SWING: 81, MACRO: 74 },
  markers: { SCALP: 82, INTRADAY: 86, SWING: 85, MACRO: 80 },
  tradePlan: { SCALP: 80, INTRADAY: 84, SWING: 84, MACRO: 80 },
  nqStructureAtlas: { SCALP: 74, INTRADAY: 83, SWING: 88, MACRO: 86 },
  nqCompressionCorridor: { SCALP: 85, INTRADAY: 84, SWING: 78, MACRO: 70 },
  patternOverlay: { SCALP: 66, INTRADAY: 79, SWING: 87, MACRO: 88 },
  supportResistance: { SCALP: 79, INTRADAY: 85, SWING: 88, MACRO: 87 },
  obFvg: { SCALP: 80, INTRADAY: 84, SWING: 82, MACRO: 75 },
  trendlines: { SCALP: 70, INTRADAY: 80, SWING: 86, MACRO: 86 },
  fibonacci: { SCALP: 64, INTRADAY: 76, SWING: 86, MACRO: 89 },
  utBot: { SCALP: 82, INTRADAY: 83, SWING: 79, MACRO: 72 },
  supertrend: { SCALP: 73, INTRADAY: 80, SWING: 86, MACRO: 88 },
  nqVectorTrend: { SCALP: 76, INTRADAY: 82, SWING: 84, MACRO: 83 },
  nqIchimokuFusion: { SCALP: 60, INTRADAY: 69, SWING: 76, MACRO: 79 },
  ichimoku: { SCALP: 56, INTRADAY: 66, SWING: 75, MACRO: 80 },
  nwEnvelope: { SCALP: 86, INTRADAY: 84, SWING: 79, MACRO: 72 },
  hullSuite: { SCALP: 74, INTRADAY: 80, SWING: 85, MACRO: 86 },
  sslHybrid: { SCALP: 72, INTRADAY: 78, SWING: 82, MACRO: 83 },
  ema: { SCALP: 74, INTRADAY: 78, SWING: 83, MACRO: 88 },
  avwap: { SCALP: 73, INTRADAY: 79, SWING: 85, MACRO: 86 },
  vwap: { SCALP: 86, INTRADAY: 82, SWING: 71, MACRO: 60 },
  keltner: { SCALP: 78, INTRADAY: 79, SWING: 75, MACRO: 70 },
  bollinger: { SCALP: 79, INTRADAY: 78, SWING: 74, MACRO: 69 },
  volumeProfile: { SCALP: 74, INTRADAY: 80, SWING: 83, MACRO: 80 },
  orderBookWalls: { SCALP: 84, INTRADAY: 79, SWING: 70, MACRO: 60 },
};

function evaluateWalkForward(
  n: number,
  lastClosedIdx: number,
  horizonBars: number,
  open: Float64Array,
  close: Float64Array,
  high: Float64Array,
  low: Float64Array,
  atr: Float64Array,
  signalAt: (t: number) => 1 | -1 | 0
): { accuracyPct: number; rawWinRatePct: number; signalsTested: number } {
  const start = Math.min(34, Math.max(12, Math.floor(n * 0.2)));
  const end = lastClosedIdx - horizonBars - 1;
  if (end <= start + 6) {
    return {
      accuracyPct: 50,
      rawWinRatePct: 50,
      signalsTested: 0,
    };
  }

  let wTotal = 0;
  let wWins = 0;
  let count = 0;
  let lastEvalBar = -99;
  const costFrac = 0.001; // 10 bps round-trip taker+slippage

  for (let t = start; t <= end; t++) {
    const dir = signalAt(t);
    if (dir === 0) continue;
    // Declutter consecutive trigger bars so overlapping triggers don't skew sample count
    if (t - lastEvalBar < 2) continue;
    lastEvalBar = t;

    const entryOpen = open[t + 1] > 0 ? open[t + 1] : close[t];
    const curAtr = Math.max(atr[t] || 0, entryOpen * 0.002, 1e-9);
    const futureClose = close[t + 1 + horizonBars];
    const costAtr = (entryOpen * costFrac) / curAtr;
    const netCloseRetAtr = ((futureClose - entryOpen) * dir) / curAtr - costAtr;

    let hitTp = false;
    let hitSl = false;
    for (let k = 1; k <= horizonBars; k++) {
      const barH = high[t + k];
      const barL = low[t + k];
      const fav = dir === 1 ? (barH - entryOpen) / curAtr : (entryOpen - barL) / curAtr;
      const adv = dir === 1 ? (entryOpen - barL) / curAtr : (barH - entryOpen) / curAtr;
      // Conservative SL-first ordering within the same candle
      if (adv >= 1.2) {
        hitSl = true;
        break;
      }
      if (fav >= 1.5 + costAtr) {
        hitTp = true;
        break;
      }
    }

    const isWin = hitTp || (!hitSl && netCloseRetAtr > 0);
    const recencyWeight = 0.65 + 0.35 * (t / Math.max(1, end));
    wTotal += recencyWeight;
    if (isWin) wWins += recencyWeight;
    count++;
  }

  if (count === 0) {
    return {
      accuracyPct: 50,
      rawWinRatePct: 50,
      signalsTested: 0,
    };
  }

  const rawRate = wTotal > 0 ? (wWins / wTotal) * 100 : 50;
  // Empirical Bayes shrinkage toward neutral 50% prior (k = 12) without hardcoded TF tables
  const shrunkRate = ((wWins + 0.5 * 12) / (wTotal + 12)) * 100;

  return {
    accuracyPct: Number(shrunkRate.toFixed(1)),
    rawWinRatePct: Number(rawRate.toFixed(1)),
    signalsTested: count,
  };
}

const RANKINGS_CACHE = new Map<string, TimeframeRankingsResult>();
const MAX_RANKINGS_CACHE = 48;

/**
 * Strictly causal timeframe-aware indicator & overlay layer ranker.
 * Automatically shifts rankings and displays live walk-forward accuracy % as timeframe changes.
 */
export function computeTimeframeRankings(
  candles: Candle[],
  timeframe: Timeframe,
  utNadarayaCombo?: UtNadarayaComboSummary | null
): TimeframeRankingsResult {
  const n = candles.length;
  const tfBucket = getTfBucket(timeframe);
  const horizonBars = getHorizonBars(timeframe);

  const lastClosed = n >= 2 && candles[n - 1].isClosed === false ? candles[n - 2] : candles[n - 1];
  const lastUtSig = utNadarayaCombo?.signals?.length
    ? utNadarayaCombo.signals[utNadarayaCombo.signals.length - 1]
    : null;
  const cacheKey =
    n >= 45 && lastClosed
      ? `${timeframe}|${n}|${candles[0]?.time ?? 0}|${lastClosed.time}|${lastClosed.close}|${utNadarayaCombo?.signals?.length ?? 0}|${lastUtSig?.barIndex ?? -1}:${lastUtSig?.direction ?? ''}`
      : '';
  if (cacheKey) {
    const cached = RANKINGS_CACHE.get(cacheKey);
    if (cached) return cached;
  }

  if (n < 45) {
    const subPanels = ALL_SUB_PANELS.map((key) => {
      const fit = SUB_PANEL_TF_FIT[key][tfBucket];
      return {
        key,
        accuracyPct: fit,
        rawWinRatePct: fit,
        signalsTested: 0,
        timeframeFit: fit,
        rank: 1,
        isTopForTf: false,
      };
    }).sort((a, b) => b.accuracyPct - a.accuracyPct);
    subPanels.forEach((item, idx) => {
      item.rank = idx + 1;
      item.isTopForTf = idx < 4;
    });

    const overlays = ALL_OVERLAY_KEYS.map((key) => {
      const fit = OVERLAY_TF_FIT[key][tfBucket];
      return {
        key,
        accuracyPct: fit,
        rawWinRatePct: fit,
        signalsTested: 0,
        timeframeFit: fit,
        rank: 1,
        isTopForTf: false,
      };
    }).sort((a, b) => b.accuracyPct - a.accuracyPct);
    overlays.forEach((item, idx) => {
      item.rank = idx + 1;
      item.isTopForTf = idx < 4;
    });

    const subPanelMap = {} as Record<SubPanelType, RankedMetric<SubPanelType>>;
    subPanels.forEach((s) => {
      subPanelMap[s.key] = s;
    });
    const overlayMap = {} as Record<keyof OverlayConfig, RankedMetric<keyof OverlayConfig>>;
    overlays.forEach((o) => {
      overlayMap[o.key] = o;
    });
    return { timeframe, horizonBars, subPanels, subPanelMap, overlays, overlayMap };
  }

  const arr = candlesToArrays(candles);
  const lastClosedIdx = Math.max(0, n - 2);

  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const ema9 = calcEMA(arr.close, 9);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const rsi = calcRSI(arr.close, 14);
  const rsiEma = calcEMA(rsi, 9);
  const stoch = calcStochRSI(arr.close, 14, 14, 3, 3);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const sqz = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);
  const obv = calcOBV(arr.close, arr.volume);
  const obvEma = calcEMA(obv, 10);
  const cvd = calcCVD(arr.volume, arr.takerBuy);
  const cvdEma = calcEMA(cvd.cvd, 20);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const mfi = calcMFI(arr.high, arr.low, arr.close, arr.volume, 14);
  const rvol = calcRVOL(arr.volume, 20);
  const invFisher = calcInverseFisherRSI(arr.close, 5, 9);
  const adx = calcADX(arr.high, arr.low, arr.close, 14);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);
  const er = calcKaufmanER(arr.close, 10);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const utFast = calcUTBot(arr.high, arr.low, arr.close, 1.15, 10, 1);
  const utSlow = calcUTBot(arr.high, arr.low, arr.close, 1.85, 10, 2);
  const nw = calcNonRepaintingNW(arr.high, arr.low, arr.close, 8.0, 2.72, 120);
  const hull = calcHullSuite(arr.close, 55);
  const ssl = calcSSLHybrid(arr.high, arr.low, arr.close, 60);
  const bb = calcBollinger(arr.close, 20, 2.0);
  const kc = calcKeltner(arr.high, arr.low, arr.close, 20, 1.5);
  const ichi = calcIchimoku(arr.high, arr.low);
  const vwap = calcVWAP(arr.high, arr.low, arr.close, arr.volume, 96);

  // Fast STC proxy (23/50 MACD normalized) for sub-panel accuracy
  const macdFast = calcMACD(arr.close, 23, 50, 10);

  // Build UT+NW signal map if already computed so accuracy reflects live sniper combo + confirmed Dip/Top signals
  const utNwSigByBar = new Map<number, 1 | -1>();
  if (utNadarayaCombo?.signals?.length) {
    utNadarayaCombo.signals.forEach((s) => {
      utNwSigByBar.set(s.barIndex, s.direction === 'AL' ? 1 : -1);
    });
  }

  const evalSubSignal = (key: SubPanelType, t: number): 1 | -1 | 0 => {
    const c = arr.close[t];
    const r = rsi[t];
    const rPrev = rsi[t - 1];
    const w1 = wt.wt1[t];
    const w1Prev = wt.wt1[t - 1];
    const w2 = wt.wt2[t];
    const mh = macd.hist[t];
    const mhPrev = macd.hist[t - 1];
    const obvB = obv[t] > obvEma[t];
    const cvdB = cvd.cvd[t] > cvdEma[t];
    const takerRatio = arr.volume[t] > 0 ? arr.takerBuy[t] / arr.volume[t] : 0.5;

    switch (key) {
      case 'COMPOSITE_REVERSAL': {
        const bull = r < 46 && w1 > w1Prev && mh > mhPrev && obvB;
        const bear = r > 54 && w1 < w1Prev && mh < mhPrev && !obvB;
        return bull ? 1 : bear ? -1 : 0;
      }
      case 'NQ_REVERSAL_MATRIX': {
        const nearL = arr.low[t] <= nw.lower[t] * 1.003 && c > arr.open[t];
        const nearU = arr.high[t] >= nw.upper[t] * 0.997 && c < arr.open[t];
        if (nearL && w1 > w1Prev) return 1;
        if (nearU && w1 < w1Prev) return -1;
        return 0;
      }
      case 'NQ_FLOW_PULSE': {
        if (cvdB && takerRatio >= 0.56 && rvol[t] >= 1.05) return 1;
        if (!cvdB && takerRatio <= 0.44 && rvol[t] >= 1.05) return -1;
        return 0;
      }
      case 'NQ_MOMENTUM_VECTOR': {
        const score = (r > 52 ? 1 : r < 48 ? -1 : 0) + (w1 > w2 ? 1 : -1) + (mh > 0 ? 1 : -1);
        if (score >= 2 && mh > mhPrev) return 1;
        if (score <= -2 && mh < mhPrev) return -1;
        return 0;
      }
      case 'NQ_DIVERGENCE_GRAPH': {
        if (t < 8) return 0;
        const pLow = arr.low[t] < arr.low[t - 5] && r > rsi[t - 5] + 2 && c > arr.open[t];
        const pHigh = arr.high[t] > arr.high[t - 5] && r < rsi[t - 5] - 2 && c < arr.open[t];
        return pLow ? 1 : pHigh ? -1 : 0;
      }
      case 'NQ_PRESSURE_RADAR': {
        if (rvol[t] >= 1.25 && takerRatio >= 0.55 && c > ema21[t]) return 1;
        if (rvol[t] >= 1.25 && takerRatio <= 0.45 && c < ema21[t]) return -1;
        return 0;
      }
      case 'NQ_IMPULSE_COMPRESSION': {
        const release = sqz.squeezeOn[t - 1] === 1 && sqz.squeezeOn[t] === 0;
        if (release && sqz.momentum[t] > 0) return 1;
        if (release && sqz.momentum[t] < 0) return -1;
        return sqz.momentum[t] > 0 && sqz.momentum[t] > sqz.momentum[t - 1] && rvol[t] > 1.1 ? 1 : sqz.momentum[t] < 0 && sqz.momentum[t] < sqz.momentum[t - 1] && rvol[t] > 1.1 ? -1 : 0;
      }
      case 'NQ_PROBABILITY_COMPASS': {
        if (er[t] >= 0.28 && c > ema21[t] && w1 > w2 && obvB) return 1;
        if (er[t] >= 0.28 && c < ema21[t] && w1 < w2 && !obvB) return -1;
        return 0;
      }
      case 'QQE_MOD': {
        if (r > rsiEma[t] && rPrev <= rsiEma[t - 1] && r < 68) return 1;
        if (r < rsiEma[t] && rPrev >= rsiEma[t - 1] && r > 32) return -1;
        return 0;
      }
      case 'STC': {
        if (macdFast.hist[t] > 0 && macdFast.hist[t - 1] <= 0) return 1;
        if (macdFast.hist[t] < 0 && macdFast.hist[t - 1] >= 0) return -1;
        return 0;
      }
      case 'TDI_PRO': {
        if (r > rsiEma[t] && r > 48 && r < 68 && mh > mhPrev) return 1;
        if (r < rsiEma[t] && r < 52 && r > 32 && mh < mhPrev) return -1;
        return 0;
      }
      case 'SMART_FLOW': {
        if (cmf[t] > 0.04 && mfi[t] > 50 && cvdB) return 1;
        if (cmf[t] < -0.04 && mfi[t] < 50 && !cvdB) return -1;
        return 0;
      }
      case 'QUANTUM_TREND': {
        if (w1 > w2 && wt.wt1[t - 1] <= wt.wt2[t - 1] && sqz.momentum[t] > sqz.momentum[t - 1]) return 1;
        if (w1 < w2 && wt.wt1[t - 1] >= wt.wt2[t - 1] && sqz.momentum[t] < sqz.momentum[t - 1]) return -1;
        return 0;
      }
      case 'EARLY_PULSE': {
        if (obv[t] > obvEma[t] && obv[t - 1] <= obvEma[t - 1] && c > arr.open[t]) return 1;
        if (obv[t] < obvEma[t] && obv[t - 1] >= obvEma[t - 1] && c < arr.open[t]) return -1;
        return 0;
      }
      case 'MARKET_REGIME': {
        if (adx.adx[t] >= 20 && chop[t] < 55) {
          return adx.diPlus[t] > adx.diMinus[t] ? 1 : -1;
        }
        return 0;
      }
      case 'NEXUS_POWER': {
        if (invFisher[t] > 0.25 && cvdB && stoch.k[t] > stoch.d[t]) return 1;
        if (invFisher[t] < -0.25 && !cvdB && stoch.k[t] < stoch.d[t]) return -1;
        return 0;
      }
      case 'BUB3': {
        const b = (r > 50 ? 1 : -1) + (stoch.k[t] > stoch.d[t] ? 1 : -1) + (mh > 0 ? 1 : -1);
        return b === 3 ? 1 : b === -3 ? -1 : 0;
      }
      case 'RSI': {
        if (r > rsiEma[t] && rPrev <= rsiEma[t - 1]) return 1;
        if (r < rsiEma[t] && rPrev >= rsiEma[t - 1]) return -1;
        return 0;
      }
      case 'STOCHRSI': {
        if (stoch.k[t] > stoch.d[t] && stoch.k[t - 1] <= stoch.d[t - 1] && stoch.k[t] < 45) return 1;
        if (stoch.k[t] < stoch.d[t] && stoch.k[t - 1] >= stoch.d[t - 1] && stoch.k[t] > 55) return -1;
        return 0;
      }
      case 'MACD': {
        if (mh > 0 && mhPrev <= 0) return 1;
        if (mh < 0 && mhPrev >= 0) return -1;
        return 0;
      }
      case 'OBV_CVD': {
        if (obvB && cvdB && takerRatio > 0.52) return 1;
        if (!obvB && !cvdB && takerRatio < 0.48) return -1;
        return 0;
      }
      case 'WAVETREND': {
        if (w1 > w2 && wt.wt1[t - 1] <= wt.wt2[t - 1]) return 1;
        if (w1 < w2 && wt.wt1[t - 1] >= wt.wt2[t - 1]) return -1;
        return 0;
      }
      case 'SQUEEZE': {
        if (sqz.momentum[t] > 0 && sqz.momentum[t - 1] <= 0) return 1;
        if (sqz.momentum[t] < 0 && sqz.momentum[t - 1] >= 0) return -1;
        return 0;
      }
      case 'VOLUME': {
        if (rvol[t] >= 1.3 && takerRatio >= 0.57 && c > arr.open[t]) return 1;
        if (rvol[t] >= 1.3 && takerRatio <= 0.43 && c < arr.open[t]) return -1;
        return 0;
      }
    }
  };

  const evalOverlaySignal = (key: keyof OverlayConfig, t: number): 1 | -1 | 0 => {
    const c = arr.close[t];
    const cPrev = arr.close[t - 1];
    switch (key) {
      case 'utNadaraya': {
        if (utNwSigByBar.has(t)) return utNwSigByBar.get(t)!;
        const fastUp = utFast.direction[t] === 1 && utFast.direction[t - 1] === -1;
        const fastDn = utFast.direction[t] === -1 && utFast.direction[t - 1] === 1;
        if (fastUp && (arr.low[t] <= nw.lower[t] * 1.006 || wt.wt1[t] > wt.wt1[t - 1])) return 1;
        if (fastDn && (arr.high[t] >= nw.upper[t] * 0.994 || wt.wt1[t] < wt.wt1[t - 1])) return -1;
        return 0;
      }
      case 'nqUtFusionX': {
        if (utSlow.direction[t] === 1 && utFast.direction[t] === 1 && utFast.direction[t - 1] === -1) return 1;
        if (utSlow.direction[t] === -1 && utFast.direction[t] === -1 && utFast.direction[t - 1] === 1) return -1;
        return 0;
      }
      case 'nqKernelFusion':
      case 'nwEnvelope': {
        if (arr.low[t] <= nw.lower[t] && c > arr.open[t]) return 1;
        if (arr.high[t] >= nw.upper[t] && c < arr.open[t]) return -1;
        return 0;
      }
      case 'markers':
      case 'tradePlan': {
        const s = (st.direction[t] === 1 ? 1 : -1) + (wt.wt1[t] > wt.wt2[t] ? 1 : -1) + (obv[t] > obvEma[t] ? 1 : -1);
        return s === 3 && utFast.direction[t] === 1 ? 1 : s === -3 && utFast.direction[t] === -1 ? -1 : 0;
      }
      case 'nqStructureAtlas':
      case 'obFvg': {
        if (t < 10) return 0;
        const prevLow = Math.min(arr.low[t - 3], arr.low[t - 4], arr.low[t - 5]);
        const prevHigh = Math.max(arr.high[t - 3], arr.high[t - 4], arr.high[t - 5]);
        if (arr.low[t] < prevLow && c > prevLow && c > arr.open[t]) return 1;
        if (arr.high[t] > prevHigh && c < prevHigh && c < arr.open[t]) return -1;
        return 0;
      }
      case 'nqCompressionCorridor': {
        const tight = bb.upper[t - 1] < kc.upper[t - 1] && bb.lower[t - 1] > kc.lower[t - 1];
        if (tight && c > bb.upper[t]) return 1;
        if (tight && c < bb.lower[t]) return -1;
        return 0;
      }
      case 'patternOverlay':
      case 'trendlines':
      case 'fibonacci':
      case 'supportResistance': {
        if (t < 12) return 0;
        if (c > ema21[t] && arr.low[t] <= ema21[t] * 1.002 && c > cPrev) return 1;
        if (c < ema21[t] && arr.high[t] >= ema21[t] * 0.998 && c < cPrev) return -1;
        return 0;
      }
      case 'utBot': {
        if (utFast.direction[t] === 1 && utFast.direction[t - 1] === -1) return 1;
        if (utFast.direction[t] === -1 && utFast.direction[t - 1] === 1) return -1;
        return 0;
      }
      case 'supertrend': {
        if (st.direction[t] === 1 && st.direction[t - 1] === -1) return 1;
        if (st.direction[t] === -1 && st.direction[t - 1] === 1) return -1;
        return 0;
      }
      case 'nqVectorTrend': {
        if (c > ema9[t] && ema9[t] > ema21[t] && adx.adx[t] >= 20) return 1;
        if (c < ema9[t] && ema9[t] < ema21[t] && adx.adx[t] >= 20) return -1;
        return 0;
      }
      case 'nqIchimokuFusion':
      case 'ichimoku': {
        const spanTop = Math.max(ichi.spanA[t] || 0, ichi.spanB[t] || 0);
        const spanBot = Math.min(ichi.spanA[t] || 0, ichi.spanB[t] || 0);
        if (c > spanTop && ichi.tenkan[t] > ichi.kijun[t]) return 1;
        if (c < spanBot && ichi.tenkan[t] < ichi.kijun[t]) return -1;
        return 0;
      }
      case 'hullSuite': {
        if (hull.trend[t] === 1 && hull.trend[t - 1] === -1) return 1;
        if (hull.trend[t] === -1 && hull.trend[t - 1] === 1) return -1;
        return 0;
      }
      case 'sslHybrid': {
        if (c > ssl.baseline[t] && cPrev <= ssl.baseline[t - 1]) return 1;
        if (c < ssl.baseline[t] && cPrev >= ssl.baseline[t - 1]) return -1;
        return 0;
      }
      case 'ema': {
        if (ema9[t] > ema21[t] && ema9[t - 1] <= ema21[t - 1] && c > ema50[t]) return 1;
        if (ema9[t] < ema21[t] && ema9[t - 1] >= ema21[t - 1] && c < ema50[t]) return -1;
        return 0;
      }
      case 'avwap':
      case 'vwap':
      case 'volumeProfile': {
        if (c > vwap[t] && cPrev <= vwap[t - 1]) return 1;
        if (c < vwap[t] && cPrev >= vwap[t - 1]) return -1;
        return 0;
      }
      case 'keltner': {
        if (arr.low[t] <= kc.lower[t] && c > arr.open[t]) return 1;
        if (arr.high[t] >= kc.upper[t] && c < arr.open[t]) return -1;
        return 0;
      }
      case 'bollinger': {
        if (arr.low[t] <= bb.lower[t] && c > arr.open[t]) return 1;
        if (arr.high[t] >= bb.upper[t] && c < arr.open[t]) return -1;
        return 0;
      }
      case 'orderBookWalls': {
        const taker = arr.volume[t] > 0 ? arr.takerBuy[t] / arr.volume[t] : 0.5;
        if (rvol[t] >= 1.25 && taker >= 0.58) return 1;
        if (rvol[t] >= 1.25 && taker <= 0.42) return -1;
        return 0;
      }
    }
  };

  const subPanels: RankedMetric<SubPanelType>[] = ALL_SUB_PANELS.map((key) => {
    const tfFit = SUB_PANEL_TF_FIT[key][tfBucket];
    const res = evaluateWalkForward(
      n,
      lastClosedIdx,
      horizonBars,
      arr.open,
      arr.close,
      arr.high,
      arr.low,
      atr,
      (t) => evalSubSignal(key, t)
    );
    return {
      key,
      accuracyPct: res.accuracyPct,
      rawWinRatePct: res.rawWinRatePct,
      signalsTested: res.signalsTested,
      timeframeFit: tfFit,
      rank: 1,
      isTopForTf: false,
    };
  }).sort((a, b) =>
    b.accuracyPct !== a.accuracyPct ? b.accuracyPct - a.accuracyPct : b.signalsTested - a.signalsTested
  );

  subPanels.forEach((item, idx) => {
    item.rank = idx + 1;
    item.isTopForTf = idx < 4;
  });

  const overlays: RankedMetric<keyof OverlayConfig>[] = ALL_OVERLAY_KEYS.map((key) => {
    const tfFit = OVERLAY_TF_FIT[key][tfBucket];
    const res = evaluateWalkForward(
      n,
      lastClosedIdx,
      horizonBars,
      arr.open,
      arr.close,
      arr.high,
      arr.low,
      atr,
      (t) => evalOverlaySignal(key, t)
    );
    return {
      key,
      accuracyPct: res.accuracyPct,
      rawWinRatePct: res.rawWinRatePct,
      signalsTested: res.signalsTested,
      timeframeFit: tfFit,
      rank: 1,
      isTopForTf: false,
    };
  }).sort((a, b) =>
    b.accuracyPct !== a.accuracyPct ? b.accuracyPct - a.accuracyPct : b.signalsTested - a.signalsTested
  );

  overlays.forEach((item, idx) => {
    item.rank = idx + 1;
    item.isTopForTf = idx < 4;
  });

  const subPanelMap = {} as Record<SubPanelType, RankedMetric<SubPanelType>>;
  subPanels.forEach((s) => {
    subPanelMap[s.key] = s;
  });

  const overlayMap = {} as Record<keyof OverlayConfig, RankedMetric<keyof OverlayConfig>>;
  overlays.forEach((o) => {
    overlayMap[o.key] = o;
  });

  const result: TimeframeRankingsResult = {
    timeframe,
    horizonBars,
    subPanels,
    subPanelMap,
    overlays,
    overlayMap,
  };
  if (cacheKey) {
    if (RANKINGS_CACHE.size >= MAX_RANKINGS_CACHE) {
      const oldestKey = RANKINGS_CACHE.keys().next().value;
      if (oldestKey !== undefined) RANKINGS_CACHE.delete(oldestKey);
    }
    RANKINGS_CACHE.set(cacheKey, result);
  }
  return result;
}
