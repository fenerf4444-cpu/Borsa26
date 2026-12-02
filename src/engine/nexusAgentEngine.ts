import {
  AgentCoinLifecycleRecord,
  AgentEntryType,
  AgentExchangeOrder,
  AgentFamilyVote,
  AgentFunnelResult,
  AgentGuardianEval,
  AgentLifecycleState,
  AgentTradeCall,
  AgentTradeMode,
  AppSettings,
  AutoChartGeometry,
  Candle,
  DerivativesData,
  MacroData,
  OnChainWhaleData,
  ProbabilityCalibrationModel,
  ScannerCoinRow,
  SignalAssessment,
  Ticker24h,
  Timeframe,
} from '../types/nexus';
import {
  checkMacroEventWindow,
  getConfigHash,
  hashSignalInputs,
  NEXUS_CONFIG,
} from '../config/nexusConfig';
import { evaluateSignalEngine } from './signalEngine';
import { computeAutoChartGeometry } from './chartGeometry';
import { fetchFuturesKlines } from '../services/marketData';
import { ScoreboardMetrics } from './outcomeResolver';

function tfMinutes(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 1;
    case '5m':
      return 5;
    case '15m':
      return 15;
    case '30m':
      return 30;
    case '1h':
      return 60;
    case '4h':
      return 240;
    case '1d':
      return 1440;
    case '1w':
      return 10080;
  }
}

export function getClosedCandles(candles: Candle[]): Candle[] {
  if (candles.length <= 2) return candles;
  const last = candles[candles.length - 1];
  if (last && last.isClosed === false) {
    return candles.slice(0, -1);
  }
  return candles;
}

/**
 * Computes exact safe leverage per §7 Risk Governor formula:
 * - stopPct = |entry - stop| / entry
 * - liqDistPct ≈ 100 / lev - 0.62 (isolated maint margin 0.5% + fees 0.12%)
 * - Rule: liqDistPct >= 3 * stopPct
 * - CAP: SCALP = 10x, SWING = 5x (halved if dataQuality < 0.8 or ERKEN label)
 * - 10x allowed ONLY for SCALP with confidence >= 85
 * - Never > 10x
 */
export function computeSafeLeverage(params: {
  entryPrice: number;
  stopLoss: number;
  side: 'LONG' | 'SHORT' | 'BEKLE';
  mode: AgentTradeMode;
  confidence: number;
  dataQuality: number;
  isEarly: boolean;
  calibratedP: number | null;
}): {
  leverage: number;
  maxSafeLeverage: number;
  liqPrice: number | null;
  liqDistPct: number | null;
  stopDistPct: number;
} {
  const { entryPrice, stopLoss, side, mode, confidence, dataQuality, isEarly, calibratedP } = params;
  if (side === 'BEKLE' || entryPrice <= 0 || stopLoss <= 0) {
    return {
      leverage: 0,
      maxSafeLeverage: mode === 'SCALP' ? 10 : 5,
      liqPrice: null,
      liqDistPct: null,
      stopDistPct: 0,
    };
  }

  const stopDistPct = Math.max(0.0025, Math.abs(entryPrice - stopLoss) / entryPrice);
  const stopPctVal = stopDistPct * 100;
  const maintPlusFeePct = 0.62; // 0.5% MMR + ~0.12% close fee

  const baseCap = mode === 'SCALP' ? 10 : 5;
  const adjustedCap = dataQuality < 0.8 || isEarly ? Math.max(2, Math.floor(baseCap / 2)) : baseCap;

  const rawMaxLev = Math.floor(100 / (3 * stopPctVal + maintPlusFeePct));
  const maxSafeLeverage = Math.max(1, Math.min(adjustedCap, rawMaxLev));

  const allow10x =
    mode === 'SCALP' &&
    confidence >= 85 &&
    dataQuality >= 0.8 &&
    !isEarly &&
    (calibratedP === null || calibratedP >= 0.58);

  const ladder = allow10x ? [10, 5, 3, 2] : [5, 3, 2];
  let leverage = 2;
  for (const cand of ladder) {
    if (cand <= maxSafeLeverage) {
      leverage = cand;
      break;
    }
  }
  if (maxSafeLeverage < 2) leverage = 1;

  const liqDistPctVal = Math.max(0.5, 100 / leverage - maintPlusFeePct);
  const liqDistRatio = liqDistPctVal / 100;
  const liqPrice =
    side === 'LONG'
      ? Number((entryPrice * (1 - liqDistRatio)).toPrecision(7))
      : Number((entryPrice * (1 + liqDistRatio)).toPrecision(7));

  return {
    leverage,
    maxSafeLeverage,
    liqPrice,
    liqDistPct: Number(liqDistPctVal.toFixed(2)),
    stopDistPct: Number(stopPctVal.toFixed(2)),
  };
}

function buildFamilyVotes(
  assess: SignalAssessment,
  macro: MacroData | null,
  derivatives: DerivativesData | null
): { votes: AgentFamilyVote[]; nEff: number } {
  const dirFromVote = (v?: string): 'LONG' | 'SHORT' | 'NÖTR' => {
    if (!v) return 'NÖTR';
    if (v.includes('AL') || v.includes('YUKARI')) return 'LONG';
    if (v.includes('SAT') || v.includes('AŞAĞI')) return 'SHORT';
    return 'NÖTR';
  };

  const trendVote = assess.votes.find((v) => v.name.toLowerCase().includes('trend') || v.name.toLowerCase().includes('supertrend'));
  const momVote = assess.votes.find((v) => v.name.toLowerCase().includes('rsi') || v.name.toLowerCase().includes('momentum'));
  const volVote = assess.votes.find((v) => v.name.toLowerCase().includes('obv') || v.name.toLowerCase().includes('hacim'));

  const sub = assess.subPanelConfluence;
  const km = assess.keyMetrics;

  const macroTone = macro?.intelligence?.marketTone ?? 'NÖTR';
  const macroDir: 'LONG' | 'SHORT' | 'NÖTR' =
    macroTone === 'RİSK-ON' ? 'LONG' : macroTone === 'RİSK-OFF' ? 'SHORT' : 'NÖTR';

  const taker = derivatives?.takerBuySellRatio ?? 1;
  const derivDir: 'LONG' | 'SHORT' | 'NÖTR' =
    taker >= 1.08 ? 'LONG' : taker <= 0.92 ? 'SHORT' : 'NÖTR';

  const votes: AgentFamilyVote[] = [
    {
      family: 'Trend',
      direction: dirFromVote(trendVote?.vote),
      score: Math.round(trendVote?.strengthPct ?? 50),
      detail: `${assess.htfAlignmentLabel}`,
    },
    {
      family: 'Momentum',
      direction: sub?.direction === 'AL' ? 'LONG' : sub?.direction === 'SAT' ? 'SHORT' : dirFromVote(momVote?.vote),
      score: Math.round(momVote?.strengthPct ?? 50),
      detail: `RSI ${km.rsi.toFixed(1)} · Alt Panel ${sub ? `${sub.alignedCount}/${sub.totalCount}` : '—'}`,
    },
    {
      family: 'Hacim / Akış',
      direction: km.cvdDelta > 0 && km.rvol >= 0.9 ? 'LONG' : km.cvdDelta < 0 && km.rvol >= 0.9 ? 'SHORT' : dirFromVote(volVote?.vote),
      score: Math.min(95, Math.round(50 + Math.min(35, km.rvol * 15))),
      detail: `RVOL ${km.rvol.toFixed(2)}x · CVD ${km.cvdDelta >= 0 ? '+' : ''}${Math.round(km.cvdDelta)}`,
    },
    {
      family: 'Rejim',
      direction: assess.regime === 'CHOP' ? 'NÖTR' : assess.unifiedScore >= 55 ? 'LONG' : assess.unifiedScore <= 45 ? 'SHORT' : 'NÖTR',
      score: assess.regime === 'CHOP' ? 30 : Math.min(90, Math.round(km.adx * 2.5)),
      detail: `${assess.regime} · ADX ${km.adx.toFixed(0)} · Chop ${km.choppiness.toFixed(0)}`,
    },
    {
      family: 'Yapı / Formasyon',
      direction: assess.finalClass.includes('AL') ? 'LONG' : assess.finalClass.includes('SAT') ? 'SHORT' : 'NÖTR',
      score: assess.confidence,
      detail: km.entryQuality || 'Standart yapı',
    },
    {
      family: 'Türev',
      direction: derivDir,
      score: derivatives ? Math.round(50 + Math.abs(taker - 1) * 120) : 50,
      detail: derivatives
        ? `Taker ${taker.toFixed(2)} · FundZ ${(derivatives.fundingZScore ?? 0).toFixed(2)}`
        : 'VERİ YOK',
    },
    {
      family: 'Makro',
      direction: macroDir,
      score: Math.round(macro?.intelligence?.macroScore ?? 50),
      detail: `${macroTone} (${Math.round(macro?.intelligence?.macroScore ?? 50)}/100)`,
    },
  ];

  const activeVotes = votes.filter((v) => v.direction !== 'NÖTR').length;
  const dominant =
    votes.filter((v) => v.direction === 'LONG').length >= votes.filter((v) => v.direction === 'SHORT').length
      ? 'LONG'
      : 'SHORT';
  const aligned = votes.filter((v) => v.direction === dominant).length;
  const nEff = Number(Math.max(1, aligned + (activeVotes - aligned) * 0.25).toFixed(2));

  return { votes, nEff };
}

export interface BuildAgentTradeCallInput {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  candles4H?: Candle[];
  candles1D?: Candle[];
  derivatives: DerivativesData | null;
  onChain: OnChainWhaleData | null;
  macro: MacroData | null;
  scannerRows?: ScannerCoinRow[];
  calibrationModel?: ProbabilityCalibrationModel | null;
  scoreboard?: ScoreboardMetrics | null;
  settings: AppSettings;
  lifecycles: Record<string, AgentCoinLifecycleRecord>;
  hasOpenPosition?: boolean;
  aiOnline?: boolean;
  nowMs?: number;
}

export function evaluateAgentTradeCall(input: BuildAgentTradeCallInput): {
  tradeCall: AgentTradeCall;
  updatedLifecycle: AgentCoinLifecycleRecord;
  assessment: SignalAssessment;
  geometry: AutoChartGeometry | null;
} {
  const {
    symbol,
    timeframe,
    candles,
    candles4H,
    candles1D,
    derivatives,
    onChain,
    macro,
    scannerRows,
    calibrationModel,
    scoreboard,
    settings,
    lifecycles,
    hasOpenPosition = false,
    aiOnline = true,
    nowMs = Date.now(),
  } = input;

  // Closed-bar guarantee (§2 & §4)
  const closedCandles = getClosedCandles(candles);
  const lastClosed = closedCandles[closedCandles.length - 1];
  const lastClosedBarTime = lastClosed?.time ?? Math.floor(nowMs / 1000);
  const refPrice = lastClosed?.close ?? 0;

  const assess = evaluateSignalEngine({
    symbol,
    timeframe,
    candles: closedCandles,
    candles4H: candles4H ? getClosedCandles(candles4H) : undefined,
    candles1D: candles1D ? getClosedCandles(candles1D) : undefined,
    derivatives,
    onChain,
    macro,
    scannerRows,
    calibrationModel,
    scoreboard,
    weights: settings.weights,
    params: settings.indicatorParams,
    confidenceThreshold: settings.confidenceThreshold,
    aggressiveness: settings.aggressiveness,
    accountBalanceUsdt: settings.accountBalanceUsdt,
    riskPerTradePct: settings.riskPerTradePct,
  });

  const geometry = computeAutoChartGeometry(closedCandles, timeframe, assess);

  // Mode selection (§5): SCALP for 5m/15m/30m or short duration, SWING for 1h/4h/1d/1w
  const tradeMode: AgentTradeMode =
    timeframe === '1m' || timeframe === '5m' || timeframe === '15m' || timeframe === '30m'
      ? 'SCALP'
      : 'SWING';

  // Formation Q-score filter (§2.1): Q < 55 ignored for signal boost, shown only as weak context
  const rawFormations = geometry?.formations ?? [];
  const patterns = rawFormations.slice(0, 5).map((f) => ({
    name: f.name,
    qScore: f.confidence,
    stage: f.stage,
    direction: f.predictedDirection,
  }));
  const qualifiedPatterns = patterns.filter((p) => p.qScore >= 55);

  // Data quality assessment (§0.5 & §7)
  const degradedLayers: string[] = [];
  if (closedCandles.length < 55) degradedLayers.push('Yetersiz Geçmiş Mum');
  if (!derivatives) degradedLayers.push('Türev Verisi Yok');
  if (!macro?.intelligence) degradedLayers.push('Makro Bağlam Eksik');
  const dataQuality = Number(
    Math.max(0.35, 1 - degradedLayers.length * 0.16).toFixed(2)
  );

  // Family votes & Veto Gates (§7)
  const { votes: familyVotes, nEff } = buildFamilyVotes(assess, macro, derivatives);
  const macroEvent = checkMacroEventWindow(nowMs);
  const vetoReasons: string[] = [];

  if (dataQuality < NEXUS_CONFIG.vetoes.minDataQuality) {
    vetoReasons.push(`Veri kalitesi düşük (${Math.round(dataQuality * 100)}%)`);
  }
  if (assess.regime === 'CHOP' && assess.keyMetrics.adx < 17) {
    vetoReasons.push(`Yatay/testere rejim vetosu (CHOP, ADX ${assess.keyMetrics.adx.toFixed(0)})`);
  }
  if (nEff < 3) {
    vetoReasons.push(`Yetersiz bağımsız aile teyidi (N_eff ${nEff} < 3)`);
  }
  if (macroEvent.active) {
    vetoReasons.push(`Makro olay penceresi aktif (${macroEvent.eventLabel})`);
  }
  const bigVolVetoGate = assess.gates.find((g) => g.veto && g.name.includes('Hacim İmpuls'));
  if (bigVolVetoGate) {
    vetoReasons.push(bigVolVetoGate.detail);
  }

  // Execution costs & Net R:R (§7)
  const rawEntry = assess.tradePlan.entry || refPrice;
  const rawStop =
    assess.tradePlan.stopLoss ||
    (assess.finalClass.includes('SAT') ? rawEntry * 1.018 : rawEntry * 0.982);
  const rawTp1 =
    assess.tradePlan.tp1 ||
    (assess.finalClass.includes('SAT') ? rawEntry * 0.975 : rawEntry * 1.025);
  const rawTp2 =
    assess.tradePlan.tp2 ||
    (assess.finalClass.includes('SAT') ? rawEntry * 0.955 : rawEntry * 1.045);
  const rawTp3 =
    assess.tradePlan.tp3 ||
    (assess.finalClass.includes('SAT') ? rawEntry * 0.93 : rawEntry * 1.07);

  const stopDist = Math.abs(rawEntry - rawStop);
  const tp2Dist = Math.abs(rawTp2 - rawEntry);
  const grossRR = stopDist > 0 ? tp2Dist / stopDist : 0;
  const costPenaltyR = tradeMode === 'SCALP' ? 0.14 : 0.18;
  const netRR = Number(Math.max(0, grossRR - costPenaltyR).toFixed(2));
  if (netRR < NEXUS_CONFIG.vetoes.minRiskReward) {
    vetoReasons.push(`Net R:R yetersiz (${netRR}x < 1.5x)`);
  }

  const isEarly = assess.finalClass.includes('ERKEN');
  const rawSignalSide: 'LONG' | 'SHORT' | 'BEKLE' = assess.finalClass.includes('AL')
    ? 'LONG'
    : assess.finalClass.includes('SAT')
    ? 'SHORT'
    : 'BEKLE';

  // Raw deterministic score (0-100)
  const rawScore = Math.max(
    5,
    Math.min(97, Math.round(assess.confidence * (vetoReasons.length > 0 ? 0.72 : 1)))
  );

  // =========================================================================
  // §4 SIGNAL LIFECYCLE & STABILITY STATE MACHINE (Closed-bar + Hysteresis)
  // =========================================================================
  const lcKey = `${symbol}|${timeframe}`;
  const prev = lifecycles[lcKey];
  const entryThreshold = tradeMode === 'SCALP' ? 74 : 72;
  const flipThreshold = entryThreshold + 8;
  const barDurationSec = tfMinutes(timeframe) * 60;
  const ttlMs = tradeMode === 'SCALP' ? 2 * 3600_000 : 12 * 3600_000;

  let nextRecord: AgentCoinLifecycleRecord;

  if (!prev) {
    // First initialization
    const initSide: 'LONG' | 'SHORT' | 'BEKLE' =
      vetoReasons.length === 0 && rawSignalSide !== 'BEKLE' && rawScore >= entryThreshold - 6
        ? rawSignalSide
        : 'BEKLE';
    const initState: AgentLifecycleState = hasOpenPosition
      ? 'AKTİF'
      : vetoReasons.length === 0 && initSide !== 'BEKLE' && rawScore >= entryThreshold && !isEarly
      ? 'GİRİŞ'
      : vetoReasons.length === 0 && initSide !== 'BEKLE' && rawScore >= entryThreshold - 6
      ? 'HAZIR'
      : 'İZLE';

    nextRecord = {
      key: lcKey,
      symbol,
      timeframe,
      state: initState,
      side: initSide,
      mode: tradeMode,
      emaScore: rawScore,
      rawScore,
      oppositeCloseCount: 0,
      lastClosedBarTime,
      cooldownRemainingBars: 0,
      validUntilMs: nowMs + ttlMs,
      lastChange: {
        at: nowMs,
        barTime: lastClosedBarTime,
        fromState: 'İZLE',
        toState: initState,
        why:
          initState === 'GİRİŞ'
            ? `${timeframe} kapanışında tüm giriş teyitleri oluştu (Skor ${rawScore}).`
            : initState === 'HAZIR'
            ? `Setup hazırlandı, tetik kapanışı bekleniyor.`
            : vetoReasons[0] || 'Kriterler izleniyor.',
      },
      flipTimestamps24h: [],
      jumpWarning: null,
    };
  } else {
    const isNewClosedBar = lastClosedBarTime > prev.lastClosedBarTime;
    const isExpired = prev.validUntilMs > 0 && nowMs > prev.validUntilMs && prev.state !== 'AKTİF';

    // Prune flip timestamps older than 24h
    const flips24h = (prev.flipTimestamps24h || []).filter((ts) => nowMs - ts <= 86_400_000);

    // Always allow syncing AKTİF when user enters a position
    if (hasOpenPosition && prev.state !== 'AKTİF') {
      nextRecord = {
        ...prev,
        state: 'AKTİF',
        lastChange: {
          at: nowMs,
          barTime: lastClosedBarTime,
          fromState: prev.state,
          toState: 'AKTİF',
          why: 'Kullanıcı pozisyona girdi — Position Guardian takipte.',
        },
      };
    } else if (isExpired) {
      nextRecord = {
        ...prev,
        state: 'İZLE',
        side: 'BEKLE',
        oppositeCloseCount: 0,
        validUntilMs: nowMs + ttlMs,
        lastChange: {
          at: nowMs,
          barTime: lastClosedBarTime,
          fromState: prev.state,
          toState: 'İZLE',
          why: 'Önceki sinyalin geçerlilik süresi (TTL) doldu; yeniden izleme başlatıldı.',
        },
        flipTimestamps24h: flips24h,
      };
    } else if (!isNewClosedBar) {
      // STRICT BAR-CLOSE LOCK (§4.1): never change decision intrabar!
      nextRecord = prev;
    } else {
      // Closed bar arrived! Compute EMA(3) score & check transitions
      const emaScore = Math.round((prev.emaScore * 2 + rawScore) / 3);
      const jumpDelta = Math.abs(rawScore - prev.rawScore);
      const jumpWarning =
        jumpDelta > 12 ? `Belirsiz: Tek mumda ${jumpDelta} puan ani sıçrama` : null;

      let state = prev.state;
      let side = prev.side;
      let oppositeCloseCount = prev.oppositeCloseCount;
      let cooldownRemainingBars = prev.cooldownRemainingBars;
      let validUntilMs = prev.validUntilMs;
      let lastChange = prev.lastChange;

      const barsElapsed = Math.max(
        1,
        Math.round((lastClosedBarTime - prev.lastClosedBarTime) / Math.max(60, barDurationSec))
      );

      // Tighten threshold automatically if flipRate24h > 2 (§4.8)
      const effectiveEntry = flips24h.length >= 2 ? entryThreshold + 4 : entryThreshold;

      if (state === 'SOĞUMA') {
        cooldownRemainingBars = Math.max(0, cooldownRemainingBars - barsElapsed);
        if (cooldownRemainingBars === 0) {
          state = 'İZLE';
          side = 'BEKLE';
          lastChange = {
            at: nowMs,
            barTime: lastClosedBarTime,
            fromState: 'SOĞUMA',
            toState: 'İZLE',
            why: 'Soğuma süresi tamamlandı; yeni kurulum taranıyor.',
          };
        }
      } else if (state === 'GİRİŞ' || state === 'AKTİF') {
        // RULE §4.3: Once GİRİŞ or AKTİF is issued, NO direction flip! Only exit/invalidation -> SOĞUMA
        const invalidHit =
          (side === 'LONG' && refPrice <= rawStop) ||
          (side === 'SHORT' && refPrice >= rawStop) ||
          vetoReasons.length >= 2 ||
          (rawSignalSide !== 'BEKLE' && rawSignalSide !== side && emaScore >= flipThreshold);

        if (invalidHit && !hasOpenPosition) {
          state = 'ÇIKIŞ';
          lastChange = {
            at: nowMs,
            barTime: lastClosedBarTime,
            fromState: prev.state,
            toState: 'ÇIKIŞ',
            why: 'Yapı bozuldu veya geçersizlik tetiklendi — yön çevirmeden çıkış moduna geçildi.',
          };
        }
      } else if (state === 'ÇIKIŞ') {
        state = 'SOĞUMA';
        side = 'BEKLE';
        cooldownRemainingBars = tradeMode === 'SCALP' ? 6 : 4;
        lastChange = {
          at: nowMs,
          barTime: lastClosedBarTime,
          fromState: 'ÇIKIŞ',
          toState: 'SOĞUMA',
          why: `Çıkış sonrası ${cooldownRemainingBars} mumluk soğuma başlatıldı.`,
        };
      } else {
        // İZLE or HAZIR state
        if (vetoReasons.length === 0 && rawSignalSide !== 'BEKLE') {
          if (side === 'BEKLE' || side === rawSignalSide) {
            oppositeCloseCount = 0;
            side = rawSignalSide;
            if (emaScore >= effectiveEntry && !isEarly) {
              lastChange = {
                at: nowMs,
                barTime: lastClosedBarTime,
                fromState: state,
                toState: 'GİRİŞ',
                why: `Kapanmış ${timeframe} mumda giriş eşiği (${effectiveEntry}) aşıldı (EMA Skor ${emaScore}).`,
              };
              validUntilMs = nowMs + ttlMs;
              state = 'GİRİŞ';
            } else if (emaScore >= effectiveEntry - 6) {
              if (state !== 'HAZIR') {
                lastChange = {
                  at: nowMs,
                  barTime: lastClosedBarTime,
                  fromState: state,
                  toState: 'HAZIR',
                  why: `${rawSignalSide} yönünde kurulum hazır (EMA Skor ${emaScore}); teyit bekleniyor.`,
                };
                validUntilMs = nowMs + ttlMs;
              }
              state = 'HAZIR';
            } else {
              if (state !== 'İZLE') {
                lastChange = {
                  at: nowMs,
                  barTime: lastClosedBarTime,
                  fromState: state,
                  toState: 'İZLE',
                  why: `Skor eşik altına (${emaScore}) indi; izlemeye çekildi.`,
                };
              }
              state = 'İZLE';
            }
          } else {
            // Opposing direction attempt in HAZIR state: Hysteresis requires >= E+8 and >= 2 consecutive closes!
            if (rawScore >= flipThreshold) {
              oppositeCloseCount += 1;
              if (oppositeCloseCount >= 2) {
                flips24h.push(nowMs);
                side = rawSignalSide;
                state = 'HAZIR';
                oppositeCloseCount = 0;
                lastChange = {
                  at: nowMs,
                  barTime: lastClosedBarTime,
                  fromState: prev.state,
                  toState: 'HAZIR',
                  why: `2 ardışık kapanışta karşı yön (${rawSignalSide}) histerezis eşiğini (${flipThreshold}) aştı.`,
                };
              }
            } else {
              oppositeCloseCount = 0;
            }
          }
        } else if (state === 'HAZIR' && (vetoReasons.length > 0 || emaScore < effectiveEntry - 10)) {
          state = 'İZLE';
          side = 'BEKLE';
          lastChange = {
            at: nowMs,
            barTime: lastClosedBarTime,
            fromState: 'HAZIR',
            toState: 'İZLE',
            why: vetoReasons[0] || 'Momentum zayıfladı; izlemeye dönüldü.',
          };
        }
      }

      nextRecord = {
        key: lcKey,
        symbol,
        timeframe,
        state,
        side,
        mode: tradeMode,
        emaScore,
        rawScore,
        oppositeCloseCount,
        lastClosedBarTime,
        cooldownRemainingBars,
        validUntilMs,
        lastChange,
        flipTimestamps24h: flips24h,
        jumpWarning,
      };
    }
  }

  // Final side exposed to user: strictly BEKLE during SOĞUMA, İZLE, or when vetoed
  const actionableSide: 'LONG' | 'SHORT' | 'BEKLE' =
    vetoReasons.length > 0 ||
    nextRecord.state === 'SOĞUMA' ||
    nextRecord.state === 'İZLE' ||
    nextRecord.side === 'BEKLE'
      ? 'BEKLE'
      : nextRecord.side;

  // Calibration honesty (§0.5)
  const isCalibrated = Boolean(
    calibrationModel &&
      calibrationModel.sampleCount >= NEXUS_CONFIG.calibration.minCalibrationSamples &&
      calibrationModel.beatsBaseline
  );
  const calibratedP =
    isCalibrated && assess.adaptiveV3 && assess.adaptiveV3.calibratedProbPct !== null
      ? Number((assess.adaptiveV3.calibratedProbPct / 100).toFixed(3))
      : null;
  const ciP: [number, number] | null =
    isCalibrated &&
    assess.adaptiveV3 &&
    assess.adaptiveV3.probCiLow !== null &&
    assess.adaptiveV3.probCiHigh !== null
      ? [
          Number((assess.adaptiveV3.probCiLow / 100).toFixed(3)),
          Number((assess.adaptiveV3.probCiHigh / 100).toFixed(3)),
        ]
      : null;

  // Leverage & Position Sizing (§7)
  const levMeta = computeSafeLeverage({
    entryPrice: rawEntry,
    stopLoss: rawStop,
    side: actionableSide === 'BEKLE' ? rawSignalSide : actionableSide,
    mode: tradeMode,
    confidence: nextRecord.emaScore,
    dataQuality,
    isEarly,
    calibratedP,
  });

  const riskPct = Math.min(NEXUS_CONFIG.risk.maxRiskPct, settings.riskPerTradePct || 0.5);
  const balance = Math.max(50, settings.accountBalanceUsdt || 1000);
  const maxLossUSD = Number(((balance * riskPct) / 100).toFixed(2));
  const positionSizeUsd =
    levMeta.stopDistPct > 0
      ? Number(Math.min(balance * Math.max(1, levMeta.leverage || 1), maxLossUSD / (levMeta.stopDistPct / 100)).toFixed(2))
      : 0;

  const entryZone: [number, number] = [
    Number((rawEntry * (tradeMode === 'SCALP' ? 0.9985 : 0.996)).toPrecision(7)),
    Number((rawEntry * (tradeMode === 'SCALP' ? 1.0015 : 1.004)).toPrecision(7)),
  ];

  const entryType: AgentEntryType =
    nextRecord.state === 'GİRİŞ' && tradeMode === 'SCALP'
      ? 'MARKET'
      : tradeMode === 'SWING'
      ? 'LADDER'
      : 'LIMIT';

  const pWin = calibratedP ?? nextRecord.emaScore / 100;
  const netEV_R = Number((pWin * netRR - (1 - pWin) * 1.0).toFixed(2));

  // Reasons (max 3), Risks (max 2), Conflicts
  const reasons = [
    ...assess.reasons.slice(0, 2),
    qualifiedPatterns[0]
      ? `Formasyon (Q=${qualifiedPatterns[0].qScore}): ${qualifiedPatterns[0].name} [${qualifiedPatterns[0].stage}]`
      : `Aile Teyidi: N_eff ${nEff} · ${assess.htfAlignmentLabel}`,
  ].slice(0, 3);

  const risks: string[] = [];
  if (vetoReasons[0]) risks.push(vetoReasons[0]);
  if (macroEvent.active) risks.push(`Yaklaşan makro veri: ${macroEvent.eventLabel}`);
  if (derivatives?.fundingZScore && Math.abs(derivatives.fundingZScore) >= 1.5) {
    risks.push(`Fonlama kalabalık (Funding Z ${derivatives.fundingZScore.toFixed(2)})`);
  }
  if (risks.length < 2) {
    risks.push(`Stop bölgesi $${rawStop} kırılırsa senaryo tamamen geçersiz olur.`);
  }
  if (risks.length < 2) {
    risks.push(
      `Likidasyon mesafesi (${levMeta.liqDistPct ?? '—'}%) stop mesafesinin 3 katı kuralıyla sınırlandı.`
    );
  }

  const conflicts = [
    ...familyVotes
      .filter((fv) => actionableSide !== 'BEKLE' && fv.direction !== 'NÖTR' && fv.direction !== actionableSide)
      .map((fv) => `${fv.family}: ${fv.direction} (${fv.detail})`),
    ...(nextRecord.jumpWarning ? [nextRecord.jumpWarning] : []),
  ];

  const inputHash = hashSignalInputs({
    symbol,
    timeframe,
    bar: lastClosedBarTime,
    score: nextRecord.emaScore,
    side: actionableSide,
    state: nextRecord.state,
  });

  const rankScore =
    actionableSide === 'BEKLE'
      ? 0
      : Number((pWin * Math.max(0.2, netEV_R) * dataQuality).toFixed(3));

  const tradeCall: AgentTradeCall = {
    id: `call-${symbol}-${timeframe}-${lastClosedBarTime}`,
    asOfUTC: new Date(nowMs).toISOString(),
    symbol,
    timeframe,
    side: actionableSide,
    mode: tradeMode,
    state: nextRecord.state,
    entryZone,
    entryPrice: Number(rawEntry.toPrecision(7)),
    entryType,
    stop: Number(rawStop.toPrecision(7)),
    targets: [
      { label: 'TP1 (%40)', price: Number(rawTp1.toPrecision(7)), pct: 40 },
      { label: 'TP2 (%40)', price: Number(rawTp2.toPrecision(7)), pct: 40 },
      { label: 'TP3 (%20)', price: Number(rawTp3.toPrecision(7)), pct: 20 },
    ],
    leverage: actionableSide === 'BEKLE' ? 0 : levMeta.leverage,
    maxSafeLeverage: levMeta.maxSafeLeverage,
    liqPrice: actionableSide === 'BEKLE' ? null : levMeta.liqPrice,
    liqDistPct: actionableSide === 'BEKLE' ? null : levMeta.liqDistPct,
    stopDistPct: levMeta.stopDistPct,
    riskPct,
    maxLossUSD,
    positionSizeUsd,
    score: nextRecord.emaScore,
    emaScore: nextRecord.emaScore,
    calibratedP,
    ciP,
    netRR,
    netEV_R,
    validUntilMs: nextRecord.validUntilMs,
    expectedDuration: tradeMode === 'SCALP' ? '15–120 dk' : '1–5 gün',
    invalidation: assess.tradePlan.invalidation || `${timeframe} kapanışı $${rawStop} ötesinde`,
    reasons,
    risks: risks.slice(0, 2),
    conflicts,
    familyVotes,
    nEff,
    patterns,
    regime: assess.regime,
    htfBias: assess.htfAlignmentLabel,
    dataQuality,
    degradedLayers,
    vetoReasons,
    lastChange: nextRecord.lastChange,
    flipRate24h: nextRecord.flipTimestamps24h.length,
    jumpWarning: nextRecord.jumpWarning,
    strategyVersion: NEXUS_CONFIG.strategyVersion,
    configHash: getConfigHash(),
    inputHash,
    aiOnline,
    rankScore,
  };

  return { tradeCall, updatedLifecycle: nextRecord, assessment: assess, geometry };
}

/**
 * §5 Top-200 Three-Stage Funnel Scanner:
 * Stage 0 (200 -> 30): Liquidity (>=10M USDT) + momentum/volatility pre-filter
 * Stage 1 (30 -> <=8): Full closed-bar MarketState + SCALP/SWING TradeCall evaluation
 * Stage 2 (<=8 -> <=3): Risk Governor + correlation de-duplication -> Max 3 published opportunities
 */
export async function runThreeStageFunnelScan(params: {
  universe: string[];
  tickers: Map<string, Ticker24h>;
  macro: MacroData | null;
  onChain: OnChainWhaleData | null;
  calibrationModel: ProbabilityCalibrationModel | null;
  scoreboard: ScoreboardMetrics | null;
  settings: AppSettings;
  lifecycles: Record<string, AgentCoinLifecycleRecord>;
  preferredMode?: 'AUTO' | AgentTradeMode;
  onProgress?: (msg: string) => void;
}): Promise<{
  funnel: AgentFunnelResult;
  updatedLifecycles: Record<string, AgentCoinLifecycleRecord>;
}> {
  const {
    universe,
    tickers,
    macro,
    onChain,
    calibrationModel,
    scoreboard,
    settings,
    lifecycles,
    preferredMode = 'AUTO',
    onProgress,
  } = params;

  const nextLifecycles = { ...lifecycles };
  const top200 = universe.slice(0, 200);

  // STAGE 0: Filter 200 -> ~30 candidates by volume >= 10M USDT & volatility/momentum anomaly
  onProgress?.(`Kademe 0: ${top200.length} coin likidite ve volatilite filtresinden geçiyor...`);
  const stage0Pool = top200
    .map((sym) => {
      const t = tickers.get(sym);
      const quoteVol = t?.quoteVolume ?? 0;
      const chg = Math.abs(t?.priceChangePercent ?? 0);
      const spreadApprox = t && t.lastPrice > 0 ? Math.abs(t.highPrice - t.lowPrice) / t.lastPrice : 0;
      const liquidOk = quoteVol >= 10_000_000 || tickers.size < 20;
      const anomalyScore = (liquidOk ? 50 : 0) + Math.min(35, chg * 4) + Math.min(15, spreadApprox * 180);
      return { sym, quoteVol, chg, liquidOk, anomalyScore };
    })
    .filter((x) => x.liquidOk)
    .sort((a, b) => b.anomalyScore - a.anomalyScore)
    .slice(0, 24);

  const stage1EvalTf: Timeframe = preferredMode === 'SCALP' ? '15m' : '1h';
  onProgress?.(`Kademe 1: En güçlü ${stage0Pool.length} aday (${stage1EvalTf}) analiz ediliyor...`);

  const stage1Calls: AgentTradeCall[] = [];
  const batchSize = 6;
  for (let i = 0; i < stage0Pool.length; i += batchSize) {
    const batch = stage0Pool.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      batch.map(async ({ sym }) => {
        const { candles } = await fetchFuturesKlines(sym, stage1EvalTf, 130);
        if (!candles || candles.length < 55) return null;
        const evaluated = evaluateAgentTradeCall({
          symbol: sym,
          timeframe: stage1EvalTf,
          candles,
          derivatives: null,
          onChain,
          macro,
          calibrationModel,
          scoreboard,
          settings,
          lifecycles: nextLifecycles,
        });
        nextLifecycles[evaluated.updatedLifecycle.key] = evaluated.updatedLifecycle;
        return evaluated.tradeCall;
      })
    );
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value) {
        stage1Calls.push(item.value);
      }
    }
  }

  // Filter <= 8 viable candidates (non-vetoed or highest ready/entry score)
  const stage2Candidates = stage1Calls
    .filter((c) => c.side !== 'BEKLE' && c.vetoReasons.length === 0 && c.netRR >= 1.5)
    .sort((a, b) => b.rankScore - a.rankScore || b.score - a.score)
    .slice(0, 8);

  onProgress?.(`Kademe 2: ${stage2Candidates.length} aday korelasyon & risk kapısından geçiyor...`);

  // Correlation deduplication: avoid filling all 3 slots with same side correlated majors
  const selected: AgentTradeCall[] = [];
  let sameSideCount = { LONG: 0, SHORT: 0 };
  for (const cand of stage2Candidates) {
    if (selected.length >= 3) break;
    if (cand.side === 'LONG' && sameSideCount.LONG >= 2 && stage2Candidates.some((s) => s.side === 'SHORT')) {
      continue;
    }
    if (cand.side === 'SHORT' && sameSideCount.SHORT >= 2 && stage2Candidates.some((s) => s.side === 'LONG')) {
      continue;
    }
    selected.push(cand);
    if (cand.side === 'LONG') sameSideCount.LONG += 1;
    if (cand.side === 'SHORT') sameSideCount.SHORT += 1;
  }

  // If fewer than 3 strictly passed Entry/Ready, surface top HAZIR watch candidates cleanly up to 3 only if valid
  return {
    funnel: {
      universeCount: top200.length,
      stage0Count: stage0Pool.length,
      stage1Count: stage1Calls.length,
      stage2Count: stage2Candidates.length,
      opportunities: selected.slice(0, 3),
      scannedAt: Date.now(),
      aiOnline: true,
    },
    updatedLifecycles: nextLifecycles,
  };
}

/**
 * §6 Position Guardian — Priority Exit Ladder:
 * 1. Geçersizlik (Stop / invalidation breach)
 * 2. Likidasyon Güvenliği (liqDist < 2.5 * stopDist)
 * 3. Hedefler & İzleyen Stop (TP1/TP2 + Chandelier trailing)
 * 4. Tepe/Dip Tükenmişliği (Fib/RSI/WT divergence + RVOL climax + funding)
 * 5. Terste Kalma / Zarardayken ortalama düşürme KESİNLİKLE önerilmez
 * 6. Zaman Stopu (SCALP >= 12 bar without +0.3R -> %50 kapat)
 * 7. Olay Riski (T-30m macro window)
 * 8. Makro / Rejim Değişimi
 */
export function evaluatePositionGuardianDetailed(params: {
  order: AgentExchangeOrder;
  livePrice: number;
  candles: Candle[];
  assess: SignalAssessment | null;
  derivatives: DerivativesData | null;
  macro: MacroData | null;
  nowMs?: number;
}): AgentGuardianEval {
  const { order, livePrice, candles, assess, derivatives, macro, nowMs = Date.now() } = params;
  const price = livePrice > 0 ? livePrice : order.entryPrice;
  const isLong = order.side === 'LONG';
  const stopDist = Math.max(order.entryPrice * 0.002, Math.abs(order.entryPrice - order.stopLoss));
  const diff = isLong ? price - order.entryPrice : order.entryPrice - price;
  const pnlPct = Number((((diff / order.entryPrice) * 100) * Math.max(1, order.leverage)).toFixed(2));
  const pnlR = Number((diff / stopDist).toFixed(2));
  const pnlUsd = Number(((order.marginUsdt * pnlPct) / 100).toFixed(2));

  const liqDistancePct =
    order.liqPrice && price > 0
      ? Number(((Math.abs(price - order.liqPrice) / price) * 100).toFixed(2))
      : null;
  const currentStopDistPct = price > 0 ? (Math.abs(price - order.stopLoss) / price) * 100 : 1;
  const liqToStopRatio =
    liqDistancePct !== null && currentStopDistPct > 0
      ? Number((liqDistancePct / currentStopDistPct).toFixed(2))
      : null;

  // Compute Chandelier trailing level from closed bars
  const closed = getClosedCandles(candles);
  let chandelierStop: number | null = null;
  if (closed.length >= 24) {
    const win = closed.slice(-22);
    let trSum = 0;
    for (let i = closed.length - 22; i < closed.length; i++) {
      const c = closed[i];
      const prevC = closed[i - 1]?.close ?? c.open;
      trSum += Math.max(c.high - c.low, Math.abs(c.high - prevC), Math.abs(c.low - prevC));
    }
    const atr22 = trSum / 22;
    const hh22 = Math.max(...win.map((b) => b.high));
    const ll22 = Math.min(...win.map((b) => b.low));
    chandelierStop = isLong
      ? Number((hh22 - 3 * atr22).toPrecision(7))
      : Number((ll22 + 3 * atr22).toPrecision(7));
  }

  // 1. Geçersizlik (Stop breached)
  const hitStop = isLong ? price <= order.stopLoss : price >= order.stopLoss;
  if (hitStop) {
    return {
      positionId: order.id,
      symbol: order.symbol,
      action: 'CIK',
      urgency: 'ACİL',
      priorityStep: 'INVALIDATION',
      newStop: null,
      closePct: 100,
      reasonCodes: ['STOP_BREACH'],
      explanation: `Stop/geçersizlik seviyesi ($${order.stopLoss}) ihlal edildi. Plan iptal, pozisyonu hemen kapat.`,
      planStillValid: false,
      martingaleWarning: null,
      pnlR,
      pnlPct,
      pnlUsd,
      liqDistancePct,
      liqToStopRatio,
      nextCheck: 'ANLIK',
    };
  }

  // 2. Likidasyon güvenliği
  if (liqToStopRatio !== null && liqToStopRatio < 2.5) {
    return {
      positionId: order.id,
      symbol: order.symbol,
      action: 'CIK',
      urgency: 'ACİL',
      priorityStep: 'LIQ_SAFETY',
      newStop: null,
      closePct: 50,
      reasonCodes: ['LIQ_DISTANCE_LOW'],
      explanation: `Likidasyon mesafesi stopun ${liqToStopRatio}x katına düştü (<2.5x). Kaldıraç riskini azalt veya %50 kapat.`,
      planStillValid: false,
      martingaleWarning: 'Zarardayken asla ortalama düşürme (martingale) ekleme yapma.',
      pnlR,
      pnlPct,
      pnlUsd,
      liqDistancePct,
      liqToStopRatio,
      nextCheck: 'ANLIK',
    };
  }

  // 3. Hedefler & İzleyen Stop (TP2 / TP1 / Chandelier)
  const hitTp2 = isLong ? price >= order.tp2 : price <= order.tp2;
  const hitTp1 = isLong ? price >= order.tp1 : price <= order.tp1;
  const beLock = Number((isLong ? order.entryPrice * 1.0012 : order.entryPrice * 0.9988).toPrecision(7));

  if (hitTp2) {
    const trailTarget =
      chandelierStop && (isLong ? chandelierStop > order.stopLoss : chandelierStop < order.stopLoss)
        ? chandelierStop
        : Number(((order.entryPrice + order.tp1) / 2).toPrecision(7));
    return {
      positionId: order.id,
      symbol: order.symbol,
      action: 'KISMI_KAR',
      urgency: 'DİKKAT',
      priorityStep: 'TARGETS_TRAILING',
      newStop: trailTarget,
      closePct: 50,
      reasonCodes: ['TP2_REACHED', 'CHANDELIER_TRAIL'],
      explanation: `TP2 ($${order.tp2}) hedefine ulaşıldı. %50 kâr al, kalanını Chandelier izleyen stop ($${trailTarget}) ile taşı.`,
      planStillValid: true,
      martingaleWarning: null,
      pnlR,
      pnlPct,
      pnlUsd,
      liqDistancePct,
      liqToStopRatio,
      nextCheck: 'Mum Kapanışı',
    };
  }

  if (hitTp1 && !order.partialTp1Done) {
    return {
      positionId: order.id,
      symbol: order.symbol,
      action: 'STOP_SIKI',
      urgency: 'DİKKAT',
      priorityStep: 'TARGETS_TRAILING',
      newStop: beLock,
      closePct: 40,
      reasonCodes: ['TP1_REACHED', 'MOVE_TO_BE'],
      explanation: `TP1 ($${order.tp1}) vuruldu. %40 kâr al ve stopu başabaş üstüne ($${beLock}) çek.`,
      planStillValid: true,
      martingaleWarning: null,
      pnlR,
      pnlPct,
      pnlUsd,
      liqDistancePct,
      liqToStopRatio,
      nextCheck: 'Mum Kapanışı',
    };
  }

  // 4. Tepe / Dip Tükenmişliği (Exhaustion across >= 3 clues)
  if (assess && pnlR >= 0.6) {
    let exhaustSignals = 0;
    const rsi = assess.keyMetrics.rsi;
    if ((isLong && rsi >= 72) || (!isLong && rsi <= 28)) exhaustSignals++;
    if (assess.keyMetrics.rvol >= 2.15) exhaustSignals++;
    if (
      assess.keyMetrics.rsiDivergence5P &&
      assess.keyMetrics.rsiDivergence5P.barsAgo <= 10 &&
      ((isLong && assess.keyMetrics.rsiDivergence5P.direction === 'SAT') ||
        (!isLong && assess.keyMetrics.rsiDivergence5P.direction === 'AL'))
    ) {
      exhaustSignals++;
    }
    if (derivatives?.fundingZScore && ((isLong && derivatives.fundingZScore >= 1.8) || (!isLong && derivatives.fundingZScore <= -1.8))) {
      exhaustSignals++;
    }
    if (exhaustSignals >= 3) {
      return {
        positionId: order.id,
        symbol: order.symbol,
        action: 'KISMI_KAR',
        urgency: 'DİKKAT',
        priorityStep: 'EXHAUSTION',
        newStop: chandelierStop || beLock,
        closePct: 50,
        reasonCodes: ['EXHAUSTION_CLUSTER'],
        explanation: `Tepe/Dip tükenmişlik uyarısı (${exhaustSignals} aile aynı anda). Kısmi kâr al ve stopu sıkılaştır.`,
        planStillValid: true,
        martingaleWarning: null,
        pnlR,
        pnlPct,
        pnlUsd,
        liqDistancePct,
        liqToStopRatio,
        nextCheck: 'Mum Kapanışı',
      };
    }
  }

  // 5. Terste Kalma (Loss Management — strictly NO martingale)
  if (pnlR < -0.35) {
    return {
      positionId: order.id,
      symbol: order.symbol,
      action: 'TUT',
      urgency: 'BİLGİ',
      priorityStep: 'NO_MARTINGALE',
      newStop: null,
      closePct: null,
      reasonCodes: ['DRAWDOWN_GUARD'],
      explanation: `Pozisyon zararda (${pnlR}R) ancak stop ($${order.stopLoss}) kırılmadı. Plan geçerli: SABIRLA TUT.`,
      planStillValid: true,
      martingaleWarning: 'UYARI: Zarardayken ortalama maliyet düşürme (ekleme/martingale) kesinlikle önerilmez.',
      pnlR,
      pnlPct,
      pnlUsd,
      liqDistancePct,
      liqToStopRatio,
      nextCheck: 'Mum Kapanışı',
    };
  }

  // 6. Zaman Stopu (SCALP >= 12 bars without +0.3R)
  const elapsedMin = (nowMs - order.createdAt) / 60_000;
  const barsElapsed = Math.floor(elapsedMin / Math.max(1, tfMinutes(order.timeframe)));
  if (order.tradeMode === 'SCALP' && barsElapsed >= 12 && pnlR < 0.3) {
    return {
      positionId: order.id,
      symbol: order.symbol,
      action: 'KISMI_KAR',
      urgency: 'DİKKAT',
      priorityStep: 'TIME_STOP',
      newStop: null,
      closePct: 50,
      reasonCodes: ['SCALP_TIME_STOP'],
      explanation: `Scalp işlemde ${barsElapsed} mumdur +0.3R yakalanamadı (Zaman Stopu). Pozisyonun %50'sini azalt.`,
      planStillValid: true,
      martingaleWarning: null,
      pnlR,
      pnlPct,
      pnlUsd,
      liqDistancePct,
      liqToStopRatio,
      nextCheck: 'Mum Kapanışı',
    };
  }

  // 7. Olay Riski
  const macroEv = checkMacroEventWindow(nowMs);
  if (macroEv.active) {
    return {
      positionId: order.id,
      symbol: order.symbol,
      action: 'STOP_SIKI',
      urgency: 'DİKKAT',
      priorityStep: 'EVENT_RISK',
      newStop: pnlR > 0.4 ? beLock : null,
      closePct: null,
      reasonCodes: ['MACRO_EVENT_WINDOW'],
      explanation: `${macroEv.eventLabel} penceresi aktif: yeni ekleme yapma, stopunu sıkılaştır.`,
      planStillValid: true,
      martingaleWarning: null,
      pnlR,
      pnlPct,
      pnlUsd,
      liqDistancePct,
      liqToStopRatio,
      nextCheck: 'Olay Sonrası',
    };
  }

  // 8. Makro / Rejim Değişimi
  const tone = macro?.intelligence?.marketTone;
  if ((isLong && tone === 'RİSK-OFF' && assess?.htfAligned === false) || (!isLong && tone === 'RİSK-ON' && assess?.htfAligned === false)) {
    return {
      positionId: order.id,
      symbol: order.symbol,
      action: 'TERS_DONUS',
      urgency: 'DİKKAT',
      priorityStep: 'MACRO_SHIFT',
      newStop: pnlR > 0.2 ? beLock : null,
      closePct: 35,
      reasonCodes: ['REGIME_FLIP'],
      explanation: `Makro ton (${tone}) ve yüksek zaman dilimi pozisyon aleyhine döndü. Boyut azaltılması önerilir.`,
      planStillValid: false,
      martingaleWarning: null,
      pnlR,
      pnlPct,
      pnlUsd,
      liqDistancePct,
      liqToStopRatio,
      nextCheck: 'Mum Kapanışı',
    };
  }

  return {
    positionId: order.id,
    symbol: order.symbol,
    action: 'TUT',
    urgency: 'BİLGİ',
    priorityStep: 'HEALTHY',
    newStop:
      order.trailingActive && chandelierStop && ((isLong && chandelierStop > order.stopLoss) || (!isLong && chandelierStop < order.stopLoss))
        ? chandelierStop
        : null,
    closePct: null,
    reasonCodes: ['PLAN_VALID'],
    explanation: `Plan geçerli · Stop $${order.stopLoss} güvende · Kalan hedefler ($${order.tp1} / $${order.tp2}) izleniyor.`,
    planStillValid: true,
    martingaleWarning: null,
    pnlR,
    pnlPct,
    pnlUsd,
    liqDistancePct,
    liqToStopRatio,
    nextCheck: `${order.timeframe} kapanışı`,
  };
}

/**
 * §3.3 Simplified Chart Renderer for Visual AI Second Opinion:
 * Renders ONLY clean candlesticks + entry/stop/TP levels (no overlay clutter, colorblind-safe).
 */
export function renderSimplifiedChartPng(params: {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  entryPrice?: number;
  stopLoss?: number;
  tp1?: number;
}): string | null {
  if (typeof document === 'undefined') return null;
  const slice = getClosedCandles(params.candles).slice(-85);
  if (slice.length < 20) return null;

  const width = 760;
  const height = 420;
  const padX = 32;
  const padY = 28;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0b101b';
  ctx.fillRect(0, 0, width, height);

  let minP = Math.min(...slice.map((c) => c.low));
  let maxP = Math.max(...slice.map((c) => c.high));
  [params.entryPrice, params.stopLoss, params.tp1].forEach((lv) => {
    if (lv && Number.isFinite(lv) && lv > 0) {
      minP = Math.min(minP, lv);
      maxP = Math.max(maxP, lv);
    }
  });
  const span = Math.max(1e-9, maxP - minP);
  minP -= span * 0.06;
  maxP += span * 0.06;
  const totalSpan = maxP - minP;

  const toY = (p: number) => height - padY - ((p - minP) / totalSpan) * (height - padY * 2);
  const stepX = (width - padX * 2) / slice.length;
  const bodyW = Math.max(2, stepX * 0.58);

  // Subtle horizontal levels
  const drawLevel = (price: number | undefined, color: string, label: string) => {
    if (!price || !Number.isFinite(price)) return;
    const y = toY(price);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(width - padX, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = 'bold 11px monospace';
    ctx.fillText(`${label} ${price}`, padX + 6, y - 4);
  };

  drawLevel(params.entryPrice, '#38bdf8', 'GİRİŞ');
  drawLevel(params.stopLoss, '#f97316', 'STOP');
  drawLevel(params.tp1, '#22c55e', 'TP1');

  // Candlesticks (Blue/Amber colorblind-safe high-contrast)
  slice.forEach((c, idx) => {
    const cx = padX + idx * stepX + stepX / 2;
    const isUp = c.close >= c.open;
    const color = isUp ? '#38bdf8' : '#f97316';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.2;

    ctx.beginPath();
    ctx.moveTo(cx, toY(c.high));
    ctx.lineTo(cx, toY(c.low));
    ctx.stroke();

    const yTop = toY(Math.max(c.open, c.close));
    const yBot = toY(Math.min(c.open, c.close));
    ctx.fillRect(cx - bodyW / 2, yTop, bodyW, Math.max(1.5, yBot - yTop));
  });

  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText(`${params.symbol} · ${params.timeframe} (Sade Formasyon Görünümü)`, padX, 18);

  return canvas.toDataURL('image/png');
}
