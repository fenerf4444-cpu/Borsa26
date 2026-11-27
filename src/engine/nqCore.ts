import { Candle, NqTempoClockPoint } from '../types/nexus';
import { SeriesArrays } from './indicators';

export function clip(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function sigmoidUnit(x: number): number {
  return clip(x, 0, 1);
}

export function tanhSafe(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.tanh(clip(x, -20, 20));
}

export function median(values: number[]): number | null {
  const valid = values.filter((v) => Number.isFinite(v));
  if (valid.length === 0) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

export function quantile(values: number[], q: number): number | null {
  const valid = values.filter((v) => Number.isFinite(v));
  if (valid.length === 0) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  const p = clip(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(p);
  const hi = Math.ceil(p);
  if (lo === hi) return sorted[lo];
  const frac = p - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

export function robustScale(values: number[]): number | null {
  const med = median(values);
  if (med === null) return null;
  const devs = values.filter((v) => Number.isFinite(v)).map((v) => Math.abs(v - med));
  const madVal = median(devs);
  if (madVal === null || madVal <= 1e-12) return null;
  return 1.4826 * madVal;
}

export function rollingPercentile(series: ArrayLike<number>, idx: number, window: number): number {
  if (idx <= 0) return 0.5;
  const start = Math.max(0, idx - window + 1);
  const target = series[idx];
  if (!Number.isFinite(target)) return 0.5;
  let count = 0;
  let belowOrEqual = 0;
  let allEqual = true;
  for (let i = start; i <= idx; i++) {
    const v = series[i];
    if (!Number.isFinite(v)) continue;
    count++;
    if (v <= target) belowOrEqual++;
    if (Math.abs(v - target) > 1e-12) allEqual = false;
  }
  if (count <= 1 || allEqual) return 0.5;
  return clip((belowOrEqual - 1) / (count - 1), 0, 1);
}

export function calcRma(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  if (n === 0 || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (i < period) {
      sum += src[i];
      out[i] = sum / (i + 1);
    } else {
      out[i] = (out[i - 1] * (period - 1) + src[i]) / period;
    }
  }
  return out;
}

export function calcKamaCausal(
  src: Float64Array,
  erPeriod = 10,
  fastPeriod = 2,
  slowPeriod = 30
): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const fastSc = 2 / (fastPeriod + 1);
  const slowSc = 2 / (slowPeriod + 1);
  out[0] = src[0];
  for (let i = 1; i < n; i++) {
    let er = 0;
    if (i >= erPeriod) {
      const net = Math.abs(src[i] - src[i - erPeriod]);
      let sumAbs = 0;
      for (let j = i - erPeriod + 1; j <= i; j++) {
        sumAbs += Math.abs(src[j] - src[j - 1]);
      }
      er = sumAbs > 1e-12 ? net / sumAbs : 0;
    }
    const sc = Math.pow(er * (fastSc - slowSc) + slowSc, 2);
    out[i] = out[i - 1] + sc * (src[i] - out[i - 1]);
  }
  return out;
}

export function computeTempoClock(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  lMin = 6,
  lMax = 24
): NqTempoClockPoint[] {
  const n = candles.length;
  const out: NqTempoClockPoint[] = [];
  if (n === 0) return out;

  const atrRatio = new Float64Array(n);
  const logRet = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    atrRatio[i] = arr.close[i] > 1e-12 ? atr[i] / arr.close[i] : 0;
    logRet[i] = i > 0 && arr.close[i - 1] > 1e-12 && arr.close[i] > 1e-12
      ? Math.log(arr.close[i] / arr.close[i - 1])
      : 0;
  }

  // Causal EMA(logReturn, 5)
  const emaRet = new Float64Array(n);
  const k = 2 / (5 + 1);
  emaRet[0] = logRet[0];
  for (let i = 1; i < n; i++) {
    emaRet[i] = logRet[i] * k + emaRet[i - 1] * (1 - k);
  }

  const erPeriod = 10;
  const scaleWin = 120;
  let lPrev = Math.round((lMin + lMax) * 0.5);

  for (let i = 0; i < n; i++) {
    let er = 0;
    if (i >= erPeriod) {
      const net = Math.abs(arr.close[i] - arr.close[i - erPeriod]);
      let path = 0;
      for (let j = i - erPeriod + 1; j <= i; j++) {
        path += Math.abs(arr.close[j] - arr.close[j - 1]);
      }
      er = path > 1e-12 ? clip(net / path, 0, 1) : 0;
    }

    const qVol = rollingPercentile(atrRatio, i, scaleWin);

    const pastStart = Math.max(1, i - scaleWin + 1);
    const pastRets: number[] = [];
    for (let j = pastStart; j <= i; j++) {
      pastRets.push(logRet[j]);
    }
    const rScale = robustScale(pastRets);
    let vel = 0;
    if (rScale !== null && rScale > 1e-12) {
      vel = emaRet[i] / rScale;
    } else if (pastRets.length > 2) {
      const mean = pastRets.reduce((s, v) => s + v, 0) / pastRets.length;
      const std = Math.sqrt(pastRets.reduce((s, v) => s + (v - mean) ** 2, 0) / pastRets.length);
      vel = std > 1e-12 ? emaRet[i] / std : 0;
    }

    const speed = clip(0.55 * er + 0.25 * Math.abs(tanhSafe(vel)) + 0.20 * qVol, 0, 1);
    const lTarget = Math.round(lMax - (lMax - lMin) * speed);
    const lSmoothed = Math.round(0.8 * lPrev + 0.2 * lTarget);
    const delta = clip(lSmoothed - lPrev, -2, 2);
    const lFinal = clip(lPrev + delta, lMin, lMax);
    lPrev = lFinal;

    out.push({
      time: candles[i].time,
      er: Number(er.toFixed(4)),
      qVol: Number(qVol.toFixed(4)),
      velocity: Number(vel.toFixed(4)),
      speed: Number(speed.toFixed(4)),
      adaptiveLength: lFinal,
    });
  }

  return out;
}
