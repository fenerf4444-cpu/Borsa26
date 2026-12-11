/**
 * NEXUS QE — K1–K5 PARAMETRE AYARLAYICI (ölçülmüş, elle seçilmemiş)
 *
 * Spec rules honoured:
 *  - Small grids: ≤ 3 values per parameter (§9 / EK B), one parameter at a time around the default
 *    (coordinate search), so the number of trials stays small and is reported (R7, DSR/PBO input).
 *  - Selection uses ONLY the training part of every series (first `trainFrac` of bars).
 *    The later part is an untouched OOS test that is only used as a go / no-go gate.
 *  - Plateau rule: the chosen value's neighbours must not collapse (no knife-edge optimum).
 *  - A value is ADOPTED only if OOS n ≥ minOosN and OOS expectancy (net of costs) > 0;
 *    otherwise the default stays and the row says "Doğrulanamadı".
 */

import { Candle, Timeframe } from '../types/nexus';
import { ComboId, CostModelConfig, MultiTfHistoryMap, TradeRecord } from '../calibration/types';
import { DEFAULT_COST_MODEL } from '../calibration/labeling/costs';
import { CandidateTrigger, labelTripleBarrierTrades } from '../calibration/labeling/tripleBarrier';
import { fnv1aHash } from '../calibration/stats/coreStats';
import { calcATR, candlesToArrays } from '../engine/indicators';
import { evaluateFiveCombosSuite } from './comboEngine';

export interface ComboTunedParams {
  trendScale: number;
  k2MemoryBars: number;
  squeezeMinBars: number;
  fibAtrMult: number;
}

export const DEFAULT_TUNED_PARAMS: ComboTunedParams = {
  trendScale: 1,
  k2MemoryBars: 6,
  squeezeMinBars: 6,
  fibAtrMult: 0.35,
};

const GRID: Array<{ key: keyof ComboTunedParams; combo: ComboId; values: number[] }> = [
  { key: 'trendScale', combo: 'K1', values: [0.5, 1, 2] },
  { key: 'k2MemoryBars', combo: 'K2', values: [4, 6, 10] },
  { key: 'squeezeMinBars', combo: 'K3', values: [4, 6, 12] },
  { key: 'fibAtrMult', combo: 'K5', values: [0.25, 0.35, 0.5] },
];

export interface TuningValueResult {
  value: number;
  trainN: number;
  trainR: number;
  testN: number;
  testR: number;
}

export interface TuningRow {
  tf: Timeframe;
  param: keyof ComboTunedParams;
  combo: ComboId;
  defaultValue: number;
  chosenValue: number;
  adopted: boolean;
  plateauOk: boolean;
  results: TuningValueResult[];
  note: string;
}

export interface ComboTuningReport {
  generatedAt: number;
  seed: number;
  dataHash: string;
  trialsCount: number;
  trainFrac: number;
  rows: TuningRow[];
  paramsByTf: Partial<Record<Timeframe, ComboTunedParams>>;
}

export function suiteArgsFromParams(p: ComboTunedParams) {
  return {
    trendHorizons: [10, 20, 50, 100].map((h) => Math.max(4, Math.round(h * p.trendScale))),
    k2MemoryBars: p.k2MemoryBars,
    squeezeMinBars: p.squeezeMinBars,
    fibAtrMult: p.fibAtrMult,
  };
}

function htfFor(map: MultiTfHistoryMap[string] | undefined, tf: Timeframe): Candle[] | undefined {
  if (!map) return undefined;
  if (tf === '1m' || tf === '5m') return map['1h'];
  if (tf === '15m' || tf === '30m' || tf === '1h') return map['4h'];
  if (tf === '4h') return map['1d'];
  return undefined;
}

export function tuneComboParams(params: {
  historyMap: MultiTfHistoryMap;
  timeframes: Timeframe[];
  seed?: number;
  costModel?: CostModelConfig;
  trainFrac?: number;
  minOosN?: number;
}): ComboTuningReport {
  const { historyMap, timeframes, seed = 20261211, costModel = DEFAULT_COST_MODEL, trainFrac = 0.6, minOosN = 20 } = params;
  const tokens = Object.keys(historyMap).sort();
  const dataHash = fnv1aHash(
    tokens.map((tk) => timeframes.map((tf) => `${tk}:${tf}:${historyMap[tk]?.[tf]?.length ?? 0}`).join('|')).join('||')
  );
  const rows: TuningRow[] = [];
  const paramsByTf: Partial<Record<Timeframe, ComboTunedParams>> = {};
  let trials = 0;

  for (const tf of timeframes) {
    const datasets = tokens
      .map((tk) => ({ tk, candles: (historyMap[tk]?.[tf] ?? []).filter((c) => c.isClosed !== false), htf: htfFor(historyMap[tk], tf) }))
      .filter((d) => d.candles.length >= 300);
    if (datasets.length === 0) continue;

    // Cache: one suite per (token, param-set)
    const cache = new Map<string, ReturnType<typeof evaluateFiveCombosSuite>>();
    const runSuite = (d: (typeof datasets)[number], p: ComboTunedParams) => {
      const key = `${d.tk}|${JSON.stringify(p)}`;
      let s = cache.get(key);
      if (!s) {
        s = evaluateFiveCombosSuite({ token: d.tk, tf, candles: d.candles, htfCandles: d.htf, ...suiteArgsFromParams(p) });
        cache.set(key, s);
        trials++;
      }
      return s;
    };

    const tuned: ComboTunedParams = { ...DEFAULT_TUNED_PARAMS };
    for (const g of GRID) {
      const results: TuningValueResult[] = [];
      for (const value of g.values) {
        const p = { ...DEFAULT_TUNED_PARAMS, [g.key]: value } as ComboTunedParams;
        const train: number[] = [];
        const test: number[] = [];
        for (const d of datasets) {
          const suite = runSuite(d, p);
          const list = suite[g.combo.toLowerCase() as 'k1' | 'k2' | 'k3' | 'k4' | 'k5'];
          const split = Math.floor(suite.closedCandles.length * trainFrac);
          const triggers: CandidateTrigger[] = [];
          list.forEach((o, idx) => {
            if (idx >= 60 && o.state === 'TETIK' && o.side) {
              triggers.push({ signalBarIdx: idx, side: o.side, family: g.combo, pRaw: 0.5, regime: o.regime, customStopPrice: o.stopRef });
            }
          });
          const a = candlesToArrays(suite.closedCandles);
          const atr = calcATR(a.high, a.low, a.close, 14);
          const trades: TradeRecord[] = labelTripleBarrierTrades(d.tk, tf, suite.closedCandles, atr, triggers, {
            stopAtrMult: 1.5,
            tpR: 2,
            horizonBars: 24,
            costModel,
            modelVersion: 'combo-tuner-v1',
            paramHash: fnv1aHash(JSON.stringify(p)),
            dataHash,
            seed,
          }).trades;
          const splitTs = suite.closedCandles[split]?.time ?? Infinity;
          for (const t of trades) {
            // a trade belongs to train only if it also EXITED before the split (purge)
            if ((t.exitTs ?? t.entryTs) < splitTs) train.push(t.rNet ?? 0);
            else if (t.signalBarCloseTs >= splitTs) test.push(t.rNet ?? 0);
          }
        }
        const mean = (v: number[]) => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0);
        results.push({
          value,
          trainN: train.length,
          trainR: Number(mean(train).toFixed(4)),
          testN: test.length,
          testR: Number(mean(test).toFixed(4)),
        });
      }
      // Shrunk training expectancy (k = 30 toward 0) — small samples cannot win by luck
      const shrunk = (r: TuningValueResult) => (r.trainN * r.trainR) / (r.trainN + 30);
      let bestIdx = 0;
      for (let k = 1; k < results.length; k++) if (shrunk(results[k]) > shrunk(results[bestIdx])) bestIdx = k;
      const best = results[bestIdx];
      const neighbours = results.filter((_, k) => Math.abs(k - bestIdx) === 1);
      const plateauOk = neighbours.every((nb) => shrunk(nb) >= 0.5 * shrunk(best) || shrunk(best) <= 0);
      const defaultValue = DEFAULT_TUNED_PARAMS[g.key];
      const adopted = plateauOk && best.testN >= minOosN && best.testR > 0 && shrunk(best) > 0;
      const note = adopted
        ? best.value === defaultValue
          ? 'Varsayılan doğrulandı (OOS pozitif)'
          : `Eğitimde seçildi, OOS'ta doğrulandı (${best.testR.toFixed(3)}R, n=${best.testN})`
        : best.testN < minOosN
        ? `Doğrulanamadı: OOS örneklem yetersiz (n=${best.testN} < ${minOosN}); varsayılan korunur`
        : !plateauOk
        ? 'Doğrulanamadı: plato yok (komşu değerler çöküyor); varsayılan korunur'
        : `Doğrulanamadı: OOS beklenti ≤ 0 (${best.testR.toFixed(3)}R); varsayılan korunur`;
      if (adopted) (tuned as unknown as Record<string, number>)[g.key] = best.value;
      rows.push({ tf, param: g.key, combo: g.combo, defaultValue, chosenValue: adopted ? best.value : defaultValue, adopted, plateauOk, results, note });
    }
    paramsByTf[tf] = tuned;
  }

  return { generatedAt: Date.now(), seed, dataHash, trialsCount: trials, trainFrac, rows, paramsByTf };
}
