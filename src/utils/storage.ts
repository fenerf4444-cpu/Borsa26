import {
  AgentCoinLifecycleRecord,
  AgentExchangeOrder,
  AgentExecutionSafetyConfig,
  AgentJournalRecord,
  AiAnalysisReport,
  AppSettings,
  CommanderTrackedTrade,
  GlobalCalibrationSummary,
  LayerWeights,
  ManualPositionRecord,
  PriceAlertItem,
  ProbabilityCalibrationModel,
  ScannerCoinRow,
  SignalLockRecord,
  SignalNotificationRuleConfig,
  TrackedSignalRecord,
  V4ExecutionReport,
  VolumeBurstEvent,
} from '../types/nexus';
import { DEFAULT_FEATURE_FLAGS, NEXUS_CONFIG } from '../config/nexusConfig';

const KEYS = {
  SETTINGS: 'nexus_qe_settings_v2',
  THEME: 'nexus_qe_theme',
  WATCHLIST: 'nexus_qe_watchlist_v2',
  SCANNER_ROWS: 'nexus_qe_scanner_rows_v2',
  SCANNER_TS: 'nexus_qe_scanner_ts_v2',
  SCANNER_FILTERS: 'nexus_qe_scanner_filters_v2',
  SIGNAL_LEDGER: 'nexus_qe_signal_ledger_v2',
  SIGNAL_LOCKS: 'nexus_qe_signal_locks_v1',
  VOLUME_BURSTS: 'nexus_qe_volume_bursts_v1',
  GLOBAL_CALIBRATION: 'nexus_qe_global_calibration_v1',
  PROB_CALIBRATION: 'nexus_qe_prob_cal_v1',
  AI_REPORTS: 'nexus_qe_ai_reports_v1',
  V4_REPORTS: 'nexus_qe_v4_reports_v1',
  MANUAL_POSITIONS: 'nexus_qe_manual_positions_v1',
  PRICE_ALERTS: 'nexus_qe_price_alerts_v1',
  AGENT_LIFECYCLES: 'nexus_agent_lifecycles_v1',
  AGENT_ORDERS: 'nexus_agent_orders_v1',
  AGENT_JOURNAL: 'nexus_agent_journal_v1',
  AGENT_SAFETY: 'nexus_agent_safety_v1',
  SETTINGS_TS: 'nexus_qe_settings_ts_v1',
  COMMANDER_TRADES: 'nexus_qe_commander_trades_v1',
  COMMANDER_CHAT_HISTORY: 'nexus_qe_commander_chat_v1',
  COMMANDER_SCAN_RESULT: 'nexus_qe_commander_scan_v1',
};

export const DEFAULT_WEIGHTS: LayerWeights = {
  trendB: 28,
  momentumC: 30,
  volumeD: 22,
  derivativesE: 15,
  contextF: 18,
  whaleG: 12,
  orderFlowH: 10,
  onChainI: 8,
};

export const DEFAULT_ALERT_RULES: SignalNotificationRuleConfig = {
  enabled: true,
  directions: ['AL', 'SAT', 'TEPE', 'DİP'],
  timeframes: ['15m', '1h', '4h'],
  formations: ['ALL'],
  layers: ['ALL'],
  panels: ['ALL'],
  minConfidence: 70,
  scope: 'ACTIVE',
};

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  language: 'tr',
  proxyUrl: '',
  scanIntervalMin: 5,
  confidenceThreshold: 72,
  aggressiveness: 'BALANCED',
  accountBalanceUsdt: 1000,
  riskPerTradePct: NEXUS_CONFIG.risk.defaultRiskPct,
  mobileBottomNav: true,
  notificationsEnabled: false,
  vibrationEnabled: true,
  soundAlertsEnabled: true,
  strongSignalAlertsOnly: true,
  alertRules: { ...DEFAULT_ALERT_RULES },
  smartEntryEnabled: true,
  activeSymbol: 'BTCUSDT',
  activeTimeframe: '1h',
  subPanel1: 'COMPOSITE_REVERSAL',
  subPanel2: null,
  weights: { ...DEFAULT_WEIGHTS },
  indicatorParams: {
    nwBandwidth: 8.0,
    nwMultiplier: 2.75,
    atrMultiplier: 2.0,
    bub3Smoothing: 3,
    minBarsBetweenMarkers: 6,
  },
  featureFlags: { ...DEFAULT_FEATURE_FLAGS },
  calibrationLocked: false,
  overlays: {
    ema: false,
    supertrend: false,
    utBot: true,
    hullSuite: false,
    sslHybrid: false,
    avwap: false,
    keltner: false,
    nwEnvelope: false,
    bollinger: false,
    ichimoku: false,
    vwap: false,
    volumeProfile: false,
    supportResistance: true,
    fibonacci: false,
    trendlines: true,
    obFvg: false,
    orderBookWalls: false,
    tradePlan: false,
    markers: false,
    nqKernelFusion: false,
    nqUtFusionX: false,
    nqVectorTrend: false,
    nqStructureAtlas: false,
    nqCompressionCorridor: false,
    nqIchimokuFusion: false,
    utNadaraya: true,
    patternOverlay: true,
  },
};

export interface ScannerFilterState {
  direction: 'ALL' | 'AL' | 'SAT';
  minConfidence: number;
  minAlignment: number;
  regime: 'ALL' | 'TREND' | 'RANGE' | 'CHOP' | 'EXPANSION';
  confirmedOnly: boolean;
  earlyOnly: boolean;
  hasPattern: boolean;
  extremeFunding: boolean;
  watchlistOnly: boolean;
  search: string;
  preset:
    | 'STRONG_BUY'
    | 'STRONG_SELL'
    | 'LATEST_CONFIRMED'
    | 'HIGHEST_RR'
    | 'HIGHEST_ALIGNMENT'
    | 'DIP_CANDIDATES'
    | 'TOP_CANDIDATES';
}

export const DEFAULT_SCANNER_FILTERS: ScannerFilterState = {
  direction: 'ALL',
  minConfidence: 0,
  minAlignment: 0,
  regime: 'ALL',
  confirmedOnly: false,
  earlyOnly: false,
  hasPattern: false,
  extremeFunding: false,
  watchlistOnly: false,
  search: '',
  preset: 'STRONG_BUY',
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors cleanly
  }
}

export function loadSettings(): AppSettings {
  const saved = safeRead<Partial<AppSettings>>(KEYS.SETTINGS, {});
  let mergedOverlays = { ...DEFAULT_SETTINGS.overlays, ...(saved.overlays || {}) };
  try {
    if (localStorage.getItem('nexus_qe_overlay_v8_default') !== '1') {
      mergedOverlays = { ...DEFAULT_SETTINGS.overlays };
      localStorage.setItem('nexus_qe_overlay_v8_default', '1');
    }
    if (localStorage.getItem('nexus_qe_overlay_utnw_v1') !== '1') {
      const hasAnyActiveOverlay = Object.values(mergedOverlays).some(Boolean);
      if (hasAnyActiveOverlay || !saved.overlays) {
        mergedOverlays.utNadaraya = true;
        mergedOverlays.nqIchimokuFusion = false;
      }
      localStorage.setItem('nexus_qe_overlay_utnw_v1', '1');
    }
    if (localStorage.getItem('nexus_qe_overlay_trend_v1') !== '1') {
      const hasAnyActiveOverlay = Object.values(mergedOverlays).some(Boolean);
      if (hasAnyActiveOverlay || !saved.overlays) {
        mergedOverlays.trendlines = true;
        mergedOverlays.patternOverlay = true;
      }
      localStorage.setItem('nexus_qe_overlay_trend_v1', '1');
    }
  } catch {
    // ignore
  }
  const mergedWeights = { ...DEFAULT_WEIGHTS, ...(saved.weights || {}) };
  const mergedParams = { ...DEFAULT_SETTINGS.indicatorParams, ...(saved.indicatorParams || {}) };
  let mergedThreshold = saved.confidenceThreshold ?? DEFAULT_SETTINGS.confidenceThreshold;

  try {
    if (localStorage.getItem('nexus_qe_cal_v4') !== '1') {
      if (!saved.indicatorParams || saved.indicatorParams.atrMultiplier === 1.5) {
        mergedParams.atrMultiplier = 1.8;
      }
      if (!saved.indicatorParams || saved.indicatorParams.minBarsBetweenMarkers === 5) {
        mergedParams.minBarsBetweenMarkers = 6;
      }
      if (!saved.weights || saved.weights.trendB === 20) {
        mergedWeights.trendB = 25;
      }
      if (saved.confidenceThreshold === undefined || saved.confidenceThreshold === 70) {
        mergedThreshold = 68;
      }
      localStorage.setItem('nexus_qe_cal_v4', '1');
    }

    if (localStorage.getItem('nexus_qe_cal_v5') !== '1') {
      mergedParams.atrMultiplier = 2.0;
      mergedParams.nwBandwidth = 8.0;
      mergedParams.nwMultiplier = 2.3;
      mergedParams.bub3Smoothing = 3;
      mergedParams.minBarsBetweenMarkers = 6;
      mergedWeights.trendB = 28;
      mergedWeights.momentumC = 30;
      mergedWeights.volumeD = 22;
      mergedWeights.contextF = 18;
      mergedThreshold = 72;
      localStorage.setItem('nexus_qe_cal_v5', '1');
    }

    if (localStorage.getItem('nexus_qe_cal_v6') !== '1') {
      mergedParams.atrMultiplier = 2.0;
      mergedParams.nwBandwidth = 8.0;
      mergedParams.nwMultiplier = 2.3;
      mergedParams.bub3Smoothing = 3;
      mergedParams.minBarsBetweenMarkers = 6;
      mergedWeights.trendB = 28;
      mergedWeights.momentumC = 30;
      mergedWeights.volumeD = 22;
      mergedWeights.contextF = 18;
      mergedThreshold = 72;
      localStorage.setItem('nexus_qe_cal_v6', '1');
    }
  } catch {
    // ignore
  }

  let mergedMobileNav = saved.mobileBottomNav ?? DEFAULT_SETTINGS.mobileBottomNav;
  try {
    if (localStorage.getItem('nexus_qe_mobile_nav_v1') !== '1') {
      mergedMobileNav = true;
      localStorage.setItem('nexus_qe_mobile_nav_v1', '1');
    }
  } catch {
    // ignore
  }

  const mergedFeatureFlags = {
    ...DEFAULT_FEATURE_FLAGS,
    ...(saved.featureFlags || {}),
  };

  let mergedRiskPct = saved.riskPerTradePct ?? NEXUS_CONFIG.risk.defaultRiskPct;
  try {
    if (localStorage.getItem('nexus_qe_risk_v3') !== '1') {
      if (mergedRiskPct === 1.5 || mergedRiskPct > NEXUS_CONFIG.risk.maxRiskPct) {
        mergedRiskPct = NEXUS_CONFIG.risk.defaultRiskPct;
      }
      localStorage.setItem('nexus_qe_risk_v3', '1');
    }
  } catch {
    // ignore
  }
  if (mergedFeatureFlags.adaptiveV3Enabled) {
    mergedRiskPct = Math.min(Math.max(0.1, mergedRiskPct), NEXUS_CONFIG.risk.maxRiskPct);
  }

  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    activeSymbol: saved.activeSymbol || DEFAULT_SETTINGS.activeSymbol,
    activeTimeframe: saved.activeTimeframe || DEFAULT_SETTINGS.activeTimeframe,
    subPanel1: saved.subPanel1 || DEFAULT_SETTINGS.subPanel1,
    subPanel2: saved.subPanel2 === undefined ? DEFAULT_SETTINGS.subPanel2 : saved.subPanel2,
    soundAlertsEnabled: saved.soundAlertsEnabled ?? DEFAULT_SETTINGS.soundAlertsEnabled,
    alertRules: {
      ...DEFAULT_ALERT_RULES,
      ...(saved.alertRules || {}),
      directions:
        saved.alertRules?.directions && saved.alertRules.directions.length > 0
          ? saved.alertRules.directions
          : DEFAULT_ALERT_RULES.directions,
      timeframes: saved.alertRules?.timeframes ?? DEFAULT_ALERT_RULES.timeframes,
      formations:
        saved.alertRules?.formations && saved.alertRules.formations.length > 0
          ? saved.alertRules.formations
          : DEFAULT_ALERT_RULES.formations,
      layers:
        saved.alertRules?.layers && saved.alertRules.layers.length > 0
          ? saved.alertRules.layers
          : DEFAULT_ALERT_RULES.layers,
      panels:
        saved.alertRules?.panels && saved.alertRules.panels.length > 0
          ? saved.alertRules.panels
          : DEFAULT_ALERT_RULES.panels,
    },
    riskPerTradePct: mergedRiskPct,
    mobileBottomNav: mergedMobileNav,
    confidenceThreshold: mergedThreshold,
    weights: mergedWeights,
    indicatorParams: mergedParams,
    overlays: mergedOverlays,
    featureFlags: mergedFeatureFlags,
    calibrationLocked: Boolean(saved.calibrationLocked),
  };
}

export function getSettingsUpdatedAt(): number {
  const ts = safeRead<number>(KEYS.SETTINGS_TS, 0);
  return typeof ts === 'number' && Number.isFinite(ts) ? ts : 0;
}

export function setSettingsUpdatedAt(ts: number): void {
  safeWrite(KEYS.SETTINGS_TS, ts);
}

export function saveSettings(settings: AppSettings, updatedAtTs = Date.now()): void {
  safeWrite(KEYS.SETTINGS, settings);
  safeWrite(KEYS.SETTINGS_TS, updatedAtTs);
  try {
    localStorage.setItem(KEYS.THEME, settings.theme);
  } catch {
    // ignore
  }
}

export function loadPriceAlerts(): PriceAlertItem[] {
  const arr = safeRead<PriceAlertItem[]>(KEYS.PRICE_ALERTS, []);
  return Array.isArray(arr)
    ? arr.filter(
        (a) =>
          a &&
          typeof a.id === 'string' &&
          typeof a.symbol === 'string' &&
          Number.isFinite(a.targetPrice) &&
          a.targetPrice > 0
      )
    : [];
}

export function savePriceAlerts(alerts: PriceAlertItem[]): void {
  safeWrite(KEYS.PRICE_ALERTS, alerts.slice(0, 60));
}

export function loadWatchlist(): string[] {
  return safeRead<string[]>(KEYS.WATCHLIST, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT']);
}

export function saveWatchlist(list: string[]): void {
  safeWrite(KEYS.WATCHLIST, Array.from(new Set(list)));
}

export function loadScannerCache(): { rows: ScannerCoinRow[]; updatedAt: number | null } {
  const rows = safeRead<ScannerCoinRow[]>(KEYS.SCANNER_ROWS, []);
  const updatedAt = safeRead<number | null>(KEYS.SCANNER_TS, null);
  return { rows, updatedAt };
}

export function saveScannerCache(rows: ScannerCoinRow[], updatedAt: number): void {
  safeWrite(KEYS.SCANNER_ROWS, rows);
  safeWrite(KEYS.SCANNER_TS, updatedAt);
}

export function loadScannerFilters(): ScannerFilterState {
  const saved = safeRead<Partial<ScannerFilterState>>(KEYS.SCANNER_FILTERS, {});
  return { ...DEFAULT_SCANNER_FILTERS, ...saved };
}

export function saveScannerFilters(filters: ScannerFilterState): void {
  safeWrite(KEYS.SCANNER_FILTERS, filters);
}

export function loadSignalLedger(): TrackedSignalRecord[] {
  return safeRead<TrackedSignalRecord[]>(KEYS.SIGNAL_LEDGER, []);
}

export function saveSignalLedger(records: TrackedSignalRecord[]): void {
  safeWrite(KEYS.SIGNAL_LEDGER, records.slice(0, 300));
}

export function loadSignalLocks(): Record<string, SignalLockRecord> {
  return safeRead<Record<string, SignalLockRecord>>(KEYS.SIGNAL_LOCKS, {});
}

export function saveSignalLocks(locks: Record<string, SignalLockRecord>): void {
  safeWrite(KEYS.SIGNAL_LOCKS, locks);
}

export function computeSignalConfigHash(settings: AppSettings): string {
  const payload = JSON.stringify({
    th: settings.confidenceThreshold,
    ag: settings.aggressiveness,
    w: settings.weights,
    p: settings.indicatorParams,
    bal: settings.accountBalanceUsdt,
    risk: settings.riskPerTradePct,
    v3: Boolean(settings.featureFlags?.adaptiveV3Enabled),
  });
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `cfg_${(hash >>> 0).toString(16)}`;
}

export function loadVolumeBursts(): VolumeBurstEvent[] {
  return safeRead<VolumeBurstEvent[]>(KEYS.VOLUME_BURSTS, []).slice(0, 5);
}

export function saveVolumeBursts(events: VolumeBurstEvent[]): void {
  safeWrite(KEYS.VOLUME_BURSTS, events.slice(0, 5));
}

export function loadGlobalCalibration(): GlobalCalibrationSummary | null {
  return safeRead<GlobalCalibrationSummary | null>(KEYS.GLOBAL_CALIBRATION, null);
}

export function saveGlobalCalibration(summary: GlobalCalibrationSummary): void {
  safeWrite(KEYS.GLOBAL_CALIBRATION, summary);
  safeWrite(KEYS.SETTINGS_TS, summary.updatedAt || Date.now());
}

export function clearGlobalCalibration(): void {
  try {
    localStorage.removeItem(KEYS.GLOBAL_CALIBRATION);
  } catch {
    // ignore
  }
}

export function loadCalibrationModel(): ProbabilityCalibrationModel | null {
  return safeRead<ProbabilityCalibrationModel | null>(KEYS.PROB_CALIBRATION, null);
}

export function saveCalibrationModel(model: ProbabilityCalibrationModel): void {
  safeWrite(KEYS.PROB_CALIBRATION, model);
}

export function loadAiReports(): Record<string, AiAnalysisReport> {
  return safeRead<Record<string, AiAnalysisReport>>(KEYS.AI_REPORTS, {});
}

export function saveAiReports(reports: Record<string, AiAnalysisReport>): void {
  safeWrite(KEYS.AI_REPORTS, reports);
}

export function loadV4Reports(): Record<string, V4ExecutionReport> {
  return safeRead<Record<string, V4ExecutionReport>>(KEYS.V4_REPORTS, {});
}

export function saveV4Reports(reports: Record<string, V4ExecutionReport>): void {
  safeWrite(KEYS.V4_REPORTS, reports);
}

export function loadManualPositions(): ManualPositionRecord[] {
  const arr = safeRead<ManualPositionRecord[]>(KEYS.MANUAL_POSITIONS, []);
  return Array.isArray(arr) ? arr.slice(0, 200) : [];
}

export function saveManualPositions(positions: ManualPositionRecord[]): void {
  safeWrite(KEYS.MANUAL_POSITIONS, positions.slice(0, 200));
}

export const DEFAULT_AGENT_SAFETY_CONFIG: AgentExecutionSafetyConfig = {
  mode: 'DANIŞMAN',
  autoEnabled: false,
  killSwitchActive: false,
  maxDailyLossPct: 3,
  maxConcurrentPositions: 3,
  ladderEnabled: true,
  trailingEnabled: true,
};

export function loadAgentLifecycles(): Record<string, AgentCoinLifecycleRecord> {
  return safeRead<Record<string, AgentCoinLifecycleRecord>>(KEYS.AGENT_LIFECYCLES, {});
}

export function saveAgentLifecycles(map: Record<string, AgentCoinLifecycleRecord>): void {
  safeWrite(KEYS.AGENT_LIFECYCLES, map);
}

export function loadAgentOrders(): AgentExchangeOrder[] {
  const arr = safeRead<AgentExchangeOrder[]>(KEYS.AGENT_ORDERS, []);
  return Array.isArray(arr) ? arr.slice(0, 150) : [];
}

export function saveAgentOrders(orders: AgentExchangeOrder[]): void {
  safeWrite(KEYS.AGENT_ORDERS, orders.slice(0, 150));
}

export function loadAgentJournal(): AgentJournalRecord[] {
  const arr = safeRead<AgentJournalRecord[]>(KEYS.AGENT_JOURNAL, []);
  return Array.isArray(arr) ? arr.slice(0, 300) : [];
}

export function saveAgentJournal(entries: AgentJournalRecord[]): void {
  safeWrite(KEYS.AGENT_JOURNAL, entries.slice(0, 300));
}

export function loadAgentSafetyConfig(): AgentExecutionSafetyConfig {
  const saved = safeRead<Partial<AgentExecutionSafetyConfig>>(KEYS.AGENT_SAFETY, {});
  return {
    ...DEFAULT_AGENT_SAFETY_CONFIG,
    ...saved,
    // Safety invariant: OTO never stays enabled implicitly without explicit toggle
    autoEnabled: saved.autoEnabled === true && saved.mode === 'OTO',
  };
}

export function saveAgentSafetyConfig(cfg: AgentExecutionSafetyConfig): void {
  safeWrite(KEYS.AGENT_SAFETY, cfg);
}

export function loadCommanderTrades(): CommanderTrackedTrade[] {
  const arr = safeRead<CommanderTrackedTrade[]>(KEYS.COMMANDER_TRADES, []);
  return Array.isArray(arr) ? arr.slice(0, 60) : [];
}

export function saveCommanderTrades(trades: CommanderTrackedTrade[]): void {
  safeWrite(KEYS.COMMANDER_TRADES, trades.slice(0, 60));
}

export function loadCommanderChatHistory<T>(): T[] {
  const arr = safeRead<T[]>(KEYS.COMMANDER_CHAT_HISTORY, []);
  return Array.isArray(arr) ? arr.slice(0, 40) : [];
}

export function saveCommanderChatHistory<T>(items: T[]): void {
  safeWrite(KEYS.COMMANDER_CHAT_HISTORY, Array.isArray(items) ? items.slice(0, 40) : []);
}

export function clearCommanderChatHistory(): void {
  try {
    localStorage.removeItem(KEYS.COMMANDER_CHAT_HISTORY);
  } catch {
    // ignore
  }
}

export function loadCommanderScanResult<T>(): T | null {
  const res = safeRead<T | null>(KEYS.COMMANDER_SCAN_RESULT, null);
  return res && typeof res === 'object' ? res : null;
}

export function saveCommanderScanResult<T>(scan: T | null): void {
  if (!scan) {
    try {
      localStorage.removeItem(KEYS.COMMANDER_SCAN_RESULT);
    } catch {
      // ignore
    }
    return;
  }
  safeWrite(KEYS.COMMANDER_SCAN_RESULT, scan);
}

export function exportAllLocalData(): string {
  return JSON.stringify(
    {
      version: 2,
      exportedAt: Date.now(),
      settings: loadSettings(),
      watchlist: loadWatchlist(),
      scannerFilters: loadScannerFilters(),
      signalLedger: loadSignalLedger(),
    },
    null,
    2
  );
}

export function importAllLocalData(jsonText: string): boolean {
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') return false;
    if (parsed.settings) saveSettings({ ...DEFAULT_SETTINGS, ...parsed.settings });
    if (Array.isArray(parsed.watchlist)) saveWatchlist(parsed.watchlist);
    if (parsed.scannerFilters) saveScannerFilters({ ...DEFAULT_SCANNER_FILTERS, ...parsed.scannerFilters });
    if (Array.isArray(parsed.signalLedger)) saveSignalLedger(parsed.signalLedger);
    return true;
  } catch {
    return false;
  }
}

export function resetAllLocalData(): void {
  Object.values(KEYS).forEach((k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      // ignore
    }
  });
}
