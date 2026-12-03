import {
  Candle,
  NqIchimokuFusionSummary,
  SubPanelConfluenceSummary,
  UtNadarayaComboSummary,
} from '../types/nexus';
import {
  SeriesArrays,
  calcADX,
  calcCMF,
  calcCVD,
  calcChoppiness,
  calcEMA,
  calcInverseFisherRSI,
  calcMFI,
  calcRVOL,
  calcSMA,
  calcSqueezeMomentum,
  calcVixFix,
  calcWaveTrend,
  candlesToArrays,
} from './indicators';

export interface SmartFlowPoint {
  time: number;
  flowLine: number; // -100..+100 composite institutional money flow
  cmfLine: number; // -100..+100 scaled CMF(20)
  mfiLine: number; // -100..+100 centered MFI(14)
  cvdPulse: number; // -50..+50 normalized CVD impulse
  signal: 'BİRİKİM' | 'DAĞITIM' | null;
  strength: number;
}

export interface SmartFlowSummary {
  series: SmartFlowPoint[];
  currentFlow: number;
  currentMfi: number;
  currentCmf: number;
  phase: 'GÜÇLÜ BİRİKİM' | 'BİRİKİM' | 'DENGE' | 'DAĞITIM' | 'GÜÇLÜ DAĞITIM';
  lastSignal: {
    type: 'BİRİKİM' | 'DAĞITIM';
    barsAgo: number;
    strength: number;
  } | null;
}

export interface QuantumTrendPoint {
  time: number;
  wt1: number;
  wt2: number;
  sqzHist: number;
  squeezeOn: boolean;
  fisherScaled: number;
  vixSpike: boolean;
  signal: 'PATLAMA ↑' | 'PATLAMA ↓' | 'VİX DİP' | null;
}

export interface QuantumTrendSummary {
  series: QuantumTrendPoint[];
  currentWt1: number;
  currentWt2: number;
  squeezeActive: boolean;
  phase: 'SIKIŞMA' | 'YUKARI PATLAMA' | 'AŞAĞI PATLAMA' | 'DİP TEPKİ' | 'NÖTR';
  lastSignal: {
    type: 'PATLAMA ↑' | 'PATLAMA ↓' | 'VİX DİP';
    barsAgo: number;
  } | null;
}

export interface MarketRegimeSubPoint {
  time: number;
  adx: number;
  diPlus: number;
  diMinus: number;
  chop: number;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(lo, Math.min(hi, v));
}

export function computeSmartFlowOscillator(
  candles: Candle[],
  arrays?: SeriesArrays
): SmartFlowSummary {
  const arr = arrays || candlesToArrays(candles);
  const n = arr.n;
  if (n < 25) {
    return {
      series: [],
      currentFlow: 0,
      currentMfi: 50,
      currentCmf: 0,
      phase: 'DENGE',
      lastSignal: null,
    };
  }

  const mfi = calcMFI(arr.high, arr.low, arr.close, arr.volume, 14);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const { delta } = calcCVD(arr.volume, arr.takerBuy);
  const volSma = calcSMA(arr.volume, 20);
  const rvol = calcRVOL(arr.volume, 20);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const ema21 = calcEMA(arr.close, 21);

  const rawFlow = new Float64Array(n);
  const cvdPulseArr = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const cmfScaled = clamp(cmf[i] * 140, -100, 100);
    const mfiCentered = clamp((mfi[i] - 50) * 1.9, -100, 100);
    const avgV = Math.max(volSma[i] || arr.volume[i] || 1, 1e-9);
    const cvd3 = delta[i] + (i > 0 ? delta[i - 1] * 0.6 : 0) + (i > 1 ? delta[i - 2] * 0.35 : 0);
    const cvdPulse = clamp((cvd3 / avgV) * 34, -50, 50);
    cvdPulseArr[i] = cvdPulse;
    rawFlow[i] = clamp(cmfScaled * 0.44 + mfiCentered * 0.36 + cvdPulse * 0.40, -100, 100);
  }

  const flowSmooth = calcEMA(rawFlow, 3);
  const series: SmartFlowPoint[] = new Array(n);
  let lastSigIdx = -999;
  let lastSigType: 'BİRİKİM' | 'DAĞITIM' | null = null;
  let lastSignal: SmartFlowSummary['lastSignal'] = null;

  for (let i = 0; i < n; i++) {
    const isClosed = candles[i]?.isClosed ?? true;
    const cmfScaled = clamp(cmf[i] * 140, -100, 100);
    const mfiCentered = clamp((mfi[i] - 50) * 1.9, -100, 100);
    const flow = flowSmooth[i];
    const prevFlow = i > 0 ? flowSmooth[i - 1] : flow;
    const prevCmf = i > 0 ? cmf[i - 1] : cmf[i];
    const adxVal = adxRes.adx[i] ?? 18;
    const diP = adxRes.diPlus[i] ?? 20;
    const diM = adxRes.diMinus[i] ?? 20;
    const strongBear = adxVal >= 24 && diM > diP * 1.25 && arr.close[i] < ema21[i];
    const strongBull = adxVal >= 24 && diP > diM * 1.25 && arr.close[i] > ema21[i];

    let sig: 'BİRİKİM' | 'DAĞITIM' | null = null;
    let str = 0;

    if (isClosed && i >= 24 && i - lastSigIdx >= 16) {
      const flowSlope2 = i >= 2 ? flow - flowSmooth[i - 2] : flow - prevFlow;
      const volOk = (rvol[i] || 1) >= 0.85;
      const bullCandleConfirm = arr.close[i] > arr.open[i] && cmf[i] > 0.02;
      const bearCandleConfirm = arr.close[i] < arr.open[i] && cmf[i] < -0.02;
      const bullHook =
        volOk &&
        flow > prevFlow + 3.8 &&
        flowSlope2 > 4.2 &&
        ((prevFlow <= -22 && cmf[i] > prevCmf) || (cmf[i] >= 0.045 && prevCmf < 0.045 && mfi[i] <= 62)) &&
        cvdPulseArr[i] > 0 &&
        (!strongBear || bullCandleConfirm);
      const bearHook =
        volOk &&
        flow < prevFlow - 3.8 &&
        flowSlope2 < -4.2 &&
        ((prevFlow >= 22 && cmf[i] < prevCmf) || (cmf[i] <= -0.045 && prevCmf > -0.045 && mfi[i] >= 38)) &&
        cvdPulseArr[i] < 0 &&
        (!strongBull || bearCandleConfirm);

      if (bullHook && (lastSigType !== 'BİRİKİM' || i - lastSigIdx >= 22)) {
        sig = 'BİRİKİM';
        str = Math.round(
          clamp(
            62 + Math.min(16, Math.abs(cmf[i]) * 78) + Math.min(10, Math.abs(flow - prevFlow) * 0.8) + (rvol[i] >= 1.15 ? 6 : 0),
            62,
            95
          )
        );
      } else if (bearHook && (lastSigType !== 'DAĞITIM' || i - lastSigIdx >= 22)) {
        sig = 'DAĞITIM';
        str = Math.round(
          clamp(
            62 + Math.min(16, Math.abs(cmf[i]) * 78) + Math.min(10, Math.abs(flow - prevFlow) * 0.8) + (rvol[i] >= 1.15 ? 6 : 0),
            62,
            95
          )
        );
      }
    }

    if (sig) {
      lastSigIdx = i;
      lastSigType = sig;
      lastSignal = { type: sig, barsAgo: n - 1 - i, strength: str };
    }

    series[i] = {
      time: arr.time[i],
      flowLine: Number(flow.toFixed(2)),
      cmfLine: Number(cmfScaled.toFixed(2)),
      mfiLine: Number(mfiCentered.toFixed(2)),
      cvdPulse: Number(cvdPulseArr[i].toFixed(2)),
      signal: sig,
      strength: str,
    };
  }

  const last = series[n - 1];
  const curMfi = Number((mfi[n - 1] ?? 50).toFixed(1));
  const curCmf = Number((cmf[n - 1] ?? 0).toFixed(2));
  const phase: SmartFlowSummary['phase'] =
    last.flowLine >= 38 && curCmf > 0.06
      ? 'GÜÇLÜ BİRİKİM'
      : last.flowLine >= 12 && curCmf > 0
      ? 'BİRİKİM'
      : last.flowLine <= -38 && curCmf < -0.06
      ? 'GÜÇLÜ DAĞITIM'
      : last.flowLine <= -12 && curCmf < 0
      ? 'DAĞITIM'
      : 'DENGE';

  return {
    series,
    currentFlow: Math.round(last.flowLine),
    currentMfi: curMfi,
    currentCmf: curCmf,
    phase,
    lastSignal,
  };
}

export function computeQuantumTrendOscillator(
  candles: Candle[],
  arrays?: SeriesArrays
): QuantumTrendSummary {
  const arr = arrays || candlesToArrays(candles);
  const n = arr.n;
  if (n < 30) {
    return {
      series: [],
      currentWt1: 0,
      currentWt2: 0,
      squeezeActive: false,
      phase: 'NÖTR',
      lastSignal: null,
    };
  }

  const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const sqz = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);
  const vix = calcVixFix(arr.low, arr.close, 22);
  const ifr = calcInverseFisherRSI(arr.close, 5, 9);
  const rvol = calcRVOL(arr.volume, 20);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const ema21 = calcEMA(arr.close, 21);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);

  // Normalize squeeze histogram proportionally to recent amplitude so it overlays cleanly on -100..+100 WaveTrend scale
  let maxSqz = 1e-9;
  for (let i = Math.max(0, n - 120); i < n; i++) {
    const a = Math.abs(sqz.momentum[i]);
    if (Number.isFinite(a) && a > maxSqz) maxSqz = a;
  }

  const series: QuantumTrendPoint[] = new Array(n);
  let lastSigIdx = -999;
  let lastSignal: QuantumTrendSummary['lastSignal'] = null;

  for (let i = 0; i < n; i++) {
    const isClosed = candles[i]?.isClosed ?? true;
    const wt1 = clamp(wt.wt1[i], -100, 100);
    const wt2 = clamp(wt.wt2[i], -100, 100);
    const sqzScaled = clamp((sqz.momentum[i] / maxSqz) * 52, -65, 65);
    const squeezeOn = sqz.squeezeOn[i] === 1;
    const vixSpike = vix[i] >= 12;
    const twoBarPriorSqueeze =
      i >= 2 && sqz.squeezeOn[i - 1] === 1 && sqz.squeezeOn[i - 2] === 1;
    const adxVal = adxRes.adx[i] ?? 18;
    const diP = adxRes.diPlus[i] ?? 20;
    const diM = adxRes.diMinus[i] ?? 20;
    const strongBear = adxVal >= 24 && diM > diP * 1.25 && arr.close[i] < ema21[i];
    const strongBull = adxVal >= 24 && diP > diM * 1.25 && arr.close[i] > ema21[i];
    const isBullCandle = arr.close[i] > arr.open[i];
    const isBearCandle = arr.close[i] < arr.open[i];

    let sig: QuantumTrendPoint['signal'] = null;
    if (isClosed && i >= 26 && i - lastSigIdx >= 15) {
      const wtCrossUp = i > 0 && wt.wt1[i - 1] <= wt.wt2[i - 1] && wt1 > wt2;
      const wtCrossDown = i > 0 && wt.wt1[i - 1] >= wt.wt2[i - 1] && wt1 < wt2;
      const volOk = (rvol[i] || 1) >= 0.85;
      const sqzExpandingUp = sqz.momentum[i] > 0 && sqz.momentum[i] > sqz.momentum[Math.max(0, i - 1)];
      const sqzExpandingDown = sqz.momentum[i] < 0 && sqz.momentum[i] < sqz.momentum[Math.max(0, i - 1)];
      const dipAllowed = isBullCandle && (!strongBear || (cmf[i] > 0 && arr.close[i] > ema21[i]));
      const topAllowed = isBearCandle && (!strongBull || (cmf[i] < 0 && arr.close[i] < ema21[i]));

      if (twoBarPriorSqueeze && !squeezeOn && volOk && sqzExpandingUp && wt1 >= wt2 - 2 && (!strongBear || isBullCandle)) {
        sig = 'PATLAMA ↑';
      } else if (twoBarPriorSqueeze && !squeezeOn && volOk && sqzExpandingDown && wt1 <= wt2 + 2 && (!strongBull || isBearCandle)) {
        sig = 'PATLAMA ↓';
      } else if (vixSpike && wtCrossUp && wt1 <= -28 && (ifr[i] <= -0.35 || wt1 <= -45) && dipAllowed) {
        sig = 'VİX DİP';
      } else if (wtCrossUp && wt1 <= -48 && ifr[i] <= -0.35 && dipAllowed) {
        sig = 'VİX DİP';
      } else if (wtCrossDown && wt1 >= 55 && sqzExpandingDown && volOk && topAllowed) {
        sig = 'PATLAMA ↓';
      }
    }

    if (sig) {
      lastSigIdx = i;
      lastSignal = { type: sig, barsAgo: n - 1 - i };
    }

    series[i] = {
      time: arr.time[i],
      wt1: Number(wt1.toFixed(2)),
      wt2: Number(wt2.toFixed(2)),
      sqzHist: Number(sqzScaled.toFixed(2)),
      squeezeOn,
      fisherScaled: Number(clamp(ifr[i] * 60, -70, 70).toFixed(2)),
      vixSpike,
      signal: sig,
    };
  }

  const last = series[n - 1];
  const phase: QuantumTrendSummary['phase'] = last.squeezeOn
    ? 'SIKIŞMA'
    : last.signal === 'PATLAMA ↑' || (last.wt1 > last.wt2 && last.sqzHist > 12)
    ? 'YUKARI PATLAMA'
    : last.signal === 'PATLAMA ↓' || (last.wt1 < last.wt2 && last.sqzHist < -12)
    ? 'AŞAĞI PATLAMA'
    : last.vixSpike
    ? 'DİP TEPKİ'
    : 'NÖTR';

  return {
    series,
    currentWt1: Number(last.wt1.toFixed(1)),
    currentWt2: Number(last.wt2.toFixed(1)),
    squeezeActive: last.squeezeOn,
    phase,
    lastSignal,
  };
}

export function computeMarketRegimeSeries(
  candles: Candle[],
  arrays?: SeriesArrays
): MarketRegimeSubPoint[] {
  const arr = arrays || candlesToArrays(candles);
  const n = arr.n;
  if (n < 20) return [];
  const adx = calcADX(arr.high, arr.low, arr.close, 14);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);

  const out: MarketRegimeSubPoint[] = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = {
      time: arr.time[i],
      adx: Number(clamp(adx.adx[i], 0, 100).toFixed(2)),
      diPlus: Number(clamp(adx.diPlus[i], 0, 100).toFixed(2)),
      diMinus: Number(clamp(adx.diMinus[i], 0, 100).toFixed(2)),
      chop: Number(clamp(chop[i], 0, 100).toFixed(2)),
    };
  }
  return out;
}

export interface CompositeReversalPoint {
  time: number;
  composite: number; // -100..+100 fused RSI + MACD + WT + Flow + VixFix oscillator
  signalLine: number; // EMA(4) smoothed trigger line
  momentumHist: number; // composite - signalLine
  vixDipBoost: number; // positive when VixFix shows capitulation bottom tension
  signal: 'DİP AL' | 'TEPE SAT' | null;
  strength: number;
}

export interface CompositeReversalSummary {
  series: CompositeReversalPoint[];
  currentComposite: number;
  currentSignalLine: number;
  zone: 'DİP ALIM BÖLGESİ' | 'POZİTİF MOMENTUM' | 'DENGE' | 'NEGATİF MOMENTUM' | 'TEPE SATIM BÖLGESİ';
  lastSignal: {
    type: 'DİP AL' | 'TEPE SAT';
    barsAgo: number;
    strength: number;
    price: number;
  } | null;
}

export function computeCompositeReversalOscillator(
  candles: Candle[],
  arrays?: SeriesArrays,
  macroBiasNorm = 0
): CompositeReversalSummary {
  const arr = arrays || candlesToArrays(candles);
  const n = arr.n;
  if (n < 30) {
    return {
      series: [],
      currentComposite: 0,
      currentSignalLine: 0,
      zone: 'DENGE',
      lastSignal: null,
    };
  }

  const rsi = calcRsiFast(arr.close, 14);
  const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const { delta } = calcCVD(arr.volume, arr.takerBuy);
  const volSma = calcSMA(arr.volume, 20);
  const vix = calcVixFix(arr.low, arr.close, 22);
  const ema12 = calcEMA(arr.close, 12);
  const ema26 = calcEMA(arr.close, 26);
  const ema21 = calcEMA(arr.close, 21);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const macdLine = new Float64Array(n);
  for (let i = 0; i < n; i++) macdLine[i] = ema12[i] - ema26[i];
  const macdSig = calcEMA(macdLine, 9);

  // Rolling price amplitude for ATR-like MACD normalization
  const rawComp = new Float64Array(n);
  const vixBoostArr = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const startW = Math.max(0, i - 14);
    let avgRange = 0;
    for (let k = startW; k <= i; k++) avgRange += Math.max(arr.high[k] - arr.low[k], arr.close[k] * 0.002);
    avgRange /= i - startW + 1;

    const rsiComp = clamp((rsi[i] - 50) * 2.1, -100, 100);
    const wtComp = clamp((wt.wt1[i] * 0.7 + wt.wt2[i] * 0.3) * 1.15, -100, 100);
    const macdHist = macdLine[i] - macdSig[i];
    const macdComp = clamp((macdHist / Math.max(avgRange * 0.35, 1e-9)) * 45, -100, 100);

    const avgV = Math.max(volSma[i] || arr.volume[i] || 1, 1e-9);
    const cvd3 = delta[i] + (i > 0 ? delta[i - 1] * 0.55 : 0) + (i > 1 ? delta[i - 2] * 0.25 : 0);
    const flowComp = clamp(cmf[i] * 135 + (cvd3 / avgV) * 24, -100, 100);

    const vixTension = vix[i] >= 10 ? clamp((vix[i] - 8) * 1.8, 0, 28) : 0;
    vixBoostArr[i] = vixTension;

    // Slight macro regime tilt (±6 pts max so oscillator always respects price geometry first)
    const macroTilt = clamp(macroBiasNorm * 6, -6, 6);
    rawComp[i] = clamp(
      rsiComp * 0.28 + wtComp * 0.32 + macdComp * 0.22 + flowComp * 0.18 + macroTilt,
      -100,
      100
    );
  }

  const smoothComp = calcEMA(rawComp, 3);
  const sigLine = calcEMA(smoothComp, 4);

  const series: CompositeReversalPoint[] = new Array(n);
  let lastSigIdx = -999;
  let lastSigDir: 'DİP AL' | 'TEPE SAT' | null = null;
  let lastSignal: CompositeReversalSummary['lastSignal'] = null;

  for (let i = 0; i < n; i++) {
    const isClosed = candles[i]?.isClosed ?? true;
    const comp = clamp(smoothComp[i], -100, 100);
    const prevComp = i > 0 ? clamp(smoothComp[i - 1], -100, 100) : comp;
    const sl = clamp(sigLine[i], -100, 100);
    const prevSl = i > 0 ? clamp(sigLine[i - 1], -100, 100) : sl;
    const hist = comp - sl;

    // Check recent low/high composite window (last 4 bars) for turning out of extreme zones
    let minRecent = comp;
    let maxRecent = comp;
    for (let k = Math.max(0, i - 4); k <= i; k++) {
      if (smoothComp[k] < minRecent) minRecent = smoothComp[k];
      if (smoothComp[k] > maxRecent) maxRecent = smoothComp[k];
    }

    let sig: 'DİP AL' | 'TEPE SAT' | null = null;
    let strength = 0;

    if (isClosed && i >= 26 && i - lastSigIdx >= 6) {
      const crossUp = prevComp <= prevSl && comp > sl;
      const crossDown = prevComp >= prevSl && comp < sl;
      const bullHook = crossUp || (comp > prevComp + 4.5 && minRecent <= -42);
      const bearHook = crossDown || (comp < prevComp - 4.5 && maxRecent >= 42);

      const adxVal = adxRes.adx[i] ?? 18;
      const diP = adxRes.diPlus[i] ?? 20;
      const diM = adxRes.diMinus[i] ?? 20;
      const strongBear = adxVal >= 24 && diM > diP * 1.25 && arr.close[i] < ema21[i];
      const strongBull = adxVal >= 24 && diP > diM * 1.25 && arr.close[i] > ema21[i];
      const isBullCandle = arr.close[i] > arr.open[i];
      const isBearCandle = arr.close[i] < arr.open[i];

      const flowNotCrashing = strongBear
        ? cmf[i] > 0.02 && delta[i] > 0 && isBullCandle
        : cmf[i] > -0.10 || (delta[i] > 0 && cmf[i] > -0.16);
      const flowNotSurging = strongBull
        ? cmf[i] < -0.02 && delta[i] < 0 && isBearCandle
        : cmf[i] < 0.10 || (delta[i] < 0 && cmf[i] < 0.16);

      if (
        bullHook &&
        minRecent <= -28 &&
        comp <= 15 &&
        rsi[i] <= 58 &&
        isBullCandle &&
        flowNotCrashing &&
        (lastSigDir !== 'DİP AL' || i - lastSigIdx >= 12)
      ) {
        sig = 'DİP AL';
        strength = Math.round(
          clamp(66 + Math.abs(minRecent) * 0.28 + (vixBoostArr[i] > 0 ? 7 : 0) + (cmf[i] >= 0 ? 6 : 0), 62, 98)
        );
      } else if (
        bearHook &&
        maxRecent >= 28 &&
        comp >= -15 &&
        rsi[i] >= 42 &&
        isBearCandle &&
        flowNotSurging &&
        (lastSigDir !== 'TEPE SAT' || i - lastSigIdx >= 12)
      ) {
        sig = 'TEPE SAT';
        strength = Math.round(
          clamp(66 + Math.abs(maxRecent) * 0.28 + (cmf[i] <= 0 ? 6 : 0) + (wt.wt1[i] >= 40 ? 6 : 0), 62, 98)
        );
      }
    }

    if (sig) {
      lastSigIdx = i;
      lastSigDir = sig;
      lastSignal = { type: sig, barsAgo: n - 1 - i, strength, price: arr.close[i] };
    }

    series[i] = {
      time: arr.time[i],
      composite: Number(comp.toFixed(2)),
      signalLine: Number(sl.toFixed(2)),
      momentumHist: Number(hist.toFixed(2)),
      vixDipBoost: Number(vixBoostArr[i].toFixed(1)),
      signal: sig,
      strength,
    };
  }

  const last = series[n - 1];
  const prevCompLast = series[Math.max(0, n - 2)]?.composite ?? last.composite;
  const turningUpLast = last.composite > prevCompLast + 1.0 && last.composite > last.signalLine - 2;
  const turningDnLast = last.composite < prevCompLast - 1.0 && last.composite < last.signalLine + 2;
  const adxEnd = adxRes.adx[n - 1] ?? 18;
  const bearEnd = adxEnd >= 24 && (adxRes.diMinus[n - 1] ?? 20) > (adxRes.diPlus[n - 1] ?? 20) * 1.25 && arr.close[n - 1] < ema21[n - 1];
  const bullEnd = adxEnd >= 24 && (adxRes.diPlus[n - 1] ?? 20) > (adxRes.diMinus[n - 1] ?? 20) * 1.25 && arr.close[n - 1] > ema21[n - 1];
  const zone: CompositeReversalSummary['zone'] =
    last.composite <= -42 && turningUpLast && !bearEnd
      ? 'DİP ALIM BÖLGESİ'
      : last.composite >= 42 && turningDnLast && !bullEnd
      ? 'TEPE SATIM BÖLGESİ'
      : last.composite > last.signalLine + 2 && !bearEnd
      ? 'POZİTİF MOMENTUM'
      : last.composite < last.signalLine - 2 || (last.composite <= -42 && !turningUpLast)
      ? 'NEGATİF MOMENTUM'
      : 'DENGE';

  return {
    series,
    currentComposite: Math.round(last.composite),
    currentSignalLine: Math.round(last.signalLine),
    zone,
    lastSignal,
  };
}

function calcRsiFast(close: Float64Array, period: number): Float64Array {
  const n = close.length;
  const out = new Float64Array(n).fill(50);
  if (n <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = close[i] - close[i - 1];
    if (diff > 0) gainSum += diff;
    else lossSum -= diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const diff = close[i] - close[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export interface QQEModPoint {
  time: number;
  hist: number; // Zero-centered smoothed RSI (rsiMa - 50)
  qqeLine: number; // Zero-centered fast ATR RSI trailing line (fastAtrRsiTL - 50)
  bbUpper: number; // 50-bar Bollinger Upper threshold (0.35σ)
  bbLower: number; // 50-bar Bollinger Lower threshold (0.35σ)
  zone: 'BULL_BREAKOUT' | 'BEAR_BREAKOUT' | 'CHOP';
  signal: 'QQE AL' | 'QQE SAT' | null;
  strength: number;
}

export interface QQEModSummary {
  series: QQEModPoint[];
  currentHist: number;
  currentQqeLine: number;
  zone: 'GÜÇLÜ YUKARI KIRILIM' | 'GÜÇLÜ AŞAĞI KIRILIM' | 'SIKIŞMA / YATAY';
  lastSignal: {
    type: 'QQE AL' | 'QQE SAT';
    barsAgo: number;
    strength: number;
  } | null;
}

/**
 * QQE Mod (Quantitative Qualitative Estimation Modified — Mihkel00 Open-Source Standard):
 * Combines fast smoothed RSI(6,5), Wilders ATR trailing ratchet (factor 1.61), and
 * 50-period Bollinger Band filter (0.35σ) on the QQE line to isolate genuine momentum
 * breakouts from noisy sideways chop.
 */
export function computeQQEMod(
  candles: Candle[],
  arrays?: SeriesArrays
): QQEModSummary {
  const arr = arrays || candlesToArrays(candles);
  const n = arr.n;
  if (n < 30) {
    return {
      series: [],
      currentHist: 0,
      currentQqeLine: 0,
      zone: 'SIKIŞMA / YATAY',
      lastSignal: null,
    };
  }

  const rsiPeriod = 6;
  const sf = 5;
  const wildersPeriod = rsiPeriod * 2 - 1; // 11
  const qqeFactor = 1.61;
  const bbLen = 50;
  const bbMult = 0.35;

  const rsiRaw = calcRsiFast(arr.close, rsiPeriod);
  const rsiMa = calcEMA(rsiRaw, sf);
  const rvol = calcRVOL(arr.volume, 20);

  const atrRsi = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    atrRsi[i] = Math.abs(rsiMa[i] - rsiMa[i - 1]);
  }
  const maAtrRsi = calcEMA(atrRsi, wildersPeriod);
  const darRaw = calcEMA(maAtrRsi, wildersPeriod);

  const fastAtrRsiTL = new Float64Array(n);
  const qqeCentered = new Float64Array(n);
  let longband = rsiMa[0];
  let shortband = rsiMa[0];
  let trend = 1;

  for (let i = 0; i < n; i++) {
    const delta = darRaw[i] * qqeFactor;
    const newLong = rsiMa[i] - delta;
    const newShort = rsiMa[i] + delta;

    const prevRsi = i > 0 ? rsiMa[i - 1] : rsiMa[i];
    const prevLong = longband;
    const prevShort = shortband;

    longband = prevRsi > prevLong && rsiMa[i] > prevLong ? Math.max(prevLong, newLong) : newLong;
    shortband = prevRsi < prevShort && rsiMa[i] < prevShort ? Math.min(prevShort, newShort) : newShort;

    const crossUp = prevRsi <= prevShort && rsiMa[i] > prevShort;
    const crossDown = prevRsi >= prevLong && rsiMa[i] < prevLong;
    if (crossUp) trend = 1;
    else if (crossDown) trend = -1;

    fastAtrRsiTL[i] = trend === 1 ? longband : shortband;
    qqeCentered[i] = fastAtrRsiTL[i] - 50;
  }

  const bbBasis = calcSMA(qqeCentered, bbLen);
  const series: QQEModPoint[] = new Array(n);
  let lastSigIdx = -999;
  let lastSigType: 'QQE AL' | 'QQE SAT' | null = null;
  let lastSignal: QQEModSummary['lastSignal'] = null;

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - bbLen + 1);
    const count = i - start + 1;
    const mean = bbBasis[i];
    let variance = 0;
    for (let k = start; k <= i; k++) {
      const d = qqeCentered[k] - mean;
      variance += d * d;
    }
    const stdev = Math.sqrt(variance / Math.max(1, count));
    const dev = Math.max(1.9, bbMult * stdev);
    const bbUpper = mean + dev;
    const bbLower = mean - dev;

    const hist = clamp(rsiMa[i] - 50, -48, 48);
    const prevHist = i > 0 ? clamp(rsiMa[i - 1] - 50, -48, 48) : hist;
    const qqeLine = clamp(qqeCentered[i], -48, 48);

    const zone: QQEModPoint['zone'] =
      hist > bbUpper + 0.4 && hist > 1.8
        ? 'BULL_BREAKOUT'
        : hist < bbLower - 0.4 && hist < -1.8
        ? 'BEAR_BREAKOUT'
        : 'CHOP';

    const prevZone = i > 0 ? series[i - 1].zone : 'CHOP';
    const isClosed = candles[i]?.isClosed ?? true;
    const volOk = (rvol[i] || 1) >= 0.8;

    let signal: QQEModPoint['signal'] = null;
    let strength = 0;

    if (isClosed && i >= 26 && i - lastSigIdx >= 12 && volOk) {
      if (
        zone === 'BULL_BREAKOUT' &&
        prevZone !== 'BULL_BREAKOUT' &&
        hist > prevHist + 0.8 &&
        qqeLine <= hist + 2 &&
        lastSigType !== 'QQE AL'
      ) {
        signal = 'QQE AL';
        const depth = Math.max(0, hist - bbUpper);
        const spread = Math.max(0, hist - qqeLine);
        const volBonus = rvol[i] >= 1.2 ? 6 : rvol[i] >= 0.95 ? 2 : 0;
        strength = Math.round(clamp(62 + Math.min(18, depth * 1.6) + Math.min(9, spread * 0.7) + volBonus, 60, 95));
      } else if (
        zone === 'BEAR_BREAKOUT' &&
        prevZone !== 'BEAR_BREAKOUT' &&
        hist < prevHist - 0.8 &&
        qqeLine >= hist - 2 &&
        lastSigType !== 'QQE SAT'
      ) {
        signal = 'QQE SAT';
        const depth = Math.max(0, bbLower - hist);
        const spread = Math.max(0, qqeLine - hist);
        const volBonus = rvol[i] >= 1.2 ? 6 : rvol[i] >= 0.95 ? 2 : 0;
        strength = Math.round(clamp(62 + Math.min(18, depth * 1.6) + Math.min(9, spread * 0.7) + volBonus, 60, 95));
      }
    }

    if (signal) {
      lastSigIdx = i;
      lastSigType = signal;
      lastSignal = { type: signal, barsAgo: n - 1 - i, strength };
    }

    series[i] = {
      time: arr.time[i],
      hist: Number(hist.toFixed(2)),
      qqeLine: Number(qqeLine.toFixed(2)),
      bbUpper: Number(bbUpper.toFixed(2)),
      bbLower: Number(bbLower.toFixed(2)),
      zone,
      signal,
      strength,
    };
  }

  const last = series[n - 1];
  const zoneLabel: QQEModSummary['zone'] =
    last.zone === 'BULL_BREAKOUT'
      ? 'GÜÇLÜ YUKARI KIRILIM'
      : last.zone === 'BEAR_BREAKOUT'
      ? 'GÜÇLÜ AŞAĞI KIRILIM'
      : 'SIKIŞMA / YATAY';

  return {
    series,
    currentHist: Number(last.hist.toFixed(1)),
    currentQqeLine: Number(last.qqeLine.toFixed(1)),
    zone: zoneLabel,
    lastSignal,
  };
}

export interface SchaffTrendCyclePoint {
  time: number;
  stc: number; // 0..100
  slopeHist: number; // centered around 0 (-50..+50) for directional momentum bars
  signal: 'STC AL' | 'STC SAT' | null;
  strength: number;
}

export interface SchaffTrendCycleSummary {
  series: SchaffTrendCyclePoint[];
  currentStc: number;
  zone: 'AŞIRI ALIM DÖNÜŞ' | 'YÜKSELİŞ DÖNGÜSÜ' | 'NÖTR / GEÇİŞ' | 'DÜŞÜŞ DÖNGÜSÜ' | 'AŞIRI SATIM DİP';
  lastSignal: {
    type: 'STC AL' | 'STC SAT';
    barsAgo: number;
    strength: number;
  } | null;
}

/**
 * Schaff Trend Cycle (STC 23, 50, 10):
 * Runs a double Stochastic cycle normalization on MACD(23,50) with 0.5 smoothing
 * to detect cycle turns faster than MACD while filtering noisy chop.
 */
export function computeSchaffTrendCycle(
  candles: Candle[],
  arrays?: SeriesArrays,
  fastLen = 23,
  slowLen = 50,
  cycleLen = 10
): SchaffTrendCycleSummary {
  const arr = arrays || candlesToArrays(candles);
  const n = arr.n;
  if (n < 30) {
    return {
      series: [],
      currentStc: 50,
      zone: 'NÖTR / GEÇİŞ',
      lastSignal: null,
    };
  }

  const emaFast = calcEMA(arr.close, fastLen);
  const emaSlow = calcEMA(arr.close, slowLen);
  const ema21 = calcEMA(arr.close, 21);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const macd = new Float64Array(n);
  for (let i = 0; i < n; i++) macd[i] = emaFast[i] - emaSlow[i];

  const factor = 0.5;
  const pf = new Float64Array(n);
  const stcArr = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - cycleLen + 1);
    let minM = macd[start];
    let maxM = macd[start];
    for (let k = start + 1; k <= i; k++) {
      if (macd[k] < minM) minM = macd[k];
      if (macd[k] > maxM) maxM = macd[k];
    }
    const spanM = maxM - minM;
    const f1 = spanM > 1e-12 ? ((macd[i] - minM) / spanM) * 100 : (i > 0 ? pf[i - 1] : 50);
    pf[i] = i === 0 ? f1 : pf[i - 1] + factor * (f1 - pf[i - 1]);
  }

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - cycleLen + 1);
    let minP = pf[start];
    let maxP = pf[start];
    for (let k = start + 1; k <= i; k++) {
      if (pf[k] < minP) minP = pf[k];
      if (pf[k] > maxP) maxP = pf[k];
    }
    const spanP = maxP - minP;
    const f2 = spanP > 1e-12 ? ((pf[i] - minP) / spanP) * 100 : (i > 0 ? stcArr[i - 1] : 50);
    stcArr[i] = clamp(i === 0 ? f2 : stcArr[i - 1] + factor * (f2 - stcArr[i - 1]), 0, 100);
  }

  const series: SchaffTrendCyclePoint[] = new Array(n);
  let lastSigIdx = -999;
  let lastSigType: 'STC AL' | 'STC SAT' | null = null;
  let lastSignal: SchaffTrendCycleSummary['lastSignal'] = null;

  for (let i = 0; i < n; i++) {
    const cur = stcArr[i];
    const prev = i > 0 ? stcArr[i - 1] : cur;
    const macdCur = macd[i];
    const macdPrev = i > 0 ? macd[i - 1] : macdCur;
    const isClosed = candles[i]?.isClosed ?? true;
    const adxVal = adxRes.adx[i] ?? 18;
    const diP = adxRes.diPlus[i] ?? 20;
    const diM = adxRes.diMinus[i] ?? 20;
    const strongBear = adxVal >= 24 && diM > diP * 1.25 && arr.close[i] < ema21[i];
    const strongBull = adxVal >= 24 && diP > diM * 1.25 && arr.close[i] > ema21[i];
    let signal: SchaffTrendCyclePoint['signal'] = null;
    let strength = 0;

    if (isClosed && i >= 26 && i - lastSigIdx >= 10) {
      const turnSpeed = Math.abs(cur - prev);
      const macdSlopeBonus = Math.abs(macdCur - macdPrev) > Math.abs(macdCur) * 0.08 ? 6 : 2;
      const distBonus = Math.min(10, Math.abs(cur - 50) * 0.25);
      const bullConfirm = !strongBear || (arr.close[i] > ema21[i] && cmf[i] > 0 && arr.close[i] > arr.open[i]);
      const bearConfirm = !strongBull || (arr.close[i] < ema21[i] && cmf[i] < 0 && arr.close[i] < arr.open[i]);

      if (prev <= 25 && cur > 25 && cur > prev && macdCur >= macdPrev && bullConfirm && lastSigType !== 'STC AL') {
        signal = 'STC AL';
        strength = Math.round(clamp(58 + Math.min(20, turnSpeed * 0.85) + macdSlopeBonus + distBonus, 58, 95));
      } else if (prev >= 75 && cur < 75 && cur < prev && macdCur <= macdPrev && bearConfirm && lastSigType !== 'STC SAT') {
        signal = 'STC SAT';
        strength = Math.round(clamp(58 + Math.min(20, turnSpeed * 0.85) + macdSlopeBonus + distBonus, 58, 95));
      }
    }

    if (signal) {
      lastSigIdx = i;
      lastSigType = signal;
      lastSignal = { type: signal, barsAgo: n - 1 - i, strength };
    }

    series[i] = {
      time: arr.time[i],
      stc: Number(cur.toFixed(2)),
      slopeHist: Number((cur - 50).toFixed(2)),
      signal,
      strength,
    };
  }

  const lastStc = series[n - 1]?.stc ?? 50;
  const prevStc = series[Math.max(0, n - 2)]?.stc ?? lastStc;
  const adxLast = adxRes.adx[n - 1] ?? 18;
  const bearLast = adxLast >= 24 && (adxRes.diMinus[n - 1] ?? 20) > (adxRes.diPlus[n - 1] ?? 20) * 1.25 && arr.close[n - 1] < ema21[n - 1];
  const bullLast = adxLast >= 24 && (adxRes.diPlus[n - 1] ?? 20) > (adxRes.diMinus[n - 1] ?? 20) * 1.25 && arr.close[n - 1] > ema21[n - 1];
  const zone: SchaffTrendCycleSummary['zone'] =
    lastStc <= 25 && lastStc > prevStc + 0.8 && !bearLast
      ? 'AŞIRI SATIM DİP'
      : lastStc <= 25
      ? 'DÜŞÜŞ DÖNGÜSÜ'
      : lastStc >= 75 && lastStc < prevStc - 0.8 && !bullLast
      ? 'AŞIRI ALIM DÖNÜŞ'
      : lastStc >= 75
      ? 'YÜKSELİŞ DÖNGÜSÜ'
      : lastStc > 50 || (lastStc > 25 && lastStc > prevStc + 1.5 && !bearLast)
      ? 'YÜKSELİŞ DÖNGÜSÜ'
      : lastStc < 50 || (lastStc < 75 && lastStc < prevStc - 1.5 && !bullLast)
      ? 'DÜŞÜŞ DÖNGÜSÜ'
      : 'NÖTR / GEÇİŞ';

  return {
    series,
    currentStc: Number(lastStc.toFixed(1)),
    zone,
    lastSignal,
  };
}

/**
 * Cross-panel closed-bar confluence engine: aggregates WaveTrend/Squeeze, SmartFlow,
 * CompositeReversal, QQE Mod, STC, ADX/Chop Regime, and Macro Bias into a unified subpanel context.
 */
export function computeSubPanelConfluence(params: {
  candles: Candle[];
  compositeReversal: CompositeReversalSummary;
  quantumTrend: QuantumTrendSummary;
  smartFlow: SmartFlowSummary;
  qqeMod: QQEModSummary;
  stcSummary: SchaffTrendCycleSummary;
  marketRegimeSub: MarketRegimeSubPoint[];
  macroBiasNorm?: number;
  ichimokuFusion?: NqIchimokuFusionSummary | null;
  utNadarayaCombo?: UtNadarayaComboSummary | null;
  scannerBreadthNorm?: number;
}): SubPanelConfluenceSummary {
  const {
    candles,
    compositeReversal,
    quantumTrend,
    smartFlow,
    qqeMod,
    stcSummary,
    marketRegimeSub,
    macroBiasNorm = 0,
    ichimokuFusion = null,
    utNadarayaCombo = null,
    scannerBreadthNorm = 0,
  } = params;

  let evalIdx = candles.length - 1;
  while (evalIdx > 0 && candles[evalIdx]?.isClosed === false) evalIdx--;

  const tags: SubPanelConfluenceSummary['tags'] = [];
  const pushTag = (name: string, vote: 'AL' | 'SAT' | 'NÖTR', detail: string) => {
    tags.push({ name, vote, detail });
  };

  // 0. Regime (ADX / Chop) context first so counter-trend noise doesn't flip tags during ADX crashes
  const regPt = marketRegimeSub[evalIdx];
  const regAdx = regPt?.adx ?? 18;
  const regChop = regPt?.chop ?? 50;
  const adxBearDom = Boolean(regPt && regAdx >= 24 && regPt.diMinus > regPt.diPlus * 1.25);
  const adxBullDom = Boolean(regPt && regAdx >= 24 && regPt.diPlus > regPt.diMinus * 1.25);

  // 1. Composite Reversal
  const compPt = compositeReversal.series[evalIdx];
  const compVal = compPt?.composite ?? compositeReversal.currentComposite;
  const compSl = compPt?.signalLine ?? compositeReversal.currentSignalLine;
  const compVote: 'AL' | 'SAT' | 'NÖTR' =
    compPt?.signal === 'DİP AL' || (compVal > compSl + 2.5 && compVal <= 50 && !adxBearDom)
      ? 'AL'
      : compPt?.signal === 'TEPE SAT' || (compVal < compSl - 2.5 && compVal >= -50 && !adxBullDom) || (compVal <= -38 && adxBearDom)
      ? 'SAT'
      : 'NÖTR';
  pushTag('Bileşik', compVote, `${compVal >= 0 ? '+' : ''}${Math.round(compVal)}`);

  // 2. Quantum Trend (WaveTrend + Squeeze)
  const qtPt = quantumTrend.series[evalIdx];
  const qtVote: 'AL' | 'SAT' | 'NÖTR' =
    qtPt?.signal === 'PATLAMA ↑' || qtPt?.signal === 'VİX DİP' || (qtPt && qtPt.wt1 > qtPt.wt2 + 1.5 && qtPt.sqzHist > 4 && !adxBearDom)
      ? 'AL'
      : qtPt?.signal === 'PATLAMA ↓' || (qtPt && qtPt.wt1 < qtPt.wt2 - 1.5 && qtPt.sqzHist < -4 && !adxBullDom)
      ? 'SAT'
      : 'NÖTR';
  pushTag(
    'Kuantum',
    qtVote,
    qtPt?.squeezeOn ? 'Sıkışma' : `WT ${Math.round(qtPt?.wt1 ?? 0)}`
  );

  // 3. SmartFlow (CMF + MFI + CVD)
  const sfPt = smartFlow.series[evalIdx];
  const sfVote: 'AL' | 'SAT' | 'NÖTR' =
    sfPt && sfPt.flowLine >= 12
      ? 'AL'
      : sfPt && sfPt.flowLine <= -12
      ? 'SAT'
      : 'NÖTR';
  pushTag('Para Akışı', sfVote, `Akış ${Math.round(sfPt?.flowLine ?? 0)}`);

  // 4. QQE Mod
  const qqePt = qqeMod.series[evalIdx];
  const qqeVote: 'AL' | 'SAT' | 'NÖTR' =
    qqePt?.zone === 'BULL_BREAKOUT' ? 'AL' : qqePt?.zone === 'BEAR_BREAKOUT' ? 'SAT' : 'NÖTR';
  pushTag(
    'QQE Mod',
    qqeVote,
    qqeVote === 'NÖTR' ? 'Sıkışma' : `${(qqePt?.hist ?? 0) >= 0 ? '+' : ''}${Math.round(qqePt?.hist ?? 0)}`
  );

  // 5. STC
  const stcPt = stcSummary.series[evalIdx];
  const stcPrev = evalIdx > 0 ? stcSummary.series[evalIdx - 1] : stcPt;
  const stcVal = stcPt?.stc ?? stcSummary.currentStc;
  const stcVote: 'AL' | 'SAT' | 'NÖTR' =
    stcPt?.signal === 'STC AL' || (stcPt && stcPrev && stcVal > stcPrev.stc + 1.5 && stcVal < 78 && !adxBearDom) || (stcVal >= 62 && !adxBearDom)
      ? 'AL'
      : stcPt?.signal === 'STC SAT' || (stcPt && stcPrev && stcVal < stcPrev.stc - 1.5 && stcVal > 22 && !adxBullDom) || stcVal <= 38
      ? 'SAT'
      : 'NÖTR';
  pushTag('STC', stcVote, `${Math.round(stcVal)}`);

  // 6. Regime (ADX / Chop)
  const regVote: 'AL' | 'SAT' | 'NÖTR' =
    regPt && regAdx >= 18.5 && (regChop < 58 || regAdx >= 25)
      ? regPt.diPlus >= regPt.diMinus
        ? 'AL'
        : 'SAT'
      : 'NÖTR';
  pushTag('Rejim', regVote, `ADX ${regAdx.toFixed(0)} · CHOP ${regChop.toFixed(0)}`);

  // 7. Macro + Tarayıcı Context alignment
  const combinedCtxBias = clamp(macroBiasNorm * 0.72 + scannerBreadthNorm * 0.28, -1, 1);
  const macroVote: 'AL' | 'SAT' | 'NÖTR' =
    combinedCtxBias >= 0.18 ? 'AL' : combinedCtxBias <= -0.18 ? 'SAT' : 'NÖTR';
  pushTag('Makro', macroVote, macroVote === 'AL' ? 'Destek' : macroVote === 'SAT' ? 'Baskı' : 'Nötr');

  // 8. UT Bot + Nadaraya-Watson cross-talk (primary early reversal + band fusion)
  if (utNadarayaCombo) {
    const utSig = utNadarayaCombo.latestSignal;
    const isFresh = Boolean(utSig && evalIdx - utSig.barIndex <= 5);
    const utNwVote: 'AL' | 'SAT' | 'NÖTR' = isFresh
      ? utSig!.direction
      : utNadarayaCombo.currentDirection;
    pushTag(
      'UT+NW',
      utNwVote,
      isFresh ? `${utSig!.label} %${utSig!.confidence}` : utNadarayaCombo.currentZone
    );
  }

  // 9. Optional NQ-Ichimoku-Fusion (Kumo + TTM Squeeze) cross-talk
  if (ichimokuFusion) {
    const icPt = ichimokuFusion.series[evalIdx];
    const icVote: 'AL' | 'SAT' | 'NÖTR' =
      icPt?.event === 'ENTRY_LONG' || (icPt?.cloudPos === 'BULUT ÜSTÜ' && icPt?.momentumDir === 'BULL')
        ? 'AL'
        : icPt?.event === 'ENTRY_SHORT' || (icPt?.cloudPos === 'BULUT ALTI' && icPt?.momentumDir === 'BEAR')
        ? 'SAT'
        : 'NÖTR';
    pushTag(
      'Kumo+TTM',
      icVote,
      icVote !== 'NÖTR' ? `${icVote} · ${icPt?.ttmColor ?? ''}` : icPt?.cloudPos ?? 'Nötr'
    );
  }

  const buyCount = tags.filter((t) => t.vote === 'AL').length;
  const sellCount = tags.filter((t) => t.vote === 'SAT').length;
  const totalCount = tags.length;

  let rawScore = 0;
  // Base 7 weights: Bileşik(20), Kuantum(15), ParaAkışı(16), QQE(14), STC(10), Rejim(9), Makro(6)
  // Dynamic extra tags: UT+NW (18), Kumo+TTM (8)
  const baseWeights = [20, 15, 16, 14, 10, 9, 6];
  if (utNadarayaCombo) baseWeights.push(18);
  if (ichimokuFusion) baseWeights.push(8);
  const weightSum = baseWeights.reduce((a, b) => a + b, 0) || 100;
  tags.forEach((t, idx) => {
    const w = ((baseWeights[idx] ?? 10) / weightSum) * 100;
    if (t.vote === 'AL') rawScore += w;
    else if (t.vote === 'SAT') rawScore -= w;
  });

  const netScore = Math.round(clamp(rawScore, -100, 100));
  const direction: SubPanelConfluenceSummary['direction'] =
    netScore >= 20 && buyCount > sellCount
      ? 'AL'
      : netScore <= -20 && sellCount > buyCount
      ? 'SAT'
      : 'NÖTR';

  const alignedCount = direction === 'AL' ? buyCount : direction === 'SAT' ? sellCount : Math.max(buyCount, sellCount);
  const macroAligned =
    direction === 'NÖTR' || macroVote === 'NÖTR' || direction === macroVote;

  const squeezeActive = Boolean(qtPt?.squeezeOn || qqeVote === 'NÖTR');
  let consensus: SubPanelConfluenceSummary['consensus'] = 'ÇELİŞKİLİ / YATAY';
  if (direction === 'AL') {
    consensus = alignedCount >= 5 && netScore >= 52 ? 'GÜÇLÜ ALIM BAĞLAMI' : 'TOPLAMA / ERKEN AL';
  } else if (direction === 'SAT') {
    consensus = alignedCount >= 5 && netScore <= -52 ? 'GÜÇLÜ SATIŞ BAĞLAMI' : 'DAĞITIM / SATIŞ BASKISI';
  } else if (squeezeActive && regChop < 62) {
    consensus = 'SIKIŞMA / PATLAMA HAZIRLIĞI';
  }

  const confidencePct = Math.round(
    clamp(
      38 + Math.abs(netScore) * 0.45 + alignedCount * 3.2 - (macroAligned ? 0 : 8),
      30,
      96
    )
  );

  const activeNames = tags
    .filter((t) => (direction !== 'NÖTR' ? t.vote === direction : t.vote !== 'NÖTR'))
    .map((t) => `${t.name} (${t.detail})`)
    .slice(0, 3);
  const summary =
    direction !== 'NÖTR'
      ? `${alignedCount}/${totalCount} alt panel ${direction} yönünde hizalı${
          activeNames.length ? `: ${activeNames.join(' · ')}` : ''
        }${macroVote !== 'NÖTR' ? ` · Makro ${macroAligned ? 'uyumlu' : 'karşı rüzgar'}` : ''}.`
      : squeezeActive
      ? `Volatilite sıkışması (Squeeze / QQE yatay) izleniyor; ${buyCount} AL vs ${sellCount} SAT paneli patlama eşiğinde.`
      : `Alt paneller kararsız (${buyCount} AL / ${sellCount} SAT); net konsensüs bekleniyor.`;

  return {
    direction,
    netScore,
    confidencePct,
    alignedCount,
    totalCount,
    macroAligned,
    consensus,
    summary,
    tags,
  };
}


