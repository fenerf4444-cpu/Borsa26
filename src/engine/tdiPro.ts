import { Candle, TdiDivergenceType, TdiProPoint, TdiProSummary } from '../types/nexus';
import {
  SeriesArrays,
  calcADX,
  calcATR,
  calcCVD,
  calcEMA,
  calcOBV,
  calcRSI,
  calcRVOL,
  calcSMA,
  calcSupertrend,
  candlesToArrays,
} from './indicators';

function rollingStdev(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n);
  if (n === 0 || period <= 1) return out;

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    const len = i - start + 1;
    let sum = 0;
    for (let j = start; j <= i; j++) sum += src[j];
    const mean = sum / len;
    let sq = 0;
    for (let j = start; j <= i; j++) {
      const d = src[j] - mean;
      sq += d * d;
    }
    out[i] = Math.sqrt(sq / len);
  }
  return out;
}

function clampRsi(v: number): number {
  if (!Number.isFinite(v)) return 50;
  return Math.max(1, Math.min(99, v));
}

export interface TdiProConfig {
  rsiPeriod?: number;
  bandLength?: number;
  fastPlPeriod?: number;
  tslPeriod?: number;
  bandMult?: number;
  lbL?: number;
  lbR?: number;
  minBarsBetweenSignals?: number;
}

/**
 * NEXUS TDI Pro — Clean, Zero-Repaint, Trend-Harmonized TDI + Tepe/Dip & Bull/Bear.
 *
 * Strictly enforces:
 * - Single shared marker cooldown (>= 14 bars between ANY marker) so DİP and BULL never collide.
 * - Trend-aware gating (EMA21/EMA50 + Supertrend) so mid-crash dead-cat bounces are NOT marked DİP/BULL.
 */
export function computeTdiPro(
  candles: Candle[],
  arrays?: SeriesArrays,
  cfg?: TdiProConfig
): TdiProSummary {
  const arr = arrays || candlesToArrays(candles);
  const n = arr.n;
  if (n < 40) {
    return {
      series: [],
      currentPl: 50,
      currentTsl: 50,
      currentMbl: 50,
      currentVbHigh: 65,
      currentVbLow: 35,
      stateLabel: 'NÖTR',
      recentDivergence: null,
      lastSignal: null,
    };
  }

  const rsiPeriod = cfg?.rsiPeriod ?? 14;
  const bandLength = cfg?.bandLength ?? 34;
  const fastPlPeriod = cfg?.fastPlPeriod ?? 2;
  const tslPeriod = cfg?.tslPeriod ?? 7;
  const bandMult = cfg?.bandMult ?? 1.6185;
  const lbL = cfg?.lbL ?? 5;
  const lbR = cfg?.lbR ?? 3;
  const minMarkerGap = Math.max(12, cfg?.minBarsBetweenSignals ?? 14);

  const rsi = calcRSI(arr.close, rsiPeriod);
  const mbl = calcSMA(rsi, bandLength);
  const stdev = rollingStdev(rsi, bandLength);
  const rsiPl = calcEMA(rsi, fastPlPeriod);
  const tsl = calcSMA(rsi, tslPeriod);

  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const obv = calcOBV(arr.close, arr.volume);
  const obvEma = calcEMA(obv, 10);
  const { delta: cvdDelta } = calcCVD(arr.volume, arr.takerBuy);
  const rvol = calcRVOL(arr.volume, 20);

  const vbHigh = new Float64Array(n);
  const vbLow = new Float64Array(n);
  const vbWidthArr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const offs = bandMult * stdev[i];
    vbHigh[i] = clampRsi(mbl[i] + offs);
    vbLow[i] = clampRsi(mbl[i] - offs);
    vbWidthArr[i] = Math.max(0, vbHigh[i] - vbLow[i]);
  }
  const avgVbWidthArr = calcSMA(vbWidthArr, bandLength);

  interface PivotPoint {
    idx: number;
    price: number;
    pl: number;
  }
  const pivotLows: PivotPoint[] = [];
  const pivotHighs: PivotPoint[] = [];

  const series: TdiProPoint[] = new Array(n);
  let lastAnyMarkerBar = -999;
  let lastDivBar = -999;
  let lastDivType: TdiDivergenceType | null = null;
  let lastSigBar = -999;
  let lastSigType: 'DİP' | 'TEPE' | null = null;

  let recentDivergence: TdiProSummary['recentDivergence'] = null;
  let lastSignal: TdiProSummary['lastSignal'] = null;

  for (let i = 0; i < n; i++) {
    const isClosed = candles[i]?.isClosed ?? true;
    let divergence: TdiDivergenceType | null = null;
    let divergenceStrength = 0;
    let signal: 'DİP' | 'TEPE' | null = null;
    let signalStrength = 0;

    const adxBear = (adxRes.adx[i] ?? 18) >= 24 && (adxRes.diMinus[i] ?? 20) > (adxRes.diPlus[i] ?? 20) * 1.25 && arr.close[i] < ema21[i];
    const adxBull = (adxRes.adx[i] ?? 18) >= 24 && (adxRes.diPlus[i] ?? 20) > (adxRes.diMinus[i] ?? 20) * 1.25 && arr.close[i] > ema21[i];
    const bearTrend = (st.direction[i] === -1 && ema21[i] < ema50[i]) || adxBear;
    const bullTrend = (st.direction[i] === 1 && ema21[i] > ema50[i]) || adxBull;
    const candleRange = Math.max(arr.high[i] - arr.low[i], 1e-9);
    const closePos = (arr.close[i] - arr.low[i]) / candleRange;
    const cvd3 =
      cvdDelta[i] +
      (i > 0 ? cvdDelta[i - 1] : 0) +
      (i > 1 ? cvdDelta[i - 2] : 0);
    const vbWidthNow = vbWidthArr[i];
    const avgVbWidth = Math.max(15, avgVbWidthArr[i] || 18);
    const vbRatio = vbWidthNow / avgVbWidth;
    const isLowVbSqueeze = vbWidthNow < 11.5 || (vbWidthNow < 14 && vbRatio < 0.72);
    const vbStrengthMult =
      vbWidthNow < 11 ? 0.68 : vbWidthNow < 14.5 ? 0.84 : vbRatio >= 1.12 ? 1.08 : 1.0;

    // 1. Causal Swing Pivot Confirmation at p = i - lbR
    const p = i - lbR;
    if (isClosed && p >= Math.max(bandLength, lbL + 2) && i < n) {
      const atrSafe = Math.max(atr[p], arr.close[p] * 0.001, 1e-9);

      let isPivotLow = true;
      let winMaxHigh = arr.high[p];
      let minPlWin = rsiPl[p];
      for (let k = p - lbL; k <= p + lbR; k++) {
        if (arr.high[k] > winMaxHigh) winMaxHigh = arr.high[k];
        if (rsiPl[k] < minPlWin) minPlWin = rsiPl[k];
        if (k !== p && arr.low[k] <= arr.low[p]) isPivotLow = false;
      }
      const lowProminence = winMaxHigh - arr.low[p];
      if (isPivotLow && lowProminence >= atrSafe * 0.7) {
        const curLowPt: PivotPoint = { idx: p, price: arr.low[p], pl: Math.min(rsiPl[p], minPlWin) };
        const sameBullCooldown = lastDivType === 'BULL' || lastDivType === 'H-BULL' ? minMarkerGap * 2 : minMarkerGap;

        if (pivotLows.length > 0 && i - lastAnyMarkerBar >= minMarkerGap && i - lastDivBar >= sameBullCooldown) {
          for (let j = pivotLows.length - 1; j >= 0; j--) {
            const prev = pivotLows[j];
            const dist = p - prev.idx;
            if (dist < 7) continue;
            if (dist > 55) break;

            const curlUp = rsiPl[i] > rsiPl[i - 1] && rsiPl[i] >= curLowPt.pl + 1.8 && rsiPl[i] > tsl[i];
            const flowSupport = obv[i] > obvEma[i] && cvd3 > 0;

            // In an active bear trend, require reclaiming EMA21 or genuine MBL cross + strong flow
            const trendGuardBull =
              !bearTrend ||
              (arr.close[i] > ema21[i] && flowSupport) ||
              (rsiPl[i] > mbl[i] && flowSupport && closePos >= 0.65);

            const priceLL = curLowPt.price < prev.price - atrSafe * 0.15;
            const plHL = curLowPt.pl > prev.pl + 4.5;
            const prevWasOversold = prev.pl <= Math.max(38, vbLow[prev.idx] + 3);

            if (priceLL && plHL && prevWasOversold && curlUp && trendGuardBull) {
              divergence = 'BULL';
              const deltaPl = curLowPt.pl - prev.pl;
              divergenceStrength = Math.min(
                98,
                Math.round(66 + Math.min(20, deltaPl * 1.4) + (rvol[i] >= 1.15 ? 6 : 0) + (flowSupport ? 6 : 0))
              );
              break;
            }

            // Hidden Bullish only when confirmed uptrend pulls back cleanly
            const priceHL = curLowPt.price > prev.price + atrSafe * 0.15;
            const plLL = curLowPt.pl < prev.pl - 4.5;
            if (bullTrend && priceHL && plLL && curLowPt.pl <= 52 && curlUp && arr.close[i] > ema50[i]) {
              divergence = 'H-BULL';
              const deltaPl = prev.pl - curLowPt.pl;
              divergenceStrength = Math.min(
                94,
                Math.round(62 + Math.min(18, deltaPl * 1.2) + (obv[i] > obvEma[i] ? 8 : 0))
              );
              break;
            }
          }
        }
        pivotLows.push(curLowPt);
        if (pivotLows.length > 16) pivotLows.shift();
      }

      let isPivotHigh = true;
      let winMinLow = arr.low[p];
      let maxPlWin = rsiPl[p];
      for (let k = p - lbL; k <= p + lbR; k++) {
        if (arr.low[k] < winMinLow) winMinLow = arr.low[k];
        if (rsiPl[k] > maxPlWin) maxPlWin = rsiPl[k];
        if (k !== p && arr.high[k] >= arr.high[p]) isPivotHigh = false;
      }
      const highProminence = arr.high[p] - winMinLow;
      if (isPivotHigh && highProminence >= atrSafe * 0.7) {
        const curHighPt: PivotPoint = { idx: p, price: arr.high[p], pl: Math.max(rsiPl[p], maxPlWin) };
        const sameBearCooldown = lastDivType === 'BEAR' || lastDivType === 'H-BEAR' ? minMarkerGap * 2 : minMarkerGap;

        if (!divergence && pivotHighs.length > 0 && i - lastAnyMarkerBar >= minMarkerGap && i - lastDivBar >= sameBearCooldown) {
          for (let j = pivotHighs.length - 1; j >= 0; j--) {
            const prev = pivotHighs[j];
            const dist = p - prev.idx;
            if (dist < 7) continue;
            if (dist > 55) break;

            const curlDown = rsiPl[i] < rsiPl[i - 1] && rsiPl[i] <= curHighPt.pl - 1.8 && rsiPl[i] < tsl[i];
            const flowResist = obv[i] < obvEma[i] && cvd3 < 0;

            const trendGuardBear =
              !bullTrend ||
              (arr.close[i] < ema21[i] && flowResist) ||
              (rsiPl[i] < mbl[i] && flowResist && closePos <= 0.35);

            const priceHH = curHighPt.price > prev.price + atrSafe * 0.15;
            const plLH = curHighPt.pl < prev.pl - 4.5;
            const prevWasOverbought = prev.pl >= Math.min(62, vbHigh[prev.idx] - 3);

            if (priceHH && plLH && prevWasOverbought && curlDown && trendGuardBear) {
              divergence = 'BEAR';
              const deltaPl = prev.pl - curHighPt.pl;
              divergenceStrength = Math.min(
                98,
                Math.round(66 + Math.min(20, deltaPl * 1.4) + (rvol[i] >= 1.15 ? 6 : 0) + (flowResist ? 6 : 0))
              );
              break;
            }

            const priceLH = curHighPt.price < prev.price - atrSafe * 0.15;
            const plHH = curHighPt.pl > prev.pl + 4.5;
            if (bearTrend && priceLH && plHH && curHighPt.pl >= 48 && curlDown && arr.close[i] < ema50[i]) {
              divergence = 'H-BEAR';
              const deltaPl = curHighPt.pl - prev.pl;
              divergenceStrength = Math.min(
                94,
                Math.round(62 + Math.min(18, deltaPl * 1.2) + (obv[i] < obvEma[i] ? 8 : 0))
              );
              break;
            }
          }
        }
        pivotHighs.push(curHighPt);
        if (pivotHighs.length > 16) pivotHighs.shift();
      }
    }

    if (divergence) {
      lastAnyMarkerBar = i;
      lastDivBar = i;
      lastDivType = divergence;
      recentDivergence = {
        type: divergence,
        time: arr.time[i],
        barsAgo: n - 1 - i,
        strength: divergenceStrength,
        price: arr.close[i],
      };
    }

    // 2. Smart DİP & TEPE Signals (strictly non-overlapping with divergences via lastAnyMarkerBar + VB width filter)
    if (!divergence && isClosed && i >= bandLength + 2 && i - lastAnyMarkerBar >= minMarkerGap) {
      const plCur = rsiPl[i];
      const plPrev = rsiPl[i - 1];
      const tslCur = tsl[i];
      const tslPrev = tsl[i - 1];
      const mblCur = mbl[i];
      const vbH = vbHigh[i];
      const vbL = vbLow[i];

      const crossUp = plPrev <= tslPrev && plCur > tslCur;
      const crossDown = plPrev >= tslPrev && plCur < tslCur;
      const obvBull = obv[i] > obvEma[i] && cvd3 > 0;
      const obvBear = obv[i] < obvEma[i] && cvd3 < 0;

      // Filter weak mid-band triggers when Market Volatility Band (VB) is compressed
      const vbGateBull = !isLowVbSqueeze || plPrev <= vbLow[i - 1] - 1.5;
      const vbGateBear = !isLowVbSqueeze || plPrev >= vbHigh[i - 1] + 1.5;

      // DİP: In bear trend, require genuine reversal candle + positive OBV/CVD or deep <30 oversold snapback
      const oversoldDip =
        vbGateBull &&
        crossUp &&
        Math.min(plPrev, tslCur) <= Math.max(35, vbL + 2) &&
        closePos >= 0.5 &&
        (!bearTrend || (obvBull && arr.close[i] > arr.open[i]));

      const trendBounceDip =
        !isLowVbSqueeze &&
        crossUp &&
        bullTrend &&
        mblCur >= 49 &&
        tslCur >= mblCur - 2 &&
        plCur <= 58 &&
        obvBull &&
        closePos >= 0.55;

      if ((oversoldDip || trendBounceDip) && (lastSigType !== 'DİP' || i - lastSigBar >= minMarkerGap + 6)) {
        signal = 'DİP';
        let sc = oversoldDip ? 68 : 64;
        if (plPrev <= vbLow[i - 1]) sc += 10;
        if (plPrev <= 28) sc += 8;
        if (obvBull) sc += 6;
        if (rvol[i] >= 1.2) sc += 6;
        signalStrength = Math.min(98, Math.max(45, Math.round(sc * vbStrengthMult)));
      } else {
        const overboughtTop =
          vbGateBear &&
          crossDown &&
          Math.max(plPrev, tslCur) >= Math.min(65, vbH - 2) &&
          closePos <= 0.5 &&
          (!bullTrend || (obvBear && arr.close[i] < arr.open[i]));

        const trendRejectTop =
          !isLowVbSqueeze &&
          crossDown &&
          bearTrend &&
          mblCur <= 51 &&
          tslCur <= mblCur + 2 &&
          plCur >= 42 &&
          obvBear &&
          closePos <= 0.45;

        if ((overboughtTop || trendRejectTop) && (lastSigType !== 'TEPE' || i - lastSigBar >= minMarkerGap + 6)) {
          signal = 'TEPE';
          let sc = overboughtTop ? 68 : 64;
          if (plPrev >= vbHigh[i - 1]) sc += 10;
          if (plPrev >= 72) sc += 8;
          if (obvBear) sc += 6;
          if (rvol[i] >= 1.2) sc += 6;
          signalStrength = Math.min(98, Math.max(45, Math.round(sc * vbStrengthMult)));
        }
      }
    }

    if (signal) {
      lastAnyMarkerBar = i;
      lastSigBar = i;
      lastSigType = signal;
      lastSignal = {
        type: signal,
        time: arr.time[i],
        barsAgo: n - 1 - i,
        strength: signalStrength,
        price: arr.close[i],
      };
    }

    series[i] = {
      time: arr.time[i],
      rsi: Number(clampRsi(rsi[i]).toFixed(2)),
      rsiPl: Number(clampRsi(rsiPl[i]).toFixed(2)),
      tsl: Number(clampRsi(tsl[i]).toFixed(2)),
      mbl: Number(clampRsi(mbl[i]).toFixed(2)),
      vbHigh: Number(vbHigh[i].toFixed(2)),
      vbLow: Number(vbLow[i].toFixed(2)),
      vbWidth: Number(vbWidthNow.toFixed(2)),
      divergence,
      divergenceStrength,
      signal,
      signalStrength,
    };
  }

  const last = series[n - 1];
  if (recentDivergence) {
    recentDivergence.barsAgo = series.length - 1 - series.findIndex((p) => p.time === recentDivergence!.time);
  }
  if (lastSignal) {
    lastSignal.barsAgo = series.length - 1 - series.findIndex((p) => p.time === lastSignal!.time);
  }

  let stateLabel: TdiProSummary['stateLabel'] = 'NÖTR';
  if (last.rsiPl >= Math.max(68, last.vbHigh - 1.5)) stateLabel = 'AŞIRI ALIM';
  else if (last.rsiPl <= Math.min(32, last.vbLow + 1.5)) stateLabel = 'AŞIRI SATIM';
  else if (last.rsiPl > last.tsl && last.rsiPl > last.mbl && last.mbl >= 50) stateLabel = 'GÜÇLÜ BOĞA';
  else if (last.rsiPl > last.tsl) stateLabel = 'POZİTİF';
  else if (last.rsiPl < last.tsl && last.rsiPl < last.mbl) stateLabel = 'NEGATİF';

  const lastVbWidth = last.vbWidth ?? Number((last.vbHigh - last.vbLow).toFixed(2));
  const lastAvgVb = Math.max(15, avgVbWidthArr[n - 1] || 18);
  const vbVolatilityQuality: TdiProSummary['vbVolatilityQuality'] =
    lastVbWidth < 13.5 || lastVbWidth / lastAvgVb < 0.75
      ? 'DÜŞÜK'
      : lastVbWidth >= 24 || lastVbWidth / lastAvgVb >= 1.18
      ? 'YÜKSEK'
      : 'NORMAL';

  return {
    series,
    currentPl: last.rsiPl,
    currentTsl: last.tsl,
    currentMbl: last.mbl,
    currentVbHigh: last.vbHigh,
    currentVbLow: last.vbLow,
    currentVbWidth: lastVbWidth,
    vbVolatilityQuality,
    stateLabel,
    recentDivergence,
    lastSignal,
  };
}
