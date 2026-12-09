export interface RUnitResult {
  rMultiple: number;
  mfeR: number;
  maeR: number;
  stopDist: number;
  stopDistAtr: number;
  outlierFlagged: boolean;
  outlierReason: string | null;
}

export const R_UNIT_MIN_STOP_ATR_MULT = 0.25;
export const R_UNIT_MIN_PRICE_FRAC = 0.002;
export const R_UNIT_ABS_CAP = 25;

/**
 * Canonical R-multiple normalization with strict ATR-floor and outlier guard (D3 / T6).
 * Prevents near-zero stop distances from exploding into -49869R artifacts.
 */
export function computeSafeStopDistance(
  entryPrice: number,
  stopPrice: number,
  atrValue?: number
): { stopDist: number; floored: boolean; stopDistAtr: number } {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return { stopDist: 1e-6, floored: true, stopDistAtr: R_UNIT_MIN_STOP_ATR_MULT };
  }
  const safeAtr =
    Number.isFinite(atrValue) && (atrValue as number) > 0
      ? (atrValue as number)
      : entryPrice * 0.008;
  const minStopDist = Math.max(
    safeAtr * R_UNIT_MIN_STOP_ATR_MULT,
    entryPrice * R_UNIT_MIN_PRICE_FRAC,
    1e-9
  );
  const rawDist =
    Number.isFinite(stopPrice) && stopPrice > 0 ? Math.abs(entryPrice - stopPrice) : 0;
  const floored = rawDist < minStopDist;
  const stopDist = floored ? minStopDist : rawDist;
  const stopDistAtr = Number((stopDist / Math.max(safeAtr, 1e-9)).toFixed(3));
  return { stopDist, floored, stopDistAtr };
}

export function sanitizeStoredRMagnitude(
  rawR: number,
  maxAbs = R_UNIT_ABS_CAP
): { value: number; flagged: boolean } {
  if (!Number.isFinite(rawR)) return { value: 0, flagged: true };
  if (Math.abs(rawR) > maxAbs) {
    return {
      value: Number((Math.sign(rawR) * maxAbs).toFixed(2)),
      flagged: true,
    };
  }
  return { value: Number(rawR.toFixed(2)), flagged: false };
}

export function computeCanonicalRUnits(params: {
  direction: 'AL' | 'SAT';
  entryPrice: number;
  stopLossPrice: number;
  exitPrice: number;
  highestPrice?: number;
  lowestPrice?: number;
  atrValue?: number;
  costR?: number;
}): RUnitResult {
  const { direction, entryPrice, stopLossPrice, exitPrice, atrValue } = params;
  const costR = Number.isFinite(params.costR) ? Math.max(0, params.costR as number) : 0;

  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(exitPrice) || exitPrice <= 0) {
    return {
      rMultiple: 0,
      mfeR: 0,
      maeR: 0,
      stopDist: 0,
      stopDistAtr: 0,
      outlierFlagged: true,
      outlierReason: 'Geçersiz giriş/çıkış fiyatı',
    };
  }

  const { stopDist, floored, stopDistAtr } = computeSafeStopDistance(
    entryPrice,
    stopLossPrice,
    atrValue
  );

  const rawMove = direction === 'AL' ? exitPrice - entryPrice : entryPrice - exitPrice;
  const rawR = rawMove / stopDist - costR;

  const hi = Number.isFinite(params.highestPrice) ? (params.highestPrice as number) : exitPrice;
  const lo = Number.isFinite(params.lowestPrice) ? (params.lowestPrice as number) : exitPrice;

  const rawFavMove =
    direction === 'AL' ? Math.max(0, hi - entryPrice) : Math.max(0, entryPrice - lo);
  const rawAdvMove =
    direction === 'AL' ? Math.max(0, entryPrice - lo) : Math.max(0, hi - entryPrice);

  const rawMfeR = rawFavMove / stopDist;
  const rawMaeR = rawAdvMove / stopDist;

  const rSan = sanitizeStoredRMagnitude(rawR);
  const mfeSan = sanitizeStoredRMagnitude(Math.max(0, rawMfeR));
  const maeSan = sanitizeStoredRMagnitude(Math.max(0, rawMaeR));

  const outlierFlagged = floored || rSan.flagged || mfeSan.flagged || maeSan.flagged;
  const reasons: string[] = [];
  if (floored) reasons.push('Stop mesafesi 0.25·ATR tabanına çekildi');
  if (rSan.flagged || mfeSan.flagged || maeSan.flagged) reasons.push(`R uç değeri (${R_UNIT_ABS_CAP}R) sınırlandı`);

  return {
    rMultiple: rSan.value,
    mfeR: mfeSan.value,
    maeR: maeSan.value,
    stopDist,
    stopDistAtr,
    outlierFlagged,
    outlierReason: reasons.length > 0 ? reasons.join(' · ') : null,
  };
}
