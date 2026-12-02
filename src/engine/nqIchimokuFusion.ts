import {
  Candle,
  NqIchimokuCloudPos,
  NqIchimokuFusionPoint,
  NqIchimokuFusionSignal,
  NqIchimokuFusionSummary,
  NqTtmSqueezeColor,
  TrendDirection,
} from '../types/nexus';
import { SeriesArrays, calcIchimoku } from './indicators';
import { QQEModSummary } from './quantumOscillators';
import { clip } from './nqCore';

export interface NqIchimokuFusionContext {
  flowScores?: number[];
  macroBiasNorm?: number; // -1..+1
  htfDir4H?: TrendDirection;
  htfDir1D?: TrendDirection;
  liquidityPulseScore?: number; // -100..+100
}

/**
 * NQ-Ichimoku-Fusion v2 (Strictly Causal / Low-Noise High-Precision):
 * - Combines Ichimoku Kumo + TK structure + Chikou Span causal validation
 *   with LazyBear TTM Squeeze Momentum, QQE Mod, FlowPulse, and Macro/HTF alignment.
 * - Filters out thin/choppy inside-cloud whipsaws and overextended chase bars.
 * - Emits surgical pre-breakout Early Warnings ('EARLY_LONG' / 'EARLY_SHORT'),
 *   confirmed cloud breakouts/retests ('ENTRY_LONG' / 'ENTRY_SHORT'), and clean exits.
 */
export function computeNqIchimokuFusion(
  candles: Candle[],
  arr: SeriesArrays,
  atr: Float64Array,
  rvol: Float64Array,
  qqeMod: QQEModSummary,
  sqz: { momentum: Float64Array; squeezeOn: Uint8Array },
  context?: NqIchimokuFusionContext
): NqIchimokuFusionSummary {
  const n = candles.length;
  const series: NqIchimokuFusionPoint[] = [];
  const signals: NqIchimokuFusionSignal[] = [];

  if (n === 0) {
    return {
      series,
      signals,
      positionState: 'FLAT',
      cloudPos: 'BULUT İÇİ',
      ttmColor: 'GREEN',
      qqeAligned: false,
      macroAligned: true,
      momentumConfirmed: false,
      momentumLabel: 'Veri bekleniyor',
      latestSignal: null,
      earlySignal: null,
    };
  }

  const ichi = calcIchimoku(arr.high, arr.low);
  let positionState: 'LONG' | 'SHORT' | 'FLAT' = 'FLAT';
  let lastEntryIdx = -99;
  let lastEarlyIdx = -99;
  let lastExitIdx = -99;
  let lastClosedIdx = 0;
  let entryDir: 'LONG' | 'SHORT' | null = null;

  const macroBias = clip(context?.macroBiasNorm ?? 0, -1, 1);
  const liqScore = context?.liquidityPulseScore ?? 0;
  const htfBullDelta =
    (context?.htfDir4H === 'AL' ? 4 : context?.htfDir4H === 'SAT' ? -6 : 0) +
    (context?.htfDir1D === 'AL' ? 3 : context?.htfDir1D === 'SAT' ? -4 : 0);
  const htfBearDelta =
    (context?.htfDir4H === 'SAT' ? 4 : context?.htfDir4H === 'AL' ? -6 : 0) +
    (context?.htfDir1D === 'SAT' ? 3 : context?.htfDir1D === 'AL' ? -4 : 0);
  const macroBullAdj =
    Math.round(macroBias * 6) + (liqScore >= 25 ? 3 : liqScore <= -30 ? -4 : 0) + htfBullDelta;
  const macroBearAdj =
    Math.round(-macroBias * 6) + (liqScore <= -25 ? 3 : liqScore >= 30 ? -4 : 0) + htfBearDelta;

  for (let t = 0; t < n; t++) {
    const close = arr.close[t];
    const open = arr.open[t];
    const high = arr.high[t];
    const low = arr.low[t];
    const barRange = Math.max(high - low, close * 0.0005);
    const bodyRatio = Math.abs(close - open) / barRange;
    const closeLoc = (close - low) / barRange;

    const tenkan = ichi.tenkan[t];
    const kijun = ichi.kijun[t];
    const prevTenkan = t > 0 ? ichi.tenkan[t - 1] : tenkan;
    const prevKijun = t > 0 ? ichi.kijun[t - 1] : kijun;
    const spanA = ichi.spanA[t];
    const spanB = ichi.spanB[t];
    const cloudTop = Math.max(spanA, spanB);
    const cloudBot = Math.min(spanA, spanB);
    const cloudPos: NqIchimokuCloudPos =
      close > cloudTop ? 'BULUT ÜSTÜ' : close < cloudBot ? 'BULUT ALTI' : 'BULUT İÇİ';

    const qPt = qqeMod.series[t];
    const prevQPt = t > 0 ? qqeMod.series[t - 1] : qPt;
    const qqeHist = qPt?.hist ?? 0;
    const prevQqeHist = prevQPt?.hist ?? qqeHist;
    const qqeLine = qPt?.qqeLine ?? 0;
    const prevQqeLine = prevQPt?.qqeLine ?? qqeLine;
    const qqeZone = qPt?.zone ?? 'CHOP';

    const sqzVal = sqz.momentum[t] ?? 0;
    const prevSqz = t > 0 ? (sqz.momentum[t - 1] ?? 0) : sqzVal;
    const prev2Sqz = t > 1 ? (sqz.momentum[t - 2] ?? prevSqz) : prevSqz;
    const squeezeOn = Boolean(sqz.squeezeOn[t]);
    const prevSqueezeOn = t > 0 ? Boolean(sqz.squeezeOn[t - 1]) : squeezeOn;
    const squeezeReleased = prevSqueezeOn && !squeezeOn;
    const rvolVal = rvol[t] || 1;
    const safeAtr = Math.max(atr[t] || 0, close * 0.002);
    const flowScore = context?.flowScores?.[t] ?? 0;

    // 4-State LazyBear TTM Squeeze Momentum
    const ttmColor: NqTtmSqueezeColor =
      sqzVal >= 0
        ? sqzVal >= prevSqz
          ? 'LIME'
          : 'GREEN'
        : sqzVal <= prevSqz
        ? 'RED'
        : 'MAROON';

    const qqeBull = qqeZone === 'BULL_BREAKOUT' || (qqeHist > 0.1 && qqeHist >= qqeLine + 0.35);
    const qqeBear = qqeZone === 'BEAR_BREAKOUT' || (qqeHist < -0.1 && qqeHist <= qqeLine - 0.35);
    const qqeTurningUp = qqeHist > prevQqeHist && (qqeHist > qqeLine || prevQqeHist <= prevQqeLine);
    const qqeTurningDown = qqeHist < prevQqeHist && (qqeHist < qqeLine || prevQqeHist >= prevQqeLine);

    const sqzGreenStrong = sqzVal > 0 && (ttmColor === 'LIME' || (prevSqz <= 0 && sqzVal > prevSqz));
    const sqzRedStrong = sqzVal < 0 && (ttmColor === 'RED' || (prevSqz >= 0 && sqzVal < prevSqz));

    const bullMomentum = sqzGreenStrong && qqeBull && flowScore >= -14;
    const bearMomentum = sqzRedStrong && qqeBear && flowScore <= 14;

    const momentumDir: NqIchimokuFusionPoint['momentumDir'] = bullMomentum
      ? 'BULL'
      : bearMomentum
      ? 'BEAR'
      : 'NEUTRAL';

    let event: NqIchimokuFusionSignal['kind'] | null = null;
    const isClosed = candles[t]?.isClosed !== false;
    if (isClosed) lastClosedIdx = t;

    if (isClosed && t >= 34) {
      let recentlyInsideOrBelow = false;
      let recentlyInsideOrAbove = false;
      for (let back = 1; back <= 3; back++) {
        const bi = t - back;
        if (bi < 0) break;
        const pTop = Math.max(ichi.spanA[bi], ichi.spanB[bi]);
        const pBot = Math.min(ichi.spanA[bi], ichi.spanB[bi]);
        if (arr.close[bi] <= pTop * 1.001) recentlyInsideOrBelow = true;
        if (arr.close[bi] >= pBot * 0.999) recentlyInsideOrAbove = true;
      }

      // Chop & thin cloud anti-whipsaw check
      const cloudWidthAtr = (cloudTop - cloudBot) / safeAtr;
      const tkDiffAtr = Math.abs(tenkan - kijun) / safeAtr;
      const isFlatChop = cloudWidthAtr < 0.35 && tkDiffAtr < 0.25 && rvolVal < 1.05;

      // Causal Chikou Span check
      const chikouBull = t < 26 || close >= arr.close[t - 26] * 0.997;
      const chikouBear = t < 26 || close <= arr.close[t - 26] * 1.003;

      const distAboveCloudAtr = (close - cloudTop) / safeAtr;
      const distBelowCloudAtr = (cloudBot - close) / safeAtr;

      // Primary Confirmed Entry Conditions (Zero overextension chase, decisive body, volume/momentum synergy)
      const freshBullCloudBreak =
        close > cloudTop + 0.05 * safeAtr &&
        close > open &&
        bodyRatio >= 0.35 &&
        closeLoc >= 0.56 &&
        recentlyInsideOrBelow &&
        distAboveCloudAtr <= 2.4;

      const bullCloudRetest =
        low <= cloudTop + 0.22 * safeAtr &&
        close > cloudTop + 0.05 * safeAtr &&
        close > open &&
        closeLoc >= 0.6 &&
        tenkan >= kijun &&
        ttmColor === 'LIME' &&
        rvolVal >= 0.95 &&
        distAboveCloudAtr <= 1.8;

      const bullCloudSqueezeFire =
        close > cloudTop + 0.05 * safeAtr &&
        close > open &&
        tenkan >= kijun &&
        squeezeReleased &&
        ttmColor === 'LIME' &&
        qqeBull &&
        chikouBull &&
        distAboveCloudAtr <= 2.2;

      const freshBearCloudBreak =
        close < cloudBot - 0.05 * safeAtr &&
        close < open &&
        bodyRatio >= 0.35 &&
        closeLoc <= 0.44 &&
        recentlyInsideOrAbove &&
        distBelowCloudAtr <= 2.4;

      const bearCloudRetest =
        high >= cloudBot - 0.22 * safeAtr &&
        close < cloudBot - 0.05 * safeAtr &&
        close < open &&
        closeLoc <= 0.4 &&
        tenkan <= kijun &&
        ttmColor === 'RED' &&
        rvolVal >= 0.95 &&
        distBelowCloudAtr <= 1.8;

      const bearCloudSqueezeFire =
        close < cloudBot - 0.05 * safeAtr &&
        close < open &&
        tenkan <= kijun &&
        squeezeReleased &&
        ttmColor === 'RED' &&
        qqeBear &&
        chikouBear &&
        distBelowCloudAtr <= 2.2;

      const entryCooldownOk = t - lastEntryIdx >= 14;
      const entryLongReady =
        positionState !== 'LONG' &&
        entryCooldownOk &&
        !isFlatChop &&
        (freshBullCloudBreak || bullCloudRetest || bullCloudSqueezeFire) &&
        bullMomentum &&
        tenkan >= kijun * 0.998 &&
        rvolVal >= 0.82;

      const entryShortReady =
        positionState !== 'SHORT' &&
        entryCooldownOk &&
        !isFlatChop &&
        (freshBearCloudBreak || bearCloudRetest || bearCloudSqueezeFire) &&
        bearMomentum &&
        tenkan <= kijun * 1.002 &&
        rvolVal >= 0.82;

      if (entryLongReady && !entryShortReady) {
        const rawSl = Math.min(cloudBot, kijun) - safeAtr * 0.55;
        const slDist = clip(close - rawSl, safeAtr * 0.95, safeAtr * 3.0);
        const stopLoss = close - slDist;
        const tp1 = close + slDist * 1.6;
        const tp2 = close + slDist * 2.7;
        const macroAligned = macroBullAdj >= 0;
        const conf = Math.round(
          clip(
            68 +
              (qqeBull ? 7 : 3) +
              (ttmColor === 'LIME' ? 6 : 2) +
              (squeezeReleased ? 5 : 0) +
              (spanA >= spanB ? 5 : 2) +
              (chikouBull ? 4 : -2) +
              (rvolVal >= 1.2 ? 6 : rvolVal >= 0.98 ? 3 : 0) +
              (flowScore >= 15 ? 3 : 0) +
              macroBullAdj,
            66,
            97
          )
        );
        event = 'ENTRY_LONG';
        positionState = 'LONG';
        entryDir = 'LONG';
        lastEntryIdx = t;
        const reasonParts: string[] = [];
        if (freshBullCloudBreak) reasonParts.push('Fiyat Ichimoku Kumo bulutunu hacimli yukarı kırdı');
        else if (bullCloudSqueezeFire) reasonParts.push('Kumo üstü Squeeze patlaması tetiklendi');
        else reasonParts.push('Kumo üst bandında temiz destek retesti');
        reasonParts.push('TTM Squeeze parlak yeşil · QQE Boğa onaylı');
        if (chikouBull) reasonParts.push('Chikou Span temiz');
        if (macroBullAdj >= 2) reasonParts.push('Makro & HTF destekli');
        else if (macroBullAdj <= -4) reasonParts.push('Makro ters rüzgar uyarısı');

        signals.push({
          barIndex: t,
          time: candles[t].time,
          kind: 'ENTRY_LONG',
          label: `Kumo AL %${conf}`,
          price: close,
          stopLoss,
          tp1,
          tp2,
          riskReward: 1.6,
          confidence: conf,
          reason: reasonParts.join(' · '),
          ttmColor,
          qqeAligned: true,
          chikouConfirmed: chikouBull,
          macroAligned,
        });
      } else if (entryShortReady && !entryLongReady) {
        const rawSl = Math.max(cloudTop, kijun) + safeAtr * 0.55;
        const slDist = clip(rawSl - close, safeAtr * 0.95, safeAtr * 3.0);
        const stopLoss = close + slDist;
        const tp1 = Math.max(close * 0.05, close - slDist * 1.6);
        const tp2 = Math.max(close * 0.05, close - slDist * 2.7);
        const macroAligned = macroBearAdj >= 0;
        const conf = Math.round(
          clip(
            68 +
              (qqeBear ? 7 : 3) +
              (ttmColor === 'RED' ? 6 : 2) +
              (squeezeReleased ? 5 : 0) +
              (spanA <= spanB ? 5 : 2) +
              (chikouBear ? 4 : -2) +
              (rvolVal >= 1.2 ? 6 : rvolVal >= 0.98 ? 3 : 0) +
              (flowScore <= -15 ? 3 : 0) +
              macroBearAdj,
            66,
            97
          )
        );
        event = 'ENTRY_SHORT';
        positionState = 'SHORT';
        entryDir = 'SHORT';
        lastEntryIdx = t;
        const reasonParts: string[] = [];
        if (freshBearCloudBreak) reasonParts.push('Fiyat Ichimoku Kumo bulutunu hacimli aşağı kırdı');
        else if (bearCloudSqueezeFire) reasonParts.push('Kumo altı Squeeze kırılımı tetiklendi');
        else reasonParts.push('Kumo alt bandından net direnç reddi');
        reasonParts.push('TTM Squeeze parlak kırmızı · QQE Ayı onaylı');
        if (chikouBear) reasonParts.push('Chikou Span temiz');
        if (macroBearAdj >= 2) reasonParts.push('Makro & HTF baskılı');
        else if (macroBearAdj <= -4) reasonParts.push('Makro destek uyarısı');

        signals.push({
          barIndex: t,
          time: candles[t].time,
          kind: 'ENTRY_SHORT',
          label: `Kumo SAT %${conf}`,
          price: close,
          stopLoss,
          tp1,
          tp2,
          riskReward: 1.6,
          confidence: conf,
          reason: reasonParts.join(' · '),
          ttmColor,
          qqeAligned: true,
          chikouConfirmed: chikouBear,
          macroAligned,
        });
      } else if (positionState === 'LONG' && entryDir === 'LONG' && t - lastEntryIdx >= 7 && t - lastExitIdx >= 10) {
        // Strict decisive exit: requires Kijun break + dual momentum break (eliminates noisy exit spam)
        const lostStructure = close < kijun - 0.18 * safeAtr && close < open;
        const momBroken = sqzVal < 0 && qqeHist < qqeLine - 0.25;
        const droppedBelowCloud = close < cloudBot - 0.08 * safeAtr && sqzVal < prevSqz;
        if ((lostStructure && momBroken) || droppedBelowCloud) {
          event = 'EXIT_LONG';
          positionState = 'FLAT';
          entryDir = null;
          lastExitIdx = t;
          signals.push({
            barIndex: t,
            time: candles[t].time,
            kind: 'EXIT_LONG',
            label: 'Çık↓',
            price: close,
            stopLoss: cloudBot,
            tp1: close,
            tp2: close,
            riskReward: 1,
            confidence: 80,
            reason: droppedBelowCloud
              ? 'Fiyat Kumo bulutunun altına kırıldı — LONG pozisyon kapatıldı'
              : 'Kijun desteği kaybedildi ve TTM Squeeze + QQE boğa momentumu bozuldu',
            ttmColor,
            qqeAligned: qqeBear,
          });
        }
      } else if (positionState === 'SHORT' && entryDir === 'SHORT' && t - lastEntryIdx >= 7 && t - lastExitIdx >= 10) {
        const reclaimedStructure = close > kijun + 0.18 * safeAtr && close > open;
        const momBroken = sqzVal > 0 && qqeHist > qqeLine + 0.25;
        const brokeAboveCloud = close > cloudTop + 0.08 * safeAtr && sqzVal > prevSqz;
        if ((reclaimedStructure && momBroken) || brokeAboveCloud) {
          event = 'EXIT_SHORT';
          positionState = 'FLAT';
          entryDir = null;
          lastExitIdx = t;
          signals.push({
            barIndex: t,
            time: candles[t].time,
            kind: 'EXIT_SHORT',
            label: 'Çık↑',
            price: close,
            stopLoss: cloudTop,
            tp1: close,
            tp2: close,
            riskReward: 1,
            confidence: 80,
            reason: brokeAboveCloud
              ? 'Fiyat Kumo bulutunun üstüne çıktı — SHORT pozisyon kapatıldı'
              : 'Kijun direnci aşıldı ve TTM Squeeze + QQE ayı momentumu çözüldü',
            ttmColor,
            qqeAligned: qqeBull,
          });
        }
      } else if (
        t - lastEarlyIdx >= 16 &&
        t - lastEntryIdx >= 8 &&
        t - lastExitIdx >= 6
      ) {
        // High-precision Early Warning BEFORE full cloud breakout (TK cross + Squeeze bottom/top turn + QQE flip near Kumo)
        const tkCrossBull =
          (tenkan > kijun && prevTenkan <= prevKijun) ||
          (tenkan > kijun && close > kijun && close > arr.close[t - 1]);
        const tkCrossBear =
          (tenkan < kijun && prevTenkan >= prevKijun) ||
          (tenkan < kijun && close < kijun && close < arr.close[t - 1]);

        const sqzTurnUp = sqzVal > prevSqz && prevSqz > prev2Sqz - Math.abs(prev2Sqz) * 0.05 && (ttmColor === 'MAROON' || ttmColor === 'LIME');
        const sqzTurnDown = sqzVal < prevSqz && prevSqz < prev2Sqz + Math.abs(prev2Sqz) * 0.05 && (ttmColor === 'GREEN' || ttmColor === 'RED');

        const earlyBull =
          positionState !== 'LONG' &&
          close >= cloudBot - 0.5 * safeAtr &&
          close <= cloudTop + 0.15 * safeAtr &&
          close > open &&
          closeLoc >= 0.55 &&
          tkCrossBull &&
          sqzTurnUp &&
          qqeTurningUp &&
          rvolVal >= 0.85;

        const earlyBear =
          positionState !== 'SHORT' &&
          close <= cloudTop + 0.5 * safeAtr &&
          close >= cloudBot - 0.15 * safeAtr &&
          close < open &&
          closeLoc <= 0.45 &&
          tkCrossBear &&
          sqzTurnDown &&
          qqeTurningDown &&
          rvolVal >= 0.85;

        if (earlyBull && !earlyBear) {
          event = 'EARLY_LONG';
          lastEarlyIdx = t;
          const conf = Math.round(clip(62 + (qqeBull ? 5 : 2) + (rvolVal >= 1.15 ? 4 : 0) + Math.round(macroBullAdj * 0.5), 58, 79));
          signals.push({
            barIndex: t,
            time: candles[t].time,
            kind: 'EARLY_LONG',
            label: `Erken AL↑`,
            price: close,
            stopLoss: Math.min(low, kijun) - safeAtr * 0.65,
            tp1: cloudTop + safeAtr * 1.1,
            tp2: cloudTop + safeAtr * 2.2,
            riskReward: 1.5,
            confidence: conf,
            reason: 'Erken Uyarı: Fiyat Kumo bulutu eşiğinde · Tenkan/Kijun yukarı döndü ve TTM Squeeze + QQE alım ivmesi başlıyor',
            ttmColor,
            qqeAligned: qqeTurningUp,
            macroAligned: macroBullAdj >= 0,
          });
        } else if (earlyBear && !earlyBull) {
          event = 'EARLY_SHORT';
          lastEarlyIdx = t;
          const conf = Math.round(clip(62 + (qqeBear ? 5 : 2) + (rvolVal >= 1.15 ? 4 : 0) + Math.round(macroBearAdj * 0.5), 58, 79));
          signals.push({
            barIndex: t,
            time: candles[t].time,
            kind: 'EARLY_SHORT',
            label: `Erken SAT↓`,
            price: close,
            stopLoss: Math.max(high, kijun) + safeAtr * 0.65,
            tp1: Math.max(close * 0.05, cloudBot - safeAtr * 1.1),
            tp2: Math.max(close * 0.05, cloudBot - safeAtr * 2.2),
            riskReward: 1.5,
            confidence: conf,
            reason: 'Erken Uyarı: Fiyat Kumo bulutu eşiğinde · Tenkan/Kijun aşağı döndü ve TTM Squeeze + QQE satış baskısı başlıyor',
            ttmColor,
            qqeAligned: qqeTurningDown,
            macroAligned: macroBearAdj >= 0,
          });
        }
      }
    }

    series.push({
      time: candles[t].time,
      tenkan,
      kijun,
      spanA,
      spanB,
      cloudPos,
      momentumDir,
      ttmColor,
      qqeHist: Number(qqeHist.toFixed(2)),
      squeezeVal: Number(sqzVal.toFixed(4)),
      squeezeOn,
      event,
    });
  }

  // Keep historical chart labels crisp and stamp 'NQ-Ichimoku-Fusion' ONLY on the latest non-exit signal (or latest signal)
  const keptSignals = signals.slice(-18);
  const latestActionIdx = (() => {
    for (let i = keptSignals.length - 1; i >= 0; i--) {
      if (keptSignals[i].kind !== 'EXIT_LONG' && keptSignals[i].kind !== 'EXIT_SHORT') return i;
    }
    return keptSignals.length - 1;
  })();
  if (latestActionIdx >= 0 && keptSignals[latestActionIdx]) {
    const s = keptSignals[latestActionIdx];
    const tag =
      s.kind === 'ENTRY_LONG'
        ? `AL %${s.confidence}`
        : s.kind === 'ENTRY_SHORT'
        ? `SAT %${s.confidence}`
        : s.kind === 'EARLY_LONG'
        ? `Erken AL↑`
        : s.kind === 'EARLY_SHORT'
        ? `Erken SAT↓`
        : s.label;
    keptSignals[latestActionIdx] = {
      ...s,
      label: `NQ-Ichimoku-Fusion · ${tag}`,
    };
  }

  const closedPt = series[lastClosedIdx] ?? series[series.length - 1];
  const momConfirmed = closedPt.momentumDir !== 'NEUTRAL';
  const latestSignal = keptSignals.length > 0 ? keptSignals[keptSignals.length - 1] : null;
  const recentEarly = [...keptSignals]
    .reverse()
    .find(
      (s) =>
        (s.kind === 'EARLY_LONG' || s.kind === 'EARLY_SHORT') &&
        lastClosedIdx - s.barIndex <= 6
    ) ?? null;

  const qqeAligned = closedPt.momentumDir !== 'NEUTRAL';
  const macroAligned =
    closedPt.cloudPos === 'BULUT ÜSTÜ'
      ? macroBullAdj >= -2
      : closedPt.cloudPos === 'BULUT ALTI'
      ? macroBearAdj >= -2
      : true;

  const ttmLabel =
    closedPt.ttmColor === 'LIME'
      ? 'TTM Yeşil↑'
      : closedPt.ttmColor === 'GREEN'
      ? 'TTM Soluk Yeşil'
      : closedPt.ttmColor === 'RED'
      ? 'TTM Kırmızı↓'
      : 'TTM Soluk Kırmızı';

  const momentumLabel =
    closedPt.momentumDir === 'BULL'
      ? `${ttmLabel} · QQE Boğa Onaylı`
      : closedPt.momentumDir === 'BEAR'
      ? `${ttmLabel} · QQE Ayı Onaylı`
      : recentEarly
      ? `${recentEarly.kind === 'EARLY_LONG' ? 'Erken AL Uyarısı↑' : 'Erken SAT Uyarısı↓'} · ${ttmLabel}`
      : closedPt.squeezeOn
      ? `Squeeze Sıkışması · ${ttmLabel}`
      : `${ttmLabel} · Kumo Geçişi`;

  return {
    series,
    signals: keptSignals,
    positionState,
    cloudPos: closedPt.cloudPos,
    ttmColor: closedPt.ttmColor,
    qqeAligned,
    macroAligned,
    momentumConfirmed: momConfirmed,
    momentumLabel,
    latestSignal,
    earlySignal: recentEarly,
  };
}
