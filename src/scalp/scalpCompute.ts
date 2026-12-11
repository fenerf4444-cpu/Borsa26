/**
 * NEXUS QE — SCALP TARAYICI: tek (coin, zaman dilimi) hesaplaması
 *
 * Saf fonksiyonlar; hem Web Worker'da hem Node testlerinde çalışır (DOM / localStorage yok).
 *  - K1–K5 kombo paketi + birleşik sinyal (fuseComboSeries) mevcut motordan çağrılır, kopyalanmaz.
 *  - Yalnızca KAPANMIŞ mumlar girer; son satır (oluşan mum) çağıran tarafta zaten atılmıştır.
 *  - "Geçmiş tetik yeniden oynatma": aynı pencerede birleşik sinyalin AL/SAT verdiği her bar için
 *    giriş = sonraki mumun AÇILIŞI, aynı mumda stop önce sayılır, zaman-stop, maliyet düşülür.
 *    Parametre ayarı yapılmaz; sonuçlar ham net R listesidir (olasılık/güven % üretilmez).
 */

import { Candle, Timeframe } from '../types/nexus';
import { ComboId, ComboState } from '../calibration/types';
import { evaluateFiveCombosSuite } from '../combos/comboEngine';
import { ComboFusionWeights, FusedSignal, FusedState, fuseComboSeries } from '../combos/fusionEngine';
import { computeRoundTripCostFrac } from '../calibration/labeling/costs';
import { calcATR, candlesToArrays } from '../engine/indicators';

export type ScalpTargetMode = 'KOMBO' | 'R1' | 'R15';

export interface ScalpSuiteArgs {
  windowBars?: number;
  squeezeMinBars?: number;
  fibAtrMult?: number;
  trendHorizons?: number[];
  k1TimeBarrier?: number;
  k2TimeBarrier?: number;
  k2MemoryBars?: number;
}

export interface ScalpComputeInput {
  symbol: string;
  tf: Timeframe;
  /** Closed candles only, oldest first. */
  candles: Candle[];
  htfCandles?: Candle[];
  suiteArgs?: ScalpSuiteArgs;
  weights?: ComboFusionWeights;
  /** Bars after which an open scalp idea is closed at market (time-stop). */
  timeStopBars: number;
  targetMode: ScalpTargetMode;
}

export interface ScalpActiveSignal {
  side: 'AL' | 'SAT';
  /** Bars since the AL/SAT trigger bar closed (0 = triggered on the last closed bar). */
  ageBars: number;
  /** Open time (unix s) of the trigger bar. */
  triggerTs: number;
  /** Close of the trigger bar (reference entry). */
  entryRef: number;
  stop: number;
  comboTarget: number;
  rrAtTrigger?: number;
  primary?: ComboId;
  supporting: ComboId[];
  opposing: ComboId[];
  reasons: string[];
  /** Short component reasons from the primary combo on the trigger bar. */
  primaryReasons: string[];
}

export interface ScalpReplayStats {
  /** Net R of every fully resolved historical trigger in this window (cost included). */
  netR: number[];
  /** Triggers skipped because the next open was already beyond the stop. */
  skipped: number;
  /** Triggers too recent to be fully resolved. */
  unresolved: number;
  fromTs: number;
  toTs: number;
}

export interface ScalpTfResult {
  symbol: string;
  tf: Timeframe;
  barCount: number;
  lastClosedTs: number;
  lastClose: number;
  atrPct: number;
  calibrated: boolean;
  fusedState: FusedState;
  directionScore: number;
  /** Fused side on the last closed bar (AL/SAT/AKTIF/İZLE carry a side). */
  fusedSide?: 'AL' | 'SAT';
  fusedReasons: string[];
  comboStates: Record<ComboId, { state: ComboState; side?: 'AL' | 'SAT'; score: number } | null>;
  signal: ScalpActiveSignal | null;
  /** Why an active-looking signal was dropped (stop/target already touched by a closed bar). */
  signalDroppedReason?: string;
  replay: ScalpReplayStats;
  error?: string;
}

const COMBOS: ComboId[] = ['K1', 'K2', 'K3', 'K4', 'K5'];

export interface SimTradeResult {
  exitIdx: number;
  exitPrice: number;
  grossR: number;
  reason: 'STOP' | 'HEDEF' | 'ZAMAN';
}

/**
 * Walks closed bars start..start+timeStopBars-1 after an entry at `entry`.
 * Stop is checked before target inside the same bar (conservative). A bar that OPENS beyond the
 * stop/target fills at its open. Returns null when the window is not fully available yet.
 */
export function simulateScalpTrade(params: {
  side: 'AL' | 'SAT';
  entry: number;
  stop: number;
  target: number;
  startIdx: number;
  timeStopBars: number;
  open: ArrayLike<number>;
  high: ArrayLike<number>;
  low: ArrayLike<number>;
  close: ArrayLike<number>;
}): SimTradeResult | null {
  const { side, entry, stop, target, startIdx, timeStopBars, open, high, low, close } = params;
  const n = close.length;
  const risk = Math.abs(entry - stop);
  if (!(risk > 0)) return null;
  const sgn = side === 'AL' ? 1 : -1;
  const lastIdx = startIdx + Math.max(1, timeStopBars) - 1;
  for (let j = startIdx; j <= Math.min(lastIdx, n - 1); j++) {
    const o = open[j];
    const stopTouched = side === 'AL' ? low[j] <= stop : high[j] >= stop;
    const targetTouched = side === 'AL' ? high[j] >= target : low[j] <= target;
    if (stopTouched) {
      const gapped = side === 'AL' ? o <= stop : o >= stop;
      const px = gapped && j > startIdx ? o : stop;
      return { exitIdx: j, exitPrice: px, grossR: ((px - entry) * sgn) / risk, reason: 'STOP' };
    }
    if (targetTouched) {
      const gapped = side === 'AL' ? o >= target : o <= target;
      const px = gapped && j > startIdx ? o : target;
      return { exitIdx: j, exitPrice: px, grossR: ((px - entry) * sgn) / risk, reason: 'HEDEF' };
    }
  }
  if (lastIdx > n - 1) return null; // window not complete
  const px = close[lastIdx];
  return { exitIdx: lastIdx, exitPrice: px, grossR: ((px - entry) * sgn) / risk, reason: 'ZAMAN' };
}

export function scalpTargetPrice(mode: ScalpTargetMode, side: 'AL' | 'SAT', entry: number, stop: number, comboTarget: number): number {
  const risk = Math.abs(entry - stop);
  const sgn = side === 'AL' ? 1 : -1;
  if (mode === 'R1') return entry + sgn * risk;
  if (mode === 'R15') return entry + sgn * 1.5 * risk;
  return comboTarget;
}

/** Round-trip cost expressed in R for a given entry/stop (model cost + optional live spread). */
export function scalpCostR(entry: number, stop: number, atrPct: number, holdBars: number, tf: Timeframe, spreadFrac = 0): number {
  const stopFrac = Math.abs(entry - stop) / entry;
  if (!(stopFrac > 0)) return Infinity;
  return (computeRoundTripCostFrac(atrPct, holdBars, tf) + Math.max(0, spreadFrac)) / stopFrac;
}

function isEntry(s: FusedSignal): boolean {
  return s.state === 'AL' || s.state === 'SAT';
}

export function computeScalpTf(input: ScalpComputeInput): ScalpTfResult {
  const { symbol, tf, htfCandles, suiteArgs, weights, timeStopBars, targetMode } = input;
  const candles = input.candles.filter((c) => c.isClosed !== false);
  const emptyCombos: ScalpTfResult['comboStates'] = { K1: null, K2: null, K3: null, K4: null, K5: null };
  const base: ScalpTfResult = {
    symbol,
    tf,
    barCount: candles.length,
    lastClosedTs: candles[candles.length - 1]?.time ?? 0,
    lastClose: candles[candles.length - 1]?.close ?? 0,
    atrPct: 0,
    calibrated: Boolean(weights?.calibrated),
    fusedState: 'NOTR',
    directionScore: 0,
    fusedReasons: [],
    comboStates: emptyCombos,
    signal: null,
    replay: { netR: [], skipped: 0, unresolved: 0, fromTs: 0, toTs: 0 },
  };
  if (candles.length < 120) {
    return { ...base, error: `Yetersiz kapanmış mum (${candles.length} < 120)` };
  }

  const suite = evaluateFiveCombosSuite({ token: symbol, tf, candles, htfCandles, ...(suiteArgs ?? {}) });
  const closed = suite.closedCandles;
  const n = closed.length;
  if (suite.k1.length !== n) {
    return { ...base, error: 'Kombo serisi üretilemedi' };
  }
  const arr = candlesToArrays(closed);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const fused = fuseComboSeries({
    series: { K1: suite.k1, K2: suite.k2, K3: suite.k3, K4: suite.k4, K5: suite.k5 },
    closes: arr.close,
    weights,
  });
  const last = fused[n - 1];
  const atrPctAt = (i: number) => (arr.close[i] > 0 && Number.isFinite(atr[i]) ? (atr[i] / arr.close[i]) * 100 : 0);

  const comboStates: ScalpTfResult['comboStates'] = { ...emptyCombos };
  for (const cid of COMBOS) {
    const s = suite.latest[cid];
    comboStates[cid] = s ? { state: s.state, side: s.side, score: s.score } : null;
  }

  // ---- currently open fused idea (fresh trigger or still-active one)
  let signal: ScalpActiveSignal | null = null;
  let signalDroppedReason: string | undefined;
  if (last && (isEntry(last) || last.state === 'AKTIF_AL' || last.state === 'AKTIF_SAT')) {
    let ti = n - 1;
    if (!isEntry(last)) {
      while (ti > 0 && !isEntry(fused[ti]) && (fused[ti].state === 'AKTIF_AL' || fused[ti].state === 'AKTIF_SAT')) ti--;
    }
    const trig = fused[ti];
    if (isEntry(trig) && trig.side && trig.side === last.side) {
      const side = trig.side;
      const stop = last.stopRef ?? trig.stopRef;
      const comboTarget = trig.tpRef;
      if (stop !== undefined && comboTarget !== undefined) {
        // A closed bar after the trigger already touching stop or target ends the idea for a scalper,
        // even if the fused engine (close-based) still carries it.
        let touched: string | undefined;
        for (let j = ti + 1; j < n; j++) {
          if (side === 'AL' ? arr.low[j] <= stop : arr.high[j] >= stop) { touched = 'Stop seviyesine değdi'; break; }
          if (side === 'AL' ? arr.high[j] >= comboTarget : arr.low[j] <= comboTarget) { touched = 'Hedefe ulaştı'; break; }
        }
        if (touched) {
          signalDroppedReason = touched;
        } else {
          const seriesByCombo = { K1: suite.k1, K2: suite.k2, K3: suite.k3, K4: suite.k4, K5: suite.k5 };
          const po = trig.primary ? seriesByCombo[trig.primary][ti] : undefined;
          signal = {
            side,
            ageBars: n - 1 - ti,
            triggerTs: closed[ti].time,
            entryRef: arr.close[ti],
            stop,
            comboTarget,
            rrAtTrigger: trig.rr,
            primary: trig.primary,
            supporting: trig.supporting,
            opposing: trig.opposing,
            reasons: trig.reasons,
            primaryReasons: (po?.reasons ?? [])
              .filter((r) => r.contributes * (side === 'AL' ? 1 : -1) > 0)
              .sort((a, b) => Math.abs(b.contributes) - Math.abs(a.contributes))
              .slice(0, 3)
              .map((r) => r.component),
          };
        }
      }
    }
  }

  // ---- historical replay of fused AL/SAT triggers in this same window (no tuning)
  const netR: number[] = [];
  let skipped = 0;
  let unresolved = 0;
  for (let i = 0; i < n - 1; i++) {
    const f = fused[i];
    if (!isEntry(f) || !f.side || f.stopRef === undefined || f.tpRef === undefined) continue;
    const entry = arr.open[i + 1];
    const side = f.side;
    if (side === 'AL' ? entry <= f.stopRef : entry >= f.stopRef) {
      skipped++;
      continue;
    }
    const target = scalpTargetPrice(targetMode, side, entry, f.stopRef, f.tpRef);
    if (side === 'AL' ? target <= entry : target >= entry) {
      skipped++;
      continue;
    }
    const sim = simulateScalpTrade({
      side,
      entry,
      stop: f.stopRef,
      target,
      startIdx: i + 1,
      timeStopBars,
      open: arr.open,
      high: arr.high,
      low: arr.low,
      close: arr.close,
    });
    if (!sim) {
      unresolved++;
      continue;
    }
    const hold = sim.exitIdx - i;
    const costR = scalpCostR(entry, f.stopRef, atrPctAt(i), hold, tf);
    netR.push(Number((sim.grossR - costR).toFixed(4)));
  }
  // fused entries on the very last bar cannot have an entry yet
  if (isEntry(fused[n - 1])) unresolved++;

  return {
    ...base,
    barCount: n,
    lastClosedTs: closed[n - 1].time,
    lastClose: arr.close[n - 1],
    atrPct: Number(atrPctAt(n - 1).toFixed(4)),
    calibrated: fused[n - 1]?.calibrated ?? base.calibrated,
    fusedState: last?.state ?? 'NOTR',
    directionScore: last?.directionScore ?? 0,
    fusedSide: last?.side,
    fusedReasons: last?.reasons ?? [],
    comboStates,
    signal,
    signalDroppedReason,
    replay: { netR, skipped, unresolved, fromTs: closed[0].time, toTs: closed[n - 1].time },
  };
}
