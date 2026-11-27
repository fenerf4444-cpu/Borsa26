import { LayerWeights, IndicatorParams } from '../types/nexus';

export interface NexusFeatureFlags {
  adaptiveV3Enabled: boolean;
  dualEngineComparison: boolean;
  purgedWalkForward: boolean;
  useMacroLiquidityModel: boolean;
  requireCalibrationForProb: boolean;
  halfSizeEarlyCounterTrend: boolean;
  enforceStrictPit: boolean;
}

export interface NexusConfig {
  strategyVersion: string;
  aiModels: {
    primary: string;
    fallback: string;
    tradeSummaryThinkingLevel: 'LOW' | 'MEDIUM';
    deepAnalysisThinkingLevel: 'LOW' | 'MEDIUM';
  };
  featureFlags: NexusFeatureFlags;
  indicators: {
    supertrend: { period: number; multiplier: number };
    utBot: { keyValue: number; atrPeriod: number; smoothPeriod: number };
    hullSuite: { period: number };
    sslHybrid: { period: number };
    mcGinley: { period: number };
    rsi: { period: number; overbought: number; oversold: number; chasingLow: number; chasingHigh: number };
    connorsRsi: { rsiLen: number; streakLen: number; rankLen: number };
    macd: { fast: number; slow: number; signal: number };
    waveTrend: { n1: number; n2: number };
    qqeMod: { rsiPeriod: number; smoothing: number; qqeFactor: number; bbLen: number; bbMult: number };
    stc: { fast: number; slow: number; cycle: number };
    tdi: { rsiLen: number; plLen: number; tslLen: number; mblLen: number; vbLowMinWidth: number };
    bollinger: { period: number; mult: number };
    adx: { period: number; trendThreshold: number; weakThreshold: number };
    choppiness: { period: number; chopVetoThreshold: number; trendMaxChop: number };
    kaufmanEr: { period: number; lowTrendThreshold: number };
    vixFix: { period: number; causalQuantileWindow: number; highPercentile: number };
    parkinson: { period: number; baselineWindow: number };
    compositeReversal: { minBarsBetweenSignals: number; extremeZone: number };
  };
  causalWindows: {
    zScoreLookback: number;
    rvolHourBaselineWeeks: number;
    nwMaxKernelLookback: number;
    minClosedBarsRequired: number;
  };
  evidenceFamilies: {
    names: readonly [
      'Trend',
      'Momentum',
      'Flow',
      'Regime',
      'Structure',
      'Derivatives',
      'Context',
    ];
    baseWeights: Record<'Trend' | 'Momentum' | 'Flow' | 'Regime' | 'Structure' | 'Derivatives' | 'Context', number>;
    minEffectiveN: number;
    intraFamilyCorrThreshold: number;
  };
  vetoes: {
    minDataQuality: number;
    minRvol: number;
    maxSpreadBps: number;
    minRiskReward: number;
    maxVolSigmaZ: number;
    maxFundingZScore: number;
    minConfidenceUnscaled: number;
    chasingRsiLow: number;
    chasingRsiHigh: number;
    macroEventBlockMinutesBefore: number;
    macroEventBlockMinutesAfter: number;
  };
  risk: {
    defaultRiskPct: number;
    maxRiskPct: number;
    kellyFractionCap: number;
    earlyCounterTrendSizeMult: number;
    btcBetaHaircutThreshold: number;
  };
  costs: {
    takerFeeBpsPerSide: number;
    baseSlippageBps: number;
    atrSlippageCoeff: number;
    funding8hDefaultBps: number;
  };
  calibration: {
    purgeBars: number;
    embargoBars: number;
    inSampleFraction: number;
    minTradesPerFold: number;
    numTrialsPenaltyBase: number;
    defaultSeed: number;
    reliabilityBins: number;
    minCalibrationSamples: number;
  };
  macroRotation: {
    entryDaysConfirm: number;
    exitDaysConfirm: number;
    hysteresisEnterDelta: number;
    hysteresisExitDelta: number;
    minCoverage: number;
  };
  nq4: {
    kernel: { alpha: number; hFastBase: number; hSlowBase: number; kamaFast: number; kamaSlow: number; qWindow: number };
    utFusion: { atrFast: number; atrSlow: number; chandelierLen: number; chandelierMult: number; deadbandAtr: number };
    structure: { pivotLeft: number; pivotRight: number; sweepEpsAtr: number; minWickRatio: number; volumeProfileBins: number };
    compression: { bbLen: number; bbMult: number; kcMult: number; donchianLen: number; rvolMin: number };
    reversal: { setupThreshold: number; strongThreshold: number; countertrendThreshold: number };
    divergence: { minBarsBetween: number; maxBarsBetween: number; minPriceDiffAtr: number; minOscDiff: number };
    compass: { horizonBars: number; kMax: number; minSamples: number; tpAtrMult: number; slAtrMult: number; costR: number };
    acceptanceGates: {
      minTrades: number;
      minSampleBadgeTrades: number;
      minWinRatePct: number;
      minWilsonLowerPct: number;
      minExpectancyR: number;
      minProfitFactor: number;
      maxDrawdownPct: number;
      maxIsOosGapPct: number;
    };
  };
  defaultWeights: LayerWeights;
  defaultParams: IndicatorParams;
}

export const DEFAULT_FEATURE_FLAGS: NexusFeatureFlags = {
  adaptiveV3Enabled: true,
  dualEngineComparison: true,
  purgedWalkForward: true,
  useMacroLiquidityModel: true,
  requireCalibrationForProb: true,
  halfSizeEarlyCounterTrend: true,
  enforceStrictPit: true,
};

export const NEXUS_CONFIG: NexusConfig = {
  strategyVersion: 'adaptive_v3.0.0',
  aiModels: {
    primary: 'gemini-4-hydrogen',
    fallback: 'gemini-3.1-flash-lite',
    tradeSummaryThinkingLevel: 'LOW',
    deepAnalysisThinkingLevel: 'MEDIUM',
  },
  featureFlags: { ...DEFAULT_FEATURE_FLAGS },
  indicators: {
    supertrend: { period: 10, multiplier: 3.0 },
    utBot: { keyValue: 1.8, atrPeriod: 10, smoothPeriod: 3 },
    hullSuite: { period: 55 },
    sslHybrid: { period: 60 },
    mcGinley: { period: 14 },
    rsi: { period: 14, overbought: 70, oversold: 30, chasingLow: 25, chasingHigh: 75 },
    connorsRsi: { rsiLen: 3, streakLen: 2, rankLen: 100 },
    macd: { fast: 12, slow: 26, signal: 9 },
    waveTrend: { n1: 10, n2: 21 },
    qqeMod: { rsiPeriod: 6, smoothing: 5, qqeFactor: 1.61, bbLen: 50, bbMult: 0.35 },
    stc: { fast: 23, slow: 50, cycle: 10 },
    tdi: { rsiLen: 13, plLen: 2, tslLen: 7, mblLen: 34, vbLowMinWidth: 11.5 },
    bollinger: { period: 20, mult: 2.0 },
    adx: { period: 14, trendThreshold: 23, weakThreshold: 19 },
    choppiness: { period: 14, chopVetoThreshold: 61.8, trendMaxChop: 55.8 },
    kaufmanEr: { period: 10, lowTrendThreshold: 0.22 },
    vixFix: { period: 22, causalQuantileWindow: 120, highPercentile: 0.9 },
    parkinson: { period: 20, baselineWindow: 100 },
    compositeReversal: { minBarsBetweenSignals: 10, extremeZone: 28 },
  },
  causalWindows: {
    zScoreLookback: 100,
    rvolHourBaselineWeeks: 4,
    nwMaxKernelLookback: 500,
    minClosedBarsRequired: 55,
  },
  evidenceFamilies: {
    names: ['Trend', 'Momentum', 'Flow', 'Regime', 'Structure', 'Derivatives', 'Context'],
    baseWeights: {
      Trend: 1.35,
      Momentum: 1.15,
      Flow: 1.1,
      Regime: 0.9,
      Structure: 1.0,
      Derivatives: 0.85,
      Context: 1.05,
    },
    minEffectiveN: 3.2,
    intraFamilyCorrThreshold: 0.72,
  },
  vetoes: {
    minDataQuality: 0.55,
    minRvol: 0.4,
    maxSpreadBps: 22,
    minRiskReward: 1.5,
    maxVolSigmaZ: 3.0,
    maxFundingZScore: 2.6,
    minConfidenceUnscaled: 62,
    chasingRsiLow: 25,
    chasingRsiHigh: 75,
    macroEventBlockMinutesBefore: 45,
    macroEventBlockMinutesAfter: 30,
  },
  risk: {
    defaultRiskPct: 0.5,
    maxRiskPct: 1.0,
    kellyFractionCap: 0.25,
    earlyCounterTrendSizeMult: 0.5,
    btcBetaHaircutThreshold: 0.72,
  },
  costs: {
    takerFeeBpsPerSide: 4.5, // 0.045% per side (0.09% RT)
    baseSlippageBps: 2.0,
    atrSlippageCoeff: 0.04, // slippage increases gently with ATR%
    funding8hDefaultBps: 1.0,
  },
  calibration: {
    purgeBars: 6,
    embargoBars: 4,
    inSampleFraction: 0.65,
    minTradesPerFold: 3,
    numTrialsPenaltyBase: 48,
    defaultSeed: 20261124,
    reliabilityBins: 5,
    minCalibrationSamples: 24,
  },
  macroRotation: {
    entryDaysConfirm: 3,
    exitDaysConfirm: 2,
    hysteresisEnterDelta: 25,
    hysteresisExitDelta: 10,
    minCoverage: 0.75,
  },
  nq4: {
    kernel: { alpha: 2.0, hFastBase: 6, hSlowBase: 18, kamaFast: 2, kamaSlow: 30, qWindow: 120 },
    utFusion: { atrFast: 10, atrSlow: 21, chandelierLen: 22, chandelierMult: 3.0, deadbandAtr: 0.14 },
    structure: { pivotLeft: 3, pivotRight: 3, sweepEpsAtr: 0.08, minWickRatio: 0.4, volumeProfileBins: 24 },
    compression: { bbLen: 20, bbMult: 2.0, kcMult: 1.5, donchianLen: 20, rvolMin: 1.2 },
    reversal: { setupThreshold: 65, strongThreshold: 78, countertrendThreshold: 82 },
    divergence: { minBarsBetween: 5, maxBarsBetween: 60, minPriceDiffAtr: 0.15, minOscDiff: 0.1 },
    compass: { horizonBars: 12, kMax: 45, minSamples: 25, tpAtrMult: 1.5, slAtrMult: 1.0, costR: 0.05 },
    acceptanceGates: {
      minTrades: 100,
      minSampleBadgeTrades: 30,
      minWinRatePct: 70,
      minWilsonLowerPct: 60,
      minExpectancyR: 0.1,
      minProfitFactor: 1.3,
      maxDrawdownPct: 20,
      maxIsOosGapPct: 10,
    },
  },
  defaultWeights: {
    trendB: 28,
    momentumC: 30,
    volumeD: 22,
    derivativesE: 15,
    contextF: 18,
    whaleG: 12,
    orderFlowH: 10,
    onChainI: 8,
  },
  defaultParams: {
    nwBandwidth: 8.0,
    nwMultiplier: 2.3,
    atrMultiplier: 2.0,
    bub3Smoothing: 3,
    minBarsBetweenMarkers: 6,
  },
};

export function getConfigHash(cfg: NexusConfig = NEXUS_CONFIG): string {
  const payload = JSON.stringify({
    v: cfg.strategyVersion,
    ind: cfg.indicators,
    cw: cfg.causalWindows,
    ef: cfg.evidenceFamilies,
    vet: cfg.vetoes,
    risk: cfg.risk,
    cost: cfg.costs,
    cal: cfg.calibration,
  });
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `cfg-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function hashSignalInputs(parts: Record<string, unknown>): string {
  const txt = JSON.stringify(parts);
  let hash = 2166136261;
  for (let i = 0; i < txt.length; i++) {
    hash ^= txt.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `in-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

// Known high-impact USD macro release timestamps (UTC) for event-window risk guard.
// Users / future feed integrations can extend this; when empty for a date, check returns null.
export const KNOWN_MACRO_EVENTS_UTC: { label: string; utcIso: string }[] = [
  { label: 'FOMC Kararı', utcIso: '2026-12-16T19:00:00Z' },
  { label: 'ABD CPI', utcIso: '2026-12-10T13:30:00Z' },
  { label: 'ABD NFP', utcIso: '2026-12-04T13:30:00Z' },
];

export function checkMacroEventWindow(nowMs: number = Date.now()): {
  active: boolean;
  eventLabel: string | null;
  minutesDelta: number | null;
} {
  const beforeMs = NEXUS_CONFIG.vetoes.macroEventBlockMinutesBefore * 60_000;
  const afterMs = NEXUS_CONFIG.vetoes.macroEventBlockMinutesAfter * 60_000;
  for (const ev of KNOWN_MACRO_EVENTS_UTC) {
    const t = Date.parse(ev.utcIso);
    if (!Number.isFinite(t)) continue;
    const diff = nowMs - t; // negative = before event
    if (diff >= -beforeMs && diff <= afterMs) {
      return {
        active: true,
        eventLabel: ev.label,
        minutesDelta: Math.round(diff / 60_000),
      };
    }
  }
  return { active: false, eventLabel: null, minutesDelta: null };
}
