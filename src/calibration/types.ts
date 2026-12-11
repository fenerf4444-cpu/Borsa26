import {
  Candle,
  IndicatorParams,
  LayerWeights,
  MarketRegime,
  Timeframe,
} from '../types/nexus';

export type CalibrationPhase =
  | 'ARAŞTIRMA'
  | 'ADAY'
  | 'DOĞRULANDI'
  | 'ŞAMPİYON'
  | 'BOZULDU';

export type MarketCharacterCode = 'TREND' | 'ORTALAMAYA_DÖNÜŞ' | 'RASTGELE';

export type DataBacktestClass = 'A_TAM_GEÇMİŞ' | 'B_KISMİ_GEÇMİŞ' | 'C_YALNIZCA_CANLI';

export type SessionBucket =
  | 'ASYA'
  | 'LONDRA_AÇILIŞ'
  | 'NY_AÇILIŞ'
  | 'NY_ÖĞLEDEN_SONRA'
  | 'GECE'
  | 'HAFTA_SONU';

export interface TradeRecord {
  id: string;
  token: string;
  tf: Timeframe;
  side: 'AL' | 'SAT';
  family: string;
  signalBarCloseTs: number;
  entryTs: number;
  entry: number;
  stop: number;
  tp: number;
  horizonBars: number;
  stopDistATR: number;
  costR: number;
  outcome: 'TP' | 'SL' | 'TIME' | 'OPEN';
  exitTs?: number;
  barsHeld?: number;
  rNet?: number;
  mfeR?: number;
  maeR?: number;
  rOutlier?: boolean;
  pRaw: number;
  pCal: number;
  regime: MarketRegime;
  session: SessionBucket;
  modelVersion: string;
  paramHash: string;
  dataHash: string;
  seed: number;
  uniquenessWeight?: number;
}

export interface TrialRecord {
  id: string;
  ts: number;
  family: string;
  token: string;
  tf: Timeframe;
  params: Record<string, unknown>;
  paramHash: string;
  dataHash: string;
  seed: number;
  nTrades: number;
  nEff: number;
  expectancyR: number;
  sharpe: number;
  profitFactor: number | null;
  winRatePct: number;
}

export interface SnapshotRecord {
  ts: number;
  token: string;
  kind: 'orderbook' | 'oi' | 'liq' | 'onchain' | 'volumeRank';
  payload: Record<string, unknown>;
}

export interface CostModelConfig {
  takerFeeBpsPerSide: number;
  baseSlippageBps: number;
  atrSlippageCoeff: number;
  funding8hBps: number;
}

export interface VarianceRatioStat {
  q: number;
  vr: number;
  zStat: number;
  pValue: number;
}

export interface MarketCharacterResult {
  token: string;
  tf: Timeframe;
  character: MarketCharacterCode;
  hurstDfa: number;
  erMedian: number;
  autocorrLag1: number;
  varianceRatios: VarianceRatioStat[];
  confidenceNote: string;
}

export interface TimeframeFeasibility {
  token: string;
  tf: Timeframe;
  feasible: boolean;
  rejectionReason: string | null;
  barsCount: number;
  gapCount: number;
  gapPct: number;
  spanDays: number;
  availableYears: number;
  requiredYearsForTarget: number;
  estimatedAnnualSignals: number;
  medianStopPct: number;
  costR: number;
  startTs: number | null;
  endTs: number | null;
}

export interface StrategyTfCellStats {
  token: string;
  tf: Timeframe;
  family: string;
  n: number;
  nEff: number;
  wins: number;
  winRatePct: number;
  wilsonLowPct: number;
  wilsonHighPct: number;
  expectancyR: number;
  shrunkExpectancyR: number;
  ciLowR: number;
  ciHighR: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  pValue: number;
  fdrQValue: number;
  significantFdr: boolean;
  plateauStable: boolean;
  status: 'SEÇİLDİ' | 'ELENDİ' | 'DOĞRULANAMAZ';
  reason: string;
}

export interface TimeframeProfile {
  token: string;
  signalTf: Timeframe | null;
  htfBiasTf: Timeframe | null;
  htfLiftR: number | null;
  htfFilterActive: boolean;
  triggerTf: Timeframe | null;
  horizonBars: number;
  stopAtrMult: number;
  avoidSessions: SessionBucket[];
  regimeExpectancy: Record<MarketRegime, { n: number; shrunkR: number }>;
  evidence: {
    n: number;
    nEff: number;
    expectancyR: number;
    ciLowR: number;
    ciHighR: number;
    dsr: number;
    pbo: number;
  };
  verified: boolean;
  summaryText: string;
  validUntilTs: number;
}

export interface CalibrationReliabilityBinV2 {
  binIndex: number;
  low: number;
  high: number;
  count: number;
  meanPredicted: number;
  empiricalRate: number;
}

export interface MurphyDecomposition {
  brier: number;
  baselineBrier: number;
  bss: number;
  reliability: number;
  resolution: number;
  uncertainty: number;
  ece: number;
  slope: number;
  intercept: number;
  calibratedButUninformative: boolean;
}

export interface RiskCoveragePoint {
  thresholdPct: number;
  coveragePct: number;
  signals: number;
  wins: number;
  winRatePct: number;
  wilsonLowPct: number;
  wilsonHighPct: number;
  expectancyR: number;
}

export interface ConditionalLiftRow {
  featureName: string;
  family: string;
  dataClass: DataBacktestClass;
  nTriggered: number;
  nBaseline: number;
  winRatePct: number;
  shrunkWinRatePct: number;
  liftR: number;
  ciLowR: number;
  ciHighR: number;
  pValue: number;
  fdrQValue: number;
  significant: boolean;
  insufficientSample: boolean;
}

export interface VetoValidationRow {
  code: string;
  label: string;
  nVetoed: number;
  nPassed: number;
  vetoedExpectancyR: number;
  passedExpectancyR: number;
  effective: boolean;
  mode: 'SERT_VETO' | 'YUMUŞAK_ÖZELLİK';
}

export interface LearnedWeightRow {
  key: keyof LayerWeights;
  label: string;
  dataClass: DataBacktestClass;
  priorWeight: number;
  learnedWeight: number;
  ciLow: number;
  ciHigh: number;
  learned: boolean;
  sampleCount: number;
  note: string;
}

export interface DriftStatusReport {
  psi: number;
  rollingBrier: number | null;
  rollingEce: number | null;
  rolling30ExpectancyLowerR: number | null;
  cusumStat: number;
  killSwitchTriggered: boolean;
  phase: CalibrationPhase;
  reason: string;
  checkedAt: number;
}

export interface VerificationGateItem {
  key: string;
  label: string;
  actualText: string;
  thresholdText: string;
  passed: boolean;
}

export interface VerificationGateSummary {
  phase: CalibrationPhase;
  allPassed: boolean;
  shadowMode: boolean;
  gates: VerificationGateItem[];
}

export type ComboId = 'K1' | 'K2' | 'K3' | 'K4' | 'K5';
export type ComboState = 'NOTR' | 'HAZIR' | 'TETIK' | 'AKTIF' | 'CIKIS' | 'GECERSIZ';

export interface ComboReasonItem {
  component: string;
  family: string;
  value: number;
  contributes: number;
}

/** Backtestability class of a feature: A = full history, B = partial history, C = live only. */
export type FeatureClass = 'A' | 'B' | 'C';

export interface IndicatorAuditRow {
  id: string;
  name: string;
  file: string;
  family: string;
  featureClass: FeatureClass;
  repaintStatus: 'TEMİZ' | 'REPAINT_TESPİT' | 'CANLI_SINIRLI';
  maxBatchVsBarDiff: number;
  noteTr: string;
}

/** K0 — regime & risk gate output (a regulator, never a direction). */
export interface ComboRiskGate {
  allowed: boolean;
  sizeMult: number;
  reasons: string[];
}

export interface ComboOutput {
  combo: ComboId;
  token: string;
  tf: Timeframe;
  barCloseTs: number;
  score: number; // [-1, +1]
  /** K3 only: measured probability that the next bars expand (causal empirical frequency). */
  expansionProb?: number;
  state: ComboState;
  side?: 'AL' | 'SAT';
  stopRef?: number;
  tpRef?: number;
  invalidationRef?: number;
  reasons: ComboReasonItem[];
  regime: MarketRegime;
  /** Rolling causal market character (variance ratio + lag-1 autocorrelation). */
  character?: MarketCharacterCode;
  riskGate?: ComboRiskGate;
  dataQuality: {
    stale: boolean;
    latencyMs: number;
    missing: string[];
  };
}

export interface ComboMatrixCell {
  combo: ComboId;
  tf: Timeframe;
  n: number;
  nEff: number;
  isolatedExpectancyR: number;
  shrunkExpectancyR: number;
  ciLowR: number;
  ciHighR: number;
  wilsonLowPct: number;
  wilsonHighPct: number;
  winRatePct: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  marginalDeltaBss: number;
  marginalDeltaExpectancyR: number;
  conditionalLiftR: number;
  pValue: number;
  fdrQValue: number;
  weightAssigned: number;
  status: 'KATKI_VAR' | 'KATKISIZ' | 'DOĞRULANAMAZ';
  requiredYearsNote: string;
}

export interface OrthogonalityPair {
  a: ComboId;
  b: ComboId;
  spearmanRho: number;
  warning: boolean;
  severe: boolean;
}

export interface PlaybookTestResult {
  id: 'P1' | 'P2' | 'P3';
  name: string;
  expectedRegime: string;
  n: number;
  nEff: number;
  winRatePct: number;
  wilsonLowPct: number;
  expectancyR: number;
  ciLowR: number;
  profitFactor: number | null;
  fdrQValue: number;
  promoted: boolean;
  statusText: string;
}

export interface ComboLabReport {
  generatedAt: number;
  seed: number;
  dataHash: string;
  paramHash: string;
  matrix: ComboMatrixCell[];
  orthogonality: OrthogonalityPair[];
  avgAbsSpearman: number;
  playbooks: PlaybookTestResult[];
  honestSummary: string;
  /** Unified K1–K5 decision, labeled OOS per TF (evidence-prior weights, never in-sample weights). */
  fusedByTf?: FusedSignalTestResult[];
  /** Coordinate grid search; values adopted only after an untouched OOS gate. */
  tuning?: import('../combos/paramTuner').ComboTuningReport;
}

export interface FusedSignalTestResult {
  tf: Timeframe;
  n: number;
  nEff: number;
  winRatePct: number;
  wilsonLowPct: number;
  expectancyR: number;
  ciLowR: number;
  ciHighR: number;
  profitFactor: number | null;
  statusText: string;
}

export interface DataCoverageCell {
  token: string;
  tf: Timeframe;
  bars: number;
  startTs: number | null;
  endTs: number | null;
  gapPct: number;
  latencyMs: number;
  hasRealTakerFlow: boolean;
  hasFundingHistory: boolean;
  dataHash: string;
}

export interface ResearchCalibrationReport {
  id: string;
  createdAt: number;
  seed: number;
  dataHash: string;
  paramHash: string;
  codeVersion: string;
  phase: CalibrationPhase;
  shadowMode: boolean;
  survivalBiasWarning: boolean;
  trialsCount: number;
  bestMinusMedianTrialR: number;
  dsr: number;
  pbo: number;
  tokensEvaluated: string[];
  timeframesEvaluated: Timeframe[];
  coverageGrid: DataCoverageCell[];
  feasibilities: TimeframeFeasibility[];
  characters: MarketCharacterResult[];
  timeframeProfiles: TimeframeProfile[];
  cells: StrategyTfCellStats[];
  oosTrades: TradeRecord[];
  equityCurveR: Array<{ index: number; ts: number; cumR: number; drawdownR: number }>;
  totalNetR: number;
  maxDrawdownR: number;
  longestLossStreak: number;
  sharpeRatio: number | null;
  murphy: MurphyDecomposition;
  reliabilityBins: CalibrationReliabilityBinV2[];
  riskCoverage: RiskCoveragePoint[];
  recommendedAPlusThresholdPct: number | null;
  honestMaxVerifiedStatement: string;
  conditionalLifts: ConditionalLiftRow[];
  vetoValidation: VetoValidationRow[];
  learnedWeights: LearnedWeightRow[];
  usingEqualWeightBaseline: boolean;
  gates: VerificationGateSummary;
  drift: DriftStatusReport;
  comboLab: ComboLabReport | null;
  candleDatasetRangeLabel: string;
}

export interface MultiTfHistoryMap {
  [token: string]: Partial<Record<Timeframe, Candle[]>>;
}

export interface ResearchRunConfig {
  seed: number;
  universeLimit: number;
  timeframes: Timeframe[];
  costModel: CostModelConfig;
  targetPrecisionPoints: number;
  baseWeights: LayerWeights;
  baseParams: IndicatorParams;
  disabledCombos?: Record<string, boolean>;
}
