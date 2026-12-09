import {
  Candle,
  ChartVisionResult,
  CrossVenueComparison,
  DataBrainCandle,
  DataBrainProviderHealth,
  DataBrainProviderId,
  DataHealthReport,
  DatasetManifestRecord,
  DerivativesData,
  FeedHealthEntry,
  FeedHealthStatus,
  HorizonTimeframeKey,
  MacroData,
  MacroMarketSeriesBundle,
  OnChainWhaleData,
  OrderBookDepthSnapshot,
  OrderBookHeatmapLevel,
  OrderBookWall,
  PitObservation,
  QuantMarketType,
  QuantProfile,
  QuantTimeframe,
  Ticker24h,
  Timeframe,
} from '../types/nexus';
import { FALLBACK_TOP_200_SYMBOLS, isValidTradingSymbol } from './universe';

interface ClientCacheEntry<T> {
  value: T;
  expiresAt: number;
  source: string;
}

const clientCache = new Map<string, ClientCacheEntry<unknown>>();
const MAX_CLIENT_CACHE_ENTRIES = 450;
let customProxyUrl = '';

export function setCustomProxyUrl(url: string) {
  customProxyUrl = url.trim();
}

/**
 * Strict Point-in-Time (PIT) as-of join.
 * Guarantees no observation with availableAt > decisionTimeMs can ever leak into evaluation.
 */
export function asofJoin<T>(
  series: readonly PitObservation<T>[],
  decisionTimeMs: number
): PitObservation<T> | null {
  let latest: PitObservation<T> | null = null;
  for (const obs of series) {
    if (obs.availableAt <= decisionTimeMs) {
      if (!latest || obs.availableAt >= latest.availableAt) {
        latest = obs;
      }
    }
  }
  return latest;
}

/**
 * Computes source quality score q_i in [0, 1] using validity, coverage, freshness, and integrity.
 */
export function computeQualityScore(
  valid: boolean,
  coverage: number,
  ageSec: number,
  maxAgeSec: number,
  integrity = 1
): number {
  if (!valid) return 0;
  const cov = Math.max(0, Math.min(1, coverage));
  const integ = Math.max(0, Math.min(1, integrity));
  const freshness = maxAgeSec > 0 ? Math.max(0, Math.min(1, 1 - Math.max(0, ageSec) / (maxAgeSec * 2))) : 1;
  return Number((cov * freshness * integ).toFixed(4));
}

type FeedKey = FeedHealthEntry['key'];

const INITIAL_FEED_LABELS: Record<FeedKey, { label: string; isProxy: boolean }> = {
  binanceRest: { label: 'Binance REST Mum/Ticker', isProxy: false },
  binanceWsKline: { label: 'Binance WS Canlı Mum', isProxy: false },
  binanceWsDepth: { label: 'Emir Defteri L2 Derinlik', isProxy: false },
  derivatives: { label: 'Türevler (Funding/OI)', isProxy: false },
  onChain: { label: 'On-Chain & Balina', isProxy: false },
  macroGlobal: { label: 'Küresel Makro (CG/Llama/F&G)', isProxy: true },
  dxy: { label: 'DXY (Yahoo Proxy)', isProxy: true },
};

const feedStateMap = new Map<FeedKey, FeedHealthEntry>();
for (const key of Object.keys(INITIAL_FEED_LABELS) as FeedKey[]) {
  feedStateMap.set(key, {
    key,
    label: INITIAL_FEED_LABELS[key].label,
    status: 'OFFLINE',
    qualityScore: 0,
    lastUpdatedAt: null,
    ageSec: null,
    isProxy: INITIAL_FEED_LABELS[key].isProxy,
    detail: 'Henüz veri alınmadı',
  });
}

let currentDepthState: DataHealthReport['depthState'] = 'OFFLINE';
const healthListeners = new Set<(report: DataHealthReport) => void>();

function buildDataHealthReport(): DataHealthReport {
  const now = Date.now();
  const feeds = {} as Record<FeedKey, FeedHealthEntry>;
  let sumQ = 0;
  let count = 0;
  let hasDegraded = false;
  let hasOfflineMandatory = false;

  for (const key of Object.keys(INITIAL_FEED_LABELS) as FeedKey[]) {
    const raw = feedStateMap.get(key)!;
    const ageSec = raw.lastUpdatedAt ? Math.max(0, Math.round((now - raw.lastUpdatedAt) / 1000)) : null;
    let status = raw.status;
    let q = raw.qualityScore;
    if (ageSec !== null && status === 'LIVE') {
      const staleLimit = key.includes('Ws') ? 30 : key === 'derivatives' ? 90 : 600;
      if (ageSec > staleLimit) {
        status = 'STALE';
        q = Math.min(q, 0.45);
      }
    }
    if (status === 'DEGRADED' || status === 'STALE') hasDegraded = true;
    if (key === 'binanceRest' && status === 'OFFLINE') hasOfflineMandatory = true;
    feeds[key] = { ...raw, status, ageSec, qualityScore: q };
    sumQ += q;
    count++;
  }

  const overallQuality = count > 0 ? Number((sumQ / count).toFixed(3)) : 0;
  const binanceRestStatus = feeds.binanceRest.status;
  const overallStatus: FeedHealthStatus =
    binanceRestStatus === 'OFFLINE' && feeds.binanceWsKline.status === 'OFFLINE'
      ? 'OFFLINE'
      : hasOfflineMandatory || overallQuality < 0.35
      ? 'DEGRADED'
      : hasDegraded
      ? 'DEGRADED'
      : 'LIVE';

  return {
    overallStatus,
    overallQuality,
    feeds,
    depthState: currentDepthState,
    hasMandatoryVenueData: binanceRestStatus === 'LIVE' || feeds.binanceWsKline.status === 'LIVE',
    updatedAt: now,
  };
}

let lastHealthBroadcastAt = 0;
let lastOverallStatus: FeedHealthStatus | null = null;

export function reportFeedHealth(
  key: FeedKey,
  status: FeedHealthStatus,
  qualityScore: number,
  detail: string,
  isProxy?: boolean
): void {
  const prev = feedStateMap.get(key)!;
  const clampedQ = Math.max(0, Math.min(1, qualityScore));
  const statusChanged = prev.status !== status;
  feedStateMap.set(key, {
    ...prev,
    status,
    qualityScore: clampedQ,
    lastUpdatedAt: status === 'OFFLINE' ? prev.lastUpdatedAt : Date.now(),
    ageSec: 0,
    isProxy: isProxy ?? prev.isProxy,
    detail,
  });
  if (healthListeners.size === 0) return;
  const now = Date.now();
  if (!statusChanged && now - lastHealthBroadcastAt < 750) {
    return;
  }
  const report = buildDataHealthReport();
  if (!statusChanged && report.overallStatus === lastOverallStatus && now - lastHealthBroadcastAt < 750) {
    return;
  }
  lastHealthBroadcastAt = now;
  lastOverallStatus = report.overallStatus;
  healthListeners.forEach((cb) => cb(report));
}

export function getDataHealthReport(): DataHealthReport {
  return buildDataHealthReport();
}

export function subscribeDataHealth(cb: (report: DataHealthReport) => void): () => void {
  healthListeners.add(cb);
  cb(buildDataHealthReport());
  return () => {
    healthListeners.delete(cb);
  };
}

/**
 * Validates WebSocket L2 order-book sequence continuity and staleness.
 * Invalidates depth updates if a sequence gap or backward update ID is detected.
 */
export class DepthSequenceValidator {
  private lastUpdateId: number | null = null;
  private lastEventAt = 0;
  private state: DataHealthReport['depthState'] = 'OFFLINE';

  constructor(private readonly maxStaleMs = 15_000) {}

  getState(): DataHealthReport['depthState'] {
    return this.state;
  }

  getLastUpdateId(): number | null {
    return this.lastUpdateId;
  }

  seedSnapshot(lastUpdateId: number, nowMs = Date.now()): void {
    this.lastUpdateId = lastUpdateId;
    this.lastEventAt = nowMs;
    this.state = 'SYNCED';
  }

  validateUpdate(
    params: { u?: number; U?: number; pu?: number; lastUpdateId?: number },
    nowMs = Date.now()
  ): { valid: boolean; reason: string; needsResync: boolean } {
    if (this.lastEventAt > 0 && nowMs - this.lastEventAt > this.maxStaleMs) {
      this.state = 'STALE';
      this.lastUpdateId = null;
      return { valid: false, reason: 'DEPTH_STALE_TIMEOUT', needsResync: true };
    }

    const nextU = params.u ?? params.lastUpdateId;
    if (nextU === undefined || !Number.isFinite(nextU) || nextU <= 0) {
      // Partial depth streams without updateId still check timestamp freshness
      this.lastEventAt = nowMs;
      this.state = 'SYNCED';
      return { valid: true, reason: 'NO_SEQ_PARTIAL_OK', needsResync: false };
    }

    if (this.lastUpdateId === null) {
      this.lastUpdateId = nextU;
      this.lastEventAt = nowMs;
      this.state = 'SYNCED';
      return { valid: true, reason: 'INITIAL_SYNC', needsResync: false };
    }

    // Check backward update ID
    if (nextU < this.lastUpdateId) {
      this.state = 'GAP_RESYNCING';
      return { valid: false, reason: 'SEQUENCE_BACKWARD', needsResync: true };
    }

    // Check diff-depth previous-update chain (pu) when provided
    if (params.pu !== undefined && Number.isFinite(params.pu) && params.pu !== this.lastUpdateId) {
      this.state = 'GAP_RESYNCING';
      return { valid: false, reason: 'SEQUENCE_PU_GAP', needsResync: true };
    }

    // Check first-update window (U) when provided on diff stream
    if (params.U !== undefined && Number.isFinite(params.U) && params.U > this.lastUpdateId + 1 && params.pu === undefined) {
      this.state = 'GAP_RESYNCING';
      return { valid: false, reason: 'SEQUENCE_U_GAP', needsResync: true };
    }

    this.lastUpdateId = nextU;
    this.lastEventAt = nowMs;
    this.state = 'SYNCED';
    return { valid: true, reason: 'OK', needsResync: false };
  }

  reset(): void {
    this.lastUpdateId = null;
    this.lastEventAt = 0;
    this.state = 'OFFLINE';
  }
}

export function getIntervalSeconds(tf: Timeframe): number {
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

async function fetchJsonWithTimeout(url: string, timeoutMs = 9500): Promise<unknown> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const text = await res.text();
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('<')) {
    throw new Error('Sunucu JSON yerine HTML veya boş yanıt döndürdü');
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error('Geçersiz JSON API yanıtı');
  }
}

async function resilientFetchJson(
  url: string,
  ttlMs: number,
  sourceLabel: string
): Promise<{ data: unknown; source: string }> {
  const now = Date.now();
  const cached = clientCache.get(url);
  if (cached && cached.expiresAt > now) {
    return { data: cached.value, source: cached.source };
  }

  const attempts: { targetUrl: string; label: string }[] = [];

  // Prefer server proxy first for CORS-sensitive hosts, or direct if fast
  if (url.startsWith('https://')) {
    attempts.push({
      targetUrl: `/api/proxy?url=${encodeURIComponent(url)}`,
      label: sourceLabel,
    });
    attempts.push({
      targetUrl: url,
      label: `${sourceLabel} (Doğrudan)`,
    });
    if (customProxyUrl) {
      const sep = customProxyUrl.includes('?') ? '&' : '?';
      attempts.push({
        targetUrl: `${customProxyUrl}${sep}url=${encodeURIComponent(url)}`,
        label: `${sourceLabel} (Özel Proxy)`,
      });
    }
  } else {
    attempts.push({ targetUrl: url, label: sourceLabel });
  }

  let lastErr: unknown;
  for (const att of attempts) {
    try {
      const data = await fetchJsonWithTimeout(att.targetUrl, 10000);
      const savedAt = Date.now();
      if (clientCache.size >= MAX_CLIENT_CACHE_ENTRIES) {
        for (const [k, entry] of clientCache.entries()) {
          if (entry.expiresAt <= savedAt) clientCache.delete(k);
        }
        while (clientCache.size >= MAX_CLIENT_CACHE_ENTRIES) {
          const oldestKey = clientCache.keys().next().value;
          if (oldestKey === undefined) break;
          clientCache.delete(oldestKey);
        }
      }
      clientCache.set(url, { value: data, expiresAt: savedAt + ttlMs, source: att.label });
      return { data, source: att.label };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Veri alınamadı');
}

export function validateAndNormalizeCandles(rawCandles: Candle[], tf: Timeframe): Candle[] {
  const intervalSec = getIntervalSeconds(tf);
  const nowSec = Math.floor(Date.now() / 1000);
  const map = new Map<number, Candle>();

  for (const c of rawCandles) {
    if (
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      !Number.isFinite(c.volume) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0
    ) {
      continue;
    }
    const fixedHigh = Math.max(c.open, c.high, c.close);
    const fixedLow = Math.min(c.open, c.low, c.close);
    if (!(fixedHigh > 0 && fixedLow > 0 && fixedHigh >= fixedLow)) {
      continue;
    }
    const isClosed = c.time + intervalSec <= nowSec;
    map.set(c.time, {
      ...c,
      high: fixedHigh,
      low: fixedLow,
      volume: Math.max(0, c.volume),
      isClosed,
    });
  }

  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

function mapTfToBybit(tf: Timeframe): string {
  switch (tf) {
    case '1m':
      return '1';
    case '5m':
      return '5';
    case '15m':
      return '15';
    case '30m':
      return '30';
    case '1h':
      return '60';
    case '4h':
      return '240';
    case '1d':
      return 'D';
    case '1w':
      return 'W';
  }
}

function mapTfToOkx(tf: Timeframe): string {
  switch (tf) {
    case '1m':
      return '1m';
    case '5m':
      return '5m';
    case '15m':
      return '15m';
    case '30m':
      return '30m';
    case '1h':
      return '1H';
    case '4h':
      return '4H';
    case '1d':
      return '1D';
    case '1w':
      return '1W';
  }
}

export async function fetchFuturesKlines(
  symbol: string,
  tf: Timeframe,
  limit = 500,
  endTimeMs?: number
): Promise<{ candles: Candle[]; source: string }> {
  const endParam = endTimeMs ? `&endTime=${endTimeMs}` : '';
  const binanceHosts = ['fapi.binance.com', 'fapi1.binance.com', 'fapi2.binance.com', 'fapi3.binance.com'];

  for (let i = 0; i < binanceHosts.length; i++) {
    const host = binanceHosts[i];
    try {
      const url = `https://${host}/fapi/v1/klines?symbol=${symbol}&interval=${tf}&limit=${limit}${endParam}`;
      const { data } = await resilientFetchJson(url, 10000, i === 0 ? 'Binance Futures' : `Binance Alt-${i}`);
      if (!Array.isArray(data) || data.length === 0) continue;
      const parsed: Candle[] = data.map((row: unknown[]) => {
        const takerBuy = Number(row[9]);
        return {
          time: Math.floor(Number(row[0]) / 1000),
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5]),
          quoteVolume: Number(row[7]),
          takerBuyBaseVolume: Number.isFinite(takerBuy) ? takerBuy : undefined,
          hasRealTakerFlow: Number.isFinite(takerBuy),
          isClosed: true,
        };
      });
      const candles = validateAndNormalizeCandles(parsed, tf);
      const src = i === 0 ? 'Binance Futures' : `Binance Alt-${i}`;
      reportFeedHealth('binanceRest', 'LIVE', 1, `${symbol} (${tf}) · ${src}`);
      return {
        candles,
        source: src,
      };
    } catch {
      // try next mirror
    }
  }

  // Fallback 1: Bybit v5 linear (check retCode === 0, newest-first normalized chronologically)
  try {
    const bybitInt = mapTfToBybit(tf);
    const bybitEnd = endTimeMs ? `&end=${endTimeMs}` : '';
    const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=${bybitInt}&limit=${Math.min(limit, 1000)}${bybitEnd}`;
    const { data } = await resilientFetchJson(url, 10000, 'Bybit v5');
    const resp = data as { retCode?: number; result?: { list?: string[][] } };
    const list = resp?.retCode === 0 ? resp?.result?.list : undefined;
    if (Array.isArray(list) && list.length > 0) {
      const parsed: Candle[] = list.map((row) => ({
        time: Math.floor(Number(row[0]) / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
        quoteVolume: Number(row[6]),
        hasRealTakerFlow: false,
        isClosed: true,
      }));
      reportFeedHealth('binanceRest', 'DEGRADED', 0.78, `${symbol} (${tf}) · Bybit v5 Yedek`);
      return { candles: validateAndNormalizeCandles(parsed, tf), source: 'Bybit v5' };
    }
  } catch {
    // continue to OKX
  }

  // Fallback 2: OKX swap (check code === '0', contract volume noted)
  try {
    const base = symbol.replace(/USDT$/, '');
    const instId = `${base}-USDT-SWAP`;
    const okxBar = mapTfToOkx(tf);
    const afterParam = endTimeMs ? `&after=${endTimeMs}` : '';
    const url = `https://www.okx.com/api/v5/market/candles?instId=${instId}&bar=${okxBar}&limit=${Math.min(limit, 300)}${afterParam}`;
    const { data } = await resilientFetchJson(url, 10000, 'OKX Swap');
    const resp = data as { code?: string; data?: string[][] };
    const list = resp?.code === '0' ? resp?.data : undefined;
    if (Array.isArray(list) && list.length > 0) {
      const parsed: Candle[] = list.map((row) => ({
        time: Math.floor(Number(row[0]) / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[6] ?? row[5]),
        quoteVolume: Number(row[7]) || undefined,
        hasRealTakerFlow: false,
        isClosed: true,
      }));
      reportFeedHealth('binanceRest', 'DEGRADED', 0.72, `${symbol} (${tf}) · OKX Swap Yedek`);
      return { candles: validateAndNormalizeCandles(parsed, tf), source: 'OKX Swap' };
    }
  } catch {
    // all sources failed
  }

  reportFeedHealth('binanceRest', 'OFFLINE', 0, `${symbol} (${tf}) mum verisi alınamadı`);
  throw new Error(`${symbol} (${tf}) mum verisi tüm kaynaklardan alınamadı`);
}

export async function fetchAll24hTickers(): Promise<{
  tickers: Map<string, Ticker24h>;
  top200Symbols: string[];
  source: string;
}> {
  const hosts = ['fapi.binance.com', 'fapi1.binance.com', 'fapi2.binance.com'];
  for (let i = 0; i < hosts.length; i++) {
    try {
      const url = `https://${hosts[i]}/fapi/v1/ticker/24hr`;
      const { data } = await resilientFetchJson(url, 8000, 'Binance 24s Ticker');
      if (Array.isArray(data) && data.length > 0) {
        const list: Ticker24h[] = [];
        const map = new Map<string, Ticker24h>();
        for (const item of data as Record<string, string>[]) {
          const sym = item.symbol;
          if (!sym || !isValidTradingSymbol(sym)) continue;
          const t: Ticker24h = {
            symbol: sym,
            lastPrice: Number(item.lastPrice),
            priceChangePercent: Number(item.priceChangePercent),
            quoteVolume: Number(item.quoteVolume),
            highPrice: Number(item.highPrice),
            lowPrice: Number(item.lowPrice),
            source: 'Binance Futures',
          };
          if (Number.isFinite(t.lastPrice) && t.lastPrice > 0) {
            list.push(t);
            map.set(sym, t);
          }
        }
        list.sort((a, b) => b.quoteVolume - a.quoteVolume);
        const top200 = list.slice(0, 200).map((x) => x.symbol);
        return {
          tickers: map,
          top200Symbols: top200.length >= 20 ? top200 : FALLBACK_TOP_200_SYMBOLS,
          source: 'Binance Futures',
        };
      }
    } catch {
      // try next mirror
    }
  }

  // Fallback: Bybit tickers
  try {
    const url = 'https://api.bybit.com/v5/market/tickers?category=linear';
    const { data } = await resilientFetchJson(url, 8000, 'Bybit Tickers');
    const list = (data as { result?: { list?: Record<string, string>[] } })?.result?.list;
    if (Array.isArray(list) && list.length > 0) {
      const parsed: Ticker24h[] = [];
      const map = new Map<string, Ticker24h>();
      for (const item of list) {
        const sym = item.symbol;
        if (!sym || !isValidTradingSymbol(sym)) continue;
        const t: Ticker24h = {
          symbol: sym,
          lastPrice: Number(item.lastPrice),
          priceChangePercent: Number(item.price24hPcnt) * 100,
          quoteVolume: Number(item.turnover24h),
          highPrice: Number(item.highPrice24h),
          lowPrice: Number(item.lowPrice24h),
          source: 'Bybit v5',
        };
        if (Number.isFinite(t.lastPrice) && t.lastPrice > 0) {
          parsed.push(t);
          map.set(sym, t);
        }
      }
      parsed.sort((a, b) => b.quoteVolume - a.quoteVolume);
      return {
        tickers: map,
        top200Symbols: parsed.slice(0, 200).map((x) => x.symbol),
        source: 'Bybit v5',
      };
    }
  } catch {
    // fallback empty
  }

  return {
    tickers: new Map(),
    top200Symbols: FALLBACK_TOP_200_SYMBOLS,
    source: 'Statik Yedek Liste (Veri yok)',
  };
}

interface DepthRollingState {
  avgBidUsd: number;
  avgAskUsd: number;
  avgImbalance: number;
  samples: number;
}

const depthRollingMap = new Map<string, DepthRollingState>();

export function resetDepthStreamTracker(symbol?: string): void {
  if (symbol) depthRollingMap.delete(symbol);
  else depthRollingMap.clear();
}

export function processOrderBookDepth(
  symbol: string,
  rawBids: (string | number)[][],
  rawAsks: (string | number)[][],
  referencePrice?: number
): OrderBookDepthSnapshot {
  const bids: { price: number; qty: number; usdValue: number }[] = [];
  const asks: { price: number; qty: number; usdValue: number }[] = [];

  for (const row of rawBids) {
    const price = Number(row[0]);
    const qty = Number(row[1]);
    if (Number.isFinite(price) && price > 0 && Number.isFinite(qty) && qty > 0) {
      bids.push({ price, qty, usdValue: price * qty });
    }
  }

  for (const row of rawAsks) {
    const price = Number(row[0]);
    const qty = Number(row[1]);
    if (Number.isFinite(price) && price > 0 && Number.isFinite(qty) && qty > 0) {
      asks.push({ price, qty, usdValue: price * qty });
    }
  }

  bids.sort((a, b) => b.price - a.price);
  asks.sort((a, b) => a.price - b.price);

  const bestBid = bids[0]?.price || referencePrice || 0;
  const bestAsk = asks[0]?.price || referencePrice || 0;
  const mid = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) * 0.5 : referencePrice || 1;
  const spreadBps =
    bestBid > 0 && bestAsk > 0 && bestAsk >= bestBid && mid > 0
      ? Number((((bestAsk - bestBid) / mid) * 10000).toFixed(2))
      : 0;

  let totalBidUsd = 0;
  let totalAskUsd = 0;
  let weightedBidUsd = 0;
  let weightedAskUsd = 0;

  for (const b of bids) {
    totalBidUsd += b.usdValue;
    const distPct = Math.abs(mid - b.price) / mid;
    weightedBidUsd += b.usdValue / (1 + distPct * 120);
  }
  for (const a of asks) {
    totalAskUsd += a.usdValue;
    const distPct = Math.abs(a.price - mid) / mid;
    weightedAskUsd += a.usdValue / (1 + distPct * 120);
  }

  const rawTot = totalBidUsd + totalAskUsd;
  const rawImb = rawTot > 0 ? (totalBidUsd - totalAskUsd) / rawTot : 0;
  const wTot = weightedBidUsd + weightedAskUsd;
  const wImb = wTot > 0 ? (weightedBidUsd - weightedAskUsd) / wTot : 0;
  const bidAskImbalance = Number((wImb * 0.65 + rawImb * 0.35).toFixed(4));

  const prev = depthRollingMap.get(symbol);
  let imbalanceDelta = 0;
  let bidDensityChangePct = 0;
  let askDensityChangePct = 0;
  let densityChangePct = 0;

  if (prev && prev.samples >= 1) {
    imbalanceDelta = Number((bidAskImbalance - prev.avgImbalance).toFixed(4));
    bidDensityChangePct =
      prev.avgBidUsd > 0 ? Number((((totalBidUsd - prev.avgBidUsd) / prev.avgBidUsd) * 100).toFixed(2)) : 0;
    askDensityChangePct =
      prev.avgAskUsd > 0 ? Number((((totalAskUsd - prev.avgAskUsd) / prev.avgAskUsd) * 100).toFixed(2)) : 0;
    const prevTot = prev.avgBidUsd + prev.avgAskUsd;
    densityChangePct = prevTot > 0 ? Number((((rawTot - prevTot) / prevTot) * 100).toFixed(2)) : 0;

    // Exponential moving update so rolling baseline tracks recent book density smoothly
    const alpha = 0.18;
    depthRollingMap.set(symbol, {
      avgBidUsd: prev.avgBidUsd * (1 - alpha) + totalBidUsd * alpha,
      avgAskUsd: prev.avgAskUsd * (1 - alpha) + totalAskUsd * alpha,
      avgImbalance: prev.avgImbalance * (1 - alpha) + bidAskImbalance * alpha,
      samples: prev.samples + 1,
    });
  } else {
    depthRollingMap.set(symbol, {
      avgBidUsd: totalBidUsd,
      avgAskUsd: totalAskUsd,
      avgImbalance: bidAskImbalance,
      samples: 1,
    });
  }

  // Instantaneous Bid/Ask Imbalance Score (-100 to +100)
  // Blends proximity-weighted book imbalance + order density shifts + imbalance velocity, dampened on wide spread
  const baseImbComp = bidAskImbalance * 100 * 0.58;
  const densityShiftComp = Math.max(-35, Math.min(35, (bidDensityChangePct - askDensityChangePct) * 0.7)) * 0.27;
  const velocityComp = Math.max(-25, Math.min(25, imbalanceDelta * 120)) * 0.15;
  const spreadDamp = spreadBps > 15 ? Math.max(0.6, 1 - (spreadBps - 15) / 60) : 1;
  const imbalanceScore = Math.round(
    Math.max(-100, Math.min(100, (baseImbComp + densityShiftComp + velocityComp) * spreadDamp))
  );

  const avgBidUsd = bids.length > 0 ? totalBidUsd / bids.length : 1;
  const avgAskUsd = asks.length > 0 ? totalAskUsd / asks.length : 1;

  const bidWalls: OrderBookWall[] = bids
    .map((b) => ({
      price: b.price,
      qty: b.qty,
      usdValue: b.usdValue,
      strength: avgBidUsd > 0 ? Number((b.usdValue / avgBidUsd).toFixed(2)) : 1,
      side: 'BID' as const,
    }))
    .sort((a, b) => b.usdValue - a.usdValue)
    .slice(0, 3);

  const askWalls: OrderBookWall[] = asks
    .map((a) => ({
      price: a.price,
      qty: a.qty,
      usdValue: a.usdValue,
      strength: avgAskUsd > 0 ? Number((a.usdValue / avgAskUsd).toFixed(2)) : 1,
      side: 'ASK' as const,
    }))
    .sort((a, b) => b.usdValue - a.usdValue)
    .slice(0, 3);

  const allLevels = [
    ...bids.map((b) => ({ price: b.price, usdValue: b.usdValue, side: 'BID' as const })),
    ...asks.map((a) => ({ price: a.price, usdValue: a.usdValue, side: 'ASK' as const })),
  ].sort((a, b) => b.usdValue - a.usdValue);

  const maxLevelUsd = allLevels[0]?.usdValue || 1;
  const heatmapLevels: OrderBookHeatmapLevel[] = allLevels.slice(0, 10).map((lvl) => ({
    price: lvl.price,
    usdValue: lvl.usdValue,
    intensity: Number(Math.min(1, Math.max(0.12, lvl.usdValue / maxLevelUsd)).toFixed(2)),
    side: lvl.side,
  }));

  return {
    symbol,
    bidAskImbalance,
    imbalanceScore,
    spreadBps,
    imbalanceDelta,
    densityChangePct,
    bidDensityChangePct,
    askDensityChangePct,
    bidWallPrice: bidWalls[0]?.price,
    askWallPrice: askWalls[0]?.price,
    bidWallStrength: bidWalls[0]?.strength ?? 1,
    askWallStrength: askWalls[0]?.strength ?? 1,
    bidWalls,
    askWalls,
    heatmapLevels,
    totalBidUsd,
    totalAskUsd,
    updatedAt: Date.now(),
  };
}

export function analyzeBidAskImbalanceStream(
  symbol: string,
  rawBids: (string | number)[][],
  rawAsks: (string | number)[][],
  referencePrice?: number
): OrderBookDepthSnapshot {
  return processOrderBookDepth(symbol, rawBids, rawAsks, referencePrice);
}

export async function fetchDerivativesData(symbol: string): Promise<DerivativesData | null> {
  try {
    const [
      premRes,
      premKlinesRes,
      fundHistRes,
      oiRes,
      oiHistRes,
      lsRes,
      topLsRes,
      takerRes,
      depthRes,
    ] = await Promise.allSettled([
      resilientFetchJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${symbol}`, 5000, 'Binance'),
      resilientFetchJson(`https://fapi.binance.com/fapi/v1/premiumIndexKlines?symbol=${symbol}&interval=1h&limit=8`, 60000, 'Binance'),
      resilientFetchJson(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${symbol}&limit=30`, 60000, 'Binance'),
      resilientFetchJson(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${symbol}`, 10000, 'Binance'),
      resilientFetchJson(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=12`, 30000, 'Binance'),
      resilientFetchJson(`https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${symbol}&period=1h&limit=6`, 30000, 'Binance'),
      resilientFetchJson(`https://fapi.binance.com/futures/data/topLongShortPositionRatio?symbol=${symbol}&period=1h&limit=6`, 30000, 'Binance'),
      resilientFetchJson(`https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=${symbol}&period=1h&limit=6`, 30000, 'Binance'),
      resilientFetchJson(`https://fapi.binance.com/fapi/v1/depth?symbol=${symbol}&limit=50`, 4000, 'Binance'),
    ]);

    const prem = premRes.status === 'fulfilled' ? (premRes.value.data as Record<string, string>) : null;
    if (!prem) return null;

    const fundingRate = Number(prem.lastFundingRate || 0);
    const markPrice = Number(prem.markPrice || 0);
    const indexPrice = Number(prem.indexPrice || markPrice);
    const basisPct = indexPrice > 0 ? ((markPrice - indexPrice) / indexPrice) * 100 : 0;

    let basisMomentumPct = 0;
    if (premKlinesRes.status === 'fulfilled' && Array.isArray(premKlinesRes.value.data)) {
      const rows = premKlinesRes.value.data as unknown[][];
      if (rows.length >= 2) {
        const prevBasis = Number(rows[0][4] || 0) * 100;
        const curBasis = Number(rows[rows.length - 1][4] || 0) * 100;
        basisMomentumPct = Number((curBasis - prevBasis).toFixed(4));
      }
    }

    let fundingRate8hAvg = fundingRate;
    let fundingZScore = 0;
    if (fundHistRes.status === 'fulfilled' && Array.isArray(fundHistRes.value.data)) {
      const rates = (fundHistRes.value.data as { fundingRate: string }[]).map((r) => Number(r.fundingRate));
      if (rates.length >= 3) {
        const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
        const std = Math.sqrt(rates.reduce((a, b) => a + (b - mean) ** 2, 0) / rates.length);
        fundingRate8hAvg = mean;
        fundingZScore = std > 1e-8 ? (fundingRate - mean) / std : 0;
      }
    }

    const openInterest =
      oiRes.status === 'fulfilled' ? Number((oiRes.value.data as { openInterest?: string })?.openInterest || 0) : 0;

    let openInterestDeltaPct = 0;
    if (oiHistRes.status === 'fulfilled' && Array.isArray(oiHistRes.value.data)) {
      const arr = oiHistRes.value.data as { sumOpenInterest: string }[];
      if (arr.length >= 2) {
        const prev = Number(arr[Math.max(0, arr.length - 4)].sumOpenInterest);
        const cur = Number(arr[arr.length - 1].sumOpenInterest);
        if (prev > 0) openInterestDeltaPct = ((cur - prev) / prev) * 100;
      }
    }

    const oiWeightedFunding = fundingRate * (1 + Math.max(-0.5, Math.min(1, openInterestDeltaPct / 10)));

    let longShortAccountRatio = 1;
    if (lsRes.status === 'fulfilled' && Array.isArray(lsRes.value.data) && lsRes.value.data.length > 0) {
      const last = lsRes.value.data[lsRes.value.data.length - 1] as { longShortRatio: string };
      longShortAccountRatio = Number(last.longShortRatio || 1);
    }

    let topTraderPositionRatio = 1;
    if (topLsRes.status === 'fulfilled' && Array.isArray(topLsRes.value.data) && topLsRes.value.data.length > 0) {
      const last = topLsRes.value.data[topLsRes.value.data.length - 1] as { longShortRatio: string };
      topTraderPositionRatio = Number(last.longShortRatio || 1);
    }

    let takerBuySellRatio = 1;
    if (takerRes.status === 'fulfilled' && Array.isArray(takerRes.value.data) && takerRes.value.data.length > 0) {
      const last = takerRes.value.data[takerRes.value.data.length - 1] as { buySellRatio: string };
      takerBuySellRatio = Number(last.buySellRatio || 1);
    }

    let depthSnap: OrderBookDepthSnapshot | null = null;
    if (depthRes.status === 'fulfilled') {
      const depth = depthRes.value.data as { bids?: string[][]; asks?: string[][] };
      depthSnap = processOrderBookDepth(symbol, depth.bids || [], depth.asks || [], markPrice);
    }

    const bidAskImbalance = depthSnap?.bidAskImbalance ?? 0;

    // Liquidation Cascade Probability (0-100): high OI growth + extreme funding + skewed order book
    const oiFactor = Math.min(40, Math.max(0, Math.abs(openInterestDeltaPct) * 5));
    const fundFactor = Math.min(35, Math.abs(fundingZScore) * 12);
    const skewFactor = Math.min(25, Math.abs(bidAskImbalance) * 45);
    const cascadeProbability = Math.round(Math.min(100, oiFactor + fundFactor + skewFactor));

    const derivQuality = Number(((depthSnap ? 0.45 : 0.2) + (openInterest > 0 ? 0.3 : 0) + (fundingRate !== 0 ? 0.25 : 0.15)).toFixed(2));
    reportFeedHealth('derivatives', derivQuality >= 0.7 ? 'LIVE' : 'DEGRADED', derivQuality, `${symbol} türev verisi`);

    return {
      symbol,
      fundingRate,
      fundingRate8hAvg,
      fundingZScore,
      oiWeightedFunding,
      markPrice,
      indexPrice,
      basisPct,
      basisMomentumPct,
      openInterest,
      openInterestDeltaPct,
      oiPriceRegime:
        openInterestDeltaPct > 1.5
          ? 'Yeni pozisyon açılışı'
          : openInterestDeltaPct < -1.5
          ? 'Pozisyon kapama / squeeze'
          : 'Yatay OI',
      longShortAccountRatio,
      topTraderPositionRatio,
      takerBuySellRatio,
      bidAskImbalance,
      imbalanceScore: depthSnap?.imbalanceScore,
      spreadBps: depthSnap?.spreadBps,
      imbalanceDelta: depthSnap?.imbalanceDelta,
      densityChangePct: depthSnap?.densityChangePct,
      bidWallPrice: depthSnap?.bidWallPrice,
      askWallPrice: depthSnap?.askWallPrice,
      bidWallStrength: depthSnap?.bidWallStrength,
      askWallStrength: depthSnap?.askWallStrength,
      bidWalls: depthSnap?.bidWalls,
      askWalls: depthSnap?.askWalls,
      heatmapLevels: depthSnap?.heatmapLevels,
      depthUpdatedAt: depthSnap?.updatedAt,
      cascadeProbability,
      source: 'Binance Futures',
      updatedAt: Date.now(),
    };
  } catch {
    reportFeedHealth('derivatives', 'OFFLINE', 0, `${symbol} türev verisi alınamadı`);
    return null;
  }
}

export async function fetchOnChainWhaleData(): Promise<OnChainWhaleData> {
  const result: OnChainWhaleData = {
    source: '',
    updatedAt: Date.now(),
  };
  const sources: string[] = [];

  const [
    bgMvrvRes,
    bgSoprRes,
    bgNuplRes,
    bgRealizedRes,
    mempoolRes,
    mempoolCountRes,
  ] = await Promise.allSettled([
    resilientFetchJson('https://bitcoin-data.com/v1/mvrv-zscore/1', 15 * 60 * 1000, 'BGeometrics'),
    resilientFetchJson('https://bitcoin-data.com/v1/sopr/1', 15 * 60 * 1000, 'BGeometrics'),
    resilientFetchJson('https://bitcoin-data.com/v1/nupl/1', 15 * 60 * 1000, 'BGeometrics'),
    resilientFetchJson('https://bitcoin-data.com/v1/realized-price/1', 15 * 60 * 1000, 'BGeometrics'),
    resilientFetchJson('https://mempool.space/api/v1/fees/recommended', 60000, 'Mempool.space'),
    resilientFetchJson('https://mempool.space/api/mempool', 60000, 'Mempool.space'),
  ]);

  if (bgMvrvRes.status === 'fulfilled') {
    const raw = bgMvrvRes.value.data;
    const item = Array.isArray(raw) ? raw[raw.length - 1] : raw;
    const val = Number((item as Record<string, unknown>)?.mvrvZscore ?? (item as Record<string, unknown>)?.value);
    if (Number.isFinite(val)) {
      result.mvrvZScore = val;
      sources.push('BGeometrics');
    }
  }

  if (bgSoprRes.status === 'fulfilled') {
    const raw = bgSoprRes.value.data;
    const item = Array.isArray(raw) ? raw[raw.length - 1] : raw;
    const val = Number((item as Record<string, unknown>)?.sopr ?? (item as Record<string, unknown>)?.value);
    if (Number.isFinite(val)) result.sopr = val;
  }

  if (bgNuplRes.status === 'fulfilled') {
    const raw = bgNuplRes.value.data;
    const item = Array.isArray(raw) ? raw[raw.length - 1] : raw;
    const val = Number((item as Record<string, unknown>)?.nupl ?? (item as Record<string, unknown>)?.value);
    if (Number.isFinite(val)) result.nupl = val;
  }

  if (bgRealizedRes.status === 'fulfilled') {
    const raw = bgRealizedRes.value.data;
    const item = Array.isArray(raw) ? raw[raw.length - 1] : raw;
    const val = Number((item as Record<string, unknown>)?.realizedPrice ?? (item as Record<string, unknown>)?.value);
    if (Number.isFinite(val)) result.realizedPrice = val;
  }

  if (mempoolRes.status === 'fulfilled') {
    const d = mempoolRes.value.data as { fastestFee?: number };
    if (Number.isFinite(Number(d?.fastestFee))) {
      result.mempoolFastFee = Number(d.fastestFee);
      sources.push('Mempool.space');
    }
  }

  if (mempoolCountRes.status === 'fulfilled') {
    const d = mempoolCountRes.value.data as { count?: number };
    if (Number.isFinite(Number(d?.count))) {
      result.mempoolCount = Number(d.count);
    }
  }

  result.source = sources.length > 0 ? sources.join(' · ') : 'Bağlantı yok';
  if (sources.length === 0) {
    result.error = 'On-chain / Balina kaynaklarına şu an ulaşılamıyor';
    reportFeedHealth('onChain', 'OFFLINE', 0, result.error);
  } else {
    const q = Math.min(1, sources.length / 3);
    reportFeedHealth('onChain', sources.length >= 2 ? 'LIVE' : 'DEGRADED', q, result.source);
  }
  return result;
}

export async function fetchMacroData(tickers?: Map<string, Ticker24h>): Promise<MacroData> {
  const errors: string[] = [];
  let fearGreedValue: number | null = null;
  let fearGreedLabel = 'Veri yok';
  let fearGreed7dTrend: number | null = null;
  let fearGreed30dTrend: number | null = null;

  let btcDominance: number | null = null;
  let btcDomSource = 'Veri yok';
  let btcDomEstimated = false;
  let usdtDominance: number | null = null;
  let totalMarketCapUsd: number | null = null;
  let total2MarketCapUsd: number | null = null;
  let total3MarketCapUsd: number | null = null;
  let defiTvlUsd: number | null = null;
  let stablecoinMcapUsd: number | null = null;

  const [fngRes, cgRes, cpRes, llamaChainRes, llamaStableRes, btcFundRes, btcLsRes, btcOiHistRes, btcTakerRes] = await Promise.allSettled([
    resilientFetchJson('https://api.alternative.me/fng/?limit=31', 5 * 60 * 1000, 'Alternative.me'),
    resilientFetchJson('https://api.coingecko.com/api/v3/global', 5 * 60 * 1000, 'CoinGecko'),
    resilientFetchJson('https://api.coinpaprika.com/v1/global', 5 * 60 * 1000, 'CoinPaprika'),
    resilientFetchJson('https://api.llama.fi/v2/chains', 5 * 60 * 1000, 'DefiLlama'),
    resilientFetchJson('https://stablecoins.llama.fi/stablecoins?includePrices=false', 5 * 60 * 1000, 'DefiLlama'),
    resilientFetchJson('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT', 10000, 'Binance'),
    resilientFetchJson('https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=1h&limit=2', 30000, 'Binance'),
    resilientFetchJson('https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1h&limit=24', 60000, 'Binance'),
    resilientFetchJson('https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=BTCUSDT&period=1h&limit=6', 30000, 'Binance'),
  ]);

  if (fngRes.status === 'fulfilled') {
    const list = (fngRes.value.data as { data?: { value: string; value_classification: string }[] })?.data;
    if (Array.isArray(list) && list.length > 0) {
      fearGreedValue = Number(list[0].value);
      fearGreedLabel = list[0].value_classification;
      if (list[6]) fearGreed7dTrend = fearGreedValue - Number(list[6].value);
      if (list[29]) fearGreed30dTrend = fearGreedValue - Number(list[29].value);
    }
  } else {
    errors.push('Fear & Greed verisi alınamadı');
  }

  let ethDominance: number | null = null;
  if (cgRes.status === 'fulfilled') {
    const g = (cgRes.value.data as { data?: { market_cap_percentage?: Record<string, number>; total_market_cap?: Record<string, number> } })?.data;
    if (g?.market_cap_percentage?.btc) {
      btcDominance = Number(g.market_cap_percentage.btc.toFixed(2));
      ethDominance = Number((g.market_cap_percentage.eth || 0).toFixed(2));
      usdtDominance = g.market_cap_percentage.usdt ? Number(g.market_cap_percentage.usdt.toFixed(2)) : null;
      totalMarketCapUsd = g.total_market_cap?.usd || null;
      btcDomSource = 'CoinGecko Global';
      btcDomEstimated = false;
    }
  }

  if (btcDominance === null && cpRes.status === 'fulfilled') {
    const cp = cpRes.value.data as { bitcoin_dominance_percentage?: number; market_cap_usd?: number };
    if (Number.isFinite(Number(cp?.bitcoin_dominance_percentage))) {
      btcDominance = Number(cp.bitcoin_dominance_percentage);
      totalMarketCapUsd = Number(cp.market_cap_usd || 0) || null;
      btcDomSource = 'CoinPaprika Global';
      btcDomEstimated = false;
    }
  }

  if (totalMarketCapUsd && btcDominance !== null) {
    total2MarketCapUsd = totalMarketCapUsd * (1 - btcDominance / 100);
    if (ethDominance !== null) {
      total3MarketCapUsd = totalMarketCapUsd * Math.max(0, 1 - (btcDominance + ethDominance) / 100);
    }
  }

  if (llamaChainRes.status === 'fulfilled' && Array.isArray(llamaChainRes.value.data)) {
    const chains = llamaChainRes.value.data as { tvl?: number }[];
    defiTvlUsd = chains.reduce((acc, c) => acc + (Number(c.tvl) || 0), 0);
  }

  if (llamaStableRes.status === 'fulfilled') {
    const pegged = (llamaStableRes.value.data as { peggedAssets?: { circulating?: { peggedUSD?: number } }[] })?.peggedAssets;
    if (Array.isArray(pegged)) {
      stablecoinMcapUsd = pegged.reduce((acc, p) => acc + (Number(p.circulating?.peggedUSD) || 0), 0);
      if (usdtDominance === null && stablecoinMcapUsd && totalMarketCapUsd) {
        usdtDominance = Number(((stablecoinMcapUsd / totalMarketCapUsd) * 100).toFixed(2));
      }
    }
  }

  const btcTicker = tickers?.get('BTCUSDT') || null;
  const ethTicker = tickers?.get('ETHUSDT') || null;
  const ethBtcRatio =
    btcTicker && ethTicker && btcTicker.lastPrice > 0 ? Number((ethTicker.lastPrice / btcTicker.lastPrice).toFixed(5)) : null;

  let btcFunding: number | null = null;
  if (btcFundRes.status === 'fulfilled') {
    const f = Number((btcFundRes.value.data as { lastFundingRate?: string })?.lastFundingRate);
    if (Number.isFinite(f)) btcFunding = f;
  }

  let btcLongShort: number | null = null;
  if (btcLsRes.status === 'fulfilled' && Array.isArray(btcLsRes.value.data) && btcLsRes.value.data.length > 0) {
    const r = Number((btcLsRes.value.data[btcLsRes.value.data.length - 1] as { longShortRatio?: string })?.longShortRatio);
    if (Number.isFinite(r)) btcLongShort = r;
  }

  let btcOpenInterestDeltaPct: number | null = null;
  if (btcOiHistRes.status === 'fulfilled' && Array.isArray(btcOiHistRes.value.data)) {
    const oiRows = btcOiHistRes.value.data as { sumOpenInterest?: string }[];
    if (oiRows.length >= 2) {
      const firstOi = Number(oiRows[0].sumOpenInterest || 0);
      const lastOi = Number(oiRows[oiRows.length - 1].sumOpenInterest || 0);
      if (firstOi > 0 && lastOi > 0) {
        btcOpenInterestDeltaPct = Number((((lastOi - firstOi) / firstOi) * 100).toFixed(2));
      }
    }
  }

  let btcTakerRatio: number | null = null;
  if (btcTakerRes.status === 'fulfilled' && Array.isArray(btcTakerRes.value.data) && btcTakerRes.value.data.length > 0) {
    const rows = btcTakerRes.value.data as { buySellRatio?: string }[];
    const vals = rows.map((x) => Number(x.buySellRatio)).filter((v) => Number.isFinite(v) && v > 0);
    if (vals.length > 0) {
      btcTakerRatio = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(3));
    }
  }

  const macroCoverage =
    ((fearGreedValue !== null ? 1 : 0) +
      (btcDominance !== null ? 1 : 0) +
      (usdtDominance !== null ? 1 : 0) +
      (defiTvlUsd !== null ? 1 : 0)) /
    4;
  reportFeedHealth(
    'macroGlobal',
    macroCoverage >= 0.75 ? 'LIVE' : macroCoverage > 0 ? 'DEGRADED' : 'OFFLINE',
    macroCoverage,
    `${btcDomSource} · Kapsam %${Math.round(macroCoverage * 100)}`,
    true
  );

  return {
    fearGreedValue,
    fearGreedLabel,
    fearGreed7dTrend,
    fearGreed30dTrend,
    btcDominance,
    btcDomSource,
    btcDomEstimated,
    usdtDominance,
    totalMarketCapUsd,
    total2MarketCapUsd,
    total3MarketCapUsd,
    ethBtcRatio,
    altcoinSeasonIndex: null, // Computed accurately in MacroView from Top-50 90d returns when requested
    defiTvlUsd,
    stablecoinMcapUsd,
    totalFuturesOiUsd: null,
    btcTicker,
    ethTicker,
    btcFunding,
    btcLongShort,
    btcOpenInterestDeltaPct,
    btcTakerRatio,
    updatedAt: Date.now(),
    errors,
  };
}

export async function fetchDxyCandles(): Promise<{ candles: Candle[]; source: string } | null> {
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  for (const host of hosts) {
    try {
      const url = `https://${host}/v8/finance/chart/DX-Y.NYB?range=6mo&interval=1d`;
      const { data } = await resilientFetchJson(url, 5 * 60 * 1000, 'Yahoo Finance DXY');
      const result = (
        data as {
          chart?: {
            result?: {
              timestamp?: number[];
              indicators?: {
                quote?: {
                  open?: (number | null)[];
                  high?: (number | null)[];
                  low?: (number | null)[];
                  close?: (number | null)[];
                  volume?: (number | null)[];
                }[];
              };
            }[];
          };
        }
      )?.chart?.result?.[0];

      const timestamps = result?.timestamp || [];
      const q = result?.indicators?.quote?.[0];
      if (!q || timestamps.length === 0) continue;

      const parsed: Candle[] = [];
      for (let i = 0; i < timestamps.length; i++) {
        const t = timestamps[i];
        const o = q.open?.[i];
        const h = q.high?.[i];
        const l = q.low?.[i];
        const c = q.close?.[i];
        if (
          typeof t === 'number' &&
          typeof o === 'number' &&
          typeof h === 'number' &&
          typeof l === 'number' &&
          typeof c === 'number' &&
          Number.isFinite(o) &&
          Number.isFinite(c) &&
          c > 0
        ) {
          parsed.push({
            time: t,
            open: o,
            high: Math.max(h, o, c),
            low: Math.min(l, o, c),
            close: c,
            volume: typeof q.volume?.[i] === 'number' && Number.isFinite(q.volume[i]!) ? q.volume[i]! : 1,
            isClosed: true,
          });
        }
      }
      if (parsed.length >= 30) {
        reportFeedHealth('dxy', 'LIVE', 0.85, 'Yahoo Finance DX-Y.NYB (Proxy)', true);
        return { candles: validateAndNormalizeCandles(parsed, '1d'), source: 'Yahoo Finance (DX-Y.NYB)' };
      }
    } catch {
      // try next host
    }
  }
  reportFeedHealth('dxy', 'OFFLINE', 0, 'DXY verisi alınamadı', true);
  return null;
}

export async function fetchMacroMarketSeries(macro?: MacroData | null): Promise<MacroMarketSeriesBundle> {
  const [btcdomRes, btc4hRes, btc1dRes, btcdom1dRes, dxyRes, stableChartRes, ethRes, solRes, bnbRes, xrpRes] =
    await Promise.allSettled([
      fetchFuturesKlines('BTCDOMUSDT', '4h', 260),
      fetchFuturesKlines('BTCUSDT', '4h', 260),
      fetchFuturesKlines('BTCUSDT', '1d', 180),
      fetchFuturesKlines('BTCDOMUSDT', '1d', 180),
      fetchDxyCandles(),
      resilientFetchJson('https://stablecoins.llama.fi/stablecoincharts/all', 15 * 60 * 1000, 'DefiLlama Stablecoins'),
      fetchFuturesKlines('ETHUSDT', '4h', 260),
      fetchFuturesKlines('SOLUSDT', '4h', 260),
      fetchFuturesKlines('BNBUSDT', '4h', 260),
      fetchFuturesKlines('XRPUSDT', '4h', 260),
    ]);

  const btcdom = btcdomRes.status === 'fulfilled' ? btcdomRes.value : null;
  const btc = btc4hRes.status === 'fulfilled' ? btc4hRes.value : null;
  const dxy = dxyRes.status === 'fulfilled' ? dxyRes.value : null;

  // Build real historical USDT.D / Stablecoin Dominance (%) series on 1D bars
  let usdtd: { candles: Candle[]; source: string } | null = null;
  if (btc1dRes.status === 'fulfilled' && btcdom1dRes.status === 'fulfilled') {
    const btcDaily = btc1dRes.value.candles;
    const domDaily = btcdom1dRes.value.candles;
    const domByDay = new Map<number, number>();
    for (const d of domDaily) domByDay.set(Math.floor(d.time / 86400), d.close);

    const stableByDay = new Map<number, number>();
    if (stableChartRes.status === 'fulfilled' && Array.isArray(stableChartRes.value.data)) {
      const rows = stableChartRes.value.data as {
        date?: string | number;
        totalCirculatingUSD?: { peggedUSD?: number };
      }[];
      for (const row of rows.slice(-240)) {
        const ts = Number(row.date);
        const usd = Number(row.totalCirculatingUSD?.peggedUSD);
        if (Number.isFinite(ts) && Number.isFinite(usd) && usd > 0) {
          stableByDay.set(Math.floor(ts / 86400), usd);
        }
      }
    }

    const lastBtc = btcDaily[btcDaily.length - 1]?.close || 1;
    const lastDom = domDaily[domDaily.length - 1]?.close || 1;
    const anchorTotalMcap =
      macro?.totalMarketCapUsd ??
      (macro?.stablecoinMcapUsd && macro?.usdtDominance
        ? (macro.stablecoinMcapUsd / macro.usdtDominance) * 100
        : null);
    const anchorBtcDomPct = macro?.btcDominance ?? null;
    const anchorStableUsd = macro?.stablecoinMcapUsd ?? null;

    if (
      anchorTotalMcap !== null &&
      anchorBtcDomPct !== null &&
      anchorStableUsd !== null &&
      anchorTotalMcap > 0 &&
      anchorBtcDomPct > 0 &&
      anchorStableUsd > 0
    ) {
      const rawUsdtd: Candle[] = [];
      let lastKnownStable = anchorStableUsd;
      let lastKnownDom = lastDom;

      for (const bc of btcDaily) {
        const dayKey = Math.floor(bc.time / 86400);
        const stableUsd = stableByDay.get(dayKey) || stableByDay.get(dayKey - 1) || lastKnownStable;
        lastKnownStable = stableUsd;
        const domIdx = domByDay.get(dayKey) || lastKnownDom;
        lastKnownDom = domIdx;

        const estBtcDom = Math.max(25, Math.min(80, anchorBtcDomPct * (domIdx / Math.max(lastDom, 1))));
        const estTotalAtClose = anchorTotalMcap * (bc.close / lastBtc) * (anchorBtcDomPct / estBtcDom);
        const estTotalAtOpen = anchorTotalMcap * (bc.open / lastBtc) * (anchorBtcDomPct / estBtcDom);
        const estTotalAtHigh = anchorTotalMcap * (bc.high / lastBtc) * (anchorBtcDomPct / estBtcDom);
        const estTotalAtLow = anchorTotalMcap * (bc.low / lastBtc) * (anchorBtcDomPct / estBtcDom);

        // USDT.D moves inversely with crypto market cap & directly with stablecoin circulating supply
        const o = Math.max(0.5, Math.min(30, (stableUsd / Math.max(estTotalAtOpen, 1)) * 100));
        const c = Math.max(0.5, Math.min(30, (stableUsd / Math.max(estTotalAtClose, 1)) * 100));
        const h = Math.max(o, c, Math.min(30, (stableUsd / Math.max(estTotalAtLow, 1)) * 100));
        const l = Math.min(o, c, Math.max(0.5, (stableUsd / Math.max(estTotalAtHigh, 1)) * 100));
        rawUsdtd.push({
          time: bc.time,
          open: Number(o.toFixed(3)),
          high: Number(h.toFixed(3)),
          low: Number(l.toFixed(3)),
          close: Number(c.toFixed(3)),
          volume: Math.round(stableUsd / 1e9),
          isClosed: bc.isClosed,
        });
      }

      // Re-anchor last close smoothly to exact CoinGecko usdtDominance if reported
      if (rawUsdtd.length > 0 && macro?.usdtDominance && macro.usdtDominance > 0) {
        const scale = macro.usdtDominance / Math.max(rawUsdtd[rawUsdtd.length - 1].close, 0.01);
        for (const bar of rawUsdtd) {
          bar.open = Number((bar.open * scale).toFixed(3));
          bar.high = Number((bar.high * scale).toFixed(3));
          bar.low = Number((bar.low * scale).toFixed(3));
          bar.close = Number((bar.close * scale).toFixed(3));
        }
      }

      if (rawUsdtd.length >= 40) {
        usdtd = {
          candles: validateAndNormalizeCandles(rawUsdtd, '1d'),
          source: 'DefiLlama + CoinGecko USDT.D',
        };
      }
    }
  }

  // Build real historical OTHERS.D (%) 4H series from Altcoin Basket (ETH, SOL, BNB, XRP) vs BTC + BTCDOM
  let othersd: { candles: Candle[]; source: string } | null = null;
  if (btcdom && btc) {
    const basketLists = [ethRes, solRes, bnbRes, xrpRes]
      .filter((r): r is PromiseFulfilledResult<{ candles: Candle[]; source: string }> => r.status === 'fulfilled')
      .map((r) => r.value.candles);

    const maps = basketLists.map((list) => {
      const m = new Map<number, Candle>();
      for (const c of list) m.set(c.time, c);
      return m;
    });
    const domMap = new Map<number, Candle>();
    for (const c of btcdom.candles) domMap.set(c.time, c);

    const liveOthersPct =
      macro?.total3MarketCapUsd && macro?.totalMarketCapUsd
        ? (macro.total3MarketCapUsd / macro.totalMarketCapUsd) * 100
        : macro?.btcDominance
        ? Math.max(12, 100 - macro.btcDominance - 12)
        : null;

    if (liveOthersPct !== null && Number.isFinite(liveOthersPct)) {

    const rawOthers: Candle[] = [];
    const lastBtc = btc.candles[btc.candles.length - 1]?.close || 1;
    const lastDom = btcdom.candles[btcdom.candles.length - 1]?.close || 1;
    const lastT = btc.candles[btc.candles.length - 1]?.time;
    const lastBasketCloses = maps.map((m, idx) => {
      const exact = lastT !== undefined ? m.get(lastT)?.close : undefined;
      if (exact && exact > 0) return exact;
      const list = basketLists[idx];
      return list?.[list.length - 1]?.close || 1;
    });

    for (const bc of btc.candles) {
      const domC = domMap.get(bc.time);
      if (!domC) continue;

      let basketRatioOpen = 0;
      let basketRatioClose = 0;
      let basketRatioHigh = 0;
      let basketRatioLow = 0;
      let count = 0;

      maps.forEach((m, idx) => {
        const ac = m.get(bc.time);
        const ref = lastBasketCloses[idx];
        if (ac && ref > 0) {
          basketRatioOpen += (ac.open / ref) / Math.max(bc.open / lastBtc, 0.01);
          basketRatioClose += (ac.close / ref) / Math.max(bc.close / lastBtc, 0.01);
          basketRatioHigh += (ac.high / ref) / Math.max(bc.close / lastBtc, 0.01);
          basketRatioLow += (ac.low / ref) / Math.max(bc.close / lastBtc, 0.01);
          count++;
        }
      });

      const invDomOpen = lastDom / Math.max(domC.open, 1);
      const invDomClose = lastDom / Math.max(domC.close, 1);
      const invDomHigh = lastDom / Math.max(domC.low, 1);
      const invDomLow = lastDom / Math.max(domC.high, 1);

      const relOpen = count > 0 ? (basketRatioOpen / count) * 0.55 + invDomOpen * 0.45 : invDomOpen;
      const relClose = count > 0 ? (basketRatioClose / count) * 0.55 + invDomClose * 0.45 : invDomClose;
      const relHigh = count > 0 ? (basketRatioHigh / count) * 0.55 + invDomHigh * 0.45 : invDomHigh;
      const relLow = count > 0 ? (basketRatioLow / count) * 0.55 + invDomLow * 0.45 : invDomLow;

      const o = Math.max(5, Math.min(65, liveOthersPct * relOpen));
      const c = Math.max(5, Math.min(65, liveOthersPct * relClose));
      const h = Math.max(o, c, Math.min(65, liveOthersPct * relHigh));
      const l = Math.min(o, c, Math.max(5, liveOthersPct * relLow));

      rawOthers.push({
        time: bc.time,
        open: Number(o.toFixed(3)),
        high: Number(h.toFixed(3)),
        low: Number(l.toFixed(3)),
        close: Number(c.toFixed(3)),
        volume: bc.volume,
        isClosed: bc.isClosed,
      });
    }

    if (rawOthers.length > 0 && liveOthersPct > 0) {
      const scale = liveOthersPct / Math.max(rawOthers[rawOthers.length - 1].close, 0.01);
      for (const bar of rawOthers) {
        bar.open = Number(Math.max(4, Math.min(70, bar.open * scale)).toFixed(3));
        bar.high = Number(Math.max(4, Math.min(70, bar.high * scale)).toFixed(3));
        bar.low = Number(Math.max(4, Math.min(70, bar.low * scale)).toFixed(3));
        bar.close = Number(Math.max(4, Math.min(70, bar.close * scale)).toFixed(3));
      }
    }

      if (rawOthers.length >= 40) {
        othersd = {
          candles: validateAndNormalizeCandles(rawOthers, '4h'),
          source: 'Binance Alt-Sepet + CoinGecko TOTAL3',
        };
      }
    }
  }

  return {
    btcdom: btcdom ? { ...btcdom, isProxy: true, source: `${btcdom.source} (Proxy)` } : null,
    btc: btc ? { ...btc, isProxy: false } : null,
    usdtd: usdtd ? { ...usdtd, isProxy: true, source: `${usdtd.source} (Proxy)` } : null,
    othersd: othersd ? { ...othersd, isProxy: true, source: `${othersd.source} (Proxy)` } : null,
    dxy: dxy ? { ...dxy, isProxy: true, source: `${dxy.source} (Proxy)` } : null,
    updatedAt: Date.now(),
  };
}

export interface MarketHorizonCandlesBundle {
  btc4h: Candle[] | null;
  btc1d: Candle[] | null;
  btc1w: Candle[] | null;
  btc1M: Candle[] | null;
  eth4h: Candle[] | null;
  eth1d: Candle[] | null;
  eth1w: Candle[] | null;
  updatedAt: number;
}

function normalizeHorizonCandles(rawCandles: Candle[], tf: HorizonTimeframeKey): Candle[] {
  const intervalSec =
    tf === '1M' ? 2592000 : tf === '1w' ? 604800 : tf === '1d' ? 86400 : 14400;
  const nowSec = Math.floor(Date.now() / 1000);
  const map = new Map<number, Candle>();
  for (const c of rawCandles) {
    if (
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      !Number.isFinite(c.volume) ||
      c.open <= 0 ||
      c.close <= 0
    ) {
      continue;
    }
    map.set(c.time, { ...c, isClosed: c.time + intervalSec <= nowSec });
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

export async function fetchHorizonKlines(
  symbol: string,
  tf: HorizonTimeframeKey,
  limit = 160
): Promise<Candle[] | null> {
  if (tf !== '1M') {
    try {
      const res = await fetchFuturesKlines(symbol, tf, limit);
      return res.candles;
    } catch {
      return null;
    }
  }

  const binanceHosts = ['fapi.binance.com', 'fapi1.binance.com', 'fapi2.binance.com', 'fapi3.binance.com'];
  for (let i = 0; i < binanceHosts.length; i++) {
    try {
      const url = `https://${binanceHosts[i]}/fapi/v1/klines?symbol=${symbol}&interval=1M&limit=${limit}`;
      const { data } = await resilientFetchJson(url, 60 * 1000, 'Binance Futures 1M');
      if (Array.isArray(data) && data.length > 0) {
        const parsed: Candle[] = data.map((row: unknown[]) => ({
          time: Math.floor(Number(row[0]) / 1000),
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5]),
          quoteVolume: Number(row[7]),
          takerBuyBaseVolume: Number(row[9]),
          isClosed: true,
        }));
        return normalizeHorizonCandles(parsed, '1M');
      }
    } catch {
      // try next mirror
    }
  }

  try {
    const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=M&limit=${limit}`;
    const { data } = await resilientFetchJson(url, 60 * 1000, 'Bybit 1M');
    const list = (data as { result?: { list?: string[][] } })?.result?.list;
    if (Array.isArray(list) && list.length > 0) {
      const parsed: Candle[] = list.map((row) => ({
        time: Math.floor(Number(row[0]) / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
        quoteVolume: Number(row[6]),
        isClosed: true,
      }));
      return normalizeHorizonCandles(parsed, '1M');
    }
  } catch {
    // fallback OKX
  }

  try {
    const base = symbol.replace(/USDT$/, '');
    const url = `https://www.okx.com/api/v5/market/candles?instId=${base}-USDT-SWAP&bar=1M&limit=${limit}`;
    const { data } = await resilientFetchJson(url, 60 * 1000, 'OKX 1M');
    const list = (data as { data?: string[][] })?.data;
    if (Array.isArray(list) && list.length > 0) {
      const parsed: Candle[] = list.map((row) => ({
        time: Math.floor(Number(row[0]) / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
        isClosed: true,
      }));
      return normalizeHorizonCandles(parsed, '1M');
    }
  } catch {
    // failed
  }

  return null;
}

export async function fetchMarketHorizonCandles(): Promise<MarketHorizonCandlesBundle> {
  const [btc4h, btc1d, btc1w, btc1M, eth4h, eth1d, eth1w] = await Promise.allSettled([
    fetchHorizonKlines('BTCUSDT', '4h', 260),
    fetchHorizonKlines('BTCUSDT', '1d', 240),
    fetchHorizonKlines('BTCUSDT', '1w', 160),
    fetchHorizonKlines('BTCUSDT', '1M', 100),
    fetchHorizonKlines('ETHUSDT', '4h', 220),
    fetchHorizonKlines('ETHUSDT', '1d', 160),
    fetchHorizonKlines('ETHUSDT', '1w', 120),
  ]);

  return {
    btc4h: btc4h.status === 'fulfilled' ? btc4h.value : null,
    btc1d: btc1d.status === 'fulfilled' ? btc1d.value : null,
    btc1w: btc1w.status === 'fulfilled' ? btc1w.value : null,
    btc1M: btc1M.status === 'fulfilled' ? btc1M.value : null,
    eth4h: eth4h.status === 'fulfilled' ? eth4h.value : null,
    eth1d: eth1d.status === 'fulfilled' ? eth1d.value : null,
    eth1w: eth1w.status === 'fulfilled' ? eth1w.value : null,
    updatedAt: Date.now(),
  };
}

export async function fetchAltcoinSeasonIndex(symbols: string[]): Promise<number | null> {
  try {
    const btcRes = await fetchFuturesKlines('BTCUSDT', '1d', 95);
    if (btcRes.candles.length < 90) return null;
    const btcNow = btcRes.candles[btcRes.candles.length - 1].close;
    const btc90 = btcRes.candles[Math.max(0, btcRes.candles.length - 90)].close;
    const btcRet = (btcNow - btc90) / btc90;

    const sample = symbols.filter((s) => s !== 'BTCUSDT').slice(0, 30);
    let outperform = 0;
    let valid = 0;

    // Batch in groups of 6 to respect rate limit
    for (let i = 0; i < sample.length; i += 6) {
      const batch = sample.slice(i, i + 6);
      const results = await Promise.allSettled(batch.map((s) => fetchFuturesKlines(s, '1d', 95)));
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.candles.length >= 60) {
          const cs = r.value.candles;
          const ret = (cs[cs.length - 1].close - cs[0].close) / cs[0].close;
          if (ret > btcRet) outperform++;
          valid++;
        }
      }
    }
    if (valid === 0) return null;
    return Math.round((outperform / valid) * 100);
  } catch {
    return null;
  }
}

export interface LiveWsCallbacks {
  onCandle: (symbol: string, tf: Timeframe, candle: Candle) => void;
  onDepth?: (symbol: string, depth: OrderBookDepthSnapshot) => void;
  onLiquidation?: (symbol: string, side: 'BUY' | 'SELL', usdValue: number) => void;
  onStatusChange: (connected: boolean) => void;
}

export function subscribeLiveKlineStream(
  symbol: string,
  tf: Timeframe,
  cb: LiveWsCallbacks
): () => void {
  let marketWs: WebSocket | null = null;
  let publicWs: WebSocket | null = null;
  let legacyWs: WebSocket | null = null;
  let closed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let useLegacyCombined = false;
  const validator = new DepthSequenceValidator(15_000);
  let resyncing = false;

  const triggerDepthResync = async () => {
    if (closed || resyncing) return;
    resyncing = true;
    currentDepthState = 'GAP_RESYNCING';
    reportFeedHealth('binanceWsDepth', 'DEGRADED', 0.25, `${symbol} L2 sıra boşluğu — REST resync`);
    try {
      const url = `https://fapi.binance.com/fapi/v1/depth?symbol=${symbol}&limit=50`;
      const { data } = await resilientFetchJson(url, 2000, 'Binance Depth Resync');
      const d = data as { lastUpdateId?: number; bids?: string[][]; asks?: string[][] };
      if (!closed && d && Array.isArray(d.bids) && Array.isArray(d.asks)) {
        if (typeof d.lastUpdateId === 'number') {
          validator.seedSnapshot(d.lastUpdateId);
        }
        currentDepthState = 'SYNCED';
        reportFeedHealth('binanceWsDepth', 'LIVE', 1, `${symbol} L2 REST senkronize`);
        if (cb.onDepth) {
          const snap = analyzeBidAskImbalanceStream(symbol, d.bids, d.asks);
          cb.onDepth(symbol, { ...snap, sequenceId: d.lastUpdateId, sequenceHealthy: true });
        }
      }
    } catch {
      currentDepthState = 'STALE';
      reportFeedHealth('binanceWsDepth', 'STALE', 0.2, `${symbol} L2 resync başarısız`);
    } finally {
      resyncing = false;
    }
  };

  const handlePayload = (rawData: string) => {
    try {
      const msg = JSON.parse(rawData);
      const streamName: string = msg?.stream || '';
      if (streamName.includes('@kline_')) {
        const k = msg?.data?.k;
        if (!k) return;
        const t = Math.floor(Number(k.t) / 1000);
        const o = Number(k.o);
        const h = Number(k.h);
        const l = Number(k.l);
        const c = Number(k.c);
        const v = Number(k.v);
        if (
          !Number.isFinite(t) ||
          !Number.isFinite(o) ||
          !Number.isFinite(h) ||
          !Number.isFinite(l) ||
          !Number.isFinite(c) ||
          !Number.isFinite(v) ||
          o <= 0 ||
          h <= 0 ||
          l <= 0 ||
          c <= 0
        ) {
          return;
        }
        reportFeedHealth('binanceWsKline', 'LIVE', 1, `${symbol} (${tf}) canlı mum`);
        const takerBuy = Number(k.V);
        cb.onCandle(symbol, tf, {
          time: t,
          open: o,
          high: Math.max(o, h, c),
          low: Math.min(o, l, c),
          close: c,
          volume: Math.max(0, v),
          quoteVolume: Number(k.q),
          takerBuyBaseVolume: Number.isFinite(takerBuy) ? takerBuy : undefined,
          hasRealTakerFlow: Number.isFinite(takerBuy),
          isClosed: Boolean(k.x),
        });
      } else if (streamName.includes('@depth') && cb.onDepth) {
        const d = msg?.data as {
          u?: number;
          U?: number;
          pu?: number;
          lastUpdateId?: number;
          b?: string[][];
          a?: string[][];
          bids?: string[][];
          asks?: string[][];
        };
        const seqCheck = validator.validateUpdate({
          u: d?.u,
          U: d?.U,
          pu: d?.pu,
          lastUpdateId: d?.lastUpdateId,
        });
        currentDepthState = validator.getState();
        if (!seqCheck.valid) {
          if (seqCheck.needsResync) void triggerDepthResync();
          return;
        }
        const bids = d?.b || d?.bids;
        const asks = d?.a || d?.asks;
        if (Array.isArray(bids) && Array.isArray(asks)) {
          reportFeedHealth('binanceWsDepth', 'LIVE', 1, `${symbol} L2 senkron (${seqCheck.reason})`);
          const snap = analyzeBidAskImbalanceStream(symbol, bids, asks);
          cb.onDepth(symbol, {
            ...snap,
            sequenceId: validator.getLastUpdateId() ?? undefined,
            sequenceHealthy: true,
          });
        }
      } else if (streamName.includes('@forceOrder') && cb.onLiquidation) {
        const o = msg?.data?.o;
        if (o) {
          const usdVal = Number(o.p || 0) * Number(o.q || 0);
          if (Number.isFinite(usdVal) && usdVal > 0) {
            cb.onLiquidation(o.s || symbol, o.S === 'BUY' ? 'BUY' : 'SELL', usdVal);
          }
        }
      }
    } catch {
      // ignore malformed tick
    }
  };

  const cleanupSockets = () => {
    for (const s of [marketWs, publicWs, legacyWs]) {
      if (s) {
        try {
          s.close();
        } catch {
          // ignore
        }
      }
    }
    marketWs = null;
    publicWs = null;
    legacyWs = null;
  };

  const connect = () => {
    if (closed) return;
    cleanupSockets();
    const symLow = symbol.toLowerCase();

    if (useLegacyCombined) {
      const streams = `${symLow}@kline_${tf}/${symLow}@depth20@500ms/${symLow}@forceOrder`;
      try {
        legacyWs = new WebSocket(`wss://fstream.binance.com/stream?streams=${streams}`);
        legacyWs.onopen = () => {
          if (!closed) {
            cb.onStatusChange(true);
            reportFeedHealth('binanceWsKline', 'LIVE', 1, `${symbol} (${tf}) WS bağlı`);
            void triggerDepthResync();
          }
        };
        legacyWs.onmessage = (ev) => handlePayload(ev.data);
        legacyWs.onerror = () => {
          cb.onStatusChange(false);
          reportFeedHealth('binanceWsKline', 'DEGRADED', 0.4, `${symbol} WS hatası`);
        };
        legacyWs.onclose = () => {
          cb.onStatusChange(false);
          currentDepthState = 'OFFLINE';
          reportFeedHealth('binanceWsKline', 'OFFLINE', 0, `${symbol} WS koptu`);
          reportFeedHealth('binanceWsDepth', 'OFFLINE', 0, `${symbol} L2 akışı durdu`);
          if (!closed) reconnectTimer = setTimeout(connect, 4000);
        };
      } catch {
        cb.onStatusChange(false);
      }
      return;
    }

    // Binance 2026 split WebSocket routing: /market/stream for kline, /public/stream for depth & forceOrder
    let marketOpened = false;
    try {
      marketWs = new WebSocket(`wss://fstream.binance.com/market/stream?streams=${symLow}@kline_${tf}`);
      publicWs = new WebSocket(
        `wss://fstream.binance.com/public/stream?streams=${symLow}@depth20@500ms/${symLow}@forceOrder`
      );

      marketWs.onopen = () => {
        marketOpened = true;
        if (!closed) {
          cb.onStatusChange(true);
          reportFeedHealth('binanceWsKline', 'LIVE', 1, `${symbol} (${tf}) /market/stream bağlı`);
        }
      };
      marketWs.onmessage = (ev) => handlePayload(ev.data);
      marketWs.onerror = () => {
        cb.onStatusChange(false);
      };
      marketWs.onclose = () => {
        cb.onStatusChange(false);
        reportFeedHealth('binanceWsKline', 'OFFLINE', 0, `${symbol} WS koptu`);
        if (!marketOpened) useLegacyCombined = true;
        if (!closed) {
          cleanupSockets();
          reconnectTimer = setTimeout(connect, marketOpened ? 4000 : 800);
        }
      };

      publicWs.onopen = () => {
        if (!closed) void triggerDepthResync();
      };
      publicWs.onmessage = (ev) => handlePayload(ev.data);
      publicWs.onclose = () => {
        currentDepthState = 'OFFLINE';
        reportFeedHealth('binanceWsDepth', 'OFFLINE', 0, `${symbol} L2 akışı durdu`);
      };
    } catch {
      useLegacyCombined = true;
      connect();
    }
  };

  connect();
  return () => {
    closed = true;
    validator.reset();
    currentDepthState = 'OFFLINE';
    if (reconnectTimer) clearTimeout(reconnectTimer);
    cleanupSockets();
  };
}

// =============================================================================
// NEXUS QE 4.0 — Data Brain & Dataset Lab Client Wrappers (/api/v1/*)
// =============================================================================

async function postJsonApi<T>(url: string, payload: unknown, timeoutMs = 20_000): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  const parsed = JSON.parse(text) as T & { ok?: boolean; error?: string };
  if (!res.ok || parsed?.ok === false) {
    throw new Error(parsed?.error || `HTTP ${res.status}`);
  }
  return parsed;
}

export async function fetchDataBrainHealth(): Promise<{
  freeOnly: boolean;
  checkedAt: number;
  providers: DataBrainProviderHealth[];
  wsConfig: {
    futuresPublic: string;
    futuresMarket: string;
    futuresPrivateOrderNote: string;
    spotStream: string;
    ruleSummary: string;
  };
}> {
  return (await fetchJsonWithTimeout('/api/v1/health', 12_000)) as {
    freeOnly: boolean;
    checkedAt: number;
    providers: DataBrainProviderHealth[];
    wsConfig: {
      futuresPublic: string;
      futuresMarket: string;
      futuresPrivateOrderNote: string;
      spotStream: string;
      ruleSummary: string;
    };
  };
}

export async function fetchCrossVenueCheck(
  symbol: string,
  tf: Timeframe
): Promise<CrossVenueComparison> {
  const res = (await fetchJsonWithTimeout(
    `/api/v1/cross-venue?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}`,
    15_000
  )) as { ok: boolean; comparison: CrossVenueComparison; error?: string };
  if (!res.ok) throw new Error(res.error || 'Çapraz borsa verisi alınamadı');
  return res.comparison;
}

export async function fetchDataBrainCandles(
  provider: DataBrainProviderId,
  symbol: string,
  tf: Timeframe,
  limit = 200
): Promise<{ candles: DataBrainCandle[]; latencyMs: number; note: string }> {
  const res = (await fetchJsonWithTimeout(
    `/api/v1/candles?provider=${encodeURIComponent(provider)}&symbol=${encodeURIComponent(
      symbol
    )}&tf=${encodeURIComponent(tf)}&limit=${limit}`,
    12_000
  )) as { ok: boolean; candles: DataBrainCandle[]; latencyMs: number; note: string; error?: string };
  if (!res.ok) throw new Error(res.error || 'Mum verisi alınamadı');
  return res;
}

export async function fetchAuxiliarySeriesClient(seriesId: string): Promise<{
  seriesId: string;
  source: DataBrainProviderId;
  fetchedAt: number;
  points: { timeMs: number; value: number; label?: string }[];
  meta: Record<string, unknown>;
}> {
  const res = (await fetchJsonWithTimeout(
    `/api/v1/series?id=${encodeURIComponent(seriesId)}`,
    12_000
  )) as {
    ok: boolean;
    seriesId: string;
    source: DataBrainProviderId;
    fetchedAt: number;
    points: { timeMs: number; value: number; label?: string }[];
    meta: Record<string, unknown>;
    error?: string;
  };
  if (!res.ok) throw new Error(res.error || 'Seri alınamadı');
  return res;
}

export async function listDatasetsClient(): Promise<DatasetManifestRecord[]> {
  const res = (await fetchJsonWithTimeout('/api/v1/datasets', 8_000)) as {
    ok: boolean;
    datasets: DatasetManifestRecord[];
  };
  return res.datasets ?? [];
}

export async function ingestDatasetClient(payload: {
  symbol: string;
  timeframe: Timeframe;
  month?: string;
  mode: 'ARCHIVE_ZIP' | 'REST_PAGINATED';
  market: 'futures_um' | 'spot';
  bars?: number;
}): Promise<{ manifest: DatasetManifestRecord; candles: DataBrainCandle[] }> {
  return postJsonApi('/api/v1/datasets/ingest', payload, 24_000);
}

export async function importCsvDatasetClient(payload: {
  symbol: string;
  timeframe: Timeframe;
  csvText: string;
  label?: string;
}): Promise<{ manifest: DatasetManifestRecord; candles: DataBrainCandle[] }> {
  return postJsonApi('/api/v1/datasets/import-csv', payload, 15_000);
}

export async function loadDatasetClient(id: string): Promise<{
  manifest: DatasetManifestRecord;
  candles: DataBrainCandle[];
}> {
  const res = (await fetchJsonWithTimeout(`/api/v1/datasets/${encodeURIComponent(id)}`, 10_000)) as {
    ok: boolean;
    manifest: DatasetManifestRecord;
    candles: DataBrainCandle[];
  };
  return res;
}

export async function analyzeChartScreenshotClient(payload: {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  base64Data: string;
  symbolHint?: string;
  timeframeHint?: string;
}): Promise<ChartVisionResult> {
  return postJsonApi('/api/v1/vision/chart-read', payload, 28_000);
}

// =============================================================================
// QUANT INTELLIGENCE — Multi-Timeframe Spot / Futures Real Data Loaders
// =============================================================================

export const QUANT_PROFILE_TIMEFRAMES: Record<
  QuantProfile,
  { trend: QuantTimeframe[]; setup: QuantTimeframe[]; trigger: QuantTimeframe[]; all: QuantTimeframe[] }
> = {
  scalp: {
    trend: ['1h', '30m'],
    setup: ['5m', '3m'],
    trigger: ['1m'],
    all: ['1h', '30m', '5m', '3m', '1m'],
  },
  intraday: {
    trend: ['4h', '2h', '1h'],
    setup: ['30m', '15m'],
    trigger: ['5m'],
    all: ['4h', '2h', '1h', '30m', '15m', '5m'],
  },
  swing: {
    trend: ['1w', '1d', '12h'],
    setup: ['6h', '4h'],
    trigger: ['2h', '1h'],
    all: ['1w', '1d', '12h', '6h', '4h', '2h', '1h'],
  },
};

export function getQuantIntervalSeconds(tf: QuantTimeframe): number {
  switch (tf) {
    case '1m':
      return 60;
    case '3m':
      return 180;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '2h':
      return 7200;
    case '4h':
      return 14400;
    case '6h':
      return 21600;
    case '12h':
      return 43200;
    case '1d':
      return 86400;
    case '1w':
      return 604800;
  }
}

export function validateAndNormalizeQuantCandles(rawCandles: Candle[], tf: QuantTimeframe): Candle[] {
  const intervalSec = getQuantIntervalSeconds(tf);
  const nowSec = Math.floor(Date.now() / 1000);
  const map = new Map<number, Candle>();

  for (const c of rawCandles) {
    if (
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      !Number.isFinite(c.volume) ||
      c.open <= 0 ||
      c.close <= 0 ||
      c.high < Math.max(c.open, c.close) ||
      c.low > Math.min(c.open, c.close) ||
      c.volume < 0
    ) {
      continue;
    }
    map.set(c.time, { ...c, isClosed: c.time + intervalSec <= nowSec });
  }

  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

function mapQuantTfToBybit(tf: QuantTimeframe): string {
  switch (tf) {
    case '1m':
      return '1';
    case '3m':
      return '3';
    case '5m':
      return '5';
    case '15m':
      return '15';
    case '30m':
      return '30';
    case '1h':
      return '60';
    case '2h':
      return '120';
    case '4h':
      return '240';
    case '6h':
      return '360';
    case '12h':
      return '720';
    case '1d':
      return 'D';
    case '1w':
      return 'W';
  }
}

function mapQuantTfToOkx(tf: QuantTimeframe): string {
  switch (tf) {
    case '1m':
      return '1m';
    case '3m':
      return '3m';
    case '5m':
      return '5m';
    case '15m':
      return '15m';
    case '30m':
      return '30m';
    case '1h':
      return '1H';
    case '2h':
      return '2H';
    case '4h':
      return '4H';
    case '6h':
      return '6H';
    case '12h':
      return '12H';
    case '1d':
      return '1D';
    case '1w':
      return '1W';
  }
}

export interface QuantTfFetchResult {
  timeframe: QuantTimeframe;
  candles: Candle[];
  source: string;
  exchange: string;
  fetchedAtMs: number;
  latencyMs: number;
  error?: string;
  referenceClose?: number | null;
  referenceExchange?: string | null;
}

export async function fetchQuantKlines(
  symbol: string,
  tf: QuantTimeframe,
  marketType: QuantMarketType,
  limit = 650
): Promise<QuantTfFetchResult> {
  const t0 = performance.now();
  const cleanSym = symbol.toUpperCase().trim();

  if (marketType === 'dex') {
    return {
      timeframe: tf,
      candles: [],
      source: 'DEX Provider Unavailable',
      exchange: 'UNKNOWN',
      fetchedAtMs: Date.now(),
      latencyMs: Math.round(performance.now() - t0),
      error: 'DEX havuz, holder ve kontrat güvenlik akışı yapılandırılmamış (NO TRADE).',
    };
  }

  const isSpot = marketType === 'spot';
  const binanceHosts = isSpot
    ? ['api.binance.com', 'api1.binance.com', 'api2.binance.com', 'api3.binance.com']
    : ['fapi.binance.com', 'fapi1.binance.com', 'fapi2.binance.com', 'fapi3.binance.com'];
  const klinePath = isSpot ? '/api/v3/klines' : '/fapi/v1/klines';
  const clampedLimit = Math.max(50, Math.min(1000, limit));

  let primaryCandles: Candle[] = [];
  let primarySource = '';
  let primaryExchange = 'Binance';
  let lastError = 'DATA UNAVAILABLE';

  for (let i = 0; i < binanceHosts.length; i++) {
    const host = binanceHosts[i];
    try {
      const url = `https://${host}${klinePath}?symbol=${encodeURIComponent(
        cleanSym
      )}&interval=${tf}&limit=${clampedLimit}`;
      const { data } = await resilientFetchJson(
        url,
        tf === '1m' ? 3500 : tf === '3m' || tf === '5m' ? 6000 : 12000,
        isSpot ? 'Binance Spot' : 'Binance Futures'
      );
      if (Array.isArray(data) && data.length > 0) {
        const parsed: Candle[] = data.map((row: unknown[]) => {
          const takerBuy = Number(row[9]);
          return {
            time: Math.floor(Number(row[0]) / 1000),
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: Number(row[5]),
            quoteVolume: Number(row[7]),
            takerBuyBaseVolume: Number.isFinite(takerBuy) ? takerBuy : undefined,
            hasRealTakerFlow: Number.isFinite(takerBuy),
            isClosed: true,
          };
        });
        primaryCandles = validateAndNormalizeQuantCandles(parsed, tf);
        primarySource = isSpot ? `Binance Spot (${host})` : `Binance Futures (${host})`;
        primaryExchange = isSpot ? 'Binance Spot' : 'Binance Futures';
        break;
      }
    } catch (e) {
      lastError = e instanceof Error ? e.message : 'Binance API hatası';
    }
  }

  // Fallback to Bybit if Binance failed
  if (primaryCandles.length === 0) {
    try {
      const cat = isSpot ? 'spot' : 'linear';
      const bybitTf = mapQuantTfToBybit(tf);
      const url = `https://api.bybit.com/v5/market/kline?category=${cat}&symbol=${encodeURIComponent(
        cleanSym
      )}&interval=${bybitTf}&limit=${Math.min(clampedLimit, 1000)}`;
      const { data } = await resilientFetchJson(url, 8000, `Bybit ${isSpot ? 'Spot' : 'Linear'}`);
      const list = (data as { result?: { list?: string[][] } })?.result?.list;
      if (Array.isArray(list) && list.length > 0) {
        const parsed: Candle[] = list.map((row) => ({
          time: Math.floor(Number(row[0]) / 1000),
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5]),
          quoteVolume: Number(row[6]),
          hasRealTakerFlow: false,
          isClosed: true,
        }));
        primaryCandles = validateAndNormalizeQuantCandles(parsed, tf);
        primarySource = isSpot ? 'Bybit Spot v5' : 'Bybit Linear v5';
        primaryExchange = isSpot ? 'Bybit Spot' : 'Bybit Linear';
      }
    } catch (e) {
      lastError = e instanceof Error ? e.message : lastError;
    }
  }

  // Fallback to OKX if still empty
  if (primaryCandles.length === 0) {
    try {
      const base = cleanSym.replace(/USDT$/, '');
      const instId = isSpot ? `${base}-USDT` : `${base}-USDT-SWAP`;
      const okxBar = mapQuantTfToOkx(tf);
      const url = `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(
        instId
      )}&bar=${okxBar}&limit=${Math.min(clampedLimit, 300)}`;
      const { data } = await resilientFetchJson(url, 8000, `OKX ${isSpot ? 'Spot' : 'Swap'}`);
      const list = (data as { data?: string[][] })?.data;
      if (Array.isArray(list) && list.length > 0) {
        const parsed: Candle[] = list.map((row) => ({
          time: Math.floor(Number(row[0]) / 1000),
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5]),
          hasRealTakerFlow: false,
          isClosed: true,
        }));
        primaryCandles = validateAndNormalizeQuantCandles(parsed, tf);
        primarySource = isSpot ? 'OKX Spot v5' : 'OKX Swap v5';
        primaryExchange = isSpot ? 'OKX Spot' : 'OKX Swap';
      }
    } catch (e) {
      lastError = e instanceof Error ? e.message : lastError;
    }
  }

  if (primaryCandles.length === 0) {
    return {
      timeframe: tf,
      candles: [],
      source: 'DATA UNAVAILABLE',
      exchange: 'UNKNOWN',
      fetchedAtMs: Date.now(),
      latencyMs: Math.round(performance.now() - t0),
      error: `DATA UNAVAILABLE (${lastError})`,
    };
  }

  return {
    timeframe: tf,
    candles: primaryCandles,
    source: primarySource,
    exchange: primaryExchange,
    fetchedAtMs: Date.now(),
    latencyMs: Math.round(performance.now() - t0),
  };
}

export async function fetchCrossVenueReferenceClose(
  symbol: string,
  tf: QuantTimeframe,
  marketType: QuantMarketType
): Promise<{ close: number | null; exchange: string | null }> {
  if (marketType === 'dex') return { close: null, exchange: null };
  const cleanSym = symbol.toUpperCase().trim();
  const isSpot = marketType === 'spot';
  try {
    const cat = isSpot ? 'spot' : 'linear';
    const bybitTf = mapQuantTfToBybit(tf);
    const url = `https://api.bybit.com/v5/market/kline?category=${cat}&symbol=${encodeURIComponent(
      cleanSym
    )}&interval=${bybitTf}&limit=4`;
    const { data } = await resilientFetchJson(url, 8000, 'Bybit Ref');
    const list = (data as { result?: { list?: string[][] } })?.result?.list;
    if (Array.isArray(list) && list.length >= 2) {
      const parsed: Candle[] = list.map((row) => ({
        time: Math.floor(Number(row[0]) / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
        isClosed: true,
      }));
      const norm = validateAndNormalizeQuantCandles(parsed, tf).filter((c) => c.isClosed);
      const last = norm[norm.length - 1];
      return {
        close: last ? last.close : null,
        exchange: isSpot ? 'Bybit Spot' : 'Bybit Linear',
      };
    }
  } catch {
    // ignore optional ref failure
  }
  return { close: null, exchange: null };
}

export async function fetchQuantProfileBundle(
  symbol: string,
  profile: QuantProfile,
  marketType: QuantMarketType
): Promise<{
  frames: Partial<Record<QuantTimeframe, QuantTfFetchResult>>;
  referenceClose: number | null;
  referenceExchange: string | null;
}> {
  const spec = QUANT_PROFILE_TIMEFRAMES[profile];
  const triggerPrimary = spec.trigger[0];
  const setupPrimary = spec.setup[0];

  const [tfResults, refResult] = await Promise.all([
    Promise.all(
      spec.all.map((tf) => {
        const limit =
          tf === triggerPrimary || tf === setupPrimary || spec.setup.includes(tf) ? 900 : 420;
        return fetchQuantKlines(symbol, tf, marketType, limit);
      })
    ),
    fetchCrossVenueReferenceClose(symbol, setupPrimary, marketType),
  ]);

  const frames: Partial<Record<QuantTimeframe, QuantTfFetchResult>> = {};
  for (const res of tfResults) {
    frames[res.timeframe] = res;
  }

  return {
    frames,
    referenceClose: refResult.close,
    referenceExchange: refResult.exchange,
  };
}


