import { IndicatorParams, LayerWeights, TfDirectionSignal, Timeframe } from '../types/nexus';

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
  activeTimeframe?: Timeframe;
  finalClass?: string;
  action?: 'AL' | 'SAT' | 'BEKLE';
  netDirectionalEdge?: number;
  htfAligned?: boolean;
  htfDir4H?: 'AL' | 'SAT' | 'NÖTR';
  htfDir1D?: 'AL' | 'SAT' | 'NÖTR';
}

export type AiCalibrationGoalPreset =
  | 'BALANCED'
  | 'REDUCE_FALSE_SIGNALS'
  | 'TREND_FOCUS'
  | 'SCALP_FAST'
  | 'CRASH_PROTECTION';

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
  auditHistory: Array<{
    at: string;
    source: string;
    symbol: string;
    timeframe: string;
    noteTr: string;
    confidenceThreshold: number;
  }>;
}

export function getCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)borsa26_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    const csrf = getCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  const res = await fetch(url, {
    ...init,
    credentials: 'same-origin',
    headers,
  });

  if (res.status === 401) {
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
      window.location.replace('/login');
    }
    throw new Error('Oturum süresi doldu. Lütfen tekrar giriş yapın.');
  }

  const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `API hatası (${res.status})`);
  }
  return data;
}

export interface AuthSessionStatus {
  ok: boolean;
  authRequired: boolean;
  authenticated: boolean;
  weakPasswordWarning?: boolean;
  expiresAt?: number;
}

export function fetchAuthSession(): Promise<AuthSessionStatus> {
  return apiFetch<AuthSessionStatus>('/api/auth/session');
}

export function logoutSession(): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
}

export function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; newHash: string; note: string }> {
  return apiFetch('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export interface AiStatusResponse {
  ok: boolean;
  freeOnly: boolean;
  maxCostUsd: number;
  providers: Array<{
    id: string;
    label: string;
    keyConfigured: boolean;
    activeModel: string;
    allowlistedModels: string[];
    freeVerifiedAt: string;
    pricingEvidenceUrl: string;
    notes: string;
  }>;
  disabledProviders: Array<{
    id: string;
    label: string;
    reason: string;
    evidenceUrl: string;
  }>;
  budget: {
    dailyDateUtc: string;
    dailyCallsUsed: number;
    dailyCallLimit: number;
    minuteCallsUsed: number;
    rpmLimit: number;
    circuits: Record<string, { state: string; lastError: string | null; callsToday: number }>;
  };
}

export function fetchAiStatus(): Promise<AiStatusResponse> {
  return apiFetch<AiStatusResponse>('/api/ai/v1/status');
}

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
  classification: 'ACTIONABLE_RESEARCH' | 'WATCH' | 'VETOED' | 'DATA_MISSING';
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
  topFormation?: string | null;
  topFormationDirection?: 'AL' | 'SAT' | 'NÖTR' | null;
  indicatorSummaryTr?: string;
  macroAlignmentTr?: string;
  scalpHoldTr?: string;
  cautionNote?: string | null;
  riskPct?: number;
  stopRiskPct?: number | null;
  tfSignals?: TfDirectionSignal[];
  plan: {
    direction: 'LONG' | 'SHORT' | 'NO_TRADE';
    entryLow: number | null;
    entryHigh: number | null;
    trigger: string;
    stop: number | null;
    tp1: number | null;
    tp2: number | null;
    tp3: number | null;
    grossRR: number | null;
    netRR: number | null;
    expectedValueR: number | null;
    probabilityInterval: string | null;
    calibrationStatus: 'CALIBRATED' | 'UNCALIBRATED';
    invalidation: string;
    costBreakdown: string;
    expiry: string;
  };
}

export interface ScanJobResult {
  jobId: string;
  mode: 'SCALP' | 'DAY' | 'SWING' | 'REVERSAL';
  marketType: 'SPOT' | 'PERP_RESEARCH';
  timeframe: Timeframe;
  status: string;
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

export function runAiScan(
  mode: 'SCALP' | 'DAY' | 'SWING' | 'REVERSAL',
  limit = 5,
  marketType: 'SPOT' | 'PERP_RESEARCH' = 'SPOT'
): Promise<{ ok: boolean; scan: ScanJobResult }> {
  return apiFetch('/api/ai/v1/scan', {
    method: 'POST',
    body: JSON.stringify({ mode, limit, marketType }),
  });
}

export interface CommanderChatResponse {
  ok: true;
  intent: string;
  timeframeReason: string;
  decisionTimeframe: Timeframe;
  triggerTimeframe: Timeframe;
  htfTimeframes: Timeframe[];
  marketType: 'SPOT' | 'PERP_RESEARCH';
  snapshot: {
    id: string;
    symbol: string;
    venue: string;
    marketType: 'SPOT' | 'PERP_RESEARCH';
    timeframe: Timeframe;
    price: number;
    change24hPct: number | null;
    closedRvol: number | null;
    openCandleRvolPreview: number | null;
    dataQualityScore: number;
    classification: 'ACTIONABLE_RESEARCH' | 'WATCH' | 'VETOED' | 'DATA_MISSING';
    asOf: string;
    expiresAt: string;
    vetoes: string[];
    evidence: Array<{
      id: string;
      family: string;
      metric: string;
      source: string;
      observedAt: string;
      field: string;
      value: number | string | null;
      unit?: string;
      direction: string;
      freshness: string;
      status: string;
      isProxy: boolean;
      interpretation: string;
    }>;
    missing: string[];
    plan: ScanCandidate['plan'];
    confidence?: number;
    riskPct?: number;
    stopRiskPct?: number | null;
    tfSignals?: TfDirectionSignal[];
    derivatives: {
      fundingRate: number | null;
      fundingZScore: number | null;
      fundingSampleSize: number;
      openInterest: number | null;
      openInterestDeltaPct: number | null;
      longShortRatio: number | null;
      takerBuySellRatio: number | null;
      basisPct: number | null;
      missing: string[];
    };
    macroContext: {
      fearGreedValue: number | null;
      fearGreedLabel: string;
      btcDominancePct: number | null;
      btcDomFuturesIndex: number | null;
      ethBtcPrice: number | null;
      marketTone: string;
      rotationState: string;
      horizons?: {
        fourHour?: { direction: string; note: string };
        daily?: { direction: string; note: string };
        weekly?: { direction: string; note: string };
        monthly?: { direction: string; note: string };
      };
    };
  };
  scan: ScanJobResult | null;
  comparison: Array<{
    symbol: string;
    price: number;
    timeframe: Timeframe;
    classification: string;
    finalClass: string;
    unifiedScore: number;
    grossRR: number | null;
    netRR: number | null;
    closedRvol: number | null;
    vetoes: string[];
  }> | null;
  agentReports: Array<{
    agent: string;
    role: string;
    verdict: string;
    detail: string;
  }>;
  narrative: {
    snapshotId: string;
    candidateId: string | null;
    decision: string;
    summaryTr: string;
    bullishEvidenceIds: string[];
    bearishEvidenceIds: string[];
    conditionalTriggerTr: string;
    invalidationTr: string;
    alternativeScenarioTr: string;
    limitations: string[];
  };
  provider: {
    id: string;
    label: string;
    model: string;
    usedFallback: boolean;
    fallbackBadge: string | null;
    cached: boolean;
    latencyMs: number;
  };
  calibrationUpdate?: {
    version: number;
    learningCount: number;
    source: string;
    confidenceThreshold: number;
    weights: LayerWeights;
    indicatorParams: IndicatorParams;
    noteTr: string;
  };
  paperOnly: true;
}

export function sendCommanderChat(payload: {
  message: string;
  symbol?: string;
  activeSymbol?: string;
  timeframe?: Timeframe;
  activeTimeframe?: Timeframe;
  explicitMarketType?: 'SPOT' | 'PERP_RESEARCH';
  mode?: 'SCALP' | 'DAY' | 'SWING' | 'REVERSAL';
  positionId?: string;
  clientContext?: ClientEngineContext;
}): Promise<CommanderChatResponse> {
  return apiFetch('/api/ai/v1/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchAiCalibration(): Promise<{ ok: boolean; profile: AiCalibrationProfile }> {
  return apiFetch('/api/ai/v1/calibration');
}

export function runAiCalibrationRequest(payload: {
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
  retrospectiveAudit?: import('../engine/retrospectiveAudit').RetrospectiveAuditReport | null;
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
}): Promise<{
  ok: boolean;
  profile: AiCalibrationProfile;
  provider: { id: string; label: string; model: string; usedFallback: boolean; errorNoticeTr?: string | null };
}> {
  return apiFetch('/api/ai/v1/calibrate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function applyAiCalibrationProfileRequest(payload: {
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
}): Promise<{ ok: boolean; profile: AiCalibrationProfile }> {
  return apiFetch('/api/ai/v1/calibration/apply', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function resetAiCalibrationRequest(): Promise<{ ok: boolean; profile: AiCalibrationProfile }> {
  return apiFetch('/api/ai/v1/calibration/reset', {
    method: 'POST',
  });
}

export interface PositionRecord {
  id: string;
  symbol: string;
  marketType: 'SPOT' | 'PERP_RESEARCH';
  side: 'LONG' | 'SHORT';
  mode: 'MANUAL' | 'PAPER';
  status: 'OPEN' | 'CLOSED';
  initialQuantity: number;
  remainingQuantity: number;
  avgEntryPrice: number;
  totalEntryFeeUsdt: number;
  realizedPnlUsdt: number;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export function fetchPositions(): Promise<{ ok: boolean; positions: PositionRecord[] }> {
  return apiFetch('/api/ai/v1/positions');
}

export function createPosition(payload: {
  symbol: string;
  marketType: 'SPOT' | 'PERP_RESEARCH';
  side: 'LONG' | 'SHORT';
  mode: 'MANUAL' | 'PAPER';
  quantity: number;
  entryPrice: number;
  stopLoss?: number | null;
  tp1?: number | null;
  tp2?: number | null;
  note?: string;
}): Promise<{ ok: boolean; position: PositionRecord }> {
  return apiFetch('/api/ai/v1/positions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function reviewPosition(id: string, timeframe: Timeframe): Promise<{
  ok: boolean;
  review: {
    positionId: string;
    symbol: string;
    currentPrice: number;
    avgEntryPrice: number;
    remainingQuantity: number;
    unrealizedPnlUsdt: number;
    pnlPct: number;
    stopBreached: boolean;
    thesisBroken: boolean;
    recommendation: string;
    explanation: string;
    asOf: string;
  };
}> {
  return apiFetch(`/api/ai/v1/positions/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    body: JSON.stringify({ timeframe }),
  });
}

export function updatePosition(
  id: string,
  patch: { closeQuantity?: number; closePrice?: number; stopLoss?: number | null }
): Promise<{ ok: boolean; position: PositionRecord }> {
  return apiFetch(`/api/ai/v1/positions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function fetchPerformance(): Promise<{
  ok: boolean;
  performance: {
    paper: { count: number; wins: number; winRatePct: number | null; totalRealizedPnlUsdt: number; sampleWarning: string | null };
    manual: { count: number; wins: number; winRatePct: number | null; totalRealizedPnlUsdt: number; sampleWarning: string | null };
    openCount: number;
  };
}> {
  return apiFetch('/api/ai/v1/performance');
}
