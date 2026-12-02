import {
  Candle,
  DerivativesData,
  GateStatus,
  MacroData,
  MarketRegime,
  NxCandleDna,
  NxOmegaAssessment,
  NxOmegaStateLabel,
  NxPatternObservation,
  NxSequenceWindow,
  NxTrapShield,
  OnChainWhaleData,
  SignalClass,
  Timeframe,
  TradePlan,
} from '../types/nexus';

export interface NxOmegaContext {
  symbol: string;
  timeframe: Timeframe;
  closedCandles: Candle[];
  isPreview: boolean;
  atrSeries: ArrayLike<number>;
  regime: MarketRegime;
  finalClass: SignalClass;
  action: 'AL' | 'SAT' | 'BEKLE';
  unifiedScore: number;
  confidence: number;
  gates: GateStatus[];
  tradePlan: TradePlan;
  zScore: number | null;
  nearestResistance: number | null;
  nearestSupport: number | null;
  btcCandles?: Candle[];
  derivatives?: DerivativesData | null;
  onChain?: OnChainWhaleData | null;
  macro?: MacroData | null;
}

export function computeCandleDna(closedCandles: Candle[], atrSeries: ArrayLike<number>): NxCandleDna {
  const n = closedCandles.length;
  if (n === 0) {
    return {
      barTime: 0,
      bodyPct: 0,
      upperWickPct: 0,
      lowerWickPct: 0,
      closePos: 0.5,
      rangeAtr: 0,
      volumeRatio: 1,
      takerBuyRatio: null,
      direction: 'NÖTR',
      label: 'Veri Yok',
    };
  }

  const idx = n - 1;
  const bar = closedCandles[idx];
  const range = Math.max(0, bar.high - bar.low);
  const body = Math.abs(bar.close - bar.open);
  const upperWick = Math.max(0, bar.high - Math.max(bar.open, bar.close));
  const lowerWick = Math.max(0, Math.min(bar.open, bar.close) - bar.low);

  const bodyPct = range > 1e-12 ? Number(((body / range) * 100).toFixed(1)) : 0;
  const upperWickPct = range > 1e-12 ? Number(((upperWick / range) * 100).toFixed(1)) : 0;
  const lowerWickPct = range > 1e-12 ? Number(((lowerWick / range) * 100).toFixed(1)) : 0;
  const closePos = range > 1e-12 ? Number(((bar.close - bar.low) / range).toFixed(3)) : 0.5;

  const safeAtr = Math.max(atrSeries[idx] || 0, bar.close * 0.002, 1e-9);
  const rangeAtr = Number((range / safeAtr).toFixed(2));

  const lookStart = Math.max(0, idx - 20);
  let volSum = 0;
  let volCount = 0;
  for (let i = lookStart; i < idx; i++) {
    volSum += closedCandles[i].volume;
    volCount++;
  }
  const avgVol = volCount > 0 ? volSum / volCount : bar.volume;
  const volumeRatio = avgVol > 0 ? Number((bar.volume / avgVol).toFixed(2)) : 1;

  const takerBuyRatio =
    bar.hasRealTakerFlow &&
    typeof bar.takerBuyBaseVolume === 'number' &&
    Number.isFinite(bar.takerBuyBaseVolume) &&
    bar.volume > 0
      ? Number(Math.max(0, Math.min(1, bar.takerBuyBaseVolume / bar.volume)).toFixed(3))
      : null;

  const direction: NxCandleDna['direction'] =
    bodyPct < 12 ? 'NÖTR' : bar.close >= bar.open ? 'BOĞA' : 'AYI';

  let label = 'Standart Mum';
  if (range <= 1e-12 || bodyPct < 12) {
    if (lowerWickPct >= 55 && upperWickPct < 20) label = 'Yusufçuk Doji (Alıcı Tepkisi)';
    else if (upperWickPct >= 55 && lowerWickPct < 20) label = 'Mezar Taşı Doji (Üst Red)';
    else label = 'Doji / Kararsız Bar';
  } else if (direction === 'BOĞA') {
    if (bodyPct >= 70 && closePos >= 0.8) label = 'Güçlü Boğa Gövdesi';
    else if (lowerWickPct >= 50) label = 'Alt Fitil Alıcı Tepkisi';
    else if (upperWickPct >= 45) label = 'Üst Fitilli Zayıflayan Boğa';
    else label = 'Dengeli Boğa Mumu';
  } else {
    if (bodyPct >= 70 && closePos <= 0.2) label = 'Güçlü Ayı Gövdesi';
    else if (upperWickPct >= 50) label = 'Üst Fitil Satıcı Reddi';
    else if (lowerWickPct >= 45) label = 'Alt Fitilli Tepkili Ayı';
    else label = 'Dengeli Ayı Mumu';
  }

  return {
    barTime: bar.time,
    bodyPct,
    upperWickPct,
    lowerWickPct,
    closePos,
    rangeAtr,
    volumeRatio,
    takerBuyRatio,
    direction,
    label,
  };
}

export function computeSequenceWindows(closedCandles: Candle[]): NxSequenceWindow[] {
  const windows: (3 | 5 | 8 | 13 | 21)[] = [3, 5, 8, 13, 21];
  const n = closedCandles.length;
  const out: NxSequenceWindow[] = [];

  for (const w of windows) {
    if (n < w + 1) continue;
    const slice = closedCandles.slice(n - w);
    const first = slice[0];
    const last = slice[slice.length - 1];
    const netReturnPct =
      first.open > 0 ? Number((((last.close - first.open) / first.open) * 100).toFixed(2)) : 0;

    let overlapSum = 0;
    let overlapCount = 0;
    let pathLen = 0;
    let bullBars = 0;
    let bearBars = 0;

    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      if (c.close >= c.open) bullBars++;
      else bearBars++;
      if (i > 0) {
        const prev = slice[i - 1];
        pathLen += Math.abs(c.close - prev.close);
        const union = Math.max(prev.high, c.high) - Math.min(prev.low, c.low);
        const inter = Math.max(0, Math.min(prev.high, c.high) - Math.max(prev.low, c.low));
        if (union > 1e-12) {
          overlapSum += inter / union;
          overlapCount++;
        }
      }
    }

    const netMove = Math.abs(last.close - slice[0].close);
    const efficiencyRatio = pathLen > 1e-12 ? Number(Math.min(1, netMove / pathLen).toFixed(2)) : 0;
    const overlapRatio = overlapCount > 0 ? Number((overlapSum / overlapCount).toFixed(2)) : 0;

    // Detect weakening flow: bodies shrinking in second half while volume drops
    const half = Math.max(1, Math.floor(slice.length / 2));
    const earlyHalf = slice.slice(0, half);
    const lateHalf = slice.slice(half);
    const avgBody = (arr: Candle[]) =>
      arr.reduce((s, c) => s + Math.abs(c.close - c.open), 0) / Math.max(1, arr.length);
    const avgVol = (arr: Candle[]) =>
      arr.reduce((s, c) => s + c.volume, 0) / Math.max(1, arr.length);
    const shrinkingImpulse =
      avgBody(lateHalf) < avgBody(earlyHalf) * 0.72 && avgVol(lateHalf) < avgVol(earlyHalf) * 0.85;

    let flowDiagnosis: NxSequenceWindow['flowDiagnosis'] = 'DENGE';
    if (overlapRatio >= 0.58 && efficiencyRatio < 0.25) {
      flowDiagnosis = 'SIKIŞMA';
    } else if (netReturnPct > 0.35 && efficiencyRatio >= 0.45 && !shrinkingImpulse) {
      flowDiagnosis = 'TEMİZ İMPULS';
    } else if (netReturnPct > 0 && shrinkingImpulse) {
      flowDiagnosis = 'ZAYIFLAYAN AKIŞ';
    } else if (netReturnPct < -0.35 && efficiencyRatio >= 0.42) {
      flowDiagnosis = 'DAĞITIM / BASKI';
    } else if (netReturnPct < 0 && overlapRatio >= 0.42) {
      flowDiagnosis = 'DÜZELTME';
    }

    out.push({
      bars: w,
      netReturnPct,
      overlapRatio,
      efficiencyRatio,
      bullBars,
      bearBars,
      flowDiagnosis,
    });
  }
  return out;
}

export function detectObjectivePatterns(
  closedCandles: Candle[],
  atrSeries: ArrayLike<number>
): NxPatternObservation[] {
  const n = closedCandles.length;
  if (n < 6) return [];

  const found: NxPatternObservation[] = [];
  const startIdx = Math.max(3, n - 5);

  for (let i = startIdx; i < n; i++) {
    const c = closedCandles[i];
    const p1 = closedCandles[i - 1];
    const p2 = closedCandles[i - 2];
    const barsAgo = n - 1 - i;

    const range = Math.max(0, c.high - c.low);
    const body = Math.abs(c.close - c.open);
    const upWick = Math.max(0, c.high - Math.max(c.open, c.close));
    const dnWick = Math.max(0, Math.min(c.open, c.close) - c.low);
    const p1Body = Math.abs(p1.close - p1.open);
    const atr = Math.max(atrSeries[i] || 0, c.close * 0.002);
    const isBull = c.close > c.open;
    const isBear = c.close < c.open;
    const p1Bull = p1.close > p1.open;
    const p1Bear = p1.close < p1.open;

    // Prior 5-bar context
    const ref5 = closedCandles[Math.max(0, i - 5)].close;
    const priorDown = c.close < ref5 * 0.996;
    const priorUp = c.close > ref5 * 1.004;

    if (range <= 1e-12) continue;

    // 1. Bullish / Bearish Engulfing
    if (isBull && p1Bear && c.close >= p1.open && c.open <= p1.close && body > p1Body * 1.05) {
      found.push({
        name: 'Boğa Yutan (Engulfing)',
        direction: 'AL',
        strength: priorDown ? 86 : 74,
        barTime: c.time,
        barsAgo,
        context: priorDown ? 'Düşüş sonrası güçlü yutma' : 'Gövde yutma',
      });
    } else if (isBear && p1Bull && c.open >= p1.close && c.close <= p1.open && body > p1Body * 1.05) {
      found.push({
        name: 'Ayı Yutan (Engulfing)',
        direction: 'SAT',
        strength: priorUp ? 86 : 74,
        barTime: c.time,
        barsAgo,
        context: priorUp ? 'Yükseliş sonrası satıcı yutma' : 'Gövde yutma',
      });
    }

    // 2. Hammer / Hanging Man / Shooting Star / Inverted Hammer
    if (dnWick >= body * 2.1 && upWick <= range * 0.16 && body / range >= 0.12) {
      if (priorDown) {
        found.push({
          name: 'Çekiç (Hammer)',
          direction: 'AL',
          strength: 80,
          barTime: c.time,
          barsAgo,
          context: 'Alt fitil likidite süpürmesi',
        });
      } else if (priorUp) {
        found.push({
          name: 'Asılan Adam (Hanging Man)',
          direction: 'SAT',
          strength: 68,
          barTime: c.time,
          barsAgo,
          context: 'Zirvede alt fitil uyarısı',
        });
      }
    } else if (upWick >= body * 2.1 && dnWick <= range * 0.16 && body / range >= 0.12) {
      if (priorUp) {
        found.push({
          name: 'Kayan Yıldız (Shooting Star)',
          direction: 'SAT',
          strength: 80,
          barTime: c.time,
          barsAgo,
          context: 'Üst fitil satıcı reddi',
        });
      } else if (priorDown) {
        found.push({
          name: 'Ters Çekiç (Inverted Hammer)',
          direction: 'AL',
          strength: 66,
          barTime: c.time,
          barsAgo,
          context: 'Dipte yukarı yoklama',
        });
      }
    }

    // 3. Doji family
    if (body / range <= 0.1) {
      if (dnWick >= range * 0.62) {
        found.push({
          name: 'Yusufçuk Doji',
          direction: 'AL',
          strength: 72,
          barTime: c.time,
          barsAgo,
          context: 'Alıcıların kapanışı tepeye taşıması',
        });
      } else if (upWick >= range * 0.62) {
        found.push({
          name: 'Mezar Taşı Doji',
          direction: 'SAT',
          strength: 72,
          barTime: c.time,
          barsAgo,
          context: 'Üst bölgede sert satış reddi',
        });
      } else if (barsAgo <= 1) {
        found.push({
          name: 'Doji',
          direction: 'NÖTR',
          strength: 55,
          barTime: c.time,
          barsAgo,
          context: 'Alıcı/satıcı kararsızlığı',
        });
      }
    }

    // 4. Morning Star / Evening Star
    const p2Body = Math.abs(p2.close - p2.open);
    const p2Range = Math.max(1e-12, p2.high - p2.low);
    const p1Range = Math.max(1e-12, p1.high - p1.low);
    if (
      p2.close < p2.open &&
      p2Body / p2Range >= 0.45 &&
      p1Body / p1Range <= 0.32 &&
      isBull &&
      c.close >= (p2.open + p2.close) / 2
    ) {
      found.push({
        name: 'Sabah Yıldızı (Morning Star)',
        direction: 'AL',
        strength: 88,
        barTime: c.time,
        barsAgo,
        context: '3 mumlu dip dönüş yapısı',
      });
    } else if (
      p2.close > p2.open &&
      p2Body / p2Range >= 0.45 &&
      p1Body / p1Range <= 0.32 &&
      isBear &&
      c.close <= (p2.open + p2.close) / 2
    ) {
      found.push({
        name: 'Akşam Yıldızı (Evening Star)',
        direction: 'SAT',
        strength: 88,
        barTime: c.time,
        barsAgo,
        context: '3 mumlu tepe dönüş yapısı',
      });
    }

    // 5. Inside / Outside / Marubozu / Long Wick
    if (c.high <= p1.high && c.low >= p1.low && barsAgo <= 1) {
      found.push({
        name: 'İç Bar (Inside Bar)',
        direction: 'NÖTR',
        strength: 62,
        barTime: c.time,
        barsAgo,
        context: 'Sıkışma — kırılım yönü izlenmeli',
      });
    } else if (c.high > p1.high && c.low < p1.low && body >= range * 0.45) {
      found.push({
        name: isBull ? 'Boğa Dış Bar (Outside)' : 'Ayı Dış Bar (Outside)',
        direction: isBull ? 'AL' : 'SAT',
        strength: 76,
        barTime: c.time,
        barsAgo,
        context: 'Önceki barın iki ucunu kapsayan genişleme',
      });
    }

    if (body / range >= 0.85 && range >= atr * 0.9) {
      found.push({
        name: isBull ? 'Boğa Marubozu' : 'Ayı Marubozu',
        direction: isBull ? 'AL' : 'SAT',
        strength: 82,
        barTime: c.time,
        barsAgo,
        context: 'Fitilsiz güçlü gövde kapanışı',
      });
    }

    const tol = atr * 0.12;
    if (Math.abs(c.low - p1.low) <= tol && isBull && p1Bear) {
      found.push({
        name: 'Cımbız Dip (Tweezer Bottom)',
        direction: 'AL',
        strength: 75,
        barTime: c.time,
        barsAgo,
        context: 'Çift test edilen dip tabanı',
      });
    } else if (Math.abs(c.high - p1.high) <= tol && isBear && p1Bull) {
      found.push({
        name: 'Cımbız Tepe (Tweezer Top)',
        direction: 'SAT',
        strength: 75,
        barTime: c.time,
        barsAgo,
        context: 'Çift test edilen tepe direnci',
      });
    }
  }

  return found.sort((a, b) => a.barsAgo - b.barsAgo || b.strength - a.strength).slice(0, 6);
}

export function computeCausalCusum(
  closedCandles: Candle[],
  atrSeries: ArrayLike<number>
): { cusumEvent: 'UP_SHIFT' | 'DOWN_SHIFT' | 'NONE'; cusumScore: number } {
  const n = closedCandles.length;
  if (n < 15) return { cusumEvent: 'NONE', cusumScore: 0 };

  let sPos = 0;
  let sNeg = 0;
  const k = 0.35;
  const h = 2.2;
  let lastEvent: 'UP_SHIFT' | 'DOWN_SHIFT' | 'NONE' = 'NONE';

  const start = Math.max(1, n - 40);
  for (let i = start; i < n; i++) {
    const prevClose = Math.max(1e-9, closedCandles[i - 1].close);
    const atrPct = Math.max(0.002, (atrSeries[i] || prevClose * 0.01) / prevClose);
    const zRet = Math.log(Math.max(1e-9, closedCandles[i].close) / prevClose) / atrPct;

    sPos = Math.max(0, sPos + zRet - k);
    sNeg = Math.max(0, sNeg - zRet - k);

    lastEvent = 'NONE';
    if (sPos >= h) {
      lastEvent = 'UP_SHIFT';
      sPos = 0;
    } else if (sNeg >= h) {
      lastEvent = 'DOWN_SHIFT';
      sNeg = 0;
    }
  }

  const cusumScore = Number(Math.max(sPos, sNeg).toFixed(2));
  return { cusumEvent: lastEvent, cusumScore };
}

export function computeTrapShield(params: {
  symbol: string;
  closedCandles: Candle[];
  atrSeries: ArrayLike<number>;
  candleDna: NxCandleDna;
  sequences: NxSequenceWindow[];
  tradePlan: TradePlan;
  action: 'AL' | 'SAT' | 'BEKLE';
  zScore: number | null;
  nearestResistance: number | null;
  btcCandles?: Candle[];
  derivatives?: DerivativesData | null;
}): NxTrapShield {
  const {
    symbol,
    closedCandles,
    atrSeries,
    candleDna,
    sequences,
    tradePlan,
    action,
    zScore,
    nearestResistance,
    btcCandles,
    derivatives,
  } = params;

  const n = closedCandles.length;
  const last = closedCandles[n - 1];
  const prev = closedCandles[Math.max(0, n - 2)];
  const safeAtr = Math.max(atrSeries[n - 1] || 0, last?.close ? last.close * 0.002 : 1e-9);

  const flags: string[] = [];
  let riskScore = 10;

  // 1. Two green candles ≠ AL guard
  const twoGreens = Boolean(last && prev && last.close > last.open && prev.close > prev.open);
  const seq3 = sequences.find((s) => s.bars === 3);
  const seq5 = sequences.find((s) => s.bars === 5);
  const underResistance =
    nearestResistance !== null &&
    last &&
    nearestResistance > last.close &&
    (nearestResistance - last.close) / safeAtr <= 0.65;

  const twoGreenNotBuyBlocked =
    twoGreens &&
    (candleDna.volumeRatio < 0.9 ||
      candleDna.upperWickPct >= 42 ||
      seq5?.flowDiagnosis === 'ZAYIFLAYAN AKIŞ' ||
      underResistance);

  if (twoGreenNotBuyBlocked) {
    riskScore += 24;
    flags.push('2 yeşil mum tek başına AL değildir (düşük hacim / üst fitil veya direnç yakın)');
  }

  // 2. Chase veto (wide impulse bar, stop too far, or |z| > 2)
  const invalidationDistAtr =
    tradePlan.direction !== 'BEKLE' && tradePlan.entry > 0
      ? Number((Math.abs(tradePlan.entry - tradePlan.stopLoss) / safeAtr).toFixed(2))
      : null;
  const zExceeded = zScore !== null && Math.abs(zScore) > 2.0;
  const rangeWide = candleDna.rangeAtr > 1.8;
  const stopTooWide = invalidationDistAtr !== null && invalidationDistAtr > 1.5;

  const chaseVeto = rangeWide || zExceeded || (action !== 'BEKLE' && stopTooWide);
  if (rangeWide) {
    riskScore += 22;
    flags.push(`Geniş mum (${candleDna.rangeAtr} ATR > 1.8 ATR) — KOVALAMA YOK`);
  }
  if (zExceeded && zScore !== null) {
    riskScore += 20;
    flags.push(`Aşırı uzama (|z|=${Math.abs(zScore).toFixed(2)} > 2.0) — geri çekilme bekle`);
  }
  if (stopTooWide && invalidationDistAtr !== null) {
    riskScore += 14;
    flags.push(`Stop mesafesi geniş (${invalidationDistAtr} ATR > 1.5 ATR)`);
  }

  // 3. BTC shock flag for altcoins
  let btcShockFlag = false;
  if (symbol !== 'BTCUSDT' && btcCandles && btcCandles.length >= 16) {
    const closedBtc = btcCandles.filter((c) => c.isClosed);
    if (closedBtc.length >= 15) {
      const bLast = closedBtc[closedBtc.length - 1];
      const bPrev = closedBtc[closedBtc.length - 2];
      const bRet = bPrev.close > 0 ? Math.abs(bLast.close - bPrev.close) / bPrev.close : 0;
      let rangeAvg = 0;
      for (let i = closedBtc.length - 14; i < closedBtc.length; i++) {
        rangeAvg += (closedBtc[i].high - closedBtc[i].low) / Math.max(1e-9, closedBtc[i].close);
      }
      rangeAvg /= 14;
      if (bRet > Math.max(0.015, rangeAvg * 2.2) || (bLast.close < bPrev.close * 0.988 && action === 'AL')) {
        btcShockFlag = true;
        riskScore += 18;
        flags.push('BTC ani şok / ters yön baskısı');
      }
    }
  }

  // 4. Crowding / Fakeout context
  if (derivatives && Math.abs(derivatives.fundingZScore) >= 2.0) {
    riskScore += 12;
    flags.push(`Aşırı kalabalıklaşma (Funding Z ${derivatives.fundingZScore.toFixed(2)})`);
  }
  if (seq3?.flowDiagnosis === 'SIKIŞMA' && candleDna.volumeRatio < 0.75) {
    riskScore += 10;
    flags.push('Düşük hacimli dar bant sıkışması (sahte kırılım riski)');
  }

  return {
    trapRiskScore: Math.max(0, Math.min(100, Math.round(riskScore))),
    chaseVeto,
    twoGreenNotBuyBlocked,
    btcShockFlag,
    flags,
    invalidationDistAtr,
    zScore: zScore !== null ? Number(zScore.toFixed(2)) : null,
  };
}

export function computeNxOmegaAssessment(ctx: NxOmegaContext): NxOmegaAssessment {
  const candleDna = computeCandleDna(ctx.closedCandles, ctx.atrSeries);
  const sequences = computeSequenceWindows(ctx.closedCandles);
  const patterns = detectObjectivePatterns(ctx.closedCandles, ctx.atrSeries);
  const { cusumEvent, cusumScore } = computeCausalCusum(ctx.closedCandles, ctx.atrSeries);
  const trapShield = computeTrapShield({
    symbol: ctx.symbol,
    closedCandles: ctx.closedCandles,
    atrSeries: ctx.atrSeries,
    candleDna,
    sequences,
    tradePlan: ctx.tradePlan,
    action: ctx.action,
    zScore: ctx.zScore,
    nearestResistance: ctx.nearestResistance,
    btcCandles: ctx.btcCandles,
    derivatives: ctx.derivatives,
  });

  // Honest coverage accounting (6 major evidence families)
  const availableFamilies: string[] = ['OHLCV Kapalı Mumlar'];
  const missingFamilies: string[] = [];

  const hasRealTaker = ctx.closedCandles
    .slice(-10)
    .some((c) => c.hasRealTakerFlow && typeof c.takerBuyBaseVolume === 'number');
  if (hasRealTaker) availableFamilies.push('Taker Hacim Akışı');
  else missingFamilies.push('Taker Hacim Akışı');

  if (ctx.derivatives && Number.isFinite(ctx.derivatives.fundingRate)) {
    availableFamilies.push('Vadeli Türevler (Funding/OI)');
  } else {
    missingFamilies.push('Vadeli Türevler (Funding/OI)');
  }

  if (ctx.derivatives && typeof ctx.derivatives.imbalanceScore === 'number') {
    availableFamilies.push('L2 Emir Defteri');
  } else {
    missingFamilies.push('L2 Emir Defteri');
  }

  if (ctx.macro && (ctx.macro.btcDominance !== null || ctx.macro.fearGreedValue !== null)) {
    availableFamilies.push('Küresel Makro');
  } else {
    missingFamilies.push('Küresel Makro');
  }

  if (
    ctx.onChain &&
    (ctx.onChain.mvrvZScore !== undefined ||
      ctx.onChain.sopr !== undefined ||
      ctx.onChain.nupl !== undefined ||
      ctx.onChain.mempoolFastFee !== undefined ||
      ctx.onChain.whaleIndex !== undefined)
  ) {
    availableFamilies.push('On-Chain / Ağ');
  } else {
    missingFamilies.push('On-Chain / Ağ');
  }

  const decisionCoveragePct = Math.round((availableFamilies.length / 6) * 100);

  // Explicit state machine
  const hasVeto = ctx.gates.some((g) => g.veto);
  const seq5 = sequences.find((s) => s.bars === 5);
  const lastBullPattern = patterns.find((p) => p.barsAgo <= 1 && p.direction === 'AL');
  const lastBearPattern = patterns.find((p) => p.barsAgo <= 1 && p.direction === 'SAT');

  let stateLabel: NxOmegaStateLabel = 'BEKLE';
  if (ctx.regime === 'CHOP' && ctx.action === 'BEKLE') {
    stateLabel = 'YATAY — İŞLEM YOK';
  } else if (trapShield.chaseVeto && ctx.action !== 'BEKLE') {
    stateLabel = 'KOVALAMA YOK';
  } else if (trapShield.trapRiskScore >= 65) {
    stateLabel = 'TUZAK RİSKİ';
  } else if (hasVeto) {
    stateLabel = 'İPTAL';
  } else if (ctx.finalClass === 'GÜÇLÜ AL' || (ctx.action === 'AL' && ctx.confidence >= 80)) {
    stateLabel = 'ONAYLI AL';
  } else if (ctx.finalClass === 'ERKEN AL') {
    stateLabel = 'ERKEN AL';
  } else if (ctx.action === 'AL') {
    stateLabel = 'YÜKSELİŞ HAZIRLIĞI';
  } else if (ctx.action === 'BEKLE' && lastBullPattern && ctx.unifiedScore >= 46) {
    stateLabel = 'DİPTE TOPARLANIYOR';
  } else if (ctx.action === 'SAT') {
    stateLabel = lastBearPattern ? 'TUZAK RİSKİ' : 'İPTAL';
  }

  const seqText = seq5
    ? `5-bar akışı: ${seq5.flowDiagnosis} (%${seq5.netReturnPct >= 0 ? '+' : ''}${seq5.netReturnPct}, örtüşme ${Math.round(
        seq5.overlapRatio * 100
      )}%)`
    : '5-bar dizisi için veri birikiyor';
  const patternText = patterns[0]
    ? `Son formasyon: ${patterns[0].name} (${patterns[0].barsAgo === 0 ? 'son kapalı mum' : `${patterns[0].barsAgo} bar önce`})`
    : 'Belirgin tekil mum formasyonu yok';

  const chartReadNarrative = [
    `${ctx.symbol} (${ctx.timeframe}) kapalı mum analizi: ${stateLabel}.`,
    `Son bar anatomisi "${candleDna.label}" (%${candleDna.bodyPct} gövde, ${candleDna.rangeAtr} ATR aralık, ${candleDna.volumeRatio}x hacim).`,
    `${seqText}. ${patternText}.`,
    trapShield.flags.length > 0
      ? `Tuzak Kalkanı (%${trapShield.trapRiskScore} risk): ${trapShield.flags[0]}.`
      : `Tuzak Kalkanı temiz (risk %${trapShield.trapRiskScore}), karar kapsamı %${decisionCoveragePct}.`,
  ].join(' ');

  const invalidations: string[] = [];
  if (ctx.tradePlan.direction !== 'BEKLE') {
    invalidations.push(ctx.tradePlan.invalidation);
  }
  if (ctx.nearestSupport) {
    invalidations.push(`Yakın destek $${ctx.nearestSupport.toFixed(ctx.nearestSupport >= 10 ? 2 : 4)} altı kapanış → boğa kurulumu iptal.`);
  }
  if (ctx.nearestResistance) {
    invalidations.push(`Yakın direnç $${ctx.nearestResistance.toFixed(ctx.nearestResistance >= 10 ? 2 : 4)} üstü hacimli kırılım → düşüş senaryosu iptal.`);
  }
  if (invalidations.length === 0) {
    invalidations.push('Son kapalı mum dibinin altında hacimli kırılım kurulumu bozar.');
  }

  return {
    stateLabel,
    isPreview: ctx.isPreview,
    candleDna,
    sequences,
    patterns,
    cusumEvent,
    cusumScore,
    trapShield,
    decisionCoveragePct,
    availableFamilies,
    missingFamilies,
    chartReadNarrative,
    invalidations,
  };
}
