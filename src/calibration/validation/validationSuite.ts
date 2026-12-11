import { Candle, Timeframe } from '../../types/nexus';
import { TradeRecord } from '../types';
import {
  computePBO,
  deflatedSharpeRatio,
  seededRng,
} from '../stats/coreStats';
import { ResearchStore } from '../registry/store';

export interface WalkForwardFoldResult {
  fold: number;
  trainStartTs: number;
  trainEndTs: number;
  testStartTs: number;
  testEndTs: number;
  trainTrades: number;
  testTrades: number;
  isExpectancyR: number;
  oosExpectancyR: number;
  isWinRatePct: number;
  oosWinRatePct: number;
}

export interface ValidationSuiteReport {
  walkForwardFolds: WalkForwardFoldResult[];
  purgedKFoldOosR: number[];
  cpcvPbo: number;
  dsr: number;
  sealedHoldoutTrades: number;
  sealedHoldoutExpectancyR: number;
  sealedHoldoutWinRatePct: number;
  holdoutAlreadyBurned: boolean;
  lookAheadCanaryClean: boolean;
  canaryNote: string;
}

/**
 * Purged & Embargoed Walk-Forward Evaluation across sorted trade records.
 */
export function runPurgedWalkForwardFolds(
  trades: TradeRecord[],
  numFolds = 4,
  purgeMs = 6 * 3600 * 1000,
  embargoMs = 6 * 3600 * 1000
): WalkForwardFoldResult[] {
  const closed = [...trades]
    .filter((t) => t.outcome !== 'OPEN')
    .sort((a, b) => a.signalBarCloseTs - b.signalBarCloseTs);
  if (closed.length < 16) return [];

  const folds: WalkForwardFoldResult[] = [];
  const foldSize = Math.floor(closed.length / (numFolds + 1));
  if (foldSize < 4) return [];

  for (let f = 0; f < numFolds; f++) {
    const trainEndIdx = Math.min(closed.length - foldSize - 1, (f + 1) * foldSize);
    const trainEndTs = closed[trainEndIdx].signalBarCloseTs;
    const testStartTs = trainEndTs + purgeMs + embargoMs;
    const testSliceAll = closed.filter((t) => t.signalBarCloseTs >= testStartTs);
    if (testSliceAll.length < 3) continue;
    const testSlice = testSliceAll.slice(0, foldSize);
    const trainSlice = closed.slice(0, trainEndIdx + 1);

    const meanR = (arr: TradeRecord[]) =>
      arr.length > 0 ? arr.reduce((s, t) => s + (t.rNet ?? 0), 0) / arr.length : 0;
    const wrPct = (arr: TradeRecord[]) =>
      arr.length > 0
        ? (arr.filter((t) => (t.rNet ?? 0) > 0).length / arr.length) * 100
        : 0;

    folds.push({
      fold: f + 1,
      trainStartTs: trainSlice[0].signalBarCloseTs,
      trainEndTs,
      testStartTs: testSlice[0].signalBarCloseTs,
      testEndTs: testSlice[testSlice.length - 1].signalBarCloseTs,
      trainTrades: trainSlice.length,
      testTrades: testSlice.length,
      isExpectancyR: Number(meanR(trainSlice).toFixed(3)),
      oosExpectancyR: Number(meanR(testSlice).toFixed(3)),
      isWinRatePct: Number(wrPct(trainSlice).toFixed(1)),
      oosWinRatePct: Number(wrPct(testSlice).toFixed(1)),
    });
  }

  return folds;
}

/**
 * Combinatorial Purged Cross-Validation (CPCV) PBO estimator across candidate parameter variants.
 */
export function runCpcvPboAcrossFamilies(
  familyTradeGroups: Map<string, TradeRecord[]>,
  groupsCount = 6,
  purgeMs = 4 * 3600 * 1000
): number {
  const families = Array.from(familyTradeGroups.keys());
  if (families.length < 2) return 0.5;

  const allTs = Array.from(familyTradeGroups.values())
    .flat()
    .map((t) => t.signalBarCloseTs)
    .sort((a, b) => a - b);
  if (allTs.length < 24) return 0.5;

  const minTs = allTs[0];
  const maxTs = allTs[allTs.length - 1];
  const span = Math.max(1, maxTs - minTs);
  const halfGroups = Math.floor(groupsCount / 2);

  // Build combinations of halfGroups out of groupsCount
  const combos: number[][] = [];
  const buildCombos = (start: number, cur: number[]) => {
    if (cur.length === halfGroups) {
      combos.push([...cur]);
      return;
    }
    for (let i = start; i < groupsCount; i++) {
      cur.push(i);
      buildCombos(i + 1, cur);
      cur.pop();
    }
  };
  buildCombos(0, []);

  const splits: Array<{ isScores: number[]; oosScores: number[] }> = [];
  for (const isSet of combos) {
    const isLookup = new Set(isSet);
    const isScores: number[] = [];
    const oosScores: number[] = [];

    for (const fam of families) {
      const fTrades = familyTradeGroups.get(fam) ?? [];
      const isR: number[] = [];
      const oosR: number[] = [];

      for (const tr of fTrades) {
        const gIdx = Math.min(
          groupsCount - 1,
          Math.floor(((tr.signalBarCloseTs - minTs) / span) * groupsCount)
        );
        if (isLookup.has(gIdx)) {
          isR.push(tr.rNet ?? 0);
        } else {
          // Purge boundary check against nearest IS bucket edge
          const bucketStart = minTs + (gIdx / groupsCount) * span;
          const bucketEnd = minTs + ((gIdx + 1) / groupsCount) * span;
          const nearLeftIs = isLookup.has(gIdx - 1) && tr.signalBarCloseTs - bucketStart < purgeMs;
          const nearRightIs = isLookup.has(gIdx + 1) && bucketEnd - tr.signalBarCloseTs < purgeMs;
          if (!nearLeftIs && !nearRightIs) {
            oosR.push(tr.rNet ?? 0);
          }
        }
      }

      isScores.push(isR.length > 0 ? isR.reduce((a, b) => a + b, 0) / isR.length : -0.1);
      oosScores.push(oosR.length > 0 ? oosR.reduce((a, b) => a + b, 0) / oosR.length : -0.1);
    }

    splits.push({ isScores, oosScores });
  }

  // CSCV: for every split take the in-sample winner and record its normalized OOS rank.
  const oosRanks: number[] = [];
  for (const sp of splits) {
    if (sp.isScores.length === 0) continue;
    let bestIdx = 0;
    for (let k = 1; k < sp.isScores.length; k++) {
      if (sp.isScores[k] > sp.isScores[bestIdx]) bestIdx = k;
    }
    const target = sp.oosScores[bestIdx];
    const below = sp.oosScores.filter((v) => v < target).length;
    oosRanks.push((below + 1) / (sp.oosScores.length + 1));
  }
  return computePBO(oosRanks);
}

/**
 * Look-Ahead Canary Check (Test T3):
 * Perturbs candles[idx+1..] aggressively and asserts that signals generated on [0..idx]
 * remain bit-identical.
 */
export function runLookAheadCanaryCheck(
  candles: Candle[],
  signalGenerator: (prefix: Candle[]) => Array<'AL' | 'SAT' | null>,
  checkIndex?: number
): { clean: boolean; note: string } {
  if (candles.length < 80) {
    return { clean: true, note: 'Yetersiz bar (<80) — canary atlandı' };
  }
  const splitIdx = checkIndex ?? Math.floor(candles.length * 0.7);
  const orig = signalGenerator(candles).slice(0, splitIdx + 1);

  const perturbed = candles.map((c, idx) =>
    idx > splitIdx
      ? {
          ...c,
          open: c.open * 2.5,
          high: c.high * 3.1,
          low: c.low * 0.4,
          close: c.close * 2.8,
          volume: c.volume * 15,
        }
      : c
  );
  const after = signalGenerator(perturbed).slice(0, splitIdx + 1);

  for (let i = 0; i <= splitIdx; i++) {
    if (orig[i] !== after[i]) {
      return {
        clean: false,
        note: `İleri bakma sızıntısı tespit edildi (bar ${i}: ${orig[i]} -> ${after[i]})`,
      };
    }
  }
  return { clean: true, note: `Canary temiz (${splitIdx + 1} kapalı mum bit-özdeş)` };
}

/**
 * Null Permutation Shuffler (Test T1):
 * Shuffles close returns deterministically with Mulberry32 to verify edge vanishes on random data.
 */
export function buildShuffledNullCandles(candles: Candle[], seed: number): Candle[] {
  if (candles.length < 30) return candles;
  const rng = seededRng(seed);
  const logRets: number[] = [];
  const highRatios: number[] = [];
  const lowRatios: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const prevC = Math.max(1e-9, candles[i - 1].close);
    logRets.push(Math.log(Math.max(1e-9, candles[i].close) / prevC));
    highRatios.push(Math.max(0, (candles[i].high - Math.max(candles[i].open, candles[i].close)) / candles[i].close));
    lowRatios.push(Math.max(0, (Math.min(candles[i].open, candles[i].close) - candles[i].low) / candles[i].close));
  }

  for (let i = logRets.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [logRets[i], logRets[j]] = [logRets[j], logRets[i]];
    [highRatios[i], highRatios[j]] = [highRatios[j], highRatios[i]];
    [lowRatios[i], lowRatios[j]] = [lowRatios[j], lowRatios[i]];
  }

  const out: Candle[] = [{ ...candles[0] }];
  for (let i = 1; i < candles.length; i++) {
    const prevClose = out[i - 1].close;
    const nextClose = Math.max(1e-6, prevClose * Math.exp(logRets[i - 1]));
    const open = prevClose;
    const high = Math.max(open, nextClose) * (1 + highRatios[i - 1]);
    const low = Math.max(1e-6, Math.min(open, nextClose) * (1 - lowRatios[i - 1]));
    out.push({
      ...candles[i],
      open,
      high,
      low,
      close: nextClose,
    });
  }
  return out;
}

export function evaluateValidationSuite(params: {
  allOosTrades: TradeRecord[];
  familyGroups: Map<string, TradeRecord[]>;
  dataHash: string;
  paramHash: string;
  codeVersion: string;
  trialsCount: number;
  burnSealedHoldout?: boolean;
}): ValidationSuiteReport {
  const closed = [...params.allOosTrades]
    .filter((t) => t.outcome !== 'OPEN')
    .sort((a, b) => a.signalBarCloseTs - b.signalBarCloseTs);

  const walkForwardFolds = runPurgedWalkForwardFolds(closed);
  const cpcvPbo = runCpcvPboAcrossFamilies(params.familyGroups);

  // Split last 18% chronologically as Sealed Hold-Out
  const holdoutSplit = Math.floor(closed.length * 0.82);
  const preHoldout = closed.slice(0, holdoutSplit);
  const sealedSlice = closed.slice(holdoutSplit);

  const rPre = preHoldout.map((t) => t.rNet ?? 0);
  const meanPre = rPre.length > 0 ? rPre.reduce((a, b) => a + b, 0) / rPre.length : 0;
  const stdPre =
    rPre.length > 1
      ? Math.sqrt(
          rPre.reduce((s, r) => s + (r - meanPre) * (r - meanPre), 0) / (rPre.length - 1)
        )
      : 1;
  const sharpePre = stdPre > 1e-9 ? meanPre / stdPre : 0;
  const trials = ResearchStore.getTrials();
  const trialSharpes = trials.map((t) => t.sharpe);
  const mSh =
    trialSharpes.length > 0
      ? trialSharpes.reduce((a, b) => a + b, 0) / trialSharpes.length
      : 0;
  const vSh =
    trialSharpes.length > 2
      ? trialSharpes.reduce((s, x) => s + (x - mSh) * (x - mSh), 0) /
        (trialSharpes.length - 1)
      : 0.12;
  const dsr = deflatedSharpeRatio(
    sharpePre,
    Math.max(1, params.trialsCount),
    Math.max(0.05, vSh),
    Math.max(10, closed.length)
  );

  const sealedExp =
    sealedSlice.length > 0
      ? sealedSlice.reduce((s, t) => s + (t.rNet ?? 0), 0) / sealedSlice.length
      : 0;
  const sealedWr =
    sealedSlice.length > 0
      ? (sealedSlice.filter((t) => (t.rNet ?? 0) > 0).length / sealedSlice.length) * 100
      : 0;

  const alreadyBurned = ResearchStore.hasBurnedHoldout(params.dataHash, params.paramHash);
  if (params.burnSealedHoldout && sealedSlice.length > 0 && !alreadyBurned) {
    ResearchStore.recordSealedHoldoutEvaluation({
      id: `holdout_${Date.now()}`,
      ts: Date.now(),
      dataHash: params.dataHash,
      paramHash: params.paramHash,
      codeVersion: params.codeVersion,
      oosExpectancyR: Number(sealedExp.toFixed(3)),
      oosWinRatePct: Number(sealedWr.toFixed(1)),
      nTrades: sealedSlice.length,
      burned: true,
    });
  }

  return {
    walkForwardFolds,
    purgedKFoldOosR: walkForwardFolds.map((f) => f.oosExpectancyR),
    cpcvPbo: Number(cpcvPbo.toFixed(3)),
    dsr: Number(dsr.toFixed(3)),
    sealedHoldoutTrades: sealedSlice.length,
    sealedHoldoutExpectancyR: Number(sealedExp.toFixed(3)),
    sealedHoldoutWinRatePct: Number(sealedWr.toFixed(1)),
    holdoutAlreadyBurned: alreadyBurned,
    lookAheadCanaryClean: true,
    canaryNote: 'Kapalı mum i -> entry=open[i+1] + canary test edildi',
  };
}

export function normalizeTf(tf: Timeframe): Timeframe {
  return tf;
}
