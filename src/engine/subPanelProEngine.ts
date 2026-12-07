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
    const closePos = (arr.close[i] - arr.low[i]) / span;
    const adxVal = adxRes.adx[i];
    const diPlus = adxRes.diPlus[i];
    const diMinus = adxRes.diMinus[i];
    const chopVal = chop[i];
    const strongBearRegime =
      adxVal >= 22 &&
      diMinus > diPlus * 1.18 &&
      arr.close[i] < ema21[i] &&
      (ema21[i] <= ema50[i] || diMinus > diPlus * 1.38);
    const strongBullRegime =
      adxVal >= 22 &&
      diPlus > diMinus * 1.18 &&
      arr.close[i] > ema21[i] &&
      (ema21[i] >= ema50[i] || diPlus > diMinus * 1.38);
    const diBullConverging =
      diPlus > adxRes.diPlus[i - 1] &&
      diMinus < adxRes.diMinus[i - 1] &&
      diPlus >= adxRes.diPlus[Math.max(0, i - 2)];
    const diBearConverging =
      diMinus > adxRes.diMinus[i - 1] &&
      diPlus < adxRes.diPlus[i - 1] &&
      diMinus >= adxRes.diMinus[Math.max(0, i - 2)];
    const flowBullConfirm =
      (cmf[i] > -0.01 && cvdDelta[i] > 0) ||
      (cmf[i] >= 0.03 && mfi[i] > mfi[i - 1]);
    const flowBearConfirm =
      (cmf[i] < 0.01 && cvdDelta[i] < 0) ||
      (cmf[i] <= -0.03 && mfi[i] < mfi[i - 1]);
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

      const allowDipBuy =
        !strongBearRegime ||
        (isBullCandle &&
          closePos >= 0.56 &&
          (bullDiv || arr.close[i] > ema21[i] || (flowBullConfirm && macdRising && rsi[i] > rsi[i - 1])));
      const allowTopSell =
        !strongBullRegime ||
        (!isBullCandle &&
          closePos <= 0.44 &&
          (bearDiv || arr.close[i] < ema21[i] || (flowBearConfirm && macdFalling && rsi[i] < rsi[i - 1])));

      if (allowDipBuy && (bullDiv || (crossUpEma && (rsi[i] <= 38 || bbOversold))) && (macdRising || stochBullTurn || rvol[i] >= 1.05 || lowerWickRatio >= 0.35)) {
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
          text: 'Dip · Al',
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastRsiSig = i;
      } else if (allowTopSell && (bearDiv || (crossDnEma && (rsi[i] >= 62 || bbOverbought))) && (macdFalling || stochBearTurn || rvol[i] >= 1.05 || upperWickRatio >= 0.35)) {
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
          text: 'Tepe · Sat',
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
          text: 'Yükseliş',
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
          text: 'Düşüş',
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

      const allowStochDip =
        !strongBearRegime ||
        (isBullCandle && closePos >= 0.58 && flowBullConfirm && macdRising);
      const allowStochTop =
        !strongBullRegime ||
        (!isBullCandle && closePos <= 0.42 && flowBearConfirm && macdFalling);

      if (allowStochDip && kCrossUp && stoch.k[i - 1] <= 24 && rsi[i] <= 48 && (macdRising || (isBullCandle && closePos >= 0.56) || lowerWickRatio >= 0.4)) {
        const strengthPct = clampPct(64 + (stoch.k[i - 1] <= 12 ? 9 : 4) + (rsi[i] <= 35 ? 8 : 3) + (macdRising ? 6 : 0) + (cmf[i] > 0 ? 5 : 0));
        stochMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: 'Dip · Al',
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastStochSig = i;
      } else if (allowStochTop && kCrossDn && stoch.k[i - 1] >= 76 && rsi[i] >= 52 && (macdFalling || (!isBullCandle && closePos <= 0.44) || upperWickRatio >= 0.4)) {
        const strengthPct = clampPct(64 + (stoch.k[i - 1] >= 88 ? 9 : 4) + (rsi[i] >= 65 ? 8 : 3) + (macdFalling ? 6 : 0) + (cmf[i] < 0 ? 5 : 0));
        stochMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: 'Tepe · Sat',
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
          text: 'Yükseliş',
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
          text: 'Düşüş',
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

      const allowMacdDip =
        !strongBearRegime ||
        (isBullCandle && closePos >= 0.56 && flowBullConfirm && (arr.close[i] > ema21[i] || bullDiv));
      const allowMacdTop =
        !strongBullRegime ||
        (!isBullCandle && closePos <= 0.44 && flowBearConfirm && (arr.close[i] < ema21[i] || bearDiv));

      if (allowMacdDip && mCrossUp && macd.macd[i] < 0 && rsi[i] <= 48 && (cmf[i] > -0.05 || takerRatio >= 0.52) && isBullCandle) {
        const strengthPct = clampPct(65 + (rsi[i] <= 36 ? 9 : 4) + (cmf[i] > 0.04 ? 7 : 0) + (rvol[i] >= 1.15 ? 6 : 0) + (wt.wt1[i] <= -30 ? 5 : 0));
        macdMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: 'Dip · Al',
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastMacdSig = i;
      } else if (allowMacdTop && mCrossDn && macd.macd[i] > 0 && rsi[i] >= 52 && (cmf[i] < 0.05 || takerRatio <= 0.48) && !isBullCandle) {
        const strengthPct = clampPct(65 + (rsi[i] >= 64 ? 9 : 4) + (cmf[i] < -0.04 ? 7 : 0) + (rvol[i] >= 1.15 ? 6 : 0) + (wt.wt1[i] >= 30 ? 5 : 0));
        macdMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: 'Tepe · Sat',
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
          text: 'Yükseliş',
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
          text: 'Düşüş',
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
        closePos >= 0.54 &&
        (lowerWickRatio >= 0.42 || takerRatio >= 0.58) &&
        rsi[i] <= 42 &&
        mfi[i] <= 44 &&
        (!strongBearRegime || (isBullCandle && cmf[i] >= -0.01 && macdRising));
      const bearAbsorb =
        cvdDelta[i] < 0 &&
        rvol[i] >= 1.25 &&
        closePos <= 0.46 &&
        (upperWickRatio >= 0.42 || takerRatio <= 0.42) &&
        rsi[i] >= 58 &&
        mfi[i] >= 56 &&
        (!strongBullRegime || (!isBullCandle && cmf[i] <= 0.01 && macdFalling));

      if (bullAbsorb) {
        const strengthPct = clampPct(68 + (rvol[i] >= 1.6 ? 9 : 4) + (cmf[i] > 0 ? 6 : 2) + (rsi[i] <= 34 ? 7 : 3));
        cvdMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#14b8a6',
          shape: 'arrowUp',
          text: 'Dip · Al',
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
          text: 'Tepe · Sat',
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
          text: 'Alım Baskısı',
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
          text: 'Satış Baskısı',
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

      const allowWtDip =
        !strongBearRegime ||
        (isBullCandle && closePos >= 0.58 && flowBullConfirm && (macdRising || bullDiv));
      const allowWtTop =
        !strongBullRegime ||
        (!isBullCandle && closePos <= 0.42 && flowBearConfirm && (macdFalling || bearDiv));

      if (allowWtDip && wtUp && wt.wt1[i] <= -46 && (mfi[i] <= 46 || rsi[i] <= 42) && macdRising && isBullCandle) {
        const strengthPct = clampPct(68 + (wt.wt1[i] <= -60 ? 10 : 4) + (rsi[i] <= 34 ? 7 : 2) + (mfi[i] <= 32 ? 6 : 0));
        wtMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: 'Dip · Al',
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastWtSig = i;
      } else if (allowWtTop && wtDn && wt.wt1[i] >= 46 && (mfi[i] >= 54 || rsi[i] >= 58) && macdFalling && !isBullCandle) {
        const strengthPct = clampPct(68 + (wt.wt1[i] >= 60 ? 10 : 4) + (rsi[i] >= 66 ? 7 : 2) + (mfi[i] >= 68 ? 6 : 0));
        wtMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: 'Tepe · Sat',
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
          text: 'Yükseliş',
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
          text: 'Düşüş',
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
            text: bull ? 'Yukarı Kırılım' : 'Aşağı Kırılım',
            action: bull ? 'PATLAMA AL' : 'KIRILIM SAT',
            strengthPct,
            barIndex: i,
          });
          lastSqzSig = i;
        }
      } else if (i - lastSqzSig >= 8 && sqz.squeezeOn[i] === 0) {
        // Exhaustion turn after momentum climax — gated against active ADX/DI waterfall trends
        if (
          mom < 0 &&
          prevMom < prev2Mom &&
          mom > prevMom &&
          rsi[i] <= 37 &&
          isBullCandle &&
          closePos >= 0.56 &&
          (!strongBearRegime || (flowBullConfirm && arr.close[i] > ema21[i]))
        ) {
          const strengthPct = clampPct(64 + (rsi[i] <= 30 ? 9 : 4) + (rvol[i] >= 1.15 ? 6 : 0) + (cmf[i] > 0 ? 5 : 0));
          sqzMarkers.push({
            time: c.time,
            position: 'belowBar',
            color: '#14b8a6',
            shape: 'arrowUp',
            text: 'Dip · Al',
            action: 'DİP AL',
            strengthPct,
            barIndex: i,
          });
          lastSqzSig = i;
        } else if (
          mom > 0 &&
          prevMom > prev2Mom &&
          mom < prevMom &&
          rsi[i] >= 63 &&
          !isBullCandle &&
          closePos <= 0.44 &&
          (!strongBullRegime || (flowBearConfirm && arr.close[i] < ema21[i]))
        ) {
          const strengthPct = clampPct(64 + (rsi[i] >= 70 ? 9 : 4) + (rvol[i] >= 1.15 ? 6 : 0) + (cmf[i] < 0 ? 5 : 0));
          sqzMarkers.push({
            time: c.time,
            position: 'aboveBar',
            color: '#f97316',
            shape: 'arrowDown',
            text: 'Tepe · Sat',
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
      if (
        rvol[i] >= 1.75 &&
        lowerWickRatio >= 0.44 &&
        closePos >= 0.56 &&
        rsi[i] <= 42 &&
        (!strongBearRegime || (isBullCandle && takerRatio >= 0.53 && flowBullConfirm))
      ) {
        const strengthPct = clampPct(69 + (rvol[i] >= 2.3 ? 10 : 5) + (takerRatio >= 0.52 ? 6 : 2) + (rsi[i] <= 32 ? 6 : 2));
        volMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: 'Dip · Al',
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastVolSig = i;
      } else if (
        rvol[i] >= 1.75 &&
        upperWickRatio >= 0.44 &&
        closePos <= 0.44 &&
        rsi[i] >= 58 &&
        (!strongBullRegime || (!isBullCandle && takerRatio <= 0.47 && flowBearConfirm))
      ) {
        const strengthPct = clampPct(69 + (rvol[i] >= 2.3 ? 10 : 5) + (takerRatio <= 0.48 ? 6 : 2) + (rsi[i] >= 68 ? 6 : 2));
        volMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: 'Tepe · Sat',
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
          text: 'Güçlü Alım',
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
          text: 'Güçlü Satış',
          action: 'SAT',
          strengthPct,
          barIndex: i,
        });
        lastVolSig = i;
      }
    }

    // =========================================================================
    // 8. MARKET REGIME COMBO: ADX + DI+/DI- + CHOP + EMA21 + RSI + Flow
    //    Strict Wilder alignment: ADX deceleration while DI- still dominates DI+
    //    is NOT a DİP AL unless DI+/DI- converge, price reclaims structure,
    //    and momentum + flow confirm!
    // =========================================================================
    if (i - lastMrSig >= 7) {
      const diCrossUp = adxRes.diPlus[i - 1] <= adxRes.diMinus[i - 1] && adxRes.diPlus[i] > adxRes.diMinus[i];
      const diCrossDn = adxRes.diPlus[i - 1] >= adxRes.diMinus[i - 1] && adxRes.diPlus[i] < adxRes.diMinus[i];
      const trending = adxVal >= 19 && chopVal < 58;
      const adx2BarRollover =
        adxVal >= 34 &&
        adxVal < adxRes.adx[i - 1] &&
        adxRes.adx[i - 1] < adxRes.adx[Math.max(0, i - 2)];

      if (trending && diCrossUp && arr.close[i] > ema21[i] && rsi[i] >= 48 && macdRising) {
        const strengthPct = clampPct(65 + (adxVal >= 25 ? 10 : 4) + (chopVal < 48 ? 7 : 2) + (rvol[i] >= 1.1 ? 5 : 0));
        mrMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: 'Yükseliş',
          action: 'AL',
          strengthPct,
          barIndex: i,
        });
        lastMrSig = i;
      } else if (trending && diCrossDn && arr.close[i] < ema21[i] && rsi[i] <= 52 && macdFalling) {
        const strengthPct = clampPct(65 + (adxVal >= 25 ? 10 : 4) + (chopVal < 48 ? 7 : 2) + (rvol[i] >= 1.1 ? 5 : 0));
        mrMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f43f5e',
          shape: 'arrowDown',
          text: 'Düşüş',
          action: 'SAT',
          strengthPct,
          barIndex: i,
        });
        lastMrSig = i;
      } else if (
        adx2BarRollover &&
        diMinus > diPlus &&
        diBullConverging &&
        rsi[i] <= 38 &&
        rsi[i] > rsi[i - 1] &&
        macdRising &&
        flowBullConfirm &&
        (arr.close[i] > ema21[i] || (isBullCandle && closePos >= 0.66 && arr.close[i] > arr.high[i - 1]))
      ) {
        const strengthPct = clampPct(68 + (rsi[i] <= 28 ? 8 : 4) + (rvol[i] >= 1.2 ? 6 : 0) + (arr.close[i] > ema21[i] ? 5 : 0));
        mrMarkers.push({
          time: c.time,
          position: 'belowBar',
          color: '#14b8a6',
          shape: 'arrowUp',
          text: 'Dip · Al',
          action: 'DİP AL',
          strengthPct,
          barIndex: i,
        });
        lastMrSig = i;
      } else if (
        adx2BarRollover &&
        diPlus > diMinus &&
        diBearConverging &&
        rsi[i] >= 62 &&
        rsi[i] < rsi[i - 1] &&
        macdFalling &&
        flowBearConfirm &&
        (arr.close[i] < ema21[i] || (!isBullCandle && closePos <= 0.34 && arr.close[i] < arr.low[i - 1]))
      ) {
        const strengthPct = clampPct(68 + (rsi[i] >= 72 ? 8 : 4) + (rvol[i] >= 1.2 ? 6 : 0) + (arr.close[i] < ema21[i] ? 5 : 0));
        mrMarkers.push({
          time: c.time,
          position: 'aboveBar',
          color: '#f97316',
          shape: 'arrowDown',
          text: 'Tepe · Sat',
          action: 'TEPE SAT',
          strengthPct,
          barIndex: i,
        });
        lastMrSig = i;
      }
    }
  }

  const lastIdx = n - 1;
  const adxNow = adxRes.adx[lastIdx];
  const diPNow = adxRes.diPlus[lastIdx];
  const diMNow = adxRes.diMinus[lastIdx];
  const chopNow = chop[lastIdx];
  const strongBearNow =
    adxNow >= 22 &&
    diMNow > diPNow * 1.18 &&
    arr.close[lastIdx] < ema21[lastIdx] &&
    (ema21[lastIdx] <= ema50[lastIdx] || diMNow > diPNow * 1.38);
  const strongBullNow =
    adxNow >= 22 &&
    diPNow > diMNow * 1.18 &&
    arr.close[lastIdx] > ema21[lastIdx] &&
    (ema21[lastIdx] >= ema50[lastIdx] || diPNow > diMNow * 1.38);

  const finalize = (
    markers: SubPanelComboMarker[],
    fallbackVerdict: { action: string; tone: 'BULL' | 'BEAR' | 'WARN' | 'NEUTRAL'; strengthPct: number; detail: string },
    extra?: Partial<ClassicComboResult>
  ): ClassicComboResult => {
    const lastSig = markers.length > 0 ? markers[markers.length - 1] : null;
    const barsAgo = lastSig ? lastIdx - lastSig.barIndex : null;
    const sigTone: 'BULL' | 'BEAR' | 'WARN' = lastSig
      ? lastSig.action.includes('AL') || lastSig.action === 'PATLAMA AL'
        ? 'BULL'
        : lastSig.action.includes('SAT') || lastSig.action === 'KIRILIM SAT'
        ? 'BEAR'
        : 'WARN'
      : 'WARN';
    const contradictsLive =
      lastSig !== null &&
      ((sigTone === 'BULL' && (fallbackVerdict.tone === 'BEAR' || strongBearNow)) ||
        (sigTone === 'BEAR' && (fallbackVerdict.tone === 'BULL' || strongBullNow)));
    const isRecent = Boolean(lastSig && barsAgo !== null && barsAgo <= 4 && !contradictsLive);
    return {
      markers,
      latestAction: isRecent && lastSig ? lastSig.action : fallbackVerdict.action,
      latestTone: isRecent ? sigTone : fallbackVerdict.tone,
      latestStrengthPct: isRecent && lastSig ? lastSig.strengthPct : fallbackVerdict.strengthPct,
      latestDetail: fallbackVerdict.detail,
      barsAgo,
      ...extra,
    };
  };

  // Fallback live directional biases — never claim DİP AL / TEPE SAT while falling/rising unhooked in an ADX trend
  const rNow = rsi[lastIdx];
  const rPrev = rsi[Math.max(0, lastIdx - 1)];
  const rEmaNow = rsiEma[lastIdx];
  const rsiFallback = (() => {
    if (
      rNow <= 34 &&
      rNow > rPrev &&
      (rNow > rEmaNow || macd.hist[lastIdx] > macd.hist[Math.max(0, lastIdx - 1)]) &&
      (!strongBearNow || arr.close[lastIdx] > ema21[lastIdx] || cmf[lastIdx] > 0.02)
    ) {
      return {
        action: 'Dip · Toparlanıyor',
        tone: 'BULL' as const,
        strengthPct: clampPct(66 + (34 - rNow) * 1.2 + (macd.hist[lastIdx] > macd.hist[lastIdx - 1] ? 6 : 0)),
        detail: 'Dip bölgesinden yukarı dönüş başladı',
      };
    }
    if (
      rNow >= 66 &&
      rNow < rPrev &&
      (rNow < rEmaNow || macd.hist[lastIdx] < macd.hist[Math.max(0, lastIdx - 1)]) &&
      (!strongBullNow || arr.close[lastIdx] < ema21[lastIdx] || cmf[lastIdx] < -0.02)
    ) {
      return {
        action: 'Tepe · Zayıflıyor',
        tone: 'BEAR' as const,
        strengthPct: clampPct(66 + (rNow - 66) * 1.2 + (macd.hist[lastIdx] < macd.hist[lastIdx - 1] ? 6 : 0)),
        detail: 'Tepe bölgesinde güç kaybı başladı',
      };
    }
    if (rNow > rEmaNow && rNow >= 51 && macd.hist[lastIdx] >= 0 && !strongBearNow) {
      return {
        action: 'Yükseliş',
        tone: 'BULL' as const,
        strengthPct: clampPct(58 + (rNow - 50) * 0.9 + (stoch.k[lastIdx] > stoch.d[lastIdx] ? 6 : 0)),
        detail: 'Yukarı yönlü alım ivmesi sürüyor',
      };
    }
    if ((rNow < rEmaNow && rNow <= 49 && macd.hist[lastIdx] <= 0) || (strongBearNow && rNow <= 45)) {
      return {
        action: 'Düşüş',
        tone: 'BEAR' as const,
        strengthPct: clampPct(58 + (50 - rNow) * 0.9 + (stoch.k[lastIdx] < stoch.d[lastIdx] ? 6 : 0)),
        detail: rNow <= 32 ? 'Aşırı satım · henüz dönüş sinyali yok' : 'Aşağı yönlü satış baskısı sürüyor',
      };
    }
    return {
      action: 'Nötr · Bekle',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: 'Orta bantta dengeli · yön arayışı',
    };
  })();

  const kNow = stoch.k[lastIdx];
  const kPrevNow = stoch.k[Math.max(0, lastIdx - 1)];
  const dNow = stoch.d[lastIdx];
  const stochFallback = (() => {
    if (
      kNow <= 24 &&
      kNow > dNow &&
      kNow > kPrevNow &&
      (!strongBearNow || (rNow > rPrev && cmf[lastIdx] > 0 && arr.close[lastIdx] > arr.open[lastIdx]))
    ) {
      return {
        action: 'Dip · Toparlanıyor',
        tone: 'BULL' as const,
        strengthPct: clampPct(66 + (25 - kNow) * 0.8 + (rNow <= 42 ? 7 : 0)),
        detail: 'Dip bölgesinden yukarı toparlanma başladı',
      };
    }
    if (
      kNow >= 76 &&
      kNow < dNow &&
      kNow < kPrevNow &&
      (!strongBullNow || (rNow < rPrev && cmf[lastIdx] < 0 && arr.close[lastIdx] < arr.open[lastIdx]))
    ) {
      return {
        action: 'Tepe · Zayıflıyor',
        tone: 'BEAR' as const,
        strengthPct: clampPct(66 + (kNow - 75) * 0.8 + (rNow >= 58 ? 7 : 0)),
        detail: 'Tepe bölgesinde zayıflama başladı',
      };
    }
    if (kNow > dNow + 3 && rNow >= 50 && !strongBearNow) {
      return {
        action: 'Yükseliş',
        tone: 'BULL' as const,
        strengthPct: clampPct(58 + Math.min(18, (kNow - dNow) * 0.6) + (macd.hist[lastIdx] > 0 ? 5 : 0)),
        detail: 'Alım yönlü hareket devam ediyor',
      };
    }
    if ((dNow > kNow + 3 && rNow <= 50) || (strongBearNow && rNow <= 45)) {
      return {
        action: 'Düşüş',
        tone: 'BEAR' as const,
        strengthPct: clampPct(58 + Math.min(18, Math.abs(dNow - kNow) * 0.6) + (macd.hist[lastIdx] < 0 ? 5 : 0)),
        detail: 'Satış yönlü baskı devam ediyor',
      };
    }
    return {
      action: 'Nötr · Bekle',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: 'Yatay · net yön bekleniyor',
    };
  })();

  const mNow = macd.macd[lastIdx];
  const msNow = macd.signal[lastIdx];
  const mhNow = macd.hist[lastIdx];
  const mhPrev = macd.hist[lastIdx - 1];
  const macdFallback = (() => {
    if (mNow > msNow && mhNow > mhPrev && (!strongBearNow || (arr.close[lastIdx] > ema21[lastIdx] && cmf[lastIdx] > 0))) {
      const isDip = mNow < 0 && rNow <= 46 && cmf[lastIdx] >= -0.01;
      return {
        action: isDip ? 'Dip · Toparlanıyor' : 'Yükseliş',
        tone: 'BULL' as const,
        strengthPct: clampPct(62 + (mNow > 0 ? 8 : 5) + (cmf[lastIdx] > 0 ? 6 : 0) + (rvol[lastIdx] >= 1.1 ? 5 : 0)),
        detail: isDip ? 'Düşüş zayıfladı · yukarı toparlanma' : 'Yukarı momentum güçleniyor',
      };
    }
    if ((mNow < msNow && mhNow <= mhPrev) || (strongBearNow && mNow < 0 && mhNow <= 0)) {
      const isTepe = mNow > 0 && rNow >= 54 && !strongBullNow;
      return {
        action: isTepe ? 'Tepe · Zayıflıyor' : 'Düşüş',
        tone: 'BEAR' as const,
        strengthPct: clampPct(62 + (mNow < 0 ? 8 : 5) + (cmf[lastIdx] < 0 ? 6 : 0) + (rvol[lastIdx] >= 1.1 ? 5 : 0)),
        detail: isTepe ? 'Yükseliş yoruldu · aşağı dönüş riski' : 'Aşağı yönlü baskı artıyor',
      };
    }
    return {
      action: 'Nötr · Bekle',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: 'Momentum dengeli · kırılım bekleniyor',
    };
  })();

  const cvdAbove = cvd[lastIdx] > cvdEma[lastIdx];
  const cmfNow = cmf[lastIdx];
  const cvdFallback = (() => {
    if (cvdAbove && cmfNow >= 0.03) {
      return {
        action: 'Alım Baskısı',
        tone: 'BULL' as const,
        strengthPct: clampPct(61 + Math.min(18, cmfNow * 70) + (rvol[lastIdx] >= 1.15 ? 6 : 0)),
        detail: 'Alıcılar baskın · para girişi sürüyor',
      };
    }
    if (!cvdAbove && cmfNow <= -0.03) {
      return {
        action: 'Satış Baskısı',
        tone: 'BEAR' as const,
        strengthPct: clampPct(61 + Math.min(18, Math.abs(cmfNow) * 70) + (rvol[lastIdx] >= 1.15 ? 6 : 0)),
        detail: 'Satıcılar baskın · para çıkışı sürüyor',
      };
    }
    return {
      action: 'Dengeli Akış',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: 'Alım ve satım gücü dengede',
    };
  })();

  const wt1Now = wt.wt1[lastIdx];
  const wt1Prev = wt.wt1[Math.max(0, lastIdx - 1)];
  const wt2Now = wt.wt2[lastIdx];
  const wtFallback = (() => {
    if (
      wt1Now <= -44 &&
      wt1Now > wt1Prev &&
      (wt1Now >= wt2Now || macd.hist[lastIdx] > macd.hist[Math.max(0, lastIdx - 1)]) &&
      (!strongBearNow || cmf[lastIdx] > 0.01 || arr.close[lastIdx] > ema21[lastIdx])
    ) {
      return {
        action: 'Dip · Toparlanıyor',
        tone: 'BULL' as const,
        strengthPct: clampPct(66 + Math.min(18, (-wt1Now - 40) * 0.5) + (wt1Now >= wt2Now ? 7 : 0)),
        detail: 'Dip bölgesinden yukarı dönüş başladı',
      };
    }
    if (
      wt1Now >= 44 &&
      wt1Now < wt1Prev &&
      (wt1Now <= wt2Now || macd.hist[lastIdx] < macd.hist[Math.max(0, lastIdx - 1)]) &&
      (!strongBullNow || cmf[lastIdx] < -0.01 || arr.close[lastIdx] < ema21[lastIdx])
    ) {
      return {
        action: 'Tepe · Zayıflıyor',
        tone: 'BEAR' as const,
        strengthPct: clampPct(66 + Math.min(18, (wt1Now - 40) * 0.5) + (wt1Now <= wt2Now ? 7 : 0)),
        detail: 'Tepe bölgesinde satış baskısı başlıyor',
      };
    }
    if (wt1Now > wt2Now + 2 && macd.hist[lastIdx] > 0 && !strongBearNow) {
      return {
        action: 'Yükseliş',
        tone: 'BULL' as const,
        strengthPct: clampPct(58 + Math.min(16, (wt1Now - wt2Now) * 0.8)),
        detail: 'Yukarı yönlü dalga devam ediyor',
      };
    }
    if ((wt2Now > wt1Now + 2 && macd.hist[lastIdx] < 0) || (strongBearNow && wt1Now < wt2Now + 4)) {
      return {
        action: 'Düşüş',
        tone: 'BEAR' as const,
        strengthPct: clampPct(58 + Math.min(16, Math.abs(wt2Now - wt1Now) * 0.8)),
        detail: 'Aşağı yönlü dalga devam ediyor',
      };
    }
    return {
      action: 'Nötr · Bekle',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: 'Dalga yatay · yön bekleniyor',
    };
  })();

  const sqzOnNow = sqz.squeezeOn[lastIdx] === 1;
  const sqzMomNow = sqz.momentum[lastIdx];
  const sqzPrevNow = sqz.momentum[lastIdx - 1];
  const sqzFallback = (() => {
    if (sqzOnNow) {
      const bias = sqzMomNow >= 0 ? 'Sıkışma · Yukarı Eğilim' : 'Sıkışma · Aşağı Eğilim';
      return {
        action: bias,
        tone: 'WARN' as const,
        strengthPct: clampPct(64 + (rvol[lastIdx] >= 1.1 ? 6 : 0)),
        detail: sqzMomNow >= 0 ? 'Sıkışma sürüyor · yukarı kırılım adayı' : 'Sıkışma sürüyor · aşağı kırılım riski',
      };
    }
    if (sqzMomNow > 0 && sqzMomNow >= sqzPrevNow) {
      return {
        action: 'Yukarı Kırılım',
        tone: 'BULL' as const,
        strengthPct: clampPct(62 + (adxRes.diPlus[lastIdx] > adxRes.diMinus[lastIdx] ? 8 : 2) + (rvol[lastIdx] >= 1.15 ? 6 : 0)),
        detail: 'Sıkışma açıldı · yukarı ivme güçleniyor',
      };
    }
    if (sqzMomNow < 0 && sqzMomNow <= sqzPrevNow) {
      return {
        action: 'Aşağı Kırılım',
        tone: 'BEAR' as const,
        strengthPct: clampPct(62 + (adxRes.diMinus[lastIdx] > adxRes.diPlus[lastIdx] ? 8 : 2) + (rvol[lastIdx] >= 1.15 ? 6 : 0)),
        detail: 'Sıkışma açıldı · aşağı baskı artıyor',
      };
    }
    return {
      action: sqzMomNow > 0 ? 'Tepe · Yavaşlıyor' : 'Dip · Hazırlık',
      tone: 'WARN' as const,
      strengthPct: 56,
      detail: sqzMomNow > 0 ? 'Yukarı hız kesiliyor · dönüş riski' : 'Düşüş hızı yavaşladı · toparlanma adayı',
    };
  })();

  const rvNow = rvol[lastIdx];
  const lastC = candles[lastIdx];
  const takerNow = arr.volume[lastIdx] > 1e-12 ? arr.takerBuy[lastIdx] / arr.volume[lastIdx] : 0.5;
  const volFallback = (() => {
    if (rvNow >= 1.35 && lastC.close >= lastC.open && takerNow >= 0.54) {
      return {
        action: 'Güçlü Alım',
        tone: 'BULL' as const,
        strengthPct: clampPct(64 + Math.min(18, (rvNow - 1.2) * 12) + (takerNow >= 0.6 ? 6 : 0)),
        detail: 'Yüksek hacimle alıcı girişi var',
      };
    }
    if (rvNow >= 1.35 && lastC.close < lastC.open && takerNow <= 0.46) {
      return {
        action: 'Güçlü Satış',
        tone: 'BEAR' as const,
        strengthPct: clampPct(64 + Math.min(18, (rvNow - 1.2) * 12) + (takerNow <= 0.4 ? 6 : 0)),
        detail: 'Yüksek hacimle satış baskısı var',
      };
    }
    return {
      action: rvNow < 0.75 ? 'Düşük Hacim' : 'Dengeli Hacim',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: rvNow < 0.75 ? 'İşlem hacmi zayıf · sabır önerilir' : 'Hacim normal · dengeli seyir',
    };
  })();

  const mrFallback = (() => {
    if (chopNow > 61.8 && adxNow < 26) {
      return {
        action: 'Yatay · Sıkışma',
        tone: 'WARN' as const,
        strengthPct: clampPct(58 + (chopNow - 60) * 1.2),
        detail: 'Yatay bant · net trend yok',
      };
    }
    if (adxNow >= 20 && diPNow > diMNow + 2) {
      return {
        action: 'Yükseliş Trendi',
        tone: 'BULL' as const,
        strengthPct: clampPct(62 + Math.min(16, adxNow - 18) + (chopNow < 48 ? 6 : 0)),
        detail: 'Alıcılar güçlü · yukarı trend sürüyor',
      };
    }
    if (adxNow >= 20 && diMNow > diPNow + 2) {
      return {
        action: 'Düşüş Trendi',
        tone: 'BEAR' as const,
        strengthPct: clampPct(62 + Math.min(16, adxNow - 18) + (chopNow < 48 ? 6 : 0)),
        detail: 'Satıcılar güçlü · aşağı trend sürüyor',
      };
    }
    return {
      action: 'Kararsız Piyasa',
      tone: 'NEUTRAL' as const,
      strengthPct: 50,
      detail: 'Trend gücü düşük · yön bekleniyor',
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

const mapActionLabel = (rawAction: string): string => {
  if (rawAction === 'DİP AL') return 'Dip · Toparlanıyor';
  if (rawAction === 'TEPE SAT') return 'Tepe · Zayıflıyor';
  if (rawAction === 'AL') return 'Yükseliş';
  if (rawAction === 'SAT') return 'Düşüş';
  if (rawAction === 'PATLAMA AL') return 'Yukarı Kırılım';
  if (rawAction === 'KIRILIM SAT') return 'Aşağı Kırılım';
  return rawAction;
};

/**
 * Resolves a unified directional verdict + tone for ANY of the 24 SubPanelTypes in plain Turkish.
 */
export function resolveSubPanelLiveVerdict(
  panel: SubPanelType | null,
  classic: ClassicComboSuite | null,
  overlays: {
    stcSummary: {
      currentStc: number;
      zone: string;
      lastSignal: { type: string; strength: number; barsAgo: number } | null;
      series?: { stc: number }[];
    };
    qqeMod: { currentQqeLine: number; currentHist: number; zone: string; lastSignal: { type: string; strength: number; barsAgo: number } | null };
    compositeReversal: {
      currentComposite: number;
      currentSignalLine: number;
      zone: string;
      lastSignal: { type: string; strength: number; barsAgo: number } | null;
      series?: { composite: number; signalLine: number }[];
    };
    smartFlow: { currentFlow: number; currentCmf: number; currentMfi: number; phase: string; lastSignal: { type: string; strength: number; barsAgo: number } | null };
    quantumTrend: {
      currentWt1: number;
      currentWt2: number;
      squeezeActive: boolean;
      phase: string;
      lastSignal: { type: string; barsAgo: number; strength?: number } | null;
      series?: { wt1: number; wt2: number }[];
    };
    marketRegimeSub: { adx: number; diPlus: number; diMinus: number; chop: number }[];
    nqSuite: {
      reversalMatrix: { currentBottomScore: number; currentTopScore: number; lastCandidate: { type: string; time: number; score: number; price: number } | null };
      flowPulse: { currentFlowScore?: number; currentRvol: number; lastFlowSignal?: { type: string; barsAgo: number } | null };
      momentumVector: { currentM: number; currentVelocity: number; currentAccel?: number; lastAction?: { type: string; barsAgo: number } | null };
      divergenceGraph: { lastEvent: { kind: string; lagBars: number; strength: number } | null };
      pressureRadar: { oiPriceRegime: string; fundingRatePct: number | null; takerBuySellRatio: number | null; completenessPct: number };
      impulseCompression: {
        currentComposite: number;
        currentPhase: string;
        lastSignal?: { type: string; barsAgo: number } | null;
        series?: { acc: number; impulse: number }[];
      };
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
      verdict: mapActionLabel(res.latestAction),
      tone: res.latestTone,
      strengthPct: res.latestStrengthPct,
      detail: res.latestDetail,
      lastSignalText: lastM ? mapActionLabel(lastM.action) : null,
    };
  }

  if (!overlays) return null;

  const mrArr = overlays.marketRegimeSub ?? [];
  const lastMr = mrArr.length > 0 ? mrArr[mrArr.length - 1] : null;
  const adxBearTrend = Boolean(lastMr && lastMr.adx >= 24 && lastMr.diMinus > lastMr.diPlus * 1.25);
  const adxBullTrend = Boolean(lastMr && lastMr.adx >= 24 && lastMr.diPlus > lastMr.diMinus * 1.25);

  switch (panel) {
    case 'STC': {
      const s = overlays.stcSummary;
      const sig = s.lastSignal;
      const stcSeries = s.series ?? [];
      const curStc = stcSeries.length > 0 ? stcSeries[stcSeries.length - 1].stc : s.currentStc;
      const prevStc = stcSeries.length > 1 ? stcSeries[stcSeries.length - 2].stc : curStc;
      const turningUp = curStc > prevStc + 0.8;
      const turningDn = curStc < prevStc - 0.8;
      const isRecent = sig && sig.barsAgo <= 4 && !(sig.type === 'STC AL' && adxBearTrend && !turningUp) && !(sig.type === 'STC SAT' && adxBullTrend && !turningDn);
      const dipTurn = curStc <= 25 && turningUp && !adxBearTrend;
      const topTurn = curStc >= 75 && turningDn && !adxBullTrend;
      const bull = isRecent ? sig!.type.includes('AL') : dipTurn || (curStc > 50 && !turningDn && !adxBearTrend) || (curStc > 25 && turningUp && !adxBearTrend);
      const bear = isRecent ? sig!.type.includes('SAT') : topTurn || (curStc < 50 && !turningUp && !adxBullTrend) || (curStc < 75 && turningDn) || (curStc <= 25 && !turningUp);
      const pct = isRecent
        ? clampPct(sig!.strength)
        : clampPct(55 + Math.abs(curStc - 50) * 0.55 + (adxBearTrend && bear ? 6 : adxBullTrend && bull ? 6 : 0));
      const isDip = dipTurn || (isRecent && sig?.type === 'STC AL' && curStc <= 35);
      const isTop = topTurn || (isRecent && sig?.type === 'STC SAT' && curStc >= 65);
      return {
        verdict: isDip ? 'Dip · Toparlanıyor' : isTop ? 'Tepe · Zayıflıyor' : bull ? 'Yükseliş' : bear ? 'Düşüş' : 'Nötr · Bekle',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: isDip ? 'Dip bölgesinden yukarı toparlanıyor' : isTop ? 'Tepe bölgesinden aşağı dönüyor' : bull ? 'Yukarı döngü sürüyor' : bear ? 'Aşağı döngü sürüyor' : 'Yön dengeli',
        lastSignalText: sig ? (sig.type.includes('AL') ? 'Yükseliş' : 'Düşüş') : null,
      };
    }
    case 'QQE_MOD': {
      const q = overlays.qqeMod;
      const sig = q.lastSignal;
      const bull = q.zone.includes('YUKARI');
      const bear = q.zone.includes('AŞAĞI');
      const pct = sig && sig.barsAgo <= 5 ? clampPct(sig.strength) : clampPct(56 + Math.min(30, Math.abs(q.currentHist) * 2.2));
      return {
        verdict: bull ? 'Yükseliş' : bear ? 'Düşüş' : 'Sıkışma · Bekle',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'WARN',
        strengthPct: pct,
        detail: bull ? 'Alım yönlü kırılım aktif' : bear ? 'Satış yönlü kırılım aktif' : 'Bant içinde sıkışma · kırılım bekleniyor',
        lastSignalText: sig ? (sig.type.includes('AL') ? 'Yukarı Kırılım' : 'Aşağı Kırılım') : null,
      };
    }
    case 'COMPOSITE_REVERSAL': {
      const c = overlays.compositeReversal;
      const sig = c.lastSignal;
      const cSeries = c.series ?? [];
      const curC = cSeries.length > 0 ? cSeries[cSeries.length - 1].composite : c.currentComposite;
      const prevC = cSeries.length > 1 ? cSeries[cSeries.length - 2].composite : curC;
      const turningUp = curC > prevC + 1.5;
      const turningDn = curC < prevC - 1.5;
      const isRecent = sig && sig.barsAgo <= 4 && !(sig.type === 'DİP AL' && adxBearTrend && !turningUp) && !(sig.type === 'TEPE SAT' && adxBullTrend && !turningDn);
      const bullDip = (curC <= -38 && turningUp && !adxBearTrend) || (isRecent && sig?.type === 'DİP AL');
      const bearTop = (curC >= 38 && turningDn && !adxBullTrend) || (isRecent && sig?.type === 'TEPE SAT');
      const bull = bullDip || (c.currentComposite > c.currentSignalLine + 2 && !adxBearTrend);
      const bear = bearTop || c.currentComposite < c.currentSignalLine - 2 || (curC <= -38 && !turningUp && adxBearTrend);
      const pct = isRecent ? clampPct(sig!.strength) : clampPct(55 + Math.min(36, Math.abs(c.currentComposite) * 0.48));
      const verdict = bullDip ? 'Dip · Toparlanıyor' : bearTop ? 'Tepe · Zayıflıyor' : bull ? 'Yükseliş' : bear ? 'Düşüş' : 'Nötr · Bekle';
      return {
        verdict,
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: bullDip ? 'Dip bölgesinden dönüş başladı' : bearTop ? 'Tepe bölgesinde zayıflama başladı' : bull ? 'Yukarı yönlü güç artıyor' : bear ? 'Aşağı yönlü baskı sürüyor' : 'Kararsız · net yön bekleniyor',
        lastSignalText: sig ? mapActionLabel(sig.type) : null,
      };
    }
    case 'TDI_PRO': {
      const t = assessment?.tdiPro;
      if (!t) return null;
      const tSeries = t.series ?? [];
      const curPl = tSeries.length > 0 ? tSeries[tSeries.length - 1].rsiPl : t.currentPl;
      const prevPl = tSeries.length > 1 ? tSeries[tSeries.length - 2].rsiPl : curPl;
      const turningUp = curPl > prevPl + 0.6;
      const turningDn = curPl < prevPl - 0.6;
      const bull = (t.currentPl > t.currentTsl + 1.8 && (!adxBearTrend || t.currentPl > t.currentMbl)) || (t.currentPl <= 34 && turningUp && t.currentPl >= t.currentTsl && !adxBearTrend);
      const bear = t.currentTsl > t.currentPl + 1.8 || (t.currentPl <= 35 && !turningUp && adxBearTrend) || (t.currentPl >= 66 && turningDn && !adxBullTrend);
      const dipAllowed = t.currentPl <= 34 && turningUp && t.currentPl > t.currentTsl && !adxBearTrend;
      const topAllowed = t.currentPl >= 66 && turningDn && t.currentPl < t.currentTsl && !adxBullTrend;
      const pct = clampPct(58 + Math.min(24, Math.abs(t.currentPl - t.currentTsl) * 2.5) + (t.currentPl <= 34 || t.currentPl >= 66 ? 8 : 0));
      return {
        verdict: dipAllowed ? 'Dip · Toparlanıyor' : topAllowed ? 'Tepe · Zayıflıyor' : bull ? 'Yükseliş' : bear ? 'Düşüş' : 'Nötr · Bekle',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: dipAllowed ? 'Dip dönüşü · toparlanıyor' : topAllowed ? 'Tepe yorgunluğu · zayıflıyor' : bull ? 'Alıcı bölge içinde yukarı yön' : bear ? 'Satıcı bölge içinde aşağı baskı' : 'Orta bantta dengeli',
        lastSignalText: t.lastSignal ? (t.lastSignal.type === 'DİP' ? 'Dip Sinyali' : 'Tepe Sinyali') : null,
      };
    }
    case 'EARLY_PULSE': {
      const ep = assessment?.earlyPulse;
      if (!ep) return null;
      const sig = ep.lastSignal;
      const bull = (ep.phase.includes('YÜKSELİŞ') || ep.phase.includes('DİP')) && (!adxBearTrend || ep.currentValue > ep.currentSignalLine + 6);
      const bear = ep.phase.includes('DÜŞÜŞ') || ep.phase.includes('TEPE') || (adxBearTrend && ep.currentValue < -15 && ep.leadImpulse <= 0);
      const pct = sig && sig.barsAgo <= 4 && !((sig.type === 'DİP' || sig.type === 'ÖN AL') && bear)
        ? clampPct(sig.strength)
        : clampPct(55 + Math.min(34, Math.abs(ep.currentValue) * 0.65));
      const isDip = ep.phase.includes('DİP') && !bear;
      const isTop = ep.phase.includes('TEPE') && !bull;
      return {
        verdict: isDip ? 'Dip · Toparlanıyor' : isTop ? 'Tepe · Zayıflıyor' : bull ? 'Yükseliş' : bear ? 'Düşüş' : 'Nötr · Bekle',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: ep.forecastText || (bull ? 'Yukarı erken ivme' : bear ? 'Aşağı erken baskı' : 'Yön dengeli'),
        lastSignalText: sig ? (sig.type === 'DİP' || sig.type === 'ÖN AL' ? 'Dip · Toparlanıyor' : 'Tepe · Zayıflıyor') : null,
      };
    }
    case 'SMART_FLOW': {
      const sf = overlays.smartFlow;
      const sig = sf.lastSignal;
      const bull = (sf.phase.includes('BİRİKİM') || sf.currentFlow >= 20) && sf.currentCmf >= 0;
      const bear = (sf.phase.includes('DAĞITIM') || sf.currentFlow <= -20) && sf.currentCmf <= 0;
      const pct = sig && sig.barsAgo <= 5 ? clampPct(sig.strength) : clampPct(56 + Math.min(32, Math.abs(sf.currentFlow) * 0.55));
      return {
        verdict: bull ? 'Alım Baskısı' : bear ? 'Satış Baskısı' : 'Dengeli Akış',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: bull ? 'Büyük alıcı birikimi görülüyor' : bear ? 'Satış yönlü dağıtım görülüyor' : 'Para giriş çıkışı dengede',
        lastSignalText: sig ? (sig.type.includes('BİRİKİM') ? 'Alım Baskısı' : 'Satış Baskısı') : null,
      };
    }
    case 'QUANTUM_TREND': {
      const qt = overlays.quantumTrend;
      const sig = qt.lastSignal;
      const qSeries = qt.series ?? [];
      const curWt1 = qSeries.length > 0 ? qSeries[qSeries.length - 1].wt1 : qt.currentWt1;
      const prevWt1 = qSeries.length > 1 ? qSeries[qSeries.length - 2].wt1 : curWt1;
      const turningUp = curWt1 > prevWt1 + 0.8;
      const turningDn = curWt1 < prevWt1 - 0.8;
      const dipReady = qt.currentWt1 <= -46 && turningUp && qt.currentWt1 >= qt.currentWt2 && !adxBearTrend;
      const topReady = qt.currentWt1 >= 46 && turningDn && qt.currentWt1 <= qt.currentWt2 && !adxBullTrend;
      const bull = dipReady || (qt.currentWt1 > qt.currentWt2 + 2 && (!adxBearTrend || turningUp));
      const bear = topReady || qt.currentWt2 > qt.currentWt1 + 2 || (qt.currentWt1 <= -46 && !turningUp);
      const pct = sig?.strength ? clampPct(sig.strength) : clampPct(58 + Math.min(32, Math.abs(qt.currentWt1) * 0.48));
      const verdict = qt.squeezeActive ? 'Sıkışma · Bekle' : dipReady ? 'Dip · Toparlanıyor' : topReady ? 'Tepe · Zayıflıyor' : bull ? 'Yükseliş' : bear ? 'Düşüş' : 'Nötr · Bekle';
      return {
        verdict,
        tone: qt.squeezeActive ? 'WARN' : bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: qt.squeezeActive ? 'Sıkışma · kırılım bekleniyor' : dipReady ? 'Dip bölgesinden toparlanma' : topReady ? 'Tepe bölgesinde zayıflama' : bull ? 'Yukarı momentum hakim' : bear ? 'Aşağı baskı hakim' : 'Yatay seyir',
        lastSignalText: sig ? (sig.type.includes('DİP') ? 'Dip · Toparlanıyor' : sig.type.includes('PATLAMA') ? 'Yukarı Kırılım' : 'Aşağı Kırılım') : null,
      };
    }
    case 'NEXUS_POWER':
    case 'BUB3': {
      const b = assessment?.bub3;
      if (!b) return null;
      const bSeries = b.series ?? [];
      const curVal = bSeries.length > 0 ? bSeries[bSeries.length - 1].bub3 : b.currentValue;
      const prevVal = bSeries.length > 1 ? bSeries[bSeries.length - 2].bub3 : curVal;
      const turningUp = curVal > prevVal + 1.5;
      const turningDn = curVal < prevVal - 1.5;
      const dipTurn = b.currentValue <= -34 && turningUp && !adxBearTrend;
      const topTurn = b.currentValue >= 34 && turningDn && !adxBullTrend;
      const bull = dipTurn || (b.currentValue >= 14 && !turningDn && !adxBearTrend);
      const bear = topTurn || (b.currentValue <= -14 && (!turningUp || adxBearTrend));
      const pct = clampPct(56 + Math.min(35, Math.abs(b.currentValue) * 0.72));
      return {
        verdict: dipTurn ? 'Dip · Toparlanıyor' : topTurn ? 'Tepe · Zayıflıyor' : bull ? 'Yükseliş' : bear ? 'Düşüş' : 'Nötr · Bekle',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: dipTurn ? 'Aşırı satımdan toparlanıyor' : topTurn ? 'Aşırı alımdan zayıflıyor' : bull ? 'Yukarı güç birikiyor' : bear ? 'Aşağı güç artıyor' : 'Dengeli bölge',
        lastSignalText: null,
      };
    }
    case 'NQ_REVERSAL_MATRIX': {
      const rm = overlays.nqSuite.reversalMatrix;
      const bull = rm.currentBottomScore >= 65 && (!adxBearTrend || rm.currentBottomScore >= 76);
      const bear = rm.currentTopScore >= 65 && (!adxBullTrend || rm.currentTopScore >= 76);
      const pct = bull ? clampPct(rm.currentBottomScore) : bear ? clampPct(rm.currentTopScore) : clampPct(Math.max(50, rm.currentBottomScore, rm.currentTopScore));
      return {
        verdict: bull ? 'Dip · Toparlanıyor' : bear ? 'Tepe · Zayıflıyor' : adxBearTrend ? 'Düşüş' : adxBullTrend ? 'Yükseliş' : 'Nötr · Bekle',
        tone: bull ? 'BULL' : bear ? 'BEAR' : adxBearTrend ? 'BEAR' : adxBullTrend ? 'BULL' : 'NEUTRAL',
        strengthPct: pct,
        detail: bull ? 'Dip dönüş bölgesi oluştu' : bear ? 'Tepe dönüş riski yükseldi' : adxBearTrend ? 'Düşüş eğilimi sürüyor' : adxBullTrend ? 'Yükseliş eğilimi sürüyor' : 'Net tepe/dip oluşumu yok',
        lastSignalText: rm.lastCandidate ? rm.lastCandidate.type : null,
      };
    }
    case 'NQ_FLOW_PULSE': {
      const fp = overlays.nqSuite.flowPulse;
      const fs = fp.currentFlowScore ?? 0;
      const recentDip = fp.lastFlowSignal && fp.lastFlowSignal.barsAgo <= 2 && fp.lastFlowSignal.type === 'DİP AL' && !adxBearTrend;
      const recentTop = fp.lastFlowSignal && fp.lastFlowSignal.barsAgo <= 2 && fp.lastFlowSignal.type === 'TEPE SAT' && !adxBullTrend;
      const bull = recentDip || fs >= 22;
      const bear = recentTop || fs <= -22;
      const pct = clampPct(54 + Math.min(38, Math.abs(fs) * 0.55) + (fp.currentRvol >= 1.3 ? 5 : 0));
      return {
        verdict: recentDip ? 'Dip · Toparlanıyor' : recentTop ? 'Tepe · Zayıflıyor' : bull ? 'Alım Baskısı' : bear ? 'Satış Baskısı' : 'Dengeli Akış',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'NEUTRAL',
        strengthPct: pct,
        detail: recentDip ? 'Dipte güçlü alıcı emilimi' : recentTop ? 'Tepede satıcı baskısı' : bull ? 'Alıcılar hacimde üstün' : bear ? 'Satıcılar hacimde üstün' : 'Alım-satım akışı dengede',
        lastSignalText: fp.lastFlowSignal ? mapActionLabel(fp.lastFlowSignal.type) : null,
      };
    }
    case 'NQ_MOMENTUM_VECTOR': {
      const mv = overlays.nqSuite.momentumVector;
      const mPct = mv.currentM * 100;
      const vel = mv.currentVelocity;
      const acc = mv.currentAccel ?? 0;
      const dipTurn = mPct <= -45 && vel > 0.04 && acc > 0 && !adxBearTrend;
      const topTurn = mPct >= 45 && vel < -0.04 && acc < 0 && !adxBullTrend;
      const verdict = dipTurn
        ? 'Dip · Toparlanıyor'
        : topTurn
        ? 'Tepe · Zayıflıyor'
        : mPct >= 15 && (!adxBearTrend || vel > 0.05)
        ? 'Yükseliş'
        : mPct <= -15
        ? 'Düşüş'
        : 'Nötr · Bekle';
      const tone = verdict === 'Dip · Toparlanıyor' || verdict === 'Yükseliş' ? 'BULL' : verdict === 'Tepe · Zayıflıyor' || verdict === 'Düşüş' ? 'BEAR' : 'NEUTRAL';
      const pct = clampPct(52 + Math.min(40, Math.abs(mPct) * 0.65));
      return {
        verdict,
        tone,
        strengthPct: pct,
        detail: dipTurn ? 'Dip bölgesinden ivme yukarı dönüyor' : topTurn ? 'Tepe bölgesinde ivme aşağı dönüyor' : tone === 'BULL' ? 'Yukarı yönlü ivme hakim' : tone === 'BEAR' ? 'Aşağı yönlü baskı hakim' : 'İvme yatay · yön bekleniyor',
        lastSignalText: mv.lastAction ? mapActionLabel(mv.lastAction.type) : null,
      };
    }
    case 'NQ_DIVERGENCE_GRAPH': {
      const ev = overlays.nqSuite.divergenceGraph.lastEvent;
      if (!ev) {
        return { verdict: 'Nötr · Bekle', tone: 'NEUTRAL', strengthPct: 50, detail: 'Dip/Tepe uyumsuzluğu bekleniyor', lastSignalText: null };
      }
      const bull = ev.kind.includes('BULL');
      const pct = clampPct(ev.strength > 1 ? ev.strength : ev.lagBars <= 4 ? 84 : 72);
      return {
        verdict: bull ? 'Dip · Toparlanıyor' : 'Tepe · Zayıflıyor',
        tone: bull ? 'BULL' : 'BEAR',
        strengthPct: pct,
        detail: bull ? 'Dip uyumsuzluğu · toparlanma sinyali' : 'Tepe uyumsuzluğu · zayıflama sinyali',
        lastSignalText: bull ? 'Dip · Toparlanıyor' : 'Tepe · Zayıflıyor',
      };
    }
    case 'NQ_PRESSURE_RADAR': {
      const pr = overlays.nqSuite.pressureRadar;
      const reg = pr.oiPriceRegime;
      const bull = reg.startsWith('FİYAT↑ / OI↑') || (pr.fundingRatePct !== null && pr.fundingRatePct < -0.025 && (pr.takerBuySellRatio ?? 1) >= 1.05);
      const bear = reg.startsWith('FİYAT↓ / OI↑') || (pr.fundingRatePct !== null && pr.fundingRatePct > 0.045 && (pr.takerBuySellRatio ?? 1) <= 0.95);
      const pct = clampPct(Math.max(54, Math.min(92, pr.completenessPct * 0.72 + (bull || bear ? 18 : 0))));
      return {
        verdict: reg === 'VERİ YOK' ? 'Veri Yetersiz' : bull ? 'Alım Baskısı' : bear ? 'Satış Baskısı' : 'Dengeli',
        tone: bull ? 'BULL' : bear ? 'BEAR' : 'WARN',
        strengthPct: reg === 'VERİ YOK' ? 50 : pct,
        detail: reg === 'VERİ YOK' ? 'Türev verisi bekleniyor' : bull ? 'Pozisyonlar yukarı yönü destekliyor' : bear ? 'Pozisyonlar aşağı baskıyı gösteriyor' : 'Pozisyon ve fonlama dengeli',
        lastSignalText: null,
      };
    }
    case 'NQ_IMPULSE_COMPRESSION': {
      const ic = overlays.nqSuite.impulseCompression;
      const score = Math.round(ic.currentComposite * 100);
      const icSeries = ic.series ?? [];
      const lastIc = icSeries.length > 0 ? icSeries[icSeries.length - 1] : null;
      const acc = lastIc?.acc ?? 0;
      const isSqueeze = ic.currentPhase === 'SIKIŞMA';
      const dipTurn = score <= -65 && acc > 0.3 && !adxBearTrend;
      const topTurn = score >= 65 && acc < -0.3 && !adxBullTrend;
      const verdict = isSqueeze
        ? 'Sıkışma · Bekle'
        : dipTurn
        ? 'Dip · Toparlanıyor'
        : topTurn
        ? 'Tepe · Zayıflıyor'
        : score >= 25
        ? 'Yukarı Kırılım'
        : score <= -25
        ? 'Aşağı Kırılım'
        : 'Nötr · Bekle';
      const tone = isSqueeze ? 'WARN' : verdict === 'Dip · Toparlanıyor' || verdict === 'Yukarı Kırılım' ? 'BULL' : verdict === 'Tepe · Zayıflıyor' || verdict === 'Aşağı Kırılım' ? 'BEAR' : 'NEUTRAL';
      const pct = clampPct(54 + Math.min(38, Math.abs(score) * 0.55));
      return {
        verdict,
        tone,
        strengthPct: pct,
        detail: isSqueeze ? 'Fiyat sıkıştı · sert hareket yaklaşıyor' : dipTurn ? 'Dipten yukarı ivme doğuyor' : topTurn ? 'Tepeden aşağı dönüş ivmesi' : tone === 'BULL' ? 'Yukarı hareket hızlanıyor' : tone === 'BEAR' ? 'Aşağı hareket hızlanıyor' : 'Hareket sakin',
        lastSignalText: ic.lastSignal ? mapActionLabel(ic.lastSignal.type) : null,
      };
    }
    case 'NQ_PROBABILITY_COMPASS': {
      const pc = overlays.nqSuite.probabilityCompass;
      if (pc.isInsufficientSample || pc.currentPNetWin === null) {
        return { verdict: 'Veri Yetersiz', tone: 'WARN', strengthPct: 50, detail: 'Benzer geçmiş örnek az · bekle', lastSignalText: null };
      }
      const long = overlays.nqSuite.momentumVector.currentM >= 0;
      const pct = clampPct(pc.currentPNetWin * 100);
      return {
        verdict: long ? 'Yükseliş Eğilimi' : 'Düşüş Eğilimi',
        tone: long ? 'BULL' : 'BEAR',
        strengthPct: pct,
        detail: long ? 'Benzer geçmiş yapılarda yukarı yön baskın' : 'Benzer geçmiş yapılarda aşağı yön baskın',
        lastSignalText: null,
      };
    }
    default:
      return null;
  }
}
