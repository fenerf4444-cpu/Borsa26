import crypto from 'node:crypto';
import { fetchNormalizedCandlesFromProvider } from '../dataBrain';
import { evaluateSignalEngine } from '../../src/engine/signalEngine';
import { DEFAULT_SETTINGS, DEFAULT_WEIGHTS } from '../../src/utils/storage';
import { NEXUS_CONFIG } from '../../src/config/nexusConfig';
import { Candle, DataBrainCandle, DerivativesData, SignalAssessment, Timeframe } from '../../src/types/nexus';
import { getSharedMacroContext, SharedMacroContext } from './marketContext';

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
}

const snapshotStore = new Map<string, DecisionSnapshot>();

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
    // Binance 1w candles open Monday 00:00 UTC
    const d = new Date(nowMs);
    const day = d.getUTCDay(); // 0=Sun, 1=Mon
    const diffToMon = (day + 6) % 7;
    const mondayUtcMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon);
    return mondayUtcMs;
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
  sharedMacro?: SharedMacroContext
): Promise<DecisionSnapshot> {
  const symbol = rawSymbol.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'BTCUSDT';
  const provider = marketType === 'SPOT' ? 'binance_spot' : 'binance_futures';
  const venue = marketType === 'SPOT' ? 'Binance Spot' : 'Binance Futures';

  const [candleRes, htfRes, tickerInfo, derivatives, macroContext] = await Promise.all([
    fetchNormalizedCandlesFromProvider(provider, symbol, timeframe, 240),
    timeframe !== '4h'
      ? fetchNormalizedCandlesFromProvider(provider, symbol, '4h', 120).catch(() => null)
      : Promise.resolve(null),
    fetchVenueTickerAndBook(symbol, marketType),
    marketType === 'PERP_RESEARCH'
      ? fetchRealDerivativesTelemetry(symbol)
      : Promise.resolve<DerivativesTelemetry>({
          fundingRate: null,
          fundingZScore: null,
          fundingSampleSize: 0,
          openInterest: null,
          openInterestDeltaPct: null,
          longShortRatio: null,
          takerBuySellRatio: null,
          basisPct: null,
          observedAt: null,
          missing: ['not_applicable_spot'],
        }),
    sharedMacro ? Promise.resolve(sharedMacro) : getSharedMacroContext(),
  ]);

  const candles: Candle[] = toEngineCandles(candleRes.candles);
  const candles4H = htfRes?.candles ? toEngineCandles(htfRes.candles) : undefined;
  const closedCandles = candles.filter((c) => c.isClosed !== false);
  const lastClosed = closedCandles[closedCandles.length - 1];
  const price = tickerInfo.lastPrice ?? lastClosed?.close ?? candles[candles.length - 1]?.close ?? 0;

  // Build safe DerivativesData for engine ONLY when key metrics exist; never inject fake 0/1 into telemetry
  const engineDerivatives: DerivativesData | null =
    marketType === 'PERP_RESEARCH' && derivatives.fundingRate !== null && derivatives.openInterest !== null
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

  const assessment = evaluateSignalEngine({
    symbol,
    timeframe,
    candles,
    candles4H,
    derivatives: engineDerivatives,
    macro: macroContext.macroDataForEngine,
    weights: DEFAULT_WEIGHTS,
    params: DEFAULT_SETTINGS.indicatorParams,
    confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
    aggressiveness: DEFAULT_SETTINGS.aggressiveness,
    accountBalanceUsdt: 0,
    riskPerTradePct: 0.5,
    featureFlags: NEXUS_CONFIG.featureFlags,
  });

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
    vetoes.push(`INSUFFICIENT_CANDLES: Kapanmış mum sayısı (${closedCandles.length}) 60 altında.`);
  }
  if (barLagSec > maxAllowedLagSec) {
    vetoes.push(`DATA_STALE: Son kapanmış ${timeframe} mum ${barLagSec} sn gecikmeli.`);
  }
  if (timeframe === '1m' || timeframe === '5m') {
    if (tickerInfo.spreadBps === null) {
      missing.push('live_spread_bps');
      vetoes.push('MISSING_SPREAD_SCALP_VETO: Scalp için canlı bid/ask spread verisi yok.');
    } else if (tickerInfo.spreadBps > 10) {
      vetoes.push(`WIDE_SPREAD_VETO: Spread ${tickerInfo.spreadBps} bps (>10 bps).`);
    }
  }

  for (const g of assessment.gates || []) {
    if (g.veto && !g.passed) {
      // Do not duplicate RVOL veto with open candle if closed RVOL passed
      if (g.name.includes('RVOL') && closedRvol !== null && closedRvol >= 0.4) continue;
      vetoes.push(`${g.name}: ${g.detail}`);
    }
  }

  // Independent Net R/R calculation (T10: single cost deduction, never raw RR)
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

  const minRR = timeframe === '1m' || timeframe === '5m' ? 1.3 : 1.5;
  if (hasRawPlan && netRR !== null && netRR < minRR) {
    vetoes.push(`LOW_NET_RR_VETO: Maliyet sonrası Net R/R (${netRR}) eşik (${minRR}) altında (Brüt R/R: ${grossRR}).`);
  }

  const direction: 'LONG' | 'SHORT' | 'NO_TRADE' =
    vetoes.length > 0 || !hasRawPlan || !tp
      ? 'NO_TRADE'
      : tp.direction === 'LONG'
      ? 'LONG'
      : 'SHORT';

  // Volatility/structure-based entry band using ATR or spread
  const atrVal = assessment.keyMetrics?.atr || price * 0.002;
  const halfBand = Math.max(price * 0.0005, Math.min(atrVal * 0.25, price * 0.004));
  const entryRef = tp?.entry || price;

  const plan: VerifiedTradePlan = {
    direction,
    entryLow: direction === 'NO_TRADE' ? null : Number((entryRef - halfBand).toFixed(6)),
    entryHigh: direction === 'NO_TRADE' ? null : Number((entryRef + halfBand).toFixed(6)),
    trigger:
      direction === 'NO_TRADE'
        ? 'Doğrulanmış giriş tetikleyicisi yok; kapanmış mum teyidi ve veto çözümü beklenmeli.'
        : `${timeframe} kapanmış mum onayı + ${assessment.regime} rejimi (${assessment.finalClass})`,
    stop: direction === 'NO_TRADE' ? null : tp?.stopLoss ?? null,
    tp1: direction === 'NO_TRADE' ? null : tp?.tp1 ?? null,
    tp2: direction === 'NO_TRADE' ? null : tp?.tp2 ?? null,
    tp3: direction === 'NO_TRADE' ? null : tp?.tp3 ?? null,
    grossRR,
    netRR,
    expectedValueR: null, // Uncalibrated -> null (T11)
    probabilityInterval: null, // Uncalibrated -> null (T11)
    calibrationStatus: 'UNCALIBRATED',
    invalidation:
      direction === 'NO_TRADE'
        ? 'Aktif işlem planı yok.'
        : `Fiyat ${tp?.stopLoss ?? 'stop'} seviyesinin ötesinde ${timeframe} kapanış yaparsa tez geçersiz olur.`,
    costBreakdown: `${marketType === 'SPOT' ? 'Spot' : 'Perp'} taker ~${takerBps * 2} bps + tahmini spread/slippage ~${slippageBps.toFixed(1)} bps (toplam ${totalRoundTripBps.toFixed(1)} bps)`,
    expiry: expiresAt,
  };

  // Measured data quality (T05 / Section 2)
  const completenessScore = Math.max(0.2, 1 - missing.length * 0.08);
  const freshnessScore = barLagSec <= maxAllowedLagSec ? 1 : 0.4;
  const dataQualityScore = Number((completenessScore * 0.5 + freshnessScore * 0.5).toFixed(2));

  const classification: DecisionSnapshot['classification'] =
    closedCandles.length < 60
      ? 'DATA_MISSING'
      : vetoes.length > 0 || direction === 'NO_TRADE'
      ? 'VETOED'
      : 'WATCH'; // Uncalibrated -> WATCH (never fake ACTIONABLE_RESEARCH without OOS calibration!)

  const configHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ strategyVersion: NEXUS_CONFIG.strategyVersion, marketType, timeframe }))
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

  const evidence: SnapshotEvidence[] = [
    {
      ...baseEv,
      id: 'ev_trend',
      family: 'Trend',
      metric: 'supertrend_ut_ema',
      field: 'trend_direction',
      value: `Supertrend=${assessment.supertrendSignal?.direction || 'NÖTR'}, UTBOT=${assessment.utBotSignal?.direction || 'NÖTR'}`,
      direction: assessment.supertrendSignal?.direction || 'NÖTR',
      freshness: barLagSec <= maxAllowedLagSec ? 'LIVE' : 'STALE',
      status: barLagSec <= maxAllowedLagSec ? 'LIVE' : 'STALE',
      source: provider,
      isProxy: false,
      quality: freshnessScore,
      sampleSize: closedCandles.length,
      interpretation: `HTF uyumu: ${assessment.htfAlignmentLabel || 'Bilinmiyor'}`,
    },
    {
      ...baseEv,
      id: 'ev_momentum',
      family: 'Momentum',
      metric: 'rsi_divergence_oscillators',
      field: 'momentum_state',
      value: `RSI=${assessment.keyMetrics?.rsi?.toFixed(1) ?? '—'}, 5P Div=${assessment.keyMetrics?.rsiDivergence5P?.type || 'YOK'}`,
      direction: assessment.keyMetrics?.rsiDivergence5P?.direction || 'NÖTR',
      freshness: 'LIVE',
      status: 'LIVE',
      source: 'nexus_momentum_engine',
      isProxy: false,
      quality: freshnessScore,
      sampleSize: closedCandles.length,
      interpretation: assessment.keyMetrics?.rsiDivergence5P?.detail || 'Kapanmış mum momentum durumu.',
    },
    {
      ...baseEv,
      id: 'ev_structure',
      family: 'Structure',
      metric: 'smc_sr_plan',
      field: 'structure_levels',
      value: tp ? `Giriş $${tp.entry} | SL $${tp.stopLoss} | TP1 $${tp.tp1}` : null,
      direction: direction === 'LONG' ? 'AL' : direction === 'SHORT' ? 'SAT' : 'NÖTR',
      freshness: 'LIVE',
      status: 'LIVE',
      source: 'nexus_structure_atlas',
      isProxy: false,
      quality: freshnessScore,
      sampleSize: closedCandles.length,
      interpretation: `Brüt R/R=${grossRR ?? '—'}, Net R/R=${netRR ?? '—'}`,
    },
    {
      ...baseEv,
      id: 'ev_flow',
      family: 'Flow',
      metric: 'closed_rvol_spread',
      field: 'flow_liquidity',
      value: `Kapalı RVOL=${closedRvol ?? '—'}x${openPreview !== null ? ` (Açık önizleme: ${openPreview}x)` : ''}, Spread=${tickerInfo.spreadBps ?? '—'} bps`,
      direction: closedRvol !== null && closedRvol >= 1.2 ? (assessment.supertrendSignal?.direction || 'NÖTR') : 'NÖTR',
      freshness: tickerInfo.spreadBps !== null ? 'LIVE' : 'DEGRADED',
      status: tickerInfo.spreadBps !== null ? 'LIVE' : 'DEGRADED',
      source: provider,
      isProxy: false,
      quality: tickerInfo.spreadBps !== null ? 0.95 : 0.6,
      sampleSize: 20,
      interpretation: 'RVOL yalnızca kapanmış mumlardan hesaplanır; açık mum önizlemesi teyit sayılmaz.',
    },
    {
      ...baseEv,
      id: 'ev_volatility',
      family: 'Volatility',
      metric: 'regime_adx_chop',
      field: 'volatility_regime',
      value: `Rejim=${assessment.regime}, ADX=${assessment.keyMetrics?.adx?.toFixed(1) ?? '—'}, Chop=${assessment.keyMetrics?.choppiness?.toFixed(1) ?? '—'}`,
      direction: 'NÖTR',
      freshness: 'LIVE',
      status: 'LIVE',
      source: 'nexus_regime_engine',
      isProxy: false,
      quality: freshnessScore,
      sampleSize: closedCandles.length,
      interpretation: assessment.regimeModeNote || 'Volatilite ve trend sıkışma durumu.',
    },
    {
      ...baseEv,
      id: 'ev_derivatives',
      family: 'Derivatives',
      metric: 'funding_oi_ls_taker',
      field: 'derivatives_crowding',
      value:
        marketType === 'SPOT'
          ? null
          : `FundingZ=${derivatives.fundingZScore ?? 'MISSING'}, OIΔ=${derivatives.openInterestDeltaPct ?? 'MISSING'}%, L/S=${derivatives.longShortRatio ?? 'MISSING'}, Taker=${derivatives.takerBuySellRatio ?? 'MISSING'}`,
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
      interpretation:
        marketType === 'SPOT'
          ? 'Spot piyasada vadeli türev metrikleri uygulanmaz (NOT_APPLICABLE).'
          : 'Gerçek tarihsel funding/OI/LS/taker örneklemi; eksik alanlar null/MISSING bırakılır.',
      missingReason: marketType === 'SPOT' ? 'NOT_APPLICABLE_SPOT' : derivatives.missing.join(', ') || undefined,
    },
    {
      ...baseEv,
      id: 'ev_macro',
      family: 'Macro',
      metric: 'shared_macro_context',
      field: 'macro_regime',
      value: `BTC.D=${macroContext.btcDominancePct ?? '—'}%, BTCDOM=${macroContext.btcDomFuturesIndex ?? '—'} puan, F&G=${macroContext.fearGreedValue ?? '—'}, Rotasyon=${macroContext.rotationState}`,
      direction: macroContext.marketTone === 'RISK_ON' ? 'AL' : macroContext.marketTone === 'RISK_OFF' ? 'SAT' : 'NÖTR',
      freshness: macroContext.sources.length > 0 ? 'LIVE' : 'OFFLINE',
      status: macroContext.sources.length > 0 ? 'LIVE' : 'OFFLINE',
      source: macroContext.sources.join('+') || 'none',
      isProxy: false,
      quality: macroContext.missing.length === 0 ? 0.95 : 0.7,
      sampleSize: macroContext.horizons.daily.barCount || null,
      interpretation: `1D: ${macroContext.horizons.daily.direction}, 1W: ${macroContext.horizons.weekly.direction}, 1M: ${macroContext.horizons.monthly.direction}`,
    },
    {
      ...baseEv,
      id: 'ev_quant',
      family: 'Quant',
      metric: 'calibration_and_score',
      field: 'quant_validation',
      value: `Gösterge Skoru=${assessment.unifiedScore}/100 (${assessment.finalClass}) · Kalibrasyon=YOK`,
      direction: assessment.finalClass.includes('AL') ? 'AL' : assessment.finalClass.includes('SAT') ? 'SAT' : 'NÖTR',
      freshness: 'LIVE',
      status: 'LIVE',
      source: 'nexus_signal_engine',
      isProxy: false,
      quality: 0.5,
      sampleSize: 0,
      interpretation: 'Ham gösterge skoru olasılık değildir; OOS kalibrasyon olmadan kazanma yüzdesi üretilmez.',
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
  };

  if (snapshotStore.size > 120) {
    const firstKey = snapshotStore.keys().next().value;
    if (firstKey) snapshotStore.delete(firstKey);
  }
  snapshotStore.set(id, snapshot);
  return snapshot;
}
