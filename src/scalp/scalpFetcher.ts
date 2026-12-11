/**
 * Scalp Tarayıcı — kota dostu Binance Futures mum önbelleği.
 *
 * - Yalnız KAPANMIŞ mum: Binance /klines yanıtının son satırı her zaman oluşan mumdur ve atılır.
 * - Artımlı yenileme: bir (coin, TF) için yeni mum kapanmadıysa istek atılmaz; kapandıysa yalnız
 *   eksik mumlar (limit < 100 ⇒ ağırlık 1) çekilir ve önbelleğe eklenir.
 * - Ağırlık bütçesi: dakikalık kayan pencerede SCALP_WEIGHT_PER_MIN aşılmaz (Binance IP sınırı 2400).
 *   429/418 gelirse Retry-After kadar tüm tarayıcı durur; proxy yanıtındaki X-MBX-USED-WEIGHT-1M
 *   yüksekse bir sonraki dakikaya kadar beklenir.
 * - Taşıma: önce tarayıcıdan doğrudan Binance (sunucuya yük bindirmez, kendi IP kotanızı kullanır);
 *   CORS/ağ engeli olursa oturum boyunca sunucu proxy'sine (/api/proxy) geçilir.
 */

import { Candle, Timeframe } from '../types/nexus';
import { getIntervalSeconds } from '../services/marketData';

export const SCALP_WEIGHT_PER_MIN = 900;
export const SCALP_FETCH_CONCURRENCY = 4;
export const SCALP_MAX_BARS = 499;
const HTF_ONLY_BARS = 99;

export function klineRequestWeight(limit: number): number {
  if (limit < 100) return 1;
  if (limit < 500) return 2;
  if (limit <= 1000) return 5;
  return 10;
}

/** Parses Binance kline rows and drops the forming (last) bar so only closed candles remain. */
export function parseClosedKlines(rows: unknown, tf: Timeframe, nowMs = Date.now()): Candle[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const intervalSec = getIntervalSeconds(tf);
  const out: Candle[] = [];
  // Binance always returns the in-progress bar last; drop it unconditionally (conservative).
  for (let i = 0; i < rows.length - 1; i++) {
    const r = rows[i] as unknown[];
    const time = Math.floor(Number(r[0]) / 1000);
    const open = Number(r[1]);
    const high = Number(r[2]);
    const low = Number(r[3]);
    const close = Number(r[4]);
    const volume = Number(r[5]);
    const closeTimeMs = Number(r[6]);
    if (![time, open, high, low, close, volume].every(Number.isFinite) || open <= 0 || low <= 0) continue;
    // Extra guard against clock skew / odd responses: a bar whose close time is in the future is not closed.
    if (Number.isFinite(closeTimeMs) ? closeTimeMs >= nowMs : (time + intervalSec) * 1000 > nowMs) continue;
    const takerBuy = Number(r[9]);
    out.push({
      time,
      open,
      high: Math.max(open, high, close),
      low: Math.min(open, low, close),
      close,
      volume: Math.max(0, volume),
      quoteVolume: Number(r[7]) || undefined,
      takerBuyBaseVolume: Number.isFinite(takerBuy) ? takerBuy : undefined,
      hasRealTakerFlow: Number.isFinite(takerBuy),
      isClosed: true,
    });
  }
  return out;
}

/** Merges newer closed candles into an existing series (dedupe by open time), keeps the last maxBars. */
export function mergeCandles(existing: Candle[], incoming: Candle[], maxBars = SCALP_MAX_BARS): Candle[] {
  if (incoming.length === 0) return existing;
  const map = new Map<number, Candle>();
  for (const c of existing) map.set(c.time, c);
  for (const c of incoming) map.set(c.time, c);
  const merged = Array.from(map.values()).sort((a, b) => a.time - b.time);
  return merged.length > maxBars ? merged.slice(merged.length - maxBars) : merged;
}

/**
 * How many bars to request for a refresh. 0 = nothing new has closed (no request at all).
 */
export function refreshLimitFor(existing: Candle[] | undefined, tf: Timeframe, wantBars: number, nowMs = Date.now()): number {
  const intervalSec = getIntervalSeconds(tf);
  if (!existing || existing.length === 0) return wantBars + 1; // +1 for the forming bar we drop
  const lastTime = existing[existing.length - 1].time;
  const nowSec = Math.floor(nowMs / 1000);
  // newest bar that has fully closed by now
  const newestClosedOpen = Math.floor(nowSec / intervalSec) * intervalSec - intervalSec;
  const missing = Math.floor((newestClosedOpen - lastTime) / intervalSec);
  if (missing <= 0) return 0;
  if (missing + 3 >= 99) return wantBars + 1;
  return missing + 3;
}

export type ScalpTransport = 'DOGRUDAN' | 'PROXY';

export interface FetcherStats {
  transport: ScalpTransport;
  requests: number;
  weightLastMin: number;
  pausedUntil: number;
  lastError: string | null;
  serverUsedWeight: number | null;
}

class RateLimitedKlineCache {
  private cache = new Map<string, Candle[]>();
  /** Keys fetched at full primary depth (not just the short HTF reference window). */
  private fullDepth = new Set<string>();
  private inflight = new Map<string, Promise<Candle[]>>();
  private weightLog: Array<{ t: number; w: number }> = [];
  private active = 0;
  private waiters: Array<() => void> = [];
  private transport: ScalpTransport = 'DOGRUDAN';
  private pausedUntil = 0;
  private requests = 0;
  private lastError: string | null = null;
  private serverUsedWeight: number | null = null;

  stats(): FetcherStats {
    const now = Date.now();
    return {
      transport: this.transport,
      requests: this.requests,
      weightLastMin: this.weightLog.filter((e) => now - e.t < 60_000).reduce((s, e) => s + e.w, 0),
      pausedUntil: this.pausedUntil,
      lastError: this.lastError,
      serverUsedWeight: this.serverUsedWeight,
    };
  }

  get(symbol: string, tf: Timeframe): Candle[] | undefined {
    return this.cache.get(`${symbol}|${tf}`);
  }

  /** Drops cached series of symbols that left the universe (memory). */
  retainOnly(symbols: Set<string>): void {
    for (const key of Array.from(this.cache.keys())) {
      if (!symbols.has(key.split('|')[0])) {
        this.cache.delete(key);
        this.fullDepth.delete(key);
      }
    }
  }

  async ensure(symbol: string, tf: Timeframe, htfOnly = false): Promise<Candle[]> {
    const key = `${symbol}|${tf}`;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const cached = this.cache.get(key);
    // A short series fetched earlier as an HTF reference is refetched in full when it becomes a primary TF.
    const existing = !htfOnly && cached && !this.fullDepth.has(key) ? undefined : cached;
    const want = htfOnly ? HTF_ONLY_BARS - 1 : SCALP_MAX_BARS - 1;
    // An HTF-only series that is already long (fetched as a primary TF) needs no full refetch.
    const limit = refreshLimitFor(existing, tf, want);
    if (limit === 0 && existing) return existing;
    const job = (async () => {
      try {
        const rows = await this.request(symbol, tf, Math.min(limit, 1000));
        const parsed = parseClosedKlines(rows, tf);
        const merged = mergeCandles(existing ?? [], parsed, Math.max(SCALP_MAX_BARS, existing?.length ?? 0));
        this.cache.set(key, merged);
        if (!htfOnly) this.fullDepth.add(key);
        return merged;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, job);
    return job;
  }

  private async slot(): Promise<void> {
    if (this.active < SCALP_FETCH_CONCURRENCY) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.active++;
  }

  private release(): void {
    this.active--;
    const next = this.waiters.shift();
    if (next) next();
  }

  private async budget(weight: number): Promise<void> {
    for (;;) {
      const now = Date.now();
      if (this.pausedUntil > now) {
        await sleep(this.pausedUntil - now + 50);
        continue;
      }
      this.weightLog = this.weightLog.filter((e) => now - e.t < 60_000);
      const used = this.weightLog.reduce((s, e) => s + e.w, 0);
      if (used + weight <= SCALP_WEIGHT_PER_MIN) {
        this.weightLog.push({ t: now, w: weight });
        return;
      }
      const oldest = this.weightLog[0];
      await sleep(Math.max(250, (oldest ? oldest.t + 60_000 - now : 1000) + 20));
    }
  }

  private async request(symbol: string, tf: Timeframe, limit: number): Promise<unknown> {
    await this.slot();
    try {
      await this.budget(klineRequestWeight(limit));
      const upstream = `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${tf}&limit=${limit}`;
      this.requests++;
      if (this.transport === 'DOGRUDAN') {
        try {
          return await this.fetchJson(upstream, false);
        } catch (err) {
          if ((err as { rateLimited?: boolean }).rateLimited) throw err;
          // CORS / network / geo block ⇒ use the server proxy for the rest of the session
          this.transport = 'PROXY';
        }
      }
      return await this.fetchJson(`/api/proxy?url=${encodeURIComponent(upstream)}`, true);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.release();
    }
  }

  private async fetchJson(url: string, viaProxy: boolean): Promise<unknown> {
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { Accept: 'application/json' } });
    const used = Number(res.headers.get('x-mbx-used-weight-1m'));
    if (Number.isFinite(used) && used > 0) {
      this.serverUsedWeight = used;
      // Leave headroom for the rest of the app on the same IP (limit 2400/min)
      if (used > 1700) this.pausedUntil = Math.max(this.pausedUntil, nextMinuteMs());
    }
    if (res.status === 429 || res.status === 418) {
      const retry = Number(res.headers.get('retry-after') || '30');
      this.pausedUntil = Date.now() + Math.min(Math.max(retry, 5), 300) * 1000;
      throw Object.assign(new Error(`Binance hız sınırı (${res.status}) — ${Math.round((this.pausedUntil - Date.now()) / 1000)} sn bekleniyor`), { rateLimited: true });
    }
    if (!res.ok) throw new Error(`${viaProxy ? 'Proxy' : 'Binance'} HTTP ${res.status}`);
    const text = (await res.text()).trim();
    if (!text || text.startsWith('<')) throw new Error('JSON yerine HTML/boş yanıt');
    return JSON.parse(text);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function nextMinuteMs(): number {
  const now = Date.now();
  return Math.ceil((now + 1) / 60_000) * 60_000 + 500;
}

export const scalpKlineCache = new RateLimitedKlineCache();

/** Live best bid/ask for all USDT-M symbols (one request, weight 5). */
export async function fetchBookTickers(): Promise<Map<string, { bid: number; ask: number }>> {
  const upstream = 'https://fapi.binance.com/fapi/v1/ticker/bookTicker';
  const urls = scalpKlineCache.stats().transport === 'DOGRUDAN'
    ? [upstream, `/api/proxy?url=${encodeURIComponent(upstream)}`]
    : [`/api/proxy?url=${encodeURIComponent(upstream)}`, upstream];
  let lastErr: unknown;
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Array<{ symbol: string; bidPrice: string; askPrice: string }>;
      const map = new Map<string, { bid: number; ask: number }>();
      for (const row of Array.isArray(data) ? data : []) {
        const bid = Number(row.bidPrice);
        const ask = Number(row.askPrice);
        if (bid > 0 && ask > 0 && ask >= bid) map.set(row.symbol, { bid, ask });
      }
      return map;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('bookTicker alınamadı');
}
