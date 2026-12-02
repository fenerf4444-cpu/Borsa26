/**
 * INVARIANT_CORE (V3) — Immutable Risk, Regime, Net-RR, Data-Quality & Free-Only Core.
 * Neither LLM outputs nor dynamic parameter tuning can override or mutate these checks.
 */

export const INVARIANT_RULES = {
  version: 'v3.0.0',
  freeOnly: true,
  noExecution: true,
  llmDowngradeOnly: true,
  minRiskReward: 1.5,
  minDataQuality: 0.55,
  minStopDistanceAtr: 0.35,
  maxStopDistanceAtr: 3.5,
  maxFundingZScore: 2.6,
  maxConsecutiveLossStreak: 3,
  chopMustBeWait: true,
} as const;

export function getInvariantCoreHash(): string {
  const payload = JSON.stringify(INVARIANT_RULES);
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `inv-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export const INVARIANT_CORE_HASH = getInvariantCoreHash();

export interface InvariantCheckInput {
  action: 'AL' | 'SAT' | 'BEKLE';
  regime: 'TREND' | 'RANGE' | 'CHOP' | 'EXPANSION';
  entryPrice: number;
  stopLoss: number;
  atr: number;
  netRR: number;
  grossRR: number;
  dataQuality: number;
  fundingZScore?: number | null;
  macroEventActive?: boolean;
  timeframe?: string;
  consecutiveLosses?: number;
}

export interface InvariantCheckResult {
  passed: boolean;
  vetoed: boolean;
  downgradeToWatch: boolean;
  vetoCodes: string[];
  reasons: string[];
  coreHash: string;
}

export function evaluateInvariantCore(input: InvariantCheckInput): InvariantCheckResult {
  const vetoCodes: string[] = [];
  const reasons: string[] = [];

  if (input.dataQuality < INVARIANT_RULES.minDataQuality) {
    vetoCodes.push('INV_LOW_DATA_QUALITY');
    reasons.push(`Veri kalitesi yetersiz (${input.dataQuality.toFixed(2)} < ${INVARIANT_RULES.minDataQuality})`);
  }

  if (input.action !== 'BEKLE') {
    if (INVARIANT_RULES.chopMustBeWait && input.regime === 'CHOP') {
      vetoCodes.push('INV_CHOP_NO_TRADE');
      reasons.push('CHOP (testere) rejiminde işlem adayı üretilmez (BEKLE)');
    }

    if (!Number.isFinite(input.stopLoss) || input.stopLoss <= 0 || !Number.isFinite(input.entryPrice) || input.entryPrice <= 0) {
      vetoCodes.push('INV_MISSING_STOP');
      reasons.push('Geçerli stop-loss seviyesi olmadan pozisyon açılamaz');
    } else if (input.atr > 0) {
      const stopAtr = Math.abs(input.entryPrice - input.stopLoss) / input.atr;
      if (stopAtr < INVARIANT_RULES.minStopDistanceAtr) {
        vetoCodes.push('INV_STOP_IN_NOISE');
        reasons.push(`Stop mesafesi gürültü içinde (${stopAtr.toFixed(2)} ATR < ${INVARIANT_RULES.minStopDistanceAtr})`);
      }
    }

    const effRR = Number.isFinite(input.netRR) && input.netRR > 0 ? input.netRR : input.grossRR;
    if (!Number.isFinite(effRR) || effRR < INVARIANT_RULES.minRiskReward) {
      vetoCodes.push('INV_NET_RR_BELOW_MIN');
      reasons.push(`Maliyet sonrası Net R:R yetersiz (${effRR.toFixed(2)} < ${INVARIANT_RULES.minRiskReward})`);
    }

    if (
      input.fundingZScore !== undefined &&
      input.fundingZScore !== null &&
      Math.abs(input.fundingZScore) >= INVARIANT_RULES.maxFundingZScore
    ) {
      if ((input.action === 'AL' && input.fundingZScore > 0) || (input.action === 'SAT' && input.fundingZScore < 0)) {
        vetoCodes.push('INV_EXTREME_FUNDING_CROWDING');
        reasons.push(`Aşırı funding kalabalıklaşması (z=${input.fundingZScore.toFixed(2)}) yönünde giriş vetolu`);
      }
    }

    const isScalp = input.timeframe === '1m' || input.timeframe === '5m' || input.timeframe === '15m';
    if (input.macroEventActive && isScalp) {
      vetoCodes.push('INV_MACRO_EVENT_SCALP_VETO');
      reasons.push('Yüksek etkili makro takvim penceresinde scalp işlemi vetolu');
    }
  }

  const downgradeToWatch =
    (input.consecutiveLosses ?? 0) >= INVARIANT_RULES.maxConsecutiveLossStreak;
  if (downgradeToWatch) {
    reasons.push(
      `Ardışık ${input.consecutiveLosses} zarar sonrası koruma kilidi aktif — yeni aday İZLE statüsüne çekildi`
    );
  }

  return {
    passed: vetoCodes.length === 0 && !downgradeToWatch,
    vetoed: vetoCodes.length > 0,
    downgradeToWatch,
    vetoCodes,
    reasons,
    coreHash: INVARIANT_CORE_HASH,
  };
}
