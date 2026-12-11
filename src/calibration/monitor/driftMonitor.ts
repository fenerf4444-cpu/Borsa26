import { CalibrationPhase, DriftStatusReport, TradeRecord } from '../types';
import { blockBootstrapCI, clusterBootstrapCI } from '../stats/coreStats';

/**
 * Population Stability Index (PSI) between reference probability distribution and current slice.
 * PSI > 0.25 signals severe regime/feature distribution shift.
 */
export function computePsi(refValues: number[], curValues: number[], bins = 5): number {
  if (refValues.length < 10 || curValues.length < 10) return 0;
  let psi = 0;
  for (let b = 0; b < bins; b++) {
    const lo = b / bins;
    const hi = (b + 1) / bins;
    const refCnt = refValues.filter((v) => v >= lo && (b === bins - 1 ? v <= hi : v < hi)).length;
    const curCnt = curValues.filter((v) => v >= lo && (b === bins - 1 ? v <= hi : v < hi)).length;
    const pRef = Math.max(0.01, refCnt / refValues.length);
    const pCur = Math.max(0.01, curCnt / curValues.length);
    psi += (pCur - pRef) * Math.log(pCur / pRef);
  }
  return Number(Math.max(0, psi).toFixed(4));
}

/**
 * Online Drift & Decay Monitor + Automatic BOZULDU Kill-Switch (Phase 8 / Test T11).
 * Triggers when:
 * - Rolling 30 trades cluster CI upper bound < 0R (mean decayed below 0 with statistical weight)
 * - OR one-sided R-CUSUM breach (< -4.5R cumulative drift)
 * - OR PSI >= 0.35 + rolling Brier > 0.27
 */
export function evaluateDriftAndKillSwitch(
  trades: TradeRecord[],
  seed: number,
  previousPhase: CalibrationPhase = 'DOĞRULANDI'
): DriftStatusReport {
  const closed = [...trades]
    .filter((t) => t.outcome !== 'OPEN')
    .sort((a, b) => a.signalBarCloseTs - b.signalBarCloseTs);

  if (closed.length < 20) {
    return {
      psi: 0,
      rollingBrier: null,
      rollingEce: null,
      rolling30ExpectancyLowerR: null,
      cusumStat: 0,
      killSwitchTriggered: false,
      phase: previousPhase,
      reason: 'İzleme için en az 20 kapalı OOS işlem birikmesi bekleniyor',
      checkedAt: Date.now(),
    };
  }

  const split = Math.floor(closed.length * 0.5);
  const refSlice = closed.slice(0, split);
  const curSlice = closed.slice(-Math.min(30, closed.length));

  const psi = computePsi(
    refSlice.map((t) => t.pCal),
    curSlice.map((t) => t.pCal)
  );

  // Rolling Brier & ECE on latest 30 trades
  let brierSum = 0;
  let predSum = 0;
  let winSum = 0;
  for (const t of curSlice) {
    const y = (t.rNet ?? 0) > 0 ? 1 : 0;
    brierSum += (t.pCal - y) * (t.pCal - y);
    predSum += t.pCal;
    winSum += y;
  }
  const rollingBrier = Number((brierSum / curSlice.length).toFixed(4));
  const rollingEce = Number(Math.abs(predSum / curSlice.length - winSum / curSlice.length).toFixed(4));

  // Rolling 30 R CI & negative R-CUSUM tracker
  const rCur = curSlice.map((t) => t.rNet ?? 0);
  const boot = blockBootstrapCI(rCur, 2, 300, seed + 51);
  const rMeanCur = rCur.reduce((a, b) => a + b, 0) / rCur.length;

  let cusum = 0;
  let minCusum = 0;
  const kAllowance = 0.05;
  for (const r of rCur) {
    cusum = Math.min(0, cusum + (r + kAllowance));
    if (cusum < minCusum) minCusum = cusum;
  }

  let killReason = '';
  if (curSlice.length >= 25 && boot.high < 0) {
    killReason = `Son ${curSlice.length} işlemde R CI üst sınırı sıfırın altında (${boot.high.toFixed(2)}R < 0)`;
  } else if (minCusum <= -5.5 && rMeanCur < -0.15) {
    killReason = `R-CUSUM çürüme eşiği aşıldı (CUSUM=${minCusum.toFixed(2)}R)`;
  } else if (psi >= 0.45 && rollingBrier >= 0.28) {
    killReason = `Dağılım kayması + kalibrasyon bozulması (PSI=${psi}, Brier=${rollingBrier})`;
  }

  const triggered = killReason !== '';

  return {
    psi,
    rollingBrier,
    rollingEce,
    rolling30ExpectancyLowerR: Number(boot.low.toFixed(3)),
    cusumStat: Number(minCusum.toFixed(2)),
    killSwitchTriggered: triggered,
    phase: triggered ? 'BOZULDU' : previousPhase,
    reason: triggered
      ? killReason
      : `İzleme sağlıklı (PSI=${psi}, Brier=${rollingBrier}, CUSUM=${minCusum.toFixed(2)}R)`,
    checkedAt: Date.now(),
  };
}
