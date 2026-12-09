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
import { medianVal, normalCdf } from '../stats/coreStats';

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
 * Strictly causal per-bar market regime classification for trade tagging & conditional lift.
 */
export function classifyCausalRegimeSeries(candles: Candle[]): MarketRegime[] {
  const n = candles.length;
  const out: MarketRegime[] = new Array(n).fill('YATAY');
  if (n < 30) return out;

  const arr = candlesToArrays(candles);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const adx = calcADX(arr.high, arr.low, arr.close, 14);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);
  const bb = calcBollinger(arr.close, 20, 2.0);

  for (let i = 25; i < n; i++) {
    const c = arr.close[i];
    const atrPct = c > 0 ? atr[i] / c : 0;
    const bbWidth = bb.mid[i] > 0 ? (bb.upper[i] - bb.lower[i]) / bb.mid[i] : 0.04;
    const prevDrop = i >= 6 && arr.close[i - 6] > 0 ? (c - arr.close[i - 6]) / arr.close[i - 6] : 0;

    if (prevDrop <= -0.08 && atrPct >= 0.03) {
      out[i] = 'KAPİTÜLASYON';
    } else if (atrPct >= 0.035) {
      out[i] = 'YÜKSEK_VOL';
    } else if (bbWidth <= 0.035 && chop[i] >= 54) {
      out[i] = 'SIKIŞMA';
    } else if (adx.adx[i] >= 22 && chop[i] < 54) {
      out[i] = 'TREND';
    } else {
      out[i] = 'YATAY';
    }
  }

  return out;
}
