import { buildDecisionSnapshot, DecisionSnapshot, fetchMultiTimeframeSignals, TfDirectionItem } from './snapshot';
import { getSharedMacroContext, SharedMacroContext } from './marketContext';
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
  topFormation: string | null;
  topFormationDirection: 'AL' | 'SAT' | 'NÖTR' | null;
  indicatorSummaryTr: string;
  macroAlignmentTr: string;
  scalpHoldTr: string;
  cautionNote: string | null;
  riskPct: number;
  stopRiskPct: number | null;
  tfSignals?: TfDirectionItem[];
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

function modeToHoldLabel(mode: ScanMode): string {
  switch (mode) {
    case 'SCALP': return '10–35 dk (Hızlı Vur-Kaç)';
    case 'DAY': return '30 dk–3 sa (Gün İçi)';
    case 'REVERSAL': return '2–8 sa (Dönüş)';
    case 'SWING': return '1–4 gün (Orta Vade)';
  }
}

function closedBarBucket(tf: Timeframe, nowMs = Date.now()): number {
  const sec =
    tf === '5m' ? 300 : tf === '15m' ? 900 : tf === '1h' ? 3600 : 14400;
  return Math.floor(nowMs / (sec * 1000));
}

export function selectTieredShortlist<T extends { symbol: string; quoteVolume: string; priceChangePercent: string }>(
  liquid: T[],
  maxCount = 36
): T[] {
  const chosen = new Map<string, T>();
  const add = (item: T | undefined) => {
    if (item && !chosen.has(item.symbol) && chosen.size < maxCount) {
      chosen.set(item.symbol, item);
    }
  };

  // 1. Core liquid benchmarks (deterministic anchor universe)
  for (const b of [
    'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'AVAXUSDT',
    'DOGEUSDT', 'SUIUSDT', 'LINKUSDT', 'ADAUSDT', 'NEARUSDT', 'PEPEUSDT',
    'WIFUSDT', 'ARBUSDT', 'OPUSDT', 'TAOUSDT', 'FETUSDT', 'ONDOUSDT',
  ]) {
    add(liquid.find((x) => x.symbol === b));
  }
  // 2. Top volume leaders
  for (const x of liquid.slice(0, 14)) add(x);
  // 3. Top positive momentum movers (breakout & top-short scalp candidates)
  const gainers = [...liquid].sort(
    (a, b) => Number(b.priceChangePercent) - Number(a.priceChangePercent) || a.symbol.localeCompare(b.symbol)
  );
  for (const x of gainers.slice(0, 7)) add(x);
  // 4. Top pullback / oversold movers (bounce-long & breakdown-short candidates)
  const losers = [...liquid].sort(
    (a, b) => Number(a.priceChangePercent) - Number(b.priceChangePercent) || a.symbol.localeCompare(b.symbol)
  );
  for (const x of losers.slice(0, 7)) add(x);
  // 5. High-volatility mid-cap liquid rotation
  for (const x of liquid.slice(14, 48)) add(x);

  return Array.from(chosen.values()).slice(0, maxCount);
}

function buildMacroAlignmentText(
  direction: 'LONG' | 'SHORT' | 'NO_TRADE',
  macro: SharedMacroContext
): { text: string; bonus: number } {
  if (direction === 'NO_TRADE') {
    return {
      text: `Makro Ton: ${macro.marketTone === 'RISK_OFF' ? 'Tedirgin' : macro.marketTone === 'RISK_ON' ? 'İştahlı' : 'Dengeli'}`,
      bonus: 0,
    };
  }
  if (macro.marketTone === 'RISK_OFF') {
    if (direction === 'SHORT') {
      return { text: 'Makro Destekli (Risk-Off düşüş eğilimiyle uyumlu)', bonus: 6 };
    }
    return { text: 'Makro Karşıtı Tepki (Hızlı kâr al-çık disiplini)', bonus: -3 };
  }
  if (macro.marketTone === 'RISK_ON') {
    if (direction === 'LONG') {
      return { text: 'Makro Destekli (Risk-On alım iştahıyla uyumlu)', bonus: 6 };
    }
    return { text: 'Makro Karşıtı Tepe Satışı (Kısa hedefle hızlı çık)', bonus: -3 };
  }
  return { text: 'Makro Dengeli (Grafik formasyonu ve gösterge odaklı)', bonus: 2 };
}

function buildIndicatorSummaryText(snap: DecisionSnapshot): string {
  const a = snap.assessment;
  const parts: string[] = [];
  if (snap.utNadaraya && snap.utNadaraya.direction !== 'NÖTR') {
    parts.push(`UT+NW ${snap.utNadaraya.direction} (${snap.utNadaraya.zone.toLowerCase()})`);
  }
  if (a.supertrendSignal?.direction && a.supertrendSignal.direction !== 'NÖTR') {
    parts.push(`Trend ${a.supertrendSignal.direction}`);
  }
  if (a.keyMetrics?.rsi !== undefined) {
    const rsi = a.keyMetrics.rsi;
    const rsiState = rsi >= 68 ? 'Aşırı Alım' : rsi <= 32 ? 'Aşırı Satım' : rsi >= 54 ? 'Alıcı Güçlü' : rsi <= 46 ? 'Satıcı Baskın' : 'Dengeli';
    parts.push(`Momentum ${rsiState}`);
  }
  if (a.subPanelConfluence && a.subPanelConfluence.totalCount > 0) {
    parts.push(`Alt Panel ${a.subPanelConfluence.alignedCount}/${a.subPanelConfluence.totalCount} ${a.subPanelConfluence.direction}`);
  }
  if (snap.closedRvol !== null) {
    parts.push(`Hacim ${snap.closedRvol}x`);
  }
  return parts.join(' · ') || 'Çoklu gösterge taraması tamamlandı.';
}

function toPlainSupportReasons(snap: DecisionSnapshot, macroAlignText: string): string[] {
  const out: string[] = [];
  if (snap.assessment.formations && snap.assessment.formations.length > 0) {
    const topForm = snap.assessment.formations[0];
    out.push(`Grafikte "${topForm.name}" formasyonu (${topForm.stage === 'TAMAMLANDI' ? 'onaylı' : 'oluşuyor'}, %${Math.round(topForm.confidence)}).`);
  }
  if (snap.utNadaraya && snap.utNadaraya.direction !== 'NÖTR') {
    const dirWord = snap.utNadaraya.direction === 'AL' ? 'yükseliş' : 'düşüş';
    out.push(`Kısa vadeli dönüş ve trend uyumu ${dirWord} yönünde (${snap.utNadaraya.zone.toLowerCase()}).`);
  }
  out.push(macroAlignText);
  if (snap.closedRvol !== null && snap.closedRvol >= 1.15) {
    out.push(`İşlem hacmi normalin ${snap.closedRvol} katına çıktı; hızlı giriş-çıkış likiditesi canlı.`);
  }
  if (snap.plan.netRR !== null && snap.plan.netRR >= 1.2) {
    out.push(`Net kazanç potansiyeli alınan riskin ${snap.plan.netRR} katı.`);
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
  if (snap.closedRvol !== null && snap.closedRvol < 0.75) {
    out.push('İşlem hacmi şu an düşük; hızlı hedefler daha kısa tutulmalı.');
  }
  return out.slice(0, 3);
}

function formatScalpPrice(p: number): string {
  if (p >= 1000) return `$${p.toFixed(2)}`;
  if (p >= 10) return `$${p.toFixed(3)}`;
  if (p >= 1) return `$${p.toFixed(4)}`;
  if (p >= 0.01) return `$${p.toFixed(5)}`;
  return `$${p.toFixed(6)}`;
}

function buildFallbackDirectionalPlan(
  snap: DecisionSnapshot,
  dir: 'LONG' | 'SHORT',
  marketType: 'SPOT' | 'PERP_RESEARCH'
): DecisionSnapshot['plan'] {
  const price = snap.price;
  const atr = snap.assessment.keyMetrics?.dynamicAtr || snap.assessment.keyMetrics?.atr || price * 0.0045;
  const stopDist = Math.max(price * 0.003, Math.min(atr * 1.15, price * 0.018));
  const tp1Dist = stopDist * 1.35;
  const tp2Dist = stopDist * 2.15;
  const tp3Dist = stopDist * 3.0;
  const halfBand = Math.max(price * 0.0006, stopDist * 0.18);

  const stop = Number((dir === 'LONG' ? price - stopDist : price + stopDist).toFixed(6));
  const tp1 = Number((dir === 'LONG' ? price + tp1Dist : price - tp1Dist).toFixed(6));
  const tp2 = Number((dir === 'LONG' ? price + tp2Dist : price - tp2Dist).toFixed(6));
  const tp3 = Number((dir === 'LONG' ? price + tp3Dist : price - tp3Dist).toFixed(6));

  const takerBps = marketType === 'SPOT' ? 10 : 5;
  const totalBps = takerBps * 2 + (snap.spreadBps ? snap.spreadBps * 0.5 : 2);
  const costInPrice = price * (totalBps / 10_000);
  const netRR = Number(Math.max(0.9, (tp1Dist - costInPrice) / (stopDist + costInPrice)).toFixed(2));
  const grossRR = Number((tp1Dist / stopDist).toFixed(2));
  const costPct = Number((totalBps / 100).toFixed(2));

  return {
    direction: dir,
    entryLow: Number((price - halfBand).toFixed(6)),
    entryHigh: Number((price + halfBand).toFixed(6)),
    trigger:
      dir === 'LONG'
        ? `Koşullu Scalp: Fiyat ${formatScalpPrice(price - halfBand)} - ${formatScalpPrice(price + halfBand)} aralığında destek bulup son mum üstünde kalırsa hızlı kâr al için izlenir.`
        : `Koşullu Scalp: Fiyat ${formatScalpPrice(price - halfBand)} - ${formatScalpPrice(price + halfBand)} direncini kıramayıp aşağı dönerse hızlı düşüş hedeflenir.`,
    stop,
    tp1,
    tp2,
    tp3,
    grossRR,
    netRR,
    expectedValueR: null,
    probabilityInterval: null,
    calibrationStatus: 'UNCALIBRATED',
    invalidation: `Fiyat ${formatScalpPrice(stop)} seviyesini ${dir === 'LONG' ? 'aşağı' : 'yukarı'} kırarsa hızlı çıkış gerekir.`,
    costBreakdown: `Tahmini al-sat maliyeti ve makas toplamı %${costPct} civarında hesaplandı.`,
    expiry: snap.expiresAt,
  };
}

export async function runOpportunityScan(
  mode: ScanMode,
  limit = 8,
  minQuoteVolumeUsdt = 10_000_000,
  marketType: 'SPOT' | 'PERP_RESEARCH' = 'SPOT',
  calibrationVersion = 0
): Promise<ScanJobResult> {
  const timeframe = modeToTimeframe(mode);
  const bucket = closedBarBucket(timeframe);
  const cacheKey = `v2_${mode}_${marketType}_${limit}_${minQuoteVolumeUsdt}_${bucket}_v${calibrationVersion}`;
  const cachedEntry = radarCache.get(cacheKey);
  if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return cachedEntry.result;
  }

  const jobId = `scan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const startedAt = new Date().toISOString();

  const baseApi = marketType === 'SPOT' ? 'https://api.binance.com/api/v3' : 'https://fapi.binance.com/fapi/v1';

  const [tickerRes, bookRes, premRes] = await Promise.all([
    fetch(`${baseApi}/ticker/24hr`, { signal: AbortSignal.timeout(8000) }),
    fetch(`${baseApi}/ticker/bookTicker`, { signal: AbortSignal.timeout(8000) }).catch(() => null),
    marketType === 'PERP_RESEARCH'
      ? fetch('https://fapi.binance.com/fapi/v1/premiumIndex', { signal: AbortSignal.timeout(8000) }).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (!tickerRes.ok) {
    throw new Error(`Canlı piyasa listesi şu an alınamadı (Hata ${tickerRes.status}).`);
  }

  const allTickers = (await tickerRes.json()) as Array<{
    symbol: string;
    quoteVolume: string;
    priceChangePercent: string;
    lastPrice: string;
    closeTime?: number;
  }>;

  const bookSpreadMap = new Map<string, number>();
  if (bookRes && bookRes.ok) {
    const books = (await bookRes.json()) as Array<{ symbol: string; bidPrice: string; askPrice: string }>;
    for (const b of books) {
      const bid = Number(b.bidPrice);
      const ask = Number(b.askPrice);
      if (bid > 0 && ask >= bid) {
        bookSpreadMap.set(b.symbol, Number((((ask - bid) / ((ask + bid) / 2)) * 10_000).toFixed(2)));
      }
    }
  }

  const premMap = new Map<string, { fundingRate: number | null; basisPct: number | null }>();
  if (premRes && premRes.ok) {
    const prems = (await premRes.json()) as Array<{
      symbol: string;
      lastFundingRate?: string;
      markPrice?: string;
      indexPrice?: string;
    }>;
    for (const p of prems) {
      const fr = Number(p.lastFundingRate);
      const mp = Number(p.markPrice);
      const ip = Number(p.indexPrice);
      premMap.set(p.symbol, {
        fundingRate: Number.isFinite(fr) ? fr : null,
        basisPct: mp > 0 && ip > 0 ? Number((((mp - ip) / ip) * 100).toFixed(4)) : null,
      });
    }
  }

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

  const shortlist = selectTieredShortlist(liquid, 36);
  const sharedMacro = await getSharedMacroContext();
  const holdLabel = modeToHoldLabel(mode);

  const actionableList: ScanCandidate[] = [];
  const watchList: ScanCandidate[] = [];
  const vetoedList: ScanCandidate[] = [];
  let evaluatedCount = 0;
  let errorCount = 0;

  const batchSize = 6;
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
        vetoedCount: vetoedList.length,
        startedAt,
        completedAt: new Date().toISOString(),
        candidates: [],
        watchCandidates: [],
        vetoedCandidates: vetoedList,
        noTradeMessage: 'Tarama isteğin üzerine durduruldu.',
      };
      scanJobs.set(jobId, cancelled);
      return cancelled;
    }

    if (i > 0) await new Promise((r) => setTimeout(r, 80));

    const batch = shortlist.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      batch.map((item) =>
        buildDecisionSnapshot(item.symbol, timeframe, marketType, sharedMacro, {
          tickerInfo: {
            lastPrice: Number(item.lastPrice) || null,
            change24hPct: Number.isFinite(Number(item.priceChangePercent)) ? Number(item.priceChangePercent) : null,
            quoteVolume24hUsdt: Number(item.quoteVolume) || null,
            spreadBps: bookSpreadMap.get(item.symbol) ?? null,
            observedAt: item.closeTime ? new Date(item.closeTime).toISOString() : null,
          },
          skipFullDerivatives: true,
          premiumMark: premMap.get(item.symbol),
          isScalpScan: mode === 'SCALP',
        })
      )
    );

    for (const s of settled) {
      if (s.status !== 'fulfilled') {
        errorCount += 1;
        continue;
      }
      evaluatedCount += 1;
      const snap = s.value;
      const a = snap.assessment;

      // Determine directional lean for both clean trades and conditional watchlist
      let direction: 'LONG' | 'SHORT' | 'NO_TRADE' = snap.plan.direction;
      const vetoes = [...snap.vetoes];

      const htf4h = snap.htfDirections?.tf4h || 'NÖTR';
      const htf1d = snap.htfDirections?.tf1d || 'NÖTR';
      const htfBear = (htf4h === 'SAT' ? 1 : 0) + (htf1d === 'SAT' ? 1 : 0);
      const htfBull = (htf4h === 'AL' ? 1 : 0) + (htf1d === 'AL' ? 1 : 0);
      const macroBear = sharedMacro.marketTone === 'RISK_OFF' || sharedMacro.horizons.daily.direction === 'AŞAĞI';
      const macroBull = sharedMacro.marketTone === 'RISK_ON' || sharedMacro.horizons.daily.direction === 'YUKARI';
      const strongBearishHtf = (htf4h === 'SAT' && htf1d === 'SAT') || (macroBear && htfBear >= 1 && htfBull === 0);
      const strongBullishHtf = (htf4h === 'AL' && htf1d === 'AL') || (macroBull && htfBull >= 1 && htfBear === 0);

      const actionBias = a.directionalEvidence?.actionBias;
      const rawBiasDir: 'LONG' | 'SHORT' | null =
        direction === 'LONG' || direction === 'SHORT'
          ? direction
          : actionBias === 'AL'
          ? 'LONG'
          : actionBias === 'SAT'
          ? 'SHORT'
          : a.finalClass.includes('AL')
          ? 'LONG'
          : a.finalClass.includes('SAT')
          ? 'SHORT'
          : snap.utNadaraya && snap.utNadaraya.direction !== 'NÖTR' && snap.utNadaraya.strength >= 60
          ? snap.utNadaraya.direction === 'AL'
            ? 'LONG'
            : 'SHORT'
          : null;

      let counterTrendBlocked = false;
      const checkDir = direction !== 'NO_TRADE' ? direction : rawBiasDir;
      if (checkDir === 'LONG' && strongBearishHtf) {
        direction = 'NO_TRADE';
        counterTrendBlocked = true;
        vetoes.unshift('Üst zaman dilimleri (4s/1g) ve makro piyasa SAT (düşüş) eğiliminde olduğu için karşı yön AL engellendi.');
      } else if (checkDir === 'SHORT' && strongBullishHtf) {
        direction = 'NO_TRADE';
        counterTrendBlocked = true;
        vetoes.unshift('Üst zaman dilimleri (4s/1g) ve makro piyasa AL (yükseliş) eğiliminde olduğu için karşı yön SHORT engellendi.');
      }

      // In SPOT mode, SHORT cannot be traded directly
      if (marketType === 'SPOT' && direction === 'SHORT') {
        direction = 'NO_TRADE';
        vetoes.push('Spot piyasada açığa satış (Short) desteklenmiyor; yalnızca yükseliş yönü izlenir.');
      }

      const activeDir = counterTrendBlocked ? null : direction !== 'NO_TRADE' ? direction : rawBiasDir;
      const expectedTradeVote = activeDir === 'LONG' ? 'AL' : activeDir === 'SHORT' ? 'SAT' : 'NÖTR';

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
      const topForm = a.formations?.[0] || null;
      const alignedForm = a.formations?.find((f) => f.predictedDirection === expectedFormDir && f.confidence >= 55) || null;
      const hasAlignedFormation = Boolean(alignedForm);

      // Hysteresis guard against sudden flip-flops
      const hystKey = `${snap.symbol}_${timeframe}_${marketType}`;
      const prevHist = previousSymbolDirection.get(hystKey);
      if (
        prevHist &&
        direction !== 'NO_TRADE' &&
        prevHist.direction !== direction &&
        prevHist.barBucket !== bucket
      ) {
        const scoreSwing = Math.abs(a.unifiedScore - prevHist.score);
        if (scoreSwing < 10 && (!a.htfAligned || a.confidence < 72)) {
          direction = 'NO_TRADE';
          vetoes.push('Yön değişimi henüz teyitli değil; önceki sinyalle çeliştiği için koşullu izlemeye alındı.');
        }
      }

      if (direction !== 'NO_TRADE' && fibConflict && !a.htfAligned && mode !== 'SCALP') {
        direction = 'NO_TRADE';
        vetoes.push('Fiyat kritik destek veya direnç bölgesine ters düştüğü için ek onay bekleniyor.');
      }

      if (direction !== 'NO_TRADE' && temporalOpposeCount >= 3 && temporalAlignCount === 0) {
        direction = 'NO_TRADE';
        vetoes.push('Bu zaman diliminde en tutarlı öncü göstergelerin çoğu mevcut yöne katılmıyor.');
      }

      if (direction === 'LONG' || direction === 'SHORT') {
        previousSymbolDirection.set(hystKey, { direction, score: a.unifiedScore, barBucket: bucket });
      }

      const macroAlign = buildMacroAlignmentText(activeDir || 'NO_TRADE', sharedMacro);
      const effectivePlan =
        direction !== 'NO_TRADE' && snap.plan.direction !== 'NO_TRADE'
          ? snap.plan
          : activeDir && (marketType === 'PERP_RESEARCH' || activeDir === 'LONG')
          ? buildFallbackDirectionalPlan(snap, activeDir, marketType)
          : snap.plan;

      const rr = effectivePlan.netRR ?? 0;
      const utAligned = Boolean(
        snap.utNadaraya &&
          activeDir &&
          ((activeDir === 'LONG' && snap.utNadaraya.direction === 'AL') ||
            (activeDir === 'SHORT' && snap.utNadaraya.direction === 'SAT'))
      );
      const tightSpreadBonus = snap.spreadBps !== null && snap.spreadBps <= 4 ? 2 : snap.spreadBps !== null && snap.spreadBps > 9 ? -6 : 0;
      const rvolDelta = snap.closedRvol !== null && snap.closedRvol >= 1.25 ? 4 : snap.closedRvol !== null && snap.closedRvol < 0.55 ? -4 : 0;

      const rawConf = Math.round(
        Math.max(
          25,
          Math.min(
            96,
            a.confidence +
              (hasAlignedFormation ? 5 : 0) +
              (utAligned ? 4 : 0) +
              (fibAligned ? 3 : 0) +
              Math.min(6, temporalAlignCount * 2) -
              (temporalOpposeCount >= 3 ? 4 : 0) +
              macroAlign.bonus +
              tightSpreadBonus +
              rvolDelta -
              (direction === 'NO_TRADE' ? 6 : 0)
          )
        )
      );
      const calibratedConfidence = counterTrendBlocked ? Math.min(44, rawConf) : rawConf;

      const researchRank = Number(
        (
          calibratedConfidence * 0.65 +
          Math.min(Math.max(rr, 0), 3.5) * 7 +
          snap.dataQualityScore * 10 +
          (hasAlignedFormation ? 5 : 0) +
          (utAligned ? 5 : 0) +
          temporalAlignCount * 1.5
        ).toFixed(2)
      );

      const htfConsistentForWatch =
        activeDir === 'LONG' ? htfBear === 0 : activeDir === 'SHORT' ? htfBull === 0 : false;
      const candDirection: 'LONG' | 'SHORT' | 'NO_TRADE' =
        counterTrendBlocked
          ? 'NO_TRADE'
          : direction !== 'NO_TRADE'
          ? direction
          : activeDir && htfConsistentForWatch && (marketType === 'PERP_RESEARCH' || activeDir === 'LONG') && vetoes.length <= 1
          ? activeDir
          : 'NO_TRADE';

      const formChosen = alignedForm || topForm;
      const topFormLabel = formChosen
        ? `${formChosen.name} (${formChosen.stage === 'TAMAMLANDI' ? 'Onaylı' : 'Oluşuyor'} · %${Math.round(formChosen.confidence)})`
        : null;
      const topFormDir: 'AL' | 'SAT' | 'NÖTR' | null = formChosen
        ? formChosen.predictedDirection === 'YUKARI'
          ? 'AL'
          : formChosen.predictedDirection === 'AŞAĞI'
          ? 'SAT'
          : 'NÖTR'
        : null;

      const isCleanActionable = vetoes.length === 0 && (direction === 'LONG' || direction === 'SHORT');
      const hasFatalDataOrCostVeto =
        snap.dataQualityScore < 0.6 ||
        (snap.spreadBps !== null && snap.spreadBps > 12) ||
        candDirection === 'NO_TRADE';

      const entryRefForRisk =
        effectivePlan.entryLow && effectivePlan.entryHigh
          ? (effectivePlan.entryLow + effectivePlan.entryHigh) / 2
          : effectivePlan.entryLow || snap.price;
      const stopRiskPct =
        entryRefForRisk > 0 && effectivePlan.stop && effectivePlan.stop > 0
          ? Number(((Math.abs(entryRefForRisk - effectivePlan.stop) / entryRefForRisk) * 100).toFixed(2))
          : null;
      const riskPct = Math.max(4, Math.min(95, 100 - calibratedConfidence));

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
        direction: candDirection,
        classification: isCleanActionable ? (calibratedConfidence >= 65 ? 'ACTIONABLE_RESEARCH' : 'WATCH') : vetoes.length > 0 ? 'VETOED' : 'WATCH',
        finalClass: a.finalClass,
        unifiedScore: a.unifiedScore,
        confidence: calibratedConfidence,
        regime: a.regime,
        grossRR: effectivePlan.grossRR,
        netRR: effectivePlan.netRR,
        researchRank,
        vetoes,
        reasons: toPlainSupportReasons(snap, macroAlign.text),
        bearishReasons: toPlainCautionReasons({ ...snap, vetoes }),
        topFormation: topFormLabel,
        topFormationDirection: topFormDir,
        indicatorSummaryTr: buildIndicatorSummaryText(snap),
        macroAlignmentTr: macroAlign.text,
        scalpHoldTr: holdLabel,
        cautionNote: !isCleanActionable && vetoes[0] ? vetoes[0] : null,
        riskPct,
        stopRiskPct,
        plan: candDirection === 'NO_TRADE' ? { ...snap.plan, direction: 'NO_TRADE' } : effectivePlan,
      };

      if (isCleanActionable) {
        actionableList.push(cand);
      } else if (!hasFatalDataOrCostVeto && calibratedConfidence >= 48) {
        watchList.push(cand);
      } else {
        vetoedList.push(cand);
      }
    }
  }

  // Strictly sort by confidence descending ("güven sıralaması"), then researchRank
  const byConfidenceDesc = (x: ScanCandidate, y: ScanCandidate) =>
    y.confidence - x.confidence || y.researchRank - x.researchRank || x.symbol.localeCompare(y.symbol);

  actionableList.sort(byConfidenceDesc);
  watchList.sort(byConfidenceDesc);
  vetoedList.sort(byConfidenceDesc);

  const topCandidates = actionableList.slice(0, limit);
  const watchCandidates = watchList.slice(0, Math.max(4, limit));

  // Enrich displayed top + watch candidates with live 5m/15m/1h/4h/1d AL/SAT signals in parallel
  const displayedCands = [...topCandidates, ...watchCandidates].slice(0, 12);
  if (displayedCands.length > 0) {
    const tfEnriched = await Promise.allSettled(
      displayedCands.map((c) => {
        const primarySig: 'AL' | 'SAT' | 'NÖTR' =
          c.direction === 'LONG' ? 'AL' : c.direction === 'SHORT' ? 'SAT' : c.finalClass.includes('AL') ? 'AL' : c.finalClass.includes('SAT') ? 'SAT' : 'NÖTR';
        return fetchMultiTimeframeSignals(c.symbol, marketType, {}, {
          tf: c.timeframe,
          signal: primarySig,
          score: Math.round(c.unifiedScore),
        });
      })
    );
    tfEnriched.forEach((res, idx) => {
      if (res.status !== 'fulfilled') return;
      const cand = displayedCands[idx];
      const tfs = res.value;
      cand.tfSignals = tfs;

      // Final post-enrichment counter-trend consistency check across all 5 timeframes
      const htfBearCnt = tfs.filter((t) => (t.tf === '1h' || t.tf === '4h' || t.tf === '1d') && t.signal === 'SAT').length;
      const htfBullCnt = tfs.filter((t) => (t.tf === '1h' || t.tf === '4h' || t.tf === '1d') && t.signal === 'AL').length;
      const allBearCnt = tfs.filter((t) => t.signal === 'SAT').length;
      const allBullCnt = tfs.filter((t) => t.signal === 'AL').length;

      const blocksLong = cand.direction === 'LONG' && ((htfBearCnt >= 2 && htfBullCnt === 0) || allBearCnt >= 4);
      const blocksShort = cand.direction === 'SHORT' && ((htfBullCnt >= 2 && htfBearCnt === 0) || allBullCnt >= 4);

      if (blocksLong || blocksShort) {
        const msg = blocksLong
          ? 'Üst zaman dilimleri (1s/4s/1g) düşüş baskısı gösterdiği için karşı yön AL adayı elendi.'
          : 'Üst zaman dilimleri (1s/4s/1g) yükseliş baskısı gösterdiği için karşı yön SHORT adayı elendi.';
        cand.direction = 'NO_TRADE';
        cand.classification = 'VETOED';
        cand.confidence = Math.min(44, cand.confidence);
        cand.vetoes = [msg, ...cand.vetoes];
        cand.cautionNote = msg;
        cand.plan = {
          ...cand.plan,
          direction: 'NO_TRADE',
          entryLow: null,
          entryHigh: null,
          stop: null,
          tp1: null,
          tp2: null,
          tp3: null,
        };
      }
    });
  }

  const finalTopCandidates = topCandidates.filter((c) => c.direction !== 'NO_TRADE');
  const finalWatchCandidates = watchCandidates.filter((c) => c.direction !== 'NO_TRADE');
  const demotedFromDisplay = [...topCandidates, ...watchCandidates].filter((c) => c.direction === 'NO_TRADE');
  const finalVetoed = [...demotedFromDisplay, ...vetoedList].slice(0, 6);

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
    passedCount: finalTopCandidates.length,
    watchCount: finalWatchCandidates.length,
    vetoedCount: vetoedList.length + demotedFromDisplay.length,
    startedAt,
    completedAt: new Date().toISOString(),
    candidates: finalTopCandidates,
    watchCandidates: finalWatchCandidates,
    vetoedCandidates: finalVetoed,
    noTradeMessage:
      finalTopCandidates.length === 0 && finalWatchCandidates.length === 0
        ? `Yüksek hacimli ${evaluatedCount} token tarandı ancak üst zaman dilimi ve makro yönle uyumlu temiz bir fırsat çıkmadı.`
        : finalTopCandidates.length === 0
        ? `Yüksek hacimli ${evaluatedCount} token tarandı. Üst zaman dilimiyle uyumlu koşullu adaylar güven sırasına göre izleme listesinde sıralandı.`
        : null,
  };

  if (scanJobs.size > 30) {
    const oldest = scanJobs.keys().next().value;
    if (oldest) scanJobs.delete(oldest);
  }
  scanJobs.set(jobId, result);

  if (status === 'COMPLETED') {
    const ttlMs = timeframe === '5m' ? 60_000 : 120_000;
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

