import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { OperationType, auth, db, handleFirestoreError } from '../firebase';
import {
  Candle,
  SignalAssessment,
  SignalAuditInfo,
  SignalLockRecord,
  Timeframe,
  TrackedSignalRecord,
} from '../types/nexus';
import {
  computeSafeStopDistance,
  sanitizeStoredRMagnitude,
} from '../calibration/labeling/rUnits';
import {
  empiricalBayesShrink,
  wilsonInterval,
} from '../calibration/stats/coreStats';
import { loadSignalLocks, saveSignalLocks } from '../utils/storage';

const SIGNAL_LOCK_ALLOWED_KEYS = new Set([
  'uid',
  'symbol',
  'timeframe',
  'lockedBarTime',
  'configHash',
  'finalClass',
  'action',
  'confidence',
  'unifiedScore',
  'entryPrice',
  'stopLoss',
  'tp1',
  'tp2',
  'riskReward',
  'reasons',
  'createdAt',
  'updatedAt',
]);

function sanitizeId(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

function finiteNumber(val: unknown, fallback: number, min: number, max?: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clampedMin = Math.max(min, n);
  return max !== undefined ? Math.min(max, clampedMin) : clampedMin;
}

function sanitizeStringList(items: unknown, maxItems: number, maxLen = 200): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .slice(0, maxItems)
    .map((s) => s.slice(0, maxLen));
}

function isValidExistingLockSchema(
  cur: Record<string, unknown>,
  uid: string,
  symbol: string,
  timeframe: Timeframe
): boolean {
  if (cur.uid !== uid || cur.symbol !== symbol || cur.timeframe !== timeframe) return false;
  if (!cur.createdAt || typeof cur.createdAt !== 'object') return false;
  return Object.keys(cur).every((k) => SIGNAL_LOCK_ALLOWED_KEYS.has(k));
}

export function tfToSeconds(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '4h':
      return 14400;
    case '1d':
      return 86400;
    case '1w':
      return 604800;
  }
}

export interface LockSyncResult {
  lock: SignalLockRecord;
  source: 'remote-immutable' | 'remote-newer' | 'local-written' | 'local-only';
}

export interface SignalEvidencePerfStat {
  factor: string;
  total: number;
  correct: number;
  wrong: number;
  accuracyPct: number;
  shrunkAccuracyPct?: number;
  insufficientSample?: boolean;
  avgR: number;
}

export interface LedgerAuditSummary {
  total: number;
  openCount: number;
  resolvedCount: number;
  correctCount: number;
  partialCount: number;
  wrongCount: number;
  corruptCount?: number;
  accuracyPct: number;
  wilsonLowPct?: number;
  wilsonHighPct?: number;
  worstCaseOpenR?: number;
  netR: number;
  avgMfeR: number;
  avgMaeR: number;
  topFailureReasons: { tag: string; count: number }[];
  evidencePerformance: SignalEvidencePerfStat[];
}

function hydrateLockFromFirestoreData(d: Record<string, unknown>): SignalLockRecord {
  const action: 'AL' | 'SAT' | 'BEKLE' =
    d.action === 'AL' ? 'AL' : d.action === 'SAT' ? 'SAT' : 'BEKLE';
  const entry = Number(d.entryPrice || 0);
  const sl = Number(d.stopLoss || 0);
  const tp1 = Number(d.tp1 || 0);
  const tp2 = Number(d.tp2 || 0);
  const rr = Number(d.riskReward || 0);
  const symbol = String(d.symbol || 'BTCUSDT');
  const timeframe = (d.timeframe as Timeframe) || '1h';
  const confidence = Number(d.confidence || 0);

  return {
    key: `${symbol}_${timeframe}`,
    symbol,
    timeframe,
    lockedBarTime: Number(d.lockedBarTime || 0),
    configHash: String(d.configHash || ''),
    finalClass: d.finalClass as SignalLockRecord['finalClass'],
    action,
    confidence,
    unifiedScore: Number(d.unifiedScore || 50),
    entryPrice: entry,
    stopLoss: sl,
    tp1,
    tp2,
    riskReward: rr,
    reasons: Array.isArray(d.reasons) ? (d.reasons as string[]) : [],
    tradePlan: {
      direction: action === 'AL' ? 'LONG' : action === 'SAT' ? 'SHORT' : 'BEKLE',
      entry,
      retestZoneLow: entry,
      retestZoneHigh: entry,
      stopLoss: sl,
      tp1,
      tp2,
      tp3: tp2,
      riskReward: rr,
      estimatedDuration: '—',
      invalidation: 'Kapanış bazlı kilitli plan (Firestore Immutable)',
      positionSizeUsdt: 0,
      positionQty: 0,
      riskAmountUsdt: 0,
    },
    simpleVerdict: {
      action,
      badgeText: action === 'BEKLE' ? 'BEKLE' : `${action} %${confidence}`,
      headline: `${symbol} · ${action === 'BEKLE' ? 'BEKLE' : `${action} %${confidence}`}`,
      summary: '',
      confidenceLabel: `Güven %${confidence}`,
      pillars: { trend: '—', whale: '—', orderBook: '—' },
      safetyNote: '',
    },
    updatedAt: Date.now(),
  };
}

function hydrateSignalFromFirestoreData(
  docId: string,
  d: Record<string, unknown>
): TrackedSignalRecord {
  const safeMfe = sanitizeStoredRMagnitude(Number(d.mfeR ?? 0), 25).value;
  const safeMae = sanitizeStoredRMagnitude(Number(d.maeR ?? 0), 25).value;
  const rawResultR = Number(d.resultR || 0);
  const safeResultR =
    Math.sign(rawResultR) * sanitizeStoredRMagnitude(rawResultR, 25).value;

  const audit: SignalAuditInfo | undefined =
    typeof d.auditVerdict === 'string'
      ? {
          verdict: d.auditVerdict as SignalAuditInfo['verdict'],
          mfeR: safeMfe,
          maeR: safeMae,
          barsToResolve: Number(d.barsToResolve ?? 0),
          highestPrice: Number(d.entryPrice ?? 0),
          lowestPrice: Number(d.entryPrice ?? 0),
          rootCauseTag: String(d.rootCauseTag || ''),
          lessonNote: String(d.lessonNote || ''),
          evaluatedAt: Number(d.evaluatedAt ?? Date.now()),
        }
      : undefined;

  const evidenceSnapshot =
    typeof d.dominantDirection === 'string' ||
    Array.isArray(d.confirmingReasons) ||
    Array.isArray(d.conflictingReasons)
      ? {
          dominantDirection: String(d.dominantDirection || 'KARARSIZ (BEKLE)'),
          netEdge: Number(d.netEdge ?? 0),
          confirmingReasons: Array.isArray(d.confirmingReasons)
            ? (d.confirmingReasons as string[])
            : [],
          conflictingReasons: Array.isArray(d.conflictingReasons)
            ? (d.conflictingReasons as string[])
            : [],
          regime: 'TREND' as const,
        }
      : undefined;

  return {
    id: String(d.id || docId),
    symbol: String(d.symbol),
    timeframe: d.timeframe as Timeframe,
    time: Number(d.time),
    direction: d.direction === 'SAT' ? 'SAT' : 'AL',
    signalClass: d.signalClass as TrackedSignalRecord['signalClass'],
    entryPrice: Number(d.entryPrice),
    stopLoss: Number(d.stopLoss),
    tp1: Number(d.tp1),
    tp2: Number(d.tp2),
    confidence: Number(d.confidence),
    reasons: Array.isArray(d.reasons) ? (d.reasons as string[]) : [],
    status: d.status as TrackedSignalRecord['status'],
    resultR: Number.isFinite(safeResultR) ? safeResultR : 0,
    resolvedAt: typeof d.resolvedAt === 'number' ? d.resolvedAt : undefined,
    audit,
    evidenceSnapshot,
  };
}

/**
 * SignalManager:
 * 1. Enforces strict Read-Before-Write Firestore transactions on closed-bar signal locks
 *    so once a signal is locked to a closed candle, reloads and concurrent devices never alter it.
 * 2. Persists active signals with confirming/conflicting evidence snapshots & terminal state locks.
 * 3. Audits historical signals against real OHLC candles to classify DOĞRU / KISMİ DOĞRU / HATALI
 *    and compute MFE/MAE + root-cause diagnostics to feed the calibration loop.
 */
export class SignalManager {
  private inFlightLocks = new Map<string, Promise<LockSyncResult>>();

  buildCandidateLock(
    rawAssessment: SignalAssessment,
    lockedBarTime: number,
    configHash: string,
    confidenceThreshold: number,
    previousLock?: SignalLockRecord | null
  ): SignalLockRecord {
    const activeLockKey = `${rawAssessment.symbol}_${rawAssessment.timeframe}`;
    let finalClass = rawAssessment.finalClass;
    let action: 'AL' | 'SAT' | 'BEKLE' = rawAssessment.simpleVerdict.action;
    let confidence = rawAssessment.confidence;
    const unifiedScore = rawAssessment.unifiedScore;
    let tradePlan = rawAssessment.tradePlan;
    let reasons = rawAssessment.reasons;

    // 3-bar anti-flip hysteresis against the previously locked closed bar
    if (
      previousLock &&
      previousLock.configHash === configHash &&
      lockedBarTime > previousLock.lockedBarTime &&
      previousLock.action !== 'BEKLE'
    ) {
      const barsElapsed = Math.max(
        1,
        Math.round((lockedBarTime - previousLock.lockedBarTime) / tfToSeconds(rawAssessment.timeframe))
      );
      const hasHardVeto =
        rawAssessment.regime === 'CHOP' ||
        rawAssessment.gates.some((g) => g.veto) ||
        rawAssessment.commanderV3?.invariantPassed === false;
      const stopBreached =
        previousLock.stopLoss > 0 &&
        ((previousLock.action === 'AL' && rawAssessment.price <= previousLock.stopLoss) ||
          (previousLock.action === 'SAT' && rawAssessment.price >= previousLock.stopLoss));

      // 1) Prevent premature AL <-> SAT reversal within 3 closed bars unless confidence clears high bar
      if (action !== 'BEKLE' && action !== previousLock.action) {
        const flipThreshold = Math.min(94, confidenceThreshold + 10);
        if (barsElapsed <= 3 && confidence < flipThreshold) {
          action = 'BEKLE';
          finalClass = 'NÖTR';
          tradePlan = { ...rawAssessment.tradePlan, direction: 'BEKLE' };
          reasons = [
            `Tutarlılık koruması: ${previousLock.action} sonrası erken ters yön filtrelendi`,
            ...rawAssessment.reasons.slice(0, 4),
          ];
        }
      } else if (
        // 2) Hold settled AL/SAT during minor pullback pauses if SL intact & directional edge still supports
        action === 'BEKLE' &&
        !hasHardVeto &&
        !stopBreached &&
        barsElapsed <= 3 &&
        ((previousLock.action === 'AL' && unifiedScore >= 53) ||
          (previousLock.action === 'SAT' && unifiedScore <= 47))
      ) {
        action = previousLock.action;
        finalClass = previousLock.finalClass;
        confidence = Math.max(confidence, Math.min(82, previousLock.confidence - 4));
        tradePlan = previousLock.tradePlan;
        reasons = [
          `Karar istikrarı (${previousLock.action} korunuyor — stop ihlali yok)`,
          ...rawAssessment.reasons.slice(0, 4),
        ];
      }
    }

    return {
      key: activeLockKey,
      symbol: rawAssessment.symbol,
      timeframe: rawAssessment.timeframe,
      lockedBarTime,
      configHash,
      finalClass,
      action,
      confidence,
      unifiedScore,
      entryPrice: tradePlan.entry,
      stopLoss: tradePlan.stopLoss,
      tp1: tradePlan.tp1,
      tp2: tradePlan.tp2,
      riskReward: tradePlan.riskReward,
      reasons: reasons.slice(0, 12),
      tradePlan,
      simpleVerdict: {
        ...rawAssessment.simpleVerdict,
        action,
        badgeText: action === 'BEKLE' ? 'BEKLE' : `${action} %${confidence}`,
        headline: `${rawAssessment.symbol} · ${
          action === 'BEKLE' ? 'BEKLE' : `${action} %${confidence}`
        }`,
        confidenceLabel: `Güven %${confidence}`,
      },
      updatedAt: Date.now(),
    };
  }

  /**
   * Strict Read-Before-Write Firestore Transaction:
   * - Always reads `users/{uid}/signalLocks/{lockKey}` FIRST inside runTransaction.
   * - If the closed bar (lockedBarTime + configHash) is already locked remotely, NEVER overwrites;
   *   returns the immutable remote lock.
   */
  async lockClosedBarSignal(
    user: User | null,
    rawAssessment: SignalAssessment,
    lockedBarTime: number,
    configHash: string,
    confidenceThreshold: number
  ): Promise<LockSyncResult> {
    const lockKey = `${rawAssessment.symbol}_${rawAssessment.timeframe}`;
    const localLocks = loadSignalLocks();
    const localExisting = localLocks[lockKey];

    // Local strict immutability guard
    if (
      localExisting &&
      localExisting.lockedBarTime === lockedBarTime &&
      localExisting.configHash === configHash
    ) {
      if (!user) {
        return { lock: localExisting, source: 'remote-immutable' };
      }
    }

    if (!user || !auth.currentUser || auth.currentUser.uid !== user.uid || lockedBarTime <= 0) {
      const candidate = this.buildCandidateLock(
        rawAssessment,
        lockedBarTime,
        configHash,
        confidenceThreshold,
        localExisting
      );
      localLocks[lockKey] = candidate;
      saveSignalLocks(localLocks);
      return { lock: candidate, source: 'local-only' };
    }

    const dedupKey = `${user.uid}_${lockKey}_${lockedBarTime}_${configHash}`;
    const existingFlight = this.inFlightLocks.get(dedupKey);
    if (existingFlight) return existingFlight;

    const task = this.executeReadBeforeWriteLockTx(
      user,
      rawAssessment,
      lockedBarTime,
      configHash,
      confidenceThreshold,
      localExisting
    ).finally(() => {
      this.inFlightLocks.delete(dedupKey);
    });

    this.inFlightLocks.set(dedupKey, task);
    return task;
  }

  private async executeReadBeforeWriteLockTx(
    user: User,
    rawAssessment: SignalAssessment,
    lockedBarTime: number,
    configHash: string,
    confidenceThreshold: number,
    localExisting?: SignalLockRecord
  ): Promise<LockSyncResult> {
    const lockKey = `${rawAssessment.symbol}_${rawAssessment.timeframe}`;
    const sanitizedKey = sanitizeId(lockKey);
    const path = `users/${user.uid}/signalLocks/${sanitizedKey}`;
    const ref = doc(db, 'users', user.uid, 'signalLocks', sanitizedKey);

    try {
      let recreatePayload: { payload: Record<string, unknown>; candidate: SignalLockRecord } | null = null;

      const result = await runTransaction<LockSyncResult | null>(db, async (tx) => {
        // 1. STRICT READ FIRST
        const snap = await tx.get(ref);
        let remoteLock: SignalLockRecord | null = null;

        if (snap.exists()) {
          const d = snap.data() as Record<string, unknown>;
          remoteLock = hydrateLockFromFirestoreData(d);

          // Closed-bar already locked for exact (lockedBarTime, configHash) -> IMMUTABLE
          if (remoteLock.lockedBarTime === lockedBarTime && remoteLock.configHash === configHash) {
            return { lock: remoteLock, source: 'remote-immutable' };
          }
          // Remote lock is already on a strictly newer closed candle -> NEVER REGRESS
          if (remoteLock.lockedBarTime > lockedBarTime) {
            return { lock: remoteLock, source: 'remote-newer' };
          }
        }

        // 2. COMPUTE WITH HYSTERESIS AGAINST REMOTE/LOCAL PRIOR LOCK
        const priorLock = remoteLock || localExisting || null;
        const candidate = this.buildCandidateLock(
          rawAssessment,
          lockedBarTime,
          configHash,
          confidenceThreshold,
          priorLock
        );

        const rawHash = String(candidate.configHash || '').trim().slice(0, 64);
        const rawClass = String(candidate.finalClass || 'NÖTR').trim().slice(0, 32);
        const payload = {
          uid: user.uid,
          symbol: candidate.symbol.slice(0, 24),
          timeframe: candidate.timeframe,
          lockedBarTime: finiteNumber(candidate.lockedBarTime, 1, 1),
          configHash: rawHash.length >= 1 ? rawHash : 'cfg_default',
          finalClass: rawClass.length >= 2 ? rawClass : 'NÖTR',
          action: candidate.action,
          confidence: finiteNumber(candidate.confidence, 50, 0, 100),
          unifiedScore: finiteNumber(candidate.unifiedScore, 50, 0, 100),
          entryPrice: finiteNumber(candidate.entryPrice, 0, 0),
          stopLoss: finiteNumber(candidate.stopLoss, 0, 0),
          tp1: finiteNumber(candidate.tp1, 0, 0),
          tp2: finiteNumber(candidate.tp2, 0, 0),
          riskReward: finiteNumber(candidate.riskReward, 0, 0, 100),
          reasons: sanitizeStringList(candidate.reasons || [], 12, 200),
        };

        // 3. ATOMIC WRITE
        if (!snap.exists()) {
          tx.set(ref, {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const d = snap.data() as Record<string, unknown>;
          if (!isValidExistingLockSchema(d, user.uid, payload.symbol, payload.timeframe)) {
            recreatePayload = { payload, candidate };
            return null;
          }
          tx.update(ref, {
            lockedBarTime: payload.lockedBarTime,
            configHash: payload.configHash,
            finalClass: payload.finalClass,
            action: payload.action,
            confidence: payload.confidence,
            unifiedScore: payload.unifiedScore,
            entryPrice: payload.entryPrice,
            stopLoss: payload.stopLoss,
            tp1: payload.tp1,
            tp2: payload.tp2,
            riskReward: payload.riskReward,
            reasons: payload.reasons,
            updatedAt: serverTimestamp(),
          });
        }

        return { lock: candidate, source: 'local-written' };
      });

      let finalResult: LockSyncResult;
      if (result === null && recreatePayload) {
        await deleteDoc(ref);
        await setDoc(ref, {
          ...(recreatePayload as { payload: Record<string, unknown>; candidate: SignalLockRecord }).payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        finalResult = {
          lock: (recreatePayload as { payload: Record<string, unknown>; candidate: SignalLockRecord }).candidate,
          source: 'local-written',
        };
      } else if (result) {
        finalResult = result;
      } else {
        throw new Error('Unexpected empty lock transaction result');
      }

      const currentLocks = loadSignalLocks();
      currentLocks[lockKey] = finalResult.lock;
      saveSignalLocks(currentLocks);
      return finalResult;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  /**
   * Strict Read-Before-Write Transaction for active/historical trade signals:
   * - Never downgrades TP1 -> AÇIK or overwrites terminal outcomes (TP2 VURDU / SL VURDU).
   * - Stores post-trade audit verdict + MFE/MAE cleanly.
   */
  async persistSignalReadBeforeWrite(
    user: User,
    signal: TrackedSignalRecord,
    configHash: string
  ): Promise<TrackedSignalRecord> {
    if (!auth.currentUser || auth.currentUser.uid !== user.uid) return signal;
    const entryPrice = finiteNumber(signal.entryPrice, 0, 0);
    const stopLoss = finiteNumber(signal.stopLoss, 0, 0);
    const tp1 = finiteNumber(signal.tp1, 0, 0);
    const tp2 = finiteNumber(signal.tp2, 0, 0);
    const sigTime = finiteNumber(signal.time, 0, 0);
    if (entryPrice <= 0 || stopLoss <= 0 || tp1 <= 0 || tp2 <= 0 || sigTime <= 0) {
      return signal;
    }

    const signalId = sanitizeId(signal.id);
    if (!signalId) return signal;
    const path = `users/${user.uid}/signals/${signalId}`;
    const ref = doc(db, 'users', user.uid, 'signals', signalId);

    try {
      return await runTransaction<TrackedSignalRecord>(db, async (tx) => {
        const snap = await tx.get(ref);

        const auditFields = signal.audit
          ? {
              auditVerdict: signal.audit.verdict,
              mfeR: finiteNumber(signal.audit.mfeR, 0, -10, 100),
              maeR: finiteNumber(signal.audit.maeR, 0, -10, 100),
              barsToResolve: Math.round(finiteNumber(signal.audit.barsToResolve, 0, 0, 100000)),
              rootCauseTag: String(signal.audit.rootCauseTag || '').slice(0, 120),
              lessonNote: String(signal.audit.lessonNote || '').slice(0, 320),
              evaluatedAt: finiteNumber(signal.audit.evaluatedAt, Date.now(), 0),
            }
          : {};

        if (!snap.exists()) {
          if (signal.status !== 'AÇIK') {
            return signal;
          }
          const rawClass = String(signal.signalClass || 'AL').trim().slice(0, 32);
          const createPayload: Record<string, unknown> = {
            uid: user.uid,
            id: signalId,
            symbol: String(signal.symbol || '').slice(0, 24),
            timeframe: signal.timeframe,
            time: sigTime,
            direction: signal.direction === 'SAT' ? 'SAT' : 'AL',
            signalClass: rawClass.length >= 2 ? rawClass : 'AL',
            entryPrice,
            stopLoss,
            tp1,
            tp2,
            confidence: finiteNumber(signal.confidence, 50, 0, 100),
            reasons: sanitizeStringList(signal.reasons || [], 12, 200),
            status: 'AÇIK',
            resultR: 0,
            configHash: String(configHash || 'cfg_default').slice(0, 64),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (signal.evidenceSnapshot) {
            createPayload.dominantDirection = String(
              signal.evidenceSnapshot.dominantDirection || ''
            ).slice(0, 40);
            createPayload.netEdge = finiteNumber(signal.evidenceSnapshot.netEdge, 0, -100, 100);
            createPayload.confirmingReasons = sanitizeStringList(
              signal.evidenceSnapshot.confirmingReasons || [],
              10,
              200
            );
            createPayload.conflictingReasons = sanitizeStringList(
              signal.evidenceSnapshot.conflictingReasons || [],
              10,
              200
            );
          }
          Object.assign(createPayload, auditFields);
          tx.set(ref, createPayload);
          return signal;
        }

        const cur = snap.data() as Record<string, unknown>;
        const remoteHydrated = hydrateSignalFromFirestoreData(snap.id, cur);
        const curStatus = remoteHydrated.status;
        const isTerminal = curStatus === 'TP2 VURDU' || curStatus === 'SL VURDU';

        const needsAuditWrite = Boolean(
          signal.audit &&
            (!cur.auditVerdict ||
              cur.auditVerdict !== signal.audit.verdict ||
              Number(cur.evaluatedAt || 0) < signal.audit.evaluatedAt)
        );

        if (isTerminal) {
          if (needsAuditWrite) {
            tx.update(ref, {
              ...auditFields,
              updatedAt: serverTimestamp(),
            });
            return { ...remoteHydrated, audit: signal.audit };
          }
          return remoteHydrated;
        }

        if (curStatus === 'TP1 VURDU' && signal.status === 'AÇIK') {
          return remoteHydrated;
        }

        if (curStatus !== signal.status) {
          tx.update(ref, {
            status: signal.status,
            resultR: Number(signal.resultR),
            resolvedAt: signal.resolvedAt ?? Date.now(),
            ...auditFields,
            updatedAt: serverTimestamp(),
          });
          return signal;
        }

        if (needsAuditWrite) {
          tx.update(ref, {
            ...auditFields,
            updatedAt: serverTimestamp(),
          });
          return { ...remoteHydrated, audit: signal.audit };
        }

        return remoteHydrated;
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  /**
   * Real-time multi-device Firestore listeners (attached only when authenticated user matches uid)
   */
  subscribeMultiDeviceState(
    uid: string,
    handlers: {
      onLocksUpdate: (remoteLocks: Record<string, SignalLockRecord>) => void;
      onSignalsUpdate: (remoteSignals: TrackedSignalRecord[]) => void;
    }
  ): () => void {
    if (!auth.currentUser || auth.currentUser.uid !== uid) {
      return () => {};
    }

    const locksPath = `users/${uid}/signalLocks`;
    const signalsPath = `users/${uid}/signals`;

    const unsubLocks = onSnapshot(
      query(collection(db, 'users', uid, 'signalLocks'), where('uid', '==', uid)),
      (snapshot) => {
        const nextLocks: Record<string, SignalLockRecord> = {};
        snapshot.forEach((docSnap) => {
          const hydrated = hydrateLockFromFirestoreData(
            docSnap.data() as Record<string, unknown>
          );
          nextLocks[hydrated.key] = hydrated;
        });
        handlers.onLocksUpdate(nextLocks);
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, locksPath);
      }
    );

    const unsubSignals = onSnapshot(
      query(collection(db, 'users', uid, 'signals'), where('uid', '==', uid)),
      (snapshot) => {
        const items: TrackedSignalRecord[] = [];
        snapshot.forEach((docSnap) => {
          items.push(
            hydrateSignalFromFirestoreData(
              docSnap.id,
              docSnap.data() as Record<string, unknown>
            )
          );
        });
        handlers.onSignalsUpdate(items.sort((a, b) => b.time - a.time).slice(0, 300));
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, signalsPath);
      }
    );

    return () => {
      unsubLocks();
      unsubSignals();
    };
  }

  /**
   * Evaluates a saved signal strictly on post-entry candles to determine exact outcome,
   * MFE/MAE (in R multiples), DOĞRU/KISMİ DOĞRU/HATALI classification & diagnostic root cause.
   */
  evaluateSignalAgainstCandles(
    sig: TrackedSignalRecord,
    candles: Candle[],
    currentMarkPrice?: number
  ): { updated: TrackedSignalRecord; changed: boolean } {
    const slRisk = computeSafeStopDistance(sig.entryPrice, sig.stopLoss, undefined).stopDist;
    const futureBars = candles.filter((c) => c.time > sig.time);

    let status = sig.status;
    let resultR = sig.resultR;
    let resolvedAt = sig.resolvedAt;
    let maxFavMove = 0;
    let maxAdvMove = 0;
    let highestPrice = sig.entryPrice;
    let lowestPrice = sig.entryPrice;
    let barsToResolve = 0;

    if (futureBars.length > 0) {
      let tp1Hit = status === 'TP1 VURDU' || status === 'TP2 VURDU';
      const terminalAlready = status === 'TP2 VURDU' || status === 'SL VURDU';

      for (let i = 0; i < futureBars.length; i++) {
        const bar = futureBars[i];
        if (bar.high > highestPrice) highestPrice = bar.high;
        if (bar.low < lowestPrice) lowestPrice = bar.low;

        const fav =
          sig.direction === 'AL' ? bar.high - sig.entryPrice : sig.entryPrice - bar.low;
        const adv =
          sig.direction === 'AL' ? sig.entryPrice - bar.low : bar.high - sig.entryPrice;
        if (fav > maxFavMove) maxFavMove = fav;
        if (adv > maxAdvMove) maxAdvMove = adv;

        if (!terminalAlready && (status === 'AÇIK' || status === 'TP1 VURDU')) {
          const hadTp1BeforeBar = tp1Hit;
          if (sig.direction === 'AL') {
            // Conservative: check stop before target on same candle
            if (bar.low <= sig.stopLoss && !tp1Hit) {
              status = 'SL VURDU';
              resultR = -1;
              resolvedAt = resolvedAt ?? bar.time * 1000;
              barsToResolve = i + 1;
              break;
            }
            if (!tp1Hit && bar.high >= sig.tp1) {
              tp1Hit = true;
              status = 'TP1 VURDU';
              resultR = 1.5;
              barsToResolve = i + 1;
            }
            if (bar.high >= sig.tp2) {
              status = 'TP2 VURDU';
              resultR = 2.5;
              resolvedAt = resolvedAt ?? bar.time * 1000;
              barsToResolve = i + 1;
              break;
            }
            if (hadTp1BeforeBar && bar.low <= sig.entryPrice) {
              // Breakeven lock on bars after TP1 hit
              resolvedAt = resolvedAt ?? bar.time * 1000;
              barsToResolve = barsToResolve || i + 1;
              break;
            }
          } else {
            if (bar.high >= sig.stopLoss && !tp1Hit) {
              status = 'SL VURDU';
              resultR = -1;
              resolvedAt = resolvedAt ?? bar.time * 1000;
              barsToResolve = i + 1;
              break;
            }
            if (!tp1Hit && bar.low <= sig.tp1) {
              tp1Hit = true;
              status = 'TP1 VURDU';
              resultR = 1.5;
              barsToResolve = i + 1;
            }
            if (bar.low <= sig.tp2) {
              status = 'TP2 VURDU';
              resultR = 2.5;
              resolvedAt = resolvedAt ?? bar.time * 1000;
              barsToResolve = i + 1;
              break;
            }
            if (hadTp1BeforeBar && bar.high >= sig.entryPrice) {
              resolvedAt = resolvedAt ?? bar.time * 1000;
              barsToResolve = barsToResolve || i + 1;
              break;
            }
          }
        }
      }
      if (barsToResolve === 0) barsToResolve = futureBars.length;
    } else if (currentMarkPrice && currentMarkPrice > 0) {
      if (currentMarkPrice > highestPrice) highestPrice = currentMarkPrice;
      if (currentMarkPrice < lowestPrice) lowestPrice = currentMarkPrice;
      const move =
        sig.direction === 'AL'
          ? currentMarkPrice - sig.entryPrice
          : sig.entryPrice - currentMarkPrice;
      if (move > 0) maxFavMove = move;
      else maxAdvMove = Math.abs(move);

      if (status === 'AÇIK') {
        if (sig.direction === 'AL') {
          if (currentMarkPrice <= sig.stopLoss) {
            status = 'SL VURDU';
            resultR = -1;
            resolvedAt = Date.now();
          } else if (currentMarkPrice >= sig.tp2) {
            status = 'TP2 VURDU';
            resultR = 2.5;
            resolvedAt = Date.now();
          } else if (currentMarkPrice >= sig.tp1) {
            status = 'TP1 VURDU';
            resultR = 1.5;
          }
        } else {
          if (currentMarkPrice >= sig.stopLoss) {
            status = 'SL VURDU';
            resultR = -1;
            resolvedAt = Date.now();
          } else if (currentMarkPrice <= sig.tp2) {
            status = 'TP2 VURDU';
            resultR = 2.5;
            resolvedAt = Date.now();
          } else if (currentMarkPrice <= sig.tp1) {
            status = 'TP1 VURDU';
            resultR = 1.5;
          }
        }
      }
    }

    const rawMfeR = Math.max(status === 'TP2 VURDU' ? 2.5 : status === 'TP1 VURDU' ? 1.5 : 0, maxFavMove / slRisk);
    const rawMaeR = Math.max(status === 'SL VURDU' ? 1.0 : 0, maxAdvMove / slRisk);
    const mfeR = Number(sanitizeStoredRMagnitude(rawMfeR, 25).value.toFixed(2));
    const maeR = Number(sanitizeStoredRMagnitude(rawMaeR, 25).value.toFixed(2));

    let verdict: SignalAuditInfo['verdict'] = 'BEKLİYOR';
    let rootCauseTag = 'Açık Pozisyon (Henüz Kapanmadı)';
    let lessonNote = 'İşlem kapanana kadar doğruluk metriğine katılmaz; fiyat takip ediliyor.';

    const conflictingCount = sig.evidenceSnapshot?.conflictingReasons?.length ?? 0;

    if (status === 'TP2 VURDU' || status === 'TP1 VURDU') {
      verdict = 'DOĞRU';
      rootCauseTag =
        status === 'TP2 VURDU'
          ? 'Tam Hedef (TP2) · Güçlü Yön Teyidi'
          : 'Kademeli Hedef (TP1) · Başarılı';
      lessonNote = `${sig.direction} yönü ${barsToResolve} mumda +${mfeR}R MFE üreterek planı doğruladı.`;
    } else if (status === 'SL VURDU') {
      if (mfeR >= 0.65) {
        verdict = 'KISMİ DOĞRU';
        rootCauseTag = 'Doğru Yön / Erken Stop veya Geri Çekilme';
        lessonNote = `Fiyat +${mfeR}R kâra geçtikten sonra stop oldu — TP1 kademesi veya ATR stop mesafesi gözden geçirilmeli.`;
      } else {
        verdict = 'HATALI';
        if (conflictingCount >= 2) {
          rootCauseTag = 'Çelişen Kanıtlar İhmal Edildi';
          lessonNote = `${conflictingCount} çelişen katman varken giriş açıldı (MFE yalnızca +${mfeR}R).`;
        } else if (barsToResolve > 0 && barsToResolve <= 3) {
          rootCauseTag = 'Sahte Kırılım / Ani Likidite Tuzağı';
          lessonNote = `${barsToResolve} mum içinde hızlı ters dönüş (MAE -${maeR}R) — mum kapanış & RVOL filtresi artırılmalı.`;
        } else {
          rootCauseTag = 'Trend / Momentum Yön Hatası';
          lessonNote = `Beklenen momentum gelişmedi (+${mfeR}R max); katman eşiği ve HTF uyumu sıkılaştırılmalı.`;
        }
      }
    } else if (futureBars.length >= 6) {
      // Phase 0 D5: Açık sinyaller asla DOĞRU/HATALI olarak accuracyPct hesabına katılmaz
      verdict = 'BEKLİYOR';
      rootCauseTag = 'Açık Pozisyon (Kapanış Bekleniyor)';
      lessonNote = `${futureBars.length} mumdur açık (MFE +${mfeR}R / MAE -${maeR}R); kapanışta değerlendirilir.`;
    }

    const audit: SignalAuditInfo = {
      verdict,
      mfeR,
      maeR,
      barsToResolve,
      highestPrice,
      lowestPrice,
      rootCauseTag,
      lessonNote,
      evaluatedAt: Date.now(),
    };

    const changed =
      status !== sig.status ||
      resultR !== sig.resultR ||
      !sig.audit ||
      sig.audit.verdict !== audit.verdict ||
      Math.abs(sig.audit.mfeR - audit.mfeR) >= 0.05;

    return {
      updated: {
        ...sig,
        status,
        resultR,
        resolvedAt,
        audit,
      },
      changed,
    };
  }

  /**
   * Computes portfolio-level historical accuracy & per-indicator win rates strictly on closed/resolved signals.
   * Implements D3 outlier clamping, D5 open-trade isolation + Wilson 95% CI, and D6 Empirical Bayes shrinkage.
   */
  summarizeLedgerPerformance(ledger: TrackedSignalRecord[]): LedgerAuditSummary {
    let openCount = 0;
    let resolvedCount = 0;
    let correctCount = 0;
    let partialCount = 0;
    let wrongCount = 0;
    let corruptCount = 0;
    let netR = 0;
    let mfeSum = 0;
    let maeSum = 0;
    let mfeCnt = 0;

    const failureMap = new Map<string, number>();
    const factorMap = new Map<
      string,
      { total: number; correct: number; wrong: number; rSum: number }
    >();

    for (const sig of ledger) {
      if (sig.status === 'AÇIK') {
        openCount++;
        // D3: audit metriklerini bozmamak için yalnızca sanitize edilmiş MFE/MAE kaydet, doğruluğa katma
        if (sig.audit) {
          const cMfe = sanitizeStoredRMagnitude(sig.audit.mfeR, 25);
          const cMae = sanitizeStoredRMagnitude(sig.audit.maeR, 25);
          if (cMfe.flagged || cMae.flagged) corruptCount++;
        }
        continue;
      }

      resolvedCount++;
      const cleanResR =
        Math.sign(sig.resultR || 0) * sanitizeStoredRMagnitude(sig.resultR || 0, 25).value;
      netR += cleanResR;

      const isWin = sig.status === 'TP1 VURDU' || sig.status === 'TP2 VURDU';
      const v = sig.audit?.verdict;
      const isPartial = !isWin && v === 'KISMİ DOĞRU';
      const isLoss = !isWin && !isPartial && (sig.status === 'SL VURDU' || v === 'HATALI');

      if (isWin) correctCount++;
      else if (isPartial) partialCount++;
      else if (isLoss) {
        wrongCount++;
        const tag = sig.audit?.rootCauseTag || 'SL Vurdu';
        failureMap.set(tag, (failureMap.get(tag) || 0) + 1);
      }

      if (sig.audit) {
        const cMfe = sanitizeStoredRMagnitude(sig.audit.mfeR, 25);
        const cMae = sanitizeStoredRMagnitude(sig.audit.maeR, 25);
        if (cMfe.flagged || cMae.flagged) corruptCount++;
        mfeSum += cMfe.value;
        maeSum += cMae.value;
        mfeCnt++;
      }

      // Attribute resolved outcome to recorded evidence / reason tags for calibration feedback
      if (isWin || isLoss || isPartial) {
        const tags = Array.from(
          new Set([
            ...(sig.evidenceSnapshot?.confirmingReasons || []),
            ...(sig.reasons || []).slice(0, 4),
          ])
        );
        for (const rawTag of tags) {
          const factor = rawTag.split('(')[0].split('·')[0].trim().slice(0, 42);
          if (!factor) continue;
          const prev = factorMap.get(factor) || { total: 0, correct: 0, wrong: 0, rSum: 0 };
          prev.total++;
          if (isWin) prev.correct++;
          else if (isLoss) prev.wrong++;
          prev.rSum += cleanResR;
          factorMap.set(factor, prev);
        }
      }
    }

    const decided = correctCount + partialCount + wrongCount;
    const winWeighted = correctCount + partialCount * 0.5;
    const accuracyPct =
      decided > 0 ? Number(((winWeighted / decided) * 100).toFixed(1)) : 0;
    const baselineProb = decided > 0 ? winWeighted / decided : 0.5;
    const ci = wilsonInterval(Math.round(winWeighted), decided, 1.96);

    const topFailureReasons = Array.from(failureMap.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const evidencePerformance: SignalEvidencePerfStat[] = Array.from(factorMap.entries())
      .filter(([, s]) => s.total >= 1)
      .map(([factor, s]) => {
        const rawAcc = (s.correct / s.total) * 100;
        const shrunk = empiricalBayesShrink(s.correct, s.total, baselineProb, 20) * 100;
        return {
          factor,
          total: s.total,
          correct: s.correct,
          wrong: s.wrong,
          accuracyPct: Number(rawAcc.toFixed(1)),
          shrunkAccuracyPct: Number(shrunk.toFixed(1)),
          insufficientSample: s.total < 15,
          avgR: Number((s.rSum / s.total).toFixed(2)),
        };
      })
      .sort((a, b) => b.total - a.total || (b.shrunkAccuracyPct ?? b.accuracyPct) - (a.shrunkAccuracyPct ?? a.accuracyPct))
      .slice(0, 12);

    return {
      total: ledger.length,
      openCount,
      resolvedCount,
      correctCount,
      partialCount,
      wrongCount,
      corruptCount,
      accuracyPct,
      wilsonLowPct: decided > 0 ? Number((ci.low * 100).toFixed(1)) : 0,
      wilsonHighPct: decided > 0 ? Number((ci.high * 100).toFixed(1)) : 0,
      worstCaseOpenR: -openCount,
      netR: Number(netR.toFixed(2)),
      avgMfeR: mfeCnt > 0 ? Number((mfeSum / mfeCnt).toFixed(2)) : 0,
      avgMaeR: mfeCnt > 0 ? Number((maeSum / mfeCnt).toFixed(2)) : 0,
      topFailureReasons,
      evidencePerformance,
    };
  }
}

export const signalManager = new SignalManager();
