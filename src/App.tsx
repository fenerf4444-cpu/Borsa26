import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { RefreshCw } from 'lucide-react';
import {
  AiAnalysisReport,
  AppSettings,
  Candle,
  DerivativesData,
  MacroAssetKey,
  MacroData,
  MacroMarketSeriesBundle,
  OnChainWhaleData,
  OrderBookDepthSnapshot,
  ProbabilityCalibrationModel,
  ScannerCoinRow,
  ScannerTfCell,
  SignalAssessment,
  SignalLockRecord,
  SubPanelType,
  TabKey,
  Ticker24h,
  Timeframe,
  TrackedSignalRecord,
  VolumeBurstEvent,
} from './types/nexus';
import { evaluateSignalEngine } from './engine/signalEngine';
import { analyzeMacroRegime } from './engine/macroEngine';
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
  computeSignalConfigHash,
  loadAiReports,
  loadCalibrationModel,
  loadScannerCache,
  loadScannerFilters,
  loadSettings,
  loadSignalLedger,
  loadSignalLocks,
  loadVolumeBursts,
  loadWatchlist,
  saveAiReports,
  saveCalibrationModel,
  saveScannerCache,
  saveScannerFilters,
  saveSettings,
  saveSignalLedger,
  saveSignalLocks,
  saveVolumeBursts,
  saveWatchlist,
  ScannerFilterState,
} from './utils/storage';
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
import { DashboardView } from './components/DashboardView';
import { ScannerView } from './components/ScannerView';
import { CalibrationView } from './components/CalibrationView';
import { MacroView } from './components/MacroView';
import { AnalysisView } from './components/AnalysisView';
import { AiAnalysisView } from './components/AiAnalysisView';
import { AiCommanderView } from './components/ai/AiCommanderView';
import { fetchAuthSession } from './services/aiCommander';
import { DataHubView } from './components/DataHubView';
import { SettingsView } from './components/SettingsView';
import { ModuleErrorBoundary } from './components/ModuleErrorBoundary';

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
  }, []);
  const [activeTab, setActiveTab] = useState<TabKey>('GRAFİK');
  const [macroFocusAsset, setMacroFocusAsset] = useState<MacroAssetKey>('BTCDOM');
  const [symbol, setSymbol] = useState<string>(() => loadSettings().activeSymbol || 'BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>(() => loadSettings().activeTimeframe || '1h');

  const [candles, setCandles] = useState<Candle[]>([]);
  const [candles4H, setCandles4H] = useState<Candle[]>([]);
  const [candles1D, setCandles1D] = useState<Candle[]>([]);
  const [btcCandles, setBtcCandles] = useState<Candle[]>([]);
  const [dataSource, setDataSource] = useState<string>('Binance Futures');
  const [chartLoading, setChartLoading] = useState<boolean>(true);
  const [htfSettledKey, setHtfSettledKey] = useState<string>('');
  const [chartError, setChartError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);

  const [derivatives, setDerivatives] = useState<DerivativesData | null>(null);
  const [liveDepth, setLiveDepth] = useState<OrderBookDepthSnapshot | null>(null);
  const lastDepthUpdateRef = useRef<number>(0);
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

  const [watchlist, setWatchlist] = useState<string[]>(() => loadWatchlist());
  const [scannerFilters, setScannerFilters] = useState<ScannerFilterState>(() => loadScannerFilters());
  const [ledger, setLedger] = useState<TrackedSignalRecord[]>(() => loadSignalLedger());
  const [signalLocks, setSignalLocks] = useState<Record<string, SignalLockRecord>>(() => loadSignalLocks());
  const [volumeBursts, setVolumeBursts] = useState<VolumeBurstEvent[]>(() => loadVolumeBursts());
  const [aiReports, setAiReports] = useState<Record<string, AiAnalysisReport>>(() => loadAiReports());
  const [calibrationModel, setCalibrationModel] = useState<ProbabilityCalibrationModel | null>(() =>
    loadCalibrationModel()
  );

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

  const candlesRef = useRef<Candle[]>([]);
  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);

  const recordVolumeBurst = useCallback((ev: VolumeBurstEvent) => {
    setVolumeBursts((prev) => {
      const dedupKey = `${ev.symbol}-${ev.direction}-${ev.candleTime}`;
      if (prev.some((p) => `${p.symbol}-${p.direction}-${p.candleTime}` === dedupKey)) {
        return prev;
      }
      const next = [ev, ...prev].slice(0, 5);
      saveVolumeBursts(next);
      return next;
    });
  }, []);

  const initialCache = useMemo(() => loadScannerCache(), []);
  const [scannerRows, setScannerRows] = useState<ScannerCoinRow[]>(initialCache.rows);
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
    setSettings(next);
    saveSettings(next);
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

  const handleToggleTheme = () => {
    handleUpdateSettings({ ...settings, theme: settings.theme === 'dark' ? 'light' : 'dark' });
  };

  const handleToggleWatchlist = (sym: string) => {
    setWatchlist((prev) => {
      const next = prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym];
      saveWatchlist(next);
      return next;
    });
  };

  const handleUpdateFilters = (next: ScannerFilterState) => {
    setScannerFilters(next);
    saveScannerFilters(next);
  };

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

  useEffect(() => {
    loadGlobalContext();
    const timer = setInterval(loadGlobalContext, 60000);
    return () => clearInterval(timer);
  }, [loadGlobalContext]);

  // Load Active Symbol & Timeframe Chart + HTF Context + Derivatives (12s max timeout)
  const loadActiveChart = useCallback(async () => {
    setChartLoading(true);
    setChartError(null);
    const timeoutGuard = setTimeout(() => {
      setChartLoading(false);
    }, 12000);

    try {
      const mainLimit = timeframe === '1m' ? 360 : 1000;
      const btcLimit = timeframe === '1m' ? 150 : 250;
      const [mainRes, h4Res, d1Res, btcRes, derivRes] = await Promise.allSettled([
        fetchFuturesKlines(symbol, timeframe, mainLimit),
        timeframe === '4h' ? Promise.resolve(null) : fetchFuturesKlines(symbol, '4h', 120),
        timeframe === '1d' ? Promise.resolve(null) : fetchFuturesKlines(symbol, '1d', 120),
        symbol === 'BTCUSDT' ? Promise.resolve(null) : fetchFuturesKlines('BTCUSDT', timeframe, btcLimit),
        fetchDerivativesData(symbol),
      ]);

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
      setChartError(err instanceof Error ? err.message : 'Grafik yükleme zaman aşımı');
    } finally {
      clearTimeout(timeoutGuard);
      setChartLoading(false);
    }
  }, [symbol, timeframe]);

  useEffect(() => {
    setHtfSettledKey('');
    loadActiveChart();
  }, [loadActiveChart]);

  // Lazy Load Older Candles when scrolling left
  const handleLoadMoreHistory = useCallback(async () => {
    if (loadingHistory || candles.length === 0) return;
    setLoadingHistory(true);
    try {
      const earliestMs = candles[0].time * 1000 - 1;
      const older = await fetchFuturesKlines(symbol, timeframe, 500, earliestMs);
      if (older.candles.length > 0) {
        setCandles((prev) => validateAndNormalizeCandles([...older.candles, ...prev], timeframe));
      }
    } catch {
      // ignore lazy load errors
    } finally {
      setLoadingHistory(false);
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
    const unsubscribe = subscribeLiveKlineStream(symbol, timeframe, {
      onStatusChange: (connected) => setWsConnected(connected),
      onDepth: (_sym, depth) => {
        const now = Date.now();
        if (now - lastDepthUpdateRef.current >= 450) {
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
        const snapshot = candlesRef.current;
        if (snapshot.length >= 22) {
          const tail = snapshot.slice(-21, -1);
          const avgVol = tail.reduce((acc, c) => acc + c.volume, 0) / tail.length;
          const rvol = avgVol > 0 ? liveCandle.volume / avgVol : 0;
          const pctMove = liveCandle.open > 0 ? ((liveCandle.close - liveCandle.open) / liveCandle.open) * 100 : 0;
          if (rvol >= 2.0 && Math.abs(pctMove) >= 0.35) {
            recordVolumeBurst({
              id: `${wsSym}-${wsTf}-${liveCandle.time}-${liveCandle.close >= liveCandle.open ? 'UP' : 'DN'}`,
              symbol: wsSym,
              direction: liveCandle.close >= liveCandle.open ? 'YUKARI' : 'AŞAĞI',
              rvol: Number(rvol.toFixed(2)),
              priceChangePct: Number(pctMove.toFixed(2)),
              price: liveCandle.close,
              quoteVolumeUsdt: liveCandle.quoteVolume ?? liveCandle.volume * liveCandle.close,
              timeframe: wsTf,
              detectedAt: Date.now(),
              candleTime: liveCandle.time,
            });
          }
        }
        setCandles((prev) => {
          if (prev.length === 0) return prev;
          const last = prev[prev.length - 1];
          if (liveCandle.time === last.time) {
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
      },
    });

    const pollInterval = setInterval(async () => {
      if (wsConnected) return;
      try {
        const latest = await fetchFuturesKlines(symbol, timeframe, 5);
        if (latest.candles.length > 0) {
          setCandles((prev) => validateAndNormalizeCandles([...prev, ...latest.candles], timeframe));
        }
      } catch {
        // ignore polling blip
      }
    }, 5000);

    return () => {
      unsubscribe();
      clearInterval(pollInterval);
    };
  }, [symbol, timeframe, wsConnected, recordVolumeBurst]);

  const liveDerivatives = useMemo<DerivativesData | null>(() => {
    if (!derivatives && !liveDepth) return null;
    const base: DerivativesData = derivatives || {
      symbol,
      fundingRate: 0,
      fundingRate8hAvg: 0,
      fundingZScore: 0,
      oiWeightedFunding: 0,
      markPrice: candles[candles.length - 1]?.close || 0,
      indexPrice: candles[candles.length - 1]?.close || 0,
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
  }, [derivatives, liveDepth, liqTotals, symbol, candles]);

  const configHash = useMemo(() => computeSignalConfigHash(settings), [settings]);

  const lastClosedBarTime = useMemo(() => {
    for (let i = candles.length - 1; i >= 0; i--) {
      if (candles[i].isClosed) return candles[i].time;
    }
    return candles.length > 0 ? candles[candles.length - 1].time : 0;
  }, [candles]);

  const contextSettled =
    !chartLoading &&
    htfSettledKey === `${symbol}_${timeframe}` &&
    candles.length >= 55;

  // Compute raw Signal Assessment for active symbol
  const rawAssessment: SignalAssessment | null = useMemo(() => {
    if (candles.length < 40) return null;
    try {
      return evaluateSignalEngine({
        symbol,
        timeframe,
        candles,
        candles4H,
        candles1D,
        btcCandles: symbol === 'BTCUSDT' ? undefined : btcCandles,
        derivatives: liveDerivatives,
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
      });
    } catch {
      return null;
    }
  }, [
    symbol,
    timeframe,
    candles,
    candles4H,
    candles1D,
    btcCandles,
    liveDerivatives,
    onChain,
    enrichedMacro,
    settings,
    calibrationModel,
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

  // Track confirmed signals in persistent Ledger + evaluate TP/SL & Post-Trade Audit via SignalManager + Firestore Read-Before-Write
  useEffect(() => {
    if (!assessment) return;
    const price = assessment.price;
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

  // 200-Coin × 6-TF Background Scanner
  const runFullScanner = useCallback(async () => {
    if (scanRunningRef.current) return;
    scanRunningRef.current = true;
    const targetList = universe.slice(0, 200);
    setScanProgress({ running: true, done: 0, total: targetList.length, currentSymbol: targetList[0] || '' });

    const collected: ScannerCoinRow[] = [];
    const batchSize = 4;

    try {
      for (let i = 0; i < targetList.length; i += batchSize) {
        const batch = targetList.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          batch.map(async (sym) => {
            const [r15m, r30m, r1h, r4h, r1d, r1w] = await Promise.allSettled([
              fetchFuturesKlines(sym, '15m', 120),
              fetchFuturesKlines(sym, '30m', 120),
              fetchFuturesKlines(sym, '1h', 180),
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
            const t24 = tickers.get(sym);
            const isConfirmed =
              mainAssess.finalClass === 'AL' ||
              mainAssess.finalClass === 'GÜÇLÜ AL' ||
              mainAssess.finalClass === 'SAT' ||
              mainAssess.finalClass === 'GÜÇLÜ SAT';
            const isEarly = mainAssess.finalClass === 'ERKEN AL' || mainAssess.finalClass === 'ERKEN SAT';

            if (
              settings.notificationsEnabled &&
              watchlist.includes(sym) &&
              (mainAssess.finalClass === 'GÜÇLÜ AL' || mainAssess.finalClass === 'GÜÇLÜ SAT')
            ) {
              if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                new Notification(`NEXUS QE · ${sym}`, {
                  body: `${mainAssess.finalClass} (Güven %${mainAssess.confidence}) · ${mainAssess.reasons[0] || ''}`,
                });
              }
              navigator.vibrate?.(120);
            }

            // Detect genuine recent 1h volume bursts (up or down) for FIFO top-5 feed
            if (c1h.length >= 25) {
              const latestClosed = c1h[c1h.length - 2];
              const lookbackSlice = c1h.slice(-22, -2);
              const meanVol =
                lookbackSlice.reduce((sum, bar) => sum + bar.volume, 0) / Math.max(1, lookbackSlice.length);
              const rvolBar = meanVol > 0 ? latestClosed.volume / meanVol : 0;
              const movePct =
                latestClosed.open > 0 ? ((latestClosed.close - latestClosed.open) / latestClosed.open) * 100 : 0;
              if (rvolBar >= 2.0 && Math.abs(movePct) >= 0.45) {
                recordVolumeBurst({
                  id: `${sym}-1h-${latestClosed.time}-${latestClosed.close >= latestClosed.open ? 'UP' : 'DN'}`,
                  symbol: sym,
                  direction: latestClosed.close >= latestClosed.open ? 'YUKARI' : 'AŞAĞI',
                  rvol: Number(rvolBar.toFixed(2)),
                  priceChangePct: Number(movePct.toFixed(2)),
                  price: latestClosed.close,
                  quoteVolumeUsdt: latestClosed.quoteVolume ?? latestClosed.volume * latestClosed.close,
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
              (mainAssess.unifiedScore >= 55 && dir4h === 'AL' && (dir1d === 'AL' || dir1w === 'AL')) ||
              (mainAssess.unifiedScore <= 45 && dir4h === 'SAT' && (dir1d === 'SAT' || dir1w === 'SAT')) ||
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
              primaryScore: mainAssess.unifiedScore,
              confidence: mainAssess.confidence,
              signalClass: mainAssess.finalClass,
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
            };
            return row;
          })
        );

        for (const r of results) {
          if (r.status === 'fulfilled' && r.value) {
            collected.push(r.value);
          }
        }

        // Stream live incremental results while scanning
        if (collected.length > 0) {
          setScannerRows([...collected]);
        }
        setScanProgress({
          running: true,
          done: Math.min(targetList.length, i + batch.length),
          total: targetList.length,
          currentSymbol: batch[batch.length - 1] || '',
        });
      }

      const doneTs = Date.now();
      saveScannerCache(collected, doneTs);
      setLastScanAt(doneTs);
    } finally {
      scanRunningRef.current = false;
      setScanProgress((p) => ({ ...p, running: false }));
    }
  }, [universe, tickers, enrichedMacro, onChain, settings, watchlist, recordVolumeBurst]);

  // Scanner runs strictly on manual user request ("Şimdi Tara") to avoid unwanted background scans.

  const handleOpenCoin = (sym: string) => {
    handleSelectSymbol(sym);
    setActiveTab('GRAFİK');
  };

  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip bg-slate-50 dark:bg-[#090d16] text-slate-900 dark:text-slate-100 pb-20 md:pb-8 [@media(orientation:landscape)_and_(max-height:430px)]:pb-3">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        theme={settings.theme}
        onToggleTheme={handleToggleTheme}
        wsConnected={wsConnected}
        mobileBottomNav={settings.mobileBottomNav}
        scanProgress={scanProgress}
        cloudUserEmail={cloudUser?.email}
        cloudSyncing={cloudSyncing}
        onCloudAuthClick={() => {
          if (cloudUser) {
            setActiveTab('AYAR');
          } else {
            void handleGoogleSignIn();
          }
        }}
      />

      <main className="mx-auto max-w-[1600px] px-2.5 sm:px-5 pt-2.5 sm:pt-3 space-y-3 sm:space-y-4 px-safe">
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
              onOpenMacro={(asset) => {
                if (asset) setMacroFocusAsset(asset);
                setActiveTab('MAKRO');
              }}
              dataSourceLabel={universeSource}
              volumeBursts={volumeBursts}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'GRAFİK' && (
          <ModuleErrorBoundary name="Grafik & Sinyal">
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
                  allSymbols={universe}
                  watchlist={watchlist}
                  onToggleWatchlist={handleToggleWatchlist}
                  onSelectSymbol={handleSelectSymbol}
                  onSelectTimeframe={handleSelectTimeframe}
                  overlays={settings.overlays}
                  onUpdateOverlays={(ov) => handleUpdateSettings({ ...settings, overlays: ov })}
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
                />
                {assessment && (
                  <SignalPanel
                    assessment={assessment}
                    derivatives={liveDerivatives}
                    onChain={onChain}
                    macro={enrichedMacro}
                    ledger={ledger}
                    showTradePlanLines={settings.overlays.tradePlan}
                    onToggleTradePlanLines={() =>
                      handleUpdateSettings({
                        ...settings,
                        overlays: { ...settings.overlays, tradePlan: !settings.overlays.tradePlan },
                      })
                    }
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
              allSymbols={universe}
              tickers={tickers}
              onSelectSymbol={handleSelectSymbol}
              onSelectTimeframe={handleSelectTimeframe}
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
          <ModuleErrorBoundary name="Analiz">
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
              onSelectSymbol={handleSelectSymbol}
              onOpenCoin={handleOpenCoin}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'AI' && (
          <ModuleErrorBoundary name="AI Analiz">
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
              weakPasswordWarning={weakPasswordWarning}
              onOpenCoinChart={handleOpenCoin}
            />
          </ModuleErrorBoundary>
        )}

        {activeTab === 'VERİ_MERKEZİ' && (
          <ModuleErrorBoundary name="Veri Merkezi">
            <DataHubView
              symbol={symbol}
              timeframe={timeframe}
              theme={settings.theme}
              candles={candles}
              assessment={assessment}
              macro={enrichedMacro}
              onOpenChartTab={() => setActiveTab('GRAFİK')}
              onApplyDatasetCandles={(dsCandles, label) => {
                setCandles(dsCandles);
                setDataSource(`Dataset Lab · ${label}`);
                setActiveTab('GRAFİK');
              }}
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
      </main>
    </div>
  );
}
