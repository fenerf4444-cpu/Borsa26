import {
  Candle,
  HorizonComparisonFactor,
  HorizonTimeframeKey,
  MacroAssetKey,
  MacroAssetTechnicals,
  MacroData,
  MacroIntelligence,
  MacroMarketSeriesBundle,
  MacroRegimeCode,
  MarketHorizonDiagnosis,
  MarketHorizonDirection,
  MarketHorizonVerdict,
  OnChainWhaleData,
  ScannerCoinRow,
} from '../types/nexus';
import type { MarketHorizonCandlesBundle } from '../services/marketData';
import { computeBub3 } from './bub3';
import { computeAutoChartGeometry } from './chartGeometry';
import {
  analyzeStructureAndSR,
  calcADX,
  calcAnchoredSwingVWAP,
  calcATR,
  calcCMF,
  calcEMA,
  calcMACD,
  calcMcGinley,
  calcOBV,
  calcRSI,
  calcSupertrend,
  calcUTBot,
  candlesToArrays,
  detectCandlePatterns,
} from './indicators';
import {
  computeCompositeReversalOscillator,
  computeQQEMod,
  computeSchaffTrendCycle,
} from './quantumOscillators';
import { computeTdiPro } from './tdiPro';
import { computeUtNadarayaCombo } from './utNadarayaCombo';

function interpretAssetSignal(key: MacroAssetKey, trend: 'YÜKSELİŞ' | 'DÜŞÜŞ' | 'YATAY', bub3Val: number): string {
  if (key === 'BTCDOM') {
    if (trend === 'DÜŞÜŞ') {
      return bub3Val <= -32
        ? 'BTC.D düşüyor (dip bölgesine yaklaşıyor) — altcoin rotasyonu aktif.'
        : 'BTC.D düşüş trendinde — sermaye BTC’den altcoinlere akıyor (Altcoin AL destekli).';
    }
    if (trend === 'YÜKSELİŞ') {
      return bub3Val >= 32
        ? 'BTC.D yükseliyor (tepe bölgesi) — altcoinlerde kısa vadeli baskı, yakında rotasyon olabilir.'
        : 'BTC.D yükseliş trendinde — sermaye Bitcoin’de yoğunlaşıyor.';
    }
    return 'BTC.D yatay — BTC ve altcoin performansı dengede.';
  }

  if (key === 'BTC') {
    if (trend === 'YÜKSELİŞ') return 'BTC ana trendi yükselişte — tüm kripto piyasası için risk iştahı pozitif.';
    if (trend === 'DÜŞÜŞ') return 'BTC ana trendi düşüşte — altcoin long pozisyonlarda ekstra temkin gerekir.';
    return 'BTC yatay konsolidasyonda — altcoinlerde seçici hareket beklenir.';
  }

  if (key === 'USDTD') {
    if (trend === 'DÜŞÜŞ') return 'USDT.D düşüyor — stablecoin’den coinlere nakit girişi (Boğa / AL teyidi).';
    if (trend === 'YÜKSELİŞ') return 'USDT.D yükseliyor — nakde kaçış artıyor (Risk-Off / SAT baskısı).';
    return 'USDT.D dengede — likidite akışı nötr.';
  }

  if (key === 'OTHERSD') {
    if (trend === 'YÜKSELİŞ') return 'OTHERS.D yükseliyor — piyasa dışı majör altcoinlere güçlü sermaye girişi.';
    if (trend === 'DÜŞÜŞ') return 'OTHERS.D zayıflıyor — altcoin pazar payı geriliyor.';
    return 'OTHERS.D yatay — altcoin rotasyonu beklemede.';
  }

  // DXY
  if (trend === 'DÜŞÜŞ') return 'DXY zayıflıyor — küresel dolar baskısı azalıyor, kripto için Risk-On desteği.';
  if (trend === 'YÜKSELİŞ') return 'DXY güçleniyor — güçlü dolar kripto ve riskli varlıklara satış baskısı yaratır.';
  return 'DXY yatay seyrediyor — makro kur etkisi nötr.';
}

function findCloseAtOrBeforeTs(candles: Candle[], targetTs: number): number | null {
  if (!candles || candles.length === 0) return null;
  if (targetTs <= candles[0].time) return candles[0].close;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i].time <= targetTs) return candles[i].close;
  }
  return candles[0].close;
}

export function analyzeMacroAsset(
  key: MacroAssetKey,
  title: string,
  subtitle: string,
  unit: string,
  candles: Candle[],
  source: string
): MacroAssetTechnicals | null {
  if (!candles || candles.length < 35) return null;
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const arr = candlesToArrays(sorted);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const ut = calcUTBot(arr.high, arr.low, arr.close, 1.8, 10);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const rsi = calcRSI(arr.close, 14);
  const bub3 = computeBub3(sorted, arr, 3, 6);

  const idx = sorted.length - 1;
  const lastClose = arr.close[idx];
  const lastTs = arr.time[idx];

  // Calendar-exact UTC timestamp lookbacks (handles DXY market gaps & mixed 4H/1D cadences cleanly)
  const prev24h = findCloseAtOrBeforeTs(sorted, lastTs - 86400) ?? lastClose;
  const prev7d = findCloseAtOrBeforeTs(sorted, lastTs - 7 * 86400) ?? lastClose;
  const prev14d = findCloseAtOrBeforeTs(sorted, lastTs - 14 * 86400) ?? lastClose;
  const prev30d = findCloseAtOrBeforeTs(sorted, lastTs - 30 * 86400) ?? lastClose;

  const pct = (base: number) => (base > 0 ? Number((((lastClose - base) / base) * 100).toFixed(2)) : 0);
  const changePct24h = pct(prev24h);
  const changePct7d = pct(prev7d);
  const changePct14d = pct(prev14d);
  const changePct30d = pct(prev30d);

  const stDir: 1 | -1 = st.direction[idx] === 1 ? 1 : -1;
  const utDir: 1 | -1 = ut.direction[idx] === 1 ? 1 : -1;
  const emaBull = lastClose > ema21[idx] && ema21[idx] >= ema50[idx] * 0.999;
  const emaBear = lastClose < ema21[idx] && ema21[idx] <= ema50[idx] * 1.001;
  const emaAligned: 'BOĞA' | 'AYI' | 'NÖTR' = emaBull ? 'BOĞA' : emaBear ? 'AYI' : 'NÖTR';

  const bullVotes =
    (stDir === 1 ? 1 : -1) +
    (utDir === 1 ? 1 : -1) +
    (emaBull ? 1 : emaBear ? -1 : 0) +
    (changePct7d >= 0.4 ? 1 : changePct7d <= -0.4 ? -1 : 0);

  const trend: 'YÜKSELİŞ' | 'DÜŞÜŞ' | 'YATAY' =
    bullVotes >= 2 ? 'YÜKSELİŞ' : bullVotes <= -2 ? 'DÜŞÜŞ' : 'YATAY';

  return {
    key,
    title,
    subtitle,
    unit,
    source,
    lastValue: Number(lastClose.toFixed(2)),
    changePct24h,
    changePct7d,
    changePct14d,
    changePct30d,
    trend,
    supertrendDir: stDir,
    utBotDir: utDir,
    emaAligned,
    rsi: sorted.length >= 20 && Number.isFinite(rsi[idx]) ? Number(rsi[idx].toFixed(1)) : null,
    bub3Value: bub3.currentValue,
    bub3State: bub3.stateLabel,
    lastAlertType: bub3.lastAlert?.type ?? null,
    lastAlertTime: bub3.lastAlert?.time ?? null,
    signalInterpretation: interpretAssetSignal(key, trend, bub3.currentValue),
  };
}

function toUtcDayStart(tsSec: number): number {
  return Math.floor(tsSec / 86400) * 86400;
}

function getCloseAtUtcDay(candles: Candle[], dayStartSec: number): { close: number; exactDay: boolean } | null {
  if (!candles || candles.length === 0) return null;
  const dayEnd = dayStartSec + 86399;
  let bestSameDay: Candle | null = null;
  let latestPrior: Candle | null = null;
  for (const c of candles) {
    if (c.time <= dayEnd) {
      latestPrior = c;
      if (c.time >= dayStartSec) {
        bestSameDay = c;
      }
    } else {
      break;
    }
  }
  if (bestSameDay) return { close: bestSameDay.close, exactDay: true };
  if (latestPrior) return { close: latestPrior.close, exactDay: false };
  return null;
}

function calcAlignedCorrelation(
  a?: Candle[],
  b?: Candle[],
  windowDays = 14
): { r: number; n: number } {
  if (!a || !b || a.length < 10 || b.length < 6) return { r: 0, n: 0 };
  const sA = [...a].sort((x, y) => x.time - y.time);
  const sB = [...b].sort((x, y) => x.time - y.time);
  const endDayUtc = toUtcDayStart(Math.max(sA[sA.length - 1].time, sB[sB.length - 1].time));
  const minOverlapDay = toUtcDayStart(Math.min(sA[sA.length - 1].time, sB[sB.length - 1].time + 3 * 86400));
  const anchorEndDay = Math.min(endDayUtc, minOverlapDay);
  const startDayUtc = anchorEndDay - windowDays * 86400;

  const points: { a: number; b: number; bExact: boolean }[] = [];
  for (let d = startDayUtc; d <= anchorEndDay; d += 86400) {
    const valA = getCloseAtUtcDay(sA, d);
    const valB = getCloseAtUtcDay(sB, d);
    if (valA && valB && valA.close > 0 && valB.close > 0) {
      points.push({ a: valA.close, b: valB.close, bExact: valB.exactDay });
    }
  }
  if (points.length < 6) return { r: 0, n: 0 };

  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    // Skip zero-change carry-forward weekend days on DXY so correlation isn't artificially diluted
    if (!curr.bExact && Math.abs(curr.b - prev.b) < 1e-12) continue;
    xs.push(Math.log(curr.a / prev.a));
    ys.push(Math.log(curr.b / prev.b));
  }
  const n = xs.length;
  if (n < 5) return { r: 0, n };
  const mx = xs.reduce((p, c) => p + c, 0) / n;
  const my = ys.reduce((p, c) => p + c, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const vx = xs[i] - mx;
    const vy = ys[i] - my;
    num += vx * vy;
    dx += vx * vx;
    dy += vy * vy;
  }
  const den = Math.sqrt(dx * dy);
  return { r: den > 1e-12 ? Number((num / den).toFixed(2)) : 0, n };
}

interface HorizonComparisonContext {
  macro: MacroData | null;
  macroScore: number;
  macroTone: MacroIntelligence['marketTone'];
  assets: Partial<Record<MacroAssetKey, MacroAssetTechnicals>>;
  scannerRows?: ScannerCoinRow[];
  onChain?: OnChainWhaleData | null;
}

function evaluateSingleHorizon(
  horizon: HorizonTimeframeKey,
  label: MarketHorizonVerdict['label'],
  btcCandles: Candle[] | null | undefined,
  ethCandles: Candle[] | null | undefined,
  ctx: HorizonComparisonContext
): MarketHorizonVerdict {
  const { macro, macroScore, macroTone, assets, scannerRows, onChain } = ctx;

  const rawCandles = btcCandles ?? [];
  const closedOnly = rawCandles.filter((c) => c.isClosed === true);
  // Strictly anchor directional forecast on closed candles; if upstream provided historical array without open bar, closedOnly covers all closed bars
  const workingCandles = closedOnly.length >= 20 ? closedOnly : [];

  if (workingCandles.length < 20) {
    return {
      horizon,
      label,
      direction: 'YATAY / GEÇİŞ',
      bias: 'NÖTR',
      score: 50,
      confidence: 0,
      directionScore: 50,
      isUncalibratedScore: true,
      closedBarOnly: true,
      barCloseUtc: undefined,
      provisionalNote: null,
      structureLabel: 'BELİRSİZ',
      stance: 'Veri Bekleniyor',
      summary: `${label} için en az 20 kapanmış mum gereklidir (mevcut: ${workingCandles.length}).`,
      keyLevels: { support: null, pivot: null, resistance: null },
      rsi: null,
      trendTag: 'VERİ YOK',
      formationTag: null,
      indicatorConsensusTag: null,
      consensusLabel: 'Veri Bekleniyor',
      factors: [],
    };
  }

  const intervalSec =
    horizon === '1M' ? 2592000 : horizon === '1w' ? 604800 : horizon === '1d' ? 86400 : 14400;
  const lastClosedBar = workingCandles[workingCandles.length - 1];
  const barCloseUtc = new Date((lastClosedBar.time + intervalSec) * 1000).toISOString();

  // Inspect open bar + live ticker ONLY for non-binding provisional divergence warning
  const openBar = rawCandles.find((c) => !c.isClosed && c.time > lastClosedBar.time) ?? null;
  const livePrice =
    macro?.btcTicker?.lastPrice && Number.isFinite(macro.btcTicker.lastPrice) && macro.btcTicker.lastPrice > 0
      ? macro.btcTicker.lastPrice
      : openBar?.close ?? null;

  const arr = candlesToArrays(workingCandles);
  const n = arr.n;
  const evalIdx = n - 1;

  const ema21 = calcEMA(arr.close, Math.min(21, Math.max(8, n - 2)));
  const ema50 = calcEMA(arr.close, Math.min(50, Math.max(15, n - 2)));
  const ema200 = n >= 90 ? calcEMA(arr.close, Math.min(200, n - 3)) : null;
  const mcGinley = calcMcGinley(arr.close, 14);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const ut = calcUTBot(arr.high, arr.low, arr.close, 1.8, 10, 3);
  const adxRes = calcADX(arr.high, arr.low, arr.close, 14);
  const rsi = calcRSI(arr.close, 14);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const obv = calcOBV(arr.close, arr.volume);
  const obvEma = calcEMA(obv, 10);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const avwap = calcAnchoredSwingVWAP(arr.high, arr.low, arr.close, arr.volume, Math.min(140, n));
  const comp = computeCompositeReversalOscillator(workingCandles, arr, (macroScore - 50) / 50);
  const stc = computeSchaffTrendCycle(workingCandles, arr);
  const qqe = computeQQEMod(workingCandles, arr);
  const tdi = n >= 40 ? computeTdiPro(workingCandles, arr) : null;
  const utNw = n >= 30 ? computeUtNadarayaCombo({ candles: workingCandles, arr }) : null;
  const structure = analyzeStructureAndSR(arr.high, arr.low, arr.close, atr, 3);
  const candlePattern = detectCandlePatterns(workingCandles, horizon === '1M' ? '1w' : horizon);
  const geo = computeAutoChartGeometry(workingCandles, horizon === '1M' ? '1w' : horizon, null);

  const lastClose = arr.close[evalIdx];
  const prevClose = arr.close[Math.max(0, evalIdx - 1)] || lastClose;
  const barChangePct = prevClose > 0 ? ((lastClose - prevClose) / prevClose) * 100 : 0;
  const lastAtr = atr[evalIdx] || lastClose * 0.025;

  const stDir = st.direction[evalIdx] === 1 ? 1 : -1;
  const utDir = ut.direction[evalIdx] === 1 ? 1 : -1;
  const adxVal = Number((adxRes.adx[evalIdx] || 18).toFixed(1));
  const diPlus = adxRes.diPlus[evalIdx] || 20;
  const diMinus = adxRes.diMinus[evalIdx] || 20;
  const rsiVal = Number((rsi[evalIdx] || 50).toFixed(1));
  const macdHist = macd.hist[evalIdx] || 0;
  const macdPrev = macd.hist[Math.max(0, evalIdx - 1)] || 0;

  // EMA50 ATR-normalized slope (3-bar lookback)
  const ema50SlopeLookback = Math.max(0, evalIdx - 3);
  const ema50NormSlope =
    lastAtr > 0 ? (ema50[evalIdx] - ema50[ema50SlopeLookback]) / lastAtr : 0;

  const factors: HorizonComparisonFactor[] = [];
  let score = 50;

  // 1. Trend & Moving Averages + EMA50 Slope + ADX/DI (max ±17)
  let trendScore = 0;
  trendScore += stDir * 4.5;
  trendScore += utDir * 3.5;
  trendScore += lastClose > ema21[evalIdx] ? 2.5 : -2.5;
  trendScore += ema21[evalIdx] > ema50[evalIdx] ? 2.5 : -2.5;
  if (ema200) trendScore += lastClose > ema200[evalIdx] ? 2 : -2;
  trendScore += lastClose > mcGinley[evalIdx] ? 1.5 : -1.5;
  if (ema50NormSlope >= 0.12) trendScore += 2;
  else if (ema50NormSlope <= -0.12) trendScore -= 2;
  if (adxVal >= 20) {
    trendScore += diPlus > diMinus ? 2.5 : -2.5;
  }
  trendScore = Math.max(-17, Math.min(17, Math.round(trendScore)));
  score += trendScore;
  factors.push({
    label: 'Trend (ST·UT·EMA)',
    vote: trendScore >= 4 ? 'AL' : trendScore <= -4 ? 'SAT' : 'NÖTR',
    valueText: `ST:${stDir === 1 ? 'AL' : 'SAT'} · UT:${utDir === 1 ? 'AL' : 'SAT'} · ADX ${adxVal.toFixed(0)}`,
  });

  // 2. Confirmed 3L/3R Market Structure (HH/HL vs LH/LL, BOS, CHoCH, Sweep) (max ±9)
  let structScore = 0;
  if (structure.structureLabel === 'BOĞA (HH/HL)') structScore += 4.5;
  else if (structure.structureLabel === 'AYI (LH/LL)') structScore -= 4.5;
  if (structure.bosBullish) structScore += 2;
  if (structure.bosBearish) structScore -= 2;
  if (structure.chochBullish) structScore += 2.5;
  if (structure.chochBearish) structScore -= 2.5;
  if (structure.sweepBullish && !structure.sweepBearish) structScore += 1.5;
  if (structure.sweepBearish && !structure.sweepBullish) structScore -= 1.5;
  structScore = Math.max(-9, Math.min(9, Math.round(structScore)));
  score += structScore;
  const structVoteTag =
    structure.chochBullish
      ? 'CHoCH↑'
      : structure.chochBearish
      ? 'CHoCH↓'
      : structure.bosBullish
      ? 'BOS↑'
      : structure.bosBearish
      ? 'BOS↓'
      : structure.structureLabel;
  factors.push({
    label: 'Yapı (3L/3R Pivot)',
    vote: structScore >= 3 ? 'AL' : structScore <= -3 ? 'SAT' : 'NÖTR',
    valueText: `${structure.structureLabel} · ${structVoteTag}`,
  });

  // 3. Candlestick & Chart Formations + AutoFib Consortium (max ±10)
  let formScore = 0;
  const activeFormations = geo?.formations ?? [];
  const bullFormations = activeFormations.filter((f) => f.predictedDirection === 'YUKARI');
  const bearFormations = activeFormations.filter((f) => f.predictedDirection === 'AŞAĞI');
  const topChartFormation = activeFormations.length > 0
    ? [...activeFormations].sort((a, b) => b.confidence - a.confidence)[0]
    : null;

  if (bullFormations.length > bearFormations.length) {
    formScore += Math.min(5.5, 3 + (bullFormations[0]?.confidence ?? 70) * 0.025);
  } else if (bearFormations.length > bullFormations.length) {
    formScore -= Math.min(5.5, 3 + (bearFormations[0]?.confidence ?? 70) * 0.025);
  }

  if (candlePattern) {
    if (candlePattern.direction === 'AL') formScore += 3;
    else if (candlePattern.direction === 'SAT') formScore -= 3;
  }

  const inGoldenZone = Boolean(
    geo?.fib && lastClose >= geo.fib.goldenZoneBottom * 0.996 && lastClose <= geo.fib.goldenZoneTop * 1.004
  );
  if (geo?.fib) {
    if (geo.fib.direction === 'RETRACE_DOWN' && lastClose >= geo.fib.goldenZoneBottom * 0.995) {
      formScore += inGoldenZone ? 2 : 1;
    } else if (geo.fib.direction === 'RETRACE_UP' && lastClose <= geo.fib.goldenZoneTop * 1.005) {
      formScore -= inGoldenZone ? 2 : 1;
    }
  }
  formScore = Math.max(-10, Math.min(10, Math.round(formScore)));
  score += formScore;

  const formationTag = topChartFormation
    ? `${topChartFormation.name} (${topChartFormation.predictedDirection === 'YUKARI' ? 'AL' : topChartFormation.predictedDirection === 'AŞAĞI' ? 'SAT' : 'NÖTR'} %${Math.round(topChartFormation.confidence)})`
    : candlePattern
    ? `${candlePattern.name} (${candlePattern.direction})`
    : inGoldenZone
    ? 'AutoFib Altın Bölge'
    : null;

  factors.push({
    label: 'Mum & Formasyon',
    vote: formScore >= 3 ? 'AL' : formScore <= -3 ? 'SAT' : 'NÖTR',
    valueText: formationTag || (candlePattern ? candlePattern.name : 'Aktif net formasyon yok'),
  });

  // 4. Powerful Leading Indicators Consortium: UT+NW · TDI Pro · STC · QQE Mod · MACD · RSI · Composite (max ±14)
  let momScore = 0;
  if (macdHist > 0 && macdHist >= macdPrev) momScore += 2.5;
  else if (macdHist < 0 && macdHist <= macdPrev) momScore -= 2.5;
  else if (macdHist > macdPrev) momScore += 1;
  else if (macdHist < macdPrev) momScore -= 1;

  if (rsiVal >= 54 && rsiVal <= 74) momScore += 2;
  else if (rsiVal <= 46 && rsiVal >= 26) momScore -= 2;
  else if (rsiVal < 26) momScore -= 1.5;

  if (stc.currentStc >= 55 || stc.lastSignal?.type === 'STC AL') momScore += 2.5;
  else if (stc.currentStc <= 45 || stc.lastSignal?.type === 'STC SAT') momScore -= 2.5;

  if (qqe.currentHist > 1.5) momScore += 2;
  else if (qqe.currentHist < -1.5) momScore -= 2;

  if (utNw) {
    if (utNw.currentDirection === 'AL') momScore += 2.5;
    else if (utNw.currentDirection === 'SAT') momScore -= 2.5;
  }

  if (tdi) {
    if (tdi.currentPl > tdi.currentTsl && tdi.currentPl >= tdi.currentMbl) momScore += 2;
    else if (tdi.currentPl < tdi.currentTsl && tdi.currentPl <= tdi.currentMbl) momScore -= 2;
  }

  const compVal = comp.currentComposite;
  const compSig = comp.lastSignal && comp.lastSignal.barsAgo <= 2 ? comp.lastSignal.type : null;
  if (compSig === 'DİP AL' || compVal > comp.currentSignalLine + 4) momScore += 1.5;
  else if (compSig === 'TEPE SAT' || compVal < comp.currentSignalLine - 4) momScore -= 1.5;

  momScore = Math.max(-14, Math.min(14, Math.round(momScore)));
  score += momScore;
  const tdiDirTag = tdi ? (tdi.currentPl >= tdi.currentTsl ? 'AL' : 'SAT') : '—';
  const utNwDirTag = utNw ? utNw.currentDirection : '—';
  const indicatorConsensusTag = `ST:${stDir === 1 ? 'AL' : 'SAT'} · UT+NW:${utNwDirTag} · TDI:${tdiDirTag} · STC:${stc.currentStc.toFixed(0)}`;
  factors.push({
    label: 'İndikatör (UT+NW·TDI·STC)',
    vote: momScore >= 4 ? 'AL' : momScore <= -4 ? 'SAT' : 'NÖTR',
    valueText: `UT+NW:${utNwDirTag} · TDI:${tdiDirTag} · STC ${stc.currentStc.toFixed(0)} · RSI ${rsiVal.toFixed(0)}`,
  });

  // 4. Volume, Institutional Cost (Oto Swing AVWAP) & Money Flow (CMF + OBV) (max ±10)
  let flowScore = 0;
  const aboveHighAvwap = avwap.currentHigh > 0 && lastClose > avwap.currentHigh;
  const belowLowAvwap = avwap.currentLow > 0 && lastClose < avwap.currentLow;
  if (aboveHighAvwap) flowScore += 3.5;
  else if (belowLowAvwap) flowScore -= 3.5;
  else if (avwap.currentLow > 0 && lastClose > avwap.currentLow) flowScore += 1.5;
  else flowScore -= 1.5;

  const cmfVal = cmf[evalIdx] || 0;
  if (cmfVal >= 0.06) flowScore += 3.5;
  else if (cmfVal <= -0.06) flowScore -= 3.5;

  const obvUp = obv[evalIdx] > obvEma[evalIdx];
  flowScore += obvUp ? 3 : -3;

  flowScore = Math.max(-10, Math.min(10, Math.round(flowScore)));
  score += flowScore;
  const avwapPos = aboveHighAvwap ? 'Tepe AVWAP Üstü' : belowLowAvwap ? 'Dip AVWAP Altı' : 'AVWAP Kanalı';
  factors.push({
    label: 'Hacim & AVWAP',
    vote: flowScore >= 3 ? 'AL' : flowScore <= -3 ? 'SAT' : 'NÖTR',
    valueText: `${avwapPos} · CMF ${cmfVal >= 0 ? '+' : ''}${cmfVal.toFixed(2)}`,
  });

  // 5. Cross-Asset Confirmation: Closed ETH matching horizon + Altcoin Basket (OTHERS.D) (max ±6)
  let ethBasketScore = 0;
  let ethLabel = 'ETH Nötr';
  const closedEth = (ethCandles ?? []).filter((c) => c.isClosed === true);
  if (closedEth.length >= 25) {
    const eArr = candlesToArrays(closedEth);
    const eIdx = eArr.n - 1;
    const eEma21 = calcEMA(eArr.close, 21);
    const eSt = calcSupertrend(eArr.high, eArr.low, eArr.close, 10, 3);
    const ethBull = eArr.close[eIdx] > eEma21[eIdx] && eSt.direction[eIdx] === 1;
    const ethBear = eArr.close[eIdx] < eEma21[eIdx] && eSt.direction[eIdx] === -1;
    if (ethBull) {
      ethBasketScore += 4.5;
      ethLabel = 'ETH AL';
    } else if (ethBear) {
      ethBasketScore -= 4.5;
      ethLabel = 'ETH SAT';
    }
  } else if (macro?.ethTicker) {
    const ep = macro.ethTicker.priceChangePercent;
    if (ep >= 1.5) {
      ethBasketScore += 2.5;
      ethLabel = `ETH +${ep.toFixed(1)}%`;
    } else if (ep <= -1.5) {
      ethBasketScore -= 2.5;
      ethLabel = `ETH ${ep.toFixed(1)}%`;
    }
  }
  const othersTrend = assets.OTHERSD?.trend;
  if (othersTrend === 'YÜKSELİŞ') ethBasketScore += 1.5;
  else if (othersTrend === 'DÜŞÜŞ') ethBasketScore -= 1.5;

  ethBasketScore = Math.max(-6, Math.min(6, Math.round(ethBasketScore)));
  score += ethBasketScore;
  factors.push({
    label: 'ETH & Sepet',
    vote: ethBasketScore >= 2 ? 'AL' : ethBasketScore <= -2 ? 'SAT' : 'NÖTR',
    valueText: `${ethLabel}${othersTrend ? ` · OTHERS ${othersTrend === 'YÜKSELİŞ' ? '↑' : othersTrend === 'DÜŞÜŞ' ? '↓' : '→'}` : ''}`,
  });

  // 6. Derivatives & Macro Liquidity Context: OI/Taker/Funding + USDT.D/DXY (max ±10 combined across 4h/1d/1w/1M)
  let derivScore = 0;
  const oiDelta = macro?.btcOpenInterestDeltaPct ?? null;
  const taker = macro?.btcTakerRatio ?? null;
  const funding = macro?.btcFunding ?? null;
  const lsRatio = macro?.btcLongShort ?? null;

  if (horizon === '4h' || horizon === '1d') {
    if (taker !== null) {
      if (taker >= 1.06) derivScore += 2.5;
      else if (taker <= 0.94) derivScore -= 2.5;
    }
    if (oiDelta !== null) {
      if (oiDelta >= 1.5 && barChangePct > 0.3) derivScore += 2;
      else if (oiDelta >= 1.5 && barChangePct < -0.3) derivScore -= 2;
      else if (oiDelta <= -2.0 && barChangePct < 0) derivScore -= 1;
    }
    if (funding !== null) {
      if (funding < -0.0001 && barChangePct < -1) derivScore -= 1;
      else if (funding > 0.00035 && lsRatio !== null && lsRatio > 2.2) derivScore -= 1.5;
    }
  }
  derivScore = Math.max(-5, Math.min(5, Math.round(derivScore)));
  score += derivScore;
  if (horizon === '4h' || horizon === '1d') {
    factors.push({
      label: 'Türev (OI·Taker)',
      vote: derivScore >= 2 ? 'AL' : derivScore <= -2 ? 'SAT' : 'NÖTR',
      valueText: `OI ${oiDelta !== null ? `${oiDelta >= 0 ? '+' : ''}${oiDelta.toFixed(1)}%` : '—'} · Taker ${taker !== null ? taker.toFixed(2) : '—'}`,
    });
  }

  let liqScore = 0;
  const usdtTrend = assets.USDTD?.trend;
  const dxyTrend = assets.DXY?.trend;
  if (usdtTrend === 'DÜŞÜŞ') liqScore += 3;
  else if (usdtTrend === 'YÜKSELİŞ') liqScore -= 3;
  if (dxyTrend === 'DÜŞÜŞ') liqScore += 2;
  else if (dxyTrend === 'YÜKSELİŞ') liqScore -= 2;
  liqScore += Math.max(-2, Math.min(2, Math.round((macroScore - 50) * 0.06)));
  liqScore = Math.max(-7, Math.min(7, Math.round(liqScore)));
  score += liqScore;
  factors.push({
    label: 'Likidite (USDT.D·DXY)',
    vote: liqScore >= 2 ? 'AL' : liqScore <= -2 ? 'SAT' : 'NÖTR',
    valueText: `Makro ${macroScore}/100${macro?.fearGreedValue !== null && macro?.fearGreedValue !== undefined ? ` · F&G ${macro.fearGreedValue}` : ''}`,
  });

  // 7. Scanner Breadth + Formation Consensus (4H/1D/1W) + On-Chain / Whale Cycle Layer (max ±7)
  let chainBreadthScore = 0;
  let breadthNote = '';
  const factorParts: string[] = [];

  if (horizon !== '1M' && scannerRows && scannerRows.length >= 15) {
    const buys = scannerRows.filter((r) => r.primaryScore >= 58).length;
    const sells = scannerRows.filter((r) => r.primaryScore <= 42).length;
    const bullForms = scannerRows.filter(
      (r) => r.formationLabel && r.formationLabel !== '—' && r.formationLabel.includes('(AL)')
    ).length;
    const bearForms = scannerRows.filter(
      (r) => r.formationLabel && r.formationLabel !== '—' && r.formationLabel.includes('(SAT)')
    ).length;
    const htfBull = scannerRows.filter((r) => r.isHtfAligned && r.primaryScore >= 56).length;
    const htfBear = scannerRows.filter((r) => r.isHtfAligned && r.primaryScore <= 44).length;
    const netPct = ((buys - sells) / scannerRows.length) * 100;
    if (netPct >= 14) chainBreadthScore += 3;
    else if (netPct <= -14) chainBreadthScore -= 3;
    else if (netPct >= 6) chainBreadthScore += 1.5;
    else if (netPct <= -6) chainBreadthScore -= 1.5;

    if (bullForms > bearForms + 5) chainBreadthScore += 1;
    else if (bearForms > bullForms + 5) chainBreadthScore -= 1;

    if (htfBull > htfBear + 8) chainBreadthScore += 1;
    else if (htfBear > htfBull + 8) chainBreadthScore -= 1;

    breadthNote = ` · Tarayıcı: ${buys} AL / ${sells} SAT (Formasyon ${bullForms}↑/${bearForms}↓)`;
    factorParts.push(`${buys}A/${sells}S`);
  }

  if (onChain) {
    if (onChain.realizedPrice && onChain.realizedPrice > 0) {
      if (lastClose > onChain.realizedPrice * 1.03) {
        chainBreadthScore += horizon === '1M' ? 3 : 1.5;
        factorParts.push('RP Üstü');
      } else if (lastClose < onChain.realizedPrice * 0.98) {
        chainBreadthScore -= horizon === '1M' ? 3 : 1.5;
        factorParts.push('RP Altı');
      }
    }
    if (onChain.sopr !== undefined) {
      if (onChain.sopr >= 1.02) chainBreadthScore += 1;
      else if (onChain.sopr <= 0.98) chainBreadthScore -= 1.5;
      factorParts.push(`SOPR ${onChain.sopr.toFixed(2)}`);
    }
    if (onChain.whaleNetflowBias === 'BİRİKİM') {
      chainBreadthScore += 1.5;
      factorParts.push('Balina +');
    } else if (onChain.whaleNetflowBias === 'DAĞITIM') {
      chainBreadthScore -= 1.5;
      factorParts.push('Balina -');
    }
  }
  if (horizon === '1M' && macro?.fearGreed30dTrend !== null && macro?.fearGreed30dTrend !== undefined) {
    if (macro.fearGreed30dTrend >= 12) chainBreadthScore += 2;
    else if (macro.fearGreed30dTrend <= -12) chainBreadthScore -= 2;
    factorParts.push(`F&G 30g ${macro.fearGreed30dTrend >= 0 ? '+' : ''}${macro.fearGreed30dTrend}`);
  }

  chainBreadthScore = Math.max(-7, Math.min(7, Math.round(chainBreadthScore)));
  score += chainBreadthScore;
  factors.push({
    label: horizon === '1M' ? 'On-Chain & Döngü' : 'Tarayıcı & On-Chain',
    vote: chainBreadthScore >= 2 ? 'AL' : chainBreadthScore <= -2 ? 'SAT' : 'NÖTR',
    valueText: factorParts.length > 0 ? factorParts.slice(0, 2).join(' · ') : 'Nötr',
  });

  score = Math.round(Math.max(4, Math.min(96, score)));

  // Key S/R + AutoFib geometry levels computed strictly on closed candles
  const supportZone = geo?.srZones.find((z) => z.kind === 'SUPPORT');
  const resZone = geo?.srZones.find((z) => z.kind === 'RESISTANCE');
  const support = supportZone?.mid ?? structure.supports[0] ?? geo?.s1Price ?? Math.round(lastClose - lastAtr * 1.5);
  const resistance = resZone?.mid ?? structure.resistances[0] ?? geo?.r1Price ?? Math.round(lastClose + lastAtr * 1.5);
  const pivot = geo?.pivotPrice ?? Math.round((support + resistance) * 0.5);

  const direction: MarketHorizonDirection =
    score >= 70
      ? 'GÜÇLÜ YUKARI EĞİLİM'
      : score >= 57
      ? 'YÜKSELİŞ'
      : score <= 30
      ? 'GÜÇLÜ AŞAĞI EĞİLİM'
      : score <= 43
      ? 'DÜŞÜŞ'
      : 'YATAY / GEÇİŞ';

  const bias: MarketHorizonVerdict['bias'] =
    score >= 57 ? 'AL' : score <= 43 ? 'SAT' : 'NÖTR';

  // Non-binding provisional warning if the currently open candle drifts meaningfully vs closed anchor
  let provisionalNote: string | null = null;
  if (livePrice !== null && Number.isFinite(livePrice) && lastClose > 0 && lastAtr > 0) {
    const liveDeltaPct = ((livePrice - lastClose) / lastClose) * 100;
    const liveAtrDrift = Math.abs(livePrice - lastClose) / lastAtr;
    const crossesEma21 =
      (lastClose > ema21[evalIdx] && livePrice < ema21[evalIdx]) ||
      (lastClose < ema21[evalIdx] && livePrice > ema21[evalIdx]);
    if (liveAtrDrift >= 0.75 || crossesEma21) {
      provisionalNote = `GEÇİCİ (Açık Mum): Canlı $${Math.round(livePrice).toLocaleString('en-US')} (${
        liveDeltaPct >= 0 ? '+' : ''
      }${liveDeltaPct.toFixed(1)}% · ${liveAtrDrift.toFixed(1)} ATR)${
        crossesEma21 ? ' — EMA21 test ediliyor, kapanış bekleniyor' : ''
      }`;
    }
  }

  const bullFactors = factors.filter((f) => f.vote === 'AL').length;
  const bearFactors = factors.filter((f) => f.vote === 'SAT').length;
  const dominantFactors = Math.max(bullFactors, bearFactors);
  const consensusLabel =
    bullFactors > bearFactors
      ? `${bullFactors}/${factors.length} Boğa Uyumu`
      : bearFactors > bullFactors
      ? `${bearFactors}/${factors.length} Ayı Uyumu`
      : `${bullFactors} Boğa · ${bearFactors} Ayı`;

  const confidence = Math.round(
    Math.max(
      48,
      Math.min(97, 50 + Math.abs(score - 50) * 0.78 + (dominantFactors >= 5 ? 9 : dominantFactors >= 4 ? 5 : 0))
    )
  );

  const stance =
    direction === 'GÜÇLÜ YUKARI EĞİLİM'
      ? 'Ana Trend Long Odaklı'
      : direction === 'YÜKSELİŞ'
      ? 'Pozitif Eğilim · Geri Çekilme AL'
      : direction === 'GÜÇLÜ AŞAĞI EĞİLİM'
      ? 'Güçlü Ayı · Defansif / Short'
      : direction === 'DÜŞÜŞ'
      ? 'Satış Baskısı · Tepki Short'
      : 'Kararsız Bant · Seçici İşlem';

  const trendTag = `ST:${stDir === 1 ? 'AL' : 'SAT'} · ${structure.structureLabel} · STC:${stc.currentStc.toFixed(0)}`;
  const autoFibLegText = geo?.fib?.nearestLevel
    ? `AutoFib %${Math.round(geo.fib.nearestLevel.ratio * 100)} (${
        inGoldenZone ? 'Altın Bölge' : geo.fib.direction === 'RETRACE_DOWN' ? 'Boğa Bacağı' : 'Ayı Bacağı'
      })`
    : null;
  const fibPart = autoFibLegText ? ` · ${autoFibLegText}` : '';
  const formSummaryPart = formationTag ? ` · Formasyon: ${formationTag}` : '';
  const summary = `${label} kapanmış mum $${Math.round(lastClose).toLocaleString('en-US')} (${
    barChangePct >= 0 ? '+' : ''
  }${barChangePct.toFixed(1)}%) · ${structure.structureLabel} · ${indicatorConsensusTag}${formSummaryPart} · ${avwapPos}${fibPart}${breadthNote}.`;

  return {
    horizon,
    label,
    direction,
    bias,
    score,
    confidence,
    directionScore: score,
    isUncalibratedScore: true,
    closedBarOnly: true,
    barCloseUtc,
    provisionalNote,
    structureLabel: structure.structureLabel,
    stance,
    summary,
    keyLevels: {
      support: Number(support.toFixed(2)),
      pivot: Number(pivot.toFixed(2)),
      resistance: Number(resistance.toFixed(2)),
    },
    autoFibLegText,
    formationTag,
    indicatorConsensusTag,
    rsi: rsiVal,
    trendTag,
    consensusLabel,
    factors,
  };
}

export function computeMarketHorizonDiagnosis(
  macroScore: number,
  marketTone: MacroIntelligence['marketTone'],
  series: MacroMarketSeriesBundle | null,
  assets: Partial<Record<MacroAssetKey, MacroAssetTechnicals>>,
  macro: MacroData | null,
  horizonCandles?: MarketHorizonCandlesBundle | null,
  scannerRows?: ScannerCoinRow[],
  onChain?: OnChainWhaleData | null
): MarketHorizonDiagnosis {
  const ctx: HorizonComparisonContext = {
    macro,
    macroScore,
    macroTone: marketTone,
    assets,
    scannerRows,
    onChain,
  };

  const fourHour = evaluateSingleHorizon(
    '4h',
    '4 SAATLİK (4H)',
    horizonCandles?.btc4h ?? series?.btc?.candles,
    horizonCandles?.eth4h,
    ctx
  );
  const daily = evaluateSingleHorizon(
    '1d',
    'GÜNLÜK (1D)',
    horizonCandles?.btc1d,
    horizonCandles?.eth1d,
    ctx
  );
  const weekly = evaluateSingleHorizon(
    '1w',
    'HAFTALIK (1W)',
    horizonCandles?.btc1w,
    horizonCandles?.eth1w,
    ctx
  );
  const monthly = evaluateSingleHorizon(
    '1M',
    'AYLIK (1M)',
    horizonCandles?.btc1M,
    null,
    ctx
  );

  const horizons = [fourHour, daily, weekly, monthly];
  const bulls = horizons.filter((v) => v.bias === 'AL').length;
  const bears = horizons.filter((v) => v.bias === 'SAT').length;

  let alignmentTitle = 'Çoklu Zaman Karışık (Seçici Piyasa)';
  let actionDirective =
    '4 saatlik, günlük, haftalık ve aylık yapılar farklı fazda — yalnızca yüksek onaylı (≥82%) ve AutoFib destek/direnç hizalı kurulumlara odaklanın.';

  if (bulls === 4) {
    alignmentTitle = '4/4 Tam Boğa Konsensüsü (4H · 1D · 1W · 1M YUKARI)';
    actionDirective =
      '4 saatlikten aylığa tüm kapanmış mum trendleri aynı anda AL yönünde hizalı — geri çekilmelerde LONG ağırlığı artırılabilir, SHORT işlemler sınırlandırılmalı.';
  } else if (bears === 4) {
    alignmentTitle = '4/4 Tam Ayı Konsensüsü (4H · 1D · 1W · 1M AŞAĞI)';
    actionDirective =
      '4 saatlikten aylığa tüm zaman dilimlerinde düşüş yapısı hakim — sermaye koruması ve direnç/AutoFib tepkilerinde SHORT kurulumları öncelikli.';
  } else if (daily.bias === 'AL' && weekly.bias === 'AL' && monthly.bias === 'AL' && fourHour.bias !== 'AL') {
    alignmentTitle = 'Ana Boğa İçinde 4H Geri Çekilme (1D/1W/1M↑ · 4H↓/→)';
    actionDirective =
      'Günlük, haftalık ve aylık yön yukarı; 4 saatlikte kısa vadeli soğuma var — 4H destek ve AutoFib altın bölgesinde dip dönüş teyidi beklenmeli.';
  } else if (daily.bias === 'SAT' && weekly.bias === 'SAT' && monthly.bias === 'SAT' && fourHour.bias === 'AL') {
    alignmentTitle = 'Ana Ayı İçinde 4H Tepki Yükselişi (1D/1W/1M↓ · 4H↑)';
    actionDirective =
      '4H kısa vadeli tepki verse de günlük, haftalık ve aylık ana trend aşağı — direnç bölgelerinde kâr realizasyonu ve yeni satış teyidi izlenmeli.';
  } else if (weekly.bias === 'AL' && monthly.bias === 'AL' && daily.bias === 'SAT') {
    alignmentTitle = 'Ana Boğa İçinde Günlük Düzeltme (1W/1M↑ · 1D↓)';
    actionDirective =
      'Haftalık ve aylık yön yukarı, günlükte düzeltme yaşanıyor — destek / AutoFib 0.50–0.618 altın bölgesinde Bileşik DİP AL teyidi beklenmeli.';
  } else if (weekly.bias === 'SAT' && monthly.bias === 'SAT' && daily.bias === 'AL') {
    alignmentTitle = 'Ana Ayı İçinde Günlük Tepki (1W/1M↓ · 1D↑)';
    actionDirective =
      'Günlük tepki yükselişi haftalık/aylık ana düşüşe karşı çalışıyor — direnç bölgelerinde kâr realizasyonu ve TEPE SAT sinyali takip edilmeli.';
  } else if (bulls >= 3) {
    alignmentTitle = `${bulls}/4 Pozitif Çoklu Zaman Uyumu`;
    actionDirective =
      'Üst zaman dilimleri ağırlıklı olarak yukarı hizalı — kırılım ve 4H geri çekilme AL sinyalleri önceliklendirilir.';
  } else if (bears >= 3) {
    alignmentTitle = `${bears}/4 Negatif Çoklu Zaman Baskısı`;
    actionDirective =
      'Zaman dilimlerinin çoğu satış baskısında — kaldıraç düşürülmeli, yalnızca güçlü direnç tepki SAT sinyalleri izlenmeli.';
  }

  return {
    fourHour,
    daily,
    weekly,
    monthly,
    alignmentTitle,
    actionDirective,
    dataSourcesCount: 8,
    updatedAt: Date.now(),
  };
}

export function analyzeMacroRegime(
  macro: MacroData | null,
  series: MacroMarketSeriesBundle | null,
  horizonCandles?: MarketHorizonCandlesBundle | null,
  scannerRows?: ScannerCoinRow[],
  onChain?: OnChainWhaleData | null
): MacroIntelligence {
  const assets: Partial<Record<MacroAssetKey, MacroAssetTechnicals>> = {};

  if (series?.btcdom) {
    const a = analyzeMacroAsset(
      'BTCDOM',
      'BTCDOM Endeksi (Vadeli)',
      'BTCDOMUSDT Vadeli Endeks · Spot % için BTC.D · 4H',
      '',
      series.btcdom.candles,
      series.btcdom.source
    );
    if (a) assets.BTCDOM = a;
  }

  if (series?.btc) {
    const a = analyzeMacroAsset(
      'BTC',
      'BTC/USDT (Piyasa Lideri)',
      'BTCUSDT · 4H · Supertrend + UT Bot + EMA21/50',
      '$',
      series.btc.candles,
      series.btc.source
    );
    if (a) assets.BTC = a;
  }

  if (series?.usdtd) {
    const a = analyzeMacroAsset(
      'USDTD',
      'USDT.D (Stablecoin Payı)',
      'Stablecoin / Toplam Piyasa Değeri (%)',
      '%',
      series.usdtd.candles,
      series.usdtd.source
    );
    if (a) assets.USDTD = a;
  }

  if (series?.othersd) {
    const a = analyzeMacroAsset(
      'OTHERSD',
      'OTHERS.D (Altcoin Payı)',
      'Majör Altcoin Rotasyon Endeksi (%)',
      '%',
      series.othersd.candles,
      series.othersd.source
    );
    if (a) assets.OTHERSD = a;
  }

  if (series?.dxy) {
    const a = analyzeMacroAsset(
      'DXY',
      'DXY (ABD Dolar Endeksi)',
      'DX-Y.NYB · Küresel Likidite Göstergesi',
      '',
      series.dxy.candles,
      series.dxy.source
    );
    if (a) assets.DXY = a;
  }

  const btcdomTrend = assets.BTCDOM?.trend ?? 'YATAY';
  const btcTrend = assets.BTC?.trend ?? (macro?.btcTicker && macro.btcTicker.priceChangePercent >= 1.5 ? 'YÜKSELİŞ' : macro?.btcTicker && macro.btcTicker.priceChangePercent <= -1.5 ? 'DÜŞÜŞ' : 'YATAY');
  const usdtdTrend = assets.USDTD?.trend ?? 'YATAY';
  const othersTrend = assets.OTHERSD?.trend ?? 'YATAY';
  const dxyTrend = assets.DXY?.trend ?? 'YATAY';

  // Aligned temporal log-return correlations (14d window)
  const corrResBtcUsdtD = calcAlignedCorrelation(series?.btc?.candles, series?.usdtd?.candles, 14);
  const corrResBtcDomUsdtD = calcAlignedCorrelation(series?.btcdom?.candles, series?.usdtd?.candles, 14);
  const corrResOthersBtcDom = calcAlignedCorrelation(series?.othersd?.candles, series?.btcdom?.candles, 14);
  const corrResBtcDxy = calcAlignedCorrelation(series?.btc?.candles, series?.dxy?.candles, 14);
  const corrBtcUsdtD = corrResBtcUsdtD.r;
  const corrBtcDomUsdtD = corrResBtcDomUsdtD.r;
  const corrOthersBtcDom = corrResOthersBtcDom.r;
  const corrBtcDxy = corrResBtcDxy.r;

  let altBuyBoost = 0;
  let altSellBoost = 0;
  let btcBuyBoost = 0;
  let btcSellBoost = 0;
  let macroScore = 50;

  let regimeCode: MacroRegimeCode = 'MIXED';
  let regimeTitle = 'Karışık Makro Rotasyon';
  let marketTone: MacroIntelligence['marketTone'] = 'NÖTR';
  let commentaryHeadline = 'Makro varlıklarda net yönlü konsensüs bekleniyor.';

  // Core Cross-Asset Matrix Rules
  if (btcdomTrend === 'DÜŞÜŞ' && btcTrend === 'YÜKSELİŞ') {
    regimeCode = 'ALTCOIN_RALLY';
    regimeTitle = 'Altcoin Ralli Penceresi (BTC↑ + BTC.D↓)';
    marketTone = 'ALTCOİN ROTASYONU';
    altBuyBoost += 11;
    btcBuyBoost += 7;
    altSellBoost -= 8;
    macroScore += 22;
    commentaryHeadline =
      'BTC yükselirken BTC Dominansı düşüyor — Altcoinlerde en güçlü AL sinyalleri için ideal ortam.';
  } else if (btcTrend === 'YÜKSELİŞ' && btcdomTrend === 'YÜKSELİŞ') {
    regimeCode = 'BTC_LED_BULL';
    regimeTitle = 'BTC Liderliğinde Yükseliş (BTC↑ + BTC.D↑)';
    marketTone = 'BTC LİDERLİĞİ';
    btcBuyBoost += 9;
    altBuyBoost += 2;
    macroScore += 14;
    commentaryHeadline =
      'BTC güçlü yükselirken dominansı da çekiyor — BTC AL sinyalleri öncelikli, altcoinlerde seçici olunmalı.';
  } else if (btcdomTrend === 'DÜŞÜŞ' && btcTrend === 'YATAY') {
    regimeCode = 'ROTATION_BUILDUP';
    regimeTitle = 'Altcoin Birikim Rotasyonu (BTC Yatay + BTC.D↓)';
    marketTone = 'ALTCOİN ROTASYONU';
    altBuyBoost += 7;
    altSellBoost -= 4;
    macroScore += 10;
    commentaryHeadline =
      'BTC yatay tutunurken BTC.D gevşiyor — güçlü teknik yapıya sahip altcoinlerde AL fırsatları artıyor.';
  } else if (btcTrend === 'DÜŞÜŞ' && btcdomTrend === 'YÜKSELİŞ') {
    regimeCode = 'FLIGHT_TO_SAFETY';
    regimeTitle = 'Altcoinlerden Kaçış (BTC↓ + BTC.D↑)';
    marketTone = 'RİSK-OFF';
    altSellBoost += 11;
    altBuyBoost -= 12;
    btcSellBoost += 7;
    btcBuyBoost -= 8;
    macroScore -= 22;
    commentaryHeadline =
      'BTC zayıflarken BTC.D yükseliyor — altcoinlerde sermaye çıkışı hızlanıyor, AL sinyalleri kısıtlanmalı.';
  } else if (btcTrend === 'DÜŞÜŞ') {
    regimeCode = 'RISK_OFF';
    regimeTitle = 'Piyasa Satış Baskısı (BTC↓)';
    marketTone = 'RİSK-OFF';
    altSellBoost += 8;
    btcSellBoost += 8;
    altBuyBoost -= 9;
    btcBuyBoost -= 8;
    macroScore -= 16;
    commentaryHeadline =
      'BTC düşüş trendinde — genel kripto piyasasında risk-off baskısı hakim, SAT sinyalleri öne çıkıyor.';
  }

  // USDT.D confirmation (inverse to crypto liquidity)
  if (usdtdTrend === 'DÜŞÜŞ') {
    altBuyBoost += 4;
    btcBuyBoost += 4;
    altSellBoost -= 3;
    macroScore += 9;
  } else if (usdtdTrend === 'YÜKSELİŞ') {
    altSellBoost += 5;
    btcSellBoost += 5;
    altBuyBoost -= 6;
    btcBuyBoost -= 5;
    macroScore -= 11;
    if (regimeCode === 'MIXED') {
      regimeCode = 'RISK_OFF';
      regimeTitle = 'Stablecoin’e Kaçış (USDT.D↑)';
      marketTone = 'RİSK-OFF';
      commentaryHeadline = 'USDT.D yükseliyor — piyasadan nakde çıkış var, AL sinyallerinde temkinli olun.';
    }
  }

  // OTHERS.D confirmation (altcoin breadth)
  if (othersTrend === 'YÜKSELİŞ') {
    altBuyBoost += 4;
    altSellBoost -= 3;
    macroScore += 7;
  } else if (othersTrend === 'DÜŞÜŞ') {
    altSellBoost += 3;
    altBuyBoost -= 4;
    macroScore -= 6;
  }

  // DXY confirmation (inverse to global liquidity)
  if (dxyTrend === 'DÜŞÜŞ') {
    altBuyBoost += 3;
    btcBuyBoost += 3;
    macroScore += 6;
    if (marketTone === 'NÖTR') marketTone = 'RİSK-ON';
  } else if (dxyTrend === 'YÜKSELİŞ') {
    altSellBoost += 4;
    btcSellBoost += 4;
    altBuyBoost -= 4;
    btcBuyBoost -= 4;
    macroScore -= 7;
  }

  // Temporal Lead-Lag Divergence Steering (BTC.D vs OTHERS.D / USDT.D)
  let leadLagNote = 'BTC.D, USDT.D ve OTHERS.D zamansal korelasyonu dengeli seyrediyor.';
  if (corrBtcUsdtD <= -0.55 && usdtdTrend === 'YÜKSELİŞ') {
    leadLagNote = `Kuvvetli ters likidite bağı (BTC↔USDT.D r=${corrBtcUsdtD}): USDT.D artışı BTC ve altcoinlerde satış dalgasını tetikliyor.`;
    altSellBoost += 2;
    btcSellBoost += 2;
    macroScore -= 4;
  } else if (corrOthersBtcDom <= -0.45 && btcdomTrend === 'DÜŞÜŞ' && othersTrend === 'YÜKSELİŞ') {
    leadLagNote = `Net altcoin rotasyonu (OTHERS.D↔BTC.D r=${corrOthersBtcDom}): BTC.D gevşerken sermaye doğrudan altcoinlere kayıyor.`;
    altBuyBoost += 3;
    macroScore += 4;
  } else if (corrBtcDxy <= -0.45 && dxyTrend === 'YÜKSELİŞ') {
    leadLagNote = `Küresel dolar sıkılaşması (BTC↔DXY r=${corrBtcDxy}): DXY yükselişi kripto risk iştahını baskılıyor.`;
    btcBuyBoost -= 2;
    altBuyBoost -= 2;
  } else if (assets.BTCDOM?.bub3Value !== undefined && assets.BTCDOM.bub3Value >= 32 && assets.USDTD?.trend !== 'YÜKSELİŞ') {
    leadLagNote = 'BTC.D aşırı alım tepe bölgesine yaklaşıyor — kısa süre içinde altcoin rotasyonu başlayabilir.';
  }

  // Fear & Greed context nudge
  if (macro?.fearGreedValue !== null && macro?.fearGreedValue !== undefined) {
    if (macro.fearGreedValue <= 24) {
      macroScore += usdtdTrend === 'DÜŞÜŞ' ? 4 : -2;
    } else if (macro.fearGreedValue >= 78 && dxyTrend === 'YÜKSELİŞ') {
      macroScore -= 4;
    }
  }

  macroScore = Math.round(Math.max(0, Math.min(100, macroScore)));
  altBuyBoost = Math.round(Math.max(-18, Math.min(16, altBuyBoost)));
  altSellBoost = Math.round(Math.max(-14, Math.min(16, altSellBoost)));
  btcBuyBoost = Math.round(Math.max(-14, Math.min(14, btcBuyBoost)));
  btcSellBoost = Math.round(Math.max(-14, Math.min(14, btcSellBoost)));

  const bullets: string[] = [];
  if (assets.BTCDOM) {
    bullets.push(
      `BTC.D (${assets.BTCDOM.lastValue}): ${assets.BTCDOM.trend} · ST:${assets.BTCDOM.supertrendDir === 1 ? 'AL' : 'SAT'} · UT:${assets.BTCDOM.utBotDir === 1 ? 'AL' : 'SAT'} · BUB3 ${assets.BTCDOM.bub3Value}`
    );
  }
  if (assets.BTC) {
    bullets.push(
      `BTC (${assets.BTC.trend}): $${assets.BTC.lastValue.toLocaleString('en-US')} · 7g ${assets.BTC.changePct7d >= 0 ? '+' : ''}${assets.BTC.changePct7d}% · RSI ${assets.BTC.rsi !== null ? assets.BTC.rsi : 'VERİ YOK'}`
    );
  }
  if (assets.USDTD) {
    bullets.push(
      `USDT.D (${assets.USDTD.trend}): %${assets.USDTD.lastValue.toFixed(2)} · 7g ${assets.USDTD.changePct7d >= 0 ? '+' : ''}${assets.USDTD.changePct7d}% (${assets.USDTD.trend === 'DÜŞÜŞ' ? 'Nakit piyasaya giriyor' : assets.USDTD.trend === 'YÜKSELİŞ' ? 'Nakde kaçış' : 'Dengeli'})`
    );
  }
  if (assets.OTHERSD) {
    bullets.push(
      `OTHERS.D (${assets.OTHERSD.trend}): %${assets.OTHERSD.lastValue.toFixed(2)} · 7g ${assets.OTHERSD.changePct7d >= 0 ? '+' : ''}${assets.OTHERSD.changePct7d}%`
    );
  }
  if (assets.DXY) {
    bullets.push(
      `DXY (${assets.DXY.trend}): ${assets.DXY.lastValue.toFixed(2)} · 7g ${assets.DXY.changePct7d >= 0 ? '+' : ''}${assets.DXY.changePct7d}% (${assets.DXY.trend === 'DÜŞÜŞ' ? 'Risk-On' : assets.DXY.trend === 'YÜKSELİŞ' ? 'Dolar Baskısı' : 'Nötr'})`
    );
  }

  const btcEffectNote =
    btcBuyBoost >= 5
      ? `BTC AL Sinyalleri Güçlendirildi (+${btcBuyBoost} çarpan): BTC trendi, USDT.D ve DXY uyumu pozitif.`
      : btcSellBoost >= 5
      ? `BTC SAT Sinyalleri Güçlendirildi (+${btcSellBoost} çarpan): Makro dolar/stablecoin baskısı yükselişte.`
      : 'BTC sinyalleri nötr makro ağırlık ile teknik teyide göre filtreleniyor.';

  const altcoinEffectNote =
    altBuyBoost >= 8
      ? `Altcoin AL Sinyalleri Güçlendirildi (+${altBuyBoost}): BTC.D düşüşü + BTC/OTHERS.D desteği altcoin kırılımlarını kuvvetlendiriyor.`
      : altSellBoost >= 8
      ? `Altcoin SAT Sinyalleri Güçlendirildi (+${altSellBoost}): BTC.D/USDT.D yükselişi altcoinlerde likidite çekilmesine işaret ediyor.`
      : altBuyBoost <= -6
      ? `Altcoin AL Sinyalleri Kısıtlandı (${altBuyBoost}): Makro rüzgar ters, yalnızca yüksek onaylı setup izlenmeli.`
      : 'Altcoinlerde seçici makro filtre devrede — sektör ve göreli güç (RS vs BTC) belirleyici.';

  const corrSummaryText = `14g Log-Getiri Korelasyonları: BTC↔USDT.D r=${corrBtcUsdtD >= 0 ? '+' : ''}${corrBtcUsdtD} (n=${corrResBtcUsdtD.n}) · BTCDOM↔USDT.D r=${corrBtcDomUsdtD >= 0 ? '+' : ''}${corrBtcDomUsdtD} (n=${corrResBtcDomUsdtD.n}) · OTHERS.D↔BTCDOM r=${corrOthersBtcDom >= 0 ? '+' : ''}${corrOthersBtcDom} (n=${corrResOthersBtcDom.n}) · BTC↔DXY r=${corrBtcDxy >= 0 ? '+' : ''}${corrBtcDxy} (n=${corrResBtcDxy.n})`;
  const commentarySummary = `${regimeTitle} · Makro Risk İştah Skoru ${macroScore}/100. ${altcoinEffectNote}`;

  // Liquidity Pulse (-100..+100): combines USDT.D inverse flow + DXY inverse pressure + BTC impulse
  let liqRaw = 0;
  if (usdtdTrend === 'DÜŞÜŞ') liqRaw += 38;
  else if (usdtdTrend === 'YÜKSELİŞ') liqRaw -= 40;
  if (dxyTrend === 'DÜŞÜŞ') liqRaw += 26;
  else if (dxyTrend === 'YÜKSELİŞ') liqRaw -= 28;
  if (btcTrend === 'YÜKSELİŞ') liqRaw += 22;
  else if (btcTrend === 'DÜŞÜŞ') liqRaw -= 22;
  if (othersTrend === 'YÜKSELİŞ') liqRaw += 14;
  else if (othersTrend === 'DÜŞÜŞ') liqRaw -= 12;
  liqRaw = Math.max(-100, Math.min(100, Math.round(liqRaw)));

  const liquidityPulse: MacroIntelligence['liquidityPulse'] = {
    score: liqRaw,
    label:
      liqRaw >= 45
        ? 'GÜÇLÜ GİRİŞ'
        : liqRaw >= 15
        ? 'ILIMLI GİRİŞ'
        : liqRaw <= -45
        ? 'NAKDE KAÇIŞ'
        : liqRaw <= -15
        ? 'ÇIKIŞ BASKISI'
        : 'NÖTR',
    detail:
      liqRaw >= 20
        ? 'Stablecoin (USDT.D) & dolar baskısı gevşiyor — spot ve vadeli risk iştahı genişliyor.'
        : liqRaw <= -20
        ? 'USDT.D ve/veya DXY yükselerek riskli varlıklardan nakde çekilmeyi tetikliyor.'
        : 'Likidite akışı dengede — hacim kırılımları seçici takip edilmeli.',
  };

  const altcoinExposure: NonNullable<MacroIntelligence['rotationPhase']>['altcoinExposure'] =
    regimeCode === 'ALTCOIN_RALLY' || (altBuyBoost >= 7 && liqRaw >= 15)
      ? 'YÜKSEK'
      : regimeCode === 'ROTATION_BUILDUP' || regimeCode === 'BTC_LED_BULL' || macroScore >= 52
      ? 'SEÇİCİ'
      : macroScore <= 38 || regimeCode === 'FLIGHT_TO_SAFETY'
      ? 'DEFANSİF'
      : 'DÜŞÜK';

  const rotationPhase: MacroIntelligence['rotationPhase'] = {
    label:
      regimeCode === 'ALTCOIN_RALLY'
        ? 'Faz 3 · Altcoin Rotasyonu'
        : regimeCode === 'BTC_LED_BULL'
        ? 'Faz 1 · BTC Dominans Liderliği'
        : regimeCode === 'ROTATION_BUILDUP'
        ? 'Faz 2 · Erken Altcoin Birikimi'
        : regimeCode === 'FLIGHT_TO_SAFETY' || regimeCode === 'RISK_OFF'
        ? 'Faz 4 · Risk-Off / Savunma'
        : 'Geçiş Fazı · Dengeli Piyasa',
    altcoinExposure,
    actionBias:
      altcoinExposure === 'YÜKSEK'
        ? 'BTC.D düşerken güçlü altcoinlerde trend yönlü LONG ağırlığı artırılabilir.'
        : altcoinExposure === 'SEÇİCİ'
        ? 'Yalnızca yüksek RS ve pozitif CMF/OBV teyitli lider paritelerde işlem açılmalı.'
        : altcoinExposure === 'DEFANSİF'
        ? 'Sermaye koruması öncelikli — düşük kaldıraç, sıkı stop veya SHORT kurulumları öne alınmalı.'
        : 'Yatay rotasyon — yüksek güven skoru (≥85) dışı girişler elenmeli.',
  };

  const horizonDiagnosis = computeMarketHorizonDiagnosis(
    macroScore,
    marketTone,
    series,
    assets,
    macro,
    horizonCandles,
    scannerRows,
    onChain
  );

  return {
    regimeCode,
    regimeTitle,
    marketTone,
    macroScore,
    altBuyBoost,
    altSellBoost,
    btcBuyBoost,
    btcSellBoost,
    commentaryHeadline,
    commentarySummary,
    commentaryBullets: bullets,
    btcEffectNote,
    altcoinEffectNote,
    assets,
    correlations: {
      btcVsUsdtD: corrBtcUsdtD,
      btcDomVsUsdtD: corrBtcDomUsdtD,
      othersVsBtcDom: corrOthersBtcDom,
      btcVsDxy: corrBtcDxy,
      sampleCounts: {
        btcVsUsdtD: corrResBtcUsdtD.n,
        btcDomVsUsdtD: corrResBtcDomUsdtD.n,
        othersVsBtcDom: corrResOthersBtcDom.n,
        btcVsDxy: corrResBtcDxy.n,
      },
      isLogReturn: true,
      leadLagNote,
      summaryText: corrSummaryText,
    },
    liquidityPulse,
    rotationPhase,
    horizonDiagnosis,
    updatedAt: Date.now(),
  };
}
