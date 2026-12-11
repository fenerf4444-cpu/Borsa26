import { Candle, LayerWeights } from '../../types/nexus';
import { LearnedWeightRow, TradeRecord } from '../types';
import {
  BarFeatureMatrix,
  RESEARCH_FEATURE_SPECS,
} from '../features/featureEngineering';
import { blockBootstrapCI, clusterBootstrapCI } from '../stats/coreStats';

export interface StackingFitResult {
  learnedWeights: LearnedWeightRow[];
  weightsMap: LayerWeights;
  usingEqualWeightBaseline: boolean;
  oosBeatEqualWeight: boolean;
  baselineOosBrier: number;
  stackedOosBrier: number;
}

function sigmoid(z: number): number {
  if (z > 20) return 1 - 1e-9;
  if (z < -20) return 1e-9;
  return 1 / (1 + Math.exp(-z));
}

/**
 * Fits a sign-constrained L2 logistic stacker over Class-A features with prior anchored to
 * existing NEXUS weights (`baseWeights`).
 *
 * Class B/C layers (derivativesE, whaleG, orderFlowH, onChainI) keep `learned = false` on OHLCV-only replay!
 * Automatically falls back to equal-weight baseline if OOS Brier fails to beat it.
 */
export function fitConstrainedLogisticStacker(params: {
  trades: TradeRecord[];
  candlesByKey: Map<string, { candles: Candle[]; matrix: BarFeatureMatrix }>;
  baseWeights: LayerWeights;
  seed: number;
}): StackingFitResult {
  const closed = [...params.trades]
    .filter((t) => t.outcome !== 'OPEN')
    .sort((a, b) => a.signalBarCloseTs - b.signalBarCloseTs);

  const classASpecs = RESEARCH_FEATURE_SPECS.filter(
    (s) => s.dataClass === 'A_TAM_GEÇMİŞ'
  );
  const m = classASpecs.length;

  // Build design matrix X (direction-aligned in [-1, 1]) & y ({0,1})
  const rows: Array<{ x: number[]; y: number }> = [];
  for (const tr of closed) {
    const entry = params.candlesByKey.get(`${tr.token}|${tr.tf}`);
    if (!entry) continue;
    const bIdx = entry.candles.findIndex((c) => c.time === tr.signalBarCloseTs);
    if (bIdx < 0) continue;
    const dir = tr.side === 'AL' ? 1 : -1;
    const x = classASpecs.map((_, idx) => (entry.matrix.values[bIdx]?.[idx] ?? 0) * dir);
    rows.push({ x, y: (tr.rNet ?? 0) > 0 ? 1 : 0 });
  }

  const split = Math.floor(rows.length * 0.65);
  const trainRows = rows.slice(0, split);
  const oosRows = rows.slice(split);

  const equalW = new Array<number>(m).fill(1 / Math.max(1, m));
  const w = [...equalW];
  let bias = 0;

  if (trainRows.length >= 20) {
    const lr = 0.08;
    const l2 = 0.12; // Shrinkage toward positive prior
    for (let ep = 0; ep < 180; ep++) {
      const gradW = new Array<number>(m).fill(0);
      let gradB = 0;
      for (const r of trainRows) {
        let z = bias;
        for (let k = 0; k < m; k++) z += w[k] * r.x[k];
        const p = sigmoid(z);
        const err = p - r.y;
        gradB += err;
        for (let k = 0; k < m; k++) gradW[k] += err * r.x[k];
      }
      bias -= lr * (gradB / trainRows.length + 0.02 * bias);
      for (let k = 0; k < m; k++) {
        w[k] -= lr * (gradW[k] / trainRows.length + l2 * (w[k] - equalW[k]));
        // Sign constraint: non-negative learned feature weights
        if (w[k] < 0) w[k] = 0;
      }
    }
  }

  const evalBrier = (weightsVec: number[], bVal: number, subset: typeof oosRows): number => {
    if (subset.length === 0) return 0.25;
    let sum = 0;
    for (const r of subset) {
      let z = bVal;
      for (let k = 0; k < m; k++) z += weightsVec[k] * r.x[k];
      const p = sigmoid(z);
      sum += (p - r.y) * (p - r.y);
    }
    return sum / subset.length;
  };

  const baselineOosBrier = evalBrier(equalW, 0, oosRows);
  const stackedOosBrier = evalBrier(w, bias, oosRows);
  const oosBeatEqualWeight =
    oosRows.length >= 12 && stackedOosBrier < baselineOosBrier - 0.002;
  const useEqual = !oosBeatEqualWeight;

  // Map learned Class-A weights back to Champion LayerWeights with shrinkage toward prior
  const activeVec = useEqual ? equalW : w;
  const sumW = activeVec.reduce((a, b) => a + b, 0) || 1;
  const normVec = activeVec.map((v) => v / sumW);

  const familyGroups: Array<{
    key: keyof LayerWeights;
    label: string;
    dataClass: LearnedWeightRow['dataClass'];
    priorWeight: number;
  }> = [
    { key: 'trendB', label: 'Trend (B)', dataClass: 'A_TAM_GEÇMİŞ', priorWeight: params.baseWeights.trendB },
    { key: 'momentumC', label: 'Momentum (C)', dataClass: 'A_TAM_GEÇMİŞ', priorWeight: params.baseWeights.momentumC },
    { key: 'volumeD', label: 'Hacim & Akış (D)', dataClass: 'A_TAM_GEÇMİŞ', priorWeight: params.baseWeights.volumeD },
    { key: 'contextF', label: 'Yapı & Kontekst (F)', dataClass: 'A_TAM_GEÇMİŞ', priorWeight: params.baseWeights.contextF },
    { key: 'derivativesE', label: 'Türevler (E)', dataClass: 'B_KISMİ_GEÇMİŞ', priorWeight: params.baseWeights.derivativesE },
    { key: 'whaleG', label: 'Balina / Likidasyon (G)', dataClass: 'C_YALNIZCA_CANLI', priorWeight: params.baseWeights.whaleG },
    { key: 'orderFlowH', label: 'Order Flow L2 (H)', dataClass: 'C_YALNIZCA_CANLI', priorWeight: params.baseWeights.orderFlowH },
    { key: 'onChainI', label: 'On-Chain (I)', dataClass: 'C_YALNIZCA_CANLI', priorWeight: params.baseWeights.onChainI },
  ];

  const totalClassAPrior =
    params.baseWeights.trendB +
    params.baseWeights.momentumC +
    params.baseWeights.volumeD +
    params.baseWeights.contextF;

  const learnedWeights: LearnedWeightRow[] = [];
  const nextMap: LayerWeights = { ...params.baseWeights };

  const tradeR = closed.map((t) => t.rNet ?? 0);
  const bootGlobal = blockBootstrapCI(tradeR, 2, 200, params.seed + 31);

  for (const fg of familyGroups) {
    if (fg.dataClass !== 'A_TAM_GEÇMİŞ') {
      learnedWeights.push({
        key: fg.key,
        label: fg.label,
        dataClass: fg.dataClass,
        priorWeight: fg.priorWeight,
        learnedWeight: fg.priorWeight,
        ciLow: fg.priorWeight,
        ciHigh: fg.priorWeight,
        learned: false,
        sampleCount: 0,
        note:
          fg.dataClass === 'C_YALNIZCA_CANLI'
            ? 'Sınıf C (Canlı DOM/Akış) — OHLCV replayde öğrenme dışı (prior korundu)'
            : 'Sınıf B (Kısmi tarihçe) — eksik tarihçede prior korundu',
      });
      continue;
    }

    const indices = classASpecs
      .map((s, idx) => (s.layerKey === fg.key ? idx : -1))
      .filter((idx) => idx >= 0);
    const famShare = indices.reduce((s, idx) => s + normVec[idx], 0);
    const targetWeight = Math.round(
      Math.max(8, Math.min(42, useEqual ? fg.priorWeight : famShare * totalClassAPrior))
    );
    const blended = Math.round(fg.priorWeight * 0.4 + targetWeight * 0.6);
    nextMap[fg.key] = useEqual ? fg.priorWeight : blended;

    const spread = Math.max(2, Math.round(Math.abs(bootGlobal.high - bootGlobal.low) * 8));
    learnedWeights.push({
      key: fg.key,
      label: fg.label,
      dataClass: fg.dataClass,
      priorWeight: fg.priorWeight,
      learnedWeight: nextMap[fg.key],
      ciLow: Math.max(5, nextMap[fg.key] - spread),
      ciHigh: Math.min(48, nextMap[fg.key] + spread),
      learned: !useEqual && rows.length >= 25,
      sampleCount: rows.length,
      note: useEqual
        ? 'OOS eşit ağırlıklı bazı geçemediği için eşit/prior ağırlığa dönüldü'
        : `L2 pozitif kısıtlı öğrenme (OOS Brier ${stackedOosBrier.toFixed(4)} < ${baselineOosBrier.toFixed(4)})`,
    });
  }

  return {
    learnedWeights,
    weightsMap: nextMap,
    usingEqualWeightBaseline: useEqual,
    oosBeatEqualWeight,
    baselineOosBrier: Number(baselineOosBrier.toFixed(5)),
    stackedOosBrier: Number(stackedOosBrier.toFixed(5)),
  };
}
