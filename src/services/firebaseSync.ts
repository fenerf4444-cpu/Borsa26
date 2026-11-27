import { User, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { OperationType, auth, db, googleProvider, handleFirestoreError } from '../firebase';
import {
  AiAnalysisReport,
  AppSettings,
  SignalLockRecord,
  SubPanelType,
  Timeframe,
  TrackedSignalRecord,
} from '../types/nexus';
import { DEFAULT_SETTINGS } from '../utils/storage';

const ALLOWED_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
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

function sanitizeStringList(items: unknown, maxItems: number, maxLen = 220): string[] {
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

function buildWorkspacePayload(user: User, settings: AppSettings, watchlist: string[]) {
  const safeTf = ALLOWED_TIMEFRAMES.includes(settings.activeTimeframe as Timeframe)
    ? (settings.activeTimeframe as Timeframe)
    : '1h';
  const safeSymbol = (settings.activeSymbol || 'BTCUSDT')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 24) || 'BTCUSDT';

  return {
    uid: user.uid,
    email: (user.email || '').slice(0, 160),
    displayName: (user.displayName || user.email?.split('@')[0] || 'Trader').slice(0, 120),
    theme: settings.theme === 'light' ? 'light' : 'dark',
    activeSymbol: safeSymbol,
    activeTimeframe: safeTf,
    subPanel1: String(settings.subPanel1 || DEFAULT_SETTINGS.subPanel1 || 'COMPOSITE_REVERSAL').slice(0, 40),
    subPanel2: settings.subPanel2 ? String(settings.subPanel2).slice(0, 40) : '',
    confidenceThreshold: Math.max(40, Math.min(98, Number(settings.confidenceThreshold) || 72)),
    aggressiveness:
      settings.aggressiveness === 'CONSERVATIVE' ||
      settings.aggressiveness === 'AGGRESSIVE' ||
      settings.aggressiveness === 'BALANCED'
        ? settings.aggressiveness
        : 'BALANCED',
    accountBalanceUsdt: Math.max(10, Math.min(1_000_000_000, Number(settings.accountBalanceUsdt) || 1000)),
    riskPerTradePct: Math.max(0.05, Math.min(25, Number(settings.riskPerTradePct) || 0.75)),
    scanIntervalMin: Math.max(1, Math.min(1440, Number(settings.scanIntervalMin) || 5)),
    mobileBottomNav: Boolean(settings.mobileBottomNav),
    notificationsEnabled: Boolean(settings.notificationsEnabled),
    proxyUrl: String(settings.proxyUrl || '').slice(0, 256),
    watchlist: sanitizeStringList(watchlist, 100, 24),
    overlays: { ...DEFAULT_SETTINGS.overlays, ...settings.overlays },
    weights: { ...DEFAULT_SETTINGS.weights, ...settings.weights },
    indicatorParams: { ...DEFAULT_SETTINGS.indicatorParams, ...settings.indicatorParams },
  };
}

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function subscribeAuthState(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function ensureUserWorkspace(
  user: User,
  settings: AppSettings,
  watchlist: string[]
): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...buildWorkspacePayload(user, settings, watchlist),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export interface RemoteWorkspaceSnapshot {
  settingsPatch: Partial<AppSettings>;
  watchlist: string[];
}

export async function fetchUserWorkspace(uid: string): Promise<RemoteWorkspaceSnapshot | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    const sub2Raw = typeof data.subPanel2 === 'string' && data.subPanel2.length > 0 ? data.subPanel2 : null;
    return {
      settingsPatch: {
        theme: data.theme === 'light' ? 'light' : 'dark',
        activeSymbol: typeof data.activeSymbol === 'string' ? data.activeSymbol : undefined,
        activeTimeframe: ALLOWED_TIMEFRAMES.includes(data.activeTimeframe) ? data.activeTimeframe : undefined,
        subPanel1: (data.subPanel1 as SubPanelType) || undefined,
        subPanel2: sub2Raw as SubPanelType | null,
        confidenceThreshold:
          typeof data.confidenceThreshold === 'number' ? data.confidenceThreshold : undefined,
        aggressiveness: data.aggressiveness,
        accountBalanceUsdt:
          typeof data.accountBalanceUsdt === 'number' ? data.accountBalanceUsdt : undefined,
        riskPerTradePct: typeof data.riskPerTradePct === 'number' ? data.riskPerTradePct : undefined,
        scanIntervalMin: typeof data.scanIntervalMin === 'number' ? data.scanIntervalMin : undefined,
        mobileBottomNav: typeof data.mobileBottomNav === 'boolean' ? data.mobileBottomNav : undefined,
        notificationsEnabled:
          typeof data.notificationsEnabled === 'boolean' ? data.notificationsEnabled : undefined,
        proxyUrl: typeof data.proxyUrl === 'string' ? data.proxyUrl : undefined,
        overlays: data.overlays ? { ...DEFAULT_SETTINGS.overlays, ...data.overlays } : undefined,
        weights: data.weights ? { ...DEFAULT_SETTINGS.weights, ...data.weights } : undefined,
        indicatorParams: data.indicatorParams
          ? { ...DEFAULT_SETTINGS.indicatorParams, ...data.indicatorParams }
          : undefined,
      },
      watchlist: Array.isArray(data.watchlist)
        ? data.watchlist.filter((s: unknown): s is string => typeof s === 'string')
        : [],
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveUserWorkspace(
  user: User,
  settings: AppSettings,
  watchlist: string[]
): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const payload = buildWorkspacePayload(user, settings, watchlist);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchUserSignals(uid: string): Promise<TrackedSignalRecord[]> {
  const path = `users/${uid}/signals`;
  try {
    const q = query(collection(db, 'users', uid, 'signals'), where('uid', '==', uid));
    const snap = await getDocs(q);
    const items: TrackedSignalRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const audit =
        typeof d.auditVerdict === 'string'
          ? {
              verdict: d.auditVerdict as NonNullable<TrackedSignalRecord['audit']>['verdict'],
              mfeR: Number(d.mfeR ?? 0),
              maeR: Number(d.maeR ?? 0),
              barsToResolve: Number(d.barsToResolve ?? 0),
              highestPrice: Number(d.entryPrice),
              lowestPrice: Number(d.entryPrice),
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
              confirmingReasons: Array.isArray(d.confirmingReasons) ? d.confirmingReasons : [],
              conflictingReasons: Array.isArray(d.conflictingReasons) ? d.conflictingReasons : [],
              regime: 'TREND' as const,
            }
          : undefined;
      items.push({
        id: String(d.id || docSnap.id),
        symbol: String(d.symbol),
        timeframe: d.timeframe as Timeframe,
        time: Number(d.time),
        direction: d.direction === 'SAT' ? 'SAT' : 'AL',
        signalClass: d.signalClass,
        entryPrice: Number(d.entryPrice),
        stopLoss: Number(d.stopLoss),
        tp1: Number(d.tp1),
        tp2: Number(d.tp2),
        confidence: Number(d.confidence),
        reasons: Array.isArray(d.reasons) ? d.reasons : [],
        status: d.status,
        resultR: Number(d.resultR || 0),
        resolvedAt: typeof d.resolvedAt === 'number' ? d.resolvedAt : undefined,
        audit,
        evidenceSnapshot,
      });
    });
    return items.sort((a, b) => b.time - a.time).slice(0, 300);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertUserSignal(
  user: User,
  signal: TrackedSignalRecord,
  configHash: string
): Promise<void> {
  const signalId = sanitizeId(signal.id);
  const path = `users/${user.uid}/signals/${signalId}`;
  const ref = doc(db, 'users', user.uid, 'signals', signalId);
  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      if (signal.status !== 'AÇIK') {
        // Firestore rule enforces new signals start in AÇIK state
        return;
      }
      const createPayload: Record<string, unknown> = {
        uid: user.uid,
        id: signalId,
        symbol: signal.symbol.slice(0, 24),
        timeframe: signal.timeframe,
        time: signal.time,
        direction: signal.direction,
        signalClass: String(signal.signalClass).slice(0, 32),
        entryPrice: Number(signal.entryPrice),
        stopLoss: Number(signal.stopLoss),
        tp1: Number(signal.tp1),
        tp2: Number(signal.tp2),
        confidence: Math.max(0, Math.min(100, Number(signal.confidence))),
        reasons: sanitizeStringList(signal.reasons || [], 12, 200),
        status: 'AÇIK',
        resultR: 0,
        configHash: configHash.slice(0, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (signal.evidenceSnapshot) {
        createPayload.dominantDirection = String(signal.evidenceSnapshot.dominantDirection || '').slice(0, 40);
        createPayload.netEdge = Math.max(-100, Math.min(100, Number(signal.evidenceSnapshot.netEdge || 0)));
        createPayload.confirmingReasons = sanitizeStringList(signal.evidenceSnapshot.confirmingReasons || [], 10, 200);
        createPayload.conflictingReasons = sanitizeStringList(signal.evidenceSnapshot.conflictingReasons || [], 10, 200);
      }
      if (signal.audit) {
        createPayload.auditVerdict = signal.audit.verdict;
        createPayload.mfeR = Math.max(-10, Math.min(100, Number(signal.audit.mfeR)));
        createPayload.maeR = Math.max(-10, Math.min(100, Number(signal.audit.maeR)));
        createPayload.barsToResolve = Math.max(0, Math.min(100000, Math.round(signal.audit.barsToResolve)));
        createPayload.rootCauseTag = String(signal.audit.rootCauseTag || '').slice(0, 120);
        createPayload.lessonNote = String(signal.audit.lessonNote || '').slice(0, 320);
        createPayload.evaluatedAt = Number(signal.audit.evaluatedAt || Date.now());
      }
      await setDoc(ref, createPayload);
      return;
    }

    const cur = existingSnap.data();
    const auditChanged = Boolean(
      signal.audit &&
        (cur.auditVerdict !== signal.audit.verdict ||
          Number(cur.evaluatedAt || 0) < signal.audit.evaluatedAt)
    );

    const auditFields = signal.audit
      ? {
          auditVerdict: signal.audit.verdict,
          mfeR: Math.max(-10, Math.min(100, Number(signal.audit.mfeR))),
          maeR: Math.max(-10, Math.min(100, Number(signal.audit.maeR))),
          barsToResolve: Math.max(0, Math.min(100000, Math.round(signal.audit.barsToResolve))),
          rootCauseTag: String(signal.audit.rootCauseTag || '').slice(0, 120),
          lessonNote: String(signal.audit.lessonNote || '').slice(0, 320),
          evaluatedAt: Number(signal.audit.evaluatedAt || Date.now()),
        }
      : {};

    // Terminal state lock: never modify status/resultR on TP2 VURDU or SL VURDU; only allow audit-only patch
    if (cur.status !== 'AÇIK' && cur.status !== 'TP1 VURDU') {
      if (auditChanged) {
        await updateDoc(ref, {
          ...auditFields,
          updatedAt: serverTimestamp(),
        });
      }
      return;
    }

    if (cur.status === signal.status) {
      if (auditChanged) {
        await updateDoc(ref, {
          ...auditFields,
          updatedAt: serverTimestamp(),
        });
      }
      return;
    }
    if (cur.status === 'TP1 VURDU' && signal.status === 'AÇIK') return;

    await updateDoc(ref, {
      status: signal.status,
      resultR: Number(signal.resultR),
      resolvedAt: signal.resolvedAt ?? Date.now(),
      ...auditFields,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchUserSignalLocks(uid: string): Promise<Record<string, SignalLockRecord>> {
  const path = `users/${uid}/signalLocks`;
  try {
    const q = query(collection(db, 'users', uid, 'signalLocks'), where('uid', '==', uid));
    const snap = await getDocs(q);
    const out: Record<string, SignalLockRecord> = {};
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const key = `${d.symbol}_${d.timeframe}`;
      const action: 'AL' | 'SAT' | 'BEKLE' =
        d.action === 'AL' ? 'AL' : d.action === 'SAT' ? 'SAT' : 'BEKLE';
      const entry = Number(d.entryPrice || 0);
      const sl = Number(d.stopLoss || 0);
      const tp1 = Number(d.tp1 || 0);
      const tp2 = Number(d.tp2 || 0);
      const rr = Number(d.riskReward || 0);
      const tf = d.timeframe as Timeframe;
      out[key] = {
        key,
        symbol: String(d.symbol),
        timeframe: tf,
        lockedBarTime: Number(d.lockedBarTime),
        configHash: String(d.configHash || ''),
        finalClass: d.finalClass,
        action,
        confidence: Number(d.confidence || 0),
        unifiedScore: Number(d.unifiedScore || 50),
        entryPrice: entry,
        stopLoss: sl,
        tp1,
        tp2,
        riskReward: rr,
        reasons: Array.isArray(d.reasons) ? d.reasons : [],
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
          invalidation: 'Kapanış bazlı kilitli plan',
          positionSizeUsdt: 0,
          positionQty: 0,
          riskAmountUsdt: 0,
        },
        simpleVerdict: {
          action,
          badgeText: action === 'BEKLE' ? 'BEKLE' : `${action} %${Number(d.confidence || 0)}`,
          headline: `${d.symbol} · ${action}`,
          summary: '',
          confidenceLabel: `Güven %${Number(d.confidence || 0)}`,
          pillars: { trend: '—', whale: '—', orderBook: '—' },
          safetyNote: '',
        },
        updatedAt: Date.now(),
      };
    });
    return out;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveUserSignalLock(user: User, lock: SignalLockRecord): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
  const safeSymbol = String(lock.symbol || '').trim().slice(0, 24);
  const safeTf = lock.timeframe;
  const safeBarTime = finiteNumber(lock.lockedBarTime, 0, 0);
  if (safeSymbol.length < 2 || !ALLOWED_TIMEFRAMES.includes(safeTf) || safeBarTime <= 0) {
    return;
  }

  const lockKey = sanitizeId(`${safeSymbol}_${safeTf}`);
  const path = `users/${user.uid}/signalLocks/${lockKey}`;
  const ref = doc(db, 'users', user.uid, 'signalLocks', lockKey);
  const rawHash = String(lock.configHash || '').trim().slice(0, 64);
  const rawClass = String(lock.finalClass || 'NÖTR').trim().slice(0, 32);
  const safeAction: 'AL' | 'SAT' | 'BEKLE' =
    lock.action === 'AL' ? 'AL' : lock.action === 'SAT' ? 'SAT' : 'BEKLE';

  const payload = {
    uid: user.uid,
    symbol: safeSymbol,
    timeframe: safeTf,
    lockedBarTime: safeBarTime,
    configHash: rawHash.length >= 1 ? rawHash : 'cfg_default',
    finalClass: rawClass.length >= 2 ? rawClass : 'NÖTR',
    action: safeAction,
    confidence: finiteNumber(lock.confidence, 50, 0, 100),
    unifiedScore: finiteNumber(lock.unifiedScore, 50, 0, 100),
    entryPrice: finiteNumber(lock.entryPrice, 0, 0),
    stopLoss: finiteNumber(lock.stopLoss, 0, 0),
    tp1: finiteNumber(lock.tp1, 0, 0),
    tp2: finiteNumber(lock.tp2, 0, 0),
    riskReward: finiteNumber(lock.riskReward, 0, 0, 100),
    reasons: sanitizeStringList(lock.reasons || [], 12, 200),
  };

  try {
    const outcome = await runTransaction<'written' | 'skipped' | 'recreate'>(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        tx.set(ref, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return 'written';
      }

      const cur = snap.data() as Record<string, unknown>;
      const existingBar = finiteNumber(cur.lockedBarTime, 0, 0);
      const existingHash = String(cur.configHash || '');

      // Never regress bar time and never overwrite identical (lockedBarTime, configHash)
      if (existingBar > payload.lockedBarTime) {
        return 'skipped';
      }
      if (existingBar === payload.lockedBarTime && existingHash === payload.configHash) {
        return 'skipped';
      }

      if (!isValidExistingLockSchema(cur, user.uid, payload.symbol, payload.timeframe)) {
        return 'recreate';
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
      return 'written';
    });

    if (outcome === 'recreate') {
      await deleteDoc(ref);
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchUserAiReports(uid: string): Promise<Record<string, AiAnalysisReport>> {
  const path = `users/${uid}/aiReports`;
  try {
    const q = query(collection(db, 'users', uid, 'aiReports'), where('uid', '==', uid));
    const snap = await getDocs(q);
    const reports: Record<string, AiAnalysisReport> = {};
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const sym = String(d.symbol || docSnap.id);
      reports[sym] = {
        symbol: sym,
        timeframe: d.timeframe as Timeframe,
        generatedAt: Number(d.generatedAt),
        priceAtAnalysis: Number(d.priceAtAnalysis),
        change24hAtAnalysis: typeof d.change24hAtAnalysis === 'number' ? d.change24hAtAnalysis : null,
        model: String(d.model || ''),
        headline: String(d.headline || ''),
        overallVerdict: d.overallVerdict,
        confidenceScore: Number(d.confidenceScore || 50),
        executiveSummary: String(d.executiveSummary || ''),
        temporalAnalysis: d.temporalAnalysis,
        indicatorSynthesis: String(d.indicatorSynthesis || ''),
        fibonacciAndStructure: String(d.fibonacciAndStructure || ''),
        macroAndWhaleImpact: String(d.macroAndWhaleImpact || ''),
        actionPlan: String(d.actionPlan || ''),
        riskWarnings: Array.isArray(d.riskWarnings) ? d.riskWarnings : [],
        snapshotIndicators: d.snapshotIndicators,
      };
    });
    return reports;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveUserAiReport(user: User, report: AiAnalysisReport): Promise<void> {
  const symId = sanitizeId(report.symbol);
  const path = `users/${user.uid}/aiReports/${symId}`;
  const ref = doc(db, 'users', user.uid, 'aiReports', symId);
  const payload = {
    uid: user.uid,
    symbol: report.symbol.slice(0, 24),
    timeframe: report.timeframe,
    generatedAt: Number(report.generatedAt),
    priceAtAnalysis: Math.max(0.00000001, Number(report.priceAtAnalysis)),
    change24hAtAnalysis: Number(report.change24hAtAnalysis ?? 0),
    model: String(report.model || 'gemini').slice(0, 64),
    headline: String(report.headline || '').slice(0, 300),
    overallVerdict: report.overallVerdict,
    confidenceScore: Math.max(0, Math.min(100, Number(report.confidenceScore))),
    executiveSummary: String(report.executiveSummary || '').slice(0, 4000),
    temporalAnalysis: report.temporalAnalysis,
    indicatorSynthesis: String(report.indicatorSynthesis || '').slice(0, 4000),
    fibonacciAndStructure: String(report.fibonacciAndStructure || '').slice(0, 4000),
    macroAndWhaleImpact: String(report.macroAndWhaleImpact || '').slice(0, 4000),
    actionPlan: String(report.actionPlan || '').slice(0, 4000),
    riskWarnings: sanitizeStringList(report.riskWarnings || [], 12, 220),
    snapshotIndicators: Object.fromEntries(
      Object.entries(report.snapshotIndicators || {}).filter(([, v]) => v !== undefined)
    ),
  };

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { uid: _u, symbol: _s, ...updatable } = payload;
      await updateDoc(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteUserAiReport(uid: string, symbol: string): Promise<void> {
  const symId = sanitizeId(symbol);
  const path = `users/${uid}/aiReports/${symId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'aiReports', symId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
