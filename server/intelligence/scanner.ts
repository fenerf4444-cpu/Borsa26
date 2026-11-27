import { buildDecisionSnapshot, DecisionSnapshot } from './snapshot';
import { Timeframe } from '../../src/types/nexus';

export type ScanMode = 'SCALP' | 'DAY' | 'SWING' | 'REVERSAL';

export interface ScanCandidate {
  candidateId: string;
  snapshotId: string;
  symbol: string;
  price: number;
  change24hPct: number | null;
  quoteVolume24hUsdt: number | null;
  spreadBps: number | null;
  timeframe: Timeframe;
  direction: 'LONG' | 'SHORT' | 'NO_TRADE';
  finalClass: string;
  unifiedScore: number;
  confidence: number;
  regime: string;
  netRR: number | null;
  riskAdjustedRank: number;
  vetoes: string[];
  reasons: string[];
  bearishReasons: string[];
  plan: DecisionSnapshot['plan'];
}

export interface ScanJobResult {
  jobId: string;
  mode: ScanMode;
  status: 'COMPLETED' | 'CANCELLED' | 'FAILED';
  scannedUniverseCount: number;
  evaluatedCount: number;
  passedCount: number;
  startedAt: string;
  completedAt: string;
  candidates: ScanCandidate[];
  noTradeMessage: string | null;
}

const scanJobs = new Map<string, ScanJobResult>();
const cancelledJobs = new Set<string>();

const STABLECOIN_BASES = new Set(['USDC', 'BUSD', 'TUSD', 'FDUSD', 'USDP', 'DAI', 'USDE', 'EUR']);

function modeToTimeframe(mode: ScanMode): Timeframe {
  switch (mode) {
    case 'SCALP':
      return '5m';
    case 'DAY':
      return '15m';
    case 'SWING':
      return '4h';
    case 'REVERSAL':
      return '1h';
  }
}

export async function runOpportunityScan(
  mode: ScanMode,
  limit = 5,
  minQuoteVolumeUsdt = 10_000_000
): Promise<ScanJobResult> {
  const jobId = `scan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const startedAt = new Date().toISOString();
  const timeframe = modeToTimeframe(mode);

  // 1. Fetch 24h tickers from Binance Futures
  const res = await fetch('https://fapi.binance.com/fapi/v1/ticker/24hr', {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Binance Futures ticker listesi alınamadı (HTTP ${res.status})`);
  }
  const allTickers = (await res.json()) as Array<{
    symbol: string;
    quoteVolume: string;
    priceChangePercent: string;
    lastPrice: string;
  }>;

  // 2. Universe liquidity & quality filter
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

  // Take top 10 liquid pairs (bounded for Render Free CPU/memory & Binance rate limits)
  const shortlist = liquid.slice(0, 10);
  const candidates: ScanCandidate[] = [];

  // Bounded concurrency (2 at a time)
  const batchSize = 2;
  for (let i = 0; i < shortlist.length; i += batchSize) {
    if (i > 0) {
      await new Promise((r) => setTimeout(r, 150));
    }
    if (cancelledJobs.has(jobId)) {
      const cancelled: ScanJobResult = {
        jobId,
        mode,
        status: 'CANCELLED',
        scannedUniverseCount: liquid.length,
        evaluatedCount: i,
        passedCount: candidates.length,
        startedAt,
        completedAt: new Date().toISOString(),
        candidates: [],
        noTradeMessage: 'Tarama kullanıcı tarafından iptal edildi.',
      };
      scanJobs.set(jobId, cancelled);
      return cancelled;
    }

    const batch = shortlist.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      batch.map((item) => buildDecisionSnapshot(item.symbol, timeframe, 'PERP_RESEARCH'))
    );

    for (const s of settled) {
      if (s.status !== 'fulfilled') continue;
      const snap = s.value;
      const a = snap.assessment;
      const rr = snap.plan.netRR ?? 0;
      const vetoPenalty = snap.vetoes.length > 0 ? -40 : 0;
      const directionBonus = snap.plan.direction !== 'NO_TRADE' ? 20 : 0;
      const riskAdjustedRank = Number(
        (a.confidence * 0.55 + Math.min(rr, 4) * 10 + snap.dataQualityScore * 15 + directionBonus + vetoPenalty).toFixed(2)
      );

      candidates.push({
        candidateId: `cand_${snap.symbol}_${mode}`,
        snapshotId: snap.id,
        symbol: snap.symbol,
        price: snap.price,
        change24hPct: snap.change24hPct,
        quoteVolume24hUsdt: snap.quoteVolume24hUsdt,
        spreadBps: snap.spreadBps,
        timeframe,
        direction: snap.plan.direction,
        finalClass: a.finalClass,
        unifiedScore: a.unifiedScore,
        confidence: a.confidence,
        regime: a.regime,
        netRR: snap.plan.netRR,
        riskAdjustedRank,
        vetoes: snap.vetoes,
        reasons: (a.reasons || []).slice(0, 4),
        bearishReasons: (a.votes || []).filter((v) => v.vote === 'SAT').slice(0, 3).map((v) => `${v.name}: SAT`),
        plan: snap.plan,
      });
    }
  }

  candidates.sort((a, b) => b.riskAdjustedRank - a.riskAdjustedRank);
  const top = candidates.slice(0, limit);
  const actionable = top.filter((c) => c.direction !== 'NO_TRADE' && c.vetoes.length === 0);

  const result: ScanJobResult = {
    jobId,
    mode,
    status: 'COMPLETED',
    scannedUniverseCount: liquid.length,
    evaluatedCount: shortlist.length,
    passedCount: actionable.length,
    startedAt,
    completedAt: new Date().toISOString(),
    candidates: top,
    noTradeMessage:
      actionable.length === 0
        ? 'Şu anda tüm risk/veri/R:R kapılarını geçen doğrulanmış işlem adayı yok (NO_TRADE). En yakın izleme adayları aşağıda listelenmiştir.'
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
