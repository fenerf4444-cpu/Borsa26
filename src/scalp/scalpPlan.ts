/**
 * Scalp Tarayıcı — canlı fiyatla işlem planı, maliyet, merdiven, üst TF uyumu ve özet istatistikler.
 * Saf fonksiyonlar (test edilebilir). Olasılık / "güven %" üretilmez.
 */

import { Timeframe } from '../types/nexus';
import { getIntervalSeconds } from '../services/marketData';
import { ScalpTargetMode, ScalpTfResult, scalpCostR, scalpTargetPrice } from './scalpCompute';
import type { ComboId } from '../calibration/types';

export const SCALP_TFS: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h'];

/** Higher TF fed to the combo engine as HTF context (same mapping as the parameter tuner). */
export function engineHtfFor(tf: Timeframe): Timeframe | null {
  if (tf === '1m' || tf === '5m') return '1h';
  if (tf === '15m' || tf === '30m' || tf === '1h') return '4h';
  if (tf === '4h') return '1d';
  return null;
}

export type ScalpCostLevel = 'OK' | 'YUKSEK' | 'DUVAR';
export type ScalpSetupStatus = 'TAZE' | 'AKTIF' | 'KACTI';

export interface ScalpLadderRung {
  label: string;
  price: number;
  /** Distance in R from the live entry (gross). */
  r: number;
  /** R after round-trip cost (r - costR). */
  netR: number;
  isModeTarget: boolean;
}

export interface ScalpHtfView {
  tf: Timeframe;
  state: string;
  side?: 'AL' | 'SAT';
  score: number;
}

export interface ScalpSetup {
  id: string;
  symbol: string;
  tf: Timeframe;
  side: 'AL' | 'SAT';
  status: ScalpSetupStatus;
  ageBars: number;
  ageMin: number;
  triggerTs: number;
  entryRef: number;
  livePrice: number;
  priceSource: 'DEFTER' | 'TICKER' | 'KAPANIS';
  stop: number;
  comboTarget: number;
  target: number;
  stopPct: number;
  rrGross: number;
  rrNet: number;
  costR: number;
  costPct: number;
  spreadPct: number | null;
  costLevel: ScalpCostLevel;
  driftR: number;
  ladder: ScalpLadderRung[];
  timeStopBars: number;
  timeStopAt: number;
  primary?: ComboId;
  supporting: ComboId[];
  opposing: ComboId[];
  reasons: string[];
  primaryReasons: string[];
  htf: ScalpHtfView[];
  htfAgainst: boolean;
  mtfSameSide: number;
  quoteVolume24h: number;
  change24h: number;
  calibrated: boolean;
}

export type ScalpExclusion = 'STOP_GECILDI' | 'HEDEF_GECILDI' | 'BAYAT_VERI' | 'RR_YOK';

export function costLevelOf(costR: number): ScalpCostLevel {
  if (costR <= 0.15) return 'OK';
  if (costR <= 0.3) return 'YUKSEK';
  return 'DUVAR';
}

/** Up to two computed higher TFs used to judge alignment. */
export function alignmentTfsFor(tf: Timeframe, computed: Timeframe[]): Timeframe[] {
  const order = SCALP_TFS;
  const idx = order.indexOf(tf);
  return order.slice(idx + 1).filter((t) => computed.includes(t)).slice(0, 2);
}

export function buildScalpSetup(params: {
  r: ScalpTfResult;
  nowMs: number;
  book?: { bid: number; ask: number } | null;
  ticker?: { lastPrice: number; quoteVolume: number; priceChangePercent: number } | null;
  targetMode: ScalpTargetMode;
  timeStopBars: number;
  chaseLimitR?: number;
  higher: ScalpTfResult[];
  sameSymbolOthers: ScalpTfResult[];
}): { setup: ScalpSetup | null; excluded?: ScalpExclusion } {
  const { r, nowMs, book, ticker, targetMode, timeStopBars, chaseLimitR = 0.5, higher, sameSymbolOthers } = params;
  const sig = r.signal;
  if (!sig) return { setup: null };
  const intervalSec = getIntervalSeconds(r.tf);
  // Data must reach the newest closed bar (allow one interval of lag + 90 s)
  const newestClosedOpen = Math.floor(nowMs / 1000 / intervalSec) * intervalSec - intervalSec;
  if (r.lastClosedTs < newestClosedOpen - intervalSec - 90) return { setup: null, excluded: 'BAYAT_VERI' };

  const side = sig.side;
  const sgn = side === 'AL' ? 1 : -1;
  let live = r.lastClose;
  let priceSource: ScalpSetup['priceSource'] = 'KAPANIS';
  let spreadFrac: number | null = null;
  if (book && book.bid > 0 && book.ask >= book.bid) {
    // Entry at market: buy at ask, sell at bid
    live = side === 'AL' ? book.ask : book.bid;
    spreadFrac = (book.ask - book.bid) / ((book.ask + book.bid) / 2);
    priceSource = 'DEFTER';
  } else if (ticker && ticker.lastPrice > 0) {
    live = ticker.lastPrice;
    priceSource = 'TICKER';
  }

  if ((live - sig.stop) * sgn <= 0) return { setup: null, excluded: 'STOP_GECILDI' };
  if ((sig.comboTarget - live) * sgn <= 0) return { setup: null, excluded: 'HEDEF_GECILDI' };

  const target = scalpTargetPrice(targetMode, side, live, sig.stop, sig.comboTarget);
  const risk = Math.abs(live - sig.stop);
  const reward = (target - live) * sgn;
  if (!(risk > 0) || !(reward > 0)) return { setup: null, excluded: 'RR_YOK' };

  const costR = scalpCostR(live, sig.stop, r.atrPct, timeStopBars, r.tf, spreadFrac ?? 0);
  const stopPct = (risk / live) * 100;
  const rrGross = reward / risk;
  const rrNet = (rrGross - costR) / (1 + costR);
  const riskRef = Math.abs(sig.entryRef - sig.stop);
  const driftR = riskRef > 0 ? ((live - sig.entryRef) * sgn) / riskRef : 0;
  const status: ScalpSetupStatus = driftR > chaseLimitR ? 'KACTI' : sig.ageBars === 0 ? 'TAZE' : 'AKTIF';

  const comboR = ((sig.comboTarget - live) * sgn) / risk;
  const rungs: Array<{ label: string; r: number; mode: boolean }> = [
    { label: 'TP1 · 0,5R', r: 0.5, mode: false },
    { label: 'TP2 · 1R', r: 1, mode: targetMode === 'R1' },
  ];
  if (targetMode === 'R15') rungs.push({ label: 'TP3 · 1,5R', r: 1.5, mode: true });
  if (comboR > 1.05) rungs.push({ label: `Kombo hedefi · ${comboR.toFixed(2)}R`, r: comboR, mode: targetMode === 'KOMBO' });
  const ladder: ScalpLadderRung[] = rungs
    .sort((a, b) => a.r - b.r)
    .map((x) => ({
      label: x.label,
      price: live + sgn * x.r * risk,
      r: Number(x.r.toFixed(2)),
      netR: Number((x.r - costR).toFixed(2)),
      isModeTarget: x.mode,
    }));

  const htf: ScalpHtfView[] = higher.map((h) => ({ tf: h.tf, state: h.fusedState, side: h.fusedSide, score: h.directionScore }));
  const htfAgainst = higher.some((h) => {
    const directional = ['AL', 'SAT', 'AKTIF_AL', 'AKTIF_SAT', 'IZLE'].includes(h.fusedState);
    return (directional && h.fusedSide !== undefined && h.fusedSide !== side) || h.directionScore * sgn <= -0.5;
  });
  const mtfSameSide = sameSymbolOthers.filter((o) => o.signal && o.signal.side === side).length;

  return {
    setup: {
      id: `${r.symbol}|${r.tf}|${sig.triggerTs}`,
      symbol: r.symbol,
      tf: r.tf,
      side,
      status,
      ageBars: sig.ageBars,
      ageMin: Math.max(0, Math.round((nowMs / 1000 - (sig.triggerTs + intervalSec)) / 60)),
      triggerTs: sig.triggerTs,
      entryRef: sig.entryRef,
      livePrice: live,
      priceSource,
      stop: sig.stop,
      comboTarget: sig.comboTarget,
      target,
      stopPct: Number(stopPct.toFixed(3)),
      rrGross: Number(rrGross.toFixed(2)),
      rrNet: Number(rrNet.toFixed(2)),
      costR: Number(costR.toFixed(3)),
      costPct: Number((costR * stopPct).toFixed(3)),
      spreadPct: spreadFrac === null ? null : Number((spreadFrac * 100).toFixed(4)),
      costLevel: costLevelOf(costR),
      driftR: Number(driftR.toFixed(2)),
      ladder,
      timeStopBars,
      timeStopAt: (sig.triggerTs + intervalSec * (1 + timeStopBars)) * 1000,
      primary: sig.primary,
      supporting: sig.supporting,
      opposing: sig.opposing,
      reasons: sig.reasons,
      primaryReasons: sig.primaryReasons,
      htf,
      htfAgainst,
      mtfSameSide,
      quoteVolume24h: ticker?.quoteVolume ?? 0,
      change24h: ticker?.priceChangePercent ?? 0,
      calibrated: r.calibrated,
    },
  };
}

export interface RSummary {
  n: number;
  meanR: number | null;
  ci95: [number, number] | null;
  positivePct: number | null;
}

/** Mean net R with a normal-approximation 95 % interval. No probability is inferred. */
export function summarizeR(values: number[]): RSummary {
  const n = values.length;
  if (n === 0) return { n: 0, meanR: null, ci95: null, positivePct: null };
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const variance = n > 1 ? values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
  const half = n > 1 ? 1.96 * Math.sqrt(variance / n) : NaN;
  return {
    n,
    meanR: Number(mean.toFixed(3)),
    ci95: Number.isFinite(half) ? [Number((mean - half).toFixed(3)), Number((mean + half).toFixed(3))] : null,
    positivePct: Number(((values.filter((v) => v > 0).length / n) * 100).toFixed(1)),
  };
}
