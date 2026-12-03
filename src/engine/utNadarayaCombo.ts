import {
  Candle,
  DerivativesData,
  TrendDirection,
  UtNadarayaComboSummary,
  UtNadarayaPoint,
  UtNadarayaSignal,
} from '../types/nexus';
import {
  calcADX,
  calcATR,
  calcCMF,
  calcCVD,
  calcChoppiness,
  calcEMA,
  calcMACD,
  calcNonRepaintingNW,
  calcOBV,
  calcRSI,
  calcRVOL,
  calcStochRSI,
  calcSupertrend,
  calcUTBot,
  calcWaveTrend,
  SeriesArrays,
} from './indicators';
import { evaluateBigVolumeGate } from './volumeImpulseGuard';

export interface UtNadarayaInput {
  candles: Candle[];
  arr: SeriesArrays;
  nwBandwidth?: number;
  nwMultiplier?: number;
  derivatives?: DerivativesData | null;
}

interface PatternMatch {
  name: string;
  weight: number;
}

/**
 * Strictly causal sniper Nadaraya-Watson + UT Bot + Multi-Indicator Fusion Engine.
 *
 * Key noise-elimination guarantees:
 * 1. Zero raw band-touch spam: plain channel touches during trends never emit SAT/AL arrows.
 * 2. Anti-Band-Walk Guard: if ADX + Supertrend + EMA21/50 + expanding MACD show an active
 *    trend walk along the upper/lower band, counter-trend signals are blocked unless
 *    exhaustion + candlestick reversal + momentum rollover + divergence/order-flow all align.
 * 3. Multi-pillar confirmation: combines Candlestick Reversal Patterns (Engulfing, Pin Bar,
 *    Morning/Evening Star, Liquidity Sweep SFP, Band Reclaim), StochRSI extreme cross,
 *    MACD histogram slope deceleration/turn, WaveTrend curl, Causal RSI/MACD Divergence,
 *    OBV/CVD/CMF flow, and Big-Volume FOMO Guard.
 * 4. Reset-to-mid-zone gating: blocks repeated signals on consecutive band candles until price
 *    cools back toward the channel midline or UT Bot confirms a clean flip.
 */
export function computeUtNadarayaCombo(input: UtNadarayaInput): UtNadarayaComboSummary {
  const { candles, arr, derivatives } = input;
  const n = arr.n;
  const nwBandwidth = input.nwBandwidth ?? 8.0;
  const rawMult = input.nwMultiplier ?? 2.8;
  const nwMultiplier = Math.max(2.45, Math.min(3.35, rawMult < 2.45 ? 2.8 : rawMult));

  if (n < 30) {
    return {
      series: [],
      signals: [],
      latestSignal: null,
      currentDirection: 'NÖTR',
      currentZone: 'ORTA TREND',
      strength: 0,
      headline: 'UT + Nadaraya için yeterli mum yok',
      reason: 'En az 30 kapanmış mum bekleniyor.',
      alignedIndicators: [],
      fusionCount: 0,
    };
  }

  const nw = calcNonRepaintingNW(arr.high, arr.low, arr.close, nwBandwidth, nwMultiplier, 120);
  const utAlert = calcUTBot(arr.high, arr.low, arr.close, 1.25, 10, 1);
  const utConfirm = calcUTBot(arr.high, arr.low, arr.close, 2.0, 10, 2);

  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const rsi = calcRSI(arr.close, 14);
  const stoch = calcStochRSI(arr.close, 14, 14, 3, 3);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const obv = calcOBV(arr.close, arr.volume);
  const obvEma = calcEMA(obv, 10);
  const cvd = calcCVD(arr.volume, arr.takerBuy);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const rvol = calcRVOL(arr.volume, 20);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);

  const series: UtNadarayaPoint[] = new Array(n);
  for (let i = 0; i < n; i++) {
    series[i] = {
      time: candles[i].time,
      nwMid: nw.mid[i],
      nwUpper: nw.upper[i],
      nwLower: nw.lower[i],
      utFastStop: utAlert.stop[i],
      utFastDir: utAlert.direction[i] >= 0 ? 1 : -1,
      utMainStop: utConfirm.stop[i],
      utMainDir: utConfirm.direction[i] >= 0 ? 1 : -1,
    };
  }

  // Causal candlestick reversal detector at closed bar i
  const detectBarPattern = (i: number, side: 'AL' | 'SAT', curAtr: number): PatternMatch | null => {
    if (i < 3) return null;
    const o = arr.open[i];
    const h = arr.high[i];
    const l = arr.low[i];
    const c = arr.close[i];
    const range = Math.max(h - l, curAtr * 0.15, 1e-9);
    const body = Math.abs(c - o);
    const upperWick = h - Math.max(o, c);
    const lowerWick = Math.min(o, c) - l;
    const upperWickRatio = upperWick / range;
    const lowerWickRatio = lowerWick / range;
    const closePos = (c - l) / range;

    const po = arr.open[i - 1];
    const ph = arr.high[i - 1];
    const pl = arr.low[i - 1];
    const pc = arr.close[i - 1];
    const pBody = Math.abs(pc - po);

    const p2o = arr.open[i - 2];
    const p2c = arr.close[i - 2];
    const p2Body = Math.abs(p2c - p2o);

    const recent3High = Math.max(arr.high[i - 1], arr.high[i - 2], arr.high[i - 3]);
    const recent3Low = Math.min(arr.low[i - 1], arr.low[i - 2], arr.low[i - 3]);

    if (side === 'SAT') {
      // 1. Evening Star (3-bar top reversal)
      if (
        p2c > p2o &&
        p2Body >= curAtr * 0.35 &&
        pBody <= p2Body * 0.48 &&
        c < o &&
        c <= (p2o + p2c) * 0.52
      ) {
        return { name: 'Evening Star', weight: 2 };
      }
      // 2. Bearish Engulfing
      if (
        pc > po &&
        c < o &&
        o >= pc - curAtr * 0.06 &&
        c <= po + curAtr * 0.04 &&
        body >= Math.max(pBody * 1.02, curAtr * 0.25) &&
        closePos <= 0.36
      ) {
        return { name: 'Bearish Engulfing', weight: 2 };
      }
      // 3. Shooting Star / Pin Bar Rejection
      if (
        upperWickRatio >= 0.48 &&
        lowerWickRatio <= 0.22 &&
        closePos <= 0.38 &&
        upperWick >= Math.max(body * 1.65, curAtr * 0.35)
      ) {
        return { name: 'Shooting Star / Pin Bar', weight: 2 };
      }
      // 4. Liquidity Sweep SFP Top
      if (
        h > recent3High &&
        c < recent3High &&
        ((c < o && closePos <= 0.45) || upperWickRatio >= 0.42)
      ) {
        return { name: 'Likidite Süpürme (SFP Tepe)', weight: 2 };
      }
      // 5. Nadaraya Upper Band Reclaim / Dark Cloud
      if (
        (ph >= nw.upper[i - 1] - curAtr * 0.04 || pc > nw.upper[i - 1]) &&
        c < nw.upper[i] &&
        c < o &&
        c <= (po + pc) * 0.55 &&
        closePos <= 0.44
      ) {
        return { name: 'Bant İçi Sert Ret', weight: 1 };
      }
      return null;
    }

    // side === 'AL'
    if (
      p2c < p2o &&
      p2Body >= curAtr * 0.35 &&
      pBody <= p2Body * 0.48 &&
      c > o &&
      c >= (p2o + p2c) * 0.48
    ) {
      return { name: 'Morning Star', weight: 2 };
    }
    if (
      pc < po &&
      c > o &&
      o <= pc + curAtr * 0.06 &&
      c >= po - curAtr * 0.04 &&
      body >= Math.max(pBody * 1.02, curAtr * 0.25) &&
      closePos >= 0.64
    ) {
      return { name: 'Bullish Engulfing', weight: 2 };
    }
    if (
      lowerWickRatio >= 0.48 &&
      upperWickRatio <= 0.22 &&
      closePos >= 0.62 &&
      lowerWick >= Math.max(body * 1.65, curAtr * 0.35)
    ) {
      return { name: 'Çekiç / Pin Bar', weight: 2 };
    }
    if (
      l < recent3Low &&
      c > recent3Low &&
      ((c > o && closePos >= 0.55) || lowerWickRatio >= 0.42)
    ) {
      return { name: 'Likidite Süpürme (SFP Dip)', weight: 2 };
    }
    if (
      (pl <= nw.lower[i - 1] + curAtr * 0.04 || pc < nw.lower[i - 1]) &&
      c > nw.lower[i] &&
      c > o &&
      c >= (po + pc) * 0.45 &&
      closePos >= 0.56
    ) {
      return { name: 'Bant İçi Güçlü Toparlanma', weight: 1 };
    }
    return null;
  };

  // Causal RSI + MACD Histogram Divergence over past [4..20] bars
  const detectCausalDivergence = (i: number, side: 'AL' | 'SAT'): string | null => {
    if (i < 24) return null;
    const lookStart = Math.max(4, i - 20);
    const lookEnd = i - 4;
    if (lookEnd <= lookStart) return null;

    if (side === 'SAT') {
      const curHigh = Math.max(arr.high[i], arr.high[i - 1]);
      const curRsi = Math.max(rsi[i] ?? 50, rsi[i - 1] ?? 50);
      const curHist = macd.hist[i] ?? 0;

      let bestHigh = -Infinity;
      let bestRsiAtHigh = 0;
      let bestHistAtHigh = -Infinity;
      for (let j = lookStart; j <= lookEnd; j++) {
        if (arr.high[j] > bestHigh) {
          bestHigh = arr.high[j];
          bestRsiAtHigh = rsi[j] ?? 50;
          bestHistAtHigh = macd.hist[j] ?? 0;
        }
      }
      if (curHigh >= bestHigh * 0.998 && curRsi <= bestRsiAtHigh - 3.2 && curRsi >= 52) {
        return 'RSI Ayı Uyumsuzluğu';
      }
      if (
        curHigh >= bestHigh * 0.998 &&
        bestHistAtHigh > 0 &&
        curHist < bestHistAtHigh * 0.72 &&
        curHist < (macd.hist[i - 1] ?? curHist)
      ) {
        return 'MACD İvme Uyumsuzluğu';
      }
      return null;
    }

    const curLow = Math.min(arr.low[i], arr.low[i - 1]);
    const curRsi = Math.min(rsi[i] ?? 50, rsi[i - 1] ?? 50);
    const curHist = macd.hist[i] ?? 0;

    let bestLow = Infinity;
    let bestRsiAtLow = 100;
    let bestHistAtLow = Infinity;
    for (let j = lookStart; j <= lookEnd; j++) {
      if (arr.low[j] < bestLow) {
        bestLow = arr.low[j];
        bestRsiAtLow = rsi[j] ?? 50;
        bestHistAtLow = macd.hist[j] ?? 0;
      }
    }
    if (curLow <= bestLow * 1.002 && curRsi >= bestRsiAtLow + 3.2 && curRsi <= 48) {
      return 'RSI Boğa Uyumsuzluğu';
    }
    if (
      curLow <= bestLow * 1.002 &&
      bestHistAtLow < 0 &&
      curHist > bestHistAtLow * 0.72 &&
      curHist > (macd.hist[i - 1] ?? curHist)
    ) {
      return 'MACD İvme Uyumsuzluğu';
    }
    return null;
  };

  const lastClosedIdx = Math.max(0, n - 2);
  const allSignals: UtNadarayaSignal[] = [];

  let lastDipIdx = -999;
  let lastTopIdx = -999;
  let lastLongIdx = -999;
  let lastShortIdx = -999;
  let lastAnyActionIdx = -999;

  // Track channel pullback reset between top/bottom reversals so band walks never spam
  let minNwPosSinceTop = 0.0;
  let maxNwPosSinceDip = 1.0;

  for (let i = 24; i <= lastClosedIdx; i++) {
    const close = arr.close[i];
    const prevClose = arr.close[i - 1];
    const open = arr.open[i];
    const high = arr.high[i];
    const low = arr.low[i];
    const curAtr = Math.max(atr[i] || 0, close * 0.002, 1e-9);
    const range = Math.max(high - low, curAtr * 0.15);
    const closePos = (close - low) / range;

    const nwL = nw.lower[i];
    const nwU = nw.upper[i];
    const nwM = nw.mid[i];
    const nwWidth = Math.max(nwU - nwL, curAtr * 1.2);
    const nwPos = (close - nwL) / nwWidth; // 0 = lower band, 1 = upper band

    if (nwPos < minNwPosSinceTop) minNwPosSinceTop = nwPos;
    if (nwPos > maxNwPosSinceDip) maxNwPosSinceDip = nwPos;

    const wt1 = wt.wt1[i];
    const wt1Prev = wt.wt1[i - 1];
    const wt2 = wt.wt2[i];
    const rsiVal = rsi[i] ?? 50;
    const rsiPrev = rsi[i - 1] ?? 50;

    const kVal = stoch.k[i] ?? 50;
    const kPrev = stoch.k[i - 1] ?? 50;
    const dVal = stoch.d[i] ?? 50;
    const dPrev = stoch.d[i - 1] ?? 50;

    const macdH = macd.hist[i] ?? 0;
    const macdHPrev = macd.hist[i - 1] ?? 0;
    const macdHPrev2 = macd.hist[i - 2] ?? macdHPrev;

    const obvBull = obv[i] > obvEma[i] && obv[i] >= obv[i - 1];
    const obvBear = obv[i] < obvEma[i] && obv[i] <= obv[i - 1];
    const cvdDelta3 = cvd.cvd[i] - cvd.cvd[Math.max(0, i - 3)];
    const cmfVal = cmf[i] ?? 0;

    const stBull = st.direction[i] === 1;
    const stBear = st.direction[i] === -1;
    const emaBullTrend = close > ema21[i] && ema21[i] > ema50[i];
    const emaBearTrend = close < ema21[i] && ema21[i] < ema50[i];
    const adxVal = adxRes.adx[i] ?? 18;
    const diPlus = adxRes.diPlus[i] ?? 20;
    const diMinus = adxRes.diMinus[i] ?? 20;
    const chopVal = chop[i] ?? 50;
    const trendHealthy = adxVal >= 18 && chopVal < 60;

    // Detect active "band-walk" and ADX-dominant strong trend regimes where counter-trend touches must NOT fire
    const macdExpandingUp = macdH > macdHPrev && (macdH > 0 || macdHPrev > macdHPrev2);
    const macdExpandingDown = macdH < macdHPrev && (macdH < 0 || macdHPrev < macdHPrev2);
    const adxBearDominance = adxVal >= 24 && diMinus > diPlus * 1.3 && close < ema21[i];
    const adxBullDominance = adxVal >= 24 && diPlus > diMinus * 1.3 && close > ema21[i];

    const strongBullWalk =
      (stBull && emaBullTrend && adxVal >= 22 && diPlus > diMinus && macdExpandingUp) ||
      (adxBullDominance && stBull && macdH >= 0 && cmfVal >= 0);
    const strongBearWalk =
      (stBear && emaBearTrend && adxVal >= 22 && diMinus > diPlus && macdExpandingDown) ||
      (adxBearDominance && stBear && macdH <= 0 && cmfVal <= 0);

    const bullExtremeMacroTrend =
      (stBull && emaBullTrend && adxVal >= 25 && diPlus > diMinus + 4) || adxBullDominance;
    const bearExtremeMacroTrend =
      (stBear && emaBearTrend && adxVal >= 25 && diMinus > diPlus + 4) || adxBearDominance;

    // Oscillator sniper hooks & crosses
    const stochBullCross =
      (kVal <= 32 || kPrev <= 28) &&
      ((kVal > dVal && kPrev <= dPrev) || (kVal > kPrev + 2.0 && kVal > dVal - 3));
    const stochBearCross =
      (kVal >= 68 || kPrev >= 72) &&
      ((kVal < dVal && kPrev >= dPrev) || (kVal < kPrev - 2.0 && kVal < dVal + 3));

    const macdBullTurn =
      macdH > macdHPrev && (macdHPrev <= macdHPrev2 || macdH > 0 || macd.macd[i] > macd.signal[i]);
    const macdBearTurn =
      macdH < macdHPrev && (macdHPrev >= macdHPrev2 || macdH < 0 || macd.macd[i] < macd.signal[i]);

    const wtBullTurn = wt1 > wt1Prev && (wt1 <= -20 || wt1 > wt2 || wt1Prev <= -35);
    const wtBearTurn = wt1 < wt1Prev && (wt1 >= 20 || wt1 < wt2 || wt1Prev >= 35);

    const fastFlipUp = utAlert.direction[i - 1] === -1 && utAlert.direction[i] === 1;
    const fastFlipDown = utAlert.direction[i - 1] === 1 && utAlert.direction[i] === -1;
    const mainFlipUp = utConfirm.direction[i - 1] === -1 && utConfirm.direction[i] === 1;
    const mainFlipDown = utConfirm.direction[i - 1] === 1 && utConfirm.direction[i] === -1;

    // Channel touch / reclaim proximity (causal)
    const touchedOrOutsideLower =
      low <= nwL + curAtr * 0.08 ||
      arr.low[i - 1] <= nw.lower[i - 1] + curAtr * 0.05 ||
      nwPos <= 0.14;
    const touchedOrOutsideUpper =
      high >= nwU - curAtr * 0.08 ||
      arr.high[i - 1] >= nw.upper[i - 1] - curAtr * 0.05 ||
      nwPos >= 0.86;

    // -----------------------------------------------------------------------
    // 1. Sniper Nadaraya Channel Reversal (DİP ↑ / TEPE ↓) — ZERO touch spam!
    // -----------------------------------------------------------------------
    const bullPattern = detectBarPattern(i, 'AL', curAtr);
    const bearPattern = detectBarPattern(i, 'SAT', curAtr);
    const bullDiv = detectCausalDivergence(i, 'AL');
    const bearDiv = detectCausalDivergence(i, 'SAT');

    // Bottom Reversal (DİP ↑)
    const dipResetOk = maxNwPosSinceDip >= 0.35 || i - lastDipIdx >= 11;
    if (
      touchedOrOutsideLower &&
      !(fastFlipUp || mainFlipUp) &&
      !strongBearWalk &&
      i - lastDipIdx >= 6 &&
      i - lastAnyActionIdx >= 3 &&
      dipResetOk &&
      bullPattern !== null
    ) {
      const oscAlign: string[] = [];
      if (stochBullCross) oscAlign.push('StochRSI↑');
      if (macdBullTurn) oscAlign.push('MACD İvme↑');
      if (wtBullTurn) oscAlign.push('WaveTrend↑');

      const structAlign: string[] = [];
      if (bullDiv) structAlign.push(bullDiv);
      if (obvBull || cvdDelta3 > 0 || cmfVal > 0.02) structAlign.push('OBV/CVD Alım');
      if (rsiVal <= 36 && rsiVal > rsiPrev) structAlign.push('RSI Dönüş');

      const reqOsc = bearExtremeMacroTrend ? 3 : 2;
      const reqStruct = bearExtremeMacroTrend ? 2 : 1;
      const adxFlowGate = !adxBearDominance || obvBull || cmfVal > 0 || bullDiv !== null;

      if (oscAlign.length >= reqOsc && structAlign.length >= reqStruct && close > open && adxFlowGate) {
        const gate = evaluateBigVolumeGate({
          idx: i,
          side: 'AL',
          candles,
          arr,
          atr,
          ema21,
          rvol,
          obv,
          obvEma,
          cvd: cvd.cvd,
          cmf,
          rsi,
          nwUpper: nw.upper,
          nwLower: nw.lower,
          derivatives: i === lastClosedIdx ? derivatives : undefined,
          isLiveEvalBar: i === lastClosedIdx,
        });

        if (gate.allowed) {
          const aligned = ['Nadaraya Alt Bant', bullPattern.name, ...oscAlign, ...structAlign];
          const recentLow = Math.min(low, arr.low[i - 1], arr.low[Math.max(0, i - 2)]);
          const stopLoss = Math.min(recentLow - curAtr * 0.4, close - curAtr * 1.25);
          const risk = Math.max(Math.abs(close - stopLoss), curAtr * 0.75);
          const tp1 = Math.max(close + risk * 1.45, nwM > close + curAtr * 0.4 ? nwM : close + risk * 1.45);
          const tp2 = Math.max(tp1 + risk * 0.9, nwU);
          const conf = Math.min(93, Math.round(78 + oscAlign.length * 3 + structAlign.length * 2 + gate.confidenceBonus));

          const sig: UtNadarayaSignal = {
            barIndex: i,
            time: candles[i].time,
            kind: 'DIP_BUY',
            direction: 'AL',
            label: 'DİP ↑',
            price: close,
            confidence: conf,
            stopLoss,
            tp1,
            tp2,
            riskReward: Number((Math.abs(tp1 - close) / risk).toFixed(2)),
            reason: `Nadaraya alt bantta çoklu dönüş teyidi (${aligned.join(' · ')}).`,
            isBigVolConfirmed: gate.isConfirmedBigVolume,
            isBandFusion: true,
            alignedIndicators: aligned,
          };
          allSignals.push(sig);
          lastDipIdx = i;
          lastLongIdx = i;
          lastAnyActionIdx = i;
          maxNwPosSinceDip = nwPos;
        }
      }
    }

    // Top Reversal (TEPE ↓)
    const topResetOk = minNwPosSinceTop <= 0.65 || i - lastTopIdx >= 11;
    if (
      touchedOrOutsideUpper &&
      !(fastFlipDown || mainFlipDown) &&
      !strongBullWalk &&
      i - lastTopIdx >= 6 &&
      i - lastAnyActionIdx >= 3 &&
      topResetOk &&
      bearPattern !== null
    ) {
      const oscAlign: string[] = [];
      if (stochBearCross) oscAlign.push('StochRSI↓');
      if (macdBearTurn) oscAlign.push('MACD İvme↓');
      if (wtBearTurn) oscAlign.push('WaveTrend↓');

      const structAlign: string[] = [];
      if (bearDiv) structAlign.push(bearDiv);
      if (obvBear || cvdDelta3 < 0 || cmfVal < -0.02) structAlign.push('OBV/CVD Satış');
      if (rsiVal >= 64 && rsiVal < rsiPrev) structAlign.push('RSI Yorgunluk');

      const reqOsc = bullExtremeMacroTrend ? 3 : 2;
      const reqStruct = bullExtremeMacroTrend ? 2 : 1;
      const adxFlowGate = !adxBullDominance || obvBear || cmfVal < 0 || bearDiv !== null;

      if (oscAlign.length >= reqOsc && structAlign.length >= reqStruct && close < open && adxFlowGate) {
        const gate = evaluateBigVolumeGate({
          idx: i,
          side: 'SAT',
          candles,
          arr,
          atr,
          ema21,
          rvol,
          obv,
          obvEma,
          cvd: cvd.cvd,
          cmf,
          rsi,
          nwUpper: nw.upper,
          nwLower: nw.lower,
          derivatives: i === lastClosedIdx ? derivatives : undefined,
          isLiveEvalBar: i === lastClosedIdx,
        });

        if (gate.allowed) {
          const aligned = ['Nadaraya Üst Bant', bearPattern.name, ...oscAlign, ...structAlign];
          const recentHigh = Math.max(high, arr.high[i - 1], arr.high[Math.max(0, i - 2)]);
          const stopLoss = Math.max(recentHigh + curAtr * 0.4, close + curAtr * 1.25);
          const risk = Math.max(Math.abs(stopLoss - close), curAtr * 0.75);
          const tp1 = Math.min(close - risk * 1.45, nwM < close - curAtr * 0.4 ? nwM : close - risk * 1.45);
          const tp2 = Math.min(tp1 - risk * 0.9, nwL);
          const conf = Math.min(93, Math.round(78 + oscAlign.length * 3 + structAlign.length * 2 + gate.confidenceBonus));

          const sig: UtNadarayaSignal = {
            barIndex: i,
            time: candles[i].time,
            kind: 'TOP_SELL',
            direction: 'SAT',
            label: 'TEPE ↓',
            price: close,
            confidence: conf,
            stopLoss,
            tp1,
            tp2,
            riskReward: Number((Math.abs(close - tp1) / risk).toFixed(2)),
            reason: `Nadaraya üst bantta çoklu tepe reddi (${aligned.join(' · ')}).`,
            isBigVolConfirmed: gate.isConfirmedBigVolume,
            isBandFusion: true,
            alignedIndicators: aligned,
          };
          allSignals.push(sig);
          lastTopIdx = i;
          lastShortIdx = i;
          lastAnyActionIdx = i;
          minNwPosSinceTop = nwPos;
        }
      }
    }

    // -----------------------------------------------------------------------
    // 2. UT Bot + Nadaraya Fusion & Trend Pullback Entries (AL / SAT / GÜÇLÜ)
    // -----------------------------------------------------------------------
    if (!fastFlipUp && !fastFlipDown && !mainFlipUp && !mainFlipDown) continue;

    const bullTrigger = fastFlipUp || mainFlipUp;
    const bearTrigger = fastFlipDown || mainFlipDown;
    if (bullTrigger && bearTrigger) continue;

    const side: 'AL' | 'SAT' = bullTrigger ? 'AL' : 'SAT';
    const isBuy = side === 'AL';

    // Never chase exhausted extremes at the wrong band edge
    if (isBuy && nwPos >= 0.84 && (rsiVal >= 66 || kVal >= 82)) continue;
    if (!isBuy && nwPos <= 0.16 && (rsiVal <= 34 || kVal <= 18)) continue;

    // Anti-Band-Walk counter-trend veto: do NOT let fast UT flip short while strong bull walk runs (and vice versa)
    if (!isBuy && strongBullWalk) continue;
    if (isBuy && strongBearWalk) continue;

    const aligned: string[] = [];
    let hasMomentumConfirm = false;
    let hasNwBandFusion = false;

    if (isBuy) {
      if (fastFlipUp && utConfirm.direction[i] === 1) aligned.push('Çift UT Bot');
      else aligned.push('UT Bot');

      hasNwBandFusion = i - lastDipIdx <= 6 || nwPos <= 0.32 || touchedOrOutsideLower;
      if (hasNwBandFusion) aligned.push('Nadaraya Alt Bölge');
      if (bullPattern) aligned.push(bullPattern.name);
      if (bullDiv) aligned.push(bullDiv);
      if (stochBullCross || (kVal > dVal && kVal <= 62)) {
        aligned.push('StochRSI↑');
        hasMomentumConfirm = true;
      }
      if (macdBullTurn) {
        aligned.push('MACD↑');
        hasMomentumConfirm = true;
      }
      if (wtBullTurn) {
        aligned.push('WaveTrend↑');
        hasMomentumConfirm = true;
      }
      if (obvBull && (cvdDelta3 > 0 || cmfVal > 0)) aligned.push('OBV/CVD');
      if (stBull || emaBullTrend) aligned.push(stBull ? 'Supertrend' : 'EMA21>50');
      if (trendHealthy && diPlus >= diMinus) aligned.push('ADX Yön');

      // Counter-trend UT buy against bearish Supertrend+EMA or ADX DI- dominance requires Nadaraya fusion + candle pattern/divergence + flow backing
      const counterTrend = (stBear && emaBearTrend) || adxBearDominance;
      if (counterTrend && (!hasNwBandFusion || (!bullPattern && !bullDiv) || (adxBearDominance && !obvBull && cmfVal <= 0))) continue;
      if (!hasMomentumConfirm) continue;
      if (aligned.length < (hasNwBandFusion ? 3 : 4)) continue;
      if (!(close > open || closePos >= 0.52)) continue;
    } else {
      if (fastFlipDown && utConfirm.direction[i] === -1) aligned.push('Çift UT Bot');
      else aligned.push('UT Bot');

      hasNwBandFusion = i - lastTopIdx <= 6 || nwPos >= 0.68 || touchedOrOutsideUpper;
      if (hasNwBandFusion) aligned.push('Nadaraya Üst Bölge');
      if (bearPattern) aligned.push(bearPattern.name);
      if (bearDiv) aligned.push(bearDiv);
      if (stochBearCross || (kVal < dVal && kVal >= 38)) {
        aligned.push('StochRSI↓');
        hasMomentumConfirm = true;
      }
      if (macdBearTurn) {
        aligned.push('MACD↓');
        hasMomentumConfirm = true;
      }
      if (wtBearTurn) {
        aligned.push('WaveTrend↓');
        hasMomentumConfirm = true;
      }
      if (obvBear && (cvdDelta3 < 0 || cmfVal < 0)) aligned.push('OBV/CVD');
      if (stBear || emaBearTrend) aligned.push(stBear ? 'Supertrend' : 'EMA21<50');
      if (trendHealthy && diMinus >= diPlus) aligned.push('ADX Yön');

      // Counter-trend UT sell against bullish Supertrend+EMA or ADX DI+ dominance requires Nadaraya fusion + candle pattern/divergence + flow backing
      const counterTrend = (stBull && emaBullTrend) || adxBullDominance;
      if (counterTrend && (!hasNwBandFusion || (!bearPattern && !bearDiv) || (adxBullDominance && !obvBear && cmfVal >= 0))) continue;
      if (!hasMomentumConfirm) continue;
      if (aligned.length < (hasNwBandFusion ? 3 : 4)) continue;
      if (!(close < open || closePos <= 0.48)) continue;
    }

    if (i - lastAnyActionIdx < 3) continue;
    if (isBuy && i - lastLongIdx < 6) continue;
    if (!isBuy && i - lastShortIdx < 6) continue;

    const gate = evaluateBigVolumeGate({
      idx: i,
      side,
      candles,
      arr,
      atr,
      ema21,
      rvol,
      obv,
      obvEma,
      cvd: cvd.cvd,
      cmf,
      rsi,
      nwUpper: nw.upper,
      nwLower: nw.lower,
      derivatives: i === lastClosedIdx ? derivatives : undefined,
      isLiveEvalBar: i === lastClosedIdx,
    });
    if (!gate.allowed) continue;

    const hasPatternOrDiv = isBuy ? Boolean(bullPattern || bullDiv) : Boolean(bearPattern || bearDiv);
    const isSuperCombo = hasNwBandFusion && aligned.length >= 4 && (hasPatternOrDiv || aligned.length >= 5);

    let baseConf = isSuperCombo ? 84 : hasNwBandFusion ? 79 : 75;
    baseConf += Math.min(10, (aligned.length - 3) * 2.5);
    if (mainFlipUp || mainFlipDown) baseConf += 3;
    const conf = Math.min(96, Math.round(baseConf + gate.confidenceBonus));

    const recentLow = Math.min(low, arr.low[i - 1], arr.low[Math.max(0, i - 2)]);
    const recentHigh = Math.max(high, arr.high[i - 1], arr.high[Math.max(0, i - 2)]);

    const stopLoss = isBuy
      ? Math.min(recentLow - curAtr * 0.35, utConfirm.stop[i] < close ? utConfirm.stop[i] : close - curAtr * 1.4)
      : Math.max(recentHigh + curAtr * 0.35, utConfirm.stop[i] > close ? utConfirm.stop[i] : close + curAtr * 1.4);

    const risk = Math.max(Math.abs(close - stopLoss), curAtr * 0.75);
    const tp1 = isBuy
      ? Math.max(close + risk * 1.45, nwM > close + curAtr * 0.5 ? nwM : close + risk * 1.45)
      : Math.min(close - risk * 1.45, nwM < close - curAtr * 0.5 ? nwM : close - risk * 1.45);
    const tp2 = isBuy
      ? Math.max(tp1 + risk * 0.9, nwU > close + risk * 1.9 ? nwU : close + risk * 2.5)
      : Math.min(tp1 - risk * 0.9, nwL < close - risk * 1.9 ? nwL : close - risk * 2.5);
    const riskReward = Number((Math.abs(tp1 - close) / risk).toFixed(2));

    const kind: UtNadarayaSignal['kind'] = isSuperCombo
      ? isBuy
        ? 'COMBO_BUY'
        : 'COMBO_SELL'
      : isBuy
      ? 'UT_BUY'
      : 'UT_SELL';

    const label = isSuperCombo
      ? isBuy
        ? 'GÜÇLÜ AL ★'
        : 'GÜÇLÜ SAT ★'
      : isBuy
      ? 'AL'
      : 'SAT';

    const baseReason = isSuperCombo
      ? `UT Bot + Nadaraya füzyon dönüşü (${aligned.join(' · ')}).`
      : hasNwBandFusion
      ? `UT Bot + Nadaraya bant bölgesinde teyitli dönüş (${aligned.join(' · ')}).`
      : `UT Bot trend devam/dönüş teyidi (${aligned.join(' · ')}).`;

    const reason = gate.isConfirmedBigVolume ? `${baseReason} · ${gate.reason}` : baseReason;

    const sigObj: UtNadarayaSignal = {
      barIndex: i,
      time: candles[i].time,
      kind,
      direction: side,
      label,
      price: close,
      confidence: conf,
      stopLoss,
      tp1,
      tp2,
      riskReward,
      reason,
      isBigVolConfirmed: gate.isConfirmedBigVolume,
      isBandFusion: hasNwBandFusion,
      alignedIndicators: aligned,
    };

    allSignals.push(sigObj);

    lastAnyActionIdx = i;
    if (isBuy) {
      lastLongIdx = i;
      maxNwPosSinceDip = nwPos;
    } else {
      lastShortIdx = i;
      minNwPosSinceTop = nwPos;
    }
  }

  const recentSignals = allSignals.slice(-28);
  const latestSignal = recentSignals.length > 0 ? recentSignals[recentSignals.length - 1] : null;

  const curClose = arr.close[lastClosedIdx];
  const curNwL = nw.lower[lastClosedIdx];
  const curNwU = nw.upper[lastClosedIdx];
  const curNwWidth = Math.max(curNwU - curNwL, (atr[lastClosedIdx] || curClose * 0.01) * 1.2);
  const curNwPos = (curClose - curNwL) / curNwWidth;

  const fastBull = utAlert.direction[lastClosedIdx] === 1;
  const mainBull = utConfirm.direction[lastClosedIdx] === 1;
  const adxEnd = adxRes.adx[lastClosedIdx] ?? 18;
  const endBearDom = adxEnd >= 24 && (adxRes.diMinus[lastClosedIdx] ?? 20) > (adxRes.diPlus[lastClosedIdx] ?? 20) * 1.25 && curClose < ema21[lastClosedIdx];
  const endBullDom = adxEnd >= 24 && (adxRes.diPlus[lastClosedIdx] ?? 20) > (adxRes.diMinus[lastClosedIdx] ?? 20) * 1.25 && curClose > ema21[lastClosedIdx];

  let currentDirection: TrendDirection = 'NÖTR';
  if (fastBull && mainBull) currentDirection = 'AL';
  else if (!fastBull && !mainBull) currentDirection = 'SAT';
  else if (
    latestSignal &&
    lastClosedIdx - latestSignal.barIndex <= 6 &&
    !(latestSignal.direction === 'AL' && endBearDom) &&
    !(latestSignal.direction === 'SAT' && endBullDom)
  ) {
    currentDirection = latestSignal.direction;
  } else if (endBearDom) {
    currentDirection = 'SAT';
  } else if (endBullDom) {
    currentDirection = 'AL';
  }

  let currentZone: UtNadarayaComboSummary['currentZone'] = 'ORTA TREND';
  if (curNwPos <= 0.24) currentZone = 'ALT BANT DİBİ';
  else if (curNwPos >= 0.76) currentZone = 'ÜST BANT TEPESİ';
  else if (fastBull !== mainBull) currentZone = 'GEÇİŞ';

  let strength = 54;
  if (fastBull === mainBull) strength += 16;
  if (currentZone === 'ALT BANT DİBİ' && fastBull) strength += 14;
  if (currentZone === 'ÜST BANT TEPESİ' && !fastBull) strength += 14;
  if (latestSignal && lastClosedIdx - latestSignal.barIndex <= 6) {
    strength = Math.max(strength + 8, latestSignal.confidence - 4);
  }
  strength = Math.min(96, Math.max(24, strength));

  const barsSinceLatest = latestSignal ? lastClosedIdx - latestSignal.barIndex : 999;
  const alignedIndicators = latestSignal?.alignedIndicators ?? [];
  const headline =
    latestSignal && barsSinceLatest <= 8
      ? `${latestSignal.label} (${barsSinceLatest === 0 ? 'Yeni Mum' : `${barsSinceLatest} mum önce`}) · %${latestSignal.confidence}`
      : currentDirection === 'AL'
      ? `UT+NW Yükseliş Rejimi · ${currentZone}`
      : currentDirection === 'SAT'
      ? `UT+NW Düşüş Rejimi · ${currentZone}`
      : `UT+NW Geçiş Bölgesi · ${currentZone}`;

  const reason =
    latestSignal && barsSinceLatest <= 8
      ? latestSignal.reason
      : `UT Bot ${fastBull ? 'AL' : 'SAT'} / Ana ${mainBull ? 'AL' : 'SAT'} · Nadaraya bandı %${Math.round(
          Math.min(100, Math.max(0, curNwPos * 100))
        )} konumunda.`;

  return {
    series,
    signals: recentSignals,
    latestSignal,
    currentDirection,
    currentZone,
    strength,
    headline,
    reason,
    alignedIndicators,
    fusionCount: alignedIndicators.length,
  };
}
