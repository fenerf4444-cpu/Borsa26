import crypto from 'node:crypto';
import { fetchNormalizedCandlesFromProvider } from '../dataBrain';
import { evaluateSignalEngine } from '../../src/engine/signalEngine';
import { calcEMA, calcRSI, calcSupertrend, candlesToArrays } from '../../src/engine/indicators';
import { computeUtNadarayaCombo } from '../../src/engine/utNadarayaCombo';
import { DEFAULT_SETTINGS, DEFAULT_WEIGHTS } from '../../src/utils/storage';
import { NEXUS_CONFIG } from '../../src/config/nexusConfig';
import { Candle, DataBrainCandle, DerivativesData, SignalAssessment, Timeframe } from '../../src/types/nexus';
import { getSharedMacroContext, SharedMacroContext } from './marketContext';
import { getActiveCalibrationProfile } from './calibrator';

export type EvidenceFamily =
  | 'Trend'
  | 'Momentum'
  | 'Structure'
  | 'Flow'
  | 'Volatility'
  | 'Derivatives'
  | 'Macro'
  | 'Quant';

export interface SnapshotEvidence {
  id: string;
  symbol: string;
  venue: string;
  marketType: 'SPOT' | 'PERP_RESEARCH';
  timeframe: Timeframe;
  family: EvidenceFamily;
  metric: string;
  field: string;
  value: number | string | null;
  unit?: string;
  direction: 'AL' | 'SAT' | 'NÖTR' | 'MISSING';
  observedAt: string;
  availableAt: string;
  fetchedAt: string;
  barCloseAt: string | null;
  confirmedAt: string | null;
  freshness: 'LIVE' | 'DEGRADED' | 'STALE' | 'OFFLINE' | 'UNKNOWN';
  status: 'LIVE' | 'DEGRADED' | 'STALE' | 'OFFLINE';
  source: string;
  isProxy: boolean;
  quality: number;
  sampleSize: number | null;
  configHash: string;
  interpretation: string;
  missingReason?: string;
}

export interface DerivativesTelemetry {
  fundingRate: number | null;
  fundingZScore: number | null;
  fundingSampleSize: number;
  openInterest: number | null;
  openInterestDeltaPct: number | null;
  longShortRatio: number | null;
  takerBuySellRatio: number | null;
  basisPct: number | null;
  observedAt: string | null;
  missing: string[];
}

export interface VerifiedTradePlan {
  direction: 'LONG' | 'SHORT' | 'NO_TRADE';
  entryLow: number | null;
  entryHigh: number | null;
  trigger: string;
  stop: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  grossRR: number | null;
  netRR: number | null;
  expectedValueR: number | null;
  probabilityInterval: string | null;
  calibrationStatus: 'CALIBRATED' | 'UNCALIBRATED';
  invalidation: string;
  costBreakdown: string;
  expiry: string;
}

export interface UtNadarayaSnapshotSummary {
  direction: 'AL' | 'SAT' | 'NÖTR';
  zone: string;
  strength: number;
  headline: string;
  reason: string;
  alignedCount: number;
}

export interface TfDirectionItem {
  tf: Timeframe;
  signal: 'AL' | 'SAT' | 'NÖTR';
  score: number;
}

export interface DecisionSnapshot {
  id: string;
  hash: string;
  strategyVersion: string;
  configHash: string;
  symbol: string;
  venue: string;
  marketType: 'SPOT' | 'PERP_RESEARCH';
  timeframe: Timeframe;
  asOf: string;
  expiresAt: string;
  price: number;
  change24hPct: number | null;
  quoteVolume24hUsdt: number | null;
  spreadBps: number | null;
  closedRvol: number | null;
  openCandleRvolPreview: number | null;
  dataQualityScore: number;
  classification: 'ACTIONABLE_RESEARCH' | 'WATCH' | 'VETOED' | 'DATA_MISSING';
  evidence: SnapshotEvidence[];
  missing: string[];
  vetoes: string[];
  plan: VerifiedTradePlan;
  derivatives: DerivativesTelemetry;
  macroContext: SharedMacroContext;
  assessment: SignalAssessment;
  utNadaraya?: UtNadarayaSnapshotSummary;
  tfSignals?: TfDirectionItem[];
  htfDirections?: {
    tf4h: 'AL' | 'SAT' | 'NÖTR';
    tf1d: 'AL' | 'SAT' | 'NÖTR';
  };
}

export interface PrefetchedSnapshotHint {
  tickerInfo?: {
    lastPrice: number | null;
    change24hPct: number | null;
    quoteVolume24hUsdt: number | null;
    spreadBps: number | null;
    observedAt: string | null;
  };
  skipFullDerivatives?: boolean;
  premiumMark?: {
    fundingRate: number | null;
    basisPct: number | null;
  };
  isScalpScan?: boolean;
  includeMultiTf?: boolean;
}

const snapshotStore = new Map<string, DecisionSnapshot>();
const btcCandleCache = new Map<string, { expiresAt: number; candles: Candle[] }>();
const dailyCandleCache = new Map<string, { expiresAt: number; candles: Candle[] }>();

async function getCachedBtcCandles(
  provider: 'binance_spot' | 'binance_futures',
  timeframe: Timeframe,
  limit = 120
): Promise<Candle[] | undefined> {
  const key = `${provider}_${timeframe}`;
  const now = Date.now();
  const cached = btcCandleCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.candles;
  }
  try {
    const res = await fetchNormalizedCandlesFromProvider(provider, 'BTCUSDT', timeframe, limit);
    const converted = toEngineCandles(res.candles);
    if (converted.length >= 30) {
      btcCandleCache.set(key, { expiresAt: now + 45_000, candles: converted });
      return converted;
    }
  } catch {
    // ignore BTC context failure
  }
  return cached?.candles;
}

async function getCached1DCandles(
  provider: 'binance_spot' | 'binance_futures',
  symbol: string
): Promise<Candle[] | undefined> {
  const key = `${provider}_${symbol}_1d`;
  const now = Date.now();
  const cached = dailyCandleCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.candles;
  }
  try {
    const res = await fetchNormalizedCandlesFromProvider(provider, symbol, '1d', 120);
    const converted = toEngineCandles(res.candles);
    if (converted.length >= 30) {
      if (dailyCandleCache.size > 160) {
        const oldest = dailyCandleCache.keys().next().value;
        if (oldest) dailyCandleCache.delete(oldest);
      }
      dailyCandleCache.set(key, { expiresAt: now + 180_000, candles: converted });
      return converted;
    }
  } catch {
    // ignore 1D context failure
  }
  return cached?.candles;
}

export function getStoredSnapshot(id: string): DecisionSnapshot | undefined {
  return snapshotStore.get(id);
}

export function listRecentSnapshots(limit = 20): DecisionSnapshot[] {
  return Array.from(snapshotStore.values()).slice(-limit).reverse();
}

export function tfDurationMs(tf: Timeframe): number {
  switch (tf) {
    case '1m': return 60_000;
    case '5m': return 300_000;
    case '15m': return 900_000;
    case '30m': return 1_800_000;
    case '1h': return 3_600_000;
    case '4h': return 14_400_000;
    case '1d': return 86_400_000;
    case '1w': return 604_800_000;
  }
}

export function expectedLastClosedBarCloseMs(nowMs: number, tf: Timeframe): number {
  if (tf === '1w') {
    const d = new Date(nowMs);
    const day = d.getUTCDay();
    const diffToMon = (day + 6) % 7;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon);
  }
  const dur = tfDurationMs(tf);
  return Math.floor(nowMs / dur) * dur;
}

function toEngineCandles(items: DataBrainCandle[]): Candle[] {
  return items.map((c) => ({
    time: Math.floor(c.openMs / 1000),
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.baseVolume ?? 0,
    isClosed: c.closed ?? true,
  }));
}

export function computeClosedRvol(candles: Candle[]): { closedRvol: number | null; openPreview: number | null } {
  const closed = candles.filter((c) => c.isClosed !== false);
  if (closed.length < 22) return { closedRvol: null, openPreview: null };

  const lastClosed = closed[closed.length - 1];
  const ref = closed.slice(-21, -1).map((c) => c.volume).sort((a, b) => a - b);
  const median = ref[Math.floor(ref.length / 2)] || 0;
  const closedRvol = median > 0 ? Number((lastClosed.volume / median).toFixed(2)) : null;

  const lastRaw = candles[candles.length - 1];
  let openPreview: number | null = null;
  if (lastRaw && lastRaw.isClosed === false && median > 0) {
    openPreview = Number((lastRaw.volume / median).toFixed(2));
  }
  return { closedRvol, openPreview };
}

export function classifyCandlesFast(candles: Candle[]): { signal: 'AL' | 'SAT' | 'NÖTR'; score: number } {
  const closed = candles.filter((c) => c.isClosed !== false);
  if (closed.length < 30) return { signal: 'NÖTR', score: 50 };
  const arr = candlesToArrays(closed);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const rsi = calcRSI(arr.close, 14);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const idx = arr.n - 1;
  const prevEmaIdx = Math.max(0, idx - 3);
  const rsiVal = rsi[idx] ?? 50;
  const rsiBias = rsiVal >= 56 ? 1 : rsiVal <= 44 ? -1 : 0;
  const emaSlope = ema21[idx] > ema21[prevEmaIdx] ? 1 : ema21[idx] < ema21[prevEmaIdx] ? -1 : 0;
  const raw =
    (arr.close[idx] > ema50[idx] ? 1 : -1) +
    (ema21[idx] > ema50[idx] ? 1 : -1) +
    (arr.close[idx] > ema21[idx] ? 1 : -1) +
    emaSlope +
    rsiBias +
    st.direction[idx] * 2;
  const score = Math.max(5, Math.min(95, Math.round(50 + raw * 6.2)));
  const signal: 'AL' | 'SAT' | 'NÖTR' = raw >= 2 ? 'AL' : raw <= -2 ? 'SAT' : 'NÖTR';
  return { signal, score };
}

const MULTI_TF_LIST: Timeframe[] = ['5m', '15m', '1h', '4h', '1d'];

export async function fetchMultiTimeframeSignals(
  symbol: string,
  marketType: 'SPOT' | 'PERP_RESEARCH',
  existing: Partial<Record<Timeframe, Candle[]>> = {},
  primaryOverride?: { tf: Timeframe; signal: 'AL' | 'SAT' | 'NÖTR'; score: number }
): Promise<TfDirectionItem[]> {
  const provider = marketType === 'SPOT' ? 'binance_spot' : 'binance_futures';
  const results = await Promise.all(
    MULTI_TF_LIST.map(async (tf): Promise<TfDirectionItem> => {
      try {
        if (primaryOverride && primaryOverride.tf === tf) {
          return { tf, signal: primaryOverride.signal, score: primaryOverride.score };
        }
        let tfCandles = existing[tf];
        if (!tfCandles || tfCandles.length < 35) {
          const res = await fetchNormalizedCandlesFromProvider(provider, symbol, tf, 90);
          tfCandles = toEngineCandles(res.candles);
        }
        const cls = classifyCandlesFast(tfCandles);
        return { tf, signal: cls.signal, score: cls.score };
      } catch {
        return { tf, signal: 'NÖTR', score: 50 };
      }
    })
  );
  return results;
}

function formatPricePlain(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p) || p <= 0) return '—';
  if (p >= 1000) return `$${p.toFixed(2)}`;
  if (p >= 10) return `$${p.toFixed(3)}`;
  if (p >= 1) return `$${p.toFixed(4)}`;
  if (p >= 0.01) return `$${p.toFixed(5)}`;
  return `$${p.toFixed(6)}`;
}

function simplifyGateVeto(name: string, detail: string): string {
  const up = `${name} ${detail}`.toUpperCase();
  if (up.includes('RVOL') || up.includes('HACİM')) {
    return 'İşlem hacmi şu an çok zayıf; alıcı ve satıcı ilgisi yeterli değil.';
  }
  if (up.includes('CHOP') || up.includes('YATAY') || up.includes('SIKIŞ')) {
    return 'Piyasa kararsız ve yatay hareket ediyor; net bir yön oluşmadan işlem yapmak riskli.';
  }
  if (up.includes('SPREAD') || up.includes('MAKAS')) {
    return 'Alış ile satış fiyatı arasındaki fark açılmış; işlem maliyeti yüksek.';
  }
  if (up.includes('FUNDING') || up.includes('KALABALIK')) {
    return 'Vadeli tarafta herkes aynı yöne yığılmış; ani ters hareket riski yüksek.';
  }
  if (up.includes('CHASING') || up.includes('AŞIRI')) {
    return 'Fiyat çok hızlı hareket etmiş; bu noktadan peşinden girmek riskli.';
  }
  if (up.includes('MAKRO') || up.includes('EVENT') || up.includes('HABER')) {
    return 'Önemli bir ekonomik veri açıklamasına çok yakın; ani dalgalanma riski var.';
  }
  if (up.includes('CONFIDENCE') || up.includes('SKOR') || up.includes('GÜVEN')) {
    return 'Göstergeler arasında güçlü bir fikir birliği henüz oluşmadı.';
  }
  if (up.includes('KALİTE') || up.includes('VERİ')) {
    return 'Piyasa verisi şu an eksik veya gecikmeli olduğu için temkinli kalınıyor.';
  }
  return 'Risk koruma filtresi şu an beklemeyi daha güvenli görüyor.';
}

async function fetchVenueTickerAndBook(
  symbol: string,
  marketType: 'SPOT' | 'PERP_RESEARCH'
): Promise<{
  lastPrice: number | null;
  change24hPct: number | null;
  quoteVolume24hUsdt: number | null;
  spreadBps: number | null;
  observedAt: string | null;
}> {
  const baseUrl = marketType === 'SPOT' ? 'https://api.binance.com/api/v3' : 'https://fapi.binance.com/fapi/v1';
  try {
    const [tickerRes, bookRes] = await Promise.all([
      fetch(`${baseUrl}/ticker/24hr?symbol=${encodeURIComponent(symbol)}`, { signal: AbortSignal.timeout(5000) }),
      fetch(`${baseUrl}/ticker/bookTicker?symbol=${encodeURIComponent(symbol)}`, { signal: AbortSignal.timeout(5000) }),
    ]);

    let lastPrice: number | null = null;
    let change24hPct: number | null = null;
    let quoteVolume24hUsdt: number | null = null;
    let spreadBps: number | null = null;
    let observedAt: string | null = null;

    if (tickerRes.ok) {
      const t = (await tickerRes.json()) as {
        lastPrice?: string;
        priceChangePercent?: string;
        quoteVolume?: string;
        closeTime?: number;
      };
      lastPrice = Number(t.lastPrice) || null;
      change24hPct = Number.isFinite(Number(t.priceChangePercent)) ? Number(t.priceChangePercent) : null;
      quoteVolume24hUsdt = Number(t.quoteVolume) || null;
      if (t.closeTime) observedAt = new Date(t.closeTime).toISOString();
    }
    if (bookRes.ok) {
      const b = (await bookRes.json()) as { bidPrice?: string; askPrice?: string; time?: number };
      const bid = Number(b.bidPrice);
      const ask = Number(b.askPrice);
      if (bid > 0 && ask >= bid) {
        spreadBps = Number((((ask - bid) / ((ask + bid) / 2)) * 10_000).toFixed(2));
      }
      if (!observedAt && b.time) observedAt = new Date(b.time).toISOString();
    }
    return { lastPrice, change24hPct, quoteVolume24hUsdt, spreadBps, observedAt };
  } catch {
    return { lastPrice: null, change24hPct: null, quoteVolume24hUsdt: null, spreadBps: null, observedAt: null };
  }
}

export async function fetchRealDerivativesTelemetry(symbol: string): Promise<DerivativesTelemetry> {
  const missing: string[] = [];
  let fundingRate: number | null = null;
  let fundingZScore: number | null = null;
  let fundingSampleSize = 0;
  let openInterest: number | null = null;
  let openInterestDeltaPct: number | null = null;
  let longShortRatio: number | null = null;
  let takerBuySellRatio: number | null = null;
  let basisPct: number | null = null;
  let observedAt: string | null = null;

  const [premRes, fundHistRes, oiRes, oiHistRes, lsRes, takerRes] = await Promise.allSettled([
    fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`, { signal: AbortSignal.timeout(4500) }),
    fetch(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${encodeURIComponent(symbol)}&limit=30`, { signal: AbortSignal.timeout(4500) }),
    fetch(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${encodeURIComponent(symbol)}`, { signal: AbortSignal.timeout(4500) }),
    fetch(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${encodeURIComponent(symbol)}&period=5m&limit=12`, { signal: AbortSignal.timeout(4500) }),
    fetch(`https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${encodeURIComponent(symbol)}&period=5m&limit=5`, { signal: AbortSignal.timeout(4500) }),
    fetch(`https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=${encodeURIComponent(symbol)}&period=5m&limit=5`, { signal: AbortSignal.timeout(4500) }),
  ]);

  if (premRes.status === 'fulfilled' && premRes.value.ok) {
    const p = (await premRes.value.json()) as { lastFundingRate?: string; markPrice?: string; indexPrice?: string; time?: number };
    const fr = Number(p.lastFundingRate);
    if (Number.isFinite(fr)) fundingRate = fr;
    const mp = Number(p.markPrice);
    const ip = Number(p.indexPrice);
    if (mp > 0 && ip > 0) basisPct = Number((((mp - ip) / ip) * 100).toFixed(4));
    if (p.time) observedAt = new Date(p.time).toISOString();
  } else {
    missing.push('funding_rate');
  }

  if (fundHistRes.status === 'fulfilled' && fundHistRes.value.ok) {
    const list = (await fundHistRes.value.json()) as Array<{ fundingRate?: string }>;
    const vals = list.map((x) => Number(x.fundingRate)).filter((n) => Number.isFinite(n));
    fundingSampleSize = vals.length;
    if (vals.length >= 5 && fundingRate !== null) {
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
      const std = Math.sqrt(variance);
      fundingZScore = std > 1e-9 ? Number(((fundingRate - mean) / std).toFixed(2)) : 0;
    }
  }
  if (fundingZScore === null) missing.push('funding_z_score');

  if (oiRes.status === 'fulfilled' && oiRes.value.ok) {
    const oi = (await oiRes.value.json()) as { openInterest?: string; time?: number };
    const val = Number(oi.openInterest);
    if (Number.isFinite(val) && val > 0) openInterest = val;
    if (!observedAt && oi.time) observedAt = new Date(oi.time).toISOString();
  } else {
    missing.push('open_interest');
  }

  if (oiHistRes.status === 'fulfilled' && oiHistRes.value.ok) {
    const list = (await oiHistRes.value.json()) as Array<{ sumOpenInterest?: string }>;
    if (list.length >= 2) {
      const first = Number(list[0].sumOpenInterest);
      const last = Number(list[list.length - 1].sumOpenInterest);
      if (first > 0 && last > 0) {
        openInterestDeltaPct = Number((((last - first) / first) * 100).toFixed(2));
      }
    }
  }
  if (openInterestDeltaPct === null) missing.push('oi_delta_pct');

  if (lsRes.status === 'fulfilled' && lsRes.value.ok) {
    const list = (await lsRes.value.json()) as Array<{ longShortRatio?: string }>;
    const last = list[list.length - 1];
    const val = Number(last?.longShortRatio);
    if (Number.isFinite(val) && val > 0) longShortRatio = Number(val.toFixed(2));
  }
  if (longShortRatio === null) missing.push('long_short_ratio');

  if (takerRes.status === 'fulfilled' && takerRes.value.ok) {
    const list = (await takerRes.value.json()) as Array<{ buySellRatio?: string }>;
    const last = list[list.length - 1];
    const val = Number(last?.buySellRatio);
    if (Number.isFinite(val) && val > 0) takerBuySellRatio = Number(val.toFixed(2));
  }
  if (takerBuySellRatio === null) missing.push('taker_buy_sell_ratio');

  return {
    fundingRate,
    fundingZScore,
    fundingSampleSize,
    openInterest,
    openInterestDeltaPct,
    longShortRatio,
    takerBuySellRatio,
    basisPct,
    observedAt,
    missing,
  };
}

export async function buildDecisionSnapshot(
  rawSymbol: string,
  timeframe: Timeframe = '1h',
  marketType: 'SPOT' | 'PERP_RESEARCH' = 'SPOT',
  sharedMacro?: SharedMacroContext,
  prefetched?: PrefetchedSnapshotHint
): Promise<DecisionSnapshot> {
  const symbol = rawSymbol.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'BTCUSDT';
  const provider = marketType === 'SPOT' ? 'binance_spot' : 'binance_futures';
  const venue = marketType === 'SPOT' ? 'Binance Spot' : 'Binance Futures';

  const defaultEmptyDeriv: DerivativesTelemetry = {
    fundingRate: prefetched?.premiumMark?.fundingRate ?? null,
    fundingZScore: null,
    fundingSampleSize: 0,
    openInterest: null,
    openInterestDeltaPct: null,
    longShortRatio: null,
    takerBuySellRatio: null,
    basisPct: prefetched?.premiumMark?.basisPct ?? null,
    observedAt: null,
    missing: marketType === 'SPOT' ? ['not_applicable_spot'] : prefetched?.skipFullDerivatives ? [] : ['derivatives_skipped'],
  };

  const [candleRes, htfRes, candles1DFetched, btcCandlesFetched, tickerInfo, derivatives, macroContext] = await Promise.all([
    fetchNormalizedCandlesFromProvider(provider, symbol, timeframe, 240),
    timeframe !== '4h'
      ? fetchNormalizedCandlesFromProvider(provider, symbol, '4h', 120).catch(() => null)
      : Promise.resolve(null),
    timeframe !== '1d'
      ? getCached1DCandles(provider, symbol)
      : Promise.resolve(undefined),
    symbol !== 'BTCUSDT'
      ? getCachedBtcCandles(provider, timeframe, 120)
      : Promise.resolve(undefined),
    prefetched?.tickerInfo ? Promise.resolve(prefetched.tickerInfo) : fetchVenueTickerAndBook(symbol, marketType),
    !prefetched?.skipFullDerivatives
      ? fetchRealDerivativesTelemetry(symbol)
      : Promise.resolve<DerivativesTelemetry>(defaultEmptyDeriv),
    sharedMacro ? Promise.resolve(sharedMacro) : getSharedMacroContext(),
  ]);

  const candles: Candle[] = toEngineCandles(candleRes.candles);
  const candles4H = timeframe === '4h' ? candles : htfRes?.candles ? toEngineCandles(htfRes.candles) : undefined;
  const candles1D = timeframe === '1d' ? candles : candles1DFetched;
  const closedCandles = candles.filter((c) => c.isClosed !== false);
  const lastClosed = closedCandles[closedCandles.length - 1];
  const price = tickerInfo.lastPrice ?? lastClosed?.close ?? candles[candles.length - 1]?.close ?? 0;

  const engineDerivatives: DerivativesData | null =
    derivatives.fundingRate !== null && derivatives.openInterest !== null
      ? ({
          symbol,
          fundingRate: derivatives.fundingRate,
          fundingRate8hAvg: derivatives.fundingRate,
          fundingZScore: derivatives.fundingZScore ?? 0,
          oiWeightedFunding: derivatives.fundingRate,
          openInterest: derivatives.openInterest,
          openInterestUsd: derivatives.openInterest * price,
          openInterestDeltaPct: derivatives.openInterestDeltaPct ?? 0,
          longShortRatio: derivatives.longShortRatio ?? 1,
          topTraderLongShortRatio: derivatives.longShortRatio ?? 1,
          takerBuySellRatio: derivatives.takerBuySellRatio ?? 1,
          markPrice: price,
          indexPrice: price,
          basisPct: derivatives.basisPct ?? 0,
          bidAskImbalance: 0,
          imbalanceScore: 50,
          liquidationPressure: 'DENGELİ',
          updatedAt: Date.now(),
        } as unknown as DerivativesData)
      : null;

  const activeCalibration = getActiveCalibrationProfile();

  const assessment = evaluateSignalEngine({
    symbol,
    timeframe,
    candles,
    candles4H,
    candles1D,
    btcCandles: symbol === 'BTCUSDT' ? undefined : btcCandlesFetched,
    derivatives: engineDerivatives,
    macro: macroContext.macroDataForEngine,
    weights: activeCalibration.weights || DEFAULT_WEIGHTS,
    params: activeCalibration.indicatorParams || DEFAULT_SETTINGS.indicatorParams,
    confidenceThreshold: activeCalibration.confidenceThreshold || DEFAULT_SETTINGS.confidenceThreshold,
    aggressiveness: DEFAULT_SETTINGS.aggressiveness,
    accountBalanceUsdt: 0,
    riskPerTradePct: 0.5,
    featureFlags: NEXUS_CONFIG.featureFlags,
  });

  // Causal closed-bar UT Bot + Nadaraya-Watson precision check
  let utNadaraya: UtNadarayaSnapshotSummary | undefined;
  if (closedCandles.length >= 30) {
    const combo = computeUtNadarayaCombo({
      candles: closedCandles,
      arr: candlesToArrays(closedCandles),
      derivatives: engineDerivatives,
    });
    utNadaraya = {
      direction: combo.currentDirection,
      zone: combo.currentZone,
      strength: combo.strength,
      headline: combo.headline,
      reason: combo.reason,
      alignedCount: combo.fusionCount ?? 0,
    };
  }

  const now = Date.now();
  const fetchedAt = new Date(now).toISOString();
  const expectedCloseMs = expectedLastClosedBarCloseMs(now, timeframe);
  const lastClosedCloseMs = lastClosed ? lastClosed.time * 1000 + tfDurationMs(timeframe) : 0;
  const barLagSec = lastClosed ? Math.max(0, Math.floor((expectedCloseMs - lastClosedCloseMs) / 1000)) : 99999;

  const maxAllowedLagSec =
    timeframe === '1m' ? 90 : timeframe === '5m' ? 180 : timeframe === '15m' ? 300 : timeframe === '1h' ? 900 : 3600;

  const ttlMs = timeframe === '1m' || timeframe === '5m' ? 120_000 : timeframe === '15m' || timeframe === '1h' ? 300_000 : 900_000;
  const expiresAt = new Date(now + ttlMs).toISOString();
  const barCloseIso = lastClosedCloseMs > 0 ? new Date(lastClosedCloseMs).toISOString() : null;

  const { closedRvol, openPreview } = computeClosedRvol(candles);

  const vetoes: string[] = [];
  const missing: string[] = [...macroContext.missing];
  if (marketType === 'PERP_RESEARCH') {
    for (const m of derivatives.missing) missing.push(m);
  }

  if (closedCandles.length < 60) {
    vetoes.push('Grafikte henüz güvenli bir karar vermek için yeterli geçmiş fiyat verisi yok.');
  }
  if (barLagSec > maxAllowedLagSec) {
    vetoes.push('Fiyat verisi güncel görünmüyor; güncel veri gelene kadar yeni işlem önerilmiyor.');
  }
  if (timeframe === '1m' || timeframe === '5m') {
    if (tickerInfo.spreadBps === null) {
      missing.push('live_spread_bps');
      vetoes.push('Hızlı al-sat için canlı alış/satış makası bilgisi alınamadı; beklemede kalmak daha güvenli.');
    } else if (tickerInfo.spreadBps > 10) {
      vetoes.push('Alış ve satış fiyatı arasındaki fark şu an hızlı işlem için fazla geniş (maliyet yüksek).');
    }
  }

  for (const g of assessment.gates || []) {
    if (g.veto && !g.passed) {
      if (g.name.includes('RVOL') && closedRvol !== null && closedRvol >= 0.4) continue;
      const simpleMsg = simplifyGateVeto(g.name, g.detail);
      if (!vetoes.includes(simpleMsg)) vetoes.push(simpleMsg);
    }
  }

  // Independent Net R/R calculation (single cost deduction)
  const tp = assessment.tradePlan;
  const takerBps = marketType === 'SPOT' ? 10 : 5;
  const slippageBps = NEXUS_CONFIG.costs.baseSlippageBps + (tickerInfo.spreadBps ? tickerInfo.spreadBps * 0.5 : 2);
  const totalRoundTripBps = takerBps * 2 + slippageBps;

  let grossRR: number | null = null;
  let netRR: number | null = null;
  const hasRawPlan = Boolean(tp && tp.direction !== 'BEKLE' && tp.entry > 0 && tp.stopLoss > 0 && tp.tp1 > 0);
  if (hasRawPlan && tp) {
    const grossReward = Math.abs(tp.tp1 - tp.entry);
    const grossRisk = Math.abs(tp.entry - tp.stopLoss);
    const costInPrice = tp.entry * (totalRoundTripBps / 10_000);
    grossRR = grossRisk > 0 ? Number((grossReward / grossRisk).toFixed(2)) : null;
    const netReward = grossReward - costInPrice;
    const netRisk = grossRisk + costInPrice;
    netRR = netRisk > 0 ? Number((netReward / netRisk).toFixed(2)) : null;
  }

  // Cross-filter conflict guard: avoid buying right into upper channel exhaustion or shorting right into bottom bounce
  if (hasRawPlan && tp && utNadaraya) {
    if (tp.direction === 'LONG' && utNadaraya.direction === 'SAT' && utNadaraya.zone === 'ÜST BANT TEPESİ' && utNadaraya.strength >= 72) {
      vetoes.push('Fiyat tepe bölgesine çok yaklaştı ve yorgunluk sinyali veriyor; buradan alım yapmak riskli.');
    } else if (
      tp.direction === 'SHORT' &&
      utNadaraya.direction === 'AL' &&
      utNadaraya.zone === 'ALT BANT DİBİ' &&
      utNadaraya.strength >= 72
    ) {
      vetoes.push('Fiyat dip bölgesine indi ve tepki yükselişi sinyali veriyor; buradan düşüş beklemek riskli.');
    }
  }

  const minRR = prefetched?.isScalpScan ? 1.12 : timeframe === '1m' || timeframe === '5m' ? 1.25 : 1.5;
  if (hasRawPlan && netRR !== null && netRR < minRR) {
    vetoes.push(`Komisyon düştükten sonra beklenen kazanç, alınan riske göre düşük kalıyor (${netRR} kat).`);
  }

  const direction: 'LONG' | 'SHORT' | 'NO_TRADE' =
    vetoes.length > 0 || !hasRawPlan || !tp
      ? 'NO_TRADE'
      : tp.direction === 'LONG'
      ? 'LONG'
      : 'SHORT';

  const atrVal = assessment.keyMetrics?.atr || price * 0.002;
  const halfBand = Math.max(price * 0.0005, Math.min(atrVal * 0.25, price * 0.004));
  const entryRef = tp?.entry || price;

  const stopFmt = formatPricePlain(tp?.stopLoss);
  const costPct = Number((totalRoundTripBps / 100).toFixed(2));

  const plan: VerifiedTradePlan = {
    direction,
    entryLow: direction === 'NO_TRADE' ? null : Number((entryRef - halfBand).toFixed(6)),
    entryHigh: direction === 'NO_TRADE' ? null : Number((entryRef + halfBand).toFixed(6)),
    trigger:
      direction === 'NO_TRADE'
        ? 'Şu an güvenli bir giriş şartı oluşmadı; piyasanın sakinleşip net yön vermesini beklemek en doğrusu.'
        : direction === 'LONG'
        ? `Fiyat ${formatPricePlain(entryRef - halfBand)} - ${formatPricePlain(entryRef + halfBand)} aralığında tutunup alıcılar önde kalırsa kademeli alım düşünülebilir.`
        : `Fiyat ${formatPricePlain(entryRef - halfBand)} - ${formatPricePlain(entryRef + halfBand)} bölgesini aşamazsa düşüş yönlü hareket izlenebilir.`,
    stop: direction === 'NO_TRADE' ? null : tp?.stopLoss ?? null,
    tp1: direction === 'NO_TRADE' ? null : tp?.tp1 ?? null,
    tp2: direction === 'NO_TRADE' ? null : tp?.tp2 ?? null,
    tp3: direction === 'NO_TRADE' ? null : tp?.tp3 ?? null,
    grossRR,
    netRR,
    expectedValueR: null,
    probabilityInterval: null,
    calibrationStatus: 'UNCALIBRATED',
    invalidation:
      direction === 'NO_TRADE'
        ? 'Aktif bir işlem planı yok; koşullar olgunlaşana kadar izlemede kalın.'
        : `Fiyat ${stopFmt} koruma sınırının ${direction === 'LONG' ? 'altında' : 'üstünde'} kalıcı kapanış yaparsa bu fikir geçersiz sayılır.`,
    costBreakdown: `Alış-satış komisyonu ve makas toplamı tahmini %${costPct} civarında hesaplandı.`,
    expiry: expiresAt,
  };

  const completenessScore = Math.max(0.2, 1 - missing.length * 0.08);
  const freshnessScore = barLagSec <= maxAllowedLagSec ? 1 : 0.4;
  const dataQualityScore = Number((completenessScore * 0.5 + freshnessScore * 0.5).toFixed(2));

  const classification: DecisionSnapshot['classification'] =
    closedCandles.length < 60
      ? 'DATA_MISSING'
      : vetoes.length > 0 || direction === 'NO_TRADE'
      ? 'VETOED'
      : assessment.unifiedScore >= 58 || assessment.confidence >= 62
      ? 'ACTIONABLE_RESEARCH'
      : 'WATCH';

  const configHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        strategyVersion: NEXUS_CONFIG.strategyVersion,
        marketType,
        timeframe,
        calibrationVersion: activeCalibration.version,
      })
    )
    .digest('hex')
    .slice(0, 10);

  const obsTime = tickerInfo.observedAt || barCloseIso || fetchedAt;
  const baseEv = {
    symbol,
    venue,
    marketType,
    timeframe,
    observedAt: obsTime,
    availableAt: fetchedAt,
    fetchedAt,
    barCloseAt: barCloseIso,
    confirmedAt: barCloseIso,
    configHash,
  };

  const stDir = assessment.supertrendSignal?.direction || 'NÖTR';
  const utDir = assessment.utBotSignal?.direction || 'NÖTR';
  const nwDir = utNadaraya?.direction || 'NÖTR';

  const trendText =
    stDir === 'AL' && nwDir === 'AL'
      ? 'Kısa ve orta vadeli yön göstergeleri yükselişi destekliyor.'
      : stDir === 'SAT' && nwDir === 'SAT'
      ? 'Yön göstergeleri satış baskısının sürdüğünü gösteriyor.'
      : 'Yön göstergeleri arasında tam bir uyum yok; karar aşamasında.';

  const momDir = assessment.keyMetrics?.rsiDivergence5P?.direction || nwDir;
  const momText =
    assessment.keyMetrics?.rsiDivergence5P?.type && assessment.keyMetrics.rsiDivergence5P.type !== 'YOK'
      ? assessment.keyMetrics.rsiDivergence5P.detail || 'Fiyat hareketinde dönüş işareti var.'
      : utNadaraya
      ? `Fiyat kanalın "${utNadaraya.zone.toLowerCase()}" bölgesinde hareket ediyor.`
      : 'Fiyat gücü normal seviyede ilerliyor.';

  const flowDir =
    closedRvol !== null && closedRvol >= 1.15 ? (stDir === 'AL' || stDir === 'SAT' ? stDir : 'NÖTR') : 'NÖTR';
  const flowText =
    closedRvol === null
      ? 'İşlem hacmi karşılaştırması için yeterli kapanmış veri yok.'
      : closedRvol >= 1.4
      ? `İşlem hacmi son günlerin ortalamasının ${closedRvol} katına çıkmış; piyasada belirgin ilgi var.`
      : closedRvol <= 0.65
      ? 'İşlem hacmi normalin oldukça altında; hareketler zayıf kalabilir.'
      : `İşlem hacmi normal seviyede (ortalamanın ${closedRvol} katı).`;

  const volText =
    assessment.regime === 'CHOP'
      ? 'Fiyat kararsız ve yatay bir aralıkta gidip geliyor, net bir trend henüz yok.'
      : assessment.regime === 'EXPANSION'
      ? 'Fiyat hareketleri normalden daha sert ve hızlı; dikkatli olunmalı.'
      : 'Fiyat düzenli bir eğilim içinde hareket ediyor.';

  const derivText =
    marketType === 'SPOT'
      ? 'Spot işlemde kaldıraç veya fonlama maliyeti bulunmaz.'
      : derivatives.fundingZScore !== null && Math.abs(derivatives.fundingZScore) > 2
      ? 'Vadeli piyasada tek yöne aşırı yığılma var; ani ters dalga riski yüksek.'
      : 'Vadeli piyasa dengeli görünüyor; aşırı kalabalık bir yığılma yok.';

  const evidence: SnapshotEvidence[] = [
    {
      ...baseEv,
      id: 'ev_trend',
      family: 'Trend',
      metric: 'Genel Fiyat Yönü',
      field: 'trend_direction',
      value: stDir === 'AL' ? 'Yukarı eğilimli' : stDir === 'SAT' ? 'Aşağı eğilimli' : 'Kararsız / Yatay',
      direction: stDir,
      freshness: barLagSec <= maxAllowedLagSec ? 'LIVE' : 'STALE',
      status: barLagSec <= maxAllowedLagSec ? 'LIVE' : 'STALE',
      source: provider,
      isProxy: false,
      quality: freshnessScore,
      sampleSize: closedCandles.length,
      interpretation: `${trendText} (${assessment.htfAlignmentLabel || 'Büyük resim incelendi'})`,
    },
    {
      ...baseEv,
      id: 'ev_momentum',
      family: 'Momentum',
      metric: 'Alıcı / Satıcı Gücü',
      field: 'momentum_state',
      value: momDir === 'AL' ? 'Alıcılar güçleniyor' : momDir === 'SAT' ? 'Satıcılar baskın' : 'Dengeli',
      direction: momDir,
      freshness: 'LIVE',
      status: 'LIVE',
      source: 'nexus_momentum_engine',
      isProxy: false,
      quality: freshnessScore,
      sampleSize: closedCandles.length,
      interpretation: momText,
    },
    {
      ...baseEv,
      id: 'ev_structure',
      family: 'Structure',
      metric: 'Risk ve Kazanç Dengesi',
      field: 'structure_levels',
      value: tp && direction !== 'NO_TRADE' ? `Giriş ${formatPricePlain(tp.entry)} · Koruma ${stopFmt} · Hedef ${formatPricePlain(tp.tp1)}` : 'Aktif plan yok',
      direction: direction === 'LONG' ? 'AL' : direction === 'SHORT' ? 'SAT' : 'NÖTR',
      freshness: 'LIVE',
      status: 'LIVE',
      source: 'nexus_structure_atlas',
      isProxy: false,
      quality: freshnessScore,
      sampleSize: closedCandles.length,
      interpretation:
        netRR !== null
          ? `Masraflar düşüldükten sonra olası kazanç, göze alınan riskin ${netRR} katı.`
          : 'Şu an risk-kazanç dengesi uygun görünmüyor.',
    },
    {
      ...baseEv,
      id: 'ev_flow',
      family: 'Flow',
      metric: 'İşlem Hacmi ve Canlılık',
      field: 'flow_liquidity',
      value: closedRvol !== null ? `Ortalamanın ${closedRvol} katı` : 'Veri bekleniyor',
      direction: flowDir,
      freshness: tickerInfo.spreadBps !== null ? 'LIVE' : 'DEGRADED',
      status: tickerInfo.spreadBps !== null ? 'LIVE' : 'DEGRADED',
      source: provider,
      isProxy: false,
      quality: tickerInfo.spreadBps !== null ? 0.95 : 0.6,
      sampleSize: 20,
      interpretation: flowText,
    },
    {
      ...baseEv,
      id: 'ev_volatility',
      family: 'Volatility',
      metric: 'Piyasa Sakinliği / Dalgalanma',
      field: 'volatility_regime',
      value: assessment.regime === 'CHOP' ? 'Yatay / Kararsız' : assessment.regime === 'EXPANSION' ? 'Hızlı Dalgalı' : 'Düzenli Akış',
      direction: 'NÖTR',
      freshness: 'LIVE',
      status: 'LIVE',
      source: 'nexus_regime_engine',
      isProxy: false,
      quality: freshnessScore,
      sampleSize: closedCandles.length,
      interpretation: volText,
    },
    {
      ...baseEv,
      id: 'ev_derivatives',
      family: 'Derivatives',
      metric: 'Piyasa Yoğunluğu',
      field: 'derivatives_crowding',
      value:
        marketType === 'SPOT'
          ? null
          : derivatives.fundingZScore === null
          ? null
          : Math.abs(derivatives.fundingZScore) > 2
          ? 'Aşırı tek yönlü yığılma'
          : 'Dengeli seyir',
      direction:
        marketType === 'SPOT' || derivatives.fundingZScore === null
          ? 'MISSING'
          : derivatives.fundingZScore > 2
          ? 'SAT'
          : derivatives.fundingZScore < -2
          ? 'AL'
          : 'NÖTR',
      freshness: marketType === 'SPOT' ? 'OFFLINE' : derivatives.missing.length === 0 ? 'LIVE' : 'DEGRADED',
      status: marketType === 'SPOT' ? 'OFFLINE' : derivatives.missing.length === 0 ? 'LIVE' : 'DEGRADED',
      source: 'binance_futures_telemetry',
      isProxy: false,
      quality: marketType === 'SPOT' ? 0 : Math.max(0.2, 1 - derivatives.missing.length * 0.2),
      sampleSize: derivatives.fundingSampleSize || null,
      interpretation: derivText,
      missingReason: marketType === 'SPOT' ? 'NOT_APPLICABLE_SPOT' : derivatives.missing.join(', ') || undefined,
    },
    {
      ...baseEv,
      id: 'ev_macro',
      family: 'Macro',
      metric: 'Genel Piyasa Havası',
      field: 'macro_regime',
      value: `Hava: ${macroContext.fearGreedLabel} (${macroContext.fearGreedValue ?? '—'}/100) · BTC Payı: ${macroContext.btcDominancePct ?? '—'}%`,
      direction: macroContext.marketTone === 'RISK_ON' ? 'AL' : macroContext.marketTone === 'RISK_OFF' ? 'SAT' : 'NÖTR',
      freshness: macroContext.sources.length > 0 ? 'LIVE' : 'OFFLINE',
      status: macroContext.sources.length > 0 ? 'LIVE' : 'OFFLINE',
      source: macroContext.sources.join('+') || 'none',
      isProxy: false,
      quality: macroContext.missing.length === 0 ? 0.95 : 0.7,
      sampleSize: macroContext.horizons.daily.barCount || null,
      interpretation: `4 Saatlik: ${macroContext.horizons.fourHour?.direction || '—'} · Günlük: ${macroContext.horizons.daily.direction} · Haftalık: ${macroContext.horizons.weekly.direction}`,
    },
    {
      ...baseEv,
      id: 'ev_quant',
      family: 'Quant',
      metric: 'Genel Uyum Puanı',
      field: 'quant_validation',
      value: `${assessment.unifiedScore}/100 (${assessment.finalClass})`,
      direction: assessment.finalClass.includes('AL') ? 'AL' : assessment.finalClass.includes('SAT') ? 'SAT' : 'NÖTR',
      freshness: 'LIVE',
      status: 'LIVE',
      source: 'nexus_signal_engine',
      isProxy: false,
      quality: 0.5,
      sampleSize: 0,
      interpretation: 'Bu puan göstergelerin şu anki uyumunu ölçer; geleceği kesin olarak garanti etmez.',
    },
  ];

  const hash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        symbol,
        venue,
        marketType,
        timeframe,
        barCloseIso,
        price,
        score: assessment.unifiedScore,
        configHash,
      })
    )
    .digest('hex')
    .slice(0, 16);

  let tfSignals: TfDirectionItem[] | undefined;
  if (prefetched?.includeMultiTf) {
    const primarySignal: 'AL' | 'SAT' | 'NÖTR' =
      assessment.finalClass.includes('AL')
        ? 'AL'
        : assessment.finalClass.includes('SAT')
        ? 'SAT'
        : assessment.directionalEvidence?.actionBias === 'AL'
        ? 'AL'
        : assessment.directionalEvidence?.actionBias === 'SAT'
        ? 'SAT'
        : 'NÖTR';
    tfSignals = await fetchMultiTimeframeSignals(
      symbol,
      marketType,
      {
        [timeframe]: candles,
        ...(candles4H ? { '4h': candles4H } : {}),
        ...(candles1D ? { '1d': candles1D } : {}),
      },
      { tf: timeframe, signal: primarySignal, score: Math.round(assessment.unifiedScore) }
    );
  }

  const id = `snap_${symbol}_${marketType}_${timeframe}_${hash}`;
  const snapshot: DecisionSnapshot = {
    id,
    hash,
    strategyVersion: NEXUS_CONFIG.strategyVersion,
    configHash,
    symbol,
    venue,
    marketType,
    timeframe,
    asOf: fetchedAt,
    expiresAt,
    price,
    change24hPct: tickerInfo.change24hPct,
    quoteVolume24hUsdt: tickerInfo.quoteVolume24hUsdt,
    spreadBps: tickerInfo.spreadBps,
    closedRvol,
    openCandleRvolPreview: openPreview,
    dataQualityScore,
    classification,
    evidence,
    missing: Array.from(new Set(missing)),
    vetoes,
    plan,
    derivatives,
    macroContext,
    assessment,
    utNadaraya,
    tfSignals,
    htfDirections: {
      tf4h: candles4H ? classifyCandlesFast(candles4H).signal : 'NÖTR',
      tf1d: candles1D ? classifyCandlesFast(candles1D).signal : 'NÖTR',
    },
  };

  if (snapshotStore.size > 120) {
    const firstKey = snapshotStore.keys().next().value;
    if (firstKey) snapshotStore.delete(firstKey);
  }
  snapshotStore.set(id, snapshot);
  return snapshot;
}
