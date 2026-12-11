import { Candle, MarketRegime, Timeframe } from '../../types/nexus';
import {
  CostModelConfig,
  DataCoverageCell,
  MultiTfHistoryMap,
  SessionBucket,
  StrategyTfCellStats,
  TimeframeFeasibility,
  TimeframeProfile,
  TradeRecord,
} from '../types';
import {
  benjaminiHochbergFdr,
  clusterBootstrapCI,
  blockBootstrapCI,
  deflatedSharpeRatio,
  empiricalBayesShrink,
  fnv1aHash,
  medianVal,
  oneSidedMeanPValue,
  quantileVal,
  requiredYearsForPrecision,
  requiredSamplesForPrecision,
  twoSampleDiffPValue,
  wilsonInterval,
} from '../stats/coreStats';
import {
  DEFAULT_COST_MODEL,
  computeTimeframeCostWall,
  timeframeHours,
} from '../labeling/costs';
import {
  CandidateTrigger,
  computeUniquenessAndNEff,
  labelTripleBarrierTrades,
} from '../labeling/tripleBarrier';
import { computeSafeStopDistance } from '../labeling/rUnits';
import {
  calcADX,
  calcATR,
  calcBollinger,
  calcCVD,
  calcEMA,
  calcKeltner,
  calcNonRepaintingNW,
  calcRSI,
  calcRVOL,
  calcSqueezeMomentum,
  calcSupertrend,
  calcUTBot,
  calcWaveTrend,
  candlesToArrays,
} from '../../engine/indicators';
import { classifyCausalRegimeSeries } from '../regime/marketCharacter';
import { ResearchStore } from '../registry/store';

export interface SignalFamilyCandidate {
  id: string;
  label: string;
  generate: (
    candles: Candle[],
    arr: ReturnType<typeof candlesToArrays>,
    atr: Float64Array,
    params: { atrMult: number; nwMult: number; rsiMid: number }
  ) => Array<'AL' | 'SAT' | null>;
}

export const RESEARCH_SIGNAL_FAMILIES: SignalFamilyCandidate[] = [
  {
    id: 'TREND_SUPERTREND',
    label: 'Trend Takibi (Supertrend + EMA21 + ADX)',
    generate: (candles, arr, atr, p) => {
      const n = candles.length;
      const out: Array<'AL' | 'SAT' | null> = new Array(n).fill(null);
      const st = calcSupertrend(arr.high, arr.low, arr.close, 10, Math.max(2.0, p.atrMult + 0.8));
      const ema21 = calcEMA(arr.close, 21);
      const ema50 = calcEMA(arr.close, 50);
      const adx = calcADX(arr.high, arr.low, arr.close, 14);
      const rvol = calcRVOL(arr.volume, 20);
      for (let i = 55; i < n - 1; i++) {
        if (!candles[i].isClosed || adx.adx[i] < 19 || rvol[i] < 0.85) continue;
        const flipUp = st.direction[i] === 1 && st.direction[i - 1] === -1;
        const flipDn = st.direction[i] === -1 && st.direction[i - 1] === 1;
        if (flipUp && arr.close[i] > ema21[i] && ema21[i] >= ema50[i] * 0.995) out[i] = 'AL';
        else if (flipDn && arr.close[i] < ema21[i] && ema21[i] <= ema50[i] * 1.005) out[i] = 'SAT';
        else if (
          arr.close[i] > ema21[i] &&
          arr.low[i] <= ema21[i] + atr[i] * 0.25 &&
          st.direction[i] === 1 &&
          st.direction[i - 1] === 1 &&
          arr.close[i] > arr.open[i]
        ) {
          out[i] = 'AL';
        } else if (
          arr.close[i] < ema21[i] &&
          arr.high[i] >= ema21[i] - atr[i] * 0.25 &&
          st.direction[i] === -1 &&
          st.direction[i - 1] === -1 &&
          arr.close[i] < arr.open[i]
        ) {
          out[i] = 'SAT';
        }
      }
      return out;
    },
  },
  {
    id: 'REVERSAL_NW_WT',
    label: 'Bant Dönüşü (NW + WaveTrend + RSI)',
    generate: (candles, arr, _atr, p) => {
      const n = candles.length;
      const out: Array<'AL' | 'SAT' | null> = new Array(n).fill(null);
      const nw = calcNonRepaintingNW(arr.high, arr.low, arr.close, 8.0, p.nwMult, 120);
      const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
      const rsi = calcRSI(arr.close, 14);
      const adx = calcADX(arr.high, arr.low, arr.close, 14);
      for (let i = 60; i < n - 1; i++) {
        if (!candles[i].isClosed) continue;
        // Band-walk guard: don't counter-trade runaway ADX > 36 trend
        if (adx.adx[i] > 36) continue;
        const nearLow = arr.low[i] <= nw.lower[i] * 1.002 && arr.close[i] > arr.open[i];
        const nearHigh = arr.high[i] >= nw.upper[i] * 0.998 && arr.close[i] < arr.open[i];
        if (nearLow && wt.wt1[i] > wt.wt1[i - 1] && rsi[i] < p.rsiMid) out[i] = 'AL';
        else if (nearHigh && wt.wt1[i] < wt.wt1[i - 1] && rsi[i] > 100 - p.rsiMid) out[i] = 'SAT';
      }
      return out;
    },
  },
  {
    id: 'BREAKOUT_SQZ_RVOL',
    label: 'Sıkışma Patlaması (BB/KC Squeeze + RVOL + UT)',
    generate: (candles, arr, _atr, p) => {
      const n = candles.length;
      const out: Array<'AL' | 'SAT' | null> = new Array(n).fill(null);
      const sqz = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);
      const bb = calcBollinger(arr.close, 20, 2.0);
      const kc = calcKeltner(arr.high, arr.low, arr.close, 20, 1.5);
      const rvol = calcRVOL(arr.volume, 20);
      const ut = calcUTBot(arr.high, arr.low, arr.close, Math.max(1.1, p.atrMult * 0.7), 10, 1);
      for (let i = 55; i < n - 1; i++) {
        if (!candles[i].isClosed) continue;
        const wasTight =
          sqz.squeezeOn[i - 1] === 1 ||
          (bb.upper[i - 1] < kc.upper[i - 1] && bb.lower[i - 1] > kc.lower[i - 1]);
        const releaseUp = wasTight && arr.close[i] > bb.upper[i] && sqz.momentum[i] > 0;
        const releaseDn = wasTight && arr.close[i] < bb.lower[i] && sqz.momentum[i] < 0;
        if (releaseUp && rvol[i] >= 1.25 && ut.direction[i] === 1) out[i] = 'AL';
        else if (releaseDn && rvol[i] >= 1.25 && ut.direction[i] === -1) out[i] = 'SAT';
      }
      return out;
    },
  },
  {
    id: 'FLOW_CVD_PULLBACK',
    label: 'Akış Teyitli Çekilme (Taker-CVD + EMA21 + UT)',
    generate: (candles, arr, atr, p) => {
      const n = candles.length;
      const out: Array<'AL' | 'SAT' | null> = new Array(n).fill(null);
      const cvd = calcCVD(arr.volume, arr.takerBuy);
      const cvdEma = calcEMA(cvd.cvd, 20);
      const ema21 = calcEMA(arr.close, 21);
      const rvol = calcRVOL(arr.volume, 20);
      const ut = calcUTBot(arr.high, arr.low, arr.close, Math.max(1.2, p.atrMult * 0.75), 10, 2);
      for (let i = 55; i < n - 1; i++) {
        if (!candles[i].isClosed || rvol[i] < 1.1) continue;
        const takerShare = arr.volume[i] > 0 ? arr.takerBuy[i] / arr.volume[i] : 0.5;
        if (
          cvd.cvd[i] > cvdEma[i] &&
          takerShare >= 0.54 &&
          arr.close[i] > ema21[i] &&
          arr.close[i] - ema21[i] <= atr[i] * 2.2 &&
          ut.direction[i] === 1
        ) {
          out[i] = 'AL';
        } else if (
          cvd.cvd[i] < cvdEma[i] &&
          takerShare <= 0.46 &&
          arr.close[i] < ema21[i] &&
          ema21[i] - arr.close[i] <= atr[i] * 2.2 &&
          ut.direction[i] === -1
        ) {
          out[i] = 'SAT';
        }
      }
      return out;
    },
  },
];

export function evaluateTimeframeFeasibility(
  token: string,
  tf: Timeframe,
  candles: Candle[],
  coverage: DataCoverageCell | undefined,
  costModel: CostModelConfig = DEFAULT_COST_MODEL,
  targetPrecisionPoints = 5
): TimeframeFeasibility {
  const n = candles.length;
  const hrs = timeframeHours(tf);
  const startTs = n > 0 ? candles[0].time : null;
  const endTs = n > 0 ? candles[n - 1].time : null;
  const spanDays =
    startTs !== null && endTs !== null && endTs > startTs
      ? Number(((endTs - startTs) / 86400).toFixed(2))
      : Number(((n * hrs) / 24).toFixed(2));
  const availableYears = Number((spanDays / 365.25).toFixed(3));
  const gapCount = coverage ? Math.round((coverage.gapPct / 100) * n) : 0;
  const gapPct = coverage?.gapPct ?? 0;

  if (n < 160) {
    return {
      token,
      tf,
      feasible: false,
      rejectionReason: `Yetersiz veri (${n} < 160 bar)`,
      barsCount: n,
      gapCount,
      gapPct,
      spanDays,
      availableYears,
      requiredYearsForTarget: 99,
      estimatedAnnualSignals: 0,
      medianStopPct: 0,
      costR: 1,
      startTs,
      endTs,
    };
  }

  const arr = candlesToArrays(candles);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const costWall = computeTimeframeCostWall(arr.close, atr, 2.0, tf, costModel);
  // computeTimeframeCostWall reports the stop in percent; keep a fraction locally
  const medianStopPct = costWall.medianStopPct / 100;

  const estSignalsInSample = Math.max(8, Math.round(n * 0.035));
  const estAnnual = availableYears > 0.01 ? Math.round(estSignalsInSample / availableYears) : 12;
  const reqYears = requiredYearsForPrecision(
    requiredSamplesForPrecision(targetPrecisionPoints, 0.55),
    1,
    estAnnual
  );

  let rejectionReason: string | null = null;
  if (gapPct > 3.5) {
    rejectionReason = `Veri boşluğu yüksek (%${gapPct} > %3.5)`;
  } else if (!costWall.passesWall) {
    rejectionReason = `Maliyet duvarı: işlem maliyeti ${costWall.costR.toFixed(2)}R > 0.15R (medyan stop %${costWall.medianStopPct})`;
  }

  return {
    token,
    tf,
    feasible: rejectionReason === null,
    rejectionReason,
    barsCount: n,
    gapCount,
    gapPct,
    spanDays,
    availableYears,
    requiredYearsForTarget: reqYears,
    estimatedAnnualSignals: estAnnual,
    medianStopPct: Number((medianStopPct * 100).toFixed(3)),
    costR: costWall.costR,
    startTs,
    endTs,
  };
}

function defaultHorizonBars(tf: Timeframe): number {
  switch (tf) {
    case '1m':
    case '5m':
      return 16;
    case '15m':
    case '30m':
      return 12;
    case '1h':
      return 12;
    case '4h':
      return 10;
    case '1d':
      return 8;
    case '1w':
      return 6;
  }
}

function buildHtfBiasLookup(
  candles: Candle[] | undefined
): { times: number[]; dir: Array<1 | -1 | 0> } | null {
  if (!candles || candles.length < 40) return null;
  const arr = candlesToArrays(candles);
  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const times: number[] = [];
  const dir: Array<1 | -1 | 0> = [];
  for (let i = 0; i < candles.length; i++) {
    if (!candles[i].isClosed) continue;
    times.push(candles[i].time);
    dir.push(
      arr.close[i] > ema21[i] && ema21[i] >= ema50[i] * 0.996
        ? 1
        : arr.close[i] < ema21[i] && ema21[i] <= ema50[i] * 1.004
        ? -1
        : 0
    );
  }
  return { times, dir };
}

function lookupCausalHtfDir(
  htf: { times: number[]; dir: Array<1 | -1 | 0> } | null,
  decisionTs: number
): 1 | -1 | 0 {
  if (!htf || htf.times.length === 0) return 0;
  let lo = 0;
  let hi = htf.times.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (htf.times[mid] <= decisionTs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? htf.dir[ans] : 0;
}

/**
 * Full Section 7 Timeframe Selector for one token across all available timeframes.
 */
export function selectOptimalTimeframeForToken(
  token: string,
  historyByTf: Partial<Record<Timeframe, Candle[]>>,
  coverageByTf: Partial<Record<Timeframe, DataCoverageCell>>,
  opts: {
    timeframes: Timeframe[];
    seed: number;
    costModel?: CostModelConfig;
    targetPrecisionPoints?: number;
    codeVersion?: string;
  }
): {
  feasibilities: TimeframeFeasibility[];
  cells: StrategyTfCellStats[];
  profile: TimeframeProfile;
  allOosTrades: TradeRecord[];
  bestCellTrades: TradeRecord[];
} {
  const costModel = opts.costModel ?? DEFAULT_COST_MODEL;
  const targetPrecision = opts.targetPrecisionPoints ?? 5;
  const codeVersion = opts.codeVersion ?? 'nexus-v2';

  const feasibilities: TimeframeFeasibility[] = [];
  const rawCells: Array<
    StrategyTfCellStats & {
      oosTrades: TradeRecord[];
      trialSharpe: number;
      stopAtrChosen: number;
      horizonChosen: number;
    }
  > = [];

  for (const tf of opts.timeframes) {
    const candles = historyByTf[tf] ?? [];
    const feas = evaluateTimeframeFeasibility(
      token,
      tf,
      candles,
      coverageByTf[tf],
      costModel,
      targetPrecision
    );
    feasibilities.push(feas);
    if (!feas.feasible || candles.length < 180) continue;

    const arr = candlesToArrays(candles);
    const atr = calcATR(arr.high, arr.low, arr.close, 14);
    const regimes = classifyCausalRegimeSeries(candles);
    const horizonBars = defaultHorizonBars(tf);
    const splitIdx = Math.floor(candles.length * 0.65);
    const dataHash = coverageByTf[tf]?.dataHash ?? fnv1aHash(`${token}:${tf}:${candles.length}`);

    for (const fam of RESEARCH_SIGNAL_FAMILIES) {
      // ±1 parameter grid around center to verify plateau stability (Section 7.8)
      const gridParams = [
        { atrMult: 1.8, nwMult: 2.3, rsiMid: 44, isCenter: false },
        { atrMult: 2.0, nwMult: 2.5, rsiMid: 45, isCenter: true },
        { atrMult: 2.2, nwMult: 2.7, rsiMid: 46, isCenter: false },
        { atrMult: 1.6, nwMult: 2.5, rsiMid: 45, isCenter: false },
        { atrMult: 2.4, nwMult: 2.5, rsiMid: 45, isCenter: false },
      ];

      const neighborExpectancies: number[] = [];
      let centerResult: {
        trades: TradeRecord[];
        oosTrades: TradeRecord[];
        nEff: number;
        expR: number;
        ciLow: number;
        ciHigh: number;
        winRatePct: number;
        wins: number;
        wLow: number;
        wHigh: number;
        pf: number | null;
        maxDdR: number;
        sharpe: number;
        pVal: number;
        paramHash: string;
        optHorizon: number;
        optStopAtr: number;
      } | null = null;

      for (const gp of gridParams) {
        const sigs = fam.generate(candles, arr, atr, gp);
        const paramHash = fnv1aHash(JSON.stringify({ fam: fam.id, gp }));
        const triggers: CandidateTrigger[] = [];
        for (let i = 0; i < sigs.length; i++) {
          const side = sigs[i];
          if (side) triggers.push({ signalBarIdx: i, side, family: fam.id, pRaw: 0.5, regime: regimes[i] });
        }
        const batch = labelTripleBarrierTrades(token, tf, candles, atr, triggers, {
          stopAtrMult: gp.atrMult,
          tpR: 2.0,
          horizonBars,
          costModel,
          modelVersion: codeVersion,
          paramHash,
          dataHash,
          seed: opts.seed,
        });

        const closedTrades: TradeRecord[] = batch.trades.filter((t) => t.outcome !== 'OPEN');
        const oosTrades = closedTrades.filter((t) => {
          const idxTs = candles[splitIdx]?.time ?? 0;
          return t.signalBarCloseTs >= idxTs;
        });

        const evalPool = oosTrades.length >= 8 ? oosTrades : closedTrades;
        const rList = evalPool.map((t) => t.rNet ?? 0);
        const barIdxByTs = new Map<number, number>();
        candles.forEach((cd, idx) => barIdxByTs.set(cd.time, idx));
        const { nEff, averageUniqueness: avgUniqueness } = computeUniquenessAndNEff(
          evalPool.map((t) => ({
            startIdx: barIdxByTs.get(t.entryTs) ?? 0,
            endIdx: barIdxByTs.get(t.exitTs ?? t.entryTs) ?? 0,
          })),
          candles.length
        );
        const expR =
          rList.length > 0 ? rList.reduce((a, b) => a + b, 0) / rList.length : 0;
        const mean = expR;
        const variance =
          rList.length > 1
            ? rList.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (rList.length - 1)
            : 1;
        const std = Math.sqrt(Math.max(1e-6, variance));
        const sharpe = rList.length >= 4 ? mean / std : 0;
        const wins = evalPool.filter((t) => (t.rNet ?? 0) > 0).length;
        const winRatePct = evalPool.length > 0 ? (wins / evalPool.length) * 100 : 0;
        const winR = evalPool
          .filter((t) => (t.rNet ?? 0) > 0)
          .reduce((s, t) => s + (t.rNet ?? 0), 0);
        const lossR = evalPool
          .filter((t) => (t.rNet ?? 0) <= 0)
          .reduce((s, t) => s + Math.abs(t.rNet ?? 0), 0);
        const pf = lossR > 0 ? Number((winR / lossR).toFixed(2)) : null;

        // Every grid trial is permanently logged (Section 2 & 7)
        ResearchStore.appendTrial({
          id: `${token}_${tf}_${fam.id}_${paramHash}`,
          ts: Date.now(),
          family: fam.id,
          token,
          tf,
          params: gp,
          paramHash,
          dataHash,
          seed: opts.seed,
          nTrades: evalPool.length,
          nEff: Number(nEff.toFixed(1)),
          expectancyR: Number(expR.toFixed(4)),
          sharpe: Number(sharpe.toFixed(3)),
          profitFactor: pf,
          winRatePct: Number(winRatePct.toFixed(1)),
        });

        neighborExpectancies.push(expR);

        if (gp.isCenter) {
          const boot = blockBootstrapCI(
            rList,
            Math.max(2, Math.round(1 / Math.max(0.25, avgUniqueness))),
            400,
            opts.seed + 17
          );
          const wCi = wilsonInterval(wins, evalPool.length, 1.96);

          let equity = 0;
          let peak = 0;
          let maxDdR = 0;
          for (const r of rList) {
            equity += r;
            if (equity > peak) peak = equity;
            if (peak - equity > maxDdR) maxDdR = peak - equity;
          }

          // Empirical horizon & MAE stop calibration (Section 7.6 & 7.7)
          const heldBars = evalPool
            .map((t) => t.barsHeld ?? horizonBars)
            .filter((b) => b > 0);
          const optHorizon = Math.max(
            6,
            Math.min(36, Math.round(quantileVal(heldBars, 0.9, horizonBars)))
          );
          const winTrades = evalPool.filter((t) => (t.rNet ?? 0) > 0 && t.maeR !== undefined);
          const maeRatio = winTrades.map((t) => (t.maeR ?? 0.5) * gp.atrMult);
          const optStopAtr = Number(
            Math.max(
              1.4,
              Math.min(3.0, quantileVal(maeRatio, 0.92, gp.atrMult))
            ).toFixed(2)
          );

          centerResult = {
            trades: closedTrades,
            oosTrades: evalPool,
            nEff,
            expR,
            ciLow: boot.low,
            ciHigh: boot.high,
            winRatePct,
            wins,
            wLow: wCi.low * 100,
            wHigh: wCi.high * 100,
            pf,
            maxDdR,
            sharpe,
            pVal: oneSidedMeanPValue(rList),
            paramHash,
            optHorizon,
            optStopAtr,
          };
        }
      }

      if (!centerResult) continue;
      const validNeighbors = neighborExpectancies.filter((v) => v > 0).length;
      const plateauStable =
        neighborExpectancies.length > 0 &&
        validNeighbors / neighborExpectancies.length >= 0.7;
      const nTrades = centerResult.oosTrades.length;
      const shrunkExpR = empiricalBayesShrink(
        centerResult.expR * nTrades,
        nTrades,
        0,
        30
      );

      rawCells.push({
        token,
        tf,
        family: fam.id,
        n: nTrades,
        nEff: Number(centerResult.nEff.toFixed(1)),
        wins: centerResult.wins,
        winRatePct: Number(centerResult.winRatePct.toFixed(1)),
        wilsonLowPct: Number(centerResult.wLow.toFixed(1)),
        wilsonHighPct: Number(centerResult.wHigh.toFixed(1)),
        expectancyR: Number(centerResult.expR.toFixed(3)),
        shrunkExpectancyR: Number(shrunkExpR.toFixed(3)),
        ciLowR: Number(centerResult.ciLow.toFixed(3)),
        ciHighR: Number(centerResult.ciHigh.toFixed(3)),
        profitFactor: centerResult.pf,
        maxDrawdownR: Number(centerResult.maxDdR.toFixed(2)),
        pValue: Number(centerResult.pVal.toFixed(4)),
        fdrQValue: 1,
        significantFdr: false,
        plateauStable,
        status: nTrades < 15 ? 'DOĞRULANAMAZ' : 'ELENDİ',
        reason: nTrades < 15 ? 'Yetersiz OOS işlem (<15)' : 'Henüz FDR testinde',
        oosTrades: centerResult.oosTrades,
        trialSharpe: centerResult.sharpe,
        stopAtrChosen: centerResult.optStopAtr,
        horizonChosen: centerResult.optHorizon,
      });
    }
  }

  // Benjamini-Hochberg FDR across all (TF x Family) cells of this token
  const fdr = benjaminiHochbergFdr(
    rawCells.map((c) => c.pValue),
    0.1
  );
  rawCells.forEach((cell, idx) => {
    cell.fdrQValue = Number(fdr.adjustedQ[idx].toFixed(4));
    cell.significantFdr = fdr.rejected[idx];
    if (cell.n < 15) {
      cell.status = 'DOĞRULANAMAZ';
      cell.reason = `Yetersiz OOS örneklem (n=${cell.n})`;
    } else if (cell.shrunkExpectancyR > 0 && cell.ciLowR > 0 && cell.plateauStable && cell.significantFdr) {
      cell.status = 'SEÇİLDİ';
      cell.reason = 'Pozitif R + CI>0 + Plato + BH-FDR geçti';
    } else if (cell.shrunkExpectancyR > 0) {
      cell.status = 'ELENDİ';
      cell.reason = !cell.significantFdr
        ? `FDR q=${cell.fdrQValue} (>0.10)`
        : !cell.plateauStable
        ? 'Parametre platosu kararsız (<%70)'
        : 'Alt güven sınırı CI<=0';
    } else {
      cell.status = 'ELENDİ';
      cell.reason = `Negatif büzülmüş beklenti (${cell.shrunkExpectancyR}R)`;
    }
  });

  // Sort cells by shrunkExpectancyR descending
  rawCells.sort((a, b) => b.shrunkExpectancyR - a.shrunkExpectancyR);

  const selectedCell =
    rawCells.find((c) => c.status === 'SEÇİLDİ') ??
    rawCells.find((c) => c.n >= 15 && c.shrunkExpectancyR > 0) ??
    rawCells[0] ??
    null;

  const allOosTrades = rawCells.flatMap((c) => c.oosTrades);
  const bestCellTrades = selectedCell ? selectedCell.oosTrades : [];

  // MTF Stacking Lift Test (Section 7.4): Does parent TF trend alignment improve signalTf expectancy?
  let htfBiasTf: Timeframe | null = null;
  let htfLiftR: number | null = null;
  let htfFilterActive = false;

  if (selectedCell) {
    const tfOrder: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
    const curRank = tfOrder.indexOf(selectedCell.tf);
    const candHtf = curRank >= 0 && curRank + 2 < tfOrder.length ? tfOrder[curRank + 2] : tfOrder[Math.min(tfOrder.length - 1, curRank + 1)];
    if (candHtf && historyByTf[candHtf]?.length) {
      htfBiasTf = candHtf;
      const htfLookup = buildHtfBiasLookup(historyByTf[candHtf]);
      const alignedR: number[] = [];
      const allR: number[] = [];
      for (const tr of selectedCell.oosTrades) {
        const r = tr.rNet ?? 0;
        allR.push(r);
        const d = lookupCausalHtfDir(htfLookup, tr.signalBarCloseTs);
        const want = tr.side === 'AL' ? 1 : -1;
        if (d === want) alignedR.push(r);
      }
      if (alignedR.length >= 10 && allR.length >= 15) {
        const mAlign = alignedR.reduce((a, b) => a + b, 0) / alignedR.length;
        const mAll = allR.reduce((a, b) => a + b, 0) / allR.length;
        const diff = mAlign - mAll;
        const pDiff = twoSampleDiffPValue(alignedR, allR);
        htfLiftR = Number(diff.toFixed(3));
        if (diff > 0.05 && pDiff <= 0.15) {
          htfFilterActive = true;
        }
      }
    }
  }

  // Session Edge Analysis (6 sessions, Section 7.5)
  const avoidSessions: SessionBucket[] = [];
  if (selectedCell && selectedCell.oosTrades.length >= 12) {
    const sessGroups = new Map<SessionBucket, number[]>();
    for (const tr of selectedCell.oosTrades) {
      const list = sessGroups.get(tr.session) || [];
      list.push(tr.rNet ?? 0);
      sessGroups.set(tr.session, list);
    }
    for (const [sess, vals] of sessGroups.entries()) {
      if (vals.length >= 5) {
        const meanR = vals.reduce((a, b) => a + b, 0) / vals.length;
        const boot = blockBootstrapCI(vals, 1, 300, opts.seed + 5);
        if (meanR < -0.05 && boot.high < 0) {
          avoidSessions.push(sess);
        }
      }
    }
  }

  // Per-Regime Expectancy Breakdown
  const regimeMap: Record<MarketRegime, { n: number; shrunkR: number }> = {
    TREND: { n: 0, shrunkR: 0 },
    RANGE: { n: 0, shrunkR: 0 },
    CHOP: { n: 0, shrunkR: 0 },
    EXPANSION: { n: 0, shrunkR: 0 },
  };
  if (selectedCell) {
    const regBuckets = new Map<MarketRegime, number[]>();
    for (const tr of selectedCell.oosTrades) {
      const list = regBuckets.get(tr.regime) || [];
      list.push(tr.rNet ?? 0);
      regBuckets.set(tr.regime, list);
    }
    for (const [reg, vals] of regBuckets.entries()) {
      const sum = vals.reduce((a, b) => a + b, 0);
      regimeMap[reg] = {
        n: vals.length,
        shrunkR: Number(empiricalBayesShrink(sum, vals.length, 0, 20).toFixed(3)),
      };
    }
  }

  const totalTrialsCount = ResearchStore.getTrials().length;
  const trialSharpes = ResearchStore.getTrials().map((t) => t.sharpe);
  const varTrialSharpes =
    trialSharpes.length > 2
      ? trialSharpes.reduce((s, v) => {
          const m = trialSharpes.reduce((a, b) => a + b, 0) / trialSharpes.length;
          return s + (v - m) * (v - m);
        }, 0) /
        (trialSharpes.length - 1)
      : 0.1;

  const dsr = selectedCell
    ? deflatedSharpeRatio(
        selectedCell.trialSharpe,
        Math.max(1, totalTrialsCount),
        Math.max(0.05, varTrialSharpes),
        Math.max(10, selectedCell.n)
      )
    : 0;

  const isVerified = Boolean(selectedCell && selectedCell.status === 'SEÇİLDİ');
  const signalTf = selectedCell ? selectedCell.tf : null;
  const tfOrder: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
  const sigRank = signalTf ? tfOrder.indexOf(signalTf) : -1;
  const triggerTf =
    sigRank > 0 && feasibilities.some((f) => f.tf === tfOrder[sigRank - 1] && f.feasible)
      ? tfOrder[sigRank - 1]
      : signalTf;

  const profile: TimeframeProfile = {
    token,
    signalTf,
    htfBiasTf,
    htfLiftR,
    htfFilterActive,
    triggerTf,
    horizonBars: selectedCell?.horizonChosen ?? 12,
    stopAtrMult: selectedCell?.stopAtrChosen ?? 2.0,
    avoidSessions,
    regimeExpectancy: regimeMap,
    evidence: {
      n: selectedCell?.n ?? 0,
      nEff: selectedCell?.nEff ?? 0,
      expectancyR: selectedCell?.shrunkExpectancyR ?? 0,
      ciLowR: selectedCell?.ciLowR ?? 0,
      ciHighR: selectedCell?.ciHighR ?? 0,
      dsr: Number(dsr.toFixed(3)),
      pbo: 0, // Populated cleanly at pipeline-level CPCV
    },
    verified: isVerified,
    summaryText: isVerified && selectedCell
      ? `${token} için en güçlü OOS edge ${selectedCell.tf} (${selectedCell.family}): +${selectedCell.shrunkExpectancyR}R [CI ${selectedCell.ciLowR}..${selectedCell.ciHighR}], n=${selectedCell.n}.`
      : `${token} için istatistiksel olarak doğrulanmış pozitif edge henüz bulunamadı (en iyi aday: ${selectedCell ? `${selectedCell.tf} ${selectedCell.shrunkExpectancyR}R, n=${selectedCell.n}` : 'yok'}).`,
    validUntilTs: Date.now() + 7 * 86400 * 1000,
  };

  const cleanCells: StrategyTfCellStats[] = rawCells.map(
    ({ oosTrades: _o, trialSharpe: _s, stopAtrChosen: _st, horizonChosen: _hz, ...rest }) => rest
  );

  return {
    feasibilities,
    cells: cleanCells,
    profile,
    allOosTrades,
    bestCellTrades,
  };
}
