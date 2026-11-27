import { Timeframe } from '../types/nexus';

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
}): Promise<CommanderChatResponse> {
  return apiFetch('/api/ai/v1/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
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
