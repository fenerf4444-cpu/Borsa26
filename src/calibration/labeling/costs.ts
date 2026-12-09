import { CostModelConfig, SessionBucket } from '../types';
import { Timeframe } from '../../types/nexus';

export const DEFAULT_COST_MODEL: CostModelConfig = {
  takerFeeBpsPerSide: 5.0, // 0.05% per side (0.10% round trip)
  baseSlippageBps: 2.5, // 0.025% per side base slippage
  atrSlippageCoeff: 0.04, // scales with ATR%
  funding8hBps: 1.0, // 0.01% per 8h funding interval
};

export function timeframeHours(tf: Timeframe): number {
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

export function classifyUtcSession(unixSeconds: number): SessionBucket {
  const d = new Date(unixSeconds * 1000);
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return 'HAFTA_SONU';
  const hour = d.getUTCHours();
  if (hour >= 0 && hour < 7) return 'ASYA';
  if (hour >= 7 && hour < 12) return 'LONDRA_AÇILIŞ';
  if (hour >= 12 && hour < 16) return 'NY_AÇILIŞ';
  if (hour >= 16 && hour < 21) return 'NY_ÖĞLEDEN_SONRA';
  return 'GECE';
}

export function computeRoundTripCostFrac(
  atrPct: number,
  holdBars: number,
  tf: Timeframe,
  cfg: CostModelConfig = DEFAULT_COST_MODEL
): number {
  const feeRtFrac = (cfg.takerFeeBpsPerSide * 2) / 10_000;
  const slipPerSideBps = cfg.baseSlippageBps + Math.max(0, atrPct) * cfg.atrSlippageCoeff * 10;
  const slipRtFrac = (slipPerSideBps * 2) / 10_000;
  const holdHours = Math.max(timeframeHours(tf), holdBars * timeframeHours(tf));
  const fundingFrac = ((holdHours / 8) * cfg.funding8hBps) / 10_000;
  return feeRtFrac + slipRtFrac + fundingFrac;
}

export function computeTradeCostR(
  entryPrice: number,
  stopDist: number,
  atrPct: number,
  holdBars: number,
  tf: Timeframe,
  cfg: CostModelConfig = DEFAULT_COST_MODEL
): number {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return 0.15;
  const stopPct = Math.max(0.002, stopDist / entryPrice);
  const costFrac = computeRoundTripCostFrac(atrPct, holdBars, tf, cfg);
  return Number((costFrac / stopPct).toFixed(4));
}

export function computeTimeframeCostWall(
  closes: ArrayLike<number>,
  atrs: ArrayLike<number>,
  stopAtrMult: number,
  tf: Timeframe,
  cfg: CostModelConfig = DEFAULT_COST_MODEL
): { medianStopPct: number; costR: number; passesWall: boolean } {
  const n = closes.length;
  const stopPcts: number[] = [];
  for (let i = 20; i < n; i++) {
    const c = closes[i];
    const a = atrs[i];
    if (Number.isFinite(c) && c > 0 && Number.isFinite(a) && a > 0) {
      stopPcts.push(((a * stopAtrMult) / c) * 100);
    }
  }
  if (stopPcts.length === 0) {
    return { medianStopPct: 0, costR: 1, passesWall: false };
  }
  stopPcts.sort((x, y) => x - y);
  const medianStopPct = stopPcts[Math.floor(stopPcts.length / 2)];
  const atrPct = medianStopPct / Math.max(1, stopAtrMult);
  const costFrac = computeRoundTripCostFrac(atrPct, 12, tf, cfg);
  const costR = Number((costFrac / Math.max(0.002, medianStopPct / 100)).toFixed(4));
  return {
    medianStopPct: Number(medianStopPct.toFixed(3)),
    costR,
    passesWall: costR <= 0.15,
  };
}
