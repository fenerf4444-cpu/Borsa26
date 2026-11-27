import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  IChartApi,
  ISeriesApi,
  LogicalRange,
  SeriesMarker,
  Time,
  createChart,
} from 'lightweight-charts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Cpu,
  Eraser,
  Eye,
  EyeOff,
  Info,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Rows2,
  Search,
  Star,
  X,
} from 'lucide-react';
import {
  AutoChartGeometry,
  Candle,
  ChartSignalMarker,
  DerivativesData,
  IndicatorParams,
  OverlayConfig,
  SignalAssessment,
  SubPanelType,
  SystemEvidenceItem,
  Ticker24h,
  Timeframe,
} from '../types/nexus';
import {
  calcAnchoredSwingVWAP,
  calcBollinger,
  calcCVD,
  calcConnorsRSI,
  calcEMA,
  calcHullSuite,
  calcIchimoku,
  calcInverseFisherRSI,
  calcKeltner,
  calcMACD,
  calcMcGinley,
  calcNonRepaintingNW,
  calcOBV,
  calcRSI,
  calcRVOL,
  calcSMA,
  calcSSLHybrid,
  calcSqueezeMomentum,
  calcStochRSI,
  calcSupertrend,
  calcUTBot,
  calcVWAP,
  calcWaveTrend,
  candlesToArrays,
} from '../engine/indicators';
import { computeEarlyPulse } from '../engine/earlyPulse';
import {
  computeCompositeReversalOscillator,
  computeMarketRegimeSeries,
  computeQQEMod,
  computeQuantumTrendOscillator,
  computeSchaffTrendCycle,
  computeSmartFlowOscillator,
} from '../engine/quantumOscillators';
import { computeTdiPro } from '../engine/tdiPro';
import { computeAutoChartGeometry } from '../engine/chartGeometry';
import { NexusAutoGeoPrimitive } from '../engine/chartPrimitive';
import { computeNqSuite } from '../engine/nqSubPanels';
import { formatPct, formatPrice, formatShortDateTime } from '../utils/format';
import { CoinLogo } from './CoinLogo';

interface ChartWorkspaceProps {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  ticker: Ticker24h | undefined;
  assessment: SignalAssessment | null;
  derivatives: DerivativesData | null;
  allSymbols: string[];
  watchlist: string[];
  onToggleWatchlist: (symbol: string) => void;
  onSelectSymbol: (symbol: string) => void;
  onSelectTimeframe: (tf: Timeframe) => void;
  overlays: OverlayConfig;
  onUpdateOverlays: (next: OverlayConfig) => void;
  subPanel1: SubPanelType;
  subPanel2: SubPanelType | null;
  onChangeSubPanel1: (next: SubPanelType) => void;
  onChangeSubPanel2: (next: SubPanelType | null) => void;
  indicatorParams: IndicatorParams;
  theme: 'dark' | 'light';
  dataSource: string;
  wsConnected: boolean;
  onLoadMoreHistory: () => void;
  loadingHistory: boolean;
}

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

function getIntervalSeconds(tf: Timeframe): number {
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

const SUB_PANEL_OPTIONS: { key: SubPanelType; label: string }[] = [
  { key: 'COMPOSITE_REVERSAL', label: 'Bileşik Tepe/Dip & AL/SAT (RSI·MACD·WT·OBV)' },
  { key: 'NQ_REVERSAL_MATRIX', label: 'NQ-Reversal Matrix · Tepe/Dip Tükenme Skoru' },
  { key: 'NQ_FLOW_PULSE', label: 'NQ-FlowPulse · CVD · Emilim · RVOL' },
  { key: 'NQ_MOMENTUM_VECTOR', label: 'NQ-Momentum Vector · 5-Aile Medyan İvme' },
  { key: 'NQ_DIVERGENCE_GRAPH', label: 'NQ-Divergence Graph · Normal & Gizli Uyumsuzluk' },
  { key: 'NQ_PRESSURE_RADAR', label: 'NQ-Pressure Radar · Funding · OI · Basis' },
  { key: 'NQ_IMPULSE_COMPRESSION', label: 'NQ-Impulse & Compression · Hareket Öncüsü' },
  { key: 'NQ_PROBABILITY_COMPASS', label: 'NQ-Probability Compass · Ampirik Benzerlik' },
  { key: 'QQE_MOD', label: 'QQE Mod · RSI·ATR·BB' },
  { key: 'STC', label: 'Schaff Trend Cycle (STC · 23,50,10)' },
  { key: 'TDI_PRO', label: 'TDI Pro · VB + Tepe/Dip' },
  { key: 'SMART_FLOW', label: 'Akıllı Para Akışı (MFI · CMF · CVD)' },
  { key: 'QUANTUM_TREND', label: 'Kuantum Momentum (WT · Squeeze · Fisher)' },
  { key: 'EARLY_PULSE', label: 'Öncü Erken Uyarı (ATR · OBV)' },
  { key: 'MARKET_REGIME', label: 'Rejim Radarı (ADX · DI+ · DI- · CHOP)' },
  { key: 'NEXUS_POWER', label: 'NEXUS Güç (BUB3 + CVD)' },
  { key: 'BUB3', label: 'BUB3 · RSI + Stoch + MACD' },
  { key: 'RSI', label: 'RSI(14) + EMA(9)' },
  { key: 'STOCHRSI', label: 'StochRSI (14,14,3,3)' },
  { key: 'MACD', label: 'MACD (12,26,9)' },
  { key: 'OBV_CVD', label: 'CVD Net Akış + EMA(20)' },
  { key: 'WAVETREND', label: 'WaveTrend (10,21)' },
  { key: 'SQUEEZE', label: 'Squeeze Momentum' },
  { key: 'VOLUME', label: 'Hacim + SMA(20) + RVOL' },
];

const OVERLAY_OPTIONS: { key: keyof OverlayConfig; label: string; group: 'NQ' | 'LEGACY' }[] = [
  { key: 'nqKernelFusion', label: 'NQ-KernelFusion PRO', group: 'NQ' },
  { key: 'nqUtFusionX', label: 'NQ-UT Fusion X', group: 'NQ' },
  { key: 'nqVectorTrend', label: 'NQ-VectorTrend', group: 'NQ' },
  { key: 'nqStructureAtlas', label: 'NQ-Structure & Liquidity Atlas', group: 'NQ' },
  { key: 'nqCompressionCorridor', label: 'NQ-Compression Breakout Corridor', group: 'NQ' },
  { key: 'nwEnvelope', label: 'NW Zarfı (Repaintsiz)', group: 'LEGACY' },
  { key: 'markers', label: 'Sinyal İşaretleri', group: 'LEGACY' },
  { key: 'tradePlan', label: 'İşlem Planı (SL/TP)', group: 'LEGACY' },
  { key: 'ema', label: 'EMA Seti (Veride Aktif · Opsiyonel Çizgi)', group: 'LEGACY' },
  { key: 'supertrend', label: 'Supertrend (Adaptif)', group: 'LEGACY' },
  { key: 'utBot', label: 'UT Bot (AL/SAT + Mum)', group: 'LEGACY' },
  { key: 'hullSuite', label: 'Hull Suite (HMA 55 Trend)', group: 'LEGACY' },
  { key: 'sslHybrid', label: 'SSL Hybrid Kanalı', group: 'LEGACY' },
  { key: 'avwap', label: 'Oto Swing AVWAP (Maliyet)', group: 'LEGACY' },
  { key: 'keltner', label: 'Keltner Kanalı + McGinley', group: 'LEGACY' },
  { key: 'bollinger', label: 'Bollinger Bantları', group: 'LEGACY' },
  { key: 'ichimoku', label: 'Ichimoku Kumo', group: 'LEGACY' },
  { key: 'vwap', label: 'VWAP', group: 'LEGACY' },
  { key: 'volumeProfile', label: 'Hacim Profili (POC/VA)', group: 'LEGACY' },
  { key: 'supportResistance', label: 'Destek / Direnç & Pivot', group: 'LEGACY' },
  { key: 'fibonacci', label: 'AutoFib (Düzeltme & Genişleme)', group: 'LEGACY' },
  { key: 'trendlines', label: 'Otomatik Trend Çizgileri', group: 'LEGACY' },
  { key: 'patternOverlay', label: 'Mum Formasyonları (PatternOverlay)', group: 'LEGACY' },
  { key: 'obFvg', label: 'Order Block / FVG (SMC)', group: 'LEGACY' },
];

const OVERLAY_PRESETS: { label: string; keys: (keyof OverlayConfig)[] }[] = [
  { label: 'Temiz', keys: [] },
  { label: 'Sade', keys: ['markers', 'tradePlan'] },
  { label: 'Trend', keys: ['markers', 'tradePlan', 'ema', 'supertrend', 'utBot', 'trendlines', 'patternOverlay'] },
  { label: 'Tepe/Dip', keys: ['markers', 'tradePlan', 'nwEnvelope', 'supportResistance', 'fibonacci', 'patternOverlay'] },
  { label: 'NQ Pro', keys: ['markers', 'tradePlan', 'nqKernelFusion', 'nqUtFusionX', 'nqStructureAtlas', 'patternOverlay'] },
  {
    label: 'Uzman',
    keys: ['markers', 'tradePlan', 'supportResistance', 'ichimoku', 'patternOverlay'],
  },
];

export const ChartWorkspace: React.FC<ChartWorkspaceProps> = ({
  symbol,
  timeframe,
  candles,
  ticker,
  assessment,
  derivatives,
  allSymbols,
  watchlist,
  onToggleWatchlist,
  onSelectSymbol,
  onSelectTimeframe,
  overlays,
  onUpdateOverlays,
  subPanel1,
  subPanel2,
  onChangeSubPanel1,
  onChangeSubPanel2,
  indicatorParams,
  theme,
  dataSource,
  wsConnected,
  onLoadMoreHistory,
  loadingHistory,
}) => {
  const [searchText, setSearchText] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [overlayMenuOpen, setOverlayMenuOpen] = useState(false);
  const [algoInfoOpen, setAlgoInfoOpen] = useState(false);
  const [barGuideOpen, setBarGuideOpen] = useState(false);
  const [inspectedMarker, setInspectedMarker] = useState<ChartSignalMarker | null>(null);
  const [isYZoomed, setIsYZoomed] = useState(false);
  const [focusedEvidenceId, setFocusedEvidenceId] = useState<string | null>(null);
  const [showAllEvidence, setShowAllEvidence] = useState(false);
  const [selectedFormationIdx, setSelectedFormationIdx] = useState(0);
  const [forecastExpanded, setForecastExpanded] = useState(false);
  const [formationsExpanded, setFormationsExpanded] = useState(false);
  const savedOverlaysRef = useRef<OverlayConfig | null>(null);

  const isCleanChart = useMemo(
    () => Object.values(overlays).every((v) => !v),
    [overlays]
  );

  const toggleCleanChart = () => {
    if (isCleanChart) {
      const restore = savedOverlaysRef.current;
      if (restore && Object.values(restore).some(Boolean)) {
        onUpdateOverlays(restore);
      } else {
        onUpdateOverlays({
          ...overlays,
          markers: true,
          tradePlan: true,
          supportResistance: true,
          trendlines: true,
          patternOverlay: true,
        });
      }
    } else {
      savedOverlaysRef.current = { ...overlays };
      const cleared = { ...overlays };
      (Object.keys(cleared) as (keyof OverlayConfig)[]).forEach((k) => {
        cleared[k] = false;
      });
      onUpdateOverlays(cleared);
    }
  };

  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [manualFullscreen, setManualFullscreen] = useState(false);
  const [autoLandscapeDismissed, setAutoLandscapeDismissed] = useState(false);
  const [landscapeSplitMode, setLandscapeSplitMode] = useState(true);

  const workspaceRef = useRef<HTMLElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const fsSearchBoxRef = useRef<HTMLDivElement | null>(null);
  const overlayBoxRef = useRef<HTMLDivElement | null>(null);
  const fsOverlayBoxRef = useRef<HTMLDivElement | null>(null);
  const barGuideBoxRef = useRef<HTMLDivElement | null>(null);
  const enteredNativeFsRef = useRef(false);
  const mainContainerRef = useRef<HTMLDivElement | null>(null);
  const geoPrimitiveRef = useRef<NexusAutoGeoPrimitive | null>(null);
  const sub1ContainerRef = useRef<HTMLDivElement | null>(null);
  const sub2ContainerRef = useRef<HTMLDivElement | null>(null);

  const mainChartRef = useRef<IChartApi | null>(null);
  const sub1ChartRef = useRef<IChartApi | null>(null);
  const sub2ChartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const syncLockRef = useRef(false);
  const historyRequestedRef = useRef(false);
  const viewportKeyRef = useRef<string>('');
  const initialRangeAppliedRef = useRef(false);

  const isLandscapeMobile = viewport.width > viewport.height && viewport.height <= 560;
  const isFullscreenLayout = manualFullscreen || (isLandscapeMobile && !autoLandscapeDismissed);

  useEffect(() => {
    const updateViewport = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    let orientTimer: ReturnType<typeof setTimeout> | null = null;
    const handleOrientation = () => {
      updateViewport();
      if (orientTimer) clearTimeout(orientTimer);
      orientTimer = setTimeout(updateViewport, 120);
    };
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', handleOrientation);
    const onNativeFsChange = () => {
      if (!document.fullscreenElement && enteredNativeFsRef.current) {
        enteredNativeFsRef.current = false;
        setManualFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onNativeFsChange);
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', handleOrientation);
      document.removeEventListener('fullscreenchange', onNativeFsChange);
      if (orientTimer) clearTimeout(orientTimer);
    };
  }, []);

  // Reset inspected marker and landscape auto-dismiss appropriately
  useEffect(() => {
    setInspectedMarker(null);
    setSelectedFormationIdx(0);
  }, [symbol, timeframe]);

  useEffect(() => {
    if (!isLandscapeMobile && autoLandscapeDismissed) {
      setAutoLandscapeDismissed(false);
    }
  }, [isLandscapeMobile, autoLandscapeDismissed]);

  useEffect(() => {
    if (!searchOpen && !overlayMenuOpen && !barGuideOpen) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (
        searchOpen &&
        !searchBoxRef.current?.contains(target) &&
        !fsSearchBoxRef.current?.contains(target)
      ) {
        setSearchOpen(false);
      }
      if (
        overlayMenuOpen &&
        !overlayBoxRef.current?.contains(target) &&
        !fsOverlayBoxRef.current?.contains(target)
      ) {
        setOverlayMenuOpen(false);
      }
      if (barGuideOpen && !barGuideBoxRef.current?.contains(target)) {
        setBarGuideOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setSearchOpen(false);
        setOverlayMenuOpen(false);
        setBarGuideOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [searchOpen, overlayMenuOpen, barGuideOpen]);

  const toggleFullscreen = async () => {
    if (isFullscreenLayout) {
      enteredNativeFsRef.current = false;
      setManualFullscreen(false);
      if (isLandscapeMobile) setAutoLandscapeDismissed(true);
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // Ignore iframe fullscreen exit restrictions
        }
      }
    } else {
      setAutoLandscapeDismissed(false);
      setManualFullscreen(true);
      if (workspaceRef.current?.requestFullscreen) {
        try {
          await workspaceRef.current.requestFullscreen();
          enteredNativeFsRef.current = Boolean(document.fullscreenElement);
        } catch {
          enteredNativeFsRef.current = false;
          // Fallback to fixed viewport fullscreen seamlessly
        }
      }
    }
  };

  const getChartHeights = () => {
    const vw = viewport.width;
    const vh = viewport.height;
    if (isFullscreenLayout) {
      if (vh <= 560) {
        // Mobile / compact landscape: full-screen main chart with indicator chart cleanly visible underneath
        if (landscapeSplitMode) {
          return {
            mainH: Math.max(175, Math.round((vh - 68) * (subPanel2 ? 0.48 : 0.59))),
            sub1H: Math.max(115, Math.round((vh - 68) * (subPanel2 ? 0.25 : 0.34))),
            sub2H: Math.max(115, Math.round((vh - 68) * 0.25)),
          };
        }
        return {
          mainH: Math.max(220, vh - 82),
          sub1H: Math.max(155, Math.round(vh * 0.50)),
          sub2H: Math.max(150, Math.round(vh * 0.46)),
        };
      }
      // Portrait mobile / Desktop fullscreen: main chart + indicator sub-chart directly underneath fit cleanly inside 100dvh
      return {
        mainH: Math.max(290, Math.round((vh - 104) * (subPanel2 ? 0.50 : 0.60))),
        sub1H: Math.max(165, Math.round((vh - 104) * (subPanel2 ? 0.24 : 0.33))),
        sub2H: Math.max(160, Math.round((vh - 104) * 0.24)),
      };
    }
    if (vw < 640) {
      return {
        mainH: Math.min(370, Math.max(275, Math.round(vh * 0.43))),
        sub1H: 165,
        sub2H: 165,
      };
    }
    return {
      mainH: 390,
      sub1H: 165,
      sub2H: subPanel2 === 'TDI_PRO' ? 185 : 160,
    };
  };

  const latestPropsRef = useRef({
    assessment,
    timeframe,
    onLoadMoreHistory,
    loadingHistory,
    overlays,
    safeCandles: [] as Candle[],
    autoGeometry: null as AutoChartGeometry | null,
    isDark: theme === 'dark',
    focusedEvidenceId: null as string | null,
    selectedFormationId: null as string | null,
  });
  latestPropsRef.current.assessment = assessment;
  latestPropsRef.current.timeframe = timeframe;
  latestPropsRef.current.onLoadMoreHistory = onLoadMoreHistory;
  latestPropsRef.current.loadingHistory = loadingHistory;
  latestPropsRef.current.overlays = overlays;
  latestPropsRef.current.isDark = theme === 'dark';
  latestPropsRef.current.focusedEvidenceId = focusedEvidenceId;

  interface MainSeriesSet {
    candle: ISeriesApi<'Candlestick'>;
    volume: ISeriesApi<'Histogram'>;
    nwUpper?: ISeriesApi<'Line'>;
    nwMid?: ISeriesApi<'Line'>;
    nwLower?: ISeriesApi<'Line'>;
    ema9?: ISeriesApi<'Line'>;
    ema21?: ISeriesApi<'Line'>;
    ema50?: ISeriesApi<'Line'>;
    ema200?: ISeriesApi<'Line'>;
    stBull?: ISeriesApi<'Line'>;
    stBear?: ISeriesApi<'Line'>;
    utBull?: ISeriesApi<'Line'>;
    utBear?: ISeriesApi<'Line'>;
    hullBull?: ISeriesApi<'Line'>;
    hullBear?: ISeriesApi<'Line'>;
    hullShull?: ISeriesApi<'Line'>;
    sslBaseline?: ISeriesApi<'Line'>;
    sslUp?: ISeriesApi<'Line'>;
    sslDown?: ISeriesApi<'Line'>;
    avwapHigh?: ISeriesApi<'Line'>;
    avwapLow?: ISeriesApi<'Line'>;
    kcUpper?: ISeriesApi<'Line'>;
    kcMid?: ISeriesApi<'Line'>;
    kcLower?: ISeriesApi<'Line'>;
    mcGinley?: ISeriesApi<'Line'>;
    bbUpper?: ISeriesApi<'Line'>;
    bbLower?: ISeriesApi<'Line'>;
    ichiA?: ISeriesApi<'Line'>;
    ichiB?: ISeriesApi<'Line'>;
    vwap?: ISeriesApi<'Line'>;
    nqKfMid?: ISeriesApi<'Line'>;
    nqKfUpper90?: ISeriesApi<'Line'>;
    nqKfLower90?: ISeriesApi<'Line'>;
    nqKfUpper97?: ISeriesApi<'Line'>;
    nqKfLower97?: ISeriesApi<'Line'>;
    nqUtBull?: ISeriesApi<'Line'>;
    nqUtBear?: ISeriesApi<'Line'>;
    nqUtChand?: ISeriesApi<'Line'>;
    nqVtAvwap?: ISeriesApi<'Line'>;
    nqVtCorridorHi?: ISeriesApi<'Line'>;
    nqVtCorridorLo?: ISeriesApi<'Line'>;
    nqStAvwap?: ISeriesApi<'Line'>;
    nqCcDcHigh?: ISeriesApi<'Line'>;
    nqCcDcLow?: ISeriesApi<'Line'>;
    nqCcDcMid?: ISeriesApi<'Line'>;
  }

  interface SubSeriesSet {
    panelType: SubPanelType;
    primary: ISeriesApi<'Line' | 'Histogram'>;
    aux1?: ISeriesApi<'Line' | 'Histogram'>;
    aux2?: ISeriesApi<'Line' | 'Histogram'>;
    aux3?: ISeriesApi<'Line'>;
    aux4?: ISeriesApi<'Line'>;
    hist?: ISeriesApi<'Histogram'>;
  }

  const mainSeriesRef = useRef<MainSeriesSet | null>(null);
  const sub1SeriesRef = useRef<SubSeriesSet | null>(null);
  const sub2SeriesRef = useRef<SubSeriesSet | null>(null);
  const priceLinesRef = useRef<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>[]>([]);

  const filteredSymbols = useMemo(() => {
    const q = searchText.trim().toUpperCase();
    if (!q) return allSymbols.slice(0, 20);
    return allSymbols.filter((s) => s.includes(q)).slice(0, 20);
  }, [allSymbols, searchText]);

  const isDark = theme === 'dark';

  // Ensure strictly finite & ascending candles for LightweightCharts
  const safeCandles = useMemo(() => {
    const out: Candle[] = [];
    let lastTime = -Infinity;
    for (const c of candles) {
      if (
        Number.isFinite(c.time) &&
        c.time > lastTime &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        Number.isFinite(c.volume)
      ) {
        out.push(c);
        lastTime = c.time;
      }
    }
    return out;
  }, [candles]);

  // Compute chart indicator overlays cleanly
  const computedOverlays = useMemo(() => {
    if (safeCandles.length < 10) return null;
    const arr = candlesToArrays(safeCandles);
    const nw = calcNonRepaintingNW(
      arr.high,
      arr.low,
      arr.close,
      indicatorParams.nwBandwidth,
      indicatorParams.nwMultiplier
    );
    const ema9 = calcEMA(arr.close, 9);
    const ema21 = calcEMA(arr.close, 21);
    const ema50 = calcEMA(arr.close, 50);
    const ema200 = calcEMA(arr.close, 200);
    const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
    const ut = calcUTBot(arr.high, arr.low, arr.close, 1.45, 10, 2);
    const hull = calcHullSuite(arr.close, 55);
    const ssl = calcSSLHybrid(arr.high, arr.low, arr.close, 60);
    const avwap = calcAnchoredSwingVWAP(arr.high, arr.low, arr.close, arr.volume, 140);
    const kc = calcKeltner(arr.high, arr.low, arr.close, 20, 2.0);
    const mcGinley = calcMcGinley(arr.close, 14);
    const bb = calcBollinger(arr.close, 20, 2);
    const ichi = calcIchimoku(arr.high, arr.low);
    const vwap = calcVWAP(arr.high, arr.low, arr.close, arr.volume, 96);
    const rsi = calcRSI(arr.close, 14);
    const rsiSignal = calcEMA(rsi, 9);
    const stoch = calcStochRSI(arr.close, 14, 14, 3, 3);
    const macd = calcMACD(arr.close, 12, 26, 9);
    const obv = calcOBV(arr.close, arr.volume);
    const { delta: cvdDelta, cvd } = calcCVD(arr.volume, arr.takerBuy);
    const cvdEma = calcEMA(cvd, 20);
    const rvol = calcRVOL(arr.volume, 20);
    const volSma20 = calcSMA(arr.volume, 20);
    const invFisher = calcInverseFisherRSI(arr.close, 5, 9);
    const connors = calcConnorsRSI(arr.close, 3, 2, 100);
    const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
    const sqz = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);
    const smartFlow = computeSmartFlowOscillator(safeCandles, arr);
    const quantumTrend = computeQuantumTrendOscillator(safeCandles, arr);
    const marketRegimeSub = computeMarketRegimeSeries(safeCandles, arr);
    const compositeReversal = computeCompositeReversalOscillator(safeCandles, arr);
    const qqeMod = computeQQEMod(safeCandles, arr);
    const stcSummary = computeSchaffTrendCycle(safeCandles, arr);
    const nqSuite =
      assessment?.nqSuite &&
      !assessment.isPreview &&
      assessment.nqSuite.kernelFusion.series.length === safeCandles.length
        ? assessment.nqSuite
        : computeNqSuite(safeCandles, derivatives, assessment?.regime ?? 'RANGE');

    return {
      arr,
      nw,
      ema9,
      ema21,
      ema50,
      ema200,
      st,
      ut,
      hull,
      ssl,
      avwap,
      kc,
      mcGinley,
      bb,
      ichi,
      vwap,
      rsi,
      rsiSignal,
      stoch,
      macd,
      obv,
      cvdDelta,
      cvd,
      cvdEma,
      rvol,
      volSma20,
      invFisher,
      connors,
      wt,
      sqz,
      smartFlow,
      quantumTrend,
      marketRegimeSub,
      compositeReversal,
      qqeMod,
      stcSummary,
      nqSuite,
    };
  }, [safeCandles, indicatorParams.nwBandwidth, indicatorParams.nwMultiplier, derivatives, assessment]);

  const autoGeometry = useMemo<AutoChartGeometry | null>(() => {
    if (safeCandles.length < 35) return null;
    return computeAutoChartGeometry(safeCandles, timeframe, assessment);
  }, [safeCandles, timeframe, assessment]);

  const selectedFormationId = useMemo(() => {
    const list = autoGeometry?.formations;
    if (!list || list.length === 0) return null;
    const safeIdx = Math.min(selectedFormationIdx, list.length - 1);
    return list[safeIdx]?.id ?? null;
  }, [autoGeometry, selectedFormationIdx]);

  latestPropsRef.current.safeCandles = safeCandles;
  latestPropsRef.current.autoGeometry = autoGeometry;
  latestPropsRef.current.selectedFormationId = selectedFormationId;

  // Helper for shared chart options (mobile touch safe + identical rightPriceScale width for alignment)
  const buildChartOptions = (height: number, showTimeScale: boolean, width?: number) => ({
    width,
    height,
    layout: {
      background: { type: ColorType.Solid, color: isDark ? '#0b101b' : '#ffffff' },
      textColor: isDark ? '#94a3b8' : '#475569',
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: 11,
    },
    grid: {
      vertLines: { color: isDark ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.06)' },
      horzLines: { color: isDark ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.06)' },
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: isDark ? 'rgba(56,189,248,0.4)' : 'rgba(2,132,199,0.4)', width: 1 as const },
      horzLine: { color: isDark ? 'rgba(56,189,248,0.4)' : 'rgba(2,132,199,0.4)', width: 1 as const },
    },
    rightPriceScale: {
      autoScale: true,
      borderColor: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.12)',
      minimumWidth: 68,
    },
    timeScale: {
      visible: showTimeScale,
      borderColor: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.12)',
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 6,
    },
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: false,
    },
    handleScale: {
      mouseWheel: true,
      pinch: true,
      axisPressedMouseMove: {
        time: false,
        price: true,
      },
      axisDoubleClickReset: {
        time: true,
        price: true,
      },
    },
  });

  // Effect 1: Create & wire chart instances ONLY when structural UI options change (not on every live WS tick)
  useEffect(() => {
    if (!mainContainerRef.current || !sub1ContainerRef.current) {
      return;
    }

    initialRangeAppliedRef.current = false;
    historyRequestedRef.current = false;

    const { mainH, sub1H, sub2H } = getChartHeights();

    const mainChart = createChart(
      mainContainerRef.current,
      buildChartOptions(mainH, !subPanel2, mainContainerRef.current.clientWidth || undefined)
    );
    const sub1Chart = createChart(
      sub1ContainerRef.current,
      buildChartOptions(sub1H, !subPanel2, sub1ContainerRef.current.clientWidth || undefined)
    );
    sub1Chart.priceScale('right').applyOptions({
      scaleMargins: { top: 0.08, bottom: 0.08 },
    });
    let sub2Chart: IChartApi | null = null;
    if (subPanel2 && sub2ContainerRef.current) {
      sub2Chart = createChart(
        sub2ContainerRef.current,
        buildChartOptions(sub2H, true, sub2ContainerRef.current.clientWidth || undefined)
      );
      sub2Chart.priceScale('right').applyOptions({
        scaleMargins: { top: 0.08, bottom: 0.08 },
      });
    }

    mainChartRef.current = mainChart;
    sub1ChartRef.current = sub1Chart;
    sub2ChartRef.current = sub2Chart;

    const candle = mainChart.addCandlestickSeries({
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderUpColor: '#10b981',
      borderDownColor: '#f43f5e',
      wickUpColor: '#34d399',
      wickDownColor: '#fb7185',
    });
    candle.priceScale().applyOptions({
      scaleMargins: { top: 0.08, bottom: 0.16 },
    });
    candleSeriesRef.current = candle;

    const geoPrimitive = new NexusAutoGeoPrimitive();
    geoPrimitive.setData({
      geo: latestPropsRef.current.autoGeometry,
      overlays: latestPropsRef.current.overlays,
      candles: latestPropsRef.current.safeCandles,
      isDark: latestPropsRef.current.isDark,
      focusedEvidenceId: latestPropsRef.current.focusedEvidenceId,
      selectedFormationId: latestPropsRef.current.selectedFormationId,
    });
    candle.attachPrimitive(geoPrimitive);
    geoPrimitiveRef.current = geoPrimitive;

    const volume = mainChart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      priceLineVisible: false,
      lastValueVisible: false,
    });
    volume.priceScale().applyOptions({
      scaleMargins: { top: 0.85, bottom: 0 },
    });

    const mainSeries: MainSeriesSet = { candle, volume };

    if (overlays.nwEnvelope) {
      mainSeries.nwUpper = mainChart.addLineSeries({
        color: 'rgba(129, 140, 248, 0.32)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nwMid = mainChart.addLineSeries({
        color: 'rgba(148, 163, 184, 0.18)',
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nwLower = mainChart.addLineSeries({
        color: 'rgba(45, 212, 191, 0.32)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.ema) {
      mainSeries.ema9 = mainChart.addLineSeries({ color: 'rgba(56, 189, 248, 0.50)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      mainSeries.ema21 = mainChart.addLineSeries({ color: 'rgba(245, 158, 11, 0.50)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      mainSeries.ema50 = mainChart.addLineSeries({ color: 'rgba(168, 85, 247, 0.48)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      mainSeries.ema200 = mainChart.addLineSeries({ color: 'rgba(99, 102, 241, 0.48)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    }

    if (overlays.supertrend) {
      mainSeries.stBull = mainChart.addLineSeries({
        color: 'rgba(16, 185, 129, 0.78)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.stBear = mainChart.addLineSeries({
        color: 'rgba(245, 158, 11, 0.78)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.utBot) {
      mainSeries.utBull = mainChart.addLineSeries({
        color: 'rgba(16, 185, 129, 0.72)',
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.utBear = mainChart.addLineSeries({
        color: 'rgba(244, 63, 94, 0.72)',
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.hullSuite) {
      mainSeries.hullShull = mainChart.addLineSeries({
        color: 'rgba(148, 163, 184, 0.42)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.hullBull = mainChart.addLineSeries({
        color: '#10b981',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.hullBear = mainChart.addLineSeries({
        color: '#f43f5e',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.sslHybrid) {
      mainSeries.sslBaseline = mainChart.addLineSeries({
        color: '#38bdf8',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.sslUp = mainChart.addLineSeries({
        color: 'rgba(16, 185, 129, 0.65)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.sslDown = mainChart.addLineSeries({
        color: 'rgba(244, 63, 94, 0.65)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.avwap) {
      mainSeries.avwapHigh = mainChart.addLineSeries({
        color: 'rgba(244, 63, 94, 0.72)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.avwapLow = mainChart.addLineSeries({
        color: 'rgba(16, 185, 129, 0.72)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.keltner) {
      mainSeries.kcUpper = mainChart.addLineSeries({
        color: 'rgba(14, 165, 233, 0.42)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.kcMid = mainChart.addLineSeries({
        color: 'rgba(14, 165, 233, 0.25)',
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.kcLower = mainChart.addLineSeries({
        color: 'rgba(14, 165, 233, 0.42)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.mcGinley = mainChart.addLineSeries({
        color: '#a855f7',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.bollinger) {
      mainSeries.bbUpper = mainChart.addLineSeries({ color: 'rgba(99, 102, 241, 0.38)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      mainSeries.bbLower = mainChart.addLineSeries({ color: 'rgba(99, 102, 241, 0.38)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    }

    if (overlays.ichimoku) {
      mainSeries.ichiA = mainChart.addLineSeries({ color: 'rgba(16, 185, 129, 0.22)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      mainSeries.ichiB = mainChart.addLineSeries({ color: 'rgba(244, 63, 94, 0.22)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    }

    if (overlays.vwap) {
      mainSeries.vwap = mainChart.addLineSeries({ color: 'rgba(234, 179, 8, 0.55)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    }

    if (overlays.nqKernelFusion) {
      mainSeries.nqKfUpper97 = mainChart.addLineSeries({
        color: 'rgba(244, 63, 94, 0.42)',
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqKfUpper90 = mainChart.addLineSeries({
        color: 'rgba(245, 158, 11, 0.38)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqKfMid = mainChart.addLineSeries({
        color: 'rgba(56, 189, 248, 0.72)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqKfLower90 = mainChart.addLineSeries({
        color: 'rgba(45, 212, 191, 0.38)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqKfLower97 = mainChart.addLineSeries({
        color: 'rgba(16, 185, 129, 0.42)',
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.nqUtFusionX) {
      mainSeries.nqUtBull = mainChart.addLineSeries({
        color: 'rgba(16, 185, 129, 0.75)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqUtBear = mainChart.addLineSeries({
        color: 'rgba(244, 63, 94, 0.75)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqUtChand = mainChart.addLineSeries({
        color: 'rgba(245, 158, 11, 0.42)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.nqVectorTrend) {
      mainSeries.nqVtCorridorHi = mainChart.addLineSeries({
        color: 'rgba(168, 85, 247, 0.34)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqVtAvwap = mainChart.addLineSeries({
        color: 'rgba(168, 85, 247, 0.72)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqVtCorridorLo = mainChart.addLineSeries({
        color: 'rgba(168, 85, 247, 0.45)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.nqStructureAtlas) {
      mainSeries.nqStAvwap = mainChart.addLineSeries({
        color: 'rgba(56, 189, 248, 0.78)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    if (overlays.nqCompressionCorridor) {
      mainSeries.nqCcDcHigh = mainChart.addLineSeries({
        color: 'rgba(245, 158, 11, 0.65)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqCcDcMid = mainChart.addLineSeries({
        color: 'rgba(148, 163, 184, 0.35)',
        lineWidth: 1,
        lineStyle: 3,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.nqCcDcLow = mainChart.addLineSeries({
        color: 'rgba(245, 158, 11, 0.65)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    mainSeriesRef.current = mainSeries;
    priceLinesRef.current = [];

    const createSubSeries = (chart: IChartApi, panelType: SubPanelType): SubSeriesSet => {
      if (panelType === 'STC') {
        const stcHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'stc_slope',
        });
        stcHist.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
        const stcLine = chart.addLineSeries({
          color: '#14b8a6',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        stcLine.createPriceLine({ price: 75, color: 'rgba(244,63,94,0.52)', lineWidth: 1, lineStyle: 2, title: '75', axisLabelVisible: false });
        stcLine.createPriceLine({ price: 50, color: 'rgba(148,163,184,0.32)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        stcLine.createPriceLine({ price: 25, color: 'rgba(16,185,129,0.52)', lineWidth: 1, lineStyle: 2, title: '25', axisLabelVisible: false });
        return { panelType, primary: stcLine, hist: stcHist };
      }
      if (panelType === 'QQE_MOD') {
        const qqeHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const bbUpper = chart.addLineSeries({
          color: 'rgba(245, 158, 11, 0.55)',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const bbLower = chart.addLineSeries({
          color: 'rgba(245, 158, 11, 0.55)',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const qqeLine = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        qqeLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.35)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        return { panelType, primary: qqeLine, aux1: bbUpper, aux2: bbLower, hist: qqeHist };
      }
      if (panelType === 'COMPOSITE_REVERSAL') {
        const momHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'comp_hist',
        });
        momHist.priceScale().applyOptions({ scaleMargins: { top: 0.65, bottom: 0 } });
        const sigLine = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const compLine = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        compLine.createPriceLine({ price: 55, color: 'rgba(244,63,94,0.45)', lineWidth: 1, lineStyle: 2, title: 'TEPE', axisLabelVisible: false });
        compLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.3)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        compLine.createPriceLine({ price: -55, color: 'rgba(16,185,129,0.45)', lineWidth: 1, lineStyle: 2, title: 'DİP', axisLabelVisible: false });
        return { panelType, primary: compLine, aux1: sigLine, hist: momHist };
      }

      if (panelType === 'TDI_PRO') {
        const vbHighLine = chart.addLineSeries({
          color: 'rgba(18, 188, 201, 0.72)',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const vbLowLine = chart.addLineSeries({
          color: 'rgba(18, 188, 201, 0.72)',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const mblLine = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const tslLine = chart.addLineSeries({
          color: '#ef4444',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        const rsiPlLine = chart.addLineSeries({
          color: '#10b981',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        rsiPlLine.createPriceLine({ price: 70, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        rsiPlLine.createPriceLine({ price: 50, color: 'rgba(245,158,11,0.38)', lineWidth: 1, lineStyle: 3, title: '', axisLabelVisible: false });
        rsiPlLine.createPriceLine({ price: 30, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return {
          panelType,
          primary: rsiPlLine,
          aux1: vbHighLine,
          aux2: vbLowLine,
          aux3: mblLine,
          aux4: tslLine,
        };
      }

      if (panelType === 'SMART_FLOW') {
        const cvdHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'sf_cvd',
        });
        cvdHist.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
        const mfiLine = chart.addLineSeries({
          color: 'rgba(168, 85, 247, 0.72)',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const cmfLine = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const flowLine = chart.addLineSeries({
          color: '#10b981',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        flowLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.3)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        flowLine.createPriceLine({ price: 35, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        flowLine.createPriceLine({ price: -35, color: 'rgba(244,63,94,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return { panelType, primary: flowLine, aux1: cmfLine, aux2: mfiLine, hist: cvdHist };
      }

      if (panelType === 'QUANTUM_TREND') {
        const sqzHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const fisherLine = chart.addLineSeries({
          color: 'rgba(56, 189, 248, 0.65)',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const wt2Line = chart.addLineSeries({
          color: '#f43f5e',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const wt1Line = chart.addLineSeries({
          color: '#10b981',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        wt1Line.createPriceLine({ price: 53, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        wt1Line.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.28)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        wt1Line.createPriceLine({ price: -53, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return { panelType, primary: wt1Line, aux1: sqzHist, aux2: wt2Line, aux3: fisherLine };
      }

      if (panelType === 'MARKET_REGIME') {
        const chopLine = chart.addLineSeries({
          color: 'rgba(245, 158, 11, 0.72)',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const diPlusLine = chart.addLineSeries({
          color: '#10b981',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const diMinusLine = chart.addLineSeries({
          color: '#f43f5e',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const adxLine = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        adxLine.createPriceLine({ price: 25, color: 'rgba(56,189,248,0.38)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        adxLine.createPriceLine({ price: 61.8, color: 'rgba(245,158,11,0.38)', lineWidth: 1, lineStyle: 3, title: '', axisLabelVisible: false });
        return { panelType, primary: adxLine, aux1: diPlusLine, aux2: diMinusLine, aux3: chopLine };
      }

      if (panelType === 'EARLY_PULSE') {
        const leadHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'ep_lead',
        });
        leadHist.priceScale().applyOptions({ scaleMargins: { top: 0.72, bottom: 0 } });
        const sigLine = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const compLine = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        compLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.3)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        compLine.createPriceLine({ price: 35, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        compLine.createPriceLine({ price: -35, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return { panelType, primary: compLine, aux1: sigLine, hist: leadHist };
      }

      if (panelType === 'NEXUS_POWER') {
        const flowHist = chart.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false });
        const fisherLine = chart.addLineSeries({
          color: 'rgba(245,158,11,0.72)',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const bub3Line = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        bub3Line.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.28)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        bub3Line.createPriceLine({ price: 35, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        bub3Line.createPriceLine({ price: -35, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return { panelType, primary: bub3Line, aux1: flowHist, aux2: fisherLine };
      }

      if (panelType === 'BUB3') {
        const macdHist = chart.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false });
        const stochLine = chart.addLineSeries({
          color: 'rgba(148,163,184,0.55)',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const bub3Line = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        bub3Line.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.28)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        bub3Line.createPriceLine({ price: 35, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        bub3Line.createPriceLine({ price: -35, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return { panelType, primary: bub3Line, aux1: macdHist, aux2: stochLine };
      }

      if (panelType === 'RSI') {
        const s = chart.addLineSeries({ color: '#38bdf8', lineWidth: 2, priceLineVisible: false });
        const sig = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s.createPriceLine({ price: 70, color: 'rgba(239,68,68,0.45)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        s.createPriceLine({ price: 50, color: 'rgba(148,163,184,0.3)', lineWidth: 1, lineStyle: 3, title: '', axisLabelVisible: false });
        s.createPriceLine({ price: 30, color: 'rgba(16,185,129,0.45)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return { panelType, primary: s, aux1: sig };
      }

      if (panelType === 'STOCHRSI') {
        const sk = chart.addLineSeries({ color: '#38bdf8', lineWidth: 2, priceLineVisible: false });
        const sd = chart.addLineSeries({ color: '#f59e0b', lineWidth: 1, priceLineVisible: false });
        sk.createPriceLine({ price: 80, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        sk.createPriceLine({ price: 20, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return { panelType, primary: sk, aux1: sd };
      }

      if (panelType === 'MACD') {
        const h = chart.addHistogramSeries({ priceLineVisible: false });
        const m = chart.addLineSeries({ color: '#38bdf8', lineWidth: 2, priceLineVisible: false });
        const sg = chart.addLineSeries({ color: '#f59e0b', lineWidth: 1, priceLineVisible: false });
        m.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.3)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return { panelType, primary: m, aux1: h, aux2: sg };
      }

      if (panelType === 'OBV_CVD') {
        const deltaHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'delta',
        });
        deltaHist.priceScale().applyOptions({ scaleMargins: { top: 0.65, bottom: 0 } });
        const cvdLine = chart.addLineSeries({ color: '#10b981', lineWidth: 2, priceLineVisible: false });
        const cvdEmaLine = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        return { panelType, primary: cvdLine, aux1: deltaHist, aux2: cvdEmaLine };
      }

      if (panelType === 'WAVETREND') {
        const s1 = chart.addLineSeries({ color: '#10b981', lineWidth: 2, priceLineVisible: false });
        const s2 = chart.addLineSeries({ color: '#ef4444', lineWidth: 1, priceLineVisible: false });
        s1.createPriceLine({ price: 53, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        s1.createPriceLine({ price: -53, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
        return { panelType, primary: s1, aux1: s2 };
      }

      if (panelType === 'SQUEEZE') {
        const h = chart.addHistogramSeries({ priceLineVisible: false });
        return { panelType, primary: h };
      }

      if (panelType === 'NQ_REVERSAL_MATRIX') {
        const netHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'nq_rev_hist',
        });
        netHist.priceScale().applyOptions({ scaleMargins: { top: 0.70, bottom: 0 } });
        const topLine = chart.addLineSeries({
          color: '#f43f5e',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        const bottomLine = chart.addLineSeries({
          color: '#10b981',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        bottomLine.createPriceLine({ price: 82, color: 'rgba(245,158,11,0.55)', lineWidth: 1, lineStyle: 2, title: 'CT 82', axisLabelVisible: false });
        bottomLine.createPriceLine({ price: 65, color: 'rgba(148,163,184,0.35)', lineWidth: 1, lineStyle: 3, title: '65', axisLabelVisible: false });
        return { panelType, primary: bottomLine, aux1: topLine, hist: netHist };
      }

      if (panelType === 'NQ_FLOW_PULSE') {
        const deltaHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'nq_fp_hist',
        });
        deltaHist.priceScale().applyOptions({ scaleMargins: { top: 0.65, bottom: 0 } });
        const imbLine = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const cvdLine = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        cvdLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.30)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        return { panelType, primary: cvdLine, aux1: imbLine, hist: deltaHist };
      }

      if (panelType === 'NQ_MOMENTUM_VECTOR') {
        const velHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'nq_mv_hist',
        });
        velHist.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
        const upBand = chart.addLineSeries({
          color: 'rgba(244,63,94,0.50)',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const loBand = chart.addLineSeries({
          color: 'rgba(16,185,129,0.50)',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const mLine = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        mLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.32)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        return { panelType, primary: mLine, aux1: upBand, aux2: loBand, hist: velHist };
      }

      if (panelType === 'NQ_DIVERGENCE_GRAPH') {
        const cvdNormLine = chart.addLineSeries({
          color: 'rgba(168, 85, 247, 0.72)',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const mLine = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        mLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.30)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        return { panelType, primary: mLine, aux1: cvdNormLine };
      }

      if (panelType === 'NQ_PRESSURE_RADAR') {
        const oiHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'nq_pr_hist',
        });
        oiHist.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
        const premLine = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const fundLine = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        fundLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.30)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        return { panelType, primary: fundLine, aux1: premLine, hist: oiHist };
      }

      if (panelType === 'NQ_IMPULSE_COMPRESSION') {
        const impHist = chart.addHistogramSeries({
          priceLineVisible: false,
          lastValueVisible: false,
          priceScaleId: 'nq_ic_hist',
        });
        impHist.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
        const volLine = chart.addLineSeries({
          color: '#f59e0b',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const compLine = chart.addLineSeries({
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        compLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.30)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
        return { panelType, primary: compLine, aux1: volLine, hist: impHist };
      }

      if (panelType === 'NQ_PROBABILITY_COMPASS') {
        const tpLine = chart.addLineSeries({
          color: 'rgba(56, 189, 248, 0.72)',
          lineWidth: 1,
          lineStyle: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const winLine = chart.addLineSeries({
          color: '#10b981',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        winLine.createPriceLine({ price: 50, color: 'rgba(148,163,184,0.40)', lineWidth: 1, lineStyle: 2, title: '50%', axisLabelVisible: false });
        return { panelType, primary: winLine, aux1: tpLine };
      }

      const vh = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceLineVisible: false });
      const smaLine = chart.addLineSeries({
        color: '#f59e0b',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      return { panelType, primary: vh, aux1: smaLine };
    };

    const sub1Set = createSubSeries(sub1Chart, subPanel1);
    sub1SeriesRef.current = sub1Set;

    let sub2Set: SubSeriesSet | null = null;
    if (sub2Chart && subPanel2) {
      sub2Set = createSubSeries(sub2Chart, subPanel2);
    }
    sub2SeriesRef.current = sub2Set;

    // Bidirectional Time Scale Sync with re-entry guard + Lazy History Fetch
    const charts: IChartApi[] = [mainChart, sub1Chart, ...(sub2Chart ? [sub2Chart] : [])];
    charts.forEach((sourceChart, idx) => {
      sourceChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (!range || syncLockRef.current) return;
        syncLockRef.current = true;
        try {
          charts.forEach((target, tIdx) => {
            if (tIdx !== idx) {
              try {
                target.timeScale().setVisibleLogicalRange(range);
              } catch {
                // Ignore transient range errors before target receives initial data
              }
            }
          });
        } finally {
          syncLockRef.current = false;
        }
        const { loadingHistory: isLoadingHist, onLoadMoreHistory: fetchMore } = latestPropsRef.current;
        if (idx === 0 && range.from < 12 && !historyRequestedRef.current && !isLoadingHist) {
          historyRequestedRef.current = true;
          fetchMore();
        }
      });
    });

    // Bidirectional Crosshair Sync
    const primarySeriesList = [
      { chart: mainChart, series: candle },
      { chart: sub1Chart, series: sub1Set.primary },
      ...(sub2Chart && sub2Set ? [{ chart: sub2Chart, series: sub2Set.primary }] : []),
    ];

    primarySeriesList.forEach(({ chart }, idx) => {
      chart.subscribeCrosshairMove((param) => {
        if (syncLockRef.current) return;
        syncLockRef.current = true;
        try {
          primarySeriesList.forEach((target, tIdx) => {
            if (tIdx === idx) return;
            try {
              if (!param.time) {
                target.chart.clearCrosshairPosition();
              } else {
                target.chart.setCrosshairPosition(0, param.time, target.series);
              }
            } catch {
              // Ignore crosshair sync errors when target series has empty data
            }
          });
        } finally {
          syncLockRef.current = false;
        }
      });
    });

    // Tap / Click marker inspection (timeframe-scaled distance tolerance)
    mainChart.subscribeClick((param) => {
      const currentAssessment = latestPropsRef.current.assessment;
      const currentTf = latestPropsRef.current.timeframe;
      if (!param.time || !currentAssessment) return;
      const clickTime = Number(param.time);
      let nearest: ChartSignalMarker | null = null;
      let minDist = Infinity;
      for (const m of currentAssessment.markers) {
        const d = Math.abs(m.time - clickTime);
        if (d < minDist) {
          minDist = d;
          nearest = m;
        }
      }
      const maxClickWindow = Math.max(3600, getIntervalSeconds(currentTf) * 2.5);
      if (nearest && minDist <= maxClickWindow) {
        setInspectedMarker(nearest);
      }
    });

    const handleResize = () => {
      if (mainContainerRef.current && mainContainerRef.current.clientWidth > 0) {
        mainChart.applyOptions({ width: mainContainerRef.current.clientWidth });
      }
      if (sub1ContainerRef.current && sub1ContainerRef.current.clientWidth > 0) {
        sub1Chart.applyOptions({ width: sub1ContainerRef.current.clientWidth });
      }
      if (sub2Chart && sub2ContainerRef.current && sub2ContainerRef.current.clientWidth > 0) {
        sub2Chart.applyOptions({ width: sub2ContainerRef.current.clientWidth });
      }
    };

    // Enable TradingView-style right price-axis vertical scaling on both desktop mouse AND mobile touch
    const mainHostEl = mainContainerRef.current;
    const rightAxisCell = mainChart.chartElement()?.querySelectorAll('tr')[0]?.children[2] as HTMLElement | undefined;
    if (rightAxisCell) {
      rightAxisCell.style.touchAction = 'none';
      rightAxisCell.style.cursor = 'ns-resize';
    }

    let axisTouchActive = false;
    let isDisposed = false;
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    const syncYZoomFlag = () => {
      if (isDisposed) return;
      try {
        const auto = mainChart.priceScale('right').options().autoScale;
        setIsYZoomed(!auto);
      } catch {
        // Ignore if chart was disposed
      }
    };
    const scheduleSyncYZoom = (delayMs: number) => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(syncYZoomFlag, delayMs);
    };
    const onAxisPointerStart = (clientX: number, clientY: number, isTouch: boolean) => {
      const rect = mainHostEl.getBoundingClientRect();
      if (clientX >= rect.right - 74 && clientY <= rect.bottom - 28) {
        axisTouchActive = true;
        if (isTouch) {
          mainChart.applyOptions({ handleScroll: { vertTouchDrag: true } });
        }
      }
    };
    const onTouchStartCapture = (ev: TouchEvent) => {
      if (ev.touches.length === 1) {
        onAxisPointerStart(ev.touches[0].clientX, ev.touches[0].clientY, true);
      }
    };
    const onMouseDownCapture = (ev: MouseEvent) => {
      onAxisPointerStart(ev.clientX, ev.clientY, false);
    };
    const onAxisPointerEnd = () => {
      if (axisTouchActive && !isDisposed) {
        axisTouchActive = false;
        mainChart.applyOptions({ handleScroll: { vertTouchDrag: false } });
        scheduleSyncYZoom(30);
      }
    };
    const onAxisDblClick = () => {
      scheduleSyncYZoom(30);
    };
    const onWheelCheck = () => {
      scheduleSyncYZoom(50);
    };

    mainHostEl.addEventListener('touchstart', onTouchStartCapture, { capture: true, passive: true });
    mainHostEl.addEventListener('mousedown', onMouseDownCapture, { capture: true });
    window.addEventListener('touchend', onAxisPointerEnd, { passive: true });
    window.addEventListener('touchcancel', onAxisPointerEnd, { passive: true });
    window.addEventListener('mouseup', onAxisPointerEnd);
    mainHostEl.addEventListener('dblclick', onAxisDblClick);
    mainHostEl.addEventListener('wheel', onWheelCheck, { passive: true });

    const ro = new ResizeObserver(handleResize);
    if (mainContainerRef.current) ro.observe(mainContainerRef.current);
    if (sub1ContainerRef.current) ro.observe(sub1ContainerRef.current);
    if (sub2ContainerRef.current) ro.observe(sub2ContainerRef.current);
    window.addEventListener('resize', handleResize);

    return () => {
      isDisposed = true;
      if (syncTimer) clearTimeout(syncTimer);
      ro.disconnect();
      window.removeEventListener('resize', handleResize);
      mainHostEl.removeEventListener('touchstart', onTouchStartCapture, true);
      mainHostEl.removeEventListener('mousedown', onMouseDownCapture, true);
      window.removeEventListener('touchend', onAxisPointerEnd);
      window.removeEventListener('touchcancel', onAxisPointerEnd);
      window.removeEventListener('mouseup', onAxisPointerEnd);
      mainHostEl.removeEventListener('dblclick', onAxisDblClick);
      mainHostEl.removeEventListener('wheel', onWheelCheck);
      try {
        if (geoPrimitiveRef.current) candle.detachPrimitive(geoPrimitiveRef.current);
      } catch {
        // ignore if already detached
      }
      geoPrimitiveRef.current = null;
      candleSeriesRef.current = null;
      mainSeriesRef.current = null;
      sub1SeriesRef.current = null;
      sub2SeriesRef.current = null;
      priceLinesRef.current = [];
      mainChartRef.current = null;
      sub1ChartRef.current = null;
      sub2ChartRef.current = null;
      mainChart.remove();
      sub1Chart.remove();
      sub2Chart?.remove();
    };
  }, [
    theme,
    subPanel1,
    subPanel2,
    overlays.nwEnvelope,
    overlays.ema,
    overlays.supertrend,
    overlays.utBot,
    overlays.hullSuite,
    overlays.sslHybrid,
    overlays.avwap,
    overlays.keltner,
    overlays.bollinger,
    overlays.ichimoku,
    overlays.vwap,
    overlays.nqKernelFusion,
    overlays.nqUtFusionX,
    overlays.nqVectorTrend,
    overlays.nqStructureAtlas,
    overlays.nqCompressionCorridor,
  ]);

  // Dynamically update chart width & height on mobile rotation / fullscreen toggle without resetting zoom
  useEffect(() => {
    const { mainH, sub1H, sub2H } = getChartHeights();
    if (mainChartRef.current && mainContainerRef.current) {
      mainChartRef.current.applyOptions({
        width: mainContainerRef.current.clientWidth || viewport.width,
        height: mainH,
      });
    }
    if (sub1ChartRef.current && sub1ContainerRef.current) {
      sub1ChartRef.current.applyOptions({
        width: sub1ContainerRef.current.clientWidth || viewport.width,
        height: sub1H,
      });
    }
    if (sub2ChartRef.current && sub2ContainerRef.current) {
      sub2ChartRef.current.applyOptions({
        width: sub2ContainerRef.current.clientWidth || viewport.width,
        height: sub2H,
      });
    }
  }, [viewport.width, viewport.height, isFullscreenLayout, landscapeSplitMode, subPanel2]);

  // Effect 2: Sync candle, overlay, indicator, marker, and price-line data in-place without recreating charts
  useEffect(() => {
    const mainChart = mainChartRef.current;
    const sub1Chart = sub1ChartRef.current;
    const sub2Chart = sub2ChartRef.current;
    const mainSeries = mainSeriesRef.current;
    const sub1Set = sub1SeriesRef.current;
    const sub2Set = sub2SeriesRef.current;

    if (!mainChart || !sub1Chart || !mainSeries || !sub1Set || safeCandles.length === 0 || !computedOverlays) {
      return;
    }

    historyRequestedRef.current = false;

    const toLineData = (arr: Float64Array) =>
      safeCandles.map((c, i) =>
        Number.isFinite(arr[i]) ? { time: c.time as Time, value: arr[i] } : { time: c.time as Time }
      );

    mainSeries.candle.setData(
      safeCandles.map((c, idx) => {
        if (overlays.utBot) {
          const isUtBull = c.close > computedOverlays.ut.stop[idx];
          return {
            time: c.time as Time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            color: isUtBull ? '#10b981' : '#f43f5e',
            borderColor: isUtBull ? '#10b981' : '#f43f5e',
            wickColor: isUtBull ? '#34d399' : '#fb7185',
          };
        }
        return {
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        };
      })
    );

    mainSeries.volume.setData(
      safeCandles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(16,185,129,0.13)' : 'rgba(148,163,184,0.13)',
      }))
    );

    if (overlays.nwEnvelope && mainSeries.nwUpper && mainSeries.nwMid && mainSeries.nwLower) {
      mainSeries.nwUpper.setData(toLineData(computedOverlays.nw.upper));
      mainSeries.nwMid.setData(toLineData(computedOverlays.nw.mid));
      mainSeries.nwLower.setData(toLineData(computedOverlays.nw.lower));
    }

    if (overlays.ema && mainSeries.ema9 && mainSeries.ema21 && mainSeries.ema50 && mainSeries.ema200) {
      mainSeries.ema9.setData(toLineData(computedOverlays.ema9));
      mainSeries.ema21.setData(toLineData(computedOverlays.ema21));
      mainSeries.ema50.setData(toLineData(computedOverlays.ema50));
      mainSeries.ema200.setData(toLineData(computedOverlays.ema200));
    }

    if (overlays.supertrend && mainSeries.stBull && mainSeries.stBear) {
      mainSeries.stBull.setData(
        safeCandles.map((c, i) =>
          computedOverlays.st.direction[i] === 1 && Number.isFinite(computedOverlays.st.line[i])
            ? { time: c.time as Time, value: computedOverlays.st.line[i] }
            : { time: c.time as Time }
        )
      );
      mainSeries.stBear.setData(
        safeCandles.map((c, i) =>
          computedOverlays.st.direction[i] === -1 && Number.isFinite(computedOverlays.st.line[i])
            ? { time: c.time as Time, value: computedOverlays.st.line[i] }
            : { time: c.time as Time }
        )
      );
    }

    if (overlays.utBot && mainSeries.utBull && mainSeries.utBear) {
      mainSeries.utBull.setData(
        safeCandles.map((c, i) =>
          computedOverlays.ut.direction[i] === 1 && Number.isFinite(computedOverlays.ut.stop[i])
            ? { time: c.time as Time, value: computedOverlays.ut.stop[i] }
            : { time: c.time as Time }
        )
      );
      mainSeries.utBear.setData(
        safeCandles.map((c, i) =>
          computedOverlays.ut.direction[i] === -1 && Number.isFinite(computedOverlays.ut.stop[i])
            ? { time: c.time as Time, value: computedOverlays.ut.stop[i] }
            : { time: c.time as Time }
        )
      );
    }

    if (overlays.hullSuite && mainSeries.hullBull && mainSeries.hullBear && mainSeries.hullShull) {
      mainSeries.hullShull.setData(toLineData(computedOverlays.hull.shull));
      mainSeries.hullBull.setData(
        safeCandles.map((c, i) =>
          computedOverlays.hull.trend[i] === 1 && Number.isFinite(computedOverlays.hull.mhull[i])
            ? { time: c.time as Time, value: computedOverlays.hull.mhull[i] }
            : { time: c.time as Time }
        )
      );
      mainSeries.hullBear.setData(
        safeCandles.map((c, i) =>
          computedOverlays.hull.trend[i] === -1 && Number.isFinite(computedOverlays.hull.mhull[i])
            ? { time: c.time as Time, value: computedOverlays.hull.mhull[i] }
            : { time: c.time as Time }
        )
      );
    }

    if (overlays.sslHybrid && mainSeries.sslBaseline && mainSeries.sslUp && mainSeries.sslDown) {
      mainSeries.sslBaseline.setData(toLineData(computedOverlays.ssl.baseline));
      mainSeries.sslUp.setData(toLineData(computedOverlays.ssl.sslUp));
      mainSeries.sslDown.setData(toLineData(computedOverlays.ssl.sslDown));
    }

    if (overlays.avwap && mainSeries.avwapHigh && mainSeries.avwapLow) {
      mainSeries.avwapHigh.setData(toLineData(computedOverlays.avwap.avwapHigh));
      mainSeries.avwapLow.setData(toLineData(computedOverlays.avwap.avwapLow));
    }

    if (overlays.keltner && mainSeries.kcUpper && mainSeries.kcMid && mainSeries.kcLower && mainSeries.mcGinley) {
      mainSeries.kcUpper.setData(toLineData(computedOverlays.kc.upper));
      mainSeries.kcMid.setData(toLineData(computedOverlays.kc.mid));
      mainSeries.kcLower.setData(toLineData(computedOverlays.kc.lower));
      mainSeries.mcGinley.setData(toLineData(computedOverlays.mcGinley));
    }

    if (overlays.bollinger && mainSeries.bbUpper && mainSeries.bbLower) {
      mainSeries.bbUpper.setData(toLineData(computedOverlays.bb.upper));
      mainSeries.bbLower.setData(toLineData(computedOverlays.bb.lower));
    }

    if (overlays.ichimoku && mainSeries.ichiA && mainSeries.ichiB) {
      mainSeries.ichiA.setData(toLineData(computedOverlays.ichi.spanA));
      mainSeries.ichiB.setData(toLineData(computedOverlays.ichi.spanB));
    }

    if (overlays.vwap && mainSeries.vwap) {
      mainSeries.vwap.setData(toLineData(computedOverlays.vwap));
    }

    const nqSuite = computedOverlays.nqSuite;
    if (
      overlays.nqKernelFusion &&
      mainSeries.nqKfMid &&
      mainSeries.nqKfUpper90 &&
      mainSeries.nqKfLower90 &&
      mainSeries.nqKfUpper97 &&
      mainSeries.nqKfLower97
    ) {
      const kf = nqSuite.kernelFusion.series;
      mainSeries.nqKfMid.setData(kf.map((p) => ({ time: p.time as Time, value: p.base })));
      mainSeries.nqKfUpper90.setData(kf.map((p) => ({ time: p.time as Time, value: p.upper90 })));
      mainSeries.nqKfLower90.setData(kf.map((p) => ({ time: p.time as Time, value: p.lower90 })));
      mainSeries.nqKfUpper97.setData(kf.map((p) => ({ time: p.time as Time, value: p.upper97 })));
      mainSeries.nqKfLower97.setData(kf.map((p) => ({ time: p.time as Time, value: p.lower97 })));
    }

    if (overlays.nqUtFusionX && mainSeries.nqUtBull && mainSeries.nqUtBear && mainSeries.nqUtChand) {
      const utx = nqSuite.utFusionX.series;
      mainSeries.nqUtBull.setData(
        utx.map((p) =>
          p.slowDir === 1 && Number.isFinite(p.slowStop)
            ? { time: p.time as Time, value: p.slowStop }
            : { time: p.time as Time }
        )
      );
      mainSeries.nqUtBear.setData(
        utx.map((p) =>
          p.slowDir === -1 && Number.isFinite(p.slowStop)
            ? { time: p.time as Time, value: p.slowStop }
            : { time: p.time as Time }
        )
      );
      mainSeries.nqUtChand.setData(
        utx.map((p) => ({
          time: p.time as Time,
          value: p.slowDir === 1 ? p.chandelierLong : p.chandelierShort,
        }))
      );
    }

    if (overlays.nqVectorTrend && mainSeries.nqVtAvwap && mainSeries.nqVtCorridorHi && mainSeries.nqVtCorridorLo) {
      const vt = nqSuite.vectorTrend.series;
      mainSeries.nqVtAvwap.setData(vt.map((p) => ({ time: p.time as Time, value: p.pullbackMid })));
      mainSeries.nqVtCorridorHi.setData(vt.map((p) => ({ time: p.time as Time, value: p.pullbackTop })));
      mainSeries.nqVtCorridorLo.setData(vt.map((p) => ({ time: p.time as Time, value: p.pullbackBottom })));
    }

    if (overlays.nqStructureAtlas && mainSeries.nqStAvwap) {
      mainSeries.nqStAvwap.setData(
        nqSuite.structureAtlas.series.map((p) =>
          p.avwap !== null && Number.isFinite(p.avwap)
            ? { time: p.time as Time, value: p.avwap }
            : { time: p.time as Time }
        )
      );
    }

    if (
      overlays.nqCompressionCorridor &&
      mainSeries.nqCcDcHigh &&
      mainSeries.nqCcDcLow &&
      mainSeries.nqCcDcMid
    ) {
      const cc = nqSuite.compressionCorridor.series;
      mainSeries.nqCcDcHigh.setData(cc.map((p) => ({ time: p.time as Time, value: p.donchianHigh })));
      mainSeries.nqCcDcMid.setData(cc.map((p) => ({ time: p.time as Time, value: p.donchianMid })));
      mainSeries.nqCcDcLow.setData(cc.map((p) => ({ time: p.time as Time, value: p.donchianLow })));
    }

    // Replace dynamic price lines cleanly
    for (const pl of priceLinesRef.current) {
      try {
        mainSeries.candle.removePriceLine(pl);
      } catch {
        // Ignore already-removed lines
      }
    }
    priceLinesRef.current = [];

    const addPriceLine = (opts: Parameters<ISeriesApi<'Candlestick'>['createPriceLine']>[0]) => {
      if (!Number.isFinite(opts.price)) return;
      priceLinesRef.current.push(mainSeries.candle.createPriceLine(opts));
    };

    const lastPrice = safeCandles[safeCandles.length - 1]?.close ?? 0;

    if (overlays.volumeProfile && assessment) {
      addPriceLine({
        price: assessment.keyMetrics.poc,
        color: 'rgba(245, 158, 11, 0.58)',
        lineWidth: 1,
        lineStyle: 2,
        title: 'POC',
        axisLabelVisible: true,
      });
      addPriceLine({
        price: assessment.keyMetrics.vah,
        color: 'rgba(245, 158, 11, 0.24)',
        lineWidth: 1,
        lineStyle: 3,
        title: 'VAH',
        axisLabelVisible: false,
      });
      addPriceLine({
        price: assessment.keyMetrics.val,
        color: 'rgba(245, 158, 11, 0.24)',
        lineWidth: 1,
        lineStyle: 3,
        title: 'VAL',
        axisLabelVisible: false,
      });
    }

    if (overlays.supportResistance && assessment) {
      [...assessment.keyMetrics.supports]
        .sort((a, b) => Math.abs(a - lastPrice) - Math.abs(b - lastPrice))
        .slice(0, 1)
        .forEach((p, idx) =>
          addPriceLine({
            price: p,
            color: 'rgba(16, 185, 129, 0.45)',
            lineWidth: 1,
            lineStyle: 3,
            lineVisible: false,
            title: `D${idx + 1}`,
            axisLabelVisible: true,
          })
        );
      [...assessment.keyMetrics.resistances]
        .sort((a, b) => Math.abs(a - lastPrice) - Math.abs(b - lastPrice))
        .slice(0, 1)
        .forEach((p, idx) =>
          addPriceLine({
            price: p,
            color: 'rgba(244, 63, 94, 0.45)',
            lineWidth: 1,
            lineStyle: 3,
            lineVisible: false,
            title: `R${idx + 1}`,
            axisLabelVisible: true,
          })
        );
    }

    if (overlays.tradePlan && assessment && assessment.tradePlan.direction !== 'BEKLE') {
      const tp = assessment.tradePlan;
      addPriceLine({
        price: tp.stopLoss,
        color: 'rgba(239, 68, 68, 0.85)',
        lineWidth: 1,
        lineStyle: 2,
        title: 'SL',
        axisLabelVisible: true,
      });
      addPriceLine({
        price: tp.tp1,
        color: 'rgba(16, 185, 129, 0.85)',
        lineWidth: 1,
        lineStyle: 2,
        title: 'TP1',
        axisLabelVisible: true,
      });
      addPriceLine({
        price: tp.tp2,
        color: 'rgba(5, 150, 105, 0.40)',
        lineWidth: 1,
        lineStyle: 3,
        title: 'TP2',
        axisLabelVisible: false,
      });
    }

    if (overlays.obFvg && assessment?.smcZones?.length) {
      const nearestZones = [...assessment.smcZones]
        .map((z) => {
          const isBull = z.type === 'BULL_OB' || z.type === 'BULL_FVG';
          const isBreaker = z.type === 'BREAKER';
          const linePrice = isBreaker ? (z.top + z.bottom) / 2 : isBull ? z.top : z.bottom;
          return { z, isBull, isBreaker, linePrice };
        })
        .sort((a, b) => Math.abs(a.linePrice - lastPrice) - Math.abs(b.linePrice - lastPrice))
        .slice(0, 3);

      nearestZones.forEach(({ z, isBull, isBreaker, linePrice }) => {
        const title =
          z.type === 'BULL_OB'
            ? 'OB+'
            : z.type === 'BEAR_OB'
            ? 'OB-'
            : z.type === 'BULL_FVG'
            ? 'FVG+'
            : z.type === 'BEAR_FVG'
            ? 'FVG-'
            : 'BRK';
        addPriceLine({
          price: linePrice,
          color: isBreaker
            ? 'rgba(245, 158, 11, 0.34)'
            : isBull
            ? 'rgba(16, 185, 129, 0.30)'
            : 'rgba(244, 63, 94, 0.30)',
          lineWidth: 1,
          lineStyle: 3,
          title,
          axisLabelVisible: false,
        });
      });
    }

    if (overlays.nqStructureAtlas) {
      const atlas = nqSuite.structureAtlas;
      if (atlas.currentPoc !== null) {
        addPriceLine({
          price: atlas.currentPoc,
          color: 'rgba(56, 189, 248, 0.65)',
          lineWidth: 1,
          lineStyle: 2,
          title: 'NQ POC',
          axisLabelVisible: true,
        });
      }
      if (atlas.currentVah !== null) {
        addPriceLine({
          price: atlas.currentVah,
          color: 'rgba(56, 189, 248, 0.25)',
          lineWidth: 1,
          lineStyle: 3,
          title: 'VAH',
          axisLabelVisible: false,
        });
      }
      if (atlas.currentVal !== null) {
        addPriceLine({
          price: atlas.currentVal,
          color: 'rgba(56, 189, 248, 0.25)',
          lineWidth: 1,
          lineStyle: 3,
          title: 'VAL',
          axisLabelVisible: false,
        });
      }
      if (atlas.nearestSupport !== null) {
        addPriceLine({
          price: atlas.nearestSupport,
          color: 'rgba(16, 185, 129, 0.55)',
          lineWidth: 1,
          lineStyle: 2,
          title: 'NQ S',
          axisLabelVisible: true,
        });
      }
      if (atlas.nearestResistance !== null) {
        addPriceLine({
          price: atlas.nearestResistance,
          color: 'rgba(244, 63, 94, 0.55)',
          lineWidth: 1,
          lineStyle: 2,
          title: 'NQ R',
          axisLabelVisible: true,
        });
      }
    }

    // Non-overlapping Smart Composite Signal Markers (Confluence + Ichimoku Kumo Erken + Composite NQ states)
    const combinedMarkers: (SeriesMarker<Time> & { barIdx: number; priority: number })[] = [];

    if (overlays.markers && assessment) {
      const sortedMarkers = [...assessment.markers].sort((a, b) => a.time - b.time);
      for (const m of sortedMarkers) {
        combinedMarkers.push({
          barIdx: m.barIndex,
          priority: m.isCandidate ? 70 : 100,
          time: m.time as Time,
          position: m.position,
          color: m.isCandidate
            ? 'rgba(148,163,184,0.6)'
            : m.direction === 'AL'
            ? m.confidence >= 78
              ? '#10b981'
              : '#22c55e'
            : m.confidence >= 78
            ? '#ef4444'
            : '#f59e0b',
          shape: m.direction === 'AL' ? 'arrowUp' : 'arrowDown',
          text: m.isCandidate ? `${m.direction} %${m.confidence}` : m.label,
        });
      }

      // Composite intelligent market-state labels without requiring cluttering line overlays
      nqSuite.reversalMatrix.series.forEach((pt, i) => {
        if (!safeCandles[i]?.isClosed) return;
        if (pt.signal === 'GÜÇLÜ DİP' || pt.signal === 'GÜÇLÜ TEPE') {
          const isDip = pt.signal === 'GÜÇLÜ DİP';
          combinedMarkers.push({
            barIdx: i,
            priority: 76,
            time: pt.time as Time,
            position: isDip ? 'belowBar' : 'aboveBar',
            color: isDip ? '#10b981' : '#f43f5e',
            shape: 'circle',
            text: isDip ? 'DİP' : 'TEPE',
          });
        }
      });

      nqSuite.compressionCorridor.series.forEach((pt, i) => {
        if (!safeCandles[i]?.isClosed) return;
        if (pt.state === 'FAILED_BREAKOUT_UP' || pt.state === 'FAILED_BREAKOUT_DOWN') {
          const bullTrapRecover = pt.state === 'FAILED_BREAKOUT_DOWN';
          combinedMarkers.push({
            barIdx: i,
            priority: 68,
            time: pt.time as Time,
            position: bullTrapRecover ? 'belowBar' : 'aboveBar',
            color: '#f59e0b',
            shape: 'circle',
            text: 'TUZAK',
          });
        }
      });

      nqSuite.flowPulse.series.forEach((pt, i) => {
        if (!safeCandles[i]?.isClosed) return;
        if (pt.absorptionTag === 'BULL_ABSORB' || pt.absorptionTag === 'BEAR_ABSORB') {
          const isBull = pt.absorptionTag === 'BULL_ABSORB';
          combinedMarkers.push({
            barIdx: i,
            priority: 62,
            time: pt.time as Time,
            position: isBull ? 'belowBar' : 'aboveBar',
            color: isBull ? '#38bdf8' : '#fb923c',
            shape: isBull ? 'arrowUp' : 'arrowDown',
            text: isBull ? 'AKILLI PARA+' : 'DAĞITIM',
          });
        }
      });

      const icSeries = nqSuite.impulseCompression.series;
      for (let i = 1; i < icSeries.length; i++) {
        if (!safeCandles[i]?.isClosed) continue;
        if (icSeries[i - 1].phase === 'SIKIŞMA' && icSeries[i].phase === 'İMPULS GENİŞLEMESİ') {
          const isUp = icSeries[i].impulse >= 0;
          combinedMarkers.push({
            barIdx: i,
            priority: 60,
            time: icSeries[i].time as Time,
            position: isUp ? 'belowBar' : 'aboveBar',
            color: isUp ? '#2dd4bf' : '#fb7185',
            shape: isUp ? 'arrowUp' : 'arrowDown',
            text: isUp ? 'BİRİKİM↑' : 'BİRİKİM↓',
          });
        }
      }
    }

    if ((overlays.ichimoku || overlays.markers) && assessment?.ichimokuEarly?.turns) {
      for (const turn of assessment.ichimokuEarly.turns) {
        if (!safeCandles[turn.barIndex]?.isClosed) continue;
        const isBuy = turn.direction === 'AL';
        combinedMarkers.push({
          barIdx: turn.barIndex,
          priority: 85,
          time: turn.time as Time,
          position: isBuy ? 'belowBar' : 'aboveBar',
          color: isBuy ? '#22d3ee' : '#fb7185',
          shape: isBuy ? 'arrowUp' : 'arrowDown',
          text: isBuy ? 'KUMO ERKEN↑' : 'KUMO ERKEN↓',
        });
      }
    }

    if (overlays.utBot) {
      for (let i = 1; i < safeCandles.length; i++) {
        const sig = computedOverlays.ut.signal[i];
        if (!safeCandles[i].isClosed || sig === 0) continue;
        const isBuy = sig === 1;
        combinedMarkers.push({
          barIdx: i,
          priority: 58,
          time: safeCandles[i].time as Time,
          position: isBuy ? 'belowBar' : 'aboveBar',
          color: isBuy ? '#16a34a' : '#dc2626',
          shape: isBuy ? 'arrowUp' : 'arrowDown',
          text: isBuy ? 'UT AL' : 'UT SAT',
        });
      }
    }

    if (overlays.nqKernelFusion) {
      nqSuite.kernelFusion.series.forEach((pt, i) => {
        if (!safeCandles[i]?.isClosed || !pt.reentry) return;
        const bull = pt.reentry === 'BULL';
        combinedMarkers.push({
          barIdx: i,
          priority: 56,
          time: pt.time as Time,
          position: bull ? 'belowBar' : 'aboveBar',
          color: bull ? '#14b8a6' : '#f43f5e',
          shape: 'circle',
          text: bull ? 'KF DİP' : 'KF TEPE',
        });
      });
    }

    if (overlays.nqUtFusionX) {
      nqSuite.utFusionX.series.forEach((pt, i) => {
        if (!safeCandles[i]?.isClosed || !pt.confirmedSignal) return;
        const bull = pt.confirmedSignal === 'AL';
        combinedMarkers.push({
          barIdx: i,
          priority: 57,
          time: pt.time as Time,
          position: bull ? 'belowBar' : 'aboveBar',
          color: bull ? '#10b981' : '#f43f5e',
          shape: bull ? 'arrowUp' : 'arrowDown',
          text: bull ? 'UTX AL' : 'UTX SAT',
        });
      });
    }

    if (overlays.nqStructureAtlas) {
      nqSuite.structureAtlas.events.slice(-18).forEach((ev) => {
        if (!safeCandles[ev.barIndex]?.isClosed) return;
        const bull = ev.type === 'SWEEP_LOW' || ev.type === 'BOS_UP' || ev.type === 'CHOCH_UP';
        combinedMarkers.push({
          barIdx: ev.barIndex,
          priority: 55,
          time: ev.time as Time,
          position: bull ? 'belowBar' : 'aboveBar',
          color: ev.type.startsWith('CHOCH') ? '#f59e0b' : bull ? '#10b981' : '#f43f5e',
          shape: bull ? 'arrowUp' : 'arrowDown',
          text: ev.label,
        });
      });
    }

    if (overlays.nqCompressionCorridor) {
      nqSuite.compressionCorridor.series.forEach((pt, i) => {
        if (!safeCandles[i]?.isClosed) return;
        if (pt.state === 'BREAKOUT_UP' || pt.state === 'BREAKOUT_DOWN') {
          const bull = pt.state === 'BREAKOUT_UP';
          combinedMarkers.push({
            barIdx: i,
            priority: 59,
            time: pt.time as Time,
            position: bull ? 'belowBar' : 'aboveBar',
            color: bull ? '#10b981' : '#f43f5e',
            shape: bull ? 'arrowUp' : 'arrowDown',
            text: bull ? 'KIRILIM↑' : 'KIRILIM↓',
          });
        }
      });
    }

    if (combinedMarkers.length > 0) {
      // Priority-aware spatial spacing filter (>=5 bars same side, >=2 bars any side)
      const byPriority = [...combinedMarkers].sort((a, b) =>
        b.priority !== a.priority ? b.priority - a.priority : b.barIdx - a.barIdx
      );
      const accepted: (SeriesMarker<Time> & { barIdx: number })[] = [];
      for (const cand of byPriority) {
        const conflicts = accepted.some(
          (acc) =>
            Math.abs(cand.barIdx - acc.barIdx) < 2 ||
            (acc.position === cand.position && Math.abs(cand.barIdx - acc.barIdx) < 5)
        );
        if (!conflicts) {
          accepted.push(cand);
        }
      }
      accepted.sort((a, b) => Number(a.time) - Number(b.time));
      mainSeries.candle.setMarkers(
        accepted.map(({ time, position, color, shape, text }) => ({
          time,
          position,
          color,
          shape,
          text,
        }))
      );
    } else {
      mainSeries.candle.setMarkers([]);
    }

    const updateSubSeries = (set: SubSeriesSet) => {
      const { panelType, primary, aux1, aux2, aux3, aux4, hist } = set;

      if (panelType === 'STC') {
        const sSeries = computedOverlays.stcSummary.series;
        if (sSeries.length > 0) {
          hist?.setData(
            sSeries.map((p, i) => {
              const prev = i > 0 ? sSeries[i - 1].slopeHist : p.slopeHist;
              const color =
                p.slopeHist >= 0
                  ? p.slopeHist >= prev
                    ? 'rgba(16,185,129,0.72)'
                    : 'rgba(16,185,129,0.34)'
                  : p.slopeHist <= prev
                  ? 'rgba(244,63,94,0.72)'
                  : 'rgba(244,63,94,0.34)';
              return { time: p.time as Time, value: p.slopeHist, color };
            })
          );
          (primary as ISeriesApi<'Line'>).setData(
            sSeries.map((p) => ({ time: p.time as Time, value: p.stc }))
          );
          const sMarkers: SeriesMarker<Time>[] = sSeries
            .filter((p) => p.signal !== null)
            .map((p) => {
              const bull = p.signal === 'STC AL';
              return {
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: bull ? '#10b981' : '#f43f5e',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: `${p.signal} %${p.strength}`,
              };
            });
          primary.setMarkers(sMarkers);
        }
        return;
      }

      if (panelType === 'QQE_MOD') {
        const qSeries = computedOverlays.qqeMod.series;
        if (qSeries.length > 0) {
          hist?.setData(
            qSeries.map((p, i) => {
              const prev = i > 0 ? qSeries[i - 1].hist : p.hist;
              const color =
                p.zone === 'BULL_BREAKOUT'
                  ? p.hist >= prev
                    ? '#10b981'
                    : 'rgba(16,185,129,0.52)'
                  : p.zone === 'BEAR_BREAKOUT'
                  ? p.hist <= prev
                    ? '#f43f5e'
                    : 'rgba(244,63,94,0.52)'
                  : 'rgba(148,163,184,0.38)';
              return { time: p.time as Time, value: p.hist, color };
            })
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            qSeries.map((p) => ({ time: p.time as Time, value: p.bbUpper }))
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            qSeries.map((p) => ({ time: p.time as Time, value: p.bbLower }))
          );
          (primary as ISeriesApi<'Line'>).setData(
            qSeries.map((p) => ({ time: p.time as Time, value: p.qqeLine }))
          );
          const qMarkers: SeriesMarker<Time>[] = qSeries
            .filter((p) => p.signal !== null)
            .map((p) => {
              const bull = p.signal === 'QQE AL';
              return {
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: bull ? '#10b981' : '#f43f5e',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: `${p.signal} %${p.strength}`,
              };
            });
          primary.setMarkers(qMarkers);
        }
        return;
      }

      if (panelType === 'COMPOSITE_REVERSAL') {
        const compSeries = computedOverlays.compositeReversal.series;
        if (compSeries.length > 0) {
          hist?.setData(
            compSeries.map((p, i) => {
              const prev = i > 0 ? compSeries[i - 1].momentumHist : p.momentumHist;
              const color =
                p.momentumHist >= 0
                  ? p.momentumHist >= prev
                    ? 'rgba(16,185,129,0.82)'
                    : 'rgba(16,185,129,0.36)'
                  : p.momentumHist <= prev
                  ? 'rgba(244,63,94,0.82)'
                  : 'rgba(244,63,94,0.36)';
              return { time: p.time as Time, value: p.momentumHist, color };
            })
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            compSeries.map((p) => ({ time: p.time as Time, value: p.signalLine }))
          );
          (primary as ISeriesApi<'Line'>).setData(
            compSeries.map((p) => ({ time: p.time as Time, value: p.composite }))
          );
          const compMarkers: SeriesMarker<Time>[] = compSeries
            .filter((p) => p.signal !== null)
            .map((p) => {
              const bull = p.signal === 'DİP AL';
              return {
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: bull ? '#10b981' : '#f43f5e',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: `${p.signal} %${p.strength}`,
              };
            });
          primary.setMarkers(compMarkers);
        }
        return;
      }

      if (panelType === 'TDI_PRO') {
        const tdiSeries =
          assessment?.tdiPro?.series && assessment.tdiPro.series.length === safeCandles.length
            ? assessment.tdiPro.series
            : computeTdiPro(safeCandles, computedOverlays.arr).series;

        if (tdiSeries.length > 0) {
          (aux1 as ISeriesApi<'Line'>)?.setData(
            tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.vbHigh) ? p.vbHigh : 65 }))
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.vbLow) ? p.vbLow : 35 }))
          );
          aux3?.setData(
            tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.mbl) ? p.mbl : 50 }))
          );
          aux4?.setData(
            tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.tsl) ? p.tsl : 50 }))
          );
          (primary as ISeriesApi<'Line'>).setData(
            tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.rsiPl) ? p.rsiPl : 50 }))
          );

          const tdiMarkers: SeriesMarker<Time>[] = [];
          for (const p of tdiSeries) {
            if (p.divergence) {
              const bull = p.divergence === 'BULL' || p.divergence === 'H-BULL';
              tdiMarkers.push({
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: bull ? '#10b981' : '#f43f5e',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: p.divergence === 'H-BULL' ? 'BULL' : p.divergence === 'H-BEAR' ? 'BEAR' : p.divergence,
              });
            } else if (p.signal) {
              tdiMarkers.push({
                time: p.time as Time,
                position: p.signal === 'DİP' ? 'belowBar' : 'aboveBar',
                color: p.signal === 'DİP' ? '#0ea5e9' : '#f59e0b',
                shape: 'circle',
                text: p.signal,
              });
            }
          }
          primary.setMarkers(tdiMarkers);
        }
        return;
      }

      if (panelType === 'SMART_FLOW') {
        const sfSeries = computedOverlays.smartFlow.series;
        if (sfSeries.length > 0) {
          hist?.setData(
            sfSeries.map((p) => ({
              time: p.time as Time,
              value: p.cvdPulse,
              color: p.cvdPulse >= 0 ? 'rgba(16,185,129,0.45)' : 'rgba(244,63,94,0.45)',
            }))
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sfSeries.map((p) => ({ time: p.time as Time, value: p.cmfLine }))
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            sfSeries.map((p) => ({ time: p.time as Time, value: p.mfiLine }))
          );
          (primary as ISeriesApi<'Line'>).setData(
            sfSeries.map((p) => ({ time: p.time as Time, value: p.flowLine }))
          );
          const sfMarkers: SeriesMarker<Time>[] = sfSeries
            .filter((p) => p.signal !== null)
            .map((p) => ({
              time: p.time as Time,
              position: p.signal === 'BİRİKİM' ? 'belowBar' : 'aboveBar',
              color: p.signal === 'BİRİKİM' ? '#10b981' : '#f43f5e',
              shape: p.signal === 'BİRİKİM' ? 'arrowUp' : 'arrowDown',
              text: `${p.signal} %${p.strength}`,
            }));
          primary.setMarkers(sfMarkers);
        }
        return;
      }

      if (panelType === 'QUANTUM_TREND') {
        const qtSeries = computedOverlays.quantumTrend.series;
        if (qtSeries.length > 0) {
          (aux1 as ISeriesApi<'Histogram'>)?.setData(
            qtSeries.map((p) => ({
              time: p.time as Time,
              value: p.sqzHist,
              color: p.squeezeOn
                ? 'rgba(245, 158, 11, 0.52)'
                : p.sqzHist >= 0
                ? 'rgba(16, 185, 129, 0.42)'
                : 'rgba(244, 63, 94, 0.42)',
            }))
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            qtSeries.map((p) => ({ time: p.time as Time, value: p.wt2 }))
          );
          aux3?.setData(qtSeries.map((p) => ({ time: p.time as Time, value: p.fisherScaled })));
          (primary as ISeriesApi<'Line'>).setData(
            qtSeries.map((p) => ({ time: p.time as Time, value: p.wt1 }))
          );
          const qtMarkers: SeriesMarker<Time>[] = qtSeries
            .filter((p) => p.signal !== null)
            .map((p) => {
              const bull = p.signal === 'PATLAMA ↑' || p.signal === 'VİX DİP';
              return {
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: p.signal === 'PATLAMA ↑' ? '#10b981' : p.signal === 'VİX DİP' ? '#38bdf8' : '#f43f5e',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: p.signal!,
              };
            });
          primary.setMarkers(qtMarkers);
        }
        return;
      }

      if (panelType === 'MARKET_REGIME') {
        const mrSeries = computedOverlays.marketRegimeSub;
        if (mrSeries.length > 0) {
          (aux1 as ISeriesApi<'Line'>)?.setData(mrSeries.map((p) => ({ time: p.time as Time, value: p.diPlus })));
          (aux2 as ISeriesApi<'Line'>)?.setData(mrSeries.map((p) => ({ time: p.time as Time, value: p.diMinus })));
          aux3?.setData(mrSeries.map((p) => ({ time: p.time as Time, value: p.chop })));
          (primary as ISeriesApi<'Line'>).setData(mrSeries.map((p) => ({ time: p.time as Time, value: p.adx })));
        }
        return;
      }

      if (panelType === 'EARLY_PULSE') {
        const epSeries =
          assessment?.earlyPulse?.series && assessment.earlyPulse.series.length === safeCandles.length
            ? assessment.earlyPulse.series
            : computeEarlyPulse(safeCandles, computedOverlays.arr).series;

        if (epSeries.length > 0) {
          hist?.setData(
            epSeries.map((p) => ({
              time: p.time as Time,
              value: Number.isFinite(p.leadImpulse) ? p.leadImpulse : 0,
              color: p.leadImpulse >= 0 ? 'rgba(16,185,129,0.45)' : 'rgba(239,68,68,0.45)',
            }))
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            epSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.signalLine) ? p.signalLine : 0 }))
          );
          (primary as ISeriesApi<'Line'>).setData(
            epSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.composite) ? p.composite : 0 }))
          );
          const epMarkers: SeriesMarker<Time>[] = epSeries
            .filter((p) => p.signal !== null)
            .map((p) => {
              const bull = p.signal === 'DİP' || p.signal === 'ÖN AL';
              return {
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: p.signal === 'DİP' ? '#10b981' : p.signal === 'ÖN AL' ? '#38bdf8' : p.signal === 'TEPE' ? '#ef4444' : '#f59e0b',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: `${p.signal} %${p.strength}`,
              };
            });
          primary.setMarkers(epMarkers);
        }
        return;
      }

      if (panelType === 'NEXUS_POWER') {
        (aux1 as ISeriesApi<'Histogram'>)?.setData(
          safeCandles.map((c, i) => {
            const avgVol = Math.max(computedOverlays.volSma20[i] || c.volume || 1, 1e-9);
            const relDelta = (computedOverlays.cvdDelta[i] / avgVol) * 42;
            const clamped = Number.isFinite(relDelta) ? Math.max(-48, Math.min(48, relDelta)) : 0;
            return {
              time: c.time as Time,
              value: clamped,
              color: clamped >= 0 ? 'rgba(16,185,129,0.45)' : 'rgba(239,68,68,0.45)',
            };
          })
        );
        (aux2 as ISeriesApi<'Line'>)?.setData(
          safeCandles.map((c, i) => ({
            time: c.time as Time,
            value: Number.isFinite(computedOverlays.invFisher[i]) ? computedOverlays.invFisher[i] * 65 : 0,
          }))
        );
        const bubSeries = assessment?.bub3?.series;
        if (bubSeries && bubSeries.length > 0) {
          (primary as ISeriesApi<'Line'>).setData(
            bubSeries.map((p) => ({
              time: p.time as Time,
              value: Number.isFinite(p.bub3) ? p.bub3 : 0,
            }))
          );
          const bubMarkers: SeriesMarker<Time>[] = bubSeries
            .filter((p) => p.signal !== null)
            .map((p) => ({
              time: p.time as Time,
              position: p.signal === 'DİP' ? 'belowBar' : 'aboveBar',
              color: p.signal === 'DİP' ? '#10b981' : '#ef4444',
              shape: p.signal === 'DİP' ? 'arrowUp' : 'arrowDown',
              text: `${p.signal} ${p.strength}`,
            }));
          primary.setMarkers(bubMarkers);
        } else {
          (primary as ISeriesApi<'Line'>).setData(
            safeCandles.map((c, i) => ({
              time: c.time as Time,
              value: Number.isFinite(computedOverlays.invFisher[i]) ? computedOverlays.invFisher[i] * 50 : 0,
            }))
          );
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'BUB3') {
        const bubSeries = assessment?.bub3?.series;
        if (bubSeries && bubSeries.length > 0) {
          (aux1 as ISeriesApi<'Histogram'>)?.setData(
            bubSeries.map((p) => ({
              time: p.time as Time,
              value: Number.isFinite(p.macdHist) ? p.macdHist : 0,
              color: p.macdHist >= 0 ? 'rgba(16,185,129,0.38)' : 'rgba(239,68,68,0.38)',
            }))
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            bubSeries.map((p) => ({
              time: p.time as Time,
              value: Number.isFinite(p.stochK) ? p.stochK : 50,
            }))
          );
          (primary as ISeriesApi<'Line'>).setData(
            bubSeries.map((p) => ({
              time: p.time as Time,
              value: Number.isFinite(p.bub3) ? p.bub3 : 0,
            }))
          );
          const bubMarkers: SeriesMarker<Time>[] = bubSeries
            .filter((p) => p.signal !== null)
            .map((p) => ({
              time: p.time as Time,
              position: p.signal === 'DİP' ? 'belowBar' : 'aboveBar',
              color: p.signal === 'DİP' ? '#10b981' : '#ef4444',
              shape: p.signal === 'DİP' ? 'arrowUp' : 'arrowDown',
              text: `${p.signal} ${p.strength}`,
            }));
          primary.setMarkers(bubMarkers);
        } else {
          (aux1 as ISeriesApi<'Histogram'>)?.setData(
            safeCandles.map((c, i) => {
              const v = Number.isFinite(computedOverlays.macd.hist[i]) ? computedOverlays.macd.hist[i] : 0;
              return {
                time: c.time as Time,
                value: v,
                color: v >= 0 ? 'rgba(16,185,129,0.38)' : 'rgba(239,68,68,0.38)',
              };
            })
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.stoch.k));
          (primary as ISeriesApi<'Line'>).setData(
            safeCandles.map((c, i) => ({
              time: c.time as Time,
              value: Number.isFinite(computedOverlays.invFisher[i]) ? computedOverlays.invFisher[i] * 50 : 0,
            }))
          );
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'RSI') {
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.rsi));
        (aux1 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.rsiSignal));
        return;
      }

      if (panelType === 'STOCHRSI') {
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.stoch.k));
        (aux1 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.stoch.d));
        return;
      }

      if (panelType === 'MACD') {
        (aux1 as ISeriesApi<'Histogram'>)?.setData(
          safeCandles.map((c, i) => {
            const cur = Number.isFinite(computedOverlays.macd.hist[i]) ? computedOverlays.macd.hist[i] : 0;
            const prev = i > 0 && Number.isFinite(computedOverlays.macd.hist[i - 1]) ? computedOverlays.macd.hist[i - 1] : 0;
            const color =
              cur >= 0
                ? cur >= prev
                  ? 'rgba(16,185,129,0.8)'
                  : 'rgba(16,185,129,0.35)'
                : cur <= prev
                ? 'rgba(239,68,68,0.8)'
                : 'rgba(239,68,68,0.35)';
            return { time: c.time as Time, value: cur, color };
          })
        );
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.macd.macd));
        (aux2 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.macd.signal));
        return;
      }

      if (panelType === 'OBV_CVD') {
        (aux1 as ISeriesApi<'Histogram'>)?.setData(
          safeCandles.map((c, i) => {
            const val = Number.isFinite(computedOverlays.cvdDelta[i]) ? computedOverlays.cvdDelta[i] : 0;
            return {
              time: c.time as Time,
              value: val,
              color: val >= 0 ? 'rgba(16,185,129,0.45)' : 'rgba(239,68,68,0.45)',
            };
          })
        );
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.cvd));
        (aux2 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.cvdEma));
        return;
      }

      if (panelType === 'WAVETREND') {
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.wt.wt1));
        (aux1 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.wt.wt2));
        return;
      }

      if (panelType === 'SQUEEZE') {
        const hist = primary as ISeriesApi<'Histogram'>;
        hist.setData(
          safeCandles.map((c, i) => {
            const cur = Number.isFinite(computedOverlays.sqz.momentum[i]) ? computedOverlays.sqz.momentum[i] : 0;
            const prev =
              i > 0 && Number.isFinite(computedOverlays.sqz.momentum[i - 1])
                ? computedOverlays.sqz.momentum[i - 1]
                : 0;
            const color =
              cur >= 0
                ? cur >= prev
                  ? '#10b981'
                  : 'rgba(16,185,129,0.45)'
                : cur <= prev
                ? '#ef4444'
                : 'rgba(239,68,68,0.45)';
            return { time: c.time as Time, value: cur, color };
          })
        );
        const sqzMarkers: SeriesMarker<Time>[] = [];
        for (let i = 1; i < safeCandles.length; i++) {
          if (computedOverlays.sqz.squeezeOn[i - 1] === 1 && computedOverlays.sqz.squeezeOn[i] === 0) {
            const bull = computedOverlays.sqz.momentum[i] >= 0;
            sqzMarkers.push({
              time: safeCandles[i].time as Time,
              position: bull ? 'belowBar' : 'aboveBar',
              color: '#f59e0b',
              shape: bull ? 'arrowUp' : 'arrowDown',
              text: 'PATLAMA',
            });
          }
        }
        hist.setMarkers(sqzMarkers);
        return;
      }

      if (panelType === 'NQ_REVERSAL_MATRIX') {
        const rm = computedOverlays.nqSuite.reversalMatrix.series;
        if (rm.length > 0) {
          hist?.setData(
            rm.map((p) => ({
              time: p.time as Time,
              value: p.netBias,
              color: p.netBias >= 0 ? 'rgba(16,185,129,0.52)' : 'rgba(244,63,94,0.52)',
            }))
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(rm.map((p) => ({ time: p.time as Time, value: p.topScore })));
          (primary as ISeriesApi<'Line'>).setData(rm.map((p) => ({ time: p.time as Time, value: p.bottomScore })));
          const rmMarkers: SeriesMarker<Time>[] = rm
            .filter((p) => p.signal !== null)
            .map((p) => {
              const bull = p.signal === 'DİP ADAYI' || p.signal === 'GÜÇLÜ DİP';
              return {
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: bull ? '#10b981' : '#f43f5e',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: p.signal!,
              };
            });
          primary.setMarkers(rmMarkers);
        }
        return;
      }

      if (panelType === 'NQ_FLOW_PULSE') {
        const fp = computedOverlays.nqSuite.flowPulse.series;
        if (fp.length > 0) {
          hist?.setData(
            fp.map((p) => ({
              time: p.time as Time,
              value: p.deltaBase,
              color: p.deltaBase >= 0 ? 'rgba(16,185,129,0.48)' : 'rgba(244,63,94,0.48)',
            }))
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            fp.map((p) => ({ time: p.time as Time, value: p.imbalance * 100 }))
          );
          (primary as ISeriesApi<'Line'>).setData(
            fp.map((p) => ({ time: p.time as Time, value: p.rollingCvd }))
          );
          const fpMarkers: SeriesMarker<Time>[] = fp
            .filter((p) => p.absorptionTag !== null)
            .map((p) => ({
              time: p.time as Time,
              position: p.absorptionTag === 'BULL_ABSORB' ? 'belowBar' : 'aboveBar',
              color: p.absorptionTag === 'BULL_ABSORB' ? '#10b981' : '#f43f5e',
              shape: 'circle',
              text: p.absorptionTag === 'BULL_ABSORB' ? 'EMİLİM+' : 'EMİLİM-',
            }));
          primary.setMarkers(fpMarkers);
        }
        return;
      }

      if (panelType === 'NQ_MOMENTUM_VECTOR') {
        const mv = computedOverlays.nqSuite.momentumVector.series;
        if (mv.length > 0) {
          hist?.setData(
            mv.map((p) => ({
              time: p.time as Time,
              value: p.velocity * 100,
              color: p.velocity >= 0 ? 'rgba(16,185,129,0.52)' : 'rgba(244,63,94,0.52)',
            }))
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(mv.map((p) => ({ time: p.time as Time, value: p.upperBand * 100 })));
          (aux2 as ISeriesApi<'Line'>)?.setData(mv.map((p) => ({ time: p.time as Time, value: p.lowerBand * 100 })));
          (primary as ISeriesApi<'Line'>).setData(mv.map((p) => ({ time: p.time as Time, value: p.m * 100 })));
          const mvMarkers: SeriesMarker<Time>[] = mv
            .filter((p) => p.signal !== null)
            .map((p) => ({
              time: p.time as Time,
              position: p.signal === 'BULL_TURN' ? 'belowBar' : 'aboveBar',
              color: p.signal === 'BULL_TURN' ? '#10b981' : '#f43f5e',
              shape: p.signal === 'BULL_TURN' ? 'arrowUp' : 'arrowDown',
              text: p.signal === 'BULL_TURN' ? 'DÖNÜŞ↑' : 'DÖNÜŞ↓',
            }));
          primary.setMarkers(mvMarkers);
        }
        return;
      }

      if (panelType === 'NQ_DIVERGENCE_GRAPH') {
        const dg = computedOverlays.nqSuite.divergenceGraph.series;
        if (dg.length > 0) {
          (aux1 as ISeriesApi<'Line'>)?.setData(dg.map((p) => ({ time: p.time as Time, value: p.cvdNorm * 100 })));
          (primary as ISeriesApi<'Line'>).setData(dg.map((p) => ({ time: p.time as Time, value: p.m * 100 })));
          const dgMarkers: SeriesMarker<Time>[] = dg
            .filter((p) => p.eventKind !== null)
            .map((p) => {
              const bull = p.eventKind!.includes('BULL');
              return {
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: p.eventKind!.startsWith('HID') ? '#f59e0b' : bull ? '#10b981' : '#f43f5e',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: `${p.eventKind} (${p.lagBars ?? 0}b)`,
              };
            });
          primary.setMarkers(dgMarkers);
        }
        return;
      }

      if (panelType === 'NQ_PRESSURE_RADAR') {
        const pr = computedOverlays.nqSuite.pressureRadar.series;
        if (pr.length > 0) {
          hist?.setData(
            pr.map((p) => ({
              time: p.time as Time,
              value: p.oiDeltaLog !== null ? p.oiDeltaLog * 1000 : 0,
              color: (p.oiDeltaLog ?? 0) >= 0 ? 'rgba(16,185,129,0.5)' : 'rgba(244,63,94,0.5)',
            }))
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            pr.map((p) =>
              p.premiumPct !== null && Number.isFinite(p.premiumPct)
                ? { time: p.time as Time, value: p.premiumPct * 100 }
                : { time: p.time as Time }
            )
          );
          (primary as ISeriesApi<'Line'>).setData(
            pr.map((p) =>
              p.fundingBps !== null && Number.isFinite(p.fundingBps)
                ? { time: p.time as Time, value: p.fundingBps }
                : { time: p.time as Time }
            )
          );
        }
        return;
      }

      if (panelType === 'NQ_IMPULSE_COMPRESSION') {
        const ic = computedOverlays.nqSuite.impulseCompression.series;
        if (ic.length > 0) {
          hist?.setData(
            ic.map((p) => ({
              time: p.time as Time,
              value: p.impulse * 25,
              color:
                p.phase === 'SIKIŞMA'
                  ? 'rgba(245,158,11,0.55)'
                  : p.impulse >= 0
                  ? 'rgba(16,185,129,0.55)'
                  : 'rgba(244,63,94,0.55)',
            }))
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            ic.map((p) => ({ time: p.time as Time, value: p.volAccel * 100 }))
          );
          (primary as ISeriesApi<'Line'>).setData(
            ic.map((p) => ({ time: p.time as Time, value: p.composite * 100 }))
          );
        }
        return;
      }

      if (panelType === 'NQ_PROBABILITY_COMPASS') {
        const pc = computedOverlays.nqSuite.probabilityCompass.series;
        if (pc.length > 0) {
          (aux1 as ISeriesApi<'Line'>)?.setData(
            pc.map((p) =>
              p.pTpFirst !== null && Number.isFinite(p.pTpFirst)
                ? { time: p.time as Time, value: p.pTpFirst * 100 }
                : { time: p.time as Time }
            )
          );
          (primary as ISeriesApi<'Line'>).setData(
            pc.map((p) =>
              p.pNetWin !== null && Number.isFinite(p.pNetWin)
                ? { time: p.time as Time, value: p.pNetWin * 100 }
                : { time: p.time as Time }
            )
          );
        }
        return;
      }

      (primary as ISeriesApi<'Histogram'>).setData(
        safeCandles.map((c, i) => {
          const isSpike = computedOverlays.rvol[i] >= 1.8;
          return {
            time: c.time as Time,
            value: c.volume,
            color: isSpike
              ? c.close >= c.open
                ? '#22c55e'
                : '#f43f5e'
              : c.close >= c.open
              ? 'rgba(16,185,129,0.5)'
              : 'rgba(239,68,68,0.5)',
          };
        })
      );
      (aux1 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.volSma20));
    };

    updateSubSeries(sub1Set);
    if (sub2Chart && sub2Set) {
      updateSubSeries(sub2Set);
    }

    // Apply initial ~120-bar viewport on symbol/timeframe change or initial mount without hijacking active scroll on live WS ticks
    const nextViewportKey = `${symbol}:${timeframe}`;
    if (viewportKeyRef.current !== nextViewportKey || !initialRangeAppliedRef.current) {
      viewportKeyRef.current = nextViewportKey;
      initialRangeAppliedRef.current = true;
      const totalBars = safeCandles.length;
      if (totalBars > 120) {
        const range = { from: totalBars - 120, to: totalBars + 4 } as unknown as LogicalRange;
        mainChart.timeScale().setVisibleLogicalRange(range);
        sub1Chart.timeScale().setVisibleLogicalRange(range);
        sub2Chart?.timeScale().setVisibleLogicalRange(range);
      } else {
        mainChart.timeScale().fitContent();
        sub1Chart.timeScale().fitContent();
        sub2Chart?.timeScale().fitContent();
      }
    }
  }, [symbol, timeframe, safeCandles, computedOverlays, overlays, assessment, subPanel1, subPanel2, theme]);

  // Sync Native LightweightCharts Primitive (Zero-Drift AutoFib Retracement + Extension, Trendlines, S/R, Formations)
  useEffect(() => {
    geoPrimitiveRef.current?.setData({
      geo: autoGeometry,
      overlays,
      candles: safeCandles,
      isDark,
      focusedEvidenceId,
      selectedFormationId,
    });
  }, [autoGeometry, overlays, safeCandles, isDark, focusedEvidenceId, selectedFormationId]);

  const lastCandle = candles[candles.length - 1];
  const livePrice = ticker?.lastPrice || lastCandle?.close || 0;
  const pct24h = ticker?.priceChangePercent ?? null;
  const inWatchlist = watchlist.includes(symbol);

  return (
    <section
      ref={workspaceRef}
      className={
        isFullscreenLayout
          ? 'fixed inset-0 z-50 bg-slate-50 dark:bg-[#090d16] overflow-y-auto overscroll-contain px-2 sm:px-3 py-1.5 sm:py-2 space-y-2 pt-safe pb-safe px-safe'
          : 'space-y-2.5'
      }
    >
      {/* Top Bar: Fullscreen Compact Strip OR Standard Mobile-First Header */}
      {isFullscreenLayout ? (
        <div className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0f1626]/95 backdrop-blur-md px-2.5 py-1.5 shadow-sm">
          {/* Left: Coin + Live Price + Search Toggle */}
          <div className="flex items-center gap-2 min-w-0">
            <div ref={fsSearchBoxRef} className="relative">
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2 py-1 text-xs font-mono font-bold text-slate-900 dark:text-white cursor-pointer"
              >
                <CoinLogo symbol={symbol} size={18} />
                <span>{symbol}</span>
                <Search className="w-3 h-3 text-slate-400" />
              </button>
              {searchOpen && (
                <div className="fixed sm:absolute left-2 sm:left-0 right-2 sm:right-auto top-12 sm:top-9 z-50 sm:w-64 max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] shadow-2xl p-1.5 space-y-1">
                  <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2 h-8">
                    <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={searchText}
                      autoFocus
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Coin ara..."
                      className="w-full bg-transparent text-xs focus:outline-none"
                    />
                  </div>
                  {filteredSymbols.map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => {
                        onSelectSymbol(sym);
                        setSearchText('');
                        setSearchOpen(false);
                      }}
                      className="flex w-full items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-mono hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <span className="flex items-center gap-2">
                        <CoinLogo symbol={sym} size={16} />
                        <span>{sym}</span>
                      </span>
                      {sym === symbol && <span className="text-[10px] text-sky-500">Seçili</span>}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setSearchOpen(false)}
                    className="w-full border-t border-slate-200 dark:border-slate-800 py-1.5 text-[11px] text-slate-400"
                  >
                    Kapat
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-baseline gap-1.5 font-mono tabular-nums whitespace-nowrap">
              <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                ${formatPrice(livePrice)}
              </span>
              <span className={`text-[11px] font-semibold ${(pct24h ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                {pct24h !== null ? formatPct(pct24h) : '—'}
              </span>
            </div>

            {assessment && (
              <span
                className={`hidden sm:inline-flex font-mono font-extrabold text-[11px] px-2 py-0.5 rounded ${
                  assessment.simpleVerdict.action === 'AL'
                    ? 'bg-emerald-500 text-white'
                    : assessment.simpleVerdict.action === 'SAT'
                    ? 'bg-rose-500 text-white'
                    : 'bg-slate-600 text-white'
                }`}
              >
                {assessment.simpleVerdict.badgeText}
              </span>
            )}
          </div>

          {/* Center: Scrollable Timeframes */}
          <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar max-w-full">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onSelectTimeframe(tf)}
                className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  timeframe === tf
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          {/* Right: Layers, Split, Add Subpanel, Exit Fullscreen */}
          <div className="flex items-center gap-1.5 shrink-0">
            {viewport.height <= 560 && (
              <button
                type="button"
                onClick={() => setLandscapeSplitMode((v) => !v)}
                title={landscapeSplitMode ? 'Tam Fiyat Modu' : 'Tam Ekran Hibrit (Fiyat + İndikatör)'}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                  landscapeSplitMode
                    ? 'border-sky-500 bg-sky-500/15 text-sky-500'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Rows2 className="w-3.5 h-3.5" />
                <span>{landscapeSplitMode ? 'Hibrit' : 'Tam'}</span>
              </button>
            )}

            <div ref={fsOverlayBoxRef} className="relative">
              <button
                type="button"
                onClick={() => setOverlayMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Katman</span>
              </button>
              {overlayMenuOpen && (
                <div className="fixed sm:absolute right-2 sm:right-0 top-12 sm:top-9 z-50 w-64 max-w-[calc(100vw-1rem)] max-h-[65dvh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] p-2 shadow-2xl space-y-1.5">
                  <div className="flex items-center justify-between px-2 pb-1 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500">
                    <span>Grafik Katmanları</span>
                    <button type="button" onClick={() => setOverlayMenuOpen(false)} className="p-0.5 text-slate-400">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1 px-1 pb-1 border-b border-slate-200 dark:border-slate-800">
                    {OVERLAY_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          const next = { ...overlays };
                          (Object.keys(next) as (keyof OverlayConfig)[]).forEach((ok) => {
                            next[ok] = preset.keys.includes(ok);
                          });
                          onUpdateOverlays(next);
                        }}
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="px-2 pt-0.5 text-[10px] font-mono font-bold uppercase tracking-wider text-sky-500">
                    NEXUS 4.0 Katmanları
                  </div>
                  {OVERLAY_OPTIONS.map(({ key: k, label, group }, idx) => (
                    <React.Fragment key={k}>
                      {group === 'LEGACY' && idx > 0 && OVERLAY_OPTIONS[idx - 1].group === 'NQ' && (
                        <div className="px-2 pt-1.5 border-t border-slate-200 dark:border-slate-800 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                          Klasik Katmanlar
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-xs">
                        <label className="flex items-center justify-between flex-1 cursor-pointer">
                          <span className="truncate pr-1">{label}</span>
                          <input
                            type="checkbox"
                            checked={overlays[k]}
                            onChange={() => onUpdateOverlays({ ...overlays, [k]: !overlays[k] })}
                            className="accent-sky-500 shrink-0"
                          />
                        </label>
                        {k === 'markers' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAlgoInfoOpen(true);
                              setOverlayMenuOpen(false);
                            }}
                            className="ml-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-400 font-mono text-[10px] font-bold hover:bg-sky-500/25 cursor-pointer shrink-0"
                            title="Sinyal İşaretleri algoritmasını incele"
                          >
                            <Info className="w-3 h-3" />
                            <span>Algoritma</span>
                          </button>
                        )}
                      </div>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 dark:bg-slate-700 text-white text-[11px] font-semibold cursor-pointer"
              title="Tam Ekrandan Çık"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Küçült</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-2.5 sm:p-3">
          {/* Row 1: Coin Identity (Left) + Live Price (Right) strictly balanced on 1 row */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <CoinLogo symbol={symbol} size={26} />
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-sm font-bold font-mono text-slate-900 dark:text-white truncate">
                    {symbol}
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleWatchlist(symbol)}
                    aria-label="İzleme listesine ekle/çıkar"
                    className="p-0.5 text-slate-400 hover:text-amber-400 cursor-pointer shrink-0"
                  >
                    <Star className={`w-3.5 h-3.5 ${inWatchlist ? 'fill-amber-400 text-amber-400' : ''}`} />
                  </button>
                </div>
                <div className="flex items-center gap-1 text-[10px] sm:text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  <span>{timeframe}</span>
                  <span>·</span>
                  <span className="hidden sm:inline">{dataSource} ·</span>
                  <span className={wsConnected ? 'text-emerald-500 font-semibold' : 'text-amber-500 font-semibold'}>
                    {wsConnected ? 'CANLI' : 'REST'}
                  </span>
                </div>
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="text-sm sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-tight">
                ${formatPrice(livePrice)}
              </div>
              <div
                className={`text-[11px] sm:text-xs font-mono font-semibold tabular-nums leading-tight ${
                  (pct24h ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'
                }`}
              >
                {pct24h !== null ? formatPct(pct24h) : '—'} (24s)
              </div>
            </div>
          </div>

          {/* Row 2: Balanced Search + Katmanlar (Left/Right) + Timeframes (Even 7-col on mobile, inline on sm+) */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2">
            <div className="flex items-center gap-1.5 w-full sm:w-auto">
              {/* Coin Search */}
              <div ref={searchBoxRef} className="relative flex-1 min-w-0 sm:w-52 sm:flex-none">
                <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2.5 h-8 sm:h-9">
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={searchText}
                    onFocus={() => setSearchOpen(true)}
                    onChange={(e) => {
                      setSearchText(e.target.value);
                      setSearchOpen(true);
                    }}
                    placeholder="Coin ara (ör. BTC)..."
                    className="w-full bg-transparent text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                  />
                  {searchText && (
                    <button
                      type="button"
                      onClick={() => setSearchText('')}
                      className="text-slate-400 hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {searchOpen && (
                  <div className="absolute left-0 right-0 top-9 sm:top-10 z-50 max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] shadow-xl">
                    {filteredSymbols.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => {
                          onSelectSymbol(sym);
                          setSearchText('');
                          setSearchOpen(false);
                        }}
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <span className="flex items-center gap-2">
                          <CoinLogo symbol={sym} size={18} />
                          <span className="font-mono">{sym}</span>
                        </span>
                        {sym === symbol && <span className="text-[10px] text-sky-500 font-semibold">Seçili</span>}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setSearchOpen(false)}
                      className="w-full border-t border-slate-200 dark:border-slate-800 py-2 text-[11px] text-slate-400 hover:text-slate-200"
                    >
                      Kapat
                    </button>
                  </div>
                )}
              </div>

              <div ref={overlayBoxRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setOverlayMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 h-8 sm:h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Katmanlar</span>
                </button>
                {overlayMenuOpen && (
                  <div className="absolute right-0 top-10 z-50 w-64 max-w-[calc(100vw-2rem)] max-h-[65dvh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] p-2.5 shadow-xl space-y-1.5">
                    <div className="flex items-center justify-between px-2 pb-1 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500">
                      <span>Grafik Katmanları</span>
                      <button type="button" onClick={() => setOverlayMenuOpen(false)} className="p-0.5 text-slate-400">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1 px-1 pb-1 border-b border-slate-200 dark:border-slate-800">
                      {OVERLAY_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            const next = { ...overlays };
                            (Object.keys(next) as (keyof OverlayConfig)[]).forEach((ok) => {
                              next[ok] = preset.keys.includes(ok);
                            });
                            onUpdateOverlays(next);
                          }}
                          className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 cursor-pointer"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <div className="px-2 pt-0.5 text-[10px] font-mono font-bold uppercase tracking-wider text-sky-500">
                      NEXUS 4.0 Katmanları
                    </div>
                    {OVERLAY_OPTIONS.map(({ key: k, label, group }, idx) => (
                      <React.Fragment key={k}>
                        {group === 'LEGACY' && idx > 0 && OVERLAY_OPTIONS[idx - 1].group === 'NQ' && (
                          <div className="px-2 pt-1.5 border-t border-slate-200 dark:border-slate-800 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                            Klasik Katmanlar
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-xs">
                          <label className="flex items-center justify-between flex-1 cursor-pointer">
                            <span className="truncate pr-1">{label}</span>
                            <input
                              type="checkbox"
                              checked={overlays[k]}
                              onChange={() => onUpdateOverlays({ ...overlays, [k]: !overlays[k] })}
                              className="accent-sky-500 shrink-0"
                            />
                          </label>
                          {k === 'markers' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setAlgoInfoOpen(true);
                                setOverlayMenuOpen(false);
                              }}
                              className="ml-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-400 font-mono text-[10px] font-bold hover:bg-sky-500/25 cursor-pointer shrink-0"
                              title="Sinyal İşaretleri algoritmasını incele"
                            >
                              <Info className="w-3 h-3" />
                              <span>Algoritma</span>
                            </button>
                          )}
                        </div>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Timeframe Selector: even 4x2 grid on mobile, inline flex on sm+ */}
            <div className="grid grid-cols-4 sm:flex sm:items-center gap-1 w-full sm:w-auto">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onSelectTimeframe(tf)}
                  className={`py-1.5 sm:px-2.5 rounded-md text-center text-[11px] sm:text-xs font-mono font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    timeframe === tf
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-100/70 dark:bg-slate-800/60 sm:bg-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Instant Az ve Öz Decision Strip (single balanced non-wrapping row) */}
      {assessment && !isFullscreenLayout && (
        <div
          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs ${
            assessment.simpleVerdict.action === 'AL'
              ? 'border-emerald-500/35 bg-emerald-500/8'
              : assessment.simpleVerdict.action === 'SAT'
              ? 'border-rose-500/35 bg-rose-500/8'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`font-mono font-extrabold text-[11px] px-2 py-0.5 rounded shrink-0 ${
                assessment.simpleVerdict.action === 'AL'
                  ? 'bg-emerald-500 text-white'
                  : assessment.simpleVerdict.action === 'SAT'
                  ? 'bg-rose-500 text-white'
                  : 'bg-slate-600 text-white'
              }`}
            >
              {assessment.simpleVerdict.badgeText}
            </span>
            <span className="font-mono text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
              {assessment.simpleVerdict.pillars.trend}
            </span>
          </div>
          <span className="font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200 shrink-0">
            {assessment.simpleVerdict.confidenceLabel}
          </span>
        </div>
      )}

      {/* 15-System Evidence Strip ("Teyit eden ve çelişen kanıtlar") */}
      {autoGeometry && !isFullscreenLayout && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-2.5 sm:px-3 py-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              <Compass className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Teyit eden ve çelişen kanıtlar</span>
              <span className="text-slate-400 font-normal">·</span>
              <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                15 sistem tarandı
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[10.5px]">
              <span className="text-emerald-500 font-bold">{autoGeometry.confirmCount} teyit</span>
              <span className="text-slate-400">·</span>
              <span className="text-amber-500 font-bold">{autoGeometry.conflictCount} çelişki</span>
              <button
                type="button"
                onClick={() => setShowAllEvidence((v) => !v)}
                className="ml-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-300 hover:border-sky-500 cursor-pointer"
              >
                {showAllEvidence ? 'Özet (6)' : 'Tümü (15)'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(showAllEvidence
              ? autoGeometry.evidence
              : autoGeometry.evidence.filter((e) => e.featured)
            ).map((item: SystemEvidenceItem) => {
              const isSelected = focusedEvidenceId === item.id;
              const toneClass =
                item.status === 'TEYİT'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : item.status === 'ÇELİŞKİ'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setFocusedEvidenceId((prev) => (prev === item.id ? null : item.id));
                    if (item.chartLayer && !overlays[item.chartLayer]) {
                      onUpdateOverlays({ ...overlays, [item.chartLayer]: true });
                    }
                  }}
                  title={item.detail}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-all cursor-pointer ${toneClass} ${
                    isSelected ? 'ring-1 ring-sky-500' : ''
                  }`}
                >
                  {item.status === 'TEYİT' ? (
                    <Check className="w-3 h-3 shrink-0 text-emerald-500" />
                  ) : item.status === 'ÇELİŞKİ' ? (
                    <AlertTriangle className="w-3 h-3 shrink-0 text-amber-500" />
                  ) : (
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {(() => {
            const activeItem = autoGeometry.evidence.find((e) => e.id === focusedEvidenceId);
            const summaryLine = activeItem
              ? `${activeItem.label} (${activeItem.status}): ${activeItem.detail}`
              : `${autoGeometry.geometryPatternLabel}${
                  autoGeometry.fib ? ` · ${autoGeometry.fib.summaryText}` : ''
                }`;
            return (
              <div className="flex items-center justify-between gap-2 pt-0.5 text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                <span className="truncate">{summaryLine}</span>
                {activeItem && (
                  <button
                    type="button"
                    onClick={() => setFocusedEvidenceId(null)}
                    className="text-sky-500 hover:underline shrink-0 cursor-pointer"
                  >
                    Temizle
                  </button>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Collapsible Structure Break Directional Prediction + Multi-Candle Formation Encyclopedia */}
      {autoGeometry &&
        !isFullscreenLayout &&
        (autoGeometry.structureForecast || (autoGeometry.formations && autoGeometry.formations.length > 0)) && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
            {autoGeometry.structureForecast && (
              <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setForecastExpanded((v) => !v)}
                  aria-expanded={forecastExpanded}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 shrink-0">
                      Yapı Kırılımı
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                      {autoGeometry.structureForecast.headline}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 font-mono text-[11px] font-extrabold tabular-nums ${
                        autoGeometry.structureForecast.predictedDirection === 'YUKARI'
                          ? 'text-emerald-500'
                          : autoGeometry.structureForecast.predictedDirection === 'AŞAĞI'
                          ? 'text-rose-500'
                          : 'text-amber-500'
                      }`}
                    >
                      {autoGeometry.structureForecast.predictedDirection === 'YUKARI' ? (
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      ) : autoGeometry.structureForecast.predictedDirection === 'AŞAĞI' ? (
                        <ArrowDownRight className="w-3.5 h-3.5" />
                      ) : (
                        <Minus className="w-3.5 h-3.5" />
                      )}
                      {autoGeometry.structureForecast.predictedDirection} · %{autoGeometry.structureForecast.strengthPct}
                    </span>
                    {forecastExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </div>
                </button>

                {forecastExpanded && (
                  <div className="px-3 pb-3 pt-1.5 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {autoGeometry.structureForecast.headline}
                    </div>
                    <p className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-snug">
                      {autoGeometry.structureForecast.explanation}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-slate-200/80 dark:border-slate-800/80 text-[10.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {autoGeometry.structureForecast.triggerUpPrice !== null && (
                        <span>
                          Üst Tetik:{' '}
                          <strong className="text-emerald-500">
                            ${formatPrice(autoGeometry.structureForecast.triggerUpPrice)}
                          </strong>
                        </span>
                      )}
                      {autoGeometry.structureForecast.triggerDownPrice !== null && (
                        <span>
                          Alt Tetik:{' '}
                          <strong className="text-rose-500">
                            ${formatPrice(autoGeometry.structureForecast.triggerDownPrice)}
                          </strong>
                        </span>
                      )}
                      {autoGeometry.structureForecast.invalidationPrice !== null && (
                        <span>
                          İptal:{' '}
                          <strong className="text-amber-500">
                            ${formatPrice(autoGeometry.structureForecast.invalidationPrice)}
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {autoGeometry.formations && autoGeometry.formations.length > 0 && (() => {
              const formations = autoGeometry.formations.slice(0, 5);
              const safeIdx = Math.min(selectedFormationIdx, formations.length - 1);
              const activeFm = formations[safeIdx];
              const dirTone =
                activeFm.predictedDirection === 'YUKARI'
                  ? 'text-emerald-500'
                  : activeFm.predictedDirection === 'AŞAĞI'
                  ? 'text-rose-500'
                  : 'text-amber-500';
              return (
                <div
                  className={`${
                    autoGeometry.structureForecast ? 'lg:col-span-7' : 'lg:col-span-12'
                  } rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden`}
                >
                  <button
                    type="button"
                    onClick={() => setFormationsExpanded((v) => !v)}
                    aria-expanded={formationsExpanded}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 shrink-0">
                        Formasyonlar ({formations.length})
                      </span>
                      <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {activeFm.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className={`font-mono text-[11px] font-extrabold tabular-nums ${dirTone}`}>
                        {activeFm.predictedDirection} · %{activeFm.confidence}
                      </span>
                      {formationsExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {formationsExpanded && (
                    <div className="px-3 pb-3 pt-2 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {formations.map((fm, idx) => (
                          <button
                            key={fm.id}
                            type="button"
                            onClick={() => setSelectedFormationIdx(idx)}
                            className={`px-2 py-0.5 rounded border text-[10.5px] font-mono font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                              idx === safeIdx
                                ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-400'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-slate-400'
                            }`}
                          >
                            {fm.name}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-bold text-slate-900 dark:text-white truncate">{activeFm.name}</span>
                          <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                            {activeFm.category} · {activeFm.stage}
                          </span>
                        </div>
                        <span className={`font-mono text-[11px] font-extrabold tabular-nums ${dirTone}`}>
                          {activeFm.predictedDirection} · %{activeFm.confidence}
                        </span>
                      </div>

                      <p className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-snug">
                        {activeFm.commentary}
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-slate-800/80 text-[10.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          {activeFm.triggerPrice !== null && (
                            <span>
                              Tetik: <strong className="text-sky-500">${formatPrice(activeFm.triggerPrice)}</strong>
                            </span>
                          )}
                          {activeFm.targetPrice !== null && (
                            <span>
                              Hedef: <strong className={dirTone}>${formatPrice(activeFm.targetPrice)}</strong>
                            </span>
                          )}
                          {activeFm.invalidationPrice !== null && (
                            <span>
                              İptal:{' '}
                              <strong className="text-amber-500">${formatPrice(activeFm.invalidationPrice)}</strong>
                            </span>
                          )}
                        </div>
                        {activeFm.visualShape && (
                          <button
                            type="button"
                            onClick={() => {
                              setFocusedEvidenceId('pattern');
                              if (!overlays.patternOverlay) {
                                onUpdateOverlays({ ...overlays, patternOverlay: true });
                              }
                            }}
                            className="text-sky-500 hover:underline font-semibold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {!overlays.patternOverlay ? 'PatternOverlay Aç & Göster' : 'Grafikte Vurgula'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

      {/* Main Chart Container (edge-to-edge full-width on mobile) */}
      <div
        className={`${
          isFullscreenLayout
            ? 'rounded-lg border border-slate-200 dark:border-slate-800'
            : '-mx-2.5 sm:mx-0 rounded-none sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800'
        } bg-white dark:bg-[#0b101b] overflow-hidden`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1 border-b border-slate-200 dark:border-slate-800/80 text-[10px] sm:text-[11px] font-mono text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2 min-w-0 truncate">
            <span className="font-semibold text-slate-700 dark:text-slate-200">Kanıt</span>
            <span className="truncate">
              {symbol} · {timeframe} · {autoGeometry?.lookbackBars ?? Math.min(180, safeCandles.length)} bar
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleCleanChart}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap cursor-pointer ${
                isCleanChart
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-600 dark:text-sky-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500'
              }`}
              title={
                isCleanChart
                  ? 'Gizlenen katman ve çizimleri geri yükle'
                  : 'Tüm indikatör ve çizimleri kapatıp temiz mum grafiği göster'
              }
            >
              <Eraser className="w-2.5 h-2.5" />
              <span>{isCleanChart ? 'Temiz ✓' : 'Temizle'}</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateOverlays({ ...overlays, fibonacci: !overlays.fibonacci })}
              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold cursor-pointer ${
                overlays.fibonacci
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-600 dark:text-amber-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-500'
              }`}
              title="AutoFib (Düzeltme & Genişleme) katmanını aç/kapat"
            >
              AutoFib
            </button>
            <button
              type="button"
              onClick={() => onUpdateOverlays({ ...overlays, trendlines: !overlays.trendlines })}
              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold cursor-pointer ${
                overlays.trendlines
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-500'
              }`}
              title="Otomatik Trend Çizgilerini aç/kapat"
            >
              Trend
            </button>
            <button
              type="button"
              onClick={() => onUpdateOverlays({ ...overlays, supportResistance: !overlays.supportResistance })}
              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-bold cursor-pointer ${
                overlays.supportResistance
                  ? 'border-sky-500/45 bg-sky-500/15 text-sky-600 dark:text-sky-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-500'
              }`}
              title="Destek / Direnç / Pivot bölgelerini aç/kapat"
            >
              {overlays.supportResistance ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
              <span>S/R</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateOverlays({ ...overlays, patternOverlay: !overlays.patternOverlay })}
              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap cursor-pointer ${
                overlays.patternOverlay
                  ? 'border-violet-500/45 bg-violet-500/15 text-violet-600 dark:text-violet-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-500'
              }`}
              title="Tespit edilen mum & yapı formasyonlarını silik hatlarla grafikte göster (PatternOverlay)"
            >
              Formasyon
            </button>
            {computedOverlays && (overlays.supertrend || overlays.utBot) && (
              <span className="hidden sm:flex items-center gap-2 ml-1">
                {overlays.supertrend && (
                  <span
                    className={
                      (assessment?.supertrendSignal?.direction ??
                        (computedOverlays.st.direction[computedOverlays.st.direction.length - 1] === 1
                          ? 'AL'
                          : 'SAT')) === 'AL'
                        ? 'text-emerald-500 font-semibold'
                        : 'text-rose-500 font-semibold'
                    }
                  >
                    ST:{' '}
                    {assessment?.supertrendSignal?.text ||
                      (computedOverlays.st.direction[computedOverlays.st.direction.length - 1] === 1 ? 'AL' : 'SAT')}
                  </span>
                )}
                {overlays.utBot && (
                  <span
                    className={
                      (assessment?.utBotSignal?.direction ??
                        (computedOverlays.ut.direction[computedOverlays.ut.direction.length - 1] === 1
                          ? 'AL'
                          : 'SAT')) === 'AL'
                        ? 'text-emerald-500 font-semibold'
                        : 'text-rose-500 font-semibold'
                    }
                  >
                    UT:{' '}
                    {assessment?.utBotSignal?.text ||
                      (computedOverlays.ut.direction[computedOverlays.ut.direction.length - 1] === 1 ? 'AL' : 'SAT')}
                  </span>
                )}
              </span>
            )}
            {loadingHistory && <span className="text-sky-500">Geçmiş...</span>}
            <button
              type="button"
              onClick={() => setAlgoInfoOpen(true)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-[10px] font-bold hover:bg-sky-500/20 cursor-pointer"
              title="Sinyal İşaretleri algoritmasını ve canlı onay metriklerini görüntüle"
            >
              <Cpu className="w-3 h-3" />
              <span className="hidden sm:inline">Algoritma</span>
            </button>
          </div>
        </div>
        <div className="relative w-full">
          <div ref={mainContainerRef} className="w-full" />
          {/* Right Price-Axis Interactive Zoom Hint & One-Tap Oto Reset */}
          <div className="pointer-events-none absolute top-2 right-[70px] z-20 flex items-center gap-1.5">
            {isYZoomed && (
              <button
                type="button"
                onClick={() => {
                  mainChartRef.current?.priceScale('right').applyOptions({ autoScale: true });
                  setIsYZoomed(false);
                }}
                className="pointer-events-auto px-2 h-7 rounded-md bg-sky-600/90 hover:bg-sky-500 text-white font-mono text-[10px] font-bold shadow-sm cursor-pointer"
                title="Dikey mum ölçeğini otomatiğe sıfırla"
              >
                Oto
              </button>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreenLayout ? 'Tam ekrandan çık' : 'Tam ekran grafik'}
              title={isFullscreenLayout ? 'Tam Ekrandan Çık' : 'Tam Ekran Grafik'}
              className="pointer-events-auto w-7 h-7 flex items-center justify-center rounded-md bg-white/80 dark:bg-[#0f1626]/80 backdrop-blur-sm border border-slate-300/70 dark:border-slate-700/70 text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 shadow-sm transition-colors cursor-pointer"
            >
              {isFullscreenLayout ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div
            className="pointer-events-none absolute bottom-1.5 right-1 z-20 px-1 rounded bg-slate-900/45 dark:bg-slate-950/60 text-[9px] font-mono text-white/85 select-none"
            title="Sağ fiyat eksenini yukarı/aşağı sürükleyerek mumları büyütüp küçültün"
          >
            ↕ Ölçek
          </div>
        </div>

        {/* Inspected Marker Popover Bar */}
        {inspectedMarker && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#11192b] px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className={`font-mono font-bold ${
                  inspectedMarker.direction === 'AL' ? 'text-emerald-500' : 'text-rose-500'
                }`}
              >
                {inspectedMarker.label}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-slate-600 dark:text-slate-300">
                {formatShortDateTime(inspectedMarker.time)}
              </span>
              <span className="text-slate-400">·</span>
              <span className="text-slate-600 dark:text-slate-300">
                {inspectedMarker.reasons.join(' · ') || 'Çoklu indikatör konsensüsü'}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-slate-500">
                SL ${formatPrice(inspectedMarker.plan.stopLoss)} / TP1 ${formatPrice(inspectedMarker.plan.tp1)} (R:R{' '}
                {inspectedMarker.plan.riskReward})
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setAlgoInfoOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400 font-mono text-[10.5px] font-bold hover:bg-sky-500/20 cursor-pointer"
              >
                <Cpu className="w-3 h-3" /> Algoritma
              </button>
              <button
                type="button"
                onClick={() => setInspectedMarker(null)}
                className="text-slate-400 hover:text-slate-200 p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Synchronized Sub-Panel 1 (Directly underneath Main Chart, edge-to-edge on mobile) */}
      <div
        className={`${
          isFullscreenLayout
            ? 'rounded-lg border border-slate-200 dark:border-slate-800'
            : '-mx-2.5 sm:mx-0 rounded-none sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800'
        } bg-white dark:bg-[#0b101b] overflow-hidden`}
      >
        <div ref={barGuideBoxRef} className="px-2.5 sm:px-3 py-1.5 border-b border-slate-200 dark:border-slate-800/80 text-[11px] space-y-1">
          <div className="flex items-center justify-between gap-2">
            <select
              value={subPanel1}
              onChange={(e) => onChangeSubPanel1(e.target.value as SubPanelType)}
              className="bg-transparent font-mono font-semibold text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer min-w-0 truncate"
            >
              {SUB_PANEL_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key} className="bg-white dark:bg-[#0f1626]">
                  {opt.label}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2.5 shrink-0">
              {subPanel1 === 'TDI_PRO' && assessment?.tdiPro && (
                <span className="hidden sm:inline font-mono text-slate-500 dark:text-slate-400">
                  {assessment.tdiPro.recentDivergence ? (
                    <>
                      Son Div:{' '}
                      <strong
                        className={
                          assessment.tdiPro.recentDivergence.type.includes('BULL')
                            ? 'text-emerald-500'
                            : 'text-rose-500'
                        }
                      >
                        {assessment.tdiPro.recentDivergence.type}
                      </strong>{' '}
                      ({assessment.tdiPro.recentDivergence.barsAgo}m)
                    </>
                  ) : assessment.tdiPro.lastSignal ? (
                    <>
                      Son:{' '}
                      <strong
                        className={
                          assessment.tdiPro.lastSignal.type === 'DİP' ? 'text-sky-500' : 'text-amber-500'
                        }
                      >
                        {assessment.tdiPro.lastSignal.type}
                      </strong>{' '}
                      ({assessment.tdiPro.lastSignal.barsAgo}m)
                    </>
                  ) : (
                    'VB (1.618σ)'
                  )}
                </span>
              )}
              <button
                type="button"
                onClick={() => setBarGuideOpen((v) => !v)}
                className={`inline-flex items-center gap-1 text-[10.5px] font-medium whitespace-nowrap cursor-pointer ${
                  barGuideOpen ? 'text-sky-500 font-semibold' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                }`}
                title="Yeşil ve kırmızı çubukların ne anlama geldiğini gör"
              >
                <Info className="w-3 h-3" /> Çubuk Rehberi
              </button>
              {!subPanel2 && (
                <button
                  type="button"
                  onClick={() => onChangeSubPanel2('QQE_MOD')}
                  className="inline-flex items-center gap-1 text-sky-500 hover:text-sky-400 font-semibold whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Panel Ekle
                </button>
              )}
            </div>
          </div>

          {barGuideOpen && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] px-2.5 py-2 text-[10.5px] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <div className="flex items-start gap-1.5">
                <span className="w-2.5 h-3.5 rounded-xs bg-emerald-500 shrink-0 mt-0.5" />
                <span><strong className="text-emerald-500">Parlak Yeşil:</strong> Yükseliş ivmesi hızlanıyor (Alıcılar kontrolü alıyor → Yukarı yön).</span>
              </div>
              <div className="flex items-start gap-1.5">
                <span className="w-2.5 h-3.5 rounded-xs bg-emerald-500/40 shrink-0 mt-0.5" />
                <span><strong className="text-emerald-400">Soluk Yeşil:</strong> Yükseliş yavaşlıyor (Kâr realizasyonu / Tepe uyarısı).</span>
              </div>
              <div className="flex items-start gap-1.5">
                <span className="w-2.5 h-3.5 rounded-xs bg-rose-500 shrink-0 mt-0.5" />
                <span><strong className="text-rose-500">Parlak Kırmızı:</strong> Düşüş baskısı güçleniyor (Satıcılar hızlanıyor → Aşağı yön).</span>
              </div>
              <div className="flex items-start gap-1.5">
                <span className="w-2.5 h-3.5 rounded-xs bg-rose-500/40 shrink-0 mt-0.5" />
                <span><strong className="text-rose-400">Soluk Kırmızı:</strong> Düşüş ivmesi kesiliyor (Satıcı yorulması / Dip dönüş hazırlığı).</span>
              </div>
              <div className="flex items-start gap-1.5">
                <span className="w-2.5 h-3.5 rounded-xs bg-slate-400/60 shrink-0 mt-0.5" />
                <span><strong className="text-slate-500 dark:text-slate-300">Gri / Sarı (QQE/Squeeze):</strong> Yatay sıkışma (Net kırılım yönü bekleniyor).</span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-0.5 font-mono text-[10.5px]">
            {subPanel1 === 'STC' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span
                    className={
                      computedOverlays.stcSummary.zone.includes('DİP') ||
                      computedOverlays.stcSummary.zone.includes('YÜKSELİŞ')
                        ? 'text-emerald-500'
                        : computedOverlays.stcSummary.zone.includes('ALIM') ||
                          computedOverlays.stcSummary.zone.includes('DÜŞÜŞ')
                        ? 'text-rose-500'
                        : 'text-slate-400'
                    }
                  >
                    {computedOverlays.stcSummary.zone}
                  </span>
                  {' · '}
                  <span className="text-teal-500">STC {computedOverlays.stcSummary.currentStc}</span>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.stcSummary.lastSignal
                    ? `Son: ${computedOverlays.stcSummary.lastSignal.type} %${computedOverlays.stcSummary.lastSignal.strength} (${computedOverlays.stcSummary.lastSignal.barsAgo}m)`
                    : 'MACD(23,50) · Döngü(10)'}
                </span>
              </>
            )}
            {subPanel1 === 'QQE_MOD' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span
                    className={
                      computedOverlays.qqeMod.zone.includes('YUKARI')
                        ? 'text-emerald-500'
                        : computedOverlays.qqeMod.zone.includes('AŞAĞI')
                        ? 'text-rose-500'
                        : 'text-slate-400'
                    }
                  >
                    {computedOverlays.qqeMod.zone}
                  </span>
                  {' · '}
                  <span className="text-sky-500">
                    QQE {computedOverlays.qqeMod.currentQqeLine >= 0 ? '+' : ''}
                    {computedOverlays.qqeMod.currentQqeLine}
                  </span>
                  {' · '}
                  <span className="text-amber-500">
                    Hist {computedOverlays.qqeMod.currentHist >= 0 ? '+' : ''}
                    {computedOverlays.qqeMod.currentHist}
                  </span>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.qqeMod.lastSignal
                    ? `Son: ${computedOverlays.qqeMod.lastSignal.type} %${computedOverlays.qqeMod.lastSignal.strength} (${computedOverlays.qqeMod.lastSignal.barsAgo}m)`
                    : 'RSI(6,5)·ATR·BB(50)'}
                </span>
              </>
            )}
            {subPanel1 === 'COMPOSITE_REVERSAL' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span
                    className={
                      computedOverlays.compositeReversal.zone.includes('DİP') ||
                      computedOverlays.compositeReversal.zone.includes('POZİTİF')
                        ? 'text-emerald-500'
                        : computedOverlays.compositeReversal.zone.includes('TEPE') ||
                          computedOverlays.compositeReversal.zone.includes('NEGATİF')
                        ? 'text-rose-500'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                  >
                    {computedOverlays.compositeReversal.zone}
                  </span>
                  {' · '}
                  <span className="text-sky-500">
                    Bileşik {computedOverlays.compositeReversal.currentComposite >= 0 ? '+' : ''}
                    {computedOverlays.compositeReversal.currentComposite}
                  </span>
                  {' · '}
                  <span className="text-amber-500">
                    Sinyal {computedOverlays.compositeReversal.currentSignalLine >= 0 ? '+' : ''}
                    {computedOverlays.compositeReversal.currentSignalLine}
                  </span>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.compositeReversal.lastSignal
                    ? `Son: ${computedOverlays.compositeReversal.lastSignal.type} %${computedOverlays.compositeReversal.lastSignal.strength} (${computedOverlays.compositeReversal.lastSignal.barsAgo}m)`
                    : 'RSI·MACD·WT·OBV Birleşik'}
                </span>
              </>
            )}
            {(subPanel1 === 'NEXUS_POWER' || subPanel1 === 'BUB3') && assessment && (
              <span
                className={`font-bold ${
                  assessment.bub3.stateLabel === 'AŞIRI ALIM'
                    ? 'text-rose-500'
                    : assessment.bub3.stateLabel === 'AŞIRI SATIM'
                    ? 'text-emerald-500'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {assessment.bub3.stateLabel} {assessment.bub3.currentValue}
                {subPanel1 === 'NEXUS_POWER' &&
                  ` · CVD ${assessment.keyMetrics.cvdDelta >= 0 ? '+' : ''}${assessment.keyMetrics.cvdDelta}`}
              </span>
            )}
            {subPanel1 === 'TDI_PRO' && assessment?.tdiPro && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-emerald-500">PL {assessment.tdiPro.currentPl.toFixed(1)}</span>
                  {' · '}
                  <span className="text-rose-500">TSL {assessment.tdiPro.currentTsl.toFixed(1)}</span>
                  {' · '}
                  <span className="text-amber-500">MBL {assessment.tdiPro.currentMbl.toFixed(1)}</span>
                  {typeof assessment.tdiPro.currentVbWidth === 'number' && (
                    <>
                      {' · '}
                      <span
                        className={
                          assessment.tdiPro.vbVolatilityQuality === 'DÜŞÜK'
                            ? 'text-slate-400'
                            : 'text-sky-500'
                        }
                      >
                        VB {assessment.tdiPro.currentVbWidth.toFixed(1)}
                      </span>
                    </>
                  )}
                </span>
                <span className="text-cyan-500 font-bold">
                  {assessment.tdiPro.stateLabel}
                  {assessment.tdiPro.recentDivergence
                    ? ` · ${assessment.tdiPro.recentDivergence.type} (${assessment.tdiPro.recentDivergence.barsAgo}m)`
                    : ''}
                </span>
              </>
            )}
            {subPanel1 === 'EARLY_PULSE' && assessment?.earlyPulse && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span
                    className={
                      assessment.earlyPulse.phase.includes('YÜKSELİŞ') || assessment.earlyPulse.phase.includes('DİP')
                        ? 'text-emerald-500'
                        : assessment.earlyPulse.phase.includes('DÜŞÜŞ') || assessment.earlyPulse.phase.includes('TEPE')
                        ? 'text-rose-500'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                  >
                    {assessment.earlyPulse.phase}
                  </span>
                  {' · '}
                  <span className="text-sky-500">
                    Skor {assessment.earlyPulse.currentValue >= 0 ? '+' : ''}
                    {assessment.earlyPulse.currentValue}
                  </span>
                  {' · '}
                  <span className="text-amber-500">
                    İvme {assessment.earlyPulse.leadImpulse >= 0 ? '+' : ''}
                    {assessment.earlyPulse.leadImpulse}
                  </span>
                </span>
                <span className="text-slate-500 dark:text-slate-400 truncate max-w-full">
                  {assessment.earlyPulse.lastSignal
                    ? `Son: ${assessment.earlyPulse.lastSignal.type} %${assessment.earlyPulse.lastSignal.strength} (${assessment.earlyPulse.lastSignal.barsAgo}m)`
                    : assessment.earlyPulse.forecastText}
                </span>
              </>
            )}
            {subPanel1 === 'SMART_FLOW' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span
                    className={
                      computedOverlays.smartFlow.phase.includes('BİRİKİM')
                        ? 'text-emerald-500'
                        : computedOverlays.smartFlow.phase.includes('DAĞITIM')
                        ? 'text-rose-500'
                        : 'text-slate-400'
                    }
                  >
                    {computedOverlays.smartFlow.phase}
                  </span>
                  {' · '}
                  <span className="text-amber-500">CMF {computedOverlays.smartFlow.currentCmf >= 0 ? '+' : ''}{computedOverlays.smartFlow.currentCmf}</span>
                  {' · '}
                  <span className="text-purple-400">MFI {computedOverlays.smartFlow.currentMfi}</span>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.smartFlow.lastSignal
                    ? `Son: ${computedOverlays.smartFlow.lastSignal.type} %${computedOverlays.smartFlow.lastSignal.strength} (${computedOverlays.smartFlow.lastSignal.barsAgo}m)`
                    : `Akış ${computedOverlays.smartFlow.currentFlow}`}
                </span>
              </>
            )}
            {subPanel1 === 'QUANTUM_TREND' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-emerald-500">WT1 {computedOverlays.quantumTrend.currentWt1}</span>
                  {' · '}
                  <span className="text-rose-500">WT2 {computedOverlays.quantumTrend.currentWt2}</span>
                  {' · '}
                  <span className={computedOverlays.quantumTrend.squeezeActive ? 'text-amber-500' : 'text-sky-500'}>
                    {computedOverlays.quantumTrend.phase}
                  </span>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.quantumTrend.lastSignal
                    ? `Son: ${computedOverlays.quantumTrend.lastSignal.type} (${computedOverlays.quantumTrend.lastSignal.barsAgo}m)`
                    : 'Squeeze + WaveTrend + Fisher'}
                </span>
              </>
            )}
            {subPanel1 === 'MARKET_REGIME' && computedOverlays && computedOverlays.marketRegimeSub.length > 0 && (() => {
              const lastMr = computedOverlays.marketRegimeSub[computedOverlays.marketRegimeSub.length - 1];
              return (
                <>
                  <span className="font-bold text-slate-600 dark:text-slate-300">
                    <span className="text-sky-500">ADX {lastMr.adx.toFixed(1)}</span>
                    {' · '}
                    <span className="text-emerald-500">DI+ {lastMr.diPlus.toFixed(1)}</span>
                    {' · '}
                    <span className="text-rose-500">DI- {lastMr.diMinus.toFixed(1)}</span>
                  </span>
                  <span className={lastMr.chop > 61.8 ? 'text-amber-500 font-bold' : 'text-slate-500 dark:text-slate-400'}>
                    CHOP {lastMr.chop.toFixed(1)} ({lastMr.chop > 61.8 ? 'Yatay' : lastMr.adx >= 25 ? 'Güçlü Trend' : 'Normal'})
                  </span>
                </>
              );
            })()}
            {subPanel1 === 'NQ_REVERSAL_MATRIX' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-emerald-500">Dip {computedOverlays.nqSuite.reversalMatrix.currentBottomScore}</span>
                  {' · '}
                  <span className="text-rose-500">Tepe {computedOverlays.nqSuite.reversalMatrix.currentTopScore}</span>
                  {' · '}
                  <span className="text-amber-500">Ham Skor (Kalibresiz)</span>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.nqSuite.reversalMatrix.lastCandidate
                    ? `Aday: ${computedOverlays.nqSuite.reversalMatrix.lastCandidate.type} (${computedOverlays.nqSuite.reversalMatrix.lastCandidate.score})`
                    : 'CT Eşik ≥ 82 + CHoCH'}
                </span>
              </>
            )}
            {subPanel1 === 'NQ_FLOW_PULSE' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span className={computedOverlays.nqSuite.flowPulse.currentImbalance >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                    Dengesizlik {(computedOverlays.nqSuite.flowPulse.currentImbalance * 100).toFixed(0)}%
                  </span>
                  {' · '}
                  <span className="text-sky-500">RVOL {computedOverlays.nqSuite.flowPulse.currentRvol.toFixed(2)}×</span>
                  {computedOverlays.nqSuite.flowPulse.liveL2Imbalance !== null && (
                    <>
                      {' · '}
                      <span className="text-amber-500">
                        L2 {(computedOverlays.nqSuite.flowPulse.liveL2Imbalance * 100).toFixed(0)}%
                      </span>
                    </>
                  )}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.nqSuite.flowPulse.hasRealTakerFlow ? 'Gerçek Taker Akışı' : 'Yaklaşık Akış'}
                  {computedOverlays.nqSuite.flowPulse.lastAbsorption
                    ? ` · ${computedOverlays.nqSuite.flowPulse.lastAbsorption.type}`
                    : ''}
                </span>
              </>
            )}
            {subPanel1 === 'NQ_MOMENTUM_VECTOR' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span className={computedOverlays.nqSuite.momentumVector.currentM >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                    m {(computedOverlays.nqSuite.momentumVector.currentM * 100).toFixed(1)}
                  </span>
                  {' · '}
                  <span className="text-sky-500">
                    Hız {(computedOverlays.nqSuite.momentumVector.currentVelocity * 100).toFixed(1)}
                  </span>
                  {' · '}
                  <span className="text-amber-500">
                    İvme {(computedOverlays.nqSuite.momentumVector.currentAccel * 100).toFixed(1)}
                  </span>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.nqSuite.momentumVector.validFeatureCount}/5 aktif aile · Medyan füzyon
                </span>
              </>
            )}
            {subPanel1 === 'NQ_DIVERGENCE_GRAPH' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  {computedOverlays.nqSuite.divergenceGraph.lastEvent ? (
                    <span
                      className={
                        computedOverlays.nqSuite.divergenceGraph.lastEvent.kind.includes('BULL')
                          ? 'text-emerald-500'
                          : 'text-rose-500'
                      }
                    >
                      Son: {computedOverlays.nqSuite.divergenceGraph.lastEvent.kind} (
                      {computedOverlays.nqSuite.divergenceGraph.lastEvent.lagBars}m teyit gecikmesi)
                    </span>
                  ) : (
                    <span className="text-slate-400">Onaylı pivot uyumsuzluğu bekleniyor</span>
                  )}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.nqSuite.divergenceGraph.events.length} olay · Sıfır Lookahead
                </span>
              </>
            )}
            {subPanel1 === 'NQ_PRESSURE_RADAR' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-amber-500">
                    {computedOverlays.nqSuite.pressureRadar.oiPriceRegime}
                  </span>
                  {computedOverlays.nqSuite.pressureRadar.fundingRatePct !== null && (
                    <>
                      {' · '}
                      <span className="text-sky-500">
                        FR {computedOverlays.nqSuite.pressureRadar.fundingRatePct.toFixed(4)}%
                      </span>
                    </>
                  )}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Tamlık %{computedOverlays.nqSuite.pressureRadar.completenessPct}
                  {computedOverlays.nqSuite.pressureRadar.missingFields.length > 0
                    ? ` · Eksik: ${computedOverlays.nqSuite.pressureRadar.missingFields.join(', ')}`
                    : ''}
                </span>
              </>
            )}
            {subPanel1 === 'NQ_IMPULSE_COMPRESSION' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-amber-500">{computedOverlays.nqSuite.impulseCompression.currentPhase}</span>
                  {' · '}
                  <span className="text-sky-500">
                    Bileşik {(computedOverlays.nqSuite.impulseCompression.currentComposite * 100).toFixed(0)}
                  </span>
                  {' · '}
                  <span className="text-emerald-500">
                    Volİvme {(computedOverlays.nqSuite.impulseCompression.currentVolAccel * 100).toFixed(1)}
                  </span>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {computedOverlays.nqSuite.compressionCorridor.isSqueeze
                    ? `Sıkışma (${computedOverlays.nqSuite.compressionCorridor.squeezeBars} mum)`
                    : computedOverlays.nqSuite.compressionCorridor.currentState}
                </span>
              </>
            )}
            {subPanel1 === 'NQ_PROBABILITY_COMPASS' && computedOverlays && (
              <>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  {computedOverlays.nqSuite.probabilityCompass.isInsufficientSample ||
                  computedOverlays.nqSuite.probabilityCompass.currentPNetWin === null ? (
                    <span className="text-amber-500">
                      {computedOverlays.nqSuite.probabilityCompass.statusLabel}
                    </span>
                  ) : (
                    <>
                      <span className="text-emerald-500">
                        p̂ %{Math.round(computedOverlays.nqSuite.probabilityCompass.currentPNetWin * 100)}
                      </span>
                      {' · '}
                      <span className="text-sky-500">
                        N={computedOverlays.nqSuite.probabilityCompass.similarSamples} (Neff=
                        {computedOverlays.nqSuite.probabilityCompass.effectiveSamples})
                      </span>
                    </>
                  )}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Ampirik kNN ({computedOverlays.nqSuite.probabilityCompass.regime}) · Olgunlaşmış j ≤ t-H
                </span>
              </>
            )}
          </div>
        </div>
        <div ref={sub1ContainerRef} className="w-full" />
      </div>

      {/* Optional Stacked Sub-Panel 2 */}
      {subPanel2 && (
        <div
          className={`${
            isFullscreenLayout
              ? 'rounded-lg border border-slate-200 dark:border-slate-800'
              : '-mx-2.5 sm:mx-0 rounded-none sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800'
          } bg-white dark:bg-[#0b101b] overflow-hidden`}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 sm:px-3 py-1.5 border-b border-slate-200 dark:border-slate-800/80 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full">
              <select
                value={subPanel2}
                onChange={(e) => onChangeSubPanel2(e.target.value as SubPanelType)}
                className="bg-transparent font-mono font-semibold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer max-w-[230px] sm:max-w-none truncate"
              >
                {SUB_PANEL_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key} className="bg-white dark:bg-[#0f1626]">
                    {opt.label}
                  </option>
                ))}
              </select>
              {subPanel2 === 'TDI_PRO' && assessment?.tdiPro && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-emerald-500">PL {assessment.tdiPro.currentPl.toFixed(1)}</span>
                  {' · '}
                  <span className="text-rose-500">TSL {assessment.tdiPro.currentTsl.toFixed(1)}</span>
                  {' · '}
                  <span className="text-amber-500">MBL {assessment.tdiPro.currentMbl.toFixed(1)}</span>
                  {typeof assessment.tdiPro.currentVbWidth === 'number' && (
                    <>
                      {' · '}
                      <span
                        className={
                          assessment.tdiPro.vbVolatilityQuality === 'DÜŞÜK'
                            ? 'text-slate-400'
                            : 'text-sky-500'
                        }
                      >
                        VB {assessment.tdiPro.currentVbWidth.toFixed(1)} ({assessment.tdiPro.vbVolatilityQuality})
                      </span>
                    </>
                  )}
                  {' · '}
                  <span className="text-cyan-500">{assessment.tdiPro.stateLabel}</span>
                </span>
              )}
              {subPanel2 === 'STC' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span
                    className={
                      computedOverlays.stcSummary.zone.includes('DİP') ||
                      computedOverlays.stcSummary.zone.includes('YÜKSELİŞ')
                        ? 'text-emerald-500'
                        : 'text-rose-500'
                    }
                  >
                    {computedOverlays.stcSummary.zone}
                  </span>
                  {' · '}
                  <span className="text-teal-500">STC {computedOverlays.stcSummary.currentStc}</span>
                </span>
              )}
              {subPanel2 === 'QQE_MOD' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span
                    className={
                      computedOverlays.qqeMod.zone.includes('YUKARI')
                        ? 'text-emerald-500'
                        : computedOverlays.qqeMod.zone.includes('AŞAĞI')
                        ? 'text-rose-500'
                        : 'text-slate-400'
                    }
                  >
                    {computedOverlays.qqeMod.zone}
                  </span>
                  {' · '}
                  <span className="text-sky-500">
                    QQE {computedOverlays.qqeMod.currentQqeLine >= 0 ? '+' : ''}
                    {computedOverlays.qqeMod.currentQqeLine}
                  </span>
                </span>
              )}
              {subPanel2 === 'COMPOSITE_REVERSAL' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-sky-500">
                    Bileşik {computedOverlays.compositeReversal.currentComposite >= 0 ? '+' : ''}
                    {computedOverlays.compositeReversal.currentComposite}
                  </span>
                  {' · '}
                  <span className="text-amber-500">{computedOverlays.compositeReversal.zone}</span>
                </span>
              )}
              {(subPanel2 === 'NEXUS_POWER' || subPanel2 === 'BUB3') && assessment && (
                <span className="font-mono font-bold text-slate-500 dark:text-slate-400">
                  {assessment.bub3.stateLabel} {assessment.bub3.currentValue}
                </span>
              )}
              {subPanel2 === 'EARLY_PULSE' && assessment?.earlyPulse && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span
                    className={
                      assessment.earlyPulse.phase.includes('YÜKSELİŞ') || assessment.earlyPulse.phase.includes('DİP')
                        ? 'text-emerald-500'
                        : assessment.earlyPulse.phase.includes('DÜŞÜŞ') || assessment.earlyPulse.phase.includes('TEPE')
                        ? 'text-rose-500'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                  >
                    {assessment.earlyPulse.phase}
                  </span>
                  {' · '}
                  <span className="text-sky-500">
                    {assessment.earlyPulse.currentValue >= 0 ? '+' : ''}
                    {assessment.earlyPulse.currentValue}
                  </span>
                </span>
              )}
              {subPanel2 === 'SMART_FLOW' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-emerald-500">{computedOverlays.smartFlow.phase}</span>
                  {' · '}
                  <span className="text-amber-500">CMF {computedOverlays.smartFlow.currentCmf >= 0 ? '+' : ''}{computedOverlays.smartFlow.currentCmf}</span>
                </span>
              )}
              {subPanel2 === 'QUANTUM_TREND' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-emerald-500">WT1 {computedOverlays.quantumTrend.currentWt1}</span>
                  {' · '}
                  <span className="text-amber-500">{computedOverlays.quantumTrend.phase}</span>
                </span>
              )}
              {subPanel2 === 'MARKET_REGIME' && computedOverlays && computedOverlays.marketRegimeSub.length > 0 && (() => {
                const lastMr = computedOverlays.marketRegimeSub[computedOverlays.marketRegimeSub.length - 1];
                return (
                  <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                    <span className="text-sky-500">ADX {lastMr.adx.toFixed(1)}</span>
                    {' · '}
                    <span className="text-amber-500">CHOP {lastMr.chop.toFixed(1)}</span>
                  </span>
                );
              })()}
              {subPanel2 === 'NQ_REVERSAL_MATRIX' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-emerald-500">Dip {computedOverlays.nqSuite.reversalMatrix.currentBottomScore}</span>
                  {' · '}
                  <span className="text-rose-500">Tepe {computedOverlays.nqSuite.reversalMatrix.currentTopScore}</span>
                  {' · '}
                  <span className="text-amber-500">Ham Skor</span>
                </span>
              )}
              {subPanel2 === 'NQ_FLOW_PULSE' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span className={computedOverlays.nqSuite.flowPulse.currentImbalance >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                    {(computedOverlays.nqSuite.flowPulse.currentImbalance * 100).toFixed(0)}%
                  </span>
                  {' · '}
                  <span className="text-sky-500">RVOL {computedOverlays.nqSuite.flowPulse.currentRvol.toFixed(2)}×</span>
                </span>
              )}
              {subPanel2 === 'NQ_MOMENTUM_VECTOR' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-sky-500">m {(computedOverlays.nqSuite.momentumVector.currentM * 100).toFixed(1)}</span>
                  {' · '}
                  <span className="text-amber-500">{computedOverlays.nqSuite.momentumVector.validFeatureCount}/5</span>
                </span>
              )}
              {subPanel2 === 'NQ_DIVERGENCE_GRAPH' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  {computedOverlays.nqSuite.divergenceGraph.lastEvent
                    ? `${computedOverlays.nqSuite.divergenceGraph.lastEvent.kind} (${computedOverlays.nqSuite.divergenceGraph.lastEvent.lagBars}m)`
                    : 'Uyumsuzluk Yok'}
                </span>
              )}
              {subPanel2 === 'NQ_PRESSURE_RADAR' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-amber-500">{computedOverlays.nqSuite.pressureRadar.oiPriceRegime}</span>
                  {' · '}
                  <span className="text-slate-400">%{computedOverlays.nqSuite.pressureRadar.completenessPct}</span>
                </span>
              )}
              {subPanel2 === 'NQ_IMPULSE_COMPRESSION' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  <span className="text-amber-500">{computedOverlays.nqSuite.impulseCompression.currentPhase}</span>
                  {' · '}
                  <span className="text-sky-500">{(computedOverlays.nqSuite.impulseCompression.currentComposite * 100).toFixed(0)}</span>
                </span>
              )}
              {subPanel2 === 'NQ_PROBABILITY_COMPASS' && computedOverlays && (
                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                  {computedOverlays.nqSuite.probabilityCompass.isInsufficientSample ||
                  computedOverlays.nqSuite.probabilityCompass.currentPNetWin === null ? (
                    <span className="text-amber-500">YETERSİZ ÖRNEKLEM</span>
                  ) : (
                    <span className="text-emerald-500">
                      p̂ %{Math.round(computedOverlays.nqSuite.probabilityCompass.currentPNetWin * 100)} (N=
                      {computedOverlays.nqSuite.probabilityCompass.similarSamples})
                    </span>
                  )}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              {subPanel2 === 'EARLY_PULSE' && assessment?.earlyPulse && (
                <span className="font-mono text-slate-500 dark:text-slate-400 truncate max-w-[320px]">
                  {assessment.earlyPulse.lastSignal
                    ? `Son: ${assessment.earlyPulse.lastSignal.type} %${assessment.earlyPulse.lastSignal.strength} (${assessment.earlyPulse.lastSignal.barsAgo}m önce)`
                    : assessment.earlyPulse.forecastText}
                </span>
              )}
              {subPanel2 === 'TDI_PRO' && assessment?.tdiPro && (
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  {assessment.tdiPro.recentDivergence ? (
                    <>
                      Son Div:{' '}
                      <strong
                        className={
                          assessment.tdiPro.recentDivergence.type.includes('BULL')
                            ? 'text-emerald-500'
                            : 'text-rose-500'
                        }
                      >
                        {assessment.tdiPro.recentDivergence.type}
                      </strong>{' '}
                      ({assessment.tdiPro.recentDivergence.barsAgo}m önce)
                    </>
                  ) : assessment.tdiPro.lastSignal ? (
                    <>
                      Son:{' '}
                      <strong
                        className={
                          assessment.tdiPro.lastSignal.type === 'DİP' ? 'text-sky-500' : 'text-amber-500'
                        }
                      >
                        {assessment.tdiPro.lastSignal.type}
                      </strong>{' '}
                      ({assessment.tdiPro.lastSignal.barsAgo}m önce)
                    </>
                  ) : (
                    'VB (1.618σ) · Sıfır Repaint'
                  )}
                </span>
              )}
              <button
                type="button"
                onClick={() => onChangeSubPanel2(null)}
                className="text-slate-400 hover:text-rose-500 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div ref={sub2ContainerRef} className="w-full" />
        </div>
      )}

      {/* Sinyal İşaretleri Algoritması Diagnostic Modal */}
      {algoInfoOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-3 sm:p-4"
          onClick={() => setAlgoInfoOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] shadow-2xl p-4 sm:p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="flex items-center gap-2 text-xs font-mono font-bold text-sky-500 uppercase tracking-wider">
                  <Cpu className="w-4 h-4" />
                  <span>NEXUS Çekirdek Sinyal Motoru · {symbol} ({timeframe})</span>
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                  Sinyal İşaretleri (AL / SAT) İçerisindeki 6-Katmanlı Konsensüs Algoritması
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Tüm grafik işaretleri yalnızca kapanmış mumlarda (Sıfır Repaint) üretilir ve sahte kırılım / dead-cat sıçrama korumasına sahiptir.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAlgoInfoOpen(false)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {assessment && (
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-500">
                  {symbol} ({timeframe}) Canlı Filtre Telemetrisi
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
                  {[
                    {
                      label: 'ADX (≥18.5)',
                      val: assessment.keyMetrics.adx.toFixed(1),
                      ok: assessment.keyMetrics.adx >= 18.5,
                    },
                    {
                      label: 'Chop (<55.8)',
                      val: assessment.keyMetrics.choppiness.toFixed(1),
                      ok: assessment.keyMetrics.choppiness < 55.8,
                    },
                    {
                      label: 'RSI (14)',
                      val: assessment.keyMetrics.rsi.toFixed(1),
                      ok: assessment.keyMetrics.rsi >= 33 && assessment.keyMetrics.rsi <= 72,
                    },
                    {
                      label: 'RVOL (≥0.72)',
                      val: `${assessment.keyMetrics.rvol.toFixed(2)}×`,
                      ok: assessment.keyMetrics.rvol >= 0.72,
                    },
                    {
                      label: 'ST + UT Yön',
                      val: `${assessment.supertrendSignal?.direction ?? '—'} / ${assessment.utBotSignal?.direction ?? '—'}`,
                      ok:
                        assessment.supertrendSignal?.direction !== 'NÖTR' &&
                        assessment.supertrendSignal?.direction === assessment.utBotSignal?.direction,
                    },
                    {
                      label: 'OBV Eğim',
                      val: assessment.keyMetrics.obvSlope,
                      ok: assessment.keyMetrics.obvSlope !== 'FLAT',
                    },
                    {
                      label: 'CVD Delta',
                      val: `${assessment.keyMetrics.cvdDelta >= 0 ? '+' : ''}${assessment.keyMetrics.cvdDelta}`,
                      ok: assessment.keyMetrics.cvdDelta !== 0,
                    },
                    {
                      label: 'TDI VB Genişlik',
                      val:
                        typeof assessment.keyMetrics.tdiVbWidth === 'number'
                          ? `${assessment.keyMetrics.tdiVbWidth.toFixed(1)} (${assessment.keyMetrics.tdiVbQuality || 'NORMAL'})`
                          : '—',
                      ok: assessment.keyMetrics.tdiVbQuality !== 'DÜŞÜK',
                    },
                  ].map((m) => (
                    <div
                      key={m.label}
                      className={`rounded-lg border px-2.5 py-2 ${
                        m.ok
                          ? 'border-emerald-500/30 bg-emerald-500/5'
                          : 'border-amber-500/30 bg-amber-500/5'
                      }`}
                    >
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{m.label}</div>
                      <div
                        className={`font-bold mt-0.5 truncate ${
                          m.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {m.val}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {[
                {
                  step: '1. Yapısal Trend & Çift Onay',
                  desc: 'Supertrend (10,3) + UT Bot (ATR 1.8) tam yön mutabakatı, EMA 21/50/200 hizası, 8-bar BOS kırılımı ve düşen ana trendde sahte AL (dead-cat bounce) filtresi.',
                },
                {
                  step: '2. Piyasa Rejimi & Yön Gücü',
                  desc: 'ADX ≥ 18.5 trend gücü, DI+/DI- yön üstünlüğü, Choppiness < 55.8 yatay piyasa koruması ve 24-bar dip aşırı satımda geç SAT engeli.',
                },
                {
                  step: '3. 4 Momentum Tetikleyici Ailesi',
                  desc: 'TDI Pro (VB 1.618σ) kesişimi, Öncü Motor (EarlyPulse) dip/tepe sinyali, TTM Squeeze patlaması veya WaveTrend kesişimi + EMA21 geri çekilme onayı.',
                },
                {
                  step: '4. Akıllı Para & Gerçek Hacim',
                  desc: 'OBV > EMA10 eğimi, 4-bar CVD kümülatif hacim deltası, CMF kurumsal akışı (aşırı uç CMF yorgunluk korumalı) ve RVOL gerçek kırılım vs FOMO hacim ayrımı.',
                },
                {
                  step: '5. Diverjans & Bant Konumu',
                  desc: '5-Pivot RSI Diverjansı (BULL/BEAR), Connors RSI ve Repaintsiz Nadaraya-Watson zarfında aşırı genişlemiş giriş engeli (≤ 1.55×ATR).',
                },
                {
                  step: '6. Risk & Volatilite Kalibrasyonu',
                  desc: 'Parkinson Volatilitesi ile adaptif Dynamic ATR bazlı SL 2.0×ATR, TP1 0.6R ve TP2 1.55R yönetimi; kümülatif backtest ~%78 başarı dengesi.',
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090d16] p-3 space-y-1"
                >
                  <div className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">{item.step}</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end border-t border-slate-200 dark:border-slate-800 pt-3">
              <button
                type="button"
                onClick={() => setAlgoInfoOpen(false)}
                className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
