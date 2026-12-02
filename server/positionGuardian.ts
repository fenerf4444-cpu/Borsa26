import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { DATA_BRAIN_ROOT, SymbolSchema } from './dataBrain';
import {
  ManualPositionRecord,
  PositionGuardianAdvice,
  V4VenueId,
} from '../src/types/nexus';
import { DecisionJournalEntry } from '../src/engine/outcomeResolver';

const POSITIONS_FILE = path.join(DATA_BRAIN_ROOT, 'positions.json');
const JOURNAL_FILE = path.join(DATA_BRAIN_ROOT, 'journal.json');
const MAX_POSITIONS = 200;
const MAX_JOURNAL_ENTRIES = 500;
const WATCHDOG_INTERVAL_MS = 25_000;

function resolveSafeDataFile(targetFile: string): string {
  const resolved = path.resolve(targetFile);
  if (!resolved.startsWith(DATA_BRAIN_ROOT + path.sep)) {
    throw new Error('PATH_CONFINEMENT_VIOLATION');
  }
  return resolved;
}

function ensureStorageDir(): void {
  if (!fs.existsSync(DATA_BRAIN_ROOT)) {
    fs.mkdirSync(DATA_BRAIN_ROOT, { recursive: true });
  }
}

export const VenueIdSchema = z.enum(['BINANCE', 'BYBIT', 'OKX']);

export const CreateManualPositionSchema = z.object({
  signalId: z.string().trim().min(3).max(160),
  symbol: SymbolSchema,
  timeframe: z.enum(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']),
  direction: z.enum(['AL', 'SAT']),
  venue: VenueIdSchema,
  entryPrice: z.number().positive(),
  entryPriceTag: z.enum(['USER_FILL_PRICE', 'REFERENCE_NOT_EXECUTION_PRICE']),
  quantity: z.number().positive().nullable().optional(),
  leverage: z.number().min(1).max(10).nullable().optional(),
  marginUsdt: z.number().positive().nullable().optional(),
  stopLoss: z.number().positive(),
  tp1: z.number().positive(),
  tp2: z.number().positive(),
  tp3: z.number().positive(),
  invalidationText: z.string().trim().max(260).optional(),
  strategyVersion: z.string().trim().max(40).optional(),
  configHash: z.string().trim().max(64).optional(),
});

export const UpdateManualPositionSchema = z.object({
  action: z.enum(['CLOSE', 'PAUSE', 'RESUME', 'EDIT']),
  exitPrice: z.number().positive().optional(),
  stopLoss: z.number().positive().optional(),
  tp1: z.number().positive().optional(),
  quantity: z.number().positive().nullable().optional(),
});

export const JournalEventSchema = z.object({
  id: z.string().trim().min(2).max(160).optional(),
  snapshotId: z.string().trim().max(120),
  configHash: z.string().trim().max(64),
  invariantCoreHash: z.string().trim().max(64),
  symbol: SymbolSchema,
  timeframe: z.string().trim().max(12),
  barCloseAt: z.number().int().nonnegative(),
  action: z.enum(['AL', 'SAT', 'BEKLE']),
  commanderClass: z.string().trim().max(80),
  setupFamily: z.string().trim().max(80),
  regimeCode: z.string().trim().max(40),
  kind: z
    .enum(['SIGNAL', 'MANUAL_TAKEN', 'MANUAL_SKIPPED', 'MANUAL_CLOSED', 'MANUAL_PAUSED', 'VETOED'])
    .optional(),
  venue: z.string().trim().max(24).optional(),
  waitReasons: z.array(z.string().max(60)).max(12).optional(),
  vetoCodes: z.array(z.string().max(60)).max(16).optional(),
  entryPrice: z.number().nullable().optional(),
  exitPrice: z.number().nullable().optional(),
  pnlR: z.number().nullable().optional(),
  note: z.string().trim().max(280).optional(),
});

export function loadPositionsStore(): ManualPositionRecord[] {
  try {
    const file = resolveSafeDataFile(POSITIONS_FILE);
    if (!fs.existsSync(file)) return [];
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ManualPositionRecord[]).slice(0, MAX_POSITIONS) : [];
  } catch {
    return [];
  }
}

export function savePositionsStore(records: ManualPositionRecord[]): void {
  ensureStorageDir();
  const file = resolveSafeDataFile(POSITIONS_FILE);
  fs.writeFileSync(file, JSON.stringify(records.slice(0, MAX_POSITIONS), null, 2), 'utf8');
}

export function loadJournalStore(): DecisionJournalEntry[] {
  try {
    const file = resolveSafeDataFile(JOURNAL_FILE);
    if (!fs.existsSync(file)) return [];
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DecisionJournalEntry[]).slice(0, MAX_JOURNAL_ENTRIES) : [];
  } catch {
    return [];
  }
}

export function appendJournalStore(entry: DecisionJournalEntry): DecisionJournalEntry[] {
  ensureStorageDir();
  const existing = loadJournalStore();
  if (existing.some((e) => e.id === entry.id)) return existing;
  const next = [entry, ...existing].slice(0, MAX_JOURNAL_ENTRIES);
  const file = resolveSafeDataFile(JOURNAL_FILE);
  fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

async function fetchVenueMarkOrLastPrice(
  venue: V4VenueId,
  symbol: string
): Promise<{ price: number; priceType: 'MARK' | 'LAST'; source: string } | null> {
  const safeSymCheck = SymbolSchema.safeParse(symbol);
  if (!safeSymCheck.success) return null;
  const sym = safeSymCheck.data;

  try {
    if (venue === 'BINANCE') {
      const url = `https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(sym)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (res.ok) {
        const json = (await res.json()) as { markPrice?: string };
        const p = Number(json.markPrice);
        if (Number.isFinite(p) && p > 0) {
          return { price: p, priceType: 'MARK', source: 'Binance Futures REST' };
        }
      }
    } else if (venue === 'BYBIT') {
      const url = `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${encodeURIComponent(sym)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (res.ok) {
        const json = (await res.json()) as {
          retCode?: number;
          result?: { list?: { markPrice?: string; lastPrice?: string }[] };
        };
        const item = json.result?.list?.[0];
        const mark = Number(item?.markPrice || 0);
        const last = Number(item?.lastPrice || 0);
        if (Number.isFinite(mark) && mark > 0) {
          return { price: mark, priceType: 'MARK', source: 'Bybit V5 Linear REST' };
        }
        if (Number.isFinite(last) && last > 0) {
          return { price: last, priceType: 'LAST', source: 'Bybit V5 Linear REST' };
        }
      }
    } else if (venue === 'OKX') {
      const base = sym.replace(/USDT$/, '');
      const instId = `${base}-USDT-SWAP`;
      const url = `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (res.ok) {
        const json = (await res.json()) as {
          code?: string;
          data?: { last?: string }[];
        };
        const last = Number(json.data?.[0]?.last || 0);
        if (Number.isFinite(last) && last > 0) {
          return { price: last, priceType: 'LAST', source: 'OKX SWAP REST' };
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function computeServerGuardianAdvice(
  pos: ManualPositionRecord,
  livePrice: number | null,
  priceType: 'MARK' | 'LAST',
  fetchedAtMs: number | null,
  nowMs = Date.now()
): PositionGuardianAdvice {
  const ageSec = fetchedAtMs ? Math.max(0, Math.round((nowMs - fetchedAtMs) / 1000)) : null;
  const refPrice = livePrice && livePrice > 0 ? livePrice : pos.lastObservedPrice ?? pos.entryPrice;
  const isLong = pos.direction === 'AL';
  const stopDist = Math.abs(pos.entryPrice - pos.stopLoss);
  const diff = isLong ? refPrice - pos.entryPrice : pos.entryPrice - refPrice;
  const pnlPct = pos.entryPrice > 0 ? Number(((diff / pos.entryPrice) * 100).toFixed(2)) : null;
  const pnlR = stopDist > 0 ? Number((diff / stopDist).toFixed(2)) : null;

  let pnlQuote: number | null = null;
  if (pos.quantity && pos.quantity > 0) {
    pnlQuote = Number((diff * pos.quantity).toFixed(2));
  } else if (pos.marginUsdt && pos.marginUsdt > 0 && pnlPct !== null) {
    pnlQuote = Number(((pos.marginUsdt * (pos.leverage ?? 1) * pnlPct) / 100).toFixed(2));
  }

  const hitStop = isLong ? refPrice <= pos.stopLoss : refPrice >= pos.stopLoss;
  const hitTp2 = isLong ? refPrice >= pos.tp2 : refPrice <= pos.tp2;
  const hitTp1 = isLong ? refPrice >= pos.tp1 : refPrice <= pos.tp1;

  const reasonCodes: string[] = [];
  const alerts: string[] = [];
  let action: PositionGuardianAdvice['action'] = 'HOLD';
  let actionLabelTr = 'TUT';
  let urgency: PositionGuardianAdvice['urgency'] = 'INFO';
  let closePct: number | null = null;
  let newStop: number | null = null;
  let planStillValid = true;

  if (!livePrice || (ageSec !== null && ageSec > 90)) {
    reasonCodes.push('FEED_STALE');
    alerts.push('FEED_STALE: Arka plan fiyat akışı gecikmeli; borsadan teyit edin.');
    action = 'REVIEW';
    actionLabelTr = 'KONTROL ET';
    urgency = 'WARNING';
  }

  if (hitStop) {
    planStillValid = false;
    action = 'CLOSE';
    actionLabelTr = 'ÇIK (STOP SEVİYESİ)';
    urgency = 'CRITICAL';
    closePct = 100;
    reasonCodes.push('PRICE_AT_STOP_LEVEL');
    alerts.push(`PRICE_AT_STOP_LEVEL: Fiyat stop seviyesine ulaştı ($${pos.stopLoss}).`);
  } else if (hitTp2) {
    action = 'PARTIAL_TAKE_PROFIT';
    actionLabelTr = 'KISMİ KÂR AL';
    urgency = 'WARNING';
    closePct = 50;
    newStop = Number((isLong ? pos.entryPrice * 1.0015 : pos.entryPrice * 0.9985).toPrecision(7));
    reasonCodes.push('PRICE_AT_TARGET');
    alerts.push('PRICE_AT_TARGET: TP2 hedefine ulaşıldı.');
  } else if (hitTp1) {
    action = 'TIGHTEN_STOP';
    actionLabelTr = "STOP'U SIKIŞTIR";
    urgency = 'INFO';
    closePct = 33;
    newStop = Number((isLong ? pos.entryPrice * 1.0012 : pos.entryPrice * 0.9988).toPrecision(7));
    reasonCodes.push('PRICE_AT_TARGET');
    alerts.push('PRICE_AT_TARGET: TP1 hedefine ulaşıldı.');
  }

  return {
    action,
    actionLabelTr,
    urgency,
    closePct,
    newStop,
    reasonCodes,
    alerts,
    explanation:
      alerts[0] ||
      `Sunucu arka plan takibi aktif (${pos.venue} ${priceType}). PnL: ${pnlPct ?? '—'}% / ${pnlR ?? '—'}R.`,
    planStillValid,
    pnlR,
    pnlPct,
    pnlQuote,
    priceType,
    venue: pos.venue,
    sourceTimestamp: fetchedAtMs ?? nowMs,
    dataAgeSec: ageSec,
    disclaimer:
      'ADVISOR Modu: Fiyat teması borsada emrin dolduğunu (fill) kanıtlamaz; borsa hesabınızdan teyit edin.',
  };
}

export async function runGuardianPollOnce(): Promise<{
  checked: number;
  updated: number;
  lastHeartbeatAt: number;
}> {
  const positions = loadPositionsStore();
  const now = Date.now();
  const activeIndices: number[] = [];
  for (let i = 0; i < positions.length; i++) {
    if (positions[i].status === 'MONITORING' || positions[i].status === 'EXIT_ADVISED') {
      activeIndices.push(i);
    }
  }
  if (activeIndices.length === 0) {
    return { checked: 0, updated: 0, lastHeartbeatAt: now };
  }

  // Coalesce requests per venue+symbol
  const quoteCache = new Map<string, { price: number; priceType: 'MARK' | 'LAST'; source: string } | null>();
  let updated = 0;

  for (const idx of activeIndices) {
    const pos = positions[idx];
    const cacheKey = `${pos.venue}:${pos.symbol}`;
    let quote = quoteCache.get(cacheKey);
    if (quote === undefined) {
      quote = await fetchVenueMarkOrLastPrice(pos.venue, pos.symbol);
      quoteCache.set(cacheKey, quote);
    }

    const advice = computeServerGuardianAdvice(
      pos,
      quote?.price ?? null,
      quote?.priceType ?? 'LAST',
      quote ? now : pos.lastPriceAt ?? null,
      now
    );

    const nextStatus =
      advice.action === 'CLOSE' || advice.action === 'EMERGENCY_CLOSE'
        ? 'EXIT_ADVISED'
        : pos.status;

    positions[idx] = {
      ...pos,
      status: nextStatus,
      updatedAt: now,
      lastObservedPrice: quote?.price ?? pos.lastObservedPrice ?? null,
      lastPriceType: quote?.priceType ?? pos.lastPriceType ?? null,
      lastPriceSource: quote?.source ?? pos.lastPriceSource ?? null,
      lastPriceAt: quote ? now : pos.lastPriceAt ?? null,
      lastPriceAgeSec: quote ? 0 : advice.dataAgeSec,
      guardianAdvice: advice,
    };
    updated++;
  }

  savePositionsStore(positions);
  return { checked: activeIndices.length, updated, lastHeartbeatAt: now };
}

let workerTimer: ReturnType<typeof setInterval> | null = null;
let lastWorkerHeartbeat = 0;

export function getGuardianWorkerHealth() {
  return {
    running: workerTimer !== null,
    lastHeartbeatAt: lastWorkerHeartbeat,
    intervalMs: WATCHDOG_INTERVAL_MS,
  };
}

export function startPositionGuardianWorker(): void {
  if (workerTimer) return;
  lastWorkerHeartbeat = Date.now();
  workerTimer = setInterval(() => {
    void runGuardianPollOnce()
      .then((res) => {
        lastWorkerHeartbeat = res.lastHeartbeatAt;
      })
      .catch(() => {
        lastWorkerHeartbeat = Date.now();
      });
  }, WATCHDOG_INTERVAL_MS);
  if (typeof workerTimer.unref === 'function') {
    workerTimer.unref();
  }
}

export function createManualPositionRecord(
  input: z.infer<typeof CreateManualPositionSchema>
): ManualPositionRecord {
  const now = Date.now();
  const isLong = input.direction === 'AL';
  if (isLong && input.stopLoss >= input.entryPrice) {
    throw new Error('LONG pozisyonda stopLoss giriş fiyatından küçük olmalıdır.');
  }
  if (!isLong && input.stopLoss <= input.entryPrice) {
    throw new Error('SHORT pozisyonda stopLoss giriş fiyatından büyük olmalıdır.');
  }

  const record: ManualPositionRecord = {
    positionId: `pos-${crypto.randomUUID()}`,
    signalId: input.signalId,
    symbol: input.symbol,
    timeframe: input.timeframe,
    direction: input.direction,
    venue: input.venue,
    entryPrice: input.entryPrice,
    entryPriceTag: input.entryPriceTag,
    quantity: input.quantity ?? null,
    leverage: input.leverage ?? null,
    marginUsdt: input.marginUsdt ?? null,
    stopLoss: input.stopLoss,
    tp1: input.tp1,
    tp2: input.tp2,
    tp3: input.tp3,
    invalidationText: input.invalidationText || 'Plan geçersizliği',
    strategyVersion: input.strategyVersion || '4.0.0',
    configHash: input.configHash || 'v4',
    manual: true,
    verificationStatus: 'MANUAL_UNVERIFIED',
    status: 'MONITORING',
    createdAt: now,
    updatedAt: now,
    lastObservedPrice: input.entryPrice,
    lastPriceType: 'LAST',
    lastPriceSource: `${input.venue} Referans`,
    lastPriceAt: now,
    lastPriceAgeSec: 0,
  };

  record.guardianAdvice = computeServerGuardianAdvice(record, input.entryPrice, 'LAST', now, now);

  const list = loadPositionsStore();
  const next = [record, ...list].slice(0, MAX_POSITIONS);
  savePositionsStore(next);

  appendJournalStore({
    id: `take-${record.positionId}`,
    snapshotId: input.signalId,
    configHash: record.configHash,
    invariantCoreHash: 'v4-manual',
    symbol: record.symbol,
    timeframe: record.timeframe,
    barCloseAt: Math.floor(now / 1000),
    action: record.direction,
    commanderClass: 'İŞLEMİ ALDIM',
    setupFamily: 'MANUAL_TRACKING',
    regimeCode: 'ADVISOR',
    recordedAt: now,
    kind: 'MANUAL_TAKEN',
    venue: record.venue,
    entryPrice: record.entryPrice,
    note: `${record.entryPriceTag} · ${record.venue}`,
  });

  return record;
}

export function updateManualPositionRecord(
  positionId: string,
  patch: z.infer<typeof UpdateManualPositionSchema>
): ManualPositionRecord | null {
  const list = loadPositionsStore();
  const idx = list.findIndex((p) => p.positionId === positionId);
  if (idx < 0) return null;

  const existing = list[idx];
  const now = Date.now();
  let updated: ManualPositionRecord = { ...existing, updatedAt: now };

  if (patch.action === 'CLOSE') {
    const exitPrice = patch.exitPrice ?? existing.lastObservedPrice ?? existing.entryPrice;
    const isLong = existing.direction === 'AL';
    const diff = isLong ? exitPrice - existing.entryPrice : existing.entryPrice - exitPrice;
    const stopDist = Math.abs(existing.entryPrice - existing.stopLoss);
    const realizedPnlPct =
      existing.entryPrice > 0 ? Number(((diff / existing.entryPrice) * 100).toFixed(2)) : null;
    const realizedPnlR = stopDist > 0 ? Number((diff / stopDist).toFixed(2)) : null;
    updated = {
      ...updated,
      status: 'USER_CONFIRMED_CLOSED',
      closedAt: now,
      exitPrice,
      realizedPnlPct,
      realizedPnlR,
    };
    appendJournalStore({
      id: `close-${existing.positionId}-${now}`,
      snapshotId: existing.signalId,
      configHash: existing.configHash,
      invariantCoreHash: 'v4-manual',
      symbol: existing.symbol,
      timeframe: existing.timeframe,
      barCloseAt: Math.floor(now / 1000),
      action: existing.direction,
      commanderClass: 'İŞLEMDEN ÇIKTIM',
      setupFamily: 'MANUAL_TRACKING',
      regimeCode: 'ADVISOR',
      recordedAt: now,
      kind: 'MANUAL_CLOSED',
      venue: existing.venue,
      entryPrice: existing.entryPrice,
      exitPrice,
      pnlR: realizedPnlR,
    });
  } else if (patch.action === 'PAUSE') {
    updated.status = 'USER_PAUSED';
    appendJournalStore({
      id: `pause-${existing.positionId}-${now}`,
      snapshotId: existing.signalId,
      configHash: existing.configHash,
      invariantCoreHash: 'v4-manual',
      symbol: existing.symbol,
      timeframe: existing.timeframe,
      barCloseAt: Math.floor(now / 1000),
      action: existing.direction,
      commanderClass: 'TAKİBİ DURAKLAT',
      setupFamily: 'MANUAL_TRACKING',
      regimeCode: 'ADVISOR',
      recordedAt: now,
      kind: 'MANUAL_PAUSED',
      venue: existing.venue,
      note: 'Kullanıcı uyarı takibini duraklattı (borsa pozisyonu kapanmış sayılmaz).',
    });
  } else if (patch.action === 'RESUME') {
    updated.status = 'MONITORING';
  } else if (patch.action === 'EDIT') {
    if (patch.stopLoss) updated.stopLoss = patch.stopLoss;
    if (patch.tp1) updated.tp1 = patch.tp1;
    if (patch.quantity !== undefined) updated.quantity = patch.quantity;
  }

  list[idx] = updated;
  savePositionsStore(list);
  return updated;
}
