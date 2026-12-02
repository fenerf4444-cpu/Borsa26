import { Candle, TrackedSignalRecord } from '../types/nexus';
import { computeBrierScore, computeECE, wilsonInterval } from './stats';

export interface ScoreboardMetrics {
  total: number;
  openCount: number;
  resolvedCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  wilsonLowPct: number;
  wilsonHighPct: number;
  netExpectancyR: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  brierScore: number | null;
  ece: number | null;
  consecutiveLosses: number;
  driftAlert: boolean;
  driftReason: string | null;
  shadowModeActive: boolean;
  statusText: string;
}

export interface DecisionJournalEntry {
  id: string;
  snapshotId: string;
  configHash: string;
  invariantCoreHash: string;
  symbol: string;
  timeframe: string;
  barCloseAt: number;
  action: 'AL' | 'SAT' | 'BEKLE';
  commanderClass: string;
  setupFamily: string;
  regimeCode: string;
  recordedAt: number;
  outcomeStatus?: TrackedSignalRecord['status'];
  outcomeR?: number;
  kind?: 'SIGNAL' | 'MANUAL_TAKEN' | 'MANUAL_SKIPPED' | 'MANUAL_CLOSED' | 'MANUAL_PAUSED' | 'VETOED';
  venue?: string;
  waitReasons?: string[];
  vetoCodes?: string[];
  entryPrice?: number | null;
  exitPrice?: number | null;
  pnlR?: number | null;
  note?: string;
}

const JOURNAL_STORAGE_KEY = 'nexus_qe_decision_journal_v3';

export function loadDecisionJournal(): DecisionJournalEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(JOURNAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DecisionJournalEntry[]) : [];
  } catch {
    return [];
  }
}

export function appendDecisionJournal(entry: DecisionJournalEntry): DecisionJournalEntry[] {
  const existing = loadDecisionJournal();
  if (existing.some((e) => e.id === entry.id)) {
    return existing;
  }
  const next = [entry, ...existing].slice(0, 250);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  }
  return next;
}

/**
 * Immutable outcome resolution:
 * - Never edits signal entry/SL/TP/time; only populates outcome (`status`, `resultR`, `resolvedAt`).
 * - Strictly conservative same-candle barrier order: Stop-Loss checked BEFORE Take-Profit.
 */
export function resolveSignalOutcomeConservative(
  record: TrackedSignalRecord,
  candles: Candle[],
  costR = 0.06
): TrackedSignalRecord {
  if (record.status === 'TP2 VURDU' || record.status === 'SL VURDU') {
    return record; // Immutable terminal outcome
  }

  const futureClosed = candles
    .filter((c) => c.isClosed && c.time > record.time)
    .sort((a, b) => a.time - b.time);

  if (futureClosed.length === 0) return record;

  let status: TrackedSignalRecord['status'] = record.status;
  let resultR = record.resultR;
  let resolvedAt = record.resolvedAt;
  let tp1Hit = status === 'TP1 VURDU';

  for (const bar of futureClosed) {
    if (record.direction === 'AL') {
      // Conservative: Stop first on same candle
      if (bar.low <= record.stopLoss && !tp1Hit) {
        status = 'SL VURDU';
        resultR = Number((-1 - costR).toFixed(2));
        resolvedAt = bar.time * 1000;
        break;
      }
      if (!tp1Hit && bar.high >= record.tp1) {
        tp1Hit = true;
        status = 'TP1 VURDU';
        resultR = Number((1.5 - costR).toFixed(2));
      }
      if (bar.high >= record.tp2) {
        status = 'TP2 VURDU';
        resultR = Number((2.5 - costR).toFixed(2));
        resolvedAt = bar.time * 1000;
        break;
      }
      if (tp1Hit && bar.low <= record.entryPrice) {
        resolvedAt = resolvedAt ?? bar.time * 1000;
        break;
      }
    } else {
      if (bar.high >= record.stopLoss && !tp1Hit) {
        status = 'SL VURDU';
        resultR = Number((-1 - costR).toFixed(2));
        resolvedAt = bar.time * 1000;
        break;
      }
      if (!tp1Hit && bar.low <= record.tp1) {
        tp1Hit = true;
        status = 'TP1 VURDU';
        resultR = Number((1.5 - costR).toFixed(2));
      }
      if (bar.low <= record.tp2) {
        status = 'TP2 VURDU';
        resultR = Number((2.5 - costR).toFixed(2));
        resolvedAt = bar.time * 1000;
        break;
      }
      if (tp1Hit && bar.high >= record.entryPrice) {
        resolvedAt = resolvedAt ?? bar.time * 1000;
        break;
      }
    }
  }

  return {
    ...record,
    status,
    resultR,
    resolvedAt,
  };
}

/**
 * Prevents editing historical entry/stop/tp/direction on an existing ledger record;
 * only outcome fields may be updated.
 */
export function attemptImmutableSignalUpdate(
  existing: TrackedSignalRecord,
  candidate: TrackedSignalRecord
): { ok: boolean; record: TrackedSignalRecord; reason?: string } {
  const immutableChanged =
    existing.entryPrice !== candidate.entryPrice ||
    existing.stopLoss !== candidate.stopLoss ||
    existing.tp1 !== candidate.tp1 ||
    existing.tp2 !== candidate.tp2 ||
    existing.direction !== candidate.direction ||
    existing.time !== candidate.time ||
    existing.symbol !== candidate.symbol;

  if (immutableChanged) {
    return {
      ok: false,
      record: existing,
      reason: 'Geçmiş sinyal alanları değiştirilemez; yalnızca outcome güncellenebilir.',
    };
  }

  return {
    ok: true,
    record: {
      ...existing,
      status: candidate.status,
      resultR: candidate.resultR,
      resolvedAt: candidate.resolvedAt,
      audit: candidate.audit ?? existing.audit,
    },
  };
}

export function computeScoreboardMetrics(ledger: TrackedSignalRecord[]): ScoreboardMetrics {
  const sortedDesc = [...ledger].sort((a, b) => b.time - a.time);
  const openCount = sortedDesc.filter((r) => r.status === 'AÇIK').length;
  const resolved = sortedDesc.filter((r) => r.status !== 'AÇIK');
  const resolvedCount = resolved.length;

  let wins = 0;
  let losses = 0;
  let grossProfitR = 0;
  let grossLossR = 0;
  let netSumR = 0;

  // Consecutive losses from newest resolved backward
  let consecutiveLosses = 0;
  for (const r of resolved) {
    if (r.status === 'SL VURDU' || r.resultR < 0) consecutiveLosses++;
    else break;
  }

  // Chronological equity curve for drawdown & Brier/ECE
  const chrono = [...resolved].reverse();
  let cumR = 0;
  let peakR = 0;
  let maxDd = 0;
  const preds: number[] = [];
  const outcomes: (0 | 1)[] = [];

  for (const r of chrono) {
    const isWin = r.status === 'TP1 VURDU' || r.status === 'TP2 VURDU' || r.resultR > 0;
    if (isWin) {
      wins++;
      grossProfitR += Math.max(0, r.resultR);
    } else {
      losses++;
      grossLossR += Math.abs(Math.min(0, r.resultR));
    }
    netSumR += r.resultR;
    cumR += r.resultR;
    if (cumR > peakR) peakR = cumR;
    const dd = peakR - cumR;
    if (dd > maxDd) maxDd = dd;

    const p = Math.max(0.05, Math.min(0.95, (Number(r.confidence) || 50) / 100));
    preds.push(p);
    outcomes.push(isWin ? 1 : 0);
  }

  const w = wilsonInterval(wins, resolvedCount);
  const winRatePct = resolvedCount > 0 ? Number(((wins / resolvedCount) * 100).toFixed(1)) : 0;
  const netExpectancyR = resolvedCount > 0 ? Number((netSumR / resolvedCount).toFixed(2)) : 0;
  const profitFactor =
    grossLossR > 0 ? Number((grossProfitR / grossLossR).toFixed(2)) : null;

  const brierScore = resolvedCount >= 5 ? computeBrierScore(preds, outcomes) : null;
  const ece = resolvedCount >= 8 ? computeECE(preds, outcomes, 5).ece : null;

  // Drift alarm if sufficient live sample shows negative expectancy, high ECE, or severe drawdown/streak
  let driftAlert = false;
  let driftReason: string | null = null;
  if (resolvedCount >= 12 && netExpectancyR <= 0) {
    driftAlert = true;
    driftReason = `Canlı net beklenti negatif (${netExpectancyR}R)`;
  } else if (ece !== null && resolvedCount >= 15 && ece > 0.14) {
    driftAlert = true;
    driftReason = `Canlı kalibrasyon sapması (ECE ${ece.toFixed(2)} > 0.14)`;
  } else if (maxDd >= 6.0) {
    driftAlert = true;
    driftReason = `Canlı drawdown limiti aşıldı (-${maxDd.toFixed(1)}R)`;
  }

  const shadowModeActive = resolvedCount < 30;
  const statusText =
    resolvedCount < 10
      ? `Yeterli canlı kayıt yok (${resolvedCount}/30 · Shadow İzleme)`
      : `Son ${resolvedCount} işlem: %${winRatePct} WR (Wilson alt %${Math.round(
          w.low * 100
        )}), ${netExpectancyR >= 0 ? '+' : ''}${netExpectancyR}R`;

  return {
    total: ledger.length,
    openCount,
    resolvedCount,
    wins,
    losses,
    winRatePct,
    wilsonLowPct: Math.round(w.low * 100),
    wilsonHighPct: Math.round(w.high * 100),
    netExpectancyR,
    profitFactor,
    maxDrawdownR: Number(maxDd.toFixed(2)),
    brierScore,
    ece,
    consecutiveLosses,
    driftAlert,
    driftReason,
    shadowModeActive,
    statusText,
  };
}
