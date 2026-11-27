import { Candle } from '../types/nexus';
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

    let sig: 'BİRİKİM' | 'DAĞITIM' | null = null;
    let str = 0;

    if (isClosed && i >= 22 && i - lastSigIdx >= 14) {
      const bullHook =
        flow > prevFlow + 3.5 &&
        ((prevFlow <= -24 && cmf[i] > prevCmf) || (cmf[i] >= 0.04 && prevCmf < 0.04 && mfi[i] <= 62)) &&
        cvdPulseArr[i] > 0;
      const bearHook =
        flow < prevFlow - 3.5 &&
        ((prevFlow >= 24 && cmf[i] < prevCmf) || (cmf[i] <= -0.04 && prevCmf > -0.04 && mfi[i] >= 38)) &&
        cvdPulseArr[i] < 0;

      if (bullHook && (lastSigType !== 'BİRİKİM' || i - lastSigIdx >= 20)) {
        sig = 'BİRİKİM';
        str = Math.min(97, Math.round(68 + Math.min(18, Math.abs(cmf[i]) * 85) + (rvol[i] >= 1.15 ? 7 : 0)));
      } else if (bearHook && (lastSigType !== 'DAĞITIM' || i - lastSigIdx >= 20)) {
        sig = 'DAĞITIM';
        str = Math.min(97, Math.round(68 + Math.min(18, Math.abs(cmf[i]) * 85) + (rvol[i] >= 1.15 ? 7 : 0)));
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
    const prevSqueeze = i > 0 ? sqz.squeezeOn[i - 1] === 1 : false;

    let sig: QuantumTrendPoint['signal'] = null;
    if (isClosed && i >= 24 && i - lastSigIdx >= 12) {
      const wtCrossUp = i > 0 && wt.wt1[i - 1] <= wt.wt2[i - 1] && wt1 > wt2;
      const wtCrossDown = i > 0 && wt.wt1[i - 1] >= wt.wt2[i - 1] && wt1 < wt2;

      if (prevSqueeze && !squeezeOn && sqz.momentum[i] > 0 && wt1 >= wt2 - 3) {
        sig = 'PATLAMA ↑';
      } else if (prevSqueeze && !squeezeOn && sqz.momentum[i] < 0 && wt1 <= wt2 + 3) {
        sig = 'PATLAMA ↓';
      } else if (vixSpike && wtCrossUp && wt1 <= -25) {
        sig = 'VİX DİP';
      } else if (wtCrossUp && wt1 <= -45) {
        sig = 'VİX DİP';
      } else if (wtCrossDown && wt1 >= 53 && sqz.momentum[i] < sqz.momentum[i - 1]) {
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

      const flowNotCrashing = cmf[i] > -0.14 || delta[i] > 0;
      const flowNotSurging = cmf[i] < 0.14 || delta[i] < 0;

      if (
        bullHook &&
        minRecent <= -28 &&
        comp <= 15 &&
        rsi[i] <= 58 &&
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
  const zone: CompositeReversalSummary['zone'] =
    last.composite <= -42
      ? 'DİP ALIM BÖLGESİ'
      : last.composite >= 42
      ? 'TEPE SATIM BÖLGESİ'
      : last.composite > last.signalLine + 2
      ? 'POZİTİF MOMENTUM'
      : last.composite < last.signalLine - 2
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
    const dev = Math.max(1.8, bbMult * stdev);
    const bbUpper = mean + dev;
    const bbLower = mean - dev;

    const hist = clamp(rsiMa[i] - 50, -48, 48);
    const qqeLine = clamp(qqeCentered[i], -48, 48);

    const zone: QQEModPoint['zone'] =
      hist > bbUpper && hist > 1.5
        ? 'BULL_BREAKOUT'
        : hist < bbLower && hist < -1.5
        ? 'BEAR_BREAKOUT'
        : 'CHOP';

    const prevZone = i > 0 ? series[i - 1].zone : 'CHOP';
    const isClosed = candles[i]?.isClosed ?? true;

    let signal: QQEModPoint['signal'] = null;
    let strength = 0;

    if (isClosed && i >= 24 && i - lastSigIdx >= 10) {
      if (zone === 'BULL_BREAKOUT' && prevZone !== 'BULL_BREAKOUT' && qqeLine <= hist + 2 && lastSigType !== 'QQE AL') {
        signal = 'QQE AL';
        strength = Math.round(clamp(70 + (hist - bbUpper) * 1.4, 65, 96));
      } else if (
        zone === 'BEAR_BREAKOUT' &&
        prevZone !== 'BEAR_BREAKOUT' &&
        qqeLine >= hist - 2 &&
        lastSigType !== 'QQE SAT'
      ) {
        signal = 'QQE SAT';
        strength = Math.round(clamp(70 + (bbLower - hist) * 1.4, 65, 96));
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
    const isClosed = candles[i]?.isClosed ?? true;
    let signal: SchaffTrendCyclePoint['signal'] = null;
    let strength = 0;

    if (isClosed && i >= 24 && i - lastSigIdx >= 6) {
      if (prev <= 25 && cur > 25 && cur > prev && lastSigType !== 'STC AL') {
        signal = 'STC AL';
        strength = Math.round(clamp(70 + (cur - prev) * 1.4, 66, 96));
      } else if (prev >= 75 && cur < 75 && cur < prev && lastSigType !== 'STC SAT') {
        signal = 'STC SAT';
        strength = Math.round(clamp(70 + (prev - cur) * 1.4, 66, 96));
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
  const zone: SchaffTrendCycleSummary['zone'] =
    lastStc <= 25
      ? 'AŞIRI SATIM DİP'
      : lastStc >= 75
      ? 'AŞIRI ALIM DÖNÜŞ'
      : lastStc > 50 || (lastStc > 25 && lastStc > prevStc + 1.5)
      ? 'YÜKSELİŞ DÖNGÜSÜ'
      : lastStc < 50 || (lastStc < 75 && lastStc < prevStc - 1.5)
      ? 'DÜŞÜŞ DÖNGÜSÜ'
      : 'NÖTR / GEÇİŞ';

  return {
    series,
    currentStc: Number(lastStc.toFixed(1)),
    zone,
    lastSignal,
  };
}

