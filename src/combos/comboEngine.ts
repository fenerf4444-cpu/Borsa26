/**
 * NEXUS QE — 5 GÜÇLÜ İNDİKATÖR KOMBİNASYONU MOTORU (K1, K2, K3, K4, K5) + PLAYBOOKLAR (P1–P3)
 *
 * Kurallar:
 * - Mevcut indikatör motorlarını çağırır, formülleri kopyalamaz.
 * - Kayan yüzdelik normalizasyonu: 2 * percentileRank(x, W_tf) - 1
 * - Aile ortalaması: tanh(sum_f w_f * mean(x_norm in family_f))
 *   -> Aynı aileden ikiz gösterge eklemek skoru şişirmez (T6).
 * - Yalnızca kapanmış mumlar işlenir (R2); pivot/OB/FVG/BOS/CHoCH onay barı damgalıdır (R3).
 * - Mevcut Şampiyon AL/SAT motoruyla sıfır etkileşim (R4 / Shadow-Challenger).
 */

import { Candle, DerivativesData, MarketRegime, Timeframe } from '../types/nexus';
import {
  ComboId,
  ComboOutput,
  ComboReasonItem,
  ComboState,
} from '../calibration/types';
import { rollingPercentileRank } from '../calibration/stats/coreStats';
import { classifyUtcSession } from '../calibration/labeling/costs';
import { classifyCausalRegimeSeries, rollingMarketCharacterSeries } from '../calibration/regime/marketCharacter';
import { timeframeHours } from '../calibration/labeling/costs';
import {
  SeriesArrays,
  calcADX,
  calcATR,
  calcBollinger,
  calcCVD,
  calcChoppiness,
  calcDonchian,
  calcEMA,
  calcHeikinAshiSupertrend,
  calcHullSuite,
  calcKaufmanER,
  calcKeltner,
  calcMACD,
  calcNonRepaintingNW,
  calcParkinsonVolatility,
  calcRSI,
  calcRVOL,
  calcSqueezeMomentum,
  calcStochRSI,
  calcSupertrend,
  calcVixFix,
  calcWaveTrend,
  candlesToArrays,
  detectBarAbsorption,
} from '../engine/indicators';
import {
  computeNqCompressionCorridor,
  computeNqKernelFusionPro,
  computeNqStructureAtlas,
  computeNqUtFusionX,
  computeNqVectorTrend,
} from '../engine/nqOverlays';
import { computeTempoClock } from '../engine/nqCore';
import {
  computeNqDivergenceGraph,
  computeNqFlowPulse,
  computeNqImpulseCompression,
  computeNqMomentumVector,
} from '../engine/nqSubPanels';
import { computeNqIchimokuFusion } from '../engine/nqIchimokuFusion';
import { computeTdiPro } from '../engine/tdiPro';
import { computeBub3 } from '../engine/bub3';
import {
  computeCompositeReversalOscillator,
  computeQQEMod,
  computeSchaffTrendCycle,
} from '../engine/quantumOscillators';
import { evaluateK4FlowSeries, K4EvaluationSeries } from './k4FlowEngine';

function clampUnit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-1, Math.min(1, v));
}

function meanArr(vals: number[]): number {
  if (vals.length === 0) return 0;
  let s = 0;
  for (const v of vals) s += v;
  return s / vals.length;
}

/**
 * Family-averaged tanh composite score (Section 2.2).
 * Adding collinear twin components to the same family preserves the family mean
 * so duplicate features NEVER inflate confidence or score (T6).
 */
export function computeFamilyTanhScore(
  families: Record<string, number[]>,
  familyWeights?: Record<string, number>
): number {
  const keys = Object.keys(families);
  if (keys.length === 0) return 0;
  let weightedSum = 0;
  let totalW = 0;
  for (const f of keys) {
    const arr = families[f];
    if (!arr || arr.length === 0) continue;
    const w = familyWeights?.[f] ?? 1;
    weightedSum += w * meanArr(arr);
    totalW += Math.abs(w);
  }
  if (totalW <= 1e-12) return 0;
  // Scale modestly before tanh so full agreement maps crisply to ~±0.85..±0.95
  return Number(Math.tanh((weightedSum / totalW) * 1.65).toFixed(4));
}

function insertSorted(list: number[], v: number): void {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  list.splice(lo, 0, v);
}

function quantileSorted(sorted: number[], q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function rollingMax(series: ArrayLike<number>, idx: number, len: number): number {
  let m = -Infinity;
  for (let j = Math.max(0, idx - len + 1); j <= idx; j++) if (series[j] > m) m = series[j];
  return m;
}

function rollingMin(series: ArrayLike<number>, idx: number, len: number): number {
  let m = Infinity;
  for (let j = Math.max(0, idx - len + 1); j <= idx; j++) if (series[j] < m) m = series[j];
  return m;
}

/**
 * Causal reversal-candle detector, evaluated identically on every closed bar (no last-bar special case,
 * so batch and bar-by-bar results match). Uses bars <= idx only.
 * Pin bar / hammer / shooting star, engulfing, tweezer bottom/top, morning/evening star.
 */
export function detectReversalCandle(
  candles: Candle[],
  idx: number,
  atrVal: number
): { sign: 1 | -1 | 0; name: string } {
  const c = candles[idx];
  if (!c || idx < 2) return { sign: 0, name: '' };
  const p = candles[idx - 1];
  const pp = candles[idx - 2];
  const range = Math.max(c.high - c.low, 1e-9);
  const body = Math.abs(c.close - c.open);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const upperWick = c.high - Math.max(c.open, c.close);
  const tol = Math.max(0.1 * atrVal, c.close * 0.0005);

  // Pin bar / hammer / shooting star (needs a meaningful bar, not a doji speck)
  if (range >= 0.6 * atrVal) {
    if (lowerWick / range >= 0.55 && (c.close - c.low) / range >= 0.6 && lowerWick >= 2 * body) return { sign: 1, name: 'Pin Bar / Çekiç' };
    if (upperWick / range >= 0.55 && (c.high - c.close) / range >= 0.6 && upperWick >= 2 * body) return { sign: -1, name: 'Pin Bar / Kayan Yıldız' };
  }
  // Engulfing
  if (p.close < p.open && c.close > c.open && c.close >= p.open && c.open <= p.close && body > Math.abs(p.close - p.open)) {
    return { sign: 1, name: 'Boğa Yutan' };
  }
  if (p.close > p.open && c.close < c.open && c.close <= p.open && c.open >= p.close && body > Math.abs(p.close - p.open)) {
    return { sign: -1, name: 'Ayı Yutan' };
  }
  // Tweezer bottom / top
  if (Math.abs(c.low - p.low) <= tol && p.close < p.open && c.close > c.open) return { sign: 1, name: 'Cımbız Dip' };
  if (Math.abs(c.high - p.high) <= tol && p.close > p.open && c.close < c.open) return { sign: -1, name: 'Cımbız Tepe' };
  // Morning / evening star (3 bars: strong bar, small body, strong opposite bar closing past the midpoint)
  const ppBody = Math.abs(pp.close - pp.open);
  const pBody = Math.abs(p.close - p.open);
  if (pp.close < pp.open && ppBody >= 0.6 * atrVal && pBody <= 0.35 * ppBody && c.close > c.open && c.close >= (pp.open + pp.close) / 2) {
    return { sign: 1, name: 'Sabah Yıldızı' };
  }
  if (pp.close > pp.open && ppBody >= 0.6 * atrVal && pBody <= 0.35 * ppBody && c.close < c.open && c.close <= (pp.open + pp.close) / 2) {
    return { sign: -1, name: 'Akşam Yıldızı' };
  }
  return { sign: 0, name: '' };
}

/**
 * Causal empirical-MAE stop estimator (spec: "stop = ampirik MAE tabanlı").
 * Every trigger is followed for `horizon` bars; only once that window has fully CLOSED are its
 * MAE/MFE (in ATR) recorded. The stop is the q-quantile of MAE among triggers that went on to
 * move >= `successMfeAtr` ATR in their favour. Returns null until `minSamples` are available.
 */
export class CausalMaeTracker {
  private pending: Array<{ idx: number; side: 'AL' | 'SAT' }> = [];
  private maes: number[] = [];
  constructor(
    private horizon = 24,
    private successMfeAtr = 1.5,
    private q = 0.8,
    private minSamples = 15
  ) {}

  open(idx: number, side: 'AL' | 'SAT'): void {
    this.pending.push({ idx, side });
  }

  update(i: number, high: ArrayLike<number>, low: ArrayLike<number>, close: ArrayLike<number>, atr: ArrayLike<number>): void {
    const keep: Array<{ idx: number; side: 'AL' | 'SAT' }> = [];
    for (const p of this.pending) {
      if (i - p.idx < this.horizon) {
        keep.push(p);
        continue;
      }
      const entry = close[p.idx];
      const a = Math.max(atr[p.idx] || 0, entry * 0.002);
      let mae = 0;
      let mfe = 0;
      for (let j = p.idx + 1; j <= p.idx + this.horizon; j++) {
        const adverse = p.side === 'AL' ? entry - low[j] : high[j] - entry;
        const favour = p.side === 'AL' ? high[j] - entry : entry - low[j];
        if (adverse > mae) mae = adverse;
        if (favour > mfe) mfe = favour;
      }
      if (mfe / a >= this.successMfeAtr) this.maes.push(mae / a);
    }
    this.pending = keep;
  }

  stopAtr(): number | null {
    if (this.maes.length < this.minSamples) return null;
    const sorted = [...this.maes].sort((x, y) => x - y);
    const pos = this.q * (sorted.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    const v = sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
    return Math.max(0.8, Math.min(3.5, v));
  }
}

export interface StructureLevelCandidate {
  sourceGroup: string; // e.g. 'FIB', 'STRUCTURE', 'VOLUME_PROFILE', 'AVWAP', 'SR'
  level: number;
  label: string;
}

/**
 * Counts DISTINCT independent source groups within `toleranceAbs` around `anchorPrice` (T10).
 * Two Fib levels (e.g. 0.618 and 0.786) from the same swing share `sourceGroup: 'FIB'`
 * and therefore count as AT MOST 1 independent confluence source.
 */
export function countIndependentConfluenceSources(
  levels: StructureLevelCandidate[],
  anchorPrice: number,
  toleranceAbs: number
): { count: number; matchedSources: string[]; matchedLabels: string[] } {
  const groups = new Set<string>();
  const labels: string[] = [];
  for (const item of levels) {
    if (!Number.isFinite(item.level) || item.level <= 0) continue;
    if (Math.abs(item.level - anchorPrice) <= toleranceAbs) {
      if (!groups.has(item.sourceGroup)) {
        groups.add(item.sourceGroup);
        labels.push(item.label);
      }
    }
  }
  return {
    count: groups.size,
    matchedSources: Array.from(groups),
    matchedLabels: labels,
  };
}

export interface PlaybookSignalBar {
  playbook: 'P1' | 'P2' | 'P3';
  barIndex: number;
  barCloseTs: number;
  side: 'AL' | 'SAT';
  regime: MarketRegime;
  stopRef: number;
  tpRef: number;
  reason: string;
}

export interface ComboSuiteEvaluation {
  token: string;
  tf: Timeframe;
  closedCandles: Candle[];
  regimes: MarketRegime[];
  k1: ComboOutput[];
  k2: ComboOutput[];
  k3: ComboOutput[];
  k4: ComboOutput[];
  k5: ComboOutput[];
  latest: Record<ComboId, ComboOutput | null>;
  playbookSignals: PlaybookSignalBar[];
  disagreementCount: number; // active directional conflict count among K1..K5 on latest bar
  hasDirectionalConflict: boolean;
}

export function evaluateFiveCombosSuite(params: {
  token: string;
  tf: Timeframe;
  candles: Candle[];
  htfCandles?: Candle[];
  derivatives?: DerivativesData | null;
  windowBars?: number;
  squeezeMinBars?: number;
  fibAtrMult?: number;
  familyWeightsByCombo?: Partial<Record<ComboId, Record<string, number>>>;
  /** K1 trend-composite horizons in bars (single MA type, spec v3 §9 K1). */
  trendHorizons?: number[];
  /** Time barrier (bars) for an open K1 / K2 idea. */
  k1TimeBarrier?: number;
  k2TimeBarrier?: number;
  /** Bars a K2 setup / divergence / climax stays valid. */
  k2MemoryBars?: number;
}): ComboSuiteEvaluation {
  const {
    token,
    tf,
    candles,
    htfCandles,
    derivatives = null,
    windowBars = 500,
    squeezeMinBars = 6,
    fibAtrMult = 0.35,
    familyWeightsByCombo = {},
    trendHorizons = [10, 20, 50, 100],
    k1TimeBarrier = 24,
    k2TimeBarrier = 16,
    k2MemoryBars = 6,
  } = params;

  const closedCandles = candles.filter((c) => c.isClosed !== false);
  const n = closedCandles.length;
  if (n < 40) {
    return {
      token,
      tf,
      closedCandles,
      regimes: [],
      k1: [],
      k2: [],
      k3: [],
      k4: [],
      k5: [],
      latest: { K1: null, K2: null, K3: null, K4: null, K5: null },
      playbookSignals: [],
      disagreementCount: 0,
      hasDirectionalConflict: false,
    };
  }

  const arr = candlesToArrays(closedCandles);
  const regimes = classifyCausalRegimeSeries(closedCandles);

  // Shared core indicator computations (no formula re-invention)
  const atr14 = calcATR(arr.high, arr.low, arr.close, 14);
  const atrFast = calcATR(arr.high, arr.low, arr.close, 7);
  const atrSlow = calcATR(arr.high, arr.low, arr.close, 21);
  const ema9 = calcEMA(arr.close, 9);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const ema200 = calcEMA(arr.close, 200);
  const hull = calcHullSuite(arr.close, 55);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const haSt = calcHeikinAshiSupertrend(arr.open, arr.high, arr.low, arr.close, 10, 3);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const er = calcKaufmanER(arr.close, 10);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);
  const bb = calcBollinger(arr.close, 20, 2.0);
  const kc = calcKeltner(arr.high, arr.low, arr.close, 20, 1.5);
  const donchian = calcDonchian(arr.high, arr.low, 20);
  const rsi = calcRSI(arr.close, 14);
  const stochRsi = calcStochRSI(arr.close, 14, 14, 3, 3);
  const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const sqz = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);
  const vixFix = calcVixFix(arr.low, arr.close, 22);
  const nw = calcNonRepaintingNW(arr.high, arr.low, arr.close, 8.0, 2.6, 120);
  const rvol = calcRVOL(arr.volume, 20);
  const cvd = calcCVD(arr.volume, arr.takerBuy);
  const parkinson = calcParkinsonVolatility(arr.high, arr.low, 20);

  // Existing NEXUS Suites
  const tempo = computeTempoClock(closedCandles, arr, atr14);
  const kernelFusion = computeNqKernelFusionPro(closedCandles, arr, tempo, atr14);
  const utFusionX = computeNqUtFusionX(closedCandles, arr, tempo, atrFast, atrSlow);
  const structureAtlas = computeNqStructureAtlas(closedCandles, arr, atr14);
  const vectorTrend = computeNqVectorTrend(
    closedCandles,
    arr,
    atr14,
    ema9,
    ema21,
    ema50,
    ema200,
    hull.mhull,
    st.direction,
    adxRes.diPlus,
    adxRes.diMinus,
    adxRes.adx,
    structureAtlas
  );
  const compressionCorridor = computeNqCompressionCorridor(
    closedCandles,
    arr,
    atr14,
    bb.upper,
    bb.lower,
    bb.widthPct,
    kc.upper,
    kc.lower,
    rvol
  );
  const impulseCompression = computeNqImpulseCompression(
    closedCandles,
    arr,
    atrFast,
    atrSlow,
    compressionCorridor,
    adxRes,
    ema21
  );
  const qqeMod = computeQQEMod(closedCandles, arr);
  const stcSum = computeSchaffTrendCycle(closedCandles, arr);
  const tdiPro = computeTdiPro(closedCandles, arr);
  const bub3 = computeBub3(closedCandles, arr);
  const compRev = computeCompositeReversalOscillator(closedCandles, arr);
  const flowPulse = computeNqFlowPulse(closedCandles, arr, atr14, derivatives, adxRes, ema21);
  const momVector = computeNqMomentumVector(
    closedCandles,
    arr,
    atr14,
    rsi,
    wt.wt1,
    macd.hist,
    stcSum.series.map((p) => p.stc),
    tdiPro.series.map((p) => p.rsiPl - p.tsl),
    adxRes,
    ema21
  );
  const divGraph = computeNqDivergenceGraph(
    closedCandles,
    arr,
    atr14,
    structureAtlas,
    momVector,
    flowPulse
  );
  const ichimokuFusion = computeNqIchimokuFusion(closedCandles, arr, atr14, rvol, qqeMod, sqz);

  // HTF bias lookup (causal: only closed HTF bars with bar.time <= closedCandles[i].time)
  const htfClosed = (htfCandles ?? []).filter((c) => c.isClosed !== false);
  const htfArr = htfClosed.length >= 25 ? candlesToArrays(htfClosed) : null;
  const htfSt = htfArr ? calcSupertrend(htfArr.high, htfArr.low, htfArr.close, 10, 3) : null;
  let htfPtr = 0;
  const tfBarSec = Math.round(timeframeHours(tf) * 3600);
  const htfBarSec =
    htfClosed.length >= 2 ? Math.max(tfBarSec, htfClosed[htfClosed.length - 1].time - htfClosed[htfClosed.length - 2].time) : tfBarSec;

  // Causal session-matched RVOL baseline indices
  const rvolArr = new Float64Array(n);
  for (let i = 0; i < n; i++) rvolArr[i] = rvol[i] || 1;
  const atrPctRatio = new Float64Array(n);
  const bbWidthArr = new Float64Array(n);
  const sqzMomSlope = new Float64Array(n);
  const macdHistSlope = new Float64Array(n);
  const cvd5 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    atrPctRatio[i] = arr.close[i] > 0 ? atr14[i] / arr.close[i] : 0;
    bbWidthArr[i] = bb.widthPct[i] || 0;
    sqzMomSlope[i] = i >= 1 ? sqz.momentum[i] - sqz.momentum[i - 1] : 0;
    macdHistSlope[i] = i >= 1 ? macd.hist[i] - macd.hist[i - 1] : 0;
    cvd5[i] = i >= 3 ? cvd.cvd[i] - cvd.cvd[i - 3] : cvd.delta[i];
  }

  // Strictly isolated K4 evaluation
  const k4Eval: K4EvaluationSeries = evaluateK4FlowSeries({
    token,
    tf,
    candles: closedCandles,
    arr,
    confirmedPivots: structureAtlas.pivots,
    regimeSeries: regimes,
    derivatives,
    windowBars,
  });

  // Pre-compute causal Order Block & FVG ledger stamped strictly at barIndex + 2 (confirmation bar)
  const causalZones: Array<{
    confirmIdx: number;
    kind: 'BULL_OB' | 'BEAR_OB' | 'BULL_FVG' | 'BEAR_FVG';
    top: number;
    bottom: number;
  }> = [];
  for (let idx = 2; idx < n - 2; idx++) {
    const prev = closedCandles[idx - 1];
    const cur = closedCandles[idx];
    const next = closedCandles[idx + 1];
    const cAtr = Math.max(atr14[idx] || 0, cur.close * 0.002);
    if (next.low > prev.high && next.low - prev.high >= 0.2 * cAtr) {
      causalZones.push({ confirmIdx: idx + 1, kind: 'BULL_FVG', top: next.low, bottom: prev.high });
    }
    if (next.high < prev.low && prev.low - next.high >= 0.2 * cAtr) {
      causalZones.push({ confirmIdx: idx + 1, kind: 'BEAR_FVG', top: prev.low, bottom: next.high });
    }
    const curBody = Math.abs(cur.close - cur.open);
    const nextBody = Math.abs(next.close - next.open);
    if (cur.close < cur.open && next.close > next.open && nextBody > curBody * 1.6 && next.close > cur.high) {
      causalZones.push({ confirmIdx: idx + 1, kind: 'BULL_OB', top: cur.high, bottom: cur.low });
    }
    if (cur.close > cur.open && next.close < next.open && nextBody > curBody * 1.6 && next.close < cur.low) {
      causalZones.push({ confirmIdx: idx + 1, kind: 'BEAR_OB', top: cur.high, bottom: cur.low });
    }
  }

  const divEventByBar = new Map<number, string>();
  for (const ev of divGraph.events) {
    divEventByBar.set(ev.confirmedBarIndex, ev.kind);
  }
  const structEventByBar = new Map<number, typeof structureAtlas.events[number]>();
  for (const ev of structureAtlas.events) {
    structEventByBar.set(ev.barIndex, ev);
  }

  // Track confirmed swings strictly for K5 Fib (deduplicated under sourceGroup='FIB')
  let lastSwingHigh: number | null = null;
  let lastSwingLow: number | null = null;
  const pivotByConfirmIdx = new Map<number, typeof structureAtlas.pivots>();
  for (const pv of structureAtlas.pivots) {
    const list = pivotByConfirmIdx.get(pv.confirmedIndex) ?? [];
    list.push(pv);
    pivotByConfirmIdx.set(pv.confirmedIndex, list);
  }

  // ---- K0 / K1 / K2 v3 precomputation -------------------------------------------------
  const charSeries = rollingMarketCharacterSeries(closedCandles, 200, 4);
  // Multi-horizon trend composite inputs: ln(close / EMA_h) / ATR%  (single MA type: EMA)
  const tcHorizons = trendHorizons;
  const tcRaw: Float64Array[] = tcHorizons.map((h) => {
    const ma = calcEMA(arr.close, h);
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const atrPctI = arr.close[i] > 0 ? Math.max(atr14[i], arr.close[i] * 0.001) / arr.close[i] : 0;
      out[i] = ma[i] > 0 && atrPctI > 0 ? Math.log(arr.close[i] / ma[i]) / atrPctI : 0;
    }
    return out;
  });
  const zAbs = new Float64Array(n);
  for (let i = 0; i < n; i++) zAbs[i] = Math.abs(kernelFusion.series[i]?.z ?? 0);
  // HTF bias/strength (closed HTF bars only)
  const htfEma21 = htfArr ? calcEMA(htfArr.close, 21) : null;
  const htfEma50 = htfArr ? calcEMA(htfArr.close, 50) : null;
  const htfAdx = htfArr ? calcADX(htfArr.high, htfArr.low, htfArr.close, 14) : null;

  const k1MaeTracker = new CausalMaeTracker(k1TimeBarrier);
  let k1Trade: { side: 'AL' | 'SAT'; entryIdx: number; stop: number } | null = null;
  let k1LastPullbackIdx = -1000;
  let k1LastPullbackDir: 1 | -1 = 1;
  let k2Armed: { side: 'AL' | 'SAT'; armedIdx: number; extreme: number } | null = null;
  let k2Trade: { side: 'AL' | 'SAT'; entryIdx: number; stop: number } | null = null;
  let k2LastDivIdx = -1000;
  let k2LastDivSign: 1 | -1 | 0 = 0;
  let k2LastClimaxIdx = -1000;
  let k2LastClimaxSign: 1 | -1 | 0 = 0;

  // K3 v3 state (measured expansion probability, retest entries)
  const k3Horizon = 12;
  let k3SqzRun = 0;
  let k3PrevSqzRun = 0;
  const k3BucketByBar = new Int8Array(n);
  const k3ResolvedRatios: number[] = [];
  const k3BucketN = new Array<number>(6).fill(0);
  const k3BucketHit = new Array<number>(6).fill(0);
  let k3TotalN = 0;
  let k3TotalHit = 0;
  let k3Trade: { side: 'AL' | 'SAT'; entryIdx: number; stop: number } | null = null;
  let k3PendingRetest: { side: 'AL' | 'SAT'; level: number; idx: number } | null = null;
  // K5 v3 state (structure-event memory)
  const k5StructMemory = 12;
  let k5LastStruct: { dir: number; idx: number; label: string; kind: string; level: number } | null = null;
  let k5Trade: { side: 'AL' | 'SAT'; entryIdx: number; stop: number; tp: number } | null = null;

  const k1Out: ComboOutput[] = [];
  const k2Out: ComboOutput[] = [];
  const k3Out: ComboOutput[] = [];
  const k5Out: ComboOutput[] = [];
  const playbookSignals: PlaybookSignalBar[] = [];

  // Stateful combo trackers across closed bars
  let k1State: ComboState = 'NOTR';
  let k1Side: 'AL' | 'SAT' | undefined;
  let k2State: ComboState = 'NOTR';
  let k2Side: 'AL' | 'SAT' | undefined;
  let k3State: ComboState = 'NOTR';
  let k3Side: 'AL' | 'SAT' | undefined;
  let k5State: ComboState = 'NOTR';
  let k5Side: 'AL' | 'SAT' | undefined;

  let zonePtr = 0;
  const activeObs: typeof causalZones = [];

  for (let i = 0; i < n; i++) {
    const c = closedCandles[i];
    const regime = regimes[i];
    const atrVal = Math.max(atr14[i] || 0, c.close * 0.002);
    const win = Math.min(windowBars, Math.max(40, i + 1));

    // Update HTF pointer causally
    let htfDir: 1 | -1 | 0 = 0;
    if (htfArr && htfSt) {
      // An HTF bar is usable only once it has CLOSED (open + duration <= this bar's close): no look-ahead
      while (htfPtr + 1 < htfClosed.length && htfClosed[htfPtr + 1].time + htfBarSec <= c.time + tfBarSec) {
        htfPtr++;
      }
      if (htfClosed[htfPtr] && htfClosed[htfPtr].time + htfBarSec <= c.time + tfBarSec) {
        htfDir = htfSt.direction[htfPtr] >= 0 ? 1 : -1;
      }
    }
    let htfBias: 1 | -1 | 0 = 0;
    let htfStrong = false;
    if (htfDir !== 0 && htfArr && htfEma21 && htfEma50 && htfAdx) {
      const hc = htfArr.close[htfPtr];
      const votes = [htfDir, hc > htfEma50[htfPtr] ? 1 : -1, htfEma21[htfPtr] > htfEma50[htfPtr] ? 1 : -1];
      const sum = votes.reduce((x, y) => x + y, 0);
      htfBias = sum > 0 ? 1 : -1;
      htfStrong = Math.abs(sum) === 3 && htfAdx.adx[htfPtr] >= 25;
    }

    // Reveal newly confirmed zones & pivots ONLY at confirmation bar i
    while (zonePtr < causalZones.length && causalZones[zonePtr].confirmIdx <= i) {
      activeObs.push(causalZones[zonePtr]);
      if (activeObs.length > 10) activeObs.shift();
      zonePtr++;
    }
    const newlyConfirmedPivots = pivotByConfirmIdx.get(i);
    if (newlyConfirmedPivots) {
      for (const pv of newlyConfirmedPivots) {
        if (pv.kind === 'HIGH') lastSwingHigh = pv.price;
        else lastSwingLow = pv.price;
      }
    }

    // Common percentile states
    const adxPct = rollingPercentileRank(adxRes.adx, i, win);
    const chopPct = rollingPercentileRank(chop, i, win);
    const erNorm = 2 * rollingPercentileRank(er, i, win) - 1;
    const bbWidthPctRank = rollingPercentileRank(bbWidthArr, i, win);
    const atrPctRank = rollingPercentileRank(atrPctRatio, i, win);
    const parkPctRank = rollingPercentileRank(parkinson, i, win);

    // Session-matched RVOL percentile for K3
    const barSession = classifyUtcSession(c.time);
    let sessionBelow = 0;
    let sessionTotal = 0;
    const rStart = Math.max(0, i - win + 1);
    for (let j = rStart; j <= i; j++) {
      if (classifyUtcSession(closedCandles[j].time) === barSession) {
        if (rvolArr[j] <= rvolArr[i]) sessionBelow++;
        sessionTotal++;
      }
    }
    const sessionRvolPct =
      sessionTotal >= 12 ? sessionBelow / sessionTotal : rollingPercentileRank(rvolArr, i, win);

    // =========================================================================
    // K0 — REJİM & RİSK KAPISI (yön vermez; K1/K2 için düzenleyici)
    // =========================================================================
    const character = charSeries.character[i];
    const atrRankNow = atrPctRank;
    const barBody = c.close - c.open;
    // Vol shock: ATR in its top 5% AND a single bar moving >= 1.5 ATR (momentum-crash proxy, E10)
    const volShockUp = atrRankNow >= 0.95 && barBody >= 1.5 * atrVal;
    const volShockDown = atrRankNow >= 0.95 && -barBody >= 1.5 * atrVal;
    const realizedVolRank = atrRankNow;
    const sizeMult = Number(
      Math.max(0.25, Math.min(1.5, realizedVolRank > 0 ? 0.5 / Math.max(0.15, realizedVolRank) : 1)).toFixed(2)
    );
    const riskReasons: string[] = [];
    if (volShockUp || volShockDown) riskReasons.push(`Vol şoku (ATR %${Math.round(atrRankNow * 100)} yüzdelik, ${(Math.abs(barBody) / atrVal).toFixed(1)}×ATR bar)`);
    if (character === 'RASTGELE') riskReasons.push('Karakter RASTGELE (VR≈1): yön komboları yüksek kanıt eşiğinde');
    const riskGate = { allowed: !(volShockUp || volShockDown), sizeMult, reasons: riskReasons };

    // =========================================================================
    // K1 — NQ TREND OMURGASI v3 (Çok-ufuklu Trend Bileşiği + Yapısal Yön)
    // =========================================================================
    const stDir = st.direction[i] >= 0 ? 1 : -1;
    const haDir = haSt.direction[i] >= 0 ? 1 : -1;
    const vecPt = vectorTrend.series[i];
    const vecDirScore = vecPt ? clampUnit(vecPt.trendScore) : 0;
    const emaStackDir =
      ema21[i] > ema50[i] && ema50[i] > ema200[i]
        ? 1
        : ema21[i] < ema50[i] && ema50[i] < ema200[i]
        ? -1
        : ema21[i] > ema50[i]
        ? 0.5
        : -0.5;

    // TrendComposite: ln(close/EMA_h)/ATR% for every horizon, percentile-normalized, then averaged
    const tcParts: number[] = [];
    for (let h = 0; h < tcHorizons.length; h++) {
      tcParts.push(2 * rollingPercentileRank(tcRaw[h], i, win) - 1);
    }
    const trendComposite = meanArr(tcParts);
    // Raw sign agreement across horizons (percentiles can be high even below the MA in a long bear)
    let tcSignSum = 0;
    for (let h = 0; h < tcHorizons.length; h++) tcSignSum += Math.sign(tcRaw[h][i]);
    const tcSignAgree = tcSignSum / tcHorizons.length; // -1..+1

    const structMean = meanArr([stDir, haDir, Math.sign(vecDirScore), Math.sign(emaStackDir)]);
    const k1Dir: 1 | -1 = trendComposite + tcSignAgree * 0.5 + structMean >= 0 ? 1 : -1;
    const k1YonAgree = [
      stDir === k1Dir,
      haDir === k1Dir,
      vecDirScore * k1Dir > 0.15,
      emaStackDir * k1Dir > 0,
    ].filter(Boolean).length;
    const tcAgrees = trendComposite * k1Dir >= 0.2 && tcSignAgree * k1Dir >= 0.5;

    const diSign = adxRes.diPlus[i] >= adxRes.diMinus[i] ? 1 : -1;
    const k1StrengthSigned = diSign * (2 * adxPct - 1);
    const utPt = utFusionX.series[i];
    const hullDir = hull.mhull[i] >= hull.shull[i] ? 1 : -1;

    // Pullback memory: a real retracement must have happened during the last few bars
    const touchedPullback =
      Boolean(vecPt?.inPullbackZone) ||
      (k1Dir === 1 ? arr.low[i] <= ema21[i] + 0.25 * atrVal : arr.high[i] >= ema21[i] - 0.25 * atrVal) ||
      (k1Dir === 1
        ? rollingMax(arr.high, i, 10) - arr.low[i] >= 1.2 * atrVal
        : arr.high[i] - rollingMin(arr.low, i, 10) >= 1.2 * atrVal);
    if (touchedPullback) {
      k1LastPullbackIdx = i;
      k1LastPullbackDir = k1Dir;
    }
    const recentPullback = k1LastPullbackDir === k1Dir && i - k1LastPullbackIdx <= 5;
    const timingVal = recentPullback ? k1Dir * 0.85 : 0;

    const k1Score = computeFamilyTanhScore(
      {
        trendBilesigi: tcParts,
        yon: [stDir, haDir, vecDirScore, emaStackDir],
        guc: [k1StrengthSigned, diSign * Math.max(0, erNorm), diSign * (1 - 2 * chopPct)],
        geriCekilme: [timingVal, utPt ? utPt.fastDir : stDir, hullDir],
      },
      familyWeightsByCombo.K1
    );

    const adxFalling = i >= 3 && adxRes.adx[i] < adxRes.adx[i - 3];
    const adxRising = i >= 3 && adxRes.adx[i] > adxRes.adx[i - 3];
    const k1RegimeOk = regime === 'TREND' || regime === 'EXPANSION';
    // Evidence gate from market character: mean-reverting => no trend setups;
    // random walk not rejected => demand a stronger multi-horizon composite.
    const k1CharOk =
      character === 'TREND' ||
      (character === 'RASTGELE' && Math.abs(trendComposite) >= 0.5);
    const htfStrongAgainst = htfBias !== 0 && htfBias === -k1Dir && htfStrong;
    const k1VolShockAgainst = k1Dir === 1 ? volShockDown : volShockUp;
    const k1InvalidByChop = chopPct > 0.7;
    const k1InvalidByDecay = vecPt?.phase === 'ZAYIFLAMA' && adxFalling;
    const k1StopLong = utPt?.chandelierLong ?? st.line[i];
    const k1StopShort = utPt?.chandelierShort ?? st.line[i];
    const k1InvalidByStop = k1Dir === 1 ? c.close < k1StopLong : c.close > k1StopShort;

    let nextK1State: ComboState = 'NOTR';
    let nextK1Side: 'AL' | 'SAT' | undefined = k1Dir > 0 ? 'AL' : 'SAT';
    const k1InTrade = (k1State === 'TETIK' || k1State === 'AKTIF') && k1Trade !== null;
    let k1Reason = '';

    if (k1InTrade && k1Trade) {
      // Manage the open K1 idea: trailing stop + momentum crash + time barrier
      const t: { side: 'AL' | 'SAT'; entryIdx: number; stop: number } = k1Trade;
      const trail = t.side === 'AL' ? Math.max(t.stop, k1StopLong) : Math.min(t.stop, k1StopShort);
      t.stop = trail;
      const stopHit = t.side === 'AL' ? c.close < trail : c.close > trail;
      const crash = t.side === 'AL' ? volShockDown : volShockUp;
      const timeUp = i - t.entryIdx >= k1TimeBarrier;
      if (stopHit || crash || timeUp) {
        nextK1State = 'CIKIS';
        nextK1Side = t.side;
        k1Reason = stopHit ? 'İz süren stop kapanışla kırıldı' : crash ? 'Momentum çöküşü (vol şoku)' : 'Zaman bariyeri';
        k1Trade = null;
      } else {
        nextK1State = 'AKTIF';
        nextK1Side = t.side;
      }
    } else if (k1InvalidByChop || k1InvalidByDecay || htfStrongAgainst || k1InvalidByStop || k1VolShockAgainst) {
      nextK1State = 'GECERSIZ';
      nextK1Side = undefined;
      k1Reason = k1InvalidByChop
        ? `Choppiness %${Math.round(chopPct * 100)} > 70`
        : k1InvalidByDecay
        ? 'Faz ZAYIFLAMA + ADX düşüyor'
        : htfStrongAgainst
        ? 'Üst TF belirgin ters trend'
        : k1VolShockAgainst
        ? 'K0 vol şoku (ters yönde)'
        : 'Chandelier/UT ters tarafına kapanış';
    } else if (i >= 60) {
      const baseOk = k1RegimeOk && k1CharOk && tcAgrees && k1YonAgree >= 3;
      const hazirOk =
        baseOk &&
        adxPct >= 0.5 &&
        chopPct <= 0.4 &&
        (vecPt?.phase === 'BAŞLANGIÇ' || vecPt?.phase === 'OLGUN');
      // (a) pullback entry: retracement in the last 5 bars, now a closed bar resumes the trend
      const prev = closedCandles[i - 1];
      const resumes =
        k1Dir === 1
          ? c.close > c.open && c.close > prev.high && c.close > ema21[i]
          : c.close < c.open && c.close < prev.low && c.close < ema21[i];
      const pullbackTrigger = baseOk && recentPullback && resumes && (utPt ? utPt.fastDir === k1Dir : stDir === k1Dir);
      // (b) trend start: Supertrend flips INTO the composite direction with rising ADX
      const stFlipInto = st.direction[i] !== st.direction[i - 1] && stDir === k1Dir;
      const trendStart = k1RegimeOk && k1CharOk && stFlipInto && adxRising && tcAgrees;

      if (pullbackTrigger || trendStart) {
        nextK1State = 'TETIK';
        nextK1Side = k1Dir === 1 ? 'AL' : 'SAT';
        k1Reason = pullbackTrigger ? 'Geri çekilme sonrası trend yönünde kapanış + UT teyidi' : 'Supertrend dönüşü + ADX yükseliyor';
      } else if (hazirOk) {
        nextK1State = 'HAZIR';
        k1Reason = 'Trend bileşiği + yapısal yön hizalı, geri çekilme bekleniyor';
      }
    }

    // Stop: empirical MAE quantile of past K1 triggers (causal) when enough history, else structural
    const k1Mae = k1MaeTracker.stopAtr();
    const k1StructStop = nextK1Side === 'AL' ? k1StopLong : k1StopShort;
    let k1StopRef: number | undefined;
    let k1TpRef: number | undefined;
    if (nextK1Side) {
      const structDist = Math.abs(c.close - k1StructStop);
      const dist = Math.max(0.8 * atrVal, k1Mae !== null ? k1Mae * atrVal : structDist);
      k1StopRef = nextK1Side === 'AL' ? c.close - dist : c.close + dist;
      k1TpRef = nextK1Side === 'AL' ? c.close + 2 * dist : c.close - 2 * dist;
    }
    if (nextK1State === 'TETIK' && nextK1Side && k1StopRef !== undefined) {
      k1Trade = { side: nextK1Side, entryIdx: i, stop: k1StopRef };
      k1MaeTracker.open(i, nextK1Side);
    }
    if (k1Trade && (nextK1State === 'AKTIF')) {
      k1StopRef = k1Trade.stop;
    }
    k1MaeTracker.update(i, arr.high, arr.low, arr.close, atr14);

    k1State = nextK1State;
    k1Side = nextK1Side;
    const k1RiskGate = {
      allowed: riskGate.allowed && !htfStrongAgainst,
      sizeMult: riskGate.sizeMult,
      reasons: htfStrongAgainst ? [...riskGate.reasons, 'Üst TF ters trend'] : riskGate.reasons,
    };
    k1Out.push({
      combo: 'K1',
      token,
      tf,
      barCloseTs: c.time,
      score: k1Score,
      state: k1State,
      side: k1Side,
      stopRef: k1StopRef,
      tpRef: k1TpRef,
      invalidationRef: k1StructStop,
      reasons: [
        { component: `Trend Bileşiği (${tcHorizons.join('/')} bar)`, family: 'Trend Bileşiği', value: Number(trendComposite.toFixed(2)), contributes: Number(trendComposite.toFixed(2)) },
        { component: `Yapısal yön ${k1YonAgree}/4 (ST, HA-ST, Vektör, EMA)`, family: 'Yön', value: k1YonAgree, contributes: Number(((k1YonAgree / 4) * k1Dir).toFixed(2)) },
        { component: `ADX %${Math.round(adxPct * 100)} · Chop %${Math.round(chopPct * 100)} · ER`, family: 'Güç', value: Number(adxRes.adx[i].toFixed(1)), contributes: Number(k1StrengthSigned.toFixed(2)) },
        { component: recentPullback ? 'Geri çekilme görüldü (≤5 bar)' : 'Geri çekilme yok', family: 'Zamanlama', value: Number(timingVal.toFixed(2)), contributes: Number(timingVal.toFixed(2)) },
        { component: `Karakter ${character} · ${k1Mae !== null ? `MAE stop ${k1Mae.toFixed(2)}×ATR` : 'yapısal stop'}${k1Reason ? ` · ${k1Reason}` : ''}`, family: 'K0/Risk', value: Number(charSeries.vrZ[i].toFixed(2)), contributes: 0 },
      ],
      regime,
      character,
      riskGate: k1RiskGate,
      dataQuality: { stale: false, latencyMs: 0, missing: [] },
    });

    // =========================================================================
    // K2 — NQ DÖNÜŞ KONFLUANSI v3 (Kernel-Zarf Dönüşü, Band-Walk Vetolu, Repaint Korumalı)
    // =========================================================================
    const kPt = kernelFusion.series[i];
    const zStretch = kPt?.z ?? 0;
    const nwDist = nw.upper[i] > nw.lower[i]
      ? (c.close - nw.mid[i]) / Math.max(0.5 * (nw.upper[i] - nw.lower[i]), 1e-9)
      : 0;
    const bbDist = bb.upper[i] > bb.lower[i]
      ? (c.close - bb.mid[i]) / Math.max(0.5 * (bb.upper[i] - bb.lower[i]), 1e-9)
      : 0;
    // Reversal location sign: stretched above (+) => SAT bias (−); stretched below (−) => AL bias (+)
    const locNw = clampUnit(-nwDist * 0.75);
    const locKernel = clampUnit(-zStretch / 2.6);
    const locBb = clampUnit(-bbDist * 0.75);
    const zAbsPct = rollingPercentileRank(zAbs, i, win);

    const tdiPt = tdiPro.series[i];
    const tdiPrev = i > 0 ? tdiPro.series[i - 1] : undefined;
    const tdiRev = tdiPt
      ? clampUnit((50 - tdiPt.rsiPl) / 25 + (tdiPt.rsiPl > tdiPt.tsl && tdiPt.rsiPl < 42 ? 0.35 : tdiPt.rsiPl < tdiPt.tsl && tdiPt.rsiPl > 58 ? -0.35 : 0))
      : 0;
    const bubPt = bub3.series[i];
    const bubRev = bubPt ? clampUnit(-(bubPt.bub3 ?? 0) / 70) : 0;
    const wtRev = clampUnit(-wt.wt1[i] / 58);
    const stochRev = clampUnit((50 - stochRsi.k[i]) / 38);
    const compRevPt = compRev.series[i];
    const compRevScore = compRevPt ? clampUnit(-compRevPt.composite / 75) : 0;
    const exhaustVals = [tdiRev, bubRev, wtRev, stochRev, compRevScore];
    const exhaustBullCount = exhaustVals.filter((v) => v > 0.35).length;
    const exhaustBearCount = exhaustVals.filter((v) => v < -0.35).length;

    // Confirmed-pivot divergence (stamped on the CONFIRMATION bar), kept alive for a few bars
    const divKind = divEventByBar.get(i);
    if (divKind === 'REG_BULL' || divKind === 'HID_BULL' || divKind === 'CVD_BULL') {
      k2LastDivIdx = i;
      k2LastDivSign = 1;
    } else if (divKind === 'REG_BEAR' || divKind === 'HID_BEAR' || divKind === 'CVD_BEAR') {
      k2LastDivIdx = i;
      k2LastDivSign = -1;
    }
    const divAge = i - k2LastDivIdx;
    const divActive = k2LastDivSign !== 0 && divAge <= k2MemoryBars;
    const divScore = divActive ? k2LastDivSign * 0.9 * (1 - divAge / (k2MemoryBars + 1)) : 0;

    // Climax / absorption (session-normalized RVOL climax needs a long wick in the reversal direction)
    const barRange = Math.max(c.high - c.low, 1e-9);
    const lowerWickRatio = (Math.min(c.open, c.close) - c.low) / barRange;
    const upperWickRatio = (c.high - Math.max(c.open, c.close)) / barRange;
    const absTag = detectBarAbsorption(arr.open, arr.high, arr.low, arr.close, rvol, i);
    const vixBottom = rollingPercentileRank(vixFix, i, win) >= 0.9;
    const climaxBull = sessionRvolPct >= 0.9 && lowerWickRatio >= 0.45;
    const climaxBear = sessionRvolPct >= 0.9 && upperWickRatio >= 0.45;
    if (absTag === 'BULL_ABSORB' || vixBottom || climaxBull) {
      k2LastClimaxIdx = i;
      k2LastClimaxSign = 1;
    } else if (absTag === 'BEAR_ABSORB' || climaxBear) {
      k2LastClimaxIdx = i;
      k2LastClimaxSign = -1;
    }
    const climaxAge = i - k2LastClimaxIdx;
    const climaxActive = k2LastClimaxSign !== 0 && climaxAge <= k2MemoryBars;
    const emilimScore = climaxActive ? k2LastClimaxSign * 0.85 * (1 - climaxAge / (k2MemoryBars + 1)) : 0;

    // Causal multi-bar candle confirmation, evaluated identically on every closed bar (no last-bar special case)
    const candleSig = detectReversalCandle(closedCandles, i, atrVal);
    const candleScore = candleSig.sign * 0.85;

    const k2ScoreRaw = computeFamilyTanhScore(
      {
        konum: [locNw, locKernel, locBb],
        momentumTukenme: exhaustVals,
        uyumsuzluk: [divScore],
        emilim: [emilimScore],
        mumTeyidi: [candleScore],
      },
      familyWeightsByCombo.K2
    );

    // T7 band-walk veto: ADX high & rising + consecutive closes outside the band in the trend direction
    const adxRisingNow = i >= 2 && adxPct >= 0.6 && adxRes.adx[i] >= adxRes.adx[i - 2];
    const walkingUpper =
      i >= 1 &&
      ((c.close > bb.upper[i] && closedCandles[i - 1].close > bb.upper[i - 1]) ||
        (kPt && kernelFusion.series[i - 1] && c.close > kPt.upper90 && closedCandles[i - 1].close > kernelFusion.series[i - 1].upper90));
    const walkingLower =
      i >= 1 &&
      ((c.close < bb.lower[i] && closedCandles[i - 1].close < bb.lower[i - 1]) ||
        (kPt && kernelFusion.series[i - 1] && c.close < kPt.lower90 && closedCandles[i - 1].close < kernelFusion.series[i - 1].lower90));
    const bandWalk = adxRisingNow && (walkingUpper || walkingLower);
    const k2VolShock = volShockUp || volShockDown;
    const bandWalkVeto = regime === 'EXPANSION' || bandWalk || k2VolShock;
    // HTF knife-catching guard: never fade a strong higher-timeframe trend; halve the score instead
    const k2Side0: 1 | -1 = k2ScoreRaw >= 0 ? 1 : -1;
    const k2HtfAgainst = htfBias !== 0 && htfBias === -k2Side0 && htfStrong;
    const k2Score = Number((k2HtfAgainst ? k2ScoreRaw * 0.5 : k2ScoreRaw).toFixed(4));

    // Character gate: mean-reverting character OR range/chop regime OR a trend that is visibly ending
    const trendEnding = vecPt?.phase === 'ZAYIFLAMA' || (adxFalling && adxPct >= 0.7);
    const k2CharOk =
      character === 'ORTALAMAYA_DÖNÜŞ' ||
      regime === 'RANGE' ||
      regime === 'CHOP' ||
      (regime === 'TREND' && trendEnding && character !== 'TREND');

    const extremeBullLoc = zAbsPct >= 0.95 && zStretch < 0 || (kPt ? c.low <= kPt.lower97 : false) || c.close <= nw.lower[i];
    const extremeBearLoc = zAbsPct >= 0.95 && zStretch > 0 || (kPt ? c.high >= kPt.upper97 : false) || c.close >= nw.upper[i];

    let nextK2State: ComboState = 'NOTR';
    let nextK2Side: 'AL' | 'SAT' | undefined = k2Score > 0 ? 'AL' : k2Score < 0 ? 'SAT' : undefined;
    let k2Reason = '';
    const k2InTrade = (k2State === 'TETIK' || k2State === 'AKTIF') && k2Trade !== null;

    if (k2InTrade && k2Trade) {
      const t: { side: 'AL' | 'SAT'; entryIdx: number; stop: number } = k2Trade;
      const stopHit = t.side === 'AL' ? c.close < t.stop : c.close > t.stop;
      const reachedMid = t.side === 'AL' ? c.high >= nw.mid[i] : c.low <= nw.mid[i];
      const timeUp = i - t.entryIdx >= k2TimeBarrier;
      if (stopHit || reachedMid || timeUp) {
        nextK2State = 'CIKIS';
        nextK2Side = t.side;
        k2Reason = stopHit ? 'Stop (aşırılık ucu) kapanışla kırıldı' : reachedMid ? 'Orta banda ulaşıldı (TP1)' : 'Zaman bariyeri';
        k2Trade = null;
      } else {
        nextK2State = 'AKTIF';
        nextK2Side = t.side;
      }
    } else if (bandWalkVeto) {
      nextK2State = 'GECERSIZ';
      nextK2Side = undefined;
      k2Armed = null;
      k2Reason = regime === 'EXPANSION' ? 'EXPANSION rejimi' : k2VolShock ? 'K0 vol şoku' : 'Bandı sürme (band walk)';
    } else if (i >= 60) {
      // 1) Arm a setup: extreme location + >= 2 distinct exhaustion components on the same side
      const armBull = k2CharOk && !(htfBias === -1 && htfStrong) && extremeBullLoc && exhaustBullCount >= 2;
      const armBear = k2CharOk && !(htfBias === 1 && htfStrong) && extremeBearLoc && exhaustBearCount >= 2;
      if (armBull || armBear) {
        const side: 'AL' | 'SAT' = armBull ? 'AL' : 'SAT';
        if (!k2Armed || k2Armed.side !== side) {
          k2Armed = { side, armedIdx: i, extreme: side === 'AL' ? c.low : c.high };
        } else {
          k2Armed.armedIdx = i;
        }
      }
      if (k2Armed) {
        k2Armed.extreme = k2Armed.side === 'AL' ? Math.min(k2Armed.extreme, c.low) : Math.max(k2Armed.extreme, c.high);
        if (i - k2Armed.armedIdx > k2MemoryBars) k2Armed = null;
      }

      if (k2Armed) {
        const sgn = k2Armed.side === 'AL' ? 1 : -1;
        const prevC = closedCandles[i - 1];
        // 2) Trigger: close back INSIDE the band + candle confirmation or TDI TSL cross + (divergence OR climax/absorption)
        const reentered =
          sgn === 1
            ? c.close > c.open && c.close > nw.lower[i] && c.close > bb.lower[i] && (prevC.close <= nw.lower[i - 1] || prevC.close <= bb.lower[i - 1] || (kPt?.reentry === 'BULL'))
            : c.close < c.open && c.close < nw.upper[i] && c.close < bb.upper[i] && (prevC.close >= nw.upper[i - 1] || prevC.close >= bb.upper[i - 1] || (kPt?.reentry === 'BEAR'));
        const tdiCross =
          tdiPt && tdiPrev
            ? sgn === 1
              ? tdiPrev.rsiPl <= tdiPrev.tsl && tdiPt.rsiPl > tdiPt.tsl
              : tdiPrev.rsiPl >= tdiPrev.tsl && tdiPt.rsiPl < tdiPt.tsl
            : false;
        const confirm = candleSig.sign === sgn || tdiCross;
        const evidence = (divActive && k2LastDivSign === sgn) || (climaxActive && k2LastClimaxSign === sgn);
        if (reentered && confirm && evidence) {
          nextK2State = 'TETIK';
          nextK2Side = k2Armed.side;
          k2Reason = `Banda dönüş + ${candleSig.sign === sgn ? candleSig.name : 'TDI TSL kesişimi'} + ${divActive && k2LastDivSign === sgn ? 'onaylı uyumsuzluk' : 'klimaks/emilim'}`;
        } else {
          nextK2State = 'HAZIR';
          nextK2Side = k2Armed.side;
          k2Reason = `Aşırılık + ${sgn === 1 ? exhaustBullCount : exhaustBearCount} tükenme bileşeni; banda dönüş bekleniyor`;
        }
      }
    }

    let k2StopRef: number | undefined;
    if (nextK2State === 'TETIK' && nextK2Side && k2Armed) {
      const pad = 0.25 * atrVal;
      const rawStop = nextK2Side === 'AL' ? k2Armed.extreme - pad : k2Armed.extreme + pad;
      const minDist = 0.5 * atrVal;
      k2StopRef = nextK2Side === 'AL' ? Math.min(rawStop, c.close - minDist) : Math.max(rawStop, c.close + minDist);
      k2Trade = { side: nextK2Side, entryIdx: i, stop: k2StopRef };
      k2Armed = null;
    } else if (k2Trade && nextK2State === 'AKTIF') {
      k2StopRef = k2Trade.stop;
    } else if (k2Armed && nextK2State === 'HAZIR') {
      k2StopRef = k2Armed.side === 'AL' ? k2Armed.extreme - 0.25 * atrVal : k2Armed.extreme + 0.25 * atrVal;
    }

    k2State = nextK2State;
    k2Side = nextK2Side;
    k2Out.push({
      combo: 'K2',
      token,
      tf,
      barCloseTs: c.time,
      score: k2Score,
      state: k2State,
      side: k2Side,
      stopRef: k2StopRef,
      tpRef: k2Side ? nw.mid[i] : undefined,
      invalidationRef: k2StopRef,
      reasons: [
        { component: `Kernel Z=${zStretch.toFixed(2)} (|Z| %${Math.round(zAbsPct * 100)}) · NW/BB`, family: 'Konum', value: Number(locKernel.toFixed(2)), contributes: Number(meanArr([locNw, locKernel, locBb]).toFixed(2)) },
        { component: `Tükenme AL ${exhaustBullCount}/5 · SAT ${exhaustBearCount}/5 (TDI/BUB3/WT/StochRSI/Bileşik)`, family: 'Momentum Tükenmesi', value: Number(meanArr(exhaustVals).toFixed(2)), contributes: Number(meanArr(exhaustVals).toFixed(2)) },
        { component: divActive ? `Onaylı uyumsuzluk (${divAge} bar önce)` : 'Uyumsuzluk yok', family: 'Uyumsuzluk', value: Number(divScore.toFixed(2)), contributes: Number(divScore.toFixed(2)) },
        { component: climaxActive ? `Klimaks/emilim (${climaxAge} bar önce)` : 'Klimaks yok', family: 'Emilim', value: Number(emilimScore.toFixed(2)), contributes: Number(emilimScore.toFixed(2)) },
        { component: candleSig.sign !== 0 ? candleSig.name : 'Mum teyidi yok', family: 'Mum Teyidi', value: candleSig.sign, contributes: Number(candleScore.toFixed(2)) },
        { component: `Karakter ${character}${k2HtfAgainst ? ' · Üst TF ters (skor ½)' : ''}${k2Reason ? ` · ${k2Reason}` : ''}`, family: 'K0/Veto', value: Number(charSeries.vrZ[i].toFixed(2)), contributes: 0 },
      ],
      regime,
      character,
      riskGate: {
        allowed: riskGate.allowed && !bandWalkVeto,
        sizeMult: riskGate.sizeMult,
        reasons: bandWalk ? [...riskGate.reasons, 'Band walk'] : riskGate.reasons,
      },
      dataQuality: { stale: false, latencyMs: 0, missing: [] },
    });

    // =========================================================================
    // K3 — NQ VOLATİLİTE GENİŞLEME MOTORU v3 (Sıkışma → Genişleme)
    // expansionProb is MEASURED (causal empirical frequency per squeeze bucket), never hard-coded.
    // =========================================================================
    const ccPt = compressionCorridor.series[i];
    const icPt = impulseCompression.series[i];
    const isSqzNow = sqz.squeezeOn[i] === 1 || Boolean(ccPt?.isSqueeze);
    if (isSqzNow) k3SqzRun++;
    else k3SqzRun = 0;
    const priorSqzRun = k3PrevSqzRun;
    k3PrevSqzRun = k3SqzRun;
    const hadLongSqz = Math.max(priorSqzRun, ccPt?.squeezeBars ?? 0) >= squeezeMinBars;
    const sqzTightness = clampUnit(
      ((1 - 2 * bbWidthPctRank) + (1 - 2 * atrPctRank) + (1 - 2 * parkPctRank)) / 3
    );

    // --- expansionProb: resolve the bar whose H-bar window just closed, then read this bar's bucket
    const bucketOf = (tight: number, sq: boolean) => (sq ? 3 : 0) + (tight >= 0.35 ? 2 : tight > -0.2 ? 1 : 0);
    k3BucketByBar[i] = bucketOf(sqzTightness, isSqzNow);
    const resolveIdx = i - k3Horizon;
    if (resolveIdx >= 30) {
      let hh = -Infinity;
      let ll = Infinity;
      for (let j = resolveIdx + 1; j <= i; j++) {
        if (arr.high[j] > hh) hh = arr.high[j];
        if (arr.low[j] < ll) ll = arr.low[j];
      }
      const aR = Math.max(atr14[resolveIdx] || 0, arr.close[resolveIdx] * 0.002);
      const ratio = (hh - ll) / aR;
      // θ = causal p75 of previously resolved range ratios (token/TF specific)
      const theta = k3ResolvedRatios.length >= 30 ? quantileSorted(k3ResolvedRatios, 0.75) : null;
      insertSorted(k3ResolvedRatios, ratio);
      if (theta !== null) {
        const b = k3BucketByBar[resolveIdx];
        const hit = ratio >= theta ? 1 : 0;
        k3BucketN[b]++;
        k3BucketHit[b] += hit;
        k3TotalN++;
        k3TotalHit += hit;
      }
    }
    const curBucket = k3BucketByBar[i];
    const k3BaseRate = k3TotalN >= 60 ? k3TotalHit / k3TotalN : null;
    const expansionProb =
      k3BaseRate !== null
        ? Number(((k3BucketHit[curBucket] + 20 * k3BaseRate) / (k3BucketN[curBucket] + 20)).toFixed(4))
        : undefined;
    const expansionLift = expansionProb !== undefined && k3BaseRate !== null ? expansionProb - k3BaseRate : 0;

    const sqzMomDir = sqz.momentum[i] > 0 && sqzMomSlope[i] >= 0 ? 1 : sqz.momentum[i] < 0 && sqzMomSlope[i] <= 0 ? -1 : 0;
    const macdSlopeDir = macdHistSlope[i] > 0 ? 1 : macdHistSlope[i] < 0 ? -1 : 0;
    const ichiPt = ichimokuFusion.series[i];
    const ichiDir = ichiPt?.cloudPos === 'BULUT ÜSTÜ' ? 1 : ichiPt?.cloudPos === 'BULUT ALTI' ? -1 : 0;

    // Prior-bar Donchian bounds (causal)
    const priorDonchHi = i > 0 ? donchian.upper[i - 1] : donchian.upper[i];
    const priorDonchLo = i > 0 ? donchian.lower[i - 1] : donchian.lower[i];
    const breakUp = c.close > priorDonchHi || c.close > kc.upper[i];
    const breakDown = c.close < priorDonchLo || c.close < kc.lower[i];
    const breakSign = breakUp ? 1 : breakDown ? -1 : 0;

    const intrabarPopUpFailed = c.high > priorDonchHi && c.close <= priorDonchHi - 0.05 * atrVal;
    const intrabarPopDownFailed = c.low < priorDonchLo && c.close >= priorDonchLo + 0.05 * atrVal;
    const sameBarFailure =
      intrabarPopUpFailed ||
      intrabarPopDownFailed ||
      ccPt?.state === 'FAILED_BREAKOUT_UP' ||
      ccPt?.state === 'FAILED_BREAKOUT_DOWN';
    // FOMO bar: too wide + extreme volume => no chase, wait for a retest of the broken level
    const fomoBar =
      breakSign !== 0 &&
      (c.high - c.low > 2.0 * atrVal || Math.abs(c.close - (breakUp ? priorDonchHi : priorDonchLo)) > 2.2 * atrVal) &&
      sessionRvolPct >= 0.9;

    const rvolGate = sessionRvolPct >= 0.75 ? 1 : sessionRvolPct >= 0.55 ? 0.5 : 0;
    const cvdDir = cvd5[i] > 0 ? 1 : cvd5[i] < 0 ? -1 : 0;
    const dirLead = meanArr([sqzMomDir, macdSlopeDir, ichiDir]) || (breakSign !== 0 ? breakSign : 0);
    // Direction is NOT K3's evidence (spec v3): K3 score = direction lead × measured expansion edge
    const k3Score = computeFamilyTanhScore(
      {
        sikisma: [dirLead * Math.max(0, sqzTightness)],
        yon: [sqzMomDir, macdSlopeDir, ichiDir, htfDir],
        kirilim: [breakSign],
        teyit: [rvolGate * (breakSign !== 0 ? breakSign : dirLead), cvdDir],
      },
      familyWeightsByCombo.K3
    );

    let nextK3State: ComboState = 'NOTR';
    let nextK3Side: 'AL' | 'SAT' | undefined = breakSign > 0 ? 'AL' : breakSign < 0 ? 'SAT' : undefined;
    let k3Reason = '';
    const k3EdgeOk = expansionProb === undefined || expansionLift >= 0; // measured: this bucket expands at least as often as base

    if (k3Trade) {
      const t: { side: 'AL' | 'SAT'; entryIdx: number; stop: number } = k3Trade;
      const stopHit = t.side === 'AL' ? c.close < t.stop : c.close > t.stop;
      const timeUp = i - t.entryIdx >= k3Horizon;
      if (stopHit || timeUp) {
        nextK3State = 'CIKIS';
        nextK3Side = t.side;
        k3Reason = stopHit ? 'Koridor karşı ucu kırıldı' : 'Zaman bariyeri';
        k3Trade = null;
      } else {
        nextK3State = 'AKTIF';
        nextK3Side = t.side;
        // trail to Donchian mid once in profit
        t.stop = t.side === 'AL' ? Math.max(t.stop, Math.min(donchian.mid[i], c.close - atrVal)) : Math.min(t.stop, Math.max(donchian.mid[i], c.close + atrVal));
      }
    } else if (sameBarFailure) {
      nextK3State = 'GECERSIZ';
      nextK3Side = undefined;
      k3PendingRetest = null;
      k3Reason = 'Aynı barda geri alınan kırılım';
    } else if (i >= 60) {
      const htfAgainstUp = htfBias === -1 && htfStrong;
      const htfAgainstDown = htfBias === 1 && htfStrong;
      const releaseUp = hadLongSqz && breakUp && sessionRvolPct >= 0.65 && cvdDir >= 0 && sqzMomDir >= 0;
      const releaseDown = hadLongSqz && breakDown && sessionRvolPct >= 0.65 && cvdDir <= 0 && sqzMomDir <= 0;

      // Retest entry after a FOMO breakout bar
      let retestFire: 'AL' | 'SAT' | null = null;
      if (k3PendingRetest && i - k3PendingRetest.idx <= 6) {
        const pr = k3PendingRetest;
        if (pr.side === 'AL' && c.low <= pr.level + 0.25 * atrVal && c.close > pr.level && c.close > c.open) retestFire = 'AL';
        if (pr.side === 'SAT' && c.high >= pr.level - 0.25 * atrVal && c.close < pr.level && c.close < c.open) retestFire = 'SAT';
        if ((pr.side === 'AL' && c.close < pr.level - 0.5 * atrVal) || (pr.side === 'SAT' && c.close > pr.level + 0.5 * atrVal)) k3PendingRetest = null;
      } else {
        k3PendingRetest = null;
      }

      if ((releaseUp && htfAgainstUp && sessionRvolPct < 0.75) || (releaseDown && htfAgainstDown && sessionRvolPct < 0.75)) {
        nextK3State = 'GECERSIZ';
        nextK3Side = undefined;
        k3Reason = 'Üst TF ters + zayıf hacim';
      } else if ((releaseUp || releaseDown) && fomoBar) {
        k3PendingRetest = { side: releaseUp ? 'AL' : 'SAT', level: releaseUp ? priorDonchHi : priorDonchLo, idx: i };
        nextK3State = 'HAZIR';
        nextK3Side = releaseUp ? 'AL' : 'SAT';
        k3Reason = 'FOMO kırılım barı: kovalamak yok, retest bekleniyor';
      } else if (((releaseUp || releaseDown) && k3EdgeOk) || retestFire) {
        nextK3State = 'TETIK';
        nextK3Side = retestFire ?? (releaseUp ? 'AL' : 'SAT');
        k3Reason = retestFire ? 'Kırılım seviyesine retest + teyit' : 'Sıkışma çözülmesi + hacimli kapanış';
        k3PendingRetest = null;
      } else if (isSqzNow && (k3SqzRun >= squeezeMinBars || sqzTightness > 0.35)) {
        nextK3State = 'HAZIR';
        nextK3Side = sqzMomDir > 0 ? 'AL' : sqzMomDir < 0 ? 'SAT' : undefined;
        k3Reason = `Sıkışma ${k3SqzRun} bar`;
      }
    }

    let k3StopRef: number | undefined;
    let k3TpRef: number | undefined;
    if (nextK3State === 'TETIK' && nextK3Side) {
      const corridorLo = rollingMin(arr.low, i - 1, Math.max(squeezeMinBars, 6));
      const corridorHi = rollingMax(arr.high, i - 1, Math.max(squeezeMinBars, 6));
      const width = Math.max(corridorHi - corridorLo, atrVal);
      const rawStop = nextK3Side === 'AL' ? Math.max(corridorLo, c.close - 2.5 * atrVal) : Math.min(corridorHi, c.close + 2.5 * atrVal);
      k3StopRef = nextK3Side === 'AL' ? Math.min(rawStop, c.close - 0.8 * atrVal) : Math.max(rawStop, c.close + 0.8 * atrVal);
      const dist = Math.abs(c.close - k3StopRef);
      k3TpRef = nextK3Side === 'AL' ? c.close + Math.max(2 * dist, 1.5 * width) : c.close - Math.max(2 * dist, 1.5 * width);
      k3Trade = { side: nextK3Side, entryIdx: i, stop: k3StopRef };
    } else if (k3Trade && nextK3State === 'AKTIF') {
      k3StopRef = k3Trade.stop;
    }

    k3State = nextK3State;
    k3Side = nextK3Side;
    k3Out.push({
      combo: 'K3',
      token,
      tf,
      barCloseTs: c.time,
      score: k3Score,
      expansionProb,
      state: k3State,
      side: k3Side,
      stopRef: k3StopRef,
      tpRef: k3TpRef,
      invalidationRef: k3StopRef ?? donchian.mid[i],
      reasons: [
        { component: isSqzNow ? `Sıkışma (${k3SqzRun} bar)` : 'Normal Bant', family: 'Sıkışma', value: Number(sqzTightness.toFixed(2)), contributes: Number(sqzTightness.toFixed(2)) },
        {
          component:
            expansionProb !== undefined && k3BaseRate !== null
              ? `Genişleme olasılığı %${(expansionProb * 100).toFixed(0)} (taban %${(k3BaseRate * 100).toFixed(0)}, n=${k3BucketN[curBucket]})`
              : 'Genişleme olasılığı: yetersiz veri',
          family: 'Ölçülen Genişleme',
          value: expansionProb ?? 0,
          contributes: Number(expansionLift.toFixed(3)),
        },
        { component: `Seans RVOL %${Math.round(sessionRvolPct * 100)}`, family: 'Teyit', value: Number(rvol[i].toFixed(2)), contributes: Number(rvolGate.toFixed(2)) },
        { component: sameBarFailure ? 'Sahte Kırılım / FOMO Koruması' : k3Reason || (icPt?.phase ?? 'Yön'), family: 'Kırılım', value: breakSign, contributes: breakSign },
      ],
      regime,
      character,
      riskGate,
      dataQuality: { stale: false, latencyMs: 0, missing: [] },
    });

    // =========================================================================
    // K5 — NQ YAPI & SEVİYE v3 (Konum Motoru, Bağımsız Kaynak Konfluansı, yapı hafızası)
    // =========================================================================
    const stPt = structureAtlas.series[i];
    const stEv = structEventByBar.get(i);
    if (stEv) {
      const dir =
        stEv.type === 'BOS_UP' || stEv.type === 'CHOCH_UP' || stEv.type === 'SWEEP_LOW'
          ? 1
          : -1;
      k5LastStruct = { dir, idx: i, label: stEv.label, kind: stEv.type, level: stEv.levelPrice };
    }
    const structAge = k5LastStruct ? i - k5LastStruct.idx : 9999;
    const structActive = k5LastStruct !== null && structAge <= k5StructMemory;
    const structDir: 1 | -1 | 0 = structActive && k5LastStruct ? (k5LastStruct.dir as 1 | -1) : 0;

    const levels: StructureLevelCandidate[] = [];
    if (lastSwingHigh !== null && lastSwingLow !== null && lastSwingHigh > lastSwingLow) {
      const span = lastSwingHigh - lastSwingLow;
      // Retracement pocket measured from the swing in the structure direction (both share one source group)
      if (structDir >= 0) {
        levels.push({ sourceGroup: 'FIB', level: lastSwingHigh - span * 0.5, label: 'Fib 0.50' });
        levels.push({ sourceGroup: 'FIB', level: lastSwingHigh - span * 0.618, label: 'Fib 0.618' });
        levels.push({ sourceGroup: 'FIB', level: lastSwingHigh - span * 0.786, label: 'Fib 0.786' });
      }
      if (structDir <= 0) {
        levels.push({ sourceGroup: 'FIB', level: lastSwingLow + span * 0.5, label: 'Fib 0.50' });
        levels.push({ sourceGroup: 'FIB', level: lastSwingLow + span * 0.618, label: 'Fib 0.618' });
        levels.push({ sourceGroup: 'FIB', level: lastSwingLow + span * 0.786, label: 'Fib 0.786' });
      }
    }
    if (stPt?.poc) levels.push({ sourceGroup: 'VOLUME_PROFILE', level: stPt.poc, label: 'VP POC' });
    if (stPt?.vah) levels.push({ sourceGroup: 'VOLUME_PROFILE', level: stPt.vah, label: 'VP VAH' });
    if (stPt?.val) levels.push({ sourceGroup: 'VOLUME_PROFILE', level: stPt.val, label: 'VP VAL' });
    if (stPt?.avwap) levels.push({ sourceGroup: 'AVWAP', level: stPt.avwap, label: 'Swing AVWAP' });
    if (stPt?.activeSupport) levels.push({ sourceGroup: 'SR', level: stPt.activeSupport, label: 'Destek' });
    if (stPt?.activeResistance) levels.push({ sourceGroup: 'SR', level: stPt.activeResistance, label: 'Direnç' });
    for (const z of activeObs) {
      // Only zones that agree with the structure direction (bull OB/FVG for longs, bear for shorts)
      const zDir = z.kind === 'BULL_OB' || z.kind === 'BULL_FVG' ? 1 : -1;
      if (structDir !== 0 && zDir !== structDir) continue;
      levels.push({ sourceGroup: 'OB_FVG', level: (z.top + z.bottom) * 0.5, label: z.kind });
    }
    if (k5LastStruct && structActive && (k5LastStruct.kind.startsWith('BOS') || k5LastStruct.kind.startsWith('CHOCH'))) {
      // Role reversal: the broken level becomes the retest level
      levels.push({ sourceGroup: 'BROKEN_LEVEL', level: k5LastStruct.level, label: 'Kırılan seviye (rol değişimi)' });
    }

    const tolAbs = fibAtrMult * atrVal;
    // Test the zone the bar actually visited (wick into the level counts), measured at the bar's extreme
    const probePrice = structDir > 0 ? c.low : structDir < 0 ? c.high : c.close;
    const confluence = countIndependentConfluenceSources(levels, probePrice, tolAbs);
    const confStrength = clampUnit(confluence.count / 3);

    const fibNear = confluence.matchedSources.includes('FIB') ? structDir * 0.85 : 0;
    const vpNear =
      confluence.matchedSources.includes('VOLUME_PROFILE') || confluence.matchedSources.includes('AVWAP') ? structDir * 0.85 : 0;
    const srNear =
      confluence.matchedSources.includes('SR') || confluence.matchedSources.includes('OB_FVG') || confluence.matchedSources.includes('BROKEN_LEVEL')
        ? structDir * 0.85
        : 0;
    const structFresh = structActive ? structDir * (1 - structAge / (k5StructMemory + 1)) : 0;

    const k5Score = computeFamilyTanhScore(
      {
        yapi: [structFresh, structDir * confStrength],
        fibonacci: [fibNear],
        hacimSeviye: [vpNear],
        destekDirenc: [srNear],
      },
      familyWeightsByCombo.K5
    );

    let nextK5State: ComboState = 'NOTR';
    let nextK5Side: 'AL' | 'SAT' | undefined = structDir > 0 ? 'AL' : structDir < 0 ? 'SAT' : undefined;
    let k5Reason = '';

    if (k5Trade) {
      const t: { side: 'AL' | 'SAT'; entryIdx: number; stop: number; tp: number } = k5Trade;
      const stopHit = t.side === 'AL' ? c.close < t.stop : c.close > t.stop;
      const tpHit = t.side === 'AL' ? c.high >= t.tp : c.low <= t.tp;
      const timeUp = i - t.entryIdx >= k3Horizon * 2;
      if (stopHit || tpHit || timeUp) {
        nextK5State = 'CIKIS';
        nextK5Side = t.side;
        k5Reason = stopHit ? 'Bölge kapanışla kırıldı' : tpHit ? 'Hedef likiditeye ulaşıldı' : 'Zaman bariyeri';
        k5Trade = null;
      } else {
        nextK5State = 'AKTIF';
        nextK5Side = t.side;
      }
    } else if (i >= 60 && structDir !== 0) {
      const zoneBroken =
        structDir > 0
          ? k5LastStruct !== null && c.close < Math.min(k5LastStruct.level, lastSwingLow ?? k5LastStruct.level) - 0.25 * atrVal && k5LastStruct.kind !== 'SWEEP_LOW'
          : k5LastStruct !== null && c.close > Math.max(k5LastStruct.level, lastSwingHigh ?? k5LastStruct.level) + 0.25 * atrVal && k5LastStruct.kind !== 'SWEEP_HIGH';
      if (zoneBroken) {
        nextK5State = 'GECERSIZ';
        nextK5Side = undefined;
        k5Reason = 'Yapı seviyesi kapanışla kırıldı';
        k5LastStruct = null;
      } else if (confluence.count >= 2) {
        const candle = detectReversalCandle(closedCandles, i, atrVal);
        const closeLoc = (c.close - c.low) / Math.max(c.high - c.low, 1e-9);
        const confirm =
          candle.sign === structDir ||
          (structDir > 0 ? c.close > c.open && closeLoc >= 0.6 : c.close < c.open && closeLoc <= 0.4);
        if (confirm && structAge >= 1) {
          nextK5State = 'TETIK';
          k5Reason = `${k5LastStruct?.label ?? 'Yapı'} sonrası ${confluence.count} bağımsız kaynakta onay mumu`;
        } else {
          nextK5State = 'HAZIR';
          k5Reason = `${confluence.count} bağımsız kaynak bölgesinde, onay mumu bekleniyor`;
        }
      }
    }

    let k5StopRef: number | undefined;
    let k5TpRef: number | undefined;
    if (nextK5State === 'TETIK' && nextK5Side) {
      const zoneLevels = levels.filter((l) => Math.abs(l.level - probePrice) <= tolAbs).map((l) => l.level);
      const zoneEdge = nextK5Side === 'AL' ? Math.min(c.low, ...zoneLevels) : Math.max(c.high, ...zoneLevels);
      k5StopRef = nextK5Side === 'AL' ? Math.min(zoneEdge - 0.25 * atrVal, c.close - 0.6 * atrVal) : Math.max(zoneEdge + 0.25 * atrVal, c.close + 0.6 * atrVal);
      const dist = Math.abs(c.close - k5StopRef);
      // Next liquidity pool: the opposite confirmed swing, else 2R
      const liq = nextK5Side === 'AL' ? lastSwingHigh : lastSwingLow;
      const liqOk = liq !== null && (nextK5Side === 'AL' ? liq - c.close >= 1.5 * dist : c.close - liq >= 1.5 * dist);
      k5TpRef = liqOk && liq !== null ? liq : nextK5Side === 'AL' ? c.close + 2 * dist : c.close - 2 * dist;
      k5Trade = { side: nextK5Side, entryIdx: i, stop: k5StopRef, tp: k5TpRef };
    } else if (k5Trade && nextK5State === 'AKTIF') {
      k5StopRef = k5Trade.stop;
      k5TpRef = k5Trade.tp;
    }

    k5State = nextK5State;
    k5Side = nextK5Side;
    k5Out.push({
      combo: 'K5',
      token,
      tf,
      barCloseTs: c.time,
      score: k5Score,
      state: k5State,
      side: k5Side,
      stopRef: k5StopRef,
      tpRef: k5TpRef,
      invalidationRef: k5StopRef,
      reasons: [
        { component: `Bağımsız Konfluans: ${confluence.count} kaynak`, family: 'Konfluans', value: confluence.count, contributes: Number(confStrength.toFixed(2)) },
        { component: structActive && k5LastStruct ? `${k5LastStruct.label} (${structAge} bar önce)` : 'Taze yapı olayı yok', family: 'Yapı', value: structDir, contributes: Number(structFresh.toFixed(2)) },
        { component: confluence.matchedLabels.join(', ') || 'Seviye dışı', family: 'Seviyeler', value: confluence.matchedSources.length, contributes: Number(confStrength.toFixed(2)) },
        { component: k5Reason || '—', family: 'Durum', value: 0, contributes: 0 },
      ],
      regime,
      character,
      riskGate,
      dataQuality: { stale: false, latencyMs: 0, missing: [] },
    });

    // =========================================================================
    // PLAYBOOKS P1, P2, P3 (Shadow/Hypothesis generators on closed bar i)
    // =========================================================================
    const cK1 = k1Out[i];
    const cK2 = k2Out[i];
    const cK3 = k3Out[i];
    const cK4 = k4Eval.outputs[i];
    const cK5 = k5Out[i];

    // P1: Trend Pullback -> K1 (HAZIR/TETIK) + K5 confluence + K4 flow aligns + TREND
    if (
      regime === 'TREND' &&
      (cK1.state === 'HAZIR' || cK1.state === 'TETIK' || cK1.state === 'AKTIF') &&
      (cK5.state === 'HAZIR' || cK5.state === 'TETIK') &&
      cK4.state !== 'GECERSIZ' &&
      cK1.side &&
      cK4.score * (cK1.side === 'AL' ? 1 : -1) > 0.12
    ) {
      playbookSignals.push({
        playbook: 'P1',
        barIndex: i,
        barCloseTs: c.time,
        side: cK1.side,
        regime,
        stopRef: cK1.stopRef ?? (cK1.side === 'AL' ? c.low - atrVal : c.high + atrVal),
        tpRef: cK1.tpRef ?? (cK1.side === 'AL' ? c.close + 2.5 * atrVal : c.close - 2.5 * atrVal),
        reason: `K1 ${cK1.state} + K5 (${confluence.count} kaynak) + K4 akış uyumu`,
      });
    }

    // P2: Sweep-Reversal -> K2 (TETIK) + K5 sweep/CHoCH + K4 div/absorb
    const hasSweepOrChoch =
      stEv?.type === 'SWEEP_LOW' ||
      stEv?.type === 'SWEEP_HIGH' ||
      stEv?.type === 'CHOCH_UP' ||
      stEv?.type === 'CHOCH_DOWN';
    if (
      (regime === 'RANGE' || regime === 'CHOP') &&
      cK2.state === 'TETIK' &&
      cK2.side &&
      (hasSweepOrChoch || cK5.state === 'TETIK') &&
      cK4.state !== 'GECERSIZ' &&
      (cK4.state === 'TETIK' || cK4.score * (cK2.side === 'AL' ? 1 : -1) > 0.08)
    ) {
      playbookSignals.push({
        playbook: 'P2',
        barIndex: i,
        barCloseTs: c.time,
        side: cK2.side,
        regime,
        stopRef: cK2.stopRef ?? (cK2.side === 'AL' ? c.low - atrVal : c.high + atrVal),
        tpRef: cK2.tpRef ?? nw.mid[i],
        reason: `K2 ${cK2.side} + ${stEv?.label ?? 'K5 Bölge'} + K4 teyidi`,
      });
    }

    // P3: Compression Breakout -> K3 (TETIK) + K4 aligned + K1/HTF agrees
    if (
      cK3.state === 'TETIK' &&
      cK3.side &&
      cK4.state !== 'GECERSIZ' &&
      cK4.score * (cK3.side === 'AL' ? 1 : -1) > 0.1 &&
      (cK1.side === cK3.side || htfDir === (cK3.side === 'AL' ? 1 : -1) || htfDir === 0)
    ) {
      playbookSignals.push({
        playbook: 'P3',
        barIndex: i,
        barCloseTs: c.time,
        side: cK3.side,
        regime,
        stopRef: cK3.stopRef ?? donchian.mid[i],
        tpRef: cK3.tpRef ?? (cK3.side === 'AL' ? c.close + 2.5 * atrVal : c.close - 2.5 * atrVal),
        reason: `K3 Sıkışma Kırılımı + K4 akış + K1/HTF uyumu`,
      });
    }
  }

  const latest: Record<ComboId, ComboOutput | null> = {
    K1: k1Out[k1Out.length - 1] ?? null,
    K2: k2Out[k2Out.length - 1] ?? null,
    K3: k3Out[k3Out.length - 1] ?? null,
    K4: k4Eval.outputs[k4Eval.outputs.length - 1] ?? null,
    K5: k5Out[k5Out.length - 1] ?? null,
  };

  let bulls = 0;
  let bears = 0;
  (['K1', 'K2', 'K3', 'K4', 'K5'] as ComboId[]).forEach((cid) => {
    const o = latest[cid];
    if (!o || o.state === 'GECERSIZ' || o.state === 'NOTR') return;
    if (o.score > 0.2) bulls++;
    else if (o.score < -0.2) bears++;
  });
  const disagreementCount = Math.min(bulls, bears);

  return {
    token,
    tf,
    closedCandles,
    regimes,
    k1: k1Out,
    k2: k2Out,
    k3: k3Out,
    k4: k4Eval.outputs,
    k5: k5Out,
    latest,
    playbookSignals,
    disagreementCount,
    hasDirectionalConflict: disagreementCount >= 1,
  };
}
