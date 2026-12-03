import {
  Candle,
  DerivativesData,
  MarketRegime,
  NqCompressionCorridorSummary,
  NqDivergenceEvent,
  NqDivergenceGraphPoint,
  NqDivergenceGraphSummary,
  NqFlowPulsePoint,
  NqFlowPulseSummary,
  NqImpulseCompressionPoint,
  NqImpulseCompressionSummary,
  NqImpulsePhase,
  NqKernelFusionSummary,
  NqMomentumVectorPoint,
  NqMomentumVectorSummary,
  NqOiPriceRegime,
  NqPressureRadarPoint,
  NqPressureRadarSummary,
  NqProbabilityCompassPoint,
  NqProbabilityCompassSummary,
  NqReversalMatrixPoint,
  NqReversalMatrixSummary,
  NqStructureAtlasSummary,
  NqSuiteOutput,
  NqUtFusionXSummary,
  NqVectorTrendSummary,
  TrendDirection,
} from '../types/nexus';
import { NEXUS_CONFIG } from '../config/nexusConfig';
import {
  SeriesArrays,
  calcADX,
  calcATR,
  calcBollinger,
  calcCMF,
  calcChoppiness,
  calcEMA,
  calcHullSuite,
  calcKeltner,
  calcMACD,
  calcRSI,
  calcRVOL,
  calcSqueezeMomentum,
  calcSupertrend,
  calcWaveTrend,
  candlesToArrays,
} from './indicators';
import {
  clip,
  computeTempoClock,
  median,
  robustScale,
  rollingPercentile,
  sigmoidUnit,
  tanhSafe,
} from './nqCore';
import {
  computeNqCompressionCorridor,
  computeNqKernelFusionPro,
  computeNqStructureAtlas,
  computeNqUtFusionX,
  computeNqVectorTrend,
} from './nqOverlays';
import { computeQQEMod, computeSchaffTrendCycle } from './quantumOscillators';
import { computeNqIchimokuFusion } from './nqIchimokuFusion';
import { computeTdiPro } from './tdiPro';

export function computeNqFlowPulse(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  derivatives?: DerivativesData | null,
  adxRes?: ReturnType<typeof calcADX>,
  ema21?: Float64Array,
  cmf?: Float64Array
): NqFlowPulseSummary {
  const n = candles.length;
  const series: NqFlowPulsePoint[] = [];
  if (n === 0) {
    return {
      series,
      currentImbalance: 0,
      currentRvol: 1,
      currentRollingCvd: 0,
      hasRealTakerFlow: false,
      liveL2Imbalance: null,
      liveSpreadBps: null,
      lastAbsorption: null,
    };
  }

  const rvol = calcRVOL(arr.volume, 20);
  const adx = adxRes ?? calcADX(arr.high, arr.low, arr.close, 14);
  const ema21Arr = ema21 ?? calcEMA(arr.close, 21);
  const cmfArr = cmf ?? calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const quoteVolumes = new Float64Array(n);
  const deltaBaseArr = new Float64Array(n);
  let hasRealTakerFlow = false;

  for (let i = 0; i < n; i++) {
    if (candles[i].hasRealTakerFlow) hasRealTakerFlow = true;
    deltaBaseArr[i] = 2 * arr.takerBuy[i] - arr.volume[i];
    quoteVolumes[i] =
      typeof candles[i].quoteVolume === 'number' && Number.isFinite(candles[i].quoteVolume)
        ? candles[i].quoteVolume!
        : arr.volume[i] * arr.close[i];
  }

  const rollingWin = 24;
  const rollingCvdArr = new Float64Array(n);
  let lastAbsorption: NqFlowPulseSummary['lastAbsorption'] = null;
  let lastFlowSignal: NqFlowPulseSummary['lastFlowSignal'] = null;
  let lastFlowSignalIdx = -1;
  let lastBullFlowIdx = -99;
  let lastBearFlowIdx = -99;
  let prevFlowScore = 0;

  for (let t = 0; t < n; t++) {
    const isClosed = candles[t]?.isClosed ?? true;
    const vol = arr.volume[t];
    const imb = vol > 1e-12 ? clip(deltaBaseArr[t] / vol, -1, 1) : 0;

    // Causal rolling CVD over trailing 24 bars
    let rollingCvd = 0;
    const cvdStart = Math.max(0, t - rollingWin + 1);
    for (let j = cvdStart; j <= t; j++) rollingCvd += deltaBaseArr[j];
    rollingCvdArr[t] = rollingCvd;

    const cvdPct = t >= 12 ? 2 * rollingPercentile(rollingCvdArr, t, 80) - 1 : tanhSafe(imb * 1.5);
    const flowScore = Math.round(clip((0.68 * cvdPct + 0.32 * imb) * 100, -100, 100));

    // Past quote median [t-20..t-1]
    const pastQuotes: number[] = [];
    for (let j = Math.max(0, t - 20); j < t; j++) pastQuotes.push(quoteVolumes[j]);
    const medQuote = median(pastQuotes) ?? Math.max(quoteVolumes[t], 1);
    const qBuyEst = vol > 1e-12 ? (arr.takerBuy[t] / vol) * quoteVolumes[t] : quoteVolumes[t] * 0.5;
    const deltaQuote = typeof candles[t].quoteVolume === 'number' ? 2 * qBuyEst - quoteVolumes[t] : null;
    const absDeltaQ = Math.abs(deltaQuote ?? deltaBaseArr[t] * arr.close[t]);
    const effort = medQuote > 1e-12 ? absDeltaQ / medQuote : 0;

    const safeAtr = Math.max(atr[t], arr.close[t] * 0.001);
    const resultAtr = (arr.close[t] - arr.open[t]) / safeAtr;
    const barSpan = Math.max(arr.high[t] - arr.low[t], safeAtr * 0.1);
    const closeLoc = clip((arr.close[t] - arr.low[t]) / barSpan, 0, 1);

    const adxVal = adx.adx[t] ?? 18;
    const diP = adx.diPlus[t] ?? 20;
    const diM = adx.diMinus[t] ?? 20;
    const strongBear = adxVal >= 24 && diM > diP * 1.25 && arr.close[t] < ema21Arr[t];
    const strongBull = adxVal >= 24 && diP > diM * 1.25 && arr.close[t] > ema21Arr[t];
    const isBullCandle = arr.close[t] > arr.open[t];
    const isBearCandle = arr.close[t] < arr.open[t];

    const absorbLong =
      sigmoidUnit((-imb - 0.15) / 0.5) *
      sigmoidUnit((effort - 0.7) / 1.3) *
      sigmoidUnit(1 - Math.abs(resultAtr) / 0.8) *
      closeLoc;
    const absorbShort =
      sigmoidUnit((imb - 0.15) / 0.5) *
      sigmoidUnit((effort - 0.7) / 1.3) *
      sigmoidUnit(1 - Math.abs(resultAtr) / 0.8) *
      (1 - closeLoc);

    let absorptionTag: 'BULL_ABSORB' | 'BEAR_ABSORB' | null = null;
    if (
      isClosed &&
      absorbLong >= 0.42 &&
      absorbLong > absorbShort &&
      (!strongBear || (isBullCandle && closeLoc >= 0.62 && cmfArr[t] > 0))
    ) {
      absorptionTag = 'BULL_ABSORB';
      lastAbsorption = { type: 'BULL_ABSORB', time: candles[t].time, price: arr.close[t] };
    } else if (
      isClosed &&
      absorbShort >= 0.42 &&
      absorbShort > absorbLong &&
      (!strongBull || (isBearCandle && closeLoc <= 0.38 && cmfArr[t] < 0))
    ) {
      absorptionTag = 'BEAR_ABSORB';
      lastAbsorption = { type: 'BEAR_ABSORB', time: candles[t].time, price: arr.close[t] };
    }

    let flowSignal: NqFlowPulsePoint['flowSignal'] = null;
    if (isClosed && t >= 20) {
      const canBull = t - lastBullFlowIdx >= 8 && t - lastBearFlowIdx >= 4;
      const canBear = t - lastBearFlowIdx >= 8 && t - lastBullFlowIdx >= 4;
      const dipAllowed = isBullCandle && (!strongBear || (arr.close[t] > ema21Arr[t] && cmfArr[t] > 0));
      const topAllowed = isBearCandle && (!strongBull || (arr.close[t] < ema21Arr[t] && cmfArr[t] < 0));
      if (canBull && dipAllowed && (absorptionTag === 'BULL_ABSORB' || (flowScore <= -52 && imb >= 0.08 && closeLoc >= 0.55))) {
        flowSignal = 'DİP AL';
        lastBullFlowIdx = t;
      } else if (canBear && topAllowed && (absorptionTag === 'BEAR_ABSORB' || (flowScore >= 52 && imb <= -0.08 && closeLoc <= 0.45))) {
        flowSignal = 'TEPE SAT';
        lastBearFlowIdx = t;
      } else if (canBull && prevFlowScore < 18 && flowScore >= 24 && imb >= 0.10 && (rvol[t] || 1) >= 0.95 && isBullCandle && (!strongBear || arr.close[t] > ema21Arr[t])) {
        flowSignal = 'AL';
        lastBullFlowIdx = t;
      } else if (canBear && prevFlowScore > -18 && flowScore <= -24 && imb <= -0.10 && (rvol[t] || 1) >= 0.95 && isBearCandle && (!strongBull || arr.close[t] < ema21Arr[t])) {
        flowSignal = 'SAT';
        lastBearFlowIdx = t;
      }
      if (flowSignal) {
        lastFlowSignal = { type: flowSignal, time: candles[t].time, barsAgo: 0 };
        lastFlowSignalIdx = t;
      }
    }
    prevFlowScore = flowScore;

    series.push({
      time: candles[t].time,
      deltaBase: Number(deltaBaseArr[t].toFixed(4)),
      deltaQuote: deltaQuote !== null ? Number(deltaQuote.toFixed(2)) : null,
      imbalance: Number(imb.toFixed(4)),
      rollingCvd: Number(rollingCvd.toFixed(4)),
      rvol: Number((rvol[t] || 1).toFixed(3)),
      effort: Number(effort.toFixed(3)),
      resultAtr: Number(resultAtr.toFixed(3)),
      absorbLong: Number(absorbLong.toFixed(3)),
      absorbShort: Number(absorbShort.toFixed(3)),
      absorptionTag,
      flowScore,
      flowSignal,
    });
  }

  if (lastFlowSignal && lastFlowSignalIdx >= 0) {
    lastFlowSignal = {
      ...lastFlowSignal,
      barsAgo: Math.max(0, series.length - 1 - lastFlowSignalIdx),
    };
  }

  const last = series[series.length - 1];
  return {
    series,
    currentImbalance: last.imbalance,
    currentRvol: last.rvol,
    currentRollingCvd: last.rollingCvd,
    hasRealTakerFlow,
    liveL2Imbalance: derivatives ? Number(derivatives.bidAskImbalance.toFixed(4)) : null,
    liveSpreadBps: derivatives?.spreadBps !== undefined ? Number(derivatives.spreadBps.toFixed(2)) : null,
    lastAbsorption,
    currentFlowScore: last.flowScore ?? 0,
    lastFlowSignal,
  };
}

export function computeNqMomentumVector(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  rsi: Float64Array,
  wt1: Float64Array,
  macdHist: Float64Array,
  stc: number[],
  tdiSpread: number[],
  adxRes?: ReturnType<typeof calcADX>,
  ema21?: Float64Array,
  cmf?: Float64Array
): NqMomentumVectorSummary {
  const n = candles.length;
  const series: NqMomentumVectorPoint[] = [];
  if (n === 0) {
    return { series, currentM: 0, currentVelocity: 0, currentAccel: 0, validFeatureCount: 0, lastAction: null };
  }

  const adx = adxRes ?? calcADX(arr.high, arr.low, arr.close, 14);
  const ema21Arr = ema21 ?? calcEMA(arr.close, 21);
  const cmfArr = cmf ?? calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);

  const macdNorm = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const safeAtr = Math.max(atr[i], arr.close[i] * 0.001);
    macdNorm[i] = macdHist[i] / safeAtr;
  }

  const mArr = new Float64Array(n);
  const velArr = new Float64Array(n);
  const pWindow = 100;
  let lastBullIdx = -99;
  let lastBearIdx = -99;
  let lastAction: NqMomentumVectorSummary['lastAction'] = null;
  let lastActionIdx = -1;

  for (let t = 0; t < n; t++) {
    const isClosed = candles[t]?.isClosed ?? true;
    const feats: number[] = [];
    if (t >= 14) feats.push(2 * rollingPercentile(rsi, t, pWindow) - 1);
    if (t >= 20) feats.push(2 * rollingPercentile(wt1, t, pWindow) - 1);
    if (t >= 26) feats.push(2 * rollingPercentile(macdNorm, t, pWindow) - 1);
    if (t >= 30 && Number.isFinite(stc[t])) feats.push(2 * rollingPercentile(stc, t, pWindow) - 1);
    if (t >= 20 && Number.isFinite(tdiSpread[t])) feats.push(2 * rollingPercentile(tdiSpread, t, pWindow) - 1);

    const m = feats.length >= 3 ? clip(median(feats) ?? 0, -1, 1) : 0;
    mArr[t] = m;
    const velocity = t >= 2 ? m - mArr[t - 2] : 0;
    velArr[t] = velocity;
    const accel = t >= 4 ? velocity - velArr[t - 2] : 0;

    const upperBand = Math.max(0.45, 2 * 0.85 - 1); // dynamic extreme threshold
    const lowerBand = Math.min(-0.45, 2 * 0.15 - 1);

    const adxVal = adx.adx[t] ?? 18;
    const diP = adx.diPlus[t] ?? 20;
    const diM = adx.diMinus[t] ?? 20;
    const strongBear = adxVal >= 24 && diM > diP * 1.25 && arr.close[t] < ema21Arr[t];
    const strongBull = adxVal >= 24 && diP > diM * 1.25 && arr.close[t] > ema21Arr[t];
    const isBullCandle = arr.close[t] > arr.open[t];
    const isBearCandle = arr.close[t] < arr.open[t];

    let signal: 'BULL_TURN' | 'BEAR_TURN' | null = null;
    let actionTag: NqMomentumVectorPoint['actionTag'] = null;
    if (isClosed && t >= 32) {
      const canBull = t - lastBullIdx >= 8 && t - lastBearIdx >= 4;
      const canBear = t - lastBearIdx >= 8 && t - lastBullIdx >= 4;
      const dipAllowed = isBullCandle && (!strongBear || (arr.close[t] > ema21Arr[t] && cmfArr[t] > 0));
      const topAllowed = isBearCandle && (!strongBull || (arr.close[t] < ema21Arr[t] && cmfArr[t] < 0));
      if (canBull && dipAllowed && mArr[t - 1] <= -0.45 && velocity > 0.08 && accel > 0 && m > mArr[t - 1]) {
        signal = 'BULL_TURN';
        actionTag = 'DİP AL';
        lastBullIdx = t;
      } else if (canBear && topAllowed && mArr[t - 1] >= 0.45 && velocity < -0.08 && accel < 0 && m < mArr[t - 1]) {
        signal = 'BEAR_TURN';
        actionTag = 'TEPE SAT';
        lastBearIdx = t;
      } else if (canBull && isBullCandle && (!strongBear || arr.close[t] > ema21Arr[t]) && mArr[t - 1] <= 0 && m > 0.06 && velocity > 0.08) {
        actionTag = 'AL';
        lastBullIdx = t;
      } else if (canBear && isBearCandle && (!strongBull || arr.close[t] < ema21Arr[t]) && mArr[t - 1] >= 0 && m < -0.06 && velocity < -0.08) {
        actionTag = 'SAT';
        lastBearIdx = t;
      }
      if (actionTag) {
        lastAction = { type: actionTag, time: candles[t].time, barsAgo: 0 };
        lastActionIdx = t;
      }
    }

    series.push({
      time: candles[t].time,
      m: Number(m.toFixed(4)),
      velocity: Number(velocity.toFixed(4)),
      accel: Number(accel.toFixed(4)),
      upperBand,
      lowerBand,
      validFeatureCount: feats.length,
      signal,
      actionTag,
    });
  }

  if (lastAction && lastActionIdx >= 0) {
    lastAction = {
      ...lastAction,
      barsAgo: Math.max(0, series.length - 1 - lastActionIdx),
    };
  }

  const last = series[series.length - 1];
  return {
    series,
    currentM: last.m,
    currentVelocity: last.velocity,
    currentAccel: last.accel,
    validFeatureCount: last.validFeatureCount,
    lastAction,
  };
}

export function computeNqDivergenceGraph(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  structure: NqStructureAtlasSummary,
  mom: NqMomentumVectorSummary,
  flow: NqFlowPulseSummary
): NqDivergenceGraphSummary {
  const n = candles.length;
  const events: NqDivergenceEvent[] = [];
  const cfg = NEXUS_CONFIG.nq4.divergence;

  // Build confirmed pivot lookup by confirmedIndex so events emit strictly at confirmedIndex
  const confirmedHighs: typeof structure.pivots = [];
  const confirmedLows: typeof structure.pivots = [];
  const eventAtBar = new Map<number, NqDivergenceEvent>();

  for (const pv of structure.pivots) {
    if (pv.kind === 'LOW') {
      if (confirmedLows.length > 0) {
        const prev = confirmedLows[confirmedLows.length - 1];
        const span = pv.pivotIndex - prev.pivotIndex;
        if (span >= cfg.minBarsBetween && span <= cfg.maxBarsBetween) {
          const safeAtr = Math.max(atr[pv.confirmedIndex], arr.close[pv.confirmedIndex] * 0.001);
          const priceDiffAtr = Math.abs(pv.price - prev.price) / safeAtr;
          const m1 = mom.series[prev.pivotIndex]?.m ?? 0;
          const m2 = mom.series[pv.pivotIndex]?.m ?? 0;
          const mDiff = m2 - m1;
          if (priceDiffAtr >= cfg.minPriceDiffAtr && Math.abs(mDiff) >= cfg.minOscDiff) {
            if (pv.price < prev.price && m2 > m1) {
              const ev: NqDivergenceEvent = {
                id: `div-rb-${pv.confirmedTime}`,
                kind: 'REG_BULL',
                pivot1Time: prev.pivotTime,
                pivot2Time: pv.pivotTime,
                confirmedTime: pv.confirmedTime,
                confirmedBarIndex: pv.confirmedIndex,
                lagBars: pv.lagBars,
                price1: prev.price,
                price2: pv.price,
                osc1: m1,
                osc2: m2,
                strength: Math.round(clip(55 + Math.abs(mDiff) * 50, 50, 96)),
              };
              events.push(ev);
              eventAtBar.set(pv.confirmedIndex, ev);
            } else if (pv.price > prev.price && m2 < m1) {
              const ev: NqDivergenceEvent = {
                id: `div-hb-${pv.confirmedTime}`,
                kind: 'HID_BULL',
                pivot1Time: prev.pivotTime,
                pivot2Time: pv.pivotTime,
                confirmedTime: pv.confirmedTime,
                confirmedBarIndex: pv.confirmedIndex,
                lagBars: pv.lagBars,
                price1: prev.price,
                price2: pv.price,
                osc1: m1,
                osc2: m2,
                strength: Math.round(clip(52 + Math.abs(mDiff) * 45, 50, 94)),
              };
              events.push(ev);
              eventAtBar.set(pv.confirmedIndex, ev);
            }
          }
          const cvd1 = flow.series[prev.pivotIndex]?.rollingCvd ?? 0;
          const cvd2 = flow.series[pv.pivotIndex]?.rollingCvd ?? 0;
          if (!eventAtBar.has(pv.confirmedIndex) && pv.price < prev.price && cvd2 > cvd1) {
            const ev: NqDivergenceEvent = {
              id: `div-cb-${pv.confirmedTime}`,
              kind: 'CVD_BULL',
              pivot1Time: prev.pivotTime,
              pivot2Time: pv.pivotTime,
              confirmedTime: pv.confirmedTime,
              confirmedBarIndex: pv.confirmedIndex,
              lagBars: pv.lagBars,
              price1: prev.price,
              price2: pv.price,
              osc1: cvd1,
              osc2: cvd2,
              strength: 72,
            };
            events.push(ev);
            eventAtBar.set(pv.confirmedIndex, ev);
          }
        }
      }
      confirmedLows.push(pv);
    } else {
      if (confirmedHighs.length > 0) {
        const prev = confirmedHighs[confirmedHighs.length - 1];
        const span = pv.pivotIndex - prev.pivotIndex;
        if (span >= cfg.minBarsBetween && span <= cfg.maxBarsBetween) {
          const safeAtr = Math.max(atr[pv.confirmedIndex], arr.close[pv.confirmedIndex] * 0.001);
          const priceDiffAtr = Math.abs(pv.price - prev.price) / safeAtr;
          const m1 = mom.series[prev.pivotIndex]?.m ?? 0;
          const m2 = mom.series[pv.pivotIndex]?.m ?? 0;
          const mDiff = m2 - m1;
          if (priceDiffAtr >= cfg.minPriceDiffAtr && Math.abs(mDiff) >= cfg.minOscDiff) {
            if (pv.price > prev.price && m2 < m1) {
              const ev: NqDivergenceEvent = {
                id: `div-rs-${pv.confirmedTime}`,
                kind: 'REG_BEAR',
                pivot1Time: prev.pivotTime,
                pivot2Time: pv.pivotTime,
                confirmedTime: pv.confirmedTime,
                confirmedBarIndex: pv.confirmedIndex,
                lagBars: pv.lagBars,
                price1: prev.price,
                price2: pv.price,
                osc1: m1,
                osc2: m2,
                strength: Math.round(clip(55 + Math.abs(mDiff) * 50, 50, 96)),
              };
              events.push(ev);
              eventAtBar.set(pv.confirmedIndex, ev);
            } else if (pv.price < prev.price && m2 > m1) {
              const ev: NqDivergenceEvent = {
                id: `div-hs-${pv.confirmedTime}`,
                kind: 'HID_BEAR',
                pivot1Time: prev.pivotTime,
                pivot2Time: pv.pivotTime,
                confirmedTime: pv.confirmedTime,
                confirmedBarIndex: pv.confirmedIndex,
                lagBars: pv.lagBars,
                price1: prev.price,
                price2: pv.price,
                osc1: m1,
                osc2: m2,
                strength: Math.round(clip(52 + Math.abs(mDiff) * 45, 50, 94)),
              };
              events.push(ev);
              eventAtBar.set(pv.confirmedIndex, ev);
            }
          }
          const cvd1 = flow.series[prev.pivotIndex]?.rollingCvd ?? 0;
          const cvd2 = flow.series[pv.pivotIndex]?.rollingCvd ?? 0;
          if (!eventAtBar.has(pv.confirmedIndex) && pv.price > prev.price && cvd2 < cvd1) {
            const ev: NqDivergenceEvent = {
              id: `div-cs-${pv.confirmedTime}`,
              kind: 'CVD_BEAR',
              pivot1Time: prev.pivotTime,
              pivot2Time: pv.pivotTime,
              confirmedTime: pv.confirmedTime,
              confirmedBarIndex: pv.confirmedIndex,
              lagBars: pv.lagBars,
              price1: prev.price,
              price2: pv.price,
              osc1: cvd1,
              osc2: cvd2,
              strength: 72,
            };
            events.push(ev);
            eventAtBar.set(pv.confirmedIndex, ev);
          }
        }
      }
      confirmedHighs.push(pv);
    }
  }

  const cvdRaw = flow.series.map((p) => p.rollingCvd);
  const series: NqDivergenceGraphPoint[] = [];
  for (let t = 0; t < n; t++) {
    const cvdNorm = Number((2 * rollingPercentile(cvdRaw, t, 80) - 1).toFixed(4));
    const ev = eventAtBar.get(t);
    series.push({
      time: candles[t].time,
      m: mom.series[t]?.m ?? 0,
      cvdNorm,
      eventKind: ev ? ev.kind : null,
      lagBars: ev ? ev.lagBars : null,
    });
  }

  return {
    series,
    events,
    lastEvent: events.length > 0 ? events[events.length - 1] : null,
  };
}

export function computeNqReversalMatrix(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  kernel: NqKernelFusionSummary,
  vectorTrend: NqVectorTrendSummary,
  structure: NqStructureAtlasSummary,
  flow: NqFlowPulseSummary,
  mom: NqMomentumVectorSummary,
  divGraph: NqDivergenceGraphSummary,
  adxRes?: ReturnType<typeof calcADX>,
  ema21?: Float64Array
): NqReversalMatrixSummary {
  const n = candles.length;
  const series: NqReversalMatrixPoint[] = [];
  const cfg = NEXUS_CONFIG.nq4.reversal;
  if (n === 0) {
    return {
      series,
      currentTopScore: 0,
      currentBottomScore: 0,
      countertrendGateThreshold: cfg.countertrendThreshold,
      isUncalibratedScore: true,
      lastCandidate: null,
    };
  }

  const adx = adxRes ?? calcADX(arr.high, arr.low, arr.close, 14);
  const ema21Arr = ema21 ?? calcEMA(arr.close, 21);

  const eventsByBar = new Map<number, string[]>();
  for (const ev of structure.events) {
    const list = eventsByBar.get(ev.barIndex) || [];
    list.push(ev.type);
    eventsByBar.set(ev.barIndex, list);
  }
  const divsByBar = new Map<number, NqDivergenceEvent['kind']>();
  for (const d of divGraph.events) divsByBar.set(d.confirmedBarIndex, d.kind);

  let lastCandidate: NqReversalMatrixSummary['lastCandidate'] = null;

  for (let t = 0; t < n; t++) {
    const kPt = kernel.series[t];
    const mPt = mom.series[t];
    const fPt = flow.series[t];
    const sPt = structure.series[t];
    const vPt = vectorTrend.series[t];
    const safeAtr = Math.max(atr[t], arr.close[t] * 0.001);
    const barSpan = Math.max(arr.high[t] - arr.low[t], safeAtr * 0.1);
    const lowerWickRatio = (Math.min(arr.open[t], arr.close[t]) - arr.low[t]) / barSpan;
    const upperWickRatio = (arr.high[t] - Math.max(arr.open[t], arr.close[t])) / barSpan;

    // Look back up to 3 bars for recent confirmed sweep/div
    let hasBullSweep = false;
    let hasBearSweep = false;
    let hasBullChoch = false;
    let hasBearChoch = false;
    for (let j = Math.max(0, t - 3); j <= t; j++) {
      const evs = eventsByBar.get(j) || [];
      if (evs.includes('SWEEP_LOW')) hasBullSweep = true;
      if (evs.includes('SWEEP_HIGH')) hasBearSweep = true;
      if (evs.includes('CHOCH_UP')) hasBullChoch = true;
      if (evs.includes('CHOCH_DOWN')) hasBearChoch = true;
    }
    const recentDiv = divsByBar.get(t) ?? divsByBar.get(t - 1) ?? null;

    // 1) Esneme (20 pts)
    const botStretch = 20 * (0.7 * sigmoidUnit((-kPt.z - 0.9) / 1.6) + 0.3 * (arr.close[t] <= kPt.lower90 ? 1 : 0));
    const topStretch = 20 * (0.7 * sigmoidUnit((kPt.z - 0.9) / 1.6) + 0.3 * (arr.close[t] >= kPt.upper90 ? 1 : 0));

    // 2) Momentum (15 pts)
    const botMom = 15 * (0.55 * sigmoidUnit((-mPt.m - 0.25) / 0.65) + 0.45 * sigmoidUnit(mPt.velocity / 0.15));
    const topMom = 15 * (0.55 * sigmoidUnit((mPt.m - 0.25) / 0.65) + 0.45 * sigmoidUnit(-mPt.velocity / 0.15));

    // 3) Akış/Emilim (25 pts)
    const botDivFlow = recentDiv === 'REG_BULL' || recentDiv === 'CVD_BULL' ? 1 : 0;
    const topDivFlow = recentDiv === 'REG_BEAR' || recentDiv === 'CVD_BEAR' ? 1 : 0;
    const botFlow = 25 * clip(0.6 * fPt.absorbLong + 0.4 * botDivFlow, 0, 1);
    const topFlow = 25 * clip(0.6 * fPt.absorbShort + 0.4 * topDivFlow, 0, 1);

    // 4) Yapı/Seviye (25 pts)
    const supProx =
      sPt.activeSupport !== null ? sigmoidUnit(1 - Math.abs(arr.close[t] - sPt.activeSupport) / (1.5 * safeAtr)) : 0;
    const resProx =
      sPt.activeResistance !== null ? sigmoidUnit(1 - Math.abs(arr.close[t] - sPt.activeResistance) / (1.5 * safeAtr)) : 0;
    const botStruct = 25 * (0.45 * (hasBullSweep ? 1 : 0) + 0.35 * (kPt.reentry === 'BULL' ? 1 : 0) + 0.2 * supProx);
    const topStruct = 25 * (0.45 * (hasBearSweep ? 1 : 0) + 0.35 * (kPt.reentry === 'BEAR' ? 1 : 0) + 0.2 * resProx);

    // 5) Katılım/Hacim (15 pts)
    const rvolList = flow.series.map((p) => p.rvol);
    const rvolPct = rollingPercentile(rvolList, t, 80);
    const botPart = 15 * (0.6 * rvolPct + 0.4 * clip(lowerWickRatio * sigmoidUnit((fPt.rvol - 1) / 2), 0, 1));
    const topPart = 15 * (0.6 * rvolPct + 0.4 * clip(upperWickRatio * sigmoidUnit((fPt.rvol - 1) / 2), 0, 1));

    const bottomScore = Math.round(clip(botStretch + botMom + botFlow + botStruct + botPart, 0, 100));
    const topScore = Math.round(clip(topStretch + topMom + topFlow + topStruct + topPart, 0, 100));

    const isClosed = candles[t]?.isClosed ?? true;
    const adxVal = adx.adx[t] ?? 18;
    const diP = adx.diPlus[t] ?? 20;
    const diM = adx.diMinus[t] ?? 20;
    const adxBear = adxVal >= 24 && diM > diP * 1.25 && arr.close[t] < ema21Arr[t];
    const adxBull = adxVal >= 24 && diP > diM * 1.25 && arr.close[t] > ema21Arr[t];
    const strongDownTrend = vPt.trendScore <= -0.35 || adxBear;
    const strongUpTrend = vPt.trendScore >= 0.35 || adxBull;
    const isBullBar = arr.close[t] > arr.open[t] || lowerWickRatio >= 0.45;
    const isBearBar = arr.close[t] < arr.open[t] || upperWickRatio >= 0.45;
    let signal: NqReversalMatrixPoint['signal'] = null;
    let countertrendBlocked = false;

    if (isClosed && bottomScore >= cfg.setupThreshold && bottomScore > topScore + 8 && isBullBar) {
      if (strongDownTrend && (bottomScore < cfg.countertrendThreshold || (!hasBullChoch && arr.close[t] < ema21Arr[t]))) {
        countertrendBlocked = true;
      } else {
        signal = bottomScore >= cfg.strongThreshold ? 'GÜÇLÜ DİP' : 'DİP ADAYI';
        lastCandidate = { type: signal, time: candles[t].time, score: bottomScore, price: arr.close[t] };
      }
    } else if (isClosed && topScore >= cfg.setupThreshold && topScore > bottomScore + 8 && isBearBar) {
      if (strongUpTrend && (topScore < cfg.countertrendThreshold || (!hasBearChoch && arr.close[t] > ema21Arr[t]))) {
        countertrendBlocked = true;
      } else {
        signal = topScore >= cfg.strongThreshold ? 'GÜÇLÜ TEPE' : 'TEPE ADAYI';
        lastCandidate = { type: signal, time: candles[t].time, score: topScore, price: arr.close[t] };
      }
    }

    series.push({
      time: candles[t].time,
      topScore,
      bottomScore,
      netBias: bottomScore - topScore,
      signal,
      countertrendBlocked,
      families: {
        stretch: Math.round(Math.max(botStretch, topStretch)),
        momentum: Math.round(Math.max(botMom, topMom)),
        flow: Math.round(Math.max(botFlow, topFlow)),
        structure: Math.round(Math.max(botStruct, topStruct)),
        participation: Math.round(Math.max(botPart, topPart)),
      },
    });
  }

  const last = series[series.length - 1];
  return {
    series,
    currentTopScore: last.topScore,
    currentBottomScore: last.bottomScore,
    countertrendGateThreshold: cfg.countertrendThreshold,
    isUncalibratedScore: true,
    lastCandidate,
  };
}

export function computeNqPressureRadar(
  candles: Candle[],
  arr: SeriesArrays,
  derivatives?: DerivativesData | null
): NqPressureRadarSummary {
  const n = candles.length;
  const series: NqPressureRadarPoint[] = [];

  if (!derivatives || n === 0) {
    for (let i = 0; i < n; i++) {
      series.push({ time: candles[i].time, premiumPct: null, fundingBps: null, oiDeltaLog: null, crowdingZ: null });
    }
    return {
      series,
      oiPriceRegime: 'VERİ YOK',
      fundingRatePct: null,
      basisPct: null,
      fundingZScore: null,
      oiDeltaPct: null,
      takerBuySellRatio: null,
      completenessPct: 0,
      missingFields: ['Vadeli OI', 'Funding', 'Basis/Premium'],
      note: 'Canlı türev verisi yok — geçmiş barlar için eksik veri sahte sayıyla doldurulmaz.',
    };
  }

  const missingFields: string[] = [];
  let avail = 0;
  const total = 4;
  if (Number.isFinite(derivatives.fundingRate)) avail++;
  else missingFields.push('Funding');
  if (Number.isFinite(derivatives.basisPct)) avail++;
  else missingFields.push('Basis');
  if (Number.isFinite(derivatives.openInterestDeltaPct)) avail++;
  else missingFields.push('OI Δ');
  if (Number.isFinite(derivatives.takerBuySellRatio)) avail++;
  else missingFields.push('Taker Oranı');

  const lastClose = arr.close[n - 1] || 0;
  const prevClose = n >= 2 ? arr.close[n - 2] : lastClose;
  const priceUp = lastClose >= prevClose;
  const oiDeltaPct = Number.isFinite(derivatives.openInterestDeltaPct) ? derivatives.openInterestDeltaPct : null;

  let oiPriceRegime: NqOiPriceRegime = 'VERİ YOK';
  if (oiDeltaPct !== null) {
    if (priceUp && oiDeltaPct >= 0) oiPriceRegime = 'FİYAT↑ / OI↑ (YENİ POZİSYON)';
    else if (!priceUp && oiDeltaPct >= 0) oiPriceRegime = 'FİYAT↓ / OI↑ (YENİ POZİSYON)';
    else if (priceUp && oiDeltaPct < 0) oiPriceRegime = 'FİYAT↑ / OI↓ (KAPANIŞ)';
    else oiPriceRegime = 'FİYAT↓ / OI↓ (KAPANIŞ)';
  }

  // Only populate the final bar with real snapshot values (never fabricate historical derivatives!)
  const oiLogLast = oiDeltaPct !== null && oiDeltaPct > -99 ? Math.log(1 + oiDeltaPct / 100) : null;
  for (let i = 0; i < n; i++) {
    const isLast = i === n - 1;
    series.push({
      time: candles[i].time,
      premiumPct: isLast ? Number(derivatives.basisPct.toFixed(4)) : null,
      fundingBps: isLast ? Number((derivatives.fundingRate * 10000).toFixed(2)) : null,
      oiDeltaLog: isLast && oiLogLast !== null ? Number(oiLogLast.toFixed(4)) : null,
      crowdingZ: isLast ? Number(derivatives.fundingZScore.toFixed(2)) : null,
    });
  }

  return {
    series,
    oiPriceRegime,
    fundingRatePct: Number((derivatives.fundingRate * 100).toFixed(4)),
    basisPct: Number(derivatives.basisPct.toFixed(4)),
    fundingZScore: Number(derivatives.fundingZScore.toFixed(2)),
    oiDeltaPct: oiDeltaPct !== null ? Number(oiDeltaPct.toFixed(2)) : null,
    takerBuySellRatio: Number(derivatives.takerBuySellRatio.toFixed(3)),
    completenessPct: Math.round((avail / total) * 100),
    missingFields,
    note: 'Türev/OI geçmişi yalnızca anlık canlı pencereden raporlanır (tarihsel olmayan seriler uydurulmaz).',
  };
}

export function computeNqImpulseCompression(
  candles: Candle[],
  arr: SeriesArrays,
  atrFast: Float64Array,
  atrSlow: Float64Array,
  compression: NqCompressionCorridorSummary,
  adxRes?: ReturnType<typeof calcADX>,
  ema21?: Float64Array,
  cmf?: Float64Array
): NqImpulseCompressionSummary {
  const n = candles.length;
  const series: NqImpulseCompressionPoint[] = [];
  if (n === 0) {
    return { series, currentComposite: 0, currentVolAccel: 0, currentPhase: 'NÖTR' };
  }

  const adx = adxRes ?? calcADX(arr.high, arr.low, arr.close, 14);
  const ema21Arr = ema21 ?? calcEMA(arr.close, 21);
  const cmfArr = cmf ?? calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);

  const logRet = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    logRet[i] = arr.close[i - 1] > 1e-12 && arr.close[i] > 1e-12 ? Math.log(arr.close[i] / arr.close[i - 1]) : 0;
  }
  const ema3Ret = new Float64Array(n);
  const k = 2 / (3 + 1);
  ema3Ret[0] = logRet[0];
  for (let i = 1; i < n; i++) ema3Ret[i] = logRet[i] * k + ema3Ret[i - 1] * (1 - k);

  const impArr = new Float64Array(n);
  let prevComposite = 0;
  let prevPhase: NqImpulsePhase = 'NÖTR';
  let lastBullIdx = -99;
  let lastBearIdx = -99;
  let lastSqzIdx = -99;
  let lastSignal: NqImpulseCompressionSummary['lastSignal'] = null;
  let lastSignalIdx = -1;

  for (let t = 0; t < n; t++) {
    const isClosed = candles[t]?.isClosed ?? true;
    const pastRets: number[] = [];
    for (let j = Math.max(1, t - 99); j <= t; j++) pastRets.push(logRet[j]);
    const rScale = robustScale(pastRets);
    const impulse = rScale !== null && rScale > 1e-12 ? clip(ema3Ret[t] / rScale, -5, 5) : 0;
    impArr[t] = impulse;
    const acc = t >= 2 ? impulse - impArr[t - 2] : 0;
    const volAccel = atrSlow[t] > 1e-12 && atrFast[t] > 1e-12 ? Math.log(atrFast[t] / atrSlow[t]) : 0;

    // Causal linear slope over 10 bars normalized by ATR
    const regLen = Math.min(10, t + 1);
    let squeezeSlopeAtr = 0;
    if (regLen >= 3) {
      const start = t - regLen + 1;
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let j = 0; j < regLen; j++) {
        sx += j;
        sy += arr.close[start + j];
        sxx += j * j;
        sxy += j * arr.close[start + j];
      }
      const denom = regLen * sxx - sx * sx;
      const slope = denom > 1e-12 ? (regLen * sxy - sx * sy) / denom : 0;
      const safeAtr = Math.max(atrFast[t], arr.close[t] * 0.001);
      squeezeSlopeAtr = clip(slope / safeAtr, -2, 2);
    }

    const composite =
      median([tanhSafe(impulse), tanhSafe(acc), tanhSafe(squeezeSlopeAtr * 1.4)]) ?? 0;

    const compState = compression.series[t]?.state ?? 'NORMAL';
    let phase: NqImpulsePhase = 'NÖTR';
    if (compState === 'FAILED_BREAKOUT_UP' || compState === 'FAILED_BREAKOUT_DOWN') {
      phase = 'BAŞARISIZ KIRILIM';
    } else if (compState === 'SQUEEZE') {
      phase = 'SIKIŞMA';
    } else if (volAccel > 0.08 && Math.abs(composite) >= 0.25) {
      phase = 'İMPULS GENİŞLEMESİ';
    } else if (Math.abs(impulse) > 0.5 && Math.sign(acc) !== Math.sign(impulse)) {
      phase = 'MOMENTUM YAVAŞLAMASI';
    }

    const adxVal = adx.adx[t] ?? 18;
    const diP = adx.diPlus[t] ?? 20;
    const diM = adx.diMinus[t] ?? 20;
    const strongBear = adxVal >= 24 && diM > diP * 1.25 && arr.close[t] < ema21Arr[t];
    const strongBull = adxVal >= 24 && diP > diM * 1.25 && arr.close[t] > ema21Arr[t];
    const isBullCandle = arr.close[t] > arr.open[t];
    const isBearCandle = arr.close[t] < arr.open[t];

    let signal: NqImpulseCompressionPoint['signal'] = null;
    if (isClosed && t >= 24) {
      const canBull = t - lastBullIdx >= 13 && t - lastBearIdx >= 8;
      const canBear = t - lastBearIdx >= 13 && t - lastBullIdx >= 8;
      if (
        canBull &&
        isBullCandle &&
        (!strongBear || arr.close[t] > ema21Arr[t]) &&
        ((prevPhase === 'SIKIŞMA' && composite > 0.28) || (prevComposite <= 0.34 && composite > 0.40 && volAccel > 0.02))
      ) {
        signal = 'PATLAMA AL';
        lastBullIdx = t;
      } else if (
        canBear &&
        isBearCandle &&
        (!strongBull || arr.close[t] < ema21Arr[t]) &&
        ((prevPhase === 'SIKIŞMA' && composite < -0.28) || (prevComposite >= -0.34 && composite < -0.40 && volAccel > 0.02))
      ) {
        signal = 'PATLAMA SAT';
        lastBearIdx = t;
      } else if (
        canBull &&
        isBullCandle &&
        composite <= -0.66 &&
        acc > 0.35 &&
        (!strongBear || (arr.close[t] > ema21Arr[t] && cmfArr[t] > 0))
      ) {
        signal = 'DİP AL';
        lastBullIdx = t;
      } else if (
        canBear &&
        isBearCandle &&
        composite >= 0.66 &&
        acc < -0.35 &&
        (!strongBull || (arr.close[t] < ema21Arr[t] && cmfArr[t] < 0))
      ) {
        signal = 'TEPE SAT';
        lastBearIdx = t;
      } else if (phase === 'SIKIŞMA' && prevPhase !== 'SIKIŞMA' && t - lastSqzIdx >= 18) {
        signal = 'SIKIŞMA';
        lastSqzIdx = t;
      }
      if (signal) {
        lastSignal = { type: signal, time: candles[t].time, barsAgo: 0 };
        lastSignalIdx = t;
      }
    }
    prevComposite = composite;
    prevPhase = phase;

    series.push({
      time: candles[t].time,
      impulse: Number(impulse.toFixed(4)),
      acc: Number(acc.toFixed(4)),
      volAccel: Number(volAccel.toFixed(4)),
      squeezeSlopeAtr: Number(squeezeSlopeAtr.toFixed(4)),
      composite: Number(composite.toFixed(4)),
      phase,
      signal,
    });
  }

  if (lastSignal && lastSignalIdx >= 0) {
    lastSignal = {
      ...lastSignal,
      barsAgo: Math.max(0, series.length - 1 - lastSignalIdx),
    };
  }

  const last = series[series.length - 1];
  return {
    series,
    currentComposite: last.composite,
    currentVolAccel: last.volAccel,
    currentPhase: last.phase,
    lastSignal,
  };
}

export function computeNqProbabilityCompass(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  er: Float64Array,
  kernel: NqKernelFusionSummary,
  mom: NqMomentumVectorSummary,
  flow: NqFlowPulseSummary,
  regime: MarketRegime,
  minSamples = NEXUS_CONFIG.nq4.compass.minSamples
): NqProbabilityCompassSummary {
  const n = candles.length;
  const series: NqProbabilityCompassPoint[] = [];
  const cfg = NEXUS_CONFIG.nq4.compass;
  const H = cfg.horizonBars;

  if (n === 0) {
    return {
      series,
      currentPNetWin: null,
      currentPTpFirst: null,
      similarSamples: 0,
      effectiveSamples: 0,
      minRequiredSamples: minSamples,
      isInsufficientSample: true,
      regime,
      statusLabel: `YETERSİZ ÖRNEKLEM (N=0/${minSamples})`,
    };
  }

  // Precompute strictly causal per-bar outcome labels that only become KNOWN at bar j + H <= t!
  // For bar j: if net direction bias of mom[j] >= 0 -> test long triple barrier within [j+1..j+H], else short
  const outcomeNetWin = new Int8Array(n); // 1 = win, -1 = loss, 0 = timeout/BE
  const outcomeTpFirst = new Int8Array(n); // 1 = TP before SL, 0 = otherwise

  for (let j = 0; j + H < n; j++) {
    const entry = arr.close[j];
    const safeAtr = Math.max(atr[j], entry * 0.001);
    const isLong = (mom.series[j]?.m ?? 0) >= 0;
    const tp = isLong ? entry + cfg.tpAtrMult * safeAtr : entry - cfg.tpAtrMult * safeAtr;
    const sl = isLong ? entry - cfg.slAtrMult * safeAtr : entry + cfg.slAtrMult * safeAtr;
    let res: 1 | -1 | 0 = 0;
    for (let f = 1; f <= H; f++) {
      const hi = arr.high[j + f];
      const lo = arr.low[j + f];
      if (isLong) {
        if (lo <= sl) {
          res = -1;
          break;
        }
        if (hi >= tp) {
          res = 1;
          break;
        }
      } else {
        if (hi >= sl) {
          res = -1;
          break;
        }
        if (lo <= tp) {
          res = 1;
          break;
        }
      }
    }
    if (res === 1) {
      outcomeTpFirst[j] = 1;
      outcomeNetWin[j] = 1;
    } else if (res === -1) {
      outcomeNetWin[j] = -1;
    } else {
      const endR = isLong
        ? (arr.close[j + H] - entry) / (cfg.slAtrMult * safeAtr)
        : (entry - arr.close[j + H]) / (cfg.slAtrMult * safeAtr);
      outcomeNetWin[j] = endR - cfg.costR > 0.05 ? 1 : -1;
    }
  }

  // Feature matrix: [z, m, imbalance, er, slopeAtr]
  const featZ = kernel.series.map((p) => p.z);
  const featM = mom.series.map((p) => p.m);
  const featImb = flow.series.map((p) => p.imbalance);
  const featSlope = kernel.series.map((p) => p.slopeAtr);

  const warmup = 40;

  for (let t = 0; t < n; t++) {
    // Strictly matured past bars ONLY: j <= t - H
    const maxPast = t - H;
    if (t < warmup || maxPast - warmup < minSamples) {
      series.push({
        time: candles[t].time,
        pNetWin: null,
        pTpFirst: null,
        sampleCount: 0,
        effectiveSamples: 0,
        isInsufficientSample: true,
      });
      continue;
    }

    // Past-only feature scales (t-250..t-1)
    const pastStart = Math.max(warmup, t - 250);
    const scaleZ = Math.max(0.5, robustScale(featZ.slice(pastStart, t)) ?? 1);
    const scaleM = Math.max(0.2, robustScale(featM.slice(pastStart, t)) ?? 0.45);
    const scaleImb = Math.max(0.15, robustScale(featImb.slice(pastStart, t)) ?? 0.35);
    const scaleEr = 0.25;
    const scaleSlope = Math.max(0.2, robustScale(featSlope.slice(pastStart, t)) ?? 0.4);

    const cand: { idx: number; dist: number; weight: number }[] = [];
    for (let j = pastStart; j <= maxPast; j++) {
      // Only compare same directional family sign to avoid flipping direction arbitrarily
      if (Math.sign(featM[j]) !== Math.sign(featM[t]) && Math.abs(featM[t]) > 0.1) continue;
      const dist =
        Math.log(1 + Math.abs(featZ[t] - featZ[j]) / scaleZ) +
        Math.log(1 + Math.abs(featM[t] - featM[j]) / scaleM) +
        Math.log(1 + Math.abs(featImb[t] - featImb[j]) / scaleImb) +
        Math.log(1 + Math.abs((er[t] || 0) - (er[j] || 0)) / scaleEr) +
        Math.log(1 + Math.abs(featSlope[t] - featSlope[j]) / scaleSlope);
      const decay = Math.exp(-(t - j) / 240);
      const weight = (1 / (1 + dist * dist)) * decay;
      cand.push({ idx: j, dist, weight });
    }

    cand.sort((a, b) => a.dist - b.dist);

    // Decluster: prevent picking consecutive bars from the exact same event
    const selected: typeof cand = [];
    for (const c of cand) {
      if (selected.length >= cfg.kMax) break;
      if (selected.some((s) => Math.abs(s.idx - c.idx) < 3)) continue;
      selected.push(c);
    }

    if (selected.length < minSamples) {
      series.push({
        time: candles[t].time,
        pNetWin: null,
        pTpFirst: null,
        sampleCount: selected.length,
        effectiveSamples: selected.length,
        isInsufficientSample: true,
      });
      continue;
    }

    let wSum = 0;
    let wSqSum = 0;
    let winNum = 0;
    let tpNum = 0;
    for (const s of selected) {
      wSum += s.weight;
      wSqSum += s.weight * s.weight;
      if (outcomeNetWin[s.idx] === 1) winNum += s.weight;
      if (outcomeTpFirst[s.idx] === 1) tpNum += s.weight;
    }
    const nEff = wSqSum > 1e-12 ? Math.round((wSum * wSum) / wSqSum) : 0;
    if (nEff < Math.floor(minSamples * 0.6)) {
      series.push({
        time: candles[t].time,
        pNetWin: null,
        pTpFirst: null,
        sampleCount: selected.length,
        effectiveSamples: nEff,
        isInsufficientSample: true,
      });
      continue;
    }

    series.push({
      time: candles[t].time,
      pNetWin: Number(clip(winNum / Math.max(wSum, 1e-12), 0, 1).toFixed(4)),
      pTpFirst: Number(clip(tpNum / Math.max(wSum, 1e-12), 0, 1).toFixed(4)),
      sampleCount: selected.length,
      effectiveSamples: nEff,
      isInsufficientSample: false,
    });
  }

  const last = series[series.length - 1];
  const statusLabel = last.isInsufficientSample
    ? `YETERSİZ ÖRNEKLEM (N=${last.sampleCount}/${minSamples})`
    : `Benzer Geçmiş P≈%${Math.round((last.pNetWin ?? 0) * 100)} (N=${last.sampleCount}, Neff=${last.effectiveSamples})`;

  return {
    series,
    currentPNetWin: last.pNetWin,
    currentPTpFirst: last.pTpFirst,
    similarSamples: last.sampleCount,
    effectiveSamples: last.effectiveSamples,
    minRequiredSamples: minSamples,
    isInsufficientSample: last.isInsufficientSample,
    regime,
    statusLabel,
  };
}

export interface NqSuiteContext {
  macroBiasNorm?: number;
  htfDir4H?: TrendDirection;
  htfDir1D?: TrendDirection;
  liquidityPulseScore?: number;
  scannerBreadthNorm?: number;
}

export function computeNqSuite(
  candles: Candle[],
  derivatives?: DerivativesData | null,
  regime: MarketRegime = 'RANGE',
  context?: NqSuiteContext
): NqSuiteOutput {
  const arr = candlesToArrays(candles);
  const atr14 = calcATR(arr.high, arr.low, arr.close, 14);
  const atrFast = calcATR(arr.high, arr.low, arr.close, NEXUS_CONFIG.nq4.utFusion.atrFast);
  const atrSlow = calcATR(arr.high, arr.low, arr.close, NEXUS_CONFIG.nq4.utFusion.atrSlow);
  const ema9 = calcEMA(arr.close, 9);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const ema200 = calcEMA(arr.close, 200);
  const hull = calcHullSuite(arr.close, 55);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const bb = calcBollinger(arr.close, 20, 2.0);
  const kc = calcKeltner(arr.high, arr.low, arr.close, 20, 1.5);
  const rvol = calcRVOL(arr.volume, 20);
  const rsi = calcRSI(arr.close, 14);
  const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const sqz = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);
  const qqeMod = computeQQEMod(candles, arr);
  const stcSum = computeSchaffTrendCycle(candles, arr);
  const tdiSum = computeTdiPro(candles, arr);
  const flowPulse = computeNqFlowPulse(candles, arr, atr14, derivatives, adxRes, ema21, cmf);
  const ichimokuFusion = computeNqIchimokuFusion(candles, arr, atr14, rvol, qqeMod, sqz, {
    flowScores: flowPulse.series.map((p) => p.flowScore ?? 0),
    macroBiasNorm: context?.macroBiasNorm,
    htfDir4H: context?.htfDir4H,
    htfDir1D: context?.htfDir1D,
    liquidityPulseScore: context?.liquidityPulseScore,
  });

  const stcArr = stcSum.series.map((p) => p.stc);
  const tdiSpreadArr = tdiSum.series.map((p) => p.rsiPl - p.tsl);

  const tempoClock = computeTempoClock(candles, arr, atr14);
  const erArr = new Float64Array(tempoClock.map((p) => p.er));

  const kernelFusion = computeNqKernelFusionPro(candles, arr, tempoClock, atr14);
  const utFusionX = computeNqUtFusionX(candles, arr, tempoClock, atrFast, atrSlow);
  const structureAtlas = computeNqStructureAtlas(candles, arr, atr14);
  const vectorTrend = computeNqVectorTrend(
    candles,
    arr,
    atr14,
    ema9,
    ema21,
    ema50,
    ema200,
    hull.mhull,
    st.direction,
    adxRes.diPlus,
    adxRes.diMinus,
    adxRes.adx,
    structureAtlas
  );
  const compressionCorridor = computeNqCompressionCorridor(
    candles,
    arr,
    atr14,
    bb.upper,
    bb.lower,
    bb.widthPct,
    kc.upper,
    kc.lower,
    rvol
  );

  const momentumVector = computeNqMomentumVector(
    candles,
    arr,
    atr14,
    rsi,
    wt.wt1,
    macd.hist,
    stcArr,
    tdiSpreadArr,
    adxRes,
    ema21,
    cmf
  );
  const divergenceGraph = computeNqDivergenceGraph(
    candles,
    arr,
    atr14,
    structureAtlas,
    momentumVector,
    flowPulse
  );
  const reversalMatrix = computeNqReversalMatrix(
    candles,
    arr,
    atr14,
    kernelFusion,
    vectorTrend,
    structureAtlas,
    flowPulse,
    momentumVector,
    divergenceGraph,
    adxRes,
    ema21
  );
  const pressureRadar = computeNqPressureRadar(candles, arr, derivatives);
  const impulseCompression = computeNqImpulseCompression(
    candles,
    arr,
    atrFast,
    atrSlow,
    compressionCorridor,
    adxRes,
    ema21,
    cmf
  );

  // Derive causal regime tag if default
  const lastChop = chop[candles.length - 1] ?? 50;
  const lastAdx = adxRes.adx[candles.length - 1] ?? 0;
  const derivedRegime: MarketRegime =
    compressionCorridor.isSqueeze
      ? 'RANGE'
      : lastAdx >= 23 && lastChop < 55
      ? 'TREND'
      : lastChop > 61.8
      ? 'CHOP'
      : regime;

  const probabilityCompass = computeNqProbabilityCompass(
    candles,
    arr,
    atr14,
    erArr,
    kernelFusion,
    momentumVector,
    flowPulse,
    derivedRegime
  );

  return {
    tempoClock,
    kernelFusion,
    utFusionX,
    vectorTrend,
    structureAtlas,
    compressionCorridor,
    reversalMatrix,
    flowPulse,
    momentumVector,
    divergenceGraph,
    pressureRadar,
    impulseCompression,
    probabilityCompass,
    ichimokuFusion,
  };
}
