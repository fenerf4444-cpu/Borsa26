import { fetchAuxiliarySeries, fetchNormalizedCandlesFromProvider } from '../dataBrain';
import { Candle, DataBrainCandle, MacroData } from '../../src/types/nexus';

export interface HorizonDiagnosis {
  horizon: '4H' | '1D' | '1W' | '1M';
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
    fourHour?: HorizonDiagnosis;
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

function calcSimpleEma(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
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

function diagnoseHorizon(horizon: '4H' | '1D' | '1W' | '1M', candles: Candle[], requiredBars: number): HorizonDiagnosis {
  const closed = candles.filter((c) => c.isClosed !== false);
  const horizonLabel =
    horizon === '4H' ? '4 saatlik' : horizon === '1D' ? 'Günlük' : horizon === '1W' ? 'Haftalık' : 'Aylık';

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
      note: `${horizonLabel} yönü net okumak için henüz yeterli geçmiş mum yok.`,
    };
  }

  const closes = closed.map((c) => c.close);
  const latest = closed[closed.length - 1];
  const lookbackCount = Math.min(closed.length, horizon === '1M' ? 6 : 14);
  const lookback = closed[Math.max(0, closed.length - lookbackCount)];
  const retPct = lookback.close > 0 ? ((latest.close - lookback.close) / lookback.close) * 100 : 0;

  const ema20Arr = calcSimpleEma(closes, Math.min(20, closes.length));
  const ema50Arr = calcSimpleEma(closes, Math.min(50, closes.length));
  const ema20 = ema20Arr[ema20Arr.length - 1];
  const ema50 = ema50Arr[ema50Arr.length - 1];
  const ema20Prev = ema20Arr[Math.max(0, ema20Arr.length - 4)];
  const emaRising = ema20 > ema20Prev * 1.002;
  const emaFalling = ema20 < ema20Prev * 0.998;

  // Structure check: compare recent half highs/lows vs prior half
  const structWindow = closed.slice(-Math.min(closed.length, 16));
  const mid = Math.floor(structWindow.length / 2);
  const priorHalf = structWindow.slice(0, mid);
  const recentHalf = structWindow.slice(mid);
  const priorHigh = priorHalf.length > 0 ? Math.max(...priorHalf.map((c) => c.high)) : latest.high;
  const recentHigh = recentHalf.length > 0 ? Math.max(...recentHalf.map((c) => c.high)) : latest.high;
  const priorLow = priorHalf.length > 0 ? Math.min(...priorHalf.map((c) => c.low)) : latest.low;
  const recentLow = recentHalf.length > 0 ? Math.min(...recentHalf.map((c) => c.low)) : latest.low;

  const higherStructure = recentHigh > priorHigh && recentLow >= priorLow * 0.995;
  const lowerStructure = recentLow < priorLow && recentHigh <= priorHigh * 1.005;

  const volSlice = closed.slice(-14).map((c) => ((c.high - c.low) / Math.max(c.close, 1e-9)) * 100);
  const avgVol = volSlice.reduce((a, b) => a + b, 0) / volSlice.length;

  let bullPoints = 0;
  let bearPoints = 0;
  if (latest.close > ema20 * 1.008) bullPoints += 1;
  else if (latest.close < ema20 * 0.992) bearPoints += 1;
  if (ema20 > ema50 * 1.005) bullPoints += 1;
  else if (ema20 < ema50 * 0.995) bearPoints += 1;
  if (emaRising && retPct > 1.2) bullPoints += 1;
  else if (emaFalling && retPct < -1.2) bearPoints += 1;
  if (higherStructure) bullPoints += 1;
  if (lowerStructure) bearPoints += 1;

  let direction: HorizonDiagnosis['direction'] = 'YATAY';
  if (bullPoints >= 2 && bullPoints > bearPoints) direction = 'YUKARI';
  else if (bearPoints >= 2 && bearPoints > bullPoints) direction = 'AŞAĞI';

  const note =
    direction === 'YUKARI'
      ? `${horizonLabel} grafikte fiyat gücünü koruyor, alıcılar önde.`
      : direction === 'AŞAĞI'
      ? `${horizonLabel} grafikte zayıflık sürüyor, satıcılar baskın.`
      : `${horizonLabel} grafikte belirgin bir yön yok, fiyat yatay seyrediyor.`;

  return {
    horizon,
    status: 'CONFIRMED',
    barCount: closed.length,
    requiredBars,
    direction,
    returnPct: Number(retPct.toFixed(2)),
    volatilityPct: Number(avgVol.toFixed(2)),
    lastClosedAt: new Date(latest.time * 1000).toISOString(),
    note,
  };
}

async function computeSharedMacroContext(): Promise<SharedMacroContext> {
  const now = new Date();
  const missing: string[] = [];
  const sources: string[] = [];

  const [fngRes, globalRes, stableRes, btc4hRes, btcDailyRes, btcWeeklyRes, ethBtcRes, btcdomRes] = await Promise.allSettled([
    fetchAuxiliarySeries('fear_greed'),
    fetchAuxiliarySeries('global_market'),
    fetchAuxiliarySeries('stablecoins'),
    fetchNormalizedCandlesFromProvider('binance_spot', 'BTCUSDT', '4h', 120),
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
    fearGreedLabel = fearGreedValue >= 65 ? 'İştah Yüksek' : fearGreedValue <= 35 ? 'Tedirgin' : 'Dengeli';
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

  const btc4h = btc4hRes.status === 'fulfilled' ? toCandles(btc4hRes.value.candles) : [];
  const btcDaily = btcDailyRes.status === 'fulfilled' ? toCandles(btcDailyRes.value.candles) : [];
  const btcWeekly = btcWeeklyRes.status === 'fulfilled' ? toCandles(btcWeeklyRes.value.candles) : [];
  const btcMonthly = aggregateMonthlyClosedCandles(btcDaily);

  if (btcDaily.length > 0) sources.push('binance_spot_btcusdt_1d');

  const fourHour = diagnoseHorizon('4H', btc4h, 20);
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
    (fearGreedValue !== null && fearGreedValue <= 30 && daily.direction === 'AŞAĞI') ||
    (daily.direction === 'AŞAĞI' && fourHour.direction === 'AŞAĞI')
      ? 'RISK_OFF'
      : (fearGreedValue !== null && fearGreedValue >= 55 && daily.direction === 'YUKARI') ||
        (daily.direction === 'YUKARI' && weekly.direction === 'YUKARI' && fourHour.direction !== 'AŞAĞI')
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
    altcoinBreadthPct: null,
    rotationState,
    marketTone,
    horizons: { fourHour, daily, weekly, monthly },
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
