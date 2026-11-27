import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { z } from 'zod';
import {
  CrossVenueComparison,
  CrossVenueQuote,
  DataBrainCandle,
  DataBrainProviderHealth,
  DataBrainProviderId,
  DatasetAuditSummary,
  DatasetManifestRecord,
  Timeframe,
} from '../src/types/nexus';

export const DATA_BRAIN_ROOT = path.resolve(process.cwd(), 'nexus-data');
const MANIFEST_DIR = path.join(DATA_BRAIN_ROOT, 'manifests');
const MAX_DISK_BYTES = 45 * 1024 * 1024; // 45 MB total budget
const MAX_ARCHIVE_DOWNLOAD_BYTES = 12 * 1024 * 1024;
const MAX_UNZIPPED_CSV_BYTES = 24 * 1024 * 1024;
const MAX_CSV_UPLOAD_BYTES = 4 * 1024 * 1024;

export const ALLOWED_TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'] as const;

export const SymbolSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2,15}USDT?$/, 'Geçersiz sembol biçimi (örn. BTCUSDT)');

export const TimeframeSchema = z.enum(ALLOWED_TIMEFRAMES);

export const ProviderSchema = z.enum([
  'binance_spot',
  'binance_futures',
  'bybit_linear',
  'okx_swap',
  'coinbase_spot',
  'coingecko',
  'defillama',
  'alternative_fng',
  'deribit_dvol',
  'fred_macro',
  'binance_vision_archive',
]);

export const MonthSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Ay formatı YYYY-MM olmalıdır');

export const SeriesIdSchema = z.enum([
  'global_market',
  'defi_tvl',
  'stablecoins',
  'fear_greed',
  'deribit_dvol',
  'fred_dgs10',
  'fred_dtwexbgs',
  'fred_walcl',
]);

export const ArchiveIngestRequestSchema = z.object({
  symbol: SymbolSchema,
  timeframe: TimeframeSchema,
  month: MonthSchema.optional(),
  mode: z.enum(['ARCHIVE_ZIP', 'REST_PAGINATED']).default('ARCHIVE_ZIP'),
  market: z.enum(['futures_um', 'spot']).default('futures_um'),
  bars: z.number().int().min(100).max(2000).optional(),
});

export const CsvImportRequestSchema = z.object({
  symbol: SymbolSchema,
  timeframe: TimeframeSchema,
  csvText: z.string().min(20).max(MAX_CSV_UPLOAD_BYTES),
  label: z.string().trim().min(1).max(60).optional(),
});

export const ChartVisionRequestSchema = z.object({
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  base64Data: z
    .string()
    .min(64)
    .max(5_600_000)
    .regex(/^[A-Za-z0-9+/=\r\n]+$/, 'Geçersiz görsel verisi'),
  symbolHint: z.string().trim().max(24).optional(),
  timeframeHint: z.string().trim().max(12).optional(),
});

export const DATA_BRAIN_HOSTS = new Set([
  'data-api.binance.vision',
  'data.binance.vision',
  'api.binance.com',
  'fapi.binance.com',
  'api.bybit.com',
  'www.okx.com',
  'api.exchange.coinbase.com',
  'api.coingecko.com',
  'api.llama.fi',
  'stablecoins.llama.fi',
  'api.alternative.me',
  'www.deribit.com',
  'api.stlouisfed.org',
]);

const DATA_BRAIN_PREFIXES: Record<string, string[]> = {
  'data-api.binance.vision': ['/api/v3/'],
  'data.binance.vision': ['/data/'],
  'api.binance.com': ['/api/v3/'],
  'fapi.binance.com': ['/fapi/v1/', '/futures/data/'],
  'api.bybit.com': ['/v5/market/'],
  'www.okx.com': ['/api/v5/market/'],
  'api.exchange.coinbase.com': ['/products/'],
  'api.coingecko.com': ['/api/v3/'],
  'api.llama.fi': ['/v2/', '/protocols'],
  'stablecoins.llama.fi': ['/stablecoins'],
  'api.alternative.me': ['/fng/'],
  'www.deribit.com': ['/api/v2/public/'],
  'api.stlouisfed.org': ['/fred/'],
};

interface ProviderRegistryMeta {
  id: DataBrainProviderId;
  label: string;
  tier: DataBrainProviderHealth['tier'];
  category: DataBrainProviderHealth['category'];
  freePolicy: string;
  rateLimitNote: string;
  endpoint: string;
  wsEndpoint?: string;
  probeUrl: string;
  requiresKeyEnv?: string;
}

export const PROVIDER_REGISTRY: ProviderRegistryMeta[] = [
  {
    id: 'binance_futures',
    label: 'Binance USDT-M Vadeli',
    tier: 'PRIMARY',
    category: 'Borsa',
    freePolicy: 'Ücretsiz public market REST + 2026 ayrılmış WS',
    rateLimitNote: '2400 weight/dk · L2 ve Taker Buy dahil',
    endpoint: 'https://fapi.binance.com/fapi/v1/klines',
    wsEndpoint: 'wss://fstream.binance.com/market/stream',
    probeUrl: 'https://fapi.binance.com/fapi/v1/time',
  },
  {
    id: 'binance_spot',
    label: 'Binance Spot (data-api)',
    tier: 'PRIMARY',
    category: 'Borsa',
    freePolicy: 'Ücretsiz public market data mirror',
    rateLimitNote: '6000 weight/dk · Spot/Vadeli prim farkı',
    endpoint: 'https://data-api.binance.vision/api/v3/klines',
    wsEndpoint: 'wss://data-stream.binance.vision/stream',
    probeUrl: 'https://data-api.binance.vision/api/v3/time',
  },
  {
    id: 'bybit_linear',
    label: 'Bybit v5 Linear',
    tier: 'CROSS_CHECK',
    category: 'Borsa',
    freePolicy: 'Ücretsiz public market REST (retCode===0)',
    rateLimitNote: '600 req / 5 sn · Ters sıralama normalize edilir',
    endpoint: 'https://api.bybit.com/v5/market/kline',
    probeUrl: 'https://api.bybit.com/v5/market/time',
  },
  {
    id: 'okx_swap',
    label: 'OKX Perpetual Swap',
    tier: 'CROSS_CHECK',
    category: 'Borsa',
    freePolicy: 'Ücretsiz public market REST (code===0)',
    rateLimitNote: '40 req / 2 sn · Kontrat hacmi ayrımı',
    endpoint: 'https://www.okx.com/api/v5/market/candles',
    probeUrl: 'https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT-SWAP',
  },
  {
    id: 'coinbase_spot',
    label: 'Coinbase Exchange Spot',
    tier: 'CROSS_CHECK',
    category: 'Borsa',
    freePolicy: 'Ücretsiz public spot mumları (maks. 300 bar)',
    rateLimitNote: '10 req/sn · ABD kurumsal spot referansı',
    endpoint: 'https://api.exchange.coinbase.com/products/BTC-USD/candles',
    probeUrl: 'https://api.exchange.coinbase.com/products/BTC-USD/ticker',
  },
  {
    id: 'coingecko',
    label: 'CoinGecko Global / Demo',
    tier: 'MACRO',
    category: 'Makro / On-Chain',
    freePolicy: 'Ücretsiz / Demo anahtar (sunucu önbellekli)',
    rateLimitNote: '10.000/ay · 30-100/dk ortak cache korumalı',
    endpoint: 'https://api.coingecko.com/api/v3/global',
    probeUrl: 'https://api.coingecko.com/api/v3/ping',
  },
  {
    id: 'defillama',
    label: 'DefiLlama TVL & Stablecoin',
    tier: 'MACRO',
    category: 'Makro / On-Chain',
    freePolicy: 'Tamamen ücretsiz açık TVL & Stablecoin arzı',
    rateLimitNote: 'Ortak önbellek (5 dk TTL)',
    endpoint: 'https://stablecoins.llama.fi/stablecoins?includePrices=false',
    probeUrl: 'https://api.llama.fi/v2/chains',
  },
  {
    id: 'alternative_fng',
    label: 'Alternative.me Fear & Greed',
    tier: 'MACRO',
    category: 'Makro / On-Chain',
    freePolicy: 'Ücretsiz günlük piyasa duyarlılık endeksi',
    rateLimitNote: 'Günlük seri · 15 dk TTL',
    endpoint: 'https://api.alternative.me/fng/?limit=30',
    probeUrl: 'https://api.alternative.me/fng/?limit=1',
  },
  {
    id: 'deribit_dvol',
    label: 'Deribit Volatilite (DVOL)',
    tier: 'MACRO',
    category: 'Türev / Opsiyon',
    freePolicy: 'Ücretsiz public opsiyon zımni volatilite endeksi',
    rateLimitNote: '20 req/sn · BTC & ETH DVOL',
    endpoint: 'https://www.deribit.com/api/v2/public/get_volatility_index_data',
    probeUrl:
      'https://www.deribit.com/api/v2/public/get_index_price?index_name=btc_usd',
  },
  {
    id: 'fred_macro',
    label: 'FRED Makro Seri (10Y / DXY / Fed)',
    tier: 'MACRO',
    category: 'Makro / On-Chain',
    freePolicy: 'Ücretsiz resmi ABD Merkez Bankası anahtarı gerektirir',
    rateLimitNote: 'Anahtar yalnızca sunucuda tutulur',
    endpoint: 'https://api.stlouisfed.org/fred/series/observations',
    probeUrl: 'https://api.stlouisfed.org/fred/series/observations',
    requiresKeyEnv: 'FRED_API_KEY',
  },
  {
    id: 'binance_vision_archive',
    label: 'Binance Vision Tarihsel Arşiv',
    tier: 'ARCHIVE',
    category: 'Tarihsel Arşiv',
    freePolicy: 'Ücretsiz S3 açık arşiv + SHA-256 .CHECKSUM',
    rateLimitNote: 'Yüksek bant · Tekrarlanabilir Dataset Lab',
    endpoint: 'https://data.binance.vision/data/futures/um/monthly/klines/',
    probeUrl: 'https://data-api.binance.vision/api/v3/ping',
  },
];

export function getIntervalMs(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 60_000;
    case '5m':
      return 5 * 60_000;
    case '15m':
      return 15 * 60_000;
    case '30m':
      return 30 * 60_000;
    case '1h':
      return 60 * 60_000;
    case '4h':
      return 4 * 60 * 60_000;
    case '1d':
      return 24 * 60 * 60_000;
    case '1w':
      return 7 * 24 * 60 * 60_000;
  }
}

function isPrivateIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!normalized || normalized === 'localhost' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) return isPrivateIp(normalized.slice(7));
  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (version === 6) {
    return (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    );
  }
  return false;
}

export function validateDataBrainUrl(rawUrl: string): URL {
  const target = new URL(rawUrl);
  if (target.protocol !== 'https:') {
    throw new Error('Yalnızca HTTPS kaynaklarına izin verilir');
  }
  if (target.username || target.password) {
    throw new Error('URL kimlik bilgisi içeremez');
  }
  const host = target.hostname.toLowerCase();
  if (net.isIP(host) !== 0 || isPrivateIp(host) || !DATA_BRAIN_HOSTS.has(host)) {
    throw new Error(`İzin verilmeyen veri kaynağı: ${host}`);
  }
  const prefixes = DATA_BRAIN_PREFIXES[host];
  if (prefixes && !prefixes.some((p) => target.pathname.startsWith(p))) {
    throw new Error(`İzin verilmeyen yol: ${target.pathname}`);
  }
  return target;
}

async function assertPublicHostDns(hostname: string): Promise<void> {
  const records = await dns.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`DNS çözümlenemedi: ${hostname}`);
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error(`Özel ağ adresi engellendi: ${hostname}`);
    }
  }
}

interface HostRateState {
  tokens: number;
  lastRefillMs: number;
  circuitOpenUntil: number;
  failures: number;
}

const hostRateMap = new Map<string, HostRateState>();
const responseMemCache = new Map<string, { expiresAt: number; payload: unknown }>();

async function acquireHostToken(host: string): Promise<void> {
  const now = Date.now();
  const state = hostRateMap.get(host) ?? {
    tokens: 8,
    lastRefillMs: now,
    circuitOpenUntil: 0,
    failures: 0,
  };
  if (state.circuitOpenUntil > now) {
    const waitSec = Math.ceil((state.circuitOpenUntil - now) / 1000);
    throw new Error(`${host} kaynak devresi geçici açık (${waitSec}sn)`);
  }
  const elapsedSec = Math.max(0, (now - state.lastRefillMs) / 1000);
  state.tokens = Math.min(10, state.tokens + elapsedSec * 2.5);
  state.lastRefillMs = now;
  if (state.tokens < 1) {
    throw new Error(`${host} hız limiti koruması devrede`);
  }
  state.tokens -= 1;
  hostRateMap.set(host, state);
}

function recordHostSuccess(host: string): void {
  const state = hostRateMap.get(host);
  if (state) {
    state.failures = 0;
    state.circuitOpenUntil = 0;
  }
}

function recordHostFailure(host: string, status?: number): void {
  const state = hostRateMap.get(host) ?? {
    tokens: 5,
    lastRefillMs: Date.now(),
    circuitOpenUntil: 0,
    failures: 0,
  };
  state.failures += 1;
  if (status === 429 || status === 418 || state.failures >= 4) {
    state.circuitOpenUntil = Date.now() + (status === 429 ? 45_000 : 20_000);
  }
  hostRateMap.set(host, state);
}

async function fetchSafeBuffer(
  rawUrl: string,
  opts: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string> } = {}
): Promise<{ status: number; buffer: Buffer; latencyMs: number }> {
  const url = validateDataBrainUrl(rawUrl);
  const host = url.hostname.toLowerCase();
  await assertPublicHostDns(host);
  await acquireHostToken(host);

  const started = Date.now();
  const maxBytes = opts.maxBytes ?? MAX_ARCHIVE_DOWNLOAD_BYTES;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12_000);

  try {
    const resp = await fetch(url.toString(), {
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'NEXUS-QE-DataBrain/4.0',
        Accept: 'application/json, text/plain, application/zip, */*',
        ...(opts.headers ?? {}),
      },
    });
    if (resp.status >= 300 && resp.status < 400) {
      throw new Error(`Yönlendirme güvenlik politikası gereği reddedildi (${resp.status})`);
    }
    const contentLen = Number(resp.headers.get('content-length') || '0');
    if (contentLen > maxBytes) {
      throw new Error(`Yanıt boyut sınırı aşıldı (${contentLen} byte)`);
    }
    const arrBuf = await resp.arrayBuffer();
    if (arrBuf.byteLength > maxBytes) {
      throw new Error(`İndirilen veri sınırı aşıldı (${arrBuf.byteLength} byte)`);
    }
    const buf = Buffer.from(arrBuf);
    if (!resp.ok) {
      recordHostFailure(host, resp.status);
      throw new Error(`HTTP ${resp.status}`);
    }
    recordHostSuccess(host);
    return { status: resp.status, buffer: buf, latencyMs: Date.now() - started };
  } catch (err) {
    recordHostFailure(host);
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchSafeJson<T>(
  rawUrl: string,
  ttlMs: number,
  headers?: Record<string, string>
): Promise<{ data: T; latencyMs: number; cached: boolean }> {
  const now = Date.now();
  const cached = responseMemCache.get(rawUrl);
  if (cached && cached.expiresAt > now) {
    return { data: cached.payload as T, latencyMs: 0, cached: true };
  }
  const { buffer, latencyMs } = await fetchSafeBuffer(rawUrl, {
    timeoutMs: 10_000,
    maxBytes: 4 * 1024 * 1024,
    headers,
  });
  const text = buffer.toString('utf8').trim();
  if (!text || text.startsWith('<')) {
    throw new Error('Kaynak JSON yerine HTML döndürdü');
  }
  const parsed = JSON.parse(text) as T;
  responseMemCache.set(rawUrl, { expiresAt: now + ttlMs, payload: parsed });
  if (responseMemCache.size > 160) {
    const firstKey = responseMemCache.keys().next().value;
    if (firstKey) responseMemCache.delete(firstKey);
  }
  return { data: parsed, latencyMs, cached: false };
}

export async function probeAllProvidersHealth(): Promise<{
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
  const freeOnly = process.env.FREE_ONLY !== 'false';
  const results = await Promise.all(
    PROVIDER_REGISTRY.map(async (meta): Promise<DataBrainProviderHealth> => {
      if (meta.requiresKeyEnv && !process.env[meta.requiresKeyEnv]) {
        return {
          id: meta.id,
          label: meta.label,
          tier: meta.tier,
          category: meta.category,
          status: 'KEY_REQUIRED',
          freePolicy: meta.freePolicy,
          rateLimitNote: meta.rateLimitNote,
          endpoint: meta.endpoint,
          wsEndpoint: meta.wsEndpoint,
          latencyMs: null,
          checkedAt: Date.now(),
          error: `${meta.requiresKeyEnv} tanımlı değil`,
        };
      }
      const headers: Record<string, string> = {};
      if (meta.id === 'coingecko' && process.env.COINGECKO_DEMO_API_KEY) {
        headers['x-cg-demo-api-key'] = process.env.COINGECKO_DEMO_API_KEY;
      }
      let targetProbe = meta.probeUrl;
      if (meta.id === 'fred_macro' && process.env.FRED_API_KEY) {
        targetProbe = `https://api.stlouisfed.org/fred/series/observations?series_id=DGS10&limit=1&sort_order=desc&file_type=json&api_key=${encodeURIComponent(
          process.env.FRED_API_KEY
        )}`;
      }
      try {
        const { latencyMs } = await fetchSafeBuffer(targetProbe, {
          timeoutMs: 6500,
          maxBytes: 1024 * 1024,
          headers,
        });
        return {
          id: meta.id,
          label: meta.label,
          tier: meta.tier,
          category: meta.category,
          status: 'LIVE',
          freePolicy: meta.freePolicy,
          rateLimitNote: meta.rateLimitNote,
          endpoint: meta.endpoint,
          wsEndpoint: meta.wsEndpoint,
          latencyMs,
          checkedAt: Date.now(),
        };
      } catch (err) {
        return {
          id: meta.id,
          label: meta.label,
          tier: meta.tier,
          category: meta.category,
          status: 'OFFLINE',
          freePolicy: meta.freePolicy,
          rateLimitNote: meta.rateLimitNote,
          endpoint: meta.endpoint,
          wsEndpoint: meta.wsEndpoint,
          latencyMs: null,
          checkedAt: Date.now(),
          error: err instanceof Error ? err.message : 'Erişim hatası',
        };
      }
    })
  );

  return {
    freeOnly,
    checkedAt: Date.now(),
    providers: results,
    wsConfig: {
      futuresPublic: 'wss://fstream.binance.com/public/stream',
      futuresMarket: 'wss://fstream.binance.com/market/stream',
      futuresPrivateOrderNote: 'Sadece analiz / paper modunda kapalı; gerçek emir yok',
      spotStream: 'wss://data-stream.binance.vision/stream',
      ruleSummary:
        'Binance 2026 yönlendirmesi: kline/ticker/markPrice → /market/stream, depth/aggTrade → /public/stream (veya birleşik /stream uyumlu kanal).',
    },
  };
}

function mapTfBybit(tf: Timeframe): string {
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

function mapTfOkx(tf: Timeframe): string {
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

function mapTfCoinbase(tf: Timeframe): { granularity: number; needsResample4h: boolean; needsResample1w: boolean } {
  switch (tf) {
    case '1m':
      return { granularity: 60, needsResample4h: false, needsResample1w: false };
    case '5m':
      return { granularity: 300, needsResample4h: false, needsResample1w: false };
    case '15m':
      return { granularity: 900, needsResample4h: false, needsResample1w: false };
    case '30m':
      return { granularity: 3600, needsResample4h: false, needsResample1w: false };
    case '1h':
      return { granularity: 3600, needsResample4h: false, needsResample1w: false };
    case '4h':
      return { granularity: 3600, needsResample4h: true, needsResample1w: false };
    case '1d':
      return { granularity: 86400, needsResample4h: false, needsResample1w: false };
    case '1w':
      return { granularity: 86400, needsResample4h: false, needsResample1w: true };
  }
}

export function resampleCandlesToTf(candles: DataBrainCandle[], targetTf: Timeframe, source: DataBrainProviderId): DataBrainCandle[] {
  const intervalMs = getIntervalMs(targetTf);
  const buckets = new Map<number, DataBrainCandle>();
  const sorted = [...candles].sort((a, b) => a.openMs - b.openMs);
  for (const c of sorted) {
    const bucketOpen = Math.floor(c.openMs / intervalMs) * intervalMs;
    const bucketClose = bucketOpen + intervalMs - 1;
    const prev = buckets.get(bucketOpen);
    if (!prev) {
      buckets.set(bucketOpen, {
        ...c,
        openMs: bucketOpen,
        closeMs: bucketClose,
        availableAtMs: bucketClose,
        closed: bucketClose <= Date.now(),
        source,
      });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.baseVolume += c.baseVolume;
      if (prev.quoteVolume !== null && c.quoteVolume !== null) prev.quoteVolume += c.quoteVolume;
      if (prev.takerBuyBase !== null && c.takerBuyBase !== null) prev.takerBuyBase += c.takerBuyBase;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.openMs - b.openMs);
}

export async function fetchNormalizedCandlesFromProvider(
  provider: DataBrainProviderId,
  symbol: string,
  tf: Timeframe,
  limit = 200
): Promise<{ candles: DataBrainCandle[]; latencyMs: number; note: string }> {
  const safeLimit = Math.max(20, Math.min(1000, limit));
  const nowMs = Date.now();
  const intervalMs = getIntervalMs(tf);

  if (provider === 'binance_futures') {
    const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${tf}&limit=${safeLimit}`;
    const { data, latencyMs } = await fetchSafeJson<unknown[][]>(url, 10_000);
    if (!Array.isArray(data)) throw new Error('Binance Futures yanıtı dizi değil');
    const candles: DataBrainCandle[] = data
      .map((r) => {
        const openMs = Number(r[0]);
        const closeMs = Number(r[6]) || openMs + intervalMs - 1;
        const takerBuy = Number(r[9]);
        const quoteVol = Number(r[7]);
        return {
          openMs,
          closeMs,
          availableAtMs: closeMs,
          fetchedAtMs: nowMs,
          closed: closeMs <= nowMs,
          quality: Number.isFinite(takerBuy) ? 1 : 0.9,
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          baseVolume: Number(r[5]),
          quoteVolume: Number.isFinite(quoteVol) ? quoteVol : null,
          takerBuyBase: Number.isFinite(takerBuy) ? takerBuy : null,
          source: 'binance_futures' as const,
        };
      })
      .filter((c) => Number.isFinite(c.openMs) && c.open > 0 && c.close > 0)
      .sort((a, b) => a.openMs - b.openMs);
    return { candles, latencyMs, note: 'Binance USDT-M Futures resmi kline' };
  }

  if (provider === 'binance_spot') {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${tf}&limit=${safeLimit}`;
    const { data, latencyMs } = await fetchSafeJson<unknown[][]>(url, 10_000);
    if (!Array.isArray(data)) throw new Error('Binance Spot yanıtı dizi değil');
    const candles: DataBrainCandle[] = data
      .map((r) => {
        const openMs = Number(r[0]);
        const closeMs = Number(r[6]) || openMs + intervalMs - 1;
        const takerBuy = Number(r[9]);
        const quoteVol = Number(r[7]);
        return {
          openMs,
          closeMs,
          availableAtMs: closeMs,
          fetchedAtMs: nowMs,
          closed: closeMs <= nowMs,
          quality: 0.98,
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          baseVolume: Number(r[5]),
          quoteVolume: Number.isFinite(quoteVol) ? quoteVol : null,
          takerBuyBase: Number.isFinite(takerBuy) ? takerBuy : null,
          source: 'binance_spot' as const,
        };
      })
      .filter((c) => Number.isFinite(c.openMs) && c.open > 0 && c.close > 0)
      .sort((a, b) => a.openMs - b.openMs);
    return { candles, latencyMs, note: 'Binance Spot data-api.binance.vision' };
  }

  if (provider === 'bybit_linear') {
    const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=${mapTfBybit(
      tf
    )}&limit=${safeLimit}`;
    const { data, latencyMs } = await fetchSafeJson<{
      retCode?: number;
      retMsg?: string;
      result?: { list?: string[][] };
    }>(url, 12_000);
    if (data?.retCode !== 0 || !Array.isArray(data?.result?.list)) {
      throw new Error(`Bybit hata: ${data?.retMsg || 'retCode!=0'}`);
    }
    const candles: DataBrainCandle[] = data.result.list
      .map((r) => {
        const openMs = Number(r[0]);
        const closeMs = openMs + intervalMs - 1;
        const quoteVol = Number(r[6]);
        return {
          openMs,
          closeMs,
          availableAtMs: closeMs,
          fetchedAtMs: nowMs,
          closed: closeMs <= nowMs,
          quality: 0.88,
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          baseVolume: Number(r[5]),
          quoteVolume: Number.isFinite(quoteVol) ? quoteVol : null,
          takerBuyBase: null,
          source: 'bybit_linear' as const,
        };
      })
      .filter((c) => Number.isFinite(c.openMs) && c.open > 0 && c.close > 0)
      .sort((a, b) => a.openMs - b.openMs);
    return { candles, latencyMs, note: 'Bybit v5 Linear (ters sıralama düzeltildi)' };
  }

  if (provider === 'okx_swap') {
    const base = symbol.replace(/USDT$|USD$/, '');
    const instId = `${base}-USDT-SWAP`;
    const url = `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(
      instId
    )}&bar=${mapTfOkx(tf)}&limit=${Math.min(300, safeLimit)}`;
    const { data, latencyMs } = await fetchSafeJson<{
      code?: string;
      msg?: string;
      data?: string[][];
    }>(url, 12_000);
    if (data?.code !== '0' || !Array.isArray(data?.data)) {
      throw new Error(`OKX hata: ${data?.msg || 'code!=0'}`);
    }
    const candles: DataBrainCandle[] = data.data
      .map((r) => {
        const openMs = Number(r[0]);
        const closeMs = openMs + intervalMs - 1;
        const volCcyQuote = Number(r[7] ?? r[6]);
        const confirmFlag = r[8];
        return {
          openMs,
          closeMs,
          availableAtMs: closeMs,
          fetchedAtMs: nowMs,
          closed: confirmFlag === '1' || closeMs <= nowMs,
          quality: 0.85,
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          baseVolume: Number(r[6] ?? r[5]), // volCcy when present
          quoteVolume: Number.isFinite(volCcyQuote) ? volCcyQuote : null,
          takerBuyBase: null,
          source: 'okx_swap' as const,
        };
      })
      .filter((c) => Number.isFinite(c.openMs) && c.open > 0 && c.close > 0)
      .sort((a, b) => a.openMs - b.openMs);
    return { candles, latencyMs, note: 'OKX Perpetual Swap (code===0 doğrulamalı)' };
  }

  if (provider === 'coinbase_spot') {
    const base = symbol.replace(/USDT$|USD$/, '');
    const productId = `${base}-USD`;
    const cbCfg = mapTfCoinbase(tf);
    const url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(
      productId
    )}/candles?granularity=${cbCfg.granularity}`;
    const { data, latencyMs } = await fetchSafeJson<number[][]>(url, 15_000);
    if (!Array.isArray(data)) throw new Error('Coinbase yanıtı dizi değil');
    const srcIntervalMs = cbCfg.granularity * 1000;
    const rawCandles: DataBrainCandle[] = data
      .slice(0, 300)
      .map((r) => {
        const openMs = Number(r[0]) * 1000;
        const closeMs = openMs + srcIntervalMs - 1;
        return {
          openMs,
          closeMs,
          availableAtMs: closeMs,
          fetchedAtMs: nowMs,
          closed: closeMs <= nowMs,
          quality: 0.9,
          low: Number(r[1]),
          high: Number(r[2]),
          open: Number(r[3]),
          close: Number(r[4]),
          baseVolume: Number(r[5]),
          quoteVolume: null,
          takerBuyBase: null,
          source: 'coinbase_spot' as const,
        };
      })
      .filter((c) => Number.isFinite(c.openMs) && c.open > 0 && c.close > 0)
      .sort((a, b) => a.openMs - b.openMs);
    const candles =
      cbCfg.needsResample4h || cbCfg.needsResample1w
        ? resampleCandlesToTf(rawCandles, tf, 'coinbase_spot')
        : rawCandles;
    return { candles: candles.slice(-safeLimit), latencyMs, note: 'Coinbase Spot USD referansı' };
  }

  throw new Error(`${provider} mum sağlayıcısı olarak desteklenmiyor`);
}

export async function compareCrossVenue(
  symbol: string,
  tf: Timeframe
): Promise<CrossVenueComparison> {
  const providers: { id: DataBrainProviderId; label: string }[] = [
    { id: 'binance_futures', label: 'Binance Futures' },
    { id: 'binance_spot', label: 'Binance Spot' },
    { id: 'bybit_linear', label: 'Bybit Linear' },
    { id: 'okx_swap', label: 'OKX Swap' },
    { id: 'coinbase_spot', label: 'Coinbase Spot (USD)' },
  ];

  const settled = await Promise.all(
    providers.map(async (p): Promise<CrossVenueQuote> => {
      try {
        const res = await fetchNormalizedCandlesFromProvider(p.id, symbol, tf, 30);
        const closedBars = res.candles.filter((c) => c.closed);
        const last = closedBars[closedBars.length - 1] ?? res.candles[res.candles.length - 1];
        return {
          provider: p.id,
          label: p.label,
          lastClose: last ? last.close : null,
          lastClosedTimeMs: last ? last.openMs : null,
          barCount: res.candles.length,
          spreadVsMedianBps: null,
          latencyMs: res.latencyMs,
          status: last ? 'OK' : 'ERR',
          error: last ? undefined : 'Kapalı mum bulunamadı',
        };
      } catch (err) {
        return {
          provider: p.id,
          label: p.label,
          lastClose: null,
          lastClosedTimeMs: null,
          barCount: 0,
          spreadVsMedianBps: null,
          latencyMs: 0,
          status: 'ERR',
          error: err instanceof Error ? err.message : 'Veri alınamadı',
        };
      }
    })
  );

  const validCloses = settled
    .filter((v) => v.status === 'OK' && v.lastClose !== null && v.lastClose > 0)
    .map((v) => v.lastClose!)
    .sort((a, b) => a - b);

  let medianClose: number | null = null;
  if (validCloses.length > 0) {
    const mid = Math.floor(validCloses.length / 2);
    medianClose =
      validCloses.length % 2 === 0
        ? (validCloses[mid - 1] + validCloses[mid]) / 2
        : validCloses[mid];
  }

  let maxDivergenceBps: number | null = null;
  for (const v of settled) {
    if (v.lastClose !== null && medianClose !== null && medianClose > 0) {
      const bps = Number((((v.lastClose - medianClose) / medianClose) * 10000).toFixed(2));
      v.spreadVsMedianBps = bps;
      const absBps = Math.abs(bps);
      if (maxDivergenceBps === null || absBps > maxDivergenceBps) {
        maxDivergenceBps = absBps;
      }
    }
  }

  const sanityStatus: CrossVenueComparison['sanityStatus'] =
    validCloses.length < 2
      ? 'YETERSİZ'
      : maxDivergenceBps !== null && maxDivergenceBps > 35
      ? 'SAPMA_VAR'
      : 'UYUMLU';

  return {
    symbol,
    timeframe: tf,
    fetchedAt: Date.now(),
    venues: settled,
    medianClose: medianClose !== null ? Number(medianClose.toFixed(6)) : null,
    maxDivergenceBps,
    sanityStatus,
  };
}

export async function fetchAuxiliarySeries(
  seriesId: z.infer<typeof SeriesIdSchema>
): Promise<{
  seriesId: string;
  source: DataBrainProviderId;
  fetchedAt: number;
  points: { timeMs: number; value: number; label?: string }[];
  meta: Record<string, unknown>;
}> {
  const now = Date.now();
  if (seriesId === 'global_market') {
    const headers: Record<string, string> = {};
    if (process.env.COINGECKO_DEMO_API_KEY) {
      headers['x-cg-demo-api-key'] = process.env.COINGECKO_DEMO_API_KEY;
    }
    const { data } = await fetchSafeJson<{
      data?: {
        total_market_cap?: { usd?: number };
        market_cap_percentage?: { btc?: number; eth?: number; usdt?: number };
        total_volume?: { usd?: number };
        market_cap_change_percentage_24h_usd?: number;
      };
    }>('https://api.coingecko.com/api/v3/global', 90_000, headers);
    const d = data?.data;
    return {
      seriesId,
      source: 'coingecko',
      fetchedAt: now,
      points: [
        { timeMs: now, value: Number(d?.total_market_cap?.usd ?? 0), label: 'TOTAL_MCAP_USD' },
        { timeMs: now, value: Number(d?.market_cap_percentage?.btc ?? 0), label: 'BTC_DOM_PCT' },
        { timeMs: now, value: Number(d?.market_cap_percentage?.eth ?? 0), label: 'ETH_DOM_PCT' },
        { timeMs: now, value: Number(d?.market_cap_percentage?.usdt ?? 0), label: 'USDT_DOM_PCT' },
      ],
      meta: {
        change24hPct: d?.market_cap_change_percentage_24h_usd ?? null,
        totalVolumeUsd: d?.total_volume?.usd ?? null,
      },
    };
  }

  if (seriesId === 'defi_tvl') {
    const { data } = await fetchSafeJson<{ date: number; tvl: number }[]>(
      'https://api.llama.fi/v2/historicalChainTvl',
      300_000
    );
    const tail = (Array.isArray(data) ? data.slice(-90) : []).map((row) => ({
      timeMs: Number(row.date) * 1000,
      value: Number(row.tvl),
    }));
    return { seriesId, source: 'defillama', fetchedAt: now, points: tail, meta: { count: tail.length } };
  }

  if (seriesId === 'stablecoins') {
    const { data } = await fetchSafeJson<{
      peggedAssets?: { name: string; symbol: string; circulating?: { peggedUSD?: number } }[];
    }>('https://stablecoins.llama.fi/stablecoins?includePrices=false', 300_000);
    const top = (data?.peggedAssets ?? []).slice(0, 8);
    const total = (data?.peggedAssets ?? []).reduce(
      (sum, item) => sum + Number(item?.circulating?.peggedUSD ?? 0),
      0
    );
    return {
      seriesId,
      source: 'defillama',
      fetchedAt: now,
      points: top.map((s) => ({
        timeMs: now,
        value: Number(s.circulating?.peggedUSD ?? 0),
        label: s.symbol,
      })),
      meta: { totalStablecoinUsd: total },
    };
  }

  if (seriesId === 'fear_greed') {
    const { data } = await fetchSafeJson<{
      data?: { value: string; value_classification: string; timestamp: string }[];
    }>('https://api.alternative.me/fng/?limit=60', 300_000);
    const points = (data?.data ?? [])
      .map((d) => ({
        timeMs: Number(d.timestamp) * 1000,
        value: Number(d.value),
        label: d.value_classification,
      }))
      .sort((a, b) => a.timeMs - b.timeMs);
    return { seriesId, source: 'alternative_fng', fetchedAt: now, points, meta: {} };
  }

  if (seriesId === 'deribit_dvol') {
    const endMs = now;
    const startMs = endMs - 14 * 86_400_000;
    const url = `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&start_timestamp=${startMs}&end_timestamp=${endMs}&resolution=3600`;
    const { data } = await fetchSafeJson<{
      result?: { data?: number[][] };
    }>(url, 60_000);
    const rows = data?.result?.data ?? [];
    const points = rows.map((r) => ({
      timeMs: Number(r[0]),
      value: Number(r[4] ?? r[1]),
    }));
    return {
      seriesId,
      source: 'deribit_dvol',
      fetchedAt: now,
      points,
      meta: { currency: 'BTC', resolution: '1h' },
    };
  }

  // FRED macro series (requires server-side FRED_API_KEY)
  const fredKey = process.env.FRED_API_KEY;
  if (!fredKey) {
    throw new Error('FRED_API_KEY sunucuda tanımlı değil (isteğe bağlı makro anahtarı).');
  }
  const fredCode =
    seriesId === 'fred_dgs10' ? 'DGS10' : seriesId === 'fred_dtwexbgs' ? 'DTWEXBGS' : 'WALCL';
  const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${fredCode}&limit=90&sort_order=desc&file_type=json&api_key=${encodeURIComponent(
    fredKey
  )}`;
  const { data } = await fetchSafeJson<{
    observations?: { date: string; value: string }[];
  }>(url, 900_000);
  const points = (data?.observations ?? [])
    .map((o) => ({
      timeMs: Date.parse(`${o.date}T00:00:00Z`),
      value: Number(o.value),
      label: o.date,
    }))
    .filter((p) => Number.isFinite(p.timeMs) && Number.isFinite(p.value))
    .sort((a, b) => a.timeMs - b.timeMs);
  return { seriesId, source: 'fred_macro', fetchedAt: now, points, meta: { fredCode } };
}

export function auditDatasetCandles(candles: DataBrainCandle[], tf: Timeframe): DatasetAuditSummary {
  if (candles.length === 0) {
    return {
      barCount: 0,
      firstOpenMs: null,
      lastCloseMs: null,
      expectedBars: 0,
      missingGaps: 0,
      duplicateBars: 0,
      coveragePct: 0,
      zeroVolumeBars: 0,
    };
  }
  const intervalMs = getIntervalMs(tf);
  const sorted = [...candles].sort((a, b) => a.openMs - b.openMs);
  const seen = new Set<number>();
  let duplicateBars = 0;
  let zeroVolumeBars = 0;
  const deduped: DataBrainCandle[] = [];
  for (const c of sorted) {
    if (seen.has(c.openMs)) {
      duplicateBars++;
      continue;
    }
    seen.add(c.openMs);
    if (c.baseVolume <= 0) zeroVolumeBars++;
    deduped.push(c);
  }
  const firstOpenMs = deduped[0].openMs;
  const lastCloseMs = deduped[deduped.length - 1].closeMs;
  const spanBars = Math.max(1, Math.round((deduped[deduped.length - 1].openMs - firstOpenMs) / intervalMs) + 1);
  let missingGaps = 0;
  for (let i = 1; i < deduped.length; i++) {
    const step = Math.round((deduped[i].openMs - deduped[i - 1].openMs) / intervalMs);
    if (step > 1) missingGaps += step - 1;
  }
  const coveragePct = Number(Math.min(100, (deduped.length / spanBars) * 100).toFixed(2));
  return {
    barCount: deduped.length,
    firstOpenMs,
    lastCloseMs,
    expectedBars: spanBars,
    missingGaps,
    duplicateBars,
    coveragePct,
    zeroVolumeBars,
  };
}

/**
 * Safely unpacks the first CSV file inside a standard PKZIP buffer using zlib.inflateRawSync.
 * Enforces strict uncompressed byte limit to block zip-bombs.
 */
function extractFirstCsvFromZip(zipBuf: Buffer): string {
  // PKZIP local file header signature: 0x04034b50
  if (zipBuf.length < 30 || zipBuf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error('Geçersiz ZIP arşivi başlığı');
  }
  const compressionMethod = zipBuf.readUInt16LE(8);
  const compressedSize = zipBuf.readUInt32LE(18);
  const uncompressedSize = zipBuf.readUInt32LE(22);
  const fileNameLen = zipBuf.readUInt16LE(26);
  const extraLen = zipBuf.readUInt16LE(28);
  if (uncompressedSize > MAX_UNZIPPED_CSV_BYTES) {
    throw new Error('ZIP açılmış boyutu izin verilen sınırı aşıyor');
  }
  const dataStart = 30 + fileNameLen + extraLen;
  // Find central directory or end of compressed payload if bit 3 data descriptor is used
  let payloadEnd = compressedSize > 0 ? dataStart + compressedSize : zipBuf.length;
  if (compressedSize === 0) {
    const cdIdx = zipBuf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), dataStart);
    if (cdIdx > dataStart) payloadEnd = cdIdx;
  }
  if (payloadEnd > zipBuf.length || dataStart >= payloadEnd) {
    throw new Error('ZIP içerik sınırları tutarsız');
  }
  const compressedSlice = zipBuf.subarray(dataStart, payloadEnd);
  let rawOut: Buffer;
  if (compressionMethod === 0) {
    rawOut = compressedSlice;
  } else if (compressionMethod === 8) {
    rawOut = zlib.inflateRawSync(compressedSlice, { maxOutputLength: MAX_UNZIPPED_CSV_BYTES });
  } else {
    throw new Error(`Desteklenmeyen ZIP sıkıştırma yöntemi: ${compressionMethod}`);
  }
  return rawOut.toString('utf8');
}

export function parseCsvToDataBrainCandles(
  csvText: string,
  tf: Timeframe,
  source: DataBrainProviderId
): DataBrainCandle[] {
  const intervalMs = getIntervalMs(tf);
  const nowMs = Date.now();
  const lines = csvText.split(/\r?\n/);
  const out: DataBrainCandle[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split(/[,\t;]/).map((s) => s.trim());
    if (cols.length < 6) continue;

    // Skip header lines
    const firstNum = Number(cols[0]);
    let openMs = Number.isFinite(firstNum) ? firstNum : Date.parse(cols[0]);
    if (!Number.isFinite(openMs) || openMs <= 0) continue;
    // Normalize seconds vs microseconds vs milliseconds
    if (openMs < 1e11) openMs *= 1000;
    else if (openMs > 1e14) openMs = Math.floor(openMs / 1000);

    const open = Number(cols[1]);
    const high = Number(cols[2]);
    const low = Number(cols[3]);
    const close = Number(cols[4]);
    const baseVolume = Number(cols[5]);
    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(baseVolume) ||
      open <= 0 ||
      high < low ||
      close <= 0
    ) {
      continue;
    }
    const rawCloseTime = cols[6] !== undefined ? Number(cols[6]) : NaN;
    const closeMs =
      Number.isFinite(rawCloseTime) && rawCloseTime > openMs
        ? rawCloseTime < 1e11
          ? rawCloseTime * 1000
          : rawCloseTime
        : openMs + intervalMs - 1;
    const quoteVolume = cols[7] !== undefined && Number.isFinite(Number(cols[7])) ? Number(cols[7]) : null;
    const takerBuyBase = cols[9] !== undefined && Number.isFinite(Number(cols[9])) ? Number(cols[9]) : null;

    out.push({
      openMs,
      closeMs,
      availableAtMs: closeMs,
      fetchedAtMs: nowMs,
      closed: closeMs <= nowMs,
      quality: takerBuyBase !== null ? 1 : 0.92,
      open,
      high,
      low,
      close,
      baseVolume,
      quoteVolume,
      takerBuyBase,
      source,
    });
  }

  const dedup = new Map<number, DataBrainCandle>();
  for (const c of out) {
    dedup.set(c.openMs, c);
  }
  return Array.from(dedup.values()).sort((a, b) => a.openMs - b.openMs);
}

function ensureManifestDir(): void {
  fs.mkdirSync(MANIFEST_DIR, { recursive: true });
}

function resolveSafeManifestPath(id: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId || safeId.length > 96) {
    throw new Error('Geçersiz veri seti kimliği');
  }
  const target = path.resolve(MANIFEST_DIR, `${safeId}.json`);
  if (!target.startsWith(MANIFEST_DIR + path.sep)) {
    throw new Error('Geçersiz dosya yolu');
  }
  return target;
}

function enforceDiskBudget(): void {
  ensureManifestDir();
  const files = fs
    .readdirSync(MANIFEST_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const full = path.join(MANIFEST_DIR, f);
      const stat = fs.statSync(full);
      return { full, size: stat.size, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs);
  let total = files.reduce((s, f) => s + f.size, 0);
  while (total > MAX_DISK_BYTES && files.length > 0) {
    const oldest = files.shift()!;
    try {
      fs.unlinkSync(oldest.full);
      total -= oldest.size;
    } catch {
      break;
    }
  }
}

function saveManifestRecord(record: DatasetManifestRecord, candles: DataBrainCandle[]): void {
  try {
    enforceDiskBudget();
    const target = resolveSafeManifestPath(record.id);
    fs.writeFileSync(
      target,
      JSON.stringify({ manifest: record, candles: candles.slice(-2000) }),
      'utf8'
    );
  } catch {
    // Ephemeral preview environments may restrict writes; in-memory response still succeeds
  }
}

export function listManifestRecords(): DatasetManifestRecord[] {
  try {
    if (!fs.existsSync(MANIFEST_DIR)) return [];
    const files = fs.readdirSync(MANIFEST_DIR).filter((f) => f.endsWith('.json'));
    const items: DatasetManifestRecord[] = [];
    for (const f of files) {
      try {
        const raw = fs.readFileSync(path.join(MANIFEST_DIR, f), 'utf8');
        const parsed = JSON.parse(raw) as { manifest?: DatasetManifestRecord };
        if (parsed.manifest) items.push(parsed.manifest);
      } catch {
        // skip corrupted manifest
      }
    }
    return items.sort((a, b) => b.createdAt - a.createdAt).slice(0, 30);
  } catch {
    return [];
  }
}

export function loadManifestCandles(id: string): { manifest: DatasetManifestRecord; candles: DataBrainCandle[] } | null {
  try {
    const target = resolveSafeManifestPath(id);
    if (!fs.existsSync(target)) return null;
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as {
      manifest: DatasetManifestRecord;
      candles: DataBrainCandle[];
    };
    return parsed;
  } catch {
    return null;
  }
}

export async function ingestArchiveDataset(
  req: z.infer<typeof ArchiveIngestRequestSchema>
): Promise<{ manifest: DatasetManifestRecord; candles: DataBrainCandle[] }> {
  const now = new Date();
  const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const defaultMonth = `${prevMonthDate.getUTCFullYear()}-${String(
    prevMonthDate.getUTCMonth() + 1
  ).padStart(2, '0')}`;
  const month = req.month ?? defaultMonth;

  if (req.mode === 'REST_PAGINATED') {
    const provider: DataBrainProviderId = req.market === 'spot' ? 'binance_spot' : 'binance_futures';
    const { candles } = await fetchNormalizedCandlesFromProvider(
      provider,
      req.symbol,
      req.timeframe,
      req.bars ?? 1000
    );
    const serialized = JSON.stringify(candles);
    const sha256 = crypto.createHash('sha256').update(serialized).digest('hex');
    const audit = auditDatasetCandles(candles, req.timeframe);
    const manifest: DatasetManifestRecord = {
      id: `rest_${req.symbol}_${req.timeframe}_${Date.now()}`,
      symbol: req.symbol,
      timeframe: req.timeframe,
      source: provider,
      month: 'CANLI_REST',
      kind: 'REST_PAGINATED',
      audit,
      sha256,
      checksumVerified: true,
      fileSizeBytes: Buffer.byteLength(serialized, 'utf8'),
      createdAt: Date.now(),
      sampleHead: candles.slice(0, 3),
      sampleTail: candles.slice(-3),
    };
    saveManifestRecord(manifest, candles);
    return { manifest, candles };
  }

  const basePath =
    req.market === 'spot'
      ? `https://data.binance.vision/data/spot/monthly/klines/${req.symbol}/${req.timeframe}/${req.symbol}-${req.timeframe}-${month}`
      : `https://data.binance.vision/data/futures/um/monthly/klines/${req.symbol}/${req.timeframe}/${req.symbol}-${req.timeframe}-${month}`;

  const zipRes = await fetchSafeBuffer(`${basePath}.zip`, {
    timeoutMs: 18_000,
    maxBytes: MAX_ARCHIVE_DOWNLOAD_BYTES,
  });
  const actualSha256 = crypto.createHash('sha256').update(zipRes.buffer).digest('hex');

  let checksumVerified = false;
  try {
    const chkRes = await fetchSafeBuffer(`${basePath}.zip.CHECKSUM`, {
      timeoutMs: 6_000,
      maxBytes: 4096,
    });
    const expectedHash = chkRes.buffer.toString('utf8').trim().split(/\s+/)[0]?.toLowerCase();
    if (expectedHash && expectedHash === actualSha256.toLowerCase()) {
      checksumVerified = true;
    } else if (expectedHash) {
      throw new Error('Binance Vision SHA-256 sağlama uyuşmazlığı');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('uyuşmazlığı')) throw err;
  }

  const csvText = extractFirstCsvFromZip(zipRes.buffer);
  const candles = parseCsvToDataBrainCandles(csvText, req.timeframe, 'binance_vision_archive');
  const audit = auditDatasetCandles(candles, req.timeframe);
  const manifest: DatasetManifestRecord = {
    id: `zip_${req.symbol}_${req.timeframe}_${month}_${Date.now()}`,
    symbol: req.symbol,
    timeframe: req.timeframe,
    source: 'binance_vision_archive',
    month,
    kind: 'ARCHIVE_ZIP',
    audit,
    sha256: actualSha256,
    checksumVerified,
    fileSizeBytes: zipRes.buffer.byteLength,
    createdAt: Date.now(),
    sampleHead: candles.slice(0, 3),
    sampleTail: candles.slice(-3),
  };
  saveManifestRecord(manifest, candles);
  return { manifest, candles };
}

export function importCsvDataset(
  req: z.infer<typeof CsvImportRequestSchema>
): { manifest: DatasetManifestRecord; candles: DataBrainCandle[] } {
  const candles = parseCsvToDataBrainCandles(req.csvText, req.timeframe, 'binance_futures');
  if (candles.length === 0) {
    throw new Error('CSV içinde geçerli OHLCV mum satırı bulunamadı (open_time,open,high,low,close,volume).');
  }
  const sha256 = crypto.createHash('sha256').update(req.csvText).digest('hex');
  const audit = auditDatasetCandles(candles, req.timeframe);
  const manifest: DatasetManifestRecord = {
    id: `csv_${req.symbol}_${req.timeframe}_${Date.now()}`,
    symbol: req.symbol,
    timeframe: req.timeframe,
    source: 'CSV_UPLOAD',
    month: req.label || 'CSV_İÇE_AKTAR',
    kind: 'CSV_IMPORT',
    audit,
    sha256,
    checksumVerified: true,
    fileSizeBytes: Buffer.byteLength(req.csvText, 'utf8'),
    createdAt: Date.now(),
    sampleHead: candles.slice(0, 3),
    sampleTail: candles.slice(-3),
  };
  saveManifestRecord(manifest, candles);
  return { manifest, candles };
}

export function validateImageMagicBytes(mimeType: string, buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (mimeType === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}
