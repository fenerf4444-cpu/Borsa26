import { fetchAuxiliarySeries, fetchNormalizedCandlesFromProvider } from '../dataBrain';
import { Candle, DataBrainCandle, MacroData } from '../../src/types/nexus';

export interface HorizonDiagnosis {
  horizon: '1D' | '1W' | '1M';
  status: 'CONFIRMED' | 'INSUFFICIENT_DATA';
  barCount: number;
  requiredBars: number;
  direction: 'YUKARI' | 'AŞAĞI' | 'YATAY' | 'VERİ YETERSİZ';
  returnPct: number | null;
  volatilityPct: number | null;
  lastClosedAt: string | null;
  note: string;
}

export interface SharedMacroContext {
  asOf: string;
  fearGreedValue: number | null;
  fearGreedLabel: string;
  btcDominancePct: number | null; // True BTC market cap / total crypto market cap * 100
  ethDominancePct: number | null;
  usdtDominancePct: number | null;
  btcDomFuturesIndex: number | null; // BTCDOMUSDT futures index price (NOT %)
  totalMarketCapUsd: number | null;
  ethBtcPrice: number | null;
  ethBtcChange7dPct: number | null;
  altcoinBreadthPct: number | null;
  rotationState: 'BTC_LEADERSHIP' | 'SELECTIVE_ALT' | 'BROAD_ALT_ROTATION' | 'RISK_OFF' | 'MIXED' | 'DATA_LIMITED';
  marketTone: 'RISK_ON' | 'NEUTRAL' | 'RISK_OFF';
  horizons: {
    daily: HorizonDiagnosis;
    weekly: HorizonDiagnosis;
    monthly: HorizonDiagnosis;
  };
  missing: string[];
  sources: string[];
  macroDataForEngine: MacroData | null;
}

let cachedMacro: { ctx: SharedMacroContext; expiresAt: number } | null = null;
let inFlightMacro: Promise<SharedMacroContext> | null = null;

function toCandles(items: DataBrainCandle[]): Candle[] {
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

function aggregateMonthlyClosedCandles(dailyCandles: Candle[]): Candle[] {
  const closed = dailyCandles.filter((c) => c.isClosed !== false);
  if (closed.length < 35) return [];

  const now = new Date();
  const currentMonthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const buckets = new Map<string, Candle[]>();

  for (const c of closed) {
    const d = new Date(c.time * 1000);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (key === currentMonthKey) continue; // Exclude incomplete current UTC month
    const list = buckets.get(key) || [];
    list.push(c);
    buckets.set(key, list);
  }

  const out: Candle[] = [];
  for (const [, list] of Array.from(buckets.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    if (list.length < 20) continue; // Incomplete calendar month
    out.push({
      time: list[0].time,
      open: list[0].open,
      high: Math.max(...list.map((x) => x.high)),
      low: Math.min(...list.map((x) => x.low)),
      close: list[list.length - 1].close,
      volume: list.reduce((acc, x) => acc + x.volume, 0),
      isClosed: true,
    });
  }
  return out;
}

function diagnoseHorizon(horizon: '1D' | '1W' | '1M', candles: Candle[], requiredBars: number): HorizonDiagnosis {
  const closed = candles.filter((c) => c.isClosed !== false);
  if (closed.length < requiredBars) {
    return {
      horizon,
      status: 'INSUFFICIENT_DATA',
      barCount: closed.length,
      requiredBars,
      direction: 'VERİ YETERSİZ',
      returnPct: null,
      volatilityPct: null,
      lastClosedAt: closed.length > 0 ? new Date(closed[closed.length - 1].time * 1000).toISOString() : null,
      note: `${horizon} için en az ${requiredBars} kapanmış bar gerekir; mevcut ${closed.length} bar.`,
    };
  }

  const latest = closed[closed.length - 1];
  const lookback = closed[Math.max(0, closed.length - Math.min(closed.length, 14))];
  const retPct = lookback.close > 0 ? ((latest.close - lookback.close) / lookback.close) * 100 : 0;

  // Simple EMA20 slope check
  const slice = closed.slice(-20);
  const sma20 = slice.reduce((a, b) => a + b.close, 0) / slice.length;
  const volSlice = closed.slice(-14).map((c) => (c.high - c.low) / Math.max(c.close, 1e-9) * 100);
  const avgVol = volSlice.reduce((a, b) => a + b, 0) / volSlice.length;

  let direction: HorizonDiagnosis['direction'] = 'YATAY';
  if (latest.close > sma20 * 1.015 && retPct > 1.5) direction = 'YUKARI';
  else if (latest.close < sma20 * 0.985 && retPct < -1.5) direction = 'AŞAĞI';

  return {
    horizon,
    status: 'CONFIRMED',
    barCount: closed.length,
    requiredBars,
    direction,
    returnPct: Number(retPct.toFixed(2)),
    volatilityPct: Number(avgVol.toFixed(2)),
    lastClosedAt: new Date(latest.time * 1000).toISOString(),
    note: `Son fiyat $${latest.close.toFixed(2)}, 20-bar ortalama $${sma20.toFixed(2)} (${direction}).`,
  };
}

async function computeSharedMacroContext(): Promise<SharedMacroContext> {
  const now = new Date();
  const missing: string[] = [];
  const sources: string[] = [];

  const [fngRes, globalRes, stableRes, btcDailyRes, btcWeeklyRes, ethBtcRes, btcdomRes] = await Promise.allSettled([
    fetchAuxiliarySeries('fear_greed'),
    fetchAuxiliarySeries('global_market'),
    fetchAuxiliarySeries('stablecoins'),
    fetchNormalizedCandlesFromProvider('binance_spot', 'BTCUSDT', '1d', 400),
    fetchNormalizedCandlesFromProvider('binance_spot', 'BTCUSDT', '1w', 60),
    fetchNormalizedCandlesFromProvider('binance_spot', 'ETHBTC', '1d', 30),
    fetch('https://fapi.binance.com/fapi/v1/ticker/price?symbol=BTCDOMUSDT', { signal: AbortSignal.timeout(4000) }).then((r) =>
      r.ok ? r.json() : null
    ),
  ]);

  let fearGreedValue: number | null = null;
  let fearGreedLabel = 'Veri yok';
  if (fngRes.status === 'fulfilled' && fngRes.value.points.length > 0) {
    const pt = fngRes.value.points[fngRes.value.points.length - 1];
    fearGreedValue = Number(pt.value);
    fearGreedLabel = fearGreedValue >= 65 ? 'Açgözlülük' : fearGreedValue <= 35 ? 'Korku' : 'Nötr';
    sources.push('alternative.me/fng');
  } else {
    missing.push('fear_greed');
  }

  let btcDominancePct: number | null = null;
  let ethDominancePct: number | null = null;
  let usdtDominanceFromGlobal: number | null = null;
  let totalMarketCapUsd: number | null = null;
  if (globalRes.status === 'fulfilled' && globalRes.value.points.length > 0) {
    const pts = globalRes.value.points;
    const byLabel = (lbl: string) => pts.find((p) => p.label === lbl)?.value;
    const mcap = byLabel('TOTAL_MCAP_USD');
    const btcD = byLabel('BTC_DOM_PCT');
    const ethD = byLabel('ETH_DOM_PCT');
    const usdtD = byLabel('USDT_DOM_PCT');
    if (typeof mcap === 'number' && mcap > 0) totalMarketCapUsd = mcap;
    if (typeof btcD === 'number' && btcD > 0 && btcD < 100) btcDominancePct = Number(btcD.toFixed(2));
    if (typeof ethD === 'number' && ethD > 0 && ethD < 100) ethDominancePct = Number(ethD.toFixed(2));
    if (typeof usdtD === 'number' && usdtD > 0 && usdtD < 100) usdtDominanceFromGlobal = Number(usdtD.toFixed(2));
    sources.push('coingecko_global');
  }
  if (btcDominancePct === null) missing.push('btc_dominance_pct');

  let usdtDominancePct: number | null = usdtDominanceFromGlobal;
  if (stableRes.status === 'fulfilled' && stableRes.value.points.length > 0 && totalMarketCapUsd && totalMarketCapUsd > 0) {
    const st = stableRes.value.points[stableRes.value.points.length - 1];
    if (st.value > 0) {
      usdtDominancePct = Number(((st.value / totalMarketCapUsd) * 100).toFixed(2));
      sources.push('defillama_stablecoins');
    }
  }
  if (usdtDominancePct === null) missing.push('usdt_dominance_pct');

  const btcDomFuturesIndex =
    btcdomRes.status === 'fulfilled' && btcdomRes.value && Number((btcdomRes.value as { price?: string }).price) > 0
      ? Number((btcdomRes.value as { price: string }).price)
      : null;
  if (btcDomFuturesIndex !== null) sources.push('binance_btcdom_index');

  const btcDaily = btcDailyRes.status === 'fulfilled' ? toCandles(btcDailyRes.value.candles) : [];
  const btcWeekly = btcWeeklyRes.status === 'fulfilled' ? toCandles(btcWeeklyRes.value.candles) : [];
  const btcMonthly = aggregateMonthlyClosedCandles(btcDaily);

  if (btcDaily.length > 0) sources.push('binance_spot_btcusdt_1d');

  const daily = diagnoseHorizon('1D', btcDaily, 20);
  const weekly = diagnoseHorizon('1W', btcWeekly, 20);
  const monthly = diagnoseHorizon('1M', btcMonthly, 6);

  let ethBtcPrice: number | null = null;
  let ethBtcChange7dPct: number | null = null;
  if (ethBtcRes.status === 'fulfilled' && ethBtcRes.value.candles.length >= 8) {
    const eb = toCandles(ethBtcRes.value.candles);
    ethBtcPrice = eb[eb.length - 1].close;
    const prev7 = eb[eb.length - 8].close;
    if (prev7 > 0) ethBtcChange7dPct = Number((((ethBtcPrice - prev7) / prev7) * 100).toFixed(2));
    sources.push('binance_spot_ethbtc');
  } else {
    missing.push('eth_btc');
  }

  const marketTone: SharedMacroContext['marketTone'] =
    fearGreedValue !== null && fearGreedValue <= 30 && daily.direction === 'AŞAĞI'
      ? 'RISK_OFF'
      : fearGreedValue !== null && fearGreedValue >= 55 && daily.direction === 'YUKARI'
      ? 'RISK_ON'
      : 'NEUTRAL';

  let rotationState: SharedMacroContext['rotationState'] = 'MIXED';
  if (daily.status === 'INSUFFICIENT_DATA') {
    rotationState = 'DATA_LIMITED';
  } else if (marketTone === 'RISK_OFF') {
    rotationState = 'RISK_OFF';
  } else if (ethBtcChange7dPct !== null && ethBtcChange7dPct > 2 && daily.direction !== 'AŞAĞI') {
    rotationState = 'SELECTIVE_ALT';
  } else if (daily.direction === 'YUKARI' && (ethBtcChange7dPct === null || ethBtcChange7dPct <= 0)) {
    rotationState = 'BTC_LEADERSHIP';
  }

  const macroDataForEngine =
    fearGreedValue !== null || btcDominancePct !== null
      ? ({
          fearGreedValue: fearGreedValue ?? 50,
          fearGreedLabel,
          btcDominance: btcDominancePct ?? 0,
          usdtDominance: usdtDominancePct ?? 0,
          dxyPrice: 0,
          totalMarketCapUsd: totalMarketCapUsd ?? 0,
          macroScore: fearGreedValue ?? 50,
          updatedAt: Date.now(),
        } as unknown as MacroData)
      : null;

  return {
    asOf: now.toISOString(),
    fearGreedValue,
    fearGreedLabel,
    btcDominancePct,
    ethDominancePct,
    usdtDominancePct,
    btcDomFuturesIndex,
    totalMarketCapUsd,
    ethBtcPrice,
    ethBtcChange7dPct,
    altcoinBreadthPct: null, // Computed during universe scan when available
    rotationState,
    marketTone,
    horizons: { daily, weekly, monthly },
    missing,
    sources,
    macroDataForEngine,
  };
}

export async function getSharedMacroContext(forceRefresh = false): Promise<SharedMacroContext> {
  if (!forceRefresh && cachedMacro && Date.now() < cachedMacro.expiresAt) {
    return cachedMacro.ctx;
  }
  if (inFlightMacro) return inFlightMacro;

  inFlightMacro = computeSharedMacroContext()
    .then((ctx) => {
      cachedMacro = { ctx, expiresAt: Date.now() + 5 * 60 * 1000 }; // 5 min TTL
      return ctx;
    })
    .finally(() => {
      inFlightMacro = null;
    });

  return inFlightMacro;
}
