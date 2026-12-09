import { Candle, MarketRegime, Timeframe } from '../../types/nexus';
import { CostModelConfig, TradeRecord } from '../types';
import { fnv1aHash } from '../stats/coreStats';
import { classifyUtcSession, computeTradeCostR, DEFAULT_COST_MODEL } from './costs';
import { computeCanonicalRUnits, computeSafeStopDistance } from './rUnits';

export interface CandidateTrigger {
  signalBarIdx: number; // closed bar index where signal fires
  side: 'AL' | 'SAT';
  family: string;
  pRaw: number; // 0..1
  regime: MarketRegime;
  customStopPrice?: number;
}

export interface TripleBarrierConfig {
  stopAtrMult: number;
  tpR: number;
  horizonBars: number;
  allowOverlappingPositions?: boolean;
  costModel?: CostModelConfig;
  modelVersion?: string;
  paramHash?: string;
  dataHash?: string;
  seed?: number;
}

export interface LabeledTradeBatch {
  trades: TradeRecord[];
  nEff: number;
  averageUniqueness: number;
}

/**
 * Computes López de Prado Average Uniqueness & effective independent count N_eff
 * from overlapping trade [entryIdx .. exitIdx] intervals.
 */
export function computeUniquenessAndNEff(
  intervals: Array<{ startIdx: number; endIdx: number }>,
  totalBars: number
): { weights: number[]; averageUniqueness: number; nEff: number } {
  if (intervals.length === 0) {
    return { weights: [], averageUniqueness: 0, nEff: 0 };
  }
  const concurrency = new Int32Array(Math.max(1, totalBars));
  for (const iv of intervals) {
    const s = Math.max(0, Math.min(totalBars - 1, iv.startIdx));
    const e = Math.max(s, Math.min(totalBars - 1, iv.endIdx));
    for (let t = s; t <= e; t++) concurrency[t] += 1;
  }

  const weights: number[] = [];
  let sumU = 0;
  for (const iv of intervals) {
    const s = Math.max(0, Math.min(totalBars - 1, iv.startIdx));
    const e = Math.max(s, Math.min(totalBars - 1, iv.endIdx));
    let uBarSum = 0;
    let len = 0;
    for (let t = s; t <= e; t++) {
      const c = concurrency[t];
      if (c > 0) uBarSum += 1 / c;
      len++;
    }
    const u = len > 0 ? uBarSum / len : 1;
    weights.push(Number(u.toFixed(4)));
    sumU += u;
  }
  const averageUniqueness = sumU / intervals.length;
  return {
    weights,
    averageUniqueness: Number(averageUniqueness.toFixed(4)),
    nEff: Number(sumU.toFixed(2)),
  };
}

/**
 * Strictly causal Triple-Barrier Labeler (K2, K9, T7):
 * - Signal fires at closed bar `signalBarIdx`.
 * - Entry executes at `candles[signalBarIdx + 1].open` (zero look-ahead).
 * - Checks SL BEFORE TP on every future bar (conservative same-bar barrier rule T7).
 * - Subsumes round-trip commission + slippage + funding cost into `rNet`.
 */
export function labelTripleBarrierTrades(
  token: string,
  tf: Timeframe,
  candles: Candle[],
  atr: ArrayLike<number>,
  triggers: CandidateTrigger[],
  cfg: TripleBarrierConfig
): LabeledTradeBatch {
  const n = candles.length;
  if (n < 10 || triggers.length === 0) {
    return { trades: [], nEff: 0, averageUniqueness: 0 };
  }

  const costModel = cfg.costModel ?? DEFAULT_COST_MODEL;
  const allowOverlap = Boolean(cfg.allowOverlappingPositions);
  const sortedTriggers = [...triggers].sort((a, b) => a.signalBarIdx - b.signalBarIdx);

  const trades: TradeRecord[] = [];
  const intervals: Array<{ startIdx: number; endIdx: number }> = [];
  let busyUntilIdx = -1;

  for (const trig of sortedTriggers) {
    const sigIdx = trig.signalBarIdx;
    const entryIdx = sigIdx + 1;
    if (sigIdx < 5 || entryIdx >= n - 1) continue;
    const sigBar = candles[sigIdx];
    const entryBar = candles[entryIdx];
    if (!sigBar.isClosed) continue;
    if (!allowOverlap && entryIdx <= busyUntilIdx) continue;

    const entry = entryBar.open;
    if (!Number.isFinite(entry) || entry <= 0) continue;

    const barAtr =
      Number.isFinite(atr[sigIdx]) && atr[sigIdx] > 0 ? atr[sigIdx] : entry * 0.008;
    const rawStopPrice =
      trig.customStopPrice && trig.customStopPrice > 0
        ? trig.customStopPrice
        : trig.side === 'AL'
        ? entry - barAtr * cfg.stopAtrMult
        : entry + barAtr * cfg.stopAtrMult;

    const { stopDist, stopDistAtr } = computeSafeStopDistance(entry, rawStopPrice, barAtr);
    const stopLoss = trig.side === 'AL' ? entry - stopDist : entry + stopDist;
    const tpPrice =
      trig.side === 'AL'
        ? entry + stopDist * cfg.tpR
        : Math.max(entry * 0.0001, entry - stopDist * cfg.tpR);

    const maxExitIdx = Math.min(n - 1, entryIdx + Math.max(2, cfg.horizonBars) - 1);
    let outcome: 'TP' | 'SL' | 'TIME' = 'TIME';
    let exitIdx = maxExitIdx;
    let exitPrice = candles[maxExitIdx].close;
    let hiPrice = entry;
    let loPrice = entry;

    for (let j = entryIdx; j <= maxExitIdx; j++) {
      const b = candles[j];
      if (!b.isClosed) break;
      if (b.high > hiPrice) hiPrice = b.high;
      if (b.low < loPrice) loPrice = b.low;

      if (trig.side === 'AL') {
        // Conservative rule (T7): SL checked strictly BEFORE TP on the same candle
        if (b.low <= stopLoss) {
          outcome = 'SL';
          exitIdx = j;
          // Gap protection if bar opens below stop
          exitPrice = b.open < stopLoss ? b.open : stopLoss;
          break;
        }
        if (b.high >= tpPrice) {
          outcome = 'TP';
          exitIdx = j;
          exitPrice = b.open > tpPrice ? b.open : tpPrice;
          break;
        }
      } else {
        if (b.high >= stopLoss) {
          outcome = 'SL';
          exitIdx = j;
          exitPrice = b.open > stopLoss ? b.open : stopLoss;
          break;
        }
        if (b.low <= tpPrice) {
          outcome = 'TP';
          exitIdx = j;
          exitPrice = b.open < tpPrice ? b.open : tpPrice;
          break;
        }
      }
      exitIdx = j;
      exitPrice = b.close;
    }

    const barsHeld = Math.max(1, exitIdx - entryIdx + 1);
    const atrPct = (barAtr / entry) * 100;
    const costR = computeTradeCostR(entry, stopDist, atrPct, barsHeld, tf, costModel);

    const rUnits = computeCanonicalRUnits({
      direction: trig.side,
      entryPrice: entry,
      stopLossPrice: stopLoss,
      exitPrice,
      highestPrice: hiPrice,
      lowestPrice: loPrice,
      atrValue: barAtr,
      costR,
    });

    const id = `tr-${fnv1aHash(`${token}|${tf}|${trig.family}|${sigBar.time}|${trig.side}`)}`;
    trades.push({
      id,
      token,
      tf,
      side: trig.side,
      family: trig.family,
      signalBarCloseTs: sigBar.time,
      entryTs: entryBar.time,
      entry: Number(entry.toFixed(6)),
      stop: Number(stopLoss.toFixed(6)),
      tp: Number(tpPrice.toFixed(6)),
      horizonBars: cfg.horizonBars,
      stopDistATR: stopDistAtr,
      costR,
      outcome,
      exitTs: candles[exitIdx].time,
      barsHeld,
      rNet: rUnits.rMultiple,
      mfeR: rUnits.mfeR,
      maeR: rUnits.maeR,
      rOutlier: rUnits.outlierFlagged,
      pRaw: Number(Math.max(0.05, Math.min(0.95, trig.pRaw)).toFixed(4)),
      pCal: Number(Math.max(0.05, Math.min(0.95, trig.pRaw)).toFixed(4)),
      regime: trig.regime,
      session: classifyUtcSession(entryBar.time),
      modelVersion: cfg.modelVersion ?? 'challenger_v2.0',
      paramHash: cfg.paramHash ?? 'default',
      dataHash: cfg.dataHash ?? 'na',
      seed: cfg.seed ?? 20261124,
    });

    intervals.push({ startIdx: entryIdx, endIdx: exitIdx });
    if (!allowOverlap) {
      busyUntilIdx = exitIdx;
    }
  }

  const uniq = computeUniquenessAndNEff(intervals, n);
  for (let i = 0; i < trades.length; i++) {
    trades[i].uniquenessWeight = uniq.weights[i];
  }

  return {
    trades,
    nEff: uniq.nEff,
    averageUniqueness: uniq.averageUniqueness,
  };
}
