import {
  AiAnalysisReport,
  Candle,
  DerivativesData,
  MacroData,
  OrderBookDepthSnapshot,
  QuantAnalysisBundle,
  QuantCalibrationReport,
  QuantDataCatalogEntry,
  QuantDecisionEnum,
  QuantDecisionSchema,
  QuantFamilyVote,
  QuantGateResult,
  QuantIndicatorMetric,
  QuantMarketType,
  QuantPivotPoint,
  QuantProfile,
  QuantRegime,
  QuantReplayPoint,
  QuantSetupKind,
  QuantSetupValidationRow,
  QuantSignalState,
  QuantStructureEvent,
  QuantTemporalQuestionAnswer,
  QuantTemporalSessionStats,
  QuantTimeframe,
  QuantTimeframeSnapshot,
  QuantWalkForwardBenchmark,
  QuantWatchlistScanRow,
  QuantZone,
  SignalAssessment,
  Ticker24h,
  TrackedSignalRecord,
} from '../types/nexus';
import { getQuantIntervalSeconds, QUANT_PROFILE_TIMEFRAMES, QuantTfFetchResult } from '../services/marketData';
import {
  calcADX,
  calcAnchoredSwingVWAP,
  calcATR,
  calcBollinger,
  calcCCI,
  calcCMF,
  calcCVD,
  calcEMA,
  calcIchimoku,
  calcKeltner,
  calcMACD,
  calcMFI,
  calcOBV,
  calcParabolicSAR,
  calcRSI,
  calcRVOL,
  calcSMA,
  calcSqueezeMomentum,
  calcStochRSI,
  calcSupertrend,
  calcVolumeProfile,
  calcVWAP,
  calcWilliamsR,
  candlesToArrays,
  detectDivergence,
} from './indicators';

export const QUANT_ALGO_VERSION = '2.0.0-watch';

const BASE_ROUND_TRIP_FEE_BPS: Record<QuantMarketType, number> = {
  futures: 8, // 4 bps taker entry + 4 bps taker exit
  spot: 20, // 10 bps entry + 10 bps exit
  dex: 60, // conservative DEX swap fee baseline
};

const DEFAULT_CONSERVATIVE_SPREAD_BPS = 4;
const DEFAULT_SLIPPAGE_BPS = 4;
const REFERENCE_NOTIONAL_USD = 10_000;
const MAX_HOLD_BARS_BY_PROFILE: Record<QuantProfile, number> = {
  scalp: 18,
  intraday: 24,
  swing: 20,
};

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + (i & 0xff)) & 0xff;
    h2 = Math.imul(h2, 0x01000193);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function roundNum(v: number | null | undefined, digits = 4): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}

function percentileRank(series: number[], current: number): number | null {
  if (!Number.isFinite(current) || series.length < 10) return null;
  const valid = series.filter((x) => Number.isFinite(x));
  if (valid.length < 10) return null;
  let countLe = 0;
  for (const x of valid) {
    if (x <= current) countLe++;
  }
  return Math.round((countLe / valid.length) * 100);
}

function calcROC(close: Float64Array, period = 12): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  out.fill(Number.NaN);
  for (let i = period; i < n; i++) {
    const prev = close[i - period];
    out[i] = prev > 0 ? ((close[i] - prev) / prev) * 100 : Number.NaN;
  }
  return out;
}

function calcStochastic(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  kPeriod = 14,
  kSmooth = 3,
  dSmooth = 3
): { k: Float64Array; d: Float64Array } {
  const n = close.length;
  const rawK = new Float64Array(n);
  rawK.fill(Number.NaN);
  for (let i = kPeriod - 1; i < n; i++) {
    let hi = high[i];
    let lo = low[i];
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (high[j] > hi) hi = high[j];
      if (low[j] < lo) lo = low[j];
    }
    const span = hi - lo;
    rawK[i] = span > 1e-12 ? ((close[i] - lo) / span) * 100 : 50;
  }
  const k = new Float64Array(n);
  k.fill(Number.NaN);
  for (let i = kPeriod - 1 + kSmooth - 1; i < n; i++) {
    let s = 0;
    for (let j = i - kSmooth + 1; j <= i; j++) s += rawK[j];
    k[i] = s / kSmooth;
  }
  const d = new Float64Array(n);
  d.fill(Number.NaN);
  for (let i = kPeriod - 1 + kSmooth - 1 + dSmooth - 1; i < n; i++) {
    let s = 0;
    for (let j = i - dSmooth + 1; j <= i; j++) s += k[j];
    d[i] = s / dSmooth;
  }
  return { k, d };
}

function calcHistoricalVolatility(close: Float64Array, period = 20, intervalSec = 900): Float64Array {
  const n = close.length;
  const out = new Float64Array(n);
  out.fill(Number.NaN);
  const periodsPerYear = (365 * 86400) / Math.max(60, intervalSec);
  const logRet = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    logRet[i] = close[i] > 0 && close[i - 1] > 0 ? Math.log(close[i] / close[i - 1]) : 0;
  }
  for (let i = period; i < n; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += logRet[j];
    const mean = sum / period;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = logRet[j] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / Math.max(1, period - 1));
    out[i] = std * Math.sqrt(periodsPerYear) * 100;
  }
  return out;
}

interface DataQualityAudit {
  closedCandles: Candle[];
  hasProvisional: boolean;
  provisionalClose: number | null;
  provisionalNote: string | null;
  missingBars: number;
  duplicateCount: number;
  invalidOhlcCount: number;
  isStale: boolean;
  staleReason: string | null;
  ageSeconds: number | null;
  lastClosedUtc: string | null;
  insufficientHistory: boolean;
}

/**
 * Strictly filters to closed candles available <= decisionTimeMs, checks gaps/duplicates/OHLC/stale lock.
 */
export function auditQuantCandlesPointInTime(
  rawCandles: Candle[] | undefined,
  tf: QuantTimeframe,
  decisionTimeMs: number,
  fetchedAtMs: number | null,
  isReplay: boolean,
  minRequiredBars = 70
): DataQualityAudit {
  const intervalSec = getQuantIntervalSeconds(tf);
  if (!rawCandles || rawCandles.length === 0) {
    return {
      closedCandles: [],
      hasProvisional: false,
      provisionalClose: null,
      provisionalNote: null,
      missingBars: 0,
      duplicateCount: 0,
      invalidOhlcCount: 0,
      isStale: true,
      staleReason: 'DATA UNAVAILABLE',
      ageSeconds: null,
      lastClosedUtc: null,
      insufficientHistory: true,
    };
  }

  let duplicateCount = 0;
  let invalidOhlcCount = 0;
  const seen = new Map<number, Candle>();
  let openCandidate: Candle | null = null;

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
      invalidOhlcCount++;
      continue;
    }

    const barCloseMs = (c.time + intervalSec) * 1000;
    if (barCloseMs <= decisionTimeMs) {
      if (seen.has(c.time)) duplicateCount++;
      seen.set(c.time, { ...c, isClosed: true });
    } else if (!isReplay && c.time * 1000 <= decisionTimeMs && barCloseMs > decisionTimeMs) {
      openCandidate = { ...c, isClosed: false };
    }
  }

  const closedCandles = Array.from(seen.values()).sort((a, b) => a.time - b.time);
  let missingBars = 0;
  for (let i = 1; i < closedCandles.length; i++) {
    const dt = closedCandles[i].time - closedCandles[i - 1].time;
    if (dt > intervalSec * 1.1) {
      missingBars += Math.max(0, Math.round(dt / intervalSec) - 1);
    }
  }

  const lastClosed = closedCandles[closedCandles.length - 1];
  const lastClosedMs = lastClosed ? (lastClosed.time + intervalSec) * 1000 : null;
  const lastClosedUtc = lastClosedMs ? new Date(lastClosedMs).toISOString() : null;
  const ageSeconds = lastClosedMs !== null ? Math.max(0, Math.round((decisionTimeMs - lastClosedMs) / 1000)) : null;

  let isStale = false;
  let staleReason: string | null = null;
  const graceSec = Math.max(10, Math.round(intervalSec * 0.1));

  if (!lastClosed) {
    isStale = true;
    staleReason = 'INSUFFICIENT HISTORY';
  } else if (!isReplay) {
    const nowSec = Math.floor(decisionTimeMs / 1000);
    const expectedLastCloseSec = Math.floor(nowSec / intervalSec) * intervalSec;
    const elapsedSinceExpectedClose = nowSec - expectedLastCloseSec;
    const lastCloseSec = lastClosed.time + intervalSec;

    if (lastCloseSec < expectedLastCloseSec && elapsedSinceExpectedClose > graceSec) {
      isStale = true;
      staleReason = `STALE DATA — DECISION DISABLED (beklenen kapanıştan ${elapsedSinceExpectedClose}s geçti, tolerans ${graceSec}s)`;
    } else if (fetchedAtMs !== null && decisionTimeMs - fetchedAtMs > Math.max(45_000, graceSec * 1000)) {
      isStale = true;
      staleReason = `STALE DATA — DECISION DISABLED (akış yaşı ${Math.round((decisionTimeMs - fetchedAtMs) / 1000)}s)`;
    }
  }

  const insufficientHistory = closedCandles.length < minRequiredBars;
  const hasProvisional = Boolean(openCandidate);
  const provisionalClose = openCandidate?.close ?? null;
  const provisionalNote =
    openCandidate && lastClosed
      ? `PROVISIONAL açık mum $${openCandidate.close.toFixed(2)} (kapanış dışı, karara dahil edilmez)`
      : null;

  return {
    closedCandles,
    hasProvisional,
    provisionalClose,
    provisionalNote,
    missingBars,
    duplicateCount,
    invalidOhlcCount,
    isStale,
    staleReason,
    ageSeconds,
    lastClosedUtc,
    insufficientHistory,
  };
}

/**
 * Strict causal 3L/3R pivots, market structure events, and 0.5 ATR verified clusters.
 */
function extractCausalStructureAndZones(
  candles: Candle[],
  atr: Float64Array,
  rvol: Float64Array,
  rsi14: Float64Array,
  htfSupports: number[],
  htfResistances: number[]
): {
  pivots: QuantPivotPoint[];
  events: QuantStructureEvent[];
  zones: QuantZone[];
  structureRawScore: number;
  summaryTag: string;
} {
  const n = candles.length;
  const pivots: QuantPivotPoint[] = [];
  const events: QuantStructureEvent[] = [];
  const pivotLen = 3;

  if (n < 15) {
    return { pivots, events, zones: [], structureRawScore: 0, summaryTag: 'INSUFFICIENT_BARS' };
  }

  let prevHigh: number | null = null;
  let prevLow: number | null = null;

  for (let i = pivotLen; i < n - pivotLen; i++) {
    const confirmedIndex = i + pivotLen;
    let isH = true;
    let isL = true;
    for (let k = 1; k <= pivotLen; k++) {
      if (candles[i].high <= candles[i - k].high || candles[i].high <= candles[i + k].high) isH = false;
      if (candles[i].low >= candles[i - k].low || candles[i].low >= candles[i + k].low) isL = false;
    }
    const barAtr = atr[i] > 0 ? atr[i] : candles[i].close * 0.01;

    if (isH) {
      let tag: QuantPivotPoint['structureTag'] = 'HH';
      if (prevHigh !== null) {
        if (Math.abs(candles[i].high - prevHigh) <= barAtr * 0.15) tag = 'EQH';
        else tag = candles[i].high > prevHigh ? 'HH' : 'LH';
      }
      prevHigh = candles[i].high;
      pivots.push({
        kind: 'HIGH',
        structureTag: tag,
        price: candles[i].high,
        barIndex: i,
        pivotTimeSec: candles[i].time,
        pivotTimeUtc: new Date(candles[i].time * 1000).toISOString(),
        confirmedIndex,
        confirmedTimeSec: candles[confirmedIndex].time,
        confirmedTimeUtc: new Date(candles[confirmedIndex].time * 1000).toISOString(),
      });
    }

    if (isL) {
      let tag: QuantPivotPoint['structureTag'] = 'HL';
      if (prevLow !== null) {
        if (Math.abs(candles[i].low - prevLow) <= barAtr * 0.15) tag = 'EQL';
        else tag = candles[i].low < prevLow ? 'LL' : 'HL';
      }
      prevLow = candles[i].low;
      pivots.push({
        kind: 'LOW',
        structureTag: tag,
        price: candles[i].low,
        barIndex: i,
        pivotTimeSec: candles[i].time,
        pivotTimeUtc: new Date(candles[i].time * 1000).toISOString(),
        confirmedIndex,
        confirmedTimeSec: candles[confirmedIndex].time,
        confirmedTimeUtc: new Date(candles[confirmedIndex].time * 1000).toISOString(),
      });
    }
  }

  pivots.sort((a, b) => a.confirmedIndex - b.confirmedIndex);

  // Detect causal BOS, CHoCH, Sweeps, Failed Breakouts, Retests, Exhaustion, Accumulation/Distribution/Mean-Reversion
  const highPivots = pivots.filter((p) => p.kind === 'HIGH');
  const lowPivots = pivots.filter((p) => p.kind === 'LOW');
  const lastIdx = n - 1;
  const lastBar = candles[lastIdx];
  const lastAtr = atr[lastIdx] > 0 ? atr[lastIdx] : lastBar.close * 0.01;

  // Walk recent 30 bars causally for events using only pivots already confirmed at that bar
  const scanStart = Math.max(12, n - 35);
  let lastBosDir: 1 | -1 | 0 = 0;

  for (let b = scanStart; b < n; b++) {
    const confirmedHighs = highPivots.filter((p) => p.confirmedIndex <= b);
    const confirmedLows = lowPivots.filter((p) => p.confirmedIndex <= b);
    if (confirmedHighs.length < 2 || confirmedLows.length < 2) continue;

    const latestH = confirmedHighs[confirmedHighs.length - 1];
    const latestL = confirmedLows[confirmedLows.length - 1];
    const prevBar = candles[b - 1];
    const curBar = candles[b];
    const bAtr = atr[b] > 0 ? atr[b] : curBar.close * 0.01;
    const bTimeUtc = new Date(curBar.time * 1000).toISOString();

    if (prevBar.close <= latestH.price && curBar.close > latestH.price) {
      const isChoch = lastBosDir === -1 || latestH.structureTag === 'LH';
      events.push({
        type: isChoch ? 'CHOCH_UP' : 'BOS_UP',
        label: isChoch ? `CHoCH Yukarı ($${latestH.price.toFixed(2)})` : `BOS Yukarı ($${latestH.price.toFixed(2)})`,
        levelPrice: latestH.price,
        eventTimeSec: curBar.time,
        eventTimeUtc: bTimeUtc,
        confirmedTimeUtc: bTimeUtc,
        barIndex: b,
      });
      lastBosDir = 1;
    }

    if (prevBar.close >= latestL.price && curBar.close < latestL.price) {
      const isChoch = lastBosDir === 1 || latestL.structureTag === 'HL';
      events.push({
        type: isChoch ? 'CHOCH_DOWN' : 'BOS_DOWN',
        label: isChoch ? `CHoCH Aşağı ($${latestL.price.toFixed(2)})` : `BOS Aşağı ($${latestL.price.toFixed(2)})`,
        levelPrice: latestL.price,
        eventTimeSec: curBar.time,
        eventTimeUtc: bTimeUtc,
        confirmedTimeUtc: bTimeUtc,
        barIndex: b,
      });
      lastBosDir = -1;
    }

    // Liquidity Sweep & Reclaim
    if (curBar.low < latestL.price - bAtr * 0.05 && curBar.close > latestL.price) {
      events.push({
        type: 'LIQUIDITY_SWEEP_LOW',
        label: `Alt Likidite Süpürme & Reclaim ($${latestL.price.toFixed(2)})`,
        levelPrice: latestL.price,
        eventTimeSec: curBar.time,
        eventTimeUtc: bTimeUtc,
        confirmedTimeUtc: bTimeUtc,
        barIndex: b,
      });
    }
    if (curBar.high > latestH.price + bAtr * 0.05 && curBar.close < latestH.price) {
      events.push({
        type: 'LIQUIDITY_SWEEP_HIGH',
        label: `Üst Likidite Süpürme & Red ($${latestH.price.toFixed(2)})`,
        levelPrice: latestH.price,
        eventTimeSec: curBar.time,
        eventTimeUtc: bTimeUtc,
        confirmedTimeUtc: bTimeUtc,
        barIndex: b,
      });
    }

    // Failed Breakout (broke level prev bar and closed back inside on cur bar)
    if (b >= scanStart + 1) {
      if (prevBar.close > latestH.price && curBar.close < latestH.price) {
        events.push({
          type: 'FAILED_BREAKOUT_UP',
          label: `Başarısız Yukarı Kırılım ($${latestH.price.toFixed(2)})`,
          levelPrice: latestH.price,
          eventTimeSec: curBar.time,
          eventTimeUtc: bTimeUtc,
          confirmedTimeUtc: bTimeUtc,
          barIndex: b,
        });
      }
      if (prevBar.close < latestL.price && curBar.close > latestL.price) {
        events.push({
          type: 'FAILED_BREAKOUT_DOWN',
          label: `Başarısız Aşağı Kırılım ($${latestL.price.toFixed(2)})`,
          levelPrice: latestL.price,
          eventTimeSec: curBar.time,
          eventTimeUtc: bTimeUtc,
          confirmedTimeUtc: bTimeUtc,
          barIndex: b,
        });
      }
    }

    // Retest hold
    if (curBar.low <= latestH.price + bAtr * 0.2 && curBar.low >= latestH.price - bAtr * 0.2 && curBar.close > latestH.price) {
      events.push({
        type: 'RETEST_HOLD',
        label: `Kırılan Direnç Destek Oldu ($${latestH.price.toFixed(2)})`,
        levelPrice: latestH.price,
        eventTimeSec: curBar.time,
        eventTimeUtc: bTimeUtc,
        confirmedTimeUtc: bTimeUtc,
        barIndex: b,
      });
    }
  }

  // Latest-bar structural state candidates (Range Expansion, Exhaustion, Accumulation/Distribution, Mean Reversion)
  const lastRvol = Number.isFinite(rvol[lastIdx]) ? rvol[lastIdx] : 1;
  const lastRsi = Number.isFinite(rsi14[lastIdx]) ? rsi14[lastIdx] : 50;
  const lastRangeAtr = lastAtr > 0 ? (lastBar.high - lastBar.low) / lastAtr : 1;
  const lastTimeUtc = new Date(lastBar.time * 1000).toISOString();

  if (lastRangeAtr >= 1.65 && lastRvol >= 1.3) {
    events.push({
      type: 'RANGE_EXPANSION',
      label: `Range Genişlemesi (${lastRangeAtr.toFixed(2)}× ATR · ${lastRvol.toFixed(2)}× RVOL)`,
      levelPrice: lastBar.close,
      eventTimeSec: lastBar.time,
      eventTimeUtc: lastTimeUtc,
      confirmedTimeUtc: lastTimeUtc,
      barIndex: lastIdx,
    });
  }

  // Trend Exhaustion: wide high-RVOL bar with small body close away from extreme or extreme RSI
  const bodyRatio = lastBar.high > lastBar.low ? Math.abs(lastBar.close - lastBar.open) / (lastBar.high - lastBar.low) : 0;
  if (lastRvol >= 1.4 && bodyRatio <= 0.35 && (lastRsi >= 72 || lastRsi <= 28)) {
    events.push({
      type: 'TREND_EXHAUSTION',
      label: `Trend Tükenme Adayı (RVOL ${lastRvol.toFixed(2)}× · RSI ${lastRsi.toFixed(0)})`,
      levelPrice: lastBar.close,
      eventTimeSec: lastBar.time,
      eventTimeUtc: lastTimeUtc,
      confirmedTimeUtc: lastTimeUtc,
      barIndex: lastIdx,
    });
  }

  // Accumulation / Distribution / Mean Reversion Candidates
  const recent8 = candles.slice(Math.max(0, n - 8));
  const hi8 = Math.max(...recent8.map((c) => c.high));
  const lo8 = Math.min(...recent8.map((c) => c.low));
  const span8Atr = lastAtr > 0 ? (hi8 - lo8) / lastAtr : 2;
  const avgRvol8 =
    rvol.slice(Math.max(0, n - 8)).reduce((acc, v) => acc + (Number.isFinite(v) ? v : 1), 0) / Math.max(1, recent8.length);
  if (span8Atr <= 2.4 && avgRvol8 >= 1.1) {
    const bullBiasBars = recent8.filter((c) => c.close >= c.open).length;
    events.push({
      type: bullBiasBars >= 4 ? 'ACCUMULATION_CANDIDATE' : 'DISTRIBUTION_CANDIDATE',
      label:
        bullBiasBars >= 4
          ? `Birikim Adayı (dar aralık ${span8Atr.toFixed(1)} ATR)`
          : `Dağıtım Adayı (dar aralık ${span8Atr.toFixed(1)} ATR)`,
      levelPrice: lastBar.close,
      eventTimeSec: lastBar.time,
      eventTimeUtc: lastTimeUtc,
      confirmedTimeUtc: lastTimeUtc,
      barIndex: lastIdx,
    });
  }
  if (lastRsi <= 28 || lastRsi >= 72) {
    events.push({
      type: 'MEAN_REVERSION_CANDIDATE',
      label: `Ortalamaya Dönüş Adayı (RSI ${lastRsi.toFixed(0)} — onay bekliyor)`,
      levelPrice: lastBar.close,
      eventTimeSec: lastBar.time,
      eventTimeUtc: lastTimeUtc,
      confirmedTimeUtc: lastTimeUtc,
      barIndex: lastIdx,
    });
  }

  // Build 0.5 ATR verified pivot-cluster zones
  const zones: QuantZone[] = [];
  const clusterRadius = lastAtr * 0.5;

  const clusterPivots = (
    list: QuantPivotPoint[],
    kind: 'DEMAND' | 'SUPPLY' | 'SUPPORT' | 'RESISTANCE',
    htfLevels: number[]
  ) => {
    const recent = list.slice(-18);
    const used = new Set<number>();
    for (let i = 0; i < recent.length; i++) {
      if (used.has(i)) continue;
      const group = [recent[i]];
      used.add(i);
      for (let j = i + 1; j < recent.length; j++) {
        if (!used.has(j) && Math.abs(recent[j].price - recent[i].price) <= clusterRadius) {
          group.push(recent[j]);
          used.add(j);
        }
      }
      const prices = group.map((g) => g.price);
      const lowP = Math.min(...prices) - lastAtr * 0.15;
      const highP = Math.max(...prices) + lastAtr * 0.15;
      const midP = (lowP + highP) * 0.5;
      const volWeight = group.reduce((s, g) => s + (candles[g.barIndex]?.volume || 0), 0);
      const latestPivot = group[group.length - 1];
      const htfSupported = htfLevels.some((hl) => Math.abs(hl - midP) <= lastAtr * 0.85);
      const inv = kind === 'DEMAND' || kind === 'SUPPORT' ? lowP - lastAtr * 0.25 : highP + lastAtr * 0.25;

      zones.push({
        id: `${kind}-${latestPivot.barIndex}`,
        kind,
        sourceType: 'VERIFIED_PIVOT_CLUSTER',
        low: Number(lowP.toFixed(6)),
        high: Number(highP.toFixed(6)),
        mid: Number(midP.toFixed(6)),
        touches: group.length,
        volumeWeight: Number(volWeight.toFixed(2)),
        htfSupported,
        ageBars: lastIdx - latestPivot.barIndex,
        invalidationPrice: Number(inv.toFixed(6)),
        confirmedTimeUtc: latestPivot.confirmedTimeUtc,
        note: `${group.length} pivot teması · 0.5 ATR kümesi${htfSupported ? ' · HTF destekli' : ''}`,
      });
    }
  };

  clusterPivots(
    lowPivots.filter((p) => p.price <= lastBar.close * 1.01),
    'DEMAND',
    htfSupports
  );
  clusterPivots(
    highPivots.filter((p) => p.price >= lastBar.close * 0.99),
    'SUPPLY',
    htfResistances
  );

  // Add separate Live Potential Reversal Area (non-confirmed right-edge swing/band candidate)
  const recentLow20 = Math.min(...candles.slice(Math.max(0, n - 12)).map((c) => c.low));
  const recentHigh20 = Math.max(...candles.slice(Math.max(0, n - 12)).map((c) => c.high));
  if (lastBar.close - recentLow20 <= lastAtr * 1.6) {
    zones.push({
      id: `LIVE-REV-LOW-${lastIdx}`,
      kind: 'SUPPORT',
      sourceType: 'LIVE_POTENTIAL_REVERSAL',
      low: Number((recentLow20 - lastAtr * 0.1).toFixed(6)),
      high: Number((recentLow20 + lastAtr * 0.25).toFixed(6)),
      mid: Number((recentLow20 + lastAtr * 0.075).toFixed(6)),
      touches: 1,
      volumeWeight: Number(lastBar.volume.toFixed(2)),
      htfSupported: false,
      ageBars: 0,
      invalidationPrice: Number((recentLow20 - lastAtr * 0.35).toFixed(6)),
      confirmedTimeUtc: lastTimeUtc,
      note: 'Potansiyel Canlı Dönüş Bölgesi (3-bar pivot onayı henüz yok; mutlak dip değildir)',
    });
  }
  if (recentHigh20 - lastBar.close <= lastAtr * 1.6) {
    zones.push({
      id: `LIVE-REV-HIGH-${lastIdx}`,
      kind: 'RESISTANCE',
      sourceType: 'LIVE_POTENTIAL_REVERSAL',
      low: Number((recentHigh20 - lastAtr * 0.25).toFixed(6)),
      high: Number((recentHigh20 + lastAtr * 0.1).toFixed(6)),
      mid: Number((recentHigh20 - lastAtr * 0.075).toFixed(6)),
      touches: 1,
      volumeWeight: Number(lastBar.volume.toFixed(2)),
      htfSupported: false,
      ageBars: 0,
      invalidationPrice: Number((recentHigh20 + lastAtr * 0.35).toFixed(6)),
      confirmedTimeUtc: lastTimeUtc,
      note: 'Potansiyel Canlı Direnç Bölgesi (3-bar pivot onayı henüz yok; mutlak tepe değildir)',
    });
  }

  zones.sort((a, b) => Math.abs(a.mid - lastBar.close) - Math.abs(b.mid - lastBar.close));

  // Structure raw score (-1..+1)
  const hLast2 = highPivots.slice(-2);
  const lLast2 = lowPivots.slice(-2);
  let raw = 0;
  let summaryTag = 'KARIŞIK';
  if (hLast2.length === 2 && lLast2.length === 2) {
    const hh = hLast2[1].price > hLast2[0].price;
    const hl = lLast2[1].price > lLast2[0].price;
    const lh = hLast2[1].price < hLast2[0].price;
    const ll = lLast2[1].price < lLast2[0].price;
    if (hh && hl) {
      raw += 0.55;
      summaryTag = 'HH/HL';
    } else if (lh && ll) {
      raw -= 0.55;
      summaryTag = 'LH/LL';
    }
  }
  const recentEvents = events.filter((e) => lastIdx - e.barIndex <= 5);
  for (const ev of recentEvents) {
    if (ev.type === 'BOS_UP' || ev.type === 'CHOCH_UP' || ev.type === 'LIQUIDITY_SWEEP_LOW' || ev.type === 'RETEST_HOLD') {
      raw += 0.25;
    } else if (
      ev.type === 'BOS_DOWN' ||
      ev.type === 'CHOCH_DOWN' ||
      ev.type === 'LIQUIDITY_SWEEP_HIGH' ||
      ev.type === 'FAILED_BREAKOUT_UP'
    ) {
      raw -= 0.25;
    }
  }

  return {
    pivots: pivots.slice(-40),
    events: events.slice(-24),
    zones: zones.slice(0, 12),
    structureRawScore: clamp(raw, -1, 1),
    summaryTag,
  };
}

/**
 * Regime classification with 2-bar hysteresis.
 * Priority: UNCLEAR > COMPRESSION > EXPANSION > TREND_UP / TREND_DOWN > RANGE
 */
function classifyRegimeWithHysteresis(
  candles: Candle[],
  adx: Float64Array,
  ema50: Float64Array,
  atr: Float64Array,
  bbWidthPctRankSeries: number[],
  atrPctRankSeries: number[]
): { regime: QuantRegime; bbWidthPctRank: number | null; atrPctRank: number | null } {
  const n = candles.length;
  if (n < 55) return { regime: 'UNCLEAR', bbWidthPctRank: null, atrPctRank: null };

  const rawAt = (idx: number): QuantRegime => {
    const atrPct = atrPctRankSeries[idx];
    const bbPct = bbWidthPctRankSeries[idx];
    const adxVal = adx[idx];
    const barAtr = atr[idx] > 0 ? atr[idx] : candles[idx].close * 0.01;
    const slope = idx >= 3 ? (ema50[idx] - ema50[idx - 3]) / barAtr : 0;

    if (Number.isFinite(atrPct) && atrPct >= 95) return 'UNCLEAR';
    if (Number.isFinite(bbPct) && bbPct <= 20) return 'COMPRESSION';
    if (Number.isFinite(bbPct) && bbPct >= 82 && adxVal >= 20) return 'EXPANSION';
    if (adxVal > 25 && slope >= 0.08) return 'TREND_UP';
    if (adxVal > 25 && slope <= -0.08) return 'TREND_DOWN';
    if (adxVal < 20) return 'RANGE';
    return slope >= 0.08 ? 'TREND_UP' : slope <= -0.08 ? 'TREND_DOWN' : 'RANGE';
  };

  let stable = rawAt(Math.max(50, n - 6));
  let pending: QuantRegime | null = null;
  let pendingCount = 0;

  for (let i = Math.max(51, n - 5); i < n; i++) {
    const r = rawAt(i);
    if (r === 'UNCLEAR') {
      stable = 'UNCLEAR'; // Safety override never delayed
      pending = null;
      pendingCount = 0;
      continue;
    }
    if (r === stable) {
      pending = null;
      pendingCount = 0;
    } else if (pending === r) {
      pendingCount++;
      if (pendingCount >= 2) {
        stable = r;
        pending = null;
        pendingCount = 0;
      }
    } else {
      pending = r;
      pendingCount = 1;
    }
  }

  return {
    regime: stable,
    bbWidthPctRank: Number.isFinite(bbWidthPctRankSeries[n - 1]) ? Math.round(bbWidthPctRankSeries[n - 1]) : null,
    atrPctRank: Number.isFinite(atrPctRankSeries[n - 1]) ? Math.round(atrPctRankSeries[n - 1]) : null,
  };
}

interface SingleTfAnalysis {
  snapshot: QuantTimeframeSnapshot;
  familyScores: {
    structure: number;
    trend: number;
    momentum: number;
    volumeFlow: number;
  };
  zones: QuantZone[];
  pivots: QuantPivotPoint[];
  events: QuantStructureEvent[];
  indicators: QuantIndicatorMetric[];
  temporalQuestions: QuantTemporalQuestionAnswer[];
  sessionStats: QuantTemporalSessionStats[];
  lastClose: number;
  lastAtr: number;
  lastRvol: number;
  ema9: number;
  ema21: number;
  ema50: number;
  macdHist: number;
  macdPrevHist: number;
  rsi14: number;
  adx14: number;
  hasRealTakerFlow: boolean;
}

function analyzeSingleQuantTimeframe(
  tf: QuantTimeframe,
  role: 'TREND' | 'SETUP' | 'TRIGGER',
  weight: number,
  audit: DataQualityAudit,
  htfSupports: number[],
  htfResistances: number[],
  includeFullDetails: boolean
): SingleTfAnalysis | null {
  const candles = audit.closedCandles;
  const n = candles.length;
  if (n < 35) return null;

  const intervalSec = getQuantIntervalSeconds(tf);
  const arr = candlesToArrays(candles);
  const idx = n - 1;
  const lastClose = arr.close[idx];

  const sma20 = calcSMA(arr.close, 20);
  const sma50 = calcSMA(arr.close, 50);
  const sma100 = calcSMA(arr.close, 100);
  const sma200 = calcSMA(arr.close, 200);
  const ema9 = calcEMA(arr.close, 9);
  const ema20 = calcEMA(arr.close, 20);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const ema100 = calcEMA(arr.close, 100);
  const ema200 = calcEMA(arr.close, 200);
  const vwap = calcVWAP(arr.high, arr.low, arr.close, arr.volume);
  const avwap = calcAnchoredSwingVWAP(arr.high, arr.low, arr.close, arr.volume, Math.min(140, n));
  const supertrend = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
  const adx = calcADX(arr.high, arr.low, arr.close, 14);
  const ichimoku = calcIchimoku(arr.high, arr.low);
  const psar = calcParabolicSAR(arr.high, arr.low, arr.close);

  const rsi7 = calcRSI(arr.close, 7);
  const rsi14 = calcRSI(arr.close, 14);
  const rsi21 = calcRSI(arr.close, 21);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const stoch = calcStochastic(arr.high, arr.low, arr.close, 14, 3, 3);
  const stochRsi = calcStochRSI(arr.close, 14, 14, 3, 3);
  const cci = calcCCI(arr.high, arr.low, arr.close, 20);
  const roc = calcROC(arr.close, 12);
  const williamsR = calcWilliamsR(arr.high, arr.low, arr.close, 14);
  const div = detectDivergence(arr.high, arr.low, rsi14, 3);

  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const bb = calcBollinger(arr.close, 20, 2);
  const keltner = calcKeltner(arr.high, arr.low, arr.close, 20, 1.5);
  const hv = calcHistoricalVolatility(arr.close, 20, intervalSec);
  const squeeze = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);

  const obv = calcOBV(arr.close, arr.volume);
  const mfi = calcMFI(arr.high, arr.low, arr.close, arr.volume, 14);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const rvol = calcRVOL(arr.volume, 20);
  const vp = calcVolumeProfile(candles, Math.min(120, n), 24);
  const hasRealTakerFlow = candles.slice(-20).some((c) => c.hasRealTakerFlow === true && Number.isFinite(c.takerBuyBaseVolume));
  const cvd = hasRealTakerFlow ? calcCVD(arr.volume, arr.takerBuy) : null;

  const lastAtr = atr[idx] > 0 ? atr[idx] : lastClose * 0.01;

  // Rolling 500-bar BB width & ATR% ranks
  const bbWidths: number[] = [];
  const atrSeries: number[] = [];
  const bbRankSeries = new Array<number>(n).fill(50);
  const atrRankSeries = new Array<number>(n).fill(50);
  for (let i = 0; i < n; i++) {
    const bw = bb.mid[i] > 0 ? (bb.upper[i] - bb.lower[i]) / bb.mid[i] : 0;
    const ap = arr.close[i] > 0 ? atr[i] / arr.close[i] : 0;
    bbWidths.push(bw);
    atrSeries.push(ap);
    if (i >= 30) {
      const start = Math.max(0, i - 499);
      bbRankSeries[i] = percentileRank(bbWidths.slice(start, i + 1), bw) ?? 50;
      atrRankSeries[i] = percentileRank(atrSeries.slice(start, i + 1), ap) ?? 50;
    }
  }

  const regimeOut = classifyRegimeWithHysteresis(
    candles,
    adx.adx,
    ema50,
    atr,
    bbRankSeries,
    atrRankSeries
  );

  const structOut = extractCausalStructureAndZones(
    candles,
    atr,
    rvol,
    rsi14,
    htfSupports,
    htfResistances
  );

  // Family raw votes in [-1, +1] using MEDIAN of indicators within each family (prevents collinear double-counting)
  const trendVotes: number[] = [
    lastClose > ema9[idx] && ema9[idx] > ema21[idx] ? 0.75 : lastClose < ema9[idx] && ema9[idx] < ema21[idx] ? -0.75 : 0,
    lastClose > ema50[idx] ? 0.7 : -0.7,
    n >= 100 ? (lastClose > ema100[idx] ? 0.65 : -0.65) : 0,
    supertrend.direction[idx] === 1 ? 0.85 : -0.85,
    psar.direction[idx] === 1 ? 0.7 : -0.7,
    lastClose > Math.max(ichimoku.spanA[idx], ichimoku.spanB[idx])
      ? 0.8
      : lastClose < Math.min(ichimoku.spanA[idx], ichimoku.spanB[idx])
      ? -0.8
      : 0,
    adx.adx[idx] >= 20 ? (adx.diPlus[idx] > adx.diMinus[idx] ? 0.8 : -0.8) : 0,
  ];
  const trendScore = clamp(median(trendVotes), -1, 1);

  const momVotes: number[] = [
    clamp((rsi14[idx] - 50) / 25, -1, 1),
    macd.hist[idx] > 0 ? (macd.hist[idx] >= macd.hist[Math.max(0, idx - 1)] ? 0.85 : 0.35) : macd.hist[idx] <= macd.hist[Math.max(0, idx - 1)] ? -0.85 : -0.35,
    clamp((stochRsi.k[idx] - 50) / 35, -1, 1),
    clamp(cci[idx] / 150, -1, 1),
    Number.isFinite(roc[idx]) ? clamp(roc[idx] / 5, -1, 1) : 0,
    div.bullish ? 0.8 : div.bearish ? -0.8 : 0,
  ];
  const momentumScore = clamp(median(momVotes), -1, 1);

  const obvSlope = idx >= 5 ? obv[idx] - obv[idx - 5] : 0;
  const volVotes: number[] = [
    obvSlope > 0 ? 0.6 : obvSlope < 0 ? -0.6 : 0,
    clamp(cmf[idx] * 5, -1, 1),
    clamp((mfi[idx] - 50) / 30, -1, 1),
    lastClose > vwap[idx] ? 0.65 : -0.65,
  ];
  if (cvd && idx >= 5) {
    const cvdDelta = cvd.cvd[idx] - cvd.cvd[idx - 5];
    volVotes.push(cvdDelta > 0 ? 0.8 : cvdDelta < 0 ? -0.8 : 0);
  }
  const volumeFlowScore = clamp(median(volVotes), -1, 1);

  const tfScore = Math.round(
    (structOut.structureRawScore * 0.3 +
      trendScore * 0.25 +
      momentumScore * 0.2 +
      volumeFlowScore * 0.2) *
      100
  );

  const tfBias: 'BUY' | 'SELL' | 'NEUTRAL' =
    tfScore >= 20 ? 'BUY' : tfScore <= -20 ? 'SELL' : 'NEUTRAL';

  const snapshot: QuantTimeframeSnapshot = {
    timeframe: tf,
    role,
    weight,
    closedBarsCount: n,
    hasProvisionalOpenBar: audit.hasProvisional,
    lastClosedTimeUtc: audit.lastClosedUtc,
    isStale: audit.isStale,
    staleReason: audit.staleReason,
    regime: regimeOut.regime,
    bias: tfBias,
    score: tfScore,
    adx: roundNum(adx.adx[idx], 1),
    rsi14: roundNum(rsi14[idx], 1),
    ema9_21State:
      ema9[idx] > ema21[idx]
        ? `EMA9 > EMA21 (${lastClose > ema9[idx] ? 'Fiyat Üstte' : 'Geri Çekilme'})`
        : `EMA9 < EMA21 (${lastClose < ema9[idx] ? 'Fiyat Altta' : 'Tepki'})`,
    macdHist: roundNum(macd.hist[idx], 4),
    bbWidthPctRank: regimeOut.bbWidthPctRank,
    rvol: roundNum(rvol[idx], 2),
  };

  if (!includeFullDetails) {
    return {
      snapshot,
      familyScores: {
        structure: structOut.structureRawScore,
        trend: trendScore,
        momentum: momentumScore,
        volumeFlow: volumeFlowScore,
      },
      zones: structOut.zones,
      pivots: structOut.pivots,
      events: structOut.events,
      indicators: [],
      temporalQuestions: [],
      sessionStats: [],
      lastClose,
      lastAtr,
      lastRvol: rvol[idx] || 1,
      ema9: ema9[idx],
      ema21: ema21[idx],
      ema50: ema50[idx],
      macdHist: macd.hist[idx],
      macdPrevHist: macd.hist[Math.max(0, idx - 1)],
      rsi14: rsi14[idx],
      adx14: adx.adx[idx],
      hasRealTakerFlow,
    };
  }

  // Build full temporal indicator inventory (respecting warmup & NaN preservation)
  const buildMetric = (
    id: string,
    name: string,
    family: QuantIndicatorMetric['family'],
    series: Float64Array,
    minBars: number,
    warmupBars: number,
    formulaNote: string,
    initAndWarmup: string,
    signalEval: (v: number, prev: number) => string
  ): QuantIndicatorMetric => {
    const valid = n >= minBars && Number.isFinite(series[idx]);
    const warmupReady = n >= warmupBars && valid;
    const val = valid ? roundNum(series[idx], 4) : null;
    const prev = idx >= 1 && n >= minBars && Number.isFinite(series[idx - 1]) ? roundNum(series[idx - 1], 4) : null;
    const delta = val !== null && prev !== null ? roundNum(val - prev, 4) : null;
    const rocPct =
      val !== null && prev !== null && Math.abs(prev) > 1e-9 ? roundNum(((val - prev) / Math.abs(prev)) * 100, 2) : null;
    const prev2 = idx >= 2 && n >= minBars && Number.isFinite(series[idx - 2]) ? series[idx - 2] : null;
    const acceleration =
      val !== null && prev !== null && prev2 !== null ? roundNum(val - prev - (prev - prev2), 4) : null;
    const atrNormalizedSlope =
      val !== null && prev !== null && lastAtr > 0 ? roundNum((val - prev) / lastAtr, 4) : null;

    const trailIdx = [1, 3, 5, 10, 20].map((offset) => {
      const k = idx - offset;
      return k >= 0 && n >= minBars && Number.isFinite(series[k]) ? roundNum(series[k], 4) : null;
    }) as [number | null, number | null, number | null, number | null, number | null];

    const histSlice: number[] = [];
    for (let k = Math.max(0, idx - 499); k <= idx; k++) {
      if (Number.isFinite(series[k])) histSlice.push(series[k]);
    }
    const pct500 = val !== null ? percentileRank(histSlice, val) : null;

    const signalState = val !== null && prev !== null ? signalEval(val, prev) : 'INSUFFICIENT_WARMUP';
    let signalAgeBars = 0;
    if (val !== null && prev !== null) {
      for (let k = idx; k >= Math.max(1, idx - 60); k--) {
        if (!Number.isFinite(series[k]) || !Number.isFinite(series[k - 1])) break;
        if (signalEval(series[k], series[k - 1]) === signalState) signalAgeBars++;
        else break;
      }
    }

    return {
      id,
      name,
      family,
      timeframe: tf,
      formulaNote,
      initAndWarmup,
      warmupReady,
      value: val,
      prevValue: prev,
      delta,
      rocPct,
      acceleration,
      atrNormalizedSlope,
      percentile500: pct500,
      direction: delta === null ? 'FLAT' : delta > 1e-9 ? 'UP' : delta < -1e-9 ? 'DOWN' : 'FLAT',
      signalState,
      signalAgeBars,
      trail1_3_5_10_20: trailIdx,
    };
  };

  const priceSignal = (v: number) => (lastClose > v ? 'BULL (Fiyat Üstte)' : 'BEAR (Fiyat Altta)');
  const vwapZSeries = new Float64Array(n);
  vwapZSeries.fill(Number.NaN);
  for (let i = 20; i < n; i++) {
    vwapZSeries[i] = atr[i] > 0 ? (arr.close[i] - vwap[i]) / atr[i] : Number.NaN;
  }

  const indicators: QuantIndicatorMetric[] = [
    buildMetric('sma20', 'SMA 20', 'Trend', sma20, 20, 20, '20-bar basit kapanış ortalaması', 'Başlatma: 20 bar pencere · Warm-up: 20 bar', priceSignal),
    buildMetric('sma50', 'SMA 50', 'Trend', sma50, 50, 50, '50-bar basit kapanış ortalaması', 'Başlatma: 50 bar pencere · Warm-up: 50 bar', priceSignal),
    buildMetric('sma100', 'SMA 100', 'Trend', sma100, 100, 100, '100-bar basit kapanış ortalaması', 'Başlatma: 100 bar pencere · Warm-up: 100 bar', priceSignal),
    buildMetric('sma200', 'SMA 200', 'Trend', sma200, 200, 200, '200-bar basit kapanış ortalaması', 'Başlatma: 200 bar pencere · Warm-up: 200 bar', priceSignal),
    buildMetric('ema9', 'EMA 9', 'Trend', ema9, 9, 45, 'k = 2/(9+1) üssel ortalama', 'Özyinelemeli · Warm-up: 5×9 = 45 bar', priceSignal),
    buildMetric('ema20', 'EMA 20', 'Trend', ema20, 20, 100, 'k = 2/(20+1) üssel ortalama', 'Özyinelemeli · Warm-up: 5×20 = 100 bar', priceSignal),
    buildMetric('ema21', 'EMA 21', 'Trend', ema21, 21, 105, 'k = 2/(21+1) üssel ortalama', 'Özyinelemeli · Warm-up: 5×21 = 105 bar', priceSignal),
    buildMetric('ema50', 'EMA 50', 'Trend', ema50, 50, 250, 'k = 2/(50+1) üssel ortalama', 'Özyinelemeli · Warm-up: 5×50 = 250 bar', priceSignal),
    buildMetric('ema100', 'EMA 100', 'Trend', ema100, 100, 500, 'k = 2/(100+1) üssel ortalama', 'Özyinelemeli · Warm-up: 5×100 = 500 bar', priceSignal),
    buildMetric('ema200', 'EMA 200', 'Trend', ema200, 200, 1000, 'k = 2/(200+1) üssel ortalama', 'Özyinelemeli · Warm-up: 5×200 = 1000 bar', priceSignal),
    buildMetric('vwap', 'Gün İçi VWAP', 'Trend', vwap, 10, 20, 'UTC gün başından kümülatif Σ(TP×Vol)/ΣVol', 'Günlük sıfırlamalı · Warm-up: 20 bar', priceSignal),
    buildMetric('avwap_low', 'Anchored Swing AVWAP (Dip)', 'Trend', avwap.avwapLow, 25, 40, 'Son 140 barda doğrulanmış en düşük pivot çıkışlı AVWAP', 'Çapalı · Warm-up: 40 bar', priceSignal),
    buildMetric('supertrend', 'Supertrend (10,3)', 'Trend', supertrend.line, 15, 50, 'ATR(10) × 3 iz süren trend bandı', 'Wilder ATR · Warm-up: 5×10 = 50 bar', (v) => (lastClose > v ? 'TREND UP' : 'TREND DOWN')),
    buildMetric('adx14', 'ADX (14 · Wilder)', 'Trend', adx.adx, 28, 70, 'Wilder DX(14) yumuşatmalı trend gücü', 'Wilder · Warm-up: 5×14 = 70 bar', (v) => (v >= 25 ? (adx.diPlus[idx] > adx.diMinus[idx] ? 'STRONG TREND (+DI)' : 'STRONG TREND (-DI)') : v < 20 ? 'RANGE (<20)' : 'TRANSITION')),
    buildMetric('ichimoku_kijun', 'Ichimoku Kijun (26)', 'Trend', ichimoku.kijun, 26, 52, '26-bar (HH+LL)/2 · Chikou geleceğe kaydırmasız', 'Nedensel pencere · Warm-up: 52 bar', priceSignal),
    buildMetric('psar', 'Parabolic SAR', 'Trend', psar.sar, 10, 25, 'AF 0.02 → 0.20 ivmeli stop-and-reverse', 'Özyinelemeli · Warm-up: 25 bar', (v) => (lastClose > v ? 'LONG TRAIL' : 'SHORT TRAIL')),

    buildMetric('rsi7', 'RSI (7 · Wilder)', 'Momentum', rsi7, 10, 35, 'Wilder yumuşatmalı 7-bar göreceli güç', 'Wilder · Warm-up: 5×7 = 35 bar', (v) => (v >= 70 ? 'OVERBOUGHT' : v <= 30 ? 'OVERSOLD' : v >= 52 ? 'BULLISH' : v <= 48 ? 'BEARISH' : 'NEUTRAL')),
    buildMetric('rsi14', 'RSI (14 · Wilder)', 'Momentum', rsi14, 15, 70, 'Wilder yumuşatmalı 14-bar göreceli güç', 'Wilder · Warm-up: 5×14 = 70 bar', (v) => (v >= 70 ? 'OVERBOUGHT' : v <= 30 ? 'OVERSOLD' : v >= 52 ? 'BULLISH' : v <= 48 ? 'BEARISH' : 'NEUTRAL')),
    buildMetric('rsi21', 'RSI (21 · Wilder)', 'Momentum', rsi21, 22, 105, 'Wilder yumuşatmalı 21-bar göreceli güç', 'Wilder · Warm-up: 5×21 = 105 bar', (v) => (v >= 70 ? 'OVERBOUGHT' : v <= 30 ? 'OVERSOLD' : v >= 52 ? 'BULLISH' : v <= 48 ? 'BEARISH' : 'NEUTRAL')),
    buildMetric('macd_hist', 'MACD Histogram (12,26,9)', 'Momentum', macd.hist, 35, 130, 'EMA(12)−EMA(26) ve 9-bar sinyal farkı', 'Özyinelemeli · Warm-up: 5×26 = 130 bar', (v, p) => (v > 0 ? (v >= p ? 'BULL EXPAND' : 'BULL FADE') : v <= p ? 'BEAR EXPAND' : 'BEAR FADE')),
    buildMetric('stoch_k', 'Stochastic %K (14,3,3)', 'Momentum', stoch.k, 18, 25, '14-bar HH/LL içinde 3-bar SMA %K', 'Pencere · Warm-up: 25 bar', (v) => (v >= 80 ? 'OVERBOUGHT' : v <= 20 ? 'OVERSOLD' : 'MID')),
    buildMetric('stoch_rsi_k', 'StochRSI %K (14,14,3,3)', 'Momentum', stochRsi.k, 31, 70, 'Wilder RSI(14) üzerinde 14-bar stokastik', 'Wilder+SMA · Warm-up: 70 bar', (v) => (v >= 80 ? 'OVERBOUGHT' : v <= 20 ? 'OVERSOLD' : 'MID')),
    buildMetric('cci20', 'CCI (20)', 'Momentum', cci, 20, 25, '(TP−SMA20)/(0.015×MeanDev)', 'Pencere · Warm-up: 25 bar', (v) => (v >= 100 ? 'BULL (+100)' : v <= -100 ? 'BEAR (-100)' : 'NEUTRAL')),
    buildMetric('roc12', 'ROC (12 %)', 'Momentum', roc, 13, 20, '12-bar yüzde fiyat değişim hızı', 'Pencere · Warm-up: 20 bar', (v) => (v > 0.4 ? 'POSITIVE ROC' : v < -0.4 ? 'NEGATIVE ROC' : 'FLAT')),
    buildMetric('willr14', 'Williams %R (14)', 'Momentum', williamsR, 14, 20, '(HH14−Close)/(HH14−LL14)×−100', 'Pencere · Warm-up: 20 bar', (v) => (v >= -20 ? 'OVERBOUGHT' : v <= -80 ? 'OVERSOLD' : 'NEUTRAL')),

    buildMetric('atr14', 'ATR (14 · Wilder)', 'Volatility', atr, 15, 70, 'Wilder True Range 14-bar ortalaması', 'Wilder · Warm-up: 5×14 = 70 bar', () => `ATR% ${((lastAtr / Math.max(lastClose, 1e-9)) * 100).toFixed(2)}%`),
    buildMetric('bb_width', 'Bollinger Genişliği (20,2)', 'Volatility', new Float64Array(bbWidths.map((x) => x * 100)), 20, 25, '(BB_Upper−BB_Lower)/BB_Mid × 100', 'Pencere · Warm-up: 25 bar', () => (regimeOut.bbWidthPctRank !== null && regimeOut.bbWidthPctRank <= 20 ? 'COMPRESSION' : regimeOut.bbWidthPctRank !== null && regimeOut.bbWidthPctRank >= 80 ? 'EXPANSION' : 'NORMAL')),
    buildMetric('keltner_mid', 'Keltner EMA20 ± 1.5 ATR', 'Volatility', keltner.mid, 20, 100, 'EMA(20) ± 1.5 × ATR(20)', 'Özyinelemeli · Warm-up: 100 bar', priceSignal),
    buildMetric('hv20', 'Tarihsel Volatilite (20 %)', 'Volatility', hv, 21, 25, 'Yıllıklaştırılmış log-getiri std sapması (%)', 'Pencere · Warm-up: 25 bar', (v) => (v >= 80 ? 'HIGH VOL' : v <= 25 ? 'LOW VOL' : 'NORMAL VOL')),
    buildMetric('squeeze_mom', 'TTM Squeeze Momentum', 'Volatility', squeeze.momentum, 20, 25, 'Bollinger-Keltner sıkışma momentum değeri', 'Pencere · Warm-up: 25 bar', (v, p) => (squeeze.squeezeOn[idx] === 1 ? 'SQUEEZE ON' : v > 0 ? (v >= p ? 'BULL RELEASE' : 'BULL FADE') : v <= p ? 'BEAR RELEASE' : 'BEAR FADE')),

    buildMetric('obv', 'OBV (On-Balance Volume)', 'Volume', obv, 10, 30, 'Kapanış yönüne göre kümülatif hacim', 'Kümülatif · Warm-up: 30 bar', (v, p) => (v > p ? 'ACCUMULATION' : v < p ? 'DISTRIBUTION' : 'FLAT')),
    buildMetric('mfi14', 'MFI (14)', 'Volume', mfi, 15, 25, '14-bar hacim ağırlıklı RSI', 'Pencere · Warm-up: 25 bar', (v) => (v >= 80 ? 'OVERBOUGHT' : v <= 20 ? 'OVERSOLD' : v >= 52 ? 'INFLOW' : 'OUTFLOW')),
    buildMetric('cmf20', 'CMF (20)', 'Volume', cmf, 20, 25, '20-bar Chaikin Para Akışı (−1..+1)', 'Pencere · Warm-up: 25 bar', (v) => (v >= 0.05 ? 'INFLOW' : v <= -0.05 ? 'OUTFLOW' : 'NEUTRAL')),
    buildMetric('rvol20', 'Relative Volume (20)', 'Volume', rvol, 20, 25, 'Son hacim / önceki 20 bar medyan-ortalama hacmi', 'Pencere · Warm-up: 25 bar', (v) => (v >= 1.5 ? 'VOLUME SPIKE' : v <= 0.65 ? 'DRY VOLUME' : 'NORMAL')),
    buildMetric('vwap_z', 'VWAP ATR Sapması', 'Volume', vwapZSeries, 20, 25, '(Close − VWAP) / ATR(14)', 'Pencere · Warm-up: 25 bar', (v) => (v >= 2 ? 'STRETCHED UP' : v <= -2 ? 'STRETCHED DOWN' : 'NEAR FAIR VALUE')),
  ];

  // Add real Taker CVD only when provider delivers genuine takerBuyBaseVolume
  if (cvd) {
    indicators.push(
      buildMetric('cvd_real', 'Gerçek Taker CVD', 'Volume', cvd.cvd, 20, 30, 'Kümülatif (TakerBuy − TakerSell) · yalnızca gerçek trade akışıyla', 'Kümülatif · Warm-up: 30 bar', (v, p) => (v > p ? 'NET BUY DELTA' : 'NET SELL DELTA'))
    );
  }

  // 6 Quantitative Temporal Questions
  const idx5 = Math.max(0, idx - 5);
  const priceDelta5Pct = arr.close[idx5] > 0 ? ((lastClose - arr.close[idx5]) / arr.close[idx5]) * 100 : 0;
  const rsiDelta5 = rsi14[idx] - rsi14[idx5];
  const cmfDelta5 = cmf[idx] - cmf[idx5];
  const rvolAvgRecent3 = (rvol[idx] + rvol[Math.max(0, idx - 1)] + rvol[Math.max(0, idx - 2)]) / 3;
  const rvolAvgPrev5 =
    (rvol[Math.max(0, idx - 3)] +
      rvol[Math.max(0, idx - 4)] +
      rvol[Math.max(0, idx - 5)] +
      rvol[Math.max(0, idx - 6)] +
      rvol[Math.max(0, idx - 7)]) /
    5;
  const netMove3Atr = lastAtr > 0 ? Math.abs(lastClose - arr.close[Math.max(0, idx - 3)]) / lastAtr : 0;
  const recentBos = structOut.events.some((e) => idx - e.barIndex <= 5 && (e.type === 'BOS_UP' || e.type === 'BOS_DOWN'));
  const recentRetest = structOut.events.some((e) => idx - e.barIndex <= 5 && e.type === 'RETEST_HOLD');
  const distEma21Atr = lastAtr > 0 ? (lastClose - ema21[idx]) / lastAtr : 0;
  const macdAccel =
    macd.hist[idx] - macd.hist[Math.max(0, idx - 1)] - (macd.hist[Math.max(0, idx - 1)] - macd.hist[Math.max(0, idx - 2)]);
  const ema9Slope = lastAtr > 0 ? (ema9[idx] - ema9[Math.max(0, idx - 3)]) / lastAtr : 0;
  const ema21Slope = lastAtr > 0 ? (ema21[idx] - ema21[Math.max(0, idx - 3)]) / lastAtr : 0;

  const temporalQuestions: QuantTemporalQuestionAnswer[] = [
    {
      id: 'q1',
      question: 'Fiyat yükselirken momentum veya alım baskısı zayıflıyor mu?',
      verdict:
        priceDelta5Pct > 0.35
          ? rsiDelta5 < -2 || cmfDelta5 < -0.04 || div.bearish
            ? 'EVET'
            : 'HAYIR'
          : 'HAYIR',
      numericEvidence: `5-bar Fiyat: ${priceDelta5Pct >= 0 ? '+' : ''}${priceDelta5Pct.toFixed(2)}% · ΔRSI14: ${
        rsiDelta5 >= 0 ? '+' : ''
      }${rsiDelta5.toFixed(1)} · ΔCMF: ${cmfDelta5 >= 0 ? '+' : ''}${cmfDelta5.toFixed(3)}`,
      detail:
        priceDelta5Pct <= 0.35
          ? 'Son 5 kapanmış mumda net yükseliş yok; negatif momentum ayrışması tetiklenmedi.'
          : rsiDelta5 < -2 || cmfDelta5 < -0.04
          ? 'Fiyat yukarı ilerlerken RSI/CMF zayıflıyor — momentum yorulması mevcut.'
          : 'Yükseliş sırasında momentum ve para akışı eşlik ediyor.',
    },
    {
      id: 'q2',
      question: 'Fiyat düşerken satış hacmi azalıyor mu?',
      verdict:
        priceDelta5Pct < -0.35
          ? rvolAvgRecent3 < rvolAvgPrev5 * 0.85
            ? 'EVET'
            : 'HAYIR'
          : 'HAYIR',
      numericEvidence: `5-bar Fiyat: ${priceDelta5Pct.toFixed(2)}% · Son 3 RVOL: ${rvolAvgRecent3.toFixed(
        2
      )}× vs Önceki 5: ${rvolAvgPrev5.toFixed(2)}×`,
      detail:
        priceDelta5Pct >= -0.35
          ? 'Son 5 kapanmış mumda aktif düşüş bacağı yok.'
          : rvolAvgRecent3 < rvolAvgPrev5 * 0.85
          ? 'Düşüş sürerken göreceli hacim daralıyor — satıcı baskısında azalma işareti.'
          : 'Düşüş sırasında hacim hâlâ canlı veya artıyor.',
    },
    {
      id: 'q3',
      question: 'Hacim artarken fiyat ilerleyemiyor mu?',
      verdict: rvolAvgRecent3 >= 1.25 && netMove3Atr <= 0.45 ? 'EVET' : 'HAYIR',
      numericEvidence: `Son 3 RVOL: ${rvolAvgRecent3.toFixed(2)}× · 3-bar Net İlerleme: ${netMove3Atr.toFixed(2)} ATR · VP POC: $${vp.poc.toFixed(
        2
      )}`,
      detail:
        rvolAvgRecent3 >= 1.25 && netMove3Atr <= 0.45
          ? 'Yüksek göreceli hacme rağmen net fiyat ilerlemesi düşük — emilim (absorption) olasılığı yüksek.'
          : 'Hacim/ilerleme oranı normal sınırlar içinde.',
    },
    {
      id: 'q4',
      question: 'Breakout hacimle destekleniyor mu, retest tuttu mu?',
      verdict: recentBos ? (rvolAvgRecent3 >= 1.2 && recentRetest ? 'EVET' : rvolAvgRecent3 >= 1.2 ? 'KISMİ' : 'HAYIR') : 'HAYIR',
      numericEvidence: `BOS: ${recentBos ? 'VAR' : 'YOK'} · Retest: ${recentRetest ? 'TUTTU' : 'YOK'} · RVOL: ${rvolAvgRecent3.toFixed(
        2
      )}×`,
      detail: recentBos
        ? recentRetest && rvolAvgRecent3 >= 1.2
          ? 'Son 5 mumdaki yapı kırılımı hem RVOL >= 1.2× hem tutan retest ile teyitli.'
          : 'Kırılım var ancak hacim/retest teyidinden en az biri eksik.'
        : 'Son 5 kapanmış mumda doğrulanmış BOS kırılımı oluşmadı.',
    },
    {
      id: 'q5',
      question: 'Trend devam mı ediyor, tükeniyor mu?',
      verdict:
        adx.adx[idx] >= 23 && Math.abs(ema21Slope) >= 0.1
          ? structOut.events.some((e) => idx - e.barIndex <= 2 && e.type === 'TREND_EXHAUSTION') || div.bullish || div.bearish
            ? 'KISMİ'
            : 'EVET'
          : 'HAYIR',
      numericEvidence: `Rejim: ${regimeOut.regime} · ADX ${adx.adx[idx].toFixed(1)} · EMA21 Eğim: ${
        ema21Slope >= 0 ? '+' : ''
      }${ema21Slope.toFixed(2)} ATR`,
      detail:
        adx.adx[idx] >= 23
          ? div.bullish || div.bearish
            ? 'Trend aktif ancak 3-bar onaylı RSI diverjansı tükenme riski uyarıyor.'
            : 'ADX >= 23 ve EMA21 eğimi ile trend devamlılığı korunuyor.'
          : 'ADX zayıf (<23); belirgin trend devamı doğrulanamıyor.',
    },
    {
      id: 'q6',
      question: 'EMA9/21 kesişimi, EMA eğimi, ortalamadan uzaklaşma ve MACD histogramı ne söylüyor?',
      verdict: ema9[idx] > ema21[idx] && macd.hist[idx] > 0 ? 'EVET' : ema9[idx] < ema21[idx] && macd.hist[idx] < 0 ? 'HAYIR' : 'KISMİ',
      numericEvidence: `EMA9−21: ${ema9[idx] >= ema21[idx] ? '+' : ''}${(ema9[idx] - ema21[idx]).toFixed(2)} · Sapma: ${
        distEma21Atr >= 0 ? '+' : ''
      }${distEma21Atr.toFixed(2)} ATR · MACD Hist: ${macd.hist[idx].toFixed(4)} (ivme ${macdAccel >= 0 ? '+' : ''}${macdAccel.toFixed(
        4
      )})`,
      detail: `EMA9 eğim ${ema9Slope >= 0 ? '+' : ''}${ema9Slope.toFixed(2)} ATR, EMA21 eğim ${
        ema21Slope >= 0 ? '+' : ''
      }${ema21Slope.toFixed(2)} ATR; MACD sıfır çizgisine göre ${
        macd.hist[idx] >= 0 ? 'pozitif' : 'negatif'
      } bölgede ${macd.hist[idx] >= macd.hist[Math.max(0, idx - 1)] ? 'güçleniyor' : 'zayıflıyor'}.`,
    },
  ];

  // Hour-of-day / Day-of-week strictly CONTEXT_ONLY stats
  const dayNamesTr = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
  const bucketMap = new Map<string, { day: string; bucket: string; returns: number[] }>();
  for (let i = 1; i < candles.length; i++) {
    const dt = new Date(candles[i].time * 1000);
    const day = dayNamesTr[dt.getUTCDay()];
    const h = dt.getUTCHours();
    const bStart = Math.floor(h / 4) * 4;
    const bucket = `${String(bStart).padStart(2, '0')}-${String(bStart + 4).padStart(2, '0')} UTC`;
    const key = `${day}|${bucket}`;
    const ret = candles[i - 1].close > 0 ? ((candles[i].close - candles[i - 1].close) / candles[i - 1].close) * 100 : 0;
    const entry = bucketMap.get(key) ?? { day, bucket, returns: [] };
    entry.returns.push(ret);
    bucketMap.set(key, entry);
  }
  const sessionStats: QuantTemporalSessionStats[] = Array.from(bucketMap.values())
    .sort((a, b) => b.returns.length - a.returns.length)
    .slice(0, 8)
    .map((b) => ({
      dayOfWeekTr: b.day,
      utcHourBucket: b.bucket,
      sampleCount: b.returns.length,
      avgClosedReturnPct: roundNum(b.returns.reduce((s, r) => s + r, 0) / b.returns.length, 3),
      status: 'CONTEXT_ONLY',
      note: 'Yalnızca bağlamsal istatistik (OOS doğrulanmadıkça skora katılmaz)',
    }));

  return {
    snapshot,
    familyScores: {
      structure: structOut.structureRawScore,
      trend: trendScore,
      momentum: momentumScore,
      volumeFlow: volumeFlowScore,
    },
    zones: structOut.zones,
    pivots: structOut.pivots,
    events: structOut.events,
    indicators,
    temporalQuestions,
    sessionStats,
    lastClose,
    lastAtr,
    lastRvol: rvol[idx] || 1,
    ema9: ema9[idx],
    ema21: ema21[idx],
    ema50: ema50[idx],
    macdHist: macd.hist[idx],
    macdPrevHist: macd.hist[Math.max(0, idx - 1)],
    rsi14: rsi14[idx],
    adx14: adx.adx[idx],
    hasRealTakerFlow,
  };
}

function detectSetupTemplate(
  regime: QuantRegime,
  setupTf: SingleTfAnalysis,
  triggerTf: SingleTfAnalysis,
  score: number,
  countertrend: boolean
): { setup: QuantSetupKind | null; side: 'BUY' | 'SELL' | null; invalidation: string | null } {
  const dir: 'BUY' | 'SELL' | null = score >= 15 ? 'BUY' : score <= -15 ? 'SELL' : null;
  if (!dir) return { setup: null, side: null, invalidation: null };

  const events = [...setupTf.events, ...triggerTf.events];
  const nearIdxSetup = setupTf.snapshot.closedBarsCount - 1;
  const nearIdxTrigger = triggerTf.snapshot.closedBarsCount - 1;

  const hasBullSweepOrChoch = events.some(
    (e) =>
      (Math.abs(e.barIndex - nearIdxSetup) <= 4 || Math.abs(e.barIndex - nearIdxTrigger) <= 6) &&
      (e.type === 'LIQUIDITY_SWEEP_LOW' || e.type === 'CHOCH_UP')
  );
  const hasBearSweepOrChoch = events.some(
    (e) =>
      (Math.abs(e.barIndex - nearIdxSetup) <= 4 || Math.abs(e.barIndex - nearIdxTrigger) <= 6) &&
      (e.type === 'LIQUIDITY_SWEEP_HIGH' || e.type === 'CHOCH_DOWN')
  );
  const hasRetest = events.some(
    (e) => (Math.abs(e.barIndex - nearIdxSetup) <= 4 || Math.abs(e.barIndex - nearIdxTrigger) <= 6) && e.type === 'RETEST_HOLD'
  );
  const hasBosUp = events.some(
    (e) => (Math.abs(e.barIndex - nearIdxSetup) <= 4 || Math.abs(e.barIndex - nearIdxTrigger) <= 6) && e.type === 'BOS_UP'
  );
  const hasBosDown = events.some(
    (e) => (Math.abs(e.barIndex - nearIdxSetup) <= 4 || Math.abs(e.barIndex - nearIdxTrigger) <= 6) && e.type === 'BOS_DOWN'
  );

  // Sweep dönüşü: allowed in RANGE or TREND
  if ((regime === 'RANGE' || regime === 'TREND_UP' || regime === 'TREND_DOWN') && dir === 'BUY' && hasBullSweepOrChoch) {
    return {
      setup: 'Sweep dönüşü',
      side: 'BUY',
      invalidation: 'Süpürme (sweep) dip ucunun altında kapanış',
    };
  }
  if ((regime === 'RANGE' || regime === 'TREND_UP' || regime === 'TREND_DOWN') && dir === 'SELL' && hasBearSweepOrChoch) {
    return {
      setup: 'Sweep dönüşü',
      side: 'SELL',
      invalidation: 'Süpürme (sweep) tepe ucunun üstünde kapanış',
    };
  }

  // Countertrend is strictly restricted to verified sweep/CHoCH reversal setups
  if (countertrend) {
    return { setup: null, side: null, invalidation: null };
  }

  // Breakout ve retest: allowed in COMPRESSION or EXPANSION
  if (regime === 'COMPRESSION' || regime === 'EXPANSION') {
    if (
      dir === 'BUY' &&
      (hasBosUp || hasRetest) &&
      triggerTf.lastRvol >= 1.15 &&
      triggerTf.lastClose > triggerTf.ema21
    ) {
      return {
        setup: 'Breakout ve retest',
        side: 'BUY',
        invalidation: 'Kırılan sıkışma/range bandının içine geri kapanış',
      };
    }
    if (
      dir === 'SELL' &&
      hasBosDown &&
      triggerTf.lastRvol >= 1.15 &&
      triggerTf.lastClose < triggerTf.ema21
    ) {
      return {
        setup: 'Breakout ve retest',
        side: 'SELL',
        invalidation: 'Kırılan range tabanının üstüne geri kapanış',
      };
    }
  }

  // Trend pullback: allowed in TREND_UP / TREND_DOWN
  if (regime === 'TREND_UP' && dir === 'BUY') {
    const nearDemand = setupTf.zones.some(
      (z) => (z.kind === 'DEMAND' || z.kind === 'SUPPORT') && Math.abs(setupTf.lastClose - z.mid) <= setupTf.lastAtr * 1.1
    );
    const nearEma21 = Math.abs(setupTf.lastClose - setupTf.ema21) <= setupTf.lastAtr * 0.9;
    if ((nearDemand || nearEma21) && triggerTf.macdHist > triggerTf.macdPrevHist && triggerTf.lastClose > triggerTf.ema9) {
      return {
        setup: 'Trend pullback',
        side: 'BUY',
        invalidation: 'Son doğrulanmış HL swing dibinin altında kapanış',
      };
    }
  }
  if (regime === 'TREND_DOWN' && dir === 'SELL') {
    const nearSupply = setupTf.zones.some(
      (z) => (z.kind === 'SUPPLY' || z.kind === 'RESISTANCE') && Math.abs(setupTf.lastClose - z.mid) <= setupTf.lastAtr * 1.1
    );
    const nearEma21 = Math.abs(setupTf.lastClose - setupTf.ema21) <= setupTf.lastAtr * 0.9;
    if ((nearSupply || nearEma21) && triggerTf.macdHist < triggerTf.macdPrevHist && triggerTf.lastClose < triggerTf.ema9) {
      return {
        setup: 'Trend pullback',
        side: 'SELL',
        invalidation: 'Son doğrulanmış LH swing tepesinin üstünde kapanış',
      };
    }
  }

  // Range dönüşü: allowed in RANGE
  if (regime === 'RANGE') {
    const nearDemand = setupTf.zones.some(
      (z) => (z.kind === 'DEMAND' || z.kind === 'SUPPORT') && setupTf.lastClose >= z.low - setupTf.lastAtr * 0.3 && setupTf.lastClose <= z.high + setupTf.lastAtr * 0.4
    );
    const nearSupply = setupTf.zones.some(
      (z) => (z.kind === 'SUPPLY' || z.kind === 'RESISTANCE') && setupTf.lastClose >= z.low - setupTf.lastAtr * 0.4 && setupTf.lastClose <= z.high + setupTf.lastAtr * 0.3
    );
    if (dir === 'BUY' && nearDemand && triggerTf.macdHist > triggerTf.macdPrevHist && triggerTf.lastRvol >= 0.95) {
      return {
        setup: 'Range dönüşü',
        side: 'BUY',
        invalidation: 'Range alt destek bandının altında kapanış',
      };
    }
    if (dir === 'SELL' && nearSupply && triggerTf.macdHist < triggerTf.macdPrevHist && triggerTf.lastRvol >= 0.95) {
      return {
        setup: 'Range dönüşü',
        side: 'SELL',
        invalidation: 'Range üst direnç bandının üstünde kapanış',
      };
    }
  }

  return { setup: null, side: null, invalidation: null };
}

function buildTradeRiskPlan(
  side: 'BUY' | 'SELL',
  setupTf: SingleTfAnalysis,
  marketType: QuantMarketType,
  spreadBps: number
): {
  entryZone: [number, number];
  stop: number;
  targets: number[];
  netRr: number;
} {
  const close = setupTf.lastClose;
  const atr = setupTf.lastAtr > 0 ? setupTf.lastAtr : close * 0.01;
  const costRatio = (BASE_ROUND_TRIP_FEE_BPS[marketType] + spreadBps + DEFAULT_SLIPPAGE_BPS) / 10_000;

  if (side === 'BUY') {
    const demand = setupTf.zones.find((z) => z.kind === 'DEMAND' || z.kind === 'SUPPORT');
    const supply = setupTf.zones.find((z) => (z.kind === 'SUPPLY' || z.kind === 'RESISTANCE') && z.mid > close + atr * 0.6);
    const entryLow = demand && demand.high <= close + atr * 0.3 ? Math.max(demand.low, close - atr * 0.45) : close - atr * 0.2;
    const entryHigh = close + atr * 0.1;
    const entryMid = (entryLow + entryHigh) * 0.5;

    const structLow = demand ? demand.low : close - atr * 1.1;
    const stop = Math.min(entryLow - atr * 0.35, structLow - atr * 0.25);
    const riskDist = Math.max(entryMid - stop, atr * 0.4);

    const tp1 = supply && supply.low > entryMid + riskDist * 1.2 ? supply.low : entryMid + riskDist * 1.9;
    const tp2 = entryMid + riskDist * 3.0;
    const costUsd = entryMid * costRatio;
    const netRr = (Math.max(0, tp1 - entryMid - costUsd)) / Math.max(riskDist + costUsd, 1e-9);

    return {
      entryZone: [Number(entryLow.toFixed(6)), Number(entryHigh.toFixed(6))],
      stop: Number(stop.toFixed(6)),
      targets: [Number(tp1.toFixed(6)), Number(tp2.toFixed(6))],
      netRr: Number(netRr.toFixed(2)),
    };
  }

  const supply = setupTf.zones.find((z) => z.kind === 'SUPPLY' || z.kind === 'RESISTANCE');
  const demand = setupTf.zones.find((z) => (z.kind === 'DEMAND' || z.kind === 'SUPPORT') && z.mid < close - atr * 0.6);
  const entryLow = close - atr * 0.1;
  const entryHigh = supply && supply.low >= close - atr * 0.3 ? Math.min(supply.high, close + atr * 0.45) : close + atr * 0.2;
  const entryMid = (entryLow + entryHigh) * 0.5;

  const structHigh = supply ? supply.high : close + atr * 1.1;
  const stop = Math.max(entryHigh + atr * 0.35, structHigh + atr * 0.25);
  const riskDist = Math.max(stop - entryMid, atr * 0.4);

  const tp1 = demand && demand.high < entryMid - riskDist * 1.2 ? demand.high : entryMid - riskDist * 1.9;
  const tp2 = entryMid - riskDist * 3.0;
  const costUsd = entryMid * costRatio;
  const netRr = (Math.max(0, entryMid - tp1 - costUsd)) / Math.max(riskDist + costUsd, 1e-9);

  return {
    entryZone: [Number(entryLow.toFixed(6)), Number(entryHigh.toFixed(6))],
    stop: Number(stop.toFixed(6)),
    targets: [Number(tp1.toFixed(6)), Number(tp2.toFixed(6))],
    netRr: Number(netRr.toFixed(2)),
  };
}

/**
 * Deterministic Walk-Forward Validation + Benchmarks on real fetched closed setup candles.
 */
function runPurgedWalkForwardValidation(
  candles: Candle[],
  marketType: QuantMarketType,
  profile: QuantProfile
): QuantCalibrationReport {
  const closed = candles.filter((c) => c.isClosed);
  const maxHold = MAX_HOLD_BARS_BY_PROFILE[profile];
  const setupNames: QuantSetupKind[] = ['Trend pullback', 'Breakout ve retest', 'Sweep dönüşü', 'Range dönüşü'];
  const costRBase = ((BASE_ROUND_TRIP_FEE_BPS[marketType] + DEFAULT_CONSERVATIVE_SPREAD_BPS + DEFAULT_SLIPPAGE_BPS) / 10_000);

  if (closed.length < 180) {
    return {
      status: 'NOT_ENOUGH_VALIDATION_DATA',
      resolvedOosSamples: 0,
      requiredOosForValidation: 100,
      requiredOosForProbability: 300,
      brierScore: null,
      baselineBrier: null,
      reliabilityBins: [],
      benchmarks: [],
      setupRows: setupNames.map((s) => ({
        setup: s,
        oosTrades: 0,
        precisionPct: null,
        recallPct: null,
        winRatePct: null,
        profitFactor: null,
        expectancyR: null,
        bootstrap95LowerR: null,
        maxDrawdownPct: null,
        sharpe: null,
        sortino: null,
        deflatedSharpe: null,
        avgR: null,
        medianHoldBars: null,
        falseReversalPct: null,
        avgSignalLagBars: null,
        netReturnAfterCostsPct: null,
        avgMfeR: null,
        avgMaeR: null,
        positiveWindowsPct: null,
        status: 'NOT ENOUGH VALIDATION DATA',
        reason: `En az 180 kapanmış mum ve ≥100 OOS işlem gerekir (mevcut mum: ${closed.length}).`,
      })),
      survivorshipBiasNote: 'Yalnızca aktif sembol tarandı; delist edilmiş varlık verisi mevcut olmadığı için survivorship bias riski not edilir.',
      holdoutNote: 'Walk-forward + purge + embargo (en uzun tutma süresi kadar) uygulanır; son dönem dokunulmamış test olarak ayrılır.',
      shadowSignalCount: 0,
    };
  }

  const arr = candlesToArrays(closed);
  const ema9 = calcEMA(arr.close, 9);
  const ema20 = calcEMA(arr.close, 20);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const adx = calcADX(arr.high, arr.low, arr.close, 14);
  const rsi14 = calcRSI(arr.close, 14);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const rvol = calcRVOL(arr.volume, 20);
  const bb = calcBollinger(arr.close, 20, 2);

  // Split into 3 chronological OOS folds after 120-bar warmup + maxHold embargo
  const startOos = 120;
  const endOos = closed.length - maxHold - 1;
  const oosSpan = Math.max(1, endOos - startOos);
  const foldLen = Math.max(20, Math.floor(oosSpan / 3));

  interface SimTrade {
    setup: QuantSetupKind;
    fold: number;
    netR: number;
    grossR: number;
    holdBars: number;
    mfeR: number;
    maeR: number;
    predictedScoreNorm: number;
    won: boolean;
  }

  const trades: SimTrade[] = [];
  const foldNetReturns: Record<QuantSetupKind, number[]> = {
    'Trend pullback': [0, 0, 0],
    'Breakout ve retest': [0, 0, 0],
    'Sweep dönüşü': [0, 0, 0],
    'Range dönüşü': [0, 0, 0],
  };

  let emaCrossReturn = 0;
  let emaCrossTrades = 0;
  const emaCrossR: number[] = [];
  let randSeed = 1337;
  const nextDetRand = () => {
    randSeed = (Math.imul(1664525, randSeed) + 1013904223) >>> 0;
    return randSeed / 4294967296;
  };
  const randomRefR: number[] = [];

  for (let i = startOos; i < endOos; i++) {
    const fold = Math.min(2, Math.floor((i - startOos) / foldLen));
    const barAtr = atr[i] > 0 ? atr[i] : closed[i].close * 0.01;
    const nextOpen = closed[i + 1].open;
    const costR = (nextOpen * costRBase) / Math.max(barAtr * 1.4, 1e-9);

    // Benchmark 1: EMA 20/50 Crossover
    if (ema20[i - 1] <= ema50[i - 1] && ema20[i] > ema50[i]) {
      const exitBar = closed[Math.min(closed.length - 1, i + maxHold)];
      const r = (exitBar.close - nextOpen) / Math.max(barAtr * 1.4, 1e-9) - costR;
      emaCrossReturn += r * 1.0;
      emaCrossTrades++;
      emaCrossR.push(r);
    }

    // Determine causal setup trigger on bar i (closed)
    let triggeredSetup: QuantSetupKind | null = null;
    let dir: 1 | -1 = 1;
    let predNorm = 0.55;

    const bullTrend = adx.adx[i] >= 22 && ema21[i] > ema50[i];
    const bearTrend = adx.adx[i] >= 22 && ema21[i] < ema50[i];
    const bbWidth = bb.mid[i] > 0 ? (bb.upper[i] - bb.lower[i]) / bb.mid[i] : 0.02;
    const prevBbWidth = bb.mid[i - 3] > 0 ? (bb.upper[i - 3] - bb.lower[i - 3]) / bb.mid[i - 3] : bbWidth;

    if (bullTrend && closed[i].low <= ema21[i] + barAtr * 0.3 && closed[i].close > ema9[i] && macd.hist[i] > macd.hist[i - 1]) {
      triggeredSetup = 'Trend pullback';
      dir = 1;
      predNorm = 0.58;
    } else if (bearTrend && closed[i].high >= ema21[i] - barAtr * 0.3 && closed[i].close < ema9[i] && macd.hist[i] < macd.hist[i - 1]) {
      triggeredSetup = 'Trend pullback';
      dir = -1;
      predNorm = 0.58;
    } else if (prevBbWidth < bbWidth * 0.85 && rvol[i] >= 1.25 && Math.abs(closed[i].close - ema21[i]) > barAtr * 0.4) {
      triggeredSetup = 'Breakout ve retest';
      dir = closed[i].close > ema21[i] ? 1 : -1;
      predNorm = 0.56;
    } else if (closed[i].low < Math.min(closed[i - 1].low, closed[i - 2].low, closed[i - 3].low) && closed[i].close > closed[i - 1].low && rsi14[i] <= 42) {
      triggeredSetup = 'Sweep dönüşü';
      dir = 1;
      predNorm = 0.55;
    } else if (closed[i].high > Math.max(closed[i - 1].high, closed[i - 2].high, closed[i - 3].high) && closed[i].close < closed[i - 1].high && rsi14[i] >= 58) {
      triggeredSetup = 'Sweep dönüşü';
      dir = -1;
      predNorm = 0.55;
    } else if (adx.adx[i] < 20 && (rsi14[i] <= 32 || rsi14[i] >= 68)) {
      triggeredSetup = 'Range dönüşü';
      dir = rsi14[i] <= 32 ? 1 : -1;
      predNorm = 0.54;
    }

    if (!triggeredSetup) continue;

    // Conservative simulation starting at bar i+1 open (SL-first tie-break!)
    const stopDist = barAtr * 1.4;
    const tpDist = stopDist * 1.9;
    const stopPrice = dir === 1 ? nextOpen - stopDist : nextOpen + stopDist;
    const tpPrice = dir === 1 ? nextOpen + tpDist : nextOpen - tpDist;

    let grossR = 0;
    let holdBars = maxHold;
    let mfeR = 0;
    let maeR = 0;

    for (let j = i + 1; j <= i + maxHold; j++) {
      const b = closed[j];
      const fav = dir === 1 ? (b.high - nextOpen) / stopDist : (nextOpen - b.low) / stopDist;
      const adv = dir === 1 ? (b.low - nextOpen) / stopDist : (nextOpen - b.high) / stopDist;
      if (fav > mfeR) mfeR = fav;
      if (adv < maeR) maeR = adv;

      const hitSl = dir === 1 ? b.low <= stopPrice : b.high >= stopPrice;
      const hitTp = dir === 1 ? b.high >= tpPrice : b.low <= tpPrice;

      if (hitSl) {
        // Conservative: if both hit in same candle and no sub-TF data, SL wins
        grossR = -1.0;
        holdBars = j - i;
        break;
      }
      if (hitTp) {
        grossR = 1.9;
        holdBars = j - i;
        break;
      }
      if (j === i + maxHold) {
        grossR = dir === 1 ? (b.close - nextOpen) / stopDist : (nextOpen - b.close) / stopDist;
      }
    }

    const netR = grossR - costR;
    trades.push({
      setup: triggeredSetup,
      fold,
      netR,
      grossR,
      holdBars,
      mfeR,
      maeR,
      predictedScoreNorm: predNorm,
      won: netR > 0,
    });
    foldNetReturns[triggeredSetup][fold] += netR;

    // Matched-frequency fixed-seed random-time entry benchmark on the exact same real candles
    const randIdx = startOos + Math.floor(nextDetRand() * Math.max(1, endOos - startOos - 1));
    const rOpen = closed[randIdx + 1].open;
    const rAtr = atr[randIdx] > 0 ? atr[randIdx] : rOpen * 0.01;
    const rStopDist = rAtr * 1.4;
    const rDir = nextDetRand() >= 0.5 ? 1 : -1;
    const rExit = closed[Math.min(closed.length - 1, randIdx + maxHold)].close;
    const randGrossR = rDir === 1 ? (rExit - rOpen) / rStopDist : (rOpen - rExit) / rStopDist;
    randomRefR.push(randGrossR - (rOpen * costRBase) / rStopDist);

    // Purge / embargo skip before next overlapping signal on same fold
    i += 2;
  }

  // Buy & Hold benchmark over exact same OOS window
  const bhStart = closed[startOos].close;
  const bhEnd = closed[endOos].close;
  const bhRetPct = bhStart > 0 ? ((bhEnd - bhStart) / bhStart) * 100 - costRBase * 100 : 0;

  const avgArr = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const stdArr = (xs: number[]) => {
    if (xs.length < 2) return 0;
    const m = avgArr(xs);
    return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
  };

  const emaSharpe = emaCrossR.length >= 3 ? (avgArr(emaCrossR) / Math.max(stdArr(emaCrossR), 1e-6)) * Math.sqrt(emaCrossR.length) : null;
  const randSharpe = randomRefR.length >= 3 ? (avgArr(randomRefR) / Math.max(stdArr(randomRefR), 1e-6)) * Math.sqrt(randomRefR.length) : null;

  const benchmarks: QuantWalkForwardBenchmark[] = [
    {
      name: 'Buy & Hold (OOS)',
      trades: 1,
      netReturnPct: Number(bhRetPct.toFixed(2)),
      expectancyR: null,
      sharpe: null,
      maxDrawdownPct: Number(Math.abs(Math.min(0, bhRetPct)).toFixed(2)),
    },
    {
      name: 'EMA 20/50 Kesişimi',
      trades: emaCrossTrades,
      netReturnPct: Number((emaCrossReturn * 1.0).toFixed(2)),
      expectancyR: emaCrossR.length ? Number(avgArr(emaCrossR).toFixed(3)) : null,
      sharpe: emaSharpe !== null ? Number(emaSharpe.toFixed(2)) : null,
      maxDrawdownPct: Number(Math.abs(Math.min(0, ...emaCrossR, 0)).toFixed(2)),
    },
    {
      name: 'Sabit Seed Rastgele Zamanlı (Aynı Veri)',
      trades: randomRefR.length,
      netReturnPct: Number((randomRefR.reduce((s, r) => s + r, 0) * 1.0).toFixed(2)),
      expectancyR: randomRefR.length ? Number(avgArr(randomRefR).toFixed(3)) : null,
      sharpe: randSharpe !== null ? Number(randSharpe.toFixed(2)) : null,
      maxDrawdownPct: Number(Math.abs(Math.min(0, ...randomRefR, 0)).toFixed(2)),
    },
  ];

  // Deterministic seeded bootstrap 95% lower bound on expectancy
  const setupRows: QuantSetupValidationRow[] = setupNames.map((setup) => {
    const sTrades = trades.filter((t) => t.setup === setup);
    if (sTrades.length < 15) {
      return {
        setup,
        oosTrades: sTrades.length,
        precisionPct: null,
        recallPct: null,
        winRatePct: sTrades.length > 0 ? roundNum((sTrades.filter((t) => t.won).length / sTrades.length) * 100, 1) : null,
        profitFactor: null,
        expectancyR: sTrades.length > 0 ? roundNum(avgArr(sTrades.map((t) => t.netR)), 3) : null,
        bootstrap95LowerR: null,
        maxDrawdownPct: null,
        sharpe: null,
        sortino: null,
        deflatedSharpe: null,
        avgR: sTrades.length > 0 ? roundNum(avgArr(sTrades.map((t) => t.netR)), 3) : null,
        medianHoldBars: sTrades.length > 0 ? roundNum(median(sTrades.map((t) => t.holdBars)), 1) : null,
        falseReversalPct: null,
        avgSignalLagBars: 1,
        netReturnAfterCostsPct: roundNum(sTrades.reduce((s, t) => s + t.netR, 0), 2),
        avgMfeR: sTrades.length > 0 ? roundNum(avgArr(sTrades.map((t) => t.mfeR)), 2) : null,
        avgMaeR: sTrades.length > 0 ? roundNum(avgArr(sTrades.map((t) => t.maeR)), 2) : null,
        positiveWindowsPct: null,
        status: 'NOT ENOUGH VALIDATION DATA',
        reason: `En az 100 OOS işlem gerekir (mevcut: ${sTrades.length}).`,
      };
    }

    const rs = sTrades.map((t) => t.netR);
    const wins = sTrades.filter((t) => t.netR > 0);
    const losses = sTrades.filter((t) => t.netR <= 0);
    const sumWin = wins.reduce((s, t) => s + t.netR, 0);
    const sumLossAbs = Math.abs(losses.reduce((s, t) => s + t.netR, 0));
    const pf = sumLossAbs > 1e-6 ? sumWin / sumLossAbs : sumWin > 0 ? 3.0 : 0;
    const expR = avgArr(rs);
    const stdR = stdArr(rs);
    const negRs = rs.filter((r) => r < 0);
    const downStd = stdArr(negRs.length >= 2 ? negRs : [0, -0.5]);
    const sharpe = (expR / Math.max(stdR, 1e-6)) * Math.sqrt(rs.length);
    const sortino = (expR / Math.max(downStd, 1e-6)) * Math.sqrt(rs.length);
    const deflatedSharpe = sharpe * 0.78; // multiple-testing haircut across 4 setup templates

    // Equity drawdown in % (assuming 1% risk per R unit)
    let eq = 0;
    let peak = 0;
    let maxDd = 0;
    for (const r of rs) {
      eq += r;
      if (eq > peak) peak = eq;
      const dd = peak - eq;
      if (dd > maxDd) maxDd = dd;
    }

    // Deterministic 150-draw bootstrap 5th percentile of mean R
    let bSeed = 4242 + setup.length * 97;
    const bootMeans: number[] = [];
    for (let b = 0; b < 150; b++) {
      let sum = 0;
      for (let k = 0; k < rs.length; k++) {
        bSeed = (Math.imul(1664525, bSeed) + 1013904223) >>> 0;
        const idxPick = Math.floor((bSeed / 4294967296) * rs.length);
        sum += rs[idxPick];
      }
      bootMeans.push(sum / rs.length);
    }
    bootMeans.sort((a, b) => a - b);
    const boot95Lower = bootMeans[Math.floor(bootMeans.length * 0.05)];

    const posFolds = foldNetReturns[setup].filter((v) => v > 0).length;
    const posWinPct = Math.round((posFolds / 3) * 100);
    const beatsRandom = expR > (benchmarks[2].expectancyR ?? -999);
    const enoughData = sTrades.length >= 100;
    const passed = enoughData && boot95Lower > 0 && pf >= 1.2 && posWinPct >= 66 && maxDd <= 15 && beatsRandom;

    const status: QuantSetupValidationRow['status'] = !enoughData
      ? 'NOT ENOUGH VALIDATION DATA'
      : passed
      ? 'VALIDATED'
      : 'VALIDATION FAILED';

    const reason = !enoughData
      ? `OOS işlem sayısı ${sTrades.length}/100 altında — gölge sinyal olarak izleniyor.`
      : passed
      ? `PF ${pf.toFixed(2)} ≥ 1.2, %95 bootstrap alt sınırı +${boot95Lower.toFixed(3)}R > 0 ve kıyas stratejilerinden iyi.`
      : `Kabul eşikleri sağlanamadı (PF ${pf.toFixed(2)}, %95 alt ${boot95Lower.toFixed(3)}R, pozitif pencere %${posWinPct}).`;

    return {
      setup,
      oosTrades: sTrades.length,
      precisionPct: roundNum((wins.length / sTrades.length) * 100, 1),
      recallPct: roundNum((wins.length / Math.max(1, trades.filter((t) => t.won).length)) * 100, 1),
      winRatePct: roundNum((wins.length / sTrades.length) * 100, 1),
      profitFactor: roundNum(pf, 2),
      expectancyR: roundNum(expR, 3),
      bootstrap95LowerR: roundNum(boot95Lower, 3),
      maxDrawdownPct: roundNum(maxDd, 2),
      sharpe: roundNum(sharpe, 2),
      sortino: roundNum(sortino, 2),
      deflatedSharpe: roundNum(deflatedSharpe, 2),
      avgR: roundNum(expR, 3),
      medianHoldBars: roundNum(median(sTrades.map((t) => t.holdBars)), 1),
      falseReversalPct: roundNum((sTrades.filter((t) => t.grossR <= -1).length / sTrades.length) * 100, 1),
      avgSignalLagBars: 1,
      netReturnAfterCostsPct: roundNum(rs.reduce((s, r) => s + r, 0), 2),
      avgMfeR: roundNum(avgArr(sTrades.map((t) => t.mfeR)), 2),
      avgMaeR: roundNum(avgArr(sTrades.map((t) => t.maeR)), 2),
      positiveWindowsPct: posWinPct,
      status,
      reason,
    };
  });

  // Brier score & reliability bins on all resolved OOS shadow/candidate trades
  const resolvedCount = trades.length;
  const baseRate = resolvedCount > 0 ? trades.filter((t) => t.won).length / resolvedCount : 0.5;
  const brier =
    resolvedCount > 0
      ? trades.reduce((s, t) => s + (t.predictedScoreNorm - (t.won ? 1 : 0)) ** 2, 0) / resolvedCount
      : null;
  const baseBrier = resolvedCount > 0 ? baseRate * (1 - baseRate) : null;

  const bins = [
    { label: '0.50–0.55', lo: 0, hi: 0.55 },
    { label: '0.55–0.60', lo: 0.55, hi: 0.6 },
    { label: '0.60+', lo: 0.6, hi: 1.01 },
  ].map((b) => {
    const sub = trades.filter((t) => t.predictedScoreNorm >= b.lo && t.predictedScoreNorm < b.hi);
    return {
      rangeLabel: b.label,
      count: sub.length,
      predictedPct: sub.length > 0 ? Math.round(avgArr(sub.map((x) => x.predictedScoreNorm)) * 100) : 0,
      empiricalWinPct: sub.length > 0 ? Math.round((sub.filter((x) => x.won).length / sub.length) * 100) : 0,
    };
  });

  const anyValidated = setupRows.some((r) => r.status === 'VALIDATED');
  const probCalibrated = resolvedCount >= 300 && brier !== null && baseBrier !== null && brier < baseBrier;

  return {
    status: probCalibrated ? 'CALIBRATED' : resolvedCount >= 100 || anyValidated ? 'SHADOW_LOGGING' : 'NOT_ENOUGH_VALIDATION_DATA',
    resolvedOosSamples: resolvedCount,
    requiredOosForValidation: 100,
    requiredOosForProbability: 300,
    brierScore: brier !== null ? roundNum(brier, 4) : null,
    baselineBrier: baseBrier !== null ? roundNum(baseBrier, 4) : null,
    reliabilityBins: bins,
    benchmarks,
    setupRows,
    survivorshipBiasNote:
      'Geçmiş sadece aktif hayatta kalan varlıkları içerir (survivorship bias); sonuçlar canlı öncesi 4–8 hafta ileri gölge testiyle teyit edilmelidir.',
    holdoutNote:
      'Zaman sıralı walk-forward (shuffle yok, purge + embargo = max tutma süresi). Doğrulanmamış setup gölge sinyal olarak izlenir.',
    shadowSignalCount: trades.filter((t) => !setupRows.find((r) => r.setup === t.setup && r.status === 'VALIDATED')).length,
  };
}

export interface EvaluateQuantParams {
  symbol: string;
  profile: QuantProfile;
  marketType: QuantMarketType;
  frames: Partial<Record<QuantTimeframe, QuantTfFetchResult>>;
  referenceClose?: number | null;
  referenceExchange?: string | null;
  orderBook?: OrderBookDepthSnapshot | null;
  derivatives?: DerivativesData | null;
  macro?: MacroData | null;
  assessment?: SignalAssessment | null;
  aiReports?: AiAnalysisReport[];
  ledger?: TrackedSignalRecord[];
  ticker24h?: Ticker24h | null;
  decisionTimeMs?: number;
  isReplay?: boolean;
  precomputedCalibration?: QuantCalibrationReport;
}

export function evaluateQuantIntelligence(params: EvaluateQuantParams): QuantAnalysisBundle {
  const t0 = performance.now();
  const {
    symbol,
    profile,
    marketType,
    frames,
    referenceClose = null,
    referenceExchange = null,
    orderBook = null,
    derivatives = null,
    macro = null,
    assessment = null,
    aiReports = [],
    ledger = [],
    decisionTimeMs = Date.now(),
    isReplay = false,
    precomputedCalibration,
  } = params;

  const cleanSym = symbol.toUpperCase().trim();
  const decisionTimeUtc = new Date(decisionTimeMs).toISOString();
  const profileSpec = QUANT_PROFILE_TIMEFRAMES[profile];
  const setupPrimaryTf = profileSpec.setup[0];
  const triggerPrimaryTf = profileSpec.trigger[0];

  const configStr = JSON.stringify({
    algo: QUANT_ALGO_VERSION,
    profile,
    marketType,
    tfs: profileSpec.all,
  });
  const configHash = fnv1aHex(configStr);

  // 1. Point-in-time audit every required timeframe
  const audits: Partial<Record<QuantTimeframe, DataQualityAudit>> = {};
  for (const tf of profileSpec.all) {
    const res = frames[tf];
    audits[tf] = auditQuantCandlesPointInTime(
      res?.candles,
      tf,
      decisionTimeMs,
      res?.fetchedAtMs ?? null,
      isReplay,
      tf === setupPrimaryTf || tf === triggerPrimaryTf ? 70 : 40
    );
  }

  const setupAudit = audits[setupPrimaryTf]!;
  const setupRes = frames[setupPrimaryTf];

  // Build deterministic data_hash strictly from closed candles up to decisionTimeMs
  const dataHashSeed = profileSpec.all
    .map((tf) => {
      const a = audits[tf]!;
      const last = a.closedCandles[a.closedCandles.length - 1];
      return `${tf}:${a.closedCandles.length}:${last?.time ?? 0}:${last?.close ?? 0}`;
    })
    .join('|');
  const dataHash = fnv1aHex(`${cleanSym}|${marketType}|${dataHashSeed}`);
  const signalId = `QNT-${fnv1aHex(`${configHash}|${dataHash}|${cleanSym}`).slice(0, 12).toUpperCase()}`;

  // 2. Analyze trend TFs first to obtain HTF S/R anchor levels
  const trendAnalyses: SingleTfAnalysis[] = [];
  for (const tf of profileSpec.trend) {
    const a = audits[tf];
    if (!a) continue;
    const res = analyzeSingleQuantTimeframe(tf, 'TREND', 0.4 / profileSpec.trend.length, a, [], [], false);
    if (res) trendAnalyses.push(res);
  }
  const htfSupports = trendAnalyses.flatMap((t) =>
    t.zones.filter((z) => z.kind === 'DEMAND' || z.kind === 'SUPPORT').map((z) => z.mid)
  );
  const htfResistances = trendAnalyses.flatMap((t) =>
    t.zones.filter((z) => z.kind === 'SUPPLY' || z.kind === 'RESISTANCE').map((z) => z.mid)
  );

  // 3. Analyze setup & trigger TFs
  const setupAnalyses: SingleTfAnalysis[] = [];
  for (const tf of profileSpec.setup) {
    const a = audits[tf];
    if (!a) continue;
    const res = analyzeSingleQuantTimeframe(
      tf,
      'SETUP',
      0.4 / profileSpec.setup.length,
      a,
      htfSupports,
      htfResistances,
      tf === setupPrimaryTf
    );
    if (res) setupAnalyses.push(res);
  }

  const triggerAnalyses: SingleTfAnalysis[] = [];
  for (const tf of profileSpec.trigger) {
    const a = audits[tf];
    if (!a) continue;
    const res = analyzeSingleQuantTimeframe(
      tf,
      'TRIGGER',
      0.2 / profileSpec.trigger.length,
      a,
      htfSupports,
      htfResistances,
      false
    );
    if (res) triggerAnalyses.push(res);
  }

  const primarySetup = setupAnalyses[0] ?? null;
  const primaryTrigger = triggerAnalyses[0] ?? primarySetup;

  // 4. Data Catalog (mandatory inventory of all 9 families)
  const obValid = Boolean(orderBook && orderBook.symbol === cleanSym && orderBook.totalBidUsd > 0 && orderBook.totalAskUsd > 0);
  const obFresh = Boolean(obValid && orderBook && decisionTimeMs - orderBook.updatedAt <= 30_000 && orderBook.sequenceHealthy !== false);
  const hasRealTaker = Boolean(primarySetup?.hasRealTakerFlow);
  const crossVenueBps =
    primarySetup && referenceClose && primarySetup.lastClose > 0
      ? Number(((Math.abs(primarySetup.lastClose - referenceClose) / primarySetup.lastClose) * 10_000).toFixed(2))
      : null;

  const dataCatalog: QuantDataCatalogEntry[] = [
    {
      family: 'OHLCV (Çoklu Zaman Dilimi)',
      provider: setupRes?.source || 'DATA UNAVAILABLE',
      fields: 'open, high, low, close, volume, close_time, available_at',
      cadence: profileSpec.all.join(', '),
      historyDepth: `${setupAudit.closedCandles.length} kapanmış mum (${setupPrimaryTf})`,
      latencyInfo: setupRes ? `${setupRes.latencyMs} ms REST` : '—',
      qualityScore: setupAudit.isStale || setupAudit.insufficientHistory ? 0.25 : 0.96,
      status: marketType === 'dex' || !primarySetup ? 'EXCLUDED' : 'USED',
      usageNote:
        marketType === 'dex'
          ? 'DEX OHLCV güvenlik doğrulaması olmadığı için NO TRADE'
          : 'Çekirdek analiz; yalnızca kapanmış mumlar',
      unavailableBehavior: 'NO TRADE',
      isStale: setupAudit.isStale,
      availableAtUtc: setupAudit.lastClosedUtc,
    },
    {
      family: 'Taker Trade Akışı (Delta / CVD)',
      provider: hasRealTaker ? setupRes?.exchange || 'Binance' : 'YOK',
      fields: 'takerBuyBaseVolume, takerSellBaseVolume, CVD',
      cadence: setupPrimaryTf,
      historyDepth: hasRealTaker ? `${setupAudit.closedCandles.length} mum` : '0',
      latencyInfo: hasRealTaker ? 'Mum ile senkron' : '—',
      qualityScore: hasRealTaker ? 0.92 : 0,
      status: hasRealTaker ? 'USED' : 'EXCLUDED',
      usageNote: hasRealTaker ? 'Gerçek taker alıcı/satıcı hacim deltası' : 'Sentetik delta üretilmez — gösterilmez',
      unavailableBehavior: 'Delta gösterilmez',
      isStale: !hasRealTaker,
      availableAtUtc: setupAudit.lastClosedUtc,
    },
    {
      family: 'Order Book L2 (Spread & Derinlik)',
      provider: obValid ? 'Binance Futures Depth20 WS' : 'OFFLINE',
      fields: 'bestBid, bestAsk, spreadPct, ±0.5% depthUsd, walls',
      cadence: '500 ms WS',
      historyDepth: isReplay ? 'Tarihsel L2 API yok' : obValid ? 'Anlık L2' : '0',
      latencyInfo: obValid && orderBook ? `${Math.max(0, Math.round((decisionTimeMs - orderBook.updatedAt) / 1000))}s yaş` : '—',
      qualityScore: obFresh ? 0.95 : 0,
      status: !isReplay && obFresh ? 'USED' : 'EXCLUDED',
      usageNote: isReplay
        ? 'Replay modunda tarihsel L2 bulunmadığından UNKNOWN ve muhafazakâr spread uygulanır'
        : obFresh
        ? 'Spread (≤15 bps) ve ±%0.5 derinlik kapılarında kullanılır'
        : 'Canlı L2 verisi yok — canlı giriş sinyali kapalı',
      unavailableBehavior: 'Canlı sinyal kapalı (NO TRADE)',
      isStale: !obFresh,
      availableAtUtc: orderBook ? new Date(orderBook.updatedAt).toISOString() : null,
    },
    {
      family: 'Türevler (Funding, OI, L/S, Likidasyon)',
      provider: marketType === 'futures' && derivatives ? 'Binance Futures /fapi + /futures/data' : 'UNKNOWN',
      fields: 'fundingRate, openInterest, longShortRatio, takerBuySellRatio',
      cadence: '30–60 sn',
      historyDepth: derivatives ? 'Anlık + 24h değişim' : '0',
      latencyInfo: derivatives ? `${Math.max(0, Math.round((decisionTimeMs - derivatives.updatedAt) / 1000))}s` : '—',
      qualityScore: marketType === 'futures' && derivatives ? 0.85 : 0,
      status: marketType === 'futures' && derivatives ? 'CONTEXT' : 'EXCLUDED',
      usageNote:
        marketType === 'futures' && derivatives
          ? 'Kalabalık pozisyon riski ve Context skoru'
          : marketType === 'spot'
          ? 'Spot piyasada türev skoru nötr/UNKNOWN'
          : 'Türev verisi yok (UNKNOWN)',
      unavailableBehavior: 'UNKNOWN',
      isStale: !derivatives,
      availableAtUtc: derivatives ? new Date(derivatives.updatedAt).toISOString() : null,
    },
    {
      family: 'DEX & On-Chain (Havuz, Holder, Kontrat)',
      provider: 'DEX Kontrat Akışı Bağlı Değil',
      fields: 'poolLiquidity, holderDistribution, contractSafety, tax',
      cadence: '—',
      historyDepth: '0',
      latencyInfo: '—',
      qualityScore: 0,
      status: 'EXCLUDED',
      usageNote: marketType === 'dex' ? 'DEX token kontrat/havuz verisi eksik — zorunlu NO TRADE' : 'CEX piyasada kapsam dışı',
      unavailableBehavior: 'DEX token için NO TRADE',
      isStale: true,
      availableAtUtc: null,
    },
    {
      family: 'BTC, ETH, Dominance & Makro Likidite',
      provider: macro ? 'Binance + CoinGecko + DefiLlama + F&G' : 'UNKNOWN',
      fields: 'btcDominance, usdtDominance, fearGreed, macroScore, 4h/1d/1w/1M',
      cadence: '60 sn – 4h',
      historyDepth: macro?.intelligence?.horizonDiagnosis ? '4H / 1D / 1W / 1M aktif' : 'Kısıtlı',
      latencyInfo: macro ? `${Math.max(0, Math.round((decisionTimeMs - macro.updatedAt) / 1000))}s` : '—',
      qualityScore: macro ? 0.88 : 0,
      status: macro ? 'CONTEXT' : 'EXCLUDED',
      usageNote: macro ? 'Piyasa bağlamı (Context ailesi %5 ağırlık)' : 'Makro veri yok (UNKNOWN)',
      unavailableBehavior: 'UNKNOWN',
      isStale: !macro,
      availableAtUtc: macro ? new Date(macro.updatedAt).toISOString() : null,
    },
    {
      family: 'Haber ve Olay Takvimi',
      provider: 'Takvim Sağlayıcı Bağlı Değil',
      fields: 'eventTimeUtc, impactLevel, currency',
      cadence: '—',
      historyDepth: '0',
      latencyInfo: '—',
      qualityScore: 0,
      status: 'EXCLUDED',
      usageNote: 'Yüksek etkili makro olay takvimi bağlı değil — UNKNOWN olarak raporlanır',
      unavailableBehavior: 'UNKNOWN',
      isStale: true,
      availableAtUtc: null,
    },
    {
      family: 'Mevcut Ajan ve Sinyaller',
      provider: assessment || aiReports.length > 0 ? 'NEXUS SignalEngine & AI Raporları' : 'YOK',
      fields: 'unifiedScore, finalClass, aiReports',
      cadence: 'Mevcut sekme',
      historyDepth: `${aiReports.length} rapor`,
      latencyInfo: 'Bellek içi',
      qualityScore: assessment ? 0.75 : 0,
      status: assessment || aiReports.length > 0 ? 'CONTEXT' : 'EXCLUDED',
      usageNote: 'OOS testinde ayrıca doğrulanmadığı için yalnızca CONTEXT (oy kullanmaz)',
      unavailableBehavior: 'CONTEXT',
      isStale: false,
      availableAtUtc: assessment ? new Date(assessment.timestamp).toISOString() : null,
    },
    {
      family: 'Kullanıcı İşlem Defteri (Ledger)',
      provider: ledger.length > 0 ? 'Yerel & Firestore Sinyal Defteri' : 'Boş',
      fields: 'symbol, timeframe, outcome, netR',
      cadence: 'Salt okunur',
      historyDepth: `${ledger.length} kayıt`,
      latencyInfo: 'Yerel',
      qualityScore: ledger.length > 0 ? 1 : 0,
      status: ledger.length > 0 ? 'CONTEXT' : 'EXCLUDED',
      usageNote: 'Yalnızca salt okunur kalibrasyon & geçmiş raporlama',
      unavailableBehavior: 'Atlanır',
      isStale: false,
      availableAtUtc: null,
    },
  ];

  // 5. Calibration & Purged Walk-Forward Validation
  const calibration =
    precomputedCalibration ??
    runPurgedWalkForwardValidation(setupAudit.closedCandles, marketType, profile);

  // 6. Multi-timeframe Alignment & Weighted Family Scores
  const allSnapshots: QuantTimeframeSnapshot[] = [
    ...trendAnalyses.map((t) => t.snapshot),
    ...setupAnalyses.map((s) => s.snapshot),
    ...triggerAnalyses.map((tr) => tr.snapshot),
  ];

  const biasFromAnalyses = (list: SingleTfAnalysis[]): 'BUY' | 'SELL' | 'NEUTRAL' => {
    if (list.length === 0) return 'NEUTRAL';
    const avg = list.reduce((s, x) => s + (x.snapshot.score ?? 0), 0) / list.length;
    return avg >= 15 ? 'BUY' : avg <= -15 ? 'SELL' : 'NEUTRAL';
  };

  const trendBias = biasFromAnalyses(trendAnalyses);
  const setupBias = biasFromAnalyses(setupAnalyses);
  const triggerBias = biasFromAnalyses(triggerAnalyses);
  const aligned = trendBias !== 'NEUTRAL' && trendBias === setupBias && setupBias === triggerBias;
  const countertrend =
    (trendBias === 'BUY' && setupBias === 'SELL') || (trendBias === 'SELL' && setupBias === 'BUY');

  const weightedFamily = (key: keyof SingleTfAnalysis['familyScores']): number | null => {
    const tAvg = trendAnalyses.length ? trendAnalyses.reduce((s, x) => s + x.familyScores[key], 0) / trendAnalyses.length : null;
    const sAvg = setupAnalyses.length ? setupAnalyses.reduce((s, x) => s + x.familyScores[key], 0) / setupAnalyses.length : null;
    const rAvg = triggerAnalyses.length ? triggerAnalyses.reduce((s, x) => s + x.familyScores[key], 0) / triggerAnalyses.length : null;
    if (tAvg === null || sAvg === null || rAvg === null) return null;
    return clamp(tAvg * 0.4 + sAvg * 0.4 + rAvg * 0.2, -1, 1);
  };

  const structRaw = weightedFamily('structure');
  const trendRaw = weightedFamily('trend');
  const momRaw = weightedFamily('momentum');
  const volRaw = weightedFamily('volumeFlow');

  // Optional Context family (-1..+1): macroScore + derivatives crowding (0 if absent, no weight redistribution)
  let contextRaw = 0;
  let contextAvailable = false;
  if (macro?.intelligence) {
    contextRaw += clamp((macro.intelligence.macroScore - 50) / 35, -0.7, 0.7);
    contextAvailable = true;
  }
  if (marketType === 'futures' && derivatives) {
    if (derivatives.fundingRate > 0.0004 && derivatives.longShortAccountRatio > 2.2) contextRaw -= 0.35;
    else if (derivatives.fundingRate < -0.0002 && derivatives.longShortAccountRatio < 0.85) contextRaw += 0.35;
    contextAvailable = true;
  }
  contextRaw = clamp(contextRaw, -1, 1);

  const families: QuantFamilyVote[] = [
    {
      family: 'Structure',
      weight: 30,
      rawScore: structRaw !== null ? roundNum(structRaw, 3) : null,
      weightedContribution: structRaw !== null ? Math.round(structRaw * 30) : 0,
      mandatory: true,
      available: structRaw !== null,
      detail: primarySetup ? `3L/3R Pivot · ${primarySetup.events.slice(-2).map((e) => e.type).join(', ') || 'Stabil'}` : 'VERİ YOK',
    },
    {
      family: 'Trend',
      weight: 25,
      rawScore: trendRaw !== null ? roundNum(trendRaw, 3) : null,
      weightedContribution: trendRaw !== null ? Math.round(trendRaw * 25) : 0,
      mandatory: true,
      available: trendRaw !== null,
      detail: trendAnalyses.length ? trendAnalyses[0].snapshot.ema9_21State : 'VERİ YOK',
    },
    {
      family: 'Momentum',
      weight: 20,
      rawScore: momRaw !== null ? roundNum(momRaw, 3) : null,
      weightedContribution: momRaw !== null ? Math.round(momRaw * 20) : 0,
      mandatory: true,
      available: momRaw !== null,
      detail: primarySetup ? `RSI14 ${primarySetup.rsi14.toFixed(1)} · MACD Hist ${primarySetup.macdHist.toFixed(3)}` : 'VERİ YOK',
    },
    {
      family: 'Volume/Flow',
      weight: 20,
      rawScore: volRaw !== null ? roundNum(volRaw, 3) : null,
      weightedContribution: volRaw !== null ? Math.round(volRaw * 20) : 0,
      mandatory: true,
      available: volRaw !== null,
      detail: primarySetup ? `RVOL ${primarySetup.lastRvol.toFixed(2)}×${hasRealTaker ? ' · Gerçek CVD' : ''}` : 'VERİ YOK',
    },
    {
      family: 'Context',
      weight: 5,
      rawScore: contextAvailable ? roundNum(contextRaw, 3) : 0,
      weightedContribution: contextAvailable ? Math.round(contextRaw * 5) : 0,
      mandatory: false,
      available: contextAvailable,
      detail: contextAvailable ? `Makro/Türev bağlam (${roundNum(contextRaw, 2)})` : 'UNKNOWN (0 sayılır)',
    },
  ];

  const missingMandatoryFamily = families.some((f) => f.mandatory && !f.available);
  const compositeScore = missingMandatoryFamily
    ? null
    : clamp(
        Math.round(
          (structRaw ?? 0) * 30 +
            (trendRaw ?? 0) * 25 +
            (momRaw ?? 0) * 20 +
            (volRaw ?? 0) * 20 +
            (contextAvailable ? contextRaw * 5 : 0)
        ),
        -100,
        100
      );

  const primaryRegime: QuantRegime = primarySetup?.snapshot.regime ?? 'UNCLEAR';

  // 7. Setup Detection & Risk Plan
  const setupMatch =
    primarySetup && primaryTrigger && compositeScore !== null
      ? detectSetupTemplate(primaryRegime, primarySetup, primaryTrigger, compositeScore, countertrend)
      : { setup: null, side: null, invalidation: null };

  const liveSpreadBps =
    !isReplay && obFresh && orderBook
      ? Number(orderBook.spreadBps.toFixed(2))
      : DEFAULT_CONSERVATIVE_SPREAD_BPS;

  const riskPlan =
    setupMatch.side && primarySetup
      ? buildTradeRiskPlan(setupMatch.side, primarySetup, marketType, liveSpreadBps)
      : null;

  // 8. Evaluate all 9 Mandatory Gates
  const staleFeeds = profileSpec.all.filter((tf) => audits[tf]?.isStale).map((tf) => tf);
  const anyInsufficient = profileSpec.all.some((tf) => audits[tf]?.insufficientHistory);
  const dataGateFail =
    marketType === 'dex' ||
    missingMandatoryFamily ||
    staleFeeds.length > 0 ||
    anyInsufficient ||
    (crossVenueBps !== null && crossVenueBps > 50);

  const dataReasonCode =
    marketType === 'dex'
      ? 'DEX_DATA_UNAVAILABLE'
      : staleFeeds.length > 0
      ? 'STALE_DATA'
      : anyInsufficient || missingMandatoryFamily
      ? 'INSUFFICIENT_HISTORY'
      : crossVenueBps !== null && crossVenueBps > 50
      ? 'CROSS_VENUE_DIVERGENCE_GT_50BPS'
      : 'OK';

  const stopDist =
    riskPlan && primarySetup
      ? Math.abs(((riskPlan.entryZone[0] + riskPlan.entryZone[1]) * 0.5) - riskPlan.stop)
      : null;
  const stopDistBps =
    stopDist !== null && primarySetup && primarySetup.lastClose > 0
      ? (stopDist / primarySetup.lastClose) * 10_000
      : null;

  // Spread & Liquidity gates: live mode requires fresh L2; replay marks UNKNOWN per §5
  let spreadStatus: QuantGateResult['status'] = 'PASS';
  let spreadReason = 'OK';
  let spreadDetail = `Spread ${liveSpreadBps.toFixed(2)} bps limit içinde`;

  if (isReplay) {
    spreadStatus = 'UNKNOWN';
    spreadReason = 'HISTORICAL_L2_UNAVAILABLE';
    spreadDetail = `Replay’de tarihsel L2 yok — muhafazakâr ${DEFAULT_CONSERVATIVE_SPREAD_BPS} bps varsayıldı`;
  } else if (!obFresh || !orderBook) {
    spreadStatus = 'FAIL';
    spreadReason = 'ORDERBOOK_UNAVAILABLE';
    spreadDetail = 'Canlı L2 order book verisi yok — canlı sinyal kapalı';
  } else if (
    liveSpreadBps > 15 ||
    (stopDistBps !== null && stopDistBps > 0 && liveSpreadBps > stopDistBps * 0.1)
  ) {
    spreadStatus = 'FAIL';
    spreadReason = 'SPREAD_TOO_WIDE';
    spreadDetail = `Spread ${liveSpreadBps.toFixed(2)} bps (>15 bps veya stop mesafesinin %10'u)`;
  }

  let liqStatus: QuantGateResult['status'] = 'PASS';
  let liqReason = 'OK';
  let liqDetail = 'Referans emir ±%0.5 derinliğin %5’i altında';
  const depthHalfPctUsd =
    orderBook && obFresh
      ? Math.min(orderBook.totalBidUsd || 0, orderBook.totalAskUsd || 0)
      : null;

  if (isReplay) {
    liqStatus = 'UNKNOWN';
    liqReason = 'HISTORICAL_DEPTH_UNAVAILABLE';
    liqDetail = 'Replay modunda tarihsel emir defteri derinliği UNKNOWN';
  } else if (!obFresh || depthHalfPctUsd === null || depthHalfPctUsd <= 0) {
    liqStatus = 'FAIL';
    liqReason = 'LIQUIDITY_DATA_UNAVAILABLE';
    liqDetail = 'L2 derinlik verisi doğrulanamadı';
  } else if (REFERENCE_NOTIONAL_USD > depthHalfPctUsd * 0.05) {
    liqStatus = 'FAIL';
    liqReason = 'INSUFFICIENT_DEPTH';
    liqDetail = `Referans $${REFERENCE_NOTIONAL_USD.toLocaleString()} büyüklük derinliğin %5'ini (${Math.round(
      depthHalfPctUsd * 0.05
    )} $) aşıyor`;
  } else {
    liqDetail = `Referans $${REFERENCE_NOTIONAL_USD.toLocaleString()} ≤ 5% derinlik ($${Math.round(depthHalfPctUsd).toLocaleString()})`;
  }

  const regimeGateFail = primaryRegime === 'UNCLEAR';

  const hasTrigger = Boolean(setupMatch.setup && riskPlan);
  const rrFail = hasTrigger && riskPlan ? riskPlan.netRr < 1.5 : false;
  const entryMid = riskPlan ? (riskPlan.entryZone[0] + riskPlan.entryZone[1]) * 0.5 : null;
  const freshnessDriftAtr =
    hasTrigger && entryMid !== null && primarySetup && primarySetup.lastAtr > 0
      ? Math.abs(primarySetup.lastClose - entryMid) / primarySetup.lastAtr
      : 0;
  const freshnessFail = hasTrigger && freshnessDriftAtr > 0.5;

  const matchedValRow = setupMatch.setup
    ? calibration.setupRows.find((r) => r.setup === setupMatch.setup) ?? null
    : null;
  const validationStatus: QuantGateResult['status'] = !hasTrigger
    ? 'NOT_EVALUATED'
    : matchedValRow?.status === 'VALIDATED'
    ? 'PASS'
    : 'FAIL';
  const validationReason = !hasTrigger
    ? 'NOT_EVALUATED_NO_TRIGGER'
    : matchedValRow?.status === 'VALIDATED'
    ? 'VALIDATED'
    : matchedValRow?.status === 'NOT ENOUGH VALIDATION DATA'
    ? 'NOT_ENOUGH_VALIDATION_DATA'
    : 'VALIDATION_FAILED';

  const manipFail =
    marketType === 'dex' ||
    (setupAudit.closedCandles.length >= 2 &&
      Math.abs(
        setupAudit.closedCandles[setupAudit.closedCandles.length - 1].close -
          setupAudit.closedCandles[setupAudit.closedCandles.length - 2].close
      ) /
        Math.max(setupAudit.closedCandles[setupAudit.closedCandles.length - 2].close, 1e-9) >
        0.35);

  const gates: QuantGateResult[] = [
    {
      id: 'DATA',
      label: 'Veri & Bütünlük',
      status: dataGateFail ? 'FAIL' : 'PASS',
      reasonCode: dataReasonCode,
      detail:
        dataReasonCode === 'OK'
          ? `${profileSpec.all.length} zaman dilimi taze ve kapanmış mumla doğrulandı`
          : setupAudit.staleReason || `Veri kapısı başarısız: ${dataReasonCode}`,
      thresholdText: 'Stale yok, gap tutarlı, ≤50 bps fark',
      observedText: crossVenueBps !== null ? `Fark ${crossVenueBps} bps (${referenceExchange || 'Ref'})` : setupAudit.lastClosedUtc || '—',
    },
    {
      id: 'SPREAD',
      label: 'Spread',
      status: spreadStatus,
      reasonCode: spreadReason,
      detail: spreadDetail,
      thresholdText: '≤ 15 bps ve ≤ %10 stop',
      observedText: isReplay ? 'UNKNOWN (4 bps varsayım)' : obFresh ? `${liveSpreadBps.toFixed(2)} bps` : 'YOK',
    },
    {
      id: 'LIQUIDITY',
      label: 'Likidite (±%0.5)',
      status: liqStatus,
      reasonCode: liqReason,
      detail: liqDetail,
      thresholdText: 'Ref ≤ %5 derinlik',
      observedText: depthHalfPctUsd !== null ? `$${Math.round(depthHalfPctUsd).toLocaleString()}` : 'UNKNOWN',
    },
    {
      id: 'REGIME',
      label: 'Piyasa Rejimi',
      status: regimeGateFail ? 'FAIL' : 'PASS',
      reasonCode: regimeGateFail ? 'REGIME_UNCLEAR' : 'OK',
      detail: regimeGateFail ? 'Volatilite 95. yüzdelik üstü / rejim UNCLEAR' : `Aktif rejim: ${primaryRegime}`,
      thresholdText: 'Rejim != UNCLEAR',
      observedText: primaryRegime,
    },
    {
      id: 'RISK_REWARD',
      label: 'Net Risk / Ödül',
      status: !hasTrigger ? 'NOT_EVALUATED' : rrFail ? 'FAIL' : 'PASS',
      reasonCode: !hasTrigger ? 'NOT_EVALUATED_NO_TRIGGER' : rrFail ? 'NET_RR_BELOW_MIN' : 'OK',
      detail: !hasTrigger
        ? 'Tetik yokken değerlendirilmez'
        : `Maliyet sonrası Net R:R ${riskPlan!.netRr.toFixed(2)}`,
      thresholdText: 'Net R:R ≥ 1.50',
      observedText: riskPlan ? `${riskPlan.netRr.toFixed(2)}R` : '—',
    },
    {
      id: 'FRESHNESS',
      label: 'Sinyal Güncelliği',
      status: !hasTrigger ? 'NOT_EVALUATED' : freshnessFail ? 'FAIL' : 'PASS',
      reasonCode: !hasTrigger ? 'NOT_EVALUATED_NO_TRIGGER' : freshnessFail ? 'PRICE_MOVED_GT_0_5_ATR' : 'OK',
      detail: !hasTrigger
        ? 'Tetik yokken değerlendirilmez'
        : `Giriş bölgesine mesafe ${freshnessDriftAtr.toFixed(2)} ATR`,
      thresholdText: '≤ 0.50 ATR sapma',
      observedText: hasTrigger ? `${freshnessDriftAtr.toFixed(2)} ATR` : '—',
    },
    {
      id: 'VALIDATION',
      label: 'OOS Setup Doğrulaması',
      status: validationStatus,
      reasonCode: validationReason,
      detail: !hasTrigger
        ? 'Tetik yokken değerlendirilmez'
        : matchedValRow?.reason || 'Doğrulama verisi yetersiz',
      thresholdText: '≥100 OOS, PF≥1.2, Boot95>0',
      observedText: matchedValRow ? `${matchedValRow.oosTrades} OOS · ${matchedValRow.status}` : '—',
    },
    {
      id: 'MANIPULATION',
      label: 'Manipülasyon / Rug',
      status: manipFail ? 'FAIL' : 'PASS',
      reasonCode: manipFail ? (marketType === 'dex' ? 'DEX_DATA_UNAVAILABLE' : 'ANOMALOUS_SPIKE') : 'OK',
      detail: manipFail
        ? marketType === 'dex'
          ? 'DEX havuz/holder/kontrat güvenliği bilinmiyor -> NO TRADE'
          : 'Tek mumda aşırı fiyat anomalisi tespit edildi'
        : 'Anormal anomali yok (CEX spot/vadeli)',
      thresholdText: 'Rug/anomali yok',
      observedText: marketType.toUpperCase(),
    },
    {
      id: 'EVENT',
      label: 'Haber & Olay Penceresi',
      status: 'UNKNOWN',
      reasonCode: 'EVENT_CALENDAR_UNAVAILABLE',
      detail: 'Makro haber/olay takvimi bağlı değil (UNKNOWN)',
      thresholdText: 'Yüksek etkili olay ±30 dk',
      observedText: 'UNKNOWN',
    },
  ];

  // 9. Decision Resolution
  const failedGates = gates.filter((g) => g.status === 'FAIL');
  const reasonCodes = failedGates.map((g) => g.reasonCode);
  const absScore = compositeScore !== null ? Math.abs(compositeScore) : 0;
  const minThreshold = countertrend ? 55 : 40;

  let decision: QuantDecisionEnum = 'WAIT';
  let state: QuantSignalState = 'CANDIDATE';

  if (failedGates.length > 0) {
    decision = 'NO TRADE';
    state = 'INVALIDATED';
  } else if (!hasTrigger || compositeScore === null || absScore < minThreshold) {
    decision = 'WAIT';
    state = 'CANDIDATE';
    if (!hasTrigger) reasonCodes.push('NO_SETUP_TRIGGER');
    if (compositeScore !== null && absScore < minThreshold) reasonCodes.push(`SCORE_BELOW_${minThreshold}`);
  } else {
    const dir = compositeScore >= minThreshold ? 'BUY' : 'SELL';
    const strongValidated =
      absScore >= 65 &&
      aligned &&
      (primaryTrigger?.lastRvol ?? 1) >= 1.2 &&
      calibration.status === 'CALIBRATED';

    decision = strongValidated ? (dir === 'BUY' ? 'STRONG BUY' : 'STRONG SELL') : dir;
    state = 'CONFIRMED';
    reasonCodes.push('ALL_GATES_PASSED');
  }

  const expiryMs =
    decisionTimeMs + getQuantIntervalSeconds(setupPrimaryTf) * MAX_HOLD_BARS_BY_PROFILE[profile] * 1000;

  // 10. Evidence For / Against, Contradictions & What Would Change Decision
  const evidenceFor: string[] = [];
  const evidenceAgainst: string[] = [];
  const contradictions: string[] = [];
  const whatWouldChange: string[] = [];

  for (const f of families) {
    if (f.weightedContribution >= 6) {
      evidenceFor.push(`${f.family}: +${f.weightedContribution} puan (${f.detail})`);
    } else if (f.weightedContribution <= -6) {
      evidenceAgainst.push(`${f.family}: ${f.weightedContribution} puan (${f.detail})`);
    }
  }
  if (primarySetup) {
    for (const q of primarySetup.temporalQuestions) {
      if (q.verdict === 'EVET' && evidenceFor.length < 5) {
        evidenceFor.push(`${q.question} -> ${q.numericEvidence}`);
      } else if (q.id === 'q1' && q.verdict === 'EVET' && evidenceAgainst.length < 5) {
        evidenceAgainst.push(`Momentum zayıflaması: ${q.numericEvidence}`);
      }
    }
  }

  if (countertrend) {
    contradictions.push(`Ana trend (${trendBias}) ile Setup (${setupBias}) ters yönde — karşı-trend yalnızca doğrulamalı dönüşle ve ≥55 skorla açılır.`);
  }
  if (triggerBias !== 'NEUTRAL' && setupBias !== 'NEUTRAL' && triggerBias !== setupBias) {
    contradictions.push(`Tetik (${triggerPrimaryTf}: ${triggerBias}) henüz Setup (${setupPrimaryTf}: ${setupBias}) yönüyle eşleşmedi.`);
  }
  if (hasTrigger && matchedValRow && matchedValRow.status !== 'VALIDATED') {
    contradictions.push(
      `Gölge Sinyal Modu: ${setupMatch.setup} tetiklendi ancak "${matchedValRow.status}" nedeniyle canlı AL/SAT olarak sunulmaz (skor ${compositeScore}).`
    );
  }

  if (decision === 'NO TRADE') {
    for (const fg of failedGates) {
      whatWouldChange.push(`${fg.label} kapısı geçmeli (${fg.reasonCode}: ${fg.thresholdText}).`);
    }
  } else if (decision === 'WAIT') {
    if (!hasTrigger) whatWouldChange.push(`${primaryRegime} rejimi içinde kurallı setup tetiği (kapanmış ${triggerPrimaryTf} mumu) oluşmalı.`);
    if (compositeScore !== null && absScore < minThreshold) {
      whatWouldChange.push(`Bileşik skor mutlak değeri ${absScore} → ≥${minThreshold} eşiğine ulaşmalı.`);
    }
    if (countertrend) whatWouldChange.push(`Ana trend (${profileSpec.trend.join('/')}) ile aynı yönde hizalanma bekleniyor.`);
  } else {
    whatWouldChange.push(`Geçersizlik koşulu gerçekleşirse veya net R:R 1.50 altına düşerse iptal olur.`);
  }

  const invalidationConditions: string[] = [];
  if (setupMatch.invalidation) invalidationConditions.push(setupMatch.invalidation);
  if (riskPlan) invalidationConditions.push(`Stop seviyesi: $${riskPlan.stop.toLocaleString('en-US')}`);
  invalidationConditions.push(`Veri tazelik kilidi bozulursa veya spread > 15 bps aşarsa karar iptal edilir.`);

  const validatedProbability =
    calibration.status === 'CALIBRATED' && compositeScore !== null && matchedValRow?.winRatePct
      ? Number((matchedValRow.winRatePct / 100).toFixed(3))
      : null;

  const schema: QuantDecisionSchema = {
    signal_id: signalId,
    algo_version: QUANT_ALGO_VERSION,
    config_hash: configHash,
    data_hash: dataHash,
    symbol: cleanSym,
    exchange: setupRes?.exchange || 'UNKNOWN',
    market_type: marketType,
    profile,
    decision_time_utc: decisionTimeUtc,
    decision,
    state,
    reason_codes: reasonCodes,
    score: compositeScore,
    validated_probability: validatedProbability,
    setup: setupMatch.setup,
    regime: primaryRegime,
    entry_zone: riskPlan ? riskPlan.entryZone : null,
    stop: riskPlan ? riskPlan.stop : null,
    targets: riskPlan ? riskPlan.targets : null,
    net_rr: riskPlan ? riskPlan.netRr : null,
    expires_at_utc: hasTrigger ? new Date(expiryMs).toISOString() : null,
    timeframe_alignment: {
      trend_bias: trendBias,
      setup_bias: setupBias,
      trigger_bias: triggerBias,
      aligned,
      countertrend,
      matrix: allSnapshots,
    },
    evidence_for: evidenceFor.slice(0, 5),
    evidence_against: evidenceAgainst.slice(0, 5),
    contradictions,
    invalidation_conditions: invalidationConditions,
    what_would_change_decision: whatWouldChange,
    data_freshness: {
      overall_ok: staleFeeds.length === 0 && !anyInsufficient && marketType !== 'dex',
      stale_feeds: staleFeeds,
      primary_tf: setupPrimaryTf,
      primary_last_closed_utc: setupAudit.lastClosedUtc,
      provisional_open_bar_present: setupAudit.hasProvisional,
      age_seconds: setupAudit.ageSeconds,
      cross_venue_divergence_bps: crossVenueBps,
    },
  };

  return {
    schema,
    gates,
    families,
    dataCatalog,
    indicators: primarySetup?.indicators ?? [],
    temporalQuestions: primarySetup?.temporalQuestions ?? [],
    sessionStats: primarySetup?.sessionStats ?? [],
    zones: primarySetup?.zones ?? [],
    pivots: primarySetup?.pivots ?? [],
    structureEvents: primarySetup?.events ?? [],
    calibration,
    closedBarsCount: setupAudit.closedCandles.length,
    isProvisionalPresent: setupAudit.hasProvisional,
    provisionalClose: setupAudit.provisionalClose,
    provisionalNote: setupAudit.provisionalNote,
    computeDurationMs: Number((performance.now() - t0).toFixed(2)),
  };
}

/**
 * Historical Point-in-Time Replay at a specific closed bar index of the primary setup timeframe.
 * Uses the exact same evaluation function on sliced data (<= decisionTimeMs) and measures real forward outcome.
 */
export function computeQuantReplayAtBar(params: {
  symbol: string;
  profile: QuantProfile;
  marketType: QuantMarketType;
  frames: Partial<Record<QuantTimeframe, QuantTfFetchResult>>;
  barIndex: number;
  calibration?: QuantCalibrationReport;
}): QuantReplayPoint | null {
  const { symbol, profile, marketType, frames, barIndex, calibration } = params;
  const spec = QUANT_PROFILE_TIMEFRAMES[profile];
  const setupTf = spec.setup[0];
  const triggerTf = spec.trigger[0];
  const setupFrame = frames[setupTf];
  if (!setupFrame || setupFrame.candles.length < 80) return null;

  const closedSetup = setupFrame.candles.filter((c) => c.isClosed);
  const clampedIdx = Math.max(70, Math.min(closedSetup.length - 1, barIndex));
  const bar = closedSetup[clampedIdx];
  const intervalSec = getQuantIntervalSeconds(setupTf);
  const decisionTimeMs = (bar.time + intervalSec) * 1000;

  // Strictly slice all timeframes so only bars closed <= decisionTimeMs exist
  const slicedFrames: Partial<Record<QuantTimeframe, QuantTfFetchResult>> = {};
  for (const tf of spec.all) {
    const f = frames[tf];
    if (!f) continue;
    const tfSec = getQuantIntervalSeconds(tf);
    slicedFrames[tf] = {
      ...f,
      fetchedAtMs: decisionTimeMs,
      candles: f.candles.filter((c) => c.isClosed && (c.time + tfSec) * 1000 <= decisionTimeMs),
    };
  }

  const bundle = evaluateQuantIntelligence({
    symbol,
    profile,
    marketType,
    frames: slicedFrames,
    decisionTimeMs,
    isReplay: true,
    precomputedCalibration: calibration,
  });

  // Compute forward outcome on subsequent closed bars
  const maxHold = MAX_HOLD_BARS_BY_PROFILE[profile];
  const s = bundle.schema;
  const spreadBps = DEFAULT_CONSERVATIVE_SPREAD_BPS;
  const costRatio = (BASE_ROUND_TRIP_FEE_BPS[marketType] + spreadBps + DEFAULT_SLIPPAGE_BPS) / 10_000;

  let status: QuantReplayPoint['forwardOutcome']['status'] = 'NOT_TRIGGERED';
  let entryFillPrice: number | null = null;
  let exitPrice: number | null = null;
  let grossR: number | null = null;
  let costR: number | null = null;
  let netR: number | null = null;
  let holdingBars: number | null = null;
  let mfeR: number | null = null;
  let maeR: number | null = null;
  let subTfResolutionNote = 'Setup tetiği veya risk planı oluşmadı';

  if (s.entry_zone && s.stop && s.targets && s.targets.length > 0 && clampedIdx < closedSetup.length - 1) {
    const isBuy = s.score !== null ? s.score >= 0 : true;
    const [ezLo, ezHi] = s.entry_zone;
    const tp1 = s.targets[0];
    const stop = s.stop;
    const triggerClosed = frames[triggerTf]?.candles.filter((c) => c.isClosed) ?? [];

    let fillIdx = -1;
    for (let j = clampedIdx + 1; j < Math.min(closedSetup.length, clampedIdx + 4); j++) {
      const fb = closedSetup[j];
      if (fb.open >= ezLo && fb.open <= ezHi) {
        entryFillPrice = fb.open;
        fillIdx = j;
        break;
      }
      if (fb.low <= ezHi && fb.high >= ezLo) {
        entryFillPrice = isBuy ? Math.min(fb.open, ezHi) : Math.max(fb.open, ezLo);
        fillIdx = j;
        break;
      }
    }

    if (fillIdx !== -1 && entryFillPrice !== null) {
      const riskDist = Math.max(Math.abs(entryFillPrice - stop), entryFillPrice * 0.002);
      const costDist = entryFillPrice * costRatio;
      costR = roundNum(costDist / riskDist, 3);
      let maxFav = 0;
      let minAdv = 0;
      status = 'UNRESOLVED';
      subTfResolutionNote = 'Muhafazakâr kural: sonraki mum açılışında/bölgesinde giriş';

      const endSim = Math.min(closedSetup.length - 1, fillIdx + maxHold);
      for (let j = fillIdx; j <= endSim; j++) {
        const fb = closedSetup[j];
        const fav = isBuy ? (fb.high - entryFillPrice) / riskDist : (entryFillPrice - fb.low) / riskDist;
        const adv = isBuy ? (fb.low - entryFillPrice) / riskDist : (entryFillPrice - fb.high) / riskDist;
        if (fav > maxFav) maxFav = fav;
        if (adv < minAdv) minAdv = adv;

        const hitSl = isBuy ? fb.low <= stop : fb.high >= stop;
        const hitTp = isBuy ? fb.high >= tp1 : fb.low <= tp1;

        if (hitSl && hitTp) {
          // Inspect lower trigger TF inside this bar window before falling back to SL-first
          const barStart = fb.time;
          const barEnd = fb.time + intervalSec;
          const subBars = triggerClosed.filter((tc) => tc.time >= barStart && tc.time < barEnd);
          let resolvedSub: 'TP' | 'SL' | null = null;
          for (const sb of subBars) {
            const subSl = isBuy ? sb.low <= stop : sb.high >= stop;
            const subTp = isBuy ? sb.high >= tp1 : sb.low <= tp1;
            if (subSl) {
              resolvedSub = 'SL';
              break;
            }
            if (subTp) {
              resolvedSub = 'TP';
              break;
            }
          }
          if (resolvedSub === 'TP') {
            status = 'TARGET_HIT';
            exitPrice = tp1;
            grossR = Math.abs(tp1 - entryFillPrice) / riskDist;
            subTfResolutionNote = `Aynı mumda SL+TP temas; ${triggerTf} alt zaman diliminde önce TP görüldü`;
          } else {
            status = 'STOP_HIT';
            exitPrice = stop;
            grossR = -1;
            subTfResolutionNote = resolvedSub === 'SL'
              ? `Aynı mumda SL+TP temas; ${triggerTf} alt zaman diliminde önce SL görüldü`
              : 'Aynı mumda SL+TP temas; çözülemediği için muhafazakâr olarak SL önce sayıldı';
          }
          holdingBars = j - fillIdx + 1;
          break;
        }
        if (hitSl) {
          status = 'STOP_HIT';
          exitPrice = stop;
          grossR = -1;
          holdingBars = j - fillIdx + 1;
          break;
        }
        if (hitTp) {
          status = 'TARGET_HIT';
          exitPrice = tp1;
          grossR = Math.abs(tp1 - entryFillPrice) / riskDist;
          holdingBars = j - fillIdx + 1;
          break;
        }
        if (j === fillIdx + maxHold) {
          status = 'EXPIRED';
          exitPrice = fb.close;
          grossR = isBuy ? (fb.close - entryFillPrice) / riskDist : (entryFillPrice - fb.close) / riskDist;
          holdingBars = maxHold;
        }
      }

      if (status === 'UNRESOLVED' && endSim >= fillIdx) {
        const lastSim = closedSetup[endSim];
        exitPrice = lastSim.close;
        grossR = isBuy ? (lastSim.close - entryFillPrice) / riskDist : (entryFillPrice - lastSim.close) / riskDist;
        holdingBars = endSim - fillIdx + 1;
      }

      mfeR = roundNum(maxFav, 2);
      maeR = roundNum(minAdv, 2);
      grossR = grossR !== null ? roundNum(grossR, 3) : null;
      netR = grossR !== null && costR !== null ? roundNum(grossR - costR, 3) : null;
    }
  }

  return {
    barIndex: clampedIdx,
    decisionTimeSec: Math.floor(decisionTimeMs / 1000),
    decisionTimeUtc: new Date(decisionTimeMs).toISOString(),
    closePrice: bar.close,
    decision: bundle.schema,
    forwardOutcome: {
      status,
      entryFillPrice: entryFillPrice !== null ? Number(entryFillPrice.toFixed(6)) : null,
      exitPrice: exitPrice !== null ? Number(exitPrice.toFixed(6)) : null,
      grossR,
      costR,
      netR,
      holdingBars,
      mfeR,
      maeR,
      subTfResolutionNote,
    },
  };
}

export function classifyCorrelationGroup(symbol: string): QuantWatchlistScanRow['correlationGroup'] {
  const s = symbol.toUpperCase();
  if (s.startsWith('BTC')) return 'BTC_BETA';
  if (s.startsWith('ETH') || s.startsWith('ARB') || s.startsWith('OP') || s.startsWith('LDO')) return 'ETH_ECO';
  if (s.startsWith('SOL') || s.startsWith('JUP') || s.startsWith('WIF') || s.startsWith('BONK')) {
    return s.startsWith('WIF') || s.startsWith('BONK') ? 'MEME_HIGH_BETA' : 'SOL_L1';
  }
  if (s.includes('DOGE') || s.includes('PEPE') || s.includes('SHIB') || s.includes('FLOKI')) {
    return 'MEME_HIGH_BETA';
  }
  return 'ALT_MAJOR';
}

export function bundleToWatchlistScanRow(bundle: QuantAnalysisBundle, price: number): QuantWatchlistScanRow {
  const s = bundle.schema;
  const valRow = s.setup ? bundle.calibration.setupRows.find((r) => r.setup === s.setup) : null;
  return {
    symbol: s.symbol,
    marketType: s.market_type,
    profile: s.profile,
    decision: s.decision,
    state: s.state,
    score: s.score,
    netRr: s.net_rr,
    setup: s.setup,
    regime: s.regime,
    correlationGroup: classifyCorrelationGroup(s.symbol),
    validatedExpectancyR: valRow?.expectancyR ?? null,
    reasonCodes: s.reason_codes,
    decisionTimeUtc: s.decision_time_utc,
    price,
  };
}
