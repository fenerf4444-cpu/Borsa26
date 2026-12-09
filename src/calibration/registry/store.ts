import { SnapshotRecord, TradeRecord, TrialRecord } from '../types';
import { fnv1aHash } from '../stats/coreStats';

const KEY_LEDGER = 'nexus_qe_cal_ledger_v2';
const KEY_TRIALS = 'nexus_qe_cal_trials_v2';
const KEY_SNAPSHOTS = 'nexus_qe_cal_snapshots_v2';
const KEY_HOLDOUT = 'nexus_qe_cal_holdout_v2';

export interface SealedHoldoutRecord {
  id: string;
  ts: number;
  dataHash: string;
  paramHash: string;
  codeVersion: string;
  oosExpectancyR: number;
  oosWinRatePct: number;
  nTrades: number;
  burned: boolean;
}

function safeReadArray<T>(key: string, memoryFallback: T[]): T[] {
  if (typeof localStorage === 'undefined') return memoryFallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function safeWriteArray<T>(key: string, items: T[], memoryTarget: T[]): void {
  memoryTarget.length = 0;
  memoryTarget.push(...items);
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // ignore storage limits
  }
}

const memLedger: Array<TradeRecord & { prevHash?: string; entryHash?: string }> = [];
const memTrials: TrialRecord[] = [];
const memSnapshots: SnapshotRecord[] = [];
const memHoldouts: SealedHoldoutRecord[] = [];

export const ResearchStore = {
  /**
   * Append-only hash-chained ledger record so historical records cannot be silently rewritten.
   */
  appendTradeLedger(record: TradeRecord): TradeRecord & { prevHash: string; entryHash: string } {
    const cur = safeReadArray<TradeRecord & { prevHash?: string; entryHash?: string }>(
      KEY_LEDGER,
      memLedger
    );
    const prevHash = cur.length > 0 ? cur[cur.length - 1].entryHash || 'genesis' : 'genesis';
    const entryHash = fnv1aHash(
      `${prevHash}|${record.id}|${record.token}|${record.tf}|${record.signalBarCloseTs}|${record.outcome}|${record.rNet ?? 0}`
    );
    const chained = { ...record, prevHash, entryHash };
    const next = [...cur.slice(-1499), chained];
    safeWriteArray(KEY_LEDGER, next, memLedger);
    return chained;
  },

  getTradeLedger(): Array<TradeRecord & { prevHash?: string; entryHash?: string }> {
    return safeReadArray(KEY_LEDGER, memLedger);
  },

  verifyLedgerChain(): { intact: boolean; brokenIndex: number | null; length: number } {
    const cur = ResearchStore.getTradeLedger();
    for (let i = 0; i < cur.length; i++) {
      const rec = cur[i];
      const expectedPrev = i === 0 ? 'genesis' : cur[i - 1].entryHash || 'genesis';
      const expectedHash = fnv1aHash(
        `${expectedPrev}|${rec.id}|${rec.token}|${rec.tf}|${rec.signalBarCloseTs}|${rec.outcome}|${rec.rNet ?? 0}`
      );
      if (rec.prevHash !== expectedPrev || rec.entryHash !== expectedHash) {
        return { intact: false, brokenIndex: i, length: cur.length };
      }
    }
    return { intact: true, brokenIndex: null, length: cur.length };
  },

  appendTrial(trial: TrialRecord): TrialRecord[] {
    const cur = safeReadArray<TrialRecord>(KEY_TRIALS, memTrials);
    // Avoid exact duplicate stamp within same run
    const exists = cur.some(
      (t) =>
        t.paramHash === trial.paramHash &&
        t.dataHash === trial.dataHash &&
        t.family === trial.family &&
        t.token === trial.token &&
        t.tf === trial.tf
    );
    if (exists) return cur;
    const next = [...cur.slice(-2499), trial];
    safeWriteArray(KEY_TRIALS, next, memTrials);
    return next;
  },

  getTrials(): TrialRecord[] {
    return safeReadArray<TrialRecord>(KEY_TRIALS, memTrials);
  },

  clearTrials(): void {
    safeWriteArray(KEY_TRIALS, [], memTrials);
  },

  appendClassCSnapshot(snap: SnapshotRecord): void {
    const cur = safeReadArray<SnapshotRecord>(KEY_SNAPSHOTS, memSnapshots);
    const next = [...cur.slice(-4999), snap];
    safeWriteArray(KEY_SNAPSHOTS, next, memSnapshots);
  },

  getClassCSnapshots(token?: string, kind?: SnapshotRecord['kind']): SnapshotRecord[] {
    const all = safeReadArray<SnapshotRecord>(KEY_SNAPSHOTS, memSnapshots);
    return all.filter(
      (s) => (!token || s.token === token) && (!kind || s.kind === kind)
    );
  },

  recordSealedHoldoutEvaluation(rec: SealedHoldoutRecord): SealedHoldoutRecord {
    const cur = safeReadArray<SealedHoldoutRecord>(KEY_HOLDOUT, memHoldouts);
    const next = [...cur.slice(-199), rec];
    safeWriteArray(KEY_HOLDOUT, next, memHoldouts);
    return rec;
  },

  getHoldoutHistory(): SealedHoldoutRecord[] {
    return safeReadArray<SealedHoldoutRecord>(KEY_HOLDOUT, memHoldouts);
  },

  hasBurnedHoldout(dataHash: string, paramHash: string): boolean {
    const cur = ResearchStore.getHoldoutHistory();
    return cur.some((h) => h.burned && h.dataHash === dataHash && h.paramHash === paramHash);
  },
};
