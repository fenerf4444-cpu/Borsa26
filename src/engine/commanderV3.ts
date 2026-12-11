import { isCalibrationModelTrusted } from './adaptiveV3/probabilityModel';
import { evaluateInvariantCore, INVARIANT_CORE_HASH } from '../../server/intelligence/invariantCore';
import { checkMacroEventWindow, getConfigHash, NEXUS_CONFIG } from '../config/nexusConfig';
import {
  AdaptiveV3Assessment,
  CommanderV3Assessment,
  CommanderV3ClassLabel,
  CommanderV3GateItem,
  CommanderV3RegimeCode,
  CommanderV3SetupFamily,
  DerivativesData,
  DirectionalEvidenceSummary,
  MarketRegime,
  ProbabilityCalibrationModel,
  SignalClass,
  Timeframe,
  TradePlan,
  TrendDirection,
} from '../types/nexus';
import { ChartReadout } from './chartReadout';
import { ScoreboardMetrics } from './outcomeResolver';
import { wilsonInterval } from './stats';

export interface CommanderV3Input {
  symbol: string;
  timeframe: Timeframe;
  action: 'AL' | 'SAT' | 'BEKLE';
  finalClass: SignalClass;
  confidence: number;
  regime: MarketRegime;
  htfAligned: boolean;
  htfDir4H: TrendDirection;
  htfDir1D: TrendDirection;
  rvol: number;
  atr: number;
  tradePlan: TradePlan;
  chartReadout: ChartReadout;
  directionalEvidence?: DirectionalEvidenceSummary;
  adaptiveV3?: AdaptiveV3Assessment;
  calibrationModel?: ProbabilityCalibrationModel | null;
  derivatives?: DerivativesData | null;
  macroStatus?: 'GÜÇLENDİRİCİ' | 'VETO' | 'NÖTR';
  macroNote?: string;
  layerGVeto?: boolean;
  scoreboard?: ScoreboardMetrics | null;
  shadowModeOverride?: boolean;
  nowMs?: number;
}

export function routeCommanderRegime(params: {
  regime: MarketRegime;
  trendDir: ChartReadout['trend']['dir'];
  rvol: number;
  spreadBps?: number;
}): CommanderV3RegimeCode {
  if (
    params.rvol < NEXUS_CONFIG.vetoes.minRvol ||
    (params.spreadBps !== undefined && params.spreadBps > NEXUS_CONFIG.vetoes.maxSpreadBps)
  ) {
    return 'LOW_LIQUIDITY';
  }
  if (params.regime === 'CHOP') return 'CHOP';
  if (params.regime === 'EXPANSION') return 'EXPANSION_SHOCK';
  if (params.regime === 'RANGE') return 'RANGE';
  if (params.trendDir === 'UP') return 'TREND_UP';
  if (params.trendDir === 'DOWN') return 'TREND_DOWN';
  return 'RANGE';
}

export function selectSetupFamily(
  regimeCode: CommanderV3RegimeCode,
  readout: ChartReadout
): CommanderV3SetupFamily {
  if (regimeCode === 'CHOP' || regimeCode === 'LOW_LIQUIDITY') return 'NONE';
  if (regimeCode === 'RANGE') {
    const hasSweep = readout.events.some((e) => e.type === 'SWEEP_RECLAIM');
    return hasSweep || readout.candles.some((c) => c.validContext)
      ? 'ZONE_REJECTION_SWEEP'
      : 'NONE';
  }
  if (regimeCode === 'TREND_UP' || regimeCode === 'TREND_DOWN') {
    const hasBreak = readout.events.some((e) => e.type === 'BREAKOUT_CLOSE' || e.type === 'RETEST_HOLD');
    if (hasBreak) return 'BREAKOUT_RETEST';
    return 'PULLBACK_CONTINUATION';
  }
  if (regimeCode === 'EXPANSION_SHOCK') {
    return readout.events.some((e) => e.type === 'BREAKOUT_CLOSE')
      ? 'BREAKOUT_RETEST'
      : 'NONE';
  }
  return 'NONE';
}

export function evaluateCommanderV3(input: CommanderV3Input): CommanderV3Assessment {
  const cfgHash = getConfigHash();
  const readout = input.chartReadout;
  const adaptive = input.adaptiveV3;
  const spreadBps = input.derivatives?.spreadBps;
  const regimeCode = routeCommanderRegime({
    regime: input.regime,
    trendDir: readout.trend.dir,
    rvol: input.rvol,
    spreadBps,
  });

  const setupFamily = selectSetupFamily(regimeCode, readout);
  const dataQuality = adaptive?.dataQuality ?? (readout.status === 'COMPUTED' ? 0.72 : 0.3);
  const netRR = adaptive?.netRR ?? Math.max(0, Number((input.tradePlan.riskReward - 0.08).toFixed(2)));
  const costEstR = adaptive?.costEstR ?? 0.08;
  const calModel = input.calibrationModel;

  // Calibration metrics (honest gating: never report calibrated P unless Brier beats baseline and n >= minCalibrationSamples)
  const calSampleCount = calModel?.sampleCount ?? 0;
  const calibrated = Boolean(
    calModel &&
      calSampleCount >= NEXUS_CONFIG.calibration.minCalibrationSamples &&
      isCalibrationModelTrusted(calModel) &&
      adaptive?.calibratedProbPct !== null &&
      adaptive?.calibratedProbPct !== undefined
  );

  let pLowerPct: number | null = null;
  let evLowerR: number | null = null;
  let ece: number | null = null;

  if (calibrated && calModel && adaptive?.probCiLow !== null && adaptive?.probCiLow !== undefined) {
    pLowerPct = adaptive.probCiLow;
    const pLow = pLowerPct / 100;
    evLowerR = Number((pLow * netRR - (1 - pLow) * 1 - costEstR).toFixed(2));
    if (calModel.bins && calModel.bins.length > 0) {
      const totalBinN = calModel.bins.reduce((s, b) => s + b.count, 0) || 1;
      ece = Number(
        calModel.bins
          .reduce(
            (acc, b) => acc + (b.count / totalBinN) * Math.abs(b.empiricalWinRate - b.meanPredicted),
            0
          )
          .toFixed(4)
      );
    }
  } else if (input.scoreboard && input.scoreboard.resolvedCount >= 10) {
    const w = wilsonInterval(input.scoreboard.wins, input.scoreboard.resolvedCount);
    pLowerPct = Math.round(w.low * 100);
    ece = input.scoreboard.ece;
  }

  const macroEv = checkMacroEventWindow(input.nowMs);
  const invariant = evaluateInvariantCore({
    action: input.action,
    regime: input.regime,
    entryPrice: input.tradePlan.entry,
    stopLoss: input.tradePlan.stopLoss,
    atr: input.atr,
    netRR,
    grossRR: input.tradePlan.riskReward,
    dataQuality,
    fundingZScore: input.derivatives?.fundingZScore ?? null,
    macroEventActive: macroEv.active,
    timeframe: input.timeframe,
    consecutiveLosses: input.scoreboard?.consecutiveLosses ?? 0,
  });

  // Opposite HTF conflict check (closed HTF 4H + 1D)
  const htfOpposite =
    (input.action === 'AL' && (input.htfDir4H === 'SAT' || input.htfDir1D === 'SAT')) ||
    (input.action === 'SAT' && (input.htfDir4H === 'AL' || input.htfDir1D === 'AL'));

  const htfHardConflict =
    (input.action === 'AL' && input.htfDir4H === 'SAT' && input.htfDir1D === 'SAT') ||
    (input.action === 'SAT' && input.htfDir4H === 'AL' && input.htfDir1D === 'AL');

  const topConflict = input.directionalEvidence?.conflictingItems?.[0];
  const hasValidStructuralTrigger =
    setupFamily !== 'NONE' &&
    (readout.events.length > 0 ||
      readout.candles.some((c) => c.validContext) ||
      readout.formationsSummary.length > 0) &&
    readout.invalidations.length > 0;

  const shadowLocked =
    input.shadowModeOverride ?? (input.scoreboard ? input.scoreboard.shadowModeActive : false);
  const driftBlocked = Boolean(input.scoreboard?.driftAlert);

  // V3 Gates G0..G10
  const gates: CommanderV3GateItem[] = [
    {
      id: 'G0',
      label: 'G0 Veri Bütünlüğü & PIT',
      passed: readout.status === 'COMPUTED' && dataQuality >= NEXUS_CONFIG.vetoes.minDataQuality,
      blocking: true,
      detail:
        readout.status === 'COMPUTED'
          ? `Kalite q=${dataQuality.toFixed(2)} · Kapalı bar`
          : readout.missingReason || 'Yetersiz veri',
    },
    {
      id: 'G1',
      label: 'G1 Rejim & Kurulum Ailesi',
      passed: regimeCode !== 'CHOP' && regimeCode !== 'LOW_LIQUIDITY' && setupFamily !== 'NONE',
      blocking: true,
      detail: `${regimeCode} · Aile: ${setupFamily}`,
    },
    {
      id: 'G2',
      label: 'G2 Yapısal Tetik & İptal',
      passed: hasValidStructuralTrigger,
      blocking: false,
      detail: hasValidStructuralTrigger
        ? `${readout.structure.state} · ${readout.invalidations.length} iptal seviyesi`
        : 'Kapanmış yapısal tetik veya bağlamsal formasyon bekleniyor',
    },
    {
      id: 'G3',
      label: 'G3 Üst TF (HTF) Uyumu',
      passed: !htfHardConflict && (!htfOpposite || input.htfAligned),
      blocking: true,
      detail: `4H ${input.htfDir4H} · 1D ${input.htfDir1D}`,
    },
    {
      id: 'G4',
      label: 'G4 Kalibre Model & EV_lower',
      passed: calibrated && (evLowerR === null || evLowerR > 0),
      blocking: false,
      detail: calibrated
        ? `n=${calSampleCount}, pLower=%${pLowerPct}, EV_lower=${evLowerR ?? '—'}R`
        : 'KALİBRASYON YOK (Shadow / ham güç)',
    },
    {
      id: 'G5',
      label: 'G5 Maliyet & Net R:R',
      passed: input.action === 'BEKLE' || netRR >= NEXUS_CONFIG.vetoes.minRiskReward,
      blocking: true,
      detail: `Net R:R ${netRR}x (Masraf ${costEstR.toFixed(2)}R)`,
    },
    {
      id: 'G6',
      label: 'G6 Likidite & Spread',
      passed:
        input.rvol >= NEXUS_CONFIG.vetoes.minRvol &&
        (spreadBps === undefined || spreadBps <= NEXUS_CONFIG.vetoes.maxSpreadBps),
      blocking: true,
      detail: `RVOL ${input.rvol.toFixed(2)}x${spreadBps !== undefined ? ` · Spread ${spreadBps.toFixed(1)}bps` : ''}`,
    },
    {
      id: 'G7',
      label: 'G7 INVARIANT_CORE Risk',
      passed: invariant.passed,
      blocking: true,
      detail: invariant.passed ? `Temiz (${INVARIANT_CORE_HASH})` : invariant.reasons[0] || 'Risk vetosu',
    },
    {
      id: 'G8',
      label: 'G8 Makro Rüzgar',
      passed: input.macroStatus !== 'VETO',
      blocking: input.macroStatus === 'VETO',
      detail: input.macroNote || `Durum: ${input.macroStatus || 'NÖTR'}`,
    },
    {
      id: 'G9',
      label: 'G9 Red Team İtirazı',
      passed: !topConflict || topConflict.reliabilityPct < 84 || input.confidence >= 80,
      blocking: false,
      detail: topConflict
        ? `En güçlü karşıt: ${topConflict.dimension} (%${topConflict.reliabilityPct})`
        : 'Belirgin karşıt kanıt yok',
    },
    {
      id: 'G10',
      label: 'G10 Canlı Scoreboard & Drift',
      passed: !driftBlocked,
      blocking: driftBlocked,
      detail: driftBlocked
        ? input.scoreboard?.driftReason || 'Drift alarmı — WATCH'
        : input.scoreboard
        ? input.scoreboard.statusText
        : 'Canlı ledger izleniyor',
    },
  ];

  // Determine honest V3 status label
  let statusLabel: CommanderV3ClassLabel = 'BEKLE';
  let actionableCandidate = false;

  if (readout.status !== 'COMPUTED' || dataQuality < NEXUS_CONFIG.vetoes.minDataQuality) {
    statusLabel = 'VERİ YETERSİZ';
  } else if (invariant.vetoed || input.layerGVeto) {
    statusLabel = 'RİSK VETOSU';
  } else if (regimeCode === 'CHOP' || regimeCode === 'LOW_LIQUIDITY') {
    statusLabel = 'BEKLE';
  } else if (htfHardConflict || (htfOpposite && input.action !== 'BEKLE') || invariant.downgradeToWatch || driftBlocked) {
    statusLabel = 'İZLE (HTF / REJİM)';
  } else if (input.action === 'BEKLE') {
    statusLabel = input.finalClass.startsWith('ERKEN') ? 'İZLE (KALİBRASYON YOK)' : 'BEKLE';
  } else if (!calibrated || shadowLocked) {
    statusLabel = 'İZLE (KALİBRASYON YOK)';
    // Actionable directional conviction is present, but V3 explicitly labels calibration status honestly
    actionableCandidate = !invariant.vetoed && !htfOpposite && netRR >= NEXUS_CONFIG.vetoes.minRiskReward;
  } else if (gates.every((g) => !g.blocking || g.passed) && (evLowerR === null || evLowerR > 0)) {
    statusLabel = 'İŞLEM ADAYI';
    actionableCandidate = true;
  } else {
    statusLabel = 'İZLE (HTF / REJİM)';
  }

  // Deterministic Bull Case & Bear Case (Red-Team synthesis — works identically without LLM)
  const bullCase: string[] = [];
  const bearCase: string[] = [];

  for (const item of input.directionalEvidence?.confirmingItems ?? []) {
    if (input.action === 'SAT') {
      bearCase.push(`[${item.dimension}] ${item.title}: ${item.detail}`);
    } else {
      bullCase.push(`[${item.dimension}] ${item.title}: ${item.detail}`);
    }
  }
  for (const item of input.directionalEvidence?.conflictingItems ?? []) {
    if (input.action === 'SAT') {
      bullCase.push(`[${item.dimension}] Karşıt teyit — ${item.title}: ${item.detail}`);
    } else {
      bearCase.push(`[${item.dimension}] Karşıt risk — ${item.title}: ${item.detail}`);
    }
  }

  if (bullCase.length === 0) {
    bullCase.push(
      readout.structure.state === 'HH_HL'
        ? `Kapalı mum yapısı HH_HL yükseliş düzenini koruyor (${readout.swings.length} onaylı swing).`
        : 'Belirgin boğa lehine ek yapısal teyit bekleniyor.'
    );
  }
  if (bearCase.length === 0) {
    bearCase.push(
      readout.structure.state === 'LH_LL'
        ? 'Kapalı mum yapısı LH_LL aşağı yönlü baskı üretiyor.'
        : 'Üst direnç veya makro rüzgar dönüş riski her an aktif kalabilir.'
    );
  }

  const weakestAssumption = topConflict
    ? `${topConflict.dimension} (${topConflict.title}) mevcut teze karşı duruyor (%${topConflict.reliabilityPct} güven).`
    : !calibrated
    ? 'OOS kalibrasyon örneklemi henüz yeterli eşiğe ulaşmadı; ham çoklu-katman gücü kullanılıyor.'
    : `Fiyat ${readout.volatility.regime} oynaklığında ani likidite süpürmesi yapabilir.`;

  const invLevel = readout.invalidations[0]?.level ?? input.tradePlan.stopLoss;
  const whatWouldChangeMyMind =
    input.action === 'AL'
      ? `Fiyatın $${invLevel > 0 ? invLevel.toFixed(invLevel >= 10 ? 2 : 4) : '—'} altında mum kapatması veya HTF 4H/1D yapısının SAT'a dönmesi tezi iptal eder.`
      : input.action === 'SAT'
      ? `Fiyatın $${invLevel > 0 ? invLevel.toFixed(invLevel >= 10 ? 2 : 4) : '—'} üstünde mum kapatması veya alıcı emiliminin güçlenmesi tezi iptal eder.`
      : `CHOP/kararsızlık bölgesinden RVOL ≥ 1.2x ile yapısal kırılım (BOS) kapanışı fikri netleştirir.`;

  const calibrationLabel = calibrated
    ? `n=${calSampleCount} · pLower %${pLowerPct} · EV_lower ${evLowerR ?? '—'}R${ece !== null ? ` · ECE ${ece.toFixed(3)}` : ''}`
    : shadowLocked && input.scoreboard
    ? `SHADOW (${input.scoreboard.resolvedCount}/30 canlı) · KALİBRASYON YOK`
    : 'KALİBRASYON YOK';

  const disclaimer = calibrated
    ? `Araştırma adayıdır; kazanç garantisi yoktur. Ölçülen: ${calibrationLabel}.`
    : 'Araştırma adayıdır; kazanç garantisi yoktur. Ölçülen: KALİBRASYON YOK (ham çoklu-katman teyidi).';

  return {
    snapshotId: readout.snapshotId,
    configHash: cfgHash,
    invariantCoreHash: INVARIANT_CORE_HASH,
    regimeCode,
    setupFamily,
    statusLabel,
    actionableCandidate,
    calibrated,
    calibrationLabel,
    sampleCount: calSampleCount,
    pLowerPct,
    evLowerR,
    ece,
    netRR,
    costEstR,
    gates,
    bullCase: bullCase.slice(0, 3),
    bearCase: bearCase.slice(0, 3),
    weakestAssumption,
    whatWouldChangeMyMind,
    invariantPassed: invariant.passed,
    invariantVetoCodes: invariant.vetoCodes,
    disclaimer,
  };
}
