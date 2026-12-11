import { Candle, MarketRegime, Timeframe } from '../../types/nexus';
import {
  MarketCharacterCode,
  MarketCharacterResult,
  VarianceRatioStat,
} from '../types';
import {
  calcADX,
  calcATR,
  calcBollinger,
  calcChoppiness,
  calcKaufmanER,
  candlesToArrays,
} from '../../engine/indicators';
import { medianVal, normalCdf, rollingPercentileRank } from '../stats/coreStats';

/**
 * Heteroskedasticity-robust Lo & MacKinlay (1988) Variance Ratio test for lag q.
 */
export function computeVarianceRatio(
  logReturns: number[],
  q: number
): VarianceRatioStat {
  const n = logReturns.length;
  if (n < q * 4 + 10 || q < 2) {
    return { q, vr: 1, zStat: 0, pValue: 1 };
  }

  const mu = logReturns.reduce((s, r) => s + r, 0) / n;
  let sigma1Sq = 0;
  for (let t = 0; t < n; t++) {
    const d = logReturns[t] - mu;
    sigma1Sq += d * d;
  }
  sigma1Sq /= Math.max(1, n - 1);
  if (sigma1Sq <= 1e-18) {
    return { q, vr: 1, zStat: 0, pValue: 1 };
  }

  let sigmaQSq = 0;
  const m = q * (n - q + 1) * (1 - q / n);
  for (let t = q - 1; t < n; t++) {
    let qRet = 0;
    for (let k = 0; k < q; k++) {
      qRet += logReturns[t - k] - mu;
    }
    sigmaQSq += qRet * qRet;
  }
  sigmaQSq /= Math.max(1, m);

  const vr = sigmaQSq / sigma1Sq;

  // Heteroskedasticity-consistent asymptotic variance theta(q)
  const denomSumSq = Math.pow(sigma1Sq * (n - 1), 2);
  let theta = 0;
  for (let j = 1; j < q; j++) {
    let deltaJ = 0;
    for (let t = j + 1; t < n; t++) {
      const e1 = logReturns[t] - mu;
      const e2 = logReturns[t - j] - mu;
      deltaJ += e1 * e1 * e2 * e2;
    }
    deltaJ = (n * deltaJ) / Math.max(1e-18, denomSumSq);
    const weight = (2 * (q - j)) / q;
    theta += weight * weight * deltaJ;
  }

  const zStat = theta > 1e-12 ? (vr - 1) / Math.sqrt(theta) : 0;
  const pValue = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(zStat)))));
  return {
    q,
    vr: Number(vr.toFixed(4)),
    zStat: Number(zStat.toFixed(3)),
    pValue: Number(pValue.toFixed(4)),
  };
}

/**
 * Detrended Fluctuation Analysis (DFA-1) Hurst exponent estimator on log-returns.
 */
export function computeDfaHurst(logReturns: number[]): number {
  const n = logReturns.length;
  if (n < 64) return 0.5;

  const mean = logReturns.reduce((s, v) => s + v, 0) / n;
  const profile = new Float64Array(n);
  let cum = 0;
  for (let i = 0; i < n; i++) {
    cum += logReturns[i] - mean;
    profile[i] = cum;
  }

  const scales = [8, 12, 16, 24, 32, 48, 64].filter((s) => s * 2 <= n);
  if (scales.length < 3) return 0.5;

  const logScales: number[] = [];
  const logFlucts: number[] = [];

  for (const s of scales) {
    const numBoxes = Math.floor(n / s);
    if (numBoxes < 2) continue;
    let sumSq = 0;
    let totalPts = 0;
    const meanX = (s - 1) / 2;
    let varX = 0;
    for (let x = 0; x < s; x++) varX += (x - meanX) * (x - meanX);

    for (let b = 0; b < numBoxes; b++) {
      const start = b * s;
      let meanY = 0;
      for (let x = 0; x < s; x++) meanY += profile[start + x];
      meanY /= s;

      let covXY = 0;
      for (let x = 0; x < s; x++) {
        covXY += (x - meanX) * (profile[start + x] - meanY);
      }
      const slope = varX > 0 ? covXY / varX : 0;
      const intercept = meanY - slope * meanX;

      for (let x = 0; x < s; x++) {
        const err = profile[start + x] - (slope * x + intercept);
        sumSq += err * err;
        totalPts++;
      }
    }

    const fluct = Math.sqrt(sumSq / Math.max(1, totalPts));
    if (fluct > 1e-12) {
      logScales.push(Math.log(s));
      logFlucts.push(Math.log(fluct));
    }
  }

  if (logScales.length < 3) return 0.5;
  const mx = logScales.reduce((a, b) => a + b, 0) / logScales.length;
  const my = logFlucts.reduce((a, b) => a + b, 0) / logFlucts.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < logScales.length; i++) {
    num += (logScales[i] - mx) * (logFlucts[i] - my);
    den += (logScales[i] - mx) * (logScales[i] - mx);
  }
  const h = den > 0 ? num / den : 0.5;
  return Number(Math.max(0.1, Math.min(0.95, h)).toFixed(3));
}

export function computeAutocorr(values: number[], lag = 1): number {
  const n = values.length;
  if (n <= lag + 4) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    den += d * d;
    if (i >= lag) {
      num += d * (values[i - lag] - mean);
    }
  }
  return den > 1e-18 ? Number((num / den).toFixed(4)) : 0;
}

/**
 * Classifies a token × timeframe into TREND | ORTALAMAYA_DÖNÜŞ | RASTGELE (Phase 2).
 */
export function analyzeMarketCharacter(
  token: string,
  tf: Timeframe,
  candles: Candle[]
): MarketCharacterResult {
  const n = candles.length;
  if (n < 80) {
    return {
      token,
      tf,
      character: 'RASTGELE',
      hurstDfa: 0.5,
      erMedian: 0.25,
      autocorrLag1: 0,
      varianceRatios: [],
      confidenceNote: 'Yetersiz bar (<80) — rastgele yürüyüş varsayımı',
    };
  }

  const logReturns: number[] = [];
  for (let i = 1; i < n; i++) {
    const cPrev = candles[i - 1].close;
    const cCur = candles[i].close;
    if (cPrev > 0 && cCur > 0) {
      logReturns.push(Math.log(cCur / cPrev));
    }
  }

  const varianceRatios = [2, 4, 8, 16].map((q) => computeVarianceRatio(logReturns, q));
  const hurstDfa = computeDfaHurst(logReturns);
  const autocorrLag1 = computeAutocorr(logReturns, 1);

  const arr = candlesToArrays(candles);
  const erSeries = calcKaufmanER(arr.close, 10);
  const erVals: number[] = [];
  for (let i = 20; i < erSeries.length; i++) {
    if (Number.isFinite(erSeries[i])) erVals.push(erSeries[i]);
  }
  const erMedian = Number(medianVal(erVals, 0.25).toFixed(3));

  const vrAvg =
    varianceRatios.reduce((s, r) => s + r.vr, 0) / Math.max(1, varianceRatios.length);
  const anySigTrend = varianceRatios.some((r) => r.vr > 1.08 && r.pValue < 0.05);
  const anySigMr = varianceRatios.some((r) => r.vr < 0.92 && r.pValue < 0.05);

  let character: MarketCharacterCode = 'RASTGELE';
  let confidenceNote = 'Rastgele yürüyüşe yakın (VR≈1, H≈0.5)';

  if ((hurstDfa >= 0.56 || vrAvg >= 1.12 || anySigTrend) && autocorrLag1 > -0.05) {
    character = 'TREND';
    confidenceNote = `Kalıcı trend yapısı (H=${hurstDfa}, VR_ort=${vrAvg.toFixed(2)}, ER_med=${erMedian})`;
  } else if (hurstDfa <= 0.44 || vrAvg <= 0.88 || anySigMr || autocorrLag1 <= -0.09) {
    character = 'ORTALAMAYA_DÖNÜŞ';
    confidenceNote = `Ortalamaya dönüş karakteri (H=${hurstDfa}, VR_ort=${vrAvg.toFixed(2)}, lag1=${autocorrLag1})`;
  }

  return {
    token,
    tf,
    character,
    hurstDfa,
    erMedian,
    autocorrLag1,
    varianceRatios,
    confidenceNote,
  };
}

/**
 * Strictly causal per-bar market regime (spec §2.5): TREND | RANGE | CHOP | EXPANSION.
 * Rule based on ROLLING PERCENTILES (no absolute thresholds except an ADX floor):
 * ADX, Choppiness, Kaufman ER, ATR% and Bollinger width are each ranked against the
 * previous `window` bars, so the same rules adapt to every token and timeframe.
 */
export function classifyCausalRegimeSeries(candles: Candle[], window = 300): MarketRegime[] {
  const n = candles.length;
  const out: MarketRegime[] = new Array(n).fill('RANGE');
  if (n < 30) return out;

  const arr = candlesToArrays(candles);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const adx = calcADX(arr.high, arr.low, arr.close, 14);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);
  const er = calcKaufmanER(arr.close, 10);
  const bb = calcBollinger(arr.close, 20, 2.0);
  const atrPct = new Float64Array(n);
  const bbw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    atrPct[i] = arr.close[i] > 0 ? atr[i] / arr.close[i] : 0;
    bbw[i] = bb.mid[i] > 0 ? (bb.upper[i] - bb.lower[i]) / bb.mid[i] : 0;
  }

  for (let i = 25; i < n; i++) {
    const w = Math.min(window, Math.max(40, i + 1));
    const adxP = rollingPercentileRank(adx.adx, i, w);
    const chopP = rollingPercentileRank(chop, i, w);
    const erP = rollingPercentileRank(er, i, w);
    const atrP = rollingPercentileRank(atrPct, i, w);
    const bbwP = rollingPercentileRank(bbw, i, w);

    if (atrP >= 0.85 && bbwP >= 0.8 && erP >= 0.5) {
      out[i] = 'EXPANSION';
    } else if (adx.adx[i] >= 18 && adxP >= 0.55 && chopP <= 0.5 && erP >= 0.45) {
      out[i] = 'TREND';
    } else if (chopP >= 0.7 && erP <= 0.35) {
      out[i] = 'CHOP';
    } else {
      out[i] = 'RANGE';
    }
  }

  return out;
}

/**
 * Rolling, strictly causal market CHARACTER per bar (K0 input):
 * Lo–MacKinlay variance ratio VR(q) on the last `window` log returns (homoskedastic z)
 * plus lag-1 autocorrelation. O(n) via prefix sums.
 *  - TREND:              VR z >= +1.64 (persistent returns)
 *  - ORTALAMAYA_DÖNÜŞ:   VR z <= -1.64 (anti-persistent returns)
 *  - RASTGELE:           random walk cannot be rejected
 */
export function rollingMarketCharacterSeries(
  candles: Candle[],
  window = 200,
  q = 4
): { character: MarketCharacterCode[]; vr: Float64Array; vrZ: Float64Array; ac1: Float64Array } {
  const n = candles.length;
  const character: MarketCharacterCode[] = new Array(n).fill('RASTGELE');
  const vr = new Float64Array(n).fill(1);
  const vrZ = new Float64Array(n);
  const ac1 = new Float64Array(n);
  if (n < q + 10) return { character, vr, vrZ, ac1 };

  const r = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const a = candles[i - 1].close;
    const b = candles[i].close;
    r[i] = a > 0 && b > 0 ? Math.log(b / a) : 0;
  }
  // q-period overlapping sums
  const sq = new Float64Array(n);
  for (let i = q; i < n; i++) {
    let s = 0;
    for (let k = 0; k < q; k++) s += r[i - k];
    sq[i] = s;
  }
  // prefix sums
  const P = (f: (i: number) => number) => {
    const out = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) out[i + 1] = out[i] + f(i);
    return out;
  };
  const pr = P((i) => r[i]);
  const pr2 = P((i) => r[i] * r[i]);
  const ps = P((i) => sq[i]);
  const ps2 = P((i) => sq[i] * sq[i]);
  const prr = P((i) => (i >= 1 ? r[i] * r[i - 1] : 0));
  const sum = (p: Float64Array, a: number, b: number) => p[b + 1] - p[a];

  const minW = Math.max(40, q * 8);
  for (let i = q + minW; i < n; i++) {
    const w = Math.min(window, i - q);
    const a = i - w + 1;
    const m = sum(pr, a, i) / w;
    const var1 = sum(pr2, a, i) / w - m * m;
    if (var1 <= 1e-18) continue;
    const ms = sum(ps, a, i) / w;
    const varQ = sum(ps2, a, i) / w - ms * ms;
    const v = varQ / (q * var1);
    const se = Math.sqrt((2 * (2 * q - 1) * (q - 1)) / (3 * q * w));
    const z = (v - 1) / Math.max(se, 1e-9);
    const cov1 = sum(prr, a + 1, i) / Math.max(1, w - 1) - m * m;
    vr[i] = v;
    vrZ[i] = z;
    ac1[i] = cov1 / var1;
    character[i] = z >= 1.64 ? 'TREND' : z <= -1.64 ? 'ORTALAMAYA_DÖNÜŞ' : 'RASTGELE';
  }
  return { character, vr, vrZ, ac1 };
}
