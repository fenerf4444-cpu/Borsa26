import {
  Candle,
  NqCompressionCorridorPoint,
  NqCompressionCorridorSummary,
  NqConfirmedPivotEvent,
  NqKernelFusionPoint,
  NqKernelFusionSummary,
  NqStructureAtlasPoint,
  NqStructureAtlasSummary,
  NqStructureEvent,
  NqTempoClockPoint,
  NqTrendPhase,
  NqUtFusionXPoint,
  NqUtFusionXSummary,
  NqVectorTrendPoint,
  NqVectorTrendSummary,
} from '../types/nexus';
import { NEXUS_CONFIG } from '../config/nexusConfig';
import { SeriesArrays } from './indicators';
import { calcKamaCausal, clip, median, quantile, robustScale, rollingPercentile } from './nqCore';

function causalRqKernelAt(src: Float64Array, t: number, h: number, alpha: number, maxLookback: number): number {
  const L = Math.min(t + 1, Math.max(4, maxLookback));
  const denomCoeff = 2 * alpha * h * h;
  let wSum = 0;
  let valSum = 0;
  for (let i = 0; i < L; i++) {
    const w = Math.pow(1 + (i * i) / denomCoeff, -alpha);
    wSum += w;
    valSum += w * src[t - i];
  }
  return wSum > 1e-12 ? valSum / wSum : src[t];
}

export function computeNqKernelFusionPro(
  candles: Candle[],
  arr: SeriesArrays,
  tempo: NqTempoClockPoint[],
  atr: Float64Array,
  qWindow = NEXUS_CONFIG.nq4.kernel.qWindow
): NqKernelFusionSummary {
  const n = candles.length;
  const series: NqKernelFusionPoint[] = [];
  if (n === 0) {
    return { series, currentZ: 0, currentStretchScore: 0, currentBandWidthPct: 0, lastReentry: null };
  }

  const cfg = NEXUS_CONFIG.nq4.kernel;
  const hlc3 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    hlc3[i] = (arr.high[i] + arr.low[i] + arr.close[i]) / 3;
  }
  const kama = calcKamaCausal(hlc3, 10, cfg.kamaFast, cfg.kamaSlow);

  const baseArr = new Float64Array(n);
  const predArr = new Float64Array(n);
  const residArr = new Float64Array(n);

  let lastReentry: NqKernelFusionSummary['lastReentry'] = null;

  for (let t = 0; t < n; t++) {
    const er = tempo[t]?.er ?? 0;
    const speed = tempo[t]?.speed ?? 0.5;
    const hFast = clip(cfg.hFastBase + (1 - speed) * 4, 4, 10);
    const hSlow = clip(cfg.hSlowBase + (1 - speed) * 8, 12, 28);
    const lookback = Math.ceil(4 * hSlow);

    const kFast = causalRqKernelAt(hlc3, t, hFast, cfg.alpha, lookback);
    const kSlow = causalRqKernelAt(hlc3, t, hSlow, cfg.alpha, lookback);
    const g = clip(0.15 + 0.70 * er, 0.15, 0.85);
    baseArr[t] = 0.8 * (g * kFast + (1 - g) * kSlow) + 0.2 * kama[t];

    if (t === 0) {
      predArr[t] = baseArr[t];
    } else if (t === 1) {
      predArr[t] = baseArr[0];
    } else {
      const atrPrev = Math.max(atr[t - 1], arr.close[t - 1] * 0.001);
      const slopeStep = clip(baseArr[t - 1] - baseArr[t - 2], -0.5 * atrPrev, 0.5 * atrPrev);
      predArr[t] = baseArr[t - 1] + slopeStep;
    }

    residArr[t] = arr.close[t] - predArr[t];

    // Strictly past residuals [max(0, t - qWindow) .. t - 1]
    const posPast: number[] = [];
    const negPast: number[] = [];
    const absPast: number[] = [];
    const startPast = Math.max(0, t - qWindow);
    for (let j = startPast; j < t; j++) {
      const e = residArr[j];
      absPast.push(e);
      if (e > 0) posPast.push(e);
      else if (e < 0) negPast.push(-e);
    }

    const atrFloor = Math.max(t > 0 ? atr[t - 1] : atr[0], arr.close[t] * 0.001) * 0.25;
    const posQ90 = Math.max(atrFloor * 2.2, quantile(posPast, 0.9) ?? atrFloor * 3.5);
    const posQ97 = Math.max(posQ90 * 1.15, quantile(posPast, 0.97) ?? posQ90 * 1.45);
    const negQ90 = Math.max(atrFloor * 2.2, quantile(negPast, 0.9) ?? atrFloor * 3.5);
    const negQ97 = Math.max(negQ90 * 1.15, quantile(negPast, 0.97) ?? negQ90 * 1.45);

    const upper90 = predArr[t] + posQ90;
    const upper97 = predArr[t] + posQ97;
    const lower90 = predArr[t] - negQ90;
    const lower97 = predArr[t] - negQ97;

    const madScale = robustScale(absPast);
    const zScale = Math.max(atrFloor * 1.8, madScale ?? atrFloor * 2.4);
    const z = clip((arr.close[t] - predArr[t]) / zScale, -6, 6);
    const atrSafe = Math.max(atr[t], arr.close[t] * 0.001);
    const slopeAtr = t >= 3 ? clip((baseArr[t] - baseArr[t - 3]) / (3 * atrSafe), -2, 2) : 0;
    const bandWidthPct = predArr[t] > 1e-12 ? ((upper90 - lower90) / predArr[t]) * 100 : 0;
    const stretchScore = Math.round(clip((Math.abs(z) - 0.5) / 2.5, 0, 1) * 100);

    let reentry: 'BULL' | 'BEAR' | null = null;
    if (t >= 15) {
      const prevPt = series[t - 1];
      if (arr.close[t - 1] < prevPt.lower90 && arr.close[t] >= lower90 && arr.close[t] > arr.close[t - 1]) {
        reentry = 'BULL';
        lastReentry = { type: 'BULL', time: candles[t].time, price: arr.close[t] };
      } else if (arr.close[t - 1] > prevPt.upper90 && arr.close[t] <= upper90 && arr.close[t] < arr.close[t - 1]) {
        reentry = 'BEAR';
        lastReentry = { type: 'BEAR', time: candles[t].time, price: arr.close[t] };
      }
    }

    const prevBw = t >= 10 ? series[t - 10].bandWidthPct : bandWidthPct;
    const expansion = t >= 10 && prevBw > 0 && bandWidthPct > prevBw * 1.35;

    series.push({
      time: candles[t].time,
      base: baseArr[t],
      pred: predArr[t],
      upper90,
      lower90,
      upper97,
      lower97,
      z: Number(z.toFixed(3)),
      slopeAtr: Number(slopeAtr.toFixed(3)),
      bandWidthPct: Number(bandWidthPct.toFixed(3)),
      stretchScore,
      reentry,
      expansion,
    });
  }

  const last = series[series.length - 1];
  return {
    series,
    currentZ: last.z,
    currentStretchScore: last.stretchScore,
    currentBandWidthPct: last.bandWidthPct,
    lastReentry,
  };
}

export function computeNqUtFusionX(
  candles: Candle[],
  arr: SeriesArrays,
  tempo: NqTempoClockPoint[],
  atrFast: Float64Array,
  atrSlow: Float64Array
): NqUtFusionXSummary {
  const n = candles.length;
  const series: NqUtFusionXPoint[] = [];
  if (n === 0) {
    return { series, fastDir: 1, slowDir: 1, flipRatePer100: 0, lastConfirmed: null };
  }

  const cfg = NEXUS_CONFIG.nq4.utFusion;
  let fastStop = arr.close[0];
  let slowStop = arr.close[0];
  let fastDir: 1 | -1 = 1;
  let slowDir: 1 | -1 = 1;
  let chLong = arr.high[0] - cfg.chandelierMult * atrSlow[0];
  let chShort = arr.low[0] + cfg.chandelierMult * atrSlow[0];

  let slowFlips = 0;
  let lastSlowFlipIdx = -99;
  let lastConfirmed: NqUtFusionXSummary['lastConfirmed'] = null;

  for (let t = 0; t < n; t++) {
    const qVol = tempo[t]?.qVol ?? 0.5;
    const er = tempo[t]?.er ?? 0.3;
    const aFast = clip(1.3 + 0.9 * qVol + 0.7 * (1 - er), 1.2, 3.2);
    const aSlow = clip(2.4 + 1.1 * qVol + 0.8 * (1 - er), 2.2, 4.5);

    const lossF = aFast * atrFast[t];
    const lossS = aSlow * atrSlow[t];
    const deadband = cfg.deadbandAtr * atrFast[t];

    const c = arr.close[t];
    const cPrev = t > 0 ? arr.close[t - 1] : c;

    if (t > 0) {
      const prevFast = fastStop;
      if (c > prevFast && cPrev > prevFast) {
        fastStop = Math.max(prevFast, c - lossF);
        fastDir = 1;
      } else if (c < prevFast && cPrev < prevFast) {
        fastStop = Math.min(prevFast, c + lossF);
        fastDir = -1;
      } else if (c > prevFast + deadband) {
        fastStop = c - lossF;
        fastDir = 1;
      } else if (c < prevFast - deadband) {
        fastStop = c + lossF;
        fastDir = -1;
      }

      const prevSlow = slowStop;
      if (c > prevSlow && cPrev > prevSlow) {
        slowStop = Math.max(prevSlow, c - lossS);
        slowDir = 1;
      } else if (c < prevSlow && cPrev < prevSlow) {
        slowStop = Math.min(prevSlow, c + lossS);
        slowDir = -1;
      } else if (c > prevSlow + deadband) {
        slowStop = c - lossS;
        slowDir = 1;
      } else if (c < prevSlow - deadband) {
        slowStop = c + lossS;
        slowDir = -1;
      }
    } else {
      fastStop = c - lossF;
      slowStop = c - lossS;
    }

    // Causal Chandelier Exit (N = 22, k = 3) with monotonic ratcheting on confirmed slowDir
    const chStart = Math.max(0, t - cfg.chandelierLen + 1);
    let maxH = arr.high[chStart];
    let minL = arr.low[chStart];
    for (let j = chStart + 1; j <= t; j++) {
      if (arr.high[j] > maxH) maxH = arr.high[j];
      if (arr.low[j] < minL) minL = arr.low[j];
    }
    const rawChLong = maxH - cfg.chandelierMult * atrSlow[t];
    const rawChShort = minL + cfg.chandelierMult * atrSlow[t];

    if (t === 0) {
      chLong = rawChLong;
      chShort = rawChShort;
    } else {
      const prevSlowDir = series[t - 1].slowDir;
      chLong = slowDir === 1 && prevSlowDir === 1 ? Math.max(chLong, rawChLong) : rawChLong;
      chShort = slowDir === -1 && prevSlowDir === -1 ? Math.min(chShort, rawChShort) : rawChShort;
    }

    let preSignal: 'PRE_AL' | 'PRE_SAT' | null = null;
    let confirmedSignal: 'AL' | 'SAT' | null = null;
    if (t >= 25) {
      const prevFastDir = series[t - 1].fastDir;
      const prevSlowDir = series[t - 1].slowDir;
      if (prevFastDir === -1 && fastDir === 1) preSignal = 'PRE_AL';
      else if (prevFastDir === 1 && fastDir === -1) preSignal = 'PRE_SAT';

      if (prevSlowDir === -1 && slowDir === 1 && fastDir === 1 && t - lastSlowFlipIdx >= 8) {
        confirmedSignal = 'AL';
        slowFlips++;
        lastSlowFlipIdx = t;
        lastConfirmed = { type: 'AL', time: candles[t].time, price: c };
      } else if (prevSlowDir === 1 && slowDir === -1 && fastDir === -1 && t - lastSlowFlipIdx >= 8) {
        confirmedSignal = 'SAT';
        slowFlips++;
        lastSlowFlipIdx = t;
        lastConfirmed = { type: 'SAT', time: candles[t].time, price: c };
      }
    }

    series.push({
      time: candles[t].time,
      fastStop,
      slowStop,
      chandelierLong: chLong,
      chandelierShort: chShort,
      fastDir,
      slowDir,
      preSignal,
      confirmedSignal,
    });
  }

  const effectiveBars = Math.max(1, n - 25);
  return {
    series,
    fastDir,
    slowDir,
    flipRatePer100: Number(((slowFlips / effectiveBars) * 100).toFixed(2)),
    lastConfirmed,
  };
}

export function computeNqStructureAtlas(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  leftBars = NEXUS_CONFIG.nq4.structure.pivotLeft,
  rightBars = NEXUS_CONFIG.nq4.structure.pivotRight
): NqStructureAtlasSummary {
  const n = candles.length;
  const series: NqStructureAtlasPoint[] = [];
  const pivots: NqConfirmedPivotEvent[] = [];
  const events: NqStructureEvent[] = [];

  if (n === 0) {
    return {
      series,
      pivots,
      events,
      currentPoc: null,
      currentVah: null,
      currentVal: null,
      currentAvwap: null,
      nearestSupport: null,
      nearestResistance: null,
    };
  }

  const cfg = NEXUS_CONFIG.nq4.structure;
  let activeSupport: number | null = null;
  let activeResistance: number | null = null;
  let activeAnchorIdx: number | null = null;
  let structDir: 1 | -1 | 0 = 0;
  let brokenResPrice: number | null = null;
  let brokenSupPrice: number | null = null;
  let lastSweepLowIdx = -99;
  let lastSweepHighIdx = -99;

  for (let t = 0; t < n; t++) {
    const safeAtr = Math.max(atr[t], arr.close[t] * 0.001);

    // Strictly causal pivot confirmation: pivotIdx = t - rightBars
    const pIdx = t - rightBars;
    if (pIdx >= leftBars) {
      let isHigh = true;
      let isLow = true;
      for (let j = pIdx - leftBars; j < pIdx; j++) {
        if (arr.high[j] >= arr.high[pIdx]) isHigh = false;
        if (arr.low[j] <= arr.low[pIdx]) isLow = false;
      }
      for (let j = pIdx + 1; j <= pIdx + rightBars; j++) {
        if (arr.high[j] > arr.high[pIdx]) isHigh = false;
        if (arr.low[j] < arr.low[pIdx]) isLow = false;
      }

      if (isHigh) {
        activeResistance = arr.high[pIdx];
        brokenResPrice = null;
        activeAnchorIdx = pIdx;
        pivots.push({
          kind: 'HIGH',
          pivotTime: candles[pIdx].time,
          pivotIndex: pIdx,
          confirmedTime: candles[t].time,
          confirmedIndex: t,
          price: arr.high[pIdx],
          lagBars: rightBars,
        });
      }
      if (isLow) {
        activeSupport = arr.low[pIdx];
        brokenSupPrice = null;
        activeAnchorIdx = pIdx;
        pivots.push({
          kind: 'LOW',
          pivotTime: candles[pIdx].time,
          pivotIndex: pIdx,
          confirmedTime: candles[t].time,
          confirmedIndex: t,
          price: arr.low[pIdx],
          lagBars: rightBars,
        });
      }
    }

    // Causal AVWAP from currently confirmed pivot forward up to t (zero backdating into prior series)
    let avwap: number | null = null;
    if (activeAnchorIdx !== null) {
      let pvSum = 0;
      let vSum = 0;
      for (let k = activeAnchorIdx; k <= t; k++) {
        const typ = (arr.high[k] + arr.low[k] + arr.close[k]) / 3;
        const vol = Math.max(0, arr.volume[k]);
        pvSum += typ * vol;
        vSum += vol;
      }
      if (vSum > 1e-12) avwap = pvSum / vSum;
    }

    // Causal rolling 120-bar deterministic OHLCV Volume Profile (POC / 70% Value Area)
    const vpStart = Math.max(0, t - 119);
    let vpMin = arr.low[vpStart];
    let vpMax = arr.high[vpStart];
    for (let k = vpStart + 1; k <= t; k++) {
      if (arr.low[k] < vpMin) vpMin = arr.low[k];
      if (arr.high[k] > vpMax) vpMax = arr.high[k];
    }
    let poc: number | null = null;
    let vah: number | null = null;
    let val: number | null = null;
    const binsCount = cfg.volumeProfileBins;
    const vpSpan = vpMax - vpMin;
    if (vpSpan > 1e-12 && t - vpStart >= 5) {
      const bins = new Float64Array(binsCount);
      const binSize = vpSpan / binsCount;
      let totalVol = 0;
      for (let k = vpStart; k <= t; k++) {
        const typ = (arr.high[k] + arr.low[k] + arr.close[k]) / 3;
        const idx = Math.min(binsCount - 1, Math.max(0, Math.floor((typ - vpMin) / binSize)));
        const vol = Math.max(0, arr.volume[k]);
        bins[idx] += vol;
        totalVol += vol;
      }
      if (totalVol > 1e-12) {
        let pocIdx = 0;
        for (let b = 1; b < binsCount; b++) {
          if (bins[b] > bins[pocIdx]) pocIdx = b;
        }
        poc = vpMin + (pocIdx + 0.5) * binSize;
        let vaVol = bins[pocIdx];
        let loB = pocIdx;
        let hiB = pocIdx;
        while (vaVol < totalVol * 0.7 && (loB > 0 || hiB < binsCount - 1)) {
          const leftVol = loB > 0 ? bins[loB - 1] : -1;
          const rightVol = hiB < binsCount - 1 ? bins[hiB + 1] : -1;
          if (rightVol >= leftVol && hiB < binsCount - 1) {
            hiB++;
            vaVol += bins[hiB];
          } else if (loB > 0) {
            loB--;
            vaVol += bins[loB];
          } else {
            break;
          }
        }
        val = vpMin + loB * binSize;
        vah = vpMin + (hiB + 1) * binSize;
      }
    }

    // Sweeps + BOS + CHoCH on confirmed levels
    const barSpan = arr.high[t] - arr.low[t];
    if (barSpan > 1e-12) {
      const lowerWick = Math.min(arr.open[t], arr.close[t]) - arr.low[t];
      const upperWick = arr.high[t] - Math.max(arr.open[t], arr.close[t]);
      const closeLoc = (arr.close[t] - arr.low[t]) / barSpan;
      const lowerWickRatio = lowerWick / barSpan;
      const upperWickRatio = upperWick / barSpan;

      if (
        activeSupport !== null &&
        t - lastSweepLowIdx >= 10 &&
        arr.low[t] < activeSupport - cfg.sweepEpsAtr * safeAtr &&
        arr.close[t] > activeSupport &&
        lowerWickRatio >= cfg.minWickRatio &&
        closeLoc >= 0.55
      ) {
        lastSweepLowIdx = t;
        events.push({
          time: candles[t].time,
          barIndex: t,
          type: 'SWEEP_LOW',
          levelPrice: activeSupport,
          confirmedFromTime: candles[t].time,
          label: 'Dip Sweep↑',
        });
      }
      if (
        activeResistance !== null &&
        t - lastSweepHighIdx >= 10 &&
        arr.high[t] > activeResistance + cfg.sweepEpsAtr * safeAtr &&
        arr.close[t] < activeResistance &&
        upperWickRatio >= cfg.minWickRatio &&
        closeLoc <= 0.45
      ) {
        lastSweepHighIdx = t;
        events.push({
          time: candles[t].time,
          barIndex: t,
          type: 'SWEEP_HIGH',
          levelPrice: activeResistance,
          confirmedFromTime: candles[t].time,
          label: 'Tepe Sweep↓',
        });
      }
    }

    if (
      activeResistance !== null &&
      brokenResPrice !== activeResistance &&
      arr.close[t] > activeResistance + 0.1 * safeAtr
    ) {
      const isChoch = structDir === -1;
      events.push({
        time: candles[t].time,
        barIndex: t,
        type: isChoch ? 'CHOCH_UP' : 'BOS_UP',
        levelPrice: activeResistance,
        confirmedFromTime: candles[t].time,
        label: isChoch ? 'CHoCH ↑' : 'BOS ↑',
      });
      structDir = 1;
      brokenResPrice = activeResistance;
    } else if (
      activeSupport !== null &&
      brokenSupPrice !== activeSupport &&
      arr.close[t] < activeSupport - 0.1 * safeAtr
    ) {
      const isChoch = structDir === 1;
      events.push({
        time: candles[t].time,
        barIndex: t,
        type: isChoch ? 'CHOCH_DOWN' : 'BOS_DOWN',
        levelPrice: activeSupport,
        confirmedFromTime: candles[t].time,
        label: isChoch ? 'CHoCH ↓' : 'BOS ↓',
      });
      structDir = -1;
      brokenSupPrice = activeSupport;
    }

    series.push({
      time: candles[t].time,
      avwap,
      activeSupport,
      activeResistance,
      poc,
      vah,
      val,
    });
  }

  const last = series[series.length - 1];
  return {
    series,
    pivots,
    events,
    currentPoc: last.poc,
    currentVah: last.vah,
    currentVal: last.val,
    currentAvwap: last.avwap,
    nearestSupport: last.activeSupport,
    nearestResistance: last.activeResistance,
  };
}

export function computeNqVectorTrend(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  ema9: Float64Array,
  ema21: Float64Array,
  ema50: Float64Array,
  ema200: Float64Array,
  hma55: Float64Array,
  stDir: Int8Array,
  diPlus: Float64Array,
  diMinus: Float64Array,
  adx: Float64Array,
  structure: NqStructureAtlasSummary
): NqVectorTrendSummary {
  const n = candles.length;
  const series: NqVectorTrendPoint[] = [];
  if (n === 0) {
    return { series, currentScore: 0, currentPhase: 'YATAY', inPullbackZone: false, distanceAtr: 0 };
  }

  const kama = calcKamaCausal(arr.close, 10, 2, 30);
  const kSlope = 8;
  let lastBandBullIdx = -99;
  let lastBandBearIdx = -99;
  let lastBandSignal: NqVectorTrendSummary['lastBandSignal'] = null;

  for (let t = 0; t < n; t++) {
    const safeAtr = Math.max(atr[t], arr.close[t] * 0.001);
    const slopeAtr =
      t >= kSlope ? clip((kama[t] - kama[t - kSlope]) / (kSlope * safeAtr), -1, 1) : 0;

    const features = [
      clip((arr.close[t] - ema21[t]) / (2 * safeAtr), -1, 1),
      clip((ema9[t] - ema21[t]) / (1.5 * safeAtr), -1, 1),
      clip((ema21[t] - ema50[t]) / (2 * safeAtr), -1, 1),
      clip((ema50[t] - ema200[t]) / (3 * safeAtr), -1, 1),
      clip((arr.close[t] - hma55[t]) / (2 * safeAtr), -1, 1),
      stDir[t] >= 0 ? 1 : -1,
    ];
    const medFeat = median(features) ?? 0;
    const diSpread = clip((diPlus[t] - diMinus[t]) / 50, -1, 1);
    const trendScore = clip(0.45 * slopeAtr + 0.35 * medFeat + 0.2 * diSpread, -1, 1);

    const avwapVal = structure.series[t]?.avwap;
    const refs = [kama[t], ema21[t]];
    if (avwapVal !== null && Number.isFinite(avwapVal)) {
      if (Math.abs(avwapVal - ema21[t]) <= 2.5 * safeAtr) refs.push(avwapVal);
    }
    const rawMin = Math.min(...refs);
    const rawMax = Math.max(...refs);
    const pullbackBottom = Math.min(rawMin, ema21[t] - 0.35 * safeAtr);
    const pullbackTop = Math.max(rawMax, ema21[t] + 0.35 * safeAtr);
    const pullbackMid = (pullbackBottom + pullbackTop) * 0.5;
    const inPullbackZone = arr.close[t] >= pullbackBottom && arr.close[t] <= pullbackTop;

    const absT = Math.abs(trendScore);
    const prevAbsT = t >= 5 ? Math.abs(series[t - 5].trendScore) : absT;
    let phase: NqTrendPhase = 'YATAY';
    if (absT < 0.2 && adx[t] < 20) {
      phase = 'YATAY';
    } else if (absT >= 0.2 && absT < prevAbsT - 0.08) {
      phase = 'ZAYIFLAMA';
    } else if (absT >= 0.25 && (t < 6 || Math.abs(series[Math.max(0, t - 6)].trendScore) < 0.2)) {
      phase = 'BAŞLANGIÇ';
    } else {
      phase = 'OLGUN';
    }

    // Surgical Trend Band Pullback / Continuation Entry Detection (causal, closed bars)
    let bandSignal: 'BAND_AL' | 'BAND_SAT' | null = null;
    let bandSignalConf = 0;
    if (t >= 30 && candles[t]?.isClosed !== false) {
      const c = arr.close[t];
      const o = arr.open[t];
      const h = arr.high[t];
      const l = arr.low[t];
      const range = Math.max(h - l, c * 0.0005);
      const closeLoc = (c - l) / range;
      const bodyRatio = Math.abs(c - o) / range;
      const prevClose = arr.close[t - 1];
      const prevLow = arr.low[t - 1];
      const prevHigh = arr.high[t - 1];

      const touchedBandSupport = l <= pullbackTop + 0.12 * safeAtr || prevLow <= pullbackTop + 0.12 * safeAtr;
      const heldBandFloor = l >= pullbackBottom - 0.65 * safeAtr && c >= pullbackMid;
      const bullCandle = c > o && closeLoc >= 0.56 && bodyRatio >= 0.28 && c > prevClose;

      const touchedBandResistance = h >= pullbackBottom - 0.12 * safeAtr || prevHigh >= pullbackBottom - 0.12 * safeAtr;
      const heldBandCeiling = h <= pullbackTop + 0.65 * safeAtr && c <= pullbackMid;
      const bearCandle = c < o && closeLoc <= 0.44 && bodyRatio >= 0.28 && c < prevClose;

      if (
        trendScore >= 0.28 &&
        phase !== 'YATAY' &&
        stDir[t] >= 0 &&
        adx[t] >= 17 &&
        touchedBandSupport &&
        heldBandFloor &&
        bullCandle &&
        t - lastBandBullIdx >= 12 &&
        t - lastBandBearIdx >= 6
      ) {
        bandSignal = 'BAND_AL';
        bandSignalConf = Math.round(clip(68 + trendScore * 16 + (adx[t] >= 25 ? 6 : 0) + (diPlus[t] > diMinus[t] ? 5 : 0), 65, 95));
        lastBandBullIdx = t;
        lastBandSignal = { type: 'BAND_AL', time: candles[t].time, price: c, confidence: bandSignalConf };
      } else if (
        trendScore <= -0.28 &&
        phase !== 'YATAY' &&
        stDir[t] <= 0 &&
        adx[t] >= 17 &&
        touchedBandResistance &&
        heldBandCeiling &&
        bearCandle &&
        t - lastBandBearIdx >= 12 &&
        t - lastBandBullIdx >= 6
      ) {
        bandSignal = 'BAND_SAT';
        bandSignalConf = Math.round(clip(68 + Math.abs(trendScore) * 16 + (adx[t] >= 25 ? 6 : 0) + (diMinus[t] > diPlus[t] ? 5 : 0), 65, 95));
        lastBandBearIdx = t;
        lastBandSignal = { type: 'BAND_SAT', time: candles[t].time, price: c, confidence: bandSignalConf };
      }
    }

    series.push({
      time: candles[t].time,
      trendScore: Number(trendScore.toFixed(4)),
      slopeAtr: Number(slopeAtr.toFixed(4)),
      pullbackTop,
      pullbackBottom,
      pullbackMid,
      phase,
      inPullbackZone,
      bandSignal,
      bandSignalConf,
    });
  }

  const last = series[series.length - 1];
  const lastAtr = Math.max(atr[n - 1], arr.close[n - 1] * 0.001);
  return {
    series,
    currentScore: last.trendScore,
    currentPhase: last.phase,
    inPullbackZone: last.inPullbackZone,
    distanceAtr: Number(((arr.close[n - 1] - last.pullbackMid) / lastAtr).toFixed(2)),
    lastBandSignal,
  };
}

export function computeNqCompressionCorridor(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  bbUpper: Float64Array,
  bbLower: Float64Array,
  bbWidthPct: Float64Array,
  kcUpper: Float64Array,
  kcLower: Float64Array,
  rvol: Float64Array
): NqCompressionCorridorSummary {
  const n = candles.length;
  const series: NqCompressionCorridorPoint[] = [];
  if (n === 0) {
    return { series, isSqueeze: false, squeezeBars: 0, currentState: 'NORMAL', lastEvent: null };
  }

  const cfg = NEXUS_CONFIG.nq4.compression;
  let squeezeBars = 0;
  let lastBreakDir: 1 | -1 | 0 = 0;
  let lastBreakIdx = -999;
  let lastEvent: NqCompressionCorridorSummary['lastEvent'] = null;

  for (let t = 0; t < n; t++) {
    // Prior N bars Donchian (strictly excluding bar t)
    const start = Math.max(0, t - cfg.donchianLen);
    const end = Math.max(0, t - 1);
    let donchianHigh = arr.high[start];
    let donchianLow = arr.low[start];
    for (let j = start + 1; j <= end; j++) {
      if (arr.high[j] > donchianHigh) donchianHigh = arr.high[j];
      if (arr.low[j] < donchianLow) donchianLow = arr.low[j];
    }
    const donchianMid = (donchianHigh + donchianLow) * 0.5;

    const bbWidthPctRank = rollingPercentile(bbWidthPct, t, 120);
    const bbInsideKc = bbUpper[t] <= kcUpper[t] && bbLower[t] >= kcLower[t];
    const isSqueeze = t >= 20 && bbInsideKc && bbWidthPctRank <= 0.24;

    if (isSqueeze) squeezeBars++;
    else squeezeBars = 0;

    let state: NqCompressionCorridorPoint['state'] = isSqueeze ? 'SQUEEZE' : 'NORMAL';
    const hadRecentSqueeze = t >= 22 && (series[t - 1]?.squeezeBars >= 2 || series[Math.max(0, t - 2)]?.squeezeBars >= 2);
    const volConfirmed = rvol[t] >= cfg.rvolMin;

    if (t >= 22) {
      if (arr.close[t] > donchianHigh && (hadRecentSqueeze || volConfirmed)) {
        state = 'BREAKOUT_UP';
        lastBreakDir = 1;
        lastBreakIdx = t;
        lastEvent = { type: state, time: candles[t].time, price: arr.close[t] };
      } else if (arr.close[t] < donchianLow && (hadRecentSqueeze || volConfirmed)) {
        state = 'BREAKOUT_DOWN';
        lastBreakDir = -1;
        lastBreakIdx = t;
        lastEvent = { type: state, time: candles[t].time, price: arr.close[t] };
      } else if (lastBreakDir === 1 && t - lastBreakIdx <= 3 && arr.close[t] < donchianHigh - 0.05 * atr[t]) {
        state = 'FAILED_BREAKOUT_UP';
        lastBreakDir = 0;
        lastEvent = { type: state, time: candles[t].time, price: arr.close[t] };
      } else if (lastBreakDir === -1 && t - lastBreakIdx <= 3 && arr.close[t] > donchianLow + 0.05 * atr[t]) {
        state = 'FAILED_BREAKOUT_DOWN';
        lastBreakDir = 0;
        lastEvent = { type: state, time: candles[t].time, price: arr.close[t] };
      }
    }

    series.push({
      time: candles[t].time,
      donchianHigh,
      donchianLow,
      donchianMid,
      bbWidthPctRank: Number(bbWidthPctRank.toFixed(3)),
      isSqueeze,
      squeezeBars,
      state,
    });
  }

  const last = series[series.length - 1];
  return {
    series,
    isSqueeze: last.isSqueeze,
    squeezeBars: last.squeezeBars,
    currentState: last.state,
    lastEvent,
  };
}
