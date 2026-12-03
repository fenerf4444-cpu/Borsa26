import {
  Candle,
  EarlyPulsePhase,
  EarlyPulsePoint,
  EarlyPulseSummary,
} from '../types/nexus';
import {
  SeriesArrays,
  calcADX,
  calcATR,
  calcCVD,
  calcConnorsRSI,
  calcEMA,
  calcMACD,
  calcOBV,
  calcParkinsonVolatility,
  calcRSI,
  calcRVOL,
  calcStochRSI,
  calcSupertrend,
  candlesToArrays,
} from './indicators';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(min, Math.min(max, v));
}

export function computeDynamicAtrSeries(
  arr: SeriesArrays,
  atr: Float64Array,
  parkinson: Float64Array
): { dynamicAtr: Float64Array; parkinsonRatio: Float64Array } {
  const n = arr.n;
  const dynamicAtr = new Float64Array(n);
  const parkinsonRatio = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const atrPct = arr.close[i] > 0 ? (atr[i] / arr.close[i]) * 100 : 0.1;
    const ratio = parkinson[i] / Math.max(atrPct, 0.05);
    parkinsonRatio[i] = clamp(ratio, 0.5, 2.2);
    const scale = clamp(0.68 + 0.32 * parkinsonRatio[i], 0.85, 1.45);
    dynamicAtr[i] = atr[i] * scale;
  }
  return { dynamicAtr, parkinsonRatio };
}

export function computeEarlyPulse(
  candles: Candle[],
  arrays?: SeriesArrays,
  macroBiasNorm = 0
): EarlyPulseSummary {
  const arr = arrays || candlesToArrays(candles);
  const n = arr.n;
  if (n < 35) {
    return {
      series: [],
      currentValue: 0,
      currentSignalLine: 0,
      leadImpulse: 0,
      phase: 'DENGE',
      forecastText: 'Yeterli mum verisi bekleniyor',
      lastSignal: null,
    };
  }

  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const parkinson = calcParkinsonVolatility(arr.high, arr.low, 20);
  const { dynamicAtr, parkinsonRatio } = computeDynamicAtrSeries(arr, atr, parkinson);

  const macd = calcMACD(arr.close, 12, 26, 9);
  const rsi = calcRSI(arr.close, 14);
  const crsi = calcConnorsRSI(arr.close, 3, 2, 100);
  const stoch = calcStochRSI(arr.close, 14, 14, 3, 3);
  const obv = calcOBV(arr.close, arr.volume);
  const obvEma12 = calcEMA(obv, 12);
  const { delta: cvdDelta } = calcCVD(arr.volume, arr.takerBuy);
  const rvol = calcRVOL(arr.volume, 20);

  const rawPulse = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dAtrSafe = Math.max(dynamicAtr[i], arr.close[i] * 0.0005, 1e-9);
    const macdAccel = i > 0 ? macd.hist[i] - macd.hist[i - 1] : 0;
    const macdComponent = clamp(
      Math.tanh((macd.hist[i] / dAtrSafe) * 1.9 + (macdAccel / dAtrSafe) * 2.6) * 100,
      -100,
      100
    );
    const crsiCurl = i > 0 ? crsi[i] - crsi[i - 1] : 0;
    const crsiHook =
      crsi[i] <= 20 && crsiCurl > 0
        ? (25 - crsi[i]) * 2.2
        : crsi[i] >= 80 && crsiCurl < 0
        ? -(crsi[i] - 75) * 2.2
        : (crsi[i] - 50) * 1.1;
    const rsiComponent = clamp((rsi[i] - 50) * 1.7 + crsiHook * 0.45, -100, 100);
    const stochPhase = clamp((stoch.k[i] - 50) * 1.35 + (stoch.k[i] - stoch.d[i]) * 1.5, -100, 100);

    const obvSpread = (obv[i] - obvEma12[i]) / Math.max(arr.volume[i] * 3, 1e-9);
    const cvd3 =
      cvdDelta[i] + (i > 0 ? cvdDelta[i - 1] : 0) + (i > 1 ? cvdDelta[i - 2] : 0);
    const cvdRatio = cvd3 / Math.max(arr.volume[i] * 2.5, 1e-9);
    const flowBias = clamp(Math.tanh(obvSpread * 1.6 + cvdRatio * 1.4), -1, 1);

    const coreMomentum = macdComponent * 0.34 + rsiComponent * 0.36 + stochPhase * 0.30;
    const agreesWithFlow = coreMomentum * flowBias > 0;
    const flowMultiplier = agreesWithFlow
      ? 1 + Math.min(0.24, Math.abs(flowBias) * 0.28)
      : 1 - Math.min(0.42, Math.abs(flowBias) * 0.45);
    const volDamping = parkinsonRatio[i] > 1.45 ? 0.88 : parkinsonRatio[i] < 0.85 ? 1.08 : 1.0;
    const macroTilt = clamp(macroBiasNorm * 8, -8, 8);

    rawPulse[i] = clamp(coreMomentum * flowMultiplier * volDamping + flowBias * 18 + macroTilt, -100, 100);
  }

  const composite = calcEMA(rawPulse, 3);
  const signalLine = calcEMA(composite, 7);

  const series: EarlyPulsePoint[] = new Array(n);
  let lastSigBar = -999;
  let lastSigType: 'DİP' | 'TEPE' | 'ÖN AL' | 'ÖN SAT' | null = null;
  let lastSignal: EarlyPulseSummary['lastSignal'] = null;

  for (let i = 0; i < n; i++) {
    const comp = composite[i];
    const sig = signalLine[i];
    const prevComp = i > 0 ? composite[i - 1] : comp;
    const prevSig = i > 0 ? signalLine[i - 1] : sig;
    const leadImpulse = clamp((comp - sig) * 1.35 + (comp - prevComp) * 1.75, -50, 50);

    const isClosed = candles[i]?.isClosed ?? true;
    let marker: 'DİP' | 'TEPE' | 'ÖN AL' | 'ÖN SAT' | null = null;
    let strength = 0;

    if (isClosed && i >= 32 && i - lastSigBar >= 10) {
      const crossUp = prevComp <= prevSig && comp > sig;
      const crossDown = prevComp >= prevSig && comp < sig;
      const zeroCrossUp = prevComp <= 4 && comp > 6 && comp > sig;
      const zeroCrossDown = prevComp >= -4 && comp < -6 && comp < sig;
      const obvBull = obv[i] > obvEma12[i] && (cvdDelta[i] > 0 || obv[i] > obv[Math.max(0, i - 1)]);
      const obvBear = obv[i] < obvEma12[i] && (cvdDelta[i] < 0 || obv[i] < obv[Math.max(0, i - 1)]);
      const adxBear = (adxRes.adx[i] ?? 18) >= 24 && (adxRes.diMinus[i] ?? 20) > (adxRes.diPlus[i] ?? 20) * 1.25 && arr.close[i] < ema21[i];
      const adxBull = (adxRes.adx[i] ?? 18) >= 24 && (adxRes.diPlus[i] ?? 20) > (adxRes.diMinus[i] ?? 20) * 1.25 && arr.close[i] > ema21[i];
      const bearTrend = (st.direction[i] === -1 && ema21[i] < ema50[i]) || adxBear;
      const bullTrend = (st.direction[i] === 1 && ema21[i] > ema50[i]) || adxBull;
      const barRange = Math.max(arr.high[i] - arr.low[i], atr[i] * 0.15, 1e-9);
      const closePos = (arr.close[i] - arr.low[i]) / barRange;
      const bullCandle = arr.close[i] > arr.open[i] && arr.close[i] > ema21[i] && closePos >= 0.52;
      const bearCandle = arr.close[i] < arr.open[i] && arr.close[i] < ema21[i] && closePos <= 0.48;
      const notFomoExhaustedBuy = !(rvol[i] >= 2.15 && (closePos < 0.48 || rsi[i] > 69));
      const notFomoExhaustedSell = !(rvol[i] >= 2.15 && (closePos > 0.52 || rsi[i] < 31));

      if (
        crossUp &&
        comp <= -24 &&
        leadImpulse > 3 &&
        notFomoExhaustedBuy &&
        (!bearTrend || (obvBull && bullCandle))
      ) {
        if (lastSigType !== 'DİP' || i - lastSigBar >= 18) {
          marker = comp <= -36 ? 'DİP' : 'ÖN AL';
          let sc = marker === 'DİP' ? 72 : 64;
          if (crsi[i] <= 24) sc += 10;
          if (obvBull) sc += 8;
          if (rvol[i] >= 1.15 && bullCandle) sc += 6;
          if (macroBiasNorm > 0.15) sc += 6;
          strength = Math.min(98, Math.round(sc));
        }
      } else if (
        zeroCrossUp &&
        leadImpulse >= 4.5 &&
        st.direction[i] === 1 &&
        obvBull &&
        bullCandle &&
        rsi[i] <= 65 &&
        notFomoExhaustedBuy
      ) {
        marker = 'ÖN AL';
        let sc = 68;
        if (ema21[i] >= ema50[i]) sc += 8;
        if (rvol[i] >= 1.15) sc += 7;
        if (macroBiasNorm > 0.15) sc += 6;
        strength = Math.min(96, Math.round(sc));
      } else if (
        crossDown &&
        comp >= 24 &&
        leadImpulse < -3 &&
        notFomoExhaustedSell &&
        (!bullTrend || (obvBear && bearCandle))
      ) {
        if (lastSigType !== 'TEPE' || i - lastSigBar >= 18) {
          marker = comp >= 36 ? 'TEPE' : 'ÖN SAT';
          let sc = marker === 'TEPE' ? 72 : 64;
          if (crsi[i] >= 76) sc += 10;
          if (obvBear) sc += 8;
          if (rvol[i] >= 1.15 && bearCandle) sc += 6;
          if (macroBiasNorm < -0.15) sc += 6;
          strength = Math.min(98, Math.round(sc));
        }
      } else if (
        zeroCrossDown &&
        leadImpulse <= -4.5 &&
        st.direction[i] === -1 &&
        obvBear &&
        bearCandle &&
        rsi[i] >= 33 &&
        notFomoExhaustedSell
      ) {
        marker = 'ÖN SAT';
        let sc = 68;
        if (ema21[i] <= ema50[i]) sc += 8;
        if (rvol[i] >= 1.15) sc += 7;
        if (macroBiasNorm < -0.15) sc += 6;
        strength = Math.min(96, Math.round(sc));
      }
    }

    if (marker) {
      lastSigBar = i;
      lastSigType = marker;
      lastSignal = {
        type: marker,
        time: arr.time[i],
        barsAgo: n - 1 - i,
        strength,
        price: arr.close[i],
      };
    }

    series[i] = {
      time: arr.time[i],
      composite: Number(comp.toFixed(2)),
      signalLine: Number(sig.toFixed(2)),
      leadImpulse: Number(leadImpulse.toFixed(2)),
      signal: marker,
      strength,
    };
  }

  const last = series[n - 1];
  if (lastSignal) {
    lastSignal.barsAgo = series.length - 1 - series.findIndex((p) => p.time === lastSignal!.time);
  }

  const adxLast = adxRes.adx[n - 1] ?? 18;
  const bearLast = adxLast >= 24 && (adxRes.diMinus[n - 1] ?? 20) > (adxRes.diPlus[n - 1] ?? 20) * 1.25 && arr.close[n - 1] < ema21[n - 1];
  const bullLast = adxLast >= 24 && (adxRes.diPlus[n - 1] ?? 20) > (adxRes.diMinus[n - 1] ?? 20) * 1.25 && arr.close[n - 1] > ema21[n - 1];

  let phase: EarlyPulsePhase = 'DENGE';
  let forecastText = 'Fiyat dengede — belirgin erken kırılım ivmesi yok.';

  if (last.composite <= -32 && last.leadImpulse >= 3 && (!bearLast || obv[n - 1] > obvEma12[n - 1])) {
    phase = 'DİP BİRİKİM';
    forecastText = 'Dipte birikim ve dönüş ivmesi güçleniyor — yukarı tepki öncüsü.';
  } else if (last.composite >= 32 && last.leadImpulse <= -3 && (!bullLast || obv[n - 1] < obvEma12[n - 1])) {
    phase = 'TEPE DAĞITIM';
    forecastText = 'Tepede momentum yorulması ve dağıtım — geri çekilme öncüsü.';
  } else if (last.composite > last.signalLine && last.leadImpulse >= 4 && !bearLast) {
    phase = 'YÜKSELİŞ ÖNCÜSÜ';
    forecastText = 'ATR·MACD·StochRSI·OBV uyumlu şekilde yukarı ivmeleniyor.';
  } else if (last.composite < last.signalLine && last.leadImpulse <= -4) {
    phase = 'DÜŞÜŞ ÖNCÜSÜ';
    forecastText = 'Bağlamlı momentum aşağı dönüyor — satış baskısı artabilir.';
  } else if (bearLast && last.composite < -10) {
    phase = 'DÜŞÜŞ ÖNCÜSÜ';
    forecastText = 'ADX düşüş trendi baskın — erken dip alımı için dönüş teyidi bekleniyor.';
  }

  return {
    series,
    currentValue: Math.round(last.composite),
    currentSignalLine: Math.round(last.signalLine),
    leadImpulse: Number(last.leadImpulse.toFixed(1)),
    phase,
    forecastText,
    lastSignal,
  };
}
