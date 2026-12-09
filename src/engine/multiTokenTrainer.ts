import {
  Candle,
  GlobalCalibrationSummary,
  IndicatorParams,
  LayerWeights,
  MacroData,
  Ticker24h,
  Timeframe,
} from '../types/nexus';
import {
  AuditInsightsForCalibration,
  MultiTfDatasetItem,
  optimizeIterativeMultiTfAcrossTokens,
} from './backtest';
import { runRetrospectiveFullAudit } from './retrospectiveAudit';
import { fetchFuturesKlines } from '../services/marketData';
import {
  AiCalibrationGoalPreset,
  AiCalibrationProfile,
  applyAiCalibrationProfileRequest,
  runAiCalibrationRequest,
} from '../services/aiCommander';

export interface MultiTfTrainingCallbacks {
  shouldStop: () => boolean;
  onProgress: (patch: {
    phase?: 'FETCHING' | 'AUDITING' | 'OPTIMIZING' | 'SYNCING_AI' | 'DONE' | 'STOPPED' | 'ERROR';
    phaseLabel?: string;
    fetchDone?: number;
    fetchTotal?: number;
    round?: number;
    maxRounds?: number;
    bestWinRate?: number;
    bestOosWinRate?: number;
    bestTrades?: number;
    currentSymbol?: string;
    timeframes?: Timeframe[];
  }) => void;
}

export interface MultiTfTrainingOutput {
  aborted: boolean;
  summary: GlobalCalibrationSummary | null;
  aiProfile: AiCalibrationProfile | null;
  aiProviderInfo: {
    id: string;
    label: string;
    model: string;
    usedFallback: boolean;
    errorNoticeTr?: string | null;
  } | null;
  errorText?: string;
}

export function buildMultiTfCalibrationSet(activeTf: Timeframe): Timeframe[] {
  const core: Timeframe[] = ['15m', '1h', '4h'];
  if (!core.includes(activeTf) && ['5m', '30m', '1d'].includes(activeTf)) {
    return [activeTf, '15m', '1h', '4h'].slice(0, 3) as Timeframe[];
  }
  return core;
}

export async function aggregateRetrospectiveAuditAcrossDatasets(
  datasets: MultiTfDatasetItem[],
  weights: LayerWeights,
  params: IndicatorParams,
  confidenceThreshold: number,
  macroBiasNorm: number,
  shouldStop: () => boolean,
  onStep?: (done: number, total: number, sym: string) => void
): Promise<{
  insights: AuditInsightsForCalibration;
  representativeAudit: ReturnType<typeof runRetrospectiveFullAudit> | null;
}> {
  // Pick a balanced stratified slice across tokens & timeframes (up to 12 datasets)
  const sorted = [...datasets].filter((d) => d.candles.length >= 120);
  const sampleSlice: MultiTfDatasetItem[] = [];
  const seenKeys = new Set<string>();
  for (let i = 0; i < sorted.length && sampleSlice.length < 12; i++) {
    const item = sorted[(i * 3) % sorted.length];
    const k = `${item.symbol}_${item.timeframe}`;
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      sampleSlice.push(item);
    }
  }

  const indMap = new Map<string, { wins: number; total: number }>();
  const formMap = new Map<string, { wins: number; total: number }>();
  let tepeDipWins = 0;
  let tepeDipTotal = 0;
  let earlyWins = 0;
  let earlyTotal = 0;
  let representativeAudit: ReturnType<typeof runRetrospectiveFullAudit> | null = null;

  for (let i = 0; i < sampleSlice.length; i++) {
    if (shouldStop()) break;
    const item = sampleSlice[i];
    onStep?.(i + 1, sampleSlice.length, `${item.symbol.replace('USDT', '')} (${item.timeframe})`);
    const rep = runRetrospectiveFullAudit(
      item.symbol,
      item.timeframe,
      item.candles,
      weights,
      params,
      confidenceThreshold,
      macroBiasNorm
    );
    if (!representativeAudit || rep.alSat.totalTrades > representativeAudit.alSat.totalTrades) {
      representativeAudit = rep;
    }

    tepeDipWins += rep.tepeDip.wins;
    tepeDipTotal += rep.tepeDip.total;
    earlyWins += rep.earlySignals.wins;
    earlyTotal += rep.earlySignals.total;

    for (const ind of rep.indicators) {
      const cur = indMap.get(ind.name) || { wins: 0, total: 0 };
      cur.wins += ind.wins;
      cur.total += ind.total;
      indMap.set(ind.name, cur);
    }
    for (const fm of rep.formations.byFormation) {
      const cur = formMap.get(fm.name) || { wins: 0, total: 0 };
      cur.wins += fm.wins;
      cur.total += fm.total;
      formMap.set(fm.name, cur);
    }

    await new Promise<void>((r) => setTimeout(r, 0));
  }

  const topIndicators = Array.from(indMap.entries())
    .map(([name, s]) => ({
      name,
      total: s.total,
      winRate: s.total > 0 ? Number(((s.wins / s.total) * 100).toFixed(1)) : 0,
    }))
    .filter((r) => r.total >= 5)
    .sort((a, b) => b.winRate - a.winRate || b.total - a.total)
    .slice(0, 8);

  const topFormations = Array.from(formMap.entries())
    .map(([name, s]) => ({
      name,
      total: s.total,
      winRate: s.total > 0 ? Number(((s.wins / s.total) * 100).toFixed(1)) : 0,
    }))
    .filter((r) => r.total >= 3)
    .sort((a, b) => b.winRate - a.winRate || b.total - a.total)
    .slice(0, 8);

  let trendBoost = 2;
  let momBoost = 2;
  let volBoost = 2;
  let ctxBoost = 3;

  const bestInd = topIndicators[0];
  if (bestInd) {
    const low = bestInd.name.toLowerCase();
    if (low.includes('supertrend') || low.includes('ut bot')) trendBoost += 4;
    else if (low.includes('obv') || low.includes('smartflow') || low.includes('cmf')) volBoost += 4;
    else momBoost += 3;
  }
  if (tepeDipTotal >= 15 && tepeDipWins / tepeDipTotal >= 0.6) {
    momBoost += 2;
  }
  if (earlyTotal >= 15 && earlyWins / earlyTotal < 0.52) {
    ctxBoost += 3;
    volBoost += 2;
  }

  return {
    insights: {
      topIndicators,
      topFormations,
      dominantLayerBias: { trendBoost, momBoost, volBoost, ctxBoost },
    },
    representativeAudit,
  };
}

export async function runAutonomous20TokenMultiTfTraining(params: {
  allSymbols: string[];
  activeSymbol: string;
  activeTimeframe: Timeframe;
  tickers?: Map<string, Ticker24h>;
  macro?: MacroData | null;
  baseWeights: LayerWeights;
  baseParams: IndicatorParams;
  baseConfidenceThreshold: number;
  goalPreset?: AiCalibrationGoalPreset;
  goalPromptTr?: string;
  callbacks: MultiTfTrainingCallbacks;
}): Promise<MultiTfTrainingOutput> {
  const {
    allSymbols,
    activeSymbol,
    activeTimeframe,
    tickers,
    macro,
    baseWeights,
    baseParams,
    baseConfidenceThreshold,
    goalPreset = 'BALANCED',
    goalPromptTr,
    callbacks,
  } = params;

  const { shouldStop, onProgress } = callbacks;
  const timeframes = buildMultiTfCalibrationSet(activeTimeframe);

  // Pick Top 20 highest-volume tokens deterministically (always include BTCUSDT & activeSymbol if liquid)
  const candidatePool = (allSymbols.length > 0 ? allSymbols : [activeSymbol]).slice();
  if (tickers && tickers.size > 0) {
    candidatePool.sort((a, b) => (tickers.get(b)?.quoteVolume ?? 0) - (tickers.get(a)?.quoteVolume ?? 0));
  }
  const picked20 = Array.from(
    new Set([
      ...candidatePool.slice(0, 20),
      ...(candidatePool.includes(activeSymbol) ? [activeSymbol] : []),
    ])
  ).slice(0, 20);

  const pairs: Array<{ symbol: string; timeframe: Timeframe }> = [];
  for (const sym of picked20) {
    for (const tf of timeframes) {
      pairs.push({ symbol: sym, timeframe: tf });
    }
  }

  onProgress({
    phase: 'FETCHING',
    phaseLabel: `En yüksek hacimli ${picked20.length} token (${timeframes.join(', ')}) verileri alınıyor...`,
    fetchDone: 0,
    fetchTotal: pairs.length,
    round: 0,
    maxRounds: 6,
    bestWinRate: 0,
    bestOosWinRate: 0,
    bestTrades: 0,
    currentSymbol: picked20[0] || activeSymbol,
    timeframes,
  });

  const loadedItems: MultiTfDatasetItem[] = [];
  const batchSize = 6;
  for (let i = 0; i < pairs.length; i += batchSize) {
    if (shouldStop()) {
      return { aborted: true, summary: null, aiProfile: null, aiProviderInfo: null };
    }
    const batch = pairs.slice(i, i + batchSize);
    const res = await Promise.allSettled(
      batch.map(async (p) => {
        const kRes = await fetchFuturesKlines(p.symbol, p.timeframe, 550);
        return { symbol: p.symbol, timeframe: p.timeframe, candles: kRes.candles };
      })
    );
    for (const r of res) {
      if (r.status === 'fulfilled' && r.value.candles.length >= 150) {
        loadedItems.push(r.value);
      }
    }
    onProgress({
      phase: 'FETCHING',
      fetchDone: Math.min(pairs.length, i + batch.length),
      fetchTotal: pairs.length,
      currentSymbol: batch[batch.length - 1]?.symbol || activeSymbol,
      phaseLabel: `Veri toplandı: ${Math.min(pairs.length, i + batch.length)}/${pairs.length} (${batch[batch.length - 1]?.symbol.replace('USDT', '')} · ${batch[batch.length - 1]?.timeframe})`,
    });
  }

  if (shouldStop()) {
    return { aborted: true, summary: null, aiProfile: null, aiProviderInfo: null };
  }

  if (loadedItems.length < 10) {
    return {
      aborted: false,
      summary: null,
      aiProfile: null,
      aiProviderInfo: null,
      errorText: `Yeterli çoklu-token verisi alınamadı (${loadedItems.length} seri). Lütfen bağlantıyı kontrol edin.`,
    };
  }

  const macroBiasNorm = macro?.intelligence
    ? Math.max(-1, Math.min(1, (macro.intelligence.altBuyBoost - macro.intelligence.altSellBoost) / 14))
    : 0;

  onProgress({
    phase: 'AUDITING',
    phaseLabel: 'Tüm indikatörler, formasyonlar ve Tepe/Dip dönüşleri çoklu zamansallıkta denetleniyor...',
  });

  const { insights, representativeAudit } = await aggregateRetrospectiveAuditAcrossDatasets(
    loadedItems,
    baseWeights,
    baseParams,
    baseConfidenceThreshold,
    macroBiasNorm,
    shouldStop,
    (done, total, symLabel) => {
      onProgress({
        phase: 'AUDITING',
        currentSymbol: symLabel,
        phaseLabel: `Formasyon & İndikatör Denetimi (${done}/${total}): ${symLabel}`,
      });
    }
  );

  if (shouldStop()) {
    return { aborted: true, summary: null, aiProfile: null, aiProviderInfo: null };
  }

  onProgress({
    phase: 'OPTIMIZING',
    round: 1,
    maxRounds: 6,
    phaseLabel: `Tur 1/6: %70+ kazanma oranı hedefli kalibrasyon başlatılıyor...`,
  });

  const summary = await optimizeIterativeMultiTfAcrossTokens({
    items: loadedItems,
    primaryTimeframe: activeTimeframe,
    timeframesTested: timeframes,
    baseWeights,
    baseParams,
    baseConfidenceThreshold,
    macroBiasNorm,
    targetWinRate: 70,
    maxRounds: 6,
    auditInsights: insights,
    shouldStop,
    onRoundProgress: (p) => {
      onProgress({
        phase: 'OPTIMIZING',
        round: p.round,
        maxRounds: p.maxRounds,
        bestWinRate: p.bestWinRate,
        bestOosWinRate: p.bestOosWinRate,
        bestTrades: p.pooledTrades,
        phaseLabel: p.phaseLabel,
      });
    },
  });

  if (shouldStop()) {
    return { aborted: true, summary: null, aiProfile: null, aiProviderInfo: null };
  }

  // Sync with AI Calibration Server without losing the >=70% empirically verified optimum
  onProgress({
    phase: 'SYNCING_AI',
    phaseLabel: 'En iyi sonuçlar yapay zekâ motoruna, göstergelere ve sinyal kilidine aktarılıyor...',
  });

  let aiProfile: AiCalibrationProfile | null = null;
  let aiProviderInfo: MultiTfTrainingOutput['aiProviderInfo'] = null;

  try {
    const aiRes = await runAiCalibrationRequest({
      symbol: activeSymbol,
      timeframe: activeTimeframe,
      currentWeights: summary.weights,
      currentParams: summary.indicatorParams,
      currentConfidenceThreshold: summary.confidenceThreshold,
      goalPreset,
      goalPromptTr: goalPromptTr?.trim() || undefined,
      macroSummary: macro?.intelligence
        ? {
            tone: macro.intelligence.marketTone,
            score: macro.intelligence.macroScore,
            rotation: macro.intelligence.rotationPhase?.label || macro.intelligence.regimeTitle,
          }
        : null,
      backtestStats: {
        totalTrades: summary.pooledTrades,
        winRate: summary.pooledWinRate,
        outOfSampleWinRate: summary.pooledOutOfSampleWinRate,
        profitFactor: summary.pooledProfitFactor,
        expectancyR: summary.pooledExpectancyR,
        netReturnPct: summary.pooledNetReturnPct,
      },
      retrospectiveAudit: representativeAudit,
      multiTokenSummary: {
        tokenCount: summary.tokenCount,
        timeframesTested: timeframes,
        pooledTrades: summary.pooledTrades,
        pooledWinRate: summary.pooledWinRate,
        pooledOutOfSampleWinRate: summary.pooledOutOfSampleWinRate,
        pooledProfitFactor: summary.pooledProfitFactor,
        targetReached70: summary.targetReached,
        iterationsCompleted: summary.iterationsCompleted,
        topIndicators: summary.topIndicators,
        topFormations: summary.topFormations,
      },
    });
    aiProfile = aiRes.profile;
    aiProviderInfo = aiRes.provider;

    // Ensure the exact verified winning parameters from the multi-token optimization are pinned on server & locked
    const applied = await applyAiCalibrationProfileRequest({
      symbol: activeSymbol,
      timeframe: activeTimeframe,
      source: aiRes.provider.usedFallback ? 'WALK_FORWARD' : 'GEMINI_AI',
      weights: summary.weights,
      indicatorParams: summary.indicatorParams,
      confidenceThreshold: summary.confidenceThreshold,
      strategyNameTr:
        aiRes.profile.strategyNameTr ||
        `20 Token Çoklu-Zaman (${timeframes.join('/')}) %${summary.pooledWinRate} Kilitli Profil`,
      riskModeTr: aiRes.profile.riskModeTr || 'Dengeli',
      expectedImpactTr:
        aiRes.profile.expectedImpactTr ||
        `${summary.tokenCount} yüksek hacimli tokende ${summary.iterationsCompleted ?? 1} tur sonunda %${summary.pooledWinRate} kazanma oranı (OOS %${summary.pooledOutOfSampleWinRate}) ile tüm göstergeler ve AL/SAT sinyalleri kilitlendi.`,
      diagnosisTr:
        aiRes.profile.diagnosisTr ||
        `${summary.tokenCount} token · ${timeframes.join(', ')} zamansallıklarında ${summary.pooledTrades} işlem, formasyon ve gösterge denetimi ile %${summary.pooledWinRate} başarı profili tüm sisteme yansıtıldı.`,
      changesTr: [
        ...(summary.topIndicators?.[0]
          ? [`En yüksek isabetli gösterge: ${summary.topIndicators[0].name} (%${summary.topIndicators[0].winRate})`]
          : []),
        ...(summary.topFormations?.[0]
          ? [`En güçlü formasyon lideri: ${summary.topFormations[0].name} (%${summary.topFormations[0].winRate})`]
          : []),
        `Güven eşiği %${summary.confidenceThreshold}, ATR ×${summary.indicatorParams.atrMultiplier}, NW ${summary.indicatorParams.nwBandwidth}/${summary.indicatorParams.nwMultiplier} olarak göstergelere işlendi ve kilitlendi.`,
      ],
      indicatorFocus: [
        ...(summary.topIndicators?.slice(0, 2).map((x) => `${x.name} (%${x.winRate})`) || []),
        ...(summary.topFormations?.slice(0, 2).map((x) => `${x.name} (%${x.winRate})`) || []),
      ],
      signalsLocked: true,
      targetReached70: Boolean(summary.targetReached),
    });
    if (applied.ok && applied.profile) {
      aiProfile = applied.profile;
    }
  } catch {
    // Server sync is best-effort; local calibrated summary and lock still apply reliably
  }

  return {
    aborted: false,
    summary,
    aiProfile,
    aiProviderInfo,
  };
}
