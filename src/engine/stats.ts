/**
 * Pure TypeScript Statistical & Overfit-Control Primitives (V3)
 * Zero external dependencies — safe for both Node.js (server/scripts) and browser.
 */

export interface WilsonResult {
  center: number;
  low: number;
  high: number;
  n: number;
}

export function wilsonInterval(wins: number, n: number, z = 1.96): WilsonResult {
  if (!Number.isFinite(n) || n <= 0) {
    return { center: 0, low: 0, high: 1, n: 0 };
  }
  const safeWins = Math.max(0, Math.min(n, wins));
  const p = safeWins / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    center: Number(center.toFixed(4)),
    low: Number(Math.max(0, center - half).toFixed(4)),
    high: Number(Math.min(1, center + half).toFixed(4)),
    n,
  };
}

export function computeBrierScore(predictions: number[], outcomes: (0 | 1 | boolean)[]): number {
  const n = Math.min(predictions.length, outcomes.length);
  if (n <= 0) return 0.25;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = Math.max(0, Math.min(1, Number(predictions[i]) || 0));
    const y = outcomes[i] === true || outcomes[i] === 1 ? 1 : 0;
    const d = p - y;
    sum += d * d;
  }
  return Number((sum / n).toFixed(5));
}

export interface EceBin {
  binIndex: number;
  low: number;
  high: number;
  count: number;
  meanPredicted: number;
  empiricalRate: number;
}

export function computeECE(
  predictions: number[],
  outcomes: (0 | 1 | boolean)[],
  numBins = 5
): { ece: number; bins: EceBin[] } {
  const n = Math.min(predictions.length, outcomes.length);
  const bCount = Math.max(2, Math.min(20, Math.round(numBins)));
  const buckets: { preds: number[]; ys: number[] }[] = Array.from({ length: bCount }, () => ({
    preds: [],
    ys: [],
  }));

  for (let i = 0; i < n; i++) {
    const p = Math.max(0, Math.min(1, Number(predictions[i]) || 0));
    const y = outcomes[i] === true || outcomes[i] === 1 ? 1 : 0;
    const idx = Math.min(bCount - 1, Math.max(0, Math.floor(p * bCount)));
    buckets[idx].preds.push(p);
    buckets[idx].ys.push(y);
  }

  let ece = 0;
  const bins: EceBin[] = buckets.map((bk, idx) => {
    const cnt = bk.preds.length;
    if (cnt === 0 || n === 0) {
      return {
        binIndex: idx,
        low: Number((idx / bCount).toFixed(2)),
        high: Number(((idx + 1) / bCount).toFixed(2)),
        count: 0,
        meanPredicted: Number(((idx + 0.5) / bCount).toFixed(4)),
        empiricalRate: 0,
      };
    }
    const meanP = bk.preds.reduce((a, b) => a + b, 0) / cnt;
    const emp = bk.ys.reduce((a, b) => a + b, 0) / cnt;
    ece += (cnt / n) * Math.abs(emp - meanP);
    return {
      binIndex: idx,
      low: Number((idx / bCount).toFixed(2)),
      high: Number(((idx + 1) / bCount).toFixed(2)),
      count: cnt,
      meanPredicted: Number(meanP.toFixed(4)),
      empiricalRate: Number(emp.toFixed(4)),
    };
  });

  return { ece: Number(ece.toFixed(5)), bins };
}

/** Standard normal CDF approximation (Abramowitz & Stegun) */
export function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return 0.5;
  if (z > 8) return 1;
  if (z < -8) return 0;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804 * Math.exp((-z * z) / 2);
  const prob =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - prob : prob;
}

/**
 * Deflated Sharpe Ratio (Bailey & López de Prado):
 * Adjusts observed Sharpe against expected maximum Sharpe across `nTrials` independent attempts.
 */
export function deflatedSharpeRatio(
  observedSharpe: number,
  nObservations: number,
  nTrials: number,
  skewness = 0,
  excessKurtosis = 0
): number {
  if (nObservations <= 3 || !Number.isFinite(observedSharpe)) return 0;
  const trials = Math.max(1, nTrials);
  const gamma = 0.5772156649;

  // Approximate E[max(SR)] for N trials under standard normal null
  const invNorm = (p: number) => {
    // Rational approximation (Beasley-Springer-Moro style simple Newton refine)
    const clamped = Math.max(1e-6, Math.min(1 - 1e-6, p));
    let x = 0;
    for (let k = 0; k < 6; k++) {
      const fx = normalCdf(x) - clamped;
      const pdf = Math.max(1e-9, Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI));
      x -= fx / pdf;
    }
    return x;
  };

  const srZero =
    trials <= 1
      ? 0
      : (1 - gamma) * invNorm(1 - 1 / trials) + gamma * invNorm(1 - 1 / (trials * Math.E));
  const srNull = Math.max(0, srZero * Math.sqrt(1 / Math.max(12, nObservations)));

  const denomVar = Math.max(
    1e-6,
    1 - skewness * observedSharpe + ((excessKurtosis + 2) / 4) * observedSharpe * observedSharpe
  );
  const zStat = ((observedSharpe - srNull) * Math.sqrt(nObservations - 1)) / Math.sqrt(denomVar);
  return Number(normalCdf(zStat).toFixed(4));
}

/**
 * Probability of Backtest Overfitting (PBO) estimator across OOS fold relative ranks in (0, 1].
 * Lower rank (< 0.5) means the in-sample winner performed below median out-of-sample.
 */
export function computePBO(oosNormalizedRanks: number[]): number {
  if (oosNormalizedRanks.length === 0) return 1;
  let underMedian = 0;
  for (const r of oosNormalizedRanks) {
    if (!Number.isFinite(r) || r <= 0.5) underMedian++;
  }
  return Number((underMedian / oosNormalizedRanks.length).toFixed(4));
}

/**
 * Benjamini-Hochberg False Discovery Rate (FDR) correction for multiple pattern/feature testing.
 */
export function benjaminiHochbergFdr(
  pValues: number[],
  alpha = 0.05
): { rejected: boolean[]; adjustedQ: number[] } {
  const m = pValues.length;
  if (m === 0) return { rejected: [], adjustedQ: [] };

  const indexed = pValues.map((p, idx) => ({
    idx,
    p: Math.max(0, Math.min(1, Number.isFinite(p) ? p : 1)),
  }));
  indexed.sort((a, b) => a.p - b.p);

  const rawQ = new Array<number>(m);
  for (let k = 0; k < m; k++) {
    rawQ[k] = (indexed[k].p * m) / (k + 1);
  }
  // Enforce monotonicity from largest to smallest
  for (let k = m - 2; k >= 0; k--) {
    rawQ[k] = Math.min(rawQ[k], rawQ[k + 1]);
  }

  let maxRejectedRank = -1;
  for (let k = 0; k < m; k++) {
    if (indexed[k].p <= ((k + 1) / m) * alpha) {
      maxRejectedRank = k;
    }
  }

  const rejected = new Array<boolean>(m).fill(false);
  const adjustedQ = new Array<number>(m).fill(1);
  for (let k = 0; k < m; k++) {
    const origIdx = indexed[k].idx;
    adjustedQ[origIdx] = Number(Math.min(1, rawQ[k]).toFixed(4));
    if (k <= maxRejectedRank) {
      rejected[origIdx] = true;
    }
  }

  return { rejected, adjustedQ };
}
