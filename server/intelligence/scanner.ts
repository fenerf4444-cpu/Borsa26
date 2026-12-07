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
const radarCache = new Map<string, { expiresAt: number; result: ScanJobResult }>();
const previousSymbolDirection = new Map<string, { direction: 'LONG' | 'SHORT'; score: number; barBucket: number }>();

const STABLECOIN_BASES = new Set(['USDC', 'BUSD', 'TUSD', 'FDUSD', 'USDP', 'DAI', 'USDE', 'EUR', 'UST', 'USDD']);

function modeToTimeframe(mode: ScanMode): Timeframe {
  switch (mode) {
    case 'SCALP': return '5m';
    case 'DAY': return '15m';
    case 'SWING': return '4h';
    case 'REVERSAL': return '1h';
  }
}

function closedBarBucket(tf: Timeframe, nowMs = Date.now()): number {
  const sec =
    tf === '5m' ? 300 : tf === '15m' ? 900 : tf === '1h' ? 3600 : 14400;
  return Math.floor(nowMs / (sec * 1000));
}

export function selectTieredShortlist<T extends { symbol: string; quoteVolume: string; priceChangePercent: string }>(
  liquid: T[],
  maxCount = 18
): T[] {
  const chosen = new Map<string, T>();
  const add = (item: T | undefined) => {
    if (item && !chosen.has(item.symbol) && chosen.size < maxCount) {
      chosen.set(item.symbol, item);
    }
  };

  // 1. Core liquid benchmarks (deterministic anchor universe)
  for (const b of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'AVAXUSDT']) {
    add(liquid.find((x) => x.symbol === b));
  }
  // 2. Top volume leaders
  for (const x of liquid.slice(0, 8)) add(x);
  // 3. Top positive momentum movers (alphabetical tie-breaker prevents jitter)
  const gainers = [...liquid].sort(
    (a, b) => Number(b.priceChangePercent) - Number(a.priceChangePercent) || a.symbol.localeCompare(b.symbol)
  );
  for (const x of gainers.slice(0, 3)) add(x);
  // 4. Top pullback / reversal candidates
  const losers = [...liquid].sort(
    (a, b) => Number(a.priceChangePercent) - Number(b.priceChangePercent) || a.symbol.localeCompare(b.symbol)
  );
  for (const x of losers.slice(0, 3)) add(x);
  // 5. Mid-cap liquid rotation
  for (const x of liquid.slice(8, 24)) add(x);

  return Array.from(chosen.values()).slice(0, maxCount);
}

function toPlainSupportReasons(snap: DecisionSnapshot): string[] {
  const out: string[] = [];
  if (snap.utNadaraya && snap.utNadaraya.direction !== 'NÖTR') {
    const dirWord = snap.utNadaraya.direction === 'AL' ? 'yükseliş' : 'düşüş';
    out.push(`Kısa ve orta vadeli yön birleşimi ${dirWord} yönünde (${snap.utNadaraya.zone.toLowerCase()}).`);
  }
  if (snap.assessment.formations && snap.assessment.formations.length > 0) {
    const topForm = snap.assessment.formations[0];
    out.push(`Fiyat yapısında ${topForm.name.toLowerCase()} oluşumu yönü destekliyor.`);
  }
  if (snap.closedRvol !== null && snap.closedRvol >= 1.2) {
    out.push(`İşlem hacmi normalin ${snap.closedRvol} katına çıktı; piyasada gerçek ilgi var.`);
  }
  if (snap.assessment.htfAlignmentLabel && !snap.assessment.htfAlignmentLabel.includes('ÇELİŞ')) {
    out.push(`Üst zaman dilimleri mevcut yönü destekliyor.`);
  }
  if (snap.plan.netRR !== null && snap.plan.netRR >= 1.5) {
    out.push(`Kazanç potansiyeli alınan riskin ${snap.plan.netRR} katı seviyesinde.`);
  }
  if (out.length === 0) {
    out.push('Göstergeler uyumlu ilerliyor, fiyat düzenli görünüyor.');
  }
  return out.slice(0, 4);
}

function toPlainCautionReasons(snap: DecisionSnapshot): string[] {
  const out: string[] = [];
  if (snap.vetoes.length > 0) {
    out.push(snap.vetoes[0]);
  }
  const opposingCount = (snap.assessment.votes || []).filter(
    (v) =>
      (snap.plan.direction === 'LONG' && v.vote === 'SAT') ||
      (snap.plan.direction === 'SHORT' && v.vote === 'AL')
  ).length;
  if (opposingCount > 0) {
    out.push(`${opposingCount} gösterge şu an temkinli veya ters yönde bekliyor.`);
  }
  if (snap.closedRvol !== null && snap.closedRvol < 0.8) {
    out.push('İşlem hacmi şu an düşük; hareketler yavaş kalabilir.');
  }
  return out.slice(0, 3);
}

export async function runOpportunityScan(
  mode: ScanMode,
  limit = 5,
  minQuoteVolumeUsdt = 10_000_000,
  marketType: 'SPOT' | 'PERP_RESEARCH' = 'SPOT',
  calibrationVersion = 0
): Promise<ScanJobResult> {
  const timeframe = modeToTimeframe(mode);
  const bucket = closedBarBucket(timeframe);
  const cacheKey = `${mode}_${marketType}_${limit}_${minQuoteVolumeUsdt}_${bucket}_v${calibrationVersion}`;
  const cachedEntry = radarCache.get(cacheKey);
  if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return cachedEntry.result;
  }

  const jobId = `scan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const startedAt = new Date().toISOString();

  const tickerUrl =
    marketType === 'SPOT'
      ? 'https://api.binance.com/api/v3/ticker/24hr'
      : 'https://fapi.binance.com/fapi/v1/ticker/24hr';

  const res = await fetch(tickerUrl, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    throw new Error(`Canlı piyasa listesi şu an alınamadı (Hata ${res.status}).`);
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
    .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume) || a.symbol.localeCompare(b.symbol));

  const shortlist = selectTieredShortlist(liquid, 18);
  const sharedMacro = await getSharedMacroContext();

  const actionableOrWatch: ScanCandidate[] = [];
  const vetoedCandidates: ScanCandidate[] = [];
  let evaluatedCount = 0;
  let errorCount = 0;

  const batchSize = 3;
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
        noTradeMessage: 'Tarama isteğin üzerine durduruldu.',
      };
      scanJobs.set(jobId, cancelled);
      return cancelled;
    }

    if (i > 0) await new Promise((r) => setTimeout(r, 120));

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

      // Multi-pillar checks: formations, AutoFib alignment, temporal accuracy leaders, UT+NW, RVOL
      const expectedTradeVote = snap.plan.direction === 'LONG' ? 'AL' : snap.plan.direction === 'SHORT' ? 'SAT' : 'NÖTR';
      const fibVote = a.votes.find((v) => v.name.includes('AutoFib'))?.vote ?? 'NÖTR';
      const fibAligned = expectedTradeVote !== 'NÖTR' && fibVote === expectedTradeVote;
      const fibConflict = expectedTradeVote !== 'NÖTR' && fibVote !== 'NÖTR' && fibVote !== expectedTradeVote;

      const temporalTop = a.temporalTopIndicators ?? [];
      const temporalAlignCount = temporalTop.filter((t) => t.vote === expectedTradeVote).length;
      const temporalOpposeCount = temporalTop.filter(
        (t) => expectedTradeVote !== 'NÖTR' && t.vote !== 'NÖTR' && t.vote !== expectedTradeVote
      ).length;

      const expectedFormDir =
        expectedTradeVote === 'AL' ? 'YUKARI' : expectedTradeVote === 'SAT' ? 'AŞAĞI' : 'NÖTR';
      const hasAlignedFormation = Boolean(
        a.formations?.some((f) => f.predictedDirection === expectedFormDir && f.confidence >= 60)
      );

      // Hysteresis guard against sudden LONG <-> SHORT flip-flops on consecutive bars
      const hystKey = `${snap.symbol}_${timeframe}_${marketType}`;
      const prevHist = previousSymbolDirection.get(hystKey);
      const vetoes = [...snap.vetoes];
      let direction = snap.plan.direction;

      if (
        prevHist &&
        direction !== 'NO_TRADE' &&
        prevHist.direction !== direction &&
        prevHist.barBucket !== bucket
      ) {
        const scoreSwing = Math.abs(a.unifiedScore - prevHist.score);
        if (scoreSwing < 10 && (!a.htfAligned || a.confidence < 75)) {
          direction = 'NO_TRADE';
          vetoes.push('Yön değişimi henüz yeterince güçlenmedi; önceki sinyalle çeliştiği için beklemeye alındı.');
        }
      }

      if (direction !== 'NO_TRADE' && fibConflict && !a.htfAligned) {
        direction = 'NO_TRADE';
        vetoes.push('Fiyat kritik destek veya direnç bölgesine ters düştüğü için ek onay bekleniyor.');
      }

      if (direction !== 'NO_TRADE' && temporalOpposeCount >= 3 && temporalAlignCount === 0) {
        direction = 'NO_TRADE';
        vetoes.push('Bu zaman diliminde en tutarlı göstergelerin çoğu mevcut yöne katılmıyor.');
      }

      if (direction === 'LONG' || direction === 'SHORT') {
        previousSymbolDirection.set(hystKey, { direction, score: a.unifiedScore, barBucket: bucket });
      }

      const utBonus =
        snap.utNadaraya &&
        ((direction === 'LONG' && snap.utNadaraya.direction === 'AL') ||
          (direction === 'SHORT' && snap.utNadaraya.direction === 'SAT'))
          ? 8
          : 0;
      const rvolBonus = snap.closedRvol !== null && snap.closedRvol >= 1.25 ? 5 : 0;
      const fibBonus = fibAligned ? 6 : 0;
      const formBonus = hasAlignedFormation ? 6 : 0;
      const temporalBonus = temporalAlignCount * 2.5;

      const researchRank = Number(
        (
          a.confidence * 0.52 +
          Math.min(Math.max(rr, 0), 4) * 9 +
          snap.dataQualityScore * 14 +
          utBonus +
          rvolBonus +
          fibBonus +
          formBonus +
          temporalBonus
        ).toFixed(2)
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
        direction,
        classification: vetoes.length > 0 || direction === 'NO_TRADE' ? 'VETOED' : snap.classification,
        finalClass: a.finalClass,
        unifiedScore: a.unifiedScore,
        confidence: a.confidence,
        regime: a.regime,
        grossRR: snap.plan.grossRR,
        netRR: snap.plan.netRR,
        researchRank,
        vetoes,
        reasons: toPlainSupportReasons(snap),
        bearishReasons: toPlainCautionReasons({ ...snap, vetoes }),
        plan: direction === 'NO_TRADE' ? { ...snap.plan, direction: 'NO_TRADE' } : snap.plan,
      };

      if (vetoes.length > 0 || direction === 'NO_TRADE') {
        vetoedCandidates.push(cand);
      } else {
        actionableOrWatch.push(cand);
      }
    }
  }

  actionableOrWatch.sort((a, b) => b.researchRank - a.researchRank || a.symbol.localeCompare(b.symbol));
  vetoedCandidates.sort((a, b) => b.researchRank - a.researchRank || a.symbol.localeCompare(b.symbol));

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
        ? `Yüksek hacimli ${evaluatedCount} coin tarandı ancak şu an tüm güvenlik ve kazanç-risk şartlarını sağlayan temiz bir fırsat çıkmadı. Acele etmeden beklemek daha güvenli.`
        : null,
  };

  if (scanJobs.size > 30) {
    const oldest = scanJobs.keys().next().value;
    if (oldest) scanJobs.delete(oldest);
  }
  scanJobs.set(jobId, result);

  if (status === 'COMPLETED') {
    const ttlMs = timeframe === '5m' ? 90_000 : 180_000;
    radarCache.set(cacheKey, { expiresAt: Date.now() + ttlMs, result });
  }

  return result;
}

export function getScanJob(jobId: string): ScanJobResult | undefined {
  return scanJobs.get(jobId);
}

export function cancelScanJob(jobId: string): boolean {
  cancelledJobs.add(jobId);
  return true;
}
