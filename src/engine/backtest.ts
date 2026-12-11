import {
  AppSettings,
  BacktestResult,
  BacktestTrade,
  CalibrationRoundRecord,
  Candle,
  GlobalCalibrationSummary,
  IndicatorParams,
  LayerWeights,
  ProbabilityCalibrationModel,
  Timeframe,
  TokenCalibrationSummary,
  TrackedSignalRecord,
} from '../types/nexus';
import {
  CALIBRATED_TRADE_PROFILE,
  CalibratedConfluenceOutput,
  computeCalibratedConfluence,
} from './calibratedCore';
import { NEXUS_CONFIG } from '../config/nexusConfig';
import { CalibrationSample, fitProbabilityCalibration } from './adaptiveV3/probabilityModel';

const ROUND_TRIP_COST_PCT = 0.1; // 0.04% * 2 fees + 0.02% slippage

function wilsonLowerBoundPct(wins: number, n: number, z = 1.96): number {
  if (n <= 0) return 0;
  const p = wins / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = p + z2 / (2 * n);
  const half = z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n);
  return Math.max(0, ((center - half) / denom) * 100);
}

function evaluateVerificationGates(params: {
  totalTrades: number;
  wins: number;
  winRate: number;
  expectancyR: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  inSampleWinRate: number;
  outOfSampleWinRate: number;
}): {
  verificationStatus: 'DOĞRULANDI' | 'KÂRLI_DOĞRULANMADI' | 'DOĞRULANMADI';
  failingCriteria: string[];
  isInsufficientSample: boolean;
} {
  const g = NEXUS_CONFIG.nq4.acceptanceGates;
  const failingCriteria: string[] = [];
  const isInsufficientSample = params.totalTrades < g.minSampleBadgeTrades;
  const wilsonLower = wilsonLowerBoundPct(params.wins, params.totalTrades);

  if (isInsufficientSample) {
    failingCriteria.push(`Yetersiz örneklem (${params.totalTrades} < ${g.minSampleBadgeTrades} işlem)`);
  } else if (params.totalTrades < g.minTrades) {
    failingCriteria.push(`İşlem sayısı (${params.totalTrades} < ${g.minTrades})`);
  }
  if (params.winRate < g.minWinRatePct) {
    failingCriteria.push(`Kazanma oranı (%${params.winRate.toFixed(1)} < %${g.minWinRatePct})`);
  }
  if (wilsonLower < g.minWilsonLowerPct) {
    failingCriteria.push(`Wilson %95 alt sınır (%${wilsonLower.toFixed(1)} < %${g.minWilsonLowerPct})`);
  }
  if (params.expectancyR < g.minExpectancyR) {
    failingCriteria.push(`Net Expectancy (${params.expectancyR.toFixed(2)}R < +${g.minExpectancyR.toFixed(2)}R)`);
  }
  if (params.profitFactor !== null && params.profitFactor < g.minProfitFactor) {
    failingCriteria.push(`Profit Factor (${params.profitFactor.toFixed(2)} < ${g.minProfitFactor.toFixed(2)})`);
  } else if (params.profitFactor === null && params.wins === 0) {
    failingCriteria.push('Kârlı işlem yok');
  }
  if (params.maxDrawdownPct > g.maxDrawdownPct) {
    failingCriteria.push(`Max DD (%${params.maxDrawdownPct.toFixed(1)} > %${g.maxDrawdownPct})`);
  }
  if (Math.abs(params.inSampleWinRate - params.outOfSampleWinRate) > g.maxIsOosGapPct) {
    failingCriteria.push(
      `IS/OOS farkı (${Math.abs(params.inSampleWinRate - params.outOfSampleWinRate).toFixed(1)} > ${g.maxIsOosGapPct} puan)`
    );
  }

  let verificationStatus: 'DOĞRULANDI' | 'KÂRLI_DOĞRULANMADI' | 'DOĞRULANMADI' = 'DOĞRULANMADI';
  if (failingCriteria.length === 0) {
    verificationStatus = 'DOĞRULANDI';
  } else if (
    !isInsufficientSample &&
    params.expectancyR > 0 &&
    (params.profitFactor === null || params.profitFactor >= 1.15)
  ) {
    verificationStatus = 'KÂRLI_DOĞRULANMADI';
  }

  return { verificationStatus, failingCriteria, isInsufficientSample };
}

interface InternalSimulationStats {
  result: BacktestResult;
  allTrades: BacktestTrade[];
  grossWinR: number;
  grossLossAbsR: number;
  inWins: number;
  inCount: number;
  outWins: number;
  outCount: number;
  /** Sum of net R over in-sample trades (exit before the purge window) — the ONLY data a parameter search may select on. */
  inSumR: number;
  /** Sum of net R over out-of-sample trades (entry after the split). */
  outSumR: number;
}

function simulateTradesInternal(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  confluence: CalibratedConfluenceOutput,
  params: IndicatorParams
): InternalSimulationStats {
  const n = candles.length;
  const { arr } = confluence.series;
  const { signals } = confluence;

  const trades: BacktestTrade[] = [];
  const splitIdx = Math.floor(n * NEXUS_CONFIG.calibration.inSampleFraction);
  const purgeBars = NEXUS_CONFIG.calibration.purgeBars;
  const embargoBars = NEXUS_CONFIG.calibration.embargoBars;

  const slMult = Math.max(1.5, Math.min(2.6, params.atrMultiplier));
  const { tp1R, tp2R, tp1CloseFrac, trailArmR, trailLockR, maxHoldBars } = CALIBRATED_TRADE_PROFILE;

  let i = 55;
  while (i < n - 8) {
    const sig = signals[i];
    if (!sig || !candles[i].isClosed) {
      i++;
      continue;
    }

    if (i + 1 >= n) break;
    const dir = sig.direction;
    const entry = arr.open[i + 1] > 0 ? arr.open[i + 1] : arr.close[i];
    const atrVal = Math.max(sig.dynamicAtr, entry * 0.0025);
    const slDist = atrVal * slMult;
    const tp1Dist = slDist * tp1R;
    const tp2Dist = slDist * tp2R;
    const trailArmDist = slDist * trailArmR;
    const trailLockDist = slDist * trailLockR;

    const initialSl = dir === 'AL' ? entry - slDist : entry + slDist;
    const tp1 = dir === 'AL' ? entry + tp1Dist : entry - tp1Dist;
    const tp2 = dir === 'AL' ? entry + tp2Dist : entry - tp2Dist;
    const beSl = dir === 'AL' ? entry * 1.0012 : entry * 0.9988;
    const trailSl = dir === 'AL' ? entry + trailLockDist : entry - trailLockDist;

    let tp1Hit = false;
    let trailArmed = false;
    let outcome: BacktestTrade['outcome'] = 'TIMEOUT';
    const maxHorizon = Math.min(n - 2, i + maxHoldBars);
    let exitIdx = maxHorizon;
    let weightedExitPrice = arr.close[maxHorizon];

    for (let j = i + 1; j <= maxHorizon; j++) {
      const activeSl = trailArmed ? trailSl : tp1Hit ? beSl : initialSl;

      if (dir === 'AL') {
        // Conservative check: stop checked before target on the same candle
        if (arr.low[j] <= activeSl) {
          exitIdx = j;
          // A bar that opens through the stop fills at its open, not at the stop price
          const slFill = j > i + 1 && arr.open[j] < activeSl ? arr.open[j] : activeSl;
          if (tp1Hit) {
            outcome = 'TP1';
            weightedExitPrice = tp1 * tp1CloseFrac + slFill * (1 - tp1CloseFrac);
          } else {
            outcome = 'SL';
            weightedExitPrice = slFill;
          }
          break;
        }
        if (!tp1Hit && arr.high[j] >= tp1) {
          tp1Hit = true;
          if (arr.high[j] >= entry + trailArmDist) trailArmed = true;
          if (arr.high[j] >= tp2) {
            outcome = 'TP1';
            exitIdx = j;
            weightedExitPrice = tp1 * tp1CloseFrac + tp2 * (1 - tp1CloseFrac);
            break;
          }
        } else if (tp1Hit && arr.high[j] >= tp2) {
          outcome = 'TP1';
          exitIdx = j;
          weightedExitPrice = tp1 * tp1CloseFrac + tp2 * (1 - tp1CloseFrac);
          break;
        } else if (tp1Hit && !trailArmed && arr.high[j] >= entry + trailArmDist) {
          trailArmed = true;
        }
      } else {
        if (arr.high[j] >= activeSl) {
          exitIdx = j;
          const slFill = j > i + 1 && arr.open[j] > activeSl ? arr.open[j] : activeSl;
          if (tp1Hit) {
            outcome = 'TP1';
            weightedExitPrice = tp1 * tp1CloseFrac + slFill * (1 - tp1CloseFrac);
          } else {
            outcome = 'SL';
            weightedExitPrice = slFill;
          }
          break;
        }
        if (!tp1Hit && arr.low[j] <= tp1) {
          tp1Hit = true;
          if (arr.low[j] <= entry - trailArmDist) trailArmed = true;
          if (arr.low[j] <= tp2) {
            outcome = 'TP1';
            exitIdx = j;
            weightedExitPrice = tp1 * tp1CloseFrac + tp2 * (1 - tp1CloseFrac);
            break;
          }
        } else if (tp1Hit && arr.low[j] <= tp2) {
          outcome = 'TP1';
          exitIdx = j;
          weightedExitPrice = tp1 * tp1CloseFrac + tp2 * (1 - tp1CloseFrac);
          break;
        } else if (tp1Hit && !trailArmed && arr.low[j] <= entry - trailArmDist) {
          trailArmed = true;
        }
      }

      if (j === maxHorizon) {
        weightedExitPrice = tp1Hit
          ? tp1 * tp1CloseFrac + arr.close[j] * (1 - tp1CloseFrac)
          : arr.close[j];
        if (tp1Hit) outcome = 'TP1';
      }
    }

    const rawRetPct =
      dir === 'AL'
        ? ((weightedExitPrice - entry) / entry) * 100
        : ((entry - weightedExitPrice) / entry) * 100;
    const netRetPct = rawRetPct - ROUND_TRIP_COST_PCT;
    const slPct = (slDist / entry) * 100;
    const rMultiple = slPct > 0 ? netRetPct / slPct : 0;

    trades.push({
      entryTime: arr.time[i],
      exitTime: arr.time[exitIdx],
      direction: dir,
      entryPrice: entry,
      exitPrice: weightedExitPrice,
      stopLoss: initialSl,
      tp1,
      outcome,
      pnlPct: Number(netRetPct.toFixed(2)),
      rMultiple: Number(rMultiple.toFixed(2)),
      confidence: sig.confidence,
    });

    i = exitIdx + 2; // cooldown after exit
  }

  let equity = 100;
  let peak = 100;
  let maxDd = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let wins = 0;
  let losses = 0;
  let sumR = 0;
  const rets: number[] = [];
  const equityCurve: { time: number; equity: number }[] = [{ time: arr.time[0], equity: 100 }];

  for (const t of trades) {
    const riskAllocatedPct = 1.5 * t.rMultiple;
    equity = equity * (1 + riskAllocatedPct / 100);
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    equityCurve.push({ time: t.exitTime, equity: Number(equity.toFixed(2)) });

    sumR += t.rMultiple;
    rets.push(riskAllocatedPct);
    if (t.rMultiple > 0) {
      wins++;
      grossWin += t.rMultiple;
    } else {
      losses++;
      grossLoss += Math.abs(t.rMultiple);
    }
  }

  const totalTrades = trades.length;
  const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : null;
  const expectancyR = totalTrades > 0 ? sumR / totalTrades : 0;

  const meanRet = rets.length > 0 ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  const stdRet =
    rets.length > 1
      ? Math.sqrt(rets.reduce((a, b) => a + (b - meanRet) * (b - meanRet), 0) / (rets.length - 1))
      : 0;
  const sharpeRatio = stdRet > 1e-6 ? (meanRet / stdRet) * Math.sqrt(Math.min(252, totalTrades)) : 0;

  const purgeStartTime = arr.time[Math.max(0, splitIdx - purgeBars)] || 0;
  const splitTime = arr.time[splitIdx] || 0;
  const inTrades = trades.filter((t) => t.exitTime <= purgeStartTime);
  const outTrades = trades.filter((t) => t.entryTime > splitTime);
  const inWins = inTrades.filter((t) => t.rMultiple > 0).length;
  const outWins = outTrades.filter((t) => t.rMultiple > 0).length;
  const inSumR = inTrades.reduce((acc, t) => acc + t.rMultiple, 0);
  const outSumR = outTrades.reduce((acc, t) => acc + t.rMultiple, 0);
  const inSampleWinRate = inTrades.length > 0 ? (inWins / inTrades.length) * 100 : 0;
  const outOfSampleWinRate = outTrades.length > 0 ? (outWins / outTrades.length) * 100 : 0;

  const samples: CalibrationSample[] = trades.map((t) => ({
    strengthScore: t.confidence,
    won: t.rMultiple > 0,
  }));
  const calibrationModel = fitProbabilityCalibration(samples, timeframe);

  const roundedWinRate = Number(winRate.toFixed(1));
  const roundedExpR = Number(expectancyR.toFixed(2));
  const roundedMaxDd = Number(maxDd.toFixed(2));
  const roundedIsWr = Number(inSampleWinRate.toFixed(1));
  const roundedOosWr = Number(outOfSampleWinRate.toFixed(1));

  const gateEval = evaluateVerificationGates({
    totalTrades,
    wins,
    winRate: roundedWinRate,
    expectancyR: roundedExpR,
    profitFactor,
    maxDrawdownPct: roundedMaxDd,
    inSampleWinRate: roundedIsWr,
    outOfSampleWinRate: roundedOosWr,
  });

  const result: BacktestResult = {
    symbol,
    timeframe,
    totalTrades,
    wins,
    losses,
    winRate: roundedWinRate,
    profitFactor,
    expectancyR: roundedExpR,
    maxDrawdownPct: roundedMaxDd,
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    netReturnPct: Number((equity - 100).toFixed(2)),
    inSampleWinRate: roundedIsWr,
    inSampleTrades: inTrades.length,
    inSampleExpectancyR: inTrades.length > 0 ? Number((inSumR / inTrades.length).toFixed(3)) : 0,
    outOfSampleWinRate: roundedOosWr,
    outOfSampleTrades: outTrades.length,
    isInsufficientSample: gateEval.isInsufficientSample,
    evaluationMode: 'RESEARCH_REPLAY',
    verificationStatus: gateEval.verificationStatus,
    failingCriteria: gateEval.failingCriteria,
    purgedWalkForward: true,
    purgeBars,
    embargoBars,
    brierScore: calibrationModel.brierScore,
    baselineBrier: calibrationModel.baselineBrier,
    calibrationModel,
    equityCurve,
    trades: trades.slice(-40).reverse(),
  };

  return {
    result,
    allTrades: trades,
    grossWinR: grossWin,
    grossLossAbsR: grossLoss,
    inWins,
    inCount: inTrades.length,
    outWins,
    outCount: outTrades.length,
    inSumR,
    outSumR,
  };
}

function simulateTradesFromConfluence(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  confluence: CalibratedConfluenceOutput,
  params: IndicatorParams
): BacktestResult {
  return simulateTradesInternal(symbol, timeframe, candles, confluence, params).result;
}

/**
 * Parameter-search objective. It sees ONLY in-sample trades (those that closed before the purge
 * window), uses net expectancy in R after costs (not win rate), and shrinks it toward 0 for small
 * samples. Out-of-sample results are never used to pick a candidate, so the reported OOS numbers of
 * the winner stay an honest test. Fewer than `minTrades` in-sample trades = not selectable.
 */
export const MIN_IS_TRADES_FOR_SELECTION = 10;
export function inSampleSelectionScore(inSumR: number, inCount: number, minTrades = MIN_IS_TRADES_FOR_SELECTION): number {
  if (inCount < minTrades) return Number.NEGATIVE_INFINITY;
  const meanR = inSumR / inCount;
  return meanR * (inCount / (inCount + 20));
}

export function runWalkForwardBacktest(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  weights: LayerWeights,
  params: IndicatorParams,
  confidenceThreshold: number,
  macroBiasNorm = 0
): BacktestResult {
  const n = candles.length;
  if (n < 120) {
    return {
      symbol,
      timeframe,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      profitFactor: null,
      expectancyR: 0,
      maxDrawdownPct: 0,
      sharpeRatio: 0,
      netReturnPct: 0,
      inSampleWinRate: 0,
      inSampleTrades: 0,
      outOfSampleWinRate: 0,
      outOfSampleTrades: 0,
      isInsufficientSample: true,
      evaluationMode: 'RESEARCH_REPLAY',
      verificationStatus: 'DOĞRULANMADI',
      failingCriteria: ['Yetersiz mum verisi (< 120 mum)'],
      equityCurve: [],
      trades: [],
    };
  }

  const confluence = computeCalibratedConfluence(
    candles,
    weights,
    params,
    confidenceThreshold,
    macroBiasNorm
  );
  return simulateTradesFromConfluence(symbol, timeframe, candles, confluence, params);
}

export interface WalkForwardOptimizationOutput {
  bestWeights: LayerWeights;
  bestParams: IndicatorParams;
  bestThreshold: number;
  result: BacktestResult;
}

export function optimizeWeightsWalkForward(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  baseWeights: LayerWeights,
  baseParams: IndicatorParams,
  baseConfidenceThreshold: number,
  macroBiasNorm = 0
): WalkForwardOptimizationOutput {
  const weightCandidates: Partial<LayerWeights>[] = [
    { trendB: 28, momentumC: 30, volumeD: 22, contextF: 18, whaleG: 10, orderFlowH: 10 },
    { trendB: 32, momentumC: 30, volumeD: 22, contextF: 18, whaleG: 12, orderFlowH: 12 },
    { trendB: 26, momentumC: 36, volumeD: 24, contextF: 16, whaleG: 12, orderFlowH: 12 },
    { trendB: 30, momentumC: 28, volumeD: 26, contextF: 20, whaleG: 12, orderFlowH: 14 },
    { trendB: 24, momentumC: 34, volumeD: 26, contextF: 18, whaleG: 14, orderFlowH: 14 },
    { trendB: 34, momentumC: 28, volumeD: 22, contextF: 22, whaleG: 10, orderFlowH: 12 },
    { trendB: 28, momentumC: 32, volumeD: 25, contextF: 19, whaleG: 13, orderFlowH: 13 },
  ];

  const nwVariants: { nwBandwidth: number; nwMultiplier: number; bub3Smoothing: number }[] = [
    { nwBandwidth: 7.5, nwMultiplier: 2.2, bub3Smoothing: 3 },
    { nwBandwidth: 8.0, nwMultiplier: 2.3, bub3Smoothing: 3 },
    { nwBandwidth: 8.5, nwMultiplier: 2.5, bub3Smoothing: 3 },
    { nwBandwidth: 10.0, nwMultiplier: 2.6, bub3Smoothing: 4 },
  ];

  const atrMultipliers = [1.9, 2.0, 2.1, 2.2];
  const thresholdCandidates = [66, 68, 70, 72, 74, 76, 78];

  // Selection uses in-sample net expectancy only (see inSampleSelectionScore). Earlier versions
  // scored on win rate and on the OOS win rate itself, which leaked the test set into the choice.
  const scoreStats = (st: InternalSimulationStats): number => inSampleSelectionScore(st.inSumR, st.inCount);

  // Precompute invariant base indicators once so grid search runs in milliseconds
  const baseConfluence = computeCalibratedConfluence(
    candles,
    baseWeights,
    baseParams,
    baseConfidenceThreshold,
    macroBiasNorm
  );
  const {
    arr,
    ema21,
    ema50,
    ema200,
    st,
    ut,
    adx,
    chop,
    atr,
    dynamicAtr,
    rsi,
    crsi,
    macd,
    obv,
    obvEma,
    cmf,
    cvd,
    rvol,
    wt,
    sqz,
    tdiPro,
    earlyPulse,
    divEngineRes,
    compositeReversal,
    qqeMod,
    stcSummary,
    smartFlow,
  } = baseConfluence.series;

  let bestWeights = { ...baseWeights };
  let bestParams = { ...baseParams };
  let bestThreshold = baseConfidenceThreshold;
  const baseStats = simulateTradesInternal(symbol, timeframe, candles, baseConfluence, baseParams);
  let bestResult = baseStats.result;
  let bestScore = scoreStats(baseStats);

  const invariantPre = {
    arr,
    ema21,
    ema50,
    ema200,
    st,
    ut,
    adx,
    chop,
    atr,
    dynamicAtr,
    rsi,
    crsi,
    macd,
    obv,
    obvEma,
    cmf,
    cvd,
    rvol,
    wt,
    sqz,
    tdiPro,
    earlyPulse,
    divEngineRes,
    compositeReversal,
    qqeMod,
    stcSummary,
    smartFlow,
  };

  for (const nwVar of nwVariants) {
    for (const wCand of weightCandidates) {
      const w: LayerWeights = { ...baseWeights, ...wCand };
      const nwProbeParams: IndicatorParams = {
        ...baseParams,
        ...nwVar,
        minBarsBetweenMarkers: Math.max(5, baseParams.minBarsBetweenMarkers),
      };
      for (const th of thresholdCandidates) {
        const confOut = computeCalibratedConfluence(
          candles,
          w,
          nwProbeParams,
          th,
          macroBiasNorm,
          invariantPre
        );
        for (const atrMult of atrMultipliers) {
          const p: IndicatorParams = {
            ...nwProbeParams,
            atrMultiplier: atrMult,
          };
          const st = simulateTradesInternal(symbol, timeframe, candles, confOut, p);
          const res = st.result;
          const sc = scoreStats(st);
          if (sc > bestScore) {
            bestScore = sc;
            bestWeights = w;
            bestParams = p;
            bestThreshold = th;
            bestResult = res;
          }
        }
      }
    }
  }

  return {
    bestWeights,
    bestParams,
    bestThreshold,
    result: bestResult,
  };
}

export function optimizeGlobalAcrossTokens(
  items: { symbol: string; candles: Candle[] }[],
  timeframe: Timeframe,
  baseWeights: LayerWeights,
  baseParams: IndicatorParams,
  baseConfidenceThreshold: number,
  macroBiasNorm = 0
): GlobalCalibrationSummary {
  const validItems = items.filter((it) => it.candles.length >= 150);
  const droppedTokens = items
    .filter((it) => it.candles.length < 150)
    .map((it) => ({ symbol: it.symbol, reason: 'Yetersiz mum (<150)' }));
  const weightCandidates: Partial<LayerWeights>[] = [
    { trendB: 28, momentumC: 30, volumeD: 22, contextF: 18, whaleG: 10, orderFlowH: 10 },
    { trendB: 32, momentumC: 30, volumeD: 22, contextF: 18, whaleG: 12, orderFlowH: 12 },
    { trendB: 26, momentumC: 36, volumeD: 24, contextF: 16, whaleG: 12, orderFlowH: 12 },
    { trendB: 30, momentumC: 28, volumeD: 26, contextF: 20, whaleG: 12, orderFlowH: 14 },
    { trendB: 24, momentumC: 34, volumeD: 26, contextF: 18, whaleG: 14, orderFlowH: 14 },
    { trendB: 28, momentumC: 32, volumeD: 25, contextF: 19, whaleG: 13, orderFlowH: 13 },
  ];
  const nwVariants: { nwBandwidth: number; nwMultiplier: number; bub3Smoothing: number }[] = [
    { nwBandwidth: 7.5, nwMultiplier: 2.2, bub3Smoothing: 3 },
    { nwBandwidth: 8.0, nwMultiplier: 2.3, bub3Smoothing: 3 },
    { nwBandwidth: 8.5, nwMultiplier: 2.5, bub3Smoothing: 3 },
    { nwBandwidth: 10.0, nwMultiplier: 2.6, bub3Smoothing: 4 },
  ];
  const atrMultipliers = [1.9, 2.0, 2.1, 2.2];
  const thresholdCandidates = [68, 70, 72, 74, 76, 78];

  // Precompute invariant indicator series once per token
  const precomputed = validItems.map((it) => {
    const baseOut = computeCalibratedConfluence(
      it.candles,
      baseWeights,
      baseParams,
      baseConfidenceThreshold,
      macroBiasNorm
    );
    const s = baseOut.series;
    return {
      symbol: it.symbol,
      candles: it.candles,
      invariantPre: {
        arr: s.arr,
        ema21: s.ema21,
        ema50: s.ema50,
        ema200: s.ema200,
        st: s.st,
        ut: s.ut,
        adx: s.adx,
        chop: s.chop,
        atr: s.atr,
        dynamicAtr: s.dynamicAtr,
        rsi: s.rsi,
        crsi: s.crsi,
        macd: s.macd,
        obv: s.obv,
        obvEma: s.obvEma,
        cmf: s.cmf,
        cvd: s.cvd,
        rvol: s.rvol,
        wt: s.wt,
        sqz: s.sqz,
        tdiPro: s.tdiPro,
        earlyPulse: s.earlyPulse,
        divEngineRes: s.divEngineRes,
        compositeReversal: s.compositeReversal,
        qqeMod: s.qqeMod,
        stcSummary: s.stcSummary,
        smartFlow: s.smartFlow,
      },
    };
  });

  const evaluateCombo = (
    w: LayerWeights,
    p: IndicatorParams,
    th: number
  ): { score: number; summary: GlobalCalibrationSummary } => {
    let pooledTrades = 0;
    let pooledWins = 0;
    let oosWinsSum = 0;
    let oosTradeSum = 0;
    let isWinsSum = 0;
    let isTradeSum = 0;
    let isSumR = 0;
    let expWeightedSum = 0;
    let netReturnSum = 0;
    let maxDdMax = 0;
    let activeTokens = 0;
    let tokensAbove70 = 0;
    let winRTotal = 0;
    let lossRAbsTotal = 0;
    const tokenResults: TokenCalibrationSummary[] = [];

    // Pooled across tokens, then put in time order so the calibration holdout is the most recent period
    const pooledTimed: Array<{ t: number; s: CalibrationSample }> = [];
    for (const item of precomputed) {
      const confOut = computeCalibratedConfluence(
        item.candles,
        w,
        p,
        th,
        macroBiasNorm,
        item.invariantPre
      );
      const stats = simulateTradesInternal(item.symbol, timeframe, item.candles, confOut, p);
      const res = stats.result;
      for (const t of stats.allTrades) {
        pooledTimed.push({ t: t.entryTime, s: { strengthScore: t.confidence, won: t.rMultiple > 0 } });
      }
      pooledTrades += res.totalTrades;
      pooledWins += res.wins;
      netReturnSum += res.netReturnPct;
      if (res.maxDrawdownPct > maxDdMax) maxDdMax = res.maxDrawdownPct;

      if (res.totalTrades > 0) {
        activeTokens++;
        if (res.winRate >= 70) tokensAbove70++;
        expWeightedSum += res.expectancyR * res.totalTrades;
        oosWinsSum += stats.outWins;
        oosTradeSum += stats.outCount;
        isWinsSum += stats.inWins;
        isTradeSum += stats.inCount;
        isSumR += stats.inSumR;
        winRTotal += stats.grossWinR;
        lossRAbsTotal += stats.grossLossAbsR;
      }

      tokenResults.push({
        symbol: item.symbol,
        trades: res.totalTrades,
        wins: res.wins,
        winRate: res.winRate,
        outOfSampleWinRate: res.outOfSampleWinRate,
        outOfSampleTrades: res.outOfSampleTrades,
        profitFactor: res.profitFactor,
        expectancyR: res.expectancyR,
        netReturnPct: res.netReturnPct,
        isInsufficientSample: res.isInsufficientSample,
      });
    }

    const pooledWinRate = pooledTrades > 0 ? Number(((pooledWins / pooledTrades) * 100).toFixed(1)) : 0;
    const pooledOosWinRate =
      oosTradeSum > 0 ? Number(((oosWinsSum / oosTradeSum) * 100).toFixed(1)) : pooledWinRate;
    const pooledIsWinRate =
      isTradeSum > 0 ? Number(((isWinsSum / isTradeSum) * 100).toFixed(1)) : pooledWinRate;
    const pooledExpectancyR = pooledTrades > 0 ? Number((expWeightedSum / pooledTrades).toFixed(2)) : 0;
    const pooledProfitFactor =
      lossRAbsTotal > 0 ? Number((winRTotal / lossRAbsTotal).toFixed(2)) : null;
    const avgNetReturnPct =
      precomputed.length > 0 ? Number((netReturnSum / precomputed.length).toFixed(2)) : 0;

    // In-sample net expectancy only — no win-rate bonus and no peeking at the OOS segment.
    const score = inSampleSelectionScore(isSumR, isTradeSum, Math.max(MIN_IS_TRADES_FOR_SELECTION, precomputed.length));

    pooledTimed.sort((a, b) => a.t - b.t);
    const pooledCalibration = fitProbabilityCalibration(pooledTimed.map((x) => x.s), timeframe);
    const gateEval = evaluateVerificationGates({
      totalTrades: pooledTrades,
      wins: pooledWins,
      winRate: pooledWinRate,
      expectancyR: pooledExpectancyR,
      profitFactor: pooledProfitFactor,
      maxDrawdownPct: Number(maxDdMax.toFixed(2)),
      inSampleWinRate: pooledIsWinRate,
      outOfSampleWinRate: pooledOosWinRate,
    });

    return {
      score,
      summary: {
        updatedAt: Date.now(),
        timeframe,
        tokenCount: precomputed.length,
        requestedTokenCount: items.length,
        tokens: precomputed.map((x) => x.symbol),
        droppedTokens,
        purgedWalkForward: true,
        evaluationMode: 'RESEARCH_REPLAY',
        verificationStatus: gateEval.verificationStatus,
        failingCriteria: gateEval.failingCriteria,
        isInsufficientSample: gateEval.isInsufficientSample,
        calibrationModel: pooledCalibration,
        pooledTrades,
        pooledWins,
        pooledWinRate,
        pooledOutOfSampleWinRate: pooledOosWinRate,
        pooledOutOfSampleTrades: oosTradeSum,
        pooledProfitFactor,
        pooledExpectancyR,
        pooledNetReturnPct: avgNetReturnPct,
        weights: { ...w },
        indicatorParams: { ...p },
        confidenceThreshold: th,
        tokenResults,
      },
    };
  };

  let best = evaluateCombo(baseWeights, baseParams, baseConfidenceThreshold);

  for (const nwVar of nwVariants) {
    for (const wCand of weightCandidates) {
      const w: LayerWeights = { ...baseWeights, ...wCand };
      const nwProbeParams: IndicatorParams = {
        ...baseParams,
        ...nwVar,
        minBarsBetweenMarkers: Math.max(6, baseParams.minBarsBetweenMarkers),
      };
      for (const th of thresholdCandidates) {
        for (const atrMult of atrMultipliers) {
          const p: IndicatorParams = {
            ...nwProbeParams,
            atrMultiplier: atrMult,
          };
          const cand = evaluateCombo(w, p, th);
          if (cand.score > best.score) {
            best = cand;
          }
        }
      }
    }
  }

  return best.summary;
}

/**
 * Fits Platt Probability Calibration Model combining Walk-Forward backtest trades
 * and real forward-evaluated SignalManager ledger outcomes (weighted 2x for live feedback).
 */
export function buildCalibrationModelFromTradesAndLedger(
  trades: BacktestTrade[],
  ledger: TrackedSignalRecord[],
  timeframe: Timeframe
): ProbabilityCalibrationModel {
  // Chronological order (oldest first) is required: the fit is scored on the newest 30 % as a holdout.
  // BacktestResult.trades is stored newest-first, so it is re-sorted here.
  const timed: Array<{ t: number; s: CalibrationSample }> = trades.map((t) => ({
    t: t.entryTime,
    s: { strengthScore: t.confidence, won: t.rMultiple > 0 },
  }));

  for (const sig of ledger) {
    const verdict = sig.audit?.verdict;
    const isResolved =
      sig.status !== 'AÇIK' || verdict === 'DOĞRU' || verdict === 'HATALI';
    if (!isResolved) continue;
    const won =
      sig.status === 'TP1 VURDU' ||
      sig.status === 'TP2 VURDU' ||
      verdict === 'DOĞRU';
    // Each real signal counts once: duplicating rows would fake a larger sample and narrower CIs.
    const tSec = sig.time > 1e12 ? sig.time / 1000 : sig.time;
    timed.push({ t: tSec, s: { strengthScore: sig.confidence, won } });
  }
  timed.sort((a, b) => a.t - b.t);
  const samples = timed.map((x) => x.s);

  return fitProbabilityCalibration(samples, timeframe);
}

export interface FeedbackCalibrationOutput {
  weights: LayerWeights;
  indicatorParams: IndicatorParams;
  confidenceThreshold: number;
  backtestResult: BacktestResult;
  calibrationModel: ProbabilityCalibrationModel;
  adjustments: string[];
  summaryNote: string;
}

/**
 * Hybrid Walk-Forward + Real Historical Signal Audit Calibration:
 * Optimizes parameters on historical OHLC candles and tunes ATR stop width,
 * confidence threshold, and layer weights using DOĞRU/KISMİ DOĞRU/HATALI feedback.
 */
export function calibrateSettingsFromFeedback(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  currentSettings: Pick<AppSettings, 'weights' | 'indicatorParams' | 'confidenceThreshold'>,
  ledger: TrackedSignalRecord[],
  macroBiasNorm = 0
): FeedbackCalibrationOutput {
  let nextWeights: LayerWeights = { ...currentSettings.weights };
  let nextParams: IndicatorParams = { ...currentSettings.indicatorParams };
  let nextThreshold = currentSettings.confidenceThreshold;

  if (candles.length >= 150) {
    const wf = optimizeWeightsWalkForward(
      symbol,
      timeframe,
      candles,
      currentSettings.weights,
      currentSettings.indicatorParams,
      currentSettings.confidenceThreshold,
      macroBiasNorm
    );
    nextWeights = { ...wf.bestWeights };
    nextParams = { ...wf.bestParams };
    nextThreshold = wf.bestThreshold;
  }

  const adjustments: string[] = [];
  const decided = ledger.filter(
    (s) =>
      s.status !== 'AÇIK' ||
      s.audit?.verdict === 'DOĞRU' ||
      s.audit?.verdict === 'KISMİ DOĞRU' ||
      s.audit?.verdict === 'HATALI'
  );

  if (decided.length > 0) {
    let wins = 0;
    let partialStopOuts = 0;
    let wrongWithConflicts = 0;
    let losses = 0;

    const layerStats: Record<keyof LayerWeights, { win: number; loss: number }> = {
      trendB: { win: 0, loss: 0 },
      momentumC: { win: 0, loss: 0 },
      volumeD: { win: 0, loss: 0 },
      derivativesE: { win: 0, loss: 0 },
      contextF: { win: 0, loss: 0 },
      whaleG: { win: 0, loss: 0 },
      orderFlowH: { win: 0, loss: 0 },
      onChainI: { win: 0, loss: 0 },
    };

    for (const sig of decided) {
      const v = sig.audit?.verdict;
      const isWin = v === 'DOĞRU' || sig.status === 'TP1 VURDU' || sig.status === 'TP2 VURDU';
      const isPartial = v === 'KISMİ DOĞRU' || (sig.status === 'SL VURDU' && (sig.audit?.mfeR ?? 0) >= 0.65);
      const isLoss = !isWin && !isPartial;

      if (isWin) wins++;
      else if (isPartial) partialStopOuts++;
      else losses++;

      if (isLoss && (sig.evidenceSnapshot?.conflictingReasons?.length ?? 0) >= 2) {
        wrongWithConflicts++;
      }

      const tags = [
        ...(sig.evidenceSnapshot?.confirmingReasons || []),
        ...(sig.reasons || []).slice(0, 4),
      ]
        .join(' | ')
        .toLowerCase();

      const recordLayer = (k: keyof LayerWeights) => {
        if (isWin) layerStats[k].win++;
        else if (isLoss) layerStats[k].loss++;
      };

      if (tags.includes('trend') || tags.includes('supertrend') || tags.includes('ut bot') || tags.includes('ema')) {
        recordLayer('trendB');
      }
      if (tags.includes('momentum') || tags.includes('tdi') || tags.includes('bub3') || tags.includes('rsi') || tags.includes('stc') || tags.includes('qqe')) {
        recordLayer('momentumC');
      }
      if (tags.includes('hacim') || tags.includes('obv') || tags.includes('cvd') || tags.includes('cmf') || tags.includes('rvol')) {
        recordLayer('volumeD');
      }
      if (tags.includes('türev') || tags.includes('funding') || tags.includes('emir')) {
        recordLayer('derivativesE');
        recordLayer('orderFlowH');
      }
      if (tags.includes('htf') || tags.includes('4h') || tags.includes('1d') || tags.includes('makro')) {
        recordLayer('contextF');
      }
      if (tags.includes('balina') || tags.includes('g katman')) {
        recordLayer('whaleG');
      }
    }

    const liveAccuracy = (wins + partialStopOuts * 0.5) / decided.length;

    // 1. ATR stop width tuning when KISMİ DOĞRU (right direction, early stop-out) dominates
    if (partialStopOuts >= 2 && partialStopOuts >= losses) {
      const bumpedAtr = Number(Math.min(2.5, nextParams.atrMultiplier + 0.1).toFixed(1));
      if (bumpedAtr > nextParams.atrMultiplier) {
        nextParams.atrMultiplier = bumpedAtr;
        adjustments.push(`ATR Stop ×${bumpedAtr} (+0.1 erken stop koruması)`);
      }
    }

    // 2. Confidence threshold tuning based on live accuracy & ignored conflicts
    if (decided.length >= 3 && (liveAccuracy < 0.55 || wrongWithConflicts >= 2)) {
      const bumpedTh = Math.min(84, Math.max(nextThreshold + 2, 74));
      if (bumpedTh > nextThreshold) {
        nextThreshold = bumpedTh;
        adjustments.push(`Güven Eşiği %${bumpedTh} (hatalı/çelişkili sinyal filtresi)`);
      }
    } else if (decided.length >= 5 && liveAccuracy >= 0.76 && nextThreshold > 74) {
      nextThreshold = Math.max(72, nextThreshold - 1);
      adjustments.push(`Güven Eşiği %${nextThreshold} (yüksek canlı doğruluk uyumu)`);
    }

    // 3. Per-layer weight adaptation bounded safely
    const clampWeight = (k: keyof LayerWeights, val: number): number => {
      const maxMap: Record<keyof LayerWeights, number> = {
        trendB: 40,
        momentumC: 45,
        volumeD: 35,
        derivativesE: 30,
        contextF: 30,
        whaleG: 25,
        orderFlowH: 25,
        onChainI: 20,
      };
      return Math.max(6, Math.min(maxMap[k], Math.round(val)));
    };

    (Object.keys(layerStats) as Array<keyof LayerWeights>).forEach((k) => {
      const st = layerStats[k];
      const total = st.win + st.loss;
      if (total < 2) return;
      const wr = st.win / total;
      if (wr >= 0.7) {
        const updated = clampWeight(k, nextWeights[k] + 2);
        if (updated !== nextWeights[k]) {
          nextWeights[k] = updated;
          adjustments.push(`${k}: +2 ağırlık (%${Math.round(wr * 100)} canlı isabet)`);
        }
      } else if (wr <= 0.35) {
        const updated = clampWeight(k, nextWeights[k] - 2);
        if (updated !== nextWeights[k]) {
          nextWeights[k] = updated;
          adjustments.push(`${k}: -2 ağırlık (%${Math.round(wr * 100)} düşük isabet)`);
        }
      }
    });
  }

  const finalBacktest = runWalkForwardBacktest(
    symbol,
    timeframe,
    candles,
    nextWeights,
    nextParams,
    nextThreshold,
    macroBiasNorm
  );
  const calibrationModel = buildCalibrationModelFromTradesAndLedger(
    finalBacktest.trades,
    ledger,
    timeframe
  );
  finalBacktest.calibrationModel = calibrationModel;
  finalBacktest.brierScore = calibrationModel.brierScore;
  finalBacktest.baselineBrier = calibrationModel.baselineBrier;

  const summaryNote =
    adjustments.length > 0
      ? `Geçmiş ${decided.length} sinyal + Walk-Forward hibrit kalibrasyon uygulandı: ${adjustments.join(' · ')}`
      : `Walk-Forward + ${decided.length} canlı sinyal ile Platt olasılık modeli güncellendi (Brier ${calibrationModel.brierScore.toFixed(4)}).`;

  return {
    weights: nextWeights,
    indicatorParams: nextParams,
    confidenceThreshold: nextThreshold,
    backtestResult: finalBacktest,
    calibrationModel,
    adjustments,
    summaryNote,
  };
}

export interface MultiTfDatasetItem {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
}

export interface AuditInsightsForCalibration {
  topIndicators: Array<{ name: string; winRate: number; total: number }>;
  topFormations: Array<{ name: string; winRate: number; total: number }>;
  dominantLayerBias: {
    trendBoost: number;
    momBoost: number;
    volBoost: number;
    ctxBoost: number;
  };
}

const clampInt = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(v)));
const clampDec = (v: number, min: number, max: number, d = 1) => {
  const f = 10 ** d;
  return Math.max(min, Math.min(max, Math.round(v * f) / f));
};

export async function optimizeIterativeMultiTfAcrossTokens(options: {
  items: MultiTfDatasetItem[];
  primaryTimeframe: Timeframe;
  timeframesTested: Timeframe[];
  baseWeights: LayerWeights;
  baseParams: IndicatorParams;
  baseConfidenceThreshold: number;
  macroBiasNorm?: number;
  targetWinRate?: number;
  maxRounds?: number;
  auditInsights?: AuditInsightsForCalibration;
  shouldStop?: () => boolean;
  onRoundProgress?: (p: {
    round: number;
    maxRounds: number;
    bestWinRate: number;
    bestOosWinRate: number;
    pooledTrades: number;
    phaseLabel: string;
  }) => void;
}): Promise<GlobalCalibrationSummary> {
  const {
    items,
    primaryTimeframe,
    timeframesTested,
    baseWeights,
    baseParams,
    baseConfidenceThreshold,
    macroBiasNorm = 0,
    targetWinRate = 70,
    maxRounds = 6,
    auditInsights,
    shouldStop,
    onRoundProgress,
  } = options;

  const validItems = items.filter((it) => it.candles.length >= 150);
  const uniqueRequestedTokens = Array.from(new Set(items.map((i) => i.symbol)));
  const validSymbolSet = new Set(validItems.map((i) => i.symbol));
  const droppedTokens = uniqueRequestedTokens
    .filter((sym) => !validSymbolSet.has(sym))
    .map((sym) => ({ symbol: sym, reason: 'Yetersiz mum (<150)' }));

  // Precompute invariant indicator series once per (symbol, timeframe) pair
  const precomputed = validItems.map((it) => {
    const baseOut = computeCalibratedConfluence(
      it.candles,
      baseWeights,
      baseParams,
      baseConfidenceThreshold,
      macroBiasNorm
    );
    const s = baseOut.series;
    return {
      symbol: it.symbol,
      timeframe: it.timeframe,
      candles: it.candles,
      invariantPre: {
        arr: s.arr,
        ema21: s.ema21,
        ema50: s.ema50,
        ema200: s.ema200,
        st: s.st,
        ut: s.ut,
        adx: s.adx,
        chop: s.chop,
        atr: s.atr,
        dynamicAtr: s.dynamicAtr,
        rsi: s.rsi,
        crsi: s.crsi,
        macd: s.macd,
        obv: s.obv,
        obvEma: s.obvEma,
        cmf: s.cmf,
        cvd: s.cvd,
        rvol: s.rvol,
        wt: s.wt,
        sqz: s.sqz,
        tdiPro: s.tdiPro,
        earlyPulse: s.earlyPulse,
        divEngineRes: s.divEngineRes,
        compositeReversal: s.compositeReversal,
        qqeMod: s.qqeMod,
        stcSummary: s.stcSummary,
        smartFlow: s.smartFlow,
      },
    };
  });

  const minTradesRequired = Math.max(18, Math.min(36, Math.floor(uniqueRequestedTokens.length * 1.1)));

  type CandidateEval = {
    key: string;
    score: number;
    weights: LayerWeights;
    params: IndicatorParams;
    threshold: number;
    summary: GlobalCalibrationSummary;
  };

  const evaluateCandidate = (w: LayerWeights, p: IndicatorParams, th: number): CandidateEval => {
    const cleanW: LayerWeights = {
      trendB: clampInt(w.trendB, 14, 42),
      momentumC: clampInt(w.momentumC, 14, 42),
      volumeD: clampInt(w.volumeD, 12, 36),
      derivativesE: clampInt(w.derivativesE, 6, 28),
      contextF: clampInt(w.contextF, 10, 34),
      whaleG: clampInt(w.whaleG, 6, 24),
      orderFlowH: clampInt(w.orderFlowH, 5, 24),
      onChainI: clampInt(w.onChainI, 4, 20),
    };
    const cleanP: IndicatorParams = {
      nwBandwidth: clampDec(p.nwBandwidth, 5.0, 14.0, 1),
      nwMultiplier: clampDec(p.nwMultiplier, 1.8, 3.4, 1),
      atrMultiplier: clampDec(p.atrMultiplier, 1.5, 2.7, 1),
      bub3Smoothing: clampInt(p.bub3Smoothing, 2, 6),
      minBarsBetweenMarkers: clampInt(p.minBarsBetweenMarkers, 4, 10),
    };
    const cleanTh = clampInt(th, 66, 86);
    const key = `${cleanW.trendB}-${cleanW.momentumC}-${cleanW.volumeD}-${cleanW.contextF}-${cleanW.whaleG}-${cleanW.orderFlowH}|${cleanP.nwBandwidth}-${cleanP.nwMultiplier}-${cleanP.atrMultiplier}-${cleanP.bub3Smoothing}-${cleanP.minBarsBetweenMarkers}|${cleanTh}`;

    let pooledTrades = 0;
    let pooledWins = 0;
    let oosWinsSum = 0;
    let oosTradeSum = 0;
    let isWinsSum = 0;
    let isTradeSum = 0;
    let isSumR = 0;
    let expWeightedSum = 0;
    let netReturnSum = 0;
    let maxDdMax = 0;
    let winRTotal = 0;
    let lossRAbsTotal = 0;
    // Pooled across tokens, then put in time order so the calibration holdout is the most recent period
    const pooledTimed: Array<{ t: number; s: CalibrationSample }> = [];

    const perTokenAcc = new Map<
      string,
      {
        trades: number;
        wins: number;
        oosTrades: number;
        oosWins: number;
        expWeightSum: number;
        netRetSum: number;
        tfCount: number;
        grossWinR: number;
        grossLossAbsR: number;
      }
    >();

    for (const item of precomputed) {
      const confOut = computeCalibratedConfluence(
        item.candles,
        cleanW,
        cleanP,
        cleanTh,
        macroBiasNorm,
        item.invariantPre
      );
      const stats = simulateTradesInternal(item.symbol, item.timeframe, item.candles, confOut, cleanP);
      const res = stats.result;
      for (const t of stats.allTrades) {
        pooledTimed.push({ t: t.entryTime, s: { strengthScore: t.confidence, won: t.rMultiple > 0 } });
      }
      pooledTrades += res.totalTrades;
      pooledWins += res.wins;
      netReturnSum += res.netReturnPct;
      if (res.maxDrawdownPct > maxDdMax) maxDdMax = res.maxDrawdownPct;

      if (res.totalTrades > 0) {
        expWeightedSum += res.expectancyR * res.totalTrades;
        oosWinsSum += stats.outWins;
        oosTradeSum += stats.outCount;
        isWinsSum += stats.inWins;
        isTradeSum += stats.inCount;
        isSumR += stats.inSumR;
        winRTotal += stats.grossWinR;
        lossRAbsTotal += stats.grossLossAbsR;
      }

      const acc = perTokenAcc.get(item.symbol) || {
        trades: 0,
        wins: 0,
        oosTrades: 0,
        oosWins: 0,
        expWeightSum: 0,
        netRetSum: 0,
        tfCount: 0,
        grossWinR: 0,
        grossLossAbsR: 0,
      };
      acc.trades += res.totalTrades;
      acc.wins += res.wins;
      acc.oosTrades += stats.outCount;
      acc.oosWins += stats.outWins;
      acc.expWeightSum += res.expectancyR * res.totalTrades;
      acc.netRetSum += res.netReturnPct;
      acc.tfCount += 1;
      acc.grossWinR += stats.grossWinR;
      acc.grossLossAbsR += stats.grossLossAbsR;
      perTokenAcc.set(item.symbol, acc);
    }

    let activeTokens = 0;
    let tokensAbove70 = 0;
    const tokenResults: TokenCalibrationSummary[] = [];
    for (const [sym, acc] of perTokenAcc.entries()) {
      const wr = acc.trades > 0 ? Number(((acc.wins / acc.trades) * 100).toFixed(1)) : 0;
      const oosWr = acc.oosTrades > 0 ? Number(((acc.oosWins / acc.oosTrades) * 100).toFixed(1)) : wr;
      const pf = acc.grossLossAbsR > 0 ? Number((acc.grossWinR / acc.grossLossAbsR).toFixed(2)) : null;
      const expR = acc.trades > 0 ? Number((acc.expWeightSum / acc.trades).toFixed(2)) : 0;
      const netPct = acc.tfCount > 0 ? Number((acc.netRetSum / acc.tfCount).toFixed(2)) : 0;
      if (acc.trades > 0) {
        activeTokens++;
        if (wr >= targetWinRate) tokensAbove70++;
      }
      tokenResults.push({
        symbol: sym,
        trades: acc.trades,
        wins: acc.wins,
        winRate: wr,
        outOfSampleWinRate: oosWr,
        outOfSampleTrades: acc.oosTrades,
        profitFactor: pf,
        expectancyR: expR,
        netReturnPct: netPct,
        isInsufficientSample: acc.trades < 4,
      });
    }
    tokenResults.sort((a, b) => b.winRate - a.winRate || b.trades - a.trades);

    const pooledWinRate = pooledTrades > 0 ? Number(((pooledWins / pooledTrades) * 100).toFixed(1)) : 0;
    const pooledOosWinRate =
      oosTradeSum > 0 ? Number(((oosWinsSum / oosTradeSum) * 100).toFixed(1)) : pooledWinRate;
    const pooledIsWinRate =
      isTradeSum > 0 ? Number(((isWinsSum / isTradeSum) * 100).toFixed(1)) : pooledWinRate;
    const pooledExpectancyR = pooledTrades > 0 ? Number((expWeightedSum / pooledTrades).toFixed(2)) : 0;
    const pooledProfitFactor =
      lossRAbsTotal > 0 ? Number((winRTotal / lossRAbsTotal).toFixed(2)) : null;
    const avgNetReturnPct =
      precomputed.length > 0 ? Number((netReturnSum / precomputed.length).toFixed(2)) : 0;

    // In-sample net expectancy only (no win-rate target bonus, no OOS peeking); see inSampleSelectionScore.
    const score = inSampleSelectionScore(
      isSumR,
      isTradeSum,
      Math.max(MIN_IS_TRADES_FOR_SELECTION, Math.floor(minTradesRequired * 0.5))
    );

    pooledTimed.sort((a, b) => a.t - b.t);
    const pooledCalibration = fitProbabilityCalibration(pooledTimed.map((x) => x.s), primaryTimeframe);
    const gateEval = evaluateVerificationGates({
      totalTrades: pooledTrades,
      wins: pooledWins,
      winRate: pooledWinRate,
      expectancyR: pooledExpectancyR,
      profitFactor: pooledProfitFactor,
      maxDrawdownPct: Number(maxDdMax.toFixed(2)),
      inSampleWinRate: pooledIsWinRate,
      outOfSampleWinRate: pooledOosWinRate,
    });

    return {
      key,
      score,
      weights: cleanW,
      params: cleanP,
      threshold: cleanTh,
      summary: {
        updatedAt: Date.now(),
        timeframe: primaryTimeframe,
        timeframesTested,
        tokenCount: validSymbolSet.size,
        requestedTokenCount: uniqueRequestedTokens.length,
        tokens: Array.from(validSymbolSet),
        droppedTokens,
        purgedWalkForward: true,
        evaluationMode: 'RESEARCH_REPLAY',
        verificationStatus: gateEval.verificationStatus,
        failingCriteria: gateEval.failingCriteria,
        isInsufficientSample: gateEval.isInsufficientSample,
        calibrationModel: pooledCalibration,
        pooledTrades,
        pooledWins,
        pooledWinRate,
        pooledOutOfSampleWinRate: pooledOosWinRate,
        pooledOutOfSampleTrades: oosTradeSum,
        pooledProfitFactor,
        pooledExpectancyR,
        pooledNetReturnPct: avgNetReturnPct,
        weights: cleanW,
        indicatorParams: cleanP,
        confidenceThreshold: cleanTh,
        tokenResults,
        topIndicators: auditInsights?.topIndicators.slice(0, 6) || [],
        topFormations: auditInsights?.topFormations.slice(0, 6) || [],
        targetWinRatePct: targetWinRate,
        targetReached:
          pooledWinRate >= targetWinRate &&
          pooledOosWinRate >= Math.max(66, targetWinRate - 2) &&
          pooledTrades >= Math.min(20, minTradesRequired),
        signalsLocked: gateEval.verificationStatus === 'DOĞRULANDI',
      },
    };
  };

  const testedKeys = new Set<string>();
  const pool: CandidateEval[] = [];
  const tryEval = (w: LayerWeights, p: IndicatorParams, th: number) => {
    const res = evaluateCandidate(w, p, th);
    if (!testedKeys.has(res.key)) {
      testedKeys.add(res.key);
      pool.push(res);
    }
    return res;
  };

  // Seed baseline
  let best = tryEval(baseWeights, baseParams, baseConfidenceThreshold);
  const iterationHistory: CalibrationRoundRecord[] = [];

  const bias = auditInsights?.dominantLayerBias ?? {
    trendBoost: 2,
    momBoost: 2,
    volBoost: 2,
    ctxBoost: 2,
  };

  // Round 1: Audit-informed + Diverse Multi-TF Search Grid
  const round1Weights: LayerWeights[] = [
    {
      ...baseWeights,
      trendB: clampInt(28 + bias.trendBoost, 16, 40),
      momentumC: clampInt(30 + bias.momBoost, 16, 40),
      volumeD: clampInt(22 + bias.volBoost, 14, 34),
      contextF: clampInt(18 + bias.ctxBoost, 12, 32),
      whaleG: 13,
      orderFlowH: 12,
    },
    { ...baseWeights, trendB: 32, momentumC: 28, volumeD: 26, contextF: 22, whaleG: 14, orderFlowH: 13 },
    { ...baseWeights, trendB: 26, momentumC: 35, volumeD: 24, contextF: 20, whaleG: 12, orderFlowH: 14 },
    { ...baseWeights, trendB: 34, momentumC: 26, volumeD: 28, contextF: 24, whaleG: 14, orderFlowH: 12 },
    { ...baseWeights, trendB: 28, momentumC: 32, volumeD: 25, contextF: 22, whaleG: 15, orderFlowH: 15 },
  ];
  const round1Nw = [
    { nwBandwidth: 7.5, nwMultiplier: 2.3, bub3Smoothing: 3 },
    { nwBandwidth: 8.5, nwMultiplier: 2.5, bub3Smoothing: 3 },
    { nwBandwidth: 10.0, nwMultiplier: 2.6, bub3Smoothing: 4 },
  ];
  const round1Thresholds = [68, 72, 76, 80, 83];
  const round1Atrs = [1.8, 2.0, 2.2];

  for (const w of round1Weights) {
    for (const nw of round1Nw) {
      for (const th of round1Thresholds) {
        for (const atrMult of round1Atrs) {
          if (shouldStop?.()) break;
          const ev = tryEval(
            w,
            {
              ...baseParams,
              ...nw,
              atrMultiplier: atrMult,
              minBarsBetweenMarkers: Math.max(5, baseParams.minBarsBetweenMarkers),
            },
            th
          );
          if (ev.score > best.score) best = ev;
        }
      }
    }
    // Yield cleanly so switching tabs or scrolling never stalls
    await new Promise<void>((r) => setTimeout(r, 0));
    if (shouldStop?.()) break;
  }

  iterationHistory.push({
    round: 1,
    pooledWinRate: best.summary.pooledWinRate,
    oosWinRate: best.summary.pooledOutOfSampleWinRate,
    profitFactor: best.summary.pooledProfitFactor,
    trades: best.summary.pooledTrades,
    threshold: best.threshold,
    focusNote: auditInsights?.topIndicators[0]
      ? `Denetim + Çoklu-Zaman (${auditInsights.topIndicators[0].name})`
      : 'Küresel Çoklu-Zamansallık Taraması',
  });
  onRoundProgress?.({
    round: 1,
    maxRounds,
    bestWinRate: best.summary.pooledWinRate,
    bestOosWinRate: best.summary.pooledOutOfSampleWinRate,
    pooledTrades: best.summary.pooledTrades,
    phaseLabel: `Tur 1/${maxRounds}: %${best.summary.pooledWinRate} başarı (${best.summary.pooledTrades} işlem)`,
  });

  // Rounds 2..maxRounds: Evolutionary local hill-climbing until targetWinRate (70%+) & OOS >= 70%
  for (let round = 2; round <= maxRounds; round++) {
    if (shouldStop?.()) break;
    const hitStrongTarget =
      best.summary.pooledWinRate >= targetWinRate + 3 &&
      best.summary.pooledOutOfSampleWinRate >= targetWinRate + 1 &&
      best.summary.pooledTrades >= Math.max(28, minTradesRequired) &&
      (best.summary.pooledProfitFactor ?? 2) >= 1.5;
    if (hitStrongTarget) break;

    pool.sort((a, b) => b.score - a.score);
    const elites = pool.slice(0, 3);
    const stepW = Math.max(2, 6 - round);

    const neighbors: Array<{ w: LayerWeights; p: IndicatorParams; th: number }> = [];
    for (const elite of elites) {
      const thList = Array.from(
        new Set([
          clampInt(elite.threshold - 2, 66, 86),
          clampInt(elite.threshold - 1, 66, 86),
          elite.threshold,
          clampInt(elite.threshold + 1, 66, 86),
          clampInt(elite.threshold + 2, 66, 86),
          clampInt(elite.threshold + 3, 66, 86),
        ])
      );
      const atrList = Array.from(
        new Set([
          clampDec(elite.params.atrMultiplier - 0.1, 1.5, 2.7, 1),
          elite.params.atrMultiplier,
          clampDec(elite.params.atrMultiplier + 0.1, 1.5, 2.7, 1),
          clampDec(elite.params.atrMultiplier + 0.2, 1.5, 2.7, 1),
        ])
      );
      const markerList = Array.from(
        new Set([
          clampInt(elite.params.minBarsBetweenMarkers - 1, 4, 10),
          elite.params.minBarsBetweenMarkers,
          clampInt(elite.params.minBarsBetweenMarkers + 1, 4, 10),
        ])
      );

      const weightShifts: LayerWeights[] = [
        elite.weights,
        { ...elite.weights, trendB: elite.weights.trendB + stepW, contextF: elite.weights.contextF + stepW },
        { ...elite.weights, volumeD: elite.weights.volumeD + stepW, whaleG: elite.weights.whaleG + 2 },
        { ...elite.weights, momentumC: elite.weights.momentumC + stepW, orderFlowH: elite.weights.orderFlowH + 2 },
        { ...elite.weights, momentumC: elite.weights.momentumC - stepW, trendB: elite.weights.trendB + stepW },
        { ...elite.weights, contextF: elite.weights.contextF + stepW, volumeD: elite.weights.volumeD + 2 },
      ];

      const nwShifts = [
        elite.params,
        {
          ...elite.params,
          nwBandwidth: clampDec(elite.params.nwBandwidth + 1.0, 5.0, 14.0, 1),
          nwMultiplier: clampDec(elite.params.nwMultiplier + 0.15, 1.8, 3.4, 1),
        },
        {
          ...elite.params,
          nwBandwidth: clampDec(elite.params.nwBandwidth - 1.0, 5.0, 14.0, 1),
          bub3Smoothing: clampInt(elite.params.bub3Smoothing + 1, 2, 6),
        },
      ];

      for (const wCand of weightShifts) {
        for (const pNw of nwShifts) {
          for (const thCand of thList) {
            for (const atrCand of atrList) {
              for (const mbCand of markerList) {
                neighbors.push({
                  w: wCand,
                  p: { ...pNw, atrMultiplier: atrCand, minBarsBetweenMarkers: mbCand },
                  th: thCand,
                });
              }
            }
          }
        }
      }
    }

    // Cap per-round evaluations smoothly so UI remains responsive
    const maxEvalThisRound = 95;
    for (let idx = 0; idx < Math.min(neighbors.length, maxEvalThisRound); idx++) {
      if (shouldStop?.()) break;
      const cand = neighbors[idx];
      const ev = tryEval(cand.w, cand.p, cand.th);
      if (ev.score > best.score) best = ev;
      if (idx % 20 === 19) {
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    }

    const focusDesc =
      best.summary.pooledWinRate >= targetWinRate
        ? `%${targetWinRate}+ Hedefi Aşıldı · Dış Veri (OOS) Dengeleniyor`
        : `Eşik %${best.threshold} · ATR ×${best.params.atrMultiplier} · İnce Ayar Tur ${round}`;

    iterationHistory.push({
      round,
      pooledWinRate: best.summary.pooledWinRate,
      oosWinRate: best.summary.pooledOutOfSampleWinRate,
      profitFactor: best.summary.pooledProfitFactor,
      trades: best.summary.pooledTrades,
      threshold: best.threshold,
      focusNote: focusDesc,
    });

    onRoundProgress?.({
      round,
      maxRounds,
      bestWinRate: best.summary.pooledWinRate,
      bestOosWinRate: best.summary.pooledOutOfSampleWinRate,
      pooledTrades: best.summary.pooledTrades,
      phaseLabel: `Tur ${round}/${maxRounds}: %${best.summary.pooledWinRate} başarı (OOS %${best.summary.pooledOutOfSampleWinRate})`,
    });
    await new Promise<void>((r) => setTimeout(r, 0));
  }

  return {
    ...best.summary,
    iterationsCompleted: iterationHistory.length,
    iterationHistory,
    timeframesTested,
    targetWinRatePct: targetWinRate,
    targetReached:
      best.summary.pooledWinRate >= targetWinRate &&
      best.summary.pooledOutOfSampleWinRate >= Math.max(66, targetWinRate - 2) &&
      best.summary.pooledTrades >= Math.min(20, minTradesRequired),
    topIndicators: auditInsights?.topIndicators.slice(0, 6) || [],
    topFormations: auditInsights?.topFormations.slice(0, 6) || [],
    signalsLocked: best.summary.verificationStatus === 'DOĞRULANDI',
  };
}

