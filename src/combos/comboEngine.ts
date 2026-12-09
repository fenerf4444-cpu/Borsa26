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
import { classifyCausalRegimeSeries } from '../calibration/regime/marketCharacter';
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
  detectCandlePatterns,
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
      while (htfPtr + 1 < htfClosed.length && htfClosed[htfPtr + 1].time <= c.time) {
        htfPtr++;
      }
      if (htfClosed[htfPtr] && htfClosed[htfPtr].time <= c.time) {
        htfDir = htfSt.direction[htfPtr] >= 0 ? 1 : -1;
      }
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
    // K1 — NQ TREND OMURGASI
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
    const k1YönSign =
      Math.sign(stDir + haDir + Math.sign(vecDirScore) + Math.sign(emaStackDir)) || 1;
    const k1YonAgree = [
      stDir === k1YönSign,
      haDir === k1YönSign,
      vecDirScore * k1YönSign > 0.15,
      emaStackDir * k1YönSign > 0,
    ].filter(Boolean).length;

    const diSign = adxRes.diPlus[i] >= adxRes.diMinus[i] ? 1 : -1;
    const k1StrengthSigned = diSign * (2 * adxPct - 1);
    const utPt = utFusionX.series[i];
    const hullDir = hull.mhull[i] >= hull.shull[i] ? 1 : -1;
    const pullbackBonus =
      vecPt?.inPullbackZone || Math.abs(c.close - ema21[i]) <= 0.6 * atrVal
        ? k1YönSign * 0.85
        : 0;

    const k1Score = computeFamilyTanhScore(
      {
        yon: [stDir, haDir, vecDirScore, emaStackDir],
        guc: [k1StrengthSigned, diSign * Math.max(0, erNorm), diSign * (1 - 2 * chopPct)],
        geriCekilme: [
          pullbackBonus,
          utPt ? utPt.fastDir : stDir,
          hullDir,
        ],
      },
      familyWeightsByCombo.K1
    );

    const k1HtfConflict =
      (k1YönSign === 1 && htfDir === -1 && Math.abs(k1Score) < 0.72) ||
      (k1YönSign === -1 && htfDir === 1 && Math.abs(k1Score) < 0.72);
    const adxFalling = i >= 3 && adxRes.adx[i] < adxRes.adx[i - 3];
    const k1InvalidByChop = chopPct > 0.7;
    const k1InvalidByDecay = vecPt?.phase === 'ZAYIFLAMA' && adxFalling;
    const k1InvalidByStop =
      (utPt &&
        ((k1YönSign === 1 && c.close < utPt.chandelierLong) ||
          (k1YönSign === -1 && c.close > utPt.chandelierShort))) ||
      (k1YönSign === 1 && c.close < st.line[i] && stDir === -1 && k1State === 'AKTIF');

    let nextK1State: ComboState = 'NOTR';
    let nextK1Side: 'AL' | 'SAT' | undefined = k1YönSign > 0 ? 'AL' : 'SAT';
    if (k1InvalidByChop || k1InvalidByDecay || k1HtfConflict || k1InvalidByStop) {
      nextK1State = 'GECERSIZ';
      nextK1Side = undefined;
    } else if (i >= 35) {
      const k1RegimeOk = regime === 'TREND' || regime === 'EXPANSION';
      const hazirOk =
        k1RegimeOk &&
        k1YonAgree >= 3 &&
        adxPct >= 0.5 &&
        chopPct <= 0.4 &&
        (vecPt?.phase === 'BAŞLANGIÇ' || vecPt?.phase === 'OLGUN');
      const pullbackTriggerBull =
        k1YönSign === 1 &&
        (vecPt?.inPullbackZone || arr.low[i] <= ema21[i] + 0.25 * atrVal) &&
        c.close > c.open &&
        c.close > ema21[i] &&
        utPt?.fastDir === 1;
      const pullbackTriggerBear =
        k1YönSign === -1 &&
        (vecPt?.inPullbackZone || arr.high[i] >= ema21[i] - 0.25 * atrVal) &&
        c.close < c.open &&
        c.close < ema21[i] &&
        utPt?.fastDir === -1;
      const trendStartFlip =
        i > 0 && st.direction[i] !== st.direction[i - 1] && !adxFalling && k1RegimeOk;

      if (k1RegimeOk && (pullbackTriggerBull || pullbackTriggerBear || trendStartFlip)) {
        nextK1State = 'TETIK';
        nextK1Side = stDir > 0 ? 'AL' : 'SAT';
      } else if (
        (k1State === 'TETIK' || k1State === 'AKTIF') &&
        k1Side === nextK1Side &&
        k1YonAgree >= 3 &&
        Math.abs(k1Score) >= 0.3
      ) {
        nextK1State = 'AKTIF';
      } else if (hazirOk) {
        nextK1State = 'HAZIR';
      } else if (k1State === 'AKTIF') {
        nextK1State = 'CIKIS';
      }
    }
    k1State = nextK1State;
    k1Side = nextK1Side;
    k1Out.push({
      combo: 'K1',
      token,
      tf,
      barCloseTs: c.time,
      score: k1Score,
      state: k1State,
      side: k1Side,
      stopRef:
        k1Side === 'AL'
          ? Math.min(utPt?.chandelierLong ?? st.line[i], c.close - 1.5 * atrVal)
          : k1Side === 'SAT'
          ? Math.max(utPt?.chandelierShort ?? st.line[i], c.close + 1.5 * atrVal)
          : undefined,
      tpRef:
        k1Side === 'AL'
          ? c.close + 2.5 * atrVal
          : k1Side === 'SAT'
          ? c.close - 2.5 * atrVal
          : undefined,
      invalidationRef: st.line[i],
      reasons: [
        { component: 'Supertrend+HA+Vektör', family: 'Yön', value: Number(k1YonAgree), contributes: Number((k1YonAgree / 4).toFixed(2)) },
        { component: `ADX %${Math.round(adxPct * 100)} / Chop %${Math.round(chopPct * 100)}`, family: 'Güç', value: Number(adxRes.adx[i].toFixed(1)), contributes: Number(k1StrengthSigned.toFixed(2)) },
        { component: vecPt?.inPullbackZone ? 'Geri Çekilme Bölgesinde' : 'Trend İçi', family: 'Zamanlama', value: Number(pullbackBonus.toFixed(2)), contributes: Number(pullbackBonus.toFixed(2)) },
      ],
      regime,
      dataQuality: { stale: false, latencyMs: 0, missing: [] },
    });

    // =========================================================================
    // K2 — NQ DÖNÜŞ KONFLUANSI (Band-Walk Vetolu + Repaint Korumalı)
    // =========================================================================
    const kPt = kernelFusion.series[i];
    const zStretch = kPt?.z ?? 0;
    const nwDist = nw.upper[i] > nw.lower[i]
      ? (c.close - nw.mid[i]) / Math.max(0.5 * (nw.upper[i] - nw.lower[i]), 1e-9)
      : 0;
    const bbDist = bb.upper[i] > bb.lower[i]
      ? (c.close - bb.mid[i]) / Math.max(0.5 * (bb.upper[i] - bb.lower[i]), 1e-9)
      : 0;
    // Reversal location sign: extended above band (+z) -> negative (SAT bias); below band (-z) -> positive (AL bias)
    const locNw = clampUnit(-nwDist * 0.75);
    const locKernel = clampUnit(-zStretch / 2.6);
    const locBb = clampUnit(-bbDist * 0.75);

    const tdiPt = tdiPro.series[i];
    const tdiRev = tdiPt
      ? clampUnit((50 - tdiPt.rsiPl) / 25 + (tdiPt.rsiPl > tdiPt.tsl && tdiPt.rsiPl < 42 ? 0.35 : tdiPt.rsiPl < tdiPt.tsl && tdiPt.rsiPl > 58 ? -0.35 : 0))
      : 0;
    const bubPt = bub3.series[i];
    const bubRev = bubPt ? clampUnit(-(bubPt.value ?? 0) / 70) : 0;
    const wtRev = clampUnit(-wt.wt1[i] / 58);
    const stochRev = clampUnit((50 - stochRsi.k[i]) / 38);
    const compRevPt = compRev.series[i];
    const compRevScore = compRevPt ? clampUnit(-compRevPt.composite / 75) : 0;

    // Confirmed-pivot divergence + VixFix/absorption + closed candle pattern
    const divKind = divEventByBar.get(i);
    const divBull = divKind === 'REG_BULL' || divKind === 'HID_BULL' || divKind === 'CVD_BULL';
    const divBear = divKind === 'REG_BEAR' || divKind === 'HID_BEAR' || divKind === 'CVD_BEAR';
    const divScore = divBull ? 0.9 : divBear ? -0.9 : 0;

    const absTag = detectBarAbsorption(arr.open, arr.high, arr.low, arr.close, rvol, i);
    const vixBottom = rollingPercentileRank(vixFix, i, win) >= 0.85 ? 0.75 : 0;
    const emilimScore =
      absTag === 'BULL_ABSORB' ? 0.85 : absTag === 'BEAR_ABSORB' ? -0.85 : vixBottom;

    // Closed candle pattern only for final closed bar check or single-bar pin/engulfing
    const barRange = Math.max(c.high - c.low, 1e-9);
    const lowerWickRatio = (Math.min(c.open, c.close) - c.low) / barRange;
    const upperWickRatio = (c.high - Math.max(c.open, c.close)) / barRange;
    const bullEngulf = i > 0 && closedCandles[i - 1].close < closedCandles[i - 1].open && c.close > c.open && c.close >= closedCandles[i - 1].open && c.open <= closedCandles[i - 1].close;
    const bearEngulf = i > 0 && closedCandles[i - 1].close > closedCandles[i - 1].open && c.close < c.open && c.close <= closedCandles[i - 1].open && c.open >= closedCandles[i - 1].close;
    const bullPin = lowerWickRatio >= 0.55 && (c.close - c.low) / barRange >= 0.6;
    const bearPin = upperWickRatio >= 0.55 && (c.high - c.close) / barRange >= 0.6;
    let candleScore = bullPin || bullEngulf ? 0.85 : bearPin || bearEngulf ? -0.85 : 0;
    if (i === n - 1) {
      const pat = detectCandlePatterns(closedCandles, tf);
      if (pat?.bias === 'AL') candleScore = Math.max(candleScore, 0.85);
      else if (pat?.bias === 'SAT') candleScore = Math.min(candleScore, -0.85);
    }

    const k2Score = computeFamilyTanhScore(
      {
        konum: [locNw, locKernel, locBb],
        momentumTukenme: [tdiRev, bubRev, wtRev, stochRev, compRevScore],
        uyumsuzluk: [divScore],
        emilim: [emilimScore],
        mumTeyidi: [candleScore],
      },
      familyWeightsByCombo.K2
    );

    // Critical T7 Band-Walk & Expansion Veto:
    // If ADX high/rising and consecutive bars close outside BB or Kernel 90% in trend direction -> NO counter-trend fade!
    const adxRisingNow = i >= 2 && adxRes.adx[i] >= 24 && adxRes.adx[i] >= adxRes.adx[i - 2];
    const walkingUpper =
      i >= 1 &&
      ((c.close > bb.upper[i] && closedCandles[i - 1].close > bb.upper[i - 1]) ||
        (kPt && kernelFusion.series[i - 1] && c.close > kPt.upper90 && closedCandles[i - 1].close > kernelFusion.series[i - 1].upper90));
    const walkingLower =
      i >= 1 &&
      ((c.close < bb.lower[i] && closedCandles[i - 1].close < bb.lower[i - 1]) ||
        (kPt && kernelFusion.series[i - 1] && c.close < kPt.lower90 && closedCandles[i - 1].close < kernelFusion.series[i - 1].lower90));
    const bandWalkVeto = regime === 'EXPANSION' || (adxRisingNow && (walkingUpper || walkingLower));

    let nextK2State: ComboState = 'NOTR';
    let nextK2Side: 'AL' | 'SAT' | undefined = k2Score > 0 ? 'AL' : k2Score < 0 ? 'SAT' : undefined;
    if (bandWalkVeto) {
      nextK2State = 'GECERSIZ';
      nextK2Side = undefined;
    } else if (i >= 35) {
      const k2RegimeOk = regime === 'RANGE' || regime === 'CHOP' || Math.abs(zStretch) >= 2.2;
      const momExhaustBull = [tdiRev > 0.35, bubRev > 0.35, wtRev > 0.35, stochRev > 0.35, compRevScore > 0.35].filter(Boolean).length >= 2;
      const momExhaustBear = [tdiRev < -0.35, bubRev < -0.35, wtRev < -0.35, stochRev < -0.35, compRevScore < -0.35].filter(Boolean).length >= 2;

      const reenteredBull =
        i > 0 &&
        ((closedCandles[i - 1].close < nw.lower[i - 1] && c.close >= nw.lower[i]) ||
          (kPt?.reentry === 'BULL') ||
          (closedCandles[i - 1].close < bb.lower[i - 1] && c.close >= bb.lower[i]));
      const reenteredBear =
        i > 0 &&
        ((closedCandles[i - 1].close > nw.upper[i - 1] && c.close <= nw.upper[i]) ||
          (kPt?.reentry === 'BEAR') ||
          (closedCandles[i - 1].close > bb.upper[i - 1] && c.close <= bb.upper[i]));

      const bullTetik =
        k2RegimeOk &&
        reenteredBull &&
        (candleScore > 0 || (tdiPt ? tdiPt.rsiPl > tdiPt.tsl : false)) &&
        (divBull || absTag === 'BULL_ABSORB' || vixBottom > 0);
      const bearTetik =
        k2RegimeOk &&
        reenteredBear &&
        (candleScore < 0 || (tdiPt ? tdiPt.rsiPl < tdiPt.tsl : false)) &&
        (divBear || absTag === 'BEAR_ABSORB');

      const extremeBullLoc = zStretch <= -1.65 || c.close <= nw.lower[i] || c.close <= bb.lower[i];
      const extremeBearLoc = zStretch >= 1.65 || c.close >= nw.upper[i] || c.close >= bb.upper[i];

      if (bullTetik) {
        nextK2State = 'TETIK';
        nextK2Side = 'AL';
      } else if (bearTetik) {
        nextK2State = 'TETIK';
        nextK2Side = 'SAT';
      } else if (
        (k2State === 'TETIK' || k2State === 'AKTIF') &&
        ((k2Side === 'AL' && c.close < nw.mid[i]) || (k2Side === 'SAT' && c.close > nw.mid[i]))
      ) {
        nextK2State = 'AKTIF';
        nextK2Side = k2Side;
      } else if (k2RegimeOk && ((extremeBullLoc && momExhaustBull) || (extremeBearLoc && momExhaustBear))) {
        nextK2State = 'HAZIR';
        nextK2Side = extremeBullLoc ? 'AL' : 'SAT';
      } else if (k2State === 'AKTIF') {
        nextK2State = 'CIKIS';
        nextK2Side = k2Side;
      }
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
      stopRef:
        k2Side === 'AL' ? c.low - 0.8 * atrVal : k2Side === 'SAT' ? c.high + 0.8 * atrVal : undefined,
      tpRef: nw.mid[i],
      invalidationRef:
        k2Side === 'AL' ? c.low - 0.8 * atrVal : k2Side === 'SAT' ? c.high + 0.8 * atrVal : undefined,
      reasons: [
        { component: `Kernel Z=${zStretch.toFixed(2)} / NW`, family: 'Konum', value: Number(locKernel.toFixed(2)), contributes: Number(locKernel.toFixed(2)) },
        { component: `TDI/BUB3/WT Tükenme`, family: 'Momentum', value: Number(tdiRev.toFixed(2)), contributes: Number(meanArr([tdiRev, bubRev, wtRev]).toFixed(2)) },
        { component: bandWalkVeto ? 'Band-Walk Vetosu (Trend Genişlemesi)' : divKind ?? 'Mum/Emilim', family: 'Veto/Teyit', value: Number(candleScore.toFixed(2)), contributes: Number(emilimScore.toFixed(2)) },
      ],
      regime,
      dataQuality: { stale: false, latencyMs: 0, missing: [] },
    });

    // =========================================================================
    // K3 — NQ SIKIŞMA PATLAMASI (T8 Sahte Kırılım Korumalı)
    // =========================================================================
    const ccPt = compressionCorridor.series[i];
    const icPt = impulseCompression.series[i];
    const isSqzNow = sqz.squeezeOn[i] || Boolean(ccPt?.isSqueeze);
    const hadLongSqz =
      (ccPt && ccPt.squeezeBars >= squeezeMinBars) ||
      (i >= squeezeMinBars &&
        sqz.squeezeOn.slice(Math.max(0, i - squeezeMinBars), i).every(Boolean));
    const sqzTightness = clampUnit(
      ((1 - 2 * bbWidthPctRank) + (1 - 2 * atrPctRank) + (1 - 2 * parkPctRank)) / 3
    );

    const sqzMomDir = sqz.momentum[i] > 0 && sqzMomSlope[i] >= 0 ? 1 : sqz.momentum[i] < 0 && sqzMomSlope[i] <= 0 ? -1 : 0;
    const macdSlopeDir = macdHistSlope[i] > 0 ? 1 : macdHistSlope[i] < 0 ? -1 : 0;
    const ichiPt = ichimokuFusion.series[i];
    const ichiDir = ichiPt?.cloudPos === 'BULUT ÜSTÜ' ? 1 : ichiPt?.cloudPos === 'BULUT ALTI' ? -1 : 0;

    // Prior bar Donchian breakout bounds (causal)
    const priorDonchHi = i > 0 ? donchian.upper[i - 1] : donchian.upper[i];
    const priorDonchLo = i > 0 ? donchian.lower[i - 1] : donchian.lower[i];
    const breakUp = c.close > priorDonchHi || c.close > kc.upper[i];
    const breakDown = c.close < priorDonchLo || c.close < kc.lower[i];
    const breakSign = breakUp ? 1 : breakDown ? -1 : 0;

    // Same-bar failed breakout or chasing FOMO bar > 2.2 * ATR
    const intrabarPopUpFailed = c.high > priorDonchHi && c.close <= priorDonchHi - 0.05 * atrVal;
    const intrabarPopDownFailed = c.low < priorDonchLo && c.close >= priorDonchLo + 0.05 * atrVal;
    const chasingTooFar =
      (breakUp && (c.close - priorDonchHi > 2.2 * atrVal || c.high - c.low > 2.6 * atrVal)) ||
      (breakDown && (priorDonchLo - c.close > 2.2 * atrVal || c.high - c.low > 2.6 * atrVal));
    const sameBarFailure =
      intrabarPopUpFailed ||
      intrabarPopDownFailed ||
      ccPt?.state === 'FAILED_BREAKOUT_UP' ||
      ccPt?.state === 'FAILED_BREAKOUT_DOWN' ||
      chasingTooFar;

    const rvolGate = sessionRvolPct >= 0.75 ? 1 : sessionRvolPct >= 0.55 ? 0.5 : 0;
    const cvdDir = cvd5[i] > 0 ? 1 : cvd5[i] < 0 ? -1 : 0;

    // Directional score: during squeeze release or breakout uses directional confirmation;
    // while inside squeeze, direction score blends sqzMomDir & ichimoku biased gently
    const dirLead = meanArr([sqzMomDir, macdSlopeDir, ichiDir]) || (breakSign !== 0 ? breakSign : 0);
    const k3Score = computeFamilyTanhScore(
      {
        sikisma: [dirLead * Math.max(0, sqzTightness)],
        yon: [sqzMomDir, macdSlopeDir, ichiDir],
        kirilim: [breakSign],
        teyit: [rvolGate * (breakSign !== 0 ? breakSign : dirLead), cvdDir],
      },
      familyWeightsByCombo.K3
    );

    let nextK3State: ComboState = 'NOTR';
    let nextK3Side: 'AL' | 'SAT' | undefined = breakSign > 0 ? 'AL' : breakSign < 0 ? 'SAT' : undefined;
    if (sameBarFailure) {
      nextK3State = 'GECERSIZ';
      nextK3Side = undefined;
    } else if (i >= 35) {
      const releaseUp =
        hadLongSqz &&
        breakUp &&
        sessionRvolPct >= 0.65 &&
        cvdDir >= 0 &&
        sqzMomDir >= 0;
      const releaseDown =
        hadLongSqz &&
        breakDown &&
        sessionRvolPct >= 0.65 &&
        cvdDir <= 0 &&
        sqzMomDir <= 0;
      const htfVolOk = !(breakUp && htfDir === -1 && sessionRvolPct < 0.75) && !(breakDown && htfDir === 1 && sessionRvolPct < 0.75);

      if (!htfVolOk && (releaseUp || releaseDown)) {
        nextK3State = 'GECERSIZ';
        nextK3Side = undefined;
      } else if (releaseUp) {
        nextK3State = 'TETIK';
        nextK3Side = 'AL';
      } else if (releaseDown) {
        nextK3State = 'TETIK';
        nextK3Side = 'SAT';
      } else if ((k3State === 'TETIK' || k3State === 'AKTIF') && ((k3Side === 'AL' && c.close > donchian.mid[i]) || (k3Side === 'SAT' && c.close < donchian.mid[i]))) {
        nextK3State = 'AKTIF';
        nextK3Side = k3Side;
      } else if (isSqzNow && ((ccPt?.squeezeBars ?? 0) >= squeezeMinBars || sqzTightness > 0.35)) {
        nextK3State = 'HAZIR';
        nextK3Side = sqzMomDir > 0 ? 'AL' : sqzMomDir < 0 ? 'SAT' : undefined;
      } else if (k3State === 'AKTIF') {
        nextK3State = 'CIKIS';
      }
    }
    k3State = nextK3State;
    k3Side = nextK3Side;
    k3Out.push({
      combo: 'K3',
      token,
      tf,
      barCloseTs: c.time,
      score: k3Score,
      state: k3State,
      side: k3Side,
      stopRef:
        k3Side === 'AL' ? donchian.mid[i] : k3Side === 'SAT' ? donchian.mid[i] : undefined,
      tpRef:
        k3Side === 'AL'
          ? c.close + 2.5 * atrVal
          : k3Side === 'SAT'
          ? c.close - 2.5 * atrVal
          : undefined,
      invalidationRef: donchian.mid[i],
      reasons: [
        { component: isSqzNow ? `Sıkışma (${ccPt?.squeezeBars ?? 0} bar)` : 'Normal Bant', family: 'Sıkışma', value: Number(sqzTightness.toFixed(2)), contributes: Number(sqzTightness.toFixed(2)) },
        { component: `Seans RVOL %${Math.round(sessionRvolPct * 100)}`, family: 'Teyit', value: Number(rvol[i].toFixed(2)), contributes: Number(rvolGate.toFixed(2)) },
        { component: sameBarFailure ? 'Sahte Kırılım / FOMO Koruması' : icPt?.phase ?? 'Yön', family: 'Kırılım', value: breakSign, contributes: breakSign },
      ],
      regime,
      dataQuality: { stale: false, latencyMs: 0, missing: [] },
    });

    // =========================================================================
    // K5 — NQ YAPI & KURUMSAL SEVİYE (Konum Motoru, Bağımsız Kaynak Konfluansı)
    // =========================================================================
    const stPt = structureAtlas.series[i];
    const stEv = structEventByBar.get(i);
    const levels: StructureLevelCandidate[] = [];

    // 1. Fib levels from SAME confirmed swing share sourceGroup = 'FIB' (counted ONCE per zone!)
    if (lastSwingHigh !== null && lastSwingLow !== null && lastSwingHigh > lastSwingLow) {
      const span = lastSwingHigh - lastSwingLow;
      levels.push({ sourceGroup: 'FIB', level: lastSwingLow + span * 0.5, label: 'Fib 0.50' });
      levels.push({ sourceGroup: 'FIB', level: lastSwingLow + span * 0.618, label: 'Fib 0.618' });
      levels.push({ sourceGroup: 'FIB', level: lastSwingLow + span * 0.786, label: 'Fib 0.786' });
    }
    // 2. Causal Volume Profile POC/VAH/VAL -> sourceGroup = 'VOLUME_PROFILE'
    if (stPt?.poc) levels.push({ sourceGroup: 'VOLUME_PROFILE', level: stPt.poc, label: 'VP POC' });
    if (stPt?.vah) levels.push({ sourceGroup: 'VOLUME_PROFILE', level: stPt.vah, label: 'VP VAH' });
    if (stPt?.val) levels.push({ sourceGroup: 'VOLUME_PROFILE', level: stPt.val, label: 'VP VAL' });
    // 3. Causal Swing AVWAP -> sourceGroup = 'AVWAP'
    if (stPt?.avwap) levels.push({ sourceGroup: 'AVWAP', level: stPt.avwap, label: 'Swing AVWAP' });
    // 4. Confirmed S/R -> sourceGroup = 'SR'
    if (stPt?.activeSupport) levels.push({ sourceGroup: 'SR', level: stPt.activeSupport, label: 'Destek' });
    if (stPt?.activeResistance) levels.push({ sourceGroup: 'SR', level: stPt.activeResistance, label: 'Direnç' });
    // 5. Confirmed OB / FVG -> sourceGroup = 'OB_FVG'
    for (const z of activeObs) {
      levels.push({ sourceGroup: 'OB_FVG', level: (z.top + z.bottom) * 0.5, label: z.kind });
    }

    const confluence = countIndependentConfluenceSources(levels, c.close, fibAtrMult * atrVal);
    const bullStructBias =
      stEv?.type === 'BOS_UP' || stEv?.type === 'CHOCH_UP' || stEv?.type === 'SWEEP_LOW'
        ? 1
        : stEv?.type === 'BOS_DOWN' || stEv?.type === 'CHOCH_DOWN' || stEv?.type === 'SWEEP_HIGH'
        ? -1
        : stPt?.activeSupport && Math.abs(c.close - stPt.activeSupport) <= fibAtrMult * atrVal
        ? 0.6
        : stPt?.activeResistance && Math.abs(c.close - stPt.activeResistance) <= fibAtrMult * atrVal
        ? -0.6
        : 0;

    const confStrength = clampUnit(confluence.count / 3);
    const dirHint =
      bullStructBias !== 0
        ? Math.sign(bullStructBias)
        : stPt?.avwap && c.close >= stPt.avwap
        ? 1
        : -1;
    const fibNear = confluence.matchedSources.includes('FIB') ? dirHint * 0.85 : 0;
    const vpNear =
      confluence.matchedSources.includes('VOLUME_PROFILE') || confluence.matchedSources.includes('AVWAP')
        ? dirHint * 0.85
        : 0;
    const srNear =
      confluence.matchedSources.includes('SR') || confluence.matchedSources.includes('OB_FVG')
        ? dirHint * 0.85
        : 0;

    const k5Score = computeFamilyTanhScore(
      {
        yapi: [bullStructBias, dirHint * confStrength],
        fibonacci: [fibNear],
        hacimSeviye: [vpNear],
        destekDirenc: [srNear],
      },
      familyWeightsByCombo.K5
    );

    let nextK5State: ComboState = 'NOTR';
    let nextK5Side: 'AL' | 'SAT' | undefined = dirHint > 0 ? 'AL' : 'SAT';
    const brokenSupport =
      k5Side === 'AL' && stPt?.activeSupport && c.close < stPt.activeSupport - 0.5 * atrVal;
    const brokenRes =
      k5Side === 'SAT' && stPt?.activeResistance && c.close > stPt.activeResistance + 0.5 * atrVal;

    if (brokenSupport || brokenRes) {
      nextK5State = 'GECERSIZ';
      nextK5Side = undefined;
    } else if (i >= 35) {
      const bullCandleConfirm = c.close > c.open && (c.close - c.low) / Math.max(c.high - c.low, 1e-9) >= 0.55;
      const bearCandleConfirm = c.close < c.open && (c.high - c.close) / Math.max(c.high - c.low, 1e-9) >= 0.55;

      if (confluence.count >= 2 && bullCandleConfirm && dirHint > 0) {
        nextK5State = 'TETIK';
        nextK5Side = 'AL';
      } else if (confluence.count >= 2 && bearCandleConfirm && dirHint < 0) {
        nextK5State = 'TETIK';
        nextK5Side = 'SAT';
      } else if (confluence.count >= 2) {
        nextK5State = 'HAZIR';
      } else if (k5State === 'TETIK') {
        nextK5State = 'AKTIF';
        nextK5Side = k5Side;
      } else if (k5State === 'AKTIF') {
        nextK5State = 'CIKIS';
      }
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
      stopRef:
        k5Side === 'AL'
          ? (stPt?.activeSupport ?? c.close - 1.2 * atrVal) - 0.4 * atrVal
          : k5Side === 'SAT'
          ? (stPt?.activeResistance ?? c.close + 1.2 * atrVal) + 0.4 * atrVal
          : undefined,
      tpRef:
        k5Side === 'AL'
          ? stPt?.vah ?? c.close + 2.2 * atrVal
          : k5Side === 'SAT'
          ? stPt?.val ?? c.close - 2.2 * atrVal
          : undefined,
      invalidationRef: k5Side === 'AL' ? stPt?.activeSupport ?? undefined : stPt?.activeResistance ?? undefined,
      reasons: [
        { component: `Bağımsız Konfluans: ${confluence.count} kaynak`, family: 'Konfluans', value: confluence.count, contributes: Number(confStrength.toFixed(2)) },
        { component: stEv?.label ?? 'Seviye Yakınlığı', family: 'Yapı', value: bullStructBias, contributes: bullStructBias },
        { component: confluence.matchedLabels.join(', ') || 'Seviye dışı', family: 'Seviyeler', value: confluence.matchedSources.length, contributes: Number(confStrength.toFixed(2)) },
      ],
      regime,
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
