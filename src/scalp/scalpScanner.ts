/**
 * Scalp Tarayıcı — tarayıcı (browser) içinde çalışan tarama yöneticisi.
 *
 * Sunucuya iş yüklemez: mumlar kota bütçeli önbellekten gelir, K1–K5 hesapları Web Worker
 * havuzunda yapılır. Sekme değişse de durum korunur (modül düzeyinde tek örnek).
 */

import { Ticker24h, Timeframe } from '../types/nexus';
import { fetchAll24hTickers, getIntervalSeconds } from '../services/marketData';
import { liveComboSettings, loadComboProfile } from '../combos/comboProfileStore';
import { suiteArgsFromParams } from '../combos/paramTuner';
import { playSignalAlertSound, dispatchSystemBrowserNotification } from '../utils/soundAlert';
import { computeScalpTf, ScalpComputeInput, ScalpTargetMode, ScalpTfResult } from './scalpCompute';
import type { ScalpWorkerRequest, ScalpWorkerResponse } from './scalp.worker';
import { fetchBookTickers, FetcherStats, scalpKlineCache } from './scalpFetcher';
import {
  alignmentTfsFor,
  buildScalpSetup,
  engineHtfFor,
  RSummary,
  SCALP_TFS,
  ScalpExclusion,
  ScalpSetup,
  summarizeR,
} from './scalpPlan';
import { ledgerEntryFromSetup, loadLedger, resolveLedgerEntry, saveLedger, ScalpLedgerEntry } from './scalpLedger';

export interface ScalpSettings {
  topN: number;
  tfs: Timeframe[];
  timeStopBars: number;
  targetMode: ScalpTargetMode;
  autoRefresh: boolean;
  soundAlerts: boolean;
  systemAlerts: boolean;
}

export interface ScalpFilters {
  side: 'HEPSI' | 'AL' | 'SAT';
  tfs: Timeframe[];
  maxCost: 'OK' | 'YUKSEK' | 'HEPSI';
  minRrNet: number;
  /** Max bars since the trigger bar closed (0 = only fresh triggers). */
  maxAgeBars: number;
  hideChased: boolean;
  htfAligned: boolean;
  sort: 'YAS' | 'RR' | 'MALIYET' | 'HACIM' | 'MTF';
}

export interface ScalpState {
  running: boolean;
  phase: string;
  done: number;
  total: number;
  startedAt: number | null;
  finishedAt: number | null;
  universe: string[];
  computedTfs: Timeframe[];
  results: Record<string, ScalpTfResult>;
  setups: ScalpSetup[];
  watch: Array<{ symbol: string; tf: Timeframe; side: 'AL' | 'SAT'; score: number; reasons: string[] }>;
  exclusions: Record<ScalpExclusion, number>;
  replayByTf: Partial<Record<Timeframe, RSummary & { coins: number; fromTs: number; toTs: number }>>;
  ledger: ScalpLedgerEntry[];
  errors: string[];
  fetcher: FetcherStats;
  calibratedTfs: Timeframe[];
  settings: ScalpSettings;
  filters: ScalpFilters;
  bookUpdatedAt: number | null;
}

const SETTINGS_KEY = 'nexus_scalp_settings_v1';
const DEFAULT_SETTINGS: ScalpSettings = {
  topN: 100,
  tfs: [...SCALP_TFS],
  timeStopBars: 10,
  targetMode: 'KOMBO',
  autoRefresh: false,
  soundAlerts: true,
  systemAlerts: false,
};
const DEFAULT_FILTERS: ScalpFilters = {
  side: 'HEPSI',
  tfs: [...SCALP_TFS],
  maxCost: 'YUKSEK',
  minRrNet: 0,
  maxAgeBars: 3,
  hideChased: true,
  htfAligned: false,
  sort: 'YAS',
};

function loadPersisted(): { settings: ScalpSettings; filters: ScalpFilters } {
  try {
    if (typeof localStorage === 'undefined') throw new Error('no storage');
    const raw = localStorage.getItem(SETTINGS_KEY);
    const p = raw ? (JSON.parse(raw) as Partial<{ settings: ScalpSettings; filters: ScalpFilters }>) : {};
    return {
      settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) },
      filters: { ...DEFAULT_FILTERS, ...(p.filters ?? {}) },
    };
  } catch {
    return { settings: { ...DEFAULT_SETTINGS }, filters: { ...DEFAULT_FILTERS } };
  }
}

const persisted = loadPersisted();

let state: ScalpState = {
  running: false,
  phase: 'Hazır',
  done: 0,
  total: 0,
  startedAt: null,
  finishedAt: null,
  universe: [],
  computedTfs: [],
  results: {},
  setups: [],
  watch: [],
  exclusions: { STOP_GECILDI: 0, HEDEF_GECILDI: 0, BAYAT_VERI: 0, RR_YOK: 0 },
  replayByTf: {},
  ledger: loadLedger(),
  errors: [],
  fetcher: scalpKlineCache.stats(),
  calibratedTfs: [],
  settings: persisted.settings,
  filters: persisted.filters,
  bookUpdatedAt: null,
};

const listeners = new Set<() => void>();
let emitQueued = false;

function emit(): void {
  if (emitQueued) return;
  emitQueued = true;
  setTimeout(() => {
    emitQueued = false;
    for (const l of listeners) l();
  }, 120);
}

function setState(patch: Partial<ScalpState>): void {
  state = { ...state, ...patch, fetcher: scalpKlineCache.stats() };
  emit();
}

export function subscribeScalp(cb: () => void): () => void {
  listeners.add(cb);
  ensureTimer();
  return () => {
    listeners.delete(cb);
  };
}

export function getScalpState(): ScalpState {
  return state;
}

function persist(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ settings: state.settings, filters: state.filters }));
  } catch {
    // ignore
  }
}

export function updateScalpSettings(patch: Partial<ScalpSettings>): void {
  const prev = state.settings;
  const settings = { ...prev, ...patch };
  if (settings.tfs.length === 0) settings.tfs = ['5m'];
  setState({ settings });
  persist();
  // Plan-level settings change the replay/plan → recompute from cache (no new requests)
  if (patch.timeStopBars !== undefined || patch.targetMode !== undefined) {
    if (!state.running && state.universe.length > 0) void runScalpScan({ recomputeAll: true });
  }
}

export function updateScalpFilters(patch: Partial<ScalpFilters>): void {
  setState({ filters: { ...state.filters, ...patch } });
  persist();
}

export function clearScalpLedger(): void {
  saveLedger([]);
  setState({ ledger: [] });
}

// ---------------------------------------------------------------- worker pool
interface PoolWorker {
  w: Worker;
  busy: boolean;
}
let pool: PoolWorker[] | null = null;
let poolBroken = false;
let reqSeq = 0;
const pending = new Map<number, (r: ScalpTfResult[]) => void>();
const jobQueue: Array<{ jobs: ScalpComputeInput[]; resolve: (r: ScalpTfResult[]) => void }> = [];

function poolSize(): number {
  const hc = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  return Math.max(1, Math.min(3, hc - 1));
}

function ensurePool(): PoolWorker[] | null {
  if (pool || poolBroken) return pool;
  if (typeof Worker === 'undefined') {
    poolBroken = true;
    return null;
  }
  try {
    pool = Array.from({ length: poolSize() }, () => {
      const w = new Worker(new URL('./scalp.worker.ts', import.meta.url), { type: 'module' });
      const pw: PoolWorker = { w, busy: false };
      w.onmessage = (ev: MessageEvent<ScalpWorkerResponse>) => {
        const done = pending.get(ev.data.id);
        pending.delete(ev.data.id);
        inFlightJobs.delete(ev.data.id);
        pw.busy = false;
        done?.(ev.data.results);
        pump();
      };
      w.onerror = () => {
        // A crashed worker: fall back to main-thread compute for the rest of the session.
        // Jobs already handed to any worker are recomputed on the main thread so no scan hangs.
        poolBroken = true;
        failPool();
      };
      return pw;
    });
  } catch {
    poolBroken = true;
    pool = null;
  }
  return pool;
}

const inFlightJobs = new Map<number, ScalpComputeInput[]>();

function failPool(): void {
  const stranded = Array.from(pending.entries());
  pending.clear();
  for (const [id, resolve] of stranded) {
    const jobs = inFlightJobs.get(id) ?? [];
    inFlightJobs.delete(id);
    jobQueue.unshift({ jobs, resolve });
  }
  for (const pw of pool ?? []) {
    try {
      pw.w.terminate();
    } catch {
      // ignore
    }
  }
  pool = null;
  pump();
}

function pump(): void {
  const workers = ensurePool();
  if (!workers || poolBroken) {
    // main-thread fallback, one job per macrotask so the UI keeps breathing
    const next = jobQueue.shift();
    if (!next) return;
    setTimeout(() => {
      next.resolve(next.jobs.map((j) => computeScalpTf(j)));
      pump();
    }, 0);
    return;
  }
  for (const pw of workers) {
    if (pw.busy) continue;
    const next = jobQueue.shift();
    if (!next) return;
    const id = ++reqSeq;
    pw.busy = true;
    pending.set(id, next.resolve);
    inFlightJobs.set(id, next.jobs);
    pw.w.postMessage({ id, jobs: next.jobs } satisfies ScalpWorkerRequest);
  }
}

function computeInPool(jobs: ScalpComputeInput[]): Promise<ScalpTfResult[]> {
  return new Promise((resolve) => {
    jobQueue.push({ jobs, resolve });
    pump();
  });
}

// ---------------------------------------------------------------- scan
let tickerMap = new Map<string, Ticker24h>();
let bookMap = new Map<string, { bid: number; ask: number }>();
let universeAt = 0;
let alerted = new Set<string>();
let firstScanDone = false;

async function refreshUniverse(force: boolean): Promise<string[]> {
  const stale = Date.now() - universeAt > 30 * 60_000;
  const { tickers, top200Symbols } = await fetchAll24hTickers();
  tickerMap = tickers;
  if (!force && !stale && state.universe.length === state.settings.topN) return state.universe;
  universeAt = Date.now();
  const universe = top200Symbols.slice(0, state.settings.topN);
  scalpKlineCache.retainOnly(new Set(universe));
  return universe;
}

async function refreshBook(): Promise<void> {
  try {
    bookMap = await fetchBookTickers();
    setState({ bookUpdatedAt: Date.now() });
  } catch (err) {
    // Never keep pricing from an old book: fall back to the 24h ticker price until a refresh succeeds
    bookMap = new Map();
    setState({ bookUpdatedAt: null });
    pushError(`Emir defteri (spread) alınamadı: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function pushError(msg: string): void {
  const errors = [msg, ...state.errors.filter((e) => e !== msg)].slice(0, 6);
  setState({ errors });
}

export async function runScalpScan(opts: { forceUniverse?: boolean; recomputeAll?: boolean } = {}): Promise<void> {
  if (state.running) return;
  const settings = state.settings;
  const tfs = SCALP_TFS.filter((t) => settings.tfs.includes(t));
  setState({ running: true, phase: 'Hacim listesi alınıyor…', done: 0, total: 0, startedAt: Date.now(), errors: [] });
  try {
    const universe = await refreshUniverse(Boolean(opts.forceUniverse));
    await refreshBook();
    const profile = loadComboProfile();
    const liveByTf = new Map(tfs.map((tf) => [tf, liveComboSettings(tf, profile)] as const));
    const calibratedTfs = tfs.filter((tf) => liveByTf.get(tf)!.weights.calibrated);
    const results: Record<string, ScalpTfResult> = {};
    // keep results of symbols still in universe for TFs still enabled
    for (const [k, v] of Object.entries(state.results)) {
      if (universe.includes(v.symbol) && tfs.includes(v.tf)) results[k] = v;
    }
    setState({ universe, computedTfs: tfs, calibratedTfs, total: universe.length, phase: 'Mumlar alınıyor ve K1–K5 hesaplanıyor…', results });

    let done = 0;
    let lastRebuild = 0;
    const symbolTask = async (symbol: string) => {
      const need = new Map<Timeframe, boolean>(); // tf -> htfOnly
      for (const tf of tfs) need.set(tf, false);
      for (const tf of tfs) {
        const h = engineHtfFor(tf);
        if (h && !need.has(h)) need.set(h, true);
      }
      try {
        await Promise.all(Array.from(need.entries()).map(([tf, htfOnly]) => scalpKlineCache.ensure(symbol, tf, htfOnly)));
      } catch (err) {
        pushError(`${symbol}: ${err instanceof Error ? err.message : String(err)}`);
      }
      const jobs: ScalpComputeInput[] = [];
      for (const tf of tfs) {
        const candles = scalpKlineCache.get(symbol, tf);
        if (!candles || candles.length === 0) continue;
        const prev = results[`${symbol}|${tf}`];
        if (!opts.recomputeAll && prev && !prev.error && prev.lastClosedTs === candles[candles.length - 1].time) continue;
        const htf = engineHtfFor(tf);
        const live = liveByTf.get(tf)!;
        jobs.push({
          symbol,
          tf,
          candles,
          htfCandles: htf ? scalpKlineCache.get(symbol, htf) : undefined,
          suiteArgs: suiteArgsFromParams(live.params),
          weights: live.weights,
          timeStopBars: settings.timeStopBars,
          targetMode: settings.targetMode,
        });
      }
      if (jobs.length > 0) {
        const out = await computeInPool(jobs);
        for (const r of out) results[`${r.symbol}|${r.tf}`] = r;
      }
      done++;
      const now = Date.now();
      if (now - lastRebuild > 700) {
        lastRebuild = now;
        rebuild(results, false);
      } else {
        setState({ done });
      }
      setState({ done });
    };

    // a few symbols in flight: the fetcher has its own concurrency + weight budget
    let cursor = 0;
    const lanes = Array.from({ length: 4 }, async () => {
      while (cursor < universe.length) {
        const sym = universe[cursor++];
        await symbolTask(sym);
      }
    });
    await Promise.all(lanes);
    await refreshBook();
    rebuild(results, true);
    setState({ running: false, phase: 'Tamamlandı', finishedAt: Date.now() });
  } catch (err) {
    pushError(err instanceof Error ? err.message : String(err));
    setState({ running: false, phase: 'Hata' });
  }
}

function rebuild(results: Record<string, ScalpTfResult>, final: boolean): void {
  const now = Date.now();
  const settings = state.settings;
  const tfs = state.computedTfs;
  const bySymbol = new Map<string, ScalpTfResult[]>();
  for (const r of Object.values(results)) {
    const list = bySymbol.get(r.symbol) ?? [];
    list.push(r);
    bySymbol.set(r.symbol, list);
  }
  const setups: ScalpSetup[] = [];
  const watch: ScalpState['watch'] = [];
  const exclusions: ScalpState['exclusions'] = { STOP_GECILDI: 0, HEDEF_GECILDI: 0, BAYAT_VERI: 0, RR_YOK: 0 };
  const replayVals = new Map<Timeframe, { vals: number[]; coins: number; fromTs: number; toTs: number }>();

  for (const [symbol, list] of bySymbol) {
    const tk = tickerMap.get(symbol);
    for (const r of list) {
      if (r.error) continue;
      const agg = replayVals.get(r.tf) ?? { vals: [], coins: 0, fromTs: Infinity, toTs: 0 };
      agg.vals.push(...r.replay.netR);
      agg.coins++;
      agg.fromTs = Math.min(agg.fromTs, r.replay.fromTs);
      agg.toTs = Math.max(agg.toTs, r.replay.toTs);
      replayVals.set(r.tf, agg);

      if (r.signal) {
        const higher = alignmentTfsFor(r.tf, tfs)
          .map((t) => results[`${symbol}|${t}`])
          .filter((x): x is ScalpTfResult => Boolean(x) && !x.error);
        const { setup, excluded } = buildScalpSetup({
          r,
          nowMs: now,
          book: bookMap.get(symbol) ?? null,
          ticker: tk ?? null,
          targetMode: settings.targetMode,
          timeStopBars: settings.timeStopBars,
          higher,
          sameSymbolOthers: list.filter((o) => o !== r && !o.error),
        });
        if (setup) setups.push(setup);
        else if (excluded) exclusions[excluded]++;
      } else if (r.fusedState === 'IZLE' && r.fusedSide) {
        watch.push({ symbol, tf: r.tf, side: r.fusedSide, score: r.directionScore, reasons: r.fusedReasons });
      }
    }
  }

  const replayByTf: ScalpState['replayByTf'] = {};
  for (const [tf, agg] of replayVals) {
    replayByTf[tf] = { ...summarizeR(agg.vals), coins: agg.coins, fromTs: agg.fromTs, toTs: agg.toTs };
  }

  let ledger = state.ledger;
  if (final) {
    ledger = updateLedger(ledger, setups, now);
    fireAlerts(setups);
    firstScanDone = true;
  }
  setState({ results: { ...results }, setups, watch, exclusions, replayByTf, ledger });
}

function updateLedger(ledger: ScalpLedgerEntry[], setups: ScalpSetup[], now: number): ScalpLedgerEntry[] {
  const known = new Set(ledger.map((e) => e.id));
  const next = ledger.map((e) => resolveLedgerEntry(e, scalpKlineCache.get(e.symbol, e.tf), now));
  for (const s of setups) {
    if (s.status === 'KACTI' || known.has(s.id)) continue;
    next.push(ledgerEntryFromSetup(s, now));
  }
  saveLedger(next);
  return next.slice(-600);
}

export function setupPassesFilters(s: ScalpSetup, f: ScalpFilters): boolean {
  if (f.side !== 'HEPSI' && s.side !== f.side) return false;
  if (!f.tfs.includes(s.tf)) return false;
  if (f.maxCost === 'OK' && s.costLevel !== 'OK') return false;
  if (f.maxCost === 'YUKSEK' && s.costLevel === 'DUVAR') return false;
  if (s.rrNet < f.minRrNet) return false;
  if (s.ageBars > f.maxAgeBars) return false;
  if (f.hideChased && s.status === 'KACTI') return false;
  if (f.htfAligned && s.htfAgainst) return false;
  return true;
}

function fireAlerts(setups: ScalpSetup[]): void {
  const { soundAlerts, systemAlerts } = state.settings;
  const fresh = setups.filter((s) => s.status === 'TAZE' && setupPassesFilters(s, state.filters) && !alerted.has(s.id));
  for (const s of setups) alerted.add(s.id);
  if (alerted.size > 5000) alerted = new Set(setups.map((s) => s.id));
  // The very first scan lists what already exists; alert only on setups that appear afterwards
  if (!firstScanDone || fresh.length === 0) return;
  if (soundAlerts) void playSignalAlertSound(fresh[0].side);
  if (systemAlerts) {
    const body = fresh
      .slice(0, 5)
      .map((s) => `${s.side} ${s.symbol.replace(/USDT$/, '')} ${s.tf} · R:R net ${s.rrNet.toFixed(2)} · maliyet ${s.costR.toFixed(2)}R`)
      .join('\n');
    void dispatchSystemBrowserNotification(`Scalp: ${fresh.length} yeni kurulum`, body, 'nexus-scalp', [80, 40, 80]);
  }
}

// ---------------------------------------------------------------- auto refresh
let timer: ReturnType<typeof setInterval> | null = null;
let lastBoundary = 0;

function ensureTimer(): void {
  if (timer) return;
  timer = setInterval(() => {
    if (!state.settings.autoRefresh || state.running || state.universe.length === 0) return;
    const minTf = state.settings.tfs.reduce((m, t) => Math.min(m, getIntervalSeconds(t)), Infinity);
    const nowSec = Math.floor(Date.now() / 1000);
    // 4 s after a close of the smallest enabled TF
    const boundary = Math.floor((nowSec - 4) / minTf) * minTf;
    if (boundary > lastBoundary) {
      lastBoundary = boundary;
      void runScalpScan();
      return;
    }
    // between closes: refresh live prices (one weight-5 request) so drift/status stay honest
    if (Date.now() - (state.bookUpdatedAt ?? 0) > 20_000) {
      void refreshBook().then(() => rebuild(state.results, false));
    }
  }, 5_000);
}

export function tfLabel(tf: Timeframe): string {
  return { '1m': '1dk', '5m': '5dk', '15m': '15dk', '30m': '30dk', '1h': '1s', '4h': '4s', '1d': '1g', '1w': '1h' }[tf];
}
