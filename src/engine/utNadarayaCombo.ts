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

/**
 * Strictly causal LuxAlgo Nadaraya-Watson Envelope + UT Bot Alerts fusion engine.
 * - Uses spike-winsorized causal MAE envelope (no single-bar ATR runaway).
 * - Fires context-aware NW AL / NW SAT (and early NW ▲ / ▼ band alerts) on channel
 *   touches/crossovers validated by WaveTrend, RSI/StochRSI, MACD, OBV/CVD/CMF, ADX/Chop.
 * - Fuses UT Bot flips + Nadaraya channel alerts into GÜÇLÜ AL ★ / GÜÇLÜ SAT ★.
 * - Every actionable entry passes evaluateBigVolumeGate against post-spike FOMO traps.
 */
export function computeUtNadarayaCombo(input: UtNadarayaInput): UtNadarayaComboSummary {
  const { candles, arr, derivatives } = input;
  const n = arr.n;
  const nwBandwidth = input.nwBandwidth ?? 8.0;
  // Calibrated for causal endpoint MAE: ~2.7 gives tight LuxAlgo-like channel fit without lag
  const nwMultiplier = Math.max(2.35, Math.min(3.15, input.nwMultiplier ?? 2.72));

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
  const utAlert = calcUTBot(arr.high, arr.low, arr.close, 1.15, 10, 1);
  const utConfirm = calcUTBot(arr.high, arr.low, arr.close, 1.85, 10, 2);

  const ema21 = calcEMA(arr.close, 21);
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

  const lastClosedIdx = Math.max(0, n - 2);
  const allSignals: UtNadarayaSignal[] = [];
  const actionableSignals: UtNadarayaSignal[] = [];

  let lastNwLowIdx = -999;
  let lastNwHighIdx = -999;
  let lastLongIdx = -999;
  let lastShortIdx = -999;
  let lastAnyActionIdx = -999;

  for (let i = 24; i <= lastClosedIdx; i++) {
    const close = arr.close[i];
    const prevClose = arr.close[i - 1];
    const open = arr.open[i];
    const high = arr.high[i];
    const low = arr.low[i];
    const curAtr = Math.max(atr[i] || 0, close * 0.002, 1e-9);
    const range = Math.max(high - low, curAtr * 0.15);
    const closePos = (close - low) / range;
    const lowerWickRatio = (Math.min(open, close) - low) / range;
    const upperWickRatio = (high - Math.max(open, close)) / range;

    const nwL = nw.lower[i];
    const nwU = nw.upper[i];
    const nwM = nw.mid[i];
    const nwWidth = Math.max(nwU - nwL, curAtr * 1.2);
    const nwPos = (close - nwL) / nwWidth; // 0 = lower band, 1 = upper band

    const wt1 = wt.wt1[i];
    const wt1Prev = wt.wt1[i - 1];
    const wt2 = wt.wt2[i];
    const rsiVal = rsi[i] ?? 50;
    const rsiPrev = rsi[i - 1] ?? 50;
    const kVal = stoch.k[i] ?? 50;
    const dVal = stoch.d[i] ?? 50;
    const macdH = macd.hist[i] ?? 0;
    const macdHPrev = macd.hist[i - 1] ?? 0;
    const obvBull = obv[i] > obvEma[i] || obv[i] > obv[i - 2];
    const obvBear = obv[i] < obvEma[i] || obv[i] < obv[i - 2];
    const cvdDelta3 = cvd.cvd[i] - cvd.cvd[Math.max(0, i - 3)];
    const cmfVal = cmf[i] ?? 0;
    const stBull = st.direction[i] === 1;
    const stBear = st.direction[i] === -1;
    const emaBull = close >= ema21[i];
    const emaBear = close <= ema21[i];
    const adxVal = adxRes.adx[i] ?? 18;
    const chopVal = chop[i] ?? 50;
    const trendHealthy = adxVal >= 18 && chopVal < 60;
    const strongTrend = adxVal >= 26 && chopVal < 50;

    // -----------------------------------------------------------------------
    // 1. Nadaraya-Watson Channel Arrival / Cross Signals (Context-Aware)
    // -----------------------------------------------------------------------
    const crossUnderLower = close < nwL && prevClose >= nw.lower[i - 1];
    const crossBackInsideLower = prevClose < nw.lower[i - 1] && close >= nwL;
    const touchedLowerBand = low <= nwL + curAtr * 0.05;
    const atLowerChannel = crossUnderLower || crossBackInsideLower || touchedLowerBand;

    const crossOverUpper = close > nwU && prevClose <= nw.upper[i - 1];
    const crossBackInsideUpper = prevClose > nw.upper[i - 1] && close <= nwU;
    const touchedUpperBand = high >= nwU - curAtr * 0.05;
    const atUpperChannel = crossOverUpper || crossBackInsideUpper || touchedUpperBand;

    const fastFlipUp = utAlert.direction[i - 1] === -1 && utAlert.direction[i] === 1;
    const fastFlipDown = utAlert.direction[i - 1] === 1 && utAlert.direction[i] === -1;
    const mainFlipUp = utConfirm.direction[i - 1] === -1 && utConfirm.direction[i] === 1;
    const mainFlipDown = utConfirm.direction[i - 1] === 1 && utConfirm.direction[i] === -1;

    if (atLowerChannel && i - lastNwLowIdx >= 3) {
      const nwAligned: string[] = ['Nadaraya Alt Bant'];
      if (lowerWickRatio >= 0.28 || closePos >= 0.50 || crossBackInsideLower) nwAligned.push('Fitil/Tepki');
      if (wt1 <= -28 || wt1 > wt1Prev) nwAligned.push('WaveTrend');
      if (rsiVal <= 38 || kVal <= 28 || rsiVal > rsiPrev) nwAligned.push('RSI/Stoch');
      if (macdH > macdHPrev) nwAligned.push('MACD İvme');
      if (obvBull || cvdDelta3 > 0 || cmfVal > -0.02) nwAligned.push('OBV/CVD');

      const minReq = strongTrend ? 3 : 2;
      const hasRejection = lowerWickRatio >= 0.28 || close > open || crossBackInsideLower || fastFlipUp;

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

      const isConfirmedNwBuy = nwAligned.length >= minReq + 1 && hasRejection && gate.allowed;
      lastNwLowIdx = i;

      const risk = Math.max(curAtr * 1.15, close * 0.004);
      const nwStop = Math.min(low - curAtr * 0.4, close - risk);
      const nwTp1 = Math.max(close + risk * 1.35, nwM > close + curAtr * 0.35 ? nwM : close + risk * 1.35);
      const nwTp2 = Math.max(nwTp1 + risk * 0.85, nwU);
      const nwConf = isConfirmedNwBuy
        ? Math.min(91, Math.round(74 + (nwAligned.length - 2) * 3 + gate.confidenceBonus))
        : 66;

      // Avoid emitting duplicate NW_AL on the exact same bar where UT Bot also flips into COMBO_BUY
      if (!(fastFlipUp || mainFlipUp)) {
        const sig: UtNadarayaSignal = {
          barIndex: i,
          time: candles[i].time,
          kind: 'NW_TOUCH_LOW',
          direction: 'AL',
          label: isConfirmedNwBuy ? 'NW AL' : 'NW',
          price: close,
          confidence: nwConf,
          stopLoss: nwStop,
          tp1: nwTp1,
          tp2: nwTp2,
          riskReward: Number((Math.abs(nwTp1 - close) / Math.max(1e-9, Math.abs(close - nwStop))).toFixed(2)),
          reason: isConfirmedNwBuy
            ? `Nadaraya alt kanalı teması/kırılımı sonrası güçlü dip dönüşü (${nwAligned.join(' · ')}).`
            : `Fiyat Nadaraya alt bandına (${nwL.toFixed(4)}) ulaştı — erken dip teması, teyit bekleniyor.`,
          isBigVolConfirmed: gate.isConfirmedBigVolume,
          alignedIndicators: nwAligned,
        };
        allSignals.push(sig);
        if (isConfirmedNwBuy) actionableSignals.push(sig);
      }
    }

    if (atUpperChannel && i - lastNwHighIdx >= 3) {
      const nwAligned: string[] = ['Nadaraya Üst Bant'];
      if (upperWickRatio >= 0.28 || closePos <= 0.50 || crossBackInsideUpper) nwAligned.push('Fitil/Ret');
      if (wt1 >= 28 || wt1 < wt1Prev) nwAligned.push('WaveTrend');
      if (rsiVal >= 62 || kVal >= 72 || rsiVal < rsiPrev) nwAligned.push('RSI/Stoch');
      if (macdH < macdHPrev) nwAligned.push('MACD İvme');
      if (obvBear || cvdDelta3 < 0 || cmfVal < 0.02) nwAligned.push('OBV/CVD');

      const minReq = strongTrend ? 3 : 2;
      const hasRejection = upperWickRatio >= 0.28 || close < open || crossBackInsideUpper || fastFlipDown;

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

      const isConfirmedNwSell = nwAligned.length >= minReq + 1 && hasRejection && gate.allowed;
      lastNwHighIdx = i;

      const risk = Math.max(curAtr * 1.15, close * 0.004);
      const nwStop = Math.max(high + curAtr * 0.4, close + risk);
      const nwTp1 = Math.min(close - risk * 1.35, nwM < close - curAtr * 0.35 ? nwM : close - risk * 1.35);
      const nwTp2 = Math.min(nwTp1 - risk * 0.85, nwL);
      const nwConf = isConfirmedNwSell
        ? Math.min(91, Math.round(74 + (nwAligned.length - 2) * 3 + gate.confidenceBonus))
        : 66;

      if (!(fastFlipDown || mainFlipDown)) {
        const sig: UtNadarayaSignal = {
          barIndex: i,
          time: candles[i].time,
          kind: 'NW_TOUCH_HIGH',
          direction: 'SAT',
          label: isConfirmedNwSell ? 'NW SAT' : 'NW',
          price: close,
          confidence: nwConf,
          stopLoss: nwStop,
          tp1: nwTp1,
          tp2: nwTp2,
          riskReward: Number((Math.abs(close - nwTp1) / Math.max(1e-9, Math.abs(nwStop - close))).toFixed(2)),
          reason: isConfirmedNwSell
            ? `Nadaraya üst kanalı teması/taşması sonrası tepe satış reddi (${nwAligned.join(' · ')}).`
            : `Fiyat Nadaraya üst bandına (${nwU.toFixed(4)}) ulaştı — erken tepe teması, teyit bekleniyor.`,
          isBigVolConfirmed: gate.isConfirmedBigVolume,
          alignedIndicators: nwAligned,
        };
        allSignals.push(sig);
        if (isConfirmedNwSell) actionableSignals.push(sig);
      }
    }

    // -----------------------------------------------------------------------
    // 2. UT Bot Alerts & Nadaraya Fusion
    // -----------------------------------------------------------------------
    if (!fastFlipUp && !fastFlipDown && !mainFlipUp && !mainFlipDown) continue;

    const bullTrigger = fastFlipUp || mainFlipUp;
    const bearTrigger = fastFlipDown || mainFlipDown;
    if (bullTrigger && bearTrigger) continue;

    const side: 'AL' | 'SAT' = bullTrigger ? 'AL' : 'SAT';
    const isBuy = side === 'AL';

    const aligned: string[] = [];
    if (isBuy) {
      if (fastFlipUp && utConfirm.direction[i] === 1) aligned.push('Çift UT Bot');
      else aligned.push('UT Bot');

      const nwNearBottom = i - lastNwLowIdx <= 5 || nwPos <= 0.28;
      if (nwNearBottom) aligned.push('Nadaraya Alt Bant');
      if (wt1 > wt1Prev && (wt1 > wt2 || wt1 <= -20)) aligned.push('WaveTrend');
      if ((rsiVal > rsiPrev && rsiVal <= 62) || (kVal > dVal && kVal <= 55)) aligned.push('RSI/Stoch');
      if (macdH > macdHPrev || macdH > 0) aligned.push('MACD');
      if (obvBull && (cvdDelta3 > 0 || cmfVal > 0)) aligned.push('OBV/CVD');
      if (stBull || emaBull) aligned.push(stBull ? 'Supertrend' : 'EMA21');
      if (trendHealthy && adxRes.diPlus[i] >= adxRes.diMinus[i]) aligned.push('ADX');

      if (nwPos >= 0.88 && rsiVal >= 70 && !stBull) continue;
      if (aligned.length < 2 && !(close > open && closePos >= 0.55)) continue;
    } else {
      if (fastFlipDown && utConfirm.direction[i] === -1) aligned.push('Çift UT Bot');
      else aligned.push('UT Bot');

      const nwNearTop = i - lastNwHighIdx <= 5 || nwPos >= 0.72;
      if (nwNearTop) aligned.push('Nadaraya Üst Bant');
      if (wt1 < wt1Prev && (wt1 < wt2 || wt1 >= 20)) aligned.push('WaveTrend');
      if ((rsiVal < rsiPrev && rsiVal >= 38) || (kVal < dVal && kVal >= 45)) aligned.push('RSI/Stoch');
      if (macdH < macdHPrev || macdH < 0) aligned.push('MACD');
      if (obvBear && (cvdDelta3 < 0 || cmfVal < 0)) aligned.push('OBV/CVD');
      if (stBear || emaBear) aligned.push(stBear ? 'Supertrend' : 'EMA21');
      if (trendHealthy && adxRes.diMinus[i] >= adxRes.diPlus[i]) aligned.push('ADX');

      if (nwPos <= 0.12 && rsiVal <= 30 && !stBear) continue;
      if (aligned.length < 2 && !(close < open && closePos <= 0.45)) continue;
    }

    if (i - lastAnyActionIdx < 2) continue;
    if (isBuy && i - lastLongIdx < 4) continue;
    if (!isBuy && i - lastShortIdx < 4) continue;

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

    const hasNwBandFusion = isBuy
      ? i - lastNwLowIdx <= 5 || nwPos <= 0.28
      : i - lastNwHighIdx <= 5 || nwPos >= 0.72;

    const isSuperCombo = hasNwBandFusion && aligned.length >= 4;

    let baseConf = isSuperCombo ? 83 : hasNwBandFusion ? 78 : 73;
    baseConf += Math.min(10, (aligned.length - 2) * 2.5);
    if (mainFlipUp || mainFlipDown) baseConf += 3;
    const conf = Math.min(96, Math.round(baseConf + gate.confidenceBonus));

    const recentLow = Math.min(low, arr.low[i - 1], arr.low[Math.max(0, i - 2)]);
    const recentHigh = Math.max(high, arr.high[i - 1], arr.high[Math.max(0, i - 2)]);

    const stopLoss = isBuy
      ? Math.min(recentLow - curAtr * 0.35, utConfirm.stop[i] < close ? utConfirm.stop[i] : close - curAtr * 1.4)
      : Math.max(recentHigh + curAtr * 0.35, utConfirm.stop[i] > close ? utConfirm.stop[i] : close + curAtr * 1.4);

    const risk = Math.max(Math.abs(close - stopLoss), curAtr * 0.75);
    const tp1 = isBuy
      ? Math.max(close + risk * 1.4, nwM > close + curAtr * 0.5 ? nwM : close + risk * 1.4)
      : Math.min(close - risk * 1.4, nwM < close - curAtr * 0.5 ? nwM : close - risk * 1.4);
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
      ? `UT Bot + Nadaraya kanal uyarısı birleşti (${aligned.join(' · ')}).`
      : hasNwBandFusion
      ? `UT Bot + Nadaraya bant bölgesinde dönüş (${aligned.join(' · ')}).`
      : `UT Bot ${side} sinyali · ${aligned.join(' · ')} teyitli.`;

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
    actionableSignals.push(sigObj);

    lastAnyActionIdx = i;
    if (isBuy) lastLongIdx = i;
    else lastShortIdx = i;
  }

  const recentSignals = allSignals.slice(-36);
  const latestSignal =
    actionableSignals.length > 0
      ? actionableSignals[actionableSignals.length - 1]
      : recentSignals.length > 0
      ? recentSignals[recentSignals.length - 1]
      : null;

  const curClose = arr.close[lastClosedIdx];
  const curNwL = nw.lower[lastClosedIdx];
  const curNwU = nw.upper[lastClosedIdx];
  const curNwWidth = Math.max(curNwU - curNwL, (atr[lastClosedIdx] || curClose * 0.01) * 1.2);
  const curNwPos = (curClose - curNwL) / curNwWidth;

  const fastBull = utAlert.direction[lastClosedIdx] === 1;
  const mainBull = utConfirm.direction[lastClosedIdx] === 1;

  let currentDirection: TrendDirection = 'NÖTR';
  if (fastBull && mainBull) currentDirection = 'AL';
  else if (!fastBull && !mainBull) currentDirection = 'SAT';
  else if (latestSignal && lastClosedIdx - latestSignal.barIndex <= 5) {
    currentDirection = latestSignal.direction;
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
