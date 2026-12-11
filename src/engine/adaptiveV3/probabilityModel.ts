import { NEXUS_CONFIG } from '../../config/nexusConfig';
import {
  CalibrationReliabilityBin,
  ProbabilityCalibrationModel,
  Timeframe,
} from '../../types/nexus';

export interface CalibrationSample {
  strengthScore: number; // 0..100
  won: boolean; // true if positive R outcome (TP1/win)
}

export function wilsonConfidenceInterval(
  wins: number,
  n: number,
  z = 1.96
): { low: number; high: number } {
  if (n <= 0) return { low: 0, high: 1 };
  const p = Math.max(0, Math.min(1, wins / n));
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    low: Number(Math.max(0, center - half).toFixed(4)),
    high: Number(Math.min(1, center + half).toFixed(4)),
  };
}

function sigmoid(z: number): number {
  if (z > 20) return 1 - 1e-9;
  if (z < -20) return 1e-9;
  return 1 / (1 + Math.exp(-z));
}

/** Regularized logistic regression (Platt scaling) on x = (strengthScore - 50) / 25. */
function trainPlatt(samples: CalibrationSample[]): { a: number; b: number } {
  const n = samples.length;
  const wins = samples.reduce((acc, s) => acc + (s.won ? 1 : 0), 0);
  const base = n > 0 ? wins / n : 0.5;
  let a = 0.8;
  let b = Math.log(Math.max(0.05, base) / Math.max(0.05, 1 - base));
  const lr = 0.08;
  const l2 = 0.02;
  if (n === 0) return { a: 0, b: 0 };
  for (let epoch = 0; epoch < 220; epoch++) {
    let gradA = 0;
    let gradB = 0;
    for (const s of samples) {
      const x = (Math.max(0, Math.min(100, s.strengthScore)) - 50) / 25;
      const y = s.won ? 1 : 0;
      const err = sigmoid(a * x + b) - y;
      gradA += err * x;
      gradB += err;
    }
    a -= lr * (gradA / n + l2 * a);
    b -= lr * (gradB / n + l2 * b);
  }
  return { a, b };
}

/** Fraction of the (chronologically ordered) samples kept out of the fit to score it honestly. */
export const CALIBRATION_HOLDOUT_FRACTION = 0.3;
/** A holdout smaller than this cannot show skill; the model then stays "kalibrasyonsuz". */
export const MIN_CALIBRATION_HOLDOUT = 12;

/**
 * Platt calibration with an honest, out-of-sample skill check.
 *
 * `samples` MUST be in chronological order (oldest first). The model is fitted on the first 70 %,
 * and Brier / Brier-skill are measured on the last 30 % against the training base rate. Only a
 * holdout skill of at least +0.02 marks the model `beatsBaseline`; an in-sample fit always "beats"
 * the base rate a little, so in-sample skill is never used for that flag. The final Platt
 * coefficients are then refitted on all samples (the holdout only decides whether they are trusted).
 */
export function fitProbabilityCalibration(
  samples: CalibrationSample[],
  timeframe: Timeframe,
  seed = NEXUS_CONFIG.calibration.defaultSeed
): ProbabilityCalibrationModel {
  const n = samples.length;
  const minSamples = NEXUS_CONFIG.calibration.minCalibrationSamples;
  if (n === 0) {
    return {
      version: NEXUS_CONFIG.strategyVersion,
      trainedAt: Date.now(),
      seed,
      timeframe,
      sampleCount: 0,
      baselineWinRate: 0.5,
      brierScore: 0.25,
      baselineBrier: 0.25,
      brierSkillScore: 0,
      beatsBaseline: false,
      plattA: 0,
      plattB: 0,
      bins: [],
      skillEvaluation: 'YETERSIZ',
      holdoutSampleCount: 0,
    };
  }

  const winsTotal = samples.reduce((acc, s) => acc + (s.won ? 1 : 0), 0);
  const baselineWinRate = winsTotal / n;

  // ---- out-of-sample skill (chronological holdout)
  const nHold = Math.floor(n * CALIBRATION_HOLDOUT_FRACTION);
  const train = samples.slice(0, n - nHold);
  const hold = samples.slice(n - nHold);
  let holdBrier = 0.25;
  let holdBaseBrier = 0.25;
  let holdSkill = 0;
  const holdoutUsable = n >= minSamples && nHold >= MIN_CALIBRATION_HOLDOUT;
  if (holdoutUsable) {
    const fitTrain = trainPlatt(train);
    const trainBase = train.reduce((acc, s) => acc + (s.won ? 1 : 0), 0) / Math.max(1, train.length);
    let bs = 0;
    let bb = 0;
    for (const s of hold) {
      const x = (Math.max(0, Math.min(100, s.strengthScore)) - 50) / 25;
      const y = s.won ? 1 : 0;
      const p = sigmoid(fitTrain.a * x + fitTrain.b);
      bs += (p - y) * (p - y);
      bb += (trainBase - y) * (trainBase - y);
    }
    holdBrier = bs / nHold;
    holdBaseBrier = bb / nHold;
    holdSkill = holdBaseBrier > 1e-9 ? 1 - holdBrier / holdBaseBrier : 0;
  }

  const { a, b } = trainPlatt(samples);

  const binCount = NEXUS_CONFIG.calibration.reliabilityBins;
  const binBuckets: Array<{ preds: number[]; wins: number }> = Array.from({ length: binCount }, () => ({
    preds: [],
    wins: 0,
  }));
  for (const s of samples) {
    const x = (Math.max(0, Math.min(100, s.strengthScore)) - 50) / 25;
    const p = sigmoid(a * x + b);
    const binIdx = Math.min(binCount - 1, Math.max(0, Math.floor(p * binCount)));
    binBuckets[binIdx].preds.push(p);
    if (s.won) binBuckets[binIdx].wins++;
  }

  const beatsBaseline = holdoutUsable && holdSkill >= 0.02;

  const bins: CalibrationReliabilityBin[] = binBuckets.map((bk, idx) => {
    const cnt = bk.preds.length;
    const meanPred = cnt > 0 ? bk.preds.reduce((u, v) => u + v, 0) / cnt : (idx + 0.5) / binCount;
    const emp = cnt > 0 ? bk.wins / cnt : 0;
    return {
      binIndex: idx,
      low: Number((idx / binCount).toFixed(2)),
      high: Number(((idx + 1) / binCount).toFixed(2)),
      meanPredicted: Number(meanPred.toFixed(4)),
      empiricalWinRate: Number(emp.toFixed(4)),
      count: cnt,
    };
  });

  return {
    version: NEXUS_CONFIG.strategyVersion,
    trainedAt: Date.now(),
    seed,
    timeframe,
    sampleCount: n,
    baselineWinRate: Number(baselineWinRate.toFixed(4)),
    // Brier numbers are the OUT-OF-SAMPLE holdout values (0.25/0.25 when the holdout is too small)
    brierScore: Number(holdBrier.toFixed(5)),
    baselineBrier: Number(holdBaseBrier.toFixed(5)),
    brierSkillScore: Number(holdSkill.toFixed(4)),
    beatsBaseline,
    plattA: Number(a.toFixed(4)),
    plattB: Number(b.toFixed(4)),
    bins,
    skillEvaluation: holdoutUsable ? 'HOLDOUT' : 'YETERSIZ',
    holdoutSampleCount: holdoutUsable ? nHold : 0,
  };
}

/**
 * A calibration model is trusted only when its skill was measured on an out-of-sample holdout and
 * beat the base rate there. Models saved before holdout scoring existed were scored in-sample, so
 * they are not trusted until refitted.
 */
export function isCalibrationModelTrusted(model: ProbabilityCalibrationModel | null | undefined): boolean {
  return Boolean(
    model &&
      model.sampleCount >= NEXUS_CONFIG.calibration.minCalibrationSamples &&
      model.beatsBaseline &&
      model.skillEvaluation === 'HOLDOUT'
  );
}

export function predictCalibratedProbability(
  model: ProbabilityCalibrationModel | null | undefined,
  strengthScore: number,
  requireBeatsBaseline = true
): {
  calibrated: boolean;
  prob: number | null;
  probPct: number | null;
  ciLowPct: number | null;
  ciHighPct: number | null;
  label: string;
} {
  const clampedStrength = Math.round(Math.max(0, Math.min(100, strengthScore)));
  if (
    !model ||
    model.sampleCount < NEXUS_CONFIG.calibration.minCalibrationSamples ||
    (requireBeatsBaseline && !isCalibrationModelTrusted(model))
  ) {
    return {
      calibrated: false,
      prob: null,
      probPct: null,
      ciLowPct: null,
      ciHighPct: null,
      label: `GÜÇ ${clampedStrength} (Kalibrasyonsuz)`,
    };
  }

  const x = (clampedStrength - 50) / 25;
  const p = Math.max(0.05, Math.min(0.95, sigmoid(model.plattA * x + model.plattB)));
  const binIdx = Math.min(model.bins.length - 1, Math.max(0, Math.floor(p * model.bins.length)));
  const bin = model.bins[binIdx];
  const effN = bin && bin.count >= 6 ? bin.count : model.sampleCount;
  const effWins = bin && bin.count >= 6 ? Math.round(bin.empiricalWinRate * bin.count) : Math.round(p * model.sampleCount);
  const ci = wilsonConfidenceInterval(effWins, effN, 1.96);

  const probPct = Math.round(p * 100);
  const ciLowPct = Math.round(ci.low * 100);
  const ciHighPct = Math.round(ci.high * 100);

  return {
    calibrated: true,
    prob: Number(p.toFixed(4)),
    probPct,
    ciLowPct,
    ciHighPct,
    label: `P≈%${probPct} [%${ciLowPct}–%${ciHighPct}]`,
  };
}

/**
 * Variable post-cost R calculation:
 * (round-trip taker fee + ATR-scaled slippage + expected funding carry) / stop-loss distance %
 */
export function computeVariableCostR(
  entryPrice: number,
  stopLossPrice: number,
  atrPct: number,
  expectedHoldBars = 12,
  timeframeHours = 1
): number {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(stopLossPrice)) return 0.2;
  const slDistPct = Math.max(0.002, Math.abs(entryPrice - stopLossPrice) / entryPrice);
  const rtFeeFrac = (NEXUS_CONFIG.costs.takerFeeBpsPerSide * 2) / 10_000;
  const slippageBps = NEXUS_CONFIG.costs.baseSlippageBps + Math.max(0, atrPct) * NEXUS_CONFIG.costs.atrSlippageCoeff * 10;
  const rtSlippageFrac = (slippageBps * 2) / 10_000;
  const holdHours = Math.max(1, expectedHoldBars * timeframeHours);
  const fundingPeriods = holdHours / 8;
  const fundingFrac = (fundingPeriods * NEXUS_CONFIG.costs.funding8hDefaultBps) / 10_000;

  const totalCostFrac = rtFeeFrac + rtSlippageFrac + fundingFrac;
  return Number((totalCostFrac / slDistPct).toFixed(3));
}

export function computeExpectedValueR(winProb: number, rWin: number, costR: number): number {
  const p = Math.max(0, Math.min(1, winProb));
  const ev = p * rWin - (1 - p) * 1.0 - costR;
  return Number(ev.toFixed(3));
}
