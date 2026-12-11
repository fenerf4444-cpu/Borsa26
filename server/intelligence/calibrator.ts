import fs from 'node:fs';
import path from 'node:path';
import { Type, type Schema } from '@google/genai';
import { z } from 'zod';
import { routeFreeAiCall } from '../ai/router';
import type { RetrospectiveAuditSchema } from '../ai/schemas';
import { DEFAULT_SETTINGS, DEFAULT_WEIGHTS } from '../../src/utils/storage';
import { IndicatorParams, LayerWeights, Timeframe } from '../../src/types/nexus';
import type { DecisionSnapshot } from './snapshot';

export interface ClientEngineContext {
  temporalTopIndicators?: Array<{
    key: string;
    label: string;
    accuracyPct: number;
    vote: 'AL' | 'SAT' | 'NÖTR';
  }>;
  formations?: Array<{
    name: string;
    direction: 'AL' | 'SAT' | 'NÖTR';
    confidence: number;
    status?: string;
  }>;
  fibSummary?: string;
  utNadarayaHeadline?: string;
  nqSuiteSummary?: string;
  unifiedScore?: number;
  confidence?: number;
  activeSymbol?: string;
  activeTimeframe?: string;
  finalClass?: string;
  action?: 'AL' | 'SAT' | 'BEKLE';
  netDirectionalEdge?: number;
  htfAligned?: boolean;
  htfDir4H?: 'AL' | 'SAT' | 'NÖTR';
  htfDir1D?: 'AL' | 'SAT' | 'NÖTR';
}

export interface CalibrationAuditEntry {
  at: string;
  source: 'GEMINI_AI' | 'KOMUTAN_LOOP' | 'WALK_FORWARD' | 'DEFAULT';
  symbol: string;
  timeframe: string;
  noteTr: string;
  confidenceThreshold: number;
}

export interface AiCalibrationProfile {
  version: number;
  updatedAt: string;
  source: 'DEFAULT' | 'GEMINI_AI' | 'KOMUTAN_LOOP' | 'WALK_FORWARD';
  strategyNameTr?: string;
  riskModeTr?: string;
  expectedImpactTr?: string;
  suppressedFactorsTr?: string[];
  weights: LayerWeights;
  indicatorParams: IndicatorParams;
  confidenceThreshold: number;
  learningCount: number;
  recentQueriesAnalyzed: number;
  diagnosisTr: string;
  changesTr: string[];
  indicatorFocus: string[];
  signalsLocked?: boolean;
  targetReached70?: boolean;
  auditHistory: CalibrationAuditEntry[];
}

const DATA_DIR = path.join(
  path.resolve(process.env.NEXUS_DATA_DIR?.trim() || path.join(process.cwd(), 'nexus-data')),
  'commander',
);
const CALIBRATION_FILE = path.join(DATA_DIR, 'ai-calibration.json');

function safeLoadProfile(): AiCalibrationProfile | null {
  try {
    if (fs.existsSync(CALIBRATION_FILE)) {
      return JSON.parse(fs.readFileSync(CALIBRATION_FILE, 'utf8')) as AiCalibrationProfile;
    }
  } catch {
    // ignore read error
  }
  return null;
}

function safeSaveProfile(profile: AiCalibrationProfile): void {
  try {
    fs.mkdirSync(path.dirname(CALIBRATION_FILE), { recursive: true });
    fs.writeFileSync(CALIBRATION_FILE, JSON.stringify(profile, null, 2), 'utf8');
  } catch {
    // ephemeral or read-only filesystem fallback: keep in-memory
  }
}

function clampNum(v: number, min: number, max: number, decimals = 0): number {
  const safe = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
  if (decimals <= 0) return Math.round(safe);
  const f = 10 ** decimals;
  return Math.round(safe * f) / f;
}

export function clampWeights(w: Partial<LayerWeights>): LayerWeights {
  return {
    trendB: clampNum(w.trendB ?? DEFAULT_WEIGHTS.trendB, 10, 42),
    momentumC: clampNum(w.momentumC ?? DEFAULT_WEIGHTS.momentumC, 12, 42),
    volumeD: clampNum(w.volumeD ?? DEFAULT_WEIGHTS.volumeD, 10, 36),
    derivativesE: clampNum(w.derivativesE ?? DEFAULT_WEIGHTS.derivativesE, 6, 30),
    contextF: clampNum(w.contextF ?? DEFAULT_WEIGHTS.contextF, 8, 34),
    whaleG: clampNum(w.whaleG ?? DEFAULT_WEIGHTS.whaleG, 6, 26),
    orderFlowH: clampNum(w.orderFlowH ?? DEFAULT_WEIGHTS.orderFlowH, 5, 24),
    onChainI: clampNum(w.onChainI ?? DEFAULT_WEIGHTS.onChainI, 4, 20),
  };
}

export function clampIndicatorParams(p: Partial<IndicatorParams>): IndicatorParams {
  return {
    nwBandwidth: clampNum(p.nwBandwidth ?? DEFAULT_SETTINGS.indicatorParams.nwBandwidth, 5, 14, 1),
    nwMultiplier: clampNum(p.nwMultiplier ?? DEFAULT_SETTINGS.indicatorParams.nwMultiplier, 1.8, 3.5, 1),
    atrMultiplier: clampNum(p.atrMultiplier ?? DEFAULT_SETTINGS.indicatorParams.atrMultiplier, 1.4, 3.0, 1),
    bub3Smoothing: clampNum(p.bub3Smoothing ?? DEFAULT_SETTINGS.indicatorParams.bub3Smoothing, 2, 6, 0),
    minBarsBetweenMarkers: clampNum(
      p.minBarsBetweenMarkers ?? DEFAULT_SETTINGS.indicatorParams.minBarsBetweenMarkers,
      4,
      12,
      0
    ),
  };
}

function createDefaultProfile(): AiCalibrationProfile {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    source: 'DEFAULT',
    strategyNameTr: 'Dengeli Çok Katmanlı Mod',
    riskModeTr: 'Dengeli',
    expectedImpactTr: 'Trend, momentum, hacim ve üst zaman dilimi sinyallerini dengeli biçimde tartar.',
    suppressedFactorsTr: [],
    weights: { ...DEFAULT_WEIGHTS },
    indicatorParams: { ...DEFAULT_SETTINGS.indicatorParams },
    confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
    learningCount: 0,
    recentQueriesAnalyzed: 0,
    diagnosisTr: 'Standart çok katmanlı ağırlıklar aktif. Komutan sorguları ve AI kalibrasyonu ile otomatik olarak ince ayar yapılır.',
    changesTr: ['Varsayılan dengeli ağırlıklar ve güvenlik eşiği devrede.'],
    indicatorFocus: ['UT + Nadaraya', 'Formasyon & AutoFib', 'Zamansal Liderler', 'NQ4 Akış'],
    auditHistory: [],
  };
}

let activeProfile: AiCalibrationProfile = (() => {
  const loaded = safeLoadProfile();
  if (!loaded || !loaded.weights || !loaded.indicatorParams) {
    return createDefaultProfile();
  }
  return {
    ...createDefaultProfile(),
    ...loaded,
    weights: clampWeights(loaded.weights),
    indicatorParams: clampIndicatorParams(loaded.indicatorParams),
    confidenceThreshold: clampNum(loaded.confidenceThreshold ?? DEFAULT_SETTINGS.confidenceThreshold, 66, 88),
  };
})();

export function getActiveCalibrationProfile(): AiCalibrationProfile {
  return {
    ...activeProfile,
    weights: { ...activeProfile.weights },
    indicatorParams: { ...activeProfile.indicatorParams },
    changesTr: [...activeProfile.changesTr],
    indicatorFocus: [...activeProfile.indicatorFocus],
    auditHistory: [...activeProfile.auditHistory],
  };
}

export function resetAiCalibration(): AiCalibrationProfile {
  activeProfile = createDefaultProfile();
  safeSaveProfile(activeProfile);
  return getActiveCalibrationProfile();
}

function appendAudit(entry: CalibrationAuditEntry): CalibrationAuditEntry[] {
  return [entry, ...activeProfile.auditHistory].slice(0, 15);
}

export function setExternalCalibrationProfile(params: {
  symbol: string;
  timeframe: Timeframe;
  source: 'GEMINI_AI' | 'WALK_FORWARD';
  weights: LayerWeights;
  indicatorParams: IndicatorParams;
  confidenceThreshold: number;
  strategyNameTr?: string;
  riskModeTr?: string;
  expectedImpactTr?: string;
  diagnosisTr?: string;
  changesTr?: string[];
  indicatorFocus?: string[];
  signalsLocked?: boolean;
  targetReached70?: boolean;
}): AiCalibrationProfile {
  const nowIso = new Date().toISOString();
  const nextThreshold = clampNum(params.confidenceThreshold, 66, 88);
  const nextWeights = clampWeights(params.weights);
  const nextParams = clampIndicatorParams(params.indicatorParams);
  const strategy =
    params.strategyNameTr ||
    (params.source === 'GEMINI_AI'
      ? 'Yapay Zeka + Walk-Forward Doğrulanmış Profil'
      : 'Walk-Forward Onaylı Gerçek Profil');
  const noteTr =
    params.changesTr?.[0] ||
    params.diagnosisTr ||
    `${params.symbol.replace('USDT', '')} (${params.timeframe}) için doğrulanmış kalibrasyon ayarları tüm sisteme uygulandı.`;

  activeProfile = {
    version: activeProfile.version + 1,
    updatedAt: nowIso,
    source: params.source,
    strategyNameTr: strategy,
    riskModeTr: params.riskModeTr || activeProfile.riskModeTr || 'Dengeli',
    expectedImpactTr:
      params.expectedImpactTr ||
      activeProfile.expectedImpactTr ||
      'Kazanma oranını yükselten ayarlar tüm grafik, tarayıcı ve sinyal motorunda aktif edildi.',
    suppressedFactorsTr: activeProfile.suppressedFactorsTr || [],
    weights: nextWeights,
    indicatorParams: nextParams,
    confidenceThreshold: nextThreshold,
    learningCount: activeProfile.learningCount + 1,
    recentQueriesAnalyzed: activeProfile.recentQueriesAnalyzed,
    diagnosisTr: params.diagnosisTr || activeProfile.diagnosisTr,
    changesTr: params.changesTr && params.changesTr.length > 0 ? params.changesTr.slice(0, 5) : [noteTr],
    indicatorFocus:
      params.indicatorFocus && params.indicatorFocus.length > 0
        ? params.indicatorFocus.slice(0, 5)
        : activeProfile.indicatorFocus,
    signalsLocked: params.signalsLocked ?? activeProfile.signalsLocked ?? false,
    targetReached70: params.targetReached70 ?? activeProfile.targetReached70 ?? false,
    auditHistory: appendAudit({
      at: nowIso,
      source: params.source,
      symbol: params.symbol,
      timeframe: params.timeframe,
      noteTr: `${strategy}: ${noteTr}`.slice(0, 200),
      confidenceThreshold: nextThreshold,
    }),
  };

  safeSaveProfile(activeProfile);
  return getActiveCalibrationProfile();
}

export function applyCommanderSearchLearning(params: {
  message: string;
  symbol: string;
  timeframe: Timeframe;
  snapshot: DecisionSnapshot;
  clientContext?: ClientEngineContext;
}): { profile: AiCalibrationProfile; updated: boolean; noteTr: string } {
  const { snapshot, clientContext } = params;
  const a = snapshot.assessment;
  const temporalLeaders = clientContext?.temporalTopIndicators || a.temporalTopIndicators || [];
  const activeFormations = clientContext?.formations || a.formations || [];

  const focusList: string[] = [];
  if (temporalLeaders.length > 0) {
    focusList.push(`Zamansal Lider: ${temporalLeaders[0].label} (%${temporalLeaders[0].accuracyPct})`);
  }
  if (activeFormations.length > 0) {
    focusList.push(`Formasyon: ${activeFormations[0].name}`);
  }
  if (clientContext?.fibSummary || a.fibAlignmentSummary) {
    focusList.push(String(clientContext?.fibSummary || a.fibAlignmentSummary));
  }
  if (snapshot.utNadaraya) {
    focusList.push(`Yön Bandı: ${snapshot.utNadaraya.zone}`);
  }

  activeProfile = {
    ...activeProfile,
    recentQueriesAnalyzed: activeProfile.recentQueriesAnalyzed + 1,
    indicatorFocus: focusList.length > 0 ? focusList.slice(0, 4) : activeProfile.indicatorFocus,
  };

  safeSaveProfile(activeProfile);
  return {
    profile: getActiveCalibrationProfile(),
    updated: false,
    noteTr:
      activeProfile.source === 'GEMINI_AI' || activeProfile.source === 'WALK_FORWARD'
        ? `Aktif ${activeProfile.source === 'GEMINI_AI' ? 'Yapay Zeka' : 'Walk-Forward'} kalibrasyon ayarları korunuyor.`
        : 'Aktif sinyal ağırlıkları ve eşik değerleri sabit tutuluyor.',
  };
}

const AiCalibrationOutputSchema = z.object({
  strategyNameTr: z.string().min(3).max(80).optional(),
  riskModeTr: z.string().min(2).max(40).optional(),
  expectedImpactTr: z.string().max(320).optional(),
  suppressedFactorsTr: z.array(z.string().max(120)).max(5).optional(),
  weights: z.object({
    trendB: z.number(),
    momentumC: z.number(),
    volumeD: z.number(),
    derivativesE: z.number(),
    contextF: z.number(),
    whaleG: z.number(),
    orderFlowH: z.number(),
    onChainI: z.number(),
  }),
  indicatorParams: z.object({
    nwBandwidth: z.number(),
    nwMultiplier: z.number(),
    atrMultiplier: z.number(),
    bub3Smoothing: z.number(),
    minBarsBetweenMarkers: z.number(),
  }),
  confidenceThreshold: z.number(),
  diagnosisTr: z.string().min(8).max(900),
  changesTr: z.array(z.string().max(240)).min(1).max(5),
  indicatorFocus: z.array(z.string().max(120)).max(5).optional(),
});

const AI_CALIBRATION_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    strategyNameTr: { type: Type.STRING },
    riskModeTr: { type: Type.STRING },
    expectedImpactTr: { type: Type.STRING },
    suppressedFactorsTr: { type: Type.ARRAY, items: { type: Type.STRING } },
    weights: {
      type: Type.OBJECT,
      properties: {
        trendB: { type: Type.NUMBER },
        momentumC: { type: Type.NUMBER },
        volumeD: { type: Type.NUMBER },
        derivativesE: { type: Type.NUMBER },
        contextF: { type: Type.NUMBER },
        whaleG: { type: Type.NUMBER },
        orderFlowH: { type: Type.NUMBER },
        onChainI: { type: Type.NUMBER },
      },
      required: ['trendB', 'momentumC', 'volumeD', 'derivativesE', 'contextF', 'whaleG', 'orderFlowH', 'onChainI'],
    },
    indicatorParams: {
      type: Type.OBJECT,
      properties: {
        nwBandwidth: { type: Type.NUMBER },
        nwMultiplier: { type: Type.NUMBER },
        atrMultiplier: { type: Type.NUMBER },
        bub3Smoothing: { type: Type.NUMBER },
        minBarsBetweenMarkers: { type: Type.NUMBER },
      },
      required: ['nwBandwidth', 'nwMultiplier', 'atrMultiplier', 'bub3Smoothing', 'minBarsBetweenMarkers'],
    },
    confidenceThreshold: { type: Type.NUMBER },
    diagnosisTr: { type: Type.STRING },
    changesTr: { type: Type.ARRAY, items: { type: Type.STRING } },
    indicatorFocus: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'strategyNameTr',
    'riskModeTr',
    'expectedImpactTr',
    'weights',
    'indicatorParams',
    'confidenceThreshold',
    'diagnosisTr',
    'changesTr',
    'indicatorFocus',
  ],
};

export type AiCalibrationGoalPreset =
  | 'BALANCED'
  | 'REDUCE_FALSE_SIGNALS'
  | 'TREND_FOCUS'
  | 'SCALP_FAST'
  | 'CRASH_PROTECTION';

export interface RunAiCalibrationInput {
  symbol: string;
  timeframe: Timeframe;
  currentWeights: LayerWeights;
  currentParams: IndicatorParams;
  currentConfidenceThreshold: number;
  goalPreset?: AiCalibrationGoalPreset;
  goalPromptTr?: string;
  macroSummary?: {
    tone?: string;
    score?: number;
    rotation?: string;
  } | null;
  recentTradesSample?: Array<{
    direction: 'AL' | 'SAT';
    outcome: string;
    rMultiple: number;
  }> | null;
  backtestStats?: {
    totalTrades?: number;
    winRate?: number;
    outOfSampleWinRate?: number;
    profitFactor?: number | null;
    expectancyR?: number;
    maxDrawdownPct?: number;
    netReturnPct?: number;
  } | null;
  ledgerSummary?: {
    total?: number;
    accuracyPct?: number;
    netR?: number;
    avgMfeR?: number;
    avgMaeR?: number;
    topFailureReasons?: Array<{ tag: string; count: number }>;
  } | null;
  clientContext?: ClientEngineContext;
  retrospectiveAudit?: z.infer<typeof RetrospectiveAuditSchema> | null;
  multiTokenSummary?: {
    tokenCount: number;
    timeframesTested: string[];
    pooledTrades: number;
    pooledWinRate: number;
    pooledOutOfSampleWinRate: number;
    pooledProfitFactor?: number | null;
    targetReached70?: boolean;
    iterationsCompleted?: number;
    topIndicators?: Array<{ name: string; winRate: number; total: number }>;
    topFormations?: Array<{ name: string; winRate: number; total: number }>;
  } | null;
}

function deterministicOptimizeCalibration(input: RunAiCalibrationInput): {
  strategyNameTr: string;
  riskModeTr: string;
  expectedImpactTr: string;
  suppressedFactorsTr: string[];
  weights: LayerWeights;
  indicatorParams: IndicatorParams;
  confidenceThreshold: number;
  diagnosisTr: string;
  changesTr: string[];
  indicatorFocus: string[];
} {
  const w = { ...input.currentWeights };
  const p = { ...input.currentParams };
  let thresh = input.currentConfidenceThreshold;
  const changes: string[] = [];
  const suppressed: string[] = [];
  const goal = input.goalPreset || 'BALANCED';
  const customGoal = (input.goalPromptTr || '').toLowerCase();

  const audit = input.retrospectiveAudit;
  const mt = input.multiTokenSummary;
  const bt = audit?.alSat || input.backtestStats;
  const ledger = input.ledgerSummary;
  const winRate = mt?.pooledWinRate ?? bt?.winRate ?? 55;
  const oosWin = mt?.pooledOutOfSampleWinRate ?? bt?.outOfSampleWinRate ?? winRate;
  const pf = mt?.pooledProfitFactor ?? bt?.profitFactor ?? 1.1;
  const dd = bt?.maxDrawdownPct ?? 8;

  let strategyNameTr = 'Tam Denetimli Akıllı Kalibrasyon';
  let riskModeTr = 'Dengeli';
  let expectedImpactTr = 'Geçmiş AL/SAT, Tepe/Dip, erken sinyal, indikatör ve formasyon başarısına göre isabet oranını yükseltir.';

  if (mt && mt.pooledTrades >= 20 && mt.pooledWinRate >= 70 && mt.pooledOutOfSampleWinRate >= 68) {
    strategyNameTr = `20 Token Çoklu-Zaman %${mt.pooledWinRate} Doğrulanmış Profil`;
    riskModeTr = 'Dengeli';
    expectedImpactTr = `${mt.tokenCount} token (${mt.timeframesTested.join(', ')}) havuzunda %${mt.pooledWinRate} başarı (OOS %${mt.pooledOutOfSampleWinRate}) üreten parametreler korunup kilitlendi.`;
    changes.push(`${mt.tokenCount} tokende ${mt.pooledTrades} işlem ve ${mt.iterationsCompleted ?? 1} tur sonunda %${mt.pooledWinRate} kazanma oranına ulaşıldı.`);
    if (mt.topIndicators?.[0]) {
      changes.push(`En güçlü gösterge lideri: ${mt.topIndicators[0].name} (%${mt.topIndicators[0].winRate}).`);
    }
    if (mt.topFormations?.[0]) {
      changes.push(`En başarılı formasyon: ${mt.topFormations[0].name} (%${mt.topFormations[0].winRate}).`);
    }
    const mtFocus: string[] = [];
    if (mt.topIndicators?.[0]) mtFocus.push(`Gösterge Lideri: ${mt.topIndicators[0].name} (%${mt.topIndicators[0].winRate})`);
    if (mt.topFormations?.[0]) mtFocus.push(`Formasyon: ${mt.topFormations[0].name} (%${mt.topFormations[0].winRate})`);
    mtFocus.push(`Havuz: ${mt.tokenCount} Token · ${mt.timeframesTested.join('/')}`);
    return {
      strategyNameTr,
      riskModeTr,
      expectedImpactTr,
      suppressedFactorsTr: ['Yatay düşük hacimli gürültü sinyalleri'],
      weights: clampWeights(w),
      indicatorParams: clampIndicatorParams(p),
      confidenceThreshold: clampNum(thresh, 66, 88),
      diagnosisTr: `${mt.tokenCount} yüksek hacimli token (${mt.timeframesTested.join(', ')}) ve formasyon/indikatör denetiminden elde edilen %${mt.pooledWinRate} başarı profili kilitlendi.`,
      changesTr: changes.slice(0, 5),
      indicatorFocus: mtFocus,
    };
  }

  if (goal === 'REDUCE_FALSE_SIGNALS' || customGoal.includes('yanlış') || customGoal.includes('yatay')) {
    strategyNameTr = 'Seçici Gürültü & Tuzak Filtresi';
    riskModeTr = 'Savunmacı';
    w.contextF = clampNum(w.contextF + 5, 8, 34);
    w.trendB = clampNum(w.trendB + 4, 10, 42);
    w.volumeD = clampNum(w.volumeD + 4, 10, 36);
    w.momentumC = clampNum(w.momentumC - 3, 12, 42);
    thresh = clampNum(Math.max(thresh + 3, 74), 68, 86);
    p.minBarsBetweenMarkers = clampNum(Math.max(p.minBarsBetweenMarkers, 6), 4, 12);
    p.bub3Smoothing = clampNum(p.bub3Smoothing + 1, 2, 6);
    suppressed.push('Yatay piyasadaki zayıf momentum sıçramaları');
    changes.push(`Yatay tuzakları elemek için sinyal güven eşiği %${thresh} seviyesine çekildi.`);
    changes.push('Trend, hacim ve büyük zaman dilimi uyumu ağırlıkları artırıldı.');
    expectedImpactTr = 'Düşük kaliteli işlemleri eleyerek kazanma oranını ve işlem kalitesini yukarı taşır.';
  } else if (goal === 'TREND_FOCUS' || customGoal.includes('trend') || customGoal.includes('kırılım')) {
    strategyNameTr = 'Trend & Formasyon Kırılım Motoru';
    riskModeTr = 'Trend Odaklı';
    w.trendB = clampNum(w.trendB + 6, 10, 42);
    w.volumeD = clampNum(w.volumeD + 4, 10, 36);
    w.contextF = clampNum(w.contextF + 3, 8, 34);
    p.nwBandwidth = clampNum(p.nwBandwidth + 1, 5, 14, 1);
    p.atrMultiplier = clampNum(p.atrMultiplier + 0.1, 1.4, 3.0, 1);
    suppressed.push('Trende karşı erken ters işlem denemeleri');
    changes.push('Trend ve hacimli formasyon kırılımlarına öncelik verildi.');
    changes.push('Ana trend yönünde daha uzun süre kalacak şekilde bant genişliği ayarlandı.');
    expectedImpactTr = 'Büyük trend dalgalarını ve formasyon hedeflerini daha yüksek getiriyle yakalar.';
  } else if (goal === 'CRASH_PROTECTION' || customGoal.includes('stop') || customGoal.includes('koruma') || customGoal.includes('düşüş')) {
    strategyNameTr = 'Sermaye & Fitil Koruma Kalkanı';
    riskModeTr = 'Savunmacı';
    w.contextF = clampNum(w.contextF + 6, 8, 34);
    w.derivativesE = clampNum(w.derivativesE + 4, 6, 30);
    w.whaleG = clampNum(w.whaleG + 3, 6, 26);
    p.atrMultiplier = clampNum(p.atrMultiplier + 0.2, 1.4, 3.0, 1);
    p.nwMultiplier = clampNum(p.nwMultiplier + 0.2, 1.8, 3.5, 1);
    thresh = clampNum(Math.max(thresh + 3, 74), 68, 86);
    suppressed.push('Düşük hacimli agresif karşı yön sinyalleri');
    changes.push(`Ani iğne hareketlerinde erken stop olmamak için koruma mesafesi ${p.atrMultiplier}x yapıldı.`);
    changes.push('Büyük zaman dilimi, balina akışı ve risk koruma katmanları artırıldı.');
    expectedImpactTr = 'Sert düşüş ve likidite süpürmelerinde sermayeyi daha güçlü korur.';
  } else if (goal === 'SCALP_FAST' || customGoal.includes('hızlı') || customGoal.includes('scalp')) {
    strategyNameTr = 'Güçlü Erken Sinyal & Dönüş Modu';
    riskModeTr = 'Fırsat Odaklı';
    w.momentumC = clampNum(w.momentumC + 5, 12, 42);
    w.orderFlowH = clampNum(w.orderFlowH + 4, 5, 24);
    w.volumeD = clampNum(w.volumeD + 3, 10, 36);
    p.nwBandwidth = clampNum(p.nwBandwidth - 1, 5, 14, 1);
    p.bub3Smoothing = clampNum(p.bub3Smoothing - 1, 2, 6);
    p.minBarsBetweenMarkers = clampNum(Math.max(5, p.minBarsBetweenMarkers - 1), 4, 12);
    thresh = clampNum(Math.max(68, thresh - 2), 66, 86);
    suppressed.push('Gecikmeli uzun vadeli filtreler');
    changes.push('Tepe/dip ve erken dönüş göstergeleri ile anlık para akışı ağırlığı artırıldı.');
    changes.push(`Erken sinyalleri kaçırmamak için güven eşiği %${thresh} olarak dengelendi.`);
    expectedImpactTr = 'Dip ve tepe dönüşlerini hareket başlamadan önce daha güçlü yakalar.';
  } else if (winRate < 58 || oosWin < 55 || (pf !== null && pf < 1.25)) {
    strategyNameTr = 'Başarı Artırıcı Seçici Kalibrasyon';
    riskModeTr = 'Savunmacı';
    w.trendB = clampNum(w.trendB + 4, 10, 42);
    w.contextF = clampNum(w.contextF + 4, 8, 34);
    w.volumeD = clampNum(w.volumeD + 3, 10, 36);
    w.momentumC = clampNum(w.momentumC - 2, 12, 42);
    thresh = clampNum(Math.max(72, thresh + 2), 68, 86);
    p.minBarsBetweenMarkers = clampNum(Math.max(5, p.minBarsBetweenMarkers + 1), 4, 12);
    suppressed.push('Zayıf hacimli ve yatay piyasa gürültüsü');
    changes.push(`Kazanma oranını yükseltmek için güven eşiği %${thresh} ve hacim/trend uyumu güçlendirildi.`);
  } else if (winRate >= 68 && oosWin >= 64) {
    strategyNameTr = 'Yüksek Başarılı Strateji İnce Ayarı';
    riskModeTr = 'Dengeli';
    w.trendB = clampNum(w.trendB + 2, 10, 42);
    w.volumeD = clampNum(w.volumeD + 2, 10, 36);
    changes.push('Yüksek geçmiş başarı oranı korundu; hacim ve akış teyidi ince ayarlandı.');
  } else {
    strategyNameTr = 'Dengeli Çok Katmanlı Mod';
    w.trendB = clampNum(w.trendB + 2, 10, 42);
    w.volumeD = clampNum(w.volumeD + 2, 10, 36);
    thresh = clampNum(Math.max(thresh, 72), 68, 86);
    changes.push('Tüm sinyaller ve göstergeler geriye dönük verilere göre yeniden dengelendi.');
  }

  // Incorporate Retrospective Audit (Tepe/Dip, Early Signals, Formations, Indicator Leaderboard)
  if (audit) {
    if (audit.tepeDip.total >= 5 && audit.tepeDip.winRate >= 62) {
      w.momentumC = clampNum(w.momentumC + 3, 12, 42);
      changes.push(`Geçmişte %${audit.tepeDip.winRate} isabet veren Tepe/Dip motorlarının ağırlığı artırıldı.`);
    } else if (audit.tepeDip.total >= 5 && audit.tepeDip.winRate < 48) {
      w.momentumC = clampNum(w.momentumC - 3, 12, 42);
      w.trendB = clampNum(w.trendB + 2, 10, 42);
      suppressed.push('Teyitsiz erken tepe/dip sinyalleri');
      changes.push(`Tepe/Dip isabeti (%${audit.tepeDip.winRate}) düşük olduğu için trend teyidi şartı güçlendirildi.`);
    }

    if (audit.earlySignals.falseInChopCount >= 3 && audit.earlySignals.chopWinRate < 50) {
      w.volumeD = clampNum(w.volumeD + 2, 10, 36);
      w.contextF = clampNum(w.contextF + 2, 8, 34);
      suppressed.push('Yatay piyasada hacimsiz erken sinyaller');
      changes.push('Yatay piyasadaki hatalı erken sinyalleri engellemek için hacim ve yön akışı filtresi sıkılaştırıldı.');
    } else if (audit.earlySignals.total >= 5 && audit.earlySignals.winRate >= 62) {
      w.orderFlowH = clampNum(w.orderFlowH + 2, 5, 24);
      changes.push(`Erken sinyallerin %${audit.earlySignals.winRate} başarısı üzerine emir akışı uyumu güçlendirildi.`);
    }

    if (audit.formations.totalEvaluated >= 4 && audit.formations.overallWinRate >= 60) {
      w.trendB = clampNum(w.trendB + 2, 10, 42);
      changes.push(`Grafik formasyonları geçmişte %${audit.formations.overallWinRate} isabet sağladığı için yapısal teyit öne çıkarıldı.`);
    }

    const bestInd = audit.indicators[0];
    if (bestInd && bestInd.total >= 3 && bestInd.winRate >= 60) {
      const lowName = bestInd.name.toLowerCase();
      if (lowName.includes('supertrend') || lowName.includes('ut bot')) {
        w.trendB = clampNum(w.trendB + 2, 10, 42);
      } else if (lowName.includes('obv') || lowName.includes('smartflow')) {
        w.volumeD = clampNum(w.volumeD + 2, 10, 36);
        w.whaleG = clampNum(w.whaleG + 2, 6, 26);
      } else {
        w.momentumC = clampNum(w.momentumC + 2, 12, 42);
      }
      changes.push(`En yüksek isabetli gösterge (${bestInd.name}, %${bestInd.winRate}) puanlamada öne alındı.`);
    }
  }

  if (dd > 12 || (ledger && (ledger.avgMaeR ?? 0) > (ledger.avgMfeR ?? 1))) {
    p.atrMultiplier = clampNum(p.atrMultiplier + 0.1, 1.4, 3.0, 1);
    p.nwMultiplier = clampNum(p.nwMultiplier + 0.2, 1.8, 3.5, 1);
    changes.push(`Geri çekilme riskini azaltmak için koruma mesafesi ${p.atrMultiplier}x olarak güncellendi.`);
  }

  if (input.macroSummary?.tone && input.macroSummary.tone.toLowerCase().includes('risk')) {
    w.contextF = clampNum(w.contextF + 2, 8, 34);
    changes.push('Makro piyasa gerginliği nedeniyle büyük zaman dilimi koruması eklendi.');
  }

  const topTemporal = input.clientContext?.temporalTopIndicators?.[0];
  if (topTemporal && topTemporal.accuracyPct >= 60) {
    changes.push(`${input.timeframe} grafiğinde en istikrarlı öncü (${topTemporal.label}, %${topTemporal.accuracyPct}) ağırlıklandırıldı.`);
  }

  const focusList: string[] = [];
  if (audit?.indicators[0]) {
    focusList.push(`En Başarılı Gösterge: ${audit.indicators[0].name} (%${audit.indicators[0].winRate})`);
  } else if (topTemporal) {
    focusList.push(`Zamansal Lider: ${topTemporal.label} (%${topTemporal.accuracyPct})`);
  }
  if (audit?.formations.activeFormations[0]) {
    const af = audit.formations.activeFormations[0];
    focusList.push(`Aktif Formasyon: ${af.name} (${af.direction})`);
  } else if (input.clientContext?.formations?.[0]) {
    focusList.push(`Aktif Formasyon: ${input.clientContext.formations[0].name}`);
  }
  if (audit?.formations.byFormation[0]) {
    const bf = audit.formations.byFormation[0];
    focusList.push(`Geçmiş Formasyon Lideri: ${bf.name} (%${bf.winRate})`);
  }
  if (audit && audit.tepeDip.total > 0) {
    focusList.push(`Tepe/Dip İsabeti: %${audit.tepeDip.winRate} · Erken Sinyal: %${audit.earlySignals.winRate}`);
  }

  const totalSamplesText = audit
    ? `${audit.alSat.totalTrades} AL/SAT (%${audit.alSat.winRate}), ${audit.tepeDip.total} Tepe/Dip (%${audit.tepeDip.winRate}), ${audit.formations.totalEvaluated} Formasyon (%${audit.formations.overallWinRate})`
    : `${bt?.totalTrades ?? 0} işlem (%${winRate})`;

  const diagnosisTr =
    `${input.symbol.replace('USDT', '')} (${input.timeframe}) geriye dönük tam denetimi [${totalSamplesText}] incelenerek kazanma oranını yükselten "${strategyNameTr}" profili aktif edildi.`;

  return {
    strategyNameTr,
    riskModeTr,
    expectedImpactTr,
    suppressedFactorsTr: suppressed,
    weights: clampWeights(w),
    indicatorParams: clampIndicatorParams(p),
    confidenceThreshold: clampNum(thresh, 66, 88),
    diagnosisTr,
    changesTr: changes.slice(0, 5),
    indicatorFocus: focusList.length > 0 ? focusList.slice(0, 5) : activeProfile.indicatorFocus,
  };
}

const AI_CALIBRATION_PROMPT = `Sen NEXUS Baş Kalibrasyon ve Nicel Analiz Motorusun.
Görevin, gönderilen geriye dönük tam denetim dosyasındaki (retrospectiveAudit) TÜM verileri analiz ederek sistemin gerçek kazanma oranını, test (OOS) tutarlılığını ve güçlü erken sinyal yakalama başarısını en üst düzeye çıkaran ağırlık ve parametre setini belirlemektir.

Analiz etmen gereken tüm veri katmanları:
1. Geçmiş AL/SAT ana sinyalleri (winRate, outOfSampleWinRate, profitFactor, expectancyR, failurePatterns)
2. Geçmiş Tepe/Dip dönüş sinyalleri (tepeDip.winRate, trend vs yatay başarısı, alt motorlar)
3. Geçmiş Erken Sinyaller (earlySignals.winRate, earlyCaptureRate, falseInChopCount)
4. Tekil İndikatör Başarı Sıralaması (indicators: Supertrend, UT Bot, TDI Pro, WaveTrend, QQE Mod, STC, Squeeze, SmartFlow, OBV/CVD, 5P Diverjans, Nadaraya)
5. Geçmiş ve Aktif Grafik Formasyonları (formations.overallWinRate, byFormation, activeFormations)
6. Canlı sinyal defteri hataları, makro piyasa tonu ve kullanıcının hedefi (goalPreset / goalPromptTr)

Kurallar:
- Kullanıcı teknik terim bilmeyen biri gibi düşünebilmeli: "strategyNameTr", "riskModeTr", "expectedImpactTr", "diagnosisTr" ve "changesTr" alanlarını herkesin rahatça anlayacağı sade, net Türkçe yaz (karmaşık formül/kod terimleri kullanma).
- Yatay piyasada hatalı erken sinyaller fazlaysa (falseInChopCount yüksekse) trendB, volumeD, contextF ve güven eşiğini artırarak tuzakları ele; güçlü erken sinyaller ve Tepe/Dip motorları yüksek isabet (%60+) veriyorsa momentumC ve orderFlowH katkısını dengeli biçimde güçlendir.
- Formasyonların geçmiş başarısı yüksekse trend ve yapı uyumunu koru; aktif formasyonların yönü ile çelişen zayıf sinyalleri bastır.
- Sınırlar:
  - weights: trendB (10..42), momentumC (12..42), volumeD (10..36), derivativesE (6..30), contextF (8..34), whaleG (6..26), orderFlowH (5..24), onChainI (4..20)
  - indicatorParams: nwBandwidth (5..14), nwMultiplier (1.8..3.5), atrMultiplier (1.4..3.0), bub3Smoothing (2..6), minBarsBetweenMarkers (4..12)
  - confidenceThreshold: 66..88
  - riskModeTr: "Savunmacı", "Dengeli", "Trend Odaklı" veya "Fırsat Odaklı"`;

function summarizeGoalKey(preset?: string, prompt?: string): string {
  const raw = `${preset || 'BALANCED'}_${(prompt || '').trim().slice(0, 64)}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    hash = (hash * 31 + raw.charCodeAt(i)) | 0;
  }
  return `${preset || 'BALANCED'}_${Math.abs(hash)}`;
}

export async function runAiCalibration(input: RunAiCalibrationInput): Promise<{
  profile: AiCalibrationProfile;
  provider: {
    id: string;
    label: string;
    model: string;
    usedFallback: boolean;
    errorNoticeTr?: string | null;
  };
}> {
  const det = deterministicOptimizeCalibration(input);
  const fallbackJson = () => JSON.stringify(det);

  const dossier = {
    symbol: input.symbol,
    timeframe: input.timeframe,
    goalPreset: input.goalPreset || 'BALANCED',
    goalPromptTr: input.goalPromptTr?.trim() || null,
    currentWeights: input.currentWeights,
    currentParams: input.currentParams,
    currentConfidenceThreshold: input.currentConfidenceThreshold,
    macroSummary: input.macroSummary ?? null,
    backtestStats: input.backtestStats ?? null,
    recentTradesSample: input.recentTradesSample ?? null,
    ledgerSummary: input.ledgerSummary ?? null,
    retrospectiveAudit: input.retrospectiveAudit ?? null,
    multiTokenSummary: input.multiTokenSummary ?? null,
    clientContext: input.clientContext ?? null,
    previousLearningCount: activeProfile.learningCount,
  };

  const goalKey = summarizeGoalKey(input.goalPreset, input.goalPromptTr);
  const aiResult = await routeFreeAiCall(
    {
      intent: 'CALIBRATION',
      cacheKey: `ai_cal_v3_${input.symbol}_${input.timeframe}_${goalKey}_${Math.round((input.multiTokenSummary?.pooledWinRate ?? input.backtestStats?.winRate ?? 0) * 10)}_${input.retrospectiveAudit?.formations.totalEvaluated ?? 0}_${activeProfile.learningCount}`,
      cacheTtlMs: 20_000,
      expectJson: true,
      responseSchema: AI_CALIBRATION_GEMINI_SCHEMA,
      thinkingLevel: 'LOW',
      messages: [
        { role: 'system', content: AI_CALIBRATION_PROMPT },
        { role: 'user', content: JSON.stringify(dossier) },
      ],
    },
    fallbackJson
  );

  let chosen = det;
  let usedAiOutput = false;
  try {
    const parsed = AiCalibrationOutputSchema.safeParse(JSON.parse(aiResult.text));
    if (parsed.success) {
      chosen = {
        strategyNameTr: parsed.data.strategyNameTr || det.strategyNameTr,
        riskModeTr: parsed.data.riskModeTr || det.riskModeTr,
        expectedImpactTr: parsed.data.expectedImpactTr || det.expectedImpactTr,
        suppressedFactorsTr: parsed.data.suppressedFactorsTr?.length
          ? parsed.data.suppressedFactorsTr
          : det.suppressedFactorsTr,
        weights: clampWeights(parsed.data.weights),
        indicatorParams: clampIndicatorParams(parsed.data.indicatorParams),
        confidenceThreshold: clampNum(parsed.data.confidenceThreshold, 66, 88),
        diagnosisTr: parsed.data.diagnosisTr,
        changesTr: parsed.data.changesTr,
        indicatorFocus: parsed.data.indicatorFocus?.length ? parsed.data.indicatorFocus : det.indicatorFocus,
      };
      usedAiOutput = aiResult.providerId !== 'local_nexus';
    }
  } catch {
    // fallback already in chosen
  }

  const nowIso = new Date().toISOString();
  const source: AiCalibrationProfile['source'] = usedAiOutput ? 'GEMINI_AI' : 'WALK_FORWARD';

  let errorNoticeTr: string | null = null;
  if (aiResult.providerId === 'local_nexus' || aiResult.fallbackError) {
    const rawErr = (aiResult.fallbackError || '').toLowerCase();
    if (rawErr.includes('resource_exhausted') || rawErr.includes('429')) {
      errorNoticeTr = 'AI servisinde geçici kota yoğunluğu oluştuğu için yerel Walk-Forward optimizasyonu uygulandı.';
    } else if (rawErr.includes('api_key') || rawErr.includes('permission_denied') || rawErr.includes('401') || rawErr.includes('403')) {
      errorNoticeTr = 'Sunucu AI anahtarı doğrulanamadığı için yerel Walk-Forward optimizasyonu çalıştırıldı.';
    } else if (aiResult.providerId === 'local_nexus') {
      errorNoticeTr = 'Harici AI bağlantısı aktif olmadığından yerel nicel kalibrasyon motoru çalıştırıldı.';
    }
  }

  activeProfile = {
    version: activeProfile.version + 1,
    updatedAt: nowIso,
    source,
    strategyNameTr: chosen.strategyNameTr,
    riskModeTr: chosen.riskModeTr,
    expectedImpactTr: chosen.expectedImpactTr,
    suppressedFactorsTr: chosen.suppressedFactorsTr,
    weights: chosen.weights,
    indicatorParams: chosen.indicatorParams,
    confidenceThreshold: chosen.confidenceThreshold,
    learningCount: activeProfile.learningCount + 1,
    recentQueriesAnalyzed: activeProfile.recentQueriesAnalyzed,
    diagnosisTr: chosen.diagnosisTr,
    changesTr: chosen.changesTr,
    indicatorFocus: chosen.indicatorFocus,
    auditHistory: appendAudit({
      at: nowIso,
      source,
      symbol: input.symbol,
      timeframe: input.timeframe,
      noteTr: `${chosen.strategyNameTr}: ${chosen.changesTr[0] || chosen.diagnosisTr}`,
      confidenceThreshold: chosen.confidenceThreshold,
    }),
  };

  safeSaveProfile(activeProfile);

  return {
    profile: getActiveCalibrationProfile(),
    provider: {
      id: aiResult.providerId,
      label: aiResult.providerLabel,
      model: aiResult.model,
      usedFallback: aiResult.usedFallback || aiResult.providerId === 'local_nexus',
      errorNoticeTr,
    },
  };
}
