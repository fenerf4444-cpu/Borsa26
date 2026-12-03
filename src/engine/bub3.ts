import { Bub3Point, Bub3Summary, Candle } from '../types/nexus';
import {
  SeriesArrays,
  calcADX,
  calcATR,
  calcCMF,
  calcCVD,
  calcEMA,
  calcMACD,
  calcMFI,
  calcOBV,
  calcRSI,
  calcRVOL,
  calcStochRSI,
  calcSupertrend,
  candlesToArrays,
  detectDivergence,
} from './indicators';

function clamp100(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-100, Math.min(100, v));
}

export function computeBub3(
  candles: Candle[],
  arrays?: SeriesArrays,
  smoothing = 3,
  minBarsBetween = 10
): Bub3Summary {
  const arr = arrays || candlesToArrays(candles);
  const n = arr.n;
  if (n < 30) {
    return {
      series: [],
      currentValue: 0,
      stateLabel: 'NÖTR',
      lastAlert: null,
    };
  }

  const effectiveMinGap = Math.max(10, minBarsBetween);
  const rsi = calcRSI(arr.close, 14);
  const stoch = calcStochRSI(arr.close, 14, 14, 3, 3);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const obv = calcOBV(arr.close, arr.volume);
  const obvEma = calcEMA(obv, 10);
  const { delta: cvdDelta } = calcCVD(arr.volume, arr.takerBuy);
  const rvol = calcRVOL(arr.volume, 20);
  const mfi = calcMFI(arr.high, arr.low, arr.close, arr.volume, 14);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const divRsi = detectDivergence(arr.high, arr.low, rsi, 3);

  const rawBub3 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const cRsi = clamp100((rsi[i] - 50) * 2.2);
    const cStoch = clamp100(((stoch.k[i] + stoch.d[i]) * 0.5 - 50) * 2.0);
    const atrSafe = Math.max(atr[i], arr.close[i] * 0.0005, 1e-9);
    const cMacd = clamp100(Math.tanh((macd.hist[i] / atrSafe) * 2.2) * 100);
    const obvSlopeRaw = i >= 3 ? (obv[i] - obvEma[i]) / Math.max(arr.volume[i] * 3, 1e-9) : 0;
    const cObv = clamp100(Math.tanh(obvSlopeRaw) * 100);
    const dir = arr.close[i] >= arr.open[i] ? 1 : -1;
    const cRvol = clamp100(dir * Math.min(100, Math.max(0, (rvol[i] - 0.8) * 45)));
    const cMfiCmf = clamp100((mfi[i] - 50) * 1.4 + cmf[i] * 70);

    rawBub3[i] =
      cRsi * 0.28 +
      cStoch * 0.24 +
      cMacd * 0.20 +
      cObv * 0.10 +
      cRvol * 0.06 +
      cMfiCmf * 0.12;
  }

  const bub3Smooth = calcEMA(rawBub3, Math.max(1, smoothing));
  const series: Bub3Point[] = [];
  let lastSignalBar = -999;
  let lastSignalType: 'DİP' | 'TEPE' | null = null;
  let lastAlert: Bub3Summary['lastAlert'] = null;

  for (let i = 0; i < n; i++) {
    const stochK = clamp100((stoch.k[i] - 50) * 2);
    const prevStochK = i > 0 ? clamp100((stoch.k[i - 1] - 50) * 2) : stochK;
    const stochD = clamp100((stoch.d[i] - 50) * 2);
    const macdHist = macd.hist[i];
    const macdSlopeUp = i > 0 ? macdHist > macd.hist[i - 1] : false;
    const macdSlopeDown = i > 0 ? macdHist < macd.hist[i - 1] : false;

    const adxBear = (adxRes.adx[i] ?? 18) >= 24 && (adxRes.diMinus[i] ?? 20) > (adxRes.diPlus[i] ?? 20) * 1.25 && arr.close[i] < ema21[i];
    const adxBull = (adxRes.adx[i] ?? 18) >= 24 && (adxRes.diPlus[i] ?? 20) > (adxRes.diMinus[i] ?? 20) * 1.25 && arr.close[i] > ema21[i];
    const bearTrend = (st.direction[i] === -1 && ema21[i] < ema50[i] && arr.close[i] < ema50[i]) || adxBear;
    const bullTrend = (st.direction[i] === 1 && ema21[i] > ema50[i] && arr.close[i] > ema50[i]) || adxBull;
    const range = Math.max(arr.high[i] - arr.low[i], 1e-9);
    const closePos = (arr.close[i] - arr.low[i]) / range;

    const obvUp = obv[i] > obvEma[i] && cvdDelta[i] > 0;
    const obvDown = obv[i] < obvEma[i] && cvdDelta[i] < 0;

    let signal: 'DİP' | 'TEPE' | null = null;
    let strength = 0;

    const isClosed = candles[i]?.isClosed ?? true;
    const canPlace = isClosed && i >= 32 && i - lastSignalBar >= effectiveMinGap;

    if (canPlace) {
      const val = bub3Smooth[i];
      const stochCrossUp = prevStochK <= stochD && stochK > stochD;
      const stochCrossDown = prevStochK >= stochD && stochK < stochD;

      const dipAllowed =
        !bearTrend || (val <= -46 && obvUp && arr.close[i] > arr.open[i] && closePos >= 0.58);
      const topAllowed =
        !bullTrend || (val >= 46 && obvDown && arr.close[i] < arr.open[i] && closePos <= 0.42);

      if (
        val <= -34 &&
        (stochCrossUp || (stochK > prevStochK && stochK < -30)) &&
        macdSlopeUp &&
        (obv[i] >= obvEma[i] || cvdDelta[i] > 0) &&
        dipAllowed
      ) {
        if (lastSignalType !== 'DİP' || i - lastSignalBar >= effectiveMinGap * 2) {
          signal = 'DİP';
          let score = 60;
          if (val <= -50) score += 12;
          if (stochCrossUp) score += 8;
          if (rvol[i] >= 1.2) score += 8;
          if (divRsi.bullish && i >= n - 12) score += 10;
          strength = Math.min(100, Math.round(score));
        }
      } else if (
        val >= 34 &&
        (stochCrossDown || (stochK < prevStochK && stochK > 30)) &&
        macdSlopeDown &&
        (obv[i] <= obvEma[i] || cvdDelta[i] < 0) &&
        topAllowed
      ) {
        if (lastSignalType !== 'TEPE' || i - lastSignalBar >= effectiveMinGap * 2) {
          signal = 'TEPE';
          let score = 60;
          if (val >= 50) score += 12;
          if (stochCrossDown) score += 8;
          if (rvol[i] >= 1.2) score += 8;
          if (divRsi.bearish && i >= n - 12) score += 10;
          strength = Math.min(100, Math.round(score));
        }
      }
    }

    if (signal) {
      lastSignalBar = i;
      lastSignalType = signal;
      lastAlert = {
        type: signal,
        time: arr.time[i],
        strength,
        price: arr.close[i],
      };
    }

    series.push({
      time: arr.time[i],
      bub3: Number(bub3Smooth[i].toFixed(2)),
      stochK: Number(stochK.toFixed(2)),
      macdHist: Number(macdHist.toFixed(6)),
      signal,
      strength,
      confirmLagBars: 1,
    });
  }

  const currentValue = Math.round(bub3Smooth[n - 1]);
  const stateLabel: Bub3Summary['stateLabel'] =
    currentValue >= 35 ? 'AŞIRI ALIM' : currentValue <= -35 ? 'AŞIRI SATIM' : 'NÖTR';

  return {
    series,
    currentValue,
    stateLabel,
    lastAlert,
  };
}
