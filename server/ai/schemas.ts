import { z } from 'zod';

export const DecisionClassSchema = z.enum([
  'AL_ADAYI',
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
});

export const ScanRequestSchema = z.object({
  mode: z.enum(['SCALP', 'DAY', 'SWING', 'REVERSAL']).default('SCALP'),
  limit: z.number().int().min(1).max(10).default(5),
  minQuoteVolumeUsdt: z.number().min(1_000_000).max(500_000_000).default(10_000_000),
  marketType: z.enum(['SPOT', 'PERP_RESEARCH']).default('SPOT'),
});
