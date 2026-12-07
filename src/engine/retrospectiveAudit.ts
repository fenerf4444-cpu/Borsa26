import {
  Candle,
  IndicatorParams,
  LayerWeights,
  Timeframe,
} from '../types/nexus';
import { computeCalibratedConfluence } from './calibratedCore';
import { evaluateClosedBarFormationsSnapshot } from './chartGeometry';
import { runWalkForwardBacktest } from './backtest';

export interface SignalGroupAuditStats {
  total: number;
  wins: number;
  winRate: number;
  avgMoveAtr: number;
  chopWinRate: number;
  trendWinRate: number;
  earlyCaptureRate: number;
}

export interface EngineAuditRow {
  name: string;
  total: number;
  wins: number;
  winRate: number;
  avgMoveAtr: number;
  role: 'AL_SAT' | 'TEPE_DIP' | 'ERKEN' | 'INDIKATOR';
  summaryTr: string;
}

export interface FormationAuditRow {
  id: string;
  name: string;
  category: string;
  total: number;
  wins: number;
  winRate: number;
  avgR: number;
}

export interface ActiveFormationSnapshot {
  name: string;
  category: string;
  direction: 'YUKARI' | 'AŞAĞI';
  stage: 'TAMAMLANDI' | 'OLUŞUYOR';
  confidence: number;
}

export interface RetrospectiveAuditReport {
  symbol: string;
  timeframe: Timeframe;
  evaluatedBars: number;
  alSat: {
    totalTrades: number;
    wins: number;
    winRate: number;
    outOfSampleWinRate: number;
    profitFactor: number | null;
    expectancyR: number;
    maxDrawdownPct: number;
  };
  tepeDip: SignalGroupAuditStats & {
    byEngine: EngineAuditRow[];
  };
  earlySignals: SignalGroupAuditStats & {
    falseInChopCount: number;
    byEngine: EngineAuditRow[];
  };
  indicators: EngineAuditRow[];
  formations: {
    totalEvaluated: number;
    wins: number;
    overallWinRate: number;
    avgR: number;
    byFormation: FormationAuditRow[];
    activeFormations: ActiveFormationSnapshot[];
  };
  failurePatterns: string[];
  diagnosticsTr: string[];
}

interface DirectionalEvent {
  index: number;
  direction: 'AL' | 'SAT';
}

function round1(val: number): number {
  return Number.isFinite(val) ? Number(val.toFixed(1)) : 0;
}

function round2(val: number): number {
  return Number.isFinite(val) ? Number(val.toFixed(2)) : 0;
}

/**
 * Evaluates causal forward outcome of a directional trigger at bar `idx`.
 * Checks next `horizon` closed bars for TP (+targetAtr * ATR) before SL (-stopAtr * ATR),
 * or positive directional close at min(10, horizon) bars.
 */
function evaluateForwardDirectional(
  candles: Candle[],
  atr: Float64Array,
  idx: number,
  direction: 'AL' | 'SAT',
  horizon = 12,
  targetAtr = 1.0,
  stopAtr = 1.25
): { won: boolean; mfeAtr: number; capturedEarlyMove: boolean } {
  const entry = candles[idx].close;
  const atrVal = Math.max(atr[idx] || 0, entry * 0.0025, 1e-9);
  const isBuy = direction === 'AL';
  const maxBar = Math.min(candles.length - 1, idx + horizon);
  let mfe = 0;

  for (let j = idx + 1; j <= maxBar; j++) {
    const fav = isBuy ? candles[j].high - entry : entry - candles[j].low;
    const adv = isBuy ? entry - candles[j].low : candles[j].high - entry;
    if (fav > mfe) mfe = fav;

    const favAtr = fav / atrVal;
    const advAtr = adv / atrVal;

    // Conservative bar ordering: if both hit same bar, stop counts first
    if (advAtr >= stopAtr) {
      return {
        won: false,
        mfeAtr: mfe / atrVal,
        capturedEarlyMove: mfe / atrVal >= 1.2,
      };
    }
    if (favAtr >= targetAtr) {
      return {
        won: true,
        mfeAtr: mfe / atrVal,
        capturedEarlyMove: mfe / atrVal >= 1.2 || j - idx <= 6,
      };
    }
  }

  const endClose = candles[maxBar].close;
  const endRetAtr = (isBuy ? endClose - entry : entry - endClose) / atrVal;
  const mfeAtr = mfe / atrVal;
  return {
    won: endRetAtr >= 0.25 && mfeAtr >= 0.55,
    mfeAtr,
    capturedEarlyMove: mfeAtr >= 1.2,
  };
}

function evaluateEventSeries(
  candles: Candle[],
  atr: Float64Array,
  chop: Float64Array,
  events: DirectionalEvent[],
  horizon = 12,
  targetAtr = 1.0,
  stopAtr = 1.25,
  cooldownBars = 5
): {
  total: number;
  wins: number;
  winRate: number;
  avgMoveAtr: number;
  chopTotal: number;
  chopWins: number;
  trendTotal: number;
  trendWins: number;
  earlyCaptured: number;
} {
  let total = 0;
  let wins = 0;
  let moveSum = 0;
  let chopTotal = 0;
  let chopWins = 0;
  let trendTotal = 0;
  let trendWins = 0;
  let earlyCaptured = 0;
  let lastBuy = -999;
  let lastSell = -999;

  for (const ev of events) {
    if (ev.index < 55 || ev.index >= candles.length - 6) continue;
    if (ev.direction === 'AL') {
      if (ev.index - lastBuy < cooldownBars) continue;
      lastBuy = ev.index;
    } else {
      if (ev.index - lastSell < cooldownBars) continue;
      lastSell = ev.index;
    }

    const res = evaluateForwardDirectional(
      candles,
      atr,
      ev.index,
      ev.direction,
      horizon,
      targetAtr,
      stopAtr
    );
    total++;
    if (res.won) wins++;
    if (res.capturedEarlyMove) earlyCaptured++;
    moveSum += res.mfeAtr;

    const isChop = (chop[ev.index] ?? 50) >= 54;
    if (isChop) {
      chopTotal++;
      if (res.won) chopWins++;
    } else {
      trendTotal++;
      if (res.won) trendWins++;
    }
  }

  return {
    total,
    wins,
    winRate: total > 0 ? round1((wins / total) * 100) : 0,
    avgMoveAtr: total > 0 ? round2(moveSum / total) : 0,
    chopTotal,
    chopWins,
    trendTotal,
    trendWins,
    earlyCaptured,
  };
}

function buildEngineRow(
  name: string,
  role: EngineAuditRow['role'],
  stats: ReturnType<typeof evaluateEventSeries>
): EngineAuditRow {
  const summaryTr =
    stats.total === 0
      ? 'Yeterli geçmiş tetik oluşmadı'
      : stats.winRate >= 65
      ? `%${stats.winRate} başarı ile yüksek güvenilirlik (${stats.total} sinyal)`
      : stats.winRate >= 52
      ? `%${stats.winRate} başarı ile dengeli katkı (${stats.total} sinyal)`
      : `%${stats.winRate} başarı ile zayıf kaldı (${stats.total} sinyal)`;
  return {
    name,
    total: stats.total,
    wins: stats.wins,
    winRate: stats.winRate,
    avgMoveAtr: stats.avgMoveAtr,
    role,
    summaryTr,
  };
}

export function runRetrospectiveFullAudit(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  weights: LayerWeights,
  params: IndicatorParams,
  confidenceThreshold: number,
  macroBiasNorm = 0
): RetrospectiveAuditReport {
  const rawClosed = candles.filter((c) => c.isClosed);
  const closed = rawClosed.length > 500 ? rawClosed.slice(-500) : rawClosed;
  const n = closed.length;

  const emptyGroup = (): SignalGroupAuditStats => ({
    total: 0,
    wins: 0,
    winRate: 0,
    avgMoveAtr: 0,
    chopWinRate: 0,
    trendWinRate: 0,
    earlyCaptureRate: 0,
  });

  if (n < 75) {
    return {
      symbol,
      timeframe,
      evaluatedBars: n,
      alSat: {
        totalTrades: 0,
        wins: 0,
        winRate: 0,
        outOfSampleWinRate: 0,
        profitFactor: null,
        expectancyR: 0,
        maxDrawdownPct: 0,
      },
      tepeDip: { ...emptyGroup(), byEngine: [] },
      earlySignals: { ...emptyGroup(), falseInChopCount: 0, byEngine: [] },
      indicators: [],
      formations: {
        totalEvaluated: 0,
        wins: 0,
        overallWinRate: 0,
        avgR: 0,
        byFormation: [],
        activeFormations: [],
      },
      failurePatterns: [],
      diagnosticsTr: ['Tam geriye dönük denetim için en az 75 kapalı mum gereklidir.'],
    };
  }

  const confOut = computeCalibratedConfluence(
    closed,
    weights,
    params,
    confidenceThreshold,
    macroBiasNorm
  );
  const backtest = runWalkForwardBacktest(
    symbol,
    timeframe,
    closed,
    weights,
    params,
    confidenceThreshold,
    macroBiasNorm
  );

  const s = confOut.series;
  const { atr, chop, arr, st, ut, wt, sqz, nw, tdiPro, earlyPulse, bub3, divEngineRes, compositeReversal, qqeMod, stcSummary, smartFlow, obv, obvEma, cmf, cvd, fibHi, fibLo } = (() => {
    // Also prepare local fib window bounds on demand inside loop via s
    return { ...s, fibHi: 0, fibLo: 0 };
  })();
  void fibHi;
  void fibLo;

  // ---------------------------------------------------------------
  // 1. Collect Tepe/Dip Reversal Events across 5 independent engines
  // ---------------------------------------------------------------
  const epDipTopEvents: DirectionalEvent[] = [];
  const compRevEvents: DirectionalEvent[] = [];
  const tdiDipTopEvents: DirectionalEvent[] = [];
  const bub3DipTopEvents: DirectionalEvent[] = [];
  const div5PEvents: DirectionalEvent[] = [];

  for (const ev of divEngineRes.events) {
    if (ev.confirmIndex >= 55 && ev.confirmIndex < n - 6 && (ev.direction === 'AL' || ev.direction === 'SAT')) {
      div5PEvents.push({ index: ev.confirmIndex, direction: ev.direction });
    }
  }

  // ---------------------------------------------------------------
  // 2. Collect Early Signals & Individual Indicator Events
  // ---------------------------------------------------------------
  const epEarlyEvents: DirectionalEvent[] = [];
  const utNwEvents: DirectionalEvent[] = [];
  const sqzEvents: DirectionalEvent[] = [];
  const earlyClusterEvents: DirectionalEvent[] = [];

  const stEvents: DirectionalEvent[] = [];
  const utEvents: DirectionalEvent[] = [];
  const tdiCrossEvents: DirectionalEvent[] = [];
  const wtCrossEvents: DirectionalEvent[] = [];
  const qqeEvents: DirectionalEvent[] = [];
  const stcEvents: DirectionalEvent[] = [];
  const smartFlowEvents: DirectionalEvent[] = [];
  const obvCvdEvents: DirectionalEvent[] = [];
  const nwFibEvents: DirectionalEvent[] = [];

  for (let i = 55; i < n - 6; i++) {
    const epPt = earlyPulse.series[i];
    if (epPt?.signal === 'DİP') {
      epDipTopEvents.push({ index: i, direction: 'AL' });
      epEarlyEvents.push({ index: i, direction: 'AL' });
    } else if (epPt?.signal === 'TEPE') {
      epDipTopEvents.push({ index: i, direction: 'SAT' });
      epEarlyEvents.push({ index: i, direction: 'SAT' });
    } else if (epPt?.signal === 'ÖN AL') {
      epEarlyEvents.push({ index: i, direction: 'AL' });
    } else if (epPt?.signal === 'ÖN SAT') {
      epEarlyEvents.push({ index: i, direction: 'SAT' });
    }

    const compPt = compositeReversal.series[i];
    if (compPt?.signal === 'DİP AL') compRevEvents.push({ index: i, direction: 'AL' });
    else if (compPt?.signal === 'TEPE SAT') compRevEvents.push({ index: i, direction: 'SAT' });

    const tdiPt = tdiPro.series[i];
    const tdiPrev = tdiPro.series[i - 1];
    if (tdiPt && tdiPrev) {
      if (tdiPt.signal === 'DİP' || (tdiPt.rsiPl > tdiPt.tsl && tdiPrev.rsiPl <= tdiPrev.tsl && tdiPrev.rsiPl <= 40)) {
        tdiDipTopEvents.push({ index: i, direction: 'AL' });
      } else if (tdiPt.signal === 'TEPE' || (tdiPt.rsiPl < tdiPt.tsl && tdiPrev.rsiPl >= tdiPrev.tsl && tdiPrev.rsiPl >= 60)) {
        tdiDipTopEvents.push({ index: i, direction: 'SAT' });
      }
      if (tdiPt.rsiPl > tdiPt.tsl && tdiPrev.rsiPl <= tdiPrev.tsl) {
        tdiCrossEvents.push({ index: i, direction: 'AL' });
      } else if (tdiPt.rsiPl < tdiPt.tsl && tdiPrev.rsiPl >= tdiPrev.tsl) {
        tdiCrossEvents.push({ index: i, direction: 'SAT' });
      }
    }

    const b3Pt = bub3.series[i];
    if (b3Pt?.signal === 'DİP') bub3DipTopEvents.push({ index: i, direction: 'AL' });
    else if (b3Pt?.signal === 'TEPE') bub3DipTopEvents.push({ index: i, direction: 'SAT' });

    // UT + Nadaraya
    const close = arr.close[i];
    if (ut.signal[i] === 1 && arr.low[i] <= nw.lower[i] * 1.01) {
      utNwEvents.push({ index: i, direction: 'AL' });
    } else if (ut.signal[i] === -1 && arr.high[i] >= nw.upper[i] * 0.99) {
      utNwEvents.push({ index: i, direction: 'SAT' });
    }

    // Squeeze release
    if (sqz.squeezeOn[i - 1] === 1 && sqz.squeezeOn[i] === 0) {
      if (sqz.momentum[i] > 0) sqzEvents.push({ index: i, direction: 'AL' });
      else if (sqz.momentum[i] < 0) sqzEvents.push({ index: i, direction: 'SAT' });
    }

    // Multi-indicator early reversal cluster (2+ early pillars + flow)
    const bullEarlyVotes =
      (epPt?.signal === 'DİP' || epPt?.signal === 'ÖN AL' ? 1 : 0) +
      (compPt?.signal === 'DİP AL' ? 1 : 0) +
      (b3Pt?.signal === 'DİP' ? 1 : 0) +
      (tdiPt && tdiPrev && tdiPt.rsiPl > tdiPt.tsl && tdiPrev.rsiPl <= tdiPrev.tsl && tdiPrev.rsiPl < 46 ? 1 : 0) +
      (wt.wt1[i] > wt.wt2[i] && wt.wt1[i - 1] <= wt.wt2[i - 1] && wt.wt1[i] < -15 ? 1 : 0);
    const bearEarlyVotes =
      (epPt?.signal === 'TEPE' || epPt?.signal === 'ÖN SAT' ? 1 : 0) +
      (compPt?.signal === 'TEPE SAT' ? 1 : 0) +
      (b3Pt?.signal === 'TEPE' ? 1 : 0) +
      (tdiPt && tdiPrev && tdiPt.rsiPl < tdiPt.tsl && tdiPrev.rsiPl >= tdiPrev.tsl && tdiPrev.rsiPl > 54 ? 1 : 0) +
      (wt.wt1[i] < wt.wt2[i] && wt.wt1[i - 1] >= wt.wt2[i - 1] && wt.wt1[i] > 15 ? 1 : 0);
    if (bullEarlyVotes >= 2 && (obv[i] >= obvEma[i] || (cmf[i] ?? 0) > 0)) {
      earlyClusterEvents.push({ index: i, direction: 'AL' });
    } else if (bearEarlyVotes >= 2 && (obv[i] <= obvEma[i] || (cmf[i] ?? 0) < 0)) {
      earlyClusterEvents.push({ index: i, direction: 'SAT' });
    }

    // Individual Indicator triggers
    if (st.flip[i] === 1) stEvents.push({ index: i, direction: 'AL' });
    else if (st.flip[i] === -1) stEvents.push({ index: i, direction: 'SAT' });

    if (ut.signal[i] === 1) utEvents.push({ index: i, direction: 'AL' });
    else if (ut.signal[i] === -1) utEvents.push({ index: i, direction: 'SAT' });

    if (wt.wt1[i] > wt.wt2[i] && wt.wt1[i - 1] <= wt.wt2[i - 1] && wt.wt1[i] < 10) {
      wtCrossEvents.push({ index: i, direction: 'AL' });
    } else if (wt.wt1[i] < wt.wt2[i] && wt.wt1[i - 1] >= wt.wt2[i - 1] && wt.wt1[i] > -10) {
      wtCrossEvents.push({ index: i, direction: 'SAT' });
    }

    const qqePt = qqeMod.series[i];
    const qqePrev = qqeMod.series[i - 1];
    if (qqePt && qqePrev) {
      if (qqePt.zone === 'BULL_BREAKOUT' && qqePrev.zone !== 'BULL_BREAKOUT') {
        qqeEvents.push({ index: i, direction: 'AL' });
      } else if (qqePt.zone === 'BEAR_BREAKOUT' && qqePrev.zone !== 'BEAR_BREAKOUT') {
        qqeEvents.push({ index: i, direction: 'SAT' });
      }
    }

    const stcPt = stcSummary.series[i];
    if (stcPt?.signal === 'STC AL') stcEvents.push({ index: i, direction: 'AL' });
    else if (stcPt?.signal === 'STC SAT') stcEvents.push({ index: i, direction: 'SAT' });

    const sfPt = smartFlow.series[i];
    const sfPrev = smartFlow.series[i - 1];
    if (sfPt && sfPrev) {
      if (sfPt.flowLine >= 18 && sfPrev.flowLine < 18 && (cmf[i] ?? 0) > 0) {
        smartFlowEvents.push({ index: i, direction: 'AL' });
      } else if (sfPt.flowLine <= -18 && sfPrev.flowLine > -18 && (cmf[i] ?? 0) < 0) {
        smartFlowEvents.push({ index: i, direction: 'SAT' });
      }
    }

    const cvdDelta = cvd[i] - cvd[Math.max(0, i - 4)];
    const prevCvdDelta = cvd[i - 1] - cvd[Math.max(0, i - 5)];
    if (obv[i] > obvEma[i] && cvdDelta > 0 && prevCvdDelta <= 0) {
      obvCvdEvents.push({ index: i, direction: 'AL' });
    } else if (obv[i] < obvEma[i] && cvdDelta < 0 && prevCvdDelta >= 0) {
      obvCvdEvents.push({ index: i, direction: 'SAT' });
    }

    if (arr.low[i] <= nw.lower[i] && close > arr.open[i]) {
      nwFibEvents.push({ index: i, direction: 'AL' });
    } else if (arr.high[i] >= nw.upper[i] && close < arr.open[i]) {
      nwFibEvents.push({ index: i, direction: 'SAT' });
    }
  }

  // Evaluate Tepe/Dip group
  const epDipTopStats = evaluateEventSeries(closed, atr, chop, epDipTopEvents, 14, 1.05, 1.25, 5);
  const compRevStats = evaluateEventSeries(closed, atr, chop, compRevEvents, 14, 1.05, 1.25, 5);
  const tdiDipTopStats = evaluateEventSeries(closed, atr, chop, tdiDipTopEvents, 14, 1.05, 1.25, 5);
  const bub3DipTopStats = evaluateEventSeries(closed, atr, chop, bub3DipTopEvents, 14, 1.05, 1.25, 5);
  const div5PStats = evaluateEventSeries(closed, atr, chop, div5PEvents, 14, 1.05, 1.25, 5);

  const combinedTepeDipEvents = [
    ...epDipTopEvents,
    ...compRevEvents,
    ...tdiDipTopEvents,
    ...bub3DipTopEvents,
    ...div5PEvents,
  ].sort((a, b) => a.index - b.index);
  const tepeDipPooled = evaluateEventSeries(closed, atr, chop, combinedTepeDipEvents, 14, 1.05, 1.25, 4);

  // Evaluate Early Signals group
  const epEarlyStats = evaluateEventSeries(closed, atr, chop, epEarlyEvents, 12, 1.0, 1.2, 5);
  const utNwStats = evaluateEventSeries(closed, atr, chop, utNwEvents, 12, 1.0, 1.2, 5);
  const sqzStats = evaluateEventSeries(closed, atr, chop, sqzEvents, 12, 1.0, 1.2, 5);
  const clusterStats = evaluateEventSeries(closed, atr, chop, earlyClusterEvents, 12, 1.05, 1.2, 5);

  const combinedEarlyEvents = [
    ...epEarlyEvents,
    ...utNwEvents,
    ...sqzEvents,
    ...earlyClusterEvents,
  ].sort((a, b) => a.index - b.index);
  const earlyPooled = evaluateEventSeries(closed, atr, chop, combinedEarlyEvents, 12, 1.0, 1.2, 4);

  // Evaluate Indicator Leaderboard
  const indicatorRows: EngineAuditRow[] = [
    buildEngineRow('Supertrend', 'INDIKATOR', evaluateEventSeries(closed, atr, chop, stEvents, 12, 0.95, 1.2, 5)),
    buildEngineRow('UT Bot', 'INDIKATOR', evaluateEventSeries(closed, atr, chop, utEvents, 12, 0.95, 1.2, 5)),
    buildEngineRow('TDI Pro', 'INDIKATOR', evaluateEventSeries(closed, atr, chop, tdiCrossEvents, 10, 0.9, 1.15, 5)),
    buildEngineRow('WaveTrend', 'INDIKATOR', evaluateEventSeries(closed, atr, chop, wtCrossEvents, 10, 0.9, 1.15, 5)),
    buildEngineRow('QQE Mod', 'INDIKATOR', evaluateEventSeries(closed, atr, chop, qqeEvents, 12, 0.95, 1.2, 5)),
    buildEngineRow('Schaff Trend Cycle', 'INDIKATOR', evaluateEventSeries(closed, atr, chop, stcEvents, 10, 0.9, 1.15, 5)),
    buildEngineRow('TTM Squeeze', 'INDIKATOR', sqzStats),
    buildEngineRow('SmartFlow & CMF', 'INDIKATOR', evaluateEventSeries(closed, atr, chop, smartFlowEvents, 12, 0.95, 1.2, 5)),
    buildEngineRow('OBV + CVD Akışı', 'INDIKATOR', evaluateEventSeries(closed, atr, chop, obvCvdEvents, 10, 0.9, 1.15, 5)),
    buildEngineRow('5P Diverjans', 'INDIKATOR', div5PStats),
    buildEngineRow('Nadaraya Kanal Dönüşü', 'INDIKATOR', evaluateEventSeries(closed, atr, chop, nwFibEvents, 10, 0.9, 1.15, 5)),
  ]
    .filter((r) => r.total > 0)
    .sort((a, b) => {
      const aQualified = a.total >= 3 ? 1 : 0;
      const bQualified = b.total >= 3 ? 1 : 0;
      if (aQualified !== bQualified) return bQualified - aQualified;
      return b.winRate - a.winRate || b.total - a.total;
    });

  // ---------------------------------------------------------------
  // 3. Strictly Causal Historical Chart Formations Audit
  // ---------------------------------------------------------------
  const formationStatsMap = new Map<
    string,
    { id: string; name: string; category: string; total: number; wins: number; rSum: number }
  >();
  const seenFormationKeys = new Map<string, number>();

  const formScanStart = Math.max(60, n - 240);
  const formStep = n > 280 ? 6 : 5;
  for (let cutoff = formScanStart; cutoff < n - 12; cutoff += formStep) {
    const winStart = Math.max(0, cutoff - 179);
    const slice = closed.slice(winStart, cutoff + 1);
    const atrSlice = atr.subarray(winStart, cutoff + 1);
    const found = evaluateClosedBarFormationsSnapshot(slice, timeframe, atrSlice, 180);

    for (const fm of found) {
      if (fm.predictedDirection !== 'YUKARI' && fm.predictedDirection !== 'AŞAĞI') continue;
      const dedupeKey = `${fm.id}|${fm.predictedDirection}`;
      const lastSeenCutoff = seenFormationKeys.get(dedupeKey) ?? -999;
      if (cutoff - lastSeenCutoff < 10) continue;
      seenFormationKeys.set(dedupeKey, cutoff);

      const dir: 'AL' | 'SAT' = fm.predictedDirection === 'YUKARI' ? 'AL' : 'SAT';
      const entryPrice = closed[cutoff].close;
      const atrVal = Math.max(atr[cutoff] || 0, entryPrice * 0.0025, 1e-9);
      const isBuy = dir === 'AL';

      // Use formation target/invalidation if geometrically valid, bounded safely to ATR
      const rawReward = fm.targetPrice
        ? isBuy
          ? fm.targetPrice - entryPrice
          : entryPrice - fm.targetPrice
        : atrVal * 1.4;
      const rawRisk = fm.invalidationPrice
        ? isBuy
          ? entryPrice - fm.invalidationPrice
          : fm.invalidationPrice - entryPrice
        : atrVal * 1.3;
      const targetAtr = Math.max(0.95, Math.min(2.6, rawReward / atrVal));
      const stopAtr = Math.max(1.0, Math.min(2.2, rawRisk / atrVal));

      const evalRes = evaluateForwardDirectional(
        closed,
        atr,
        cutoff,
        dir,
        20,
        targetAtr,
        stopAtr
      );
      const tradeR = evalRes.won ? Number((targetAtr / stopAtr).toFixed(2)) : -1.0;

      const cur = formationStatsMap.get(fm.id) || {
        id: fm.id,
        name: fm.name,
        category: fm.category,
        total: 0,
        wins: 0,
        rSum: 0,
      };
      cur.total++;
      if (evalRes.won) cur.wins++;
      cur.rSum += tradeR;
      formationStatsMap.set(fm.id, cur);
    }
  }

  // Active formations on the latest closed bar
  const latestSliceStart = Math.max(0, n - 180);
  const activeRaw = evaluateClosedBarFormationsSnapshot(
    closed.slice(latestSliceStart),
    timeframe,
    atr.subarray(latestSliceStart),
    180
  );
  const activeFormations: ActiveFormationSnapshot[] = activeRaw.map((fm) => ({
    name: fm.name,
    category: fm.category,
    direction: fm.predictedDirection === 'AŞAĞI' ? 'AŞAĞI' : 'YUKARI',
    stage: fm.stage === 'TAMAMLANDI' ? 'TAMAMLANDI' : 'OLUŞUYOR',
    confidence: fm.confidence,
  }));

  const byFormation: FormationAuditRow[] = Array.from(formationStatsMap.values())
    .map((f) => ({
      id: f.id,
      name: f.name,
      category: f.category,
      total: f.total,
      wins: f.wins,
      winRate: f.total > 0 ? round1((f.wins / f.total) * 100) : 0,
      avgR: f.total > 0 ? round2(f.rSum / f.total) : 0,
    }))
    .sort((a, b) => b.winRate - a.winRate || b.total - a.total)
    .slice(0, 16);

  let formTotal = 0;
  let formWins = 0;
  let formRSum = 0;
  for (const f of formationStatsMap.values()) {
    formTotal += f.total;
    formWins += f.wins;
    formRSum += f.rSum;
  }

  // ---------------------------------------------------------------
  // 4. Failure Pattern Extraction from AL/SAT Trades + Diagnostics
  // ---------------------------------------------------------------
  const timeToIdx = new Map<number, number>();
  for (let k = 0; k < closed.length; k++) {
    timeToIdx.set(closed[k].time, k);
  }
  const failureCounts = new Map<string, number>();
  for (const tr of backtest.trades) {
    if (tr.rMultiple >= 0) continue;
    const barIdx = timeToIdx.get(tr.entryTime) ?? -1;
    if (barIdx < 0) continue;
    const chopVal = chop[barIdx] ?? 50;
    const adxVal = s.adx.adx[barIdx] ?? 20;
    const rvolVal = s.rvol[barIdx] ?? 1;
    const cmfVal = cmf[barIdx] ?? 0;

    if (chopVal >= 53) {
      failureCounts.set('Yatay piyasada (CHOP yüksek) kırılım tuzağı', (failureCounts.get('Yatay piyasada (CHOP yüksek) kırılım tuzağı') || 0) + 1);
    }
    if (rvolVal < 0.9) {
      failureCounts.set('Düşük hacimli sinyal devamında zayıflık', (failureCounts.get('Düşük hacimli sinyal devamında zayıflık') || 0) + 1);
    }
    if (adxVal < 21) {
      failureCounts.set('Trend gücü (ADX) oturmadan erken giriş', (failureCounts.get('Trend gücü (ADX) oturmadan erken giriş') || 0) + 1);
    }
    if ((tr.direction === 'AL' && cmfVal < 0.01) || (tr.direction === 'SAT' && cmfVal > -0.01)) {
      failureCounts.set('Para akışı (CMF) tam desteklemeden giriş', (failureCounts.get('Para akışı (CMF) tam desteklemeden giriş') || 0) + 1);
    }
  }
  const failurePatterns = Array.from(failureCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([label, cnt]) => `${label} (${cnt} kez)`);

  const tepeDipChopLosses = tepeDipPooled.chopTotal - tepeDipPooled.chopWins;
  const earlyFalseInChop = earlyPooled.chopTotal - earlyPooled.chopWins;
  if (earlyFalseInChop >= 2 && earlyPooled.chopTotal > 0 && earlyPooled.chopWins / earlyPooled.chopTotal < 0.5) {
    failurePatterns.push(`Yatay bantta erken sinyal yanılgısı (${earlyFalseInChop} kez)`);
  }

  const diagnosticsTr: string[] = [];
  if (backtest.totalTrades > 0) {
    diagnosticsTr.push(
      `Geçmiş ${n} mumda ana AL/SAT sinyalleri %${backtest.winRate} genel başarı ve %${backtest.outOfSampleWinRate} test (OOS) başarısı üretti.`
    );
  } else {
    diagnosticsTr.push('Mevcut eşik değerinde az sayıda ana AL/SAT işlemi oluştu; yapay zeka filtre dengesini optimize edebilir.');
  }

  if (tepeDipPooled.total > 0) {
    const tdTrendWr = tepeDipPooled.trendTotal > 0 ? round1((tepeDipPooled.trendWins / tepeDipPooled.trendTotal) * 100) : 0;
    const tdChopWr = tepeDipPooled.chopTotal > 0 ? round1((tepeDipPooled.chopWins / tepeDipPooled.chopTotal) * 100) : 0;
    diagnosticsTr.push(
      `Tepe ve Dip dönüş motorları ${tepeDipPooled.total} sinyal üretti (%${tepeDipPooled.winRate} isabet; trend dönüşünde %${tdTrendWr}, yatayda %${tdChopWr}).`
    );
  }

  if (earlyPooled.total > 0) {
    const earlyCapPct = round1((earlyPooled.earlyCaptured / earlyPooled.total) * 100);
    diagnosticsTr.push(
      `Erken sinyaller (${earlyPooled.total} adet) %${earlyPooled.winRate} başarı sağladı ve güçlü hareketlerin %${earlyCapPct}'ini erken yakaladı.`
    );
  }

  if (indicatorRows.length > 0) {
    const bestInd = indicatorRows[0];
    diagnosticsTr.push(
      `En yüksek isabetli gösterge: ${bestInd.name} (%${bestInd.winRate} başarı · ${bestInd.total} örnek).`
    );
  }

  if (formTotal > 0) {
    const bestFm = byFormation[0];
    diagnosticsTr.push(
      `Grafik formasyonları geçmişte %${round1((formWins / formTotal) * 100)} başarı verdi (${formTotal} formasyon${bestFm ? `; en iyisi ${bestFm.name} %${bestFm.winRate}` : ''}).`
    );
  }
  if (tepeDipChopLosses > 3) {
    diagnosticsTr.push(`Yatay piyasada ${tepeDipChopLosses} erken tepe/dip denemesi zayıf kaldı; hacim ve akış teyidi öne çıkarılmalı.`);
  }

  return {
    symbol,
    timeframe,
    evaluatedBars: n,
    alSat: {
      totalTrades: backtest.totalTrades,
      wins: backtest.wins,
      winRate: backtest.winRate,
      outOfSampleWinRate: backtest.outOfSampleWinRate,
      profitFactor: backtest.profitFactor,
      expectancyR: backtest.expectancyR,
      maxDrawdownPct: backtest.maxDrawdownPct,
    },
    tepeDip: {
      total: tepeDipPooled.total,
      wins: tepeDipPooled.wins,
      winRate: tepeDipPooled.winRate,
      avgMoveAtr: tepeDipPooled.avgMoveAtr,
      chopWinRate: tepeDipPooled.chopTotal > 0 ? round1((tepeDipPooled.chopWins / tepeDipPooled.chopTotal) * 100) : 0,
      trendWinRate: tepeDipPooled.trendTotal > 0 ? round1((tepeDipPooled.trendWins / tepeDipPooled.trendTotal) * 100) : 0,
      earlyCaptureRate: tepeDipPooled.total > 0 ? round1((tepeDipPooled.earlyCaptured / tepeDipPooled.total) * 100) : 0,
      byEngine: [
        buildEngineRow('Öncü Motor DİP/TEPE', 'TEPE_DIP', epDipTopStats),
        buildEngineRow('Bileşik Tepe/Dip', 'TEPE_DIP', compRevStats),
        buildEngineRow('TDI Pro DİP/TEPE', 'TEPE_DIP', tdiDipTopStats),
        buildEngineRow('BUB3 DİP/TEPE', 'TEPE_DIP', bub3DipTopStats),
        buildEngineRow('5P RSI Diverjans', 'TEPE_DIP', div5PStats),
      ].filter((r) => r.total > 0),
    },
    earlySignals: {
      total: earlyPooled.total,
      wins: earlyPooled.wins,
      winRate: earlyPooled.winRate,
      avgMoveAtr: earlyPooled.avgMoveAtr,
      chopWinRate: earlyPooled.chopTotal > 0 ? round1((earlyPooled.chopWins / earlyPooled.chopTotal) * 100) : 0,
      trendWinRate: earlyPooled.trendTotal > 0 ? round1((earlyPooled.trendWins / earlyPooled.trendTotal) * 100) : 0,
      earlyCaptureRate: earlyPooled.total > 0 ? round1((earlyPooled.earlyCaptured / earlyPooled.total) * 100) : 0,
      falseInChopCount: earlyFalseInChop,
      byEngine: [
        buildEngineRow('Çoklu Erken Küme', 'ERKEN', clusterStats),
        buildEngineRow('Öncü Motor (ÖN AL/SAT)', 'ERKEN', epEarlyStats),
        buildEngineRow('UT + Nadaraya Dönüş', 'ERKEN', utNwStats),
        buildEngineRow('TTM Squeeze Patlama', 'ERKEN', sqzStats),
      ].filter((r) => r.total > 0),
    },
    indicators: indicatorRows.slice(0, 16),
    formations: {
      totalEvaluated: formTotal,
      wins: formWins,
      overallWinRate: formTotal > 0 ? round1((formWins / formTotal) * 100) : 0,
      avgR: formTotal > 0 ? round2(formRSum / formTotal) : 0,
      byFormation,
      activeFormations: activeFormations.slice(0, 8),
    },
    failurePatterns: failurePatterns.slice(0, 8),
    diagnosticsTr: diagnosticsTr.slice(0, 10),
  };
}
