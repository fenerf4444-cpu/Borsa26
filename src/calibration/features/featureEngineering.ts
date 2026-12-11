import { Candle } from '../../types/nexus';
import {
  ConditionalLiftRow,
  DataBacktestClass,
  TradeRecord,
  VetoValidationRow,
} from '../types';
import {
  benjaminiHochbergFdr,
  clusterBootstrapCI,
  blockBootstrapCI,
  empiricalBayesShrink,
  rollingPercentileRank,
  rollingPercentileSeries,
  twoSampleDiffPValue,
} from '../stats/coreStats';
import {
  calcADX,
  calcATR,
  calcBollinger,
  calcCMF,
  calcCVD,
  calcEMA,
  calcRSI,
  calcRVOL,
  calcSupertrend,
  calcWaveTrend,
  candlesToArrays,
} from '../../engine/indicators';

export interface FeatureSpec {
  id: string;
  label: string;
  family: string;
  layerKey: 'trendB' | 'momentumC' | 'volumeD' | 'contextF' | 'derivativesE' | 'whaleG' | 'orderFlowH' | 'onChainI';
  dataClass: DataBacktestClass;
}

export const RESEARCH_FEATURE_SPECS: FeatureSpec[] = [
  { id: 'f_supertrend', label: 'Supertrend Hizası', family: 'Trend', layerKey: 'trendB', dataClass: 'A_TAM_GEÇMİŞ' },
  { id: 'f_ema_slope', label: 'EMA21/50 Eğimi', family: 'Trend', layerKey: 'trendB', dataClass: 'A_TAM_GEÇMİŞ' },
  { id: 'f_adx_trend', label: 'ADX Rejim Gücü (>20)', family: 'Trend', layerKey: 'trendB', dataClass: 'A_TAM_GEÇMİŞ' },
  { id: 'f_rsi_norm', label: 'RSI Momentum Zonu', family: 'Momentum', layerKey: 'momentumC', dataClass: 'A_TAM_GEÇMİŞ' },
  { id: 'f_wt_cross', label: 'WaveTrend İvme', family: 'Momentum', layerKey: 'momentumC', dataClass: 'A_TAM_GEÇMİŞ' },
  { id: 'f_rvol_expand', label: 'RVOL Hacim Genişlemesi', family: 'Hacim', layerKey: 'volumeD', dataClass: 'A_TAM_GEÇMİŞ' },
  { id: 'f_cvd_align', label: 'Gerçek Taker-CVD Akışı', family: 'Akış', layerKey: 'volumeD', dataClass: 'A_TAM_GEÇMİŞ' },
  { id: 'f_cmf_flow', label: 'CMF Para Akışı', family: 'Hacim', layerKey: 'volumeD', dataClass: 'A_TAM_GEÇMİŞ' },
  { id: 'f_bb_squeeze', label: 'BB Konum / Sıkışma', family: 'Yapı', layerKey: 'contextF', dataClass: 'A_TAM_GEÇMİŞ' },
  { id: 'f_funding_classb', label: 'Funding/OI Baskısı (Kısmi)', family: 'Türev', layerKey: 'derivativesE', dataClass: 'B_KISMİ_GEÇMİŞ' },
  { id: 'f_whale_classc', label: 'L2/Likidasyon Akışı (Canlı)', family: 'Balina', layerKey: 'whaleG', dataClass: 'C_YALNIZCA_CANLI' },
];

export interface BarFeatureMatrix {
  featureIds: string[];
  /** values[barIdx][featIdx] in [-1, +1] aligned so positive = bullish pressure */
  values: Float64Array[];
}

export function extractCausalBarFeatureMatrix(candles: Candle[]): BarFeatureMatrix {
  const n = candles.length;
  const featureIds = RESEARCH_FEATURE_SPECS.map((s) => s.id);
  const values: Float64Array[] = Array.from({ length: n }, () => new Float64Array(featureIds.length));
  if (n < 55) return { featureIds, values };

  const arr = candlesToArrays(candles);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3).direction;
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const adx = calcADX(arr.high, arr.low, arr.close, 14);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const rsi = calcRSI(arr.close, 14);
  const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const rvol = calcRVOL(arr.volume, 20);
  const cvd = calcCVD(arr.volume, arr.takerBuy).cvd;
  const cvdEma = calcEMA(cvd, 20);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const bb = calcBollinger(arr.close, 20, 2.0);

  const rsiRoll = rollingPercentileSeries(rsi, 90);
  const wtRoll = rollingPercentileSeries(wt.wt1, 90);
  const rvolRoll = rollingPercentileSeries(rvol, 90);

  for (let i = 30; i < n; i++) {
    const a = Math.max(atr[i] || 0, arr.close[i] * 0.002, 1e-9);
    const v = values[i];
    // 0: supertrend
    v[0] = st[i] === 1 ? 1 : -1;
    // 1: ema slope
    v[1] = Math.max(-1, Math.min(1, (ema21[i] - ema50[i]) / (a * 2)));
    // 2: adx directional push
    v[2] = adx.adx[i] >= 18 ? (adx.diPlus[i] > adx.diMinus[i] ? 1 : -1) * Math.min(1, adx.adx[i] / 40) : 0;
    // 3: rsi percentile mapped [-1, 1]
    v[3] = 2 * rsiRoll[i] - 1;
    // 4: wt percentile mapped [-1, 1]
    v[4] = 2 * wtRoll[i] - 1;
    // 5: rvol expansion signed by candle bar direction
    const barDir = arr.close[i] >= arr.open[i] ? 1 : -1;
    v[5] = barDir * (rvolRoll[i] >= 0.6 ? rvolRoll[i] : 0);
    // 6: cvd align
    v[6] = cvd[i] > cvdEma[i] ? 0.8 : cvd[i] < cvdEma[i] ? -0.8 : 0;
    // 7: cmf
    v[7] = Math.max(-1, Math.min(1, cmf[i] * 3.5));
    // 8: bb position
    const bw = Math.max(1e-9, bb.upper[i] - bb.lower[i]);
    const pos = (arr.close[i] - bb.mid[i]) / (bw * 0.5);
    v[8] = Math.max(-1, Math.min(1, pos));
    // 9 & 10: Class B/C placeholders remain strictly 0 on OHLCV-only replay
    v[9] = 0;
    v[10] = 0;
  }

  return { featureIds, values };
}

export interface FeatureCluster {
  clusterId: number;
  featureIndices: number[];
  familyLabel: string;
}

/**
 * Correlation distance clustering d = sqrt(0.5 * (1 - rho)) to prevent double counting collinear indicators.
 */
export function buildFeatureCorrelationClusters(
  matrix: BarFeatureMatrix,
  distanceThreshold = 0.45
): FeatureCluster[] {
  const m = matrix.featureIds.length;
  const n = matrix.values.length;
  if (n < 40) {
    return RESEARCH_FEATURE_SPECS.map((s, idx) => ({
      clusterId: idx,
      featureIndices: [idx],
      familyLabel: s.family,
    }));
  }

  const corr = (idxA: number, idxB: number): number => {
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    const count = n - 30;
    for (let t = 30; t < n; t++) {
      const x = matrix.values[t][idxA];
      const y = matrix.values[t][idxB];
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
    }
    const num = count * sxy - sx * sy;
    const den = Math.sqrt(Math.max(1e-12, (count * sxx - sx * sx) * (count * syy - sy * sy)));
    return Math.max(-1, Math.min(1, num / den));
  };

  const assigned = new Set<number>();
  const clusters: FeatureCluster[] = [];
  let cId = 0;

  for (let i = 0; i < m; i++) {
    if (assigned.has(i)) continue;
    assigned.add(i);
    const group = [i];
    for (let j = i + 1; j < m; j++) {
      if (assigned.has(j)) continue;
      if (RESEARCH_FEATURE_SPECS[i].dataClass !== RESEARCH_FEATURE_SPECS[j].dataClass) continue;
      const rho = corr(i, j);
      const dist = Math.sqrt(Math.max(0, 0.5 * (1 - rho)));
      if (dist <= distanceThreshold) {
        group.push(j);
        assigned.add(j);
      }
    }
    clusters.push({
      clusterId: cId++,
      featureIndices: group,
      familyLabel: RESEARCH_FEATURE_SPECS[i].family,
    });
  }

  return clusters;
}

/**
 * Computes Conditional Lift Matrix (Phase 4 & T8/D6):
 * Compares E[R | indicator active aligned] vs baseline E[R] + cluster bootstrap CI + BH-FDR.
 */
export function computeConditionalLiftMatrix(
  trades: TradeRecord[],
  candlesByKey: Map<string, { candles: Candle[]; matrix: BarFeatureMatrix }>,
  seed: number
): ConditionalLiftRow[] {
  const closed = trades.filter((t) => t.outcome !== 'OPEN');
  const baselineRs = closed.map((t) => t.rNet ?? 0);
  const baseMean =
    baselineRs.length > 0 ? baselineRs.reduce((a, b) => a + b, 0) / baselineRs.length : 0;
  const baseWinRate =
    closed.length > 0 ? closed.filter((t) => (t.rNet ?? 0) > 0).length / closed.length : 0.5;

  const rows: ConditionalLiftRow[] = [];

  for (let fIdx = 0; fIdx < RESEARCH_FEATURE_SPECS.length; fIdx++) {
    const spec = RESEARCH_FEATURE_SPECS[fIdx];
    const activeRs: number[] = [];
    let wins = 0;

    if (spec.dataClass === 'A_TAM_GEÇMİŞ') {
      for (const tr of closed) {
        const entry = candlesByKey.get(`${tr.token}|${tr.tf}`);
        if (!entry) continue;
        // Find exact closed bar index by timestamp
        const bIdx = entry.candles.findIndex((c) => c.time === tr.signalBarCloseTs);
        if (bIdx < 0) continue;
        const val = entry.matrix.values[bIdx]?.[fIdx] ?? 0;
        const aligned = tr.side === 'AL' ? val >= 0.25 : val <= -0.25;
        if (aligned) {
          const r = tr.rNet ?? 0;
          activeRs.push(r);
          if (r > 0) wins++;
        }
      }
    }

    const nTrig = activeRs.length;
    const insufficient = nTrig < 15 || spec.dataClass !== 'A_TAM_GEÇMİŞ';
    const rawWr = nTrig > 0 ? (wins / nTrig) * 100 : 0;
    const shrunkWr =
      nTrig > 0 ? empiricalBayesShrink(wins, nTrig, baseWinRate, 25) * 100 : baseWinRate * 100;
    const actMean = nTrig > 0 ? activeRs.reduce((a, b) => a + b, 0) / nTrig : 0;
    const liftR = nTrig > 0 ? actMean - baseMean : 0;
    const ci = blockBootstrapCI(activeRs, 2, 300, seed + fIdx * 13);
    const pVal = nTrig >= 8 ? twoSampleDiffPValue(activeRs, baselineRs) : 1;

    rows.push({
      featureName: spec.label,
      family: spec.family,
      dataClass: spec.dataClass,
      nTriggered: nTrig,
      nBaseline: closed.length,
      winRatePct: Number(rawWr.toFixed(1)),
      shrunkWinRatePct: Number(shrunkWr.toFixed(1)),
      liftR: Number(liftR.toFixed(3)),
      ciLowR: Number((ci.low - baseMean).toFixed(3)),
      ciHighR: Number((ci.high - baseMean).toFixed(3)),
      pValue: Number(pVal.toFixed(4)),
      fdrQValue: 1,
      significant: false,
      insufficientSample: insufficient,
    });
  }

  const fdr = benjaminiHochbergFdr(
    rows.map((r) => r.pValue),
    0.1
  );
  rows.forEach((r, idx) => {
    r.fdrQValue = Number(fdr.adjustedQ[idx].toFixed(4));
    r.significant = !r.insufficientSample && r.liftR > 0 && fdr.rejected[idx];
  });

  return rows;
}

/**
 * Hard Veto Validator (Phase 4 / Test T10):
 * Checks if blocking trades via a rule improves remaining trades without blocking profitable ones.
 */
export function validateVetoRules(
  trades: TradeRecord[],
  candlesByKey: Map<string, { candles: Candle[]; rvol: Float64Array; adx: Float64Array }>
): VetoValidationRow[] {
  const closed = trades.filter((t) => t.outcome !== 'OPEN');
  const rules: Array<{
    code: string;
    label: string;
    shouldVeto: (tr: TradeRecord, rvolVal: number, adxVal: number) => boolean;
  }> = [
    {
      code: 'VETO_LOW_RVOL',
      label: 'Düşük Hacim Vetosu (RVOL < 0.70)',
      shouldVeto: (_tr, rv) => rv < 0.7,
    },
    {
      code: 'VETO_HIGH_COST',
      label: 'Yüksek Maliyet Duvarı (costR > 0.15R)',
      shouldVeto: (tr) => tr.costR > 0.15,
    },
    {
      code: 'VETO_CHOP_WEAK_ADX',
      label: 'Zayıf Trend / Yatay Vetosu (ADX < 16)',
      shouldVeto: (_tr, _rv, adxVal) => adxVal < 16,
    },
  ];

  return rules.map((rule) => {
    const vetoedRs: number[] = [];
    const passedRs: number[] = [];

    for (const tr of closed) {
      const ctx = candlesByKey.get(`${tr.token}|${tr.tf}`);
      let rv = 1.0;
      let ax = 22;
      if (ctx) {
        const bIdx = ctx.candles.findIndex((c) => c.time === tr.signalBarCloseTs);
        if (bIdx >= 0) {
          rv = ctx.rvol[bIdx] ?? 1.0;
          ax = ctx.adx[bIdx] ?? 22;
        }
      }
      if (rule.shouldVeto(tr, rv, ax)) {
        vetoedRs.push(tr.rNet ?? 0);
      } else {
        passedRs.push(tr.rNet ?? 0);
      }
    }

    const vExp = vetoedRs.length > 0 ? vetoedRs.reduce((a, b) => a + b, 0) / vetoedRs.length : 0;
    const pExp = passedRs.length > 0 ? passedRs.reduce((a, b) => a + b, 0) / passedRs.length : 0;
    const effective = vetoedRs.length >= 5 && vExp < 0 && pExp > vExp;

    return {
      code: rule.code,
      label: rule.label,
      nVetoed: vetoedRs.length,
      nPassed: passedRs.length,
      vetoedExpectancyR: Number(vExp.toFixed(3)),
      passedExpectancyR: Number(pExp.toFixed(3)),
      effective,
      mode: effective ? 'SERT_VETO' : 'YUMUŞAK_ÖZELLİK',
    };
  });
}

export function buildBarRegimeRvolAdxLookup(candles: Candle[]) {
  const arr = candlesToArrays(candles);
  return {
    candles,
    rvol: calcRVOL(arr.volume, 20),
    adx: calcADX(arr.high, arr.low, arr.close, 14).adx,
  };
}
