import { Timeframe } from '../types/nexus';
import {
  ComboId,
  ComboLabReport,
  ComboMatrixCell,
  ComboOutput,
  CostModelConfig,
  MultiTfHistoryMap,
  OrthogonalityPair,
  PlaybookTestResult,
  TradeRecord,
} from '../calibration/types';
import {
  benjaminiHochbergFdr,
  clusterBootstrapCI,
  empiricalBayesShrink,
  fnv1aHash,
  oneSidedMeanPValue,
  requiredYearsForPrecision,
  spearmanCorrelation,
  twoSampleDiffPValue,
  wilsonInterval,
} from '../calibration/stats/coreStats';
import { DEFAULT_COST_MODEL } from '../calibration/labeling/costs';
import { CandidateTrigger, labelTripleBarrierTrades } from '../calibration/labeling/tripleBarrier';
import { calcATR, candlesToArrays } from '../engine/indicators';
import { Candle } from '../types/nexus';
import { evaluateFiveCombosSuite } from './comboEngine';
import { fuseComboSeries } from './fusionEngine';
import { tuneComboParams } from './paramTuner';
import { FusedSignalTestResult } from '../calibration/types';

/** Splits a chronologically ordered R series into contiguous time blocks for the cluster bootstrap. */
function toTimeBlocks(values: number[], targetBlocks: number): number[][] {
  if (values.length === 0) return [];
  const k = Math.max(1, Math.min(targetBlocks, values.length));
  const size = Math.ceil(values.length / k);
  const out: number[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

interface LabelSpec {
  barIndex: number;
  side: 'AL' | 'SAT';
  family: string;
  pRaw: number;
  regime: ComboOutput['regime'];
  stopRef?: number;
}

function labelSpecs(
  token: string,
  tf: Timeframe,
  candles: Candle[],
  atr: ArrayLike<number>,
  specs: LabelSpec[],
  meta: { costModel: CostModelConfig; modelVersion: string; paramHash: string; dataHash: string; seed: number }
): TradeRecord[] {
  const triggers: CandidateTrigger[] = specs.map((s) => ({
    signalBarIdx: s.barIndex,
    side: s.side,
    family: s.family,
    pRaw: s.pRaw,
    regime: s.regime,
    customStopPrice: s.stopRef && Number.isFinite(s.stopRef) && s.stopRef > 0 ? s.stopRef : undefined,
  }));
  const batch = labelTripleBarrierTrades(token, tf, candles, atr, triggers, {
    stopAtrMult: 1.5,
    tpR: 2.0,
    horizonBars: 24,
    costModel: meta.costModel,
    modelVersion: meta.modelVersion,
    paramHash: meta.paramHash,
    dataHash: meta.dataHash,
    seed: meta.seed,
  });
  return batch.trades.filter((t) => t.outcome !== 'OPEN');
}

const ALL_COMBOS: ComboId[] = ['K1', 'K2', 'K3', 'K4', 'K5'];
const ALL_TFS: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

function brierScore(preds: Array<{ p: number; y: number }>): number {
  if (preds.length === 0) return 0.25;
  let sum = 0;
  for (const r of preds) {
    const d = r.p - r.y;
    sum += d * d;
  }
  return sum / preds.length;
}

function baselineBrier(preds: Array<{ p: number; y: number }>): number {
  if (preds.length === 0) return 0.25;
  const meanY = preds.reduce((s, r) => s + r.y, 0) / preds.length;
  return meanY * (1 - meanY);
}

/**
 * Computes BSS improvement (with combo j minus without combo j) using simple causal linear combination
 * of combo scores calibrated via logistic sigmoid on OOS walk-forward trade direction.
 */
function computeMarginalDeltaBssAndExp(params: {
  comboId: ComboId;
  trades: Array<{
    barIdx: number;
    rNet: number;
    win: number;
    scores: Record<ComboId, number>;
    sideSign: 1 | -1;
  }>;
  activeCombos: ComboId[];
}): { deltaBss: number; deltaExpectancyR: number } {
  const { comboId, trades, activeCombos } = params;
  if (trades.length < 15) return { deltaBss: 0, deltaExpectancyR: 0 };

  const evalSet = (list: ComboId[]) => {
    const preds: Array<{ p: number; y: number }> = [];
    const positiveFiltR: number[] = [];
    for (const tr of trades) {
      let s = 0;
      let cnt = 0;
      for (const cid of list) {
        s += tr.scores[cid] * tr.sideSign;
        cnt++;
      }
      const avg = cnt > 0 ? s / cnt : 0;
      const p = 1 / (1 + Math.exp(-avg * 2.2));
      preds.push({ p, y: tr.win });
      if (avg > 0.12) positiveFiltR.push(tr.rNet);
    }
    const base = baselineBrier(preds);
    const bss = base > 1e-6 ? 1 - brierScore(preds) / base : 0;
    const meanPosR =
      positiveFiltR.length > 0
        ? positiveFiltR.reduce((a, b) => a + b, 0) / positiveFiltR.length
        : 0;
    return { bss, meanPosR };
  };

  const withList = activeCombos.includes(comboId) ? activeCombos : [...activeCombos, comboId];
  const withoutList = withList.filter((c) => c !== comboId);
  if (withoutList.length === 0) return { deltaBss: 0, deltaExpectancyR: 0 };

  const full = evalSet(withList);
  const ablated = evalSet(withoutList);
  return {
    deltaBss: Number((full.bss - ablated.bss).toFixed(4)),
    deltaExpectancyR: Number((full.meanPosR - ablated.meanPosR).toFixed(4)),
  };
}

export function runKatkiLabEvaluation(params: {
  historyMap: MultiTfHistoryMap;
  timeframes?: Timeframe[];
  seed?: number;
  costModel?: CostModelConfig;
  disabledCombos?: Record<string, boolean>;
  /** Run the OOS-gated parameter grid (costs ~8× one evaluation). Default true. */
  tune?: boolean;
}): ComboLabReport {
  const {
    historyMap,
    timeframes = ALL_TFS,
    seed = 20261209,
    costModel = DEFAULT_COST_MODEL,
    disabledCombos = {},
    tune = true,
  } = params;

  const tokens = Object.keys(historyMap).sort();
  const dataHash = fnv1aHash(
    tokens
      .map((tk) =>
        timeframes
          .map((tf) => {
            const arr = historyMap[tk]?.[tf] ?? [];
            return `${tk}:${tf}:${arr.length}:${arr[arr.length - 1]?.time ?? 0}`;
          })
          .join('|')
      )
      .join('||')
  );
  const paramHash = fnv1aHash(JSON.stringify({ timeframes, costModel, disabledCombos }));

  // Accumulate OOS labeled trades and raw score series per (combo, tf)
  type CellBucket = {
    trades: TradeRecord[];
    ablationSamples: Array<{
      barIdx: number;
      rNet: number;
      win: number;
      scores: Record<ComboId, number>;
      sideSign: 1 | -1;
    }>;
    agreeR: number[];
    disagreeR: number[];
  };

  const cellBuckets = new Map<string, CellBucket>();
  for (const cid of ALL_COMBOS) {
    for (const tf of timeframes) {
      cellBuckets.set(`${cid}|${tf}`, {
        trades: [],
        ablationSamples: [],
        agreeR: [],
        disagreeR: [],
      });
    }
  }

  const pooledScores: Record<ComboId, number[]> = { K1: [], K2: [], K3: [], K4: [], K5: [] };
  const fusedTradesByTf = new Map<Timeframe, TradeRecord[]>();
  const playbookTrades: Record<'P1' | 'P2' | 'P3', TradeRecord[]> = {
    P1: [],
    P2: [],
    P3: [],
  };

  for (const tk of tokens) {
    const htf4h = historyMap[tk]?.['4h'];
    for (const tf of timeframes) {
      const rawCandles = historyMap[tk]?.[tf] ?? [];
      if (rawCandles.length < 80) continue;

      const htf = tf === '1m' || tf === '5m' ? historyMap[tk]?.['1h'] : tf === '15m' || tf === '30m' || tf === '1h' ? htf4h : historyMap[tk]?.['1d'];
      const suite = evaluateFiveCombosSuite({
        token: tk,
        tf,
        candles: rawCandles,
        htfCandles: htf,
      });

      if (suite.closedCandles.length < 60) continue;

      const len = suite.closedCandles.length;
      const suiteArr = candlesToArrays(suite.closedCandles);
      const suiteAtr = calcATR(suiteArr.high, suiteArr.low, suiteArr.close, 14);
      for (let i = 35; i < len; i++) {
        pooledScores.K1.push(suite.k1[i]?.score ?? 0);
        pooledScores.K2.push(suite.k2[i]?.score ?? 0);
        pooledScores.K3.push(suite.k3[i]?.score ?? 0);
        pooledScores.K4.push(suite.k4[i]?.score ?? 0);
        pooledScores.K5.push(suite.k5[i]?.score ?? 0);
      }

      const mapByCombo: Record<ComboId, ComboOutput[]> = {
        K1: suite.k1,
        K2: suite.k2,
        K3: suite.k3,
        K4: suite.k4,
        K5: suite.k5,
      };

      // First label generic directional signals from all triggers to feed conditional lift & ablation
      const oosStart = Math.max(40, Math.floor(len * 0.3));
      const allTriggerSpecs: Array<{
        combo: ComboId;
        barIndex: number;
        side: 'AL' | 'SAT';
        pRaw: number;
        regime: ComboOutput['regime'];
        stopRef?: number;
      }> = [];

      for (const cid of ALL_COMBOS) {
        const list = mapByCombo[cid];
        const perComboSpecs: Array<{
          barIndex: number;
          side: 'AL' | 'SAT';
          family: string;
          pRaw: number;
          regime: ComboOutput['regime'];
          stopRef?: number;
        }> = [];
        for (let i = oosStart; i < len - 2; i++) {
          const pt = list[i];
          if (!pt || !pt.side) continue;
          if (pt.state === 'TETIK' || (pt.state === 'HAZIR' && Math.abs(pt.score) >= 0.45)) {
            const spec = {
              barIndex: i,
              side: pt.side,
              family: cid,
              pRaw: 0.5 + Math.abs(pt.score) * 0.25,
              regime: pt.regime,
              stopRef: pt.stopRef,
            };
            perComboSpecs.push(spec);
            allTriggerSpecs.push({ combo: cid, ...spec });
          }
        }

        const labeled = labelSpecs(tk, tf, suite.closedCandles, suiteAtr, perComboSpecs, {
          costModel,
          modelVersion: 'katki-lab-v2',
          paramHash,
          dataHash,
          seed,
        });

        const bucket = cellBuckets.get(`${cid}|${tf}`)!;
        for (const tr of labeled) bucket.trades.push(tr);
      }

      // Label pooled triggers to measure conditional lift and marginal ablation across K1..K5
      const pooledLabeled = labelSpecs(
        tk,
        tf,
        suite.closedCandles,
        suiteAtr,
        allTriggerSpecs.map((s) => ({
          barIndex: s.barIndex,
          side: s.side,
          family: s.combo,
          pRaw: s.pRaw,
          regime: s.regime,
          stopRef: s.stopRef,
        })),
        { costModel, modelVersion: 'katki-lab-ablation', paramHash, dataHash, seed }
      );

      const barByTs = new Map<number, number>();
      suite.closedCandles.forEach((c, idx) => barByTs.set(c.time, idx));

      for (const tr of pooledLabeled) {
        const barIdx = barByTs.get(tr.signalBarCloseTs);
        if (barIdx === undefined) continue;
        const scores: Record<ComboId, number> = {
          K1: suite.k1[barIdx]?.score ?? 0,
          K2: suite.k2[barIdx]?.score ?? 0,
          K3: suite.k3[barIdx]?.score ?? 0,
          K4: suite.k4[barIdx]?.score ?? 0,
          K5: suite.k5[barIdx]?.score ?? 0,
        };
        const sideSign: 1 | -1 = tr.side === 'AL' ? 1 : -1;
        const rNet = tr.rNet ?? 0;
        const win = rNet > 0 ? 1 : 0;

        for (const cid of ALL_COMBOS) {
          const bucket = cellBuckets.get(`${cid}|${tf}`)!;
          bucket.ablationSamples.push({ barIdx, rNet, win, scores, sideSign });
          if (scores[cid] * sideSign > 0.15) bucket.agreeR.push(rNet);
          else if (scores[cid] * sideSign < -0.1) bucket.disagreeR.push(rNet);
        }
      }

      // Unified decision (prior weights only: weights learned in THIS run would be in-sample)
      const fused = fuseComboSeries({
        series: { K1: suite.k1, K2: suite.k2, K3: suite.k3, K4: suite.k4, K5: suite.k5 },
        closes: suiteArr.close,
      });
      const fusedSpecs: LabelSpec[] = [];
      fused.forEach((f, idx) => {
        if (idx >= oosStart && (f.state === 'AL' || f.state === 'SAT') && f.side) {
          fusedSpecs.push({ barIndex: idx, side: f.side, family: 'FUSED', pRaw: 0.5, regime: suite.regimes[idx], stopRef: f.stopRef });
        }
      });
      const fusedLabeled = labelSpecs(tk, tf, suite.closedCandles, suiteAtr, fusedSpecs, {
        costModel,
        modelVersion: 'fused-eval-v1',
        paramHash,
        dataHash,
        seed,
      });
      fusedTradesByTf.set(tf, [...(fusedTradesByTf.get(tf) ?? []), ...fusedLabeled]);

      // Playbook P1-P3 OOS evaluation
      for (const pb of ['P1', 'P2', 'P3'] as const) {
        const pbSigs = suite.playbookSignals
          .filter((s) => s.barIndex >= oosStart)
          .filter((s) => s.playbook === pb)
          .map((s) => ({
            barIndex: s.barIndex,
            side: s.side,
            family: pb,
            pRaw: 0.58,
            regime: s.regime,
          }));
        const labeledPb = labelSpecs(tk, tf, suite.closedCandles, suiteAtr, pbSigs, {
          costModel,
          modelVersion: 'playbook-eval-v2',
          paramHash,
          dataHash,
          seed,
        });
        playbookTrades[pb].push(...labeledPb);
      }
    }
  }

  // Evaluate 5x8 matrix cells
  const rawCells: Array<{
    cell: Omit<ComboMatrixCell, 'fdrQValue' | 'status' | 'weightAssigned'>;
    rawP: number;
    disabled: boolean;
  }> = [];

  for (const cid of ALL_COMBOS) {
    for (const tf of timeframes) {
      const bucket = cellBuckets.get(`${cid}|${tf}`)!;
      const disabled = Boolean(disabledCombos[`${cid}_${tf}`] || disabledCombos[cid]);
      const trades = bucket.trades;
      const n = trades.length;
      const nEff = trades.reduce((s, t) => s + (t.uniquenessWeight ?? 1), 0);
      const rVals = trades.map((t) => t.rNet ?? 0);
      const wins = rVals.filter((r) => r > 0).length;
      const wr = n > 0 ? (wins / n) * 100 : 0;
      const wCi = wilsonInterval(wins, n, 1.96);

      const isolatedExp = n > 0 ? rVals.reduce((a, b) => a + b, 0) / n : 0;
      const shrunkExp = empiricalBayesShrink(isolatedExp, n, 0, 30);
      const boot = clusterBootstrapCI(
        toTimeBlocks(rVals, Math.max(2, Math.min(8, Math.floor(n / 6)))),
        seed + cid.charCodeAt(1) * 31,
        0.1,
        300
      );

      let grossWin = 0;
      let grossLoss = 0;
      let cum = 0;
      let peak = 0;
      let maxDd = 0;
      for (const r of rVals) {
        if (r > 0) grossWin += r;
        else grossLoss += Math.abs(r);
        cum += r;
        if (cum > peak) peak = cum;
        const dd = Math.max(0, peak - cum);
        if (dd > maxDd) maxDd = dd;
      }
      const pf = grossLoss > 1e-6 ? Number((grossWin / grossLoss).toFixed(2)) : null;

      const activeCombosForTf = ALL_COMBOS.filter(
        (c) => !disabledCombos[`${c}_${tf}`] && !disabledCombos[c]
      );
      const marginal = computeMarginalDeltaBssAndExp({
        comboId: cid,
        trades: bucket.ablationSamples,
        activeCombos: activeCombosForTf,
      });

      const meanAgree =
        bucket.agreeR.length > 0
          ? bucket.agreeR.reduce((a, b) => a + b, 0) / bucket.agreeR.length
          : 0;
      const meanDisagree =
        bucket.disagreeR.length > 0
          ? bucket.disagreeR.reduce((a, b) => a + b, 0) / bucket.disagreeR.length
          : 0;
      const conditionalLiftR = Number((meanAgree - meanDisagree).toFixed(3));

      const pIsolated = oneSidedMeanPValue(rVals);
      const pLift =
        bucket.agreeR.length >= 10 && bucket.disagreeR.length >= 10
          ? twoSampleDiffPValue(bucket.agreeR, bucket.disagreeR)
          : 1;
      const pBest = Math.min(pIsolated, pLift);

      const spanDays =
        n >= 2
          ? Math.max(
              7,
              (Math.max(...trades.map((t) => t.signalBarCloseTs)) -
                Math.min(...trades.map((t) => t.signalBarCloseTs))) /
                86400
            )
          : 30;
      const annualRate = Math.max(4, (n / spanDays) * 365);
      const reqYears = requiredYearsForPrecision(30, 1, annualRate);
      const reqNote =
        n >= 30
          ? 'Yeterli örneklem'
          : `n=${n}<30 (yaklaşık ${reqYears.toFixed(1)} yıl veri gerekli)`;

      rawCells.push({
        cell: {
          combo: cid,
          tf,
          n,
          nEff: Number(nEff.toFixed(1)),
          isolatedExpectancyR: Number(isolatedExp.toFixed(3)),
          shrunkExpectancyR: Number(shrunkExp.toFixed(3)),
          ciLowR: Number(boot.low.toFixed(3)),
          ciHighR: Number(boot.high.toFixed(3)),
          wilsonLowPct: Number((wCi.low * 100).toFixed(1)),
          wilsonHighPct: Number((wCi.high * 100).toFixed(1)),
          winRatePct: Number(wr.toFixed(1)),
          profitFactor: pf,
          maxDrawdownR: Number(maxDd.toFixed(2)),
          marginalDeltaBss: marginal.deltaBss,
          marginalDeltaExpectancyR: marginal.deltaExpectancyR,
          conditionalLiftR,
          pValue: pBest,
          requiredYearsNote: reqNote,
        },
        rawP: n >= 20 ? pBest : 1,
        disabled,
      });
    }
  }

  // BH-FDR correction (q = 0.10 across all testable 5x8 cells)
  const qValues = benjaminiHochbergFdr(
    rawCells.map((r) => r.rawP),
    0.1
  );

  const matrix: ComboMatrixCell[] = rawCells.map((item, idx) => {
    const fdr = { significant: qValues.rejected[idx], qValue: qValues.adjustedQ[idx] };
    const { n, ciLowR, marginalDeltaBss, conditionalLiftR, shrunkExpectancyR } = item.cell;
    let status: ComboMatrixCell['status'];
    let weightAssigned = 0;

    if (item.disabled) {
      status = 'KATKISIZ';
      weightAssigned = 0;
    } else if (n < 20) {
      status = 'DOĞRULANAMAZ';
      weightAssigned = 0;
    } else {
      const provesContribution =
        fdr.significant &&
        (ciLowR > 0 || marginalDeltaBss >= 0.01 || (conditionalLiftR > 0.08 && shrunkExpectancyR > 0));
      if (provesContribution) {
        status = 'KATKI_VAR';
        weightAssigned = Number(
          Math.max(0.05, Math.min(1, shrunkExpectancyR * 1.8 + marginalDeltaBss * 4)).toFixed(3)
        );
      } else {
        // Rule R5: unverified/no-contribution cells strictly receive weight = 0!
        status = 'KATKISIZ';
        weightAssigned = 0;
      }
    }

    return {
      ...item.cell,
      fdrQValue: fdr.qValue,
      status,
      weightAssigned,
    };
  });

  // 5x5 Orthogonality Matrix
  const orthogonality: OrthogonalityPair[] = [];
  let absRhoSum = 0;
  let pairCnt = 0;
  for (let i = 0; i < ALL_COMBOS.length; i++) {
    for (let j = i + 1; j < ALL_COMBOS.length; j++) {
      const a = ALL_COMBOS[i];
      const b = ALL_COMBOS[j];
      const rho = spearmanCorrelation(pooledScores[a], pooledScores[b]);
      const absRho = Math.abs(rho);
      absRhoSum += absRho;
      pairCnt++;
      orthogonality.push({
        a,
        b,
        spearmanRho: rho,
        warning: absRho > 0.6,
        severe: absRho > 0.75,
      });
    }
  }
  const avgAbsSpearman = pairCnt > 0 ? Number((absRhoSum / pairCnt).toFixed(3)) : 0;

  // Playbook P1-P3 Evaluation
  const pbMeta: Record<'P1' | 'P2' | 'P3', { name: string; regime: string }> = {
    P1: { name: 'Trend Geri Çekilme (K1 + K5 + K4)', regime: 'TREND' },
    P2: { name: 'Sweep-Dönüş (K2 + K5 + K4)', regime: 'RANGE / Trend Sonu' },
    P3: { name: 'Sıkışma Patlaması (K3 + K4 + K1/HTF)', regime: 'Sıkışma → EXPANSION' },
  };
  const pbRaw = (['P1', 'P2', 'P3'] as const).map((id) => {
    const tr = playbookTrades[id];
    const rVals = tr.map((t) => t.rNet ?? 0);
    const nEff = tr.reduce((s, t) => s + (t.uniquenessWeight ?? 1), 0);
    const wins = rVals.filter((r) => r > 0).length;
    const wr = tr.length > 0 ? (wins / tr.length) * 100 : 0;
    const wCi = wilsonInterval(wins, tr.length, 1.96);
    const exp = rVals.length > 0 ? rVals.reduce((a, b) => a + b, 0) / rVals.length : 0;
    const boot = clusterBootstrapCI(
      toTimeBlocks(rVals, Math.max(2, Math.min(8, Math.floor(rVals.length / 6)))),
      seed + id.charCodeAt(1) * 19,
      0.1,
      300
    );
    let gw = 0;
    let gl = 0;
    for (const r of rVals) {
      if (r > 0) gw += r;
      else gl += Math.abs(r);
    }
    const pf = gl > 1e-6 ? Number((gw / gl).toFixed(2)) : null;
    const pVal = tr.length >= 15 ? oneSidedMeanPValue(rVals) : 1;
    return { id, n: tr.length, nEff, wr, wLow: wCi.low * 100, exp, ciLow: boot.low, pf, pVal };
  });
  const pbFdr = benjaminiHochbergFdr(
    pbRaw.map((p) => p.pVal),
    0.1
  );
  const playbooks: PlaybookTestResult[] = pbRaw.map((p, idx) => {
    const promoted =
      p.n >= 25 &&
      p.nEff >= 15 &&
      p.ciLow > 0 &&
      p.wLow >= 45 &&
      pbFdr.rejected[idx];
    return {
      id: p.id,
      name: pbMeta[p.id].name,
      expectedRegime: pbMeta[p.id].regime,
      n: p.n,
      nEff: Number(p.nEff.toFixed(1)),
      winRatePct: Number(p.wr.toFixed(1)),
      wilsonLowPct: Number(p.wLow.toFixed(1)),
      expectancyR: Number(p.exp.toFixed(3)),
      ciLowR: Number(p.ciLow.toFixed(3)),
      profitFactor: p.pf,
      fdrQValue: pbFdr.adjustedQ[idx],
      promoted,
      statusText: promoted ? 'TERFİ ETTİ (Doğrulandı)' : 'Doğrulanamadı (Gölge Mod)',
    };
  });

  // Honest Section 6 Summary
  const contribByCombo = ALL_COMBOS.map((cid) => {
    const tfsWithEdge = matrix
      .filter((m) => m.combo === cid && m.status === 'KATKI_VAR')
      .map((m) => m.tf);
    const tfsNoEdge = matrix
      .filter((m) => m.combo === cid && m.status === 'KATKISIZ')
      .map((m) => m.tf);
    const tfsUnverif = matrix
      .filter((m) => m.combo === cid && m.status === 'DOĞRULANAMAZ')
      .map((m) => m.tf);
    if (tfsWithEdge.length === 0 && tfsNoEdge.length === 0) {
      return `${cid}: tüm TF'lerde yetersiz veri (${tfsUnverif.join(',') || 'yok'})`;
    }
    const parts: string[] = [];
    if (tfsWithEdge.length > 0) parts.push(`${tfsWithEdge.join(',')} katkılı`);
    if (tfsNoEdge.length > 0) parts.push(`${tfsNoEdge.join(',')} katkısız`);
    if (tfsUnverif.length > 0) parts.push(`${tfsUnverif.join(',')} doğrulanamaz`);
    return `${cid}: ${parts.join('; ')}`;
  });

  const honestSummary =
    matrix.filter((m) => m.status === 'KATKI_VAR').length === matrix.length && matrix.length > 0
      ? `5 kombo test edilen tüm TF'lerde (${timeframes.join(', ')}) anlamlı OOS katkı sağladı (ort |ρ|=${avgAbsSpearman}).`
      : `${contribByCombo.join(' | ')} (ort |ρ|=${avgAbsSpearman}).`;

  const fusedByTf: FusedSignalTestResult[] = [];
  for (const tf of timeframes) {
    const tr = fusedTradesByTf.get(tf) ?? [];
    const rVals = tr.map((t) => t.rNet ?? 0);
    const wins = rVals.filter((r) => r > 0).length;
    const wCi = wilsonInterval(wins, tr.length, 1.96);
    const exp = rVals.length ? rVals.reduce((a, b) => a + b, 0) / rVals.length : 0;
    const boot = clusterBootstrapCI(toTimeBlocks(rVals, Math.max(2, Math.min(8, Math.floor(rVals.length / 6)))), seed + 77, 0.1, 300);
    let gw = 0;
    let gl = 0;
    for (const r of rVals) {
      if (r > 0) gw += r;
      else gl += Math.abs(r);
    }
    fusedByTf.push({
      tf,
      n: tr.length,
      nEff: Number(tr.reduce((s, t) => s + (t.uniquenessWeight ?? 1), 0).toFixed(1)),
      winRatePct: Number((tr.length ? (wins / tr.length) * 100 : 0).toFixed(1)),
      wilsonLowPct: Number((wCi.low * 100).toFixed(1)),
      expectancyR: Number(exp.toFixed(3)),
      ciLowR: Number(boot.low.toFixed(3)),
      ciHighR: Number(boot.high.toFixed(3)),
      profitFactor: gl > 1e-6 ? Number((gw / gl).toFixed(2)) : null,
      statusText:
        tr.length < 30
          ? `Doğrulanamaz (n=${tr.length} < 30)`
          : boot.low > 0
          ? 'Pozitif OOS beklenti (CI alt sınırı > 0)'
          : 'Kanıtlanamadı (CI 0’ı kapsıyor)',
    });
  }

  const tuning = tune ? tuneComboParams({ historyMap, timeframes, seed, costModel }) : undefined;

  return {
    fusedByTf,
    tuning,
    generatedAt: Date.now(),
    seed,
    dataHash,
    paramHash,
    matrix,
    orthogonality,
    avgAbsSpearman,
    playbooks,
    honestSummary,
  };
}
