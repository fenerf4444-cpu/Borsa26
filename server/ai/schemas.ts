import { z } from 'zod';

export const DecisionClassSchema = z.enum([
  'AL_ADAYI',
  'SAT_ADAYI',
  'TAKIP',
  'BEKLE',
  'POZISYONU_KORU_ADAYI',
  'KAR_ALMA_ADAYI',
  'RISK_AZALTMA_ADAYI',
  'CIKIS_ADAYI',
  'NO_TRADE',
  'RESEARCH',
]);

export type DecisionClass = z.infer<typeof DecisionClassSchema>;

export const AiNarrativeSchema = z
  .object({
    snapshotId: z.string().min(1).max(120),
    candidateId: z.string().nullable(),
    decision: DecisionClassSchema,
    summaryTr: z.string().min(10).max(1600),
    bullishEvidenceIds: z.array(z.string()).max(8),
    bearishEvidenceIds: z.array(z.string()).max(8),
    conditionalTriggerTr: z.string().max(800),
    invalidationTr: z.string().max(800),
    alternativeScenarioTr: z.string().max(800),
    limitations: z.array(z.string()).max(10),
  })
  .strict();

export type AiNarrative = z.infer<typeof AiNarrativeSchema>;

export const CommanderIntentSchema = z.enum([
  'SCALP_SCAN',
  'RANK_OPPORTUNITIES',
  'SYMBOL_REVIEW',
  'ENTRY_PLAN',
  'POSITION_REVIEW',
  'MARKET_REGIME',
  'EXPLAIN_SIGNAL',
  'CALIBRATION_REVIEW',
]);

export type CommanderIntent = z.infer<typeof CommanderIntentSchema>;

export const ClientContextSchema = z.object({
  temporalTopIndicators: z
    .array(
      z.object({
        key: z.string().max(60),
        label: z.string().max(100),
        accuracyPct: z.number(),
        vote: z.enum(['AL', 'SAT', 'NÖTR']),
      })
    )
    .max(8)
    .optional(),
  formations: z
    .array(
      z.object({
        name: z.string().max(100),
        direction: z.enum(['AL', 'SAT', 'NÖTR']),
        confidence: z.number(),
        status: z.string().max(40).optional(),
      })
    )
    .max(6)
    .optional(),
  fibSummary: z.string().max(180).optional(),
  utNadarayaHeadline: z.string().max(180).optional(),
  nqSuiteSummary: z.string().max(220).optional(),
  unifiedScore: z.number().optional(),
  confidence: z.number().optional(),
  activeSymbol: z.string().max(24).optional(),
  activeTimeframe: z.enum(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']).optional(),
  finalClass: z.string().max(40).optional(),
  action: z.enum(['AL', 'SAT', 'BEKLE']).optional(),
  netDirectionalEdge: z.number().optional(),
  htfAligned: z.boolean().optional(),
  htfDir4H: z.enum(['AL', 'SAT', 'NÖTR']).optional(),
  htfDir1D: z.enum(['AL', 'SAT', 'NÖTR']).optional(),
});

export const CommanderChatRequestSchema = z.object({
  message: z.string().min(1).max(1000),
  symbol: z.string().max(24).optional(),
  activeSymbol: z.string().max(24).optional(),
  explicitSymbol: z.string().max(24).optional(),
  timeframe: z.enum(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']).optional(),
  activeTimeframe: z.enum(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']).optional(),
  explicitTimeframe: z.enum(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']).optional(),
  explicitMarketType: z.enum(['SPOT', 'PERP_RESEARCH']).optional(),
  mode: z.enum(['SCALP', 'DAY', 'SWING', 'REVERSAL']).optional(),
  positionId: z.string().max(120).optional(),
  candidateId: z.string().max(120).optional(),
  conversationId: z.string().max(120).optional(),
  clientContext: ClientContextSchema.optional(),
});

const RetrospectiveEngineRowSchema = z.object({
  name: z.string().max(100),
  total: z.number(),
  wins: z.number(),
  winRate: z.number(),
  avgMoveAtr: z.number(),
  role: z.enum(['AL_SAT', 'TEPE_DIP', 'ERKEN', 'INDIKATOR']),
  summaryTr: z.string().max(200),
});

export const RetrospectiveAuditSchema = z.object({
  symbol: z.string().max(24).optional(),
  timeframe: z.string().max(10).optional(),
  evaluatedBars: z.number(),
  alSat: z.object({
    totalTrades: z.number(),
    wins: z.number(),
    winRate: z.number(),
    outOfSampleWinRate: z.number(),
    profitFactor: z.number().nullable(),
    expectancyR: z.number(),
    maxDrawdownPct: z.number(),
  }),
  tepeDip: z.object({
    total: z.number(),
    wins: z.number(),
    winRate: z.number(),
    avgMoveAtr: z.number(),
    chopWinRate: z.number(),
    trendWinRate: z.number(),
    earlyCaptureRate: z.number(),
    byEngine: z.array(RetrospectiveEngineRowSchema).max(8),
  }),
  earlySignals: z.object({
    total: z.number(),
    wins: z.number(),
    winRate: z.number(),
    avgMoveAtr: z.number(),
    chopWinRate: z.number(),
    trendWinRate: z.number(),
    earlyCaptureRate: z.number(),
    falseInChopCount: z.number(),
    byEngine: z.array(RetrospectiveEngineRowSchema).max(8),
  }),
  indicators: z.array(RetrospectiveEngineRowSchema).max(16),
  formations: z.object({
    totalEvaluated: z.number(),
    wins: z.number(),
    overallWinRate: z.number(),
    avgR: z.number(),
    byFormation: z
      .array(
        z.object({
          id: z.string().max(80),
          name: z.string().max(120),
          category: z.string().max(60),
          total: z.number(),
          wins: z.number(),
          winRate: z.number(),
          avgR: z.number(),
        })
      )
      .max(32),
    activeFormations: z
      .array(
        z.object({
          name: z.string().max(120),
          category: z.string().max(60),
          direction: z.enum(['YUKARI', 'AŞAĞI']),
          stage: z.enum(['TAMAMLANDI', 'OLUŞUYOR']),
          confidence: z.number(),
        })
      )
      .max(8),
  }),
  failurePatterns: z.array(z.string().max(160)).max(8),
  diagnosticsTr: z.array(z.string().max(260)).max(10),
});

export const AiCalibrateRequestSchema = z.object({
  symbol: z.string().min(3).max(24).default('BTCUSDT'),
  timeframe: z.enum(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']).default('1h'),
  currentWeights: z.object({
    trendB: z.number(),
    momentumC: z.number(),
    volumeD: z.number(),
    derivativesE: z.number(),
    contextF: z.number(),
    whaleG: z.number(),
    orderFlowH: z.number(),
    onChainI: z.number(),
  }),
  currentParams: z.object({
    nwBandwidth: z.number(),
    nwMultiplier: z.number(),
    atrMultiplier: z.number(),
    bub3Smoothing: z.number(),
    minBarsBetweenMarkers: z.number(),
  }),
  currentConfidenceThreshold: z.number().min(55).max(92),
  backtestStats: z
    .object({
      totalTrades: z.number().optional(),
      winRate: z.number().optional(),
      outOfSampleWinRate: z.number().optional(),
      profitFactor: z.number().nullable().optional(),
      expectancyR: z.number().optional(),
      maxDrawdownPct: z.number().optional(),
      netReturnPct: z.number().optional(),
    })
    .nullable()
    .optional(),
  ledgerSummary: z
    .object({
      total: z.number().optional(),
      accuracyPct: z.number().optional(),
      netR: z.number().optional(),
      avgMfeR: z.number().optional(),
      avgMaeR: z.number().optional(),
      topFailureReasons: z.array(z.object({ tag: z.string(), count: z.number() })).optional(),
    })
    .nullable()
    .optional(),
  clientContext: ClientContextSchema.optional(),
  retrospectiveAudit: RetrospectiveAuditSchema.nullable().optional(),
  goalPreset: z
    .enum(['BALANCED', 'REDUCE_FALSE_SIGNALS', 'TREND_FOCUS', 'SCALP_FAST', 'CRASH_PROTECTION'])
    .optional(),
  goalPromptTr: z.string().max(320).optional(),
  macroSummary: z
    .object({
      tone: z.string().max(80).optional(),
      score: z.number().optional(),
      rotation: z.string().max(120).optional(),
    })
    .nullable()
    .optional(),
  recentTradesSample: z
    .array(
      z.object({
        direction: z.enum(['AL', 'SAT']),
        outcome: z.string().max(40),
        rMultiple: z.number(),
      })
    )
    .max(12)
    .optional(),
  multiTokenSummary: z
    .object({
      tokenCount: z.number(),
      timeframesTested: z.array(z.string().max(10)).max(8),
      pooledTrades: z.number(),
      pooledWinRate: z.number(),
      pooledOutOfSampleWinRate: z.number(),
      pooledProfitFactor: z.number().nullable().optional(),
      targetReached70: z.boolean().optional(),
      iterationsCompleted: z.number().optional(),
      topIndicators: z.array(z.object({ name: z.string().max(100), winRate: z.number(), total: z.number() })).max(8).optional(),
      topFormations: z.array(z.object({ name: z.string().max(100), winRate: z.number(), total: z.number() })).max(8).optional(),
    })
    .nullable()
    .optional(),
});

export const AiCalibrationApplyRequestSchema = z.object({
  symbol: z.string().min(3).max(24).default('BTCUSDT'),
  timeframe: z.enum(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']).default('1h'),
  source: z.enum(['GEMINI_AI', 'WALK_FORWARD']).default('WALK_FORWARD'),
  weights: z.object({
    trendB: z.number(),
    momentumC: z.number(),
    volumeD: z.number(),
    derivativesE: z.number(),
    contextF: z.number(),
    whaleG: z.number(),
    orderFlowH: z.number(),
    onChainI: z.number(),
  }),
  indicatorParams: z.object({
    nwBandwidth: z.number(),
    nwMultiplier: z.number(),
    atrMultiplier: z.number(),
    bub3Smoothing: z.number(),
    minBarsBetweenMarkers: z.number(),
  }),
  confidenceThreshold: z.number().min(55).max(92),
  strategyNameTr: z.string().max(100).optional(),
  riskModeTr: z.string().max(60).optional(),
  expectedImpactTr: z.string().max(320).optional(),
  diagnosisTr: z.string().max(900).optional(),
  changesTr: z.array(z.string().max(240)).max(6).optional(),
  indicatorFocus: z.array(z.string().max(140)).max(6).optional(),
  signalsLocked: z.boolean().optional(),
  targetReached70: z.boolean().optional(),
});

export const ScanRequestSchema = z.object({
  mode: z.enum(['SCALP', 'DAY', 'SWING', 'REVERSAL']).default('SCALP'),
  limit: z.number().int().min(1).max(10).default(5),
  minQuoteVolumeUsdt: z.number().min(1_000_000).max(500_000_000).default(10_000_000),
  marketType: z.enum(['SPOT', 'PERP_RESEARCH']).default('SPOT'),
});
