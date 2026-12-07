import {
  Bub3Summary,
  Candle,
  EarlyPulseSummary,
  IndicatorParams,
  LayerWeights,
  TdiProSummary,
} from '../types/nexus';
import { computeBub3 } from './bub3';
import {
  ConfirmedDivergenceEvent,
  DivergenceEngine,
  DivergenceEngineResult,
} from './divergenceEngine';
import { computeDynamicAtrSeries, computeEarlyPulse } from './earlyPulse';
import { evaluateBigVolumeGate } from './volumeImpulseGuard';
import {
  SeriesArrays,
  calcADX,
  calcATR,
  calcCVD,
  calcCMF,
  calcChoppiness,
  calcConnorsRSI,
  calcEMA,
  calcMACD,
  calcNonRepaintingNW,
  calcOBV,
  calcParkinsonVolatility,
  calcRSI,
  calcRVOL,
  calcSqueezeMomentum,
  calcSupertrend,
  calcUTBot,
  calcWaveTrend,
  candlesToArrays,
} from './indicators';
import { computeTdiPro } from './tdiPro';
import {
  CompositeReversalSummary,
  QQEModSummary,
  SchaffTrendCycleSummary,
  SmartFlowSummary,
  computeCompositeReversalOscillator,
  computeQQEMod,
  computeSchaffTrendCycle,
  computeSmartFlowOscillator,
} from './quantumOscillators';

export const CALIBRATED_TRADE_PROFILE = {
  defaultSlMult: 2.0,
  tp1R: 0.62,
  tp2R: 1.65,
  tp1CloseFrac: 0.45,
  trailArmR: 0.95,
  trailLockR: 0.42,
  maxHoldBars: 48,
};

export interface CalibratedBarSignal {
  index: number;
  time: number;
  direction: 'AL' | 'SAT';
  confidence: number;
  dynamicAtr: number;
  reasons: string[];
  triggers: string[];
}

export interface CalibratedPrecomputedSeries {
  arr: SeriesArrays;
  ema21: Float64Array;
  ema50: Float64Array;
  ema200: Float64Array;
  st: ReturnType<typeof calcSupertrend>;
  ut: ReturnType<typeof calcUTBot>;
  adx: ReturnType<typeof calcADX>;
  chop: Float64Array;
  atr: Float64Array;
  dynamicAtr: Float64Array;
  rsi: Float64Array;
  crsi: Float64Array;
  macd: ReturnType<typeof calcMACD>;
  obv: Float64Array;
  obvEma: Float64Array;
  cmf: Float64Array;
  cvd: Float64Array;
  rvol: Float64Array;
  wt: ReturnType<typeof calcWaveTrend>;
  sqz: ReturnType<typeof calcSqueezeMomentum>;
  nw: ReturnType<typeof calcNonRepaintingNW>;
  bub3: Bub3Summary;
  tdiPro: TdiProSummary;
  earlyPulse: EarlyPulseSummary;
  divEngineRes: DivergenceEngineResult;
  compositeReversal: CompositeReversalSummary;
  qqeMod: QQEModSummary;
  stcSummary: SchaffTrendCycleSummary;
  smartFlow: SmartFlowSummary;
}

export interface CalibratedConfluenceOutput {
  series: CalibratedPrecomputedSeries;
  signals: (CalibratedBarSignal | null)[];
  latestClosedSignal: CalibratedBarSignal | null;
}

export function computeCalibratedConfluence(
  candles: Candle[],
  weights: LayerWeights,
  params: IndicatorParams,
  confidenceThreshold: number,
  macroBiasNorm = 0,
  precomputed?: Partial<CalibratedPrecomputedSeries>
): CalibratedConfluenceOutput {
  const n = candles.length;
  const arr = precomputed?.arr || candlesToArrays(candles);
  const ema21 = precomputed?.ema21 || calcEMA(arr.close, 21);
  const ema50 = precomputed?.ema50 || calcEMA(arr.close, 50);
  const ema200 = precomputed?.ema200 || calcEMA(arr.close, 200);
  const st = precomputed?.st || calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const ut = precomputed?.ut || calcUTBot(arr.high, arr.low, arr.close, 1.8, 10, 3);
  const adx = precomputed?.adx || calcADX(arr.high, arr.low, arr.close, 14);
  const chop = precomputed?.chop || calcChoppiness(arr.high, arr.low, arr.close, 14);
  const atr = precomputed?.atr || calcATR(arr.high, arr.low, arr.close, 14);

  let dynamicAtr = precomputed?.dynamicAtr;
  if (!dynamicAtr) {
    const parkinson = calcParkinsonVolatility(arr.high, arr.low, 20);
    dynamicAtr = computeDynamicAtrSeries(arr, atr, parkinson).dynamicAtr;
  }

  const rsi = precomputed?.rsi || calcRSI(arr.close, 14);
  const crsi = precomputed?.crsi || calcConnorsRSI(arr.close, 3, 2, 100);
  const macd = precomputed?.macd || calcMACD(arr.close, 12, 26, 9);
  const obv = precomputed?.obv || calcOBV(arr.close, arr.volume);
  const obvEma = precomputed?.obvEma || calcEMA(obv, 10);
  const cmf = precomputed?.cmf || calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const cvd = precomputed?.cvd || calcCVD(arr.volume, arr.takerBuy).cvd;
  const rvol = precomputed?.rvol || calcRVOL(arr.volume, 20);
  const wt = precomputed?.wt || calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const sqz = precomputed?.sqz || calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);
  const nw =
    precomputed?.nw ||
    calcNonRepaintingNW(arr.high, arr.low, arr.close, params.nwBandwidth, params.nwMultiplier);
  const bub3 =
    precomputed?.bub3 ||
    computeBub3(candles, arr, params.bub3Smoothing, params.minBarsBetweenMarkers);
  const tdiPro = precomputed?.tdiPro || computeTdiPro(candles, arr);
  const earlyPulse = precomputed?.earlyPulse || computeEarlyPulse(candles, arr, macroBiasNorm);
  const divEngineRes =
    precomputed?.divEngineRes || new DivergenceEngine(5, 5).detect(candles, rsi);
  const compositeReversal =
    precomputed?.compositeReversal || computeCompositeReversalOscillator(candles, arr, macroBiasNorm);
  const qqeMod = precomputed?.qqeMod || computeQQEMod(candles, arr);
  const stcSummary = precomputed?.stcSummary || computeSchaffTrendCycle(candles, arr);
  const smartFlow = precomputed?.smartFlow || computeSmartFlowOscillator(candles, arr);

  const div5PByConfirmIdx = new Map<number, ConfirmedDivergenceEvent>();
  for (const ev of divEngineRes.events) {
    div5PByConfirmIdx.set(ev.confirmIndex, ev);
  }

  const series: CalibratedPrecomputedSeries = {
    arr,
    ema21,
    ema50,
    ema200,
    st,
    ut,
    adx,
    chop,
    atr,
    dynamicAtr,
    rsi,
    crsi,
    macd,
    obv,
    obvEma,
    cmf,
    cvd,
    rvol,
    wt,
    sqz,
    nw,
    bub3,
    tdiPro,
    earlyPulse,
    divEngineRes,
    compositeReversal,
    qqeMod,
    stcSummary,
    smartFlow,
  };

  const signals: (CalibratedBarSignal | null)[] = new Array(n).fill(null);
  if (n < 60) {
    return { series, signals, latestClosedSignal: null };
  }

  // Normalize slider weights around calibrated defaults (28/30/22/18)
  const wTrendScale = Math.max(0.4, Math.min(1.6, weights.trendB / 28));
  const wMomScale = Math.max(0.4, Math.min(1.6, weights.momentumC / 30));
  const wVolScale = Math.max(0.4, Math.min(1.6, weights.volumeD / 22));
  const wCtxScale = Math.max(0.4, Math.min(1.6, weights.contextF / 18));

  let latestClosedSignal: CalibratedBarSignal | null = null;
  let lastAcceptedIdx = -999;
  const minCooldown = Math.max(4, Math.min(8, params.minBarsBetweenMarkers || 6));

  for (let i = 55; i < n; i++) {
    if (!candles[i].isClosed) continue;
    if (i - lastAcceptedIdx < minCooldown) continue;

    const adxVal = adx.adx[i] || 0;
    const chopVal = chop[i] ?? 50;
    if (chopVal > 55.5 && adxVal < 26) continue;
    if (chopVal > 59.5) continue;
    if ((rvol[i] || 0) < 0.58) continue;

    const entry = arr.close[i];
    const open = arr.open[i];
    const atrVal = Math.max(dynamicAtr[i] || atr[i], entry * 0.0025);
    const barRange = Math.max(arr.high[i] - arr.low[i], atrVal * 0.15);
    const closePos = (entry - arr.low[i]) / barRange;
    const bodyRatio = Math.abs(entry - open) / barRange;

    const stDir = st.direction[i];
    const utDir = ut.direction[i];
    const obvBull = obv[i] > obvEma[i];
    const obvRising = obv[i] > obv[Math.max(0, i - 1)];
    const obvFalling = obv[i] < obv[Math.max(0, i - 1)];
    const cvdDelta = cvd[i] - cvd[Math.max(0, i - 4)];
    const tdiPt = tdiPro.series[i];
    const tdiPrev = tdiPro.series[i - 1];
    const epPt = earlyPulse.series[i];
    const b3 = bub3.series[i]?.bub3 ?? 0;
    const rsiVal = rsi[i] ?? 50;
    const crsiVal = crsi[i] ?? 50;
    const vbWidth = tdiPt?.vbWidth ?? 18;

    const recentDivDir = (() => {
      let d: 'AL' | 'SAT' | null = null;
      for (let k = Math.max(0, i - 10); k <= i; k++) {
        const ev = div5PByConfirmIdx.get(k);
        if (ev && (ev.direction === 'AL' || ev.direction === 'SAT')) {
          d = ev.direction;
        }
      }
      return d;
    })();

    // Rolling structural context: EMA50 slope, EMA200 regime & 8-bar/24-bar swing extremes
    const ema50Prev5 = ema50[Math.max(0, i - 5)];
    const ema50SlopeAtr = (ema50[i] - ema50Prev5) / atrVal;
    let swingLow8 = arr.low[Math.max(0, i - 1)];
    let swingHigh8 = arr.high[Math.max(0, i - 1)];
    for (let k = Math.max(0, i - 8); k < i; k++) {
      if (arr.low[k] < swingLow8) swingLow8 = arr.low[k];
      if (arr.high[k] > swingHigh8) swingHigh8 = arr.high[k];
    }
    let peak28 = arr.high[i];
    let trough24 = arr.low[i - 1];
    for (let k = Math.max(0, i - 28); k <= i; k++) {
      if (arr.high[k] > peak28) peak28 = arr.high[k];
    }
    for (let k = Math.max(0, i - 24); k < i; k++) {
      if (arr.low[k] < trough24) trough24 = arr.low[k];
    }
    let fibHi = arr.high[i - 1];
    let fibLo = arr.low[i - 1];
    let fibHiIdx = i - 1;
    let fibLoIdx = i - 1;
    for (let k = Math.max(0, i - 96); k < i; k++) {
      if (arr.high[k] > fibHi) {
        fibHi = arr.high[k];
        fibHiIdx = k;
      }
      if (arr.low[k] < fibLo) {
        fibLo = arr.low[k];
        fibLoIdx = k;
      }
    }
    const compPt = compositeReversal.series[i];
    const compPrev = i > 0 ? compositeReversal.series[i - 1] : compPt;
    const compRecentDip =
      compPt?.signal === 'DİP AL' || (i > 0 && compositeReversal.series[i - 1]?.signal === 'DİP AL');
    const compRecentTop =
      compPt?.signal === 'TEPE SAT' || (i > 0 && compositeReversal.series[i - 1]?.signal === 'TEPE SAT');
    const qqePt = qqeMod.series[i];
    const stcPt = stcSummary.series[i];
    const stcPrev = i > 0 ? stcSummary.series[i - 1] : stcPt;
    const sfPt = smartFlow.series[i];
    const macroBelow200 = i >= 200 && entry < ema200[i] * 0.996;
    const macroAbove200 = i >= 200 && entry > ema200[i] * 1.004;

    const wOrderFlowScale = Math.max(0.6, Math.min(1.5, weights.orderFlowH / 10));
    const wWhaleScale = Math.max(0.6, Math.min(1.5, weights.whaleG / 10));

    const evalSide = (
      side: 'AL' | 'SAT'
    ): { score: number; reasons: string[]; triggers: string[] } => {
      const isBuy = side === 'AL';
      const s = isBuy ? 1 : -1;

      // Directional candle close, close location inside bar & wick-trap rejection guard
      const upperWickRatio = (arr.high[i] - Math.max(open, entry)) / barRange;
      const lowerWickRatio = (Math.min(open, entry) - arr.low[i]) / barRange;
      const cmfVal = cmf[i] ?? 0;
      if (isBuy && (entry <= open || closePos < 0.45 || upperWickRatio > 0.43 || cmfVal < 0.015)) {
        return { score: 0, reasons: [], triggers: [] };
      }
      if (!isBuy && (entry >= open || closePos > 0.55 || lowerWickRatio > 0.43 || cmfVal > -0.015)) {
        return { score: 0, reasons: [], triggers: [] };
      }
      // Hard-reject only when opposing 5-pivot divergence is backed by opposing or weak CMF flow
      if (recentDivDir && recentDivDir !== side && (isBuy ? cmfVal < 0.03 : cmfVal > -0.03)) {
        return { score: 0, reasons: [], triggers: [] };
      }

      // Causal candlestick & liquidity sweep reversal detection (strictly <= bar i)
      const prevOpen = arr.open[i - 1];
      const prevClose = arr.close[i - 1];
      const prevBody = Math.abs(prevClose - prevOpen);
      const currBody = Math.abs(entry - open);
      const isLiquiditySweepReversal = isBuy
        ? lowerWickRatio >= 0.28 && arr.low[i] <= swingLow8 * 1.005 && closePos >= 0.53 && (rvol[i] || 0) >= 0.62
        : upperWickRatio >= 0.28 && arr.high[i] >= swingHigh8 * 0.995 && closePos <= 0.47 && (rvol[i] || 0) >= 0.62;
      const isStrongEngulfing = isBuy
        ? prevClose < prevOpen && currBody >= Math.max(prevBody * 1.02, atrVal * 0.26) && entry >= prevOpen && open <= prevClose * 1.004 && bodyRatio >= 0.44 && (rvol[i] || 0) >= 0.64
        : prevClose > prevOpen && currBody >= Math.max(prevBody * 1.02, atrVal * 0.26) && entry <= prevOpen && open >= prevClose * 0.996 && bodyRatio >= 0.44 && (rvol[i] || 0) >= 0.64;

      const earlyEmaCross = isBuy
        ? entry > ema21[i] && arr.close[i - 1] <= ema21[i - 1] * 1.006
        : entry < ema21[i] && arr.close[i - 1] >= ema21[i - 1] * 0.994;
      const compEarlyMatch = isBuy ? compRecentDip : compRecentTop;
      const epEarlyMatch = Boolean(
        epPt && (isBuy ? epPt.signal === 'DİP' || epPt.signal === 'ÖN AL' : epPt.signal === 'TEPE' || epPt.signal === 'ÖN SAT')
      );
      const earlyConfluenceCount =
        (isLiquiditySweepReversal ? 1 : 0) +
        (isStrongEngulfing ? 1 : 0) +
        (recentDivDir === side ? 1 : 0) +
        (compEarlyMatch ? 1 : 0) +
        (epEarlyMatch ? 1 : 0);

      // Core Trend Consensus: Supertrend AND UT Bot confirm direction,
      // OR one confirms on an EMA21 reclaim / multi-engine early cluster with strong institutional flow
      const bothTrendOk = stDir === s && utDir === s;
      const earlyTrendCrossOk =
        (stDir === s || utDir === s) &&
        chopVal <= 53.5 &&
        adxVal >= 18.5 &&
        (isBuy ? cmfVal >= 0.025 : cmfVal <= -0.025) &&
        ((earlyEmaCross && (rvol[i] || 0) >= 0.72 && earlyConfluenceCount >= 1) ||
          (earlyConfluenceCount >= 2 && (rvol[i] || 0) >= 0.68));
      if (!bothTrendOk && !earlyTrendCrossOk) return { score: 0, reasons: [], triggers: [] };

      // Hard EMA21 positional guard: prevents buying under EMA21 inside falling knife / breakdown
      if (isBuy && entry <= ema21[i]) return { score: 0, reasons: [], triggers: [] };
      if (!isBuy && entry >= ema21[i]) return { score: 0, reasons: [], triggers: [] };

      // Institutional OBV & CVD flow alignment
      const obvAligned = isBuy ? obvBull && (obvRising || cvdDelta > 0 || cmfVal >= 0.02) : !obvBull && (obvFalling || cvdDelta < 0 || cmfVal <= -0.02);
      if (!obvAligned) return { score: 0, reasons: [], triggers: [] };

      // Directional Index (DI+ vs DI-) and minimum trend strength alignment
      const diAligned = isBuy ? adx.diPlus[i] > adx.diMinus[i] : adx.diMinus[i] > adx.diPlus[i];
      if (!diAligned || adxVal < 18.0) return { score: 0, reasons: [], triggers: [] };

      // Counter-macro headwind filter: require stronger trend + institutional flow when fighting Macro wind
      const counterMacro = (isBuy && macroBiasNorm < -0.35) || (!isBuy && macroBiasNorm > 0.35);
      if (counterMacro && (adxVal < 20 || (rvol[i] || 0) < 0.80 || Math.abs(cmfVal) < 0.03)) {
        return { score: 0, reasons: [], triggers: [] };
      }

      const emaCrossBar = isBuy
        ? arr.close[i - 1] <= ema21[i - 1] && entry > ema21[i]
        : arr.close[i - 1] >= ema21[i - 1] && entry < ema21[i];
      const isStOrUtFlip = st.flip[i] === s || ut.signal[i] === s;
      const recentStUtFlip =
        isStOrUtFlip ||
        st.flip[i - 1] === s ||
        ut.signal[i - 1] === s ||
        st.flip[i - 2] === s ||
        ut.signal[i - 2] === s ||
        st.flip[i - 3] === s ||
        ut.signal[i - 3] === s;
      const isFreshFlip = recentStUtFlip || emaCrossBar;

      const closeBreaksSwing = isBuy ? entry > swingHigh8 : entry < swingLow8;
      const earlyDistributionFlip =
        !isBuy &&
        isFreshFlip &&
        entry < ema50[i] &&
        closePos <= 0.38 &&
        bodyRatio >= 0.40 &&
        cmfVal <= -0.02;

      if (isBuy && (rsiVal > 69.5 || rsiVal < 34.0)) return { score: 0, reasons: [], triggers: [] };
      if (!isBuy && (rsiVal < 30.5 || rsiVal > 66.0)) return { score: 0, reasons: [], triggers: [] };

      // Avoid shorting right into a 24-bar support trough unless strong institutional outflow
      if (!isBuy && entry <= trough24 * 1.003 && rsiVal < 37 && cmfVal > -0.06) {
        return { score: 0, reasons: [], triggers: [] };
      }

      const dist = ((entry - ema21[i]) * s) / atrVal;
      // Strict extension cap prevents chasing stretched breakout/breakdown candles
      if (dist > 1.75) return { score: 0, reasons: [], triggers: [] };

      // Distinguish Genuine Price Breakout vs FOMO Blow-off Volume Spike & Block Post-Spike Chase (1..3 bars)
      const trendContinuityHigh = isStOrUtFlip
        ? rvol[i] <= 2.4 &&
          adxVal >= 17.0 &&
          diAligned &&
          chopVal < 57.5 &&
          bodyRatio >= 0.38 &&
          (isBuy ? closePos >= 0.56 && rsiVal <= 68.0 : closePos <= 0.44 && rsiVal >= 32.0) &&
          dist <= 1.72
        : rvol[i] <= 2.4 &&
          adxVal >= 18.0 &&
          diAligned &&
          chopVal < 56.5 &&
          bodyRatio >= 0.38 &&
          (isBuy ? closePos >= 0.56 && rsiVal <= 68.0 : closePos <= 0.44 && rsiVal >= 32.0) &&
          dist <= 1.50;

      const bigVolGate = evaluateBigVolumeGate({
        idx: i,
        side,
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
      });
      if (!bigVolGate.allowed) {
        return { score: 0, reasons: [], triggers: [] };
      }
      if (rvol[i] >= 2.45 && !bigVolGate.isConfirmedBigVolume) {
        return { score: 0, reasons: [], triggers: [] };
      }

      // Bull-trap / Dead-cat bounce protection for AL inside falling EMA50/200 downtrends
      if (isBuy) {
        const strongReversalBacking =
          (recentDivDir === 'AL' || isLiquiditySweepReversal || entry > ema50[i] * 1.002) &&
          cmfVal >= 0.02 &&
          obvBull &&
          cvdDelta > 0;
        const steepDrawdownBounce = entry < peak28 * 0.84 && entry < ema50[i] && ema50SlopeAtr < -0.07;
        if (steepDrawdownBounce && !strongReversalBacking) {
          return { score: 0, reasons: [], triggers: [] };
        }
        if (ema50SlopeAtr < -0.18 && entry <= ema50[i] && !strongReversalBacking) {
          return { score: 0, reasons: [], triggers: [] };
        }
        if (macroBelow200 && ema50[i] < ema200[i] && entry < ema50[i] && cmfVal < 0.03) {
          return { score: 0, reasons: [], triggers: [] };
        }
      } else {
        // Mirror bull-market top-chasing protection for SAT unless confirmed breakdown / divergence
        const strongBearBacking =
          earlyDistributionFlip ||
          isLiquiditySweepReversal ||
          (recentDivDir === 'SAT' && cmfVal <= -0.03 && !obvBull && cvdDelta < 0);
        if (macroAbove200 && ema50[i] > ema200[i] && entry > ema50[i] && ema50SlopeAtr > 0.18 && !strongBearBacking) {
          return { score: 0, reasons: [], triggers: [] };
        }
      }

      // Structural alignment: either EMA21/50 aligned OR fresh confirmed flip OR multi-engine early reversal cluster
      const emaAligned = isBuy ? ema21[i] > ema50[i] : ema21[i] < ema50[i];
      const freshStructureBreak =
        (isFreshFlip || earlyConfluenceCount >= 2) &&
        (isBuy
          ? entry > ema21[i] && ema21[i] >= ema21[Math.max(0, i - 3)] * 0.995
          : entry < ema21[i] && (ema21[i] <= ema21[Math.max(0, i - 3)] * 1.005 || earlyDistributionFlip));
      if (!emaAligned && !freshStructureBreak) return { score: 0, reasons: [], triggers: [] };

      // Trigger Family 1: TDI Pro Volatility Band Crossover
      const tdiBounce = Boolean(
        tdiPt &&
          tdiPrev &&
          vbWidth >= 10.5 &&
          (isBuy
            ? tdiPt.rsiPl > tdiPt.tsl && tdiPrev.rsiPl <= tdiPrev.tsl && tdiPrev.rsiPl < 58 && tdiPt.rsiPl <= 68
            : tdiPt.rsiPl < tdiPt.tsl && tdiPrev.rsiPl >= tdiPrev.tsl && tdiPrev.rsiPl > 42 && tdiPt.rsiPl >= 32)
      );

      // Trigger Family 2: EarlyPulse Precursor Alignment
      const epAlign = Boolean(
        epPt &&
          vbWidth >= 10.5 &&
          dist <= 1.55 &&
          (isBuy
            ? (epPt.signal === 'DİP' || epPt.signal === 'ÖN AL') && obvBull
            : (epPt.signal === 'TEPE' || epPt.signal === 'ÖN SAT') && !obvBull)
      );

      // Trigger Family 3: Confirmed Trend Flip/Breakdown or High-Quality EMA21 Pullback Continuation
      const diDominant = isBuy
        ? adx.diPlus[i] > adx.diMinus[i] * 1.08
        : adx.diMinus[i] > adx.diPlus[i] * 1.08;
      const isPullbackContinuation =
        emaAligned &&
        chopVal < 56.0 &&
        adxVal >= 19.5 &&
        (rvol[i] || 0) >= 0.65 &&
        dist <= 1.25 &&
        vbWidth >= 10.5 &&
        bodyRatio >= 0.36 &&
        (isBuy
          ? cmfVal >= 0.01 && arr.low[i] <= ema21[i] * 1.012 && entry > ema21[i] && macd.hist[i] > macd.hist[i - 1]
          : cmfVal <= -0.01 && arr.high[i] >= ema21[i] * 0.988 && entry < ema21[i] && macd.hist[i] < macd.hist[i - 1]);

      const trendContinuationTrigger = Boolean(
        ((isFreshFlip &&
          diDominant &&
          (rvol[i] || 0) >= 0.65 &&
          dist <= 1.55 &&
          (isBuy ? cmfVal >= 0.01 && macd.hist[i] > macd.hist[i - 1] : cmfVal <= -0.01 && macd.hist[i] < macd.hist[i - 1])) ||
          isPullbackContinuation) &&
          bodyRatio >= 0.36 &&
          (isBuy ? rsiVal >= 38 && rsiVal <= 67.5 : rsiVal <= 62 && rsiVal >= 32.5)
      );

      // Trigger Family 4: Quantum Squeeze Release (3-bar window) + WaveTrend Cross
      const sqzRelease =
        (sqz.squeezeOn[i - 1] === 1 || sqz.squeezeOn[i - 2] === 1 || sqz.squeezeOn[i - 3] === 1) &&
        sqz.squeezeOn[i] === 0 &&
        (isBuy ? sqz.momentum[i] > 0 && cmfVal > -0.01 : sqz.momentum[i] < 0 && cmfVal < 0.01) &&
        dist <= 1.60;
      const wtCross =
        i > 1 &&
        (isBuy
          ? wt.wt1[i] > wt.wt2[i] && wt.wt1[i - 1] <= wt.wt2[i - 1] && wt.wt1[i] < 32
          : wt.wt1[i] < wt.wt2[i] && wt.wt1[i - 1] >= wt.wt2[i - 1] && wt.wt1[i] > -32);
      const wtAligned = isBuy ? wt.wt1[i] > wt.wt2[i] && wt.wt1[i] <= 52 : wt.wt1[i] < wt.wt2[i] && wt.wt1[i] >= -52;

      // Trigger Family 5: Composite Reversal Oscillator (RSI + MACD + WaveTrend + Flow + VixFix)
      const compReversalTrigger = Boolean(
        compPt &&
          compPrev &&
          vbWidth >= 10.5 &&
          dist <= 1.55 &&
          (isBuy
            ? (compRecentDip ||
                (compPt.composite > compPt.signalLine &&
                  compPrev.composite <= compPrev.signalLine &&
                  compPrev.composite <= 10)) &&
              cmfVal >= 0.0 &&
              obvBull
            : (compRecentTop ||
                (compPt.composite < compPt.signalLine &&
                  compPrev.composite >= compPrev.signalLine &&
                  compPrev.composite >= -10)) &&
              cmfVal <= 0.0 &&
              !obvBull)
      );

      // Trigger Family 6: Multi-Pillar Early Structure Reversal (Liquidity Sweep / Engulfing + Early Cluster)
      const earlyClusterVotes =
        (epAlign ? 1 : 0) +
        (compReversalTrigger ? 1 : 0) +
        (tdiBounce ? 1 : 0) +
        (wtCross ? 1 : 0) +
        (recentDivDir === side ? 1 : 0) +
        ((isBuy ? b3 <= -12 : b3 >= 12) ? 1 : 0);

      const earlyStructureTrigger = Boolean(
        ((isLiquiditySweepReversal || isStrongEngulfing) && earlyClusterVotes >= 1) ||
          earlyClusterVotes >= 2
      ) &&
        (isBuy ? cmfVal >= 0.01 : cmfVal <= -0.01) &&
        dist <= 1.48 &&
        vbWidth >= 10.5;

      // Chop-trap filter: require genuine breakout volume or multi-engine early sweep when chop is elevated
      if (
        chopVal >= 56.5 &&
        !bigVolGate.isConfirmedBigVolume &&
        earlyClusterVotes < 2 &&
        !earlyStructureTrigger &&
        !isFreshFlip
      ) {
        return { score: 0, reasons: [], triggers: [] };
      }

      if (
        !tdiBounce &&
        !epAlign &&
        !trendContinuationTrigger &&
        !sqzRelease &&
        !wtCross &&
        !compReversalTrigger &&
        !earlyStructureTrigger
      ) {
        return { score: 0, reasons: [], triggers: [] };
      }

      const triggers: string[] = [];
      const reasons: string[] = [];

      let trendPts = 0;
      if (stDir === s && utDir === s) {
        trendPts += 7;
        reasons.push('Supertrend + UT Bot Uyumu');
      } else if (stDir === s || utDir === s) {
        trendPts += 4;
        reasons.push(stDir === s ? 'Supertrend Erken Geçişi' : 'UT Bot Erken Geçişi');
      }
      if (emaAligned) trendPts += 2;
      if (closeBreaksSwing) {
        trendPts += 2;
        reasons.push(isBuy ? 'Yukarı Yapısal Kırılım' : 'Aşağı Yapısal Kırılım');
      }
      if (adxVal >= 19 && diAligned) {
        trendPts += 4;
      }

      let momPts = 0;
      if (tdiBounce) {
        momPts += 8;
        triggers.push('TDI Pro');
        reasons.push('TDI Pro Kesişimi');
      }
      if (epAlign) {
        momPts += 8;
        triggers.push('Öncü Motor');
        reasons.push(`Öncü Motor (${epPt!.signal})`);
      }
      if (sqzRelease) {
        momPts += 7;
        triggers.push('Squeeze Patlama');
        reasons.push('Sıkışma Patlaması + Para Akışı');
      }
      if (wtCross) {
        momPts += 6;
        triggers.push('WaveTrend');
        reasons.push('WaveTrend Dönüş Teyidi');
      }
      if (compReversalTrigger) {
        momPts += compRecentDip || compRecentTop ? 8 : 6;
        triggers.push('Bileşik Motor');
        reasons.push(
          compRecentDip
            ? 'Bileşik Tepe/Dip Motoru (DİP AL)'
            : compRecentTop
            ? 'Bileşik Tepe/Dip Motoru (TEPE SAT)'
            : 'Bileşik Momentum Kesişimi'
        );
      }
      if (earlyStructureTrigger) {
        momPts += earlyClusterVotes >= 2 ? 7 : 5;
        triggers.push(isLiquiditySweepReversal ? 'Likidite Süpürme' : 'Yutan Mum Dönüşü');
        reasons.push(
          isLiquiditySweepReversal
            ? 'Fitil Süpürmesi + Erken Dönüş Kümesi'
            : 'Güçlü Yutan Mum + Erken Dönüş Teyidi'
        );
      } else if (earlyClusterVotes >= 2) {
        momPts += 3;
        reasons.push('Çoklu Erken Sinyal Uyumu');
      }
      if (
        trendContinuationTrigger &&
        !tdiBounce &&
        !epAlign &&
        !sqzRelease &&
        !wtCross &&
        !compReversalTrigger &&
        !earlyStructureTrigger
      ) {
        momPts += 7;
        triggers.push(earlyDistributionFlip ? 'Dağıtım Kırılımı' : isFreshFlip ? 'Trend Kırılımı' : 'EMA21 Geri Çekilme');
        reasons.push(
          earlyDistributionFlip
            ? 'Trend + Yapı Kırılım Teyidi'
            : isFreshFlip
            ? 'Supertrend/UT Kırılım Teyidi'
            : 'Trend İçi Sağlıklı Geri Çekilme Onayı'
        );
      }
      if (wtAligned) {
        momPts += 2;
      }
      if ((isBuy && macd.hist[i] > macd.hist[i - 1]) || (!isBuy && macd.hist[i] < macd.hist[i - 1])) {
        momPts += 3;
      }
      if ((isBuy && crsiVal <= 44) || (!isBuy && crsiVal >= 56)) {
        momPts += 3;
        reasons.push('Kısa Vade Aşırı Bölge Tepkisi');
      }
      if ((isBuy && b3 <= -15) || (!isBuy && b3 >= 15)) {
        momPts += 2;
      }
      if (recentDivDir === side) {
        momPts += 6;
        triggers.push('5P-Div');
        reasons.push('5-Pivot Uyumsuzluk Teyidi');
      } else if (recentDivDir && recentDivDir !== side) {
        momPts -= 5;
      }
      if ((isBuy && entry <= nw.upper[i] * 0.996) || (!isBuy && entry >= nw.lower[i] * 1.004)) {
        momPts += 2;
      }
      if (vbWidth < 11.5) momPts -= 5;
      if ((isBuy && rsiVal > 64.5) || (!isBuy && rsiVal < 34.5)) momPts -= 4;
      if (dist > 1.32 && !bigVolGate.isConfirmedBigVolume && !isFreshFlip) momPts -= 3;

      let volPts = 0;
      if ((isBuy && obvBull) || (!isBuy && !obvBull)) {
        volPts += 4;
        reasons.push('OBV + CVD Akışı');
      }
      if ((isBuy && cvdDelta > 0) || (!isBuy && cvdDelta < 0)) {
        volPts += 4;
      }
      if ((isBuy && cmfVal >= 0.03) || (!isBuy && cmfVal <= -0.03)) {
        volPts += 3;
      } else if ((isBuy && cmfVal < -0.02) || (!isBuy && cmfVal > 0.02)) {
        volPts -= 3;
      }
      if (bigVolGate.isConfirmedBigVolume) {
        volPts += bigVolGate.confidenceBonus > 4 ? 5 : 4;
        reasons.push(bigVolGate.reason);
      } else if (rvol[i] >= 1.15 && trendContinuityHigh) {
        volPts += 4;
        reasons.push('Gerçek Hacim Kırılımı');
      } else if (rvol[i] >= 1.1 && (isBuy ? closePos >= 0.55 : closePos <= 0.45)) {
        volPts += 2;
      }

      let ctxPts = 0;
      if (i < 200 || (isBuy ? ema50[i] >= ema200[i] * 0.992 : ema50[i] <= ema200[i] * 1.008)) {
        ctxPts += 4;
      }
      const fibSpan = fibHi - fibLo;
      if (fibSpan > atrVal * 2.5) {
        if (isBuy && fibLoIdx < fibHiIdx) {
          const gTop = fibHi - fibSpan * 0.5;
          const gBot = fibHi - fibSpan * 0.618;
          if (arr.low[i] <= gTop * 1.006 && entry >= gBot * 0.992) {
            ctxPts += 4;
            reasons.push('Fibonacci Altın Bölge Desteği');
          }
        } else if (!isBuy && fibHiIdx < fibLoIdx) {
          const gBot = fibLo + fibSpan * 0.5;
          const gTop = fibLo + fibSpan * 0.618;
          if (arr.high[i] >= gBot * 0.994 && entry <= gTop * 1.008) {
            ctxPts += 4;
            reasons.push('Fibonacci Altın Bölge Direnci');
          }
        }
      }
      if (Math.abs(macroBiasNorm) >= 0.15) {
        const macroSigned = isBuy ? macroBiasNorm * 4.5 : -macroBiasNorm * 4.5;
        ctxPts += macroSigned;
        if (macroSigned > 1.2) reasons.push('Makro Yön Uyumlu');
      }

      // Cross-panel confluence bonus/penalty (QQE Mod + STC + SmartFlow)
      let subPanelPts = 0;
      const qqeAligned = Boolean(
        qqePt && (isBuy ? qqePt.zone === 'BULL_BREAKOUT' : qqePt.zone === 'BEAR_BREAKOUT')
      );
      const stcAligned = Boolean(
        stcPt &&
          stcPrev &&
          (isBuy
            ? stcPt.signal === 'STC AL' || (stcPt.stc > stcPrev.stc + 0.8 && stcPt.stc >= 25 && stcPt.stc <= 78)
            : stcPt.signal === 'STC SAT' || (stcPt.stc < stcPrev.stc - 0.8 && stcPt.stc <= 75 && stcPt.stc >= 22))
      );
      const sfAligned = Boolean(sfPt && (isBuy ? sfPt.flowLine >= 12 : sfPt.flowLine <= -12));
      const sfOpposed = Boolean(sfPt && (isBuy ? sfPt.flowLine <= -18 : sfPt.flowLine >= 18));

      if (qqeAligned && stcAligned) {
        subPanelPts += 3 * wOrderFlowScale;
        reasons.push('QQE + STC İvme Teyidi');
      } else if (qqeAligned || stcAligned) {
        subPanelPts += 1.5 * wOrderFlowScale;
      }
      if (sfAligned) {
        subPanelPts += 2.2 * wWhaleScale;
        reasons.push('Akıllı Para Akışı Uyumu');
      } else if (sfOpposed) {
        subPanelPts -= 4 * wWhaleScale;
      }

      if ((rvol[i] || 0) < 0.65 && !earlyStructureTrigger) {
        volPts -= 3;
      }

      const rawScore =
        45 +
        trendPts * wTrendScale +
        momPts * wMomScale +
        volPts * wVolScale +
        ctxPts * wCtxScale +
        subPanelPts;

      return {
        score: Math.max(40, Math.min(95, Math.round(rawScore))),
        reasons,
        triggers,
      };
    };

    const bullEval = evalSide('AL');
    const bearEval = evalSide('SAT');

    let chosenDir: 'AL' | 'SAT' | null = null;
    let chosen = bullEval;
    if (bullEval.score >= confidenceThreshold && bullEval.score > bearEval.score) {
      chosenDir = 'AL';
      chosen = bullEval;
    } else if (bearEval.score >= confidenceThreshold && bearEval.score > bullEval.score) {
      chosenDir = 'SAT';
      chosen = bearEval;
    }

    if (chosenDir) {
      const sig: CalibratedBarSignal = {
        index: i,
        time: arr.time[i],
        direction: chosenDir,
        confidence: chosen.score,
        dynamicAtr: atrVal,
        reasons: chosen.reasons,
        triggers: chosen.triggers,
      };
      signals[i] = sig;
      latestClosedSignal = sig;
      lastAcceptedIdx = i;
    }
  }

  return { series, signals, latestClosedSignal };
}
