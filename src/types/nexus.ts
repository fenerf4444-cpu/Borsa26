export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w';

export type MarketRegime = 'TREND' | 'RANGE' | 'CHOP' | 'EXPANSION';

export type SignalClass =
  | 'GÜÇLÜ AL'
  | 'AL'
  | 'ERKEN AL'
  | 'NÖTR'
  | 'ERKEN SAT'
  | 'SAT'
  | 'GÜÇLÜ SAT';

export type TrendDirection = 'AL' | 'SAT' | 'NÖTR';

export type AggressivenessProfile = 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE';

export type SubPanelType =
  | 'COMPOSITE_REVERSAL'
  | 'QQE_MOD'
  | 'STC'
  | 'NEXUS_POWER'
  | 'TDI_PRO'
  | 'EARLY_PULSE'
  | 'SMART_FLOW'
  | 'QUANTUM_TREND'
  | 'MARKET_REGIME'
  | 'BUB3'
  | 'RSI'
  | 'STOCHRSI'
  | 'MACD'
  | 'OBV_CVD'
  | 'WAVETREND'
  | 'SQUEEZE'
  | 'VOLUME'
  | 'NQ_REVERSAL_MATRIX'
  | 'NQ_FLOW_PULSE'
  | 'NQ_MOMENTUM_VECTOR'
  | 'NQ_DIVERGENCE_GRAPH'
  | 'NQ_PRESSURE_RADAR'
  | 'NQ_IMPULSE_COMPRESSION'
  | 'NQ_PROBABILITY_COMPASS';

export type NexusFeatureFlags = {
  adaptiveV3Enabled: boolean;
  dualEngineComparison: boolean;
  purgedWalkForward: boolean;
  useMacroLiquidityModel: boolean;
  requireCalibrationForProb: boolean;
  halfSizeEarlyCounterTrend: boolean;
  enforceStrictPit: boolean;
};

export type FeedHealthStatus = 'LIVE' | 'DEGRADED' | 'STALE' | 'OFFLINE';

export interface PitObservation<T> {
  value: T;
  observedAt: number; // ms UTC when event was measured
  availableAt: number; // ms UTC when safely known without lookahead
  source: string;
  qualityScore: number; // 0..1
  isProxy: boolean;
  isEstimated: boolean;
}

export interface FeedHealthEntry {
  key: 'binanceRest' | 'binanceWsKline' | 'binanceWsDepth' | 'derivatives' | 'onChain' | 'macroGlobal' | 'dxy';
  label: string;
  status: FeedHealthStatus;
  qualityScore: number; // 0..1
  lastUpdatedAt: number | null;
  ageSec: number | null;
  isProxy: boolean;
  detail: string;
}

export interface DataHealthReport {
  overallStatus: FeedHealthStatus;
  overallQuality: number; // 0..1
  feeds: Record<FeedHealthEntry['key'], FeedHealthEntry>;
  depthState: 'SYNCED' | 'GAP_RESYNCING' | 'STALE' | 'OFFLINE';
  hasMandatoryVenueData: boolean;
  updatedAt: number;
}

export type EvidenceFamilyName =
  | 'Trend'
  | 'Momentum'
  | 'Flow'
  | 'Regime'
  | 'Structure'
  | 'Derivatives'
  | 'Context';

export interface EvidenceFamilyVote {
  family: EvidenceFamilyName;
  score: number; // -1..+1 normalized causal vote
  confidence: number; // 0..1 family data quality & consistency
  weight: number;
  effectiveWeight: number;
  intraFamilyMaxCorr: number;
  vote: TrendDirection;
  memberCount: number;
  summary: string;
}

export interface VetoGateResult {
  gateNumber: number; // 1..11
  code: string;
  label: string;
  passed: boolean;
  vetoed: boolean;
  detail: string;
}

export interface CalibrationReliabilityBin {
  binIndex: number;
  low: number;
  high: number;
  meanPredicted: number;
  empiricalWinRate: number;
  count: number;
}

export interface ProbabilityCalibrationModel {
  version: string;
  trainedAt: number;
  seed: number;
  timeframe: Timeframe;
  sampleCount: number;
  baselineWinRate: number;
  brierScore: number;
  baselineBrier: number;
  brierSkillScore: number;
  beatsBaseline: boolean;
  plattA: number;
  plattB: number;
  bins: CalibrationReliabilityBin[];
  /**
   * How brierScore / brierSkillScore / beatsBaseline were measured. 'HOLDOUT' = on the last 30 %
   * of chronologically ordered samples, never seen by the fit. 'YETERSIZ' = too few samples to
   * measure skill, so the model is never trusted. Absent on models saved before this field existed
   * (those were scored in-sample and should be refitted).
   */
  skillEvaluation?: 'HOLDOUT' | 'YETERSIZ';
  holdoutSampleCount?: number;
}

export interface SignalAuditRecord {
  eventId: string;
  asOfUTC: string;
  strategyVersion: string;
  configHash: string;
  inputHash: string;
  sourceQuality: number;
  setupId: string;
  reasonCodes: string[];
  invalidation: string;
}

export interface AdaptiveV3Assessment {
  action: 'AL' | 'SAT' | 'BEKLE';
  finalClass: SignalClass;
  strengthScore: number; // 0..100 uncalibrated GÜÇ
  directionalBiasScore: number; // 0..100 (50 neutral)
  calibratedProbPct: number | null; // null unless Brier < baseline
  probCiLow: number | null;
  probCiHigh: number | null;
  probLabel: string; // e.g. "P≈%62 [%54–%70]" or "GÜÇ 74 (Kalibrasyonsuz)"
  nEff: number; // Effective independent family count
  intraFamilyMaxCorr: number;
  families: EvidenceFamilyVote[];
  vetoes: VetoGateResult[];
  vetoActive: boolean;
  vetoReasons: string[];
  costEstR: number;
  grossRR: number;
  netRR: number;
  evR: number | null;
  positionRiskPct: number;
  kellyFraction: number;
  macroRegime: MacroRegimeCode;
  isPreview: boolean;
  dataQuality: number;
  auditRecord: SignalAuditRecord;
}

export interface DualEngineComparison {
  legacyV1: {
    action: 'AL' | 'SAT' | 'BEKLE';
    finalClass: SignalClass;
    confidence: number;
    unifiedScore: number;
    riskReward: number;
  };
  adaptiveV3: AdaptiveV3Assessment;
  agreement: boolean;
  diffReasons: string[];
}

export interface Candle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume?: number;
  takerBuyBaseVolume?: number;
  hasRealTakerFlow?: boolean;
  isClosed: boolean;
}

export interface Ticker24h {
  symbol: string;
  lastPrice: number;
  priceChangePercent: number;
  quoteVolume: number;
  highPrice: number;
  lowPrice: number;
  source: string;
}

export interface OrderBookWall {
  price: number;
  qty: number;
  usdValue: number;
  strength: number;
  side: 'BID' | 'ASK';
}

export interface OrderBookHeatmapLevel {
  price: number;
  usdValue: number;
  intensity: number; // 0..1
  side: 'BID' | 'ASK';
}

export interface OrderBookDepthSnapshot {
  symbol: string;
  bidAskImbalance: number; // -1 to +1
  imbalanceScore: number; // -100 to +100 composite live score
  spreadBps: number; // bid-ask spread in basis points
  imbalanceDelta: number; // change vs rolling depth average
  densityChangePct: number; // % shift in total book liquidity density
  bidDensityChangePct: number;
  askDensityChangePct: number;
  bidWallPrice?: number;
  askWallPrice?: number;
  bidWallStrength?: number;
  askWallStrength?: number;
  bidWalls: OrderBookWall[];
  askWalls: OrderBookWall[];
  heatmapLevels: OrderBookHeatmapLevel[];
  totalBidUsd: number;
  totalAskUsd: number;
  updatedAt: number;
  sequenceId?: number;
  sequenceHealthy?: boolean;
}

export interface DerivativesData {
  symbol: string;
  fundingRate: number;
  fundingRate8hAvg: number;
  fundingZScore: number;
  oiWeightedFunding: number;
  markPrice: number;
  indexPrice: number;
  basisPct: number;
  basisMomentumPct: number;
  openInterest: number;
  openInterestDeltaPct: number;
  oiPriceRegime: string;
  longShortAccountRatio: number;
  topTraderPositionRatio: number;
  takerBuySellRatio: number;
  bidAskImbalance: number; // -1 to +1
  imbalanceScore?: number; // -100 to +100
  spreadBps?: number;
  imbalanceDelta?: number;
  densityChangePct?: number;
  bidWallPrice?: number;
  askWallPrice?: number;
  bidWallStrength?: number; // multiple vs average level size
  askWallStrength?: number;
  bidWalls?: OrderBookWall[];
  askWalls?: OrderBookWall[];
  heatmapLevels?: OrderBookHeatmapLevel[];
  depthUpdatedAt?: number;
  cascadeProbability: number; // 0-100 liquidation cascade risk
  insuranceFundUsdt?: number;
  liquidationBuyUsd?: number; // short liqs
  liquidationSellUsd?: number; // long liqs
  source: string;
  updatedAt: number;
}

export interface OnChainWhaleData {
  whaleIndex?: number; // 0-100 Deep Blue Alpha
  whaleBuyVol24h?: number;
  whaleSellVol24h?: number;
  activeWhales?: number;
  whaleNetflowBias?: 'BİRİKİM' | 'DAĞITIM' | 'NÖTR';
  whaleNetflowPct?: number; // -100 to +100
  mvrvZScore?: number; // BGeometrics BTC
  sopr?: number;
  nupl?: number;
  realizedPrice?: number;
  mempoolFastFee?: number;
  mempoolCount?: number;
  source: string;
  updatedAt: number;
  error?: string;
}

export type MacroAssetKey = 'BTCDOM' | 'BTC' | 'USDTD' | 'OTHERSD' | 'DXY';

export interface MacroAssetTechnicals {
  key: MacroAssetKey;
  title: string;
  subtitle: string;
  unit: string;
  source: string;
  lastValue: number;
  changePct24h: number;
  changePct7d: number;
  changePct14d?: number;
  changePct30d?: number;
  trend: 'YÜKSELİŞ' | 'DÜŞÜŞ' | 'YATAY';
  supertrendDir: 1 | -1;
  utBotDir: 1 | -1;
  emaAligned: 'BOĞA' | 'AYI' | 'NÖTR';
  rsi: number | null;
  bub3Value: number;
  bub3State: 'AŞIRI ALIM' | 'AŞIRI SATIM' | 'NÖTR';
  lastAlertType?: 'DİP' | 'TEPE' | null;
  lastAlertTime?: number | null;
  signalInterpretation: string;
}

export interface MacroMarketSeriesBundle {
  btcdom: { candles: Candle[]; source: string; isProxy?: boolean } | null;
  btc: { candles: Candle[]; source: string; isProxy?: boolean } | null;
  usdtd: { candles: Candle[]; source: string; isProxy?: boolean } | null;
  othersd: { candles: Candle[]; source: string; isProxy?: boolean } | null;
  dxy: { candles: Candle[]; source: string; isProxy?: boolean } | null;
  updatedAt: number;
}

export type MacroRegimeCode =
  | 'ALTCOIN_RALLY'
  | 'BTC_LED_BULL'
  | 'ROTATION_BUILDUP'
  | 'FLIGHT_TO_SAFETY'
  | 'RISK_OFF'
  | 'MIXED';

export interface MacroCorrelationSummary {
  btcVsUsdtD: number;
  btcDomVsUsdtD: number;
  othersVsBtcDom: number;
  btcVsDxy: number;
  sampleCounts?: {
    btcVsUsdtD: number;
    btcDomVsUsdtD: number;
    othersVsBtcDom: number;
    btcVsDxy: number;
  };
  isLogReturn?: boolean;
  leadLagNote: string;
  summaryText: string;
}

export type HorizonTimeframeKey = '4h' | '1d' | '1w' | '1M';

export type MarketHorizonDirection =
  | 'GÜÇLÜ YUKARI EĞİLİM'
  | 'YÜKSELİŞ'
  | 'YATAY / GEÇİŞ'
  | 'DÜŞÜŞ'
  | 'GÜÇLÜ AŞAĞI EĞİLİM';

export interface HorizonComparisonFactor {
  label: string;
  vote: 'AL' | 'SAT' | 'NÖTR';
  valueText: string;
}

export interface MarketHorizonVerdict {
  horizon: HorizonTimeframeKey;
  label: '4 SAATLİK (4H)' | 'GÜNLÜK (1D)' | 'HAFTALIK (1W)' | 'AYLIK (1M)';
  direction: MarketHorizonDirection;
  bias: 'AL' | 'SAT' | 'NÖTR';
  score: number; // 0..100 uncalibrated directional strength
  confidence: number; // 0..100 (legacy field preserved)
  directionScore: number; // explicit Yön Skoru 0..100
  isUncalibratedScore: boolean;
  stance: string;
  summary: string;
  keyLevels: {
    support: number | null;
    pivot: number | null;
    resistance: number | null;
  };
  pivotMeta?: {
    pivot1d: number | null;
    pivot50Bar: number | null;
    distanceAtr: number | null;
    isStale: boolean;
  };
  closedBarOnly?: boolean;
  barCloseUtc?: string | null;
  provisionalNote?: string | null;
  structureLabel?: string | null;
  livePriceVsBarNote?: string | null;
  weeklyBarPct?: number | null;
  autoFibLegText?: string | null;
  formationTag?: string | null;
  indicatorConsensusTag?: string | null;
  rsi: number | null;
  trendTag: string;
  consensusLabel?: string;
  factors?: HorizonComparisonFactor[];
}

export interface MarketHorizonDiagnosis {
  fourHour?: MarketHorizonVerdict;
  daily: MarketHorizonVerdict;
  weekly: MarketHorizonVerdict;
  monthly: MarketHorizonVerdict;
  alignmentTitle: string;
  actionDirective: string;
  capitulationWarning?: string | null;
  dataSourcesCount?: number;
  updatedAt: number;
}

export type RotationStateCode =
  | 'UNKNOWN'
  | 'RISK_OFF'
  | 'DEFENSIVE_ROTATION'
  | 'CONFIRMED_ALTSEASON'
  | 'EARLY_ALT_ROTATION'
  | 'ETH_ROTATION'
  | 'BTC_LEAD'
  | 'TRANSITION';

export interface RotationStateMachine {
  state: RotationStateCode;
  previousState: RotationStateCode;
  daysInState: number;
  entryConfirmDaysRequired: number;
  exitConfirmDaysRequired: number;
  coverage: number; // 0..1
  stableDomLogDelta: number | null; // Δln(StableDom)
  btcDomDelta: number | null;
  ethBtcDelta: number | null;
  othersDelta: number | null;
  reason: string;
}

export interface MacroIntelligence {
  regimeCode: MacroRegimeCode;
  regimeTitle: string;
  marketTone: 'RİSK-ON' | 'ALTCOİN ROTASYONU' | 'BTC LİDERLİĞİ' | 'RİSK-OFF' | 'NÖTR';
  macroScore: number; // 0..100 (50 neutral, >55 risk-on / bullish, <45 risk-off / bearish)
  altBuyBoost: number; // applied to altcoin AL signals (-18..+16)
  altSellBoost: number; // applied to altcoin SAT signals (-14..+16)
  btcBuyBoost: number; // applied to BTC AL signals (-14..+14)
  btcSellBoost: number; // applied to BTC SAT signals (-14..+14)
  commentaryHeadline: string;
  commentarySummary: string;
  commentaryBullets: string[];
  btcEffectNote: string;
  altcoinEffectNote: string;
  assets: Partial<Record<MacroAssetKey, MacroAssetTechnicals>>;
  correlations?: MacroCorrelationSummary;
  liquidityPulse?: {
    score: number; // -100..+100
    label: 'GÜÇLÜ GİRİŞ' | 'ILIMLI GİRİŞ' | 'NÖTR' | 'ÇIKIŞ BASKISI' | 'NAKDE KAÇIŞ';
    detail: string;
  };
  rotationPhase?: {
    label: string;
    altcoinExposure: 'YÜKSEK' | 'SEÇİCİ' | 'DÜŞÜK' | 'DEFANSİF';
    actionBias: string;
  };
  rotationState?: RotationStateMachine;
  macroLiquidityScore?: number;
  isUncalibratedScore?: boolean;
  horizonDiagnosis?: MarketHorizonDiagnosis;
  marketCompass?: {
    overallBias: 'AL' | 'SAT' | 'BEKLE';
    headline: string;
    summary: string;
    regimeTag: string;
    buyConfidence: number; // 0..100
    buyConfidenceVerdict: string;
    alSignalStrength: number; // 0..100
    satSignalStrength: number; // 0..100
    clarityScore: number; // 0..100
    dataSourcesCount: number;
  };
  updatedAt: number;
}

export interface MacroData {
  fearGreedValue: number | null;
  fearGreedLabel: string;
  fearGreed7dTrend: number | null;
  fearGreed30dTrend: number | null;
  btcDominance: number | null;
  btcDomSource: string;
  btcDomEstimated: boolean;
  usdtDominance: number | null;
  totalMarketCapUsd: number | null;
  total2MarketCapUsd: number | null;
  total3MarketCapUsd: number | null;
  ethBtcRatio: number | null;
  altcoinSeasonIndex: number | null;
  defiTvlUsd: number | null;
  stablecoinMcapUsd: number | null;
  totalFuturesOiUsd: number | null;
  btcTicker: Ticker24h | null;
  ethTicker: Ticker24h | null;
  btcFunding: number | null;
  btcLongShort: number | null;
  btcOpenInterestDeltaPct?: number | null;
  btcTakerRatio?: number | null;
  intelligence?: MacroIntelligence;
  updatedAt: number;
  errors: string[];
}

export interface CandlePatternHit {
  name: string;
  direction: TrendDirection;
  strength: number; // 0-100
  timeframe: string;
  barIndex: number;
  contextNote: string;
}

export interface IndicatorVote {
  name: string;
  group: 'Trend' | 'Momentum' | 'Hacim' | 'Volatilite' | 'Yapı' | 'Türev' | 'Formasyon' | 'On-Chain' | 'Makro';
  valueText: string;
  vote: TrendDirection;
  strengthPct?: number;
  weight: number;
}

export interface GateStatus {
  name: string;
  passed: boolean;
  veto: boolean;
  detail: string;
}

export interface TradePlan {
  direction: 'LONG' | 'SHORT' | 'BEKLE';
  entry: number;
  retestZoneLow: number;
  retestZoneHigh: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskReward: number;
  estimatedDuration: string;
  invalidation: string;
  positionSizeUsdt: number;
  positionQty: number;
  riskAmountUsdt: number;
}

export interface Bub3Point {
  time: number;
  bub3: number; // -100 to +100
  stochK: number; // -100 to +100
  macdHist: number;
  signal: 'DİP' | 'TEPE' | null;
  strength: number; // 0-100
  confirmLagBars: number;
}

export interface Bub3Summary {
  series: Bub3Point[];
  currentValue: number;
  stateLabel: 'AŞIRI ALIM' | 'AŞIRI SATIM' | 'NÖTR';
  lastAlert: {
    type: 'DİP' | 'TEPE';
    time: number;
    strength: number;
    price: number;
  } | null;
}

export type TdiDivergenceType = 'BULL' | 'H-BULL' | 'BEAR' | 'H-BEAR';

export interface TdiProPoint {
  time: number;
  rsi: number;
  rsiPl: number;
  tsl: number;
  mbl: number;
  vbHigh: number;
  vbLow: number;
  vbWidth?: number;
  divergence: TdiDivergenceType | null;
  divergenceStrength: number;
  signal: 'DİP' | 'TEPE' | null;
  signalStrength: number;
}

export interface TdiProSummary {
  series: TdiProPoint[];
  currentPl: number;
  currentTsl: number;
  currentMbl: number;
  currentVbHigh: number;
  currentVbLow: number;
  currentVbWidth?: number;
  vbVolatilityQuality?: 'DÜŞÜK' | 'NORMAL' | 'YÜKSEK';
  stateLabel: 'GÜÇLÜ BOĞA' | 'POZİTİF' | 'AŞIRI ALIM' | 'AŞIRI SATIM' | 'NEGATİF' | 'NÖTR';
  recentDivergence: {
    type: TdiDivergenceType;
    time: number;
    barsAgo: number;
    strength: number;
    price: number;
  } | null;
  lastSignal: {
    type: 'DİP' | 'TEPE';
    time: number;
    barsAgo: number;
    strength: number;
    price: number;
  } | null;
}

export type EarlyPulsePhase =
  | 'YÜKSELİŞ ÖNCÜSÜ'
  | 'DÜŞÜŞ ÖNCÜSÜ'
  | 'DİP BİRİKİM'
  | 'TEPE DAĞITIM'
  | 'DENGE';

export interface EarlyPulsePoint {
  time: number;
  composite: number;
  signalLine: number;
  leadImpulse: number;
  signal: 'DİP' | 'TEPE' | 'ÖN AL' | 'ÖN SAT' | null;
  strength: number;
}

export interface EarlyPulseSummary {
  series: EarlyPulsePoint[];
  currentValue: number;
  currentSignalLine: number;
  leadImpulse: number;
  phase: EarlyPulsePhase;
  forecastText: string;
  lastSignal: {
    type: 'DİP' | 'TEPE' | 'ÖN AL' | 'ÖN SAT';
    time: number;
    barsAgo: number;
    strength: number;
    price: number;
  } | null;
}

export interface ChartSignalMarker {
  time: number;
  barIndex: number;
  position: 'belowBar' | 'aboveBar';
  direction: 'AL' | 'SAT';
  label: string; // e.g. "AL 90", "ERKEN AL 75"
  score: number;
  confidence: number;
  isEarly: boolean;
  isCandidate: boolean; // unclosed live bar
  isCounterTrend: boolean;
  reasons: string[];
  plan: TradePlan;
}

export interface EarlyRadarChecklistItem {
  label: string;
  met: boolean;
}

export interface SmcZone {
  type: 'BULL_OB' | 'BEAR_OB' | 'BULL_FVG' | 'BEAR_FVG' | 'BREAKER';
  top: number;
  bottom: number;
  barIndex: number;
}

export interface SimpleDecisionVerdict {
  action: 'AL' | 'SAT' | 'BEKLE';
  badgeText: string;
  headline: string;
  summary: string;
  confidenceLabel: string;
  pillars: {
    trend: string;
    whale: string;
    orderBook: string;
  };
  safetyNote: string;
}

export interface CoreTrendSignal {
  direction: TrendDirection;
  strength: number;
  text: string; // e.g. 'AL %92' | 'SAT %88'
}

export type EvidenceDimension =
  | 'Trend'
  | 'HTF'
  | 'Momentum'
  | 'Hacim'
  | 'Yapı'
  | 'Türev/Emir'
  | 'Makro/Balina';

export interface EvidenceItem {
  id: string;
  dimension: EvidenceDimension;
  title: string;
  detail: string;
  direction: TrendDirection;
  stance: 'TEYİT' | 'ÇELİŞKİ' | 'NÖTR';
  impactWeight: number; // 1..10
  reliabilityPct: number; // 0..100
  actionCue: string;
}

export interface DirectionalEvidenceSummary {
  dominantDirection: 'YUKARI (AL)' | 'AŞAĞI (SAT)' | 'KARARSIZ (BEKLE)';
  actionBias: 'AL' | 'SAT' | 'BEKLE';
  netDirectionalEdge: number; // -100..+100
  confirmingScore: number; // 0..100
  conflictingScore: number; // 0..100
  evidenceQualityScore: number; // 0..100
  confirmingItems: EvidenceItem[];
  conflictingItems: EvidenceItem[];
  neutralItems: EvidenceItem[];
  guidanceHeadline: string;
  guidanceAction: string;
  conflictResolutionTrigger: string;
}

export interface SignalAssessment {
  symbol: string;
  timeframe: Timeframe;
  timestamp: number;
  price: number;
  regime: MarketRegime;
  regimeModeNote: string;
  trendLabel: SignalClass;
  trendScore: number; // 0-100 (50 neutral)
  supertrendSignal?: CoreTrendSignal;
  utBotSignal?: CoreTrendSignal;
  radarLabel: 'ERKEN AL' | 'ERKEN SAT' | 'YOK';
  radarStatusText: string;
  radarChecklist: EarlyRadarChecklistItem[];
  finalClass: SignalClass;
  unifiedScore: number; // 0 (Strong Sell) .. 50 (Neutral) .. 100 (Strong Buy)
  confidence: number; // 0-100
  isCounterTrend: boolean;
  riskNote: string;
  htfAlignmentLabel: string;
  htfAligned: boolean;
  reasons: string[];
  gates: GateStatus[];
  votes: IndicatorVote[];
  voteSummary: { buy: number; sell: number; neutral: number };
  tradePlan: TradePlan;
  markers: ChartSignalMarker[];
  bub3: Bub3Summary;
  tdiPro?: TdiProSummary;
  earlyPulse?: EarlyPulseSummary;
  smcZones: SmcZone[];
  layerG?: {
    status: 'GÜÇLENDİRİCİ' | 'VETO' | 'NÖTR';
    multiplier: number; // e.g., 0.25 (veto) .. 1.0 (neutral) .. 1.35 (booster)
    anomalyType: 'EXCHANGE_INFLOW' | 'EXCHANGE_OUTFLOW' | 'WHALE_EUPHORIA' | 'SMART_ACCUMULATION' | 'NORMAL';
    scoreDelta: number;
    confidenceDelta: number;
    whaleIndex?: number;
    netflowBias?: 'BİRİKİM' | 'DAĞITIM' | 'NÖTR';
    netflowPct?: number;
    detail: string;
  };
  orderBookWallNote?: string;
  imbalanceScore?: number;
  macroImpact?: {
    regimeCode: MacroRegimeCode;
    regimeTitle: string;
    marketTone: MacroIntelligence['marketTone'];
    macroScore: number;
    multiplier?: number;
    status?: 'GÜÇLENDİRİCİ' | 'VETO' | 'NÖTR';
    scoreDelta: number;
    confidenceDelta: number;
    note: string;
  };
  simpleVerdict: SimpleDecisionVerdict;
  keyMetrics: {
    rsi: number;
    connorsRsi: number;
    inverseFisherRsi: number;
    stochK: number;
    macdHistDir: 'UP' | 'DOWN' | 'FLAT';
    adx: number;
    atr: number;
    dynamicAtr?: number;
    atrPct: number;
    atrPercentile: number;
    parkinsonVolPct: number;
    connorsParkinsonScore?: number;
    choppiness: number;
    er: number;
    obvSlope: 'UP' | 'DOWN' | 'FLAT';
    cvdDelta: number;
    rvol: number;
    absorptionSignal: 'BULL_ABSORB' | 'BEAR_ABSORB' | 'YOK';
    rsVsBtc: number | null; // relative strength RSI vs BTC
    volumeSpikeRatio: number;
    volumeSpikeTime: number | null;
    lorentzianScore: number; // -1 to +1
    pattern1D: CandlePatternHit | null;
    pattern4H: CandlePatternHit | null;
    patternCurrent: CandlePatternHit | null;
    poc: number;
    vah: number;
    val: number;
    supports: number[];
    resistances: number[];
    entryQuality: 'YÜKSEK' | 'ORTA' | 'DÜŞÜK';
    tdiVbWidth?: number;
    tdiVbQuality?: 'DÜŞÜK' | 'NORMAL' | 'YÜKSEK';
    rsiDivergence5P?: {
      type: string;
      direction: TrendDirection;
      strength: number;
      barsAgo: number;
      detail: string;
    } | null;
  };
  isPreview?: boolean;
  dataQuality?: number;
  directionalEvidence?: DirectionalEvidenceSummary;
  adaptiveV3?: AdaptiveV3Assessment;
  dualComparison?: DualEngineComparison;
  nqSuite?: NqSuiteOutput;
  nxOmega?: NxOmegaAssessment;
  chartReadout?: import('../engine/chartReadout').ChartReadout;
  commanderV3?: CommanderV3Assessment;
  structureForecast?: StructureBreakForecast;
  formations?: MultiCandleFormation[];
  ichimokuEarly?: {
    direction: TrendDirection;
    label: string;
    strength: number;
    reason: string;
    turns?: { barIndex: number; time: number; direction: 'AL' | 'SAT'; price: number; reason: string }[];
  };
  utNadarayaCombo?: UtNadarayaComboSummary;
  subPanelConfluence?: SubPanelConfluenceSummary;
  temporalTopIndicators?: {
    key: string;
    label: string;
    accuracyPct: number;
    vote: TrendDirection;
  }[];
  fibAlignmentSummary?: string;
}

export type UtNadarayaSignalKind =
  | 'NW_TOUCH_LOW'
  | 'NW_TOUCH_HIGH'
  | 'UT_BUY'
  | 'UT_SELL'
  | 'COMBO_BUY'
  | 'COMBO_SELL'
  | 'DIP_BUY'
  | 'TOP_SELL'
  | 'ENTRY_LONG'
  | 'ENTRY_SHORT';

export interface UtNadarayaPoint {
  time: number;
  nwMid: number;
  nwUpper: number;
  nwLower: number;
  utFastStop: number;
  utFastDir: 1 | -1;
  utMainStop: number;
  utMainDir: 1 | -1;
}

export interface UtNadarayaSignal {
  barIndex: number;
  time: number;
  kind: UtNadarayaSignalKind;
  direction: 'AL' | 'SAT';
  label: string;
  price: number;
  confidence: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  riskReward: number;
  reason: string;
  isBigVolConfirmed: boolean;
  isBandFusion?: boolean;
  alignedIndicators?: string[];
}

export interface UtNadarayaComboSummary {
  series: UtNadarayaPoint[];
  signals: UtNadarayaSignal[];
  latestSignal: UtNadarayaSignal | null;
  currentDirection: TrendDirection;
  currentZone: 'ALT BANT DİBİ' | 'ÜST BANT TEPESİ' | 'ORTA TREND' | 'GEÇİŞ';
  strength: number;
  headline: string;
  reason: string;
  alignedIndicators?: string[];
  fusionCount?: number;
}

export type CommanderV3RegimeCode =
  | 'TREND_UP'
  | 'TREND_DOWN'
  | 'RANGE'
  | 'CHOP'
  | 'EXPANSION_SHOCK'
  | 'LOW_LIQUIDITY';

export type CommanderV3SetupFamily =
  | 'PULLBACK_CONTINUATION'
  | 'BREAKOUT_RETEST'
  | 'ZONE_REJECTION_SWEEP'
  | 'NONE';

export type CommanderV3ClassLabel =
  | 'İŞLEM ADAYI'
  | 'İZLE (KALİBRASYON YOK)'
  | 'İZLE (HTF / REJİM)'
  | 'RİSK VETOSU'
  | 'VERİ YETERSİZ'
  | 'BEKLE';

export interface CommanderV3GateItem {
  id: 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G7' | 'G8' | 'G9' | 'G10';
  label: string;
  passed: boolean;
  blocking: boolean;
  detail: string;
}

export interface CommanderV3Assessment {
  snapshotId: string;
  configHash: string;
  invariantCoreHash: string;
  regimeCode: CommanderV3RegimeCode;
  setupFamily: CommanderV3SetupFamily;
  statusLabel: CommanderV3ClassLabel;
  actionableCandidate: boolean;
  calibrated: boolean;
  calibrationLabel: string;
  sampleCount: number;
  pLowerPct: number | null;
  evLowerR: number | null;
  ece: number | null;
  netRR: number;
  costEstR: number;
  gates: CommanderV3GateItem[];
  bullCase: string[];
  bearCase: string[];
  weakestAssumption: string;
  whatWouldChangeMyMind: string;
  invariantPassed: boolean;
  invariantVetoCodes: string[];
  disclaimer: string;
}

export type SignalAuditVerdict = 'DOĞRU' | 'KISMİ DOĞRU' | 'HATALI' | 'BEKLİYOR';

export interface SignalAuditInfo {
  verdict: SignalAuditVerdict;
  mfeR: number; // Max Favorable Excursion in R
  maeR: number; // Max Adverse Excursion in R
  barsToResolve: number;
  highestPrice: number;
  lowestPrice: number;
  rootCauseTag: string;
  lessonNote: string;
  evaluatedAt: number;
}

export interface TrackedSignalRecord {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  time: number;
  direction: 'AL' | 'SAT';
  signalClass: SignalClass;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  confidence: number;
  reasons: string[];
  status: 'AÇIK' | 'TP1 VURDU' | 'TP2 VURDU' | 'SL VURDU';
  resultR: number;
  resolvedAt?: number;
  audit?: SignalAuditInfo;
  evidenceSnapshot?: {
    dominantDirection: string;
    netEdge: number;
    confirmingReasons: string[];
    conflictingReasons: string[];
    regime: MarketRegime;
  };
}

export interface ScannerTfCell {
  timeframe: Timeframe;
  direction: TrendDirection;
  score: number;
  confidence: number;
  signalClass: SignalClass;
}

export interface ScannerCoinRow {
  symbol: string;
  price: number;
  change24h: number;
  tfCells: Record<'15m' | '30m' | '1h' | '4h' | '1d' | '1w', ScannerTfCell>;
  tfAlignmentScore: number; // 0-100
  isHtfAligned: boolean;
  primaryScore: number;
  confidence: number;
  signalClass: SignalClass;
  isConfirmed: boolean;
  isEarly: boolean;
  regime: MarketRegime;
  rsi: number;
  stochK: number;
  macdHistDir: 'UP' | 'DOWN' | 'FLAT';
  adx: number;
  atrPct: number;
  bub3State: 'DİP' | 'TEPE' | 'NÖTR';
  bub3Value: number;
  obvSlope: 'UP' | 'DOWN' | 'FLAT';
  cvdDelta: number;
  rvol: number;
  fundingZ: number;
  oiDeltaPct: number;
  lsRatio: number;
  pattern4H: string;
  pattern1D: string;
  riskReward: number;
  estimatedDuration: string;
  tradeHorizon?: 'KISA SÜRELİ' | 'UZUN SÜRELİ';
  tradeHorizonLabel?: string;
  entryQuality: 'YÜKSEK' | 'ORTA' | 'DÜŞÜK';
  reasonSummary: string;
  updatedAt: number;
  closedBarTime?: number;
  formationLabel?: string;
  fibStatus?: 'TEYİT' | 'ÇELİŞKİ' | 'NÖTR';
  temporalSupportPct?: number;
  stabilityTag?: 'STABİL' | 'YENİ' | 'KİLİTLİ';
}

export interface VolumeBurstEvent {
  id: string;
  symbol: string;
  direction: 'YUKARI' | 'AŞAĞI';
  rvol: number;
  priceChangePct: number;
  price: number;
  quoteVolumeUsdt: number;
  timeframe: Timeframe;
  detectedAt: number;
  candleTime: number;
}

export interface LayerWeights {
  trendB: number; // default 20
  momentumC: number; // default 30
  volumeD: number; // default 20
  derivativesE: number; // default 15
  contextF: number; // default 15
  whaleG: number; // default 12
  orderFlowH: number; // default 10
  onChainI: number; // default 8
}

export interface IndicatorParams {
  nwBandwidth: number; // default 8.0
  nwMultiplier: number; // default 2.5
  atrMultiplier: number; // default 1.5
  bub3Smoothing: number; // default 3
  minBarsBetweenMarkers: number; // default 5
}

export interface OverlayConfig {
  ema: boolean;
  supertrend: boolean;
  utBot: boolean;
  hullSuite: boolean;
  sslHybrid: boolean;
  avwap: boolean;
  keltner: boolean;
  nwEnvelope: boolean;
  bollinger: boolean;
  ichimoku: boolean;
  vwap: boolean;
  volumeProfile: boolean;
  supportResistance: boolean;
  fibonacci: boolean;
  trendlines: boolean;
  obFvg: boolean;
  orderBookWalls: boolean;
  tradePlan: boolean;
  markers: boolean;
  nqKernelFusion: boolean;
  nqUtFusionX: boolean;
  nqVectorTrend: boolean;
  nqStructureAtlas: boolean;
  nqCompressionCorridor: boolean;
  nqIchimokuFusion: boolean;
  utNadaraya: boolean;
  patternOverlay: boolean;
}

export interface SignalLockRecord {
  key: string; // e.g. BTCUSDT_1h
  symbol: string;
  timeframe: Timeframe;
  lockedBarTime: number;
  configHash: string;
  finalClass: SignalClass;
  action: 'AL' | 'SAT' | 'BEKLE';
  confidence: number;
  unifiedScore: number;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  riskReward: number;
  reasons: string[];
  tradePlan: TradePlan;
  simpleVerdict: SimpleDecisionVerdict;
  updatedAt: number;
}

export interface PriceAlertItem {
  id: string;
  symbol: string;
  targetPrice: number;
  condition: 'ABOVE' | 'BELOW';
  note?: string;
  createdAt: number;
  triggeredAt?: number;
  active: boolean;
}

export type SignalNotificationDirection = 'AL' | 'SAT' | 'TEPE' | 'DİP';

export interface SignalNotificationRuleConfig {
  enabled: boolean;
  directions: SignalNotificationDirection[];
  timeframes: Timeframe[];
  formations: string[];
  layers: string[];
  panels: string[];
  minConfidence: number;
  scope: 'ACTIVE' | 'WATCHLIST' | 'ALL';
}

export interface AppSettings {
  theme: 'dark' | 'light';
  language: 'tr';
  proxyUrl: string;
  scanIntervalMin: number;
  confidenceThreshold: number;
  aggressiveness: AggressivenessProfile;
  accountBalanceUsdt: number;
  riskPerTradePct: number;
  mobileBottomNav: boolean;
  notificationsEnabled: boolean;
  vibrationEnabled?: boolean;
  soundAlertsEnabled?: boolean;
  strongSignalAlertsOnly?: boolean;
  alertRules?: SignalNotificationRuleConfig;
  smartEntryEnabled?: boolean;
  activeSymbol?: string;
  activeTimeframe?: Timeframe;
  subPanel1?: SubPanelType;
  subPanel2?: SubPanelType | null;
  weights: LayerWeights;
  indicatorParams: IndicatorParams;
  overlays: OverlayConfig;
  featureFlags: NexusFeatureFlags;
  calibrationLocked?: boolean;
}

export interface BacktestTrade {
  entryTime: number;
  exitTime: number;
  direction: 'AL' | 'SAT';
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  tp1: number;
  outcome: 'TP1' | 'SL' | 'TIMEOUT';
  pnlPct: number;
  rMultiple: number;
  netRMultiple?: number;
  costR?: number;
  confidence: number;
}

export interface BacktestResult {
  symbol: string;
  timeframe: Timeframe;
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number | null;
  expectancyR: number;
  netExpectancyR?: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  deflatedSharpe?: number;
  netReturnPct: number;
  inSampleWinRate: number;
  inSampleTrades?: number;
  /** Mean net R of in-sample trades only (closed before the purge window); the only figure a selection may use. */
  inSampleExpectancyR?: number;
  outOfSampleWinRate: number;
  outOfSampleTrades?: number;
  isInsufficientSample?: boolean;
  evaluationMode?: 'RESEARCH_REPLAY' | 'LIVE_RECORDED';
  verificationStatus?: 'DOĞRULANDI' | 'KÂRLI_DOĞRULANMADI' | 'DOĞRULANMADI';
  failingCriteria?: string[];
  purgedWalkForward?: boolean;
  purgeBars?: number;
  embargoBars?: number;
  brierScore?: number | null;
  baselineBrier?: number | null;
  calibrationModel?: ProbabilityCalibrationModel | null;
  legacySummary?: {
    trades: number;
    winRate: number;
    expectancyR: number;
    netReturnPct: number;
  };
  equityCurve: { time: number; equity: number }[];
  trades: BacktestTrade[];
}

export interface AutoFibLevel {
  ratio: number; // e.g. 0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2.0
  label: string; // e.g. 'FIB %61,8' or 'EXT %161,8'
  price: number;
  isGolden: boolean;
  isExtension?: boolean;
  confluentTfs?: Timeframe[];
}

export interface AutoFibAnalysis {
  direction: 'RETRACE_UP' | 'RETRACE_DOWN';
  anchorHigh: { index: number; time: number; price: number };
  anchorLow: { index: number; time: number; price: number };
  startTime: number;
  endTime: number;
  startBarIdx: number;
  endBarIdx: number;
  legDirectionLabel: 'Boğa Bacağı' | 'Ayı Bacağı';
  levels: AutoFibLevel[];
  extensionLevels: AutoFibLevel[];
  goldenZoneTop: number;
  goldenZoneBottom: number;
  nearestLevel: AutoFibLevel | null;
  distanceAtr: number;
  status: 'TEYİT' | 'ÇELİŞKİ' | 'NÖTR';
  summaryText: string;
  htfAligned?: boolean;
  htfReferenceLabel?: string;
}

export interface AutoTrendlineSegment {
  id: string;
  kind: 'RESISTANCE' | 'SUPPORT';
  label: string;
  p1: { index: number; time: number; price: number };
  p2: { index: number; time: number; price: number };
  projectedEndTime: number;
  projectedEndPrice: number;
  slopePerBar: number;
  broken: boolean;
  breakDirection: 'UP' | 'DOWN' | 'NONE';
  color: string;
}

export interface AutoSRZone {
  id: string;
  kind: 'RESISTANCE' | 'PIVOT' | 'SUPPORT';
  label: string;
  low: number;
  high: number;
  mid: number;
  touches: number;
  strengthScore?: number;
  volumeConfirmed?: boolean;
  roleFlipped?: boolean;
  sharedTimeframes?: Timeframe[];
  isMtfShared?: boolean;
  mtfWarningText?: string;
}

export interface StructureBreakForecast {
  currentEvent: 'BOS_UP' | 'BOS_DOWN' | 'CHOCH_UP' | 'CHOCH_DOWN' | 'BEKLEMEDE';
  predictedDirection: 'YUKARI' | 'AŞAĞI' | 'KARARSIZ';
  strengthPct: number;
  triggerUpPrice: number | null;
  triggerDownPrice: number | null;
  invalidationPrice: number | null;
  headline: string;
  explanation: string;
}

export interface MultiCandleFormation {
  id: string;
  name: string;
  category: 'YAPI FORMASYONU' | 'BİRİKİM / KAVİS' | 'ÇOKLU MUM';
  stage: 'TAMAMLANDI' | 'OLUŞUYOR';
  predictedDirection: 'YUKARI' | 'AŞAĞI' | 'NÖTR';
  confidence: number;
  startIdx: number;
  endIdx: number;
  startTime: number;
  endTime: number;
  triggerPrice: number | null;
  targetPrice: number | null;
  invalidationPrice: number | null;
  commentary: string;
  visualShape?: {
    kind: 'BOX' | 'CURVE' | 'NECKLINE' | 'CHANNEL' | 'POLYGON';
    points: { time: number; price: number }[];
    points2?: { time: number; price: number }[];
    targetPoint?: { time: number; price: number };
    boxLow?: number;
    boxHigh?: number;
    label?: string;
    color: string;
  };
}

export interface SystemEvidenceItem {
  id: string;
  label: string;
  status: 'TEYİT' | 'ÇELİŞKİ' | 'NÖTR';
  direction?: 'LONG' | 'SHORT' | 'NÖTR';
  detail: string;
  featured: boolean;
  chartLayer?: 'trendlines' | 'fibonacci' | 'supportResistance' | 'supertrend' | 'utBot' | 'markers' | 'patternOverlay';
}

export interface MtfSharedSrAlert {
  kind: 'SUPPORT' | 'RESISTANCE';
  price: number;
  timeframes: Timeframe[];
  warningText: string;
  nearPrice: boolean;
}

export interface AutoChartGeometry {
  lookbackBars: number;
  geometryPatternLabel: string;
  fib: AutoFibAnalysis | null;
  trendlines: AutoTrendlineSegment[];
  srZones: AutoSRZone[];
  mtfSharedSrAlerts?: MtfSharedSrAlert[];
  structureForecast?: StructureBreakForecast;
  formations?: MultiCandleFormation[];
  pivotPrice: number | null;
  pivot1dPrice?: number | null;
  pivot50BarPrice?: number | null;
  pivotIsStale?: boolean;
  r1Price: number | null;
  s1Price: number | null;
  atrPct: number;
  evidence: SystemEvidenceItem[];
  confirmCount: number;
  conflictCount: number;
  neutralCount: number;
  subPanelConfluence?: SubPanelConfluenceSummary;
}

export interface TokenCalibrationSummary {
  symbol: string;
  trades: number;
  wins: number;
  winRate: number;
  outOfSampleWinRate: number;
  outOfSampleTrades?: number;
  profitFactor: number | null;
  expectancyR: number;
  netExpectancyR?: number;
  netReturnPct: number;
  isInsufficientSample?: boolean;
}

export interface CalibrationRoundRecord {
  round: number;
  pooledWinRate: number;
  oosWinRate: number;
  profitFactor: number | null;
  trades: number;
  threshold: number;
  focusNote: string;
}

export interface BackgroundCalibrationState {
  running: boolean;
  phase: 'IDLE' | 'FETCHING' | 'AUDITING' | 'OPTIMIZING' | 'SYNCING_AI' | 'DONE' | 'STOPPED' | 'ERROR';
  phaseLabel: string;
  fetchDone: number;
  fetchTotal: number;
  round: number;
  maxRounds: number;
  bestWinRate: number;
  bestOosWinRate: number;
  bestTrades: number;
  currentSymbol: string;
  timeframes: Timeframe[];
  startedAt: number | null;
  errorText?: string | null;
}

export interface GlobalCalibrationSummary {
  updatedAt: number;
  timeframe: Timeframe;
  timeframesTested?: Timeframe[];
  tokenCount: number;
  requestedTokenCount?: number;
  tokens: string[];
  droppedTokens?: { symbol: string; reason: string }[];
  seed?: number;
  purgedWalkForward?: boolean;
  evaluationMode?: 'RESEARCH_REPLAY' | 'LIVE_RECORDED';
  verificationStatus?: 'DOĞRULANDI' | 'KÂRLI_DOĞRULANMADI' | 'DOĞRULANMADI';
  failingCriteria?: string[];
  isInsufficientSample?: boolean;
  pooledTrades: number;
  pooledWins: number;
  pooledWinRate: number;
  pooledOutOfSampleWinRate: number;
  pooledOutOfSampleTrades?: number;
  pooledProfitFactor: number | null;
  pooledExpectancyR: number;
  pooledNetExpectancyR?: number;
  pooledNetReturnPct: number;
  deflatedSharpe?: number | null;
  stabilityScore?: number;
  calibrationModel?: ProbabilityCalibrationModel | null;
  legacyBaseline?: {
    pooledTrades: number;
    pooledWinRate: number;
    pooledExpectancyR: number;
    pooledNetReturnPct: number;
  };
  weights: LayerWeights;
  indicatorParams: IndicatorParams;
  confidenceThreshold: number;
  tokenResults: TokenCalibrationSummary[];
  iterationsCompleted?: number;
  targetWinRatePct?: number;
  targetReached?: boolean;
  iterationHistory?: CalibrationRoundRecord[];
  topIndicators?: Array<{ name: string; winRate: number; total: number }>;
  topFormations?: Array<{ name: string; winRate: number; total: number }>;
  signalsLocked?: boolean;
}

export type TabKey =
  | 'DASHBOARD'
  | 'GRAFİK'
  | 'TARAYICI'
  | 'SCALP'
  | 'KALİBRASYON'
  | 'MAKRO'
  | 'ANALİZ'
  | 'AI'
  | 'KOMUTAN'
  | 'QUANT'
  | 'AYAR';

export interface AiTemporalItem {
  horizon: string;
  bias: 'YUKARI' | 'AŞAĞI' | 'YATAY';
  title: string;
  summary: string;
}

export interface AiQuantDeskSummary {
  regimeMode: 'YEŞİL' | 'SESSİZ' | 'KIRMIZI' | 'PANİK';
  regimeNote: string;
  deskScore: number;
  deterministicVerdict: 'GÜÇLÜ AL' | 'AL' | 'BEKLE' | 'SAT' | 'GÜÇLÜ SAT';
  sizeMultiplier: number;
  skepticVeto: boolean;
  skepticObjections: string[];
  confirmations: string[];
  guardRule: string;
  tradeLevels: {
    direction: 'AL' | 'SAT' | 'BEKLE';
    entry: number;
    stopLoss: number;
    tp1: number;
    tp2: number;
    riskReward: number;
    positionUsdt: number;
  };
  formationsUsed: {
    name: string;
    direction: 'YUKARI' | 'AŞAĞI' | 'NÖTR';
    stage: 'OLUŞUYOR' | 'TAMAMLANDI';
    confidence: number;
  }[];
}

export interface AiAnalysisReport {
  symbol: string;
  timeframe: Timeframe;
  generatedAt: number;
  priceAtAnalysis: number;
  change24hAtAnalysis: number | null;
  model: string;
  headline: string;
  overallVerdict: 'GÜÇLÜ AL' | 'AL' | 'BEKLE' | 'SAT' | 'GÜÇLÜ SAT';
  confidenceScore: number;
  executiveSummary: string;
  temporalAnalysis: {
    shortTerm: AiTemporalItem;
    mediumTerm: AiTemporalItem;
    longTerm: AiTemporalItem;
  };
  indicatorSynthesis: string;
  fibonacciAndStructure: string;
  macroAndWhaleImpact: string;
  actionPlan: string;
  riskWarnings: string[];
  quantDesk?: AiQuantDeskSummary;
  snapshotIndicators: {
    finalClass: SignalClass;
    unifiedScore: number;
    confidence: number;
    regime: MarketRegime;
    rsi: number;
    adx: number;
    stcValue?: number;
    qqeHist?: number;
    mtfSummary: { tf: Timeframe; direction: TrendDirection; score: number; confidence: number }[];
  };
}

// =============================================================================
// NEXUS QE 4.0 — NQ Suite Overlays & Sub-Panels (Strictly Causal)
// =============================================================================

export interface NqTempoClockPoint {
  time: number;
  er: number;
  qVol: number;
  velocity: number;
  speed: number; // 0..1
  adaptiveLength: number; // smoothed L_t
}

export interface NqKernelFusionPoint {
  time: number;
  base: number;
  pred: number;
  upper90: number;
  lower90: number;
  upper97: number;
  lower97: number;
  z: number;
  slopeAtr: number;
  bandWidthPct: number;
  stretchScore: number; // 0..100
  reentry: 'BULL' | 'BEAR' | null;
  expansion: boolean;
}

export interface NqKernelFusionSummary {
  series: NqKernelFusionPoint[];
  currentZ: number;
  currentStretchScore: number;
  currentBandWidthPct: number;
  lastReentry: { type: 'BULL' | 'BEAR'; time: number; price: number } | null;
}

export interface NqUtFusionXPoint {
  time: number;
  fastStop: number;
  slowStop: number;
  chandelierLong: number;
  chandelierShort: number;
  fastDir: 1 | -1;
  slowDir: 1 | -1;
  preSignal: 'PRE_AL' | 'PRE_SAT' | null;
  confirmedSignal: 'AL' | 'SAT' | null;
}

export interface NqUtFusionXSummary {
  series: NqUtFusionXPoint[];
  fastDir: 1 | -1;
  slowDir: 1 | -1;
  flipRatePer100: number;
  lastConfirmed: { type: 'AL' | 'SAT'; time: number; price: number } | null;
}

export type NqTrendPhase = 'BAŞLANGIÇ' | 'OLGUN' | 'ZAYIFLAMA' | 'YATAY';

export interface NqVectorTrendPoint {
  time: number;
  trendScore: number; // -1..+1
  slopeAtr: number;
  pullbackTop: number;
  pullbackBottom: number;
  pullbackMid: number;
  phase: NqTrendPhase;
  inPullbackZone: boolean;
  bandSignal?: 'BAND_AL' | 'BAND_SAT' | null;
  bandSignalConf?: number;
}

export interface NqVectorTrendSummary {
  series: NqVectorTrendPoint[];
  currentScore: number; // -1..+1
  currentPhase: NqTrendPhase;
  inPullbackZone: boolean;
  distanceAtr: number;
  lastBandSignal?: {
    type: 'BAND_AL' | 'BAND_SAT';
    time: number;
    price: number;
    confidence: number;
  } | null;
}

export interface NqConfirmedPivotEvent {
  kind: 'HIGH' | 'LOW';
  pivotTime: number;
  pivotIndex: number;
  confirmedTime: number;
  confirmedIndex: number;
  price: number;
  lagBars: number;
}

export interface NqStructureEvent {
  time: number;
  barIndex: number;
  type: 'SWEEP_LOW' | 'SWEEP_HIGH' | 'BOS_UP' | 'BOS_DOWN' | 'CHOCH_UP' | 'CHOCH_DOWN';
  levelPrice: number;
  confirmedFromTime: number;
  label: string;
}

export interface NqStructureAtlasPoint {
  time: number;
  avwap: number | null;
  activeSupport: number | null;
  activeResistance: number | null;
  poc: number | null;
  vah: number | null;
  val: number | null;
}

export interface NqStructureAtlasSummary {
  series: NqStructureAtlasPoint[];
  pivots: NqConfirmedPivotEvent[];
  events: NqStructureEvent[];
  currentPoc: number | null;
  currentVah: number | null;
  currentVal: number | null;
  currentAvwap: number | null;
  nearestSupport: number | null;
  nearestResistance: number | null;
}

export interface NqCompressionCorridorPoint {
  time: number;
  donchianHigh: number; // prior N bars (excl. current)
  donchianLow: number; // prior N bars (excl. current)
  donchianMid: number;
  bbWidthPctRank: number; // 0..1
  isSqueeze: boolean;
  squeezeBars: number;
  state: 'SQUEEZE' | 'BREAKOUT_UP' | 'BREAKOUT_DOWN' | 'FAILED_BREAKOUT_UP' | 'FAILED_BREAKOUT_DOWN' | 'NORMAL';
}

export interface NqCompressionCorridorSummary {
  series: NqCompressionCorridorPoint[];
  isSqueeze: boolean;
  squeezeBars: number;
  currentState: NqCompressionCorridorPoint['state'];
  lastEvent: { type: NqCompressionCorridorPoint['state']; time: number; price: number } | null;
}

export interface NqReversalMatrixPoint {
  time: number;
  topScore: number; // 0..100 raw uncalibrated score
  bottomScore: number; // 0..100 raw uncalibrated score
  netBias: number; // bottomScore - topScore
  signal: 'DİP ADAYI' | 'TEPE ADAYI' | 'GÜÇLÜ DİP' | 'GÜÇLÜ TEPE' | null;
  countertrendBlocked: boolean;
  families: {
    stretch: number;
    momentum: number;
    flow: number;
    structure: number;
    participation: number;
  };
}

export interface NqReversalMatrixSummary {
  series: NqReversalMatrixPoint[];
  currentTopScore: number;
  currentBottomScore: number;
  countertrendGateThreshold: number; // >= 82 + CHoCH
  isUncalibratedScore: true;
  lastCandidate: { type: string; time: number; score: number; price: number } | null;
}

export interface NqFlowPulsePoint {
  time: number;
  deltaBase: number;
  deltaQuote: number | null;
  imbalance: number; // -1..+1
  rollingCvd: number;
  rvol: number;
  effort: number;
  resultAtr: number;
  absorbLong: number; // 0..1
  absorbShort: number; // 0..1
  absorptionTag: 'BULL_ABSORB' | 'BEAR_ABSORB' | null;
  flowScore?: number; // -100..+100 normalized buyer/seller pressure
  flowSignal?: 'DİP AL' | 'TEPE SAT' | 'AL' | 'SAT' | null;
}

export interface NqFlowPulseSummary {
  series: NqFlowPulsePoint[];
  currentImbalance: number;
  currentRvol: number;
  currentRollingCvd: number;
  hasRealTakerFlow: boolean;
  liveL2Imbalance: number | null;
  liveSpreadBps: number | null;
  lastAbsorption: { type: 'BULL_ABSORB' | 'BEAR_ABSORB'; time: number; price: number } | null;
  currentFlowScore?: number;
  lastFlowSignal?: { type: 'DİP AL' | 'TEPE SAT' | 'AL' | 'SAT'; time: number; barsAgo: number } | null;
}

export interface NqMomentumVectorPoint {
  time: number;
  m: number; // -1..+1 median normalized momentum
  velocity: number;
  accel: number;
  upperBand: number; // rolling p85
  lowerBand: number; // rolling p15
  validFeatureCount: number;
  signal: 'BULL_TURN' | 'BEAR_TURN' | null;
  actionTag?: 'DİP AL' | 'TEPE SAT' | 'AL' | 'SAT' | null;
}

export interface NqMomentumVectorSummary {
  series: NqMomentumVectorPoint[];
  currentM: number;
  currentVelocity: number;
  currentAccel: number;
  validFeatureCount: number;
  lastAction?: { type: 'DİP AL' | 'TEPE SAT' | 'AL' | 'SAT'; time: number; barsAgo: number } | null;
}

export interface NqDivergenceEvent {
  id: string;
  kind: 'REG_BULL' | 'REG_BEAR' | 'HID_BULL' | 'HID_BEAR' | 'CVD_BULL' | 'CVD_BEAR';
  pivot1Time: number;
  pivot2Time: number;
  confirmedTime: number;
  confirmedBarIndex: number;
  lagBars: number;
  price1: number;
  price2: number;
  osc1: number;
  osc2: number;
  strength: number; // 0..100
}

export interface NqDivergenceGraphPoint {
  time: number;
  m: number;
  cvdNorm: number;
  eventKind: NqDivergenceEvent['kind'] | null;
  lagBars: number | null;
}

export interface NqDivergenceGraphSummary {
  series: NqDivergenceGraphPoint[];
  events: NqDivergenceEvent[];
  lastEvent: NqDivergenceEvent | null;
}

export type NqOiPriceRegime =
  | 'FİYAT↑ / OI↑ (YENİ POZİSYON)'
  | 'FİYAT↓ / OI↑ (YENİ POZİSYON)'
  | 'FİYAT↑ / OI↓ (KAPANIŞ)'
  | 'FİYAT↓ / OI↓ (KAPANIŞ)'
  | 'VERİ YOK';

export interface NqPressureRadarPoint {
  time: number;
  premiumPct: number | null;
  fundingBps: number | null;
  oiDeltaLog: number | null;
  crowdingZ: number | null;
}

export interface NqPressureRadarSummary {
  series: NqPressureRadarPoint[];
  oiPriceRegime: NqOiPriceRegime;
  fundingRatePct: number | null;
  basisPct: number | null;
  fundingZScore: number | null;
  oiDeltaPct: number | null;
  takerBuySellRatio: number | null;
  completenessPct: number; // 0..100 honest live feed completeness
  missingFields: string[];
  note: string;
}

export type NqImpulsePhase = 'SIKIŞMA' | 'İMPULS GENİŞLEMESİ' | 'MOMENTUM YAVAŞLAMASI' | 'BAŞARISIZ KIRILIM' | 'NÖTR';

export interface NqImpulseCompressionPoint {
  time: number;
  impulse: number;
  acc: number;
  volAccel: number;
  squeezeSlopeAtr: number;
  composite: number; // -1..+1
  phase: NqImpulsePhase;
  signal?: 'PATLAMA AL' | 'PATLAMA SAT' | 'DİP AL' | 'TEPE SAT' | 'SIKIŞMA' | null;
}

export interface NqImpulseCompressionSummary {
  series: NqImpulseCompressionPoint[];
  currentComposite: number;
  currentVolAccel: number;
  currentPhase: NqImpulsePhase;
  lastSignal?: { type: 'PATLAMA AL' | 'PATLAMA SAT' | 'DİP AL' | 'TEPE SAT' | 'SIKIŞMA'; time: number; barsAgo: number } | null;
}

export interface NqProbabilityCompassPoint {
  time: number;
  pNetWin: number | null; // 0..1 or null if insufficient matured samples
  pTpFirst: number | null; // 0..1 or null
  sampleCount: number;
  effectiveSamples: number;
  isInsufficientSample: boolean;
}

export interface NqProbabilityCompassSummary {
  series: NqProbabilityCompassPoint[];
  currentPNetWin: number | null;
  currentPTpFirst: number | null;
  similarSamples: number;
  effectiveSamples: number;
  minRequiredSamples: number;
  isInsufficientSample: boolean;
  regime: MarketRegime;
  statusLabel: string; // e.g. "YETERSİZ ÖRNEKLEM (N<25)" or "Ampirik Benzerlik P≈%64 (N=42)"
}

export type NqIchimokuCloudPos = 'BULUT ÜSTÜ' | 'BULUT İÇİ' | 'BULUT ALTI';

export type NqTtmSqueezeColor = 'LIME' | 'GREEN' | 'RED' | 'MAROON';

export interface NqIchimokuFusionSignal {
  barIndex: number;
  time: number;
  kind: 'ENTRY_LONG' | 'ENTRY_SHORT' | 'EARLY_LONG' | 'EARLY_SHORT' | 'EXIT_LONG' | 'EXIT_SHORT';
  label: string;
  price: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  riskReward: number;
  confidence: number;
  reason: string;
  ttmColor?: NqTtmSqueezeColor;
  qqeAligned?: boolean;
  chikouConfirmed?: boolean;
  macroAligned?: boolean;
}

export interface NqIchimokuFusionPoint {
  time: number;
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudPos: NqIchimokuCloudPos;
  momentumDir: 'BULL' | 'BEAR' | 'NEUTRAL';
  ttmColor: NqTtmSqueezeColor;
  qqeHist: number;
  squeezeVal: number;
  squeezeOn: boolean;
  event: NqIchimokuFusionSignal['kind'] | null;
}

export interface NqIchimokuFusionSummary {
  series: NqIchimokuFusionPoint[];
  signals: NqIchimokuFusionSignal[];
  positionState: 'LONG' | 'SHORT' | 'FLAT';
  cloudPos: NqIchimokuCloudPos;
  ttmColor: NqTtmSqueezeColor;
  qqeAligned: boolean;
  macroAligned: boolean;
  momentumConfirmed: boolean;
  momentumLabel: string;
  latestSignal: NqIchimokuFusionSignal | null;
  earlySignal?: NqIchimokuFusionSignal | null;
}

export interface NqSuiteOutput {
  tempoClock: NqTempoClockPoint[];
  kernelFusion: NqKernelFusionSummary;
  utFusionX: NqUtFusionXSummary;
  vectorTrend: NqVectorTrendSummary;
  structureAtlas: NqStructureAtlasSummary;
  compressionCorridor: NqCompressionCorridorSummary;
  reversalMatrix: NqReversalMatrixSummary;
  flowPulse: NqFlowPulseSummary;
  momentumVector: NqMomentumVectorSummary;
  divergenceGraph: NqDivergenceGraphSummary;
  pressureRadar: NqPressureRadarSummary;
  impulseCompression: NqImpulseCompressionSummary;
  probabilityCompass: NqProbabilityCompassSummary;
  ichimokuFusion?: NqIchimokuFusionSummary;
}

// =============================================================================
// NEXUS QE 4.0 — DATA BRAIN & NX-OMEGA 2026 Types
// =============================================================================

export type DataBrainProviderId =
  | 'binance_spot'
  | 'binance_futures'
  | 'bybit_linear'
  | 'okx_swap'
  | 'coinbase_spot'
  | 'coingecko'
  | 'defillama'
  | 'alternative_fng'
  | 'deribit_dvol'
  | 'binance_vision_archive';

export interface DataBrainProviderHealth {
  id: DataBrainProviderId;
  label: string;
  tier: 'PRIMARY' | 'CROSS_CHECK' | 'MACRO' | 'ARCHIVE';
  category: 'Borsa' | 'Türev / Opsiyon' | 'Makro / On-Chain' | 'Tarihsel Arşiv';
  status: 'LIVE' | 'DEGRADED' | 'KEY_REQUIRED' | 'OFFLINE';
  freePolicy: string;
  rateLimitNote: string;
  endpoint: string;
  wsEndpoint?: string;
  latencyMs: number | null;
  checkedAt: number;
  error?: string;
}

export interface DataBrainCandle {
  openMs: number;
  closeMs: number;
  availableAtMs: number;
  fetchedAtMs: number;
  closed: boolean;
  quality: number;
  open: number;
  high: number;
  low: number;
  close: number;
  baseVolume: number;
  quoteVolume: number | null;
  takerBuyBase: number | null;
  source: DataBrainProviderId;
}

export interface CrossVenueQuote {
  provider: DataBrainProviderId;
  label: string;
  lastClose: number | null;
  lastClosedTimeMs: number | null;
  barCount: number;
  spreadVsMedianBps: number | null;
  latencyMs: number;
  status: 'OK' | 'ERR';
  error?: string;
}

export interface CrossVenueComparison {
  symbol: string;
  timeframe: Timeframe;
  fetchedAt: number;
  venues: CrossVenueQuote[];
  medianClose: number | null;
  maxDivergenceBps: number | null;
  sanityStatus: 'UYUMLU' | 'SAPMA_VAR' | 'YETERSİZ';
}

export interface DatasetAuditSummary {
  barCount: number;
  firstOpenMs: number | null;
  lastCloseMs: number | null;
  expectedBars: number;
  missingGaps: number;
  duplicateBars: number;
  coveragePct: number;
  zeroVolumeBars: number;
}

export interface DatasetManifestRecord {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  source: DataBrainProviderId | 'CSV_UPLOAD';
  month: string;
  kind: 'ARCHIVE_ZIP' | 'REST_PAGINATED' | 'CSV_IMPORT';
  audit: DatasetAuditSummary;
  sha256: string;
  checksumVerified: boolean;
  fileSizeBytes: number;
  createdAt: number;
  sampleHead?: DataBrainCandle[];
  sampleTail?: DataBrainCandle[];
}

export interface ChartVisionResult {
  ok: boolean;
  model: string;
  isVisualOnly: true;
  warningBanner: string;
  detectedSymbol: string | null;
  detectedTimeframe: string | null;
  visualTrend: string;
  visibleLevels: string[];
  candlePatternVisual: string;
  notes: string[];
  verificationChecklist: string[];
}

export interface NxCandleDna {
  barTime: number;
  bodyPct: number;
  upperWickPct: number;
  lowerWickPct: number;
  closePos: number;
  rangeAtr: number;
  volumeRatio: number;
  takerBuyRatio: number | null;
  direction: 'BOĞA' | 'AYI' | 'NÖTR';
  label: string;
}

export interface NxSequenceWindow {
  bars: 3 | 5 | 8 | 13 | 21;
  netReturnPct: number;
  overlapRatio: number;
  efficiencyRatio: number;
  bullBars: number;
  bearBars: number;
  flowDiagnosis: 'TEMİZ İMPULS' | 'ZAYIFLAYAN AKIŞ' | 'SIKIŞMA' | 'DAĞITIM / BASKI' | 'DÜZELTME' | 'DENGE';
}

export interface NxPatternObservation {
  name: string;
  direction: TrendDirection;
  strength: number;
  barTime: number;
  barsAgo: number;
  context: string;
}

export interface NxTrapShield {
  trapRiskScore: number; // 0..100
  chaseVeto: boolean;
  twoGreenNotBuyBlocked: boolean;
  btcShockFlag: boolean;
  flags: string[];
  invalidationDistAtr: number | null;
  zScore: number | null;
}

export type NxOmegaStateLabel =
  | 'BEKLE'
  | 'YÜKSELİŞ HAZIRLIĞI'
  | 'DİPTE TOPARLANIYOR'
  | 'ERKEN AL'
  | 'ONAYLI AL'
  | 'TUZAK RİSKİ'
  | 'KOVALAMA YOK'
  | 'YATAY — İŞLEM YOK'
  | 'İPTAL';

export interface SubPanelConfluenceSummary {
  direction: 'AL' | 'SAT' | 'NÖTR';
  netScore: number; // -100..+100
  confidencePct: number; // 0..100
  alignedCount: number;
  totalCount: number;
  macroAligned: boolean;
  consensus:
    | 'GÜÇLÜ ALIM BAĞLAMI'
    | 'TOPLAMA / ERKEN AL'
    | 'SIKIŞMA / PATLAMA HAZIRLIĞI'
    | 'DAĞITIM / SATIŞ BASKISI'
    | 'GÜÇLÜ SATIŞ BAĞLAMI'
    | 'ÇELİŞKİLİ / YATAY';
  summary: string;
  tags: { name: string; vote: 'AL' | 'SAT' | 'NÖTR'; detail: string }[];
}

export interface AiBotChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: number;
  model?: string;
}

export interface NxOmegaAssessment {
  stateLabel: NxOmegaStateLabel;
  isPreview: boolean;
  candleDna: NxCandleDna;
  sequences: NxSequenceWindow[];
  patterns: NxPatternObservation[];
  cusumEvent: 'UP_SHIFT' | 'DOWN_SHIFT' | 'NONE';
  cusumScore: number;
  trapShield: NxTrapShield;
  decisionCoveragePct: number;
  availableFamilies: string[];
  missingFamilies: string[];
  chartReadNarrative: string;
  invalidations: string[];
  subPanelConfluence?: SubPanelConfluenceSummary;
}

// =============================================================================
// NEXUS QUANT EXECUTION AGENT v4.0 — AI Execution & Position Guardian Types
// =============================================================================

export type V4Decision = 'LONG' | 'SHORT' | 'BEKLE';

export type V4DecisionState =
  | 'WATCH'
  | 'READY'
  | 'TRIGGERED'
  | 'CONFIRMED'
  | 'PUBLISHED'
  | 'MISSED'
  | 'INVALIDATED';

export type V4TradeClass = 'SCALP' | 'ORTA_VADE' | 'SWING' | 'NONE';

export type V4EntryLocationState =
  | 'FAR_FROM_LEVEL'
  | 'APPROACHING'
  | 'IN_ZONE'
  | 'TRIGGERED'
  | 'CONFIRMED'
  | 'MISSED'
  | 'INVALIDATED';

export type V4OrderStyle = 'PASSIVE_LIMIT' | 'MARKETABLE_LIMIT' | 'MARKET' | 'NONE';

export type V4PlaybookId = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'NONE';

export type V4CausalRegime = 'STRONG_TREND' | 'TREND' | 'RANGE_MR' | 'COMPRESSION' | 'CHAOS';

export type V4VenueId = 'BINANCE' | 'BYBIT' | 'OKX';

export type V4WaitReasonCode =
  | 'WAIT_FOR_LEVEL'
  | 'WAIT_FOR_CLOSE'
  | 'WAIT_FOR_RETEST'
  | 'WAIT_FOR_RECLAIM'
  | 'WAIT_FOR_FLOW'
  | 'WAIT_FOR_HTF'
  | 'WAIT_FOR_COST'
  | 'WAIT_FOR_EVENT'
  | 'WAIT_FOR_DATA'
  | 'WAIT_FOR_SAMPLE'
  | 'INSUFFICIENT_HISTORY'
  | 'NO_EDGE';

export interface V4VenueSnapshot {
  venue: V4VenueId;
  label: string;
  instrumentId: string;
  lastClose: number | null;
  spreadVsMedianBps: number | null;
  latencyMs: number | null;
  barCount: number;
  lastClosedTimeMs: number | null;
  dataAgeSec: number | null;
  status: 'LIVE' | 'DEGRADED' | 'OFFLINE';
  healthLabel: string;
  note: string;
  error?: string;
}

export interface V4LevelZone {
  id: string;
  kind: 'SUPPORT' | 'RESISTANCE' | 'POC_VALUE' | 'AVWAP' | 'FIB_GOLDEN' | 'SMC_OB_FVG';
  label: string;
  low: number;
  high: number;
  center: number;
  timeframe: string;
  sources: string[];
  knownAt: number;
  qualityScore: number;
}

export interface V4ExecutionCostBreakdown {
  venue: V4VenueId;
  feeTierAssumed: boolean;
  feeLabel: string;
  entryFeeBps: number;
  exitFeeBps: number;
  spreadBps: number | null;
  slippageBps: number;
  fundingCostBps: number;
  totalCostR: number;
  grossRR: number;
  netRR: number;
  netEV_R: number | null;
}

export interface V4OrderFlowMicrostructure {
  status: 'OK' | 'STALE' | 'UNKNOWN';
  venue: V4VenueId;
  spreadBps: number | null;
  bidAskImbalance: number | null;
  imbalanceScore: number | null;
  takerBuySellRatio: number | null;
  cvdDelta: number | null;
  wallNote: string | null;
  rpiCaveat: string;
  updatedAt: number | null;
  ageSec: number | null;
}

export interface V4AlternativeCandidate {
  symbol: string;
  decision: 'LONG' | 'SHORT';
  tradeClass: V4TradeClass;
  confidence: number;
  netRR: number;
  regime: MarketRegime;
  htfAligned: boolean;
  rankScore: number;
  reasonSummary: string;
  riskCleared: boolean;
}

export interface V4ExecutionAgentSnapshot {
  signalId: string;
  snapshotId: string;
  inputHash: string;
  configHash: string;
  invariantCoreHash: string;
  symbol: string;
  timeframe: Timeframe;
  mode: 'ADVISOR';
  asOfUTC: string;
  generatedAt: number;
  closedBarCount: number;
  targetClosedBars: number;
  historyStatus: 'OK_500' | 'INSUFFICIENT_HISTORY';
  isPreviewBarPresent: boolean;
  dataQuality: number;
  coveragePct: number;
  nActive: number;
  nEffCorr: number | null;
  degradedLayers: string[];
  eventRisk: {
    active: boolean;
    eventLabel: string | null;
    minutesDelta: number | null;
  };
  causalRegime: V4CausalRegime;
  legacyRegime: MarketRegime;
  htfAlignmentLabel: string;
  htfAligned: boolean;
  decision: V4Decision;
  decisionState: V4DecisionState;
  tradeClass: V4TradeClass;
  playbookId: V4PlaybookId;
  playbookLabel: string;
  entryLocationState: V4EntryLocationState;
  levelZones: V4LevelZone[];
  nearestSupportZone: V4LevelZone | null;
  nearestResistanceZone: V4LevelZone | null;
  triggerDescription: string;
  confirmationDescription: string;
  entryZone: [number, number] | null;
  referencePrice: number;
  change24h: number | null;
  orderStyle: V4OrderStyle;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  invalidationText: string;
  validUntilUTC: string;
  executionCost: V4ExecutionCostBreakdown;
  riskPct: number;
  maxRiskCapPct: number;
  riskAmountUsdt: number;
  estimatedQty: number | null;
  recommendedLeverageRange: string;
  portfolioImpact: {
    activePositionsCount: number;
    openRiskPct: number;
    correlatedSymbols: string[];
    riskReducedOrBlocked: boolean;
    note: string;
  };
  signalStrength: number;
  setupQuality: number;
  entryQuality: number;
  pCal: number | null;
  pCalCI: [number, number] | null;
  calibrationLabel: string;
  waitReasons: V4WaitReasonCode[];
  vetoCodes: string[];
  crossVenue: {
    venues: V4VenueSnapshot[];
    medianClose: number | null;
    maxDivergenceBps: number | null;
    sanityStatus: 'UYUMLU' | 'SAPMA_VAR' | 'YETERSİZ';
    divergenceAlert: boolean;
    note: string;
  };
  orderFlow: V4OrderFlowMicrostructure;
  gates: CommanderV3GateItem[];
  mtfSummary: {
    tf: Timeframe;
    direction: TrendDirection;
    score: number;
    confidence: number;
    regime: string;
  }[];
  oscillators: {
    rsi: number;
    adx: number;
    choppiness: number;
    rvol: number;
    stcValue: number;
    stcZone: string;
    qqeHist: number;
    qqeZone: string;
    tdiVbQuality: string;
  };
  geometrySummary: {
    patternLabel: string;
    fibStatus: string;
    goldenZoneBottom: number | null;
    goldenZoneTop: number | null;
    pivotPrice: number | null;
    r1Price: number | null;
    s1Price: number | null;
    poc: number | null;
    confirmCount: number;
    conflictCount: number;
  };
  pattern500Summary: {
    lookbackBars: number;
    formationsCount: number;
    topFormations: { name: string; stage: string; direction: string; confidence: number }[];
    structureHeadline: string;
  };
  alternatives: V4AlternativeCandidate[];
  deterministicExplanation: {
    headline: string;
    decisionExplanation: string;
    supportingReasons: string[];
    risks: string[];
    conflicts: string[];
    dataWarnings: string[];
    nextRequiredTrigger: string;
    plainLanguageSummary: string;
    temporalAnalysis: {
      shortTerm: AiTemporalItem;
      mediumTerm: AiTemporalItem;
      longTerm: AiTemporalItem;
    };
    indicatorSynthesis: string;
    fibonacciAndStructure: string;
    macroAndWhaleImpact: string;
    actionPlan: string;
  };
}

export interface V4LlmExplanation {
  available: boolean;
  aiOfflineReason?: string | null;
  model: string;
  validatedDecision: V4Decision;
  downgradeRecommended: boolean;
  downgradeReason: string | null;
  headline: string;
  decisionExplanation: string;
  supportingReasons: string[];
  risks: string[];
  conflicts: string[];
  dataWarnings: string[];
  positionAdviceExplanation: string;
  plainLanguageSummary: string;
  nextRequiredTrigger: string;
  temporalAnalysis: {
    shortTerm: AiTemporalItem;
    mediumTerm: AiTemporalItem;
    longTerm: AiTemporalItem;
  };
  indicatorSynthesis: string;
  fibonacciAndStructure: string;
  macroAndWhaleImpact: string;
  actionPlan: string;
}

export type PositionGuardianAction =
  | 'HOLD'
  | 'TIGHTEN_STOP'
  | 'PARTIAL_TAKE_PROFIT'
  | 'CLOSE'
  | 'EMERGENCY_CLOSE'
  | 'REVIEW';

export interface PositionGuardianAdvice {
  action: PositionGuardianAction;
  actionLabelTr: string;
  urgency: 'INFO' | 'WARNING' | 'CRITICAL';
  closePct: number | null;
  newStop: number | null;
  reasonCodes: string[];
  alerts: string[];
  explanation: string;
  planStillValid: boolean;
  pnlR: number | null;
  pnlPct: number | null;
  pnlQuote: number | null;
  priceType: 'MARK' | 'LAST';
  venue: V4VenueId;
  sourceTimestamp: number;
  dataAgeSec: number | null;
  disclaimer: string;
}

export interface ManualPositionRecord {
  positionId: string;
  signalId: string;
  symbol: string;
  timeframe: Timeframe;
  direction: 'AL' | 'SAT';
  venue: V4VenueId;
  entryPrice: number;
  entryPriceTag: 'USER_FILL_PRICE' | 'REFERENCE_NOT_EXECUTION_PRICE';
  quantity: number | null;
  leverage: number | null;
  marginUsdt: number | null;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  invalidationText: string;
  strategyVersion: string;
  configHash: string;
  manual: true;
  verificationStatus: 'MANUAL_UNVERIFIED';
  status: 'MONITORING' | 'EXIT_ADVISED' | 'USER_PAUSED' | 'USER_CONFIRMED_CLOSED';
  createdAt: number;
  updatedAt: number;
  closedAt?: number | null;
  exitPrice?: number | null;
  realizedPnlR?: number | null;
  realizedPnlPct?: number | null;
  lastObservedPrice?: number | null;
  lastPriceType?: 'MARK' | 'LAST' | null;
  lastPriceSource?: string | null;
  lastPriceAt?: number | null;
  lastPriceAgeSec?: number | null;
  guardianAdvice?: PositionGuardianAdvice | null;
}

export interface V4ExecutionReport {
  symbol: string;
  timeframe: Timeframe;
  generatedAt: number;
  snapshot: V4ExecutionAgentSnapshot;
  llm: V4LlmExplanation;
}

// =============================================================================
// NEXUS AGENT — AI AL/SAT AJANI (Lifecycles, Risk Governor, Funnel & Exchange)
// =============================================================================

export type AgentLifecycleState = 'İZLE' | 'HAZIR' | 'GİRİŞ' | 'AKTİF' | 'ÇIKIŞ' | 'SOĞUMA';

export type AgentExecutionMode = 'DANIŞMAN' | 'PAPER' | 'YARI_OTO' | 'OTO';

export type AgentTradeMode = 'SCALP' | 'SWING';

export type AgentEntryType = 'LIMIT' | 'MARKET' | 'LADDER';

export interface AgentLastChange {
  at: number;
  barTime: number;
  fromState: AgentLifecycleState;
  toState: AgentLifecycleState;
  why: string;
}

export interface AgentCoinLifecycleRecord {
  key: string; // `${symbol}|${timeframe}`
  symbol: string;
  timeframe: Timeframe;
  state: AgentLifecycleState;
  side: 'LONG' | 'SHORT' | 'BEKLE';
  mode: AgentTradeMode;
  emaScore: number;
  rawScore: number;
  oppositeCloseCount: number;
  lastClosedBarTime: number;
  cooldownRemainingBars: number;
  validUntilMs: number;
  lastChange: AgentLastChange;
  flipTimestamps24h: number[];
  jumpWarning: string | null;
}

export interface AgentFamilyVote {
  family: string;
  direction: 'LONG' | 'SHORT' | 'NÖTR';
  score: number;
  detail: string;
}

export interface AgentVisualSecondOpinion {
  verdict: 'UYUŞUYOR' | 'ÇELİŞİYOR' | 'BELİRSİZ';
  detectedNames: string[];
  note: string;
  checkedAt: number;
  model?: string;
}

export interface AgentTradeCall {
  id: string;
  asOfUTC: string;
  symbol: string;
  timeframe: Timeframe;
  side: 'LONG' | 'SHORT' | 'BEKLE';
  mode: AgentTradeMode;
  state: AgentLifecycleState;
  entryZone: [number, number];
  entryPrice: number;
  entryType: AgentEntryType;
  stop: number;
  targets: { label: string; price: number; pct: number }[];
  leverage: number;
  maxSafeLeverage: number;
  liqPrice: number | null;
  liqDistPct: number | null;
  stopDistPct: number;
  riskPct: number;
  maxLossUSD: number;
  positionSizeUsd: number;
  score: number;
  emaScore: number;
  calibratedP: number | null;
  ciP: [number, number] | null;
  netRR: number;
  netEV_R: number;
  validUntilMs: number;
  expectedDuration: string;
  invalidation: string;
  reasons: string[];
  risks: string[];
  conflicts: string[];
  familyVotes: AgentFamilyVote[];
  nEff: number;
  patterns: { name: string; qScore: number; stage: string; direction: string }[];
  visualSecondOpinion?: AgentVisualSecondOpinion | null;
  regime: string;
  htfBias: string;
  dataQuality: number;
  degradedLayers: string[];
  vetoReasons: string[];
  lastChange: AgentLastChange;
  flipRate24h: number;
  jumpWarning: string | null;
  strategyVersion: string;
  configHash: string;
  inputHash: string;
  aiOnline: boolean;
  rankScore: number;
}

export interface AgentFunnelResult {
  universeCount: number;
  stage0Count: number;
  stage1Count: number;
  stage2Count: number;
  opportunities: AgentTradeCall[];
  scannedAt: number;
  aiOnline: boolean;
}

export interface AgentExchangeOrder {
  id: string;
  tradeCallId: string;
  symbol: string;
  timeframe: Timeframe;
  side: 'LONG' | 'SHORT';
  mode: AgentExecutionMode;
  tradeMode: AgentTradeMode;
  entryType: AgentEntryType;
  entryPrice: number;
  ladderTranches?: { price: number; pct: number; filled: boolean }[];
  stopLoss: number;
  initialStopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  leverage: number;
  marginUsdt: number;
  notionalUsdt: number;
  liqPrice: number | null;
  trailingActive: boolean;
  partialTp1Done: boolean;
  status: 'PENDING_CONFIRM' | 'OPEN' | 'CLOSED' | 'CANCELLED';
  createdAt: number;
  updatedAt: number;
  closedAt?: number | null;
  exitPrice?: number | null;
  realizedPnlUsd?: number | null;
  realizedPnlR?: number | null;
  closeReason?: string | null;
}

export interface AgentGuardianEval {
  positionId: string;
  symbol: string;
  action: 'TUT' | 'STOP_SIKI' | 'KISMI_KAR' | 'CIK' | 'TERS_DONUS';
  urgency: 'BİLGİ' | 'DİKKAT' | 'ACİL';
  priorityStep:
    | 'INVALIDATION'
    | 'LIQ_SAFETY'
    | 'TARGETS_TRAILING'
    | 'EXHAUSTION'
    | 'NO_MARTINGALE'
    | 'TIME_STOP'
    | 'EVENT_RISK'
    | 'MACRO_SHIFT'
    | 'HEALTHY';
  newStop: number | null;
  closePct: number | null;
  reasonCodes: string[];
  explanation: string;
  planStillValid: boolean;
  martingaleWarning: string | null;
  pnlR: number;
  pnlPct: number;
  pnlUsd: number;
  liqDistancePct: number | null;
  liqToStopRatio: number | null;
  nextCheck: string;
}

export interface AgentJournalRecord {
  id: string;
  eventId: string;
  symbol: string;
  timeframe: Timeframe;
  mode: AgentTradeMode;
  side: 'LONG' | 'SHORT';
  source: 'PAPER' | 'ADVISOR' | 'YARI_OTO' | 'OTO';
  entryPrice: number;
  exitPrice: number;
  pnlR: number;
  pnlPct: number;
  pnlUsd: number;
  closedAt: number;
  reason: string;
  playbookOrPattern?: string;
}

export interface AgentExecutionSafetyConfig {
  mode: AgentExecutionMode;
  autoEnabled: boolean;
  killSwitchActive: boolean;
  maxDailyLossPct: number;
  maxConcurrentPositions: number;
  ladderEnabled: boolean;
  trailingEnabled: boolean;
}

// =============================================================================
// QUANT INTELLIGENCE MASTER v2 — Deterministic Watch-Mode Engine Types
// =============================================================================

export type QuantProfile = 'scalp' | 'intraday' | 'swing';
export type QuantMarketType = 'futures' | 'spot' | 'dex';
export type QuantTimeframe =
  | '1m'
  | '3m'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '2h'
  | '4h'
  | '6h'
  | '12h'
  | '1d'
  | '1w';

export type QuantDecisionEnum =
  | 'STRONG BUY'
  | 'BUY'
  | 'WAIT'
  | 'SELL'
  | 'STRONG SELL'
  | 'NO TRADE';

export type QuantSignalState =
  | 'CANDIDATE'
  | 'CONFIRMED'
  | 'ACTIVE'
  | 'TARGET'
  | 'STOP'
  | 'EXPIRED'
  | 'INVALIDATED';

export type QuantRegime =
  | 'TREND_UP'
  | 'TREND_DOWN'
  | 'RANGE'
  | 'COMPRESSION'
  | 'EXPANSION'
  | 'UNCLEAR';

export type QuantSetupKind =
  | 'Trend pullback'
  | 'Breakout ve retest'
  | 'Sweep dönüşü'
  | 'Range dönüşü';

export type QuantSubViewKey =
  | 'MARKET_DECISION'
  | 'TEMPORAL_ANALYSIS'
  | 'INDICATOR_INTELLIGENCE'
  | 'BUY_SELL_ZONES'
  | 'MARKET_STRUCTURE'
  | 'HISTORICAL_REPLAY'
  | 'DECISION_EVIDENCE'
  | 'PREDICTION_CALIBRATION'
  | 'DATA_HEALTH';

export type QuantDataCatalogStatus = 'USED' | 'CONTEXT' | 'EXCLUDED';

export interface QuantDataCatalogEntry {
  family: string;
  provider: string;
  fields: string;
  cadence: string;
  historyDepth: string;
  latencyInfo: string;
  qualityScore: number; // 0..1
  status: QuantDataCatalogStatus;
  usageNote: string;
  unavailableBehavior: string;
  isStale: boolean;
  availableAtUtc: string | null;
}

export interface QuantGateResult {
  id:
    | 'DATA'
    | 'SPREAD'
    | 'LIQUIDITY'
    | 'REGIME'
    | 'RISK_REWARD'
    | 'FRESHNESS'
    | 'VALIDATION'
    | 'MANIPULATION'
    | 'EVENT';
  label: string;
  status: 'PASS' | 'FAIL' | 'NOT_EVALUATED' | 'UNKNOWN';
  reasonCode: string;
  detail: string;
  thresholdText: string;
  observedText: string;
}

export interface QuantIndicatorMetric {
  id: string;
  name: string;
  family: 'Trend' | 'Momentum' | 'Volatility' | 'Volume';
  timeframe: QuantTimeframe;
  formulaNote: string;
  initAndWarmup: string;
  warmupReady: boolean;
  value: number | null;
  prevValue: number | null;
  delta: number | null;
  rocPct: number | null;
  acceleration: number | null;
  atrNormalizedSlope: number | null;
  percentile500: number | null;
  direction: 'UP' | 'DOWN' | 'FLAT';
  signalState: string;
  signalAgeBars: number;
  trail1_3_5_10_20: [number | null, number | null, number | null, number | null, number | null];
}

export interface QuantTemporalQuestionAnswer {
  id: string;
  question: string;
  verdict: 'EVET' | 'HAYIR' | 'KISMİ' | 'VERİ YOK';
  numericEvidence: string;
  detail: string;
}

export interface QuantTemporalSessionStats {
  dayOfWeekTr: string;
  utcHourBucket: string;
  sampleCount: number;
  avgClosedReturnPct: number | null;
  status: 'CONTEXT_ONLY';
  note: string;
}

export interface QuantZone {
  id: string;
  kind: 'DEMAND' | 'SUPPLY' | 'SUPPORT' | 'RESISTANCE';
  sourceType: 'VERIFIED_PIVOT_CLUSTER' | 'LIVE_POTENTIAL_REVERSAL';
  low: number;
  high: number;
  mid: number;
  touches: number;
  volumeWeight: number;
  htfSupported: boolean;
  ageBars: number;
  invalidationPrice: number;
  confirmedTimeUtc: string;
  note: string;
}

export interface QuantPivotPoint {
  kind: 'HIGH' | 'LOW';
  structureTag: 'HH' | 'HL' | 'LH' | 'LL' | 'EQH' | 'EQL';
  price: number;
  barIndex: number;
  pivotTimeSec: number;
  pivotTimeUtc: string;
  confirmedIndex: number;
  confirmedTimeSec: number;
  confirmedTimeUtc: string;
}

export interface QuantStructureEvent {
  type:
    | 'BOS_UP'
    | 'BOS_DOWN'
    | 'CHOCH_UP'
    | 'CHOCH_DOWN'
    | 'LIQUIDITY_SWEEP_HIGH'
    | 'LIQUIDITY_SWEEP_LOW'
    | 'FAILED_BREAKOUT_UP'
    | 'FAILED_BREAKOUT_DOWN'
    | 'RETEST_HOLD'
    | 'RANGE_EXPANSION'
    | 'TREND_EXHAUSTION'
    | 'ACCUMULATION_CANDIDATE'
    | 'DISTRIBUTION_CANDIDATE'
    | 'MEAN_REVERSION_CANDIDATE';
  label: string;
  levelPrice: number;
  eventTimeSec: number;
  eventTimeUtc: string;
  confirmedTimeUtc: string;
  barIndex: number;
}

export interface QuantTimeframeSnapshot {
  timeframe: QuantTimeframe;
  role: 'TREND' | 'SETUP' | 'TRIGGER';
  weight: number;
  closedBarsCount: number;
  hasProvisionalOpenBar: boolean;
  lastClosedTimeUtc: string | null;
  isStale: boolean;
  staleReason: string | null;
  regime: QuantRegime;
  bias: 'BUY' | 'SELL' | 'NEUTRAL';
  score: number | null; // -100..+100
  adx: number | null;
  rsi14: number | null;
  ema9_21State: string;
  macdHist: number | null;
  bbWidthPctRank: number | null;
  rvol: number | null;
}

export interface QuantFamilyVote {
  family: 'Structure' | 'Trend' | 'Momentum' | 'Volume/Flow' | 'Context';
  weight: number; // 30, 25, 20, 20, 5
  rawScore: number | null; // -1..+1
  weightedContribution: number;
  mandatory: boolean;
  available: boolean;
  detail: string;
}

export interface QuantDecisionSchema {
  signal_id: string;
  algo_version: string;
  config_hash: string;
  data_hash: string;
  symbol: string;
  exchange: string;
  market_type: QuantMarketType;
  profile: QuantProfile;
  decision_time_utc: string;
  decision: QuantDecisionEnum;
  state: QuantSignalState;
  reason_codes: string[];
  score: number | null;
  validated_probability: number | null;
  setup: QuantSetupKind | null;
  regime: QuantRegime;
  entry_zone: [number, number] | null;
  stop: number | null;
  targets: number[] | null;
  net_rr: number | null;
  expires_at_utc: string | null;
  timeframe_alignment: {
    trend_bias: 'BUY' | 'SELL' | 'NEUTRAL';
    setup_bias: 'BUY' | 'SELL' | 'NEUTRAL';
    trigger_bias: 'BUY' | 'SELL' | 'NEUTRAL';
    aligned: boolean;
    countertrend: boolean;
    matrix: QuantTimeframeSnapshot[];
  };
  evidence_for: string[];
  evidence_against: string[];
  contradictions: string[];
  invalidation_conditions: string[];
  what_would_change_decision: string[];
  data_freshness: {
    overall_ok: boolean;
    stale_feeds: string[];
    primary_tf: QuantTimeframe;
    primary_last_closed_utc: string | null;
    provisional_open_bar_present: boolean;
    age_seconds: number | null;
    cross_venue_divergence_bps: number | null;
  };
}

export interface QuantWalkForwardBenchmark {
  name: string;
  trades: number;
  netReturnPct: number;
  expectancyR: number | null;
  sharpe: number | null;
  maxDrawdownPct: number;
}

export interface QuantSetupValidationRow {
  setup: QuantSetupKind;
  oosTrades: number;
  precisionPct: number | null;
  recallPct: number | null;
  winRatePct: number | null;
  profitFactor: number | null;
  expectancyR: number | null;
  bootstrap95LowerR: number | null;
  maxDrawdownPct: number | null;
  sharpe: number | null;
  sortino: number | null;
  deflatedSharpe: number | null;
  avgR: number | null;
  medianHoldBars: number | null;
  falseReversalPct: number | null;
  avgSignalLagBars: number | null;
  netReturnAfterCostsPct: number | null;
  avgMfeR: number | null;
  avgMaeR: number | null;
  positiveWindowsPct: number | null;
  status: 'VALIDATED' | 'VALIDATION FAILED' | 'NOT ENOUGH VALIDATION DATA';
  reason: string;
}

export interface QuantCalibrationReport {
  status: 'CALIBRATED' | 'SHADOW_LOGGING' | 'NOT_ENOUGH_VALIDATION_DATA';
  resolvedOosSamples: number;
  requiredOosForValidation: number; // 100
  requiredOosForProbability: number; // 300
  brierScore: number | null;
  baselineBrier: number | null;
  reliabilityBins: {
    rangeLabel: string;
    count: number;
    predictedPct: number;
    empiricalWinPct: number;
  }[];
  benchmarks: QuantWalkForwardBenchmark[];
  setupRows: QuantSetupValidationRow[];
  survivorshipBiasNote: string;
  holdoutNote: string;
  shadowSignalCount: number;
}

export interface QuantReplayPoint {
  barIndex: number;
  decisionTimeSec: number;
  decisionTimeUtc: string;
  closePrice: number;
  decision: QuantDecisionSchema;
  forwardOutcome: {
    status: 'TARGET_HIT' | 'STOP_HIT' | 'EXPIRED' | 'UNRESOLVED' | 'NOT_TRIGGERED';
    entryFillPrice: number | null;
    exitPrice: number | null;
    grossR: number | null;
    costR: number | null;
    netR: number | null;
    holdingBars: number | null;
    mfeR: number | null;
    maeR: number | null;
    subTfResolutionNote: string;
  };
}

export interface QuantWatchlistScanRow {
  symbol: string;
  marketType: QuantMarketType;
  profile: QuantProfile;
  decision: QuantDecisionEnum;
  state: QuantSignalState;
  score: number | null;
  netRr: number | null;
  setup: QuantSetupKind | null;
  regime: QuantRegime;
  correlationGroup: 'BTC_BETA' | 'ETH_ECO' | 'SOL_L1' | 'MEME_HIGH_BETA' | 'ALT_MAJOR';
  validatedExpectancyR: number | null;
  reasonCodes: string[];
  decisionTimeUtc: string;
  price: number;
}

export interface QuantAnalysisBundle {
  schema: QuantDecisionSchema;
  gates: QuantGateResult[];
  families: QuantFamilyVote[];
  dataCatalog: QuantDataCatalogEntry[];
  indicators: QuantIndicatorMetric[];
  temporalQuestions: QuantTemporalQuestionAnswer[];
  sessionStats: QuantTemporalSessionStats[];
  zones: QuantZone[];
  pivots: QuantPivotPoint[];
  structureEvents: QuantStructureEvent[];
  calibration: QuantCalibrationReport;
  closedBarsCount: number;
  isProvisionalPresent: boolean;
  provisionalClose: number | null;
  provisionalNote: string | null;
  computeDurationMs: number;
}

export interface TfDirectionSignal {
  tf: Timeframe;
  signal: 'AL' | 'SAT' | 'NÖTR';
  score: number;
}

export interface CommanderTrackedTrade {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  timeframe: Timeframe;
  marketType?: 'SPOT' | 'PERP_RESEARCH';
  entryPrice: number;
  tp1: number;
  tp2: number | null;
  stopLoss: number;
  confidence: number;
  riskPct: number;
  status: 'OPEN' | 'TP1_HIT' | 'STOP_HIT' | 'CLOSED';
  createdAt: number;
  lastPrice: number;
  lastCheckedAt: number;
  tp1ApproachingWarned?: boolean;
  tp1HitNotified?: boolean;
  stopApproachingWarned?: boolean;
  stopHitNotified?: boolean;
  note?: string;
}




