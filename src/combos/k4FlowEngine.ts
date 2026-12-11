/**
 * K4 — NQ AKIŞ DOĞRULAYICI (Tam Bağımsız Para Akışı & Uyumsuzluk Motoru)
 *
 * MUTLAK KURAL (T9 / K4 Bağımsızlığı):
 * Bu modül HİÇBİR koşulda K1, K2, K3 veya K5 skorlarını/durumlarını
 * girdi olarak ALMAZ ve diğer kombo dosyalarını import ETMEZ.
 * Yalnızca ham OHLCV, gerçek taker-buy CVD, OBV, CMF, MFI, RVOL,
 * SmartFlow Osilatörü, NQ FlowPulse ve onaylı yapı pivotlarını kullanır.
 */

import { Candle, DerivativesData, MarketRegime, Timeframe } from '../types/nexus';
import { ComboOutput, ComboReasonItem, ComboState } from '../calibration/types';
import { rollingPercentileRank } from '../calibration/stats/coreStats';
import {
  SeriesArrays,
  calcATR,
  calcCMF,
  calcCVD,
  calcMFI,
  calcOBV,
  calcRVOL,
  candlesToArrays,
  detectBarAbsorption,
} from '../engine/indicators';
import { computeSmartFlowOscillator } from '../engine/quantumOscillators';
import { computeNqFlowPulse, computeNqPressureRadar } from '../engine/nqSubPanels';
import { NqConfirmedPivotEvent } from '../types/nexus';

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

export interface K4EvaluationSeries {
  outputs: ComboOutput[];
  subScoreA: number[]; // Realized taker/volume flow [-1, +1]
  subScoreB: number[]; // Pressure / absorption / intent [-1, +1]
  hasRealTakerFlow: boolean;
}

export function evaluateK4FlowSeries(params: {
  token: string;
  tf: Timeframe;
  candles: Candle[];
  arr?: SeriesArrays;
  confirmedPivots?: NqConfirmedPivotEvent[];
  regimeSeries?: MarketRegime[];
  derivatives?: DerivativesData | null;
  windowBars?: number;
}): K4EvaluationSeries {
  const {
    token,
    tf,
    candles,
    derivatives = null,
    windowBars = 500,
    confirmedPivots = [],
  } = params;
  const closedCandles = candles.filter((c) => c.isClosed !== false);
  const n = closedCandles.length;
  if (n < 30) {
    return { outputs: [], subScoreA: [], subScoreB: [], hasRealTakerFlow: false };
  }

  const arr = params.arr && params.arr.n === n ? params.arr : candlesToArrays(closedCandles);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const rvol = calcRVOL(arr.volume, 20);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const mfi = calcMFI(arr.high, arr.low, arr.close, arr.volume, 14);
  const obv = calcOBV(arr.close, arr.volume);
  const cvd = calcCVD(arr.volume, arr.takerBuy);
  const smartFlow = computeSmartFlowOscillator(closedCandles, arr);
  const flowPulse = computeNqFlowPulse(closedCandles, arr, atr, derivatives);
  const pressureRadar = computeNqPressureRadar(closedCandles, arr, derivatives);

  const obvSlope = new Float64Array(n);
  const cvdMom = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    obvSlope[i] = i >= 5 ? obv[i] - obv[i - 5] : 0;
    cvdMom[i] = i >= 5 ? cvd.cvd[i] - cvd.cvd[i - 5] : cvd.delta[i];
  }

  // Confirmed pivot index lookup for causal flow divergence
  const highPivotsByConfirmIdx = new Map<number, NqConfirmedPivotEvent>();
  const lowPivotsByConfirmIdx = new Map<number, NqConfirmedPivotEvent>();
  for (const pv of confirmedPivots) {
    if (pv.kind === 'HIGH') highPivotsByConfirmIdx.set(pv.confirmedIndex, pv);
    else lowPivotsByConfirmIdx.set(pv.confirmedIndex, pv);
  }
  const seenHighs: NqConfirmedPivotEvent[] = [];
  const seenLows: NqConfirmedPivotEvent[] = [];

  const outputs: ComboOutput[] = [];
  const subScoreA: number[] = [];
  const subScoreB: number[] = [];

  // v3: confirmed flow divergences stay valid for a few bars (they are stamped on the pivot CONFIRMATION bar)
  const divMemory = 5;
  let lastDivIdx = -1000;
  let lastDivSign: 1 | -1 | 0 = 0;
  let lastDivPivotPrice = 0;
  let prevState: ComboState = 'NOTR';
  let activeSide: 'AL' | 'SAT' | undefined;
  let activeBars = 0;

  for (let i = 0; i < n; i++) {
    const c = closedCandles[i];
    const regime = params.regimeSeries?.[i] ?? 'RANGE';
    const hasRealTaker = Boolean(c.hasRealTakerFlow);
    const missing: string[] = [];
    if (!hasRealTaker) missing.push('takerBuyQuoteVolume');
    if (c.volume <= 0) missing.push('hacim=0');

    const win = Math.min(windowBars, Math.max(40, i + 1));
    const cvdNorm = 2 * rollingPercentileRank(cvdMom, i, win) - 1;
    const obvNorm = 2 * rollingPercentileRank(obvSlope, i, win) - 1;
    const cmfNorm = clampUnit(cmf[i] * 2.4);
    const mfiNorm = clampUnit((mfi[i] - 50) / 35);
    const sfPt = smartFlow.series[i];
    const sfNorm = sfPt ? clampUnit(sfPt.flowLine / 80) : 0;

    // Sub-score A: Realized money/taker flow
    const scoreA = Math.tanh(meanArr([cvdNorm, obvNorm, cmfNorm, mfiNorm, sfNorm]) * 1.35);

    // Sub-score B: Pressure / intent / candle absorption (never depends on K1/K2/K3/K5)
    const fp = flowPulse.series[i];
    const fpNorm = fp ? clampUnit((fp.flowScore ?? 0) / 85) : 0;
    const absorb = detectBarAbsorption(arr.open, arr.high, arr.low, arr.close, rvol, i);
    const absorbNorm = absorb === 'BULL_ABSORB' ? 0.85 : absorb === 'BEAR_ABSORB' ? -0.85 : 0;
    const rvolDir =
      rvol[i] >= 1.25
        ? (arr.close[i] >= arr.open[i] ? 1 : -1) * clampUnit((rvol[i] - 1) / 2)
        : 0;
    // Class C pressure radar is shadow-only on historical bars
    const scoreB = Math.tanh(meanArr([fpNorm, absorbNorm, rvolDir]) * 1.25);

    // Combined K4 score via family mean (no collinear double counting)
    const score = clampUnit(Math.tanh((scoreA + scoreB) * 0.75));
    subScoreA.push(Number(scoreA.toFixed(4)));
    subScoreB.push(Number(scoreB.toFixed(4)));

    // Causal confirmed-pivot price-vs-flow divergence
    let bullFlowDiv = false;
    let bearFlowDiv = false;
    const hp = highPivotsByConfirmIdx.get(i);
    if (hp) {
      if (seenHighs.length > 0) {
        const prevHp = seenHighs[seenHighs.length - 1];
        const a1 = subScoreA[prevHp.pivotIndex] ?? 0;
        const a2 = subScoreA[hp.pivotIndex] ?? 0;
        const b1 = subScoreB[prevHp.pivotIndex] ?? 0;
        const b2 = subScoreB[hp.pivotIndex] ?? 0;
        // Spec: price higher high while BOTH realized flow (A) and pressure (B) weaken => distribution
        if (hp.price > prevHp.price && a2 < a1 - 0.12 && b2 <= b1) bearFlowDiv = true;
      }
      seenHighs.push(hp);
    }
    const lp = lowPivotsByConfirmIdx.get(i);
    if (lp) {
      if (seenLows.length > 0) {
        const prevLp = seenLows[seenLows.length - 1];
        const a1 = subScoreA[prevLp.pivotIndex] ?? 0;
        const a2 = subScoreA[lp.pivotIndex] ?? 0;
        const b1 = subScoreB[prevLp.pivotIndex] ?? 0;
        const b2 = subScoreB[lp.pivotIndex] ?? 0;
        if (lp.price < prevLp.price && a2 > a1 + 0.12 && b2 >= b1) bullFlowDiv = true;
      }
      seenLows.push(lp);
    }

    if (bullFlowDiv && lp) {
      lastDivIdx = i;
      lastDivSign = 1;
      lastDivPivotPrice = lp.price;
    } else if (bearFlowDiv && hp) {
      lastDivIdx = i;
      lastDivSign = -1;
      lastDivPivotPrice = hp.price;
    }
    const divActive = lastDivSign !== 0 && i - lastDivIdx <= divMemory;
    const closeLoc = (arr.close[i] - arr.low[i]) / Math.max(arr.high[i] - arr.low[i], 1e-9);

    const lowVolumeInvalid = c.volume <= 0 || rvol[i] < 0.2;
    const atrVal = Math.max(atr[i] || 0, c.close * 0.002);
    let state: ComboState = 'NOTR';
    let side: 'AL' | 'SAT' | undefined;
    let stopRef: number | undefined;
    let tpRef: number | undefined;
    let invalidationRef: number | undefined;

    if (!flowPulse.hasRealTakerFlow || !hasRealTaker || lowVolumeInvalid) {
      state = 'GECERSIZ';
      activeSide = undefined;
      activeBars = 0;
    } else if (i >= 30) {
      const bullAlign = scoreA > 0.22 && scoreB > 0.15;
      const bearAlign = scoreA < -0.22 && scoreB < -0.15;

      const inTradeAl = (prevState === 'TETIK' || prevState === 'AKTIF') && activeSide === 'AL';
      const inTradeSat = (prevState === 'TETIK' || prevState === 'AKTIF') && activeSide === 'SAT';
      // Trigger: recent confirmed A+B divergence + bar turning that way, or absorption with
      // realized flow AND pressure agreeing and a strong close location.
      const divBullFire = divActive && lastDivSign === 1 && arr.close[i] > arr.open[i] && scoreB > -0.1;
      const divBearFire = divActive && lastDivSign === -1 && arr.close[i] < arr.open[i] && scoreB < 0.1;
      const absBull = absorb === 'BULL_ABSORB' && scoreA > 0.08 && scoreB > 0 && arr.close[i] > arr.open[i] && closeLoc >= 0.6;
      const absBear = absorb === 'BEAR_ABSORB' && scoreA < -0.08 && scoreB < 0 && arr.close[i] < arr.open[i] && closeLoc <= 0.4;
      if (!inTradeAl && (divBullFire || absBull)) {
        state = 'TETIK';
        side = 'AL';
        activeSide = 'AL';
        activeBars = 1;
        if (divBullFire) lastDivSign = 0;
      } else if (!inTradeSat && (divBearFire || absBear)) {
        state = 'TETIK';
        side = 'SAT';
        activeSide = 'SAT';
        activeBars = 1;
        if (divBearFire) lastDivSign = 0;
      } else if (
        (prevState === 'TETIK' || prevState === 'AKTIF') &&
        activeSide === 'AL' &&
        score > 0.1 &&
        activeBars < 8
      ) {
        state = 'AKTIF';
        side = 'AL';
        activeBars++;
      } else if (
        (prevState === 'TETIK' || prevState === 'AKTIF') &&
        activeSide === 'SAT' &&
        score < -0.1 &&
        activeBars < 8
      ) {
        state = 'AKTIF';
        side = 'SAT';
        activeBars++;
      } else if (bullAlign || bearAlign) {
        state = 'HAZIR';
        side = bullAlign ? 'AL' : 'SAT';
        activeBars = 0;
      } else if (prevState === 'AKTIF') {
        state = 'CIKIS';
        side = activeSide;
        activeSide = undefined;
        activeBars = 0;
      } else {
        state = 'NOTR';
        activeSide = undefined;
        activeBars = 0;
      }
    }

    const divTrigger = state === 'TETIK' && lastDivSign === 0 && i - lastDivIdx <= divMemory;
    if (divTrigger && side && lastDivPivotPrice > 0 && Math.abs(lastDivPivotPrice - c.close) <= 3 * atrVal) {
      // Divergence trigger: invalidation is beyond the divergence pivot
      stopRef = side === 'AL' ? Math.min(lastDivPivotPrice, c.low) - 0.25 * atrVal : Math.max(lastDivPivotPrice, c.high) + 0.25 * atrVal;
      const dist = Math.abs(c.close - stopRef);
      tpRef = side === 'AL' ? c.close + 2 * dist : c.close - 2 * dist;
      invalidationRef = stopRef;
    } else if (side === 'AL') {
      stopRef = c.low - 1.0 * atrVal;
      tpRef = c.close + 2.0 * atrVal;
      invalidationRef = stopRef;
    } else if (side === 'SAT') {
      stopRef = c.high + 1.0 * atrVal;
      tpRef = c.close - 2.0 * atrVal;
      invalidationRef = stopRef;
    }

    const reasons: ComboReasonItem[] = [
      { component: 'Taker CVD (A)', family: 'Gerçekleşmiş Akış', value: Number(cvdNorm.toFixed(3)), contributes: Number((scoreA * 0.5).toFixed(3)) },
      { component: 'CMF / MFI / OBV (A)', family: 'Gerçekleşmiş Akış', value: Number(cmfNorm.toFixed(3)), contributes: Number((scoreA * 0.5).toFixed(3)) },
      { component: 'NQ-FlowPulse & Emilim (B)', family: 'Baskı/Niyet', value: Number(fpNorm.toFixed(3)), contributes: Number((scoreB).toFixed(3)) },
    ];
    if (pressureRadar.completenessPct === 0) {
      missing.push('Canlı L2/OI geçmişte Gölge');
    }

    outputs.push({
      combo: 'K4',
      token,
      tf,
      barCloseTs: c.time,
      score: Number(score.toFixed(4)),
      state,
      side,
      stopRef,
      tpRef,
      invalidationRef,
      reasons,
      regime,
      dataQuality: {
        stale: false,
        latencyMs: 0,
        missing,
      },
    });
    prevState = state;
  }

  return {
    outputs,
    subScoreA,
    subScoreB,
    hasRealTakerFlow: flowPulse.hasRealTakerFlow,
  };
}
