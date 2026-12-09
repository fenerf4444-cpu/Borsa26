export interface PosteriorDecisionInput {
  pCal: number; // [0, 1] calibrated win probability
  conformalHalfWidth: number;
  rrRatio: number; // e.g. 2.0 (reward/risk before cost)
  costR: number; // cost in R units
  disagreementScore: number; // [0, 1] variance across families/combos
  currentClusterHeatPct: number; // e.g. 0..1.5
  currentPortfolioHeatPct: number; // e.g. 0..3.5
  currentDrawdownPct: number; // e.g. 0..10
  minEvR?: number; // default 0.08
}

export interface PosteriorDecisionOutput {
  action: 'AL/SAT_ONAYLI' | 'NÖTR';
  evPostCostR: number;
  conformalBandLow: number;
  conformalBandHigh: number;
  breakEvenProb: number;
  abstainReason: string | null;
  fractionalKellyPct: number;
  approvedRiskPct: number;
  ddThrottleFactor: number;
}

/**
 * Single posterior decision & Fractional Kelly Risk Manager (Phase 5 & 6).
 * Enforces post-cost EV gate, conformal uncertainty abstention (NÖTR), R:R >= 1.5,
 * 0.25×Kelly cap, cluster heat cap (1.5%), portfolio heat cap (3.5%), and DD throttle.
 */
export function evaluatePosteriorDecision(
  input: PosteriorDecisionInput
): PosteriorDecisionOutput {
  const minEvR = input.minEvR ?? 0.08;
  const p = Math.max(0.05, Math.min(0.95, input.pCal));
  const rr = Math.max(0.5, input.rrRatio);

  // Break-even probability with cost: p * rr - (1 - p) * 1 - costR = 0 => p*(rr+1) = 1 + costR
  const breakEvenProb = Math.min(0.95, (1 + input.costR) / (rr + 1));
  const evPostCostR = p * rr - (1 - p) * 1.0 - input.costR;

  const bandLow = Math.max(0, p - input.conformalHalfWidth);
  const bandHigh = Math.min(1, p + input.conformalHalfWidth);

  let abstainReason: string | null = null;
  if (rr < 1.5) {
    abstainReason = `R:R yetersiz (${rr.toFixed(2)} < 1.50)`;
  } else if (input.costR > 0.15) {
    abstainReason = `Maliyet duvarı aşıldı (${input.costR.toFixed(2)}R > 0.15R)`;
  } else if (evPostCostR < minEvR) {
    abstainReason = `Maliyet sonrası EV yetersiz (${evPostCostR.toFixed(2)}R < +${minEvR.toFixed(2)}R)`;
  } else if (bandLow < breakEvenProb && bandHigh > breakEvenProb && p - breakEvenProb < 0.06) {
    abstainReason = `Konformal belirsizlik bandı (%${Math.round(bandLow * 100)}–%${Math.round(bandHigh * 100)}) başabaşı (%${Math.round(breakEvenProb * 100)}) kesiyor`;
  } else if (input.disagreementScore > 0.72) {
    abstainReason = `Aileler arası yüksek anlaşmazlık (%${Math.round(input.disagreementScore * 100)})`;
  }

  // Standard Kelly fraction for binary R:R outcome: f* = (p * rr - (1 - p)) / rr
  const rawKelly = Math.max(0, (p * rr - (1 - p)) / rr);
  const quarterKellyPct = Math.min(2.0, rawKelly * 0.25 * 100);

  // Drawdown throttle: scales risk linearly down when DD exceeds 4%
  const ddThrottleFactor =
    input.currentDrawdownPct <= 4
      ? 1.0
      : input.currentDrawdownPct >= 10
      ? 0.25
      : Number((1 - ((input.currentDrawdownPct - 4) / 6) * 0.75).toFixed(2));

  const clusterRemaining = Math.max(0, 1.5 - input.currentClusterHeatPct);
  const portfolioRemaining = Math.max(0, 3.5 - input.currentPortfolioHeatPct);
  const cappedRiskPct = Math.min(
    quarterKellyPct * ddThrottleFactor,
    clusterRemaining,
    portfolioRemaining
  );

  if (!abstainReason && cappedRiskPct <= 0.05) {
    abstainReason = 'Küme (%1.5) veya portföy (%3.5) ısı limiti dolu';
  }

  return {
    action: abstainReason ? 'NÖTR' : 'AL/SAT_ONAYLI',
    evPostCostR: Number(evPostCostR.toFixed(3)),
    conformalBandLow: Number(bandLow.toFixed(3)),
    conformalBandHigh: Number(bandHigh.toFixed(3)),
    breakEvenProb: Number(breakEvenProb.toFixed(3)),
    abstainReason,
    fractionalKellyPct: Number(quarterKellyPct.toFixed(2)),
    approvedRiskPct: abstainReason ? 0 : Number(cappedRiskPct.toFixed(2)),
    ddThrottleFactor,
  };
}
