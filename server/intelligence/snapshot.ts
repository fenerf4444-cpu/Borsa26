import crypto from 'node:crypto';
import { fetchNormalizedCandlesFromProvider, fetchAuxiliarySeries } from '../dataBrain';
import { evaluateSignalEngine } from '../../src/engine/signalEngine';
import { DEFAULT_SETTINGS, DEFAULT_WEIGHTS } from '../../src/utils/storage';
import { NEXUS_CONFIG } from '../../src/config/nexusConfig';
import { Candle, DataBrainCandle, DerivativesData, MacroData, SignalAssessment, Timeframe } from '../../src/types/nexus';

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

export interface SnapshotEvidence {
  id: string;
  source: string;
  observedAt: string;
  field: string;
  value: number | string | null;
  unit?: string;
  status: 'LIVE' | 'DEGRADED' | 'STALE' | 'OFFLINE';
  isProxy: boolean;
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
  netRR: number | null;
  expectedValueR: number | null;
  probabilityInterval: string | null;
  invalidation: string;
  costBreakdown: string;
  expiry: string;
}

export interface DecisionSnapshot {
  id: string;
  hash: string;
  strategyVersion: string;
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
  dataQualityScore: number;
  evidence: SnapshotEvidence[];
  missing: string[];
  vetoes: string[];
  plan: VerifiedTradePlan;
  assessment: SignalAssessment;
}

const snapshotStore = new Map<string, DecisionSnapshot>();

export function getStoredSnapshot(id: string): DecisionSnapshot | undefined {
  return snapshotStore.get(id);
}

export function listRecentSnapshots(limit = 20): DecisionSnapshot[] {
  return Array.from(snapshotStore.values()).slice(-limit).reverse();
}

async function fetchLiveTickerAndBook(symbol: string): Promise<{
  lastPrice: number | null;
  change24hPct: number | null;
  quoteVolume24hUsdt: number | null;
  spreadBps: number | null;
}> {
  try {
    const [tickerRes, bookRes] = await Promise.all([
      fetch(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${encodeURIComponent(symbol)}`, {
        signal: AbortSignal.timeout(5000),
      }),
      fetch(`https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=${encodeURIComponent(symbol)}`, {
        signal: AbortSignal.timeout(5000),
      }),
    ]);
    let lastPrice: number | null = null;
    let change24hPct: number | null = null;
    let quoteVolume24hUsdt: number | null = null;
    let spreadBps: number | null = null;

    if (tickerRes.ok) {
      const t = (await tickerRes.json()) as { lastPrice?: string; priceChangePercent?: string; quoteVolume?: string };
      lastPrice = Number(t.lastPrice) || null;
      change24hPct = Number.isFinite(Number(t.priceChangePercent)) ? Number(t.priceChangePercent) : null;
      quoteVolume24hUsdt = Number(t.quoteVolume) || null;
    }
    if (bookRes.ok) {
      const b = (await bookRes.json()) as { bidPrice?: string; askPrice?: string };
      const bid = Number(b.bidPrice);
      const ask = Number(b.askPrice);
      if (bid > 0 && ask >= bid) {
        spreadBps = Number((((ask - bid) / ((ask + bid) / 2)) * 10_000).toFixed(2));
      }
    }
    return { lastPrice, change24hPct, quoteVolume24hUsdt, spreadBps };
  } catch {
    return { lastPrice: null, change24hPct: null, quoteVolume24hUsdt: null, spreadBps: null };
  }
}

async function fetchLiveDerivatives(symbol: string): Promise<DerivativesData | null> {
  try {
    const [premRes, oiRes] = await Promise.all([
      fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`, {
        signal: AbortSignal.timeout(5000),
      }),
      fetch(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${encodeURIComponent(symbol)}`, {
        signal: AbortSignal.timeout(5000),
      }),
    ]);
    if (!premRes.ok) return null;
    const prem = (await premRes.json()) as { lastFundingRate?: string; markPrice?: string; indexPrice?: string };
    const oiJson = oiRes.ok ? ((await oiRes.json()) as { openInterest?: string }) : {};
    const fundingRate = Number(prem.lastFundingRate || 0);
    const markPrice = Number(prem.markPrice || 0);
    const indexPrice = Number(prem.indexPrice || markPrice);
    const openInterest = Number(oiJson.openInterest || 0);
    const basisPct = indexPrice > 0 ? ((markPrice - indexPrice) / indexPrice) * 100 : 0;

    return {
      symbol,
      fundingRate,
      fundingRate8hAvg: fundingRate,
      fundingZScore: Number((fundingRate / 0.0001).toFixed(2)),
      oiWeightedFunding: fundingRate,
      openInterest,
      openInterestUsd: openInterest * markPrice,
      openInterestDeltaPct: 0,
      longShortRatio: 1,
      topTraderLongShortRatio: 1,
      takerBuySellRatio: 1,
      markPrice,
      indexPrice,
      basisPct: Number(basisPct.toFixed(4)),
      bidAskImbalance: 0,
      imbalanceScore: 50,
      liquidationPressure: 'DENGELİ',
      updatedAt: Date.now(),
    } as unknown as DerivativesData;
  } catch {
    return null;
  }
}

async function fetchLiveMacroSummary(): Promise<MacroData | null> {
  try {
    const fg = await fetchAuxiliarySeries('fear_greed');
    const latest = fg.points[fg.points.length - 1];
    const val = latest ? Number(latest.value) : 50;
    return {
      fearGreedValue: val,
      fearGreedLabel: val >= 65 ? 'Açgözlülük' : val <= 35 ? 'Korku' : 'Nötr',
      btcDominance: null,
      usdtDominance: null,
      dxyPrice: null,
      totalMarketCapUsd: null,
      macroScore: val,
      updatedAt: Date.now(),
    } as unknown as MacroData;
  } catch {
    return null;
  }
}

export async function buildDecisionSnapshot(
  rawSymbol: string,
  timeframe: Timeframe = '1h',
  marketType: 'SPOT' | 'PERP_RESEARCH' = 'PERP_RESEARCH'
): Promise<DecisionSnapshot> {
  const symbol = rawSymbol.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'BTCUSDT';
  const provider = marketType === 'SPOT' ? 'binance_spot' : 'binance_futures';

  const [candleRes, htfRes, tickerInfo, derivatives, macro] = await Promise.all([
    fetchNormalizedCandlesFromProvider(provider, symbol, timeframe, 240),
    timeframe !== '4h'
      ? fetchNormalizedCandlesFromProvider(provider, symbol, '4h', 120).catch(() => null)
      : Promise.resolve(null),
    fetchLiveTickerAndBook(symbol),
    marketType === 'PERP_RESEARCH' ? fetchLiveDerivatives(symbol) : Promise.resolve(null),
    fetchLiveMacroSummary(),
  ]);

  const candles: Candle[] = toEngineCandles(candleRes.candles);
  const candles4H = htfRes?.candles ? toEngineCandles(htfRes.candles) : undefined;
  const lastCandle = candles[candles.length - 1];
  const price = tickerInfo.lastPrice ?? lastCandle?.close ?? 0;

  const assessment = evaluateSignalEngine({
    symbol,
    timeframe,
    candles,
    candles4H,
    derivatives,
    macro: null,
    weights: DEFAULT_WEIGHTS,
    params: DEFAULT_SETTINGS.indicatorParams,
    confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
    aggressiveness: DEFAULT_SETTINGS.aggressiveness,
    accountBalanceUsdt: 0, // Unknown real portfolio size -> sizeEstimate remains null
    riskPerTradePct: 0.5,
    featureFlags: NEXUS_CONFIG.featureFlags,
  });

  const now = Date.now();
  const ttlMs = timeframe === '1m' || timeframe === '5m' ? 180_000 : timeframe === '15m' || timeframe === '1h' ? 600_000 : 1_800_000;
  const asOf = new Date(now).toISOString();
  const expiresAt = new Date(now + ttlMs).toISOString();

  const vetoes: string[] = [];
  const missing: string[] = [];

  if (candles.length < 60) {
    vetoes.push('INSUFFICIENT_CANDLES: En az 60 mum gerekli.');
  }
  const candleAgeSec = lastCandle ? Math.floor((now - lastCandle.time * 1000) / 1000) : 99999;
  const maxStaleSec = timeframe === '1m' ? 150 : timeframe === '5m' ? 450 : timeframe === '15m' ? 1200 : 7200;
  if (candleAgeSec > maxStaleSec) {
    vetoes.push(`DATA_STALE: Son mum ${candleAgeSec} sn eski.`);
  }
  if (timeframe === '1m' || timeframe === '5m') {
    if (tickerInfo.spreadBps === null) {
      missing.push('live_spread_bps');
      vetoes.push('MISSING_SPREAD_SCALP_VETO: Canlı bid/ask spread verisi yok.');
    } else if (tickerInfo.spreadBps > 10) {
      vetoes.push(`WIDE_SPREAD_VETO: Spread ${tickerInfo.spreadBps} bps (>10 bps).`);
    }
  }
  if (!derivatives && marketType === 'PERP_RESEARCH') {
    missing.push('derivatives_funding_oi');
  }
  for (const g of assessment.gates || []) {
    if (g.veto && !g.passed) {
      vetoes.push(`${g.name}: ${g.detail}`);
    }
  }

  const tp = assessment.tradePlan;
  const minRR = timeframe === '1m' || timeframe === '5m' ? 1.3 : 1.5;
  const netRR = tp?.riskReward ? Number(tp.riskReward.toFixed(2)) : null;
  if (tp && tp.direction !== 'BEKLE' && netRR !== null && netRR < minRR) {
    vetoes.push(`LOW_RR_VETO: Net R/R (${netRR}) eşik (${minRR}) altında.`);
  }

  const direction: 'LONG' | 'SHORT' | 'NO_TRADE' =
    vetoes.length > 0 || !tp || tp.direction === 'BEKLE'
      ? 'NO_TRADE'
      : tp.direction === 'LONG'
      ? 'LONG'
      : 'SHORT';

  const entryRef = tp?.entry || price;
  const atrBand = entryRef * 0.0025;
  const plan: VerifiedTradePlan = {
    direction,
    entryLow: direction === 'NO_TRADE' ? null : Number((entryRef - atrBand).toFixed(6)),
    entryHigh: direction === 'NO_TRADE' ? null : Number((entryRef + atrBand).toFixed(6)),
    trigger:
      direction === 'NO_TRADE'
        ? 'Doğrulanmış giriş tetikleyicisi yok; kapanmış mum ve veto çözümü beklenmeli.'
        : `${timeframe} kapanmış mum onayı + ${assessment.regime} rejimi uyumu (${assessment.finalClass})`,
    stop: direction === 'NO_TRADE' ? null : tp?.stopLoss ?? null,
    tp1: direction === 'NO_TRADE' ? null : tp?.tp1 ?? null,
    tp2: direction === 'NO_TRADE' ? null : tp?.tp2 ?? null,
    tp3: direction === 'NO_TRADE' ? null : tp?.tp3 ?? null,
    netRR,
    expectedValueR: null,
    probabilityInterval: null, // Uncalibrated -> never fabricate % win rate
    invalidation:
      direction === 'NO_TRADE'
        ? 'Aktif işlem planı yok.'
        : `Fiyat ${tp?.stopLoss ?? 'stop'} seviyesinin ötesinde ${timeframe} kapanış yaparsa tez geçersiz olur.`,
    costBreakdown: `Taker komisyon ~${NEXUS_CONFIG.costs.takerFeeBpsPerSide * 2} bps gidiş-dönüş + baz slippage ~${NEXUS_CONFIG.costs.baseSlippageBps} bps`,
    expiry: expiresAt,
  };

  const evidence: SnapshotEvidence[] = [
    {
      id: 'ev_price',
      source: provider,
      observedAt: asOf,
      field: 'lastPrice',
      value: price,
      unit: 'USDT',
      status: candleAgeSec <= maxStaleSec ? 'LIVE' : 'STALE',
      isProxy: false,
    },
    {
      id: 'ev_regime',
      source: 'nexus_signal_engine',
      observedAt: asOf,
      field: 'regime_and_score',
      value: `${assessment.regime} | Skor ${assessment.unifiedScore}/100 | Karar ${assessment.finalClass}`,
      status: 'LIVE',
      isProxy: false,
    },
    {
      id: 'ev_trend',
      source: 'nexus_trend_architect',
      observedAt: asOf,
      field: 'trend_supertrend_ut',
      value: `Supertrend=${assessment.supertrendSignal?.direction || 'NÖTR'}, UTBOT=${assessment.utBotSignal?.direction || 'NÖTR'}`,
      status: 'LIVE',
      isProxy: false,
    },
    {
      id: 'ev_momentum',
      source: 'nexus_momentum',
      observedAt: asOf,
      field: 'rsi_adx_chop',
      value: `RSI=${assessment.keyMetrics?.rsi ?? '—'}, ADX=${assessment.keyMetrics?.adx ?? '—'}, Chop=${assessment.keyMetrics?.choppiness ?? '—'}`,
      status: 'LIVE',
      isProxy: false,
    },
    {
      id: 'ev_flow',
      source: 'nexus_flow_derivatives',
      observedAt: asOf,
      field: 'rvol_funding_spread',
      value: `RVOL=${assessment.keyMetrics?.rvol ?? '—'}x, FundingZ=${derivatives?.fundingZScore ?? '—'}, Spread=${tickerInfo.spreadBps ?? '—'} bps`,
      status: derivatives ? 'LIVE' : 'DEGRADED',
      isProxy: !derivatives,
    },
    {
      id: 'ev_macro',
      source: 'alternative_me_fng',
      observedAt: asOf,
      field: 'fear_greed',
      value: macro ? `F&G=${macro.fearGreedValue} (${macro.fearGreedLabel})` : null,
      status: macro ? 'LIVE' : 'OFFLINE',
      isProxy: false,
    },
  ];

  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ symbol, timeframe, marketType, price, score: assessment.unifiedScore, finalClass: assessment.finalClass }))
    .digest('hex')
    .slice(0, 16);

  const id = `snap_${symbol}_${timeframe}_${hash}`;
  const snapshot: DecisionSnapshot = {
    id,
    hash,
    strategyVersion: NEXUS_CONFIG.strategyVersion,
    symbol,
    venue: 'Binance',
    marketType,
    timeframe,
    asOf,
    expiresAt,
    price,
    change24hPct: tickerInfo.change24hPct,
    quoteVolume24hUsdt: tickerInfo.quoteVolume24hUsdt,
    spreadBps: tickerInfo.spreadBps,
    dataQualityScore: vetoes.length === 0 ? 0.92 : 0.65,
    evidence,
    missing,
    vetoes,
    plan,
    assessment,
  };

  if (snapshotStore.size > 100) {
    const firstKey = snapshotStore.keys().next().value;
    if (firstKey) snapshotStore.delete(firstKey);
  }
  snapshotStore.set(id, snapshot);
  return snapshot;
}
