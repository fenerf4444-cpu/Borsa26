import { Timeframe } from '../types/nexus';
import { ComboLabReport } from '../calibration/types';
import { ComboFusionWeights, fusionWeightsFor } from './fusionEngine';
import { ComboTunedParams, DEFAULT_TUNED_PARAMS } from './paramTuner';

/**
 * Persists the last MEASURED Katkı Lab result (weights + OOS-gated params) so the live chart uses it.
 * Nothing here is invented: with no stored report the live engine runs on defaults + evidence prior
 * and the UI says "kalibre edilmedi".
 */
const KEY = 'nexus_qe_combo_profile_v1';

export interface StoredComboProfile {
  savedAt: number;
  lab: ComboLabReport;
}

export function saveComboProfile(lab: ComboLabReport): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const slim: ComboLabReport = { ...lab, tuning: lab.tuning ? { ...lab.tuning, rows: lab.tuning.rows } : undefined };
    localStorage.setItem(KEY, JSON.stringify({ savedAt: Date.now(), lab: slim } satisfies StoredComboProfile));
  } catch {
    // storage full / private mode: live engine simply keeps defaults
  }
}

export function loadComboProfile(): StoredComboProfile | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredComboProfile;
    return parsed && parsed.lab && Array.isArray(parsed.lab.matrix) ? parsed : null;
  } catch {
    return null;
  }
}

export function liveComboSettings(tf: Timeframe, profile: StoredComboProfile | null): {
  params: ComboTunedParams;
  weights: ComboFusionWeights;
  paramsMeasured: boolean;
} {
  const tuned = profile?.lab.tuning?.paramsByTf?.[tf];
  return {
    params: tuned ?? DEFAULT_TUNED_PARAMS,
    weights: fusionWeightsFor(tf, profile?.lab ?? null),
    paramsMeasured: Boolean(tuned),
  };
}
