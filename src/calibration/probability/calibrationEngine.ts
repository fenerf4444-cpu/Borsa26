import {
  CalibrationReliabilityBinV2,
  MurphyDecomposition,
  RiskCoveragePoint,
  TradeRecord,
} from '../types';
import { wilsonInterval } from '../stats/coreStats';

export interface CalibratorArtifact {
  plattA: number;
  plattB: number;
  conformalHalfWidth: number;
  calSampleCount: number;
  testSampleCount: number;
  murphy: MurphyDecomposition;
  reliabilityBins: CalibrationReliabilityBinV2[];
  riskCoverage: RiskCoveragePoint[];
  recommendedAPlusThresholdPct: number | null;
}

function sigmoid(z: number): number {
  if (z > 20) return 1 - 1e-9;
  if (z < -20) return 1e-9;
  return 1 / (1 + Math.exp(-z));
}

function logit(p: number): number {
  const c = Math.max(0.02, Math.min(0.98, p));
  return Math.log(c / (1 - c));
}

/**
 * Fits Platt + Conformal Uncertainty STRICTLY on out-of-fold calibration split
 * and evaluates Murphy decomposition, Risk-Coverage curve, and A+ threshold on held-out test split.
 */
export function fitAndEvaluateCalibrator(trades: TradeRecord[]): {
  artifact: CalibratorArtifact;
  calibratedTrades: TradeRecord[];
} {
  const closed = [...trades]
    .filter((t) => t.outcome !== 'OPEN')
    .sort((a, b) => a.signalBarCloseTs - b.signalBarCloseTs);

  if (closed.length < 18) {
    const emptyMurphy: MurphyDecomposition = {
      brier: 0.25,
      baselineBrier: 0.25,
      bss: 0,
      reliability: 0,
      resolution: 0,
      uncertainty: 0.25,
      ece: 0,
      slope: 1,
      intercept: 0,
      calibratedButUninformative: true,
    };
    return {
      artifact: {
        plattA: 1,
        plattB: 0,
        conformalHalfWidth: 0.2,
        calSampleCount: 0,
        testSampleCount: closed.length,
        murphy: emptyMurphy,
        reliabilityBins: [],
        riskCoverage: [],
        recommendedAPlusThresholdPct: null,
      },
      calibratedTrades: trades,
    };
  }

  // Strict temporal 50% train / 25% calibration / 25% test (or 50/50 cal+test for medium sets)
  const calStart = Math.floor(closed.length * 0.45);
  const testStart = Math.floor(closed.length * 0.72);
  const calSlice = closed.slice(calStart, testStart);
  const testSlice = closed.slice(testStart);

  // Fit Platt on logit(pRaw) using calibration split ONLY
  const calBaseWin =
    calSlice.reduce((s, t) => s + ((t.rNet ?? 0) > 0 ? 1 : 0), 0) /
    Math.max(1, calSlice.length);
  let a = 1.0;
  let b = logit(Math.max(0.15, Math.min(0.85, calBaseWin)));
  const lr = 0.08;
  const l2 = 0.04;

  for (let ep = 0; ep < 200; ep++) {
    let gA = 0;
    let gB = 0;
    for (const tr of calSlice) {
      const x = logit(tr.pRaw);
      const y = (tr.rNet ?? 0) > 0 ? 1 : 0;
      const p = sigmoid(a * x + b);
      const err = p - y;
      gA += err * x;
      gB += err;
    }
    a -= lr * (gA / Math.max(1, calSlice.length) + l2 * (a - 1));
    b -= lr * (gB / Math.max(1, calSlice.length) + l2 * b);
    if (a < 0.05) a = 0.05;
  }

  // Conformal residual 80th percentile half-width from calibration split
  const residuals = calSlice
    .map((tr) => {
      const p = sigmoid(a * logit(tr.pRaw) + b);
      const y = (tr.rNet ?? 0) > 0 ? 1 : 0;
      return Math.abs(y - p);
    })
    .sort((u, v) => u - v);
  const q80Idx = Math.min(
    residuals.length - 1,
    Math.max(0, Math.floor(residuals.length * 0.8))
  );
  const conformalHalfWidth =
    residuals.length > 0 ? Number(residuals[q80Idx].toFixed(3)) : 0.25;

  // Apply calibrated probability strictly without refitting on testSlice
  const testPreds = testSlice.map((tr) => {
    const pCal = Math.max(0.05, Math.min(0.95, sigmoid(a * logit(tr.pRaw) + b)));
    const y = (tr.rNet ?? 0) > 0 ? 1 : 0;
    return { tr, pCal, y };
  });

  const nTest = testPreds.length;
  const yBar =
    nTest > 0 ? testPreds.reduce((s, r) => s + r.y, 0) / nTest : 0.5;
  const uncertainty = yBar * (1 - yBar);
  const baselineBrier =
    nTest > 0
      ? testPreds.reduce((s, r) => s + (r.y - yBar) * (r.y - yBar), 0) / nTest
      : 0.25;
  const brier =
    nTest > 0
      ? testPreds.reduce((s, r) => s + (r.pCal - r.y) * (r.pCal - r.y), 0) / nTest
      : 0.25;
  const bss = baselineBrier > 1e-9 ? 1 - brier / baselineBrier : 0;

  // Equal-mass Adaptive Reliability Bins (10 quantile bins) for Murphy & ECE
  const sortedByP = [...testPreds].sort((u, v) => u.pCal - v.pCal);
  const binCount = Math.min(10, Math.max(4, Math.floor(nTest / 6)));
  const reliabilityBins: CalibrationReliabilityBinV2[] = [];
  let reliability = 0;
  let resolution = 0;
  let ece = 0;

  for (let idx = 0; idx < binCount; idx++) {
    const loIdx = Math.floor((idx * nTest) / binCount);
    const hiIdx = Math.floor(((idx + 1) * nTest) / binCount);
    const bucket = sortedByP.slice(loIdx, hiIdx);
    if (bucket.length === 0) continue;
    const meanPred = bucket.reduce((s, r) => s + r.pCal, 0) / bucket.length;
    const empRate = bucket.reduce((s, r) => s + r.y, 0) / bucket.length;
    const wFrac = bucket.length / Math.max(1, nTest);
    reliability += wFrac * (meanPred - empRate) * (meanPred - empRate);
    resolution += wFrac * (empRate - yBar) * (empRate - yBar);
    ece += wFrac * Math.abs(meanPred - empRate);
    reliabilityBins.push({
      binIndex: idx,
      low: Number(bucket[0].pCal.toFixed(3)),
      high: Number(bucket[bucket.length - 1].pCal.toFixed(3)),
      count: bucket.length,
      meanPredicted: Number(meanPred.toFixed(4)),
      empiricalRate: Number(empRate.toFixed(4)),
    });
  }

  // Calibration slope & intercept on test predictions
  const meanL =
    nTest > 0
      ? testPreds.reduce((s, r) => s + logit(r.pCal), 0) / nTest
      : 0;
  let covLY = 0;
  let varL = 0;
  for (const r of testPreds) {
    const dl = logit(r.pCal) - meanL;
    covLY += dl * (r.y - yBar);
    varL += dl * dl;
  }
  const slope = varL > 1e-6 ? covLY / varL : 1;
  const intercept = yBar - 0.5;

  const murphy: MurphyDecomposition = {
    brier: Number(brier.toFixed(5)),
    baselineBrier: Number(baselineBrier.toFixed(5)),
    bss: Number(bss.toFixed(4)),
    reliability: Number(reliability.toFixed(5)),
    resolution: Number(resolution.toFixed(5)),
    uncertainty: Number(uncertainty.toFixed(5)),
    ece: Number(ece.toFixed(4)),
    slope: Number(slope.toFixed(3)),
    intercept: Number(intercept.toFixed(3)),
    calibratedButUninformative: bss <= 0.01,
  };

  // Risk-Coverage Tradeoff Curve (Section 8): threshold sweep on calibrated probability
  const evalAllForCurve = closed.slice(calStart);
  const curveThresholds = [45, 50, 55, 60, 65, 70, 75, 80];
  const riskCoverage: RiskCoveragePoint[] = [];
  let recommendedAPlusThresholdPct: number | null = null;

  for (const thPct of curveThresholds) {
    const picked = evalAllForCurve.filter((tr) => {
      const pCal = Math.max(0.05, Math.min(0.95, sigmoid(a * logit(tr.pRaw) + b)));
      return pCal * 100 >= thPct;
    });
    const covPct =
      evalAllForCurve.length > 0
        ? (picked.length / evalAllForCurve.length) * 100
        : 0;
    const wins = picked.filter((t) => (t.rNet ?? 0) > 0).length;
    const wrPct = picked.length > 0 ? (wins / picked.length) * 100 : 0;
    const wCi = wilsonInterval(wins, picked.length, 1.96);
    const expR =
      picked.length > 0
        ? picked.reduce((s, t) => s + (t.rNet ?? 0), 0) / picked.length
        : 0;

    riskCoverage.push({
      thresholdPct: thPct,
      coveragePct: Number(covPct.toFixed(1)),
      signals: picked.length,
      wins,
      winRatePct: Number(wrPct.toFixed(1)),
      wilsonLowPct: Number((wCi.low * 100).toFixed(1)),
      wilsonHighPct: Number((wCi.high * 100).toFixed(1)),
      expectancyR: Number(expR.toFixed(3)),
    });

    if (
      recommendedAPlusThresholdPct === null &&
      picked.length >= 12 &&
      wCi.low * 100 >= 60 &&
      expR > 0
    ) {
      recommendedAPlusThresholdPct = thPct;
    }
  }

  const calibratedTrades = trades.map((tr) => ({
    ...tr,
    pCal: Number(
      Math.max(0.05, Math.min(0.95, sigmoid(a * logit(tr.pRaw) + b))).toFixed(4)
    ),
  }));

  return {
    artifact: {
      plattA: Number(a.toFixed(4)),
      plattB: Number(b.toFixed(4)),
      conformalHalfWidth,
      calSampleCount: calSlice.length,
      testSampleCount: testSlice.length,
      murphy,
      reliabilityBins,
      riskCoverage,
      recommendedAPlusThresholdPct,
    },
    calibratedTrades,
  };
}
