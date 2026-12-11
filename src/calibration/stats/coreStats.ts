/**
 * Pure TypeScript Statistical & Deterministic Primitives for NEXUS QE v2
 * Zero external dependencies — runs identically in browser, Web Worker, and Node/TSX tests.
 */

export function fnv1aHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function seededRng(seed: number): () => number {
  let s = (Math.floor(seed) || 20261124) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

export function inverseNormalCdf(p: number): number {
  const clamped = Math.max(1e-6, Math.min(1 - 1e-6, p));
  let x = 0;
  for (let k = 0; k < 7; k++) {
    const fx = normalCdf(x) - clamped;
    const pdf = Math.max(1e-9, Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI));
    x -= fx / pdf;
  }
  return x;
}

export function wilsonInterval(
  wins: number,
  n: number,
  z = 1.96
): { center: number; low: number; high: number; n: number } {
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

/**
 * Sample size requirement formula: n = z^2 * p*(1-p) / e^2
 * Example: p = 0.70, marginPct = 5 => ~323 independent samples.
 */
export function requiredSamplesForPrecision(
  marginPct = 5,
  p = 0.7,
  z = 1.96
): number {
  const e = Math.max(0.005, marginPct / 100);
  const clampedP = Math.max(0.01, Math.min(0.99, p));
  return Math.ceil((z * z * clampedP * (1 - clampedP)) / (e * e));
}

export function requiredYearsForPrecision(
  targetSamples: number,
  effectiveTokens: number,
  annualSignalsPerToken: number
): number {
  const denom = Math.max(0.1, effectiveTokens * Math.max(0.25, annualSignalsPerToken));
  return Number((targetSamples / denom).toFixed(2));
}

export function empiricalBayesShrink(
  cellValue: number,
  cellN: number,
  poolPriorValue: number,
  priorStrengthK = 30
): number {
  const n = Math.max(0, cellN);
  const k = Math.max(1, priorStrengthK);
  return (n * cellValue + k * poolPriorValue) / (n + k);
}

/**
 * Time-clustered deterministic block bootstrap for confidence intervals across correlated tokens/bars.
 */
export function clusterBootstrapCI(
  clusters: number[][],
  seed: number,
  alpha = 0.1,
  iterations = 400
): { mean: number; low: number; high: number; pValueGtZero: number } {
  const nonEmpty = clusters.filter((c) => c.length > 0);
  const flat = nonEmpty.flat();
  const nTotal = flat.length;
  if (nTotal === 0 || nonEmpty.length === 0) {
    return { mean: 0, low: 0, high: 0, pValueGtZero: 1 };
  }
  const mean = flat.reduce((a, b) => a + b, 0) / nTotal;
  if (nTotal < 3) {
    return { mean: Number(mean.toFixed(4)), low: Number(mean.toFixed(4)), high: Number(mean.toFixed(4)), pValueGtZero: 1 };
  }

  const rng = seededRng(seed);
  const kClusters = nonEmpty.length;
  const bootMeans: number[] = [];
  let nonPositive = 0;

  for (let b = 0; b < iterations; b++) {
    let sum = 0;
    let cnt = 0;
    for (let i = 0; i < kClusters; i++) {
      const picked = nonEmpty[Math.floor(rng() * kClusters)];
      for (let j = 0; j < picked.length; j++) {
        sum += picked[j];
        cnt++;
      }
    }
    const m = cnt > 0 ? sum / cnt : 0;
    bootMeans.push(m);
    if (m <= 0) nonPositive++;
  }

  bootMeans.sort((a, b) => a - b);
  const loIdx = Math.max(0, Math.floor((alpha / 2) * (iterations - 1)));
  const hiIdx = Math.min(iterations - 1, Math.ceil((1 - alpha / 2) * (iterations - 1)));

  return {
    mean: Number(mean.toFixed(4)),
    low: Number(bootMeans[loIdx].toFixed(4)),
    high: Number(bootMeans[hiIdx].toFixed(4)),
    pValueGtZero: Number(Math.max(1 / (iterations + 1), nonPositive / iterations).toFixed(4)),
  };
}

/**
 * Block bootstrap on a chronologically ordered flat series: contiguous blocks of `blockSize`
 * observations are resampled together (preserves short-range serial correlation).
 */
export function blockBootstrapCI(
  values: number[],
  blockSize: number,
  iterations: number,
  seed: number,
  alpha = 0.1
): { mean: number; low: number; high: number; pValueGtZero: number } {
  const size = Math.max(1, Math.floor(blockSize));
  const clusters: number[][] = [];
  for (let i = 0; i < values.length; i += size) clusters.push(values.slice(i, i + size));
  return clusterBootstrapCI(clusters, seed, alpha, iterations);
}

export function oneSidedMeanPValue(values: number[]): number {
  const n = values.length;
  if (n < 3) return 1;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  let sq = 0;
  for (const v of values) sq += (v - mean) * (v - mean);
  const sd = Math.sqrt(sq / (n - 1));
  if (sd <= 1e-9) return mean > 0 ? 0.001 : 1;
  const t = (mean * Math.sqrt(n)) / sd;
  return Number((1 - normalCdf(t)).toFixed(5));
}

export function twoSampleDiffPValue(a: number[], b: number[]): number {
  if (a.length < 3 || b.length < 3) return 1;
  const ma = a.reduce((s, x) => s + x, 0) / a.length;
  const mb = b.reduce((s, x) => s + x, 0) / b.length;
  const va = a.reduce((s, x) => s + (x - ma) ** 2, 0) / (a.length - 1);
  const vb = b.reduce((s, x) => s + (x - mb) ** 2, 0) / (b.length - 1);
  const se = Math.sqrt(va / a.length + vb / b.length);
  if (se <= 1e-9) return ma > mb ? 0.001 : 1;
  const z = (ma - mb) / se;
  return Number((1 - normalCdf(z)).toFixed(5));
}

export function benjaminiHochbergFdr(
  pValues: number[],
  q = 0.1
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
  for (let k = m - 2; k >= 0; k--) {
    rawQ[k] = Math.min(rawQ[k], rawQ[k + 1]);
  }

  let maxRejectedRank = -1;
  for (let k = 0; k < m; k++) {
    if (indexed[k].p <= ((k + 1) / m) * q) {
      maxRejectedRank = k;
    }
  }

  const rejected = new Array<boolean>(m).fill(false);
  const adjustedQ = new Array<number>(m).fill(1);
  for (let k = 0; k < m; k++) {
    const origIdx = indexed[k].idx;
    adjustedQ[origIdx] = Number(Math.min(1, rawQ[k]).toFixed(4));
    if (k <= maxRejectedRank) rejected[origIdx] = true;
  }

  return { rejected, adjustedQ };
}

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
  const srZero =
    trials <= 1
      ? 0
      : (1 - gamma) * inverseNormalCdf(1 - 1 / trials) +
        gamma * inverseNormalCdf(1 - 1 / (trials * Math.E));
  const srNull = Math.max(0, srZero * Math.sqrt(1 / Math.max(12, nObservations)));
  const denomVar = Math.max(
    1e-6,
    1 - skewness * observedSharpe + ((excessKurtosis + 2) / 4) * observedSharpe * observedSharpe
  );
  const zStat = ((observedSharpe - srNull) * Math.sqrt(nObservations - 1)) / Math.sqrt(denomVar);
  return Number(normalCdf(zStat).toFixed(4));
}

export function computePBO(oosNormalizedRanks: number[]): number {
  if (oosNormalizedRanks.length === 0) return 1;
  let underMedian = 0;
  for (const r of oosNormalizedRanks) {
    if (!Number.isFinite(r) || r <= 0.5) underMedian++;
  }
  return Number((underMedian / oosNormalizedRanks.length).toFixed(4));
}

export function spearmanCorrelation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 8) return 0;
  const rank = (arr: number[]) => {
    const sorted = arr
      .slice(0, n)
      .map((v, i) => ({ v, i }))
      .sort((x, y) => x.v - y.v);
    const r = new Array<number>(n);
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && sorted[j + 1].v === sorted[i].v) j++;
      const avgRank = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[sorted[k].i] = avgRank;
      i = j + 1;
    }
    return r;
  };
  const ra = rank(a);
  const rb = rank(b);
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += ra[i];
    mb += rb[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = ra[i] - ma;
    const y = rb[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-10 ? Number((num / den).toFixed(4)) : 0;
}

export function rollingPercentileRank(
  series: ArrayLike<number>,
  idx: number,
  window: number
): number {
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
  return Math.max(0, Math.min(1, (belowOrEqual - 1) / (count - 1)));
}

/** Full causal series of rolling percentile ranks (value at i uses only bars <= i). */
export function rollingPercentileSeries(series: ArrayLike<number>, window: number): Float64Array {
  const out = new Float64Array(series.length);
  for (let i = 0; i < series.length; i++) out[i] = rollingPercentileRank(series, i, window);
  return out;
}

export function medianVal(values: number[], fallback = 0): number {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) return fallback;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : (valid[mid - 1] + valid[mid]) * 0.5;
}

export function quantileVal(values: number[], q: number, fallback = 0): number {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) return fallback;
  const p = Math.max(0, Math.min(1, q)) * (valid.length - 1);
  const lo = Math.floor(p);
  const hi = Math.ceil(p);
  if (lo === hi) return valid[lo];
  const f = p - lo;
  return valid[lo] * (1 - f) + valid[hi] * f;
}
