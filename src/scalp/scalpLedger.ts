/**
 * Scalp Defteri — tarayıcının gösterdiği her kurulumun ileriye dönük (canlı) kaydı.
 * Kurulum ilk görüldüğü andaki canlı fiyatla açılır; sonraki KAPANMIŞ mumlarla
 * stop-önce kuralı, zaman-stop ve maliyet düşülerek kapatılır. Hiçbir sayı tahmin değildir.
 */

import { Candle, Timeframe } from '../types/nexus';
import { getIntervalSeconds } from '../services/marketData';
import { simulateScalpTrade } from './scalpCompute';
import type { ScalpCostLevel, ScalpSetup } from './scalpPlan';

export interface ScalpLedgerEntry {
  id: string;
  symbol: string;
  tf: Timeframe;
  side: 'AL' | 'SAT';
  seenAt: number;
  entry: number;
  stop: number;
  target: number;
  timeStopBars: number;
  costR: number;
  costLevel: ScalpCostLevel;
  htfAgainst: boolean;
  fresh: boolean;
  status: 'ACIK' | 'KAPANDI' | 'VERI_YOK';
  exitReason?: 'STOP' | 'HEDEF' | 'ZAMAN';
  netR?: number;
  closedAt?: number;
}

const KEY = 'nexus_scalp_ledger_v1';
const MAX_ENTRIES = 600;

export function loadLedger(): ScalpLedgerEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as ScalpLedgerEntry[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLedger(entries: ScalpLedgerEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    // storage full / private mode: the ledger simply is not persisted
  }
}

export function ledgerEntryFromSetup(s: ScalpSetup, nowMs: number): ScalpLedgerEntry {
  return {
    id: s.id,
    symbol: s.symbol,
    tf: s.tf,
    side: s.side,
    seenAt: nowMs,
    entry: s.livePrice,
    stop: s.stop,
    target: s.target,
    timeStopBars: s.timeStopBars,
    costR: s.costR,
    costLevel: s.costLevel,
    htfAgainst: s.htfAgainst,
    fresh: s.status === 'TAZE',
    status: 'ACIK',
  };
}

/**
 * Resolves an open entry with closed candles of its TF. The bar that contains the entry moment is
 * included (its full high/low, stop checked first) — this is deliberately pessimistic.
 */
export function resolveLedgerEntry(e: ScalpLedgerEntry, candles: Candle[] | undefined, nowMs: number): ScalpLedgerEntry {
  if (e.status !== 'ACIK') return e;
  const intervalSec = getIntervalSeconds(e.tf);
  if (!candles || candles.length === 0) {
    // Coin left the universe / no data long after the time-stop ⇒ excluded from stats, not counted as a loss or win
    return nowMs - e.seenAt > (e.timeStopBars + 3) * intervalSec * 1000 * 3 ? { ...e, status: 'VERI_YOK' } : e;
  }
  const entryBarOpen = Math.floor(e.seenAt / 1000 / intervalSec) * intervalSec;
  const startIdx = candles.findIndex((c) => c.time >= entryBarOpen);
  if (startIdx < 0) return e;
  if (candles[startIdx].time !== entryBarOpen && startIdx === 0) {
    // gap in data at the entry bar
    return { ...e, status: 'VERI_YOK' };
  }
  const sim = simulateScalpTrade({
    side: e.side,
    entry: e.entry,
    stop: e.stop,
    target: e.target,
    startIdx,
    timeStopBars: e.timeStopBars,
    open: candles.map((c) => c.open),
    high: candles.map((c) => c.high),
    low: candles.map((c) => c.low),
    close: candles.map((c) => c.close),
  });
  if (!sim) return e;
  return {
    ...e,
    status: 'KAPANDI',
    exitReason: sim.reason,
    netR: Number((sim.grossR - e.costR).toFixed(3)),
    closedAt: (candles[sim.exitIdx].time + intervalSec) * 1000,
  };
}
