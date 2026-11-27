import { NEXUS_CONFIG } from '../../config/nexusConfig';

export interface CausalScaleResult {
  ok: boolean;
  center: number;
  scale: number;
  sampleCount: number;
}

export interface CausalZScoreResult {
  status: 'ok' | 'unknown';
  rz: number;
  norm: number; // tanh(rz / 2) in (-1, 1)
  clipped: number; // [-1, 1]
}

function medianSorted(sorted: number[]): number {
  const m = sorted.length;
  if (m === 0) return NaN;
  const mid = m >> 1;
  return m % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function quantileSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * Math.max(0, Math.min(1, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Strictly causal robust center/scale using ONLY past window [idx - windowL, idx - 1].
 * Scale hierarchy: 1.4826 * MAD -> IQR / 1.349 -> std -> invalid (unknown).
 */
export function causalMedianMad(
  series: ArrayLike<number>,
  idx: number,
  windowL = NEXUS_CONFIG.causalWindows.zScoreLookback
): CausalScaleResult {
  const start = Math.max(0, idx - Math.max(10, windowL));
  const vals: number[] = [];
  for (let i = start; i < idx; i++) {
    const v = series[i];
    if (Number.isFinite(v)) vals.push(v);
  }
  if (vals.length < 8) {
    return { ok: false, center: 0, scale: 0, sampleCount: vals.length };
  }

  const sorted = [...vals].sort((a, b) => a - b);
  const med = medianSorted(sorted);
  const absDevs = vals.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = medianSorted(absDevs) * 1.4826;
  if (mad > 1e-10) {
    return { ok: true, center: med, scale: mad, sampleCount: vals.length };
  }

  const q75 = quantileSorted(sorted, 0.75);
  const q25 = quantileSorted(sorted, 0.25);
  const iqrScale = (q75 - q25) / 1.349;
  if (iqrScale > 1e-10) {
    return { ok: true, center: med, scale: iqrScale, sampleCount: vals.length };
  }

  let mean = 0;
  for (const v of vals) mean += v;
  mean /= vals.length;
  let varSum = 0;
  for (const v of vals) varSum += (v - mean) * (v - mean);
  const std = Math.sqrt(varSum / vals.length);
  if (std > 1e-10) {
    return { ok: true, center: mean, scale: std, sampleCount: vals.length };
  }

  return { ok: false, center: med, scale: 0, sampleCount: vals.length };
}

/**
 * Computes causal robust z-score rz = (x_t - center) / scale using strictly [idx - L, idx).
 */
export function causalRollingZ(
  series: ArrayLike<number>,
  idx: number,
  windowL = NEXUS_CONFIG.causalWindows.zScoreLookback
): CausalZScoreResult {
  const x = series[idx];
  if (!Number.isFinite(x)) {
    return { status: 'unknown', rz: 0, norm: 0, clipped: 0 };
  }
  const st = causalMedianMad(series, idx, windowL);
  if (!st.ok || st.scale <= 1e-10) {
    return { status: 'unknown', rz: 0, norm: 0, clipped: 0 };
  }
  const rz = (x - st.center) / st.scale;
  const norm = Math.tanh(rz / 2);
  const clipped = Math.max(-1, Math.min(1, norm));
  return { status: 'ok', rz, norm, clipped };
}

/**
 * Strictly causal Nadaraya-Watson Gaussian kernel envelope.
 * Bounded kernel lookback L = min(maxLookback, ceil(6 * bandwidth) + 1) over past bars only.
 */
export function calcCausalNW(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  bandwidth = NEXUS_CONFIG.defaultParams.nwBandwidth,
  mult = NEXUS_CONFIG.defaultParams.nwMultiplier,
  maxLookback = NEXUS_CONFIG.causalWindows.nwMaxKernelLookback
): {
  mid: Float64Array;
  upper: Float64Array;
  lower: Float64Array;
  kernelLookback: number;
} {
  const n = close.length;
  const mid = new Float64Array(n);
  const upper = new Float64Array(n);
  const lower = new Float64Array(n);
  const h = Math.max(1.5, bandwidth);
  const kernelLookback = Math.min(maxLookback, Math.ceil(6 * h) + 1);
  const twoH2 = 2 * h * h;

  const weights = new Float64Array(kernelLookback + 1);
  for (let d = 0; d <= kernelLookback; d++) {
    weights[d] = Math.exp(-(d * d) / twoH2);
  }

  for (let t = 0; t < n; t++) {
    let wSum = 0;
    let ySum = 0;
    const minJ = Math.max(0, t - kernelLookback);
    for (let j = minJ; j <= t; j++) {
      const w = weights[t - j];
      wSum += w;
      ySum += w * close[j];
    }
    const est = wSum > 0 ? ySum / wSum : close[t];
    mid[t] = est;

    // Causal MAE band over trailing 150 bars [t-149..t]
    const errStart = Math.max(0, t - 149);
    let errSum = 0;
    let errCnt = 0;
    for (let j = errStart; j <= t; j++) {
      const rangeProxy = Math.max(Math.abs(close[j] - mid[j]), (high[j] - low[j]) * 0.25);
      errSum += rangeProxy;
      errCnt++;
    }
    const mae = errCnt > 0 ? errSum / errCnt : 0;
    upper[t] = est + mae * mult;
    lower[t] = Math.max(0, est - mae * mult);
  }

  return { mid, upper, lower, kernelLookback };
}

/**
 * Causal Parkinson ratio: compares bar Parkinson vol at idx against past baseline median.
 */
export function calcCausalParkinsonRatio(
  parkinsonSeries: ArrayLike<number>,
  idx: number,
  baselineWindow = NEXUS_CONFIG.indicators.parkinson.baselineWindow
): { value: number; baselineMedian: number; ratio: number; ok: boolean } {
  const cur = parkinsonSeries[idx];
  const st = causalMedianMad(parkinsonSeries, idx, baselineWindow);
  if (!Number.isFinite(cur) || !st.ok || st.center <= 1e-10) {
    return { value: Number.isFinite(cur) ? cur : 0, baselineMedian: 0, ratio: 1, ok: false };
  }
  return {
    value: cur,
    baselineMedian: st.center,
    ratio: cur / st.center,
    ok: true,
  };
}

/**
 * Causal Williams VixFix percentile over strictly trailing window [idx - window, idx - 1].
 */
export function calcCausalVixFixQuantile(
  close: ArrayLike<number>,
  low: ArrayLike<number>,
  idx: number,
  period = NEXUS_CONFIG.indicators.vixFix.period,
  quantileWindow = NEXUS_CONFIG.indicators.vixFix.causalQuantileWindow,
  highPercentile = NEXUS_CONFIG.indicators.vixFix.highPercentile
): { vixFix: number; threshold: number; isExtreme: boolean; ok: boolean } {
  const computeVfAt = (barIdx: number): number => {
    const start = Math.max(0, barIdx - period + 1);
    let maxClose = close[start] || 1;
    for (let j = start + 1; j <= barIdx; j++) {
      if (close[j] > maxClose) maxClose = close[j];
    }
    return maxClose > 0 ? ((maxClose - low[barIdx]) / maxClose) * 100 : 0;
  };

  if (idx < period + 10) {
    return { vixFix: computeVfAt(idx), threshold: 0, isExtreme: false, ok: false };
  }

  const cur = computeVfAt(idx);
  const startW = Math.max(period - 1, idx - quantileWindow);
  const hist: number[] = [];
  for (let i = startW; i < idx; i++) {
    hist.push(computeVfAt(i));
  }
  if (hist.length < 12) {
    return { vixFix: cur, threshold: 0, isExtreme: false, ok: false };
  }
  hist.sort((a, b) => a - b);
  const threshold = quantileSorted(hist, highPercentile);
  return {
    vixFix: cur,
    threshold,
    isExtreme: cur >= threshold,
    ok: true,
  };
}

/**
 * Hour-of-week causal RVOL: compares volume[idx] to median volume at same UTC (dayOfWeek * 24 + hour)
 * using strictly historical bars (< idx), falling back to trailing 20-bar median if bucket < 3 samples.
 */
export function calcCausalHourOfWeekRvol(
  timesSec: ArrayLike<number>,
  volumes: ArrayLike<number>,
  idx: number,
  fallbackWindow = 20
): number {
  const curVol = volumes[idx];
  if (!Number.isFinite(curVol) || curVol <= 0) return 0;
  const d = new Date((timesSec[idx] || 0) * 1000);
  const targetBucket = d.getUTCDay() * 24 + d.getUTCHours();

  const sameHourSamples: number[] = [];
  for (let i = Math.max(0, idx - 800); i < idx; i++) {
    const dt = new Date((timesSec[i] || 0) * 1000);
    if (dt.getUTCDay() * 24 + dt.getUTCHours() === targetBucket && Number.isFinite(volumes[i]) && volumes[i] > 0) {
      sameHourSamples.push(volumes[i]);
    }
  }

  if (sameHourSamples.length >= 3) {
    sameHourSamples.sort((a, b) => a - b);
    const med = medianSorted(sameHourSamples);
    if (med > 0) return Number((curVol / med).toFixed(3));
  }

  const recent: number[] = [];
  for (let i = Math.max(0, idx - fallbackWindow); i < idx; i++) {
    if (Number.isFinite(volumes[i]) && volumes[i] > 0) recent.push(volumes[i]);
  }
  if (recent.length === 0) return 1;
  recent.sort((a, b) => a - b);
  const med = medianSorted(recent);
  return med > 0 ? Number((curVol / med).toFixed(3)) : 1;
}
