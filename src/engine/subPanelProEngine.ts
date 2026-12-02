import { Candle, SignalAssessment, SubPanelType } from '../types/nexus';
import {
  SeriesArrays,
  calcADX,
  calcBollinger,
  calcCMF,
  calcCVD,
  calcChoppiness,
  calcEMA,
  calcMACD,
  calcMFI,
  calcRSI,
  calcRVOL,
  calcSMA,
  calcSqueezeMomentum,
  calcStochRSI,
  calcWaveTrend,
  candlesToArrays,
} from './indicators';

export interface SubPanelComboMarker {
  time: number;
  position: 'belowBar' | 'aboveBar' | 'inBar';
  color: string;
  shape: 'arrowUp' | 'arrowDown' | 'circle';
  text: string;
  action: 'AL' | 'SAT' | 'DİP AL' | 'TEPE SAT' | 'SIKIŞMA' | 'PATLAMA AL' | 'KIRILIM SAT';
  strengthPct: number;
  barIndex: number;
}

export interface ClassicComboResult {
  markers: SubPanelComboMarker[];
  rsiBbUpper?: Float64Array;
  rsiBbMid?: Float64Array;
  rsiBbLower?: Float64Array;
  latestAction: string;
  latestTone: 'BULL' | 'BEAR' | 'WARN' | 'NEUTRAL';
  latestStrengthPct: number;
  latestDetail: string;
  barsAgo: number | null;
}

export interface SubPanelLiveVerdict {
  verdict: string;
  tone: 'BULL' | 'BEAR' | 'WARN' | 'NEUTRAL';
  strengthPct: number;
  detail: string;
  lastSignalText: string | null;
}

export interface ClassicComboSuite {
  RSI: ClassicComboResult;
  STOCHRSI: ClassicComboResult;
  MACD: ClassicComboResult;
  OBV_CVD: ClassicComboResult;
  WAVETREND: ClassicComboResult;
  SQUEEZE: ClassicComboResult;
  VOLUME: ClassicComboResult;
  MARKET_REGIME: ClassicComboResult;
  NQ_PRESSURE_RADAR: ClassicComboResult;
}

const clampPct = (v: number): number => Math.max(52, Math.min(97, Math.round(v)));

/**
 * Computes multi-indicator combination signals + % confidence for classic, regime,
 * and pressure sub-panels with strict anti-repaint (`isClosed`) and cooldown spacing.
 */
export function computeClassicComboSuite(
  candles: Candle[],
  preArr?: SeriesArrays,
  macroScoreRaw = 50
): ClassicComboSuite {
  const n = candles.length;
  const arr = preArr ?? candlesToArrays(candles);
  const macroBias = Math.max(-1, Math.min(1, (macroScoreRaw - 50) / 25));

  const rsi = calcRSI(arr.close, 14);
  const rsiEma = calcEMA(rsi, 9);
  const rsiBb = calcBollinger(rsi, 20, 1.8);
  const stoch = calcStochRSI(arr.close, 14, 14, 3, 3);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const rvol = calcRVOL(arr.volume, 20);
  const volSma20 = calcSMA(arr.volume, 20);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const mfi = calcMFI(arr.high, arr.low, arr.close, arr.volume, 14);
  const { delta: cvdDelta, cvd } = calcCVD(arr.volume, arr.takerBuy);
  const cvdEma = calcEMA(cvd, 20);
  const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const sqz = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);

  const emptyResult = (detail = 'Veri bekleniyor'): ClassicComboResult => ({
    markers: [],
    latestAction: 'BEKLE',
    latestTone: 'NEUTRAL',
    latestStrengthPct: 50,
    latestDetail: detail,
    barsAgo: null,
  });

  if (n < 28) {
    return {
      RSI: emptyResult('Yetersiz mum'),
      STOCHRSI: emptyResult('Yetersiz mum'),
      MACD: emptyResult('Yetersiz mum'),
      OBV_CVD: emptyResult('Yetersiz mum'),
      WAVETREND: emptyResult('Yetersiz mum'),
      SQUEEZE: emptyResult('Yetersiz mum'),
      VOLUME: emptyResult('Yetersiz mum'),
      MARKET_REGIME: emptyResult('Yetersiz mum'),
      NQ_PRESSURE_RADAR: emptyResult('Yetersiz mum'),
    };
  }

  // Causal 3-bar confirmed pivot memory for RSI divergence
  let prevPivotLowIdx = -1;
  let prevPivotHighIdx = -1;

  const rsiMarkers: SubPanelComboMarker[] = [];
  const stochMarkers: SubPanelComboMarker[] = [];
  const macdMarkers: SubPanelComboMarker[] = [];
  const cvdMarkers: SubPanelComboMarker[] = [];
  const wtMarkers: SubPanelComboMarker[] = [];
  const sqzMarkers: SubPanelComboMarker[] = [];
  const volMarkers: SubPanelComboMarker[] = [];
  const mrMarkers: SubPanelComboMarker[] = [];

  let lastRsiSig = -99;
  let lastStochSig = -99;
  let lastMacdSig = -99;
  let lastCvdSig = -99;
  let lastWtSig = -99;
  let lastSqzSig = -99;
  let lastVolSig = -99;
  let lastMrSig = -99;

  for (let i = 22; i < n; i++) {
    const c = candles[i];
    if (!c || c.isClosed === false) continue;

    const span = Math.max(arr.high[i] - arr.low[i], 1e-12);
    const lowerWickRatio = (Math.min(arr.open[i], arr.close[i]) - arr.low[i]) / span;
    const upperWickRatio = (arr.high[i] - Math.max(arr.open[i], arr.close[i])) / span;
    const isBullCandle = arr.close[i] >= arr.open[i];
    const takerRatio = arr.volume[i] > 1e-12 ? arr.takerBuy[i] / arr.volume[i] : 0.5;
    const trendBull = ema21[i] >= ema50[i];
    const macdRising = macd.hist[i] > macd.hist[i - 1];
    const macdFalling = macd.hist[i] < macd.hist[i - 1];
    const stochBullTurn = stoch.k[i] > stoch.k[i - 1] && (stoch.k[i] >= stoch.d[i] || stoch.k[i] <= 30);
    const stochBearTurn = stoch.k[i] < stoch.k[i - 1] && (stoch.k[i] <= stoch.d[i] || stoch.k[i] >= 70);

    // Causal Pivot Check at i - 2 (strictly confirmed by i-1 and i)
    let bullDiv = false;
    let bearDiv = false;
    const p = i - 2;
    if (p >= 6) {
      const isPivLow =
        arr.low[p] <= arr.low[p - 1] &&
        arr.low[p] <= arr.low[p - 2] &&
        arr.low[p] <= arr.low[p + 1] &&
        arr.low[p] <= arr.low[p + 2];
      const isPivHigh =
        arr.high[p] >= arr.high[p - 1] &&
        arr.high[p] >= arr.high[p - 2] &&
        arr.high[p] >= arr.high[p + 1] &&
        arr.high[p] >= arr.high[p + 2];

      if (isPivLow) {
        if (
          prevPivotLowIdx >= 0 &&
          p - prevPivotLowIdx >= 5 &&
          p - prevPivotLowIdx <= 36 &&
          arr.low[p] < arr.low[prevPivotLowIdx] &&
          rsi[p] > rsi[prevPivotLowIdx] + 2.2 &&
          rsi[i] <= 46
        ) {
          bullDiv = true;
        }
        prevPivotLowIdx = p;
      }
      if (isPivHigh) {
        if (
          prevPivotHighIdx >= 0 &&
          p - prevPivotHighIdx >= 5 &&
          p - prevPivotHighIdx <= 36 &&
          arr.high[p] > arr.high[prevPivotHighIdx] &&
          rsi[p] < rsi[prevPivotHighIdx] - 2.2 &&
          rsi[i] >= 54
        ) {
          bearDiv = true;
        }
        prevPivotHighIdx = p;
      }
    }

    // =========================================================================
    // 1. RSI PRO COMBO: RSI(14) + EMA(9) + RSI-BB(20,1.8) + Div + Stoch + MACD
    // =========================================================================
    if (i - lastRsiSig >= 6) {
      const crossUpEma = rsi[i - 1] <= rsiEma[i - 1] && rsi[i] > rsiEma[i];
      const crossDnEma = rsi[i - 1] >= rsiEma[i - 1] && rsi[i] < rsiEma[i];
      const bbOversold = rsi[i] <= rsiBb.lower[i] + 1.8 || rsi[i - 1] <= rsiBb.lower[i - 1];
      const bbOverbought = rsi[i] >= rsiBb.upper[i] - 1.8 || rsi[i - 1] >= rsiBb.upper[i - 1];
      const crossUp50 = rsi[i - 1] <= 50 && rsi[i] > 50;
      const crossDn50 = rsi[i - 1] >= 50 && rsi[i] < 50;

      if ((bullDiv || (crossUpEma && (rsi[i] <= 38 || bbOversold))) && (macdRising || stochBullTurn || rvol[i] >= 1.05 || lowerWickRatio >= 0.35)) {
        const score =
          58 +
          (bullDiv ? 12 : 0) +
          (bbOversold ? 7 : 0) +
          (rsi[i] <= 30 ? 8 : 4) +
          (macdRising ? 5 : 0) +
          (stochBullTurn ? 4 : 0) +
          (rvol[i] >= 1.15 ? 4 : 0) +
          (macroBias > 0.15 ? 3 : 0);
        const strengthPct = clampPct(score);
        rsiMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: `DİP AL %${strengthPct}`,
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastRsiSig = i;
      } else if ((bearDiv || (crossDnEma && (rsi[i] >= 62 || bbOverbought))) && (macdFalling || stochBearTurn || rvol[i] >= 1.05 || upperWickRatio >= 0.35)) {
        const score =
          58 +
          (bearDiv ? 12 : 0) +
          (bbOverbought ? 7 : 0) +
          (rsi[i] >= 70 ? 8 : 4) +
          (macdFalling ? 5 : 0) +
          (stochBearTurn ? 4 : 0) +
          (rvol[i] >= 1.15 ? 4 : 0) +
          (macroBias < -0.15 ? 3 : 0);
        const strengthPct = clampPct(score);
        rsiMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: `TEPE SAT %${strengthPct}`,
          action: 'TEPE SAT',
          strengthPct,
          barIndex: i,
        });
        lastRsiSig = i;
      } else if (crossUp50 && rsi[i] > rsiEma[i] && trendBull && macd.hist[i] > 0) {
        const strengthPct = clampPct(66 + (cmf[i] > 0 ? 6 : 0) + (rvol[i] >= 1.1 ? 6 : 0) + (stoch.k[i] > stoch.d[i] ? 5 : 0));
        rsiMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#22c55e',
          shape: 'arrowUp',
          text: `AL %${strengthPct}`,
          action: 'AL',
          strengthPct,
          barIndex: i,
        });
        lastRsiSig = i;
      } else if (crossDn50 && rsi[i] < rsiEma[i] && !trendBull && macd.hist[i] < 0) {
        const strengthPct = clampPct(66 + (cmf[i] < 0 ? 6 : 0) + (rvol[i] >= 1.1 ? 6 : 0) + (stoch.k[i] < stoch.d[i] ? 5 : 0));
        rsiMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#ef4444',
          shape: 'arrowDown',
          text: `SAT %${strengthPct}`,
          action: 'SAT',
          strengthPct,
          barIndex: i,
        });
        lastRsiSig = i;
      }
    }

    // =========================================================================
    // 2. STOCHRSI COMBO: K/D Cross + RSI(14) + MACD Slope + Trend + RVOL
    // =========================================================================
    if (i - lastStochSig >= 6) {
      const kCrossUp = stoch.k[i - 1] <= stoch.d[i - 1] && stoch.k[i] > stoch.d[i];
      const kCrossDn = stoch.k[i - 1] >= stoch.d[i - 1] && stoch.k[i] < stoch.d[i];

      if (kCrossUp && stoch.k[i - 1] <= 24 && rsi[i] <= 48 && (macdRising || isBullCandle || lowerWickRatio >= 0.35)) {
        const strengthPct = clampPct(64 + (stoch.k[i - 1] <= 12 ? 9 : 4) + (rsi[i] <= 35 ? 8 : 3) + (macdRising ? 6 : 0) + (cmf[i] > 0 ? 5 : 0));
        stochMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: `DİP AL %${strengthPct}`,
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastStochSig = i;
      } else if (kCrossDn && stoch.k[i - 1] >= 76 && rsi[i] >= 52 && (macdFalling || !isBullCandle || upperWickRatio >= 0.35)) {
        const strengthPct = clampPct(64 + (stoch.k[i - 1] >= 88 ? 9 : 4) + (rsi[i] >= 65 ? 8 : 3) + (macdFalling ? 6 : 0) + (cmf[i] < 0 ? 5 : 0));
        stochMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: `TEPE SAT %${strengthPct}`,
          action: 'TEPE SAT',
          strengthPct,
          barIndex: i,
        });
        lastStochSig = i;
      } else if (kCrossUp && stoch.k[i] <= 55 && trendBull && rsi[i] >= 50 && macd.hist[i] > 0 && rvol[i] >= 1.0) {
        const strengthPct = clampPct(65 + (rvol[i] >= 1.25 ? 8 : 3) + (cmf[i] > 0.05 ? 6 : 0));
        stochMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#22c55e',
          shape: 'arrowUp',
          text: `AL %${strengthPct}`,
          action: 'AL',
          strengthPct,
          barIndex: i,
        });
        lastStochSig = i;
      } else if (kCrossDn && stoch.k[i] >= 45 && !trendBull && rsi[i] <= 50 && macd.hist[i] < 0 && rvol[i] >= 1.0) {
        const strengthPct = clampPct(65 + (rvol[i] >= 1.25 ? 8 : 3) + (cmf[i] < -0.05 ? 6 : 0));
        stochMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#ef4444',
          shape: 'arrowDown',
          text: `SAT %${strengthPct}`,
          action: 'SAT',
          strengthPct,
          barIndex: i,
        });
        lastStochSig = i;
      }
    }

    // =========================================================================
    // 3. MACD COMBO: Signal/Zero Cross + RSI + CMF + Trend + Hist Exhaustion
    // =========================================================================
    if (i - lastMacdSig >= 6) {
      const mCrossUp = macd.macd[i - 1] <= macd.signal[i - 1] && macd.macd[i] > macd.signal[i];
      const mCrossDn = macd.macd[i - 1] >= macd.signal[i - 1] && macd.macd[i] < macd.signal[i];
      const zCrossUp = macd.macd[i - 1] <= 0 && macd.macd[i] > 0;
      const zCrossDn = macd.macd[i - 1] >= 0 && macd.macd[i] < 0;

      if (mCrossUp && macd.macd[i] < 0 && rsi[i] <= 48 && (cmf[i] > -0.12 || takerRatio >= 0.51)) {
        const strengthPct = clampPct(65 + (rsi[i] <= 36 ? 9 : 4) + (cmf[i] > 0.04 ? 7 : 0) + (rvol[i] >= 1.15 ? 6 : 0) + (wt.wt1[i] <= -30 ? 5 : 0));
        macdMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: `DİP AL %${strengthPct}`,
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastMacdSig = i;
      } else if (mCrossDn && macd.macd[i] > 0 && rsi[i] >= 52 && (cmf[i] < 0.12 || takerRatio <= 0.49)) {
        const strengthPct = clampPct(65 + (rsi[i] >= 64 ? 9 : 4) + (cmf[i] < -0.04 ? 7 : 0) + (rvol[i] >= 1.15 ? 6 : 0) + (wt.wt1[i] >= 30 ? 5 : 0));
        macdMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: `TEPE SAT %${strengthPct}`,
          action: 'TEPE SAT',
          strengthPct,
          barIndex: i,
        });
        lastMacdSig = i;
      } else if ((zCrossUp || (mCrossUp && macd.macd[i] >= 0)) && rsi[i] >= 48 && cmf[i] >= -0.02) {
        const strengthPct = clampPct(64 + (zCrossUp ? 8 : 4) + (trendBull ? 6 : 0) + (rvol[i] >= 1.15 ? 6 : 0));
        macdMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#22c55e',
          shape: 'arrowUp',
          text: `AL %${strengthPct}`,
          action: 'AL',
          strengthPct,
          barIndex: i,
        });
        lastMacdSig = i;
      } else if ((zCrossDn || (mCrossDn && macd.macd[i] <= 0)) && rsi[i] <= 52 && cmf[i] <= 0.02) {
        const strengthPct = clampPct(64 + (zCrossDn ? 8 : 4) + (!trendBull ? 6 : 0) + (rvol[i] >= 1.15 ? 6 : 0));
        macdMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#ef4444',
          shape: 'arrowDown',
          text: `SAT %${strengthPct}`,
          action: 'SAT',
          strengthPct,
          barIndex: i,
        });
        lastMacdSig = i;
      }
    }

    // =========================================================================
    // 4. OBV / CVD COMBO: CVD-EMA20 + CMF(20) + MFI(14) + RVOL + Wick Absorb
    // =========================================================================
    if (i - lastCvdSig >= 6) {
      const cvdCrossUp = cvd[i - 1] <= cvdEma[i - 1] && cvd[i] > cvdEma[i];
      const cvdCrossDn = cvd[i - 1] >= cvdEma[i - 1] && cvd[i] < cvdEma[i];
      const bullAbsorb =
        cvdDelta[i] > 0 &&
        rvol[i] >= 1.25 &&
        (lowerWickRatio >= 0.42 || takerRatio >= 0.58) &&
        rsi[i] <= 42 &&
        mfi[i] <= 44;
      const bearAbsorb =
        cvdDelta[i] < 0 &&
        rvol[i] >= 1.25 &&
        (upperWickRatio >= 0.42 || takerRatio <= 0.42) &&
        rsi[i] >= 58 &&
        mfi[i] >= 56;

      if (bullAbsorb) {
        const strengthPct = clampPct(68 + (rvol[i] >= 1.6 ? 9 : 4) + (cmf[i] > 0 ? 6 : 2) + (rsi[i] <= 34 ? 7 : 3));
        cvdMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#14b8a6',
          shape: 'arrowUp',
          text: `DİP AL %${strengthPct}`,
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastCvdSig = i;
      } else if (bearAbsorb) {
        const strengthPct = clampPct(68 + (rvol[i] >= 1.6 ? 9 : 4) + (cmf[i] < 0 ? 6 : 2) + (rsi[i] >= 66 ? 7 : 3));
        cvdMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f97316',
          shape: 'arrowDown',
          text: `TEPE SAT %${strengthPct}`,
          action: 'TEPE SAT',
          strengthPct,
          barIndex: i,
        });
        lastCvdSig = i;
      } else if (cvdCrossUp && cvdDelta[i] > 0 && (cmf[i] > 0 || takerRatio >= 0.53) && rvol[i] >= 0.9) {
        const strengthPct = clampPct(63 + (cmf[i] > 0.05 ? 8 : 3) + (rvol[i] >= 1.2 ? 7 : 0) + (trendBull ? 5 : 0));
        cvdMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: `AL %${strengthPct}`,
          action: 'AL',
          strengthPct,
          barIndex: i,
        });
        lastCvdSig = i;
      } else if (cvdCrossDn && cvdDelta[i] < 0 && (cmf[i] < 0 || takerRatio <= 0.47) && rvol[i] >= 0.9) {
        const strengthPct = clampPct(63 + (cmf[i] < -0.05 ? 8 : 3) + (rvol[i] >= 1.2 ? 7 : 0) + (!trendBull ? 5 : 0));
        cvdMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: `SAT %${strengthPct}`,
          action: 'SAT',
          strengthPct,
          barIndex: i,
        });
        lastCvdSig = i;
      }
    }

    // =========================================================================
    // 5. WAVETREND COMBO: WT1/WT2 + MFI(14) + RSI(14) + MACD Slope
    // =========================================================================
    if (i - lastWtSig >= 6) {
      const wtUp = wt.wt1[i - 1] <= wt.wt2[i - 1] && wt.wt1[i] > wt.wt2[i];
      const wtDn = wt.wt1[i - 1] >= wt.wt2[i - 1] && wt.wt1[i] < wt.wt2[i];

      if (wtUp && wt.wt1[i] <= -46 && (mfi[i] <= 46 || rsi[i] <= 42 || macdRising)) {
        const strengthPct = clampPct(68 + (wt.wt1[i] <= -60 ? 10 : 4) + (rsi[i] <= 34 ? 7 : 2) + (mfi[i] <= 32 ? 6 : 0));
        wtMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: `DİP AL %${strengthPct}`,
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastWtSig = i;
      } else if (wtDn && wt.wt1[i] >= 46 && (mfi[i] >= 54 || rsi[i] >= 58 || macdFalling)) {
        const strengthPct = clampPct(68 + (wt.wt1[i] >= 60 ? 10 : 4) + (rsi[i] >= 66 ? 7 : 2) + (mfi[i] >= 68 ? 6 : 0));
        wtMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: `TEPE SAT %${strengthPct}`,
          action: 'TEPE SAT',
          strengthPct,
          barIndex: i,
        });
        lastWtSig = i;
      } else if (wtUp && wt.wt1[i] > -45 && wt.wt1[i] <= 20 && trendBull && macdRising && cmf[i] > -0.04) {
        const strengthPct = clampPct(63 + (macd.hist[i] > 0 ? 7 : 2) + (rvol[i] >= 1.1 ? 6 : 0));
        wtMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#22c55e',
          shape: 'arrowUp',
          text: `AL %${strengthPct}`,
          action: 'AL',
          strengthPct,
          barIndex: i,
        });
        lastWtSig = i;
      } else if (wtDn && wt.wt1[i] < 45 && wt.wt1[i] >= -20 && !trendBull && macdFalling && cmf[i] < 0.04) {
        const strengthPct = clampPct(63 + (macd.hist[i] < 0 ? 7 : 2) + (rvol[i] >= 1.1 ? 6 : 0));
        wtMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#ef4444',
          shape: 'arrowDown',
          text: `SAT %${strengthPct}`,
          action: 'SAT',
          strengthPct,
          barIndex: i,
        });
        lastWtSig = i;
      }
    }

    // =========================================================================
    // 6. SQUEEZE COMBO: Squeeze Release + ADX/DI + RVOL + Extreme Turn
    // =========================================================================
    if (i - lastSqzSig >= 5) {
      const fired = sqz.squeezeOn[i - 1] === 1 && sqz.squeezeOn[i] === 0;
      const mom = sqz.momentum[i];
      const prevMom = sqz.momentum[i - 1];
      const prev2Mom = sqz.momentum[i - 2];

      if (fired && Math.abs(mom) > 1e-12 && rvol[i] >= 0.85) {
        const bull = mom > 0 && (adxRes.diPlus[i] >= adxRes.diMinus[i] || rsi[i] >= 48);
        const bear = mom < 0 && (adxRes.diMinus[i] >= adxRes.diPlus[i] || rsi[i] <= 52);
        if (bull || bear) {
          const strengthPct = clampPct(
            68 +
              (rvol[i] >= 1.3 ? 10 : 4) +
              (adxRes.adx[i] >= 20 ? 7 : 2) +
              ((bull && trendBull) || (bear && !trendBull) ? 6 : 0)
          );
          sqzMarkers.push({
            time: c.time,
            position: bull ? 'belowBar' : 'aboveBar',
            color: bull ? '#10b981' : '#f43f5e',
            shape: bull ? 'arrowUp' : 'arrowDown',
            text: `${bull ? 'PATLAMA AL' : 'KIRILIM SAT'} %${strengthPct}`,
            action: bull ? 'PATLAMA AL' : 'KIRILIM SAT',
            strengthPct,
            barIndex: i,
          });
          lastSqzSig = i;
        }
      } else if (i - lastSqzSig >= 8 && sqz.squeezeOn[i] === 0) {
        // Exhaustion turn after momentum climax
        if (mom < 0 && prevMom < prev2Mom && mom > prevMom && rsi[i] <= 37 && isBullCandle) {
          const strengthPct = clampPct(64 + (rsi[i] <= 30 ? 9 : 4) + (rvol[i] >= 1.15 ? 6 : 0) + (cmf[i] > 0 ? 5 : 0));
          sqzMarkers.push({
            time: c.time,
            position: 'belowBar',
            color: '#14b8a6',
            shape: 'arrowUp',
            text: `DİP AL %${strengthPct}`,
            action: 'DİP AL',
            strengthPct,
            barIndex: i,
          });
          lastSqzSig = i;
        } else if (mom > 0 && prevMom > prev2Mom && mom < prevMom && rsi[i] >= 63 && !isBullCandle) {
          const strengthPct = clampPct(64 + (rsi[i] >= 70 ? 9 : 4) + (rvol[i] >= 1.15 ? 6 : 0) + (cmf[i] < 0 ? 5 : 0));
          sqzMarkers.push({
            time: c.time,
            position: 'aboveBar',
            color: '#f97316',
            shape: 'arrowDown',
            text: `TEPE SAT %${strengthPct}`,
            action: 'TEPE SAT',
            strengthPct,
            barIndex: i,
          });
          lastSqzSig = i;
        }
      }
    }

    // =========================================================================
    // 7. VOLUME + RVOL COMBO: RVOL Climax + Taker Ratio + Wick + RSI Context
    // =========================================================================
    if (i - lastVolSig >= 6 && volSma20[i] > 0) {
      if (rvol[i] >= 1.75 && lowerWickRatio >= 0.42 && rsi[i] <= 42) {
        const strengthPct = clampPct(69 + (rvol[i] >= 2.3 ? 10 : 5) + (takerRatio >= 0.52 ? 6 : 2) + (rsi[i] <= 32 ? 6 : 2));
        volMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: `DİP AL %${strengthPct}`,
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastVolSig = i;
      } else if (rvol[i] >= 1.75 && upperWickRatio >= 0.42 && rsi[i] >= 58) {
        const strengthPct = clampPct(69 + (rvol[i] >= 2.3 ? 10 : 5) + (takerRatio <= 0.48 ? 6 : 2) + (rsi[i] >= 68 ? 6 : 2));
        volMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: `TEPE SAT %${strengthPct}`,
          action: 'TEPE SAT',
          strengthPct,
          barIndex: i,
        });
        lastVolSig = i;
      } else if (rvol[i] >= 1.5 && isBullCandle && takerRatio >= 0.56 && rsi[i] < 72 && cvdDelta[i] > 0) {
        const strengthPct = clampPct(65 + (rvol[i] >= 2.0 ? 9 : 4) + (takerRatio >= 0.64 ? 6 : 2) + (trendBull ? 5 : 0));
        volMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#22c55e',
          shape: 'arrowUp',
          text: `AL %${strengthPct}`,
          action: 'AL',
          strengthPct,
          barIndex: i,
        });
        lastVolSig = i;
      } else if (rvol[i] >= 1.5 && !isBullCandle && takerRatio <= 0.44 && rsi[i] > 28 && cvdDelta[i] < 0) {
        const strengthPct = clampPct(65 + (rvol[i] >= 2.0 ? 9 : 4) + (takerRatio <= 0.36 ? 6 : 2) + (!trendBull ? 5 : 0));
        volMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#ef4444',
          shape: 'arrowDown',
          text: `SAT %${strengthPct}`,
          action: 'SAT',
          strengthPct,
          barIndex: i,
        });
        lastVolSig = i;
      }
    }

    // =========================================================================
    // 8. MARKET REGIME COMBO: ADX + DI+/DI- + CHOP + EMA21 + RSI
    // =========================================================================
    if (i - lastMrSig >= 7) {
      const diCrossUp = adxRes.diPlus[i - 1] <= adxRes.diMinus[i - 1] && adxRes.diPlus[i] > adxRes.diMinus[i];
      const diCrossDn = adxRes.diPlus[i - 1] >= adxRes.diMinus[i - 1] && adxRes.diPlus[i] < adxRes.diMinus[i];
      const trending = adxRes.adx[i] >= 18 && chop[i] < 57;

      if (trending && diCrossUp && arr.close[i] >= ema21[i] && rsi[i] >= 47) {
        const strengthPct = clampPct(64 + (adxRes.adx[i] >= 25 ? 10 : 4) + (chop[i] < 48 ? 7 : 2) + (rvol[i] >= 1.1 ? 5 : 0));
        mrMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: `AL %${strengthPct}`,
          action: 'AL',
          strengthPct,
          barIndex: i,
        });
        lastMrSig = i;
      } else if (trending && diCrossDn && arr.close[i] <= ema21[i] && rsi[i] <= 53) {
        const strengthPct = clampPct(64 + (adxRes.adx[i] >= 25 ? 10 : 4) + (chop[i] < 48 ? 7 : 2) + (rvol[i] >= 1.1 ? 5 : 0));
        mrMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: `SAT %${strengthPct}`,
          action: 'SAT',
          strengthPct,
          barIndex: i,
        });
        lastMrSig = i;
      } else if (adxRes.adx[i] >= 36 && adxRes.adx[i] < adxRes.adx[i - 1] && adxRes.diMinus[i] > adxRes.diPlus[i] && rsi[i] <= 32 && isBullCandle) {
        const strengthPct = clampPct(66 + (rsi[i] <= 26 ? 9 : 4) + (rvol[i] >= 1.2 ? 6 : 0));
        mrMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#14b8a6',
          shape: 'arrowUp',
          text: `DİP AL %${strengthPct}`,
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastMrSig = i;
      } else if (adxRes.adx[i] >= 36 && adxRes.adx[i] < adxRes.adx[i - 1] && adxRes.diPlus[i] > adxRes.diMinus[i] && rsi[i] >= 68 && !isBullCandle) {
        const strengthPct = clampPct(66 + (rsi[i] >= 74 ? 9 : 4) + (rvol[i] >= 1.2 ? 6 : 0));
        mrMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f97316',
          shape: 'arrowDown',
          text: `TEPE SAT %${strengthPct}`,
          action: 'TEPE SAT',
          strengthPct,
          barIndex: i,
        });
        lastMrSig = i;
      }
    }
  }

  const lastIdx = n - 1;
  const finalize = (
    markers: SubPanelComboMarker[],
    fallbackVerdict: { action: string; tone: 'BULL' | 'BEAR' | 'WARN' | 'NEUTRAL'; strengthPct: number; detail: string },
    extra?: Partial<ClassicComboResult>
  ): ClassicComboResult => {
    const lastSig = markers.length > 0 ? markers[markers.length - 1] : null;
    const barsAgo = lastSig ? lastIdx - lastSig.barIndex : null;
    const isRecent = lastSig && barsAgo !== null && barsAgo <= 5;
    return {
      markers,
      latestAction: isRecent ? lastSig.action : fallbackVerdict.action,
      latestTone: isRecent
        ? lastSig.action.includes('AL') || lastSig.action === 'PATLAMA AL'
          ? 'BULL'
          : lastSig.action.includes('SAT') || lastSig.action === 'KIRILIM SAT'
          ? 'BEAR'
          : 'WARN'
        : fallbackVerdict.tone,
      latestStrengthPct: isRecent ? lastSig.strengthPct : fallbackVerdict.strengthPct,
      latestDetail: fallbackVerdict.detail,
      barsAgo,
      ...extra,
    };
  };

  // Fallback live directional biases when no marker occurred in the last 5 closed bars
  const rNow = rsi[lastIdx];
  const rEmaNow = rsiEma[lastIdx];
  const rsiFallback = (() => {
    if (rNow <= 32) {
      return {
        action: 'DİP AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(68 + (32 - rNow) * 1.4 + (macd.hist[lastIdx] > macd.hist[lastIdx - 1] ? 6 : 0)),
        detail: `RSI ${rNow.toFixed(1)} · BB Alt ${rsiBb.lower[lastIdx].toFixed(1)} · EMA9 ${rEmaNow.toFixed(1)}`,
      };
    }
    if (rNow >= 68) {
      return {
        action: 'TEPE SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(68 + (rNow - 68) * 1.4 + (macd.hist[lastIdx] < macd.hist[lastIdx - 1] ? 6 : 0)),
        detail: `RSI ${rNow.toFixed(1)} · BB Üst ${rsiBb.upper[lastIdx].toFixed(1)} · EMA9 ${rEmaNow.toFixed(1)}`,
      };
    }
    if (rNow > rEmaNow && rNow >= 52 && macd.hist[lastIdx] >= 0) {
      return {
        action: 'AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(58 + (rNow - 50) * 0.9 + (stoch.k[lastIdx] > stoch.d[lastIdx] ? 6 : 0)),
        detail: `RSI ${rNow.toFixed(1)} > EMA9 ${rEmaNow.toFixed(1)} · MACD+`,
      };
    }
    if (rNow < rEmaNow && rNow <= 48 && macd.hist[lastIdx] <= 0) {
      return {
        action: 'SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(58 + (50 - rNow) * 0.9 + (stoch.k[lastIdx] < stoch.d[lastIdx] ? 6 : 0)),
        detail: `RSI ${rNow.toFixed(1)} < EMA9 ${rEmaNow.toFixed(1)} · MACD-`,
      };
    }
    return {
      action: 'NÖTR',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: `RSI ${rNow.toFixed(1)} · EMA9 ${rEmaNow.toFixed(1)} · BB [${rsiBb.lower[lastIdx].toFixed(0)}-${rsiBb.upper[lastIdx].toFixed(0)}]`,
    };
  })();

  const kNow = stoch.k[lastIdx];
  const dNow = stoch.d[lastIdx];
  const stochFallback = (() => {
    if (kNow <= 22 && kNow >= dNow) {
      return {
        action: 'DİP AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(68 + (25 - kNow) * 0.8 + (rNow <= 42 ? 7 : 0)),
        detail: `K ${kNow.toFixed(1)} · D ${dNow.toFixed(1)} · RSI ${rNow.toFixed(0)}`,
      };
    }
    if (kNow >= 78 && kNow <= dNow) {
      return {
        action: 'TEPE SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(68 + (kNow - 75) * 0.8 + (rNow >= 58 ? 7 : 0)),
        detail: `K ${kNow.toFixed(1)} · D ${dNow.toFixed(1)} · RSI ${rNow.toFixed(0)}`,
      };
    }
    if (kNow > dNow + 3 && rNow >= 50) {
      return {
        action: 'AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(58 + Math.min(18, (kNow - dNow) * 0.6) + (macd.hist[lastIdx] > 0 ? 5 : 0)),
        detail: `K ${kNow.toFixed(1)} > D ${dNow.toFixed(1)} · RSI ${rNow.toFixed(0)}`,
      };
    }
    if (dNow > kNow + 3 && rNow <= 50) {
      return {
        action: 'SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(58 + Math.min(18, (dNow - kNow) * 0.6) + (macd.hist[lastIdx] < 0 ? 5 : 0)),
        detail: `K ${kNow.toFixed(1)} < D ${dNow.toFixed(1)} · RSI ${rNow.toFixed(0)}`,
      };
    }
    return {
      action: 'NÖTR',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: `K ${kNow.toFixed(1)} · D ${dNow.toFixed(1)} · RSI ${rNow.toFixed(0)}`,
    };
  })();

  const mNow = macd.macd[lastIdx];
  const msNow = macd.signal[lastIdx];
  const mhNow = macd.hist[lastIdx];
  const mhPrev = macd.hist[lastIdx - 1];
  const macdFallback = (() => {
    if (mNow > msNow && mhNow >= mhPrev) {
      const isDip = mNow < 0 && rNow <= 46;
      return {
        action: isDip ? 'DİP AL' : 'AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(62 + (mNow > 0 ? 8 : 5) + (cmf[lastIdx] > 0 ? 6 : 0) + (rvol[lastIdx] >= 1.1 ? 5 : 0)),
        detail: `MACD ${mNow.toFixed(2)} · Sig ${msNow.toFixed(2)} · Hist ${mhNow >= 0 ? '+' : ''}${mhNow.toFixed(2)}`,
      };
    }
    if (mNow < msNow && mhNow <= mhPrev) {
      const isTepe = mNow > 0 && rNow >= 54;
      return {
        action: isTepe ? 'TEPE SAT' : 'SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(62 + (mNow < 0 ? 8 : 5) + (cmf[lastIdx] < 0 ? 6 : 0) + (rvol[lastIdx] >= 1.1 ? 5 : 0)),
        detail: `MACD ${mNow.toFixed(2)} · Sig ${msNow.toFixed(2)} · Hist ${mhNow >= 0 ? '+' : ''}${mhNow.toFixed(2)}`,
      };
    }
    return {
      action: 'NÖTR',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: `Hist ${mhNow >= 0 ? '+' : ''}${mhNow.toFixed(2)} · CMF ${cmf[lastIdx] >= 0 ? '+' : ''}${cmf[lastIdx].toFixed(2)}`,
    };
  })();

  const cvdAbove = cvd[lastIdx] > cvdEma[lastIdx];
  const cmfNow = cmf[lastIdx];
  const cvdFallback = (() => {
    if (cvdAbove && cmfNow >= 0.03) {
      return {
        action: 'AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(61 + Math.min(18, cmfNow * 70) + (rvol[lastIdx] >= 1.15 ? 6 : 0)),
        detail: `CVD > EMA20 · CMF +${cmfNow.toFixed(2)} · MFI ${mfi[lastIdx].toFixed(0)}`,
      };
    }
    if (!cvdAbove && cmfNow <= -0.03) {
      return {
        action: 'SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(61 + Math.min(18, Math.abs(cmfNow) * 70) + (rvol[lastIdx] >= 1.15 ? 6 : 0)),
        detail: `CVD < EMA20 · CMF ${cmfNow.toFixed(2)} · MFI ${mfi[lastIdx].toFixed(0)}`,
      };
    }
    return {
      action: 'DENGELİ',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: `CMF ${cmfNow >= 0 ? '+' : ''}${cmfNow.toFixed(2)} · MFI ${mfi[lastIdx].toFixed(0)}`,
    };
  })();

  const wt1Now = wt.wt1[lastIdx];
  const wt2Now = wt.wt2[lastIdx];
  const wtFallback = (() => {
    if (wt1Now <= -48) {
      return {
        action: 'DİP AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(68 + Math.min(18, (-wt1Now - 45) * 0.6) + (wt1Now >= wt2Now ? 7 : 0)),
        detail: `WT1 ${wt1Now.toFixed(1)} · WT2 ${wt2Now.toFixed(1)} · MFI ${mfi[lastIdx].toFixed(0)}`,
      };
    }
    if (wt1Now >= 48) {
      return {
        action: 'TEPE SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(68 + Math.min(18, (wt1Now - 45) * 0.6) + (wt1Now <= wt2Now ? 7 : 0)),
        detail: `WT1 ${wt1Now.toFixed(1)} · WT2 ${wt2Now.toFixed(1)} · MFI ${mfi[lastIdx].toFixed(0)}`,
      };
    }
    if (wt1Now > wt2Now + 2 && macd.hist[lastIdx] > 0) {
      return {
        action: 'AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(58 + Math.min(16, (wt1Now - wt2Now) * 0.8)),
        detail: `WT1 ${wt1Now.toFixed(1)} > WT2 ${wt2Now.toFixed(1)}`,
      };
    }
    if (wt2Now > wt1Now + 2 && macd.hist[lastIdx] < 0) {
      return {
        action: 'SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(58 + Math.min(16, (wt2Now - wt1Now) * 0.8)),
        detail: `WT1 ${wt1Now.toFixed(1)} < WT2 ${wt2Now.toFixed(1)}`,
      };
    }
    return {
      action: 'NÖTR',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: `WT1 ${wt1Now.toFixed(1)} · WT2 ${wt2Now.toFixed(1)}`,
    };
  })();

  const sqzOnNow = sqz.squeezeOn[lastIdx] === 1;
  const sqzMomNow = sqz.momentum[lastIdx];
  const sqzPrevNow = sqz.momentum[lastIdx - 1];
  const sqzFallback = (() => {
    if (sqzOnNow) {
      const bias = sqzMomNow >= 0 ? 'SIKIŞMA ↑' : 'SIKIŞMA ↓';
      return {
        action: bias,
        tone: 'WARN' as const,
        strengthPct: clampPct(64 + (rvol[lastIdx] >= 1.1 ? 6 : 0)),
        detail: `Squeeze Aktif · İvme ${sqzMomNow >= 0 ? '+' : ''}${sqzMomNow.toFixed(2)}`,
      };
    }
    if (sqzMomNow > 0 && sqzMomNow >= sqzPrevNow) {
      return {
        action: 'AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(62 + (adxRes.diPlus[lastIdx] > adxRes.diMinus[lastIdx] ? 8 : 2) + (rvol[lastIdx] >= 1.15 ? 6 : 0)),
        detail: `İvme +${sqzMomNow.toFixed(2)} (Artıyor) · ADX ${adxRes.adx[lastIdx].toFixed(1)}`,
      };
    }
    if (sqzMomNow < 0 && sqzMomNow <= sqzPrevNow) {
      return {
        action: 'SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(62 + (adxRes.diMinus[lastIdx] > adxRes.diPlus[lastIdx] ? 8 : 2) + (rvol[lastIdx] >= 1.15 ? 6 : 0)),
        detail: `İvme ${sqzMomNow.toFixed(2)} (Derinleşiyor) · ADX ${adxRes.adx[lastIdx].toFixed(1)}`,
      };
    }
    return {
      action: sqzMomNow > 0 ? 'TEPE RİSKİ' : 'DİP HAZIRLIK',
      tone: 'WARN' as const,
      strengthPct: 56,
      detail: `İvme Yavaşlıyor (${sqzMomNow >= 0 ? '+' : ''}${sqzMomNow.toFixed(2)})`,
    };
  })();

  const rvNow = rvol[lastIdx];
  const lastC = candles[lastIdx];
  const takerNow = arr.volume[lastIdx] > 1e-12 ? arr.takerBuy[lastIdx] / arr.volume[lastIdx] : 0.5;
  const volFallback = (() => {
    if (rvNow >= 1.35 && lastC.close >= lastC.open && takerNow >= 0.54) {
      return {
        action: 'AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(64 + Math.min(18, (rvNow - 1.2) * 12) + (takerNow >= 0.6 ? 6 : 0)),
        detail: `RVOL ${rvNow.toFixed(2)}× · Alıcı %${Math.round(takerNow * 100)}`,
      };
    }
    if (rvNow >= 1.35 && lastC.close < lastC.open && takerNow <= 0.46) {
      return {
        action: 'SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(64 + Math.min(18, (rvNow - 1.2) * 12) + (takerNow <= 0.4 ? 6 : 0)),
        detail: `RVOL ${rvNow.toFixed(2)}× · Satıcı %${Math.round((1 - takerNow) * 100)}`,
      };
    }
    return {
      action: rvNow < 0.75 ? 'DÜŞÜK HACİM' : 'NORMAL',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: `RVOL ${rvNow.toFixed(2)}× · Taker Alış %${Math.round(takerNow * 100)}`,
    };
  })();

  const adxNow = adxRes.adx[lastIdx];
  const diPNow = adxRes.diPlus[lastIdx];
  const diMNow = adxRes.diMinus[lastIdx];
  const chopNow = chop[lastIdx];
  const mrFallback = (() => {
    if (chopNow > 61.8) {
      return {
        action: 'YATAY',
        tone: 'WARN' as const,
        strengthPct: clampPct(58 + (chopNow - 60) * 1.2),
        detail: `ADX ${adxNow.toFixed(1)} · CHOP ${chopNow.toFixed(1)} (Sıkışma)`,
      };
    }
    if (adxNow >= 20 && diPNow > diMNow + 2) {
      return {
        action: 'AL',
        tone: 'BULL' as const,
        strengthPct: clampPct(62 + Math.min(16, adxNow - 18) + (chopNow < 48 ? 6 : 0)),
        detail: `ADX ${adxNow.toFixed(1)} · DI+ ${diPNow.toFixed(1)} > DI- ${diMNow.toFixed(1)}`,
      };
    }
    if (adxNow >= 20 && diMNow > diPNow + 2) {
      return {
        action: 'SAT',
        tone: 'BEAR' as const,
        strengthPct: clampPct(62 + Math.min(16, adxNow - 18) + (chopNow < 48 ? 6 : 0)),
        detail: `ADX ${adxNow.toFixed(1)} · DI- ${diMNow.toFixed(1)} > DI+ ${diPNow.toFixed(1)}`,
      };
    }
    return {
      action: 'NÖTR',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: `ADX ${adxNow.toFixed(1)} · CHOP ${chopNow.toFixed(1)}`,
    };
  })();

  return {
    RSI: finalize(rsiMarkers, rsiFallback, {
      rsiBbUpper: rsiBb.upper,
      rsiBbMid: rsiBb.mid,
      rsiBbLower: rsiBb.lower,
    }),
    STOCHRSI: finalize(stochMarkers, stochFallback),
    MACD: finalize(macdMarkers, macdFallback),
    OBV_CVD: finalize(cvdMarkers, cvdFallback),
    WAVETREND: finalize(wtMarkers, wtFallback),
    SQUEEZE: finalize(sqzMarkers, sqzFallback),
    VOLUME: finalize(volMarkers, volFallback),
    MARKET_REGIME: finalize(mrMarkers, mrFallback),
    NQ_PRESSURE_RADAR: emptyResult('Türev akışı'),
  };
}

/**
 * Resolves a unified directional verdict + % certainty badge for ANY of the 24 SubPanelTypes.
 */
export function resolveSubPanelLiveVerdict(
  panel: SubPanelType | null,
  classic: ClassicComboSuite | null,
  overlays: {
    stcSummary: { currentStc: number; zone: string; lastSignal: { type: string; strength: number; barsAgo: number } | null };
    qqeMod: { currentQqeLine: number; currentHist: number; zone: string; lastSignal: { type: string; strength: number; barsAgo: number } | null };
    compositeReversal: { currentComposite: number; currentSignalLine: number; zone: string; lastSignal: { type: string; strength: number; barsAgo: number } | null };
    smartFlow: { currentFlow: number; currentCmf: number; currentMfi: number; phase: string; lastSignal: { type: string; strength: number; barsAgo: number } | null };
    quantumTrend: { currentWt1: number; currentWt2: number; squeezeActive: boolean; phase: string; lastSignal: { type: string; barsAgo: number; strength?: number } | null };
    marketRegimeSub: { adx: number; diPlus: number; diMinus: number; chop: number }[];
    nqSuite: {
      reversalMatrix: { currentBottomScore: number; currentTopScore: number; lastCandidate: { type: string; time: number; score: number; price: number } | null };
      flowPulse: { currentFlowScore?: number; currentRvol: number; lastFlowSignal?: { type: string; barsAgo: number } | null };
      momentumVector: { currentM: number; currentVelocity: number; lastAction?: { type: string; barsAgo: number } | null };
      divergenceGraph: { lastEvent: { kind: string; lagBars: number; strength: number } | null };
      pressureRadar: { oiPriceRegime: string; fundingRatePct: number | null; takerBuySellRatio: number | null; completenessPct: number };
      impulseCompression: { currentComposite: number; currentPhase: string; lastSignal?: { type: string; barsAgo: number } | null };
      probabilityCompass: { isInsufficientSample: boolean; currentPNetWin: number | null; similarSamples: number };
    };
  } | null,
  assessment: SignalAssessment | null
): SubPanelLiveVerdict | null {
  if (!panel) return null;

  if (
    classic &&
    (panel === 'RSI' ||
      panel === 'STOCHRSI' ||
      panel === 'MACD' ||
      panel === 'OBV_CVD' ||
      panel === 'WAVETREND' ||
      panel === 'SQUEEZE' ||
      panel === 'VOLUME' ||
      panel === 'MARKET_REGIME')
  ) {
    const res = classic[panel];
    const lastM = res.markers.length > 0 ? res.markers[res.markers.length - 1] : null;
    return {
      verdict: res.latestAction,
      tone: res.latestTone,
      strengthPct: res.latestStrengthPct,
      detail: res.latestDetail,
      lastSignalText: lastM && res.barsAgo !== null ? `${lastM.action} %${lastM.strengthPct} (${res.barsAgo}m)` : null,
    };
  }

  if (!overlays) return null;

  switch (panel) {
    case 'STC': {
      const s = overlays.stcSummary;
      const sig = s.lastSignal;
      const isRecent = sig && sig.barsAgo <= 5;
      const bull = isRecent ? sig.type.includes('AL') : s.zone.includes('DİP') || s.zone.includes('YÜKSELİŞ');
      const bear = isRecent ? sig.type.includes('SAT') : s.zone.includes('ALIM') || s.zone.includes('DÜŞÜŞ');
      const pct = isRecent ? clampPct(sig.strength) : s.currentStc <= 25 ? clampPct(66 + (25 - s.currentStc)) : s.currentStc >= 75 ? clampPct(66 + (s.currentStc - 75)) : clampPct(54 + Math.abs(s.currentStc - 50) * 0.4);
      return {
        verdict: s.currentStc <= 25 && bull ? 'DİP AL' : s.currentStc >= 75 && bear ? 'TEPE SAT' : bull ? 'AL' : bear ? 'SAT' : 'NÖTR',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: `STC ${s.currentStc}`,
        lastSignalText: sig ? `${sig.type} %${sig.strength} (${sig.barsAgo}m)` : null,
      };
    }
    case 'QQE_MOD': {
      const q = overlays.qqeMod;
      const sig = q.lastSignal;
      const bull = q.zone.includes('YUKARI');
      const bear = q.zone.includes('AŞAĞI');
      const pct = sig && sig.barsAgo <= 5 ? clampPct(sig.strength) : clampPct(56 + Math.min(30, Math.abs(q.currentHist) * 2.2));
      return {
        verdict: bull ? 'AL' : bear ? 'SAT' : 'SIKIŞMA',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'WARN',
        strengthPct: pct,
        detail: `QQE ${q.currentQqeLine >= 0 ? '+' : ''}${q.currentQqeLine}`,
        lastSignalText: sig ? `${sig.type} %${sig.strength} (${sig.barsAgo}m)` : null,
      };
    }
    case 'COMPOSITE_REVERSAL': {
      const c = overlays.compositeReversal;
      const sig = c.lastSignal;
      const isRecent = sig && sig.barsAgo <= 5;
      const bull = isRecent ? sig.type.includes('AL') : c.zone.includes('DİP') || c.zone.includes('POZİTİF');
      const bear = isRecent ? sig.type.includes('SAT') : c.zone.includes('TEPE') || c.zone.includes('NEGATİF');
      const pct = isRecent ? clampPct(sig.strength) : clampPct(55 + Math.min(36, Math.abs(c.currentComposite) * 0.48));
      const verdict = c.zone.includes('DİP') || (isRecent && sig?.type === 'DİP AL') ? 'DİP AL' : c.zone.includes('TEPE') || (isRecent && sig?.type === 'TEPE SAT') ? 'TEPE SAT' : bull ? 'AL' : bear ? 'SAT' : 'NÖTR';
      return {
        verdict,
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: `Bileşik ${c.currentComposite >= 0 ? '+' : ''}${c.currentComposite}`,
        lastSignalText: sig ? `${sig.type} %${sig.strength} (${sig.barsAgo}m)` : null,
      };
    }
    case 'TDI_PRO': {
      const t = assessment?.tdiPro;
      if (!t) return null;
      const bull = t.stateLabel.includes('DİP') || t.stateLabel.includes('AL') || t.currentPl > t.currentTsl + 2;
      const bear = t.stateLabel.includes('TEPE') || t.stateLabel.includes('SAT') || t.currentTsl > t.currentPl + 2;
      const pct = clampPct(58 + Math.min(24, Math.abs(t.currentPl - t.currentTsl) * 2.5) + (t.currentPl <= 34 || t.currentPl >= 66 ? 8 : 0));
      return {
        verdict: t.currentPl <= 34 && bull ? 'DİP AL' : t.currentPl >= 66 && bear ? 'TEPE SAT' : bull ? 'AL' : bear ? 'SAT' : 'NÖTR',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: `PL ${t.currentPl.toFixed(1)} · TSL ${t.currentTsl.toFixed(1)}`,
        lastSignalText: t.lastSignal ? `${t.lastSignal.type} (${t.lastSignal.barsAgo}m)` : null,
      };
    }
    case 'EARLY_PULSE': {
      const ep = assessment?.earlyPulse;
      if (!ep) return null;
      const sig = ep.lastSignal;
      const bull = ep.phase.includes('YÜKSELİŞ') || ep.phase.includes('DİP');
      const bear = ep.phase.includes('DÜŞÜŞ') || ep.phase.includes('TEPE');
      const pct = sig && sig.barsAgo <= 5 ? clampPct(sig.strength) : clampPct(55 + Math.min(34, Math.abs(ep.currentValue) * 0.65));
      return {
        verdict: ep.phase.includes('DİP') ? 'DİP AL' : ep.phase.includes('TEPE') ? 'TEPE SAT' : bull ? 'AL' : bear ? 'SAT' : 'NÖTR',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: `Skor ${ep.currentValue >= 0 ? '+' : ''}${ep.currentValue}`,
        lastSignalText: sig ? `${sig.type} %${sig.strength} (${sig.barsAgo}m)` : null,
      };
    }
    case 'SMART_FLOW': {
      const sf = overlays.smartFlow;
      const sig = sf.lastSignal;
      const bull = sf.phase.includes('BİRİKİM') || sf.currentFlow >= 20;
      const bear = sf.phase.includes('DAĞITIM') || sf.currentFlow <= -20;
      const pct = sig && sig.barsAgo <= 5 ? clampPct(sig.strength) : clampPct(56 + Math.min(32, Math.abs(sf.currentFlow) * 0.55));
      return {
        verdict: bull ? 'BİRİKİM AL' : bear ? 'DAĞITIM SAT' : 'DENGELİ',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: `CMF ${sf.currentCmf >= 0 ? '+' : ''}${sf.currentCmf} · MFI ${sf.currentMfi}`,
        lastSignalText: sig ? `${sig.type} %${sig.strength} (${sig.barsAgo}m)` : null,
      };
    }
    case 'QUANTUM_TREND': {
      const qt = overlays.quantumTrend;
      const sig = qt.lastSignal;
      const bull = qt.currentWt1 <= -45 || qt.currentWt1 > qt.currentWt2 + 2;
      const bear = qt.currentWt1 >= 45 || qt.currentWt2 > qt.currentWt1 + 2;
      const pct = sig?.strength ? clampPct(sig.strength) : clampPct(58 + Math.min(32, Math.abs(qt.currentWt1) * 0.48));
      const verdict = qt.squeezeActive ? 'SIKIŞMA' : qt.currentWt1 <= -48 ? 'DİP AL' : qt.currentWt1 >= 48 ? 'TEPE SAT' : bull ? 'AL' : bear ? 'SAT' : 'NÖTR';
      return {
        verdict,
        tone: qt.squeezeActive ? 'WARN' : bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: `WT1 ${qt.currentWt1} · WT2 ${qt.currentWt2}`,
        lastSignalText: sig ? `${sig.type} %${pct} (${sig.barsAgo}m)` : null,
      };
    }
    case 'NEXUS_POWER':
    case 'BUB3': {
      const b = assessment?.bub3;
      if (!b) return null;
      const bull = b.stateLabel === 'AŞIRI SATIM' || b.currentValue <= -22;
      const bear = b.stateLabel === 'AŞIRI ALIM' || b.currentValue >= 22;
      const pct = clampPct(56 + Math.min(35, Math.abs(b.currentValue) * 0.72));
      return {
        verdict: b.stateLabel === 'AŞIRI SATIM' ? 'DİP AL' : b.stateLabel === 'AŞIRI ALIM' ? 'TEPE SAT' : bull ? 'AL' : bear ? 'SAT' : 'NÖTR',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: `Güç ${b.currentValue >= 0 ? '+' : ''}${b.currentValue}`,
        lastSignalText: null,
      };
    }
    case 'NQ_REVERSAL_MATRIX': {
      const rm = overlays.nqSuite.reversalMatrix;
      const bull = rm.currentBottomScore >= 60;
      const bear = rm.currentTopScore >= 60;
      const pct = bull ? clampPct(rm.currentBottomScore) : bear ? clampPct(rm.currentTopScore) : clampPct(Math.max(50, rm.currentBottomScore, rm.currentTopScore));
      return {
        verdict: bull ? 'DİP AL' : bear ? 'TEPE SAT' : 'NÖTR',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: `Dip ${rm.currentBottomScore} · Tepe ${rm.currentTopScore}`,
        lastSignalText: rm.lastCandidate ? `${rm.lastCandidate.type} %${clampPct(rm.lastCandidate.score)}` : null,
      };
    }
    case 'NQ_FLOW_PULSE': {
      const fp = overlays.nqSuite.flowPulse;
      const fs = fp.currentFlowScore ?? 0;
      const bull = fs >= 22;
      const bear = fs <= -22;
      const pct = clampPct(54 + Math.min(38, Math.abs(fs) * 0.55) + (fp.currentRvol >= 1.3 ? 5 : 0));
      return {
        verdict: fs >= 55 ? 'DİP AL' : fs <= -55 ? 'TEPE SAT' : bull ? 'AL' : bear ? 'SAT' : 'DENGELİ',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: `Akış ${fs >= 0 ? '+' : ''}${fs} · RVOL ${fp.currentRvol.toFixed(2)}×`,
        lastSignalText: fp.lastFlowSignal ? `${fp.lastFlowSignal.type} (${fp.lastFlowSignal.barsAgo}m)` : null,
      };
    }
    case 'NQ_MOMENTUM_VECTOR': {
      const mv = overlays.nqSuite.momentumVector;
      const mPct = mv.currentM * 100;
      const verdict = mPct <= -45 ? 'DİP AL' : mPct >= 45 ? 'TEPE SAT' : mPct >= 15 ? 'AL' : mPct <= -15 ? 'SAT' : 'NÖTR';
      const tone = verdict.includes('AL') ? 'BULL' : verdict.includes('SAT') ? 'BEAR' : 'NEUTRAL';
      const pct = clampPct(52 + Math.min(40, Math.abs(mPct) * 0.65));
      return {
        verdict,
        tone,
        strengthPct: pct,
        detail: `Güç ${mPct >= 0 ? '+' : ''}${mPct.toFixed(0)}`,
        lastSignalText: mv.lastAction ? `${mv.lastAction.type} (${mv.lastAction.barsAgo}m)` : null,
      };
    }
    case 'NQ_DIVERGENCE_GRAPH': {
      const ev = overlays.nqSuite.divergenceGraph.lastEvent;
      if (!ev) {
        return { verdict: 'BEKLE', tone: 'NEUTRAL', strengthPct: 50, detail: 'Uyumsuzluk aranıyor', lastSignalText: null };
      }
      const bull = ev.kind.includes('BULL');
      const pct = clampPct(ev.strength > 1 ? ev.strength : ev.lagBars <= 4 ? 84 : 72);
      return {
        verdict: bull ? 'DİP AL' : 'TEPE SAT',
        tone: bull ? 'BULL' : 'BEAR',
        strengthPct: pct,
        detail: `${ev.lagBars}m önce`,
        lastSignalText: `${bull ? 'DİP AL' : 'TEPE SAT'} %${pct} (${ev.lagBars}m)`,
      };
    }
    case 'NQ_PRESSURE_RADAR': {
      const pr = overlays.nqSuite.pressureRadar;
      const reg = pr.oiPriceRegime;
      const bull = reg.startsWith('FİYAT↑ / OI↑') || (pr.fundingRatePct !== null && pr.fundingRatePct < -0.025 && (pr.takerBuySellRatio ?? 1) >= 1.05);
      const bear = reg.startsWith('FİYAT↓ / OI↑') || (pr.fundingRatePct !== null && pr.fundingRatePct > 0.045 && (pr.takerBuySellRatio ?? 1) <= 0.95);
      const pct = clampPct(Math.max(54, Math.min(92, pr.completenessPct * 0.72 + (bull || bear ? 18 : 0))));
      return {
        verdict: reg === 'VERİ YOK' ? 'VERİ YOK' : bull ? 'AL' : bear ? 'SAT' : 'NÖTR',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'WARN',
        strengthPct: reg === 'VERİ YOK' ? 50 : pct,
        detail: `${pr.oiPriceRegime} · Tamlık %${pr.completenessPct}`,
        lastSignalText: null,
      };
    }
    case 'NQ_IMPULSE_COMPRESSION': {
      const ic = overlays.nqSuite.impulseCompression;
      const score = Math.round(ic.currentComposite * 100);
      const isSqueeze = ic.currentPhase === 'SIKIŞMA';
      const verdict = isSqueeze ? 'SIKIŞMA' : score >= 65 ? 'TEPE SAT' : score <= -65 ? 'DİP AL' : score >= 25 ? 'PATLAMA AL' : score <= -25 ? 'KIRILIM SAT' : 'NÖTR';
      const tone = isSqueeze ? 'WARN' : verdict.includes('AL') ? 'BULL' : verdict.includes('SAT') ? 'BEAR' : 'NEUTRAL';
      const pct = clampPct(54 + Math.min(38, Math.abs(score) * 0.55));
      return {
        verdict,
        tone,
        strengthPct: pct,
        detail: `Skor ${score >= 0 ? '+' : ''}${score}`,
        lastSignalText: ic.lastSignal ? `${ic.lastSignal.type} (${ic.lastSignal.barsAgo}m)` : null,
      };
    }
    case 'NQ_PROBABILITY_COMPASS': {
      const pc = overlays.nqSuite.probabilityCompass;
      if (pc.isInsufficientSample || pc.currentPNetWin === null) {
        return { verdict: 'BEKLE', tone: 'WARN', strengthPct: 50, detail: 'Yetersiz Örneklem', lastSignalText: null };
      }
      const long = overlays.nqSuite.momentumVector.currentM >= 0;
      const pct = clampPct(pc.currentPNetWin * 100);
      return {
        verdict: long ? 'AL' : 'SAT',
        tone: long ? 'BULL' : 'BEAR',
        strengthPct: pct,
        detail: `N=${pc.similarSamples}`,
        lastSignalText: null,
      };
    }
    default:
      return null;
  }
}
