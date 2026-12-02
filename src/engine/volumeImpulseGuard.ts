import { Candle, DerivativesData } from '../types/nexus';
import { SeriesArrays } from './indicators';

export interface BigVolumeGateInput {
  idx: number;
  side: 'AL' | 'SAT';
  candles: Candle[];
  arr: SeriesArrays;
  atr: Float64Array;
  ema21: Float64Array;
  rvol: Float64Array;
  obv: Float64Array;
  obvEma: Float64Array;
  cvd: Float64Array;
  cmf: Float64Array;
  rsi: Float64Array;
  nwUpper?: Float64Array;
  nwLower?: Float64Array;
  derivatives?: DerivativesData | null;
  isLiveEvalBar?: boolean;
}

export interface BigVolumeGateResult {
  allowed: boolean;
  isLateAfterSpike: boolean;
  isBigVolumeBar: boolean;
  isConfirmedBigVolume: boolean;
  confidenceBonus: number;
  reason: string;
}

/**
 * Strictly causal guard against chasing late entries after big high-volume candles,
 * and institutional multi-metric confirmation when a big-volume breakout candle occurs right now.
 */
export function evaluateBigVolumeGate(input: BigVolumeGateInput): BigVolumeGateResult {
  const {
    idx,
    side,
    candles,
    arr,
    atr,
    ema21,
    rvol,
    obv,
    obvEma,
    cvd,
    cmf,
    rsi,
    nwUpper,
    nwLower,
    derivatives,
    isLiveEvalBar = false,
  } = input;

  if (idx < 5 || idx >= arr.n) {
    return {
      allowed: true,
      isLateAfterSpike: false,
      isBigVolumeBar: false,
      isConfirmedBigVolume: false,
      confidenceBonus: 0,
      reason: 'Yeterli mum geçmişi yok',
    };
  }

  const isBuy = side === 'AL';
  const curClose = arr.close[idx];
  const curOpen = arr.open[idx];
  const curHigh = arr.high[idx];
  const curLow = arr.low[idx];
  const curAtr = Math.max(atr[idx] || 0, curClose * 0.002, 1e-9);
  const curRange = Math.max(curHigh - curLow, curAtr * 0.12);
  const curRvol = rvol[idx] || 1;
  const curEma21 = ema21[idx] || curClose;

  // 1. POST-SPIKE CHASE BLOCK (prevents late AL/SAT 1..3 bars AFTER a big high-volume impulse candle)
  for (let lag = 1; lag <= 3; lag++) {
    const k = idx - lag;
    if (k < 0) continue;
    const prevRvol = rvol[k] || 1;
    const prevAtr = Math.max(atr[k] || curAtr, arr.close[k] * 0.002, 1e-9);
    const prevRange = Math.max(arr.high[k] - arr.low[k], 1e-9);
    const prevBody = arr.close[k] - arr.open[k];
    const prevAbsBody = Math.abs(prevBody);

    const isBigVolImpulse =
      (prevRvol >= 2.0 && prevAbsBody >= prevAtr * 1.05) ||
      (prevRvol >= 1.75 && prevRange >= prevAtr * 1.75 && prevAbsBody >= prevRange * 0.45);

    if (!isBigVolImpulse) continue;

    const spikeDir: 'AL' | 'SAT' = prevBody >= 0 ? 'AL' : 'SAT';
    if (spikeDir !== side) continue;

    // On lag === 1 (immediately after the huge volume candle), never chase in the same direction
    if (lag === 1) {
      return {
        allowed: false,
        isLateAfterSpike: true,
        isBigVolumeBar: false,
        isConfirmedBigVolume: false,
        confidenceBonus: 0,
        reason: `Önceki mumda büyük hacim (${prevRvol.toFixed(1)}× RVOL) zaten geldi — geç ${side} engellendi`,
      };
    }

    // On lag === 2..3, block unless price calmly pulled back toward the EMA21/midpoint base without chasing the extreme
    const spikeMid = (arr.high[k] + arr.low[k]) * 0.5;
    const distFromEma21Atr = isBuy
      ? (curClose - curEma21) / curAtr
      : (curEma21 - curClose) / curAtr;
    const pulledBackCalmly = isBuy
      ? curLow <= Math.max(spikeMid, curEma21 * 1.003) && distFromEma21Atr <= 0.72 && curRvol <= 1.45
      : curHigh >= Math.min(spikeMid, curEma21 * 0.997) && distFromEma21Atr <= 0.72 && curRvol <= 1.45;

    if (!pulledBackCalmly) {
      return {
        allowed: false,
        isLateAfterSpike: true,
        isBigVolumeBar: false,
        isConfirmedBigVolume: false,
        confidenceBonus: 0,
        reason: `${lag} mum önce büyük hacimli hareket (${prevRvol.toFixed(1)}×) yaşandı — düzeltme/retest olmadan ${side} yok`,
      };
    }
  }

  // 2. CURRENT BIG-VOLUME BAR INSTITUTIONAL CONFIRMATION
  const curBody = Math.abs(curClose - curOpen);
  const isBigVolumeBar =
    curRvol >= 1.85 ||
    (curRvol >= 1.55 && curRange >= curAtr * 1.85) ||
    curBody >= curAtr * 1.75;

  if (!isBigVolumeBar) {
    return {
      allowed: true,
      isLateAfterSpike: false,
      isBigVolumeBar: false,
      isConfirmedBigVolume: false,
      confidenceBonus: 0,
      reason: 'Normal hacim rejimi',
    };
  }

  const closePos = (curClose - curLow) / curRange;
  const bodyRatio = curBody / curRange;
  const upperWickRatio = (curHigh - Math.max(curOpen, curClose)) / curRange;
  const lowerWickRatio = (Math.min(curOpen, curClose) - curLow) / curRange;
  const openDistAtr = Math.abs(curOpen - curEma21) / curAtr;
  const closeDistAtr = isBuy
    ? (curClose - curEma21) / curAtr
    : (curEma21 - curClose) / curAtr;

  const obvAligned = isBuy ? obv[idx] > obvEma[idx] : obv[idx] < obvEma[idx];
  const cvdLookback = Math.max(0, idx - 3);
  const cvdDelta = cvd[idx] - cvd[cvdLookback];
  const cvdAligned = isBuy ? cvdDelta > 0 : cvdDelta < 0;
  const cmfVal = cmf[idx] ?? 0;
  const cmfAligned = isBuy ? cmfVal >= 0.025 : cmfVal <= -0.025;
  const rsiVal = rsi[idx] ?? 50;

  // Real taker buy share check when candle provides takerBuyBaseVolume
  const rawCandle = candles[idx];
  let takerAligned = true;
  let takerPct = 0.5;
  if (
    rawCandle &&
    typeof rawCandle.takerBuyBaseVolume === 'number' &&
    Number.isFinite(rawCandle.takerBuyBaseVolume) &&
    rawCandle.volume > 0
  ) {
    takerPct = rawCandle.takerBuyBaseVolume / rawCandle.volume;
    takerAligned = isBuy ? takerPct >= 0.535 : takerPct <= 0.465;
  }

  const candleHealthy = isBuy
    ? curClose > curOpen && closePos >= 0.63 && upperWickRatio <= 0.24 && bodyRatio >= 0.44
    : curClose < curOpen && closePos <= 0.37 && lowerWickRatio <= 0.24 && bodyRatio >= 0.44;

  const roomHealthy = isBuy
    ? rsiVal <= 66.5 &&
      (!nwUpper || !Number.isFinite(nwUpper[idx]) || curClose <= nwUpper[idx] * 1.003)
    : rsiVal >= 33.5 &&
      (!nwLower || !Number.isFinite(nwLower[idx]) || curClose >= nwLower[idx] * 0.997);

  const originHealthy = openDistAtr <= 1.35 && closeDistAtr >= -0.15 && closeDistAtr <= 1.78;

  if (!candleHealthy) {
    return {
      allowed: false,
      isLateAfterSpike: false,
      isBigVolumeBar: true,
      isConfirmedBigVolume: false,
      confidenceBonus: 0,
      reason: `Büyük hacimli mum (${curRvol.toFixed(1)}×) fitil/kapanış reddi taşıyor — tuzak riski`,
    };
  }
  if (!originHealthy || !roomHealthy) {
    return {
      allowed: false,
      isLateAfterSpike: false,
      isBigVolumeBar: true,
      isConfirmedBigVolume: false,
      confidenceBonus: 0,
      reason: `Büyük hacim çok uzamış bölgede geldi (EMA21 ${closeDistAtr.toFixed(1)}× ATR, RSI ${rsiVal.toFixed(0)}) — kovalanmaz`,
    };
  }
  if (!obvAligned || !cvdAligned || !cmfAligned || !takerAligned) {
    return {
      allowed: false,
      isLateAfterSpike: false,
      isBigVolumeBar: true,
      isConfirmedBigVolume: false,
      confidenceBonus: 0,
      reason: `Büyük hacim (${curRvol.toFixed(1)}×) kurumsal OBV/CVD/CMF veya Taker (%${Math.round(takerPct * 100)}) akışıyla doğrulanmadı`,
    };
  }

  // Live derivatives / order book sanity check on current eval bar
  if (isLiveEvalBar && derivatives) {
    const nearAskWall = derivatives.askWalls?.find(
      (w) => w.price >= curClose && w.price <= curClose * 1.009 && w.strength >= 2.6
    );
    const nearBidWall = derivatives.bidWalls?.find(
      (w) => w.price <= curClose && w.price >= curClose * 0.991 && w.strength >= 2.6
    );
    if (isBuy && nearAskWall && derivatives.takerBuySellRatio < 1.15) {
      return {
        allowed: false,
        isLateAfterSpike: false,
        isBigVolumeBar: true,
        isConfirmedBigVolume: false,
        confidenceBonus: 0,
        reason: `Üstte kalın satış duvarı (×${nearAskWall.strength.toFixed(1)}) büyük hacimli alımı karşılayıp reddedebilir`,
      };
    }
    if (!isBuy && nearBidWall && derivatives.takerBuySellRatio > 0.87) {
      return {
        allowed: false,
        isLateAfterSpike: false,
        isBigVolumeBar: true,
        isConfirmedBigVolume: false,
        confidenceBonus: 0,
        reason: `Altta kalın alış duvarı (×${nearBidWall.strength.toFixed(1)}) büyük hacimli satışı emebilir`,
      };
    }
    if (isBuy && derivatives.takerBuySellRatio < 0.97) {
      return {
        allowed: false,
        isLateAfterSpike: false,
        isBigVolumeBar: true,
        isConfirmedBigVolume: false,
        confidenceBonus: 0,
        reason: `Vadeli taker alış/satış oranı (${derivatives.takerBuySellRatio.toFixed(2)}) alımı desteklemiyor`,
      };
    }
    if (!isBuy && derivatives.takerBuySellRatio > 1.03) {
      return {
        allowed: false,
        isLateAfterSpike: false,
        isBigVolumeBar: true,
        isConfirmedBigVolume: false,
        confidenceBonus: 0,
        reason: `Vadeli taker alış/satış oranı (${derivatives.takerBuySellRatio.toFixed(2)}) satışı desteklemiyor`,
      };
    }
    if ((isBuy && derivatives.fundingZScore >= 2.3) || (!isBuy && derivatives.fundingZScore <= -2.3)) {
      return {
        allowed: false,
        isLateAfterSpike: false,
        isBigVolumeBar: true,
        isConfirmedBigVolume: false,
        confidenceBonus: 0,
        reason: `Aşırı kalabalık funding (${derivatives.fundingZScore.toFixed(1)}σ) ters sıkışma tuzağı yaratabilir`,
      };
    }
  }

  return {
    allowed: true,
    isLateAfterSpike: false,
    isBigVolumeBar: true,
    isConfirmedBigVolume: true,
    confidenceBonus: curRvol >= 2.1 && takerAligned && cmfAligned ? 6 : 4,
    reason: `Sağlam hacim teyitli kırılım (${curRvol.toFixed(1)}× RVOL · OBV/CVD/CMF + Taker %${Math.round(takerPct * 100)} uyumlu)`,
  };
}
