import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { Bell, RefreshCw, X } from 'lucide-react';
import {
  AiAnalysisReport,
  AppSettings,
  BackgroundCalibrationState,
  Candle,
  CommanderTrackedTrade,
  DerivativesData,
  GlobalCalibrationSummary,
  MacroAssetKey,
  MacroData,
  MacroMarketSeriesBundle,
  OnChainWhaleData,
  OrderBookDepthSnapshot,
  PriceAlertItem,
  ProbabilityCalibrationModel,
  ScannerCoinRow,
  ScannerTfCell,
  SignalAssessment,
  SignalLockRecord,
  SignalNotificationDirection,
  SubPanelType,
  TabKey,
  Ticker24h,
  Timeframe,
  TrackedSignalRecord,
  VolumeBurstEvent,
} from './types/nexus';
import { evaluateSignalEngine } from './engine/signalEngine';
import { analyzeMacroRegime } from './engine/macroEngine';
import { appendDecisionJournal, computeScoreboardMetrics } from './engine/outcomeResolver';
import {
  fetchAll24hTickers,
  fetchDerivativesData,
  fetchFuturesKlines,
  fetchMacroData,
  fetchMacroMarketSeries,
  fetchMarketHorizonCandles,
  fetchOnChainWhaleData,
  MarketHorizonCandlesBundle,
  setCustomProxyUrl,
  subscribeLiveKlineStream,
  validateAndNormalizeCandles,
} from './services/marketData';
import { FALLBACK_TOP_200_SYMBOLS } from './services/universe';
import {
  clearGlobalCalibration,
  computeSignalConfigHash,
  getSettingsUpdatedAt,
  loadAiReports,
  loadCalibrationModel,
  loadCommanderTrades,
  loadGlobalCalibration,
  loadPriceAlerts,
  loadScannerCache,
  loadScannerFilters,
  loadSettings,
  loadSignalLedger,
  loadSignalLocks,
  loadVolumeBursts,
  loadWatchlist,
  saveAiReports,
  saveCalibrationModel,
  saveCommanderTrades,
  saveGlobalCalibration,
  savePriceAlerts,
  saveScannerCache,
  saveScannerFilters,
  saveSettings,
  saveSignalLedger,
  saveSignalLocks,
  saveVolumeBursts,
  saveWatchlist,
  ScannerFilterState,
} from './utils/storage';
import { formatPrice } from './utils/format';
import {
  deleteUserAiReport,
  ensureUserWorkspace,
  fetchUserAiReports,
  fetchUserSignalLocks,
  fetchUserSignals,
  fetchUserWorkspace,
  saveUserAiReport,
  saveUserSignalLock,
  saveUserWorkspace,
  signInWithGoogle,
  signOutFirebase,
  subscribeAuthState,
} from './services/firebaseSync';
import { signalManager } from './services/SignalManager';
import { TopNav } from './components/TopNav';
import { ChartWorkspace } from './components/ChartWorkspace';
import { SignalPanel } from './components/SignalPanel';
import { NotificationModal } from './components/NotificationModal';
const DashboardView = lazyView(() => import('./components/DashboardView'), 'DashboardView');
const ScannerView = lazyView(() => import('./components/ScannerView'), 'ScannerView');
const ScalpScannerView = lazyView(() => import('./components/ScalpScannerView'), 'ScalpScannerView');
const CalibrationView = lazyView(() => import('./components/CalibrationView'), 'CalibrationView');
const MacroView = lazyView(() => import('./components/MacroView'), 'MacroView');
const AnalysisView = lazyView(() => import('./components/AnalysisView'), 'AnalysisView');
const AiAnalysisView = lazyView(() => import('./components/AiAnalysisView'), 'AiAnalysisView');
const AiCommanderView = lazyView(() => import('./components/ai/AiCommanderView'), 'AiCommanderView');
import {
  AiCalibrationGoalPreset,
  AiCalibrationProfile,
  applyAiCalibrationProfileRequest,
  fetchAiCalibration,
  fetchAuthSession,
} from './services/aiCommander';
import { runAutonomous20TokenMultiTfTraining } from './engine/multiTokenTrainer';
const QuantIntelligenceView = lazyView(() => import('./components/QuantIntelligenceView'), 'QuantIntelligenceView');
const SettingsView = lazyView(() => import('./components/SettingsView'), 'SettingsView');
import { ModuleErrorBoundary } from './components/ModuleErrorBoundary';
import { ConnectionBanner } from './components/ConnectionBanner';
import { useServerHealth } from './services/serverHealth';
import { lazyView, ViewFallback } from './components/LazyView';
import { evaluateNotificationRulesForSnapshot } from './engine/notificationEvaluator';
import {
  dispatchSystemBrowserNotification,
  ensureNotificationServiceWorker,
  playSignalAlertSound,
  unlockAlertAudio,
} from './utils/soundAlert';

function tfToSeconds(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '4h':
      return 14400;
    case '1d':
      return 86400;
    case '1w':
      return 604800;
  }
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [weakPasswordWarning, setWeakPasswordWarning] = useState(false);
  useEffect(() => {
    fetchAuthSession()
      .then((s) => {
        if (s.weakPasswordWarning) setWeakPasswordWarning(true);
      })
      .catch(() => {});

    // Hydrate real active AI/Global calibration profile from server if newer than local settings
    fetchAiCalibration()
      .then((res) => {
        const prof = res?.profile;
        if (!prof) return;
        setAiCalProfile(prof);
        if (prof.source === 'DEFAULT') return;
        const serverTs = Date.parse(prof.updatedAt || '');
        const localTs = getSettingsUpdatedAt();
        if (!Number.isFinite(serverTs)) return;
        if (localTs === 0 || serverTs > localTs + 1500) {
          setSettings((prev) => {
            const next: AppSettings = {
              ...prev,
              weights: prof.weights,
              indicatorParams: prof.indicatorParams,
              confidenceThreshold: prof.confidenceThreshold,
              calibrationLocked: prof.signalsLocked ?? prev.calibrationLocked,
            };
            saveSettings(next, serverTs);
            return next;
          });
        }
      })
      .catch(() => {});
  }, []);
  const [activeTab, setActiveTab] = useState<TabKey>('GRAFİK');
  const serverLink = useServerHealth();
  const [macroFocusAsset, setMacroFocusAsset] = useState<MacroAssetKey>('BTCDOM');
  const [symbol, setSymbol] = useState<string>(() => loadSettings().activeSymbol || 'BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>(() => loadSettings().activeTimeframe || '1h');

  const [candles, setCandles] = useState<Candle[]>([]);
  const [candles4H, setCandles4H] = useState<Candle[]>([]);
  const [candles1D, setCandles1D] = useState<Candle[]>([]);
  const [mtfExtra, setMtfExtra] = useState<{ symbol: string; map: Partial<Record<Timeframe, Candle[]>> }>({
    symbol: 'BTCUSDT',
    map: {},
  });
  const [btcCandles, setBtcCandles] = useState<Candle[]>([]);
  const [dataSource, setDataSource] = useState<string>('Binance Futures');
  const [chartLoading, setChartLoading] = useState<boolean>(true);
  const [htfSettledKey, setHtfSettledKey] = useState<string>('');
  const [chartError, setChartError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);

  const [derivatives, setDerivatives] = useState<DerivativesData | null>(null);
  const [liveDepth, setLiveDepth] = useState<OrderBookDepthSnapshot | null>(null);
  const lastDepthUpdateRef = useRef<number>(0);
  const activeChartReqIdRef = useRef<number>(0);
  const activePairKeyRef = useRef<string>(`${symbol}|${timeframe}`);
  activePairKeyRef.current = `${symbol}|${timeframe}`;
  const [liqTotals, setLiqTotals] = useState<{ symbol: string; buyUsd: number; sellUsd: number }>({
    symbol: 'BTCUSDT',
    buyUsd: 0,
    sellUsd: 0,
  });
  const [onChain, setOnChain] = useState<OnChainWhaleData | null>(null);
  const [macro, setMacro] = useState<MacroData | null>(null);
  const [macroSeries, setMacroSeries] = useState<MacroMarketSeriesBundle | null>(null);
  const [horizonCandles, setHorizonCandles] = useState<MarketHorizonCandlesBundle | null>(null);
  const [tickers, setTickers] = useState<Map<string, Ticker24h>>(new Map());
  const [universe, setUniverse] = useState<string[]>(FALLBACK_TOP_200_SYMBOLS);
  const [universeSource, setUniverseSource] = useState<string>('Yükleniyor');
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [wsLatencyMs, setWsLatencyMs] = useState<number | null>(null);
  const wsConnectedRef = useRef<boolean>(false);
  wsConnectedRef.current = wsConnected;
  const pendingLiveCandleRef = useRef<Candle | null>(null);
  const candleFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [watchlist, setWatchlist] = useState<string[]>(() => loadWatchlist());
  const [scannerFilters, setScannerFilters] = useState<ScannerFilterState>(() => loadScannerFilters());
  const [ledger, setLedger] = useState<TrackedSignalRecord[]>(() => loadSignalLedger());
  const [signalLocks, setSignalLocks] = useState<Record<string, SignalLockRecord>>(() => loadSignalLocks());
  const [volumeBursts, setVolumeBursts] = useState<VolumeBurstEvent[]>(() => loadVolumeBursts());
  const [priceAlerts, setPriceAlerts] = useState<PriceAlertItem[]>(() => loadPriceAlerts());
  const [commanderTrades, setCommanderTrades] = useState<CommanderTrackedTrade[]>(() =>
    loadCommanderTrades()
  );
  const commanderTradesRef = useRef<CommanderTrackedTrade[]>(commanderTrades);
  commanderTradesRef.current = commanderTrades;
  const [alertBanner, setAlertBanner] = useState<{
    id: string;
    title: string;
    body: string;
    tone: 'bull' | 'bear' | 'info';
  } | null>(null);
  const [topNavNotifModalOpen, setTopNavNotifModalOpen] = useState(false);
  const lastStrongSignalNotifiedRef = useRef<string>('');
  const firedRuleAlertsRef = useRef<Set<string>>(new Set());
  const [aiReports, setAiReports] = useState<Record<string, AiAnalysisReport>>(() => loadAiReports());
  const [calibrationModel, setCalibrationModel] = useState<ProbabilityCalibrationModel | null>(() =>
    loadCalibrationModel()
  );
  const [globalCalibration, setGlobalCalibration] = useState<GlobalCalibrationSummary | null>(() =>
    loadGlobalCalibration()
  );
  const [aiCalProfile, setAiCalProfile] = useState<AiCalibrationProfile | null>(null);
  const [aiProviderInfo, setAiProviderInfo] = useState<{
    id: string;
    label: string;
    model: string;
    usedFallback: boolean;
    errorNoticeTr?: string | null;
  } | null>(null);
  const [trainingState, setTrainingState] = useState<BackgroundCalibrationState>({
    running: false,
    phase: 'IDLE',
    phaseLabel: '',
    fetchDone: 0,
    fetchTotal: 60,
    round: 0,
    maxRounds: 6,
    bestWinRate: 0,
    bestOosWinRate: 0,
    bestTrades: 0,
    currentSymbol: '',
    timeframes: ['15m', '1h', '4h'],
    startedAt: null,
    errorText: null,
  });
  const trainingRunningRef = useRef<boolean>(false);
  const trainingStopRef = useRef<boolean>(false);

  // Firebase Auth & Cloud Sync State
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState<boolean>(false);
  const [cloudLastSyncedAt, setCloudLastSyncedAt] = useState<number | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const cloudHydratedRef = useRef<boolean>(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const watchlistRef = useRef(watchlist);
  watchlistRef.current = watchlist;
  const ledgerRef = useRef(ledger);
  ledgerRef.current = ledger;
  const signalLocksRef = useRef(signalLocks);
  signalLocksRef.current = signalLocks;
  const aiReportsRef = useRef(aiReports);
  aiReportsRef.current = aiReports;
  const universeRef = useRef(universe);
  universeRef.current = universe;
  const tickersRef = useRef(tickers);
  tickersRef.current = tickers;
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;
  const timeframeRef = useRef(timeframe);
  timeframeRef.current = timeframe;

  const candlesRef = useRef<Candle[]>([]);
  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);

  const recordVolumeBurst = useCallback((ev: VolumeBurstEvent) => {
    const minQuoteFloor =
      ev.timeframe === '1m' || ev.timeframe === '5m'
        ? 750_000
        : ev.timeframe === '15m' || ev.timeframe === '30m'
        ? 1_500_000
        : 3_000_000;
    if (
      !Number.isFinite(ev.rvol) ||
      ev.rvol < 2.4 ||
      Math.abs(ev.priceChangePct) < 0.8 ||
      !Number.isFinite(ev.quoteVolumeUsdt) ||
      ev.quoteVolumeUsdt < minQuoteFloor
    ) {
      return;
    }

    setVolumeBursts((prev) => {
      const exactKey = `${ev.symbol}-${ev.timeframe}-${ev.candleTime}`;
      if (prev.some((p) => `${p.symbol}-${p.timeframe}-${p.candleTime}` === exactKey)) {
        return prev;
      }
      // 30-minute per-symbol cooldown to prevent a single coin from spamming/rotating the top-5 list
      const recentSameSymbol = prev.find(
        (p) => p.symbol === ev.symbol && Math.abs(ev.detectedAt - p.detectedAt) < 30 * 60_000
      );
      if (recentSameSymbol && ev.rvol <= recentSameSymbol.rvol * 1.25) {
        return prev;
      }
      const filtered = recentSameSymbol
        ? prev.filter((p) => p.id !== recentSameSymbol.id)
        : prev;
      const next = [ev, ...filtered].slice(0, 5);
      saveVolumeBursts(next);
      return next;
    });
  }, []);

  const initialCache = useMemo(() => loadScannerCache(), []);
  const [scannerRows, setScannerRows] = useState<ScannerCoinRow[]>(initialCache.rows);
  const scannerRowsRef = useRef<ScannerCoinRow[]>(initialCache.rows);
  scannerRowsRef.current = scannerRows;
  const scannerConfigHashRef = useRef<string>('');
  const [settledScannerRows, setSettledScannerRows] = useState<ScannerCoinRow[]>(initialCache.rows);
  const [lastScanAt, setLastScanAt] = useState<number | null>(initialCache.updatedAt);
  const [scanProgress, setScanProgress] = useState({
    running: false,
    done: 0,
    total: 0,
    currentSymbol: '',
  });
  const scanRunningRef = useRef(false);

  useEffect(() => {
    if (!scanProgress.running) {
      setSettledScannerRows(scannerRows);
    }
  }, [scanProgress.running, scannerRows]);

  // Sync theme & proxy URL
  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
    setCustomProxyUrl(settings.proxyUrl);
  }, [settings.theme, settings.proxyUrl]);

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    const cur = settingsRef.current;
    // Enforce immutable calibration lock unless caller explicitly unlocks it (next.calibrationLocked === false)
    const guarded: AppSettings =
      cur.calibrationLocked && next.calibrationLocked !== false
        ? {
            ...next,
            weights: { ...cur.weights },
            indicatorParams: { ...cur.indicatorParams },
            confidenceThreshold: cur.confidenceThreshold,
            calibrationLocked: true,
          }
        : next;
    setSettings(guarded);
    saveSettings(guarded);
  }, []);

  const handleUpdateNotificationPrefs = useCallback(
    (
      patch: Partial<
        Pick<
          AppSettings,
          | 'notificationsEnabled'
          | 'vibrationEnabled'
          | 'soundAlertsEnabled'
          | 'strongSignalAlertsOnly'
          | 'alertRules'
        >
      >
    ) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        saveSettings(next);
        return next;
      });
    },
    []
  );

  const handleAddPriceAlert = useCallback((alert: PriceAlertItem) => {
    setPriceAlerts((prev) => {
      const next = [alert, ...prev].slice(0, 60);
      savePriceAlerts(next);
      return next;
    });
    setAlertBanner({
      id: alert.id,
      title: `${alert.symbol} Fiyat Alarmı Kuruldu`,
      body: `${alert.condition === 'ABOVE' ? 'Fiyat ≥' : 'Fiyat ≤'} $${formatPrice(alert.targetPrice)} seviyesine ulaştığında bildirim alacaksınız.`,
      tone: alert.condition === 'ABOVE' ? 'bull' : 'bear',
    });
  }, []);

  const handleRemovePriceAlert = useCallback((id: string) => {
    setPriceAlerts((prev) => {
      const next = prev.filter((item) => item.id !== id);
      savePriceAlerts(next);
      return next;
    });
  }, []);

  const handleSelectSymbol = useCallback((nextSym: string) => {
    setSymbol(nextSym);
    setSettings((prev) => {
      if (prev.activeSymbol === nextSym) return prev;
      const updated = { ...prev, activeSymbol: nextSym };
      saveSettings(updated);
      return updated;
    });
  }, []);

  const handleSelectTimeframe = useCallback((nextTf: Timeframe) => {
    setTimeframe(nextTf);
    setSettings((prev) => {
      if (prev.activeTimeframe === nextTf) return prev;
      const updated = { ...prev, activeTimeframe: nextTf };
      saveSettings(updated);
      return updated;
    });
  }, []);

  const handleChangeSubPanel1 = useCallback((nextPanel: SubPanelType) => {
    setSettings((prev) => {
      if (prev.subPanel1 === nextPanel) return prev;
      const updated = { ...prev, subPanel1: nextPanel };
      saveSettings(updated);
      return updated;
    });
  }, []);

  const handleChangeSubPanel2 = useCallback((nextPanel: SubPanelType | null) => {
    setSettings((prev) => {
      if (prev.subPanel2 === nextPanel) return prev;
      const updated = { ...prev, subPanel2: nextPanel };
      saveSettings(updated);
      return updated;
    });
  }, []);

  const handleToggleTheme = useCallback(() => {
    setSettings((prev) => {
      const next: AppSettings = { ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleToggleWatchlist = useCallback((sym: string) => {
    setWatchlist((prev) => {
      const next = prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym];
      saveWatchlist(next);
      return next;
    });
  }, []);

  const handleUpdateFilters = useCallback((next: ScannerFilterState) => {
    setScannerFilters(next);
    saveScannerFilters(next);
  }, []);

  const handleSaveAiReport = useCallback((report: AiAnalysisReport) => {
    setAiReports((prev) => {
      const next = { ...prev, [report.symbol]: report };
      saveAiReports(next);
      return next;
    });
    if (cloudUser) {
      void saveUserAiReport(cloudUser, report).catch(() => {
        // Keep local report intact; surface silent error cleanly
      });
    }
  }, [cloudUser]);

  const handleDeleteAiReport = useCallback((sym: string) => {
    setAiReports((prev) => {
      if (!prev[sym]) return prev;
      const next = { ...prev };
      delete next[sym];
      saveAiReports(next);
      return next;
    });
    if (cloudUser) {
      void deleteUserAiReport(cloudUser.uid, sym).catch(() => {
        // Keep local deletion intact
      });
    }
  }, [cloudUser]);

  const handleUpdateCalibrationModel = useCallback((nextModel: ProbabilityCalibrationModel) => {
    setCalibrationModel(nextModel);
    saveCalibrationModel(nextModel);
  }, []);

  const handleApplyAuditedSignals = useCallback(
    (auditedUpdates: TrackedSignalRecord[]) => {
      if (auditedUpdates.length === 0) return;
      const updateMap = new Map(auditedUpdates.map((u) => [u.id, u]));
      setLedger((prev) => {
        let changed = false;
        const next = prev.map((rec) => {
          const upd = updateMap.get(rec.id);
          if (!upd) return rec;
          changed = true;
          return upd;
        });
        if (changed) saveSignalLedger(next);
        return changed ? next : prev;
      });
      if (cloudUser && cloudHydratedRef.current) {
        const cfgHash = computeSignalConfigHash(settingsRef.current);
        for (const upd of auditedUpdates) {
          void signalManager.persistSignalReadBeforeWrite(cloudUser, upd, cfgHash).catch(() => {
            // Keep local audit intact
          });
        }
      }
    },
    [cloudUser]
  );

  // Firebase Auth & Initial Cloud Hydration
  const hydrateFromCloud = useCallback(async (user: User) => {
    setCloudSyncing(true);
    setCloudError(null);
    try {
      await ensureUserWorkspace(user, settingsRef.current, watchlistRef.current);

      const [remoteWorkspace, remoteSignals, remoteLocks, remoteReports] = await Promise.all([
        fetchUserWorkspace(user.uid),
        fetchUserSignals(user.uid),
        fetchUserSignalLocks(user.uid),
        fetchUserAiReports(user.uid),
      ]);

      if (remoteWorkspace) {
        const mergedSettings: AppSettings = {
          ...settingsRef.current,
          ...remoteWorkspace.settingsPatch,
          overlays: {
            ...settingsRef.current.overlays,
            ...(remoteWorkspace.settingsPatch.overlays || {}),
          },
          weights: {
            ...settingsRef.current.weights,
            ...(remoteWorkspace.settingsPatch.weights || {}),
          },
          indicatorParams: {
            ...settingsRef.current.indicatorParams,
            ...(remoteWorkspace.settingsPatch.indicatorParams || {}),
          },
        };
        setSettings(mergedSettings);
        saveSettings(mergedSettings);
        if (mergedSettings.activeSymbol) setSymbol(mergedSettings.activeSymbol);
        if (mergedSettings.activeTimeframe) setTimeframe(mergedSettings.activeTimeframe);

        if (remoteWorkspace.watchlist.length > 0) {
          const mergedWatch = Array.from(new Set([...remoteWorkspace.watchlist, ...watchlistRef.current])).slice(0, 100);
          setWatchlist(mergedWatch);
          saveWatchlist(mergedWatch);
        }
      }

      // Merge signal ledger keeping highest resolution state
      const statusRank: Record<TrackedSignalRecord['status'], number> = {
        'AÇIK': 0,
        'TP1 VURDU': 1,
        'TP2 VURDU': 2,
        'SL VURDU': 2,
      };
      const mergedLedgerMap = new Map<string, TrackedSignalRecord>();
      for (const rec of ledgerRef.current) mergedLedgerMap.set(rec.id, rec);
      for (const rec of remoteSignals) {
        const cur = mergedLedgerMap.get(rec.id);
        if (!cur || statusRank[rec.status] >= statusRank[cur.status]) {
          mergedLedgerMap.set(rec.id, rec);
        }
      }
      const mergedLedger = Array.from(mergedLedgerMap.values())
        .sort((a, b) => b.time - a.time)
        .slice(0, 300);
      setLedger(mergedLedger);
      saveSignalLedger(mergedLedger);

      // Merge closed-bar signal locks (prefer newer lockedBarTime, tie-break remote for multi-device consistency)
      const mergedLocks: Record<string, SignalLockRecord> = { ...signalLocksRef.current };
      for (const [key, rLock] of Object.entries(remoteLocks)) {
        const lLock = mergedLocks[key];
        if (!lLock || rLock.lockedBarTime >= lLock.lockedBarTime) {
          mergedLocks[key] = rLock;
        }
      }
      setSignalLocks(mergedLocks);
      saveSignalLocks(mergedLocks);

      // Merge AI reports by latest generatedAt
      const mergedReports: Record<string, AiAnalysisReport> = { ...aiReportsRef.current };
      for (const [symKey, rRep] of Object.entries(remoteReports)) {
        const lRep = mergedReports[symKey];
        if (!lRep || rRep.generatedAt >= lRep.generatedAt) {
          mergedReports[symKey] = rRep;
        }
      }
      setAiReports(mergedReports);
      saveAiReports(mergedReports);

      // Push local-only or strictly newer local state up to Firestore seamlessly
      const cfgHash = computeSignalConfigHash(settingsRef.current);
      const remoteSignalMap = new Map(remoteSignals.map((r) => [r.id, r]));
      const localSignalsToPush = mergedLedger
        .filter((rec) => {
          const r = remoteSignalMap.get(rec.id);
          return !r || statusRank[rec.status] > statusRank[r.status];
        })
        .slice(0, 25);
      const localLocksToPush = Object.values(mergedLocks)
        .filter((lk) => {
          const r = remoteLocks[lk.key];
          return (
            Boolean(lk.symbol && lk.symbol.length >= 2 && Number.isFinite(lk.lockedBarTime) && lk.lockedBarTime > 0) &&
            (!r || lk.lockedBarTime > r.lockedBarTime)
          );
        })
        .slice(0, 25);
      const localReportsToPush = Object.values(mergedReports)
        .filter((rep) => {
          const r = remoteReports[rep.symbol];
          return !r || rep.generatedAt > r.generatedAt;
        })
        .slice(0, 15);

      if (localSignalsToPush.length > 0 || localLocksToPush.length > 0 || localReportsToPush.length > 0) {
        void Promise.allSettled([
          ...localSignalsToPush.map((s) => signalManager.persistSignalReadBeforeWrite(user, s, cfgHash)),
          ...localLocksToPush.map((l) => saveUserSignalLock(user, l)),
          ...localReportsToPush.map((r) => saveUserAiReport(user, r)),
        ]);
      }

      cloudHydratedRef.current = true;
      setCloudLastSyncedAt(Date.now());
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Firebase senkronizasyon hatası');
    } finally {
      setCloudSyncing(false);
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeAuthState((user) => {
      setCloudUser(user);
      if (user) {
        void hydrateFromCloud(user);
      } else {
        cloudHydratedRef.current = false;
      }
    });
    return () => unsub();
  }, [hydrateFromCloud]);

  // Real-time multi-device Firestore sync for immutable signalLocks & audited signals
  useEffect(() => {
    if (!cloudUser) return;
    const statusRank: Record<TrackedSignalRecord['status'], number> = {
      'AÇIK': 0,
      'TP1 VURDU': 1,
      'TP2 VURDU': 2,
      'SL VURDU': 2,
    };

    const unsub = signalManager.subscribeMultiDeviceState(cloudUser.uid, {
      onLocksUpdate: (remoteLocks) => {
        setSignalLocks((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [key, rLock] of Object.entries(remoteLocks)) {
            const lLock = next[key];
            if (
              !lLock ||
              rLock.lockedBarTime > lLock.lockedBarTime ||
              (rLock.lockedBarTime === lLock.lockedBarTime &&
                (rLock.configHash !== lLock.configHash || rLock.action !== lLock.action))
            ) {
              next[key] = rLock;
              changed = true;
            }
          }
          if (changed) saveSignalLocks(next);
          return changed ? next : prev;
        });
      },
      onSignalsUpdate: (remoteSignals) => {
        setLedger((prev) => {
          let changed = false;
          const map = new Map<string, TrackedSignalRecord>();
          for (const rec of prev) map.set(rec.id, rec);
          for (const rSig of remoteSignals) {
            const cur = map.get(rSig.id);
            const rEval = rSig.audit?.evaluatedAt ?? 0;
            const cEval = cur?.audit?.evaluatedAt ?? 0;
            if (
              !cur ||
              statusRank[rSig.status] > statusRank[cur.status] ||
              (statusRank[rSig.status] === statusRank[cur.status] && rEval > cEval)
            ) {
              map.set(rSig.id, rSig);
              changed = true;
            }
          }
          if (!changed) return prev;
          const merged = Array.from(map.values())
            .sort((a, b) => b.time - a.time)
            .slice(0, 300);
          saveSignalLedger(merged);
          return merged;
        });
      },
    });

    return () => unsub();
  }, [cloudUser]);

  // Debounced auto-save workspace preferences (overlays, subPanel1, subPanel2, symbol, timeframe, watchlist) to Firestore
  useEffect(() => {
    if (!cloudUser || !cloudHydratedRef.current) return;
    const timer = setTimeout(() => {
      setCloudSyncing(true);
      void saveUserWorkspace(cloudUser, settings, watchlist)
        .then(() => {
          setCloudLastSyncedAt(Date.now());
          setCloudError(null);
        })
        .catch((err) => {
          setCloudError(err instanceof Error ? err.message : 'Bulut kaydı başarısız');
        })
        .finally(() => setCloudSyncing(false));
    }, 700);
    return () => clearTimeout(timer);
  }, [cloudUser, settings, watchlist]);

  const handleGoogleSignIn = useCallback(async () => {
    setCloudError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Google girişi iptal edildi');
    }
  }, []);

  const handleGoogleSignOut = useCallback(async () => {
    setCloudError(null);
    try {
      await signOutFirebase();
      cloudHydratedRef.current = false;
      setCloudLastSyncedAt(null);
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Çıkış yapılamadı');
    }
  }, []);

  const handleManualCloudSync = useCallback(async () => {
    if (!cloudUser) return;
    setCloudSyncing(true);
    setCloudError(null);
    try {
      const cfgHash = computeSignalConfigHash(settingsRef.current);
      await saveUserWorkspace(cloudUser, settingsRef.current, watchlistRef.current);
      await Promise.all([
        ...Object.values(signalLocksRef.current).slice(0, 30).map((lk) => saveUserSignalLock(cloudUser, lk)),
        ...ledgerRef.current
          .slice(0, 40)
          .map((sig) => signalManager.persistSignalReadBeforeWrite(cloudUser, sig, cfgHash)),
        ...Object.values(aiReportsRef.current).slice(0, 20).map((rep) => saveUserAiReport(cloudUser, rep)),
      ]);
      setCloudLastSyncedAt(Date.now());
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Manuel senkronizasyon hatası');
    } finally {
      setCloudSyncing(false);
    }
  }, [cloudUser]);

  // Boot: Universe + Macro + On-Chain (with 12s strict timeout)
  const loadGlobalContext = useCallback(async () => {
    try {
      const tickerRes = await fetchAll24hTickers();
      setTickers(tickerRes.tickers);
      setUniverse(tickerRes.top200Symbols);
      setUniverseSource(tickerRes.source);

      const [macroRes, onChainRes] = await Promise.allSettled([
        fetchMacroData(tickerRes.tickers),
        fetchOnChainWhaleData(),
      ]);
      if (onChainRes.status === 'fulfilled') setOnChain(onChainRes.value);
      if (macroRes.status === 'fulfilled') {
        const baseMacro = macroRes.value;
        setMacro(baseMacro);
        // Fetch cross-asset macro series + real 1D/1W/1M market horizon candles asynchronously
        Promise.allSettled([fetchMacroMarketSeries(baseMacro), fetchMarketHorizonCandles()]).then(
          ([seriesRes, horizonRes]) => {
            if (seriesRes.status === 'fulfilled') {
              setMacroSeries(seriesRes.value);
            }
            if (horizonRes.status === 'fulfilled') {
              setHorizonCandles(horizonRes.value);
            }
          }
        );
      }
    } catch {
      // keep fallback universe cleanly
    }
  }, []);

  const enrichedMacro = useMemo<MacroData | null>(() => {
    if (!macro) return null;
    const intelligence = analyzeMacroRegime(macro, macroSeries, horizonCandles, settledScannerRows, onChain);
    return { ...macro, intelligence };
  }, [macro, macroSeries, horizonCandles, settledScannerRows, onChain]);
  const enrichedMacroRef = useRef<MacroData | null>(null);
  enrichedMacroRef.current = enrichedMacro;

  const handleStopMultiTfTraining = useCallback(() => {
    if (!trainingRunningRef.current) return;
    trainingStopRef.current = true;
    setTrainingState((prev) => ({
      ...prev,
      phaseLabel: 'Durduruluyor, mevcut tur tamamlanıyor...',
    }));
  }, []);

  const handleToggleCalibrationLock = useCallback((forceState?: boolean) => {
    const prev = settingsRef.current;
    const nextLocked = forceState !== undefined ? forceState : !prev.calibrationLocked;
    const updated: AppSettings = { ...prev, calibrationLocked: nextLocked };
    setSettings(updated);
    saveSettings(updated);
    const curGlobal = loadGlobalCalibration();
    if (curGlobal) {
      const nextGlobal: GlobalCalibrationSummary = { ...curGlobal, signalsLocked: nextLocked };
      saveGlobalCalibration(nextGlobal);
      setGlobalCalibration(nextGlobal);
    }
    void applyAiCalibrationProfileRequest({
      symbol: symbolRef.current,
      timeframe: timeframeRef.current,
      source: 'WALK_FORWARD',
      weights: updated.weights,
      indicatorParams: updated.indicatorParams,
      confidenceThreshold: updated.confidenceThreshold,
      signalsLocked: nextLocked,
      targetReached70: curGlobal?.targetReached ?? undefined,
      strategyNameTr: nextLocked ? 'Kilitli İndikatör & Sinyal Profili' : 'Kilidi Açık Kalibrasyon',
    })
      .then((res) => {
        if (res.ok && res.profile) setAiCalProfile(res.profile);
      })
      .catch(() => {});
  }, []);

  const handleClearGlobalCalibrationAndUnlock = useCallback(() => {
    clearGlobalCalibration();
    setGlobalCalibration(null);
    const prev = settingsRef.current;
    if (prev.calibrationLocked) {
      const updated: AppSettings = { ...prev, calibrationLocked: false };
      setSettings(updated);
      saveSettings(updated);
    }
  }, []);

  const handleStartMultiTfTraining = useCallback(
    async (opts?: { goalPreset?: AiCalibrationGoalPreset; goalPromptTr?: string }) => {
      if (trainingRunningRef.current) return;
      trainingRunningRef.current = true;
      trainingStopRef.current = false;

      const curSettings = settingsRef.current;
      const activeSym = symbolRef.current;
      const activeTf = timeframeRef.current;

      setTrainingState({
        running: true,
        phase: 'FETCHING',
        phaseLabel: 'Top 20 yüksek hacimli token & çoklu zamansallık eğitimi başlatılıyor...',
        fetchDone: 0,
        fetchTotal: 60,
        round: 0,
        maxRounds: 6,
        bestWinRate: 0,
        bestOosWinRate: 0,
        bestTrades: 0,
        currentSymbol: activeSym,
        timeframes: ['15m', '1h', '4h'],
        startedAt: Date.now(),
        errorText: null,
      });

      try {
        const out = await runAutonomous20TokenMultiTfTraining({
          allSymbols: universeRef.current,
          activeSymbol: activeSym,
          activeTimeframe: activeTf,
          tickers: tickersRef.current,
          macro: enrichedMacroRef.current,
          baseWeights: curSettings.weights,
          baseParams: curSettings.indicatorParams,
          baseConfidenceThreshold: curSettings.confidenceThreshold,
          goalPreset: opts?.goalPreset,
          goalPromptTr: opts?.goalPromptTr,
          callbacks: {
            shouldStop: () => trainingStopRef.current,
            onProgress: (patch) => {
              setTrainingState((prev) => ({
                ...prev,
                ...patch,
                running: true,
              }));
            },
          },
        });

        if (out.aborted) {
          setTrainingState((prev) => ({
            ...prev,
            running: false,
            phase: 'STOPPED',
            phaseLabel: 'Eğitim kullanıcı tarafından durduruldu.',
          }));
          return;
        }

        if (out.errorText || !out.summary) {
          setTrainingState((prev) => ({
            ...prev,
            running: false,
            phase: 'ERROR',
            phaseLabel: out.errorText || 'Kalibrasyon tamamlanamadı.',
            errorText: out.errorText || 'Kalibrasyon tamamlanamadı.',
          }));
          return;
        }

        const summary = out.summary;
        saveGlobalCalibration(summary);
        setGlobalCalibration(summary);
        if (summary.calibrationModel) {
          setCalibrationModel(summary.calibrationModel);
          saveCalibrationModel(summary.calibrationModel);
        }
        if (out.aiProfile) setAiCalProfile(out.aiProfile);
        if (out.aiProviderInfo) setAiProviderInfo(out.aiProviderInfo);

        // Phase 0 D2: Sadece DOĞRULANDI kapılarından geçen profiller otomatik kilitlenir; aksi halde SHADOW modunda çalışır
        const verified = summary.verificationStatus === 'DOĞRULANDI';
        const latestSettings = settingsRef.current;
        const appliedSettings: AppSettings = {
          ...latestSettings,
          weights: { ...summary.weights },
          indicatorParams: { ...summary.indicatorParams },
          confidenceThreshold: summary.confidenceThreshold,
          calibrationLocked: verified,
        };
        setSettings(appliedSettings);
        saveSettings(appliedSettings);

        setTrainingState((prev) => ({
          ...prev,
          running: false,
          phase: 'DONE',
          round: summary.iterationsCompleted ?? prev.round,
          bestWinRate: summary.pooledWinRate,
          bestOosWinRate: summary.pooledOutOfSampleWinRate,
          bestTrades: summary.pooledTrades,
          phaseLabel: `${summary.tokenCount} Token (${(summary.timeframesTested || []).join(', ')}) tamamlandı · %${summary.pooledWinRate} başarı · ${verified ? 'DOĞRULANDI & Kilitlendi' : 'Gölge/Araştırma Modu'}.`,
        }));

        setAlertBanner({
          id: `cal_${Date.now()}`,
          title: verified
            ? `20 Token Kalibrasyonu Doğrulandı (%${summary.pooledWinRate}) & Kilitlendi`
            : `20 Token Kalibrasyonu Tamamlandı (%${summary.pooledWinRate}) · Gölge Modu`,
          body: `${summary.tokenCount} token · ${(summary.timeframesTested || []).join('/')} · ${summary.pooledTrades} işlem · OOS %${summary.pooledOutOfSampleWinRate}. ${verified ? 'Doğrulama kapıları geçildiği için ayarlar kilitlendi.' : 'Doğrulama kapıları henüz sağlanmadığı için Gölge (Shadow) modda uygulanıyor.'}`,
          tone: summary.pooledWinRate >= 70 ? 'bull' : 'info',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Çoklu-token eğitim sırasında hata oluştu.';
        setTrainingState((prev) => ({
          ...prev,
          running: false,
          phase: 'ERROR',
          phaseLabel: msg,
          errorText: msg,
        }));
      } finally {
        trainingRunningRef.current = false;
      }
    },
    []
  );

  useEffect(() => {
    loadGlobalContext();
    const timer = setInterval(loadGlobalContext, 60000);
    return () => clearInterval(timer);
  }, [loadGlobalContext]);

  // Load Active Symbol & Timeframe Chart + HTF Context + Derivatives (12s max timeout)
  const loadActiveChart = useCallback(async () => {
    const reqId = ++activeChartReqIdRef.current;
    const reqPair = `${symbol}|${timeframe}`;
    setChartLoading(true);
    setChartError(null);
    setLoadingHistory(false);
    const timeoutGuard = setTimeout(() => {
      if (activeChartReqIdRef.current === reqId) {
        setChartLoading(false);
      }
    }, 12000);

    try {
      const mainLimit = timeframe === '1m' ? 320 : 500;
      const btcLimit = timeframe === '1m' ? 150 : 250;
      const [mainRes, h4Res, d1Res, btcRes, derivRes] = await Promise.allSettled([
        fetchFuturesKlines(symbol, timeframe, mainLimit),
        timeframe === '4h' ? Promise.resolve(null) : fetchFuturesKlines(symbol, '4h', 120),
        timeframe === '1d' ? Promise.resolve(null) : fetchFuturesKlines(symbol, '1d', 120),
        symbol === 'BTCUSDT' ? Promise.resolve(null) : fetchFuturesKlines('BTCUSDT', timeframe, btcLimit),
        fetchDerivativesData(symbol),
      ]);

      if (activeChartReqIdRef.current !== reqId || activePairKeyRef.current !== reqPair) {
        return;
      }

      if (mainRes.status === 'fulfilled') {
        setCandles(mainRes.value.candles);
        setDataSource(mainRes.value.source);
        if (symbol === 'BTCUSDT') setBtcCandles(mainRes.value.candles);
      } else {
        throw new Error(mainRes.reason?.message || 'Mum verisi alınamadı');
      }

      if (h4Res.status === 'fulfilled' && h4Res.value) setCandles4H(h4Res.value.candles);
      else if (timeframe === '4h' && mainRes.status === 'fulfilled') setCandles4H(mainRes.value.candles);

      if (d1Res.status === 'fulfilled' && d1Res.value) setCandles1D(d1Res.value.candles);
      else if (timeframe === '1d' && mainRes.status === 'fulfilled') setCandles1D(mainRes.value.candles);

      if (btcRes.status === 'fulfilled' && btcRes.value) setBtcCandles(btcRes.value.candles);

      if (derivRes.status === 'fulfilled') setDerivatives(derivRes.value);
      setHtfSettledKey(`${symbol}_${timeframe}`);
    } catch (err) {
      if (activeChartReqIdRef.current === reqId && activePairKeyRef.current === reqPair) {
        setChartError(err instanceof Error ? err.message : 'Grafik yükleme zaman aşımı');
      }
    } finally {
      clearTimeout(timeoutGuard);
      if (activeChartReqIdRef.current === reqId) {
        setChartLoading(false);
      }
    }
  }, [symbol, timeframe]);

  useEffect(() => {
    setHtfSettledKey('');
    loadActiveChart();
  }, [loadActiveChart]);

  // Background MTF Candle Loader for Fib Harmony, MTF Shared S/R Confluence & Multi-TF Signal Alerts
  const alertRuleTfsKey = (settings.alertRules?.timeframes ?? []).join(',');
  useEffect(() => {
    let cancelled = false;
    const reqSymbol = symbol;
    const baseSet = new Set<Timeframe>(['15m', '30m', '1h', '4h', '1d']);
    for (const tf of settings.alertRules?.timeframes ?? []) {
      baseSet.add(tf);
    }
    baseSet.delete(timeframe);
    baseSet.delete('4h');
    baseSet.delete('1d');
    const fetchTfs = Array.from(baseSet);

    if (fetchTfs.length === 0) {
      setMtfExtra({ symbol: reqSymbol, map: {} });
      return;
    }

    const delayTimer = setTimeout(() => {
      if (cancelled) return;
      void Promise.allSettled(
        fetchTfs.map(async (tf) => {
          const res = await fetchFuturesKlines(reqSymbol, tf, 180);
          return { tf, candles: res.candles };
        })
      ).then((results) => {
        if (cancelled) return;
        const nextMap: Partial<Record<Timeframe, Candle[]>> = {};
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value.candles.length >= 35) {
            nextMap[r.value.tf] = r.value.candles;
          }
        }
        setMtfExtra({ symbol: reqSymbol, map: nextMap });
      });
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(delayTimer);
    };
  }, [symbol, timeframe, alertRuleTfsKey]);

  const mtfCandles = useMemo<Partial<Record<Timeframe, Candle[]>>>(() => {
    const out: Partial<Record<Timeframe, Candle[]>> = {};
    if (mtfExtra.symbol === symbol) {
      Object.assign(out, mtfExtra.map);
    }
    if (candles4H.length >= 35) out['4h'] = candles4H;
    if (candles1D.length >= 35) out['1d'] = candles1D;
    if (candles.length >= 35) out[timeframe] = candles;
    return out;
  }, [symbol, timeframe, candles, candles4H, candles1D, mtfExtra]);

  // Register notification Service Worker & unlock Web Audio on first user interaction
  useEffect(() => {
    void ensureNotificationServiceWorker();
    const unlock = () => {
      void unlockAlertAudio();
    };
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Lazy Load Older Candles when scrolling left
  const handleLoadMoreHistory = useCallback(async () => {
    const reqPair = `${symbol}|${timeframe}`;
    if (loadingHistory || candles.length === 0) return;
    const expectedStepSec =
      timeframe === '1m' ? 60 :
      timeframe === '5m' ? 300 :
      timeframe === '15m' ? 900 :
      timeframe === '30m' ? 1800 :
      timeframe === '1h' ? 3600 :
      timeframe === '4h' ? 14400 :
      timeframe === '1d' ? 86400 : 604800;
    const curN = candles.length;
    if (curN >= 2) {
      const curStep = Math.round(candles[curN - 1].time - candles[curN - 2].time);
      if (Math.abs(curStep - expectedStepSec) > Math.max(10, expectedStepSec * 0.45)) {
        return;
      }
    }
    setLoadingHistory(true);
    try {
      const earliestMs = candles[0].time * 1000 - 1;
      const older = await fetchFuturesKlines(symbol, timeframe, 500, earliestMs);
      if (activePairKeyRef.current !== reqPair) return;
      if (older.candles.length > 0) {
        setCandles((prev) => {
          if (activePairKeyRef.current !== reqPair || prev.length === 0) return prev;
          if (prev.length >= 2) {
            const prevStep = Math.round(prev[prev.length - 1].time - prev[prev.length - 2].time);
            if (Math.abs(prevStep - expectedStepSec) > Math.max(10, expectedStepSec * 0.45)) {
              return prev;
            }
          }
          return validateAndNormalizeCandles([...older.candles, ...prev], timeframe);
        });
      }
    } catch {
      // ignore lazy load errors
    } finally {
      if (activePairKeyRef.current === reqPair) {
        setLoadingHistory(false);
      }
    }
  }, [candles, loadingHistory, symbol, timeframe]);

  // Reset liquidation & depth session state on symbol change
  useEffect(() => {
    setLiqTotals({ symbol, buyUsd: 0, sellUsd: 0 });
    setLiveDepth(null);
    lastDepthUpdateRef.current = 0;
  }, [symbol]);

  // Real-time WebSocket stream (kline + depth20 + forceOrder) + 5s REST fallback polling
  useEffect(() => {
    const flushLiveCandle = (rawLiveCandle: Candle) => {
      if (
        !Number.isFinite(rawLiveCandle.time) ||
        !Number.isFinite(rawLiveCandle.open) ||
        !Number.isFinite(rawLiveCandle.high) ||
        !Number.isFinite(rawLiveCandle.low) ||
        !Number.isFinite(rawLiveCandle.close) ||
        rawLiveCandle.open <= 0 ||
        rawLiveCandle.high <= 0 ||
        rawLiveCandle.low <= 0 ||
        rawLiveCandle.close <= 0
      ) {
        return;
      }
      const liveCandle: Candle = {
        ...rawLiveCandle,
        high: Math.max(rawLiveCandle.open, rawLiveCandle.high, rawLiveCandle.close),
        low: Math.min(rawLiveCandle.open, rawLiveCandle.low, rawLiveCandle.close),
        volume: Number.isFinite(rawLiveCandle.volume) ? Math.max(0, rawLiveCandle.volume) : 0,
      };
      setCandles((prev) => {
        if (prev.length === 0) return prev;
        const last = prev[prev.length - 1];
        if (liveCandle.time === last.time) {
          if (
            last.open === liveCandle.open &&
            last.close === liveCandle.close &&
            last.high === liveCandle.high &&
            last.low === liveCandle.low &&
            last.volume === liveCandle.volume &&
            last.isClosed === liveCandle.isClosed
          ) {
            return prev;
          }
          const copy = prev.slice();
          copy[copy.length - 1] = liveCandle;
          return copy;
        }
        if (liveCandle.time > last.time) {
          const copy = prev.slice();
          copy[copy.length - 1] = { ...last, isClosed: true };
          copy.push(liveCandle);
          return copy;
        }
        return prev;
      });
    };

    const unsubscribe = subscribeLiveKlineStream(symbol, timeframe, {
      onStatusChange: (connected) => setWsConnected(connected),
      onDepth: (_sym, depth) => {
        const now = Date.now();
        if (now - lastDepthUpdateRef.current >= 500) {
          lastDepthUpdateRef.current = now;
          setLiveDepth(depth);
        }
      },
      onLiquidation: (liqSym, side, usdValue) => {
        setLiqTotals((prev) => {
          const base = prev.symbol === liqSym ? prev : { symbol: liqSym, buyUsd: 0, sellUsd: 0 };
          return side === 'BUY'
            ? { ...base, buyUsd: base.buyUsd + usdValue }
            : { ...base, sellUsd: base.sellUsd + usdValue };
        });
      },
      onCandle: (wsSym, wsTf, liveCandle) => {
        if (wsSym !== symbol || wsTf !== timeframe || activePairKeyRef.current !== `${symbol}|${timeframe}`) {
          return;
        }
        const snapshot = candlesRef.current;
        const prevLast = snapshot[snapshot.length - 1];
        if (snapshot.length >= 23 && prevLast) {
          // Evaluate ONLY a genuinely closed candle (never noisy intra-bar ticks)
          const closedCandidate = liveCandle.isClosed
            ? liveCandle
            : liveCandle.time > prevLast.time
            ? { ...prevLast, isClosed: true }
            : null;
          if (closedCandidate) {
            const tfSec =
              wsTf === '1m' ? 60 : wsTf === '5m' ? 300 : wsTf === '15m' ? 900 : wsTf === '30m' ? 1800 : wsTf === '1h' ? 3600 : wsTf === '4h' ? 14400 : wsTf === '1d' ? 86400 : 604800;
            const barCloseMs = (closedCandidate.time + tfSec) * 1000;
            const measuredDelay = Date.now() - barCloseMs;
            if (measuredDelay >= 0 && measuredDelay <= 120_000) {
              setWsLatencyMs(Math.round(measuredDelay));
            } else {
              setWsLatencyMs((prev) => prev ?? 120);
            }
            const tail = snapshot.slice(-22, -2);
            const avgVol = tail.reduce((acc, c) => acc + c.volume, 0) / Math.max(1, tail.length);
            const rvol = avgVol > 0 ? closedCandidate.volume / avgVol : 0;
            const pctMove =
              closedCandidate.open > 0
                ? ((closedCandidate.close - closedCandidate.open) / closedCandidate.open) * 100
                : 0;
            const quoteVol = closedCandidate.quoteVolume ?? closedCandidate.volume * closedCandidate.close;
            if (rvol >= 2.5 && Math.abs(pctMove) >= 0.8) {
              recordVolumeBurst({
                id: `${wsSym}-${wsTf}-${closedCandidate.time}-${closedCandidate.close >= closedCandidate.open ? 'UP' : 'DN'}`,
                symbol: wsSym,
                direction: closedCandidate.close >= closedCandidate.open ? 'YUKARI' : 'AŞAĞI',
                rvol: Number(rvol.toFixed(2)),
                priceChangePct: Number(pctMove.toFixed(2)),
                price: closedCandidate.close,
                quoteVolumeUsdt: quoteVol,
                timeframe: wsTf,
                detectedAt: Date.now(),
                candleTime: closedCandidate.time,
              });
            }
          }
        }

        // Flush immediately on bar close or new bar open; coalesce intra-bar open ticks to ~280ms to avoid React churn
        if (liveCandle.isClosed || !prevLast || liveCandle.time > prevLast.time) {
          if (candleFlushTimerRef.current) {
            clearTimeout(candleFlushTimerRef.current);
            candleFlushTimerRef.current = null;
          }
          pendingLiveCandleRef.current = null;
          flushLiveCandle(liveCandle);
        } else {
          pendingLiveCandleRef.current = liveCandle;
          if (!candleFlushTimerRef.current) {
            candleFlushTimerRef.current = setTimeout(() => {
              candleFlushTimerRef.current = null;
              const queued = pendingLiveCandleRef.current;
              pendingLiveCandleRef.current = null;
              if (queued && activePairKeyRef.current === `${symbol}|${timeframe}`) {
                flushLiveCandle(queued);
              }
            }, 280);
          }
        }
      },
    });

    const pollInterval = setInterval(async () => {
      if (wsConnectedRef.current) return;
      const reqPair = `${symbol}|${timeframe}`;
      try {
        const latest = await fetchFuturesKlines(symbol, timeframe, 5);
        if (activePairKeyRef.current !== reqPair) return;
        if (latest.candles.length > 0) {
          setCandles((prev) => {
            if (activePairKeyRef.current !== reqPair || prev.length === 0) return prev;
            return validateAndNormalizeCandles([...prev, ...latest.candles], timeframe);
          });
        }
      } catch {
        // ignore polling blip
      }
    }, 5000);

    return () => {
      unsubscribe();
      clearInterval(pollInterval);
      if (candleFlushTimerRef.current) {
        clearTimeout(candleFlushTimerRef.current);
        candleFlushTimerRef.current = null;
      }
      pendingLiveCandleRef.current = null;
    };
  }, [symbol, timeframe, recordVolumeBurst]);

  const liveDerivatives = useMemo<DerivativesData | null>(() => {
    if (!derivatives && !liveDepth) return null;
    const base: DerivativesData = derivatives || {
      symbol,
      fundingRate: 0,
      fundingRate8hAvg: 0,
      fundingZScore: 0,
      oiWeightedFunding: 0,
      markPrice: candlesRef.current[candlesRef.current.length - 1]?.close || 0,
      indexPrice: candlesRef.current[candlesRef.current.length - 1]?.close || 0,
      basisPct: 0,
      basisMomentumPct: 0,
      openInterest: 0,
      openInterestDeltaPct: 0,
      oiPriceRegime: 'Yatay OI',
      longShortAccountRatio: 1,
      topTraderPositionRatio: 1,
      takerBuySellRatio: 1,
      bidAskImbalance: 0,
      cascadeProbability: 0,
      source: 'Binance WS',
      updatedAt: Date.now(),
    };
    const withDepth =
      liveDepth && liveDepth.symbol === symbol
        ? {
            ...base,
            bidAskImbalance: liveDepth.bidAskImbalance,
            imbalanceScore: liveDepth.imbalanceScore,
            spreadBps: liveDepth.spreadBps,
            imbalanceDelta: liveDepth.imbalanceDelta,
            densityChangePct: liveDepth.densityChangePct,
            bidWallPrice: liveDepth.bidWallPrice,
            askWallPrice: liveDepth.askWallPrice,
            bidWallStrength: liveDepth.bidWallStrength,
            askWallStrength: liveDepth.askWallStrength,
            bidWalls: liveDepth.bidWalls,
            askWalls: liveDepth.askWalls,
            heatmapLevels: liveDepth.heatmapLevels,
            depthUpdatedAt: liveDepth.updatedAt,
          }
        : base;
    if (liqTotals.symbol !== symbol) return withDepth;
    return {
      ...withDepth,
      liquidationBuyUsd: liqTotals.buyUsd,
      liquidationSellUsd: liqTotals.sellUsd,
    };
  }, [derivatives, liveDepth, liqTotals, symbol]);

  // Throttle derivatives snapshot fed to evaluateSignalEngine so micro L2 depth jitter doesn't stall UI
  const [evalDerivatives, setEvalDerivatives] = useState<DerivativesData | null>(null);
  const lastEvalDerivSyncRef = useRef<{ time: number; imb: number; sym: string }>({ time: 0, imb: 0, sym: '' });
  useEffect(() => {
    if (!liveDerivatives) {
      setEvalDerivatives(null);
      return;
    }
    const now = Date.now();
    const prev = lastEvalDerivSyncRef.current;
    if (
      prev.sym !== symbol ||
      now - prev.time >= 1400 ||
      Math.abs(liveDerivatives.bidAskImbalance - prev.imb) >= 0.14
    ) {
      lastEvalDerivSyncRef.current = { time: now, imb: liveDerivatives.bidAskImbalance, sym: symbol };
      setEvalDerivatives(liveDerivatives);
    }
  }, [liveDerivatives, symbol]);

  const configHash = useMemo(() => computeSignalConfigHash(settings), [settings]);

  const lastClosedBarTime = useMemo(() => {
    for (let i = candles.length - 1; i >= 0; i--) {
      if (candles[i].isClosed) return candles[i].time;
    }
    return candles.length > 0 ? candles[candles.length - 1].time : 0;
  }, [candles]);

  // Structural closed-bar signature so intra-bar live ticks never trigger full evaluateSignalEngine re-computation
  const closedStructureKey = `${symbol}_${timeframe}_${candles.length}_${candles[0]?.time ?? 0}_${lastClosedBarTime}`;
  const evalCandlesRef = useRef<{ key: string; candles: Candle[] }>({ key: '', candles: [] });
  const evalCandles = useMemo(() => {
    if (evalCandlesRef.current.key !== closedStructureKey || evalCandlesRef.current.candles.length === 0) {
      evalCandlesRef.current = { key: closedStructureKey, candles };
    }
    return evalCandlesRef.current.candles;
  }, [closedStructureKey, candles]);

  const contextSettled =
    !chartLoading &&
    htfSettledKey === `${symbol}_${timeframe}` &&
    candles.length >= 55;

  const liveScoreboard = useMemo(() => computeScoreboardMetrics(ledger), [ledger]);

  // Compute raw Signal Assessment ONLY when closed bars / HTF / macro / throttled derivatives change
  const rawAssessment: SignalAssessment | null = useMemo(() => {
    if (evalCandles.length < 40) return null;
    try {
      return evaluateSignalEngine({
        symbol,
        timeframe,
        candles: evalCandles,
        candles4H,
        candles1D,
        btcCandles: symbol === 'BTCUSDT' ? undefined : btcCandles,
        derivatives: evalDerivatives,
        onChain,
        macro: enrichedMacro,
        weights: settings.weights,
        params: settings.indicatorParams,
        confidenceThreshold: settings.confidenceThreshold,
        aggressiveness: settings.aggressiveness,
        accountBalanceUsdt: settings.accountBalanceUsdt,
        riskPerTradePct: settings.riskPerTradePct,
        featureFlags: settings.featureFlags,
        calibrationModel,
        scoreboard: liveScoreboard,
        scannerRows: settledScannerRows,
      });
    } catch {
      return null;
    }
  }, [
    symbol,
    timeframe,
    evalCandles,
    candles4H,
    candles1D,
    btcCandles,
    evalDerivatives,
    onChain,
    enrichedMacro,
    settings,
    calibrationModel,
    liveScoreboard,
    settledScannerRows,
  ]);

  const activeLockKey = `${symbol}_${timeframe}`;
  const currentSignalLock = signalLocks[activeLockKey];

  // Apply deterministic Closed-Bar Signal Lock so page reload / intra-bar ticks never flip AL/SAT
  const assessment: SignalAssessment | null = useMemo(() => {
    if (!rawAssessment) return null;
    if (
      currentSignalLock &&
      currentSignalLock.lockedBarTime === lastClosedBarTime &&
      currentSignalLock.configHash === configHash
    ) {
      return {
        ...rawAssessment,
        timestamp: currentSignalLock.lockedBarTime,
        finalClass: currentSignalLock.finalClass,
        confidence: currentSignalLock.confidence,
        unifiedScore: currentSignalLock.unifiedScore,
        tradePlan: currentSignalLock.tradePlan,
        simpleVerdict: {
          ...rawAssessment.simpleVerdict,
          action: currentSignalLock.action,
          badgeText:
            currentSignalLock.action === 'BEKLE'
              ? 'BEKLE'
              : `${currentSignalLock.action} %${currentSignalLock.confidence}`,
          headline: `${rawAssessment.symbol} · ${currentSignalLock.action === 'BEKLE' ? 'BEKLE' : `${currentSignalLock.action} %${currentSignalLock.confidence}`}`,
          confidenceLabel: `Güven %${currentSignalLock.confidence}`,
        },
        reasons: currentSignalLock.reasons.length > 0 ? currentSignalLock.reasons : rawAssessment.reasons,
      };
    }
    return rawAssessment;
  }, [rawAssessment, currentSignalLock, lastClosedBarTime, configHash]);

  // Lock settled closed-bar decisions via strict Read-Before-Write SignalManager transaction
  useEffect(() => {
    if (!contextSettled || !rawAssessment || lastClosedBarTime <= 0) return;
    const existing = signalLocksRef.current[activeLockKey];
    if (existing && existing.lockedBarTime === lastClosedBarTime && existing.configHash === configHash) {
      return;
    }

    let cancelled = false;
    const syncUser = cloudUser && cloudHydratedRef.current ? cloudUser : null;

    void signalManager
      .lockClosedBarSignal(
        syncUser,
        rawAssessment,
        lastClosedBarTime,
        configHash,
        settings.confidenceThreshold
      )
      .then(({ lock }) => {
        if (cancelled) return;
        if (rawAssessment.commanderV3) {
          appendDecisionJournal({
            id: `${lock.symbol}-${lock.timeframe}-${lock.lockedBarTime}`,
            snapshotId: rawAssessment.commanderV3.snapshotId,
            configHash: rawAssessment.commanderV3.configHash,
            invariantCoreHash: rawAssessment.commanderV3.invariantCoreHash,
            symbol: lock.symbol,
            timeframe: lock.timeframe,
            barCloseAt: lock.lockedBarTime,
            action: lock.action,
            commanderClass: rawAssessment.commanderV3.statusLabel,
            setupFamily: rawAssessment.commanderV3.setupFamily,
            regimeCode: rawAssessment.commanderV3.regimeCode,
            recordedAt: Date.now(),
          });
        }
        setSignalLocks((prev) => {
          const cur = prev[activeLockKey];
          if (
            cur &&
            cur.lockedBarTime === lock.lockedBarTime &&
            cur.configHash === lock.configHash &&
            cur.action === lock.action
          ) {
            return prev;
          }
          const next = { ...prev, [activeLockKey]: lock };
          saveSignalLocks(next);
          return next;
        });
      })
      .catch(() => {
        if (cancelled) return;
        const candidate = signalManager.buildCandidateLock(
          rawAssessment,
          lastClosedBarTime,
          configHash,
          settings.confidenceThreshold,
          signalLocksRef.current[activeLockKey]
        );
        setSignalLocks((prev) => {
          const next = { ...prev, [activeLockKey]: candidate };
          saveSignalLocks(next);
          return next;
        });
      });

    return () => {
      cancelled = true;
    };
  }, [
    contextSettled,
    rawAssessment,
    lastClosedBarTime,
    activeLockKey,
    configHash,
    settings.confidenceThreshold,
    cloudUser,
  ]);

  const lastLedgerEvalRef = useRef<{ pair: string; barTime: number; lockKey: string; at: number; price: number }>({
    pair: '',
    barTime: 0,
    lockKey: '',
    at: 0,
    price: 0,
  });

  // Track confirmed signals in persistent Ledger + evaluate TP/SL & Post-Trade Audit via SignalManager + Firestore Read-Before-Write
  useEffect(() => {
    if (!assessment) return;
    const price = assessment.price;
    const now = Date.now();
    const pairKey = `${assessment.symbol}|${assessment.timeframe}`;
    const lockKey = `${currentSignalLock?.lockedBarTime ?? 0}|${currentSignalLock?.configHash ?? ''}|${contextSettled ? 1 : 0}`;
    const prevEval = lastLedgerEvalRef.current;
    if (
      prevEval.pair === pairKey &&
      prevEval.barTime === lastClosedBarTime &&
      prevEval.lockKey === lockKey &&
      prevEval.price > 0 &&
      Math.abs(price - prevEval.price) / prevEval.price < 0.0015 &&
      now - prevEval.at < 3000
    ) {
      return;
    }
    lastLedgerEvalRef.current = { pair: pairKey, barTime: lastClosedBarTime, lockKey, at: now, price };

    const changedRecords: TrackedSignalRecord[] = [];

    setLedger((prev) => {
      let changed = false;
      const next = prev.map((rec) => {
        if (rec.symbol !== assessment.symbol) return rec;
        const needsEval =
          rec.status === 'AÇIK' ||
          rec.status === 'TP1 VURDU' ||
          !rec.audit;
        if (!needsEval) return rec;

        const candlesForEval = rec.timeframe === assessment.timeframe ? candles : [];
        const { updated, changed: evalChanged } = signalManager.evaluateSignalAgainstCandles(
          rec,
          candlesForEval,
          price
        );
        if (evalChanged) {
          changed = true;
          changedRecords.push(updated);
          return updated;
        }
        return rec;
      });

      const isConfirmed =
        assessment.finalClass === 'AL' ||
        assessment.finalClass === 'GÜÇLÜ AL' ||
        assessment.finalClass === 'SAT' ||
        assessment.finalClass === 'GÜÇLÜ SAT';

      const isLockedForBar =
        Boolean(
          currentSignalLock &&
          currentSignalLock.lockedBarTime === lastClosedBarTime &&
          currentSignalLock.configHash === configHash
        );

      if (contextSettled && isLockedForBar && isConfirmed && assessment.tradePlan.direction !== 'BEKLE') {
        const id = `${assessment.symbol}-${assessment.timeframe}-${lastClosedBarTime}`;
        const existingOpenSameDir = next.some(
          (r) =>
            r.symbol === assessment.symbol &&
            r.timeframe === assessment.timeframe &&
            r.status === 'AÇIK' &&
            r.direction === (assessment.finalClass.includes('AL') ? 'AL' : 'SAT') &&
            Math.abs(lastClosedBarTime - r.time) < tfToSeconds(assessment.timeframe) * 4
        );
        if (!next.some((r) => r.id === id) && !existingOpenSameDir) {
          changed = true;
          const created: TrackedSignalRecord = {
            id,
            symbol: assessment.symbol,
            timeframe: assessment.timeframe,
            time: lastClosedBarTime,
            direction: assessment.finalClass.includes('AL') ? 'AL' : 'SAT',
            signalClass: assessment.finalClass,
            entryPrice: assessment.tradePlan.entry,
            stopLoss: assessment.tradePlan.stopLoss,
            tp1: assessment.tradePlan.tp1,
            tp2: assessment.tradePlan.tp2,
            confidence: assessment.confidence,
            reasons: assessment.reasons.slice(0, 12),
            status: 'AÇIK',
            resultR: 0,
            evidenceSnapshot: assessment.directionalEvidence
              ? {
                  dominantDirection: assessment.directionalEvidence.dominantDirection,
                  netEdge: assessment.directionalEvidence.netDirectionalEdge,
                  confirmingReasons: assessment.directionalEvidence.confirmingItems
                    .slice(0, 8)
                    .map((it) => `${it.dimension}: ${it.title} (${it.direction} %${it.reliabilityPct})`),
                  conflictingReasons: assessment.directionalEvidence.conflictingItems
                    .slice(0, 8)
                    .map((it) => `${it.dimension}: ${it.title} (${it.direction} %${it.reliabilityPct})`),
                  regime: assessment.regime,
                }
              : undefined,
          };
          next.unshift(created);
          changedRecords.push(created);
        }
      }

      if (changed) saveSignalLedger(next);
      return changed ? next : prev;
    });

    if (changedRecords.length > 0 && cloudUser && cloudHydratedRef.current) {
      for (const rec of changedRecords) {
        void signalManager.persistSignalReadBeforeWrite(cloudUser, rec, configHash).catch(() => {
          // keep local ledger intact
        });
      }
    }
  }, [assessment, candles, contextSettled, currentSignalLock, lastClosedBarTime, configHash, cloudUser]);

  // Auto-dismiss transient alert banner after 7s
  useEffect(() => {
    if (!alertBanner) return;
    const t = setTimeout(() => setAlertBanner(null), 7000);
    return () => clearTimeout(t);
  }, [alertBanner]);

  // Helper to dispatch browser/mobile push notification + sound alert + device vibration safely
  const dispatchPushAndVibrate = useCallback(
    (
      title: string,
      body: string,
      tag: string,
      vibratePattern: number[] = [150, 60, 150],
      soundKind: SignalNotificationDirection | 'ALARM' | 'TEST' = 'ALARM',
      forceBrowserPush = false
    ) => {
      const s = settingsRef.current;
      if (s.soundAlertsEnabled !== false) {
        void playSignalAlertSound(soundKind);
      }
      if (
        s.vibrationEnabled !== false &&
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        try {
          navigator.vibrate(vibratePattern);
        } catch {
          // ignore vibration restrictions
        }
      }
      if (
        (forceBrowserPush || s.notificationsEnabled) &&
        typeof window !== 'undefined' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        void dispatchSystemBrowserNotification(
          title,
          body,
          tag,
          s.vibrationEnabled !== false ? vibratePattern : undefined
        );
      }
    },
    []
  );

  const evaluateCommanderTrades = useCallback(
    (extraPrices?: Map<string, number>) => {
      const currentList = commanderTradesRef.current;
      const openList = currentList.filter((t) => t.status === 'OPEN');
      if (openList.length === 0) return;

      const activeChartClose = candlesRef.current[candlesRef.current.length - 1]?.close ?? 0;
      const now = Date.now();
      let changed = false;
      const notificationsToFire: Array<{
        id: string;
        title: string;
        body: string;
        tone: 'bull' | 'bear' | 'info';
        sound: SignalNotificationDirection | 'ALARM';
        vibrate: number[];
      }> = [];

      const nextList = currentList.map((t) => {
        if (t.status !== 'OPEN') return t;
        const symPrice =
          extraPrices?.get(t.symbol) ??
          (t.symbol === symbol && activeChartClose > 0
            ? activeChartClose
            : tickers.get(t.symbol)?.lastPrice ?? 0);

        if (!Number.isFinite(symPrice) || symPrice <= 0) return t;

        const isLong = t.side === 'LONG';
        const relDelta = t.lastPrice > 0 ? Math.abs(symPrice - t.lastPrice) / t.lastPrice : 1;
        let updated: CommanderTrackedTrade = t;
        if (relDelta >= 0.001 || now - t.lastCheckedAt >= 15000) {
          updated = { ...t, lastPrice: symPrice, lastCheckedAt: now };
          changed = true;
        }

        const hitTp1 = isLong ? symPrice >= t.tp1 : symPrice <= t.tp1;
        const hitStop = isLong ? symPrice <= t.stopLoss : symPrice >= t.stopLoss;

        if (hitTp1 && !t.tp1HitNotified) {
          changed = true;
          updated = {
            ...updated,
            status: 'TP1_HIT',
            tp1HitNotified: true,
            tp1ApproachingWarned: true,
          };
          notificationsToFire.push({
            id: `cmd-tp1-${t.id}`,
            title: `${t.symbol} TP1 Hedefine Ulaştı`,
            body: `${t.side} işlemin TP1 ($${formatPrice(t.tp1)}) hedefine geldi · Anlık: $${formatPrice(symPrice)}`,
            tone: 'bull',
            sound: 'AL',
            vibrate: [220, 80, 220, 80, 260],
          });
          return updated;
        }

        if (hitStop && !t.stopHitNotified) {
          changed = true;
          updated = {
            ...updated,
            status: 'STOP_HIT',
            stopHitNotified: true,
            stopApproachingWarned: true,
          };
          notificationsToFire.push({
            id: `cmd-stop-${t.id}`,
            title: `${t.symbol} Zarar Kes (Stop) Tetiklendi`,
            body: `${t.side} işlemin Stop ($${formatPrice(t.stopLoss)}) sınırına ulaştı · Anlık: $${formatPrice(symPrice)}`,
            tone: 'bear',
            sound: 'SAT',
            vibrate: [280, 80, 280, 80, 280],
          });
          return updated;
        }

        const tpSpan = Math.abs(t.tp1 - t.entryPrice);
        const tpProgress = tpSpan > 0 ? (isLong ? symPrice - t.entryPrice : t.entryPrice - symPrice) / tpSpan : 0;
        const tpDistPct = symPrice > 0 ? (Math.abs(t.tp1 - symPrice) / symPrice) * 100 : 99;
        if (!t.tp1ApproachingWarned && (tpProgress >= 0.8 || tpDistPct <= 0.35)) {
          changed = true;
          updated = { ...updated, tp1ApproachingWarned: true };
          notificationsToFire.push({
            id: `cmd-tp1-near-${t.id}`,
            title: `${t.symbol} TP1 Hedefine Yaklaşıyor`,
            body: `Anlık $${formatPrice(symPrice)} · TP1 $${formatPrice(t.tp1)} — Kâr almaya hazırlan`,
            tone: 'bull',
            sound: 'AL',
            vibrate: [160, 60, 160],
          });
        }

        const slSpan = Math.abs(t.entryPrice - t.stopLoss);
        const slProgress = slSpan > 0 ? (isLong ? t.entryPrice - symPrice : symPrice - t.entryPrice) / slSpan : 0;
        const slDistPct = symPrice > 0 ? (Math.abs(symPrice - t.stopLoss) / symPrice) * 100 : 99;
        if (!t.stopApproachingWarned && (slProgress >= 0.72 || slDistPct <= 0.35)) {
          changed = true;
          updated = { ...updated, stopApproachingWarned: true };
          notificationsToFire.push({
            id: `cmd-sl-near-${t.id}`,
            title: `${t.symbol} Zarar Kes Sınırına Yaklaşıyor!`,
            body: `Anlık $${formatPrice(symPrice)} · Stop $${formatPrice(t.stopLoss)} — Zarar kes olacak!`,
            tone: 'bear',
            sound: 'SAT',
            vibrate: [240, 70, 240],
          });
        }

        return updated;
      });

      if (changed) {
        commanderTradesRef.current = nextList;
        setCommanderTrades(nextList);
        saveCommanderTrades(nextList);
      }

      if (notificationsToFire.length > 0) {
        const first = notificationsToFire[0];
        setAlertBanner({
          id: first.id,
          title: first.title,
          body: first.body,
          tone: first.tone,
        });
        for (const n of notificationsToFire) {
          dispatchPushAndVibrate(n.title, n.body, n.id, n.vibrate, n.sound, true);
        }
      }
    },
    [dispatchPushAndVibrate, symbol, tickers]
  );

  const handleTrackCommanderTrade = useCallback(
    (
      draft: Omit<
        CommanderTrackedTrade,
        'id' | 'status' | 'createdAt' | 'lastPrice' | 'lastCheckedAt'
      > & { currentPrice?: number }
    ): CommanderTrackedTrade => {
      unlockAlertAudio();
      void ensureNotificationServiceWorker();
      if (typeof window !== 'undefined' && typeof Notification !== 'undefined') {
        if (Notification.permission === 'default') {
          void Notification.requestPermission().then((perm) => {
            if (perm === 'granted' && !settingsRef.current.notificationsEnabled) {
              handleUpdateNotificationPrefs({ notificationsEnabled: true });
            }
          });
        } else if (Notification.permission === 'granted' && !settingsRef.current.notificationsEnabled) {
          handleUpdateNotificationPrefs({ notificationsEnabled: true });
        }
      }

      const now = Date.now();
      const sym = draft.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const livePx =
        draft.currentPrice && draft.currentPrice > 0
          ? draft.currentPrice
          : tickers.get(sym)?.lastPrice || draft.entryPrice;

      const created: CommanderTrackedTrade = {
        id: `cmd_tr_${sym}_${now}`,
        symbol: sym,
        side: draft.side,
        timeframe: draft.timeframe,
        marketType: draft.marketType,
        entryPrice: draft.entryPrice,
        tp1: draft.tp1,
        tp2: draft.tp2,
        stopLoss: draft.stopLoss,
        confidence: draft.confidence,
        riskPct: draft.riskPct,
        status: 'OPEN',
        createdAt: now,
        lastPrice: livePx,
        lastCheckedAt: now,
        note: draft.note,
      };

      setCommanderTrades((prev) => {
        const filtered = prev.filter((p) => !(p.symbol === sym && p.side === draft.side && p.status === 'OPEN'));
        const next = [created, ...filtered].slice(0, 50);
        commanderTradesRef.current = next;
        saveCommanderTrades(next);
        return next;
      });

      setAlertBanner({
        id: `track-${created.id}`,
        title: `${sym} ${draft.side} Arka Plan Takibi Başladı`,
        body: `Giriş $${formatPrice(draft.entryPrice)} · TP1 $${formatPrice(draft.tp1)} · Stop $${formatPrice(draft.stopLoss)} izleniyor.`,
        tone: draft.side === 'LONG' ? 'bull' : 'bear',
      });

      return created;
    },
    [handleUpdateNotificationPrefs, tickers]
  );

  const handleCloseCommanderTrade = useCallback((id: string) => {
    setCommanderTrades((prev) => {
      const next = prev.map((t) => (t.id === id ? { ...t, status: 'CLOSED' as const } : t));
      commanderTradesRef.current = next;
      saveCommanderTrades(next);
      return next;
    });
  }, []);

  const handleRemoveCommanderTrade = useCallback((id: string) => {
    setCommanderTrades((prev) => {
      const next = prev.filter((t) => t.id !== id);
      commanderTradesRef.current = next;
      saveCommanderTrades(next);
      return next;
    });
  }, []);

  // Live reactive evaluation when chart candles or 24h tickers update
  useEffect(() => {
    if (commanderTradesRef.current.some((t) => t.status === 'OPEN')) {
      evaluateCommanderTrades();
    }
  }, [candles, tickers, evaluateCommanderTrades]);

  // Persistent 10s background price poller for open tracked trades (works across all tabs & browser background)
  const hasOpenCommanderTrade = commanderTrades.some((t) => t.status === 'OPEN');
  useEffect(() => {
    if (!hasOpenCommanderTrade) return;
    let cancelled = false;

    const pollOpenTrades = async () => {
      const open = commanderTradesRef.current.filter((t) => t.status === 'OPEN');
      if (open.length === 0 || cancelled) return;
      const priceMap = new Map<string, number>();

      await Promise.allSettled(
        open.map(async (t) => {
          const base =
            t.marketType === 'SPOT'
              ? 'https://api.binance.com/api/v3'
              : 'https://fapi.binance.com/fapi/v1';
          try {
            const res = await fetch(`${base}/ticker/price?symbol=${encodeURIComponent(t.symbol)}`, {
              signal: AbortSignal.timeout(4500),
            });
            if (res.ok) {
              const data = (await res.json()) as { price?: string };
              const px = Number(data.price);
              if (Number.isFinite(px) && px > 0) {
                priceMap.set(t.symbol, px);
                return;
              }
            }
          } catch {
            // fallback to spot endpoint if futures fails
          }
          if (t.marketType !== 'SPOT') {
            try {
              const res = await fetch(
                `https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(t.symbol)}`,
                { signal: AbortSignal.timeout(4500) }
              );
              if (res.ok) {
                const data = (await res.json()) as { price?: string };
                const px = Number(data.price);
                if (Number.isFinite(px) && px > 0) priceMap.set(t.symbol, px);
              }
            } catch {
              // ignore network hiccup
            }
          }
        })
      );

      if (!cancelled && priceMap.size > 0) {
        evaluateCommanderTrades(priceMap);
      }
    };

    void pollOpenTrades();
    const timer = setInterval(pollOpenTrades, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasOpenCommanderTrade, evaluateCommanderTrades]);

  // Evaluate active user price alerts against live chart price & 24h tickers
  useEffect(() => {
    const activeAlerts = priceAlerts.filter((a) => a.active);
    if (activeAlerts.length === 0) return;

    const activeChartClose = candles[candles.length - 1]?.close ?? 0;
    const triggeredList: PriceAlertItem[] = [];

    for (const al of activeAlerts) {
      const liveSymPrice =
        al.symbol === symbol && activeChartClose > 0
          ? activeChartClose
          : tickers.get(al.symbol)?.lastPrice ?? 0;
      if (!Number.isFinite(liveSymPrice) || liveSymPrice <= 0) continue;

      const hit =
        al.condition === 'ABOVE'
          ? liveSymPrice >= al.targetPrice
          : liveSymPrice <= al.targetPrice;
      if (hit) triggeredList.push(al);
    }

    if (triggeredList.length === 0) return;

    const hitIds = new Set(triggeredList.map((t) => t.id));
    const now = Date.now();
    setPriceAlerts((prev) => {
      const next = prev.map((item) =>
        hitIds.has(item.id) ? { ...item, active: false, triggeredAt: now } : item
      );
      savePriceAlerts(next);
      return next;
    });

    const first = triggeredList[0];
    const dirText = first.condition === 'ABOVE' ? 'Üstüne Çıktı (≥)' : 'Altına İndi (≤)';
    const title = `NEXUS Fiyat Alarmı · ${first.symbol}`;
    const body = `${first.symbol} hedef seviye $${formatPrice(first.targetPrice)} ${dirText}.`;
    setAlertBanner({
      id: `hit-${first.id}`,
      title,
      body,
      tone: first.condition === 'ABOVE' ? 'bull' : 'bear',
    });
    dispatchPushAndVibrate(title, body, `price-alert-${first.id}`, [180, 70, 180, 70, 180], 'ALARM');
  }, [priceAlerts, candles, symbol, tickers, dispatchPushAndVibrate]);

  // Evaluate user's customizable Notification Rules across closed bars & selected timeframes
  useEffect(() => {
    const rules = settings.alertRules;
    if (!contextSettled || !rules?.enabled) return;
    if (!settings.notificationsEnabled && settings.soundAlertsEnabled === false && settings.vibrationEnabled === false) {
      return;
    }

    const activeTfEntries = (Object.entries(mtfCandles) as [Timeframe, Candle[]][]).filter(
      ([tf, list]) => Array.isArray(list) && list.length >= 40 && (rules.timeframes.length === 0 || rules.timeframes.includes(tf))
    );

    const triggeredHits = [];
    for (const [tfKey, tfCandles] of activeTfEntries) {
      const hit = evaluateNotificationRulesForSnapshot({
        symbol,
        timeframe: tfKey,
        candles: tfCandles,
        assessment: tfKey === timeframe ? assessment : null,
        rules,
        mtfCandles,
      });
      if (hit && !firedRuleAlertsRef.current.has(hit.id)) {
        triggeredHits.push(hit);
      }
    }

    // Check WATCHLIST / ALL scanner rows if enabled
    if (rules.scope !== 'ACTIVE' && settledScannerRows.length > 0) {
      const watchSet = new Set(watchlist);
      const tfFilter = rules.timeframes.length > 0 ? rules.timeframes : (['15m', '30m', '1h', '4h', '1d', '1w'] as Timeframe[]);
      for (const row of settledScannerRows) {
        if (row.symbol === symbol) continue;
        if (rules.scope === 'WATCHLIST' && !watchSet.has(row.symbol)) continue;
        if (row.confidence < rules.minConfidence) continue;
        for (const tfKey of tfFilter) {
          const cell = row.tfCells[tfKey as keyof typeof row.tfCells];
          if (!cell || cell.direction === 'NÖTR' || cell.confidence < rules.minConfidence) continue;
          const mappedDir: SignalNotificationDirection | null =
            cell.direction === 'AL'
              ? row.bub3State === 'DİP' && rules.directions.includes('DİP')
                ? 'DİP'
                : rules.directions.includes('AL')
                ? 'AL'
                : null
              : row.bub3State === 'TEPE' && rules.directions.includes('TEPE')
              ? 'TEPE'
              : rules.directions.includes('SAT')
              ? 'SAT'
              : null;
          if (!mappedDir) continue;
          const hitId = `SCAN|${row.symbol}|${tfKey}|${row.closedBarTime ?? 0}|${mappedDir}`;
          if (firedRuleAlertsRef.current.has(hitId)) continue;
          triggeredHits.push({
            id: hitId,
            symbol: row.symbol,
            timeframe: tfKey,
            barTime: row.closedBarTime ?? Date.now(),
            direction: mappedDir,
            confidence: cell.confidence,
            title: `NEXUS Tarayıcı ${mappedDir} · ${row.symbol} (${tfKey})`,
            body: `${cell.signalClass} · Güven %${cell.confidence} · ${row.formationLabel || row.reasonSummary}`,
            sources: [cell.signalClass],
          });
          break;
        }
        if (triggeredHits.length >= 2) break;
      }
    }

    if (triggeredHits.length === 0) return;

    // Pick highest confidence match for banner + push + sound (avoid burst spam)
    triggeredHits.sort((a, b) => b.confidence - a.confidence);
    for (const h of triggeredHits) {
      firedRuleAlertsRef.current.add(h.id);
    }
    if (firedRuleAlertsRef.current.size > 400) {
      firedRuleAlertsRef.current.clear();
      firedRuleAlertsRef.current.add(triggeredHits[0].id);
    }

    const best = triggeredHits[0];
    lastStrongSignalNotifiedRef.current = best.id;
    const isBull = best.direction === 'AL' || best.direction === 'DİP';
    setAlertBanner({
      id: best.id,
      title: best.title,
      body: best.body,
      tone: isBull ? 'bull' : 'bear',
    });
    dispatchPushAndVibrate(
      best.title,
      best.body,
      `rule-${best.id}`,
      isBull ? [120, 50, 180] : [200, 60, 200],
      best.direction
    );
  }, [
    contextSettled,
    symbol,
    timeframe,
    assessment,
    mtfCandles,
    settledScannerRows,
    watchlist,
    settings.alertRules,
    settings.notificationsEnabled,
    settings.soundAlertsEnabled,
    settings.vibrationEnabled,
    dispatchPushAndVibrate,
  ]);

  // 200-Coin × 6-TF Background Scanner (Closed-Bar Deterministic & Hysteresis Locked)
  const runFullScanner = useCallback(async () => {
    if (scanRunningRef.current) return;
    scanRunningRef.current = true;
    const targetList = universe.slice(0, 200);
    setScanProgress({ running: true, done: 0, total: targetList.length, currentSymbol: targetList[0] || '' });

    const prevRowsMap = new Map<string, ScannerCoinRow>(scannerRowsRef.current.map((r) => [r.symbol, r]));
    const scanConfigHash = computeSignalConfigHash(settings);
    const sameConfig =
      scannerConfigHashRef.current !== '' && scannerConfigHashRef.current === scanConfigHash;

    const collected: ScannerCoinRow[] = [];
    const batchSize = 4;

    const getLastClosedTime = (cs: Candle[]): number => {
      if (cs.length === 0) return 0;
      const last = cs[cs.length - 1];
      return last.isClosed ? last.time : (cs[cs.length - 2]?.time ?? 0);
    };

    try {
      for (let i = 0; i < targetList.length; i += batchSize) {
        const batch = targetList.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          batch.map(async (sym) => {
            const prevRow = prevRowsMap.get(sym);
            const t24 = tickers.get(sym);
            const canTryFastLock = Boolean(
              prevRow &&
                sameConfig &&
                prevRow.tfCells &&
                Object.keys(prevRow.tfCells).length === 6 &&
                Number.isFinite(prevRow.closedBarTime)
            );

            let prefetched1h: Candle[] | null = null;
            if (canTryFastLock && prevRow) {
              try {
                const r1hFast = await fetchFuturesKlines(sym, '1h', 180);
                const c1hFast = r1hFast.candles;
                if (c1hFast.length >= 40 && getLastClosedTime(c1hFast) === prevRow.closedBarTime) {
                  return {
                    ...prevRow,
                    price: t24?.lastPrice || c1hFast[c1hFast.length - 1]?.close || prevRow.price,
                    change24h: t24?.priceChangePercent ?? prevRow.change24h,
                    stabilityTag: 'KİLİTLİ' as const,
                    updatedAt: Date.now(),
                  };
                }
                prefetched1h = c1hFast;
              } catch {
                // fallback to full fetch below
              }
            }

            const [r15m, r30m, r1h, r4h, r1d, r1w] = await Promise.allSettled([
              fetchFuturesKlines(sym, '15m', 120),
              fetchFuturesKlines(sym, '30m', 120),
              prefetched1h ? Promise.resolve({ candles: prefetched1h }) : fetchFuturesKlines(sym, '1h', 180),
              fetchFuturesKlines(sym, '4h', 140),
              fetchFuturesKlines(sym, '1d', 120),
              fetchFuturesKlines(sym, '1w', 80),
            ]);

            const c1h = r1h.status === 'fulfilled' ? r1h.value.candles : [];
            if (c1h.length < 40) return null;
            const c4h = r4h.status === 'fulfilled' ? r4h.value.candles : undefined;
            const c1d = r1d.status === 'fulfilled' ? r1d.value.candles : undefined;

            const evalMap: Record<'15m' | '30m' | '1h' | '4h' | '1d' | '1w', Candle[] | undefined> = {
              '15m': r15m.status === 'fulfilled' ? r15m.value.candles : undefined,
              '30m': r30m.status === 'fulfilled' ? r30m.value.candles : undefined,
              '1h': c1h,
              '4h': c4h,
              '1d': c1d,
              '1w': r1w.status === 'fulfilled' ? r1w.value.candles : undefined,
            };

            const mainAssess = evaluateSignalEngine({
              symbol: sym,
              timeframe: '1h',
              candles: c1h,
              candles4H: c4h,
              candles1D: c1d,
              onChain,
              macro: enrichedMacro,
              weights: settings.weights,
              params: settings.indicatorParams,
              confidenceThreshold: settings.confidenceThreshold,
              aggressiveness: settings.aggressiveness,
              accountBalanceUsdt: settings.accountBalanceUsdt,
              riskPerTradePct: settings.riskPerTradePct,
            });

            const closedBarTime = mainAssess.timestamp;

            // Closed-bar lock: if the 1h closed bar and calibration config are identical, hold exact locked verdict to prevent churn
            if (
              prevRow &&
              prevRow.closedBarTime === closedBarTime &&
              sameConfig &&
              prevRow.tfCells &&
              Object.keys(prevRow.tfCells).length === 6
            ) {
              return {
                ...prevRow,
                price: t24?.lastPrice || mainAssess.price || prevRow.price,
                change24h: t24?.priceChangePercent ?? prevRow.change24h,
                stabilityTag: 'KİLİTLİ' as const,
                updatedAt: Date.now(),
              };
            }

            const tfWeights: Record<'15m' | '30m' | '1h' | '4h' | '1d' | '1w', number> = {
              '1w': 1,
              '1d': 2,
              '4h': 3,
              '1h': 2,
              '30m': 1,
              '15m': 1,
            };

            const tfCells = {} as Record<'15m' | '30m' | '1h' | '4h' | '1d' | '1w', ScannerTfCell>;
            let alignNum = 0;
            let alignDen = 0;
            const mainDir = mainAssess.unifiedScore >= 55 ? 1 : mainAssess.unifiedScore <= 45 ? -1 : 0;

            (['15m', '30m', '1h', '4h', '1d', '1w'] as const).forEach((tfKey) => {
              const cs = evalMap[tfKey];
              if (cs && cs.length >= 40) {
                const a =
                  tfKey === '1h'
                    ? mainAssess
                    : evaluateSignalEngine({
                        symbol: sym,
                        timeframe: tfKey,
                        candles: cs,
                        candles4H: c4h,
                        candles1D: c1d,
                        onChain,
                        macro: enrichedMacro,
                        weights: settings.weights,
                        params: settings.indicatorParams,
                        confidenceThreshold: settings.confidenceThreshold,
                        aggressiveness: settings.aggressiveness,
                        accountBalanceUsdt: settings.accountBalanceUsdt,
                        riskPerTradePct: settings.riskPerTradePct,
                        scanLite: true,
                      });
                const dir = a.finalClass.includes('AL') ? 'AL' : a.finalClass.includes('SAT') ? 'SAT' : 'NÖTR';
                tfCells[tfKey] = {
                  timeframe: tfKey,
                  direction: dir,
                  score: a.unifiedScore,
                  confidence: a.confidence,
                  signalClass: a.finalClass,
                };
                const dNum = dir === 'AL' ? 1 : dir === 'SAT' ? -1 : 0;
                alignDen += tfWeights[tfKey];
                if (mainDir !== 0 && dNum === mainDir) alignNum += tfWeights[tfKey];
              } else {
                tfCells[tfKey] = {
                  timeframe: tfKey,
                  direction: 'NÖTR',
                  score: 50,
                  confidence: 0,
                  signalClass: 'NÖTR',
                };
              }
            });

            const tfAlignmentScore = alignDen > 0 ? Math.round((alignNum / alignDen) * 100) : 0;

            // Multi-pillar metadata: active formations, AutoFib status, temporal indicator consensus
            const confirmedForms = (mainAssess.formations ?? []).filter(
              (f) => f.stage === 'TAMAMLANDI' && f.confidence > 0
            );
            const topFormation =
              confirmedForms.length > 0
                ? [...confirmedForms].sort((a, b) => b.confidence - a.confidence)[0]
                : null;
            const formationLabel = topFormation
              ? `${topFormation.name} (${topFormation.predictedDirection === 'YUKARI' ? 'AL' : topFormation.predictedDirection === 'AŞAĞI' ? 'SAT' : 'NÖTR'})`
              : mainAssess.keyMetrics.pattern4H?.name || mainAssess.keyMetrics.pattern1D?.name || '—';

            const fibVote = mainAssess.votes.find((v) => v.name.includes('AutoFib'))?.vote ?? 'NÖTR';
            const fibStatus: 'TEYİT' | 'ÇELİŞKİ' | 'NÖTR' =
              mainDir > 0
                ? fibVote === 'AL'
                  ? 'TEYİT'
                  : fibVote === 'SAT'
                  ? 'ÇELİŞKİ'
                  : 'NÖTR'
                : mainDir < 0
                ? fibVote === 'SAT'
                  ? 'TEYİT'
                  : fibVote === 'AL'
                  ? 'ÇELİŞKİ'
                  : 'NÖTR'
                : 'NÖTR';

            const temporalList = mainAssess.temporalTopIndicators ?? [];
            let temporalSupportPct = 0;
            if (temporalList.length > 0 && mainDir !== 0) {
              const totalAcc = temporalList.reduce((acc, t) => acc + Math.max(1, t.accuracyPct), 0);
              const matchAcc = temporalList.reduce((acc, t) => {
                const match = (mainDir > 0 && t.vote === 'AL') || (mainDir < 0 && t.vote === 'SAT');
                return acc + (match ? Math.max(1, t.accuracyPct) : 0);
              }, 0);
              temporalSupportPct = totalAcc > 0 ? Math.round((matchAcc / totalAcc) * 100) : 0;
            }

            // Direction hysteresis guard across consecutive closed bars (prevents AL <-> SAT whipsaws)
            let finalClass = mainAssess.finalClass;
            let primaryScore = mainAssess.unifiedScore;
            let isConfirmed =
              finalClass === 'AL' ||
              finalClass === 'GÜÇLÜ AL' ||
              finalClass === 'SAT' ||
              finalClass === 'GÜÇLÜ SAT';
            let isEarly = finalClass === 'ERKEN AL' || finalClass === 'ERKEN SAT';
            let stabilityTag: 'STABİL' | 'YENİ' | 'KİLİTLİ' = 'YENİ';

            const prevDir = prevRow
              ? prevRow.signalClass.includes('AL')
                ? 1
                : prevRow.signalClass.includes('SAT')
                ? -1
                : 0
              : 0;
            const newDir = finalClass.includes('AL') ? 1 : finalClass.includes('SAT') ? -1 : 0;

            if (prevRow && prevDir !== 0 && newDir !== 0 && prevDir !== newDir) {
              const scoreSwing = Math.abs(primaryScore - prevRow.primaryScore);
              const strongOverride =
                scoreSwing >= 10 &&
                ((tfAlignmentScore >= 65 && mainAssess.htfAligned) || mainAssess.confidence >= 74);
              if (!strongOverride) {
                finalClass = 'NÖTR';
                primaryScore = 50;
                isConfirmed = false;
                isEarly = false;
                stabilityTag = 'STABİL';
              } else {
                stabilityTag = 'YENİ';
              }
            } else if (prevRow && prevDir === newDir && prevDir !== 0) {
              stabilityTag = 'STABİL';
            }

            if (
              settings.notificationsEnabled &&
              watchlist.includes(sym) &&
              (finalClass === 'GÜÇLÜ AL' || finalClass === 'GÜÇLÜ SAT')
            ) {
              if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                new Notification(`NEXUS QE · ${sym}`, {
                  body: `${finalClass} (Güven %${mainAssess.confidence}) · ${mainAssess.reasons[0] || ''}`,
                });
              }
              navigator.vibrate?.(120);
            }

            // Detect genuine recent 1h closed-bar volume bursts (up or down) for meaningful top-5 feed
            if (c1h.length >= 25) {
              const latestClosed = c1h[c1h.length - 2];
              const lookbackSlice = c1h.slice(-22, -2);
              const meanVol =
                lookbackSlice.reduce((sum, bar) => sum + bar.volume, 0) / Math.max(1, lookbackSlice.length);
              const rvolBar = meanVol > 0 ? latestClosed.volume / meanVol : 0;
              const movePct =
                latestClosed.open > 0 ? ((latestClosed.close - latestClosed.open) / latestClosed.open) * 100 : 0;
              const quoteVol = latestClosed.quoteVolume ?? latestClosed.volume * latestClosed.close;
              if (rvolBar >= 2.4 && Math.abs(movePct) >= 0.85 && quoteVol >= 3_000_000) {
                recordVolumeBurst({
                  id: `${sym}-1h-${latestClosed.time}-${latestClosed.close >= latestClosed.open ? 'UP' : 'DN'}`,
                  symbol: sym,
                  direction: latestClosed.close >= latestClosed.open ? 'YUKARI' : 'AŞAĞI',
                  rvol: Number(rvolBar.toFixed(2)),
                  priceChangePct: Number(movePct.toFixed(2)),
                  price: latestClosed.close,
                  quoteVolumeUsdt: quoteVol,
                  timeframe: '1h',
                  detectedAt: Date.now(),
                  candleTime: latestClosed.time,
                });
              }
            }

            const dir4h = tfCells['4h']?.direction;
            const dir1d = tfCells['1d']?.direction;
            const dir1w = tfCells['1w']?.direction;
            const isLongTermAligned =
              (primaryScore >= 55 && dir4h === 'AL' && (dir1d === 'AL' || dir1w === 'AL')) ||
              (primaryScore <= 45 && dir4h === 'SAT' && (dir1d === 'SAT' || dir1w === 'SAT')) ||
              tfAlignmentScore >= 75;
            const tradeHorizon: 'KISA SÜRELİ' | 'UZUN SÜRELİ' = isLongTermAligned ? 'UZUN SÜRELİ' : 'KISA SÜRELİ';
            const tradeHorizonLabel = isLongTermAligned
              ? 'Orta / Uzun Süreli (Ana Trend)'
              : 'Kısa Süreli (Scalp / Gün İçi)';

            const row: ScannerCoinRow = {
              symbol: sym,
              price: t24?.lastPrice || mainAssess.price,
              change24h: t24?.priceChangePercent ?? 0,
              tfCells,
              tfAlignmentScore,
              isHtfAligned: tfAlignmentScore >= 70 && mainAssess.htfAligned,
              primaryScore,
              confidence: mainAssess.confidence,
              signalClass: finalClass,
              isConfirmed,
              isEarly,
              regime: mainAssess.regime,
              rsi: mainAssess.keyMetrics.rsi,
              stochK: mainAssess.keyMetrics.stochK,
              macdHistDir: mainAssess.keyMetrics.macdHistDir,
              adx: mainAssess.keyMetrics.adx,
              atrPct: mainAssess.keyMetrics.atrPct,
              bub3State:
                mainAssess.bub3.stateLabel === 'AŞIRI SATIM'
                  ? 'DİP'
                  : mainAssess.bub3.stateLabel === 'AŞIRI ALIM'
                  ? 'TEPE'
                  : 'NÖTR',
              bub3Value: mainAssess.bub3.currentValue,
              obvSlope: mainAssess.keyMetrics.obvSlope,
              cvdDelta: mainAssess.keyMetrics.cvdDelta,
              rvol: mainAssess.keyMetrics.rvol,
              fundingZ: 0,
              oiDeltaPct: 0,
              lsRatio: 1,
              pattern4H: mainAssess.keyMetrics.pattern4H?.name || '—',
              pattern1D: mainAssess.keyMetrics.pattern1D?.name || '—',
              riskReward: mainAssess.tradePlan.riskReward,
              estimatedDuration: mainAssess.tradePlan.estimatedDuration,
              tradeHorizon,
              tradeHorizonLabel,
              entryQuality: mainAssess.keyMetrics.entryQuality,
              reasonSummary: mainAssess.reasons.slice(0, 2).join(' · '),
              updatedAt: Date.now(),
              closedBarTime,
              formationLabel,
              fibStatus,
              temporalSupportPct,
              stabilityTag,
            };
            return row;
          })
        );

        for (const r of results) {
          if (r.status === 'fulfilled' && r.value) {
            collected.push(r.value);
          }
        }

        // Batch incremental UI updates every 16 coins + yield to browser event loop for smooth responsiveness
        const batchIdx = Math.floor(i / batchSize);
        const isLastBatch = i + batchSize >= targetList.length;
        if (collected.length > 0 && (batchIdx % 4 === 3 || isLastBatch)) {
          setScannerRows([...collected]);
        }
        setScanProgress({
          running: true,
          done: Math.min(targetList.length, i + batch.length),
          total: targetList.length,
          currentSymbol: batch[batch.length - 1] || '',
        });
        if (!isLastBatch) {
          await new Promise<void>((r) => setTimeout(r, 0));
        }
      }

      if (collected.length > 0) {
        setScannerRows([...collected]);
      }
      scannerConfigHashRef.current = scanConfigHash;
      const doneTs = Date.now();
      saveScannerCache(collected, doneTs);
      setLastScanAt(doneTs);
    } finally {
      scanRunningRef.current = false;
      setScanProgress((p) => ({ ...p, running: false }));
    }
  }, [universe, tickers, enrichedMacro, onChain, settings, watchlist, recordVolumeBurst]);

  // Scanner runs strictly on manual user request ("Şimdi Tara") to avoid unwanted background scans.

  const handleOpenCoin = useCallback(
    (sym: string) => {
      handleSelectSymbol(sym);
      setActiveTab('GRAFİK');
    },
    [handleSelectSymbol]
  );

  const handleOpenNotifModal = useCallback(() => setTopNavNotifModalOpen(true), []);

  const handleCloudAuthClick = useCallback(() => {
    if (cloudUser) {
      setActiveTab('AYAR');
    } else {
      void handleGoogleSignIn();
    }
  }, [cloudUser, handleGoogleSignIn]);

  const handleOpenMacro = useCallback((asset?: MacroAssetKey) => {
    if (asset) setMacroFocusAsset(asset);
    setActiveTab('MAKRO');
  }, []);

  const handleUpdateOverlays = useCallback((ov: AppSettings['overlays']) => {
    setSettings((prev) => {
      const next = { ...prev, overlays: ov };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleToggleTradePlanLines = useCallback(() => {
    setSettings((prev) => {
      const next = {
        ...prev,
        overlays: { ...prev.overlays, tradePlan: !prev.overlays.tradePlan },
      };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleToggleSmartEntry = useCallback(() => {
    setSettings((prev) => {
      const next = {
        ...prev,
        smartEntryEnabled: !(prev.smartEntryEnabled ?? true),
      };
      saveSettings(next);
      return next;
    });
  }, []);

  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip bg-slate-50 dark:bg-[#090d16] text-slate-900 dark:text-slate-100 pb-20 md:pb-8 [@media(orientation:landscape)_and_(max-height:430px)]:pb-3 touch-interactive">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        theme={settings.theme}
        onToggleTheme={handleToggleTheme}
        wsConnected={wsConnected}
        latencyMs={wsLatencyMs}
        mobileBottomNav={settings.mobileBottomNav}
        scanProgress={scanProgress}
        calibrationProgress={trainingState}
        calibrationLocked={Boolean(settings.calibrationLocked)}
        cloudUserEmail={cloudUser?.email}
        cloudSyncing={cloudSyncing}
        notificationsActive={Boolean(
          settings.notificationsEnabled || settings.soundAlertsEnabled !== false
        )}
        onNotificationClick={handleOpenNotifModal}
        onCloudAuthClick={handleCloudAuthClick}
      />

      <NotificationModal
        open={topNavNotifModalOpen}
        onClose={() => setTopNavNotifModalOpen(false)}
        notificationsEnabled={settings.notificationsEnabled}
        vibrationEnabled={settings.vibrationEnabled ?? true}
        soundAlertsEnabled={settings.soundAlertsEnabled ?? true}
        strongSignalAlertsOnly={settings.strongSignalAlertsOnly ?? true}
        alertRules={settings.alertRules}
        onUpdatePrefs={handleUpdateNotificationPrefs}
        symbol={symbol}
        timeframe={timeframe}
      />

      <main className="main-scroll-area mx-auto max-w-[1600px] px-2.5 sm:px-5 pt-2.5 sm:pt-3 space-y-3 sm:space-y-4 px-safe">
        <ConnectionBanner link={serverLink} />
        <Suspense fallback={<ViewFallback />}>
        {alertBanner && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs shadow-sm ${
              alertBanner.tone === 'bull'
                ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : alertBanner.tone === 'bear'
                ? 'border-rose-500/45 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                : 'border-sky-500/45 bg-sky-500/10 text-sky-800 dark:text-sky-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="w-4 h-4 shrink-0" />
              <div className="min-w-0">
                <span className="font-bold mr-2">{alertBanner.title}:</span>
                <span className="text-[11.5px] opacity-90">{alertBanner.body}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAlertBanner(null)}
              aria-label="Bildirimi kapat"
              className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {activeTab === 'DASHBOARD' && (
          <ModuleErrorBoundary name="Dashboard">
            <DashboardView
              macro={enrichedMacro}
              btcAssessment={symbol === 'BTCUSDT' ? assessment : null}
              scannerRows={scannerRows}
              lastScanAt={lastScanAt}
              universeCount={universe.length}
              tickers={tickers}
              scanProgress={scanProgress}
              onStartScan={runFullScanner}
              onOpenCoin={handleOpenCoin}
              onOpenMacro={handleOpenMacro}
              dataSourceLabel={universeSource}
              volumeBursts={volumeBursts}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'GRAFİK' && (
          <ModuleErrorBoundary name="Grafik & Sinyal" resetKeys={[symbol, timeframe]}>
            {chartError ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-6 text-center space-y-3">
                <div className="text-xs font-semibold text-rose-500">Hata: {chartError}</div>
                <button
                  type="button"
                  onClick={loadActiveChart}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 text-white text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Yeniden Dene
                </button>
              </div>
            ) : chartLoading && candles.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-12 text-center text-xs text-slate-500 font-mono">
                {symbol} ({timeframe}) canlı verileri alınıyor (maks. 12 sn)...
              </div>
            ) : (
              <>
                <ChartWorkspace
                  symbol={symbol}
                  timeframe={timeframe}
                  candles={candles}
                  ticker={tickers.get(symbol)}
                  assessment={assessment}
                  derivatives={liveDerivatives}
                  macro={enrichedMacro}
                  onChain={onChain}
                  allSymbols={universe}
                  watchlist={watchlist}
                  onToggleWatchlist={handleToggleWatchlist}
                  onSelectSymbol={handleSelectSymbol}
                  onSelectTimeframe={handleSelectTimeframe}
                  overlays={settings.overlays}
                  onUpdateOverlays={handleUpdateOverlays}
                  subPanel1={settings.subPanel1 || 'COMPOSITE_REVERSAL'}
                  subPanel2={settings.subPanel2 ?? null}
                  onChangeSubPanel1={handleChangeSubPanel1}
                  onChangeSubPanel2={handleChangeSubPanel2}
                  indicatorParams={settings.indicatorParams}
                  theme={settings.theme}
                  dataSource={dataSource}
                  wsConnected={wsConnected}
                  onLoadMoreHistory={handleLoadMoreHistory}
                  loadingHistory={loadingHistory}
                  priceAlerts={priceAlerts}
                  onAddPriceAlert={handleAddPriceAlert}
                  onRemovePriceAlert={handleRemovePriceAlert}
                  mtfCandles={mtfCandles}
                />
                {assessment && (
                  <SignalPanel
                    assessment={assessment}
                    derivatives={liveDerivatives}
                    onChain={onChain}
                    macro={enrichedMacro}
                    ledger={ledger}
                    showTradePlanLines={settings.overlays.tradePlan}
                    onToggleTradePlanLines={handleToggleTradePlanLines}
                    notificationsEnabled={settings.notificationsEnabled}
                    vibrationEnabled={settings.vibrationEnabled ?? true}
                    soundAlertsEnabled={settings.soundAlertsEnabled ?? true}
                    strongSignalAlertsOnly={settings.strongSignalAlertsOnly ?? true}
                    alertRules={settings.alertRules}
                    smartEntryEnabled={settings.smartEntryEnabled ?? true}
                    onToggleSmartEntry={handleToggleSmartEntry}
                    onUpdateNotificationPrefs={handleUpdateNotificationPrefs}
                  />
                )}
              </>
            )}
          </ModuleErrorBoundary>
        )}

        {activeTab === 'TARAYICI' && (
          <ModuleErrorBoundary name="Tarayıcı">
            <ScannerView
              rows={scannerRows}
              lastScanAt={lastScanAt}
              scanProgress={scanProgress}
              onStartScan={runFullScanner}
              filters={scannerFilters}
              onUpdateFilters={handleUpdateFilters}
              watchlist={watchlist}
              onToggleWatchlist={handleToggleWatchlist}
              onOpenCoin={handleOpenCoin}
              macro={enrichedMacro}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'SCALP' && (
          <ModuleErrorBoundary name="Scalp Tarayıcı">
            <ScalpScannerView onOpenCoin={handleOpenCoin} />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'KALİBRASYON' && (
          <ModuleErrorBoundary name="Kalibrasyon">
            <CalibrationView
              symbol={symbol}
              timeframe={timeframe}
              candles={candles}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              ledger={ledger}
              calibrationModel={calibrationModel}
              onUpdateCalibrationModel={handleUpdateCalibrationModel}
              onApplyAuditedSignals={handleApplyAuditedSignals}
              macro={enrichedMacro}
              assessment={assessment}
              allSymbols={universe}
              tickers={tickers}
              onSelectSymbol={handleSelectSymbol}
              onSelectTimeframe={handleSelectTimeframe}
              trainingState={trainingState}
              globalCalibration={globalCalibration}
              onGlobalCalibrationChange={(next) => {
                if (next) {
                  saveGlobalCalibration(next);
                  setGlobalCalibration(next);
                } else {
                  handleClearGlobalCalibrationAndUnlock();
                }
              }}
              aiCalProfile={aiCalProfile}
              onAiCalProfileChange={setAiCalProfile}
              aiProviderInfo={aiProviderInfo}
              onAiProviderInfoChange={setAiProviderInfo}
              onStartMultiTfTraining={handleStartMultiTfTraining}
              onStopMultiTfTraining={handleStopMultiTfTraining}
              onToggleCalibrationLock={handleToggleCalibrationLock}
              onApplyCalibratedAndLock={(nextSettings, nextSummary) => {
                const lockedSettings: AppSettings = {
                  ...nextSettings,
                  calibrationLocked: true,
                };
                setSettings(lockedSettings);
                saveSettings(lockedSettings);
                if (nextSummary) {
                  const lockedSummary = { ...nextSummary, signalsLocked: true };
                  saveGlobalCalibration(lockedSummary);
                  setGlobalCalibration(lockedSummary);
                }
              }}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'MAKRO' && (
          <ModuleErrorBoundary name="Makro">
            <MacroView
              macro={enrichedMacro}
              macroSeries={macroSeries}
              onChain={onChain}
              topSymbols={universe}
              theme={settings.theme}
              focusedAsset={macroFocusAsset}
              onRefreshMacro={loadGlobalContext}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'ANALİZ' && (
          <ModuleErrorBoundary name="Analiz" resetKeys={[symbol]}>
            <AnalysisView
              symbol={symbol}
              assessment={assessment}
              candles={candles}
              derivatives={liveDerivatives}
              onChain={onChain}
              settings={settings}
              universe={universe}
              tickers={tickers}
              macro={enrichedMacro}
              scannerRows={settledScannerRows}
              calibrationModel={calibrationModel}
              scoreboard={liveScoreboard}
              onSelectSymbol={handleSelectSymbol}
              onOpenCoin={handleOpenCoin}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'AI' && (
          <ModuleErrorBoundary name="AI Analiz" resetKeys={[symbol, timeframe]}>
            <AiAnalysisView
              symbol={symbol}
              timeframe={timeframe}
              candles={candles}
              candles4H={candles4H}
              candles1D={candles1D}
              assessment={assessment}
              derivatives={liveDerivatives}
              onChain={onChain}
              macro={enrichedMacro}
              scannerRows={settledScannerRows}
              calibrationModel={calibrationModel}
              scoreboard={liveScoreboard}
              settings={settings}
              allSymbols={universe}
              tickers={tickers}
              aiReports={aiReports}
              onSaveReport={handleSaveAiReport}
              onDeleteReport={handleDeleteAiReport}
              onSelectSymbol={handleSelectSymbol}
              onOpenCoinChart={handleOpenCoin}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'KOMUTAN' && (
          <ModuleErrorBoundary name="AI Komutan">
            <AiCommanderView
              symbol={symbol}
              timeframe={timeframe}
              currentPrice={candles[candles.length - 1]?.close || 0}
              assessment={assessment}
              trackedTrades={commanderTrades}
              onTrackTrade={handleTrackCommanderTrade}
              onCloseTrackedTrade={handleCloseCommanderTrade}
              onRemoveTrackedTrade={handleRemoveCommanderTrade}
              onApplyAiCalibration={(patch) => {
                // Respect immutable calibration lock so Komutan never overwrites locked AL/SAT parameters
                if (settingsRef.current.calibrationLocked) return;
                const nextSettings: AppSettings = {
                  ...settingsRef.current,
                  weights: patch.weights,
                  indicatorParams: patch.indicatorParams,
                  confidenceThreshold: patch.confidenceThreshold,
                };
                handleUpdateSettings(nextSettings);
                const prevGlobal = loadGlobalCalibration();
                const nextGlobal: GlobalCalibrationSummary = {
                  updatedAt: Date.now(),
                  timeframe,
                  tokenCount: prevGlobal?.tokenCount ?? 1,
                  requestedTokenCount: prevGlobal?.requestedTokenCount ?? 1,
                  tokens: prevGlobal?.tokens ?? [symbol],
                  droppedTokens: prevGlobal?.droppedTokens ?? [],
                  purgedWalkForward: true,
                  evaluationMode: 'RESEARCH_REPLAY',
                  verificationStatus: prevGlobal?.verificationStatus ?? 'DOĞRULANMADI',
                  failingCriteria: prevGlobal?.failingCriteria ?? [],
                  isInsufficientSample: prevGlobal?.isInsufficientSample ?? true,
                  calibrationModel: calibrationModel ?? undefined,
                  pooledTrades: prevGlobal?.pooledTrades ?? 0,
                  pooledWins: prevGlobal?.pooledWins ?? 0,
                  pooledWinRate: prevGlobal?.pooledWinRate ?? 0,
                  pooledOutOfSampleWinRate: prevGlobal?.pooledOutOfSampleWinRate ?? 0,
                  pooledOutOfSampleTrades: prevGlobal?.pooledOutOfSampleTrades ?? 0,
                  pooledProfitFactor: prevGlobal?.pooledProfitFactor ?? null,
                  pooledExpectancyR: prevGlobal?.pooledExpectancyR ?? 0,
                  pooledNetReturnPct: prevGlobal?.pooledNetReturnPct ?? 0,
                  weights: patch.weights,
                  indicatorParams: patch.indicatorParams,
                  confidenceThreshold: patch.confidenceThreshold,
                  tokenResults: prevGlobal?.tokenResults ?? [],
                };
                saveGlobalCalibration(nextGlobal);
                setGlobalCalibration(nextGlobal);
              }}
              weakPasswordWarning={weakPasswordWarning}
              onOpenCoinChart={handleOpenCoin}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'QUANT' && (
          <ModuleErrorBoundary name="Quant Intelligence">
            <QuantIntelligenceView
              symbol={symbol}
              watchlist={watchlist}
              allSymbols={universe}
              tickers={tickers}
              orderBook={liveDepth}
              derivatives={liveDerivatives}
              macro={enrichedMacro}
              assessment={assessment}
              aiReports={Object.values(aiReports)}
              ledger={ledger}
              onSelectSymbol={handleSelectSymbol}
              onOpenCoinChart={handleOpenCoin}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'AYAR' && (
          <ModuleErrorBoundary name="Ayar">
            <SettingsView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onAfterReset={() => {
                setSettings(loadSettings());
                setWatchlist(loadWatchlist());
                setScannerFilters(loadScannerFilters());
                setLedger(loadSignalLedger());
                setSignalLocks(loadSignalLocks());
                setCalibrationModel(loadCalibrationModel());
              }}
              dataHubProps={{
                symbol,
                timeframe,
                theme: settings.theme,
                candles,
                assessment,
                macro: enrichedMacro,
                onOpenChartTab: () => setActiveTab('GRAFİK'),
                onApplyDatasetCandles: (dsCandles, label) => {
                  setCandles(dsCandles);
                  setDataSource(`Dataset Lab · ${label}`);
                  setActiveTab('GRAFİK');
                },
              }}
              cloudUser={
                cloudUser
                  ? {
                      uid: cloudUser.uid,
                      email: cloudUser.email,
                      displayName: cloudUser.displayName,
                    }
                  : null
              }
              cloudSyncing={cloudSyncing}
              cloudLastSyncedAt={cloudLastSyncedAt}
              cloudError={cloudError}
              onGoogleSignIn={handleGoogleSignIn}
              onGoogleSignOut={handleGoogleSignOut}
              onManualCloudSync={handleManualCloudSync}
            />
          </ModuleErrorBoundary>
        )}
        </Suspense>
      </main>
    </div>
  );
}
