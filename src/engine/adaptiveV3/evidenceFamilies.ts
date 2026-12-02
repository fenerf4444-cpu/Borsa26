import { NEXUS_CONFIG } from '../../config/nexusConfig';
import {
  AutoChartGeometry,
  DerivativesData,
  EvidenceFamilyName,
  EvidenceFamilyVote,
  MacroData,
  OnChainWhaleData,
  SmcZone,
  TrendDirection,
} from '../../types/nexus';
import { causalRollingZ } from './normalization';

export interface FamilyEvaluationInput {
  evalIdx: number;
  open?: ArrayLike<number>;
  high?: ArrayLike<number>;
  low?: ArrayLike<number>;
  close: ArrayLike<number>;
  ema21: ArrayLike<number>;
  ema50: ArrayLike<number>;
  ema200: ArrayLike<number>;
  supertrendDir: ArrayLike<number>;
  utBotDir: ArrayLike<number>;
  hullDir: ArrayLike<number>;
  sslDir: ArrayLike<number>;
  rsi: ArrayLike<number>;
  crsi: ArrayLike<number>;
  macdHist: ArrayLike<number>;
  wt1: ArrayLike<number>;
  wt2: ArrayLike<number>;
  stcVal: ArrayLike<number>;
  qqeHist: ArrayLike<number>;
  tdiPl: ArrayLike<number>;
  tdiTsl: ArrayLike<number>;
  obv: ArrayLike<number>;
  obvEma: ArrayLike<number>;
  cmf: ArrayLike<number>;
  cvd: ArrayLike<number>;
  hasRealTakerFlow: boolean;
  rvol: number;
  adx: number;
  chop: number;
  er: number;
  sqzOn: boolean;
  sqzVal: number;
  geometry: AutoChartGeometry | null;
  smcZones?: SmcZone[];
  poc?: number;
  nwLower: number;
  nwUpper: number;
  nwMid: number;
  derivatives: DerivativesData | null | undefined;
  onChain: OnChainWhaleData | null | undefined;
  macro: MacroData | null | undefined;
  htfDir4H: TrendDirection;
  htfDir1D: TrendDirection;
  rsVsBtc: number | null;
  symbol: string;
}

function clip1(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.max(-1, Math.min(1, x));
}

function pearsonCorrWindow(a: ArrayLike<number>, b: ArrayLike<number>, endIdx: number, len = 40): number {
  const start = Math.max(0, endIdx - len);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = start; i <= endIdx; i++) {
    const va = a[i];
    const vb = b[i];
    if (Number.isFinite(va) && Number.isFinite(vb)) {
      xs.push(va);
      ys.push(vb);
    }
  }
  const m = xs.length;
  if (m < 8) return 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < m; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= m;
  my /= m;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < m; i++) {
    const a0 = xs[i] - mx;
    const b0 = ys[i] - my;
    num += a0 * b0;
    dx += a0 * a0;
    dy += b0 * b0;
  }
  const denom = Math.sqrt(dx * dy);
  return denom > 1e-10 ? Math.max(-1, Math.min(1, num / denom)) : 0;
}

/**
 * Kish's effective sample size over active family weights:
 * N_eff = (sum w_k)^2 / sum(w_k^2)
 */
export function computeEffectiveSampleSize(weights: readonly number[]): number {
  let sumW = 0;
  let sumW2 = 0;
  for (const w of weights) {
    if (Number.isFinite(w) && w > 0) {
      sumW += w;
      sumW2 += w * w;
    }
  }
  if (sumW2 <= 1e-12) return 0;
  return Number(((sumW * sumW) / sumW2).toFixed(2));
}

function toVote(score: number, deadband = 0.14): TrendDirection {
  if (score >= deadband) return 'AL';
  if (score <= -deadband) return 'SAT';
  return 'NÖTR';
}

export function evaluateEvidenceFamilies(input: FamilyEvaluationInput): {
  families: EvidenceFamilyVote[];
  nEff: number;
  maxIntraCorr: number;
  rawDirectionScore: number; // -1..+1
  strengthScore: number; // 0..100 uncalibrated
} {
  const i = input.evalIdx;
  const price = input.close[i] || 0;
  const baseW = NEXUS_CONFIG.evidenceFamilies.baseWeights;

  // 1) TREND FAMILY (Supertrend, UT Bot, Hull, SSL, EMA stack)
  const stVote = input.supertrendDir[i] === 1 ? 1 : -1;
  const utVote = input.utBotDir[i] === 1 ? 1 : -1;
  const hullVote = input.hullDir[i] === 1 ? 1 : -1;
  const sslVote = input.sslDir[i] === 1 ? 1 : -1;
  const emaStack =
    (price > input.ema21[i] ? 0.4 : -0.4) +
    (input.ema21[i] > input.ema50[i] ? 0.3 : -0.3) +
    (input.ema50[i] > input.ema200[i] ? 0.3 : -0.3);
  const trendRaw = clip1(stVote * 0.25 + utVote * 0.25 + hullVote * 0.15 + sslVote * 0.15 + emaStack * 0.2);
  const trendAgreement = Math.abs(stVote + utVote + hullVote + sslVote) / 4;

  // 2) MOMENTUM FAMILY (Collapsed single family so RSI/WT/STC/QQE/TDI/CRSI never double-count)
  const rsiZ = causalRollingZ(input.rsi, i, 80);
  const macdZ = causalRollingZ(input.macdHist, i, 80);
  const wtDiff = (input.wt1[i] || 0) - (input.wt2[i] || 0);
  const wtMeanRevert = (input.wt1[i] || 0) <= -45 && wtDiff > 0 ? 0.7 : (input.wt1[i] || 0) >= 45 && wtDiff < 0 ? -0.7 : clip1(wtDiff / 20);
  const stcScore = (input.stcVal[i] ?? 50) <= 25 ? 0.55 : (input.stcVal[i] ?? 50) >= 75 ? -0.55 : clip1(((input.stcVal[i] ?? 50) - 50) / 50) * 0.35;
  const qqeScore = clip1((input.qqeHist[i] || 0) / 10);
  const tdiScore = clip1(((input.tdiPl[i] ?? 50) - (input.tdiTsl[i] ?? 50)) / 12);
  const crsiScore = (input.crsi[i] ?? 50) <= 20 ? 0.6 : (input.crsi[i] ?? 50) >= 80 ? -0.6 : clip1((50 - (input.crsi[i] ?? 50)) / 50) * 0.3;
  const rsiFlip = rsiZ.status === 'ok' ? clip1(-rsiZ.clipped * 0.25 + (input.rsi[i] > 50 ? 0.35 : -0.35)) : clip1((input.rsi[i] - 50) / 25);
  const macdComp = macdZ.status === 'ok' ? macdZ.clipped : clip1(input.macdHist[i] > 0 ? 0.35 : -0.35);

  const cRsiWt = Math.abs(pearsonCorrWindow(input.rsi, input.wt1, i, 40));
  const cRsiStc = Math.abs(pearsonCorrWindow(input.rsi, input.stcVal, i, 40));
  const cRsiTdi = Math.abs(pearsonCorrWindow(input.rsi, input.tdiPl, i, 40));
  const momMaxCorr = Number(Math.max(cRsiWt, cRsiStc, cRsiTdi).toFixed(2));
  // Redundancy discount when intra-family oscillators are tightly collinear
  const momCorrPenalty = momMaxCorr > NEXUS_CONFIG.evidenceFamilies.intraFamilyCorrThreshold ? 0.78 : 0.94;
  const momentumRaw = clip1(
    (rsiFlip + macdComp + wtMeanRevert + stcScore + qqeScore + tdiScore + crsiScore) / 7
  );

  // 3) FLOW FAMILY (OBV slope, CMF, CVD delta + candle close/wick congruence & taker quality)
  const obvZ = causalRollingZ(input.obv, i, 60);
  const obvAbove = input.obv[i] > input.obvEma[i] ? 0.45 : -0.45;
  const obvComp = obvZ.status === 'ok' ? clip1(obvZ.clipped * 0.55 + obvAbove) : obvAbove;
  const cmfComp = clip1((input.cmf[i] || 0) * 3.2);
  const cvdLookback = Math.max(0, i - 4);
  const cvdDelta = (input.cvd[i] || 0) - (input.cvd[cvdLookback] || 0);
  const cvdZ = causalRollingZ(input.cvd, i, 60);
  const cvdComp = cvdZ.status === 'ok' ? cvdZ.clipped : clip1(cvdDelta > 0 ? 0.3 : cvdDelta < 0 ? -0.3 : 0);
  let wickFlowComp = 0;
  if (input.high && input.low) {
    const hi = input.high[i] ?? price;
    const lo = input.low[i] ?? price;
    const rng = Math.max(hi - lo, price * 0.0005);
    const closePos = (price - lo) / rng; // 0..1
    wickFlowComp = clip1((closePos - 0.5) * 1.4);
  }
  const flowBase = obvComp * 0.35 + cmfComp * 0.31 + cvdComp * 0.24 + wickFlowComp * 0.1;
  const flowCongruent =
    Math.sign(obvComp) !== 0 &&
    Math.sign(obvComp) === Math.sign(cmfComp) &&
    Math.sign(cmfComp) === Math.sign(cvdComp);
  const flowRaw = clip1(flowCongruent ? flowBase * 1.1 : flowBase);
  const flowConf = Number(
    Math.min(0.96, (input.hasRealTakerFlow ? 0.9 : 0.66) + (flowCongruent ? 0.05 : -0.04)).toFixed(2)
  );

  // 4) REGIME FAMILY (Trendiness vs Chop + Squeeze direction + RVOL quality)
  const trendQuality =
    input.chop <= NEXUS_CONFIG.indicators.choppiness.trendMaxChop &&
    input.adx >= NEXUS_CONFIG.indicators.adx.trendThreshold &&
    input.er >= NEXUS_CONFIG.indicators.kaufmanEr.lowTrendThreshold
      ? 1
      : input.chop >= NEXUS_CONFIG.indicators.choppiness.chopVetoThreshold
      ? 0.2
      : 0.6;
  const sqzBias = input.sqzOn ? 0 : clip1(input.sqzVal / Math.max(price * 0.004, 1e-6));
  const regimeRaw = clip1((trendRaw * 0.65 + sqzBias * 0.35) * trendQuality);
  const regimeConf = Math.min(1, trendQuality * Math.min(1.1, Math.max(0.45, input.rvol)));

  // 5) STRUCTURE FAMILY (AutoFib Golden Zone, S/R proximity, SMC OB/FVG, Volume Profile POC, NW band)
  let structRaw = 0;
  let structMembers = 1;
  if (price <= input.nwLower * 1.003) structRaw += 0.45;
  else if (price >= input.nwUpper * 0.997) structRaw -= 0.45;
  else structRaw += clip1(((input.nwMid - price) / Math.max(input.nwUpper - input.nwLower, 1e-6)) * 0.32);

  if (input.geometry?.fib) {
    structMembers++;
    const fib = input.geometry.fib;
    const inGolden = price >= fib.goldenZoneBottom * 0.996 && price <= fib.goldenZoneTop * 1.004;
    if (inGolden) {
      structRaw += fib.direction === 'RETRACE_DOWN' ? 0.48 : -0.48;
    } else if (fib.status === 'TEYİT') {
      structRaw += fib.direction === 'RETRACE_DOWN' ? 0.22 : -0.22;
    }
  }

  if (input.smcZones && input.smcZones.length > 0 && price > 0) {
    structMembers++;
    const nearBullZone = input.smcZones.some(
      (z) =>
        (z.type === 'BULL_OB' || z.type === 'BULL_FVG') &&
        price >= z.bottom * 0.993 &&
        price <= z.top * 1.007
    );
    const nearBearZone = input.smcZones.some(
      (z) =>
        (z.type === 'BEAR_OB' || z.type === 'BEAR_FVG') &&
        price >= z.bottom * 0.993 &&
        price <= z.top * 1.007
    );
    if (nearBullZone && !nearBearZone) structRaw += 0.3;
    else if (nearBearZone && !nearBullZone) structRaw -= 0.3;
  }

  if (input.poc && input.poc > 0 && price > 0) {
    structMembers++;
    const pocRel = (price - input.poc) / input.poc;
    if (pocRel > 0.002 && pocRel < 0.025) structRaw += 0.16;
    else if (pocRel < -0.002 && pocRel > -0.025) structRaw -= 0.16;
  }

  if (input.geometry?.srZones && input.geometry.srZones.length > 0 && price > 0) {
    const supTouch = input.geometry.srZones.find(
      (z) => z.kind === 'SUPPORT' && price >= z.low * 0.995 && price <= z.high * 1.006
    );
    const resTouch = input.geometry.srZones.find(
      (z) => z.kind === 'RESISTANCE' && price >= z.low * 0.994 && price <= z.high * 1.005
    );
    if (supTouch) structRaw += 0.18;
    if (resTouch) structRaw -= 0.18;
  }
  structRaw = clip1(structRaw);

  // 6) DERIVATIVES FAMILY (Funding Z-score contrarian, OI-Price regime, Top-Trader ratio, Taker & L2 depth)
  let derivRaw = 0;
  let derivConf = 0;
  let derivMembers = 0;
  if (input.derivatives) {
    const d = input.derivatives;
    derivMembers++;
    const fundComp = Math.abs(d.fundingZScore) >= 1.2 ? clip1(-d.fundingZScore / 3.0) : 0;
    const takerComp = clip1((d.takerBuySellRatio - 1) * 1.6);
    const imbHealthy = d.spreadBps !== undefined && d.spreadBps <= NEXUS_CONFIG.vetoes.maxSpreadBps;
    const imbComp = imbHealthy ? clip1(d.bidAskImbalance * 1.5) : 0;

    let oiComp = 0;
    if (Math.abs(d.openInterestDeltaPct) >= 0.8) {
      derivMembers++;
      const priceUp = price > (input.close[Math.max(0, i - 1)] || price);
      if (d.openInterestDeltaPct > 0) {
        oiComp = priceUp ? 0.45 : -0.45; // Fresh long or short buildup
      } else {
        oiComp = priceUp ? 0.18 : -0.18; // Covering / unwinding
      }
    }

    let topTraderComp = 0;
    if (d.topTraderPositionRatio && d.topTraderPositionRatio !== 1) {
      derivMembers++;
      topTraderComp = clip1((d.topTraderPositionRatio - 1) * 1.1);
    }

    derivRaw = clip1(
      fundComp * 0.28 +
        takerComp * 0.26 +
        imbComp * 0.2 +
        oiComp * 0.16 +
        topTraderComp * 0.1
    );
    derivConf = imbHealthy ? 0.92 : 0.72;
  }

  // 7) CONTEXT FAMILY (HTF 4H + 1D alignment, Macro intelligence, RS vs BTC, Whale G-layer)
  let ctxRaw = 0;
  let ctxCount = 0;
  const htf4 = input.htfDir4H === 'AL' ? 1 : input.htfDir4H === 'SAT' ? -1 : 0;
  const htf1 = input.htfDir1D === 'AL' ? 1 : input.htfDir1D === 'SAT' ? -1 : 0;
  ctxRaw += (htf4 * 0.45 + htf1 * 0.55) * 0.48;
  ctxCount++;

  if (input.macro?.intelligence) {
    const macroDir = (input.macro.intelligence.macroScore - 50) / 50;
    ctxRaw += clip1(macroDir) * 0.28;
    ctxCount++;
  }
  if (input.rsVsBtc !== null && input.symbol !== 'BTCUSDT') {
    ctxRaw += clip1(input.rsVsBtc / 15) * 0.14;
    ctxCount++;
  }
  if (input.onChain?.sopr !== undefined || input.onChain?.mvrvZScore !== undefined) {
    const soprBias = input.onChain?.sopr !== undefined ? clip1((input.onChain.sopr - 1.0) * 14) : 0;
    const mvrvBias =
      input.onChain?.mvrvZScore !== undefined
        ? input.onChain.mvrvZScore >= 3.2
          ? -0.35
          : input.onChain.mvrvZScore <= 0.6
          ? 0.35
          : 0
        : 0;
    ctxRaw += clip1(soprBias * 0.6 + mvrvBias * 0.4) * 0.16;
    ctxCount++;
  }
  ctxRaw = clip1(ctxRaw);
  const ctxConf = Math.min(1, 0.55 + ctxCount * 0.12);

  const specs: Array<{
    family: EvidenceFamilyName;
    score: number;
    conf: number;
    corr: number;
    members: number;
    summary: string;
  }> = [
    {
      family: 'Trend',
      score: trendRaw,
      conf: Number((0.65 + trendAgreement * 0.35).toFixed(2)),
      corr: 0.58,
      members: 5,
      summary: `ST:${stVote > 0 ? 'AL' : 'SAT'} · UT:${utVote > 0 ? 'AL' : 'SAT'} · EMA:${emaStack >= 0 ? 'Üst' : 'Alt'}`,
    },
    {
      family: 'Momentum',
      score: momentumRaw,
      conf: Number(momCorrPenalty.toFixed(2)),
      corr: momMaxCorr,
      members: 7,
      summary: `RSI:${(input.rsi[i] || 50).toFixed(1)} · STC:${(input.stcVal[i] || 50).toFixed(0)} · r=${momMaxCorr.toFixed(2)}`,
    },
    {
      family: 'Flow',
      score: flowRaw,
      conf: flowConf,
      corr: 0.45,
      members: 4,
      summary: `${input.hasRealTakerFlow ? 'Gerçek Taker' : 'OHLC Proxy'} · CMF:${(input.cmf[i] || 0).toFixed(2)}`,
    },
    {
      family: 'Regime',
      score: regimeRaw,
      conf: Number(regimeConf.toFixed(2)),
      corr: 0.35,
      members: 3,
      summary: `ADX:${input.adx.toFixed(1)} · Chop:${input.chop.toFixed(1)} · RVOL:${input.rvol.toFixed(2)}x`,
    },
    {
      family: 'Structure',
      score: structRaw,
      conf: input.geometry?.fib ? 0.88 : 0.68,
      corr: 0.3,
      members: structMembers,
      summary: input.geometry?.geometryPatternLabel || 'NW, SMC & S/R Bandı',
    },
    {
      family: 'Derivatives',
      score: derivRaw,
      conf: derivConf,
      corr: 0.25,
      members: derivMembers,
      summary: input.derivatives
        ? `FZ:${input.derivatives.fundingZScore.toFixed(2)} · OIΔ:${input.derivatives.openInterestDeltaPct.toFixed(1)}% · Taker:${input.derivatives.takerBuySellRatio.toFixed(2)}`
        : 'Türev verisi yok (unknown)',
    },
    {
      family: 'Context',
      score: ctxRaw,
      conf: Number(ctxConf.toFixed(2)),
      corr: 0.32,
      members: ctxCount,
      summary: `4H:${input.htfDir4H} · 1D:${input.htfDir1D}`,
    },
  ];

  let weightedScoreSum = 0;
  let totalWeight = 0;
  const activeWeights: number[] = [];

  const families: EvidenceFamilyVote[] = specs.map((s) => {
    const bw = baseW[s.family];
    const effW = Number((bw * s.conf).toFixed(3));
    if (s.conf > 0 && Math.abs(s.score) >= 0.08) {
      activeWeights.push(effW);
    }
    weightedScoreSum += s.score * effW;
    totalWeight += effW;
    return {
      family: s.family,
      score: Number(s.score.toFixed(3)),
      confidence: s.conf,
      weight: bw,
      effectiveWeight: effW,
      intraFamilyMaxCorr: s.corr,
      vote: toVote(s.score),
      memberCount: s.members,
      summary: s.summary,
    };
  });

  const rawDirectionScore = totalWeight > 0 ? clip1(weightedScoreSum / totalWeight) : 0;
  const nEff = computeEffectiveSampleSize(activeWeights);
  // Strength score 0..100 represents signal intensity WITHOUT claiming calibrated probability
  const strengthScore = Math.round(
    Math.max(10, Math.min(98, Math.abs(rawDirectionScore) * 68 + Math.min(1, nEff / 6.2) * 30))
  );

  return {
    families,
    nEff,
    maxIntraCorr: momMaxCorr,
    rawDirectionScore,
    strengthScore,
  };
}
