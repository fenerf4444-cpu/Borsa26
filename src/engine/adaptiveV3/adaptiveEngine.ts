import {
  NEXUS_CONFIG,
  checkMacroEventWindow,
  getConfigHash,
  hashSignalInputs,
} from '../../config/nexusConfig';
import {
  AdaptiveV3Assessment,
  AutoChartGeometry,
  Candle,
  DerivativesData,
  DualEngineComparison,
  MacroData,
  NexusFeatureFlags,
  OnChainWhaleData,
  ProbabilityCalibrationModel,
  SignalAssessment,
  SignalClass,
  Timeframe,
  TrendDirection,
  VetoGateResult,
} from '../../types/nexus';
import { evaluateEvidenceFamilies } from './evidenceFamilies';
import {
  calcCausalHourOfWeekRvol,
  calcCausalNW,
  calcCausalParkinsonRatio,
  causalRollingZ,
} from './normalization';
import {
  computeExpectedValueR,
  computeVariableCostR,
  predictCalibratedProbability,
} from './probabilityModel';
import {
  calcADX,
  calcATR,
  calcBollinger,
  calcCMF,
  calcCVD,
  calcChoppiness,
  calcConnorsRSI,
  calcEMA,
  calcHullSuite,
  calcKaufmanER,
  calcMACD,
  calcOBV,
  calcParkinsonVolatility,
  calcRSI,
  calcSSLHybrid,
  calcSupertrend,
  calcUTBot,
  calcWaveTrend,
  candlesToArrays,
} from '../indicators';
import { computeQQEMod, computeSchaffTrendCycle } from '../quantumOscillators';
import { computeTdiPro } from '../tdiPro';

export interface AdaptiveV3Context {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  candles1D?: Candle[];
  derivatives?: DerivativesData | null;
  onChain?: OnChainWhaleData | null;
  macro?: MacroData | null;
  geometry?: AutoChartGeometry | null;
  htfDir4H: TrendDirection;
  htfDir1D: TrendDirection;
  rsVsBtc: number | null;
  wallVeto: boolean;
  layerGVeto: boolean;
  riskPerTradePct: number;
  featureFlags: NexusFeatureFlags;
  calibrationModel?: ProbabilityCalibrationModel | null;
  legacyBaseline: SignalAssessment;
  nowMs?: number;
}

function tfToHours(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 1 / 60;
    case '5m':
      return 5 / 60;
    case '15m':
      return 0.25;
    case '30m':
      return 0.5;
    case '1h':
      return 1;
    case '4h':
      return 4;
    case '1d':
      return 24;
    case '1w':
      return 168;
  }
}

export function evaluateAdaptiveV3(ctx: AdaptiveV3Context): AdaptiveV3Assessment {
  const nowMs = ctx.nowMs ?? Date.now();
  const candles = ctx.candles;
  const n = candles.length;
  const lastBar = n > 0 ? candles[n - 1] : null;
  const isPreview = Boolean(lastBar && !lastBar.isClosed);

  // Strictly choose the latest CLOSED bar index for signal generation
  let evalIdx = -1;
  for (let i = n - 1; i >= 0; i--) {
    if (candles[i].isClosed) {
      evalIdx = i;
      break;
    }
  }
  if (evalIdx < 0 && n > 0) evalIdx = n - 1;

  const mandatoryDataOk =
    n >= NEXUS_CONFIG.causalWindows.minClosedBarsRequired &&
    evalIdx >= NEXUS_CONFIG.causalWindows.minClosedBarsRequired - 1 &&
    candles[evalIdx] !== undefined &&
    Number.isFinite(candles[evalIdx].close) &&
    candles[evalIdx].close > 0 &&
    Number.isFinite(candles[evalIdx].high) &&
    Number.isFinite(candles[evalIdx].low);

  const configHash = getConfigHash();
  const asOfUTC = new Date((candles[evalIdx]?.time || Math.floor(nowMs / 1000)) * 1000).toISOString();

  if (!mandatoryDataOk) {
    const gate10: VetoGateResult = {
      gateNumber: 10,
      code: 'NO_TRADE_DATA',
      label: 'Kapı 10 · Zorunlu Veri',
      passed: false,
      vetoed: true,
      detail: `Yetersiz/hatalı kapanmış mum verisi (${n}/${NEXUS_CONFIG.causalWindows.minClosedBarsRequired})`,
    };
    return {
      action: 'BEKLE',
      finalClass: 'NÖTR',
      strengthScore: 0,
      directionalBiasScore: 50,
      calibratedProbPct: null,
      probCiLow: null,
      probCiHigh: null,
      probLabel: 'VERİ YOK (NO_TRADE_DATA)',
      nEff: 0,
      intraFamilyMaxCorr: 0,
      families: [],
      vetoes: [gate10],
      vetoActive: true,
      vetoReasons: [gate10.code],
      costEstR: 0,
      grossRR: 0,
      netRR: 0,
      evR: null,
      positionRiskPct: 0,
      kellyFraction: 0,
      macroRegime: ctx.macro?.intelligence?.regimeCode || 'MIXED',
      isPreview,
      dataQuality: 0,
      auditRecord: {
        eventId: `v3-${ctx.symbol}-${ctx.timeframe}-nodata`,
        asOfUTC,
        strategyVersion: NEXUS_CONFIG.strategyVersion,
        configHash,
        inputHash: hashSignalInputs({ symbol: ctx.symbol, tf: ctx.timeframe, n }),
        sourceQuality: 0,
        setupId: 'NO_TRADE_DATA',
        reasonCodes: ['NO_TRADE_DATA'],
        invalidation: 'Zorunlu OHLCV borsa verisi bekleniyor',
      },
    };
  }

  // Evaluate strictly on slice [0 .. evalIdx] so future/unclosed bars cannot touch causal indicators
  const closedSlice = candles.slice(0, evalIdx + 1);
  const arr = candlesToArrays(closedSlice);
  const idx = closedSlice.length - 1;
  const price = arr.close[idx];

  const ema21 = calcEMA(arr.close, 21);
  const ema50 = calcEMA(arr.close, 50);
  const ema200 = calcEMA(arr.close, 200);
  const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3.0);
  const ut = calcUTBot(arr.high, arr.low, arr.close, 1.8, 10, 3);
  const hull = calcHullSuite(arr.close, NEXUS_CONFIG.indicators.hullSuite.period);
  const ssl = calcSSLHybrid(arr.high, arr.low, arr.close, NEXUS_CONFIG.indicators.sslHybrid.period);
  const rsi = calcRSI(arr.close, NEXUS_CONFIG.indicators.rsi.period);
  const crsi = calcConnorsRSI(arr.close, 3, 2, 100);
  const macd = calcMACD(arr.close, 12, 26, 9);
  const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
  const stc = computeSchaffTrendCycle(closedSlice, arr);
  const qqe = computeQQEMod(closedSlice, arr);
  const tdi = computeTdiPro(closedSlice, arr);
  const obv = calcOBV(arr.close, arr.volume);
  const obvEma = calcEMA(obv, 10);
  const cmf = calcCMF(arr.high, arr.low, arr.close, arr.volume, 20);
  const cvd = calcCVD(arr.volume, arr.takerBuy).cvd;
  const adx = calcADX(arr.high, arr.low, arr.close, 14);
  const chop = calcChoppiness(arr.high, arr.low, arr.close, 14);
  const er = calcKaufmanER(arr.close, 10);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const park = calcParkinsonVolatility(arr.high, arr.low, 20);
  const nw = calcCausalNW(
    arr.high,
    arr.low,
    arr.close,
    NEXUS_CONFIG.defaultParams.nwBandwidth,
    NEXUS_CONFIG.defaultParams.nwMultiplier,
    NEXUS_CONFIG.causalWindows.nwMaxKernelLookback
  );

  const hasRealTakerFlow = closedSlice.slice(-10).some((c) => c.hasRealTakerFlow === true);
  const causalRvol = calcCausalHourOfWeekRvol(arr.time, arr.volume, idx, 20);
  const parkRatio = calcCausalParkinsonRatio(park, idx, NEXUS_CONFIG.indicators.parkinson.baselineWindow);
  const atrZ = causalRollingZ(atr, idx, NEXUS_CONFIG.causalWindows.zScoreLookback);
  const bb = calcBollinger(arr.close, NEXUS_CONFIG.indicators.bollinger.period, NEXUS_CONFIG.indicators.bollinger.mult);

  const stcArr = new Float64Array(closedSlice.length);
  const qqeArr = new Float64Array(closedSlice.length);
  const tdiPlArr = new Float64Array(closedSlice.length);
  const tdiTslArr = new Float64Array(closedSlice.length);
  for (let k = 0; k < closedSlice.length; k++) {
    stcArr[k] = stc.series[k]?.stc ?? 50;
    qqeArr[k] = qqe.series[k]?.hist ?? 0;
    tdiPlArr[k] = tdi.series[k]?.rsiPl ?? 50;
    tdiTslArr[k] = tdi.series[k]?.tsl ?? 50;
  }

  const hullTrendNum = new Float64Array(closedSlice.length);
  const sslHlvNum = new Float64Array(closedSlice.length);
  for (let k = 0; k < closedSlice.length; k++) {
    hullTrendNum[k] = hull.trend[k] || 1;
    sslHlvNum[k] = ssl.hlv[k] || 1;
  }

  const evalFam = evaluateEvidenceFamilies({
    evalIdx: idx,
    open: arr.open,
    high: arr.high,
    low: arr.low,
    close: arr.close,
    ema21,
    ema50,
    ema200,
    supertrendDir: st.direction,
    utBotDir: ut.direction,
    hullDir: hullTrendNum,
    sslDir: sslHlvNum,
    rsi,
    crsi,
    macdHist: macd.hist,
    wt1: wt.wt1,
    wt2: wt.wt2,
    stcVal: stcArr,
    qqeHist: qqeArr,
    tdiPl: tdiPlArr,
    tdiTsl: tdiTslArr,
    obv,
    obvEma,
    cmf,
    cvd,
    hasRealTakerFlow,
    rvol: causalRvol,
    adx: adx.adx[idx] || 0,
    chop: chop[idx] ?? 50,
    er: er[idx] || 0,
    sqzOn: ctx.legacyBaseline.keyMetrics.choppiness > 58,
    sqzVal: macd.hist[idx] || 0,
    geometry: ctx.geometry ?? null,
    smcZones: ctx.legacyBaseline.smcZones,
    poc: ctx.legacyBaseline.keyMetrics.poc,
    nwLower: nw.lower[idx] || price * 0.98,
    nwUpper: nw.upper[idx] || price * 1.02,
    nwMid: nw.mid[idx] || price,
    derivatives: ctx.derivatives,
    onChain: ctx.onChain,
    macro: ctx.macro,
    htfDir4H: ctx.htfDir4H,
    htfDir1D: ctx.htfDir1D,
    rsVsBtc: ctx.rsVsBtc,
    symbol: ctx.symbol,
  });

  const dir: TrendDirection =
    evalFam.rawDirectionScore >= 0.14 ? 'AL' : evalFam.rawDirectionScore <= -0.14 ? 'SAT' : 'NÖTR';
  const directionalBiasScore = Math.round(Math.max(0, Math.min(100, 50 + evalFam.rawDirectionScore * 50)));

  // Calibration gating
  const calPred = predictCalibratedProbability(
    ctx.calibrationModel,
    evalFam.strengthScore,
    ctx.featureFlags.requireCalibrationForProb
  );

  // Compute variable costs & EV_R
  const slDist = Math.max(atr[idx] * NEXUS_CONFIG.defaultParams.atrMultiplier, price * 0.004);
  const slPrice = dir === 'SAT' ? price + slDist : price - slDist;
  const atrPct = price > 0 ? (atr[idx] / price) * 100 : 1;
  const costEstR = computeVariableCostR(price, slPrice, atrPct, 12, tfToHours(ctx.timeframe));
  const grossRR = Math.max(0, ctx.legacyBaseline.tradePlan.riskReward || 1.8);
  const netRR = Number(Math.max(0, grossRR - costEstR).toFixed(2));
  const evR =
    calPred.prob !== null ? computeExpectedValueR(calPred.prob, grossRR, costEstR) : null;

  // Compute 1D RSI for Chasing-Trap veto (Gate 11)
  let rsi1d = rsi[idx] ?? 50;
  let bbLower1d = bb.lower[idx] ?? price * 0.95;
  let bbUpper1d = bb.upper[idx] ?? price * 1.05;
  let price1d = price;
  if (ctx.candles1D && ctx.candles1D.length >= 30) {
    let lastClosed1d = ctx.candles1D.length - 1;
    while (lastClosed1d > 0 && !ctx.candles1D[lastClosed1d].isClosed) lastClosed1d--;
    const closed1dSlice = ctx.candles1D.slice(0, lastClosed1d + 1);
    if (closed1dSlice.length >= 30) {
      const arr1d = candlesToArrays(closed1dSlice);
      const r1d = calcRSI(arr1d.close, 14);
      const b1d = calcBollinger(arr1d.close, 20, 2);
      const k1 = arr1d.close.length - 1;
      rsi1d = r1d[k1] ?? rsi1d;
      bbLower1d = b1d.lower[k1] ?? bbLower1d;
      bbUpper1d = b1d.upper[k1] ?? bbUpper1d;
      price1d = arr1d.close[k1];
    }
  }

  // Quality score across available inputs
  const famActiveQuality =
    evalFam.families.reduce((acc, f) => acc + f.confidence, 0) / Math.max(1, evalFam.families.length);
  const dataQuality = Number(Math.max(0, Math.min(1, famActiveQuality)).toFixed(2));

  // Strict Boolean Vetoes (Gates 1..11)
  const adxVal = adx.adx[idx] || 0;
  const chopVal = chop[idx] ?? 50;
  const spreadBps = ctx.derivatives?.spreadBps;
  const macroEv = checkMacroEventWindow(nowMs);

  const vetoes: VetoGateResult[] = [
    {
      gateNumber: 1,
      code: 'REGIME_CHOP',
      label: 'Kapı 1 · Rejim / Testere',
      passed: !(chopVal > NEXUS_CONFIG.indicators.choppiness.chopVetoThreshold || (chopVal > 55.8 && adxVal < 23)),
      vetoed: chopVal > NEXUS_CONFIG.indicators.choppiness.chopVetoThreshold || (chopVal > 55.8 && adxVal < 23),
      detail: `Chop ${chopVal.toFixed(1)} · ADX ${adxVal.toFixed(1)}`,
    },
    {
      gateNumber: 2,
      code: 'VOL_SHOCK',
      label: 'Kapı 2 · Volatilite Şoku',
      passed: !(atrZ.status === 'ok' && Math.abs(atrZ.rz) > NEXUS_CONFIG.vetoes.maxVolSigmaZ) && parkRatio.ratio <= 2.9,
      vetoed: (atrZ.status === 'ok' && Math.abs(atrZ.rz) > NEXUS_CONFIG.vetoes.maxVolSigmaZ) || parkRatio.ratio > 2.9,
      detail: `Parkinson ×${parkRatio.ratio.toFixed(2)} · ATR z:${atrZ.rz.toFixed(2)}`,
    },
    {
      gateNumber: 3,
      code: 'LIQUIDITY_RVOL',
      label: 'Kapı 3 · Saatlik Likidite (RVOL)',
      passed: causalRvol >= NEXUS_CONFIG.vetoes.minRvol,
      vetoed: causalRvol < NEXUS_CONFIG.vetoes.minRvol,
      detail: `RVOL ${causalRvol.toFixed(2)}x (min ${NEXUS_CONFIG.vetoes.minRvol}x)`,
    },
    {
      gateNumber: 4,
      code: 'SPREAD_LIMIT',
      label: 'Kapı 4 · L2 Spread Limiti',
      passed: spreadBps === undefined || spreadBps <= NEXUS_CONFIG.vetoes.maxSpreadBps,
      vetoed: spreadBps !== undefined && spreadBps > NEXUS_CONFIG.vetoes.maxSpreadBps,
      detail: spreadBps !== undefined ? `${spreadBps.toFixed(1)} bps` : 'Bilinmiyor (unknown)',
    },
    {
      gateNumber: 5,
      code: 'HTF_HARD_CONTRA',
      label: 'Kapı 5 · HTF Tam Çelişki',
      passed:
        dir === 'NÖTR' ||
        !(
          (dir === 'AL' && ctx.htfDir4H === 'SAT' && ctx.htfDir1D === 'SAT' && evalFam.strengthScore < 76) ||
          (dir === 'SAT' && ctx.htfDir4H === 'AL' && ctx.htfDir1D === 'AL' && evalFam.strengthScore < 76)
        ),
      vetoed:
        dir !== 'NÖTR' &&
        ((dir === 'AL' && ctx.htfDir4H === 'SAT' && ctx.htfDir1D === 'SAT' && evalFam.strengthScore < 76) ||
          (dir === 'SAT' && ctx.htfDir4H === 'AL' && ctx.htfDir1D === 'AL' && evalFam.strengthScore < 76)),
      detail: `4H ${ctx.htfDir4H} · 1D ${ctx.htfDir1D}`,
    },
    {
      gateNumber: 6,
      code: 'ORDERBOOK_WALL',
      label: 'Kapı 6 · Karşıt Emir Defteri Duvarı',
      passed: !ctx.wallVeto,
      vetoed: ctx.wallVeto,
      detail: ctx.wallVeto ? 'Kalın karşıt duvar tespit edildi' : 'Engel yok',
    },
    {
      gateNumber: 7,
      code: 'ONCHAIN_EXTREME',
      label: 'Kapı 7 · On-Chain / Balina Anomalisi',
      passed: !ctx.layerGVeto,
      vetoed: ctx.layerGVeto,
      detail: ctx.layerGVeto ? 'G-Katmanı ekstrem akış vetosu' : 'Normal / Destekleyici',
    },
    {
      gateNumber: 8,
      code: 'MACRO_EVENT_WINDOW',
      label: 'Kapı 8 · Makro Takvim Penceresi',
      passed: !macroEv.active,
      vetoed: macroEv.active,
      detail: macroEv.active ? `${macroEv.eventLabel} (${macroEv.minutesDelta} dk)` : 'Takvim temiz',
    },
    {
      gateNumber: 9,
      code: 'LOW_INDEPENDENT_EVIDENCE',
      label: 'Kapı 9 · Bağımsız Kanıt (N_eff)',
      passed: evalFam.nEff >= NEXUS_CONFIG.evidenceFamilies.minEffectiveN,
      vetoed: evalFam.nEff < NEXUS_CONFIG.evidenceFamilies.minEffectiveN,
      detail: `N_eff=${evalFam.nEff.toFixed(2)} (min ${NEXUS_CONFIG.evidenceFamilies.minEffectiveN})`,
    },
    {
      gateNumber: 10,
      code: 'NO_TRADE_DATA',
      label: 'Kapı 10 · Veri Bütünlüğü',
      passed: dataQuality >= NEXUS_CONFIG.vetoes.minDataQuality,
      vetoed: dataQuality < NEXUS_CONFIG.vetoes.minDataQuality,
      detail: `Kalite q=${dataQuality.toFixed(2)} (min ${NEXUS_CONFIG.vetoes.minDataQuality})`,
    },
    {
      gateNumber: 11,
      code: 'CHASING_TRAP_VETO',
      label: 'Kapı 11 · Aşırı Uzama / Kovalamama',
      passed: !(
        (dir === 'SAT' && rsi1d <= NEXUS_CONFIG.vetoes.chasingRsiLow && price1d <= bbLower1d * 1.005) ||
        (dir === 'AL' && rsi1d >= NEXUS_CONFIG.vetoes.chasingRsiHigh && price1d >= bbUpper1d * 0.995)
      ),
      vetoed:
        (dir === 'SAT' && rsi1d <= NEXUS_CONFIG.vetoes.chasingRsiLow && price1d <= bbLower1d * 1.005) ||
        (dir === 'AL' && rsi1d >= NEXUS_CONFIG.vetoes.chasingRsiHigh && price1d >= bbUpper1d * 0.995),
      detail: `1D RSI=${rsi1d.toFixed(1)} · BB Alt/Üst kovalamama`,
    },
  ];

  // Cost/EV gate when calibrated
  const evFailed = evR !== null && evR <= 0;
  if (evFailed) {
    vetoes.push({
      gateNumber: 12,
      code: 'NEGATIVE_POST_COST_EV',
      label: 'EV Maliyet Kapısı',
      passed: false,
      vetoed: true,
      detail: `Masraf sonrası EV_R=${evR.toFixed(2)} ≤ 0 (Cost=${costEstR.toFixed(2)}R)`,
    });
  }

  const vetoReasons = vetoes.filter((v) => v.vetoed).map((v) => v.code);
  const vetoActive = vetoReasons.length > 0;

  let action: 'AL' | 'SAT' | 'BEKLE' = 'BEKLE';
  let finalClass: SignalClass = 'NÖTR';
  if (!vetoActive && dir !== 'NÖTR' && evalFam.strengthScore >= NEXUS_CONFIG.vetoes.minConfidenceUnscaled) {
    action = dir;
    if (dir === 'AL') {
      finalClass = evalFam.strengthScore >= 80 && ctx.htfDir4H === 'AL' ? 'GÜÇLÜ AL' : 'AL';
    } else {
      finalClass = evalFam.strengthScore >= 80 && ctx.htfDir4H === 'SAT' ? 'GÜÇLÜ SAT' : 'SAT';
    }
  } else if (!vetoActive && dir !== 'NÖTR' && evalFam.strengthScore >= 52) {
    finalClass = dir === 'AL' ? 'ERKEN AL' : 'ERKEN SAT';
    action = 'BEKLE';
  }

  // Risk & fractional Kelly sizing capped strictly at NEXUS_CONFIG.risk.maxRiskPct
  const pForKelly = calPred.prob ?? 0.5;
  const bOdds = Math.max(0.5, netRR);
  const rawKelly = calPred.calibrated ? Math.max(0, (pForKelly * (bOdds + 1) - 1) / bOdds) : 0;
  const kellyFraction = Number(Math.min(NEXUS_CONFIG.risk.kellyFractionCap, rawKelly * 0.25).toFixed(4));

  let posRiskPct = Math.min(ctx.riskPerTradePct || NEXUS_CONFIG.risk.defaultRiskPct, NEXUS_CONFIG.risk.maxRiskPct);
  const isEarlyOrCounter =
    finalClass === 'ERKEN AL' ||
    finalClass === 'ERKEN SAT' ||
    (dir === 'AL' && ctx.htfDir1D === 'SAT') ||
    (dir === 'SAT' && ctx.htfDir1D === 'AL');
  if (ctx.featureFlags.halfSizeEarlyCounterTrend && isEarlyOrCounter) {
    posRiskPct *= NEXUS_CONFIG.risk.earlyCounterTrendSizeMult;
  }
  if (ctx.symbol !== 'BTCUSDT' && ctx.macro?.intelligence?.regimeCode === 'RISK_OFF') {
    posRiskPct *= NEXUS_CONFIG.risk.btcBetaHaircutThreshold;
  }
  if (action === 'BEKLE' && !finalClass.startsWith('ERKEN')) {
    posRiskPct = 0;
  }
  posRiskPct = Number(Math.min(NEXUS_CONFIG.risk.maxRiskPct, Math.max(0, posRiskPct)).toFixed(3));

  const reasonCodes = [
    ...evalFam.families.filter((f) => f.vote === dir && dir !== 'NÖTR').map((f) => `${f.family.toUpperCase()}_${f.vote}`),
    ...vetoReasons,
  ];
  const inputHash = hashSignalInputs({
    symbol: ctx.symbol,
    tf: ctx.timeframe,
    barTime: closedSlice[idx].time,
    close: price,
    nEff: evalFam.nEff,
    strength: evalFam.strengthScore,
    vetoes: vetoReasons,
  });

  return {
    action,
    finalClass,
    strengthScore: evalFam.strengthScore,
    directionalBiasScore,
    calibratedProbPct: calPred.probPct,
    probCiLow: calPred.ciLowPct,
    probCiHigh: calPred.ciHighPct,
    probLabel: calPred.label,
    nEff: evalFam.nEff,
    intraFamilyMaxCorr: evalFam.maxIntraCorr,
    families: evalFam.families,
    vetoes,
    vetoActive,
    vetoReasons,
    costEstR,
    grossRR: Number(grossRR.toFixed(2)),
    netRR,
    evR,
    positionRiskPct: posRiskPct,
    kellyFraction,
    macroRegime: ctx.macro?.intelligence?.regimeCode || 'MIXED',
    isPreview,
    dataQuality,
    auditRecord: {
      eventId: `v3-${ctx.symbol}-${ctx.timeframe}-${closedSlice[idx].time}`,
      asOfUTC,
      strategyVersion: NEXUS_CONFIG.strategyVersion,
      configHash,
      inputHash,
      sourceQuality: dataQuality,
      setupId: `${finalClass}_${ctx.legacyBaseline.regime}`,
      reasonCodes,
      invalidation:
        dir === 'AL'
          ? `Fiyat $${slPrice.toFixed(price >= 10 ? 2 : 4)} altına kapanırsa iptal`
          : dir === 'SAT'
          ? `Fiyat $${slPrice.toFixed(price >= 10 ? 2 : 4)} üstüne kapanırsa iptal`
          : 'Tetikleyici / veto kalkışı bekleniyor',
    },
  };
}

export function buildDualEngineComparison(
  legacy: SignalAssessment,
  adaptiveV3: AdaptiveV3Assessment
): DualEngineComparison {
  const legacyAction: 'AL' | 'SAT' | 'BEKLE' =
    legacy.finalClass === 'GÜÇLÜ AL' || legacy.finalClass === 'AL'
      ? 'AL'
      : legacy.finalClass === 'GÜÇLÜ SAT' || legacy.finalClass === 'SAT'
      ? 'SAT'
      : 'BEKLE';

  const diffReasons: string[] = [];
  if (legacyAction !== adaptiveV3.action) {
    diffReasons.push(`Karar farkı: v1=${legacyAction} vs v3=${adaptiveV3.action}`);
  }
  if (adaptiveV3.vetoActive) {
    diffReasons.push(`v3 Veto: ${adaptiveV3.vetoReasons.join(', ')}`);
  }
  if (adaptiveV3.calibratedProbPct === null) {
    diffReasons.push('v3 OOS kalibrasyon yok → % olasılık yerine GÜÇ gösterilir');
  }
  if (adaptiveV3.costEstR > 0.15) {
    diffReasons.push(`v3 Değişken maliyet=${adaptiveV3.costEstR.toFixed(2)}R (Net R:R ${adaptiveV3.netRR})`);
  }

  return {
    legacyV1: {
      action: legacyAction,
      finalClass: legacy.finalClass,
      confidence: legacy.confidence,
      unifiedScore: legacy.unifiedScore,
      riskReward: legacy.tradePlan.riskReward,
    },
    adaptiveV3,
    agreement: legacyAction === adaptiveV3.action,
    diffReasons,
  };
}
