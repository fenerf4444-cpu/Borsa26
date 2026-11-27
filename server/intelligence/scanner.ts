import { buildDecisionSnapshot, DecisionSnapshot } from './snapshot';
import { getSharedMacroContext } from './marketContext';
import { Timeframe } from '../../src/types/nexus';

export type ScanMode = 'SCALP' | 'DAY' | 'SWING' | 'REVERSAL';

export interface ScanCandidate {
  candidateId: string;
  snapshotId: string;
  symbol: string;
  venue: string;
  marketType: 'SPOT' | 'PERP_RESEARCH';
  price: number;
  change24hPct: number | null;
  quoteVolume24hUsdt: number | null;
  spreadBps: number | null;
  closedRvol: number | null;
  timeframe: Timeframe;
  direction: 'LONG' | 'SHORT' | 'NO_TRADE';
  classification: DecisionSnapshot['classification'];
  finalClass: string;
  unifiedScore: number;
  confidence: number;
  regime: string;
  grossRR: number | null;
  netRR: number | null;
  researchRank: number;
  vetoes: string[];
  reasons: string[];
  bearishReasons: string[];
  plan: DecisionSnapshot['plan'];
}

export interface ScanJobResult {
  jobId: string;
  mode: ScanMode;
  marketType: 'SPOT' | 'PERP_RESEARCH';
  timeframe: Timeframe;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'CANCELLED' | 'FAILED';
  universeTotalCount: number;
  scannedUniverseCount: number;
  evaluatedCount: number;
  errorCount: number;
  passedCount: number;
  watchCount: number;
  vetoedCount: number;
  startedAt: string;
  completedAt: string;
  candidates: ScanCandidate[];
  watchCandidates: ScanCandidate[];
  vetoedCandidates: ScanCandidate[];
  noTradeMessage: string | null;
}

const scanJobs = new Map<string, ScanJobResult>();
const cancelledJobs = new Set<string>();

const STABLECOIN_BASES = new Set(['USDC', 'BUSD', 'TUSD', 'FDUSD', 'USDP', 'DAI', 'USDE', 'EUR', 'UST', 'USDD']);

function modeToTimeframe(mode: ScanMode): Timeframe {
  switch (mode) {
    case 'SCALP': return '5m';
    case 'DAY': return '15m';
    case 'SWING': return '4h';
    case 'REVERSAL': return '1h';
  }
}

export function selectTieredShortlist<T extends { symbol: string; quoteVolume: string; priceChangePercent: string }>(
  liquid: T[],
  maxCount = 16
): T[] {
  const chosen = new Map<string, T>();
  const add = (item: T | undefined) => {
    if (item && !chosen.has(item.symbol) && chosen.size < maxCount) {
      chosen.set(item.symbol, item);
    }
  };

  // 1. Core liquid benchmarks
  for (const b of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']) {
    add(liquid.find((x) => x.symbol === b));
  }
  // 2. Top volume leaders
  for (const x of liquid.slice(0, 6)) add(x);
  // 3. Top positive momentum movers
  const gainers = [...liquid].sort((a, b) => Number(b.priceChangePercent) - Number(a.priceChangePercent));
  for (const x of gainers.slice(0, 4)) add(x);
  // 4. Top pullback / reversal candidates
  const losers = [...liquid].sort((a, b) => Number(a.priceChangePercent) - Number(b.priceChangePercent));
  for (const x of losers.slice(0, 4)) add(x);
  // 5. Mid-cap liquid rotation
  for (const x of liquid.slice(6, 16)) add(x);

  return Array.from(chosen.values()).slice(0, maxCount);
}

export async function runOpportunityScan(
  mode: ScanMode,
  limit = 5,
  minQuoteVolumeUsdt = 10_000_000,
  marketType: 'SPOT' | 'PERP_RESEARCH' = 'SPOT'
): Promise<ScanJobResult> {
  const jobId = `scan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const startedAt = new Date().toISOString();
  const timeframe = modeToTimeframe(mode);

  const tickerUrl =
    marketType === 'SPOT'
      ? 'https://api.binance.com/api/v3/ticker/24hr'
      : 'https://fapi.binance.com/fapi/v1/ticker/24hr';

  const res = await fetch(tickerUrl, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    throw new Error(`Binance ${marketType} ticker listesi alınamadı (HTTP ${res.status})`);
  }
  const allTickers = (await res.json()) as Array<{
    symbol: string;
    quoteVolume: string;
    priceChangePercent: string;
    lastPrice: string;
  }>;

  const liquid = allTickers
    .filter((t) => {
      if (!t.symbol.endsWith('USDT')) return false;
      const base = t.symbol.slice(0, -4);
      if (STABLECOIN_BASES.has(base)) return false;
      if (base.endsWith('UP') || base.endsWith('DOWN') || base.endsWith('BULL') || base.endsWith('BEAR')) return false;
      const vol = Number(t.quoteVolume || 0);
      return vol >= minQuoteVolumeUsdt && Number(t.lastPrice || 0) > 0;
    })
    .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume));

  const shortlist = selectTieredShortlist(liquid, 14);
  const sharedMacro = await getSharedMacroContext();

  const actionableOrWatch: ScanCandidate[] = [];
  const vetoedCandidates: ScanCandidate[] = [];
  let evaluatedCount = 0;
  let errorCount = 0;

  const batchSize = 2;
  for (let i = 0; i < shortlist.length; i += batchSize) {
    if (cancelledJobs.has(jobId)) {
      const cancelled: ScanJobResult = {
        jobId,
        mode,
        marketType,
        timeframe,
        status: 'CANCELLED',
        universeTotalCount: allTickers.length,
        scannedUniverseCount: liquid.length,
        evaluatedCount,
        errorCount,
        passedCount: 0,
        watchCount: 0,
        vetoedCount: vetoedCandidates.length,
        startedAt,
        completedAt: new Date().toISOString(),
        candidates: [],
        watchCandidates: [],
        vetoedCandidates,
        noTradeMessage: 'Tarama kullanıcı tarafından iptal edildi.',
      };
      scanJobs.set(jobId, cancelled);
      return cancelled;
    }

    if (i > 0) await new Promise((r) => setTimeout(r, 150));

    const batch = shortlist.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      batch.map((item) => buildDecisionSnapshot(item.symbol, timeframe, marketType, sharedMacro))
    );

    for (const s of settled) {
      if (s.status !== 'fulfilled') {
        errorCount += 1;
        continue;
      }
      evaluatedCount += 1;
      const snap = s.value;
      const a = snap.assessment;
      const rr = snap.plan.netRR ?? 0;

      // Pure researchRank without mixing vetoed items via arbitrary penalty
      const researchRank = Number(
        (a.confidence * 0.55 + Math.min(Math.max(rr, 0), 4) * 10 + snap.dataQualityScore * 15).toFixed(2)
      );

      const cand: ScanCandidate = {
        candidateId: `cand_${snap.symbol}_${mode}_${snap.hash}`,
        snapshotId: snap.id,
        symbol: snap.symbol,
        venue: snap.venue,
        marketType: snap.marketType,
        price: snap.price,
        change24hPct: snap.change24hPct,
        quoteVolume24hUsdt: snap.quoteVolume24hUsdt,
        spreadBps: snap.spreadBps,
        closedRvol: snap.closedRvol,
        timeframe,
        direction: snap.plan.direction,
        classification: snap.classification,
        finalClass: a.finalClass,
        unifiedScore: a.unifiedScore,
        confidence: a.confidence,
        regime: a.regime,
        grossRR: snap.plan.grossRR,
        netRR: snap.plan.netRR,
        researchRank,
        vetoes: snap.vetoes,
        reasons: (a.reasons || []).slice(0, 4),
        bearishReasons: (a.votes || []).filter((v) => v.vote === 'SAT').slice(0, 3).map((v) => `${v.name}: SAT`),
        plan: snap.plan,
      };

      if (snap.vetoes.length > 0 || snap.plan.direction === 'NO_TRADE') {
        vetoedCandidates.push(cand);
      } else {
        actionableOrWatch.push(cand);
      }
    }
  }

  actionableOrWatch.sort((a, b) => b.researchRank - a.researchRank);
  vetoedCandidates.sort((a, b) => b.researchRank - a.researchRank);

  const topCandidates = actionableOrWatch.slice(0, limit);
  const watchCandidates = actionableOrWatch.slice(limit, limit + 4);
  const status: ScanJobResult['status'] = errorCount > 0 ? 'PARTIAL' : 'COMPLETED';

  const result: ScanJobResult = {
    jobId,
    mode,
    marketType,
    timeframe,
    status,
    universeTotalCount: allTickers.length,
    scannedUniverseCount: liquid.length,
    evaluatedCount,
    errorCount,
    passedCount: actionableOrWatch.length,
    watchCount: watchCandidates.length,
    vetoedCount: vetoedCandidates.length,
    startedAt,
    completedAt: new Date().toISOString(),
    candidates: topCandidates,
    watchCandidates,
    vetoedCandidates: vetoedCandidates.slice(0, 6),
    noTradeMessage:
      actionableOrWatch.length === 0
        ? `Taranan ${liquid.length} likit parite içinden değerlendirilen ${evaluatedCount} adaydan hiçbiri tüm risk/veri/net R:R kapılarını geçemedi (BEKLE).`
        : null,
  };

  if (scanJobs.size > 30) {
    const oldest = scanJobs.keys().next().value;
    if (oldest) scanJobs.delete(oldest);
  }
  scanJobs.set(jobId, result);
  return result;
}

export function getScanJob(jobId: string): ScanJobResult | undefined {
  return scanJobs.get(jobId);
}

export function cancelScanJob(jobId: string): boolean {
  cancelledJobs.add(jobId);
  return true;
}
