/**
 * NEXUS QE — K1–K5 BİRLEŞİK KARAR MOTORU (tek sinyal)
 *
 * Spec v3 §10 "tek posterior kuralı": all layers collapse into ONE decision per closed bar.
 *  - A final AL/SAT needs a PRIMARY trigger (a combo in TETİK on this bar) whose contribution
 *    has not been measured as zero (Katkı Matrisi weight > 0, or the evidence prior when no
 *    calibration exists yet).
 *  - Disagreement between layers is a feature: opposing triggers or a large opposing vote ⇒ NÖTR.
 *  - Confirmation layers: K4 flow must not oppose, K5 location must not oppose, K0 risk gate must allow.
 *  - Gross R:R from the primary combo's stop/target must be ≥ minRR.
 * No probability or "confidence %" is produced here: without calibration the output is a direction
 * score only and says so (R1: no fake numbers).
 */

import { Timeframe } from '../types/nexus';
import { ComboId, ComboLabReport, ComboOutput } from '../calibration/types';

export type FusedState = 'NOTR' | 'IZLE' | 'AL' | 'SAT' | 'AKTIF_AL' | 'AKTIF_SAT' | 'CELISKI';

export interface FusedSignal {
  barCloseTs: number;
  state: FusedState;
  side?: 'AL' | 'SAT';
  /** Net weighted direction vote in [-1, +1] (not a probability). */
  directionScore: number;
  primary?: ComboId;
  supporting: ComboId[];
  opposing: ComboId[];
  stopRef?: number;
  tpRef?: number;
  rr?: number;
  calibrated: boolean;
  reasons: string[];
}

export interface ComboFusionWeights {
  /** Per-combo weight for this timeframe; 0 = measured as no contribution (KATKISIZ). */
  weights: Record<ComboId, number>;
  calibrated: boolean;
  source: string;
}

const ALL: ComboId[] = ['K1', 'K2', 'K3', 'K4', 'K5'];

/**
 * Combos whose prior evidence for DIRECTION is "very low" (spec v3 §7.0: K3 direction, K5).
 * Until the Katkı Matrisi has measured the timeframe (weights.calibrated), they may support or
 * oppose a fused idea but cannot open one on their own. Audit 2026-12 on Binance spot 1h,
 * Jan 2025 – Nov 2026, 6 coins, next-open entry, 0.10 % round-trip cost: K5-led entries
 * -0.11R (n = 3037, negative in both years), K3-led -0.14R (n = 143); K1-led +0.02R.
 */
export const PRIMARY_NEEDS_MEASUREMENT: ComboId[] = ['K3', 'K5'];

/**
 * Evidence-level PRIOR (spec v3 §7.0) used until the Katkı Matrisi has measured the TF:
 * K1 low-mid, K2 low, K3 direction very low, K4 low-mid, K5 very low. Relative, not probabilities.
 */
export const PRIOR_FUSION_WEIGHTS: Record<ComboId, number> = { K1: 1, K2: 0.7, K3: 0.4, K4: 0.8, K5: 0.4 };

/** Builds fusion weights for a TF from a Katkı Lab report (measured) or the evidence prior. */
export function fusionWeightsFor(tf: Timeframe, lab?: ComboLabReport | null): ComboFusionWeights {
  const cells = lab?.matrix.filter((m) => m.tf === tf) ?? [];
  const measured = cells.filter((m) => m.status !== 'DOĞRULANAMAZ');
  if (!lab || measured.length === 0) {
    return { weights: { ...PRIOR_FUSION_WEIGHTS }, calibrated: false, source: 'Kanıt öncülü (kalibre edilmedi)' };
  }
  const weights = { ...PRIOR_FUSION_WEIGHTS };
  for (const cid of ALL) {
    const cell = cells.find((m) => m.combo === cid);
    if (!cell) continue;
    // Once a TF is calibrated only measured contributors may vote: KATKISIZ ⇒ 0 (R5) and
    // DOĞRULANAMAZ ⇒ 0 too, so a low-sample unverified combo can never be the sole reason for a trade.
    weights[cid] = cell.status === 'KATKI_VAR' ? Math.max(0.05, cell.weightAssigned) : 0;
  }
  return {
    weights,
    calibrated: true,
    source: `Katkı Matrisi (seed ${lab.seed}, veri ${lab.dataHash})`,
  };
}

const STATE_MULT: Record<string, number> = { TETIK: 1, AKTIF: 0.6, HAZIR: 0.35 };

export function fuseComboSeries(params: {
  series: Record<ComboId, ComboOutput[]>;
  closes: ArrayLike<number>;
  weights?: ComboFusionWeights;
  minRR?: number;
  conflictRatio?: number;
}): FusedSignal[] {
  const { series, closes, minRR = 1.5, conflictRatio = 0.3 } = params;
  const fw = params.weights ?? { weights: { ...PRIOR_FUSION_WEIGHTS }, calibrated: false, source: 'Kanıt öncülü' };
  const n = series.K1.length;
  const out: FusedSignal[] = [];
  let active: { side: 'AL' | 'SAT'; primary: ComboId; stop: number; tp: number } | null = null;

  for (let i = 0; i < n; i++) {
    const outs: Record<ComboId, ComboOutput | undefined> = {
      K1: series.K1[i],
      K2: series.K2[i],
      K3: series.K3[i],
      K4: series.K4[i],
      K5: series.K5[i],
    };
    const ts = outs.K1?.barCloseTs ?? 0;
    const px = closes[i];
    const reasons: string[] = [];

    // ---- weighted direction vote
    let bull = 0;
    let bear = 0;
    let wSum = 0;
    const supportingBull: ComboId[] = [];
    const supportingBear: ComboId[] = [];
    for (const cid of ALL) {
      const o = outs[cid];
      const w = fw.weights[cid] ?? 0;
      wSum += w;
      if (!o || !o.side || w <= 0) continue;
      const mult = STATE_MULT[o.state] ?? 0;
      if (mult === 0 || o.riskGate?.allowed === false) continue;
      const mass = w * mult * Math.max(0.2, Math.abs(o.score));
      if (o.side === 'AL') {
        bull += mass;
        supportingBull.push(cid);
      } else {
        bear += mass;
        supportingBear.push(cid);
      }
    }
    const total = bull + bear;
    const directionScore = wSum > 0 ? Number(Math.max(-1, Math.min(1, (bull - bear) / Math.max(wSum * 0.5, 1e-9))).toFixed(3)) : 0;
    const conflict = total > 0 && Math.min(bull, bear) / total > conflictRatio;

    // ---- manage an open fused idea: it lives while its primary combo is still TETİK/AKTİF
    if (active) {
      const p = outs[active.primary];
      const stillOn = p && (p.state === 'AKTIF' || p.state === 'TETIK') && p.side === active.side;
      const stopHit = active.side === 'AL' ? px < active.stop : px > active.stop;
      const targetHit = active.side === 'AL' ? px >= active.tp : px <= active.tp;
      if (stillOn && !stopHit && !targetHit) {
        out.push({
          barCloseTs: ts,
          state: active.side === 'AL' ? 'AKTIF_AL' : 'AKTIF_SAT',
          side: active.side,
          directionScore,
          primary: active.primary,
          supporting: active.side === 'AL' ? supportingBull : supportingBear,
          opposing: active.side === 'AL' ? supportingBear : supportingBull,
          stopRef: p?.stopRef ?? active.stop,
          tpRef: active.tp,
          calibrated: fw.calibrated,
          reasons: [`${active.primary} pozisyonu sürüyor`],
        });
        if (p?.stopRef !== undefined) active.stop = p.stopRef;
        continue;
      }
      active = null;
    }

    // ---- primary trigger candidates (TETİK on this bar, weight > 0, risk gate open)
    const primaries = ALL.filter((cid) => {
      const o = outs[cid];
      if (!fw.calibrated && PRIMARY_NEEDS_MEASUREMENT.includes(cid)) return false;
      return o && o.state === 'TETIK' && o.side && (fw.weights[cid] ?? 0) > 0 && o.riskGate?.allowed !== false;
    });
    const trigBull = primaries.filter((cid) => outs[cid]!.side === 'AL');
    const trigBear = primaries.filter((cid) => outs[cid]!.side === 'SAT');

    if (trigBull.length > 0 && trigBear.length > 0) {
      out.push({ barCloseTs: ts, state: 'CELISKI', directionScore, supporting: [], opposing: [], calibrated: fw.calibrated, reasons: [`Ters tetikler: AL ${trigBull.join('+')} / SAT ${trigBear.join('+')}`] });
      continue;
    }
    const trig = trigBull.length > 0 ? trigBull : trigBear;
    if (trig.length === 0) {
      const watch = !conflict && Math.abs(directionScore) >= 0.5;
      out.push({
        barCloseTs: ts,
        state: conflict ? 'CELISKI' : watch ? 'IZLE' : 'NOTR',
        side: watch ? (directionScore > 0 ? 'AL' : 'SAT') : undefined,
        directionScore,
        supporting: directionScore >= 0 ? supportingBull : supportingBear,
        opposing: directionScore >= 0 ? supportingBear : supportingBull,
        calibrated: fw.calibrated,
        reasons: conflict ? ['Katmanlar arası çelişki yüksek'] : watch ? ['Kurulum var, tetik yok (izle)'] : [],
      });
      continue;
    }

    const side: 'AL' | 'SAT' = trigBull.length > 0 ? 'AL' : 'SAT';
    const sgn = side === 'AL' ? 1 : -1;
    // strongest primary by weight × |score|
    const primary = trig.reduce((best, cid) =>
      (fw.weights[cid] ?? 0) * Math.abs(outs[cid]!.score) > (fw.weights[best] ?? 0) * Math.abs(outs[best]!.score) ? cid : best
    );
    const po = outs[primary]!;

    const k4 = outs.K4;
    const k5 = outs.K5;
    const flowOpposes = primary !== 'K4' && k4 !== undefined && k4.state !== 'GECERSIZ' && k4.score * sgn < -0.15;
    const locationOpposes = primary !== 'K5' && k5 !== undefined && (k5.state === 'TETIK' || k5.state === 'HAZIR') && k5.side !== undefined && k5.side !== side;
    const stop = po.stopRef;
    const tp = po.tpRef;
    const rr = stop !== undefined && tp !== undefined && Math.abs(px - stop) > 0 ? Math.abs(tp - px) / Math.abs(px - stop) : undefined;
    const rrOk = rr !== undefined && rr >= minRR && (sgn === 1 ? stop! < px && tp! > px : stop! > px && tp! < px);

    if (conflict) reasons.push('Karşı yönde güçlü oy (çelişki)');
    if (flowOpposes) reasons.push('K4 akış ters yönde');
    if (locationOpposes) reasons.push('K5 konum ters yönde');
    if (!rrOk) reasons.push(rr !== undefined ? `R:R ${rr.toFixed(2)} < ${minRR}` : 'Stop/hedef yok');

    if (conflict || flowOpposes || locationOpposes || !rrOk) {
      out.push({
        barCloseTs: ts,
        state: conflict ? 'CELISKI' : 'IZLE',
        side,
        directionScore,
        primary,
        supporting: side === 'AL' ? supportingBull : supportingBear,
        opposing: side === 'AL' ? supportingBear : supportingBull,
        stopRef: stop,
        tpRef: tp,
        rr,
        calibrated: fw.calibrated,
        reasons,
      });
      continue;
    }

    const supporting = (side === 'AL' ? supportingBull : supportingBear).filter((c) => c !== primary);
    reasons.push(`${primary} tetik${supporting.length ? ` + destek: ${supporting.join(', ')}` : ''}`);
    if (k4 && k4.score * sgn > 0.1) reasons.push('K4 akış teyitli');
    if (k5 && k5.side === side && (k5.state === 'TETIK' || k5.state === 'HAZIR')) reasons.push('K5 seviye teyitli');
    active = { side, primary, stop: stop!, tp: tp! };
    out.push({
      barCloseTs: ts,
      state: side,
      side,
      directionScore,
      primary,
      supporting,
      opposing: side === 'AL' ? supportingBear : supportingBull,
      stopRef: stop,
      tpRef: tp,
      rr: rr !== undefined ? Number(rr.toFixed(2)) : undefined,
      calibrated: fw.calibrated,
      reasons,
    });
  }
  return out;
}
