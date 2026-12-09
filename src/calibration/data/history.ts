import { Candle, Timeframe } from '../../types/nexus';
import { DataCoverageCell, MultiTfHistoryMap } from '../types';
import { fnv1aHash } from '../stats/coreStats';
import { timeframeHours } from '../labeling/costs';

const IDB_NAME = 'nexus_qe_cal_idb_v2';
const IDB_VERSION = 1;
const STORE_OHLCV = 'ohlcv_cache';
const STORE_FUNDING = 'funding_cache';

export interface FundingPoint {
  time: number; // unix sec
  rate: number; // decimal, e.g. 0.0001
}

export interface IntegrityStats {
  bars: number;
  startTs: number | null;
  endTs: number | null;
  gapCount: number;
  duplicateCount: number;
  gapPct: number;
  hasRealTakerFlow: boolean;
  dataHash: string;
  candles: Candle[];
}

function tfSec(tf: Timeframe): number {
  return Math.round(timeframeHours(tf) * 3600);
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openCalDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_OHLCV)) {
          db.createObjectStore(STORE_OHLCV);
        }
        if (!db.objectStoreNames.contains(STORE_FUNDING)) {
          db.createObjectStore(STORE_FUNDING);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openCalDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(storeName: string, key: string, value: unknown): Promise<void> {
  const db = await openCalDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function validateAndComputeIntegrity(
  rawCandles: Candle[],
  tf: Timeframe
): IntegrityStats {
  if (!rawCandles || rawCandles.length === 0) {
    return {
      bars: 0,
      startTs: null,
      endTs: null,
      gapCount: 0,
      duplicateCount: 0,
      gapPct: 0,
      hasRealTakerFlow: false,
      dataHash: 'empty',
      candles: [],
    };
  }

  const dedupMap = new Map<number, Candle>();
  let duplicateCount = 0;

  for (const c of rawCandles) {
    if (
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0
    ) {
      continue;
    }
    const clean: Candle = {
      time: Math.floor(c.time),
      open: c.open,
      high: Math.max(c.open, c.high, c.low, c.close),
      low: Math.min(c.open, c.high, c.low, c.close),
      close: c.close,
      volume: Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : 0,
      quoteVolume:
        c.quoteVolume !== undefined && Number.isFinite(c.quoteVolume)
          ? Math.max(0, c.quoteVolume)
          : undefined,
      takerBuyBaseVolume:
        c.takerBuyBaseVolume !== undefined && Number.isFinite(c.takerBuyBaseVolume)
          ? Math.max(0, c.takerBuyBaseVolume)
          : undefined,
      takerBuyQuoteVolume:
        c.takerBuyQuoteVolume !== undefined && Number.isFinite(c.takerBuyQuoteVolume)
          ? Math.max(0, c.takerBuyQuoteVolume)
          : undefined,
      isClosed: c.isClosed !== false,
    };
    if (dedupMap.has(clean.time)) duplicateCount++;
    dedupMap.set(clean.time, clean);
  }

  const sorted = Array.from(dedupMap.values()).sort((a, b) => a.time - b.time);
  const step = tfSec(tf);
  let gapCount = 0;
  let takerFlowCount = 0;

  for (let i = 0; i < sorted.length; i++) {
    if (
      sorted[i].takerBuyQuoteVolume !== undefined &&
      sorted[i].takerBuyQuoteVolume! >= 0
    ) {
      takerFlowCount++;
    }
    if (i > 0) {
      const dt = sorted[i].time - sorted[i - 1].time;
      if (dt > step * 1.35) {
        const missed = Math.max(1, Math.round(dt / step) - 1);
        gapCount += missed;
      }
    }
  }

  const bars = sorted.length;
  const totalExpected = bars + gapCount;
  const gapPct = totalExpected > 0 ? Number(((gapCount / totalExpected) * 100).toFixed(2)) : 0;
  const startTs = bars > 0 ? sorted[0].time : null;
  const endTs = bars > 0 ? sorted[bars - 1].time : null;
  const sigStr =
    bars > 0
      ? `${tf}|${bars}|${startTs}|${endTs}|${sorted[0].close.toFixed(6)}|${sorted[bars - 1].close.toFixed(6)}`
      : `${tf}|0`;

  return {
    bars,
    startTs,
    endTs,
    gapCount,
    duplicateCount,
    gapPct,
    hasRealTakerFlow: bars > 0 && takerFlowCount >= Math.floor(bars * 0.8),
    dataHash: fnv1aHash(sigStr),
    candles: sorted,
  };
}

interface CachedOhlcvPayload {
  updatedAt: number;
  candles: Candle[];
  latencyMs: number;
}

/**
 * Fetches paginated Binance USDT-M Futures klines with real taker-buy quote flow
 * and caches cleanly in IndexedDB (`nexus_qe_cal_idb_v2`).
 */
export async function fetchPaginatedFuturesCandles(
  symbol: string,
  tf: Timeframe,
  targetBars = 2000,
  maxCacheAgeMs = 10 * 60 * 1000
): Promise<{
  candles: Candle[];
  coverage: DataCoverageCell;
  fromCache: boolean;
}> {
  const cacheKey = `${symbol}_${tf}_${targetBars}`;
  const cached = await idbGet<CachedOhlcvPayload>(STORE_OHLCV, cacheKey);
  if (cached && cached.candles.length >= Math.min(targetBars, 300)) {
    const fresh = Date.now() - cached.updatedAt < maxCacheAgeMs;
    if (fresh) {
      const integ = validateAndComputeIntegrity(cached.candles, tf);
      return {
        candles: integ.candles,
        fromCache: true,
        coverage: {
          token: symbol,
          tf,
          bars: integ.bars,
          startTs: integ.startTs,
          endTs: integ.endTs,
          gapPct: integ.gapPct,
          latencyMs: cached.latencyMs,
          hasRealTakerFlow: integ.hasRealTakerFlow,
          hasFundingHistory: false,
          dataHash: integ.dataHash,
        },
      };
    }
  }

  const all: Candle[] = [];
  let endTimeMs: number | undefined = undefined;
  let pages = 0;
  const maxPages = Math.ceil(Math.min(5000, targetBars) / 1000);
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let lastLatencyMs = 0;

  while (all.length < targetBars && pages < maxPages && typeof fetch === 'function') {
    const limit = Math.min(1000, targetBars - all.length);
    const params = new URLSearchParams({
      symbol,
      interval: tf,
      limit: String(limit),
    });
    if (endTimeMs !== undefined) params.set('endTime', String(endTimeMs));
    const url = `https://fapi.binance.com/fapi/v1/klines?${params.toString()}`;
    try {
      const reqStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const resp = await fetch(url);
      lastLatencyMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - reqStart);
      if (!resp.ok) break;
      const rows = (await resp.json()) as unknown[][];
      if (!Array.isArray(rows) || rows.length === 0) break;

      const parsed: Candle[] = [];
      for (const r of rows) {
        const openTimeSec = Math.floor(Number(r[0]) / 1000);
        const closeTimeMs = Number(r[6]);
        parsed.push({
          time: openTimeSec,
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volume: Number(r[5]),
          quoteVolume: Number(r[7]),
          takerBuyBaseVolume: Number(r[9]),
          takerBuyQuoteVolume: Number(r[10]),
          isClosed: closeTimeMs <= Date.now(),
        });
      }
      all.unshift(...parsed);
      const oldestOpenMs = Number(rows[0][0]);
      if (!Number.isFinite(oldestOpenMs) || rows.length < limit) break;
      endTimeMs = oldestOpenMs - 1;
      pages++;
    } catch {
      break;
    }
  }

  // Fallback to stale cache if offline / network failed
  if (all.length === 0 && cached && cached.candles.length > 0) {
    const integ = validateAndComputeIntegrity(cached.candles, tf);
    return {
      candles: integ.candles,
      fromCache: true,
      coverage: {
        token: symbol,
        tf,
        bars: integ.bars,
        startTs: integ.startTs,
        endTs: integ.endTs,
        gapPct: integ.gapPct,
        latencyMs: cached.latencyMs,
        hasRealTakerFlow: integ.hasRealTakerFlow,
        hasFundingHistory: false,
        dataHash: integ.dataHash,
      },
    };
  }

  const integ = validateAndComputeIntegrity(all, tf);
  const measuredLatency =
    lastLatencyMs > 0
      ? lastLatencyMs
      : Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);

  if (integ.bars > 0) {
    await idbSet(STORE_OHLCV, cacheKey, {
      updatedAt: Date.now(),
      candles: integ.candles,
      latencyMs: measuredLatency,
    } satisfies CachedOhlcvPayload);
  }

  return {
    candles: integ.candles,
    fromCache: false,
    coverage: {
      token: symbol,
      tf,
      bars: integ.bars,
      startTs: integ.startTs,
      endTs: integ.endTs,
      gapPct: integ.gapPct,
      latencyMs: measuredLatency,
      hasRealTakerFlow: integ.hasRealTakerFlow,
      hasFundingHistory: false,
      dataHash: integ.dataHash,
    },
  };
}

export async function fetchFundingRateHistory(
  symbol: string,
  limit = 500
): Promise<FundingPoint[]> {
  const key = `funding_${symbol}`;
  const cached = await idbGet<{ updatedAt: number; points: FundingPoint[] }>(STORE_FUNDING, key);
  if (cached && Date.now() - cached.updatedAt < 60 * 60 * 1000 && cached.points.length > 0) {
    return cached.points;
  }

  if (typeof fetch !== 'function') return cached?.points ?? [];
  try {
    const resp = await fetch(
      `https://fapi.binance.com/fapi/v1/fundingRate?symbol=${encodeURIComponent(symbol)}&limit=${Math.min(1000, limit)}`
    );
    if (!resp.ok) return cached?.points ?? [];
    const data = (await resp.json()) as Array<{ fundingTime: number; fundingRate: string }>;
    if (!Array.isArray(data)) return cached?.points ?? [];
    const points: FundingPoint[] = data
      .map((d) => ({
        time: Math.floor(Number(d.fundingTime) / 1000),
        rate: Number(d.fundingRate),
      }))
      .filter((p) => Number.isFinite(p.time) && Number.isFinite(p.rate))
      .sort((a, b) => a.time - b.time);

    if (points.length > 0) {
      await idbSet(STORE_FUNDING, key, { updatedAt: Date.now(), points });
    }
    return points;
  } catch {
    return cached?.points ?? [];
  }
}

export function buildCoverageFromMap(
  historyMap: MultiTfHistoryMap,
  timeframes: Timeframe[]
): { coverageGrid: DataCoverageCell[]; globalDataHash: string } {
  const coverageGrid: DataCoverageCell[] = [];
  const tokens = Object.keys(historyMap).sort();

  for (const token of tokens) {
    for (const tf of timeframes) {
      const candles = historyMap[token]?.[tf] ?? [];
      const integ = validateAndComputeIntegrity(candles, tf);
      coverageGrid.push({
        token,
        tf,
        bars: integ.bars,
        startTs: integ.startTs,
        endTs: integ.endTs,
        gapPct: integ.gapPct,
        latencyMs: 0,
        hasRealTakerFlow: integ.hasRealTakerFlow,
        hasFundingHistory: false,
        dataHash: integ.dataHash,
      });
    }
  }

  const globalDataHash = fnv1aHash(
    coverageGrid.map((c) => `${c.token}:${c.tf}:${c.dataHash}`).join('|')
  );
  return { coverageGrid, globalDataHash };
}
