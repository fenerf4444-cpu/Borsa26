import { Candle, Timeframe } from '../../types/nexus';
import {
  CalibrationPhase,
  ComboLabReport,
  DataCoverageCell,
  MarketCharacterResult,
  MultiTfHistoryMap,
  ResearchCalibrationReport,
  ResearchRunConfig,
  StrategyTfCellStats,
  TimeframeFeasibility,
  TimeframeProfile,
  TradeRecord,
  VerificationGateItem,
  VerificationGateSummary,
} from '../types';
import { fnv1aHash, medianVal, wilsonInterval } from '../stats/coreStats';
import { buildCoverageFromMap } from '../data/history';
import { analyzeMarketCharacter } from '../regime/marketCharacter';
import { selectOptimalTimeframeForToken } from '../timeframe/selector';
import { evaluateValidationSuite } from '../validation/validationSuite';
import {
  extractCausalBarFeatureMatrix,
  computeConditionalLiftMatrix,
  validateVetoRules,
  buildBarRegimeRvolAdxLookup,
  BarFeatureMatrix,
} from '../features/featureEngineering';
import { fitConstrainedLogisticStacker } from '../stacking/stacker';
import { fitAndEvaluateCalibrator } from '../probability/calibrationEngine';
import { evaluateDriftAndKillSwitch } from '../monitor/driftMonitor';
import { ResearchStore } from '../registry/store';

export const RESEARCH_CODE_VERSION = 'nexus-qe-cal-v2.0';

/**
 * Evaluates Section 4 Strict Promotion Gates (`ARAŞTIRMA -> ADAY -> DOĞRULANDI`).
 */
export function evaluateSection4PromotionGates(params: {
  nEff: number;
  expectancyR: number;
  ciLowR: number;
  pbo: number;
  dsr: number;
  bss: number;
  ece: number;
  maxDrawdownR: number;
  killSwitchTriggered: boolean;
}): VerificationGateSummary {
  const gates: VerificationGateItem[] = [
    {
      key: 'n_eff',
      label: 'Bağımsız Örneklem (n_eff ≥ 80)',
      actualText: String(Math.round(params.nEff)),
      thresholdText: '≥ 80',
      passed: params.nEff >= 80,
    },
    {
      key: 'expectancy_ci',
      label: 'Maliyet Sonrası R CI Alt Sınırı > 0',
      actualText: `${params.expectancyR >= 0 ? '+' : ''}${params.expectancyR.toFixed(3)}R (CI_alt ${params.ciLowR.toFixed(3)}R)`,
      thresholdText: '> 0.000R',
      passed: params.expectancyR > 0 && params.ciLowR > 0,
    },
    {
      key: 'pbo',
      label: 'Aşırı Uyum Olasılığı (CPCV PBO ≤ 0.30)',
      actualText: params.pbo.toFixed(2),
      thresholdText: '≤ 0.30',
      passed: params.pbo <= 0.3,
    },
    {
      key: 'dsr',
      label: 'Deflated Sharpe Ratio (DSR ≥ 0.90)',
      actualText: params.dsr.toFixed(2),
      thresholdText: '≥ 0.90',
      passed: params.dsr >= 0.9,
    },
    {
      key: 'bss',
      label: 'Brier Skill Score (BSS ≥ +0.02)',
      actualText: params.bss.toFixed(3),
      thresholdText: '≥ +0.020',
      passed: params.bss >= 0.02,
    },
    {
      key: 'ece',
      label: 'Kalibrasyon Hatası (Adaptive ECE ≤ 0.05)',
      actualText: params.ece.toFixed(3),
      thresholdText: '≤ 0.050',
      passed: params.ece <= 0.05,
    },
    {
      key: 'max_dd',
      label: 'Maksimum Düşüş (MaxDD ≤ 20R)',
      actualText: `${params.maxDrawdownR.toFixed(1)}R`,
      thresholdText: '≤ 20.0R',
      passed: params.maxDrawdownR <= 20,
    },
  ];

  const allPassed = !params.killSwitchTriggered && gates.every((g) => g.passed);
  const corePositive = params.expectancyR > 0 && params.nEff >= 30;
  const phase: CalibrationPhase = params.killSwitchTriggered
    ? 'BOZULDU'
    : allPassed
    ? 'DOĞRULANDI'
    : corePositive
    ? 'ADAY'
    : 'ARAŞTIRMA';

  return {
    phase,
    allPassed,
    shadowMode: phase !== 'DOĞRULANDI' && phase !== 'ŞAMPİYON',
    gates,
  };
}

/**
 * Synchronous deterministic end-to-end Challenger Calibration v2 Pipeline.
 * Designed to run cleanly inside Web Workers, Browser, or Node tests (`tsx`).
 */
export function evaluateResearchPipeline(
  historyMap: MultiTfHistoryMap,
  config: ResearchRunConfig,
  comboLab: ComboLabReport | null = null,
  survivalBiasWarning = true,
  burnSealedHoldout = false,
  onProgress?: (pct: number, label: string) => void
): ResearchCalibrationReport {
  const tokens = Object.keys(historyMap).sort().slice(0, config.universeLimit);
  const { coverageGrid, globalDataHash } = buildCoverageFromMap(
    historyMap,
    config.timeframes
  );
  const paramHash = fnv1aHash(
    JSON.stringify({
      tfs: config.timeframes,
      cost: config.costModel,
      baseW: config.baseWeights,
      disabled: config.disabledCombos ?? {},
    })
  );

  const covLookup = new Map<string, DataCoverageCell>();
  coverageGrid.forEach((c) => covLookup.set(`${c.token}|${c.tf}`, c));

  const feasibilities: TimeframeFeasibility[] = [];
  const characters: MarketCharacterResult[] = [];
  const timeframeProfiles: TimeframeProfile[] = [];
  const allCells: StrategyTfCellStats[] = [];
  let pooledOosTrades: TradeRecord[] = [];
  const familyTradeGroups = new Map<string, TradeRecord[]>();

  const featureCache = new Map<string, { candles: Candle[]; matrix: BarFeatureMatrix }>();
  const vetoCache = new Map<
    string,
    { candles: Candle[]; rvol: Float64Array; adx: Float64Array }
  >();

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    onProgress?.(
      Math.round(10 + (i / Math.max(1, tokens.length)) * 55),
      `Faz 2–3: ${token} karakter & zamansallık analizi (${i + 1}/${tokens.length})`
    );
    const byTf = historyMap[token] ?? {};
    const perTfCov: Partial<Record<Timeframe, DataCoverageCell>> = {};
    for (const tf of config.timeframes) {
      perTfCov[tf] = covLookup.get(`${token}|${tf}`);
      const cList = byTf[tf] ?? [];
      if (cList.length >= 80) {
        characters.push(analyzeMarketCharacter(token, tf, cList));
        featureCache.set(`${token}|${tf}`, {
          candles: cList,
          matrix: extractCausalBarFeatureMatrix(cList),
        });
        vetoCache.set(`${token}|${tf}`, buildBarRegimeRvolAdxLookup(cList));
      }
    }

    const sel = selectOptimalTimeframeForToken(token, byTf, perTfCov, {
      timeframes: config.timeframes,
      seed: config.seed + i * 97,
      costModel: config.costModel,
      targetPrecisionPoints: config.targetPrecisionPoints,
      codeVersion: RESEARCH_CODE_VERSION,
    });

    feasibilities.push(...sel.feasibilities);
    timeframeProfiles.push(sel.profile);
    allCells.push(...sel.cells);
    pooledOosTrades.push(...sel.bestCellTrades);

    for (const tr of sel.allOosTrades) {
      const arr = familyTradeGroups.get(tr.family) ?? [];
      arr.push(tr);
      familyTradeGroups.set(tr.family, arr);
    }
  }

  onProgress?.(70, 'Faz 4–5: Yığılım (Stacker), Kalibrasyon & Koşullu Lift');
  pooledOosTrades.sort((a, b) => a.signalBarCloseTs - b.signalBarCloseTs);

  const stackFit = fitConstrainedLogisticStacker({
    trades: pooledOosTrades,
    candlesByKey: featureCache,
    baseWeights: config.baseWeights,
    seed: config.seed,
  });

  const calOut = fitAndEvaluateCalibrator(pooledOosTrades);
  pooledOosTrades = calOut.calibratedTrades;

  const conditionalLifts = computeConditionalLiftMatrix(
    pooledOosTrades,
    featureCache,
    config.seed
  );
  const vetoValidation = validateVetoRules(pooledOosTrades, vetoCache);

  // Portfolio equity curve & risk metrics
  const closedOos = pooledOosTrades.filter((t) => t.outcome !== 'OPEN');
  let cumR = 0;
  let peakR = 0;
  let maxDdR = 0;
  let curLossStreak = 0;
  let longestLossStreak = 0;
  const equityCurveR: Array<{
    index: number;
    ts: number;
    cumR: number;
    drawdownR: number;
  }> = [];

  for (let i = 0; i < closedOos.length; i++) {
    const r = closedOos[i].rNet ?? 0;
    cumR += r;
    if (cumR > peakR) peakR = cumR;
    const dd = Math.max(0, peakR - cumR);
    if (dd > maxDdR) maxDdR = dd;
    if (r <= 0) {
      curLossStreak++;
      if (curLossStreak > longestLossStreak) longestLossStreak = curLossStreak;
    } else {
      curLossStreak = 0;
    }
    equityCurveR.push({
      index: i + 1,
      ts: closedOos[i].signalBarCloseTs,
      cumR: Number(cumR.toFixed(3)),
      drawdownR: Number(dd.toFixed(3)),
    });
  }

  const rVals = closedOos.map((t) => t.rNet ?? 0);
  const meanR = rVals.length > 0 ? rVals.reduce((a, b) => a + b, 0) / rVals.length : 0;
  const stdR =
    rVals.length > 1
      ? Math.sqrt(
          rVals.reduce((s, r) => s + (r - meanR) * (r - meanR), 0) / (rVals.length - 1)
        )
      : 0;
  const sharpeRatio = stdR > 1e-6 ? Number((meanR / stdR).toFixed(3)) : null;

  const allTrials = ResearchStore.getTrials();
  const trialExps = allTrials.map((t) => t.expectancyR);
  const medTrialR = medianVal(trialExps, 0);
  const bestTrialR = trialExps.length > 0 ? Math.max(...trialExps) : 0;

  onProgress?.(85, 'Faz 6–8: CPCV / DSR / Drift Kill-Switch Doğrulaması');
  const valSuite = evaluateValidationSuite({
    allOosTrades: pooledOosTrades,
    familyGroups: familyTradeGroups,
    dataHash: globalDataHash,
    paramHash,
    codeVersion: RESEARCH_CODE_VERSION,
    trialsCount: Math.max(1, allTrials.length),
    burnSealedHoldout,
  });

  // Patch CPCV PBO onto profiles
  timeframeProfiles.forEach((p) => {
    p.evidence.pbo = valSuite.cpcvPbo;
  });

  const drift = evaluateDriftAndKillSwitch(pooledOosTrades, config.seed);
  const nEffSum = closedOos.reduce((s, t) => s + (t.uniquenessWeight ?? 1), 0);
  const winsCount = closedOos.filter((t) => (t.rNet ?? 0) > 0).length;
  const wCi = wilsonInterval(winsCount, closedOos.length, 1.96);

  // Conservative cluster lower bound from meanR - 1.96 * SE_eff
  const seEff =
    nEffSum > 1 && stdR > 0 ? stdR / Math.sqrt(Math.max(1, nEffSum)) : 1;
  const ciLowR = meanR - 1.96 * seEff;

  const gates = evaluateSection4PromotionGates({
    nEff: nEffSum,
    expectancyR: meanR,
    ciLowR,
    pbo: valSuite.cpcvPbo,
    dsr: valSuite.dsr,
    bss: calOut.artifact.murphy.bss,
    ece: calOut.artifact.murphy.ece,
    maxDrawdownR: maxDdR,
    killSwitchTriggered: drift.killSwitchTriggered,
  });

  const driftFinal = {
    ...drift,
    phase: gates.phase,
  };

  // Section 11 Honesty Statement
  const wrActualPct =
    closedOos.length > 0 ? ((winsCount / closedOos.length) * 100).toFixed(1) : '0.0';
  const aPlus = calOut.artifact.recommendedAPlusThresholdPct;
  const honestMaxVerifiedStatement =
    closedOos.length === 0
      ? 'Yeterli kapalı OOS işlem oluşmadı — henüz doğrulanmış kazanma oranı bildirilemez.'
      : aPlus !== null
      ? `Tüm sinyallerde OOS isabet %${wrActualPct} [Wilson %${(wCi.low * 100).toFixed(1)}–%${(wCi.high * 100).toFixed(1)}]; seçici A+ eşiği ≥%${aPlus} seviyesinde doğrulandı (DSR ${valSuite.dsr.toFixed(2)}, PBO ${valSuite.cpcvPbo.toFixed(2)}).`
      : `Genel OOS isabet %${wrActualPct} [Wilson %${(wCi.low * 100).toFixed(1)}–%${(wCi.high * 100).toFixed(1)}] (n=${closedOos.length}, n_eff=${Math.round(nEffSum)}, ort ${meanR >= 0 ? '+' : ''}${meanR.toFixed(2)}R). Hiçbir eşik henüz Wilson alt %60 + pozitif EV kapısını geçemedi.`;

  // Dataset time range label
  const allStarts = coverageGrid.map((c) => c.startTs).filter((t): t is number => t !== null);
  const allEnds = coverageGrid.map((c) => c.endTs).filter((t): t is number => t !== null);
  const candleDatasetRangeLabel =
    allStarts.length > 0 && allEnds.length > 0
      ? `${new Date(Math.min(...allStarts) * 1000).toISOString().slice(0, 10)} → ${new Date(Math.max(...allEnds) * 1000).toISOString().slice(0, 10)}`
      : 'Veri aralığı yok';

  onProgress?.(100, 'Tamamlandı');

  return {
    id: `res_${fnv1aHash(`${globalDataHash}|${paramHash}|${config.seed}`)}`,
    createdAt: Date.now(),
    seed: config.seed,
    dataHash: globalDataHash,
    paramHash,
    codeVersion: RESEARCH_CODE_VERSION,
    phase: gates.phase,
    shadowMode: gates.shadowMode,
    survivalBiasWarning,
    trialsCount: allTrials.length,
    bestMinusMedianTrialR: Number((bestTrialR - medTrialR).toFixed(3)),
    dsr: valSuite.dsr,
    pbo: valSuite.cpcvPbo,
    tokensEvaluated: tokens,
    timeframesEvaluated: config.timeframes,
    coverageGrid,
    feasibilities,
    characters,
    timeframeProfiles,
    cells: allCells,
    oosTrades: pooledOosTrades,
    equityCurveR,
    totalNetR: Number(cumR.toFixed(2)),
    maxDrawdownR: Number(maxDdR.toFixed(2)),
    longestLossStreak,
    sharpeRatio,
    murphy: calOut.artifact.murphy,
    reliabilityBins: calOut.artifact.reliabilityBins,
    riskCoverage: calOut.artifact.riskCoverage,
    recommendedAPlusThresholdPct: aPlus,
    honestMaxVerifiedStatement,
    conditionalLifts,
    vetoValidation,
    learnedWeights: stackFit.learnedWeights,
    usingEqualWeightBaseline: stackFit.usingEqualWeightBaseline,
    gates,
    drift: driftFinal,
    comboLab,
    candleDatasetRangeLabel,
  };
}

export function exportResearchReportMarkdown(r: ResearchCalibrationReport): string {
  const lines: string[] = [
    `# NEXUS QE Araştırma & Kalibrasyon Raporu v2`,
    `- **Durum / Evre:** ${r.phase} ${r.shadowMode ? '(GÖLGE MOD — ŞAMPİYON SİNYALİ DEĞİŞTİRİLMEDİ)' : ''}`,
    `- **Tarih Aralığı:** ${r.candleDatasetRangeLabel}`,
    `- **Kriptografik Damga:** seed=${r.seed} | dataHash=${r.dataHash} | paramHash=${r.paramHash} | code=${r.codeVersion}`,
    `- **Dürüstlük Beyanı:** ${r.honestMaxVerifiedStatement}`,
    ``,
    `## Özet Metrikler (OOS)`,
    `- Toplam Net R: ${r.totalNetR >= 0 ? '+' : ''}${r.totalNetR}R | Max DD: ${r.maxDrawdownR}R | En Uzun Kayıp Serisi: ${r.longestLossStreak}`,
    `- DSR: ${r.dsr} | PBO: ${r.pbo} | Deneme Sayısı: ${r.trialsCount} (En iyi − Medyan: ${r.bestMinusMedianTrialR}R)`,
    `- Murphy: Brier=${r.murphy.brier} (Baz=${r.murphy.baselineBrier}) | BSS=${r.murphy.bss} | ECE=${r.murphy.ece}`,
    ``,
    `## Terfi Kapıları`,
    ...r.gates.gates.map(
      (g) => `- [${g.passed ? 'GEÇTİ' : 'KALDI'}] ${g.label}: ${g.actualText} (Eşik: ${g.thresholdText})`
    ),
    ``,
    `## Zamansallık Profilleri`,
    ...r.timeframeProfiles.map(
      (p) => `- **${p.token}**: ${p.summaryText} (Stop ATR×${p.stopAtrMult}, H=${p.horizonBars})`
    ),
  ];
  if (r.comboLab) {
    lines.push(``, `## 5 Kombinasyon Motoru (K1–K5)`, r.comboLab.honestSummary);
  }
  return lines.join('\n');
}
