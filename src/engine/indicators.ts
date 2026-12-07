import { Candle, CandlePatternHit, TrendDirection } from '../types/nexus';

export interface SeriesArrays {
  n: number;
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
  takerBuy: Float64Array;
}

export function candlesToArrays(candles: Candle[]): SeriesArrays {
  const n = candles.length;
  const time = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  const volume = new Float64Array(n);
  const takerBuy = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    time[i] = c.time;
    open[i] = c.open;
    high[i] = c.high;
    low[i] = c.low;
    close[i] = c.close;
    volume[i] = c.volume;
    if (typeof c.takerBuyBaseVolume === 'number' && Number.isFinite(c.takerBuyBaseVolume)) {
      takerBuy[i] = c.takerBuyBaseVolume;
    } else {
      const range = Math.max(c.high - c.low, 1e-12);
      const ratio = Math.min(1, Math.max(0, (c.close - c.low) / range));
      takerBuy[i] = c.volume * ratio;
    }
  }
  return { n, time, open, high, low, close, volume, takerBuy };
}

export function calcSMA(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  if (n === 0 || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += src[i];
    if (i >= period) sum -= src[i - period];
    const denom = i < period ? i + 1 : period;
    out[i] = sum / denom;
  }
  return out;
}

export function calcEMA(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  if (n === 0 || period <= 0) return out;
  const k = 2 / (period + 1);
  out[0] = src[0];
  for (let i = 1; i < n; i++) {
    out[i] = src[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

export function calcWMA(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  if (n === 0 || period <= 0) return out;
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    const len = i - start + 1;
    let num = 0;
    let den = 0;
    for (let j = 0; j < len; j++) {
      const w = j + 1;
      num += src[start + j] * w;
      den += w;
    }
    out[i] = den > 0 ? num / den : src[i];
  }
  return out;
}

export function calcHMA(src: Float64Array, period: number): Float64Array {
  const half = Math.max(1, Math.floor(period / 2));
  const sqrtP = Math.max(1, Math.round(Math.sqrt(period)));
  const wmaHalf = calcWMA(src, half);
  const wmaFull = calcWMA(src, period);
  const diff = new Float64Array(src.length);
  for (let i = 0; i < src.length; i++) {
    diff[i] = 2 * wmaHalf[i] - wmaFull[i];
  }
  return calcWMA(diff, sqrtP);
}

export function calcZLEMA(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  if (n === 0 || period <= 1) return new Float64Array(src);
  const lag = Math.max(1, Math.floor((period - 1) / 2));
  const deLagged = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const prev = i >= lag ? src[i - lag] : src[0];
    deLagged[i] = src[i] + (src[i] - prev);
  }
  return calcEMA(deLagged, period);
}

/**
 * Hull Suite (InSilico TradingView Open-Source Standard):
 * MHULL = HMA(close, 55), SHULL = HMA[i - 2].
 * Trend flips bullish when MHULL >= SHULL, bearish when MHULL < SHULL.
 */
export function calcHullSuite(
  close: Float64Array,
  period = 55
): { mhull: Float64Array; shull: Float64Array; trend: Int8Array } {
  const n = close.length;
  const mhull = calcHMA(close, period);
  const shull = new Float64Array(n);
  const trend = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    shull[i] = i >= 2 ? mhull[i - 2] : mhull[i];
    trend[i] = mhull[i] >= shull[i] ? 1 : -1;
  }
  return { mhull, shull, trend };
}

/**
 * SSL Hybrid (Mihkel00 / TradingView Open-Source Standard):
 * Baseline = HMA(close, 60), SSL Channel flips between SMA(high, 60) and SMA(low, 60).
 */
export function calcSSLHybrid(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 60
): { baseline: Float64Array; sslUp: Float64Array; sslDown: Float64Array; hlv: Int8Array } {
  const n = close.length;
  const baseline = calcHMA(close, period);
  const smaHigh = calcSMA(high, period);
  const smaLow = calcSMA(low, period);
  const sslUp = new Float64Array(n);
  const sslDown = new Float64Array(n);
  const hlv = new Int8Array(n);
  let state: 1 | -1 = 1;

  for (let i = 0; i < n; i++) {
    if (close[i] > smaHigh[i]) state = 1;
    else if (close[i] < smaLow[i]) state = -1;
    hlv[i] = state;
    sslUp[i] = state > 0 ? smaLow[i] : smaHigh[i];
    sslDown[i] = state > 0 ? smaHigh[i] : smaLow[i];
  }
  return { baseline, sslUp, sslDown, hlv };
}

export function calcALMA(src: Float64Array, period = 9, offset = 0.85, sigma = 6): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const m = offset * (period - 1);
  const s = period / sigma;
  const weights = new Float64Array(period);
  let wSum = 0;
  for (let j = 0; j < period; j++) {
    const w = Math.exp(-((j - m) * (j - m)) / (2 * s * s));
    weights[j] = w;
    wSum += w;
  }
  for (let i = 0; i < n; i++) {
    if (i < period - 1) {
      out[i] = src[i];
      continue;
    }
    let acc = 0;
    for (let j = 0; j < period; j++) {
      acc += src[i - period + 1 + j] * weights[j];
    }
    out[i] = wSum > 0 ? acc / wSum : src[i];
  }
  return out;
}

export function calcRSI(close: Float64Array, period = 14): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  out.fill(50);
  if (n <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = close[i] - close[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = close[i] - close[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    if (avgLoss === 0) {
      out[i] = avgGain === 0 ? 50 : 100;
    } else {
      out[i] = 100 - 100 / (1 + avgGain / avgLoss);
    }
  }
  return out;
}

export function calcStochRSI(
  close: Float64Array,
  rsiPeriod = 14,
  stochPeriod = 14,
  kSmooth = 3,
  dSmooth = 3
): { k: Float64Array; d: Float64Array } {
  const n = close.length;
  const rsi = calcRSI(close, rsiPeriod);
  const rawK = new Float64Array(n);
  rawK.fill(50);

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - stochPeriod + 1);
    let minR = rsi[start];
    let maxR = rsi[start];
    for (let j = start + 1; j <= i; j++) {
      if (rsi[j] < minR) minR = rsi[j];
      if (rsi[j] > maxR) maxR = rsi[j];
    }
    const span = maxR - minR;
    rawK[i] = span > 1e-9 ? ((rsi[i] - minR) / span) * 100 : 50;
  }
  const k = calcSMA(rawK, kSmooth);
  const d = calcSMA(k, dSmooth);
  return { k, d };
}

export function calcMACD(
  close: Float64Array,
  fast = 12,
  slow = 26,
  signalPeriod = 9
): { macd: Float64Array; signal: Float64Array; hist: Float64Array } {
  const n = close.length;
  const emaFast = calcEMA(close, fast);
  const emaSlow = calcEMA(close, slow);
  const macd = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    macd[i] = emaFast[i] - emaSlow[i];
  }
  const signal = calcEMA(macd, signalPeriod);
  const hist = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    hist[i] = macd[i] - signal[i];
  }
  return { macd, signal, hist };
}

export function calcATR(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 14
): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const tr = new Float64Array(n);
  tr[0] = high[0] - low[0];
  for (let i = 1; i < n; i++) {
    const hl = high[i] - low[i];
    const hc = Math.abs(high[i] - close[i - 1]);
    const lc = Math.abs(low[i] - close[i - 1]);
    tr[i] = Math.max(hl, hc, lc);
  }
  let atrSum = 0;
  for (let i = 0; i < n; i++) {
    if (i < period) {
      atrSum += tr[i];
      out[i] = atrSum / (i + 1);
    } else {
      out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
    }
  }
  return out;
}

export function calcSupertrend(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 10,
  multiplier = 3
): { line: Float64Array; direction: Int8Array; flip: Int8Array } {
  const n = close.length;
  const atrRaw = calcATR(high, low, close, period);
  const atrBase = calcEMA(atrRaw, Math.max(period * 2, 20));
  const line = new Float64Array(n);
  const direction = new Int8Array(n);
  const flip = new Int8Array(n);
  if (n === 0) return { line, direction, flip };

  const upper = new Float64Array(n);
  const lower = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    // Winsorize extreme single-wick ATR spikes against rolling baseline to eliminate false wick-flips
    const base = atrBase[i] > 1e-12 ? atrBase[i] : atrRaw[i];
    const stabilizedAtr = Math.min(atrRaw[i], base * 1.65) * 0.75 + base * 0.25;
    const hl2 = (high[i] + low[i]) * 0.5;
    const rawUpper = hl2 + multiplier * stabilizedAtr;
    const rawLower = hl2 - multiplier * stabilizedAtr;

    if (i === 0) {
      upper[i] = rawUpper;
      lower[i] = rawLower;
      direction[i] = 1;
      line[i] = lower[i];
      continue;
    }

    lower[i] = rawLower > lower[i - 1] || close[i - 1] < lower[i - 1] ? rawLower : lower[i - 1];
    upper[i] = rawUpper < upper[i - 1] || close[i - 1] > upper[i - 1] ? rawUpper : upper[i - 1];

    // Hysteresis buffer (0.06 ATR) reduces whipsaw flips right on band touch
    const buffer = stabilizedAtr * 0.06;
    if (direction[i - 1] === 1) {
      if (close[i] < lower[i] - buffer) {
        direction[i] = -1;
        line[i] = upper[i];
        flip[i] = -1;
      } else {
        direction[i] = 1;
        line[i] = lower[i];
      }
    } else {
      if (close[i] > upper[i] + buffer) {
        direction[i] = 1;
        line[i] = lower[i];
        flip[i] = 1;
      } else {
        direction[i] = -1;
        line[i] = upper[i];
      }
    }
  }
  return { line, direction, flip };
}

export function calcUTBot(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  keyValue = 1.45,
  atrPeriod = 10,
  smoothPeriod = 2
): { stop: Float64Array; direction: Int8Array; signal: Int8Array } {
  const n = close.length;
  const atr = calcATR(high, low, close, atrPeriod);
  const atrLong = calcEMA(atr, Math.max(atrPeriod * 3, 24));
  const chop = calcChoppiness(high, low, close, 14);
  const src = smoothPeriod <= 1 ? close : calcEMA(close, smoothPeriod);
  const stop = new Float64Array(n);
  const direction = new Int8Array(n);
  const signal = new Int8Array(n);
  if (n === 0) return { stop, direction, signal };

  stop[0] = src[0];
  direction[0] = 1;
  let lastSignalIdx = -999;

  for (let i = 1; i < n; i++) {
    // Volatility-adaptive multiplier: keeps sensitivity tight at turns while avoiding spike whipsaws
    const ratio = atrLong[i] > 1e-12 ? atr[i] / atrLong[i] : 1;
    const adaptiveKey = keyValue * Math.max(0.88, Math.min(1.26, ratio));
    const nLoss = adaptiveKey * atr[i];
    const prevStop = stop[i - 1];
    const prevSrc = src[i - 1];
    const curSrc = src[i];

    if (curSrc > prevStop && prevSrc > prevStop) {
      stop[i] = Math.max(prevStop, curSrc - nLoss);
      direction[i] = 1;
    } else if (curSrc < prevStop && prevSrc < prevStop) {
      stop[i] = Math.min(prevStop, curSrc + nLoss);
      direction[i] = -1;
    } else if (curSrc > prevStop) {
      stop[i] = curSrc - nLoss;
      direction[i] = 1;
    } else {
      stop[i] = curSrc + nLoss;
      direction[i] = -1;
    }

    const barSpan = Math.max(high[i] - low[i], atr[i] * 0.2);
    const closePos = (close[i] - low[i]) / barSpan;
    const flippedUp = direction[i - 1] === -1 && direction[i] === 1 && close[i] > stop[i];
    const flippedDown = direction[i - 1] === 1 && direction[i] === -1 && close[i] < stop[i];

    if (i - lastSignalIdx >= 3 && chop[i] <= 60.5) {
      if (flippedUp && closePos >= 0.42) {
        signal[i] = 1;
        lastSignalIdx = i;
      } else if (flippedDown && closePos <= 0.58) {
        signal[i] = -1;
        lastSignalIdx = i;
      }
    }
  }
  return { stop, direction, signal };
}

export function calcADX(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 14
): { adx: Float64Array; diPlus: Float64Array; diMinus: Float64Array } {
  const n = close.length;
  const adx = new Float64Array(n);
  const diPlus = new Float64Array(n);
  const diMinus = new Float64Array(n);
  if (n <= period + 1) return { adx, diPlus, diMinus };

  let smTR = 0;
  let smDMPlus = 0;
  let smDMMinus = 0;
  const dx = new Float64Array(n);

  for (let i = 1; i < n; i++) {
    const tr = Math.max(
      high[i] - low[i],
      Math.abs(high[i] - close[i - 1]),
      Math.abs(low[i] - close[i - 1])
    );
    const upMove = high[i] - high[i - 1];
    const downMove = low[i - 1] - low[i];
    const dmPlus = upMove > downMove && upMove > 0 ? upMove : 0;
    const dmMinus = downMove > upMove && downMove > 0 ? downMove : 0;

    if (i <= period) {
      smTR += tr;
      smDMPlus += dmPlus;
      smDMMinus += dmMinus;
      if (i === period) {
        diPlus[i] = smTR > 0 ? (100 * smDMPlus) / smTR : 0;
        diMinus[i] = smTR > 0 ? (100 * smDMMinus) / smTR : 0;
        const diSum = diPlus[i] + diMinus[i];
        dx[i] = diSum > 0 ? (100 * Math.abs(diPlus[i] - diMinus[i])) / diSum : 0;
      }
    } else {
      smTR = smTR - smTR / period + tr;
      smDMPlus = smDMPlus - smDMPlus / period + dmPlus;
      smDMMinus = smDMMinus - smDMMinus / period + dmMinus;
      diPlus[i] = smTR > 0 ? (100 * smDMPlus) / smTR : 0;
      diMinus[i] = smTR > 0 ? (100 * smDMMinus) / smTR : 0;
      const diSum = diPlus[i] + diMinus[i];
      dx[i] = diSum > 0 ? (100 * Math.abs(diPlus[i] - diMinus[i])) / diSum : 0;
    }
  }

  let adxSum = 0;
  for (let i = period; i < n; i++) {
    if (i < period * 2) {
      adxSum += dx[i];
      adx[i] = adxSum / (i - period + 1);
    } else {
      adx[i] = (adx[i - 1] * (period - 1) + dx[i]) / period;
    }
  }
  return { adx, diPlus, diMinus };
}

export function calcChoppiness(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 14
): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  out.fill(50);
  if (n <= period) return out;

  const tr = new Float64Array(n);
  tr[0] = high[0] - low[0];
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      high[i] - low[i],
      Math.abs(high[i] - close[i - 1]),
      Math.abs(low[i] - close[i - 1])
    );
  }
  const logP = Math.log10(period);
  for (let i = period; i < n; i++) {
    let sumTR = 0;
    let maxH = -Infinity;
    let minL = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      sumTR += tr[j];
      if (high[j] > maxH) maxH = high[j];
      if (low[j] < minL) minL = low[j];
    }
    const span = maxH - minL;
    if (span > 1e-12 && sumTR > 0) {
      const ratio = sumTR / span;
      out[i] = Math.min(100, Math.max(0, (100 * Math.log10(ratio)) / logP));
    }
  }
  return out;
}

export function calcKaufmanER(close: Float64Array, period = 10): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  if (n <= period) return out;
  for (let i = period; i < n; i++) {
    const net = Math.abs(close[i] - close[i - period]);
    let vol = 0;
    for (let j = i - period + 1; j <= i; j++) {
      vol += Math.abs(close[j] - close[j - 1]);
    }
    out[i] = vol > 1e-12 ? net / vol : 0;
  }
  return out;
}

export function calcBollinger(
  close: Float64Array,
  period = 20,
  mult = 2
): { mid: Float64Array; upper: Float64Array; lower: Float64Array; widthPct: Float64Array } {
  const n = close.length;
  const mid = calcSMA(close, period);
  const upper = new Float64Array(n);
  const lower = new Float64Array(n);
  const widthPct = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    const len = i - start + 1;
    let variance = 0;
    for (let j = start; j <= i; j++) {
      const d = close[j] - mid[i];
      variance += d * d;
    }
    const std = Math.sqrt(variance / len);
    upper[i] = mid[i] + mult * std;
    lower[i] = mid[i] - mult * std;
    widthPct[i] = mid[i] > 0 ? ((upper[i] - lower[i]) / mid[i]) * 100 : 0;
  }
  return { mid, upper, lower, widthPct };
}

export function calcKeltner(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 20,
  mult = 1.5
): { mid: Float64Array; upper: Float64Array; lower: Float64Array } {
  const n = close.length;
  const mid = calcEMA(close, period);
  const atr = calcATR(high, low, close, period);
  const upper = new Float64Array(n);
  const lower = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    upper[i] = mid[i] + mult * atr[i];
    lower[i] = mid[i] - mult * atr[i];
  }
  return { mid, upper, lower };
}

export function calcDonchian(
  high: Float64Array,
  low: Float64Array,
  period = 20
): { upper: Float64Array; lower: Float64Array; mid: Float64Array } {
  const n = high.length;
  const upper = new Float64Array(n);
  const lower = new Float64Array(n);
  const mid = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    let maxH = high[start];
    let minL = low[start];
    for (let j = start + 1; j <= i; j++) {
      if (high[j] > maxH) maxH = high[j];
      if (low[j] < minL) minL = low[j];
    }
    upper[i] = maxH;
    lower[i] = minL;
    mid[i] = (maxH + minL) * 0.5;
  }
  return { upper, lower, mid };
}

export function calcIchimoku(high: Float64Array, low: Float64Array): {
  tenkan: Float64Array;
  kijun: Float64Array;
  spanA: Float64Array;
  spanB: Float64Array;
} {
  const n = high.length;
  const midpoint = (p: number) => {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const start = Math.max(0, i - p + 1);
      let maxH = high[start];
      let minL = low[start];
      for (let j = start + 1; j <= i; j++) {
        if (high[j] > maxH) maxH = high[j];
        if (low[j] < minL) minL = low[j];
      }
      out[i] = (maxH + minL) * 0.5;
    }
    return out;
  };
  const tenkan = midpoint(9);
  const kijun = midpoint(26);
  const spanA = new Float64Array(n);
  const spanB = midpoint(52);
  for (let i = 0; i < n; i++) {
    spanA[i] = (tenkan[i] + kijun[i]) * 0.5;
  }
  return { tenkan, kijun, spanA, spanB };
}

export function calcWaveTrend(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  n1 = 10,
  n2 = 21
): { wt1: Float64Array; wt2: Float64Array } {
  const n = close.length;
  const hlc3 = new Float64Array(n);
  for (let i = 0; i < n; i++) hlc3[i] = (high[i] + low[i] + close[i]) / 3;
  const esa = calcEMA(hlc3, n1);
  const absDiff = new Float64Array(n);
  for (let i = 0; i < n; i++) absDiff[i] = Math.abs(hlc3[i] - esa[i]);
  const d = calcEMA(absDiff, n1);
  const ci = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    ci[i] = d[i] > 1e-12 ? (hlc3[i] - esa[i]) / (0.015 * d[i]) : 0;
  }
  const wt1 = calcEMA(ci, n2);
  const wt2 = calcSMA(wt1, 4);
  return { wt1, wt2 };
}

export function calcWilliamsR(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 14
): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  out.fill(-50);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    let maxH = high[start];
    let minL = low[start];
    for (let j = start + 1; j <= i; j++) {
      if (high[j] > maxH) maxH = high[j];
      if (low[j] < minL) minL = low[j];
    }
    const span = maxH - minL;
    out[i] = span > 1e-12 ? ((maxH - close[i]) / span) * -100 : -50;
  }
  return out;
}

export function calcCCI(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 20
): Float64Array {
  const n = close.length;
  const tp = new Float64Array(n);
  for (let i = 0; i < n; i++) tp[i] = (high[i] + low[i] + close[i]) / 3;
  const smaTp = calcSMA(tp, period);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    const len = i - start + 1;
    let md = 0;
    for (let j = start; j <= i; j++) md += Math.abs(tp[j] - smaTp[i]);
    md /= len;
    out[i] = md > 1e-12 ? (tp[i] - smaTp[i]) / (0.015 * md) : 0;
  }
  return out;
}

export function calcMFI(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  volume: Float64Array,
  period = 14
): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  out.fill(50);
  const tp = new Float64Array(n);
  for (let i = 0; i < n; i++) tp[i] = (high[i] + low[i] + close[i]) / 3;

  for (let i = period; i < n; i++) {
    let posFlow = 0;
    let negFlow = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const flow = tp[j] * volume[j];
      if (tp[j] >= tp[j - 1]) posFlow += flow;
      else negFlow += flow;
    }
    if (negFlow === 0) out[i] = 100;
    else out[i] = 100 - 100 / (1 + posFlow / negFlow);
  }
  return out;
}

export function calcCMF(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  volume: Float64Array,
  period = 20
): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  const mfv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const hl = high[i] - low[i];
    const mult = hl > 1e-12 ? ((close[i] - low[i]) - (high[i] - close[i])) / hl : 0;
    mfv[i] = mult * volume[i];
  }
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    let sumMfv = 0;
    let sumVol = 0;
    for (let j = start; j <= i; j++) {
      sumMfv += mfv[j];
      sumVol += volume[j];
    }
    out[i] = sumVol > 1e-12 ? sumMfv / sumVol : 0;
  }
  return out;
}

export function calcOBV(close: Float64Array, volume: Float64Array): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  out[0] = 0;
  for (let i = 1; i < n; i++) {
    if (close[i] > close[i - 1]) out[i] = out[i - 1] + volume[i];
    else if (close[i] < close[i - 1]) out[i] = out[i - 1] - volume[i];
    else out[i] = out[i - 1];
  }
  return out;
}

export function calcCVD(volume: Float64Array, takerBuy: Float64Array): {
  delta: Float64Array;
  cvd: Float64Array;
} {
  const n = volume.length;
  const delta = new Float64Array(n);
  const cvd = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const sell = Math.max(0, volume[i] - takerBuy[i]);
    delta[i] = takerBuy[i] - sell;
    cvd[i] = (i > 0 ? cvd[i - 1] : 0) + delta[i];
  }
  return { delta, cvd };
}

export function calcRVOL(volume: Float64Array, period = 20): Float64Array {
  const n = volume.length;
  const smaVol = calcSMA(volume, period);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const base = i > 0 ? smaVol[i - 1] : smaVol[i];
    out[i] = base > 1e-12 ? volume[i] / base : 1;
  }
  return out;
}

export function calcFisherTransform(
  high: Float64Array,
  low: Float64Array,
  period = 10
): Float64Array {
  const n = high.length;
  const out = new Float64Array(n);
  let val = 0;
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    let maxH = high[start];
    let minL = low[start];
    for (let j = start + 1; j <= i; j++) {
      if (high[j] > maxH) maxH = high[j];
      if (low[j] < minL) minL = low[j];
    }
    const hl2 = (high[i] + low[i]) * 0.5;
    const span = Math.max(maxH - minL, 1e-12);
    const raw = 0.66 * ((hl2 - minL) / span - 0.5) + 0.67 * val;
    val = Math.max(-0.999, Math.min(0.999, raw));
    const fish = 0.5 * Math.log((1 + val) / (1 - val));
    out[i] = 0.5 * fish + (i > 0 ? 0.5 * out[i - 1] : 0);
  }
  return out;
}

export function calcSqueezeMomentum(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 20
): { momentum: Float64Array; squeezeOn: Uint8Array } {
  const n = close.length;
  const bb = calcBollinger(close, period, 2.0);
  const kc = calcKeltner(high, low, close, period, 1.5);
  const momentum = new Float64Array(n);
  const squeezeOn = new Uint8Array(n);
  const delta = new Float64Array(n);

  // Step 1: Causal Donchian-SMA midline deviation series
  for (let i = 0; i < n; i++) {
    squeezeOn[i] = bb.lower[i] > kc.lower[i] && bb.upper[i] < kc.upper[i] ? 1 : 0;
    const start = Math.max(0, i - period + 1);
    let maxH = high[start];
    let minL = low[start];
    let sumClose = 0;
    for (let j = start; j <= i; j++) {
      if (high[j] > maxH) maxH = high[j];
      if (low[j] < minL) minL = low[j];
      sumClose += close[j];
    }
    const avgHL = (maxH + minL) * 0.5;
    const avgClose = sumClose / (i - start + 1);
    delta[i] = close[i] - (avgHL + avgClose) * 0.5;
  }

  // Step 2: Causal LazyBear Linear Regression smoothing (linreg(delta, period, 0))
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    const len = i - start + 1;
    if (len < 2) {
      momentum[i] = delta[i];
      continue;
    }
    const sumX = (len * (len - 1)) * 0.5;
    const sumXX = (len * (len - 1) * (2 * len - 1)) / 6;
    let sumY = 0;
    let sumXY = 0;
    for (let k = 0; k < len; k++) {
      const y = delta[start + k];
      sumY += y;
      sumXY += k * y;
    }
    const denom = len * sumXX - sumX * sumX;
    if (Math.abs(denom) <= 1e-12) {
      momentum[i] = delta[i];
      continue;
    }
    const slope = (len * sumXY - sumX * sumY) / denom;
    const intercept = (sumY - slope * sumX) / len;
    momentum[i] = intercept + slope * (len - 1);
  }

  return { momentum, squeezeOn };
}

export function calcVixFix(low: Float64Array, close: Float64Array, period = 22): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    let maxC = close[start];
    for (let j = start + 1; j <= i; j++) {
      if (close[j] > maxC) maxC = close[j];
    }
    out[i] = maxC > 0 ? ((maxC - low[i]) / maxC) * 100 : 0;
  }
  return out;
}

// Causal (non-repainting) LuxAlgo-style Nadaraya-Watson Envelope using spike-winsorized MAE
export function calcNonRepaintingNW(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  bandwidth = 8.0,
  atrMult = 3.0,
  lookback = 120
): { mid: Float64Array; upper: Float64Array; lower: Float64Array } {
  const n = close.length;
  const mid = new Float64Array(n);
  const upper = new Float64Array(n);
  const lower = new Float64Array(n);
  if (n === 0) return { mid, upper, lower };

  const atr = calcATR(high, low, close, 14);
  const bw = Math.max(1.0, bandwidth);
  const win = Math.max(30, lookback);
  const maeWin = Math.max(80, Math.min(240, n));

  // Precompute causal Gaussian weights once for O(1) inner multiplier lookup
  const weights = new Float64Array(win);
  for (let d = 0; d < win; d++) {
    weights[d] = Math.exp(-(d * d) / (2 * bw * bw));
  }

  const residuals = new Float64Array(n);
  let resSum = 0;

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - win + 1);
    let num = 0;
    let den = 0;
    for (let j = start; j <= i; j++) {
      const w = weights[i - j];
      num += close[j] * w;
      den += w;
    }
    const est = den > 0 ? num / den : close[i];
    mid[i] = est;

    const rawRes = Math.abs(close[i] - est);
    const curCount = Math.min(i + 1, maeWin);
    const prevMae = i > 0 ? resSum / Math.min(i, maeWin) : rawRes;
    // Winsorize extreme single-candle shock spikes so the channel does not explode away from reversal candles
    const cappedRes = i >= 20 && prevMae > 1e-12 ? Math.min(rawRes, prevMae * 2.85) : rawRes;
    residuals[i] = cappedRes;
    resSum += cappedRes;
    if (i >= maeWin) {
      resSum -= residuals[i - maeWin];
    }

    const mae = resSum / curCount;
    // Blend 85% causal MAE + 15% ATR floor so early bars stay stable and channel fits swings tightly
    const smoothBand = (mae * 0.85 + atr[i] * 0.15) * atrMult;
    const band = Math.max(smoothBand, atr[i] * 0.8, close[i] * 0.0012);
    upper[i] = est + band;
    lower[i] = est - band;
  }
  return { mid, upper, lower };
}

export function calcVWAP(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  volume: Float64Array,
  windowBars = 96
): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - windowBars + 1);
    let pv = 0;
    let vv = 0;
    for (let j = start; j <= i; j++) {
      const tp = (high[j] + low[j] + close[j]) / 3;
      pv += tp * volume[j];
      vv += volume[j];
    }
    out[i] = vv > 1e-12 ? pv / vv : close[i];
  }
  return out;
}

export function calcVolumeProfile(
  candles: Candle[],
  lookback = 120,
  bins = 24
): { poc: number; vah: number; val: number } {
  const slice = candles.slice(-Math.min(candles.length, lookback));
  if (slice.length === 0) return { poc: 0, vah: 0, val: 0 };

  let minP = Infinity;
  let maxP = -Infinity;
  for (const c of slice) {
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }
  const span = Math.max(maxP - minP, 1e-9);
  const step = span / bins;
  const hist = new Float64Array(bins);
  let totalVol = 0;

  for (const c of slice) {
    const mid = (c.high + c.low + c.close) / 3;
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((mid - minP) / step)));
    hist[idx] += c.volume;
    totalVol += c.volume;
  }

  let pocIdx = 0;
  for (let i = 1; i < bins; i++) {
    if (hist[i] > hist[pocIdx]) pocIdx = i;
  }
  const poc = minP + (pocIdx + 0.5) * step;

  let accVol = hist[pocIdx];
  let lo = pocIdx;
  let hi = pocIdx;
  const target = totalVol * 0.7;
  while (accVol < target && (lo > 0 || hi < bins - 1)) {
    const nextLo = lo > 0 ? hist[lo - 1] : -1;
    const nextHi = hi < bins - 1 ? hist[hi + 1] : -1;
    if (nextHi >= nextLo && hi < bins - 1) {
      hi++;
      accVol += hist[hi];
    } else if (lo > 0) {
      lo--;
      accVol += hist[lo];
    } else {
      break;
    }
  }
  return {
    poc,
    val: minP + lo * step,
    vah: minP + (hi + 1) * step,
  };
}

// Causal Pivot + Market Structure + S/R + Divergence
export function analyzeStructureAndSR(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  atr: Float64Array,
  pivotLen = 3
): {
  structureLabel: 'BOĞA (HH/HL)' | 'AYI (LH/LL)' | 'KARIŞIK';
  bosBullish: boolean;
  bosBearish: boolean;
  chochBullish: boolean;
  chochBearish: boolean;
  supports: number[];
  resistances: number[];
  sweepBullish: boolean;
  sweepBearish: boolean;
} {
  const n = close.length;
  const swingHighs: { idx: number; price: number }[] = [];
  const swingLows: { idx: number; price: number }[] = [];

  for (let i = pivotLen; i < n - pivotLen; i++) {
    let isH = true;
    let isL = true;
    for (let k = 1; k <= pivotLen; k++) {
      if (high[i] <= high[i - k] || high[i] <= high[i + k]) isH = false;
      if (low[i] >= low[i - k] || low[i] >= low[i + k]) isL = false;
    }
    if (isH) swingHighs.push({ idx: i, price: high[i] });
    if (isL) swingLows.push({ idx: i, price: low[i] });
  }

  const lastPrice = close[n - 1] || 0;
  const supports = swingLows
    .filter((s) => s.price < lastPrice)
    .slice(-6)
    .map((s) => s.price)
    .sort((a, b) => b - a)
    .slice(0, 3);
  const resistances = swingHighs
    .filter((s) => s.price > lastPrice)
    .slice(-6)
    .map((s) => s.price)
    .sort((a, b) => a - b)
    .slice(0, 3);

  let structureLabel: 'BOĞA (HH/HL)' | 'AYI (LH/LL)' | 'KARIŞIK' = 'KARIŞIK';
  let bosBullish = false;
  let bosBearish = false;
  let chochBullish = false;
  let chochBearish = false;

  if (swingHighs.length >= 2 && swingLows.length >= 2) {
    const h1 = swingHighs[swingHighs.length - 2].price;
    const h2 = swingHighs[swingHighs.length - 1].price;
    const l1 = swingLows[swingLows.length - 2].price;
    const l2 = swingLows[swingLows.length - 1].price;
    if (h2 > h1 && l2 > l1) structureLabel = 'BOĞA (HH/HL)';
    else if (h2 < h1 && l2 < l1) structureLabel = 'AYI (LH/LL)';

    if (lastPrice > h2) {
      if (structureLabel === 'AYI (LH/LL)') chochBullish = true;
      else bosBullish = true;
    }
    if (lastPrice < l2) {
      if (structureLabel === 'BOĞA (HH/HL)') chochBearish = true;
      else bosBearish = true;
    }
  }

  // Liquidity sweep detection on recent 3 closed bars
  let sweepBullish = false;
  let sweepBearish = false;
  if (n > 10 && swingLows.length > 0 && swingHighs.length > 0) {
    const refLow = swingLows[swingLows.length - 1].price;
    const refHigh = swingHighs[swingHighs.length - 1].price;
    const tol = (atr[n - 1] || lastPrice * 0.005) * 0.25;
    for (let i = Math.max(0, n - 4); i < n; i++) {
      if (low[i] < refLow - tol * 0.1 && close[i] > refLow) sweepBullish = true;
      if (high[i] > refHigh + tol * 0.1 && close[i] < refHigh) sweepBearish = true;
    }
  }

  return {
    structureLabel,
    bosBullish,
    bosBearish,
    chochBullish,
    chochBearish,
    supports,
    resistances,
    sweepBullish,
    sweepBearish,
  };
}

export function detectDivergence(
  high: Float64Array,
  low: Float64Array,
  osc: Float64Array,
  pivotLen = 3
): { bullish: boolean; bearish: boolean; note: string } {
  const n = osc.length;
  if (n < 30) return { bullish: false, bearish: false, note: '' };

  const lowPivots: number[] = [];
  const highPivots: number[] = [];
  for (let i = Math.max(pivotLen, n - 70); i < n - pivotLen; i++) {
    let isL = true;
    let isH = true;
    for (let k = 1; k <= pivotLen; k++) {
      if (low[i] > low[i - k] || low[i] > low[i + k]) isL = false;
      if (high[i] < high[i - k] || high[i] < high[i + k]) isH = false;
    }
    if (isL) lowPivots.push(i);
    if (isH) highPivots.push(i);
  }

  let bullish = false;
  let bearish = false;
  let note = '';

  if (lowPivots.length >= 2) {
    const i1 = lowPivots[lowPivots.length - 2];
    const i2 = lowPivots[lowPivots.length - 1];
    if (i2 - i1 >= 5 && n - 1 - i2 <= 12) {
      if (low[i2] < low[i1] && osc[i2] > osc[i1] + 2) {
        bullish = true;
        note = `Boğa diverjansı (${pivotLen} mum onay gecikmeli)`;
      } else if (low[i2] > low[i1] && osc[i2] < osc[i1] - 2) {
        bullish = true;
        note = `Gizli boğa diverjansı`;
      }
    }
  }

  if (highPivots.length >= 2) {
    const i1 = highPivots[highPivots.length - 2];
    const i2 = highPivots[highPivots.length - 1];
    if (i2 - i1 >= 5 && n - 1 - i2 <= 12) {
      if (high[i2] > high[i1] && osc[i2] < osc[i1] - 2) {
        bearish = true;
        note = `Ayı diverjansı (${pivotLen} mum onay gecikmeli)`;
      } else if (high[i2] < high[i1] && osc[i2] > osc[i1] + 2) {
        bearish = true;
        note = `Gizli ayı diverjansı`;
      }
    }
  }

  return { bullish, bearish, note };
}

// Causal Lorentzian k-NN Classifier (zero lookahead!)
export function calcLorentzianScore(
  close: Float64Array,
  rsi: Float64Array,
  wt1: Float64Array,
  cci: Float64Array,
  adx: Float64Array,
  evalIdx: number,
  horizon = 4,
  k = 8,
  maxLookback = 180
): number {
  if (evalIdx < 35) return 0;
  const fRsi = (i: number) => (rsi[i] - 50) / 50;
  const fWt = (i: number) => Math.max(-1, Math.min(1, wt1[i] / 60));
  const fCci = (i: number) => Math.max(-1, Math.min(1, cci[i] / 200));
  const fAdx = (i: number) => Math.min(1, adx[i] / 50);

  const cur0 = fRsi(evalIdx);
  const cur1 = fWt(evalIdx);
  const cur2 = fCci(evalIdx);
  const cur3 = fAdx(evalIdx);

  const neighbors: { dist: number; label: number }[] = [];
  const start = Math.max(20, evalIdx - maxLookback);
  // Strictly past bars whose future horizon bar is <= evalIdx (zero lookahead!)
  const end = evalIdx - horizon;

  for (let i = start; i <= end; i++) {
    const d =
      Math.log(1 + Math.abs(cur0 - fRsi(i))) +
      Math.log(1 + Math.abs(cur1 - fWt(i))) +
      Math.log(1 + Math.abs(cur2 - fCci(i))) +
      Math.log(1 + Math.abs(cur3 - fAdx(i)));
    const fwdRet = close[i + horizon] - close[i];
    const label = fwdRet > 0 ? 1 : fwdRet < 0 ? -1 : 0;
    neighbors.push({ dist: d, label });
  }

  if (neighbors.length < k) return 0;
  neighbors.sort((a, b) => a.dist - b.dist);
  let sum = 0;
  for (let i = 0; i < k; i++) sum += neighbors[i].label;
  return sum / k; // -1 to +1
}

export function detectCandlePatterns(
  candles: Candle[],
  timeframe: string
): CandlePatternHit | null {
  // Always analyze the last CLOSED candle (strictly causal)
  let idx = candles.length - 1;
  while (idx >= 2 && !candles[idx].isClosed) idx--;
  if (idx < 6) return null;

  const c = candles[idx];
  const prev = candles[idx - 1];
  const prev2 = candles[idx - 2];

  const body = Math.abs(c.close - c.open);
  const range = Math.max(c.high - c.low, 1e-12);
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const isBull = c.close > c.open;
  const isBear = c.close < c.open;

  const pBody = Math.abs(prev.close - prev.open);
  const pRange = Math.max(prev.high - prev.low, 1e-12);
  const pIsBull = prev.close > prev.open;
  const pIsBear = prev.close < prev.open;

  const p2Body = Math.abs(prev2.close - prev2.open);
  const p2Range = Math.max(prev2.high - prev2.low, 1e-12);

  // Local ATR(14) up to closed bar idx
  const atrStart = Math.max(1, idx - 13);
  let atrSum = 0;
  let atrCnt = 0;
  for (let k = atrStart; k <= idx; k++) {
    const tr = Math.max(
      candles[k].high - candles[k].low,
      Math.abs(candles[k].high - candles[k - 1].close),
      Math.abs(candles[k].low - candles[k - 1].close)
    );
    atrSum += tr;
    atrCnt++;
  }
  const atr14 = Math.max(atrCnt > 0 ? atrSum / atrCnt : range, c.close * 0.0015, 1e-9);

  // Relative volume (20-bar)
  const volStart = Math.max(0, idx - 19);
  let volSum = 0;
  for (let k = volStart; k < idx; k++) volSum += candles[k].volume;
  const avgVol = idx > volStart ? volSum / (idx - volStart) : c.volume;
  const rvol = avgVol > 0 ? c.volume / avgVol : 1;

  // 15-bar swing support & resistance proximity
  const srStart = Math.max(0, idx - 15);
  let swingLow = Infinity;
  let swingHigh = -Infinity;
  for (let k = srStart; k < idx; k++) {
    if (candles[k].low < swingLow) swingLow = candles[k].low;
    if (candles[k].high > swingHigh) swingHigh = candles[k].high;
  }
  const nearSupport = c.low <= swingLow + atr14 * 0.35;
  const nearResistance = c.high >= swingHigh - atr14 * 0.35;
  const sweptSupport = c.low < swingLow && c.close > swingLow;
  const sweptResistance = c.high > swingHigh && c.close < swingHigh;

  const trendDown = prev.close < candles[idx - 5].close - atr14 * 0.35;
  const trendUp = prev.close > candles[idx - 5].close + atr14 * 0.35;

  const volBonus = rvol >= 1.4 ? 7 : rvol >= 1.15 ? 4 : 0;
  const volTag = rvol >= 1.35 ? ' · Yüksek hacim onaylı' : '';
  const clampStrength = (base: number, dir: TrendDirection): number => {
    const srBoost = (dir === 'AL' && nearSupport) || (dir === 'SAT' && nearResistance) ? 6 : 0;
    const sweepBoost = (dir === 'AL' && sweptSupport) || (dir === 'SAT' && sweptResistance) ? 4 : 0;
    return Math.max(40, Math.min(96, Math.round(base + volBonus + srBoost + sweepBoost)));
  };

  // 1. Liquidity Sweep Pin Bar (Güçlü Fitil Reddi)
  if (
    lowerWick >= body * 2.4 &&
    lowerWick >= range * 0.6 &&
    upperWick <= range * 0.18 &&
    range >= atr14 * 0.75 &&
    (nearSupport || trendDown)
  ) {
    return {
      name: 'Pin Bar (Alt Likidite Tepkisi)',
      direction: 'AL',
      strength: clampStrength(trendDown ? 83 : 76, 'AL'),
      timeframe,
      barIndex: idx,
      contextNote: `${
        sweptSupport ? 'Dip altındaki stop temizlenip hızlı geri alındı' : 'Destek bölgesinde sert alıcı fitili oluştu'
      }${volTag}. Alıcılar kontrolü devralıyor.`,
    };
  }
  if (
    upperWick >= body * 2.4 &&
    upperWick >= range * 0.6 &&
    lowerWick <= range * 0.18 &&
    range >= atr14 * 0.75 &&
    (nearResistance || trendUp)
  ) {
    return {
      name: 'Pin Bar (Üstten Satış Reddi)',
      direction: 'SAT',
      strength: clampStrength(trendUp ? 83 : 76, 'SAT'),
      timeframe,
      barIndex: idx,
      contextNote: `${
        sweptResistance ? 'Tepe üstü sahte kırılım sonrası sert geri çekildi' : 'Dirençten uzun üst fitille satış geldi'
      }${volTag}. Yukarı denemede satıcılar ağır bastı.`,
    };
  }

  // 2. Bullish / Bearish Engulfing (Yutan Mum)
  if (
    pIsBear &&
    isBull &&
    c.open <= prev.close &&
    c.close >= prev.open &&
    body > pBody * 1.05 &&
    body >= atr14 * 0.45
  ) {
    return {
      name: 'Yutan Boğa (Bullish Engulfing)',
      direction: 'AL',
      strength: clampStrength(trendDown ? 84 : 71, 'AL'),
      timeframe,
      barIndex: idx,
      contextNote: `${
        trendDown ? 'Düşüş ardından son yeşil mum önceki düşüşü tamamen sildi' : 'Son yeşil mum önceki kırmızı mumu tamamen örttü'
      }${volTag}. Kısa vadede alıcı gücü öne geçti.`,
    };
  }
  if (
    pIsBull &&
    isBear &&
    c.open >= prev.close &&
    c.close <= prev.open &&
    body > pBody * 1.05 &&
    body >= atr14 * 0.45
  ) {
    return {
      name: 'Yutan Ayı (Bearish Engulfing)',
      direction: 'SAT',
      strength: clampStrength(trendUp ? 84 : 71, 'SAT'),
      timeframe,
      barIndex: idx,
      contextNote: `${
        trendUp ? 'Yükseliş sonrası son kırmızı mum önceki kazancı tamamen sildi' : 'Son kırmızı mum önceki yeşil mumu tamamen örttü'
      }${volTag}. Satış baskısı hız kazandı.`,
    };
  }

  // 3. Morning Star / Evening Star (3 Mumlu Dönüş)
  if (
    prev2.close < prev2.open &&
    p2Body / p2Range > 0.45 &&
    pBody <= p2Body * 0.42 &&
    isBull &&
    c.close > (prev2.open + prev2.close) * 0.5
  ) {
    return {
      name: 'Sabah Yıldızı (3 Mumlu Dip Dönüşü)',
      direction: 'AL',
      strength: clampStrength(trendDown ? 83 : 76, 'AL'),
      timeframe,
      barIndex: idx,
      contextNote: `Sert düşüş sonrası kararsız ara mum ve güçlü yeşil kapanış geldi${volTag}. Düşüş hızının kesildiğini ve tepki başladığını gösterir.`,
    };
  }
  if (
    prev2.close > prev2.open &&
    p2Body / p2Range > 0.45 &&
    pBody <= p2Body * 0.42 &&
    isBear &&
    c.close < (prev2.open + prev2.close) * 0.5
  ) {
    return {
      name: 'Akşam Yıldızı (3 Mumlu Tepe Dönüşü)',
      direction: 'SAT',
      strength: clampStrength(trendUp ? 83 : 76, 'SAT'),
      timeframe,
      barIndex: idx,
      contextNote: `Yükseliş tepesinde kararsızlık ardından güçlü kırmızı kapanış oluştu${volTag}. Alım iştahının zayıfladığını işaret eder.`,
    };
  }

  // 4. Three White Soldiers / Three Black Crows (3 Güçlü Mum)
  if (
    prev2.close > prev2.open &&
    pIsBull &&
    isBull &&
    p2Body / p2Range >= 0.55 &&
    pBody / pRange >= 0.55 &&
    body / range >= 0.55 &&
    prev.close > prev2.close &&
    c.close > prev.close
  ) {
    return {
      name: '3 Güçlü Alıcı Mumu',
      direction: 'AL',
      strength: clampStrength(80, 'AL'),
      timeframe,
      barIndex: idx,
      contextNote: `Arka arkaya 3 dolgun yeşil mum daha yüksekte kapandı${volTag}. Alıcı momentumu istikrarlı biçimde güçleniyor.`,
    };
  }
  if (
    prev2.close < prev2.open &&
    pIsBear &&
    isBear &&
    p2Body / p2Range >= 0.55 &&
    pBody / pRange >= 0.55 &&
    body / range >= 0.55 &&
    prev.close < prev2.close &&
    c.close < prev.close
  ) {
    return {
      name: '3 Güçlü Satıcı Mumu',
      direction: 'SAT',
      strength: clampStrength(80, 'SAT'),
      timeframe,
      barIndex: idx,
      contextNote: `Arka arkaya 3 dolgun kırmızı mum daha aşağıda kapandı${volTag}. Satıcı kontrolü devam ediyor.`,
    };
  }

  // 5. Tweezer Bottom / Top (Cımbız Dip / Tepe)
  if (Math.abs(prev.low - c.low) <= atr14 * 0.16 && pIsBear && isBull && c.close > prev.close) {
    return {
      name: 'Cımbız Dip (Çift Taban Tepkisi)',
      direction: 'AL',
      strength: clampStrength(trendDown ? 78 : 71, 'AL'),
      timeframe,
      barIndex: idx,
      contextNote: `Son iki mum aynı dip seviyesinden destek bulup yukarı döndü${volTag}. Kısa vadeli taban oluşumuna işaret eder.`,
    };
  }
  if (Math.abs(prev.high - c.high) <= atr14 * 0.16 && pIsBull && isBear && c.close < prev.close) {
    return {
      name: 'Cımbız Tepe (Çift Tavan Reddi)',
      direction: 'SAT',
      strength: clampStrength(trendUp ? 78 : 71, 'SAT'),
      timeframe,
      barIndex: idx,
      contextNote: `Son iki mum aynı zirve seviyesinden geri çevrildi${volTag}. Üst bölgede satış baskısı görülüyor.`,
    };
  }

  // 6. Piercing Line / Dark Cloud Cover
  if (pIsBear && pBody / pRange >= 0.45 && isBull && c.low < prev.close && c.close > (prev.open + prev.close) * 0.5 && c.close < prev.open) {
    return {
      name: 'Delen Mum (Tepki Alışı)',
      direction: 'AL',
      strength: clampStrength(74, 'AL'),
      timeframe,
      barIndex: idx,
      contextNote: `Yeşil mum önceki kırmızı gövdenin yarısından fazlasını geri aldı${volTag}. Satış baskısı yumuşuyor.`,
    };
  }
  if (pIsBull && pBody / pRange >= 0.45 && isBear && c.high > prev.close && c.close < (prev.open + prev.close) * 0.5 && c.close > prev.open) {
    return {
      name: 'Kara Bulut (Üstten Baskı)',
      direction: 'SAT',
      strength: clampStrength(74, 'SAT'),
      timeframe,
      barIndex: idx,
      contextNote: `Kırmızı mum önceki yeşil gövdenin yarısından fazlasını geri verdi${volTag}. Tepede yorulma sinyali veriyor.`,
    };
  }

  // 7. Hammer / Hanging Man
  if (lowerWick >= body * 2.0 && upperWick <= body * 0.65 && body / range > 0.08) {
    if (trendDown || nearSupport) {
      return {
        name: 'Çekiç Mum (Dip Tepkisi)',
        direction: 'AL',
        strength: clampStrength(75, 'AL'),
        timeframe,
        barIndex: idx,
        contextNote: `Düşüş sonrası uzun alt fitille alıcı tepkisi geldi${volTag}. Dipten toparlanma adayını gösterir.`,
      };
    }
    if (trendUp) {
      return {
        name: 'Asılı Adam (Tepe Uyarısı)',
        direction: 'SAT',
        strength: clampStrength(63, 'SAT'),
        timeframe,
        barIndex: idx,
        contextNote: `Yükseliş sonrası alt fitil göründü; alıcılar zorlanıyor olabilir${volTag}. Sonraki mumun kırmızı kapanması riski artırır.`,
      };
    }
  }

  // 8. Shooting Star / Inverted Hammer
  if (upperWick >= body * 2.0 && lowerWick <= body * 0.65 && body / range > 0.08) {
    if (trendUp || nearResistance) {
      return {
        name: 'Kayan Yıldız (Üstten Red)',
        direction: 'SAT',
        strength: clampStrength(75, 'SAT'),
        timeframe,
        barIndex: idx,
        contextNote: `Yüksek seviyede uzun üst fitille satış geldi${volTag}. Alıcıların yukarıda tutunamadığını gösterir.`,
      };
    }
    if (trendDown) {
      return {
        name: 'Ters Çekiç (Alıcı Denemesi)',
        direction: 'AL',
        strength: clampStrength(64, 'AL'),
        timeframe,
        barIndex: idx,
        contextNote: `Düşüş sonrası alıcılar yukarı yokladı${volTag}. Sonraki yeşil kapanış yükseliş teyidi olur.`,
      };
    }
  }

  // 9. Harami (Hamile Mum)
  if (pIsBear && pBody >= atr14 * 0.6 && isBull && c.high <= prev.open && c.low >= prev.close) {
    return {
      name: 'Boğa Hamile (Düşüş Yavaşlaması)',
      direction: 'AL',
      strength: clampStrength(68, 'AL'),
      timeframe,
      barIndex: idx,
      contextNote: `Önceki sert kırmızı mumun içinde küçük yeşil mum oluştu${volTag}. Düşüş hızının kesildiğini gösterir.`,
    };
  }
  if (pIsBull && pBody >= atr14 * 0.6 && isBear && c.high <= prev.close && c.low >= prev.open) {
    return {
      name: 'Ayı Hamile (Yükseliş Yavaşlaması)',
      direction: 'SAT',
      strength: clampStrength(68, 'SAT'),
      timeframe,
      barIndex: idx,
      contextNote: `Önceki güçlü yeşil mumun içinde küçük kırmızı mum oluştu${volTag}. Yukarı ivme soluklanıyor olabilir.`,
    };
  }

  // 10. Marubozu
  if (body / range >= 0.84 && body >= atr14 * 0.65) {
    return {
      name: isBull ? 'Güçlü Alıcı Mumu (Marubozu)' : 'Güçlü Satıcı Mumu (Marubozu)',
      direction: isBull ? 'AL' : 'SAT',
      strength: clampStrength(73, isBull ? 'AL' : 'SAT'),
      timeframe,
      barIndex: idx,
      contextNote: isBull
        ? `Neredeyse fitilsiz tam gövdeli yeşil kapanış oldu${volTag}. Alıcı baskısı çok net.`
        : `Neredeyse fitilsiz tam gövdeli kırmızı kapanış oldu${volTag}. Satıcı baskısı çok net.`,
    };
  }

  // 11. Inside Bar
  if (c.high < prev.high && c.low > prev.low) {
    return {
      name: 'İç Bar Sıkışması (Inside Bar)',
      direction: 'NÖTR',
      strength: 52,
      timeframe,
      barIndex: idx,
      contextNote: `Fiyat bir önceki mumun aralığında sıkıştı; yön kırılımı bekleniyor.`,
    };
  }

  // 12. Doji
  if (body / range <= 0.12) {
    return {
      name: 'Doji (Kararsızlık Mumu)',
      direction: 'NÖTR',
      strength: 46,
      timeframe,
      barIndex: idx,
      contextNote:
        nearSupport || nearResistance
          ? 'Önemli seviye üzerinde alıcı ve satıcı dengede; sonraki mum yönü belirleyecek.'
          : 'Alıcı ve satıcı dengede, net bir kırılım yönü henüz yok.',
    };
  }

  return null;
}

export function calcParabolicSAR(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  step = 0.02,
  maxStep = 0.2
): { sar: Float64Array; direction: Int8Array } {
  const n = close.length;
  const sar = new Float64Array(n);
  const direction = new Int8Array(n);
  if (n < 2) return { sar, direction };

  let isUp = close[1] >= close[0];
  let af = step;
  let ep = isUp ? high[0] : low[0];
  sar[0] = isUp ? low[0] : high[0];
  direction[0] = isUp ? 1 : -1;

  for (let i = 1; i < n; i++) {
    let nextSar = sar[i - 1] + af * (ep - sar[i - 1]);
    if (isUp) {
      nextSar = Math.min(nextSar, low[i - 1], i >= 2 ? low[i - 2] : low[i - 1]);
      if (low[i] < nextSar) {
        isUp = false;
        nextSar = ep;
        ep = low[i];
        af = step;
      } else {
        if (high[i] > ep) {
          ep = high[i];
          af = Math.min(maxStep, af + step);
        }
      }
    } else {
      nextSar = Math.max(nextSar, high[i - 1], i >= 2 ? high[i - 2] : high[i - 1]);
      if (high[i] > nextSar) {
        isUp = true;
        nextSar = ep;
        ep = high[i];
        af = step;
      } else {
        if (low[i] < ep) {
          ep = low[i];
          af = Math.min(maxStep, af + step);
        }
      }
    }
    sar[i] = nextSar;
    direction[i] = isUp ? 1 : -1;
  }
  return { sar, direction };
}

export function calcHeikinAshiSupertrend(
  open: Float64Array,
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  period = 10,
  mult = 3
): { line: Float64Array; direction: Int8Array } {
  const n = close.length;
  if (n === 0) return { line: new Float64Array(0), direction: new Int8Array(0) };
  const haOpen = new Float64Array(n);
  const haClose = new Float64Array(n);
  const haHigh = new Float64Array(n);
  const haLow = new Float64Array(n);

  haOpen[0] = (open[0] + close[0]) * 0.5;
  haClose[0] = (open[0] + high[0] + low[0] + close[0]) * 0.25;
  haHigh[0] = high[0];
  haLow[0] = low[0];

  for (let i = 1; i < n; i++) {
    haClose[i] = (open[i] + high[i] + low[i] + close[i]) * 0.25;
    haOpen[i] = (haOpen[i - 1] + haClose[i - 1]) * 0.5;
    haHigh[i] = Math.max(high[i], haOpen[i], haClose[i]);
    haLow[i] = Math.min(low[i], haOpen[i], haClose[i]);
  }
  return calcSupertrend(haHigh, haLow, haClose, period, mult);
}

export function calcInverseFisherRSI(close: Float64Array, rsiPeriod = 5, wmaPeriod = 9): Float64Array {
  const n = close.length;
  const rsi = calcRSI(close, rsiPeriod);
  const scaled = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    scaled[i] = 0.1 * (rsi[i] - 50);
  }
  const wma = calcWMA(scaled, wmaPeriod);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.max(-10, Math.min(10, wma[i]));
    const e2x = Math.exp(2 * x);
    out[i] = (e2x - 1) / (e2x + 1); // -1 to +1
  }
  return out;
}

export function calcConnorsRSI(
  close: Float64Array,
  rsiLen = 3,
  streakLen = 2,
  rankLen = 100
): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  out.fill(50);
  if (n < 5) return out;

  const rsiPrice = calcRSI(close, rsiLen);
  const streak = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    if (close[i] > close[i - 1]) streak[i] = streak[i - 1] > 0 ? streak[i - 1] + 1 : 1;
    else if (close[i] < close[i - 1]) streak[i] = streak[i - 1] < 0 ? streak[i - 1] - 1 : -1;
    else streak[i] = 0;
  }
  const rsiStreak = calcRSI(streak, streakLen);

  const roc = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    roc[i] = close[i - 1] > 0 ? ((close[i] - close[i - 1]) / close[i - 1]) * 100 : 0;
  }

  for (let i = 1; i < n; i++) {
    const start = Math.max(1, i - rankLen);
    let below = 0;
    const total = i - start;
    for (let j = start; j < i; j++) {
      if (roc[j] < roc[i]) below++;
    }
    const pctRank = total > 0 ? (below / total) * 100 : 50;
    out[i] = (rsiPrice[i] + rsiStreak[i] + pctRank) / 3;
  }
  return out;
}

export function calcParkinsonVolatility(
  high: Float64Array,
  low: Float64Array,
  period = 20
): Float64Array {
  const n = high.length;
  const out = new Float64Array(n);
  const factor = 1 / (4 * Math.LN2);
  const logSq = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ratio = low[i] > 0 ? Math.log(high[i] / low[i]) : 0;
    logSq[i] = ratio * ratio;
  }
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    const len = i - start + 1;
    let sum = 0;
    for (let j = start; j <= i; j++) sum += logSq[j];
    out[i] = Math.sqrt((factor * sum) / len) * 100; // per-bar %
  }
  return out;
}

export function calcAtrPercentile(
  atr: Float64Array,
  close: Float64Array,
  idx: number,
  lookback = 100
): number {
  if (idx < 10) return 50;
  const curPct = close[idx] > 0 ? atr[idx] / close[idx] : 0;
  const start = Math.max(0, idx - lookback + 1);
  let countBelow = 0;
  let total = 0;
  for (let i = start; i < idx; i++) {
    const p = close[i] > 0 ? atr[i] / close[i] : 0;
    if (p < curPct) countBelow++;
    total++;
  }
  return total > 0 ? Math.round((countBelow / total) * 100) : 50;
}

export function detectBarAbsorption(
  open: Float64Array,
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  rvol: Float64Array,
  idx: number
): 'BULL_ABSORB' | 'BEAR_ABSORB' | 'YOK' {
  if (idx < 5) return 'YOK';
  const range = Math.max(high[idx] - low[idx], 1e-12);
  const body = Math.abs(close[idx] - open[idx]);
  const lowerWick = Math.min(open[idx], close[idx]) - low[idx];
  const upperWick = high[idx] - Math.max(open[idx], close[idx]);

  if (rvol[idx] >= 1.5 && body / range <= 0.35) {
    if (lowerWick > upperWick * 1.8 && lowerWick / range >= 0.45) return 'BULL_ABSORB';
    if (upperWick > lowerWick * 1.8 && upperWick / range >= 0.45) return 'BEAR_ABSORB';
  }
  return 'YOK';
}

export function detectOrderBlocksAndFVG(
  candles: Candle[],
  lookback = 80
): { type: 'BULL_OB' | 'BEAR_OB' | 'BULL_FVG' | 'BEAR_FVG' | 'BREAKER'; top: number; bottom: number; barIndex: number }[] {
  const n = candles.length;
  if (n < 15) return [];
  const zones: { type: 'BULL_OB' | 'BEAR_OB' | 'BULL_FVG' | 'BEAR_FVG' | 'BREAKER'; top: number; bottom: number; barIndex: number }[] = [];
  const start = Math.max(2, n - lookback);
  const lastPrice = candles[n - 1].close;

  for (let i = start; i < n - 2; i++) {
    const prev = candles[i - 1];
    const cur = candles[i];
    const next = candles[i + 1];

    // Bullish FVG: low[i+1] > high[i-1]
    if (next.low > prev.high && (next.low - prev.high) / cur.close > 0.0015) {
      if (lastPrice >= prev.high * 0.96) {
        zones.push({ type: 'BULL_FVG', top: next.low, bottom: prev.high, barIndex: i });
      }
    }
    // Bearish FVG: high[i+1] < low[i-1]
    if (next.high < prev.low && (prev.low - next.high) / cur.close > 0.0015) {
      if (lastPrice <= prev.low * 1.04) {
        zones.push({ type: 'BEAR_FVG', top: prev.low, bottom: next.high, barIndex: i });
      }
    }

    // Bullish Order Block: last down candle before strong up expansion
    const curBody = Math.abs(cur.close - cur.open);
    const nextBody = Math.abs(next.close - next.open);
    if (cur.close < cur.open && next.close > next.open && nextBody > curBody * 1.8 && next.close > cur.high) {
      if (lastPrice > cur.low) {
        zones.push({ type: 'BULL_OB', top: cur.high, bottom: cur.low, barIndex: i });
      } else {
        zones.push({ type: 'BREAKER', top: cur.high, bottom: cur.low, barIndex: i });
      }
    }
    // Bearish Order Block: last up candle before strong down expansion
    if (cur.close > cur.open && next.close < next.open && nextBody > curBody * 1.8 && next.close < cur.low) {
      if (lastPrice < cur.high) {
        zones.push({ type: 'BEAR_OB', top: cur.high, bottom: cur.low, barIndex: i });
      } else {
        zones.push({ type: 'BREAKER', top: cur.high, bottom: cur.low, barIndex: i });
      }
    }
  }
  return zones.slice(-6);
}

export function calcRelativeStrengthVsBtc(candles: Candle[], btcCandles?: Candle[]): number | null {
  if (!btcCandles || btcCandles.length < 30 || candles.length < 30) return null;
  const btcMap = new Map<number, number>();
  for (const b of btcCandles) btcMap.set(b.time, b.close);
  const ratios: number[] = [];
  for (const c of candles) {
    const bc = btcMap.get(c.time);
    if (bc && bc > 0) ratios.push(c.close / bc);
  }
  if (ratios.length < 20) return null;
  const rsArr = new Float64Array(ratios);
  const rsRsi = calcRSI(rsArr, 14);
  return Number(rsRsi[rsRsi.length - 1].toFixed(1));
}

/**
 * McGinley Dynamic Moving Average:
 * Automatically adjusts smoothing speed relative to price velocity to eliminate lag and whipsaws.
 */
export function calcMcGinley(src: Float64Array, period = 14): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  out[0] = src[0];
  const k = 0.6 * Math.max(2, period);
  for (let i = 1; i < n; i++) {
    const prev = out[i - 1];
    if (!Number.isFinite(prev) || prev <= 0 || src[i] <= 0) {
      out[i] = src[i];
      continue;
    }
    const ratio = Math.max(0.5, Math.min(2.0, src[i] / prev));
    const denom = k * Math.pow(ratio, 4);
    out[i] = prev + (src[i] - prev) / Math.max(1, denom);
  }
  return out;
}

/**
 * Anchored Swing VWAP (Oto Swing High / Swing Low Kurumsal Maliyet):
 * Finds the most prominent swing high and swing low inside the lookback window
 * and computes cumulative volume-weighted average price forward from each anchor.
 */
export function calcAnchoredSwingVWAP(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  volume: Float64Array,
  lookback = 140
): {
  avwapHigh: Float64Array;
  avwapLow: Float64Array;
  swingHighIdx: number;
  swingLowIdx: number;
  currentHigh: number;
  currentLow: number;
} {
  const n = close.length;
  const avwapHigh = new Float64Array(n).fill(NaN);
  const avwapLow = new Float64Array(n).fill(NaN);
  if (n < 12) {
    return { avwapHigh, avwapLow, swingHighIdx: 0, swingLowIdx: 0, currentHigh: close[n - 1] || 0, currentLow: close[n - 1] || 0 };
  }

  const start = Math.max(0, n - lookback);
  const endLimit = Math.max(start + 1, n - 2);
  let swingHighIdx = start;
  let swingLowIdx = start;
  let maxH = -Infinity;
  let minL = Infinity;

  for (let i = start; i <= endLimit; i++) {
    if (high[i] > maxH) {
      maxH = high[i];
      swingHighIdx = i;
    }
    if (low[i] < minL) {
      minL = low[i];
      swingLowIdx = i;
    }
  }

  let pvH = 0;
  let vvH = 0;
  for (let i = swingHighIdx; i < n; i++) {
    const tp = (high[i] + low[i] + close[i]) / 3;
    const v = Math.max(0, volume[i]);
    pvH += tp * v;
    vvH += v;
    avwapHigh[i] = vvH > 1e-12 ? pvH / vvH : tp;
  }

  let pvL = 0;
  let vvL = 0;
  for (let i = swingLowIdx; i < n; i++) {
    const tp = (high[i] + low[i] + close[i]) / 3;
    const v = Math.max(0, volume[i]);
    pvL += tp * v;
    vvL += v;
    avwapLow[i] = vvL > 1e-12 ? pvL / vvL : tp;
  }

  return {
    avwapHigh,
    avwapLow,
    swingHighIdx,
    swingLowIdx,
    currentHigh: Number.isFinite(avwapHigh[n - 1]) ? avwapHigh[n - 1] : close[n - 1],
    currentLow: Number.isFinite(avwapLow[n - 1]) ? avwapLow[n - 1] : close[n - 1],
  };
}