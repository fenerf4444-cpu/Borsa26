import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Bell,
  Bot,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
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
  RotateCcw,
  Rows2,
  Search,
  Send,
  Shapes,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  AiBotChatMessage,
  AutoChartGeometry,
  Candle,
  ChartSignalMarker,
  DerivativesData,
  IndicatorParams,
  MacroData,
  MultiCandleFormation,
  OnChainWhaleData,
  OverlayConfig,
  PriceAlertItem,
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
  calcEMA,
  calcHullSuite,
  calcIchimoku,
  calcInverseFisherRSI,
  calcKeltner,
  calcMACD,
  calcMcGinley,
  calcNonRepaintingNW,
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
  computeSubPanelConfluence,
} from '../engine/quantumOscillators';
import { computeTdiPro } from '../engine/tdiPro';
import { computeBub3 } from '../engine/bub3';
import { computeClassicComboSuite, resolveSubPanelLiveVerdict, SubPanelLiveVerdict } from '../engine/subPanelProEngine';
import { computeAutoChartGeometry } from '../engine/chartGeometry';
import { NexusAutoGeoPrimitive } from '../engine/chartPrimitive';
import { computeNqSuite } from '../engine/nqSubPanels';
import { computeUtNadarayaCombo } from '../engine/utNadarayaCombo';
import { computeTimeframeRankings, TimeframeRankingsResult } from '../engine/timeframeRanker';
import { formatPct, formatPrice, formatShortDateTime } from '../utils/format';
import { CoinLogo } from './CoinLogo';
import { ChartCaptureOptions, ChartShareModal } from './ChartShareModal';
import { PatternOverlay } from './PatternOverlay';
import { ComboPanelsBar } from './ComboPanelsBar';

interface BuildOverlaysFlags {
  needNw: boolean;
  needEma: boolean;
  needEmaAll: boolean;
  needSt: boolean;
  needUt: boolean;
  needHull: boolean;
  needSsl: boolean;
  needAvwap: boolean;
  needKc: boolean;
  needBb: boolean;
  needIchi: boolean;
  needVwap: boolean;
  needRsi: boolean;
  needStoch: boolean;
  needMacd: boolean;
  needCvd: boolean;
  needCvdEma: boolean;
  needVol: boolean;
  needVolSma: boolean;
  needInvFisher: boolean;
  needWt: boolean;
  needSqz: boolean;
  needSmartFlow: boolean;
  needQuantumTrend: boolean;
  needMarketRegime: boolean;
  needCompositeReversal: boolean;
  needQqeMod: boolean;
  needStc: boolean;
  needNqSuite: boolean;
  needSubConfluence: boolean;
  needClassicCombo: boolean;
  needUtNadaraya: boolean;
}

function buildChartOverlays(
  safeCandles: Candle[],
  nwBandwidth: number,
  nwMultiplier: number,
  macroScoreRaw: number,
  derivatives: DerivativesData | null,
  assessment: SignalAssessment | null,
  macro: MacroData | null | undefined,
  flags: BuildOverlaysFlags
) {
  const n = safeCandles.length;
  const arr = candlesToArrays(safeCandles);
  const EMPTY_F64 = new Float64Array(0);
  const EMPTY_I8 = new Int8Array(0);

  const nw = flags.needNw
    ? calcNonRepaintingNW(arr.high, arr.low, arr.close, nwBandwidth, nwMultiplier)
    : { upper: EMPTY_F64, mid: EMPTY_F64, lower: EMPTY_F64 };
  const ema9 = flags.needEmaAll ? calcEMA(arr.close, 9) : EMPTY_F64;
  const ema21 = flags.needEma ? calcEMA(arr.close, 21) : EMPTY_F64;
  const ema50 = flags.needEma ? calcEMA(arr.close, 50) : EMPTY_F64;
  const ema200 = flags.needEmaAll ? calcEMA(arr.close, 200) : EMPTY_F64;
  const st = flags.needSt ? calcSupertrend(arr.high, arr.low, arr.close, 10, 3) : { line: EMPTY_F64, direction: EMPTY_I8 };
  const ut = flags.needUt ? calcUTBot(arr.high, arr.low, arr.close, 1.45, 10, 2) : { stop: EMPTY_F64, direction: EMPTY_I8, signal: EMPTY_I8 };
  const hull = flags.needHull ? calcHullSuite(arr.close, 55) : { mhull: EMPTY_F64, shull: EMPTY_F64, trend: EMPTY_I8 };
  const ssl = flags.needSsl ? calcSSLHybrid(arr.high, arr.low, arr.close, 60) : { baseline: EMPTY_F64, sslUp: EMPTY_F64, sslDown: EMPTY_F64 };
  const avwap = flags.needAvwap ? calcAnchoredSwingVWAP(arr.high, arr.low, arr.close, arr.volume, 140) : { avwapHigh: EMPTY_F64, avwapLow: EMPTY_F64 };
  const kc = flags.needKc ? calcKeltner(arr.high, arr.low, arr.close, 20, 2.0) : { upper: EMPTY_F64, mid: EMPTY_F64, lower: EMPTY_F64 };
  const mcGinley = flags.needKc ? calcMcGinley(arr.close, 14) : EMPTY_F64;
  const bb = flags.needBb ? calcBollinger(arr.close, 20, 2) : { upper: EMPTY_F64, mid: EMPTY_F64, lower: EMPTY_F64, widthPct: EMPTY_F64 };
  const ichi = flags.needIchi ? calcIchimoku(arr.high, arr.low) : { tenkan: EMPTY_F64, kijun: EMPTY_F64, spanA: EMPTY_F64, spanB: EMPTY_F64 };
  const vwap = flags.needVwap ? calcVWAP(arr.high, arr.low, arr.close, arr.volume, 96) : EMPTY_F64;
  const rsi = flags.needRsi ? calcRSI(arr.close, 14) : EMPTY_F64;
  const rsiSignal = flags.needRsi ? calcEMA(rsi, 9) : EMPTY_F64;
  const stoch = flags.needStoch ? calcStochRSI(arr.close, 14, 14, 3, 3) : { k: EMPTY_F64, d: EMPTY_F64 };
  const macd = flags.needMacd ? calcMACD(arr.close, 12, 26, 9) : { macd: EMPTY_F64, signal: EMPTY_F64, hist: EMPTY_F64 };
  const { delta: cvdDelta, cvd } = flags.needCvd ? calcCVD(arr.volume, arr.takerBuy) : { delta: EMPTY_F64, cvd: EMPTY_F64 };
  const cvdEma = flags.needCvdEma ? calcEMA(cvd, 20) : EMPTY_F64;
  const rvol = flags.needVol ? calcRVOL(arr.volume, 20) : EMPTY_F64;
  const volSma20 = flags.needVolSma ? calcSMA(arr.volume, 20) : EMPTY_F64;
  const invFisher = flags.needInvFisher ? calcInverseFisherRSI(arr.close, 5, 9) : EMPTY_F64;
  const wt = flags.needWt ? calcWaveTrend(arr.high, arr.low, arr.close, 10, 21) : { wt1: EMPTY_F64, wt2: EMPTY_F64 };
  const sqz = flags.needSqz ? calcSqueezeMomentum(arr.high, arr.low, arr.close, 20) : { momentum: EMPTY_F64, squeezeOn: EMPTY_I8 };

  const macroBiasNorm = Math.max(-1, Math.min(1, (macroScoreRaw - 50) / 22));
  const smartFlow = flags.needSmartFlow
    ? computeSmartFlowOscillator(safeCandles, arr)
    : { series: [], currentFlow: 0, currentCmf: 0, currentMfi: 50, phase: 'NÖTR', lastSignal: null };
  const quantumTrend = flags.needQuantumTrend
    ? computeQuantumTrendOscillator(safeCandles, arr)
    : { series: [], currentWt1: 0, currentWt2: 0, squeezeActive: false, phase: 'NÖTR', lastSignal: null };
  const marketRegimeSub = flags.needMarketRegime ? computeMarketRegimeSeries(safeCandles, arr) : [];
  const compositeReversal = flags.needCompositeReversal
    ? computeCompositeReversalOscillator(safeCandles, arr, macroBiasNorm)
    : { series: [], currentComposite: 0, currentSignal: 0, zone: 'NÖTR', lastSignal: null };
  const qqeMod = flags.needQqeMod
    ? computeQQEMod(safeCandles, arr)
    : { series: [], currentQqeLine: 0, zone: 'NÖTR', lastSignal: null };
  const stcSummary = flags.needStc
    ? computeSchaffTrendCycle(safeCandles, arr)
    : { series: [], currentStc: 50, zone: 'NÖTR', lastSignal: null };

  const nqSuite =
    assessment?.nqSuite && !assessment.isPreview && assessment.nqSuite.kernelFusion.series.length === n
      ? assessment.nqSuite
      : flags.needNqSuite
      ? computeNqSuite(safeCandles, derivatives, assessment?.regime ?? 'RANGE', {
          macroBiasNorm,
          liquidityPulseScore: macro?.intelligence?.liquidityPulse?.score,
        })
      : ({
          kernelFusion: { series: [] },
          utFusionX: { series: [] },
          vectorTrend: { series: [] },
          structureAtlas: { series: [], events: [], currentPoc: null, currentVah: null, currentVal: null, nearestSupport: null, nearestResistance: null },
          compressionCorridor: { series: [], isSqueeze: false, squeezeBars: 0 },
          reversalMatrix: { series: [], currentBottomScore: 0, currentTopScore: 0, netBias: 0, currentSignal: null, zoneLabel: 'NÖTR' },
          flowPulse: { series: [], phase: 'NÖTR', flowScore: 0, imbalanceZ: 0, currentSignal: null },
          momentumVector: { series: [], currentM: 0, currentV: 0, phase: 'NÖTR', squeezeState: 'YOK' },
          divergenceGraph: { events: [], lastEvent: null },
          pressureRadar: { series: [], oiPriceRegime: 'NÖTR', fundingRatePct: null, completenessPct: 0, missingFields: [] },
          impulseCompression: { series: [], phase: 'NÖTR', currentComposite: 0, currentSignal: null },
          probabilityCompass: { series: [], isInsufficientSample: true, currentPNetWin: null, statusLabel: 'VERİ BEKLENİYOR', similarSamples: 0, regime: 'RANGE' },
          ichimokuFusion: { series: [], signals: [], stateLabel: 'NÖTR', trendBias: 'NÖTR' },
        } as unknown as ReturnType<typeof computeNqSuite>);

  const utNadarayaCombo = flags.needUtNadaraya
    ? assessment?.utNadarayaCombo &&
      !assessment.isPreview &&
      assessment.utNadarayaCombo.series.length === n
      ? assessment.utNadarayaCombo
      : computeUtNadarayaCombo({
          candles: safeCandles,
          arr,
          nwBandwidth,
          nwMultiplier,
          derivatives,
        })
    : null;

  const subPanelConfluence =
    assessment?.subPanelConfluence && !assessment.isPreview
      ? assessment.subPanelConfluence
      : flags.needSubConfluence
      ? computeSubPanelConfluence({
          candles: safeCandles,
          compositeReversal: compositeReversal as ReturnType<typeof computeCompositeReversalOscillator>,
          quantumTrend: quantumTrend as ReturnType<typeof computeQuantumTrendOscillator>,
          smartFlow: smartFlow as ReturnType<typeof computeSmartFlowOscillator>,
          qqeMod: qqeMod as ReturnType<typeof computeQQEMod>,
          stcSummary: stcSummary as ReturnType<typeof computeSchaffTrendCycle>,
          marketRegimeSub,
          macroBiasNorm,
          ichimokuFusion: nqSuite.ichimokuFusion,
          utNadarayaCombo,
        })
      : null;

  const classicCombo = flags.needClassicCombo
    ? computeClassicComboSuite(safeCandles, arr, macroScoreRaw)
    : null;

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
    cvdDelta,
    cvd,
    cvdEma,
    rvol,
    volSma20,
    invFisher,
    wt,
    sqz,
    smartFlow: smartFlow as ReturnType<typeof computeSmartFlowOscillator>,
    quantumTrend: quantumTrend as ReturnType<typeof computeQuantumTrendOscillator>,
    marketRegimeSub,
    compositeReversal: compositeReversal as ReturnType<typeof computeCompositeReversalOscillator>,
    qqeMod: qqeMod as ReturnType<typeof computeQQEMod>,
    stcSummary: stcSummary as ReturnType<typeof computeSchaffTrendCycle>,
    subPanelConfluence,
    nqSuite,
    classicCombo,
    utNadarayaCombo,
  };
}

interface ChartWorkspaceProps {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  ticker: Ticker24h | undefined;
  assessment: SignalAssessment | null;
  derivatives: DerivativesData | null;
  macro?: MacroData | null;
  onChain?: OnChainWhaleData | null;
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
  priceAlerts?: PriceAlertItem[];
  onAddPriceAlert?: (alert: PriceAlertItem) => void;
  onRemovePriceAlert?: (id: string) => void;
  mtfCandles?: Partial<Record<Timeframe, Candle[]>>;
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

function formatEditablePrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  if (price >= 1000) return price.toFixed(2);
  if (price >= 10) return price.toFixed(3);
  if (price >= 1) return price.toFixed(4);
  if (price >= 0.01) return price.toFixed(5);
  return price.toFixed(6);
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
  { key: 'RSI', label: 'RSI Pro Combo (RSI·EMA9·BB·Div·MACD)' },
  { key: 'STOCHRSI', label: 'StochRSI Combo (K/D·RSI·MACD)' },
  { key: 'MACD', label: 'MACD Combo (Sıfır·CMF·RVOL)' },
  { key: 'OBV_CVD', label: 'CVD Net Akış Combo (EMA20·CMF·Emilim)' },
  { key: 'WAVETREND', label: 'WaveTrend Combo (WT·MFI·MACD)' },
  { key: 'SQUEEZE', label: 'Squeeze Combo (TTM·ADX·RVOL)' },
  { key: 'VOLUME', label: 'Hacim + RVOL Combo (Taker·Emilim)' },
];

const OVERLAY_OPTIONS: {
  key: keyof OverlayConfig;
  label: string;
  desc: string;
  group: 'COMBO' | 'STRUCTURE' | 'TREND';
}[] = [
  {
    key: 'utNadaraya',
    label: 'UT + Nadaraya (Erken Tepe / Dip & AL / SAT)',
    desc: 'UT Bot + nedensel Nadaraya-Watson bandı birleşimi · büyük hacim tuzak korumalı erken dönüş ve net giriş noktaları',
    group: 'COMBO',
  },
  {
    key: 'nqIchimokuFusion',
    label: 'NQ-Ichimoku-Fusion (Kumo + TTM)',
    desc: 'Bulut kırılımı + LazyBear TTM Squeeze + QQE birleşik AL/SAT (ikincil)',
    group: 'COMBO',
  },
  {
    key: 'nqUtFusionX',
    label: 'NQ-UT Fusion X',
    desc: 'Çift ATR + Chandelier + hacim onaylı akıllı trend dönüşleri',
    group: 'COMBO',
  },
  {
    key: 'nqKernelFusion',
    label: 'NQ-KernelFusion PRO',
    desc: 'Adaptif çekirdek kanalı & aşırı uç Tepe/Dip geri dönüşleri',
    group: 'COMBO',
  },
  {
    key: 'markers',
    label: 'Kombinasyon Sinyal (AL/SAT/TEPE/DİP)',
    desc: 'Çoklu indikatör konsensüsü ile filtrelenmiş net AL, SAT, TEPE ve DİP',
    group: 'COMBO',
  },
  {
    key: 'tradePlan',
    label: 'İşlem Planı (SL / TP1 / TP2)',
    desc: 'Aktif sinyal için otomatik Stop Loss ve kâr alma çizgileri',
    group: 'COMBO',
  },
  {
    key: 'nqStructureAtlas',
    label: 'NQ-Structure & Liquidity Atlas',
    desc: 'Kurumsal POC, VAH/VAL, likidite süpürme (Sweep) ve BOS/CHoCH',
    group: 'STRUCTURE',
  },
  {
    key: 'nqCompressionCorridor',
    label: 'NQ-Compression Breakout Corridor',
    desc: 'Bollinger/Keltner sıkışma patlaması & sahte kırılım (Tuzak) tespiti',
    group: 'STRUCTURE',
  },
  {
    key: 'patternOverlay',
    label: '100+ Mum Formasyonları (PatternOverlay)',
    desc: 'Omuz-Baş-Omuz, Takoz, Bayrak, Çift Tepe/Dip formasyon çizimi',
    group: 'STRUCTURE',
  },
  {
    key: 'supportResistance',
    label: 'Destek / Direnç & Pivot Hafızası',
    desc: 'Çoklu temaslı dinamik destek, direnç ve pivot bölgeleri',
    group: 'STRUCTURE',
  },
  {
    key: 'obFvg',
    label: 'Order Block / FVG (SMC)',
    desc: 'Kurumsal emir blokları, fiyat boşlukları ve Breaker bölgeleri',
    group: 'STRUCTURE',
  },
  {
    key: 'trendlines',
    label: 'Otomatik Trend Çizgileri',
    desc: 'Pivot tepelerden ve diplerden çizilen dinamik kırılım çizgileri',
    group: 'STRUCTURE',
  },
  {
    key: 'fibonacci',
    label: 'AutoFib (Altın Cep & Hedef)',
    desc: 'Onaylı swing bacağına kilitli 0.618–0.786 düzeltme & 1.618 hedef',
    group: 'STRUCTURE',
  },
  {
    key: 'utBot',
    label: 'UT Bot (ATR İzleyen Stop)',
    desc: 'ATR tabanlı dinamik stop çizgisi ve trend takip sinyalleri',
    group: 'TREND',
  },
  {
    key: 'supertrend',
    label: 'Supertrend (Adaptif)',
    desc: 'Yön kırılımını ve ana taşıyıcı trend yönünü gösteren çizgi',
    group: 'TREND',
  },
  {
    key: 'nqVectorTrend',
    label: 'NQ-VectorTrend',
    desc: 'Hacim ağırlıklı geri çekilme koridoru ve trend eğimi',
    group: 'TREND',
  },
  {
    key: 'ichimoku',
    label: 'Ichimoku Kumo Bulutu',
    desc: 'Klasik Senkou Span A/B destek-direnç bulutu',
    group: 'TREND',
  },
  {
    key: 'nwEnvelope',
    label: 'Nadaraya-Watson Zarfı (Repaintsiz)',
    desc: 'Nedensel (sıfır repaint) kernel bantları ile aşırı alım/satım',
    group: 'TREND',
  },
  {
    key: 'hullSuite',
    label: 'Hull Suite (HMA 55)',
    desc: 'Düşük gecikmeli yumuşak trend yön çizgisi',
    group: 'TREND',
  },
  {
    key: 'sslHybrid',
    label: 'SSL Hybrid Kanalı',
    desc: 'Baseline ve üst/alt kanal kırılım filtresi',
    group: 'TREND',
  },
  {
    key: 'ema',
    label: 'EMA Seti (9 / 21 / 50 / 200)',
    desc: 'Kısa, orta ve uzun vadeli üstel hareketli ortalamalar',
    group: 'TREND',
  },
  {
    key: 'avwap',
    label: 'Oto Swing AVWAP',
    desc: 'Son ana tepe ve dipten demirlenen kurumsal ortalama maliyet',
    group: 'TREND',
  },
  {
    key: 'vwap',
    label: 'VWAP',
    desc: 'Hacim ağırlıklı günlük ortalama fiyat çizgisi',
    group: 'TREND',
  },
  {
    key: 'keltner',
    label: 'Keltner Kanalı + McGinley',
    desc: 'ATR bazlı volatilite kanalı ve dinamik McGinley eğrisi',
    group: 'TREND',
  },
  {
    key: 'bollinger',
    label: 'Bollinger Bantları',
    desc: '20 barlık standart sapma volatilite zarfı',
    group: 'TREND',
  },
  {
    key: 'volumeProfile',
    label: 'Hacim Profili (POC / VAH / VAL)',
    desc: 'En yoğun işlem bölgesi ve değer alanı sınırları',
    group: 'TREND',
  },
];

const OVERLAY_PRESETS: { label: 'Temiz' | 'Ajan' | 'Scalp' | 'Swing' | 'Pro'; keys: (keyof OverlayConfig)[] }[] = [
  { label: 'Temiz', keys: [] },
  {
    label: 'Ajan',
    keys: ['utNadaraya', 'supportResistance', 'trendlines', 'patternOverlay', 'tradePlan'],
  },
  {
    label: 'Scalp',
    keys: ['utNadaraya', 'markers', 'tradePlan', 'supportResistance', 'trendlines', 'nqCompressionCorridor'],
  },
  {
    label: 'Swing',
    keys: ['utNadaraya', 'supportResistance', 'fibonacci', 'trendlines', 'patternOverlay', 'tradePlan'],
  },
  {
    label: 'Pro',
    keys: [
      'utNadaraya',
      'markers',
      'tradePlan',
      'nqUtFusionX',
      'nqKernelFusion',
      'nqStructureAtlas',
      'supportResistance',
      'fibonacci',
      'trendlines',
      'patternOverlay',
    ],
  },
];

const AUTO_TF_OPT_KEY = 'nexus_qe_auto_tf_optimize_v1';

function buildAutoOverlaysForTimeframe(
  tf: Timeframe,
  rankings: TimeframeRankingsResult,
  base: OverlayConfig
): OverlayConfig {
  const next: OverlayConfig = { ...base };
  (Object.keys(next) as (keyof OverlayConfig)[]).forEach((k) => {
    next[k] = false;
  });

  // Always activate crisp top-efficiency structural & formation guidance
  next.patternOverlay = true;
  next.trendlines = true;
  next.supportResistance = true;
  next.markers = true;
  next.tradePlan = true;

  // Fibonacci excels from 15m upward, or on 1m/5m if ranked high
  const fibRank = rankings.overlayMap.fibonacci?.rank ?? 99;
  next.fibonacci = tf !== '1m' || fibRank <= 8;

  // Pick #1 combo engine for this timeframe & coin
  const comboKeys: (keyof OverlayConfig)[] = [
    'utNadaraya',
    'nqUtFusionX',
    'nqKernelFusion',
    'nqIchimokuFusion',
  ];
  const bestCombo =
    rankings.overlays.find((o) => comboKeys.includes(o.key))?.key ?? 'utNadaraya';
  next[bestCombo] = true;

  // Pick #1 trend / structure band for this timeframe & coin
  const trendKeys: (keyof OverlayConfig)[] = [
    'nqStructureAtlas',
    'nqCompressionCorridor',
    'supertrend',
    'utBot',
    'nqVectorTrend',
    'vwap',
    'ema',
    'avwap',
    'hullSuite',
  ];
  const bestTrend = rankings.overlays.find((o) => trendKeys.includes(o.key))?.key;
  if (bestTrend) {
    next[bestTrend] = true;
  }

  // Add #1 liquidity / profile layer if strong for this timeframe (avoid overlapping bestTrend)
  const liquidityKeys: (keyof OverlayConfig)[] = [
    'obFvg',
    'volumeProfile',
    'nqStructureAtlas',
    'nqCompressionCorridor',
  ];
  const bestLiq = rankings.overlays.find(
    (o) => liquidityKeys.includes(o.key) && !next[o.key]
  );
  if (bestLiq && (bestLiq.accuracyPct >= 72 || bestLiq.rank <= 7)) {
    next[bestLiq.key] = true;
  }

  return next;
}

export const ChartWorkspace: React.FC<ChartWorkspaceProps> = React.memo(({
  symbol,
  timeframe,
  candles,
  ticker,
  assessment,
  derivatives,
  macro,
  onChain,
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
  priceAlerts = [],
  onAddPriceAlert,
  onRemovePriceAlert,
  mtfCandles,
}) => {
  const [searchText, setSearchText] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [overlayMenuOpen, setOverlayMenuOpen] = useState(false);
  const [indicatorDrawerOpen, setIndicatorDrawerOpen] = useState(false);
  const [indicatorSearch, setIndicatorSearch] = useState('');
  const [indicatorCatFilter, setIndicatorCatFilter] = useState<'ALL' | 'TOP' | 'MOMENTUM' | 'FLOW' | 'CLASSIC'>('ALL');
  const [indicatorSlotTarget, setIndicatorSlotTarget] = useState<1 | 2>(1);
  const [layerGroupFilter, setLayerGroupFilter] = useState<'ALL' | 'TOP' | 'COMBO' | 'STRUCTURE' | 'TREND'>('ALL');
  const [layerSearchQuery, setLayerSearchQuery] = useState('');
  const [subPanelsHiddenByClean, setSubPanelsHiddenByClean] = useState(false);
  const [hasUndoSnapshot, setHasUndoSnapshot] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && Boolean(localStorage.getItem('nexus_qe_pre_clean_overlays_v1'));
    } catch {
      return false;
    }
  });
  const [algoInfoOpen, setAlgoInfoOpen] = useState(false);
  const [inspectedMarker, setInspectedMarker] = useState<ChartSignalMarker | null>(null);
  const [isYZoomed, setIsYZoomed] = useState(false);
  const [isScrolledBack, setIsScrolledBack] = useState(false);
  const [focusedEvidenceId, setFocusedEvidenceId] = useState<string | null>(null);
  const [showAllEvidence, setShowAllEvidence] = useState(false);
  const [selectedFormationIdx, setSelectedFormationIdx] = useState(0);
  const [inspectedFormation, setInspectedFormation] = useState<MultiCandleFormation | null>(null);
  const [forecastExpanded, setForecastExpanded] = useState(false);
  const [formationsExpanded, setFormationsExpanded] = useState(false);
  const [botOpen, setBotOpen] = useState(false);
  // K1–K5 toolbar shortcut: opens the combo panels and scrolls to them
  const [comboOpenReq, setComboOpenReq] = useState(0);
  const openComboPanels = useCallback(() => {
    setComboOpenReq((n) => n + 1);
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document.getElementById('kombo-k1-k5')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      )
    );
  }, []);
  const [botMessages, setBotMessages] = useState<AiBotChatMessage[]>([]);
  const [botInput, setBotInput] = useState('');
  const [botLoading, setBotLoading] = useState(false);
  const [botError, setBotError] = useState<string | null>(null);
  const [priceContextMenu, setPriceContextMenu] = useState<{
    x: number;
    y: number;
    price: number;
    draftPrice: string;
  } | null>(null);
  const [copiedPriceFlag, setCopiedPriceFlag] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [captureMode, setCaptureMode] = useState(false);
  const [captureOptions, setCaptureOptions] = useState<ChartCaptureOptions>({
    showSub1: true,
    showSub2: true,
    showGuideHeader: true,
  });
  const [autoOptimizeByTf, setAutoOptimizeByTf] = useState<boolean>(() => {
    try {
      if (typeof window === 'undefined') return true;
      const saved = localStorage.getItem(AUTO_TF_OPT_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const botScrollRef = useRef<HTMLDivElement | null>(null);
  const savedOverlaysRef = useRef<OverlayConfig | null>(null);

  const isCleanChart = useMemo(
    () => (Object.keys(overlays) as (keyof OverlayConfig)[]).every((k) => overlays[k] === false),
    [overlays]
  );

  const activeLayerCount = useMemo(
    () => (Object.keys(overlays) as (keyof OverlayConfig)[]).filter((k) => overlays[k]).length,
    [overlays]
  );

  const isProView = useMemo(
    () => activeLayerCount >= 8 || OVERLAY_PRESETS[4].keys.every((k) => overlays[k]),
    [activeLayerCount, overlays]
  );

  const applyPreset = (preset: (typeof OVERLAY_PRESETS)[number]) => {
    if (preset.label === 'Temiz') {
      if (!isCleanChart || !subPanelsHiddenByClean) {
        triggerCleanChart();
      }
      return;
    }
    setSubPanelsHiddenByClean(false);
    const next = { ...overlays };
    (Object.keys(next) as (keyof OverlayConfig)[]).forEach((ok) => {
      next[ok] = preset.keys.includes(ok);
    });
    onUpdateOverlays(next);
  };

  const triggerCleanChart = () => {
    const PRE_CLEAN_KEY = 'nexus_qe_pre_clean_overlays_v1';
    if (!isCleanChart) {
      savedOverlaysRef.current = { ...overlays };
      setHasUndoSnapshot(true);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(PRE_CLEAN_KEY, JSON.stringify(overlays));
        } catch {
          // Ignore storage quota errors
        }
      }
      const cleanNext = { ...overlays };
      (Object.keys(cleanNext) as (keyof OverlayConfig)[]).forEach((k) => {
        cleanNext[k] = false;
      });
      setInspectedFormation(null);
      setInspectedMarker(null);
      setFocusedEvidenceId(null);
      onUpdateOverlays(cleanNext);
    }
    setSubPanelsHiddenByClean(true);
  };

  const handleUndoCleanChart = () => {
    const PRE_CLEAN_KEY = 'nexus_qe_pre_clean_overlays_v1';
    setSubPanelsHiddenByClean(false);
    let restore: OverlayConfig | null = savedOverlaysRef.current;
    if (!restore && typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(PRE_CLEAN_KEY);
        if (raw) restore = JSON.parse(raw) as OverlayConfig;
      } catch {
        restore = null;
      }
    }
    const hasRestoreContent =
      restore &&
      (Object.keys(restore) as (keyof OverlayConfig)[]).some((k) => Boolean(restore?.[k]));
    if (restore && hasRestoreContent) {
      onUpdateOverlays({ ...overlays, ...restore });
    } else if (isCleanChart) {
      onUpdateOverlays({
        ...overlays,
        markers: true,
        tradePlan: true,
        supportResistance: true,
        trendlines: true,
        patternOverlay: true,
      });
    }
  };

  const toggleCleanChart = () => {
    if (isCleanChart && subPanelsHiddenByClean) {
      handleUndoCleanChart();
    } else {
      triggerCleanChart();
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
  const katmanlarPanelRef = useRef<HTMLDivElement | null>(null);
  const indicatorBoxRef = useRef<HTMLDivElement | null>(null);
  const fsIndicatorBoxRef = useRef<HTMLDivElement | null>(null);
  const indicatorDrawerRef = useRef<HTMLDivElement | null>(null);
  const mainChartWrapperRef = useRef<HTMLDivElement | null>(null);
  const priceMenuRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);
  const enteredNativeFsRef = useRef(false);
  const mainContainerRef = useRef<HTMLDivElement | null>(null);
  const geoPrimitiveRef = useRef<NexusAutoGeoPrimitive | null>(null);
  const sub1ContainerRef = useRef<HTMLDivElement | null>(null);
  const sub2ContainerRef = useRef<HTMLDivElement | null>(null);

  const mainChartRef = useRef<IChartApi | null>(null);
  const sub1ChartRef = useRef<IChartApi | null>(null);
  const sub2ChartRef = useRef<IChartApi | null>(null);
  const sub1ReadyRef = useRef(false);
  const sub2ReadyRef = useRef(false);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const syncLockRef = useRef(false);
  const manualYZoomRef = useRef(false);
  const historyRequestedRef = useRef(false);
  const viewportKeyRef = useRef<string>('');
  const initialRangeAppliedRef = useRef(false);
  const lastRangeProgrammaticAtRef = useRef(0);
  const userScrolledHistoryRef = useRef(false);
  const userInteractedSinceOpenRef = useRef(false);
  const programmaticSyncUntilRef = useRef(new WeakMap<IChartApi, number>());
  const unifiedRightAxisWidthRef = useRef(76);
  const isPinchingRef = useRef(false);
  const pinchAnchorAtLiveEdgeRef = useRef(false);
  const pinchRightOffsetRef = useRef(6);
  const pinchReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCandleDataKeyRef = useRef('');
  const lastVolumeDataKeyRef = useRef('');
  const prevIndicatorSigRef = useRef('');
  const prevCandlesMetaRef = useRef<{ viewportKey: string; count: number; firstTime: number; lastTime: number } | null>(null);
  const chartAreaHoveredRef = useRef(false);
  const canonicalLogicalRangeRef = useRef<LogicalRange | null>(null);
  const lastAutoAppliedKeyRef = useRef<string>('');
  const userClosedSub2ForKeyRef = useRef<string | null>(null);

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

  // Lock background page scroll while fullscreen or clean capture mode is active so background tabs never shift
  useEffect(() => {
    if (!isFullscreenLayout && !captureMode) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [isFullscreenLayout, captureMode]);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(AUTO_TF_OPT_KEY, autoOptimizeByTf ? '1' : '0');
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [autoOptimizeByTf]);

  // Reset inspected marker/formation and viewport anchor cleanly on symbol/timeframe change
  useEffect(() => {
    if (viewportSettleTimerRef.current) {
      clearTimeout(viewportSettleTimerRef.current);
      viewportSettleTimerRef.current = null;
    }
    initialRangeAppliedRef.current = false;
    userScrolledHistoryRef.current = false;
    userInteractedSinceOpenRef.current = false;
    historyRequestedRef.current = false;
    isPinchingRef.current = false;
    pinchAnchorAtLiveEdgeRef.current = false;
    manualYZoomRef.current = false;
    canonicalLogicalRangeRef.current = null;
    viewportKeyRef.current = '';
    prevCandlesMetaRef.current = null;
    lastFullRenderRef.current = '';
    lastRangeProgrammaticAtRef.current = Date.now();
    if (autoOptimizeByTf) {
      setSubPanelsHiddenByClean(false);
    }
    setIsScrolledBack(false);
    setIsYZoomed(false);
    setInspectedMarker(null);
    setInspectedFormation(null);
    setSelectedFormationIdx(0);
    setPriceContextMenu(null);
  }, [symbol, timeframe]);

  useEffect(() => {
    if (!isLandscapeMobile && autoLandscapeDismissed) {
      setAutoLandscapeDismissed(false);
    }
  }, [isLandscapeMobile, autoLandscapeDismissed]);

  useEffect(() => {
    if (!searchOpen && !overlayMenuOpen && !indicatorDrawerOpen && !priceContextMenu && !captureMode) return;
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
        !fsOverlayBoxRef.current?.contains(target) &&
        !katmanlarPanelRef.current?.contains(target) &&
        !mainChartWrapperRef.current?.contains(target)
      ) {
        setOverlayMenuOpen(false);
      }
      if (
        indicatorDrawerOpen &&
        !indicatorBoxRef.current?.contains(target) &&
        !fsIndicatorBoxRef.current?.contains(target) &&
        !indicatorDrawerRef.current?.contains(target) &&
        !mainChartWrapperRef.current?.contains(target)
      ) {
        setIndicatorDrawerOpen(false);
      }
      if (priceContextMenu && !priceMenuRef.current?.contains(target)) {
        setPriceContextMenu(null);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setSearchOpen(false);
        setOverlayMenuOpen(false);
        setIndicatorDrawerOpen(false);
        setPriceContextMenu(null);
        setCaptureMode(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [searchOpen, overlayMenuOpen, indicatorDrawerOpen, priceContextMenu, captureMode]);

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

  const applySyncedLogicalRange = (
    nextFrom: number,
    nextTo: number,
    nearLiveEdge: boolean
  ) => {
    const mainChart = mainChartRef.current;
    const totalBars = latestPropsRef.current.safeCandles.length;
    if (!mainChart || totalBars === 0) return null;
    try {
      const bounded = clampRangeBounds(
        { from: nextFrom, to: nextTo } as unknown as LogicalRange,
        totalBars
      );
      canonicalLogicalRangeRef.current = bounded;
      syncLockRef.current = true;
      lastRangeProgrammaticAtRef.current = Date.now();
      markProgrammaticSync(mainChart, 450);
      markProgrammaticSync(sub1ChartRef.current, 450);
      markProgrammaticSync(sub2ChartRef.current, 450);
      try {
        mainChart.timeScale().setVisibleLogicalRange(bounded);
        if (sub1ChartRef.current && sub1ReadyRef.current) {
          sub1ChartRef.current.timeScale().setVisibleLogicalRange(bounded);
        }
        if (sub2ChartRef.current && sub2ReadyRef.current) {
          sub2ChartRef.current.timeScale().setVisibleLogicalRange(bounded);
        }
      } finally {
        syncLockRef.current = false;
      }
      if (nearLiveEdge || bounded.to >= totalBars - 6) {
        userScrolledHistoryRef.current = false;
        setIsScrolledBack(false);
      } else {
        const scrolledIntoPast = bounded.to < totalBars - 8;
        userScrolledHistoryRef.current = scrolledIntoPast;
        setIsScrolledBack(scrolledIntoPast);
      }
      if (
        bounded.from < 12 &&
        totalBars >= 80 &&
        !historyRequestedRef.current &&
        !latestPropsRef.current.loadingHistory
      ) {
        historyRequestedRef.current = true;
        latestPropsRef.current.onLoadMoreHistory();
      }
      return bounded;
    } catch {
      return null;
    }
  };

  const zoomHorizontalRange = (direction: 'in' | 'out') => {
    const mainChart = mainChartRef.current;
    const totalBars = latestPropsRef.current.safeCandles.length;
    if (!mainChart || totalBars === 0) return;
    userInteractedSinceOpenRef.current = true;
    try {
      const curRange = mainChart.timeScale().getVisibleLogicalRange();
      const fallbackTo = totalBars + 6;
      const fallbackFrom = Math.max(-2, totalBars - Math.min(110, Math.max(45, totalBars)));
      const curFrom = curRange ? Number(curRange.from) : fallbackFrom;
      const curTo = curRange ? Number(curRange.to) : fallbackTo;
      const curSpan = Math.max(12, curTo - curFrom);
      const nextSpan =
        direction === 'in'
          ? Math.max(16, Math.round(curSpan * 0.76))
          : Math.min(Math.max(60, totalBars + 8), Math.min(500, Math.round(curSpan * 1.32)));

      const nearLiveEdge = !userScrolledHistoryRef.current || curTo >= totalBars - 6;
      let nextFrom: number;
      let nextTo: number;
      if (nearLiveEdge) {
        nextTo = totalBars + 6;
        nextFrom = nextTo - nextSpan;
      } else {
        const center = (curFrom + curTo) / 2;
        nextFrom = center - nextSpan / 2;
        nextTo = center + nextSpan / 2;
      }
      applySyncedLogicalRange(nextFrom, nextTo, nearLiveEdge);
    } catch {
      // ignore transient chart zoom errors
    }
  };

  const panHorizontalBars = (deltaBars: number) => {
    const mainChart = mainChartRef.current;
    const totalBars = latestPropsRef.current.safeCandles.length;
    if (!mainChart || totalBars === 0 || !Number.isFinite(deltaBars) || deltaBars === 0) return;
    userInteractedSinceOpenRef.current = true;
    try {
      const curRange = mainChart.timeScale().getVisibleLogicalRange();
      const fallbackTo = totalBars + 6;
      const fallbackFrom = Math.max(-2, totalBars - Math.min(110, Math.max(45, totalBars)));
      const curFrom = curRange ? Number(curRange.from) : fallbackFrom;
      const curTo = curRange ? Number(curRange.to) : fallbackTo;
      const nextFrom = curFrom + deltaBars;
      const nextTo = curTo + deltaBars;
      applySyncedLogicalRange(nextFrom, nextTo, nextTo >= totalBars - 6);
    } catch {
      // ignore transient chart pan errors
    }
  };

  const jumpToLatestCandle = () => {
    const mainChart = mainChartRef.current;
    const totalBars = latestPropsRef.current.safeCandles.length;
    if (!mainChart || totalBars === 0) return;
    try {
      const curRange = mainChart.timeScale().getVisibleLogicalRange();
      const span = curRange ? Math.max(35, Math.min(240, curRange.to - curRange.from)) : 110;
      if (totalBars > span) {
        applySyncedLogicalRange(Math.max(-2, totalBars - span), totalBars + 6, true);
      } else {
        syncLockRef.current = true;
        lastRangeProgrammaticAtRef.current = Date.now();
        markProgrammaticSync(mainChart, 450);
        markProgrammaticSync(sub1ChartRef.current, 450);
        markProgrammaticSync(sub2ChartRef.current, 450);
        try {
          mainChart.timeScale().fitContent();
          if (sub1ChartRef.current && sub1ReadyRef.current) sub1ChartRef.current.timeScale().fitContent();
          if (sub2ChartRef.current && sub2ReadyRef.current) sub2ChartRef.current.timeScale().fitContent();
        } finally {
          syncLockRef.current = false;
        }
        userScrolledHistoryRef.current = false;
        setIsScrolledBack(false);
      }
    } catch {
      // ignore transient errors
    }
  };

  const resetChartView = () => {
    try {
      mainChartRef.current?.priceScale('right').applyOptions({ autoScale: true });
      manualYZoomRef.current = false;
      setIsYZoomed(false);
    } catch {
      // ignore if chart disposed
    }
    const totalBars = latestPropsRef.current.safeCandles.length;
    if (totalBars === 0) return;
    const defaultSpan = viewport.width < 640 ? 72 : 110;
    if (totalBars > defaultSpan) {
      applySyncedLogicalRange(totalBars - defaultSpan, totalBars + 6, true);
    } else {
      jumpToLatestCandle();
    }
  };

  // TradingView PC keyboard navigation (Arrow pan/zoom, +/- zoom, End latest candle, Alt+R reset view)
  useEffect(() => {
    const onChartKeyDown = (ev: KeyboardEvent) => {
      if (
        searchOpen ||
        overlayMenuOpen ||
        indicatorDrawerOpen ||
        algoInfoOpen ||
        shareModalOpen ||
        Boolean(priceContextMenu)
      ) {
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      const targetEl = ev.target as HTMLElement | null;
      const isEditable = (el: HTMLElement | null) =>
        Boolean(
          el &&
            (el.tagName === 'INPUT' ||
              el.tagName === 'TEXTAREA' ||
              el.tagName === 'SELECT' ||
              el.isContentEditable)
        );
      if (isEditable(activeEl) || isEditable(targetEl)) return;

      const chartActive =
        chartAreaHoveredRef.current ||
        Boolean(activeEl && workspaceRef.current?.contains(activeEl));
      if (!chartActive) return;

      const mainChart = mainChartRef.current;
      if (!mainChart) return;
      const curRange = mainChart.timeScale().getVisibleLogicalRange();
      const span = curRange ? Math.max(16, curRange.to - curRange.from) : 90;

      if (ev.altKey && ev.key.toLowerCase() === 'r') {
        ev.preventDefault();
        resetChartView();
        return;
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;

      if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        const step = Math.max(3, Math.round(span * (ev.shiftKey ? 0.3 : 0.08)));
        panHorizontalBars(-step);
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        const step = Math.max(3, Math.round(span * (ev.shiftKey ? 0.3 : 0.08)));
        panHorizontalBars(step);
      } else if (ev.key === 'ArrowUp' || ev.key === '+' || ev.key === '=') {
        ev.preventDefault();
        zoomHorizontalRange('in');
      } else if (ev.key === 'ArrowDown' || ev.key === '-' || ev.key === '_') {
        ev.preventDefault();
        zoomHorizontalRange('out');
      } else if (ev.key === 'End') {
        ev.preventDefault();
        jumpToLatestCandle();
      }
    };

    window.addEventListener('keydown', onChartKeyDown);
    return () => window.removeEventListener('keydown', onChartKeyDown);
  }, [
    searchOpen,
    overlayMenuOpen,
    indicatorDrawerOpen,
    algoInfoOpen,
    shareModalOpen,
    priceContextMenu,
    viewport.width,
  ]);

  const getChartHeights = () => {
    const vw = viewport.width;
    const vh = viewport.height;
    if (captureMode) {
      const hasSub1 = captureOptions.showSub1;
      const hasSub2 = Boolean(subPanel2) && captureOptions.showSub2;
      const reserve =
        (captureOptions.showGuideHeader ? 54 : 38) +
        (hasSub1 ? 30 : 0) +
        (hasSub2 ? 30 : 0) +
        18;
      const avail = Math.max(260, vh - reserve);
      if (hasSub1 && hasSub2) {
        return {
          mainH: Math.max(190, Math.round(avail * 0.50)),
          sub1H: Math.max(115, Math.round(avail * 0.25)),
          sub2H: Math.max(115, Math.round(avail * 0.25)),
        };
      }
      if (hasSub1 || hasSub2) {
        return {
          mainH: Math.max(220, Math.round(avail * 0.64)),
          sub1H: hasSub1 ? Math.max(130, Math.round(avail * 0.36)) : 140,
          sub2H: hasSub2 ? Math.max(130, Math.round(avail * 0.36)) : 140,
        };
      }
      return {
        mainH: Math.max(280, avail),
        sub1H: 140,
        sub2H: 140,
      };
    }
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
      if (overlayMenuOpen && vw < 768) {
        return {
          mainH: Math.max(200, Math.round((vh - 104) * 0.42)),
          sub1H: Math.max(130, Math.round((vh - 104) * 0.24)),
          sub2H: Math.max(125, Math.round((vh - 104) * 0.20)),
        };
      }
      return {
        mainH: Math.max(290, Math.round((vh - 104) * (subPanel2 ? 0.50 : 0.60))),
        sub1H: Math.max(165, Math.round((vh - 104) * (subPanel2 ? 0.24 : 0.33))),
        sub2H: Math.max(160, Math.round((vh - 104) * 0.24)),
      };
    }
    if (vw < 640) {
      return {
        mainH: Math.min(370, Math.max(255, Math.round(vh * (overlayMenuOpen ? 0.36 : 0.43)))),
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
    symbol,
    timeframe,
    subPanel1,
    subPanel2,
    isCleanChart,
    onLoadMoreHistory,
    loadingHistory,
    overlays,
    safeCandles: [] as Candle[],
    autoGeometry: null as AutoChartGeometry | null,
    isDark: theme === 'dark',
    focusedEvidenceId: null as string | null,
    selectedFormationId: null as string | null,
    ichimokuSignals: [] as ChartSignalMarker[],
    utNadarayaSignals: [] as ChartSignalMarker[],
  });
  latestPropsRef.current.assessment = assessment;
  latestPropsRef.current.symbol = symbol;
  latestPropsRef.current.timeframe = timeframe;
  latestPropsRef.current.subPanel1 = subPanel1;
  latestPropsRef.current.subPanel2 = subPanel2;
  latestPropsRef.current.isCleanChart = isCleanChart;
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
    ichiKijun?: ISeriesApi<'Line'>;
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
    utNwUpper?: ISeriesApi<'Line'>;
    utNwMid?: ISeriesApi<'Line'>;
    utNwLower?: ISeriesApi<'Line'>;
    utNwStopBull?: ISeriesApi<'Line'>;
    utNwStopBear?: ISeriesApi<'Line'>;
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
  const lastFullRenderRef = useRef<string>('');
  const lastRenderedCandleTimeRef = useRef<number>(-Infinity);
  const lastRenderedFirstTimeRef = useRef<number>(-Infinity);
  const lastRenderedPrevCloseRef = useRef<number>(-Infinity);
  const hiddenClearedLinesRef = useRef<Set<string>>(new Set());
  const lastPriceFormatKeyRef = useRef<string>('');
  const closedOverlayCacheRef = useRef<{ key: string; value: ReturnType<typeof buildChartOverlays> } | null>(null);
  const closedGeoRef = useRef<{ key: string; candles: Candle[] }>({ key: '', candles: [] });

  const filteredSymbols = useMemo(() => {
    const q = searchText.trim().toUpperCase();
    if (!q) return allSymbols.slice(0, 20);
    return allSymbols.filter((s) => s.includes(q)).slice(0, 20);
  }, [allSymbols, searchText]);

  const isDark = theme === 'dark';

  const prevSafeInputRef = useRef<{
    len: number;
    firstTime: number;
    penultTime: number;
    penultClose: number;
    penultNormTime: number;
    out: Candle[];
  } | null>(null);

  // Ensure strictly finite, integer-second, geometrically valid (high >= max(o,c), low <= min(o,c)) & ascending candles
  const safeCandles = useMemo(() => {
    const n = candles.length;
    const prev = prevSafeInputRef.current;
    if (
      prev &&
      n >= 2 &&
      n === prev.len &&
      n === prev.out.length &&
      candles[0]?.time === prev.firstTime &&
      candles[n - 2]?.time === prev.penultTime &&
      candles[n - 2]?.close === prev.penultClose
    ) {
      const c = candles[n - 1];
      const t = Number.isFinite(c.time) ? Math.trunc(c.time) : NaN;
      if (
        Number.isFinite(t) &&
        t > 0 &&
        t > prev.penultNormTime &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        Number.isFinite(c.volume) &&
        c.open > 0 &&
        c.high > 0 &&
        c.low > 0 &&
        c.close > 0
      ) {
        const normLast: Candle = {
          ...c,
          time: t,
          high: Math.max(c.open, c.high, c.close),
          low: Math.min(c.open, c.low, c.close),
          volume: Math.max(0, c.volume),
        };
        const out = prev.out.slice(0, -1);
        out.push(normLast);
        prevSafeInputRef.current = { ...prev, out };
        return out;
      }
    }

    const out: Candle[] = [];
    let lastTime = -Infinity;
    for (const c of candles) {
      const t = Number.isFinite(c.time) ? Math.trunc(c.time) : NaN;
      if (
        Number.isFinite(t) &&
        t > 0 &&
        t > lastTime &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        Number.isFinite(c.volume) &&
        c.open > 0 &&
        c.high > 0 &&
        c.low > 0 &&
        c.close > 0
      ) {
        const fixedHigh = Math.max(c.open, c.high, c.close);
        const fixedLow = Math.min(c.open, c.low, c.close);
        out.push({
          ...c,
          time: t,
          high: fixedHigh,
          low: fixedLow,
          volume: Math.max(0, c.volume),
        });
        lastTime = t;
      }
    }
    if (n >= 2 && out.length === n) {
      prevSafeInputRef.current = {
        len: n,
        firstTime: candles[0].time,
        penultTime: candles[n - 2].time,
        penultClose: candles[n - 2].close,
        penultNormTime: out[out.length - 2].time,
        out,
      };
    } else {
      prevSafeInputRef.current = null;
    }
    return out;
  }, [candles]);

  // Stabilized closed-bar candle array so heavy pattern/geometry detection never re-runs on intra-bar live ticks
  const closedGeoCandles = useMemo(() => {
    const n = safeCandles.length;
    const last = n > 0 ? safeCandles[n - 1] : null;
    const prev = n > 1 ? safeCandles[n - 2] : null;
    const lastClosedTime = last?.isClosed ? last.time : (prev?.time ?? 0);
    const key = `${symbol}|${timeframe}|${n}|${safeCandles[0]?.time ?? 0}|${last?.time ?? 0}|${lastClosedTime}|${last?.isClosed ? 1 : 0}`;
    if (closedGeoRef.current.key === key) {
      return closedGeoRef.current.candles;
    }
    closedGeoRef.current = { key, candles: safeCandles };
    return safeCandles;
  }, [safeCandles, symbol, timeframe]);

  // Compute chart indicator overlays lazily & cache across intra-bar ticks
  const computedOverlays = useMemo(() => {
    const n = safeCandles.length;
    if (n < 10) return null;

    const showOverlays = !isCleanChart;
    const p1 = subPanel1;
    const p2 = subPanel2;
    const hasPanel = (p: SubPanelType) => p1 === p || p2 === p;

    const needNw = showOverlays && overlays.nwEnvelope;
    const needEmaAll = showOverlays && overlays.ema;
    const needEma = needEmaAll || (showOverlays && overlays.utBot && (overlays.markers || overlays.nqUtFusionX || overlays.nqIchimokuFusion));
    const needSt = showOverlays && (overlays.supertrend || (overlays.utBot && (overlays.markers || overlays.nqUtFusionX || overlays.nqIchimokuFusion)));
    const needUt = showOverlays && overlays.utBot;
    const needHull = showOverlays && overlays.hullSuite;
    const needSsl = showOverlays && overlays.sslHybrid;
    const needAvwap = showOverlays && overlays.avwap;
    const needKc = showOverlays && overlays.keltner;
    const needBb = showOverlays && overlays.bollinger;
    const needIchi = showOverlays && (overlays.ichimoku || overlays.nqIchimokuFusion);
    const needVwap = showOverlays && overlays.vwap;
    const needUtNadaraya = showOverlays && overlays.utNadaraya;

    const needRsi = hasPanel('RSI');
    const needStoch = hasPanel('STOCHRSI') || hasPanel('BUB3');
    const needMacd = hasPanel('MACD') || hasPanel('BUB3');
    const needCvd = hasPanel('OBV_CVD') || hasPanel('NEXUS_POWER');
    const needCvdEma = hasPanel('OBV_CVD');
    const needVol = hasPanel('VOLUME') || (showOverlays && overlays.utBot && (overlays.markers || overlays.nqUtFusionX || overlays.nqIchimokuFusion));
    const needVolSma = hasPanel('VOLUME') || hasPanel('NEXUS_POWER');
    const needInvFisher = hasPanel('NEXUS_POWER') || hasPanel('BUB3');
    const needWt = hasPanel('WAVETREND') || hasPanel('NEXUS_POWER') || (showOverlays && overlays.markers);
    const needSqz = hasPanel('SQUEEZE') || (showOverlays && overlays.utBot && (overlays.markers || overlays.nqUtFusionX || overlays.nqIchimokuFusion));

    const needNqSuite =
      (showOverlays &&
        (overlays.markers ||
          overlays.nqKernelFusion ||
          overlays.nqUtFusionX ||
          overlays.nqVectorTrend ||
          overlays.nqStructureAtlas ||
          overlays.nqCompressionCorridor ||
          overlays.nqIchimokuFusion)) ||
      hasPanel('NQ_REVERSAL_MATRIX') ||
      hasPanel('NQ_FLOW_PULSE') ||
      hasPanel('NQ_MOMENTUM_VECTOR') ||
      hasPanel('NQ_DIVERGENCE_GRAPH') ||
      hasPanel('NQ_PRESSURE_RADAR') ||
      hasPanel('NQ_IMPULSE_COMPRESSION') ||
      hasPanel('NQ_PROBABILITY_COMPASS');

    const needSubConfluence = Boolean((needNqSuite || needUtNadaraya) && (!assessment?.subPanelConfluence || assessment.isPreview));
    const needSmartFlow = hasPanel('SMART_FLOW') || needSubConfluence;
    const needQuantumTrend = hasPanel('QUANTUM_TREND') || needSubConfluence;
    const needMarketRegime = hasPanel('MARKET_REGIME') || needSubConfluence;
    const needCompositeReversal = hasPanel('COMPOSITE_REVERSAL') || (showOverlays && overlays.markers) || needSubConfluence;
    const needQqeMod = hasPanel('QQE_MOD') || needSubConfluence;
    const needStc = hasPanel('STC') || needSubConfluence;
    const needClassicCombo =
      hasPanel('RSI') ||
      hasPanel('STOCHRSI') ||
      hasPanel('MACD') ||
      hasPanel('OBV_CVD') ||
      hasPanel('WAVETREND') ||
      hasPanel('SQUEEZE') ||
      hasPanel('VOLUME') ||
      hasPanel('MARKET_REGIME');

    const macroScoreRaw = assessment?.macroImpact?.macroScore ?? macro?.intelligence?.macroScore ?? 50;
    const lastCandle = safeCandles[n - 1];
    const prevCandle = safeCandles[n - 2];
    const lastClosedTime = lastCandle?.isClosed ? lastCandle.time : (prevCandle?.time ?? 0);

    const activeMask =
      (needNw ? 1 : 0) |
      ((needEma ? 1 : 0) << 1) |
      ((needEmaAll ? 1 : 0) << 2) |
      ((needSt ? 1 : 0) << 3) |
      ((needUt ? 1 : 0) << 4) |
      ((needHull ? 1 : 0) << 5) |
      ((needSsl ? 1 : 0) << 6) |
      ((needAvwap ? 1 : 0) << 7) |
      ((needKc ? 1 : 0) << 8) |
      ((needBb ? 1 : 0) << 9) |
      ((needIchi ? 1 : 0) << 10) |
      ((needVwap ? 1 : 0) << 11) |
      ((needRsi ? 1 : 0) << 12) |
      ((needStoch ? 1 : 0) << 13) |
      ((needMacd ? 1 : 0) << 14) |
      ((needCvd ? 1 : 0) << 15) |
      ((needCvdEma ? 1 : 0) << 16) |
      ((needVol ? 1 : 0) << 17) |
      ((needVolSma ? 1 : 0) << 18) |
      ((needInvFisher ? 1 : 0) << 19) |
      ((needWt ? 1 : 0) << 20) |
      ((needSqz ? 1 : 0) << 21) |
      ((needSmartFlow ? 1 : 0) << 22) |
      ((needQuantumTrend ? 1 : 0) << 23) |
      ((needMarketRegime ? 1 : 0) << 24) |
      ((needCompositeReversal ? 1 : 0) << 25) |
      ((needQqeMod ? 1 : 0) << 26) |
      ((needStc ? 1 : 0) << 27) |
      ((needNqSuite ? 1 : 0) << 28) |
      ((needSubConfluence ? 1 : 0) << 29) |
      ((needUtNadaraya ? 1 : 0) << 30);

    const cacheKey = `${symbol}|${timeframe}|${n}|${safeCandles[0]?.time ?? 0}|${lastCandle?.time ?? 0}|${lastClosedTime}|${lastCandle?.isClosed ? 1 : 0}|${indicatorParams.nwBandwidth}|${indicatorParams.nwMultiplier}|${Math.round(macroScoreRaw)}|${activeMask}|${needClassicCombo ? 1 : 0}|${assessment?.timestamp ?? 0}`;
    if (closedOverlayCacheRef.current?.key === cacheKey) {
      return closedOverlayCacheRef.current.value;
    }

    const result = buildChartOverlays(
      safeCandles,
      indicatorParams.nwBandwidth,
      indicatorParams.nwMultiplier,
      macroScoreRaw,
      derivatives,
      assessment,
      macro,
      {
        needNw,
        needEma,
        needEmaAll,
        needSt,
        needUt,
        needHull,
        needSsl,
        needAvwap,
        needKc,
        needBb,
        needIchi,
        needVwap,
        needRsi,
        needStoch,
        needMacd,
        needCvd,
        needCvdEma,
        needVol,
        needVolSma,
        needInvFisher,
        needWt,
        needSqz,
        needSmartFlow,
        needQuantumTrend,
        needMarketRegime,
        needCompositeReversal,
        needQqeMod,
        needStc,
        needNqSuite,
        needSubConfluence,
        needClassicCombo,
        needUtNadaraya,
      }
    );

    closedOverlayCacheRef.current = { key: cacheKey, value: result };
    return result;
  }, [
    symbol,
    timeframe,
    safeCandles,
    indicatorParams.nwBandwidth,
    indicatorParams.nwMultiplier,
    derivatives,
    assessment,
    macro,
    isCleanChart,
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
    overlays.nqIchimokuFusion,
    overlays.utNadaraya,
    overlays.vwap,
    overlays.markers,
    overlays.nqKernelFusion,
    overlays.nqUtFusionX,
    overlays.nqVectorTrend,
    overlays.nqStructureAtlas,
    overlays.nqCompressionCorridor,
    subPanel1,
    subPanel2,
  ]);

  const autoGeometry = useMemo<AutoChartGeometry | null>(() => {
    if (closedGeoCandles.length < 35) return null;
    return computeAutoChartGeometry(
      closedGeoCandles,
      timeframe,
      assessment,
      computedOverlays?.subPanelConfluence ?? assessment?.subPanelConfluence ?? null,
      mtfCandles
    );
  }, [closedGeoCandles, timeframe, assessment, computedOverlays?.subPanelConfluence, mtfCandles]);

  const selectedFormationId = useMemo(() => {
    const list = autoGeometry?.formations;
    if (!list || list.length === 0) return null;
    const safeIdx = Math.min(selectedFormationIdx, list.length - 1);
    return list[safeIdx]?.id ?? null;
  }, [autoGeometry, selectedFormationIdx]);

  const tfRankings = useMemo(
    () =>
      computeTimeframeRankings(
        closedGeoCandles,
        timeframe,
        computedOverlays?.utNadarayaCombo ?? assessment?.utNadarayaCombo ?? null
      ),
    [closedGeoCandles, timeframe, computedOverlays?.utNadarayaCombo, assessment?.utNadarayaCombo]
  );

  const sortedSubPanelOptions = useMemo(() => {
    return [...SUB_PANEL_OPTIONS]
      .map((opt) => {
        const meta = tfRankings.subPanelMap[opt.key];
        return {
          ...opt,
          accuracyPct: meta?.accuracyPct ?? 65,
          rank: meta?.rank ?? 99,
          isTopForTf: meta?.isTopForTf ?? false,
        };
      })
      .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : b.accuracyPct - a.accuracyPct));
  }, [tfRankings]);

  const sortedOverlayOptions = useMemo(() => {
    return [...OVERLAY_OPTIONS]
      .map((opt) => {
        const meta = tfRankings.overlayMap[opt.key];
        return {
          ...opt,
          accuracyPct: meta?.accuracyPct ?? 65,
          rank: meta?.rank ?? 99,
          isTopForTf: meta?.isTopForTf ?? false,
        };
      })
      .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : b.accuracyPct - a.accuracyPct));
  }, [tfRankings]);

  // Automatically select highest-efficiency sub-panels, overlays & best formation on timeframe/coin change
  useEffect(() => {
    if (!autoOptimizeByTf) return;
    if (isCleanChart && subPanelsHiddenByClean) return;
    const n = closedGeoCandles.length;
    if (n < 35) return;

    const barStepSec = n >= 2 ? Math.round(closedGeoCandles[n - 1].time - closedGeoCandles[n - 2].time) : 0;
    const expectedStepSec = getIntervalSeconds(timeframe);
    const isStaleTf =
      n >= 2 && Math.abs(barStepSec - expectedStepSec) > Math.max(10, expectedStepSec * 0.45);
    if (isStaleTf) return;

    const autoKey = `${symbol}|${timeframe}`;
    if (lastAutoAppliedKeyRef.current === autoKey) return;
    lastAutoAppliedKeyRef.current = autoKey;

    const best1 = tfRankings.subPanels[0]?.key ?? 'COMPOSITE_REVERSAL';
    const best2 = tfRankings.subPanels.find((p) => p.key !== best1)?.key ?? 'QQE_MOD';

    if (subPanel1 !== best1) {
      onChangeSubPanel1(best1);
    }
    if (userClosedSub2ForKeyRef.current !== autoKey && subPanel2 !== best2) {
      onChangeSubPanel2(best2);
    }

    const nextOverlays = buildAutoOverlaysForTimeframe(timeframe, tfRankings, overlays);
    const changed = (Object.keys(nextOverlays) as (keyof OverlayConfig)[]).some(
      (k) => Boolean(nextOverlays[k]) !== Boolean(overlays[k])
    );
    if (changed) {
      onUpdateOverlays(nextOverlays);
    }

    setSelectedFormationIdx(0);
    setInspectedFormation(null);
  }, [
    autoOptimizeByTf,
    symbol,
    timeframe,
    closedGeoCandles,
    tfRankings,
    isCleanChart,
    subPanelsHiddenByClean,
    subPanel1,
    subPanel2,
    overlays,
    onChangeSubPanel1,
    onChangeSubPanel2,
    onUpdateOverlays,
  ]);

  const handleToggleAutoOptimize = () => {
    setAutoOptimizeByTf((prev) => {
      const next = !prev;
      if (next) {
        lastAutoAppliedKeyRef.current = '';
        userClosedSub2ForKeyRef.current = null;
        setSubPanelsHiddenByClean(false);
        if (isCleanChart) {
          onUpdateOverlays(buildAutoOverlaysForTimeframe(timeframe, tfRankings, overlays));
        }
      }
      return next;
    });
  };

  latestPropsRef.current.safeCandles = safeCandles;
  latestPropsRef.current.autoGeometry = autoGeometry;
  latestPropsRef.current.selectedFormationId = selectedFormationId;
  latestPropsRef.current.ichimokuSignals = useMemo(() => {
    const sigs = computedOverlays?.nqSuite?.ichimokuFusion?.signals;
    if (!sigs || sigs.length === 0) return [];
    return sigs.map((sig): ChartSignalMarker => {
      const isBull = sig.kind === 'ENTRY_LONG' || sig.kind === 'EXIT_SHORT';
      const isExit = sig.kind === 'EXIT_LONG' || sig.kind === 'EXIT_SHORT';
      return {
        barIndex: sig.barIndex,
        time: sig.time,
        direction: isBull ? 'AL' : 'SAT',
        confidence: sig.confidence,
        score: isBull ? sig.confidence : -sig.confidence,
        isEarly: false,
        isCandidate: false,
        isCounterTrend: false,
        label: sig.label,
        position: isBull ? 'belowBar' : 'aboveBar',
        reasons: [sig.reason],
        plan: {
          direction: isExit ? 'BEKLE' : isBull ? 'LONG' : 'SHORT',
          entry: sig.price,
          retestZoneLow: sig.price * 0.998,
          retestZoneHigh: sig.price * 1.002,
          stopLoss: sig.stopLoss,
          tp1: sig.tp1,
          tp2: sig.tp2,
          tp3: sig.tp2,
          riskReward: sig.riskReward,
          estimatedDuration: timeframe,
          invalidation: sig.reason,
          positionSizeUsdt: 0,
          positionQty: 0,
          riskAmountUsdt: 0,
        },
      };
    });
  }, [computedOverlays?.nqSuite?.ichimokuFusion?.signals, timeframe]);
  latestPropsRef.current.utNadarayaSignals = useMemo(() => {
    const sigs = computedOverlays?.utNadarayaCombo?.signals;
    if (!sigs || sigs.length === 0) return [];
    return sigs.map((sig): ChartSignalMarker => {
      const isBull = sig.direction === 'AL';
      const isEarly =
        sig.kind === 'NW_TOUCH_LOW' ||
        sig.kind === 'NW_TOUCH_HIGH' ||
        sig.kind === 'DIP_BUY' ||
        sig.kind === 'TOP_SELL';
      return {
        barIndex: sig.barIndex,
        time: sig.time,
        direction: sig.direction,
        confidence: sig.confidence,
        score: isBull ? sig.confidence : -sig.confidence,
        isEarly,
        isCandidate: isEarly,
        isCounterTrend: isEarly,
        label: sig.label,
        position: isBull ? 'belowBar' : 'aboveBar',
        reasons: [sig.reason],
        plan: {
          direction: isBull ? 'LONG' : 'SHORT',
          entry: sig.price,
          retestZoneLow: sig.price * 0.998,
          retestZoneHigh: sig.price * 1.002,
          stopLoss: sig.stopLoss,
          tp1: sig.tp1,
          tp2: sig.tp2,
          tp3: sig.tp2,
          riskReward: sig.riskReward,
          estimatedDuration: timeframe,
          invalidation: sig.reason,
          positionSizeUsdt: 0,
          positionQty: 0,
          riskAmountUsdt: 0,
        },
      };
    });
  }, [computedOverlays?.utNadarayaCombo?.signals, timeframe]);

  // Helper for shared chart options (mobile touch safe + identical rightPriceScale width for alignment)
  const buildChartOptions = (
    height: number,
    showTimeScale: boolean,
    width?: number,
    _allowVertTouchDrag = false
  ) => ({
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
      minimumWidth: unifiedRightAxisWidthRef.current,
    },
    timeScale: {
      visible: showTimeScale,
      borderColor: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.12)',
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 6,
      minBarSpacing: 0.8,
    },
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: _allowVertTouchDrag,
    },
    handleScale: {
      mouseWheel: true,
      pinch: true,
      axisPressedMouseMove: {
        time: true,
        price: true,
      },
      axisDoubleClickReset: {
        time: true,
        price: true,
      },
    },
    kineticScroll: {
      touch: true,
      mouse: true,
    },
  });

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
      const bbUpper = chart.addLineSeries({
        color: 'rgba(244,63,94,0.42)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      const bbLower = chart.addLineSeries({
        color: 'rgba(16,185,129,0.42)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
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
      return { panelType, primary: s, aux1: sig, aux2: bbUpper, aux3: bbLower };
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
      bottomLine.createPriceLine({ price: 82, color: 'rgba(245,158,11,0.6)', lineWidth: 1, lineStyle: 2, title: 'Güçlü Dönüş', axisLabelVisible: false });
      bottomLine.createPriceLine({ price: 65, color: 'rgba(56,189,248,0.45)', lineWidth: 1, lineStyle: 2, title: 'Dip/Tepe', axisLabelVisible: false });
      return { panelType, primary: bottomLine, aux1: topLine, hist: netHist };
    }

    if (panelType === 'NQ_FLOW_PULSE') {
      const deltaHist = chart.addHistogramSeries({
        priceLineVisible: false,
        lastValueVisible: false,
        priceScaleId: 'nq_fp_hist',
      });
      deltaHist.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
      const imbLine = chart.addLineSeries({
        color: 'rgba(245,158,11,0.72)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      const flowLine = chart.addLineSeries({
        color: '#38bdf8',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
      });
      flowLine.createPriceLine({ price: 55, color: 'rgba(244,63,94,0.48)', lineWidth: 1, lineStyle: 2, title: 'TEPE', axisLabelVisible: false });
      flowLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.32)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
      flowLine.createPriceLine({ price: -55, color: 'rgba(16,185,129,0.48)', lineWidth: 1, lineStyle: 2, title: 'DİP', axisLabelVisible: false });
      return { panelType, primary: flowLine, aux1: imbLine, hist: deltaHist };
    }

    if (panelType === 'NQ_MOMENTUM_VECTOR') {
      const velHist = chart.addHistogramSeries({
        priceLineVisible: false,
        lastValueVisible: false,
        priceScaleId: 'nq_mv_hist',
      });
      velHist.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
      const upBand = chart.addLineSeries({
        color: 'rgba(244,63,94,0.55)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      const loBand = chart.addLineSeries({
        color: 'rgba(16,185,129,0.55)',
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
      mLine.createPriceLine({ price: 50, color: 'rgba(244,63,94,0.45)', lineWidth: 1, lineStyle: 2, title: 'TEPE', axisLabelVisible: false });
      mLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.32)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
      mLine.createPriceLine({ price: -50, color: 'rgba(16,185,129,0.45)', lineWidth: 1, lineStyle: 2, title: 'DİP', axisLabelVisible: false });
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
      mLine.createPriceLine({ price: 50, color: 'rgba(244,63,94,0.42)', lineWidth: 1, lineStyle: 2, title: 'TEPE', axisLabelVisible: false });
      mLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.30)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
      mLine.createPriceLine({ price: -50, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: 'DİP', axisLabelVisible: false });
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
      compLine.createPriceLine({ price: 65, color: 'rgba(244,63,94,0.45)', lineWidth: 1, lineStyle: 2, title: 'TEPE', axisLabelVisible: false });
      compLine.createPriceLine({ price: 35, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 3, title: 'AL', axisLabelVisible: false });
      compLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.30)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
      compLine.createPriceLine({ price: -35, color: 'rgba(244,63,94,0.42)', lineWidth: 1, lineStyle: 3, title: 'SAT', axisLabelVisible: false });
      compLine.createPriceLine({ price: -65, color: 'rgba(16,185,129,0.45)', lineWidth: 1, lineStyle: 2, title: 'DİP', axisLabelVisible: false });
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
      winLine.createPriceLine({ price: 60, color: 'rgba(16,185,129,0.45)', lineWidth: 1, lineStyle: 2, title: 'Güçlü Yön', axisLabelVisible: false });
      winLine.createPriceLine({ price: 50, color: 'rgba(148,163,184,0.40)', lineWidth: 1, lineStyle: 2, title: 'Denge', axisLabelVisible: false });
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

  const markProgrammaticSync = (chart: IChartApi | null | undefined, ms = 60) => {
    if (!chart) return;
    programmaticSyncUntilRef.current.set(chart, performance.now() + ms);
  };

  const isProgrammaticSync = (chart: IChartApi | null | undefined): boolean => {
    if (!chart) return false;
    const until = programmaticSyncUntilRef.current.get(chart) ?? 0;
    return performance.now() < until;
  };

  const clampRangeBounds = (rawRange: LogicalRange, totalBars: number): LogicalRange => {
    if (totalBars <= 0) return rawRange;
    const rawSpan = Math.max(10, Math.min(totalBars + 32, rawRange.to - rawRange.from));
    const maxTo = totalBars + Math.max(20, Math.round(rawSpan * 0.45));
    const minFrom = -Math.max(20, Math.round(rawSpan * 0.35));

    let nextFrom = Number(rawRange.from);
    let nextTo = Number(rawRange.to);

    if (nextTo > maxTo) {
      nextTo = maxTo;
      nextFrom = nextTo - rawSpan;
    }
    if (nextFrom < minFrom && totalBars > 12) {
      nextFrom = minFrom;
      nextTo = Math.min(maxTo, nextFrom + rawSpan);
    }

    if (isPinchingRef.current && pinchAnchorAtLiveEdgeRef.current) {
      const anchoredTo = Math.min(maxTo, Math.max(totalBars + 1, totalBars - 1 + pinchRightOffsetRef.current));
      nextTo = anchoredTo;
      nextFrom = anchoredTo - rawSpan;
    }

    return { from: nextFrom, to: nextTo } as unknown as LogicalRange;
  };

  const syncPriceScaleWidths = () => {
    const charts = [mainChartRef.current, sub1ChartRef.current, sub2ChartRef.current].filter(
      (c): c is IChartApi => Boolean(c)
    );
    if (charts.length === 0) return;

    let maxWidth = 76;
    for (const c of charts) {
      try {
        const w = c.priceScale('right').width();
        if (Number.isFinite(w) && w > maxWidth) {
          maxWidth = Math.ceil(w);
        }
      } catch {
        // Ignore transient disposed chart error
      }
    }
    const targetMinW = Math.min(124, Math.max(76, maxWidth));
    const widthChanged = targetMinW !== unifiedRightAxisWidthRef.current;
    unifiedRightAxisWidthRef.current = targetMinW;

    for (const c of charts) {
      try {
        const curMin = c.priceScale('right').options().minimumWidth ?? 0;
        if (widthChanged || curMin !== targetMinW) {
          c.applyOptions({
            rightPriceScale: {
              minimumWidth: targetMinW,
            },
          });
        }
      } catch {
        // Ignore transient disposed chart error
      }
    }
  };

  const syncTimeRangeFrom = (sourceChart: IChartApi, range: LogicalRange): LogicalRange => {
    const totalBars = latestPropsRef.current.safeCandles.length;
    const boundedRange = clampRangeBounds(range, totalBars);
    const farOutOfBounds =
      totalBars > 0 &&
      (range.to < 2 ||
        range.from > totalBars - 2 ||
        range.to > boundedRange.to + 4 ||
        range.from < boundedRange.from - 4 ||
        (isPinchingRef.current && pinchAnchorAtLiveEdgeRef.current));
    const rangeToBroadcast = farOutOfBounds ? boundedRange : range;
    canonicalLogicalRangeRef.current = rangeToBroadcast;

    if (syncLockRef.current) return rangeToBroadcast;
    syncLockRef.current = true;
    try {
      if (farOutOfBounds) {
        markProgrammaticSync(sourceChart, 55);
        try {
          sourceChart.timeScale().setVisibleLogicalRange(boundedRange);
        } catch {
          // Ignore transient range errors
        }
      }
      const targets: (IChartApi | null)[] = [mainChartRef.current, sub1ChartRef.current, sub2ChartRef.current];
      for (const target of targets) {
        if (!target || target === sourceChart) continue;
        if (target === sub1ChartRef.current && !sub1ReadyRef.current) continue;
        if (target === sub2ChartRef.current && !sub2ReadyRef.current) continue;
        markProgrammaticSync(target, 55);
        try {
          target.timeScale().setVisibleLogicalRange(rangeToBroadcast);
        } catch {
          // Ignore transient range errors before target receives initial data
        }
      }
    } finally {
      syncLockRef.current = false;
    }

    if (sourceChart !== mainChartRef.current && initialRangeAppliedRef.current && totalBars > 0) {
      const scrolledIntoPast = rangeToBroadcast.to < totalBars - 8;
      if (scrolledIntoPast !== userScrolledHistoryRef.current) {
        userScrolledHistoryRef.current = scrolledIntoPast;
        setIsScrolledBack(scrolledIntoPast);
      } else if (!scrolledIntoPast && rangeToBroadcast.to >= totalBars - 6) {
        userScrolledHistoryRef.current = false;
        setIsScrolledBack(false);
      }
      if (
        totalBars >= 80 &&
        rangeToBroadcast.from < 12 &&
        !historyRequestedRef.current &&
        !latestPropsRef.current.loadingHistory
      ) {
        historyRequestedRef.current = true;
        latestPropsRef.current.onLoadMoreHistory();
      }
    }

    return rangeToBroadcast;
  };

  const syncCrosshairFrom = (sourceChart: IChartApi, time: Time | undefined) => {
    if (syncLockRef.current) return;
    syncLockRef.current = true;
    try {
      const candidates: Array<{ chart: IChartApi | null; series: ISeriesApi<'Candlestick' | 'Line' | 'Histogram'> | undefined; ready: boolean }> = [
        { chart: mainChartRef.current, series: mainSeriesRef.current?.candle, ready: true },
        { chart: sub1ChartRef.current, series: sub1SeriesRef.current?.primary, ready: sub1ReadyRef.current },
        { chart: sub2ChartRef.current, series: sub2SeriesRef.current?.primary, ready: sub2ReadyRef.current },
      ];
      for (const target of candidates) {
        if (!target.chart || target.chart === sourceChart || !target.series || !target.ready) continue;
        try {
          if (!time) {
            target.chart.clearCrosshairPosition();
          } else {
            target.chart.setCrosshairPosition(0, time, target.series);
          }
        } catch {
          // Ignore crosshair sync errors when target series has empty data
        }
      }
    } finally {
      syncLockRef.current = false;
    }
  };

  // Effect 1A: Create main candlestick chart ONLY when theme changes so selecting indicators NEVER destroys or jumps it
  useEffect(() => {
    const mainHostEl = mainContainerRef.current;
    if (!mainHostEl) return;

    initialRangeAppliedRef.current = false;
    historyRequestedRef.current = false;
    lastCandleDataKeyRef.current = '';
    lastVolumeDataKeyRef.current = '';
    lastPriceFormatKeyRef.current = '';
    lastRangeProgrammaticAtRef.current = Date.now();

    const { mainH } = getChartHeights();
    const showMainTimeScale = !latestPropsRef.current.subPanel2;
    const mainChart = createChart(
      mainHostEl,
      buildChartOptions(mainH, showMainTimeScale, mainHostEl.clientWidth || undefined, true)
    );
    mainChartRef.current = mainChart;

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

    mainSeriesRef.current = { candle, volume };
    priceLinesRef.current = [];
    lastFullRenderRef.current = '';

    let isDisposed = false;

    mainChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (isDisposed || !range || syncLockRef.current || isProgrammaticSync(mainChart)) return;
      const syncedRange = syncTimeRangeFrom(mainChart, range);

      const {
        loadingHistory: isLoadingHist,
        onLoadMoreHistory: fetchMore,
        safeCandles: latestCandles,
      } = latestPropsRef.current;
      const totalBars = latestCandles.length;

      if (initialRangeAppliedRef.current && totalBars > 0) {
        const scrolledIntoPast = syncedRange.to < totalBars - 8;
        if (scrolledIntoPast !== userScrolledHistoryRef.current) {
          userScrolledHistoryRef.current = scrolledIntoPast;
          setIsScrolledBack(scrolledIntoPast);
        } else if (!scrolledIntoPast && syncedRange.to >= totalBars - 6) {
          userScrolledHistoryRef.current = false;
          setIsScrolledBack(false);
        }
      }

      if (
        initialRangeAppliedRef.current &&
        totalBars >= 80 &&
        syncedRange.from < 12 &&
        !historyRequestedRef.current &&
        !isLoadingHist
      ) {
        historyRequestedRef.current = true;
        fetchMore();
      }
    });

    mainChart.subscribeCrosshairMove((param) => {
      if (isDisposed || syncLockRef.current) return;
      syncCrosshairFrom(mainChart, param.time);
    });

    // Tap / Click marker & PatternOverlay formation inspection
    mainChart.subscribeClick((param) => {
      if (isDisposed) return;
      const currentAssessment = latestPropsRef.current.assessment;
      const currentTf = latestPropsRef.current.timeframe;
      const currentOverlays = latestPropsRef.current.overlays;
      const currentGeo = latestPropsRef.current.autoGeometry;
      const candidateMarkers: ChartSignalMarker[] = [
        ...(currentAssessment?.markers ?? []),
        ...(currentOverlays.utNadaraya ? latestPropsRef.current.utNadarayaSignals : []),
        ...(currentOverlays.nqIchimokuFusion ? latestPropsRef.current.ichimokuSignals : []),
      ];

      if (param.time && candidateMarkers.length > 0) {
        const clickTime = Number(param.time);
        let nearest: ChartSignalMarker | null = null;
        let minDist = Infinity;
        for (const m of candidateMarkers) {
          const d = Math.abs(m.time - clickTime);
          if (d < minDist) {
            minDist = d;
            nearest = m;
          }
        }
        const maxClickWindow = Math.max(3600, getIntervalSeconds(currentTf) * 2.5);
        if (nearest && minDist <= maxClickWindow) {
          setInspectedMarker(nearest);
          return;
        }
      }

      if (param.point && currentOverlays.patternOverlay && geoPrimitiveRef.current) {
        const hit = geoPrimitiveRef.current.hitTestPattern(param.point.x, param.point.y);
        if (hit) {
          setInspectedFormation(hit);
          const idx = currentGeo?.formations?.findIndex((f) => f.id === hit.id) ?? -1;
          if (idx >= 0) setSelectedFormationIdx(idx);
          setFormationsExpanded(true);
          setFocusedEvidenceId('pattern');
        } else {
          setInspectedFormation(null);
        }
      }
    });

    const handleResize = () => {
      if (isDisposed) return;
      try {
        if (mainHostEl.clientWidth > 0) {
          mainChart.applyOptions({ width: mainHostEl.clientWidth });
          syncPriceScaleWidths();
        }
      } catch {
        // Ignore resize errors if chart was disposed
      }
    };

    // Enable right price-axis & bottom time-axis touch/mouse scaling seamlessly on PC & Mobile
    const chartRows = mainChart.chartElement()?.querySelectorAll('tr');
    const rightAxisCell = chartRows?.[0]?.children[2] as HTMLElement | undefined;
    if (rightAxisCell) {
      rightAxisCell.style.touchAction = 'none';
      rightAxisCell.style.cursor = 'ns-resize';
    }
    const timeAxisRow =
      chartRows && chartRows.length > 1 ? (chartRows[chartRows.length - 1] as HTMLElement) : undefined;
    if (timeAxisRow) {
      timeAxisRow.style.touchAction = 'none';
    }

    let axisPointerActive = false;
    let syncTimer: ReturnType<typeof setTimeout> | null = null;

    const syncYZoomFlag = () => {
      if (isDisposed) return;
      try {
        const auto = mainChart.priceScale('right').options().autoScale;
        manualYZoomRef.current = !auto;
        setIsYZoomed(!auto);
      } catch {
        // Ignore if chart was disposed
      }
    };
    const scheduleSyncYZoom = (delayMs: number) => {
      if (isDisposed) return;
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(syncYZoomFlag, delayMs);
    };

    const startGesture = (clientX: number, clientY: number) => {
      if (isDisposed) return;
      const rect = mainHostEl.getBoundingClientRect();
      const axisHitWidth = Math.max(76, unifiedRightAxisWidthRef.current) + 8;
      if (clientX >= rect.right - axisHitWidth && clientY <= rect.bottom - 24) {
        axisPointerActive = true;
        return;
      }
      axisPointerActive = false;
    };

    const endGesture = () => {
      if (axisPointerActive && !isDisposed) {
        axisPointerActive = false;
        scheduleSyncYZoom(40);
      }
    };

    const beginPinchTracking = () => {
      if (pinchReleaseTimerRef.current) {
        clearTimeout(pinchReleaseTimerRef.current);
        pinchReleaseTimerRef.current = null;
      }
      if (!isPinchingRef.current) {
        isPinchingRef.current = true;
        const totalBars = latestPropsRef.current.safeCandles.length;
        try {
          const curRange = mainChart.timeScale().getVisibleLogicalRange();
          pinchAnchorAtLiveEdgeRef.current = Boolean(curRange && totalBars > 0 && curRange.to >= totalBars - 6);
          pinchRightOffsetRef.current = curRange
            ? Math.max(2, Math.min(9, curRange.to - (totalBars - 1)))
            : 6;
        } catch {
          pinchAnchorAtLiveEdgeRef.current = !userScrolledHistoryRef.current;
          pinchRightOffsetRef.current = 6;
        }
      }
    };

    const schedulePinchRelease = () => {
      if (pinchReleaseTimerRef.current) clearTimeout(pinchReleaseTimerRef.current);
      pinchReleaseTimerRef.current = setTimeout(() => {
        isPinchingRef.current = false;
        pinchAnchorAtLiveEdgeRef.current = false;
      }, 160);
    };

    const onTouchStartCapture = (ev: TouchEvent) => {
      userInteractedSinceOpenRef.current = true;
      if (ev.touches.length >= 2) {
        axisPointerActive = false;
        beginPinchTracking();
      } else if (ev.touches.length === 1) {
        startGesture(ev.touches[0].clientX, ev.touches[0].clientY);
      }
    };
    const onTouchEndCapture = (ev: TouchEvent) => {
      if (ev.touches.length < 2 && isPinchingRef.current) {
        schedulePinchRelease();
      }
      if (manualYZoomRef.current) {
        scheduleSyncYZoom(70);
      }
      endGesture();
    };
    const onMouseDownCapture = (ev: MouseEvent) => {
      if (ev.button !== 0) return;
      userInteractedSinceOpenRef.current = true;
      startGesture(ev.clientX, ev.clientY);
    };
    const onAxisDblClick = () => {
      scheduleSyncYZoom(40);
    };
    const onWheelCheck = (ev: WheelEvent) => {
      userInteractedSinceOpenRef.current = true;
      if (ev.shiftKey && Math.abs(ev.deltaY) > 0 && Math.abs(ev.deltaX) === 0) {
        ev.preventDefault();
        const curRange = mainChart.timeScale().getVisibleLogicalRange();
        const span = curRange ? Math.max(16, curRange.to - curRange.from) : 90;
        const deltaBars = Math.sign(ev.deltaY) * Math.max(2, Math.round(span * 0.08));
        panHorizontalBars(deltaBars);
      }
      scheduleSyncYZoom(50);
    };

    mainHostEl.addEventListener('touchstart', onTouchStartCapture, { capture: true, passive: true });
    mainHostEl.addEventListener('touchend', onTouchEndCapture, { capture: true, passive: true });
    mainHostEl.addEventListener('touchcancel', onTouchEndCapture, { capture: true, passive: true });
    mainHostEl.addEventListener('mousedown', onMouseDownCapture, { capture: true });
    window.addEventListener('touchend', endGesture, { passive: true });
    window.addEventListener('touchcancel', endGesture, { passive: true });
    window.addEventListener('mouseup', endGesture);
    mainHostEl.addEventListener('dblclick', onAxisDblClick);
    mainHostEl.addEventListener('wheel', onWheelCheck, { passive: false });

    const ro = new ResizeObserver(handleResize);
    ro.observe(mainHostEl);
    window.addEventListener('resize', handleResize);

    return () => {
      isDisposed = true;
      if (syncTimer) clearTimeout(syncTimer);
      if (viewportSettleTimerRef.current) {
        clearTimeout(viewportSettleTimerRef.current);
        viewportSettleTimerRef.current = null;
      }
      if (pinchReleaseTimerRef.current) {
        clearTimeout(pinchReleaseTimerRef.current);
        pinchReleaseTimerRef.current = null;
      }
      ro.disconnect();
      window.removeEventListener('resize', handleResize);
      mainHostEl.removeEventListener('touchstart', onTouchStartCapture, true);
      mainHostEl.removeEventListener('touchend', onTouchEndCapture, true);
      mainHostEl.removeEventListener('touchcancel', onTouchEndCapture, true);
      mainHostEl.removeEventListener('mousedown', onMouseDownCapture, true);
      window.removeEventListener('touchend', endGesture);
      window.removeEventListener('touchcancel', endGesture);
      window.removeEventListener('mouseup', endGesture);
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
      priceLinesRef.current = [];
      mainChartRef.current = null;
      lastFullRenderRef.current = '';
      lastCandleDataKeyRef.current = '';
      lastVolumeDataKeyRef.current = '';
      lastRenderedCandleTimeRef.current = -Infinity;
      lastRenderedFirstTimeRef.current = -Infinity;
      lastRenderedPrevCloseRef.current = -Infinity;
      hiddenClearedLinesRef.current.clear();
      try {
        mainChart.remove();
      } catch {
        // ignore if already disposed
      }
    };
  }, [theme]);

  // Effect 1B: Dedicated lifecycle for Sub-Panel 1 so changing indicators never recreates mainChart
  useEffect(() => {
    const sub1HostEl = sub1ContainerRef.current;
    if (!sub1HostEl) return;

    sub1ReadyRef.current = false;
    lastFullRenderRef.current = '';
    const { sub1H } = getChartHeights();
    const sub1Chart = createChart(
      sub1HostEl,
      buildChartOptions(sub1H, !latestPropsRef.current.subPanel2, sub1HostEl.clientWidth || undefined, false)
    );
    sub1Chart.priceScale('right').applyOptions({
      scaleMargins: { top: 0.08, bottom: 0.08 },
    });
    sub1ChartRef.current = sub1Chart;
    sub1SeriesRef.current = createSubSeries(sub1Chart, subPanel1);

    let isDisposed = false;

    sub1Chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (
        isDisposed ||
        !range ||
        syncLockRef.current ||
        !sub1ReadyRef.current ||
        isProgrammaticSync(sub1Chart)
      ) {
        return;
      }
      if (!initialRangeAppliedRef.current) return;
      syncTimeRangeFrom(sub1Chart, range);
    });

    sub1Chart.subscribeCrosshairMove((param) => {
      if (isDisposed || syncLockRef.current || !sub1ReadyRef.current) return;
      syncCrosshairFrom(sub1Chart, param.time);
    });

    const onSubMouseDown = () => {
      userInteractedSinceOpenRef.current = true;
    };
    const onSubWheel = () => {
      userInteractedSinceOpenRef.current = true;
    };
    const onSubPinchStart = (ev: TouchEvent) => {
      userInteractedSinceOpenRef.current = true;
      if (ev.touches.length < 2) return;
      if (pinchReleaseTimerRef.current) {
        clearTimeout(pinchReleaseTimerRef.current);
        pinchReleaseTimerRef.current = null;
      }
      if (!isPinchingRef.current) {
        isPinchingRef.current = true;
        const totalBars = latestPropsRef.current.safeCandles.length;
        try {
          const curRange = mainChartRef.current?.timeScale().getVisibleLogicalRange();
          pinchAnchorAtLiveEdgeRef.current = Boolean(curRange && totalBars > 0 && curRange.to >= totalBars - 6);
          pinchRightOffsetRef.current = curRange
            ? Math.max(2, Math.min(9, curRange.to - (totalBars - 1)))
            : 6;
        } catch {
          pinchAnchorAtLiveEdgeRef.current = !userScrolledHistoryRef.current;
          pinchRightOffsetRef.current = 6;
        }
      }
    };
    const onSubPinchEnd = (ev: TouchEvent) => {
      if (ev.touches.length < 2 && isPinchingRef.current) {
        if (pinchReleaseTimerRef.current) clearTimeout(pinchReleaseTimerRef.current);
        pinchReleaseTimerRef.current = setTimeout(() => {
          isPinchingRef.current = false;
          pinchAnchorAtLiveEdgeRef.current = false;
        }, 160);
      }
    };
    const sub1Rows = sub1Chart.chartElement()?.querySelectorAll('tr');
    const sub1TimeRow = sub1Rows && sub1Rows.length > 1 ? (sub1Rows[sub1Rows.length - 1] as HTMLElement) : undefined;
    if (sub1TimeRow) sub1TimeRow.style.touchAction = 'none';

    sub1HostEl.addEventListener('mousedown', onSubMouseDown, { capture: true });
    sub1HostEl.addEventListener('wheel', onSubWheel, { passive: true });
    sub1HostEl.addEventListener('touchstart', onSubPinchStart, { capture: true, passive: true });
    sub1HostEl.addEventListener('touchend', onSubPinchEnd, { capture: true, passive: true });
    sub1HostEl.addEventListener('touchcancel', onSubPinchEnd, { capture: true, passive: true });

    const handleResize = () => {
      if (isDisposed) return;
      try {
        if (sub1HostEl.clientWidth > 0) {
          sub1Chart.applyOptions({ width: sub1HostEl.clientWidth });
          syncPriceScaleWidths();
          const targetRange =
            mainChartRef.current?.timeScale().getVisibleLogicalRange() ?? canonicalLogicalRangeRef.current;
          if (targetRange && sub1ReadyRef.current) {
            markProgrammaticSync(sub1Chart, 65);
            sub1Chart.timeScale().setVisibleLogicalRange(targetRange);
          }
        }
      } catch {
        // Ignore if disposed
      }
    };
    const ro = new ResizeObserver(handleResize);
    ro.observe(sub1HostEl);

    return () => {
      isDisposed = true;
      sub1ReadyRef.current = false;
      ro.disconnect();
      sub1HostEl.removeEventListener('mousedown', onSubMouseDown, true);
      sub1HostEl.removeEventListener('wheel', onSubWheel);
      sub1HostEl.removeEventListener('touchstart', onSubPinchStart, true);
      sub1HostEl.removeEventListener('touchend', onSubPinchEnd, true);
      sub1HostEl.removeEventListener('touchcancel', onSubPinchEnd, true);
      sub1SeriesRef.current = null;
      sub1ChartRef.current = null;
      try {
        sub1Chart.remove();
      } catch {
        // Ignore if already disposed
      }
    };
  }, [theme, subPanel1]);

  // Effect 1C: Dedicated lifecycle for optional Sub-Panel 2
  useEffect(() => {
    const sub2HostEl = sub2ContainerRef.current;
    if (!subPanel2 || !sub2HostEl) {
      sub2ReadyRef.current = false;
      sub2SeriesRef.current = null;
      sub2ChartRef.current = null;
      return;
    }

    sub2ReadyRef.current = false;
    lastFullRenderRef.current = '';
    const { sub2H } = getChartHeights();
    const sub2Chart = createChart(
      sub2HostEl,
      buildChartOptions(sub2H, true, sub2HostEl.clientWidth || undefined, false)
    );
    sub2Chart.priceScale('right').applyOptions({
      scaleMargins: { top: 0.08, bottom: 0.08 },
    });
    sub2ChartRef.current = sub2Chart;
    sub2SeriesRef.current = createSubSeries(sub2Chart, subPanel2);

    let isDisposed = false;

    sub2Chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (
        isDisposed ||
        !range ||
        syncLockRef.current ||
        !sub2ReadyRef.current ||
        isProgrammaticSync(sub2Chart)
      ) {
        return;
      }
      if (!initialRangeAppliedRef.current) return;
      syncTimeRangeFrom(sub2Chart, range);
    });

    sub2Chart.subscribeCrosshairMove((param) => {
      if (isDisposed || syncLockRef.current || !sub2ReadyRef.current) return;
      syncCrosshairFrom(sub2Chart, param.time);
    });

    const onSubMouseDown = () => {
      userInteractedSinceOpenRef.current = true;
    };
    const onSubWheel = () => {
      userInteractedSinceOpenRef.current = true;
    };
    const onSubPinchStart = (ev: TouchEvent) => {
      userInteractedSinceOpenRef.current = true;
      if (ev.touches.length < 2) return;
      if (pinchReleaseTimerRef.current) {
        clearTimeout(pinchReleaseTimerRef.current);
        pinchReleaseTimerRef.current = null;
      }
      if (!isPinchingRef.current) {
        isPinchingRef.current = true;
        const totalBars = latestPropsRef.current.safeCandles.length;
        try {
          const curRange = mainChartRef.current?.timeScale().getVisibleLogicalRange();
          pinchAnchorAtLiveEdgeRef.current = Boolean(curRange && totalBars > 0 && curRange.to >= totalBars - 6);
          pinchRightOffsetRef.current = curRange
            ? Math.max(2, Math.min(9, curRange.to - (totalBars - 1)))
            : 6;
        } catch {
          pinchAnchorAtLiveEdgeRef.current = !userScrolledHistoryRef.current;
          pinchRightOffsetRef.current = 6;
        }
      }
    };
    const onSubPinchEnd = (ev: TouchEvent) => {
      if (ev.touches.length < 2 && isPinchingRef.current) {
        if (pinchReleaseTimerRef.current) clearTimeout(pinchReleaseTimerRef.current);
        pinchReleaseTimerRef.current = setTimeout(() => {
          isPinchingRef.current = false;
          pinchAnchorAtLiveEdgeRef.current = false;
        }, 160);
      }
    };
    const sub2Rows = sub2Chart.chartElement()?.querySelectorAll('tr');
    const sub2TimeRow = sub2Rows && sub2Rows.length > 1 ? (sub2Rows[sub2Rows.length - 1] as HTMLElement) : undefined;
    if (sub2TimeRow) sub2TimeRow.style.touchAction = 'none';

    sub2HostEl.addEventListener('mousedown', onSubMouseDown, { capture: true });
    sub2HostEl.addEventListener('wheel', onSubWheel, { passive: true });
    sub2HostEl.addEventListener('touchstart', onSubPinchStart, { capture: true, passive: true });
    sub2HostEl.addEventListener('touchend', onSubPinchEnd, { capture: true, passive: true });
    sub2HostEl.addEventListener('touchcancel', onSubPinchEnd, { capture: true, passive: true });

    const handleResize = () => {
      if (isDisposed) return;
      try {
        if (sub2HostEl.clientWidth > 0) {
          sub2Chart.applyOptions({ width: sub2HostEl.clientWidth });
          syncPriceScaleWidths();
          const targetRange =
            mainChartRef.current?.timeScale().getVisibleLogicalRange() ?? canonicalLogicalRangeRef.current;
          if (targetRange && sub2ReadyRef.current) {
            markProgrammaticSync(sub2Chart, 65);
            sub2Chart.timeScale().setVisibleLogicalRange(targetRange);
          }
        }
      } catch {
        // Ignore if disposed
      }
    };
    const ro = new ResizeObserver(handleResize);
    ro.observe(sub2HostEl);

    return () => {
      isDisposed = true;
      sub2ReadyRef.current = false;
      ro.disconnect();
      sub2HostEl.removeEventListener('mousedown', onSubMouseDown, true);
      sub2HostEl.removeEventListener('wheel', onSubWheel);
      sub2HostEl.removeEventListener('touchstart', onSubPinchStart, true);
      sub2HostEl.removeEventListener('touchend', onSubPinchEnd, true);
      sub2HostEl.removeEventListener('touchcancel', onSubPinchEnd, true);
      sub2SeriesRef.current = null;
      sub2ChartRef.current = null;
      try {
        sub2Chart.remove();
      } catch {
        // Ignore if already disposed
      }
    };
  }, [theme, subPanel2]);

  // Dynamically update chart width, height & timeScale visibility without resetting zoom or destroying charts
  useEffect(() => {
    const applyChartSizes = () => {
      const { mainH, sub1H, sub2H } = getChartHeights();
      try {
        if (mainChartRef.current && mainContainerRef.current) {
          mainChartRef.current.applyOptions({
            width: mainContainerRef.current.clientWidth || viewport.width,
            height: mainH,
            timeScale: { visible: !subPanel2 },
          });
        }
        if (sub1ChartRef.current && sub1ContainerRef.current && sub1ContainerRef.current.clientWidth > 0) {
          sub1ChartRef.current.applyOptions({
            width: sub1ContainerRef.current.clientWidth,
            height: sub1H,
            timeScale: { visible: !subPanel2 },
          });
        }
        if (sub2ChartRef.current && sub2ContainerRef.current && sub2ContainerRef.current.clientWidth > 0) {
          sub2ChartRef.current.applyOptions({
            width: sub2ContainerRef.current.clientWidth,
            height: sub2H,
          });
        }
        syncPriceScaleWidths();
        const curRange =
          mainChartRef.current?.timeScale().getVisibleLogicalRange() ?? canonicalLogicalRangeRef.current;
        if (curRange) {
          if (sub1ChartRef.current && sub1ReadyRef.current) {
            markProgrammaticSync(sub1ChartRef.current, 65);
            sub1ChartRef.current.timeScale().setVisibleLogicalRange(curRange);
          }
          if (sub2ChartRef.current && sub2ReadyRef.current) {
            markProgrammaticSync(sub2ChartRef.current, 65);
            sub2ChartRef.current.timeScale().setVisibleLogicalRange(curRange);
          }
        }
      } catch {
        // ignore if chart was disposed
      }
    };
    applyChartSizes();
    const rafId = requestAnimationFrame(applyChartSizes);
    const settleTimer = setTimeout(applyChartSizes, 140);
    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(settleTimer);
    };
  }, [
    viewport.width,
    viewport.height,
    isFullscreenLayout,
    landscapeSplitMode,
    overlayMenuOpen,
    subPanel1,
    subPanel2,
    subPanelsHiddenByClean,
    isCleanChart,
    captureMode,
    captureOptions.showSub1,
    captureOptions.showSub2,
    captureOptions.showGuideHeader,
  ]);

  // Effect 2: Sync candle, overlay, indicator, marker, and price-line data in-place without recreating charts
  useEffect(() => {
    const mainChart = mainChartRef.current;
    const sub1Chart = sub1ChartRef.current;
    const sub2Chart = sub2ChartRef.current;
    const mainSeries = mainSeriesRef.current;
    const sub1Set = sub1SeriesRef.current;
    const sub2Set = sub2SeriesRef.current;

    if (!mainChart || !mainSeries || safeCandles.length === 0 || !computedOverlays) {
      return;
    }

    const n = safeCandles.length;
    const barStepSec = n >= 2 ? Math.round(safeCandles[n - 1].time - safeCandles[n - 2].time) : 0;
    const expectedStepSec = getIntervalSeconds(timeframe);
    const isStaleTfCandles =
      n >= 2 && Math.abs(barStepSec - expectedStepSec) > Math.max(10, expectedStepSec * 0.45);
    if (isStaleTfCandles) {
      return;
    }

    historyRequestedRef.current = false;

    const lastC = safeCandles[n - 1];
    const prevC = n > 1 ? safeCandles[n - 2] : null;
    const lastClosedT = lastC?.isClosed ? lastC.time : (prevC?.time ?? 0);

    // Dynamic priceFormat precision so sub-dollar / meme / mid-cap candles NEVER snap into flattened blocks
    const refPrice = lastC?.close ?? 0;
    const pricePrecision =
      refPrice >= 1000 ? 2 : refPrice >= 10 ? 3 : refPrice >= 1 ? 4 : refPrice >= 0.05 ? 5 : refPrice >= 0.001 ? 6 : 8;
    const priceFormatKey = `${symbol}|${pricePrecision}`;
    if (lastPriceFormatKeyRef.current !== priceFormatKey) {
      try {
        mainSeries.candle.applyOptions({
          priceFormat: {
            type: 'price',
            precision: pricePrecision,
            minMove: Number((10 ** -pricePrecision).toFixed(pricePrecision)),
          },
        });
        lastPriceFormatKeyRef.current = priceFormatKey;
      } catch {
        // Ignore transient format errors
      }
    }

    const activeAlertsForSym = priceAlerts.filter((a) => a.symbol === symbol && a.active);
    const alertsSig = activeAlertsForSym.map((a) => `${a.id}:${a.targetPrice}:${a.condition}`).join(',');
    const overlaySig = [
      overlays.nwEnvelope ? 1 : 0,
      overlays.ema ? 1 : 0,
      overlays.supertrend ? 1 : 0,
      overlays.utBot ? 1 : 0,
      overlays.hullSuite ? 1 : 0,
      overlays.sslHybrid ? 1 : 0,
      overlays.avwap ? 1 : 0,
      overlays.keltner ? 1 : 0,
      overlays.bollinger ? 1 : 0,
      overlays.ichimoku ? 1 : 0,
      overlays.nqIchimokuFusion ? 1 : 0,
      overlays.utNadaraya ? 1 : 0,
      overlays.vwap ? 1 : 0,
      overlays.nqKernelFusion ? 1 : 0,
      overlays.nqUtFusionX ? 1 : 0,
      overlays.nqVectorTrend ? 1 : 0,
      overlays.nqStructureAtlas ? 1 : 0,
      overlays.nqCompressionCorridor ? 1 : 0,
      overlays.volumeProfile ? 1 : 0,
      overlays.supportResistance ? 1 : 0,
      overlays.tradePlan ? 1 : 0,
      overlays.obFvg ? 1 : 0,
      overlays.markers ? 1 : 0,
    ].join('');
    const indicatorSig = `${subPanel1}|${subPanel2 ?? ''}|${isCleanChart ? 1 : 0}|${overlaySig}`;
    const renderStructKey = `${symbol}|${timeframe}|${theme}|${indicatorSig}|${n}|${safeCandles[0]?.time ?? 0}|${lastC?.time ?? 0}|${lastClosedT}|${lastC?.isClosed ? 1 : 0}|${assessment?.timestamp ?? 0}|${alertsSig}`;

    // O(1) live intra-bar tick fast path: update ONLY the active candle + volume bar when all active subpanels are already synced
    const prevClosedClose = n >= 2 ? safeCandles[n - 2]?.close ?? -Infinity : -Infinity;
    if (
      lastFullRenderRef.current === renderStructKey &&
      lastCandleDataKeyRef.current !== '' &&
      (!sub1Chart || sub1ReadyRef.current) &&
      (!sub2Chart || sub2ReadyRef.current) &&
      lastC &&
      Number.isFinite(lastC.time) &&
      lastC.time === lastRenderedCandleTimeRef.current &&
      safeCandles[0]?.time === lastRenderedFirstTimeRef.current &&
      prevClosedClose === lastRenderedPrevCloseRef.current
    ) {
      try {
        const stopVal = computedOverlays.ut.stop[n - 1];
        const useUtColor =
          !isCleanChart &&
          overlays.utBot &&
          computedOverlays.ut.stop.length === n &&
          Number.isFinite(stopVal);
        const isUtBull = useUtColor && lastC.close > stopVal;
        mainSeries.candle.update(
          useUtColor
            ? {
                time: lastC.time as Time,
                open: lastC.open,
                high: lastC.high,
                low: lastC.low,
                close: lastC.close,
                color: isUtBull ? '#10b981' : '#f43f5e',
                borderColor: isUtBull ? '#10b981' : '#f43f5e',
                wickColor: isUtBull ? '#34d399' : '#fb7185',
              }
            : {
                time: lastC.time as Time,
                open: lastC.open,
                high: lastC.high,
                low: lastC.low,
                close: lastC.close,
              }
        );
        if (!isCleanChart) {
          mainSeries.volume.update({
            time: lastC.time as Time,
            value: Number.isFinite(lastC.volume) ? lastC.volume : 0,
            color: lastC.close >= lastC.open ? 'rgba(16,185,129,0.13)' : 'rgba(148,163,184,0.13)',
          });
        }
        return;
      } catch {
        // Fallback cleanly to full setData re-sync below
        lastFullRenderRef.current = '';
        lastCandleDataKeyRef.current = '';
        lastVolumeDataKeyRef.current = '';
        lastRenderedCandleTimeRef.current = -Infinity;
        lastRenderedFirstTimeRef.current = -Infinity;
        lastRenderedPrevCloseRef.current = -Infinity;
      }
    }

    const safeTimeSet = new Set<number>(safeCandles.map((c) => Number(c.time)));

    const sanitizeLineData = (
      items: Array<{ time: Time; value?: number }>
    ): Array<{ time: Time; value?: number }> => {
      const out: Array<{ time: Time; value?: number }> = [];
      let prevT = -Infinity;
      for (const item of items) {
        const t = Number(item.time);
        if (!Number.isFinite(t) || !safeTimeSet.has(t)) continue;
        const clean =
          item.value !== undefined && Number.isFinite(item.value)
            ? { time: item.time, value: item.value }
            : { time: item.time };
        if (t > prevT) {
          out.push(clean);
          prevT = t;
        } else if (t === prevT && out.length > 0) {
          out[out.length - 1] = clean;
        }
      }
      return out;
    };

    const sanitizePriceLineData = (
      items: Array<{ time: Time; value?: number }>
    ): Array<{ time: Time; value?: number }> =>
      sanitizeLineData(
        items.map((item) =>
          item.value !== undefined && Number.isFinite(item.value) && item.value > 0
            ? item
            : { time: item.time }
        )
      );

    const sanitizeHistData = (
      items: Array<{ time: Time; value: number; color?: string }>
    ): Array<{ time: Time; value: number; color?: string }> => {
      const out: Array<{ time: Time; value: number; color?: string }> = [];
      let prevT = -Infinity;
      for (const item of items) {
        const t = Number(item.time);
        if (!Number.isFinite(t) || !safeTimeSet.has(t)) continue;
        const clean = {
          time: item.time,
          value: Number.isFinite(item.value) ? item.value : 0,
          ...(item.color ? { color: item.color } : {}),
        };
        if (t > prevT) {
          out.push(clean);
          prevT = t;
        } else if (t === prevT && out.length > 0) {
          out[out.length - 1] = clean;
        }
      }
      return out;
    };

    const sanitizeMarkers = (markers: SeriesMarker<Time>[]): SeriesMarker<Time>[] =>
      markers
        .filter((m) => {
          const t = Number(m.time);
          return Number.isFinite(t) && safeTimeSet.has(t);
        })
        .sort((a, b) => Number(a.time) - Number(b.time));

    const toLineData = (arr: Float64Array) =>
      safeCandles.map((c, i) =>
        Number.isFinite(arr[i]) ? { time: c.time as Time, value: arr[i] } : { time: c.time as Time }
      );

    const toPriceLineData = (arr: Float64Array) =>
      safeCandles.map((c, i) =>
        Number.isFinite(arr[i]) && arr[i] > 0 ? { time: c.time as Time, value: arr[i] } : { time: c.time as Time }
      );

    // Ensure overlay LineSeries NEVER distort candle Y-axis autoscaling
    const overlayAutoScaleZero = () => null;
    const ensureLine = (
      key: keyof MainSeriesSet,
      opts: Parameters<IChartApi['addLineSeries']>[0]
    ): ISeriesApi<'Line'> => {
      hiddenClearedLinesRef.current.delete(String(key));
      const existing = mainSeries[key] as ISeriesApi<'Line'> | undefined;
      if (existing) {
        existing.applyOptions({ visible: true, autoscaleInfoProvider: overlayAutoScaleZero });
        return existing;
      }
      const created = mainChart.addLineSeries({
        ...opts,
        autoscaleInfoProvider: overlayAutoScaleZero,
      });
      (mainSeries as unknown as Record<string, unknown>)[key as string] = created;
      return created;
    };

    const setLineVisible = (key: keyof MainSeriesSet, visible: boolean) => {
      const existing = mainSeries[key] as ISeriesApi<'Line'> | undefined;
      if (!existing) return;
      existing.applyOptions({ visible });
      if (!visible && !hiddenClearedLinesRef.current.has(String(key))) {
        try {
          existing.setData([]);
          hiddenClearedLinesRef.current.add(String(key));
        } catch {
          // ignore
        }
      }
    };

    const showOv = !isCleanChart;
    const useUtCandleColors = showOv && overlays.utBot && computedOverlays.ut.stop.length === n;
    const midBar = safeCandles[Math.floor(n / 2)];
    const prevBar = n >= 2 ? safeCandles[n - 2] : null;
    const candleDataKey = `${symbol}|${timeframe}|${n}|${safeCandles[0]?.time ?? 0}|${safeCandles[1]?.time ?? 0}|${midBar?.time ?? 0}:${midBar?.close ?? 0}|${prevBar?.time ?? 0}:${prevBar?.close ?? 0}|${lastC?.time ?? 0}|${lastClosedT}|${lastC?.open ?? 0}|${lastC?.high ?? 0}|${lastC?.low ?? 0}|${lastC?.close ?? 0}|${useUtCandleColors ? 1 : 0}`;
    const volumeDataKey = `${symbol}|${timeframe}|${showOv ? 1 : 0}|${n}|${safeCandles[0]?.time ?? 0}|${lastC?.time ?? 0}|${lastC?.volume ?? 0}`;

    try {
      let preSetDataRange: LogicalRange | null = null;
      try {
        preSetDataRange = mainChart.timeScale().getVisibleLogicalRange();
      } catch {
        preSetDataRange = null;
      }

      if (lastCandleDataKeyRef.current !== candleDataKey) {
        mainSeries.candle.setMarkers([]);
        mainSeries.candle.setData(
          safeCandles.map((c, idx) => {
            if (useUtCandleColors) {
              const stopVal = computedOverlays.ut.stop[idx];
              if (Number.isFinite(stopVal)) {
                const isUtBull = c.close > stopVal;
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
        lastCandleDataKeyRef.current = candleDataKey;
      }

      mainSeries.volume.applyOptions({ visible: showOv });
      if (lastVolumeDataKeyRef.current !== volumeDataKey) {
        mainSeries.volume.setData(
          showOv
            ? sanitizeHistData(
                safeCandles.map((c) => ({
                  time: c.time as Time,
                  value: Number.isFinite(c.volume) ? c.volume : 0,
                  color: c.close >= c.open ? 'rgba(16,185,129,0.13)' : 'rgba(148,163,184,0.13)',
                }))
              )
            : []
        );
        lastVolumeDataKeyRef.current = volumeDataKey;
      }

      if (showOv && overlays.nwEnvelope) {
        const u = ensureLine('nwUpper', { color: 'rgba(129, 140, 248, 0.32)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const m = ensureLine('nwMid', { color: 'rgba(148, 163, 184, 0.18)', lineWidth: 1, lineStyle: 3, priceLineVisible: false, lastValueVisible: false });
        const l = ensureLine('nwLower', { color: 'rgba(45, 212, 191, 0.32)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        u.applyOptions({ visible: true }); m.applyOptions({ visible: true }); l.applyOptions({ visible: true });
        u.setData(toPriceLineData(computedOverlays.nw.upper));
        m.setData(toPriceLineData(computedOverlays.nw.mid));
        l.setData(toPriceLineData(computedOverlays.nw.lower));
      } else {
        setLineVisible('nwUpper', false); setLineVisible('nwMid', false); setLineVisible('nwLower', false);
      }

      if (showOv && overlays.utNadaraya && computedOverlays.utNadarayaCombo?.series.length) {
        const utNwSeries = computedOverlays.utNadarayaCombo.series;
        if (!overlays.nwEnvelope) {
          const nu = ensureLine('utNwUpper', { color: 'rgba(20, 184, 166, 0.84)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
          const nl = ensureLine('utNwLower', { color: 'rgba(244, 63, 94, 0.84)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
          nu.applyOptions({ visible: true, color: 'rgba(20, 184, 166, 0.84)', lineStyle: 2, lineWidth: 1 });
          nl.applyOptions({ visible: true, color: 'rgba(244, 63, 94, 0.84)', lineStyle: 2, lineWidth: 1 });
          nu.setData(sanitizePriceLineData(utNwSeries.map((p) => ({ time: p.time as Time, value: p.nwUpper }))));
          nl.setData(sanitizePriceLineData(utNwSeries.map((p) => ({ time: p.time as Time, value: p.nwLower }))));
        } else {
          setLineVisible('utNwUpper', false);
          setLineVisible('utNwLower', false);
        }
        setLineVisible('utNwMid', false);
        setLineVisible('utNwStopBull', false);
        setLineVisible('utNwStopBear', false);
      } else {
        setLineVisible('utNwUpper', false);
        setLineVisible('utNwMid', false);
        setLineVisible('utNwLower', false);
        setLineVisible('utNwStopBull', false);
        setLineVisible('utNwStopBear', false);
      }

      if (showOv && overlays.ema) {
        const e9 = ensureLine('ema9', { color: 'rgba(56, 189, 248, 0.50)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const e21 = ensureLine('ema21', { color: 'rgba(245, 158, 11, 0.50)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const e50 = ensureLine('ema50', { color: 'rgba(168, 85, 247, 0.48)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const e200 = ensureLine('ema200', { color: 'rgba(99, 102, 241, 0.48)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        e9.applyOptions({ visible: true }); e21.applyOptions({ visible: true }); e50.applyOptions({ visible: true }); e200.applyOptions({ visible: true });
        e9.setData(toPriceLineData(computedOverlays.ema9));
        e21.setData(toPriceLineData(computedOverlays.ema21));
        e50.setData(toPriceLineData(computedOverlays.ema50));
        e200.setData(toPriceLineData(computedOverlays.ema200));
      } else {
        setLineVisible('ema9', false); setLineVisible('ema21', false); setLineVisible('ema50', false); setLineVisible('ema200', false);
      }

      if (showOv && overlays.supertrend) {
        const sb = ensureLine('stBull', { color: 'rgba(16, 185, 129, 0.78)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const sr = ensureLine('stBear', { color: 'rgba(245, 158, 11, 0.78)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        sb.applyOptions({ visible: true }); sr.applyOptions({ visible: true });
        sb.setData(
          sanitizePriceLineData(
            safeCandles.map((c, i) =>
              computedOverlays.st.direction[i] === 1 && Number.isFinite(computedOverlays.st.line[i])
                ? { time: c.time as Time, value: computedOverlays.st.line[i] }
                : { time: c.time as Time }
            )
          )
        );
        sr.setData(
          sanitizePriceLineData(
            safeCandles.map((c, i) =>
              computedOverlays.st.direction[i] === -1 && Number.isFinite(computedOverlays.st.line[i])
                ? { time: c.time as Time, value: computedOverlays.st.line[i] }
                : { time: c.time as Time }
            )
          )
        );
      } else {
        setLineVisible('stBull', false); setLineVisible('stBear', false);
      }

      if (showOv && overlays.utBot) {
        const ub = ensureLine('utBull', { color: 'rgba(16, 185, 129, 0.72)', lineWidth: 1, lineStyle: 3, priceLineVisible: false, lastValueVisible: false });
        const ur = ensureLine('utBear', { color: 'rgba(244, 63, 94, 0.72)', lineWidth: 1, lineStyle: 3, priceLineVisible: false, lastValueVisible: false });
        ub.applyOptions({ visible: true }); ur.applyOptions({ visible: true });
        ub.setData(
          sanitizePriceLineData(
            safeCandles.map((c, i) =>
              computedOverlays.ut.direction[i] === 1 && Number.isFinite(computedOverlays.ut.stop[i])
                ? { time: c.time as Time, value: computedOverlays.ut.stop[i] }
                : { time: c.time as Time }
            )
          )
        );
        ur.setData(
          sanitizePriceLineData(
            safeCandles.map((c, i) =>
              computedOverlays.ut.direction[i] === -1 && Number.isFinite(computedOverlays.ut.stop[i])
                ? { time: c.time as Time, value: computedOverlays.ut.stop[i] }
                : { time: c.time as Time }
            )
          )
        );
      } else {
        setLineVisible('utBull', false); setLineVisible('utBear', false);
      }

      if (showOv && overlays.hullSuite) {
        const hs = ensureLine('hullShull', { color: 'rgba(148, 163, 184, 0.42)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const hb = ensureLine('hullBull', { color: '#10b981', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
        const hr = ensureLine('hullBear', { color: '#f43f5e', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
        hs.applyOptions({ visible: true }); hb.applyOptions({ visible: true }); hr.applyOptions({ visible: true });
        hs.setData(toPriceLineData(computedOverlays.hull.shull));
        hb.setData(
          sanitizePriceLineData(
            safeCandles.map((c, i) =>
              computedOverlays.hull.trend[i] === 1 && Number.isFinite(computedOverlays.hull.mhull[i])
                ? { time: c.time as Time, value: computedOverlays.hull.mhull[i] }
                : { time: c.time as Time }
            )
          )
        );
        hr.setData(
          sanitizePriceLineData(
            safeCandles.map((c, i) =>
              computedOverlays.hull.trend[i] === -1 && Number.isFinite(computedOverlays.hull.mhull[i])
                ? { time: c.time as Time, value: computedOverlays.hull.mhull[i] }
                : { time: c.time as Time }
            )
          )
        );
      } else {
        setLineVisible('hullShull', false); setLineVisible('hullBull', false); setLineVisible('hullBear', false);
      }

      if (showOv && overlays.sslHybrid) {
        const sBase = ensureLine('sslBaseline', { color: '#38bdf8', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
        const sUp = ensureLine('sslUp', { color: 'rgba(16, 185, 129, 0.65)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        const sDn = ensureLine('sslDown', { color: 'rgba(244, 63, 94, 0.65)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        sBase.applyOptions({ visible: true }); sUp.applyOptions({ visible: true }); sDn.applyOptions({ visible: true });
        sBase.setData(toPriceLineData(computedOverlays.ssl.baseline));
        sUp.setData(toPriceLineData(computedOverlays.ssl.sslUp));
        sDn.setData(toPriceLineData(computedOverlays.ssl.sslDown));
      } else {
        setLineVisible('sslBaseline', false); setLineVisible('sslUp', false); setLineVisible('sslDown', false);
      }

      if (showOv && overlays.avwap) {
        const ah = ensureLine('avwapHigh', { color: 'rgba(244, 63, 94, 0.72)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        const al = ensureLine('avwapLow', { color: 'rgba(16, 185, 129, 0.72)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        ah.applyOptions({ visible: true }); al.applyOptions({ visible: true });
        ah.setData(toPriceLineData(computedOverlays.avwap.avwapHigh));
        al.setData(toPriceLineData(computedOverlays.avwap.avwapLow));
      } else {
        setLineVisible('avwapHigh', false); setLineVisible('avwapLow', false);
      }

      if (showOv && overlays.keltner) {
        const ku = ensureLine('kcUpper', { color: 'rgba(14, 165, 233, 0.42)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const km = ensureLine('kcMid', { color: 'rgba(14, 165, 233, 0.25)', lineWidth: 1, lineStyle: 3, priceLineVisible: false, lastValueVisible: false });
        const kl = ensureLine('kcLower', { color: 'rgba(14, 165, 233, 0.42)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const mg = ensureLine('mcGinley', { color: '#a855f7', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
        ku.applyOptions({ visible: true }); km.applyOptions({ visible: true }); kl.applyOptions({ visible: true }); mg.applyOptions({ visible: true });
        ku.setData(toPriceLineData(computedOverlays.kc.upper));
        km.setData(toPriceLineData(computedOverlays.kc.mid));
        kl.setData(toPriceLineData(computedOverlays.kc.lower));
        mg.setData(toPriceLineData(computedOverlays.mcGinley));
      } else {
        setLineVisible('kcUpper', false); setLineVisible('kcMid', false); setLineVisible('kcLower', false); setLineVisible('mcGinley', false);
      }

      if (showOv && overlays.bollinger) {
        const bu = ensureLine('bbUpper', { color: 'rgba(99, 102, 241, 0.38)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const bl = ensureLine('bbLower', { color: 'rgba(99, 102, 241, 0.38)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        bu.applyOptions({ visible: true }); bl.applyOptions({ visible: true });
        bu.setData(toPriceLineData(computedOverlays.bb.upper));
        bl.setData(toPriceLineData(computedOverlays.bb.lower));
      } else {
        setLineVisible('bbUpper', false); setLineVisible('bbLower', false);
      }

      if (showOv && (overlays.ichimoku || overlays.nqIchimokuFusion)) {
        const ia = ensureLine('ichiA', { color: 'rgba(16, 185, 129, 0.28)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const ib = ensureLine('ichiB', { color: 'rgba(244, 63, 94, 0.28)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        ia.applyOptions({ visible: true }); ib.applyOptions({ visible: true });
        ia.setData(toPriceLineData(computedOverlays.ichi.spanA));
        ib.setData(toPriceLineData(computedOverlays.ichi.spanB));
      } else {
        setLineVisible('ichiA', false); setLineVisible('ichiB', false);
      }

      if (showOv && overlays.nqIchimokuFusion) {
        const ik = ensureLine('ichiKijun', { color: 'rgba(56, 189, 248, 0.62)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        ik.applyOptions({ visible: true });
        ik.setData(
          sanitizePriceLineData(
            computedOverlays.nqSuite.ichimokuFusion?.series.map((p) => ({
              time: p.time as Time,
              value: p.kijun,
            })) ?? []
          )
        );
      } else {
        setLineVisible('ichiKijun', false);
      }

      if (showOv && overlays.vwap) {
        const vw = ensureLine('vwap', { color: 'rgba(234, 179, 8, 0.55)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        vw.applyOptions({ visible: true });
        vw.setData(toPriceLineData(computedOverlays.vwap));
      } else {
        setLineVisible('vwap', false);
      }

      const nqSuite = computedOverlays.nqSuite;
      if (showOv && overlays.nqKernelFusion) {
        const ku97 = ensureLine('nqKfUpper97', { color: 'rgba(244, 63, 94, 0.42)', lineWidth: 1, lineStyle: 3, priceLineVisible: false, lastValueVisible: false });
        const ku90 = ensureLine('nqKfUpper90', { color: 'rgba(245, 158, 11, 0.38)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        const km = ensureLine('nqKfMid', { color: 'rgba(56, 189, 248, 0.72)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const kl90 = ensureLine('nqKfLower90', { color: 'rgba(45, 212, 191, 0.38)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        const kl97 = ensureLine('nqKfLower97', { color: 'rgba(16, 185, 129, 0.42)', lineWidth: 1, lineStyle: 3, priceLineVisible: false, lastValueVisible: false });
        ku97.applyOptions({ visible: true }); ku90.applyOptions({ visible: true }); km.applyOptions({ visible: true }); kl90.applyOptions({ visible: true }); kl97.applyOptions({ visible: true });
        const kf = nqSuite.kernelFusion.series;
        km.setData(sanitizePriceLineData(kf.map((p) => ({ time: p.time as Time, value: p.base }))));
        ku90.setData(sanitizePriceLineData(kf.map((p) => ({ time: p.time as Time, value: p.upper90 }))));
        kl90.setData(sanitizePriceLineData(kf.map((p) => ({ time: p.time as Time, value: p.lower90 }))));
        ku97.setData(sanitizePriceLineData(kf.map((p) => ({ time: p.time as Time, value: p.upper97 }))));
        kl97.setData(sanitizePriceLineData(kf.map((p) => ({ time: p.time as Time, value: p.lower97 }))));
      } else {
        setLineVisible('nqKfUpper97', false); setLineVisible('nqKfUpper90', false); setLineVisible('nqKfMid', false); setLineVisible('nqKfLower90', false); setLineVisible('nqKfLower97', false);
      }

      if (showOv && overlays.nqUtFusionX) {
        const nub = ensureLine('nqUtBull', { color: 'rgba(16, 185, 129, 0.75)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const nur = ensureLine('nqUtBear', { color: 'rgba(244, 63, 94, 0.75)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const nuc = ensureLine('nqUtChand', { color: 'rgba(245, 158, 11, 0.42)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        nub.applyOptions({ visible: true }); nur.applyOptions({ visible: true }); nuc.applyOptions({ visible: true });
        const utx = nqSuite.utFusionX.series;
        nub.setData(
          sanitizePriceLineData(
            utx.map((p) =>
              p.slowDir === 1 && Number.isFinite(p.slowStop)
                ? { time: p.time as Time, value: p.slowStop }
                : { time: p.time as Time }
            )
          )
        );
        nur.setData(
          sanitizePriceLineData(
            utx.map((p) =>
              p.slowDir === -1 && Number.isFinite(p.slowStop)
                ? { time: p.time as Time, value: p.slowStop }
                : { time: p.time as Time }
            )
          )
        );
        nuc.setData(
          sanitizePriceLineData(
            utx.map((p) => ({
              time: p.time as Time,
              value: p.slowDir === 1 ? p.chandelierLong : p.chandelierShort,
            }))
          )
        );
      } else {
        setLineVisible('nqUtBull', false); setLineVisible('nqUtBear', false); setLineVisible('nqUtChand', false);
      }

      if (showOv && overlays.nqVectorTrend) {
        const nvHi = ensureLine('nqVtCorridorHi', { color: 'rgba(168, 85, 247, 0.34)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        const nvMid = ensureLine('nqVtAvwap', { color: 'rgba(168, 85, 247, 0.72)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        const nvLo = ensureLine('nqVtCorridorLo', { color: 'rgba(168, 85, 247, 0.45)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        nvHi.applyOptions({ visible: true }); nvMid.applyOptions({ visible: true }); nvLo.applyOptions({ visible: true });
        const vt = nqSuite.vectorTrend.series;
        nvMid.setData(sanitizePriceLineData(vt.map((p) => ({ time: p.time as Time, value: p.pullbackMid }))));
        nvHi.setData(sanitizePriceLineData(vt.map((p) => ({ time: p.time as Time, value: p.pullbackTop }))));
        nvLo.setData(sanitizePriceLineData(vt.map((p) => ({ time: p.time as Time, value: p.pullbackBottom }))));
      } else {
        setLineVisible('nqVtCorridorHi', false); setLineVisible('nqVtAvwap', false); setLineVisible('nqVtCorridorLo', false);
      }

      if (showOv && overlays.nqStructureAtlas) {
        const nsa = ensureLine('nqStAvwap', { color: 'rgba(56, 189, 248, 0.78)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        nsa.applyOptions({ visible: true });
        nsa.setData(
          sanitizePriceLineData(
            nqSuite.structureAtlas.series.map((p) =>
              p.avwap !== null && Number.isFinite(p.avwap)
                ? { time: p.time as Time, value: p.avwap }
                : { time: p.time as Time }
            )
          )
        );
      } else {
        setLineVisible('nqStAvwap', false);
      }

      if (showOv && overlays.nqCompressionCorridor) {
        const nch = ensureLine('nqCcDcHigh', { color: 'rgba(245, 158, 11, 0.65)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        const ncm = ensureLine('nqCcDcMid', { color: 'rgba(148, 163, 184, 0.35)', lineWidth: 1, lineStyle: 3, priceLineVisible: false, lastValueVisible: false });
        const ncl = ensureLine('nqCcDcLow', { color: 'rgba(245, 158, 11, 0.65)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
        nch.applyOptions({ visible: true }); ncm.applyOptions({ visible: true }); ncl.applyOptions({ visible: true });
        const cc = nqSuite.compressionCorridor.series;
        nch.setData(sanitizePriceLineData(cc.map((p) => ({ time: p.time as Time, value: p.donchianHigh }))));
        ncm.setData(sanitizePriceLineData(cc.map((p) => ({ time: p.time as Time, value: p.donchianMid }))));
        ncl.setData(sanitizePriceLineData(cc.map((p) => ({ time: p.time as Time, value: p.donchianLow }))));
      } else {
        setLineVisible('nqCcDcHigh', false); setLineVisible('nqCcDcMid', false); setLineVisible('nqCcDcLow', false);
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

    if (showOv && overlays.volumeProfile && assessment) {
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

    if (showOv && overlays.supportResistance && assessment) {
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

    if (showOv && overlays.tradePlan && assessment && assessment.tradePlan.direction !== 'BEKLE') {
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

    if (showOv && overlays.obFvg && assessment?.smcZones?.length) {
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

    if (showOv && overlays.nqStructureAtlas) {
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

    activeAlertsForSym.forEach((al) => {
      addPriceLine({
        price: al.targetPrice,
        color:
          al.condition === 'ABOVE'
            ? 'rgba(16, 185, 129, 0.92)'
            : 'rgba(244, 63, 94, 0.92)',
        lineWidth: 1,
        lineStyle: 2,
        title: `🔔 ${al.condition === 'ABOVE' ? '≥' : '≤'}`,
        axisLabelVisible: true,
      });
    });

    // Non-overlapping Error-Free Combined Signal Markers (AL, SAT, TEPE, DİP + NQ-Ichimoku-Fusion)
    const combinedMarkers: (SeriesMarker<Time> & {
      barIdx: number;
      priority: number;
      polarity: 'BULL' | 'BEAR' | 'NEUTRAL';
    })[] = [];

    if (!isCleanChart) {
      if (overlays.markers && assessment) {
        const sortedMarkers = [...assessment.markers].sort((a, b) => a.time - b.time);
        for (const m of sortedMarkers) {
          combinedMarkers.push({
            barIdx: m.barIndex,
            priority: m.isCandidate ? 74 : 100,
            polarity: m.direction === 'AL' ? 'BULL' : 'BEAR',
            time: m.time as Time,
            position: m.position,
            color: m.isCandidate
              ? 'rgba(148,163,184,0.65)'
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

        // High-precision multi-indicator TEPE & DİP consensus filter (causal [0..i])
        const compSeries = computedOverlays.compositeReversal.series;
        const wtSeries = computedOverlays.wt;
        const tdiSeries = assessment.tdiPro?.series ?? [];
        const kfSeries = nqSuite.kernelFusion.series;
        const revSeries = nqSuite.reversalMatrix.series;
        const flowSeries = nqSuite.flowPulse.series;

        for (let i = 20; i < safeCandles.length; i++) {
          const c = safeCandles[i];
          if (!c?.isClosed) continue;
          const revPt = revSeries[i];
          const compPt = compSeries[i];
          const kfPt = kfSeries[i];
          const flowPt = flowSeries[i];
          const tdiPt = tdiSeries[i];
          const wt1 = wtSeries.wt1[i] ?? 0;

          const body = Math.abs(c.close - c.open);
          const range = Math.max(c.high - c.low, c.close * 0.0008);
          const lowerWick = Math.min(c.open, c.close) - c.low;
          const upperWick = c.high - Math.max(c.open, c.close);

          let localMin = c.low;
          let localMax = c.high;
          for (let j = Math.max(0, i - 12); j <= i; j++) {
            if (safeCandles[j].low < localMin) localMin = safeCandles[j].low;
            if (safeCandles[j].high > localMax) localMax = safeCandles[j].high;
          }

          // DİP Consensus
          const rawDipTrigger =
            revPt?.signal === 'GÜÇLÜ DİP' ||
            compPt?.signal === 'DİP AL' ||
            kfPt?.reentry === 'BULL';
          if (rawDipTrigger) {
            let dipConfirm = 0;
            if (revPt?.signal === 'GÜÇLÜ DİP') dipConfirm += 1;
            if (compPt && (compPt.composite <= -28 || compPt.signal === 'DİP AL')) dipConfirm += 1;
            if (wt1 <= -38) dipConfirm += 1;
            if (tdiPt && (tdiPt.signal === 'DİP' || tdiPt.rsi <= 36)) dipConfirm += 1;
            if (
              flowPt?.absorptionTag === 'BULL_ABSORB' ||
              (typeof flowPt?.flowScore === 'number' && flowPt.flowScore >= 8)
            ) {
              dipConfirm += 1;
            }
            if (c.low <= localMin * 1.006 && (c.close >= c.open || lowerWick >= body * 0.85)) dipConfirm += 1;
            const fallingKnife = c.close < c.open && body > range * 0.65 && lowerWick < body * 0.3;
            if (dipConfirm >= 2 && !fallingKnife) {
              combinedMarkers.push({
                barIdx: i,
                priority: dipConfirm >= 4 ? 87 : 83,
                polarity: 'BULL',
                time: c.time as Time,
                position: 'belowBar',
                color: '#10b981',
                shape: 'circle',
                text: dipConfirm >= 4 ? 'DİP ★' : 'DİP',
              });
            }
          }

          // TEPE Consensus
          const rawTepeTrigger =
            revPt?.signal === 'GÜÇLÜ TEPE' ||
            compPt?.signal === 'TEPE SAT' ||
            kfPt?.reentry === 'BEAR';
          if (rawTepeTrigger) {
            let tepeConfirm = 0;
            if (revPt?.signal === 'GÜÇLÜ TEPE') tepeConfirm += 1;
            if (compPt && (compPt.composite >= 28 || compPt.signal === 'TEPE SAT')) tepeConfirm += 1;
            if (wt1 >= 38) tepeConfirm += 1;
            if (tdiPt && (tdiPt.signal === 'TEPE' || tdiPt.rsi >= 64)) tepeConfirm += 1;
            if (
              flowPt?.absorptionTag === 'BEAR_ABSORB' ||
              (typeof flowPt?.flowScore === 'number' && flowPt.flowScore <= -8)
            ) {
              tepeConfirm += 1;
            }
            if (c.high >= localMax * 0.994 && (c.close <= c.open || upperWick >= body * 0.85)) tepeConfirm += 1;
            const verticalBreakout = c.close > c.open && body > range * 0.65 && upperWick < body * 0.3;
            if (tepeConfirm >= 2 && !verticalBreakout) {
              combinedMarkers.push({
                barIdx: i,
                priority: tepeConfirm >= 4 ? 87 : 83,
                polarity: 'BEAR',
                time: c.time as Time,
                position: 'aboveBar',
                color: '#f43f5e',
                shape: 'circle',
                text: tepeConfirm >= 4 ? 'TEPE ★' : 'TEPE',
              });
            }
          }
        }

        nqSuite.compressionCorridor.series.forEach((pt, i) => {
          if (!safeCandles[i]?.isClosed) return;
          if (pt.state === 'FAILED_BREAKOUT_UP' || pt.state === 'FAILED_BREAKOUT_DOWN') {
            const bullTrapRecover = pt.state === 'FAILED_BREAKOUT_DOWN';
            combinedMarkers.push({
              barIdx: i,
              priority: 68,
              polarity: bullTrapRecover ? 'BULL' : 'BEAR',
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
              polarity: isBull ? 'BULL' : 'BEAR',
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
              polarity: isUp ? 'BULL' : 'BEAR',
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
            priority: 81,
            polarity: isBuy ? 'BULL' : 'BEAR',
            time: turn.time as Time,
            position: isBuy ? 'belowBar' : 'aboveBar',
            color: isBuy ? '#22d3ee' : '#fb7185',
            shape: isBuy ? 'arrowUp' : 'arrowDown',
            text: isBuy ? 'KUMO ERKEN↑' : 'KUMO ERKEN↓',
          });
        }
      }

      if (overlays.utBot && !overlays.utNadaraya) {
        const smartFilterUt = overlays.markers || overlays.nqUtFusionX || overlays.nqIchimokuFusion;
        for (let i = 1; i < safeCandles.length; i++) {
          const sig = computedOverlays.ut.signal[i];
          if (!safeCandles[i].isClosed || sig === 0) continue;
          const isBuy = sig === 1;
          if (smartFilterUt) {
            const trendAligned =
              computedOverlays.st.direction[i] === sig ||
              (isBuy ? computedOverlays.ema21[i] >= computedOverlays.ema50[i] : computedOverlays.ema21[i] <= computedOverlays.ema50[i]);
            const sqzVal = computedOverlays.sqz.momentum[i] ?? 0;
            const rvolVal = computedOverlays.rvol[i] ?? 1;
            const momAligned = (isBuy ? sqzVal >= 0 : sqzVal <= 0) || rvolVal >= 1.15;
            if (!trendAligned || !momAligned) continue;
          }
          combinedMarkers.push({
            barIdx: i,
            priority: smartFilterUt ? 64 : 58,
            polarity: isBuy ? 'BULL' : 'BEAR',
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
            priority: 66,
            polarity: bull ? 'BULL' : 'BEAR',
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
            priority: 75,
            polarity: bull ? 'BULL' : 'BEAR',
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
            polarity: bull ? 'BULL' : 'BEAR',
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
              polarity: bull ? 'BULL' : 'BEAR',
              time: pt.time as Time,
              position: bull ? 'belowBar' : 'aboveBar',
              color: bull ? '#10b981' : '#f43f5e',
              shape: bull ? 'arrowUp' : 'arrowDown',
              text: bull ? 'KIRILIM↑' : 'KIRILIM↓',
            });
          }
        });
      }

      if (overlays.utNadaraya && computedOverlays.utNadarayaCombo?.signals.length) {
        computedOverlays.utNadarayaCombo.signals.forEach((sig) => {
          if (!safeCandles[sig.barIndex]?.isClosed) return;
          const isReversal =
            sig.kind === 'DIP_BUY' ||
            sig.kind === 'TOP_SELL' ||
            sig.kind === 'NW_TOUCH_LOW' ||
            sig.kind === 'NW_TOUCH_HIGH';
          const isCombo = sig.kind === 'COMBO_BUY' || sig.kind === 'COMBO_SELL';
          const isBull = sig.direction === 'AL';
          combinedMarkers.push({
            barIdx: sig.barIndex,
            priority: isCombo ? 99 : isReversal ? 92 : 95,
            polarity: isBull ? 'BULL' : 'BEAR',
            time: sig.time as Time,
            position: isBull ? 'belowBar' : 'aboveBar',
            color:
              sig.kind === 'DIP_BUY' || sig.kind === 'NW_TOUCH_LOW'
                ? '#14b8a6'
                : sig.kind === 'TOP_SELL' || sig.kind === 'NW_TOUCH_HIGH'
                ? '#f43f5e'
                : sig.kind === 'COMBO_BUY'
                ? '#059669'
                : sig.kind === 'COMBO_SELL'
                ? '#e11d48'
                : isBull
                ? '#10b981'
                : '#f43f5e',
            shape: isBull ? 'arrowUp' : 'arrowDown',
            text: sig.label,
          });
        });
      }

      if (overlays.nqIchimokuFusion && nqSuite.ichimokuFusion?.signals.length) {
        nqSuite.ichimokuFusion.signals.forEach((sig) => {
          if (!safeCandles[sig.barIndex]?.isClosed) return;
          const isEntry = sig.kind === 'ENTRY_LONG' || sig.kind === 'ENTRY_SHORT';
          const isAbove = sig.kind === 'ENTRY_SHORT' || sig.kind === 'EXIT_LONG';
          const isBullAction = sig.kind === 'ENTRY_LONG' || sig.kind === 'EXIT_SHORT';
          combinedMarkers.push({
            barIdx: sig.barIndex,
            priority: isEntry ? 92 : 80,
            polarity: isBullAction ? 'BULL' : 'BEAR',
            time: sig.time as Time,
            position: isAbove ? 'aboveBar' : 'belowBar',
            color:
              sig.kind === 'ENTRY_LONG'
                ? '#10b981'
                : sig.kind === 'ENTRY_SHORT'
                ? '#f43f5e'
                : '#38bdf8',
            shape: isEntry ? (isBullAction ? 'arrowUp' : 'arrowDown') : 'circle',
            text: sig.label,
          });
        });
      }
    }

    if (combinedMarkers.length > 0 && !isCleanChart) {
      // Closed-bar + Priority-aware spatial filter (preserves NW channel alerts + crisp UT AL/SAT labels)
      const maxMarkers = isProView ? 32 : overlays.utNadaraya ? 28 : 8;
      const byPriority = [...combinedMarkers]
        .filter((cand) => {
          const bar = safeCandles[cand.barIdx];
          return bar ? bar.isClosed !== false || cand.barIdx < safeCandles.length - 1 : true;
        })
        .sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : b.barIdx - a.barIdx));
      const accepted: (SeriesMarker<Time> & {
        barIdx: number;
        polarity: 'BULL' | 'BEAR' | 'NEUTRAL';
      })[] = [];
      for (const cand of byPriority) {
        if (accepted.length >= maxMarkers) break;
        const conflicts = accepted.some((acc) => {
          const dist = Math.abs(cand.barIdx - acc.barIdx);
          const minGap = overlays.utNadaraya ? 3 : 5;
          const sameSideGap = overlays.utNadaraya ? 6 : 10;
          const oppGap = overlays.utNadaraya ? 3 : 6;
          return (
            dist < minGap ||
            (acc.position === cand.position && dist < sameSideGap) ||
            (acc.polarity !== cand.polarity && dist < oppGap)
          );
        });
        if (!conflicts) {
          accepted.push(cand);
        }
      }
      accepted.sort((a, b) => Number(a.time) - Number(b.time));
      mainSeries.candle.setMarkers(
        sanitizeMarkers(
          accepted.map(({ time, position, color, shape, text }) => ({
            time,
            position,
            color,
            shape,
            text,
          }))
        )
      );
    } else {
      mainSeries.candle.setMarkers([]);
    }

    const updateSubSeries = (set: SubSeriesSet) => {
      const { panelType, primary, aux1, aux2, aux3, aux4, hist } = set;
      const wsLine = safeCandles.map((c) => ({ time: c.time as Time }));

      if (panelType === 'STC') {
        const sSeries = computedOverlays.stcSummary.series;
        if (sSeries.length > 0) {
          hist?.setData(
            sanitizeHistData(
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
            )
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(sSeries.map((p) => ({ time: p.time as Time, value: p.stc })))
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
                text: bull ? 'Yükseliş' : 'Düşüş',
              };
            });
          primary.setMarkers(sanitizeMarkers(sMarkers));
        } else {
          hist?.setData([]);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'QQE_MOD') {
        const qSeries = computedOverlays.qqeMod.series;
        if (qSeries.length > 0) {
          hist?.setData(
            sanitizeHistData(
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
            )
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(qSeries.map((p) => ({ time: p.time as Time, value: p.bbUpper })))
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(qSeries.map((p) => ({ time: p.time as Time, value: p.bbLower })))
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(qSeries.map((p) => ({ time: p.time as Time, value: p.qqeLine })))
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
                text: bull ? 'Yukarı Kırılım' : 'Aşağı Kırılım',
              };
            });
          primary.setMarkers(sanitizeMarkers(qMarkers));
        } else {
          hist?.setData([]);
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (aux2 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'COMPOSITE_REVERSAL') {
        const compSeries = computedOverlays.compositeReversal.series;
        if (compSeries.length > 0) {
          hist?.setData(
            sanitizeHistData(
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
            )
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(compSeries.map((p) => ({ time: p.time as Time, value: p.signalLine })))
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(compSeries.map((p) => ({ time: p.time as Time, value: p.composite })))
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
                text: bull ? 'Dip · Al' : 'Tepe · Sat',
              };
            });
          primary.setMarkers(sanitizeMarkers(compMarkers));
        } else {
          hist?.setData([]);
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'TDI_PRO') {
        const assTdi = assessment?.tdiPro?.series;
        const tdiAligned =
          assTdi &&
          assTdi.length === safeCandles.length &&
          assTdi[0]?.time === safeCandles[0]?.time &&
          assTdi[assTdi.length - 1]?.time === safeCandles[safeCandles.length - 1]?.time;
        const tdiSeries = tdiAligned
          ? assTdi
          : computeTdiPro(safeCandles, computedOverlays.arr).series;

        if (tdiSeries.length > 0) {
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.vbHigh) ? p.vbHigh : 65 })))
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.vbLow) ? p.vbLow : 35 })))
          );
          aux3?.setData(
            sanitizeLineData(tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.mbl) ? p.mbl : 50 })))
          );
          aux4?.setData(
            sanitizeLineData(tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.tsl) ? p.tsl : 50 })))
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(tdiSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.rsiPl) ? p.rsiPl : 50 })))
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
                text: bull ? 'Dip · Al' : 'Tepe · Sat',
              });
            } else if (p.signal) {
              const bull = p.signal === 'DİP';
              tdiMarkers.push({
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: bull ? '#0ea5e9' : '#f59e0b',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: bull ? 'Dip · Al' : 'Tepe · Sat',
              });
            }
          }
          primary.setMarkers(sanitizeMarkers(tdiMarkers));
        } else {
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (aux2 as ISeriesApi<'Line'>)?.setData(wsLine);
          aux3?.setData(wsLine);
          aux4?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'SMART_FLOW') {
        const sfSeries = computedOverlays.smartFlow.series;
        if (sfSeries.length > 0) {
          hist?.setData(
            sanitizeHistData(
              sfSeries.map((p) => ({
                time: p.time as Time,
                value: p.cvdPulse,
                color: p.cvdPulse >= 0 ? 'rgba(16,185,129,0.45)' : 'rgba(244,63,94,0.45)',
              }))
            )
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(sfSeries.map((p) => ({ time: p.time as Time, value: p.cmfLine })))
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(sfSeries.map((p) => ({ time: p.time as Time, value: p.mfiLine })))
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(sfSeries.map((p) => ({ time: p.time as Time, value: p.flowLine })))
          );
          const sfMarkers: SeriesMarker<Time>[] = sfSeries
            .filter((p) => p.signal !== null)
            .map((p) => ({
              time: p.time as Time,
              position: p.signal === 'BİRİKİM' ? 'belowBar' : 'aboveBar',
              color: p.signal === 'BİRİKİM' ? '#10b981' : '#f43f5e',
              shape: p.signal === 'BİRİKİM' ? 'arrowUp' : 'arrowDown',
              text: p.signal === 'BİRİKİM' ? 'Alım Baskısı' : 'Satış Baskısı',
            }));
          primary.setMarkers(sanitizeMarkers(sfMarkers));
        } else {
          hist?.setData([]);
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (aux2 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'QUANTUM_TREND') {
        const qtSeries = computedOverlays.quantumTrend.series;
        if (qtSeries.length > 0) {
          (aux1 as ISeriesApi<'Histogram'>)?.setData(
            sanitizeHistData(
              qtSeries.map((p) => ({
                time: p.time as Time,
                value: p.sqzHist,
                color: p.squeezeOn
                  ? 'rgba(245, 158, 11, 0.52)'
                  : p.sqzHist >= 0
                  ? 'rgba(16, 185, 129, 0.42)'
                  : 'rgba(244, 63, 94, 0.42)',
              }))
            )
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(qtSeries.map((p) => ({ time: p.time as Time, value: p.wt2 })))
          );
          aux3?.setData(sanitizeLineData(qtSeries.map((p) => ({ time: p.time as Time, value: p.fisherScaled }))));
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(qtSeries.map((p) => ({ time: p.time as Time, value: p.wt1 })))
          );
          const qtMarkers: SeriesMarker<Time>[] = qtSeries
            .filter((p) => p.signal !== null)
            .map((p) => {
              const bull = p.signal === 'PATLAMA ↑' || p.signal === 'VİX DİP';
              const label = p.signal === 'PATLAMA ↑' ? 'Yukarı Kırılım' : p.signal === 'VİX DİP' ? 'Dip · Al' : 'Aşağı Kırılım';
              return {
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: p.signal === 'PATLAMA ↑' ? '#10b981' : p.signal === 'VİX DİP' ? '#38bdf8' : '#f43f5e',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: label,
              };
            });
          primary.setMarkers(sanitizeMarkers(qtMarkers));
        } else {
          (aux1 as ISeriesApi<'Histogram'>)?.setData([]);
          (aux2 as ISeriesApi<'Line'>)?.setData(wsLine);
          aux3?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'MARKET_REGIME') {
        const mrSeries = computedOverlays.marketRegimeSub;
        if (mrSeries.length > 0) {
          (aux1 as ISeriesApi<'Line'>)?.setData(sanitizeLineData(mrSeries.map((p) => ({ time: p.time as Time, value: p.diPlus }))));
          (aux2 as ISeriesApi<'Line'>)?.setData(sanitizeLineData(mrSeries.map((p) => ({ time: p.time as Time, value: p.diMinus }))));
          aux3?.setData(sanitizeLineData(mrSeries.map((p) => ({ time: p.time as Time, value: p.chop }))));
          (primary as ISeriesApi<'Line'>).setData(sanitizeLineData(mrSeries.map((p) => ({ time: p.time as Time, value: p.adx }))));
          const mrMarkers: SeriesMarker<Time>[] = (computedOverlays.classicCombo?.MARKET_REGIME.markers ?? []).map((m) => ({
            time: m.time as Time,
            position: m.position,
            color: m.color,
            shape: m.shape,
            text: m.text,
          }));
          primary.setMarkers(sanitizeMarkers(mrMarkers));
        } else {
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (aux2 as ISeriesApi<'Line'>)?.setData(wsLine);
          aux3?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'EARLY_PULSE') {
        const assEp = assessment?.earlyPulse?.series;
        const epAligned =
          assEp &&
          assEp.length === safeCandles.length &&
          assEp[0]?.time === safeCandles[0]?.time &&
          assEp[assEp.length - 1]?.time === safeCandles[safeCandles.length - 1]?.time;
        const epSeries = epAligned
          ? assEp
          : computeEarlyPulse(safeCandles, computedOverlays.arr).series;

        if (epSeries.length > 0) {
          hist?.setData(
            sanitizeHistData(
              epSeries.map((p) => ({
                time: p.time as Time,
                value: Number.isFinite(p.leadImpulse) ? p.leadImpulse : 0,
                color: p.leadImpulse >= 0 ? 'rgba(16,185,129,0.45)' : 'rgba(239,68,68,0.45)',
              }))
            )
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(epSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.signalLine) ? p.signalLine : 0 })))
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(epSeries.map((p) => ({ time: p.time as Time, value: Number.isFinite(p.composite) ? p.composite : 0 })))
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
                text:
                  p.signal === 'DİP'
                    ? 'Dip · Al'
                    : p.signal === 'ÖN AL'
                    ? 'Toparlanıyor'
                    : p.signal === 'TEPE'
                    ? 'Tepe · Sat'
                    : 'Zayıflıyor',
              };
            });
          primary.setMarkers(sanitizeMarkers(epMarkers));
        } else {
          hist?.setData([]);
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'NEXUS_POWER') {
        (aux1 as ISeriesApi<'Histogram'>)?.setData(
          sanitizeHistData(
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
          )
        );
        (aux2 as ISeriesApi<'Line'>)?.setData(
          sanitizeLineData(
            safeCandles.map((c, i) => ({
              time: c.time as Time,
              value: Number.isFinite(computedOverlays.invFisher[i]) ? computedOverlays.invFisher[i] * 65 : 0,
            }))
          )
        );
        const assBub = assessment?.bub3?.series;
        const bubAligned =
          assBub &&
          assBub.length === safeCandles.length &&
          assBub[0]?.time === safeCandles[0]?.time &&
          assBub[assBub.length - 1]?.time === safeCandles[safeCandles.length - 1]?.time;
        const bubSeries = bubAligned
          ? assBub
          : computeBub3(safeCandles, computedOverlays.arr).series;
        if (bubSeries && bubSeries.length > 0) {
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(
              bubSeries.map((p) => ({
                time: p.time as Time,
                value: Number.isFinite(p.bub3) ? p.bub3 : 0,
              }))
            )
          );
          const bubMarkers: SeriesMarker<Time>[] = bubSeries
            .filter((p) => p.signal !== null)
            .map((p) => ({
              time: p.time as Time,
              position: p.signal === 'DİP' ? 'belowBar' : 'aboveBar',
              color: p.signal === 'DİP' ? '#10b981' : '#ef4444',
              shape: p.signal === 'DİP' ? 'arrowUp' : 'arrowDown',
              text: p.signal === 'DİP' ? 'Dip · Al' : 'Tepe · Sat',
            }));
          primary.setMarkers(sanitizeMarkers(bubMarkers));
        } else {
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(
              safeCandles.map((c, i) => ({
                time: c.time as Time,
                value: Number.isFinite(computedOverlays.invFisher[i]) ? computedOverlays.invFisher[i] * 50 : 0,
              }))
            )
          );
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'BUB3') {
        const assBub = assessment?.bub3?.series;
        const bubAligned =
          assBub &&
          assBub.length === safeCandles.length &&
          assBub[0]?.time === safeCandles[0]?.time &&
          assBub[assBub.length - 1]?.time === safeCandles[safeCandles.length - 1]?.time;
        const bubSeries = bubAligned
          ? assBub
          : computeBub3(safeCandles, computedOverlays.arr).series;
        if (bubSeries && bubSeries.length > 0) {
          (aux1 as ISeriesApi<'Histogram'>)?.setData(
            sanitizeHistData(
              bubSeries.map((p) => ({
                time: p.time as Time,
                value: Number.isFinite(p.macdHist) ? p.macdHist : 0,
                color: p.macdHist >= 0 ? 'rgba(16,185,129,0.38)' : 'rgba(239,68,68,0.38)',
              }))
            )
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(
              bubSeries.map((p) => ({
                time: p.time as Time,
                value: Number.isFinite(p.stochK) ? p.stochK : 50,
              }))
            )
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(
              bubSeries.map((p) => ({
                time: p.time as Time,
                value: Number.isFinite(p.bub3) ? p.bub3 : 0,
              }))
            )
          );
          const bubMarkers: SeriesMarker<Time>[] = bubSeries
            .filter((p) => p.signal !== null)
            .map((p) => ({
              time: p.time as Time,
              position: p.signal === 'DİP' ? 'belowBar' : 'aboveBar',
              color: p.signal === 'DİP' ? '#10b981' : '#ef4444',
              shape: p.signal === 'DİP' ? 'arrowUp' : 'arrowDown',
              text: p.signal === 'DİP' ? 'Dip · Al' : 'Tepe · Sat',
            }));
          primary.setMarkers(sanitizeMarkers(bubMarkers));
        } else {
          (aux1 as ISeriesApi<'Histogram'>)?.setData(
            sanitizeHistData(
              safeCandles.map((c, i) => {
                const v = Number.isFinite(computedOverlays.macd.hist[i]) ? computedOverlays.macd.hist[i] : 0;
                return {
                  time: c.time as Time,
                  value: v,
                  color: v >= 0 ? 'rgba(16,185,129,0.38)' : 'rgba(239,68,68,0.38)',
                };
              })
            )
          );
          (aux2 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.stoch.k));
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(
              safeCandles.map((c, i) => ({
                time: c.time as Time,
                value: Number.isFinite(computedOverlays.invFisher[i]) ? computedOverlays.invFisher[i] * 50 : 0,
              }))
            )
          );
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'RSI') {
        const rsiCombo = computedOverlays.classicCombo?.RSI;
        if (rsiCombo?.rsiBbUpper) {
          (aux2 as ISeriesApi<'Line'>)?.setData(toLineData(rsiCombo.rsiBbUpper));
        }
        if (rsiCombo?.rsiBbLower) {
          aux3?.setData(toLineData(rsiCombo.rsiBbLower));
        }
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.rsi));
        (aux1 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.rsiSignal));
        primary.setMarkers(
          sanitizeMarkers(
            (rsiCombo?.markers ?? []).map((m) => ({
              time: m.time as Time,
              position: m.position,
              color: m.color,
              shape: m.shape,
              text: m.text,
            }))
          )
        );
        return;
      }

      if (panelType === 'STOCHRSI') {
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.stoch.k));
        (aux1 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.stoch.d));
        primary.setMarkers(
          sanitizeMarkers(
            (computedOverlays.classicCombo?.STOCHRSI.markers ?? []).map((m) => ({
              time: m.time as Time,
              position: m.position,
              color: m.color,
              shape: m.shape,
              text: m.text,
            }))
          )
        );
        return;
      }

      if (panelType === 'MACD') {
        (aux1 as ISeriesApi<'Histogram'>)?.setData(
          sanitizeHistData(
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
          )
        );
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.macd.macd));
        (aux2 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.macd.signal));
        primary.setMarkers(
          sanitizeMarkers(
            (computedOverlays.classicCombo?.MACD.markers ?? []).map((m) => ({
              time: m.time as Time,
              position: m.position,
              color: m.color,
              shape: m.shape,
              text: m.text,
            }))
          )
        );
        return;
      }

      if (panelType === 'OBV_CVD') {
        (aux1 as ISeriesApi<'Histogram'>)?.setData(
          sanitizeHistData(
            safeCandles.map((c, i) => {
              const val = Number.isFinite(computedOverlays.cvdDelta[i]) ? computedOverlays.cvdDelta[i] : 0;
              return {
                time: c.time as Time,
                value: val,
                color: val >= 0 ? 'rgba(16,185,129,0.45)' : 'rgba(239,68,68,0.45)',
              };
            })
          )
        );
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.cvd));
        (aux2 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.cvdEma));
        primary.setMarkers(
          sanitizeMarkers(
            (computedOverlays.classicCombo?.OBV_CVD.markers ?? []).map((m) => ({
              time: m.time as Time,
              position: m.position,
              color: m.color,
              shape: m.shape,
              text: m.text,
            }))
          )
        );
        return;
      }

      if (panelType === 'WAVETREND') {
        (primary as ISeriesApi<'Line'>).setData(toLineData(computedOverlays.wt.wt1));
        (aux1 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.wt.wt2));
        primary.setMarkers(
          sanitizeMarkers(
            (computedOverlays.classicCombo?.WAVETREND.markers ?? []).map((m) => ({
              time: m.time as Time,
              position: m.position,
              color: m.color,
              shape: m.shape,
              text: m.text,
            }))
          )
        );
        return;
      }

      if (panelType === 'SQUEEZE') {
        const hist = primary as ISeriesApi<'Histogram'>;
        hist.setData(
          sanitizeHistData(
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
          )
        );
        const comboSqzMarkers = (computedOverlays.classicCombo?.SQUEEZE.markers ?? []).map((m) => ({
          time: m.time as Time,
          position: m.position,
          color: m.color,
          shape: m.shape,
          text: m.text,
        }));
        hist.setMarkers(sanitizeMarkers(comboSqzMarkers));
        return;
      }

      if (panelType === 'NQ_REVERSAL_MATRIX') {
        const rm = computedOverlays.nqSuite.reversalMatrix.series;
        if (rm.length > 0) {
          hist?.setData(
            sanitizeHistData(
              rm.map((p) => ({
                time: p.time as Time,
                value: p.netBias,
                color: p.netBias >= 0 ? 'rgba(16,185,129,0.52)' : 'rgba(244,63,94,0.52)',
              }))
            )
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(sanitizeLineData(rm.map((p) => ({ time: p.time as Time, value: p.topScore }))));
          (primary as ISeriesApi<'Line'>).setData(sanitizeLineData(rm.map((p) => ({ time: p.time as Time, value: p.bottomScore }))));
          const rmMarkers: SeriesMarker<Time>[] = [];
          let lastBullIdx = -99;
          let lastBearIdx = -99;
          rm.forEach((p, idx) => {
            if (!p.signal || !safeCandles[idx]?.isClosed) return;
            const bull = p.signal === 'DİP ADAYI' || p.signal === 'GÜÇLÜ DİP';
            if (bull && idx - lastBullIdx < 7) return;
            if (!bull && idx - lastBearIdx < 7) return;
            if (bull) lastBullIdx = idx;
            else lastBearIdx = idx;
            rmMarkers.push({
              time: p.time as Time,
              position: bull ? 'belowBar' : 'aboveBar',
              color: bull ? '#10b981' : '#f43f5e',
              shape: bull ? 'arrowUp' : 'arrowDown',
              text: bull ? 'Dip · Al' : 'Tepe · Sat',
            });
          });
          primary.setMarkers(sanitizeMarkers(rmMarkers));
        } else {
          hist?.setData([]);
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'NQ_FLOW_PULSE') {
        const fp = computedOverlays.nqSuite.flowPulse.series;
        if (fp.length > 0) {
          hist?.setData(
            sanitizeHistData(
              fp.map((p) => ({
                time: p.time as Time,
                value: p.deltaBase,
                color: p.deltaBase >= 0 ? 'rgba(16,185,129,0.48)' : 'rgba(244,63,94,0.48)',
              }))
            )
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(fp.map((p) => ({ time: p.time as Time, value: p.imbalance * 100 })))
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(
              fp.map((p) => ({
                time: p.time as Time,
                value: typeof p.flowScore === 'number' ? p.flowScore : p.imbalance * 100,
              }))
            )
          );
          const fpMarkers: SeriesMarker<Time>[] = fp
            .filter((p, idx) => Boolean(safeCandles[idx]?.isClosed) && (p.flowSignal != null || p.absorptionTag !== null))
            .map((p) => {
              const sig =
                p.flowSignal ??
                (p.absorptionTag === 'BULL_ABSORB' ? 'DİP AL' : 'TEPE SAT');
              const isBull = sig === 'DİP AL' || sig === 'AL';
              const plainLabel =
                sig === 'DİP AL'
                  ? 'Dip · Al'
                  : sig === 'AL'
                  ? 'Alım Baskısı'
                  : sig === 'TEPE SAT'
                  ? 'Tepe · Sat'
                  : 'Satış Baskısı';
              return {
                time: p.time as Time,
                position: isBull ? 'belowBar' : 'aboveBar',
                color: sig === 'DİP AL' ? '#14b8a6' : sig === 'AL' ? '#10b981' : sig === 'TEPE SAT' ? '#fb923c' : '#f43f5e',
                shape: isBull ? 'arrowUp' : 'arrowDown',
                text: plainLabel,
              };
            });
          primary.setMarkers(sanitizeMarkers(fpMarkers));
        } else {
          hist?.setData([]);
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'NQ_MOMENTUM_VECTOR') {
        const mv = computedOverlays.nqSuite.momentumVector.series;
        if (mv.length > 0) {
          hist?.setData(
            sanitizeHistData(
              mv.map((p) => ({
                time: p.time as Time,
                value: p.velocity * 100,
                color: p.velocity >= 0 ? 'rgba(16,185,129,0.52)' : 'rgba(244,63,94,0.52)',
              }))
            )
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(sanitizeLineData(mv.map((p) => ({ time: p.time as Time, value: p.upperBand * 100 }))));
          (aux2 as ISeriesApi<'Line'>)?.setData(sanitizeLineData(mv.map((p) => ({ time: p.time as Time, value: p.lowerBand * 100 }))));
          (primary as ISeriesApi<'Line'>).setData(sanitizeLineData(mv.map((p) => ({ time: p.time as Time, value: p.m * 100 }))));
          const mvMarkers: SeriesMarker<Time>[] = mv
            .filter((p, idx) => Boolean(safeCandles[idx]?.isClosed) && (p.actionTag != null || p.signal !== null))
            .map((p) => {
              const tag = p.actionTag ?? (p.signal === 'BULL_TURN' ? 'DİP AL' : 'TEPE SAT');
              const isBull = tag === 'DİP AL' || tag === 'AL';
              const plainLabel =
                tag === 'DİP AL'
                  ? 'Dip · Al'
                  : tag === 'AL'
                  ? 'Yükseliş'
                  : tag === 'TEPE SAT'
                  ? 'Tepe · Sat'
                  : 'Düşüş';
              return {
                time: p.time as Time,
                position: isBull ? 'belowBar' : 'aboveBar',
                color: tag === 'DİP AL' ? '#14b8a6' : tag === 'AL' ? '#10b981' : tag === 'TEPE SAT' ? '#f59e0b' : '#f43f5e',
                shape: isBull ? 'arrowUp' : 'arrowDown',
                text: plainLabel,
              };
            });
          primary.setMarkers(sanitizeMarkers(mvMarkers));
        } else {
          hist?.setData([]);
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (aux2 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'NQ_DIVERGENCE_GRAPH') {
        const dg = computedOverlays.nqSuite.divergenceGraph.series;
        if (dg.length > 0) {
          (aux1 as ISeriesApi<'Line'>)?.setData(sanitizeLineData(dg.map((p) => ({ time: p.time as Time, value: p.cvdNorm * 100 }))));
          (primary as ISeriesApi<'Line'>).setData(sanitizeLineData(dg.map((p) => ({ time: p.time as Time, value: p.m * 100 }))));
          const dgMarkers: SeriesMarker<Time>[] = dg
            .filter((p) => p.eventKind !== null)
            .map((p) => {
              const bull = p.eventKind!.includes('BULL');
              const isHidden = p.eventKind!.startsWith('HID');
              const label = isHidden
                ? bull
                  ? 'Gizli Yükseliş'
                  : 'Gizli Düşüş'
                : bull
                ? 'Dip · Al'
                : 'Tepe · Sat';
              return {
                time: p.time as Time,
                position: bull ? 'belowBar' : 'aboveBar',
                color: isHidden ? '#f59e0b' : bull ? '#10b981' : '#f43f5e',
                shape: bull ? 'arrowUp' : 'arrowDown',
                text: label,
              };
            });
          primary.setMarkers(sanitizeMarkers(dgMarkers));
        } else {
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'NQ_PRESSURE_RADAR') {
        const pr = computedOverlays.nqSuite.pressureRadar.series;
        if (pr.length > 0) {
          hist?.setData(
            sanitizeHistData(
              pr.map((p) => ({
                time: p.time as Time,
                value: p.oiDeltaLog !== null ? p.oiDeltaLog * 1000 : 0,
                color: (p.oiDeltaLog ?? 0) >= 0 ? 'rgba(16,185,129,0.5)' : 'rgba(244,63,94,0.5)',
              }))
            )
          );
          const hasPremPoint = pr.some((p) => p.premiumPct !== null && Number.isFinite(p.premiumPct));
          const hasFundPoint = pr.some((p) => p.fundingBps !== null && Number.isFinite(p.fundingBps));
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(
              pr.map((p) =>
                p.premiumPct !== null && Number.isFinite(p.premiumPct)
                  ? { time: p.time as Time, value: p.premiumPct * 100 }
                  : hasPremPoint
                  ? { time: p.time as Time }
                  : { time: p.time as Time, value: 0 }
              )
            )
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(
              pr.map((p) =>
                p.fundingBps !== null && Number.isFinite(p.fundingBps)
                  ? { time: p.time as Time, value: p.fundingBps }
                  : hasFundPoint
                  ? { time: p.time as Time }
                  : { time: p.time as Time, value: 0 }
              )
            )
          );
          const prMarkers: SeriesMarker<Time>[] = [];
          let lastPrIdx = -99;
          pr.forEach((p, idx) => {
            if (idx === 0 || idx - lastPrIdx < 8 || !safeCandles[idx]?.isClosed) return;
            const cz = p.crowdingZ ?? 0;
            const oiD = p.oiDeltaLog ?? 0;
            if (cz <= -1.3 && oiD > 0) {
              prMarkers.push({
                time: p.time as Time,
                position: 'belowBar',
                color: '#10b981',
                shape: 'arrowUp',
                text: 'Dip · Al',
              });
              lastPrIdx = idx;
            } else if (cz >= 1.3 && oiD > 0) {
              prMarkers.push({
                time: p.time as Time,
                position: 'aboveBar',
                color: '#f43f5e',
                shape: 'arrowDown',
                text: 'Tepe · Sat',
              });
              lastPrIdx = idx;
            }
          });
          primary.setMarkers(sanitizeMarkers(prMarkers));
        } else {
          hist?.setData([]);
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'NQ_IMPULSE_COMPRESSION') {
        const ic = computedOverlays.nqSuite.impulseCompression.series;
        if (ic.length > 0) {
          hist?.setData(
            sanitizeHistData(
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
            )
          );
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(ic.map((p) => ({ time: p.time as Time, value: p.volAccel * 100 })))
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(ic.map((p) => ({ time: p.time as Time, value: p.composite * 100 })))
          );
          const icMarkers: SeriesMarker<Time>[] = ic
            .filter((p, idx) => Boolean(safeCandles[idx]?.isClosed) && p.signal != null)
            .map((p) => {
              const sig = p.signal!;
              const isBull = sig === 'PATLAMA AL' || sig === 'DİP AL';
              const isSqueeze = sig === 'SIKIŞMA';
              const plainLabel = isSqueeze
                ? 'Sıkışma'
                : sig === 'DİP AL'
                ? 'Dip · Al'
                : sig === 'PATLAMA AL'
                ? 'Yukarı Kırılım'
                : sig === 'TEPE SAT'
                ? 'Tepe · Sat'
                : 'Aşağı Kırılım';
              return {
                time: p.time as Time,
                position: isSqueeze ? 'inBar' : isBull ? 'belowBar' : 'aboveBar',
                color: isSqueeze ? '#f59e0b' : sig === 'DİP AL' ? '#14b8a6' : isBull ? '#10b981' : '#f43f5e',
                shape: isSqueeze ? 'circle' : isBull ? 'arrowUp' : 'arrowDown',
                text: plainLabel,
              };
            });
          primary.setMarkers(sanitizeMarkers(icMarkers));
        } else {
          hist?.setData([]);
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      if (panelType === 'NQ_PROBABILITY_COMPASS') {
        const pc = computedOverlays.nqSuite.probabilityCompass.series;
        if (pc.length > 0) {
          (aux1 as ISeriesApi<'Line'>)?.setData(
            sanitizeLineData(
              pc.map((p) =>
                p.pTpFirst !== null && Number.isFinite(p.pTpFirst)
                  ? { time: p.time as Time, value: p.pTpFirst * 100 }
                  : { time: p.time as Time }
              )
            )
          );
          (primary as ISeriesApi<'Line'>).setData(
            sanitizeLineData(
              pc.map((p) =>
                p.pNetWin !== null && Number.isFinite(p.pNetWin)
                  ? { time: p.time as Time, value: p.pNetWin * 100 }
                  : { time: p.time as Time }
              )
            )
          );
          const pcMarkers: SeriesMarker<Time>[] = [];
          let lastIdx = -99;
          pc.forEach((p, idx) => {
            if (p.isInsufficientSample || p.pNetWin === null || idx - lastIdx < 10) return;
            const mvPt = computedOverlays.nqSuite.momentumVector.series[idx];
            const isLong = (mvPt?.m ?? 0) >= 0;
            if (p.pNetWin >= 0.62) {
              lastIdx = idx;
              pcMarkers.push({
                time: p.time as Time,
                position: isLong ? 'belowBar' : 'aboveBar',
                color: isLong ? '#10b981' : '#f43f5e',
                shape: isLong ? 'arrowUp' : 'arrowDown',
                text: isLong ? 'Yükseliş' : 'Düşüş',
              });
            }
          });
          primary.setMarkers(sanitizeMarkers(pcMarkers));
        } else {
          (aux1 as ISeriesApi<'Line'>)?.setData(wsLine);
          (primary as ISeriesApi<'Line'>).setData(wsLine);
          primary.setMarkers([]);
        }
        return;
      }

      (primary as ISeriesApi<'Histogram'>).setData(
        sanitizeHistData(
          safeCandles.map((c, i) => {
            const isSpike = computedOverlays.rvol[i] >= 1.8;
            return {
              time: c.time as Time,
              value: Number.isFinite(c.volume) ? c.volume : 0,
              color: isSpike
                ? c.close >= c.open
                  ? '#22c55e'
                  : '#f43f5e'
                : c.close >= c.open
                ? 'rgba(16,185,129,0.5)'
                : 'rgba(239,68,68,0.5)',
            };
          })
        )
      );
      (aux1 as ISeriesApi<'Line'>)?.setData(toLineData(computedOverlays.volSma20));
      primary.setMarkers(
        sanitizeMarkers(
          (computedOverlays.classicCombo?.VOLUME.markers ?? []).map((m) => ({
            time: m.time as Time,
            position: m.position,
            color: m.color,
            shape: m.shape,
            text: m.text,
          }))
        )
      );
    };

    if (sub1Chart && sub1Set) {
      updateSubSeries(sub1Set);
    }
    if (sub2Chart && sub2Set) {
      updateSubSeries(sub2Set);
    }

    const totalBars = safeCandles.length;
    const nextViewportKey = `${symbol}:${timeframe}:${barStepSec}`;
    const prevMeta = prevCandlesMetaRef.current;
    const prependedHistory =
      prevMeta !== null &&
      prevMeta.viewportKey === nextViewportKey &&
      safeCandles[0]?.time < prevMeta.firstTime;
    const datasetReset =
      prevMeta !== null &&
      !prependedHistory &&
      (prevMeta.viewportKey !== nextViewportKey ||
        Math.abs((safeCandles[0]?.time ?? 0) - prevMeta.firstTime) > Math.max(barStepSec, expectedStepSec) * 4);
    const viewportChanged =
      viewportKeyRef.current !== nextViewportKey || datasetReset || !initialRangeAppliedRef.current;
    const indicatorChanged = prevIndicatorSigRef.current !== indicatorSig;

    const applyRangeToAllCharts = (targetRange: LogicalRange | null, useFitContent: boolean) => {
      syncLockRef.current = true;
      lastRangeProgrammaticAtRef.current = Date.now();
      const bounded = targetRange ? clampRangeBounds(targetRange, totalBars) : null;
      if (bounded && !useFitContent) {
        canonicalLogicalRangeRef.current = bounded;
      }
      markProgrammaticSync(mainChart, 90);
      markProgrammaticSync(sub1Chart, 90);
      markProgrammaticSync(sub2Chart, 90);
      try {
        if (useFitContent || !bounded) {
          mainChart.timeScale().fitContent();
          sub1Chart?.timeScale().fitContent();
          sub2Chart?.timeScale().fitContent();
        } else {
          mainChart.timeScale().setVisibleLogicalRange(bounded);
          sub1Chart?.timeScale().setVisibleLogicalRange(bounded);
          sub2Chart?.timeScale().setVisibleLogicalRange(bounded);
        }
        if (sub1Chart && sub1ChartRef.current === sub1Chart) sub1ReadyRef.current = true;
        if (sub2Chart && sub2ChartRef.current === sub2Chart) sub2ReadyRef.current = true;
      } catch {
        // Ignore transient range errors during rapid mount/unmount
      } finally {
        syncLockRef.current = false;
      }
      requestAnimationFrame(() => {
        if (mainChartRef.current !== mainChart) return;
        syncPriceScaleWidths();
        const resolved = useFitContent
          ? mainChart.timeScale().getVisibleLogicalRange()
          : (bounded ?? canonicalLogicalRangeRef.current);
        if (resolved) {
          canonicalLogicalRangeRef.current = resolved;
        }
        if (sub1Chart && sub1ChartRef.current === sub1Chart) {
          if (resolved) {
            markProgrammaticSync(sub1Chart, 65);
            try {
              sub1Chart.timeScale().setVisibleLogicalRange(resolved);
            } catch {
              // ignore
            }
          }
          sub1ReadyRef.current = true;
        }
        if (sub2Chart && sub2ChartRef.current === sub2Chart) {
          if (resolved) {
            markProgrammaticSync(sub2Chart, 65);
            try {
              sub2Chart.timeScale().setVisibleLogicalRange(resolved);
            } catch {
              // ignore
            }
          }
          sub2ReadyRef.current = true;
        }
      });
    };

    if (viewportChanged) {
      viewportKeyRef.current = nextViewportKey;
      initialRangeAppliedRef.current = true;
      userScrolledHistoryRef.current = false;
      userInteractedSinceOpenRef.current = false;
      setIsScrolledBack(false);
      manualYZoomRef.current = false;
      setIsYZoomed(false);
      try {
        mainChart.priceScale('right').applyOptions({ autoScale: true });
      } catch {
        // ignore
      }
      const visibleBars = Math.min(110, Math.max(45, totalBars));
      const liveAnchorRange =
        totalBars > visibleBars
          ? ({ from: totalBars - visibleBars, to: totalBars + 6 } as unknown as LogicalRange)
          : ({ from: -2, to: totalBars + 6 } as unknown as LogicalRange);
      applyRangeToAllCharts(liveAnchorRange, false);

      if (viewportSettleTimerRef.current) clearTimeout(viewportSettleTimerRef.current);
      viewportSettleTimerRef.current = setTimeout(() => {
        if (
          mainChartRef.current !== mainChart ||
          userInteractedSinceOpenRef.current ||
          userScrolledHistoryRef.current
        ) {
          return;
        }
        try {
          const curRange = mainChart.timeScale().getVisibleLogicalRange();
          if (!curRange || curRange.to < totalBars - 1) {
            lastRangeProgrammaticAtRef.current = Date.now();
            markProgrammaticSync(mainChart, 90);
            markProgrammaticSync(sub1ChartRef.current, 90);
            markProgrammaticSync(sub2ChartRef.current, 90);
            mainChart.timeScale().setVisibleLogicalRange(liveAnchorRange);
            if (sub1ChartRef.current && sub1ReadyRef.current) {
              sub1ChartRef.current.timeScale().setVisibleLogicalRange(liveAnchorRange);
            }
            if (sub2ChartRef.current && sub2ReadyRef.current) {
              sub2ChartRef.current.timeScale().setVisibleLogicalRange(liveAnchorRange);
            }
            setIsScrolledBack(false);
          }
        } catch {
          // ignore settle re-anchor error
        }
      }, 75);
    } else if (prependedHistory && prevMeta) {
      const idxOfOldFirst = safeCandles.findIndex((c) => c.time === prevMeta.firstTime);
      const addedBars = idxOfOldFirst > 0 ? idxOfOldFirst : Math.max(0, totalBars - prevMeta.count);
      const curRange = preSetDataRange ?? mainChart.timeScale().getVisibleLogicalRange();
      if (addedBars > 0 && curRange) {
        const shiftedRange = {
          from: curRange.from + addedBars,
          to: curRange.to + addedBars,
        } as unknown as LogicalRange;
        applyRangeToAllCharts(shiftedRange, false);
      }
    } else if (indicatorChanged) {
      if (!manualYZoomRef.current) {
        try {
          mainChart.priceScale('right').applyOptions({ autoScale: true });
        } catch {
          // ignore
        }
      }
      const curRange = mainChart.timeScale().getVisibleLogicalRange() ?? canonicalLogicalRangeRef.current;
      if (curRange && (userInteractedSinceOpenRef.current || userScrolledHistoryRef.current)) {
        applyRangeToAllCharts(curRange, false);
      } else if (!userScrolledHistoryRef.current && !userInteractedSinceOpenRef.current) {
        const curSpan = curRange ? Math.max(35, Math.min(240, curRange.to - curRange.from)) : 110;
        if (totalBars > curSpan) {
          const snapped = { from: totalBars - curSpan, to: totalBars + 6 } as unknown as LogicalRange;
          applyRangeToAllCharts(snapped, false);
        } else {
          applyRangeToAllCharts(null, true);
        }
      } else if (curRange) {
        applyRangeToAllCharts(curRange, false);
      }
    } else {
      const curRange = mainChart.timeScale().getVisibleLogicalRange();
      if (curRange && ((sub1Chart && !sub1ReadyRef.current) || (sub2Chart && !sub2ReadyRef.current))) {
        applyRangeToAllCharts(curRange, false);
      } else {
        requestAnimationFrame(syncPriceScaleWidths);
      }
    }

    prevIndicatorSigRef.current = indicatorSig;
    prevCandlesMetaRef.current = {
      viewportKey: nextViewportKey,
      count: totalBars,
      firstTime: safeCandles[0]?.time ?? 0,
      lastTime: lastC?.time ?? 0,
    };

    lastFullRenderRef.current = renderStructKey;
    lastRenderedCandleTimeRef.current = lastC?.time ?? -Infinity;
    lastRenderedFirstTimeRef.current = safeCandles[0]?.time ?? -Infinity;
    lastRenderedPrevCloseRef.current = n >= 2 ? safeCandles[n - 2]?.close ?? -Infinity : -Infinity;
    } catch (err) {
      lastFullRenderRef.current = '';
      lastCandleDataKeyRef.current = '';
      lastVolumeDataKeyRef.current = '';
      lastRenderedCandleTimeRef.current = -Infinity;
      lastRenderedFirstTimeRef.current = -Infinity;
      lastRenderedPrevCloseRef.current = -Infinity;
      try {
        mainSeries.candle.setMarkers([]);
        mainSeries.candle.setData(
          safeCandles.map((c) => ({
            time: c.time as Time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          }))
        );
      } catch {
        // ignore secondary recovery error
      }
      console.warn('[ChartWorkspace] chart sync recovery:', err);
    }
  }, [symbol, timeframe, safeCandles, computedOverlays, overlays, assessment, subPanel1, subPanel2, theme, priceAlerts, isCleanChart]);

  // Sync Native LightweightCharts Primitive (Zero-Drift AutoFib, Thin Trendlines, S/R, Kumo Cloud, PatternOverlay)
  useEffect(() => {
    const ichimokuCloud =
      !isCleanChart &&
      (overlays.ichimoku || overlays.nqIchimokuFusion) &&
      computedOverlays?.ichi &&
      computedOverlays.ichi.spanA.length === closedGeoCandles.length
        ? closedGeoCandles
            .map((c, i) => ({
              time: c.time,
              spanA: computedOverlays.ichi.spanA[i],
              spanB: computedOverlays.ichi.spanB[i],
            }))
            .filter((p) => Number.isFinite(p.spanA) && Number.isFinite(p.spanB))
        : undefined;

    try {
      geoPrimitiveRef.current?.setData({
        geo: isCleanChart ? null : autoGeometry,
        overlays: isCleanChart
          ? {
              ...overlays,
              supportResistance: false,
              trendlines: false,
              fibonacci: false,
              patternOverlay: false,
              ichimoku: false,
              nqIchimokuFusion: false,
              utNadaraya: false,
              nqStructureAtlas: false,
              nqCompressionCorridor: false,
              obFvg: false,
            }
          : overlays,
        candles: closedGeoCandles,
        isDark,
        focusedEvidenceId: isCleanChart ? null : focusedEvidenceId,
        selectedFormationId: isCleanChart ? null : selectedFormationId,
        ichimokuCloud,
      });
    } catch {
      // Ignore if primitive chart was disposed
    }
  }, [autoGeometry, overlays, closedGeoCandles, isDark, focusedEvidenceId, selectedFormationId, computedOverlays?.ichi, isCleanChart]);

  const lastCandle = candles[candles.length - 1];
  const livePrice = ticker?.lastPrice || lastCandle?.close || 0;
  const pct24h = ticker?.priceChangePercent ?? null;
  const inWatchlist = watchlist.includes(symbol);

  const symbolActiveAlerts = useMemo(
    () => priceAlerts.filter((a) => a.symbol === symbol && a.active),
    [priceAlerts, symbol]
  );

  const activeOverlayLabels = useMemo(() => {
    const labels: string[] = [];
    if (overlays.utBot) labels.push('UT Bot');
    if (overlays.supertrend) labels.push('Supertrend');
    if (overlays.supportResistance) labels.push('D/D');
    if (overlays.trendlines) labels.push('Trend');
    if (overlays.fibonacci) labels.push('AutoFib');
    if (overlays.patternOverlay) {
      const topFm = autoGeometry?.formations?.[0]?.name;
      labels.push(topFm ? `Formasyon (${topFm})` : 'Formasyon');
    }
    if (overlays.utNadaraya) labels.push('UT + Nadaraya');
    if (overlays.ichimoku) labels.push('Kumo');
    if (overlays.nqIchimokuFusion) labels.push('Ichimoku-Fusion');
    if (overlays.nqKernelFusion) labels.push('KernelFusion');
    if (overlays.nqUtFusionX) labels.push('UT Fusion X');
    if (overlays.nqVectorTrend) labels.push('VectorTrend');
    if (overlays.nqStructureAtlas) labels.push('Structure Atlas');
    if (overlays.nqCompressionCorridor) labels.push('Compression');
    if (overlays.bollinger) labels.push('BB');
    if (overlays.keltner) labels.push('Keltner');
    if (overlays.hullSuite) labels.push('Hull');
    if (overlays.sslHybrid) labels.push('SSL');
    if (overlays.nwEnvelope) labels.push('NW Zarf');
    if (overlays.avwap) labels.push('AVWAP');
    if (overlays.vwap) labels.push('VWAP');
    if (overlays.volumeProfile) labels.push('VP');
    if (overlays.obFvg) labels.push('SMC');
    if (overlays.markers) labels.push('Sinyaller');
    return labels.slice(0, 7);
  }, [overlays, autoGeometry?.formations]);

  const describeSubPanel = (panel: SubPanelType | null): { label: string; summary: string } => {
    if (!panel) return { label: '', summary: '' };
    const optLabel = SUB_PANEL_OPTIONS.find((o) => o.key === panel)?.label ?? panel;
    const liveVerdict = resolveSubPanelLiveVerdict(
      panel,
      computedOverlays?.classicCombo ?? null,
      computedOverlays,
      assessment
    );
    if (!liveVerdict) return { label: optLabel, summary: '' };
    return {
      label: optLabel,
      summary: `${liveVerdict.verdict} · ${liveVerdict.detail}`,
    };
  };

  const sub1Verdict = resolveSubPanelLiveVerdict(
    subPanel1,
    computedOverlays?.classicCombo ?? null,
    computedOverlays,
    assessment
  );
  const sub2Verdict = resolveSubPanelLiveVerdict(
    subPanel2,
    computedOverlays?.classicCombo ?? null,
    computedOverlays,
    assessment
  );

  const renderMiniVerdictBadge = (v: SubPanelLiveVerdict | null) => {
    if (!v) return null;
    const toneCls =
      v.tone === 'BULL'
        ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
        : v.tone === 'BEAR'
        ? 'border-rose-500/40 bg-rose-500/12 text-rose-600 dark:text-rose-400'
        : v.tone === 'WARN'
        ? 'border-amber-500/40 bg-amber-500/12 text-amber-600 dark:text-amber-400'
        : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300';
    return (
      <span
        className={`inline-flex items-center gap-1 font-mono text-[10px] font-extrabold px-1.5 py-0.5 rounded border shrink-0 ${toneCls}`}
        title={v.detail}
      >
        <span>{v.verdict}</span>
      </span>
    );
  };

  const enrichWithVerdict = (meta: { label: string; summary: string }, v: SubPanelLiveVerdict | null) => {
    if (!v || meta.summary.startsWith(v.verdict)) return meta;
    return {
      label: meta.label,
      summary: meta.summary ? `${v.verdict} · ${meta.summary}` : v.verdict,
    };
  };

  const sub1CaptureMeta = enrichWithVerdict(describeSubPanel(subPanel1), sub1Verdict);
  const sub2CaptureMeta = enrichWithVerdict(describeSubPanel(subPanel2), sub2Verdict);

  const openPriceContextMenuAt = (clientX: number, clientY: number) => {
    const host = mainContainerRef.current;
    const wrapper = mainChartWrapperRef.current;
    const series = candleSeriesRef.current;
    if (!host || !wrapper || !series) return;
    const hostRect = host.getBoundingClientRect();
    const wrapperRect = wrapper.getBoundingClientRect();
    const localY = clientY - hostRect.top;
    if (localY < 0 || localY > hostRect.height) return;
    const rawPrice = series.coordinateToPrice(localY);
    if (rawPrice === null || !Number.isFinite(rawPrice) || rawPrice <= 0) return;

    const menuWidth = 264;
    const menuHeight = 250;
    const x = Math.max(8, Math.min(wrapperRect.width - menuWidth - 8, clientX - wrapperRect.left));
    const y = Math.max(8, Math.min(wrapperRect.height - menuHeight - 8, clientY - wrapperRect.top));

    setCopiedPriceFlag(false);
    setPriceContextMenu({
      x,
      y,
      price: rawPrice,
      draftPrice: formatEditablePrice(rawPrice),
    });
  };

  const handleChartContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    openPriceContextMenuAt(e.clientX, e.clientY);
  };

  const cancelLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchOriginRef.current = null;
  };

  const handleChartTouchStartCapture = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      cancelLongPressTimer();
      return;
    }
    const touch = e.touches[0];
    const hostRect = mainContainerRef.current?.getBoundingClientRect();
    const rightAxisGuard = Math.max(76, unifiedRightAxisWidthRef.current) + 8;
    if (hostRect && touch.clientX >= hostRect.right - rightAxisGuard) return;
    touchOriginRef.current = { x: touch.clientX, y: touch.clientY };
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      openPriceContextMenuAt(touch.clientX, touch.clientY);
      longPressTimerRef.current = null;
    }, 450);
  };

  const handleChartTouchMoveCapture = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchOriginRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (
      Math.abs(touch.clientX - touchOriginRef.current.x) > 8 ||
      Math.abs(touch.clientY - touchOriginRef.current.y) > 8
    ) {
      cancelLongPressTimer();
    }
  };

  const submitContextPriceAlert = (condition: 'ABOVE' | 'BELOW') => {
    if (!priceContextMenu) return;
    const parsed = Number(priceContextMenu.draftPrice.replace(',', '.'));
    const targetPrice = Number.isFinite(parsed) && parsed > 0 ? parsed : priceContextMenu.price;
    onAddPriceAlert?.({
      id: `${symbol}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      symbol,
      targetPrice,
      condition,
      createdAt: Date.now(),
      active: true,
    });
    setPriceContextMenu(null);
  };

  useEffect(() => {
    if (botOpen && botScrollRef.current) {
      botScrollRef.current.scrollTop = botScrollRef.current.scrollHeight;
    }
  }, [botMessages, botOpen, botLoading]);

  const sendBotMessage = async (rawPrompt: string) => {
    const text = rawPrompt.trim();
    if (!text || botLoading) return;
    const userMsg: AiBotChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
      timestamp: Date.now(),
    };
    const nextHistory = [...botMessages, userMsg];
    setBotMessages(nextHistory);
    setBotInput('');
    setBotError(null);
    setBotLoading(true);
    if (!botOpen) setBotOpen(true);

    try {
      const subConfluence = computedOverlays?.subPanelConfluence ?? assessment?.subPanelConfluence ?? null;
      const evidenceSummary = autoGeometry?.evidence
        ? autoGeometry.evidence
            .filter((e) => e.featured || e.status !== 'NÖTR')
            .slice(0, 8)
            .map((e) => `${e.label}:${e.status}`)
            .join(', ')
        : '';

      const nq = computedOverlays?.nqSuite;
      const icf = nq?.ichimokuFusion;
      const lastClosedIdx = Math.max(0, safeCandles.length - (safeCandles[safeCandles.length - 1]?.isClosed === false ? 2 : 1));
      const intel = macro?.intelligence;
      const tdi = assessment?.tdiPro;
      const stc = computedOverlays?.stcSummary;
      const qqe = computedOverlays?.qqeMod;
      const comp = computedOverlays?.compositeReversal;
      const sf = computedOverlays?.smartFlow;
      const qt = computedOverlays?.quantumTrend;
      const activeOverlaysList = OVERLAY_OPTIONS.filter((o) => overlays[o.key]).map((o) => o.label);

      const res = await fetch('/api/gemini/bot-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.slice(-10).map((m) => ({ role: m.role, text: m.text })),
          context: {
            symbol,
            timeframe,
            price: livePrice,
            change24h: pct24h,
            finalClass: assessment?.finalClass ?? 'NÖTR',
            confidence: assessment?.confidence ?? 50,
            regime: assessment?.regime ?? 'RANGE',
            htfAlignmentLabel: assessment?.htfAlignmentLabel ?? 'Bilinmiyor',
            tradePlan: assessment?.tradePlan ?? null,
            activeOverlays: activeOverlaysList,
            macro: {
              marketTone: intel?.marketTone ?? assessment?.macroImpact?.marketTone ?? 'NÖTR',
              macroScore: intel?.macroScore ?? assessment?.macroImpact?.macroScore ?? null,
              regimeTitle: intel?.regimeTitle ?? assessment?.macroImpact?.regimeTitle ?? '—',
              multiplier: assessment?.macroImpact?.multiplier ?? 1,
              status: assessment?.macroImpact?.status ?? 'NÖTR',
              btcDominance: macro?.btcDominance ?? null,
              usdtDominance: macro?.usdtDominance ?? null,
              ethBtcRatio: macro?.ethBtcRatio ?? null,
              altcoinSeasonIndex: macro?.altcoinSeasonIndex ?? null,
              fearGreedValue: macro?.fearGreedValue ?? null,
              fearGreedLabel: macro?.fearGreedLabel ?? null,
              fearGreed7dTrend: macro?.fearGreed7dTrend ?? null,
              liquidityPulse: intel?.liquidityPulse?.label ?? null,
              liquidityScore: intel?.liquidityPulse?.score ?? null,
              rotationPhase: intel?.rotationPhase?.label ?? null,
              altcoinExposure: intel?.rotationPhase?.altcoinExposure ?? null,
              actionBias: intel?.rotationPhase?.actionBias ?? null,
              horizonDaily: intel?.horizonDiagnosis?.daily
                ? `${intel.horizonDiagnosis.daily.bias} (${intel.horizonDiagnosis.daily.score}/100)`
                : null,
              horizonWeekly: intel?.horizonDiagnosis?.weekly
                ? `${intel.horizonDiagnosis.weekly.bias} (${intel.horizonDiagnosis.weekly.score}/100)`
                : null,
              horizonMonthly: intel?.horizonDiagnosis?.monthly
                ? `${intel.horizonDiagnosis.monthly.bias} (${intel.horizonDiagnosis.monthly.score}/100)`
                : null,
              horizonAlignment: intel?.horizonDiagnosis?.alignmentTitle ?? null,
              usdtCorr: intel?.correlations?.btcVsUsdtD ?? null,
              dxyCorr: intel?.correlations?.btcVsDxy ?? null,
              leadLagNote: intel?.correlations?.leadLagNote ?? null,
              assets: intel?.assets ?? null,
            },
            layerG:
              assessment?.layerG ??
              (onChain
                ? {
                    status:
                      onChain.mvrvZScore != null
                        ? onChain.mvrvZScore <= 1.0
                          ? 'BİRİKİM'
                          : onChain.mvrvZScore >= 3.2
                          ? 'DAĞITIM'
                          : 'NÖTR'
                        : 'NÖTR',
                    multiplier: 1,
                    detail: `MVRV ${onChain.mvrvZScore ?? '—'} · SOPR ${onChain.sopr ?? '—'}`,
                  }
                : {}),
            derivatives: derivatives ?? {},
            subPanelConfluence: subConfluence,
            structureForecast: autoGeometry?.structureForecast ?? assessment?.structureForecast ?? null,
            formations: (autoGeometry?.formations ?? assessment?.formations ?? []).slice(0, 5),
            srLevels: {
              poc: nq?.structureAtlas.currentPoc ?? assessment?.keyMetrics?.poc ?? null,
              vah: nq?.structureAtlas.currentVah ?? assessment?.keyMetrics?.vah ?? null,
              val: nq?.structureAtlas.currentVal ?? assessment?.keyMetrics?.val ?? null,
              supports: assessment?.keyMetrics?.supports?.slice(0, 2).map((p) => `$${formatPrice(p)}`).join(', ') || '—',
              resistances: assessment?.keyMetrics?.resistances?.slice(0, 2).map((p) => `$${formatPrice(p)}`).join(', ') || '—',
            },
            indicators: {
              rsi: assessment?.keyMetrics?.rsi?.toFixed(1) ?? '—',
              adx: assessment?.keyMetrics?.adx?.toFixed(1) ?? '—',
              choppiness: assessment?.keyMetrics?.choppiness?.toFixed(1) ?? '—',
              rvol: assessment?.keyMetrics?.rvol?.toFixed(2) ?? '—',
              supertrend: computedOverlays
                ? computedOverlays.st.direction[lastClosedIdx] === 1
                  ? 'AL'
                  : 'SAT'
                : '—',
              utBot: computedOverlays
                ? computedOverlays.ut.direction[lastClosedIdx] === 1
                  ? 'AL'
                  : 'SAT'
                : '—',
              hull: computedOverlays
                ? computedOverlays.hull.trend[lastClosedIdx] === 1
                  ? 'AL'
                  : 'SAT'
                : '—',
              ema21: computedOverlays ? formatPrice(computedOverlays.ema21[lastClosedIdx]) : '—',
              ema50: computedOverlays ? formatPrice(computedOverlays.ema50[lastClosedIdx]) : '—',
              ema200: computedOverlays ? formatPrice(computedOverlays.ema200[lastClosedIdx]) : '—',
              kumoPos: icf?.cloudPos ?? '—',
              ttmColor: icf?.ttmColor ?? '—',
              ttmVal: icf?.momentumLabel ?? '—',
              squeezeOn: icf ? icf.series[lastClosedIdx]?.squeezeOn : false,
              ichimokuPoz: icf?.positionState ?? 'FLAT',
              ichimokuLatest: icf?.latestSignal
                ? `${icf.latestSignal.label} ($${formatPrice(icf.latestSignal.price)})`
                : 'Yok',
            },
            indicatorCharts: {
              composite: comp?.currentComposite?.toFixed(1) ?? '—',
              compositeSignal: comp?.currentSignalLine?.toFixed(1) ?? '—',
              compositeLast: comp?.lastSignal ? `${comp.lastSignal.type} (${comp.lastSignal.barsAgo}m önce)` : '—',
              tdiRsi: tdi?.series?.[lastClosedIdx]?.rsi?.toFixed(1) ?? tdi?.currentPl?.toFixed(1) ?? '—',
              tdiMbl: tdi?.currentMbl?.toFixed(1) ?? '—',
              tdiLast: tdi?.lastSignal ? `${tdi.lastSignal.type} (${tdi.lastSignal.barsAgo}m)` : '—',
              tdiDiv: tdi?.recentDivergence ? `${tdi.recentDivergence.type} (${tdi.recentDivergence.barsAgo}m)` : 'Yok',
              qqeZone: qqe?.zone ?? '—',
              qqeHist: qqe?.currentHist?.toFixed(2) ?? '—',
              stc: stc?.currentStc?.toFixed(1) ?? '—',
              stcZone: stc?.zone ?? '—',
              stcLast: stc?.lastSignal ? `${stc.lastSignal.type} (${stc.lastSignal.barsAgo}m)` : '—',
              cmf: sf?.currentCmf?.toFixed(3) ?? '—',
              flowImbalance: nq?.flowPulse ? `${(nq.flowPulse.currentImbalance * 100).toFixed(0)}%` : '—',
              flowAbsorption: nq?.flowPulse?.lastAbsorption
                ? `${nq.flowPulse.lastAbsorption.type}`
                : 'Yok',
              quantumTrend: qt
                ? `${qt.phase} (WT1 ${qt.currentWt1.toFixed(1)}${qt.squeezeActive ? ' · SIKIŞMA' : ''})`
                : '—',
              reversalMatrixLast: nq?.reversalMatrix?.lastCandidate
                ? `${nq.reversalMatrix.lastCandidate.type} (Skor ${nq.reversalMatrix.lastCandidate.score.toFixed(0)})`
                : 'Yok',
            },
            evidenceSummary,
            commanderV3: assessment?.commanderV3 ?? null,
            chartReadout: assessment?.chartReadout ?? null,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok || !json?.reply) {
        throw new Error(json?.error || 'AI Quant Bot yanıt üretemedi.');
      }
      setBotMessages((prev) => [
        ...prev,
        {
          id: `m_${Date.now()}`,
          role: 'model',
          text: String(json.reply),
          timestamp: Date.now(),
          model: typeof json.model === 'string' ? json.model : undefined,
        },
      ]);
    } catch (err) {
      setBotError(err instanceof Error ? err.message : 'Bağlantı hatası oluştu.');
    } finally {
      setBotLoading(false);
    }
  };

  const renderKatmanlarPanel = (isFullscreen: boolean) => {
    const isSideDock = viewport.width >= 768 || isLandscapeMobile;
    const icf = computedOverlays?.nqSuite?.ichimokuFusion;
    const subCon = computedOverlays?.subPanelConfluence ?? assessment?.subPanelConfluence;
    const activePresetLabel =
      OVERLAY_PRESETS.find((preset) =>
        (Object.keys(overlays) as (keyof OverlayConfig)[]).every((k) =>
          preset.keys.includes(k) ? overlays[k] : !overlays[k]
        )
      )?.label ?? null;

    const groups: { id: 'COMBO' | 'STRUCTURE' | 'TREND'; title: string; shortLabel: string; accent: string }[] = [
      { id: 'COMBO', title: 'Kombinasyon & Sinyal Motorları', shortLabel: 'Sinyal', accent: 'text-emerald-500' },
      { id: 'STRUCTURE', title: 'Yapı, Likidite & Formasyon', shortLabel: 'Yapı', accent: 'text-sky-500' },
      { id: 'TREND', title: 'Trend & Bant İndikatörleri', shortLabel: 'Trend', accent: 'text-amber-500' },
    ];

    const visibleGroups =
      layerGroupFilter === 'ALL' ? groups : groups.filter((g) => g.id === layerGroupFilter);

    const innerBody = (
      <>
        {/* Live Signal & Combination Summary */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#090e1a] px-3 py-2 text-[11px] font-mono tabular-nums flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-600 dark:text-slate-300">
            <span className="font-bold">
              {assessment?.simpleVerdict?.action === 'AL' ? (
                <span className="text-emerald-500">AL %{assessment.confidence}</span>
              ) : assessment?.simpleVerdict?.action === 'SAT' ? (
                <span className="text-rose-500">SAT %{assessment.confidence}</span>
              ) : (
                <span className="text-amber-500">BEKLE (%{assessment?.confidence ?? 50})</span>
              )}
            </span>
            {icf && (
              <>
                <span className="text-slate-400">·</span>
                <span className={icf.ttmColor === 'LIME' || icf.ttmColor === 'GREEN' ? 'text-emerald-500' : 'text-rose-500'}>
                  {icf.cloudPos}/{icf.ttmColor}
                </span>
              </>
            )}
            {subCon && (
              <>
                <span className="text-slate-400">·</span>
                <span className="text-sky-500">
                  Alt {subCon.alignedCount}/{subCon.totalCount}
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={toggleCleanChart}
            className={`px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
              isCleanChart
                ? 'bg-sky-600 text-white'
                : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-sky-500'
            }`}
          >
            {isCleanChart ? 'Katmanları Geri Aç' : 'Sadece Fiyat (0)'}
          </button>
        </div>

        {/* Timeframe Quick Selector */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
            Zaman Dilimi
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onSelectTimeframe(tf)}
                className={`min-h-[36px] sm:min-h-[30px] rounded-lg text-xs sm:text-[10.5px] font-mono font-semibold cursor-pointer transition-colors ${
                  timeframe === tf
                    ? 'bg-sky-600 text-white'
                    : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b101b] text-slate-600 dark:text-slate-300 hover:border-sky-500'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>

        {/* Quick Scenario Presets */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
            Hazır Görünümler (Temiz · Ajan · Scalp · Swing · Pro)
          </div>
          <div className="grid grid-cols-5 gap-1">
            {OVERLAY_PRESETS.map((preset) => {
              const isActive =
                preset.label === 'Temiz'
                  ? isCleanChart && subPanelsHiddenByClean
                  : !subPanelsHiddenByClean && activePresetLabel === preset.label;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className={`min-h-[36px] sm:min-h-[30px] px-1.5 rounded-lg border text-[11px] sm:text-[10px] font-mono font-semibold cursor-pointer transition-colors ${
                    isActive
                      ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-400'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b101b] text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Layer Search Input (§11.4) */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={layerSearchQuery}
            onChange={(e) => setLayerSearchQuery(e.target.value)}
            placeholder="Katman veya indikatör ara..."
            className="w-full min-h-[36px] pl-8 pr-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b101b] text-xs focus:outline-none focus:border-sky-500"
          />
        </div>

        {/* Category Filter Tabs */}
        <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
          {(
            [
              { id: 'ALL', label: 'Tümü' },
              { id: 'TOP', label: `${timeframe} ★` },
              { id: 'COMBO', label: 'Sinyal' },
              { id: 'STRUCTURE', label: 'Yapı' },
              { id: 'TREND', label: 'Trend' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setLayerGroupFilter(tab.id)}
              className={`min-h-[34px] sm:min-h-[28px] rounded-lg text-[10.5px] font-semibold cursor-pointer transition-colors ${
                layerGroupFilter === tab.id
                  ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Grouped Layer Switch Controls (Sorted Live by Active Timeframe Accuracy %) */}
        <div className="space-y-3">
          {layerGroupFilter === 'TOP' ? (
            <div className="space-y-1.5">
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-teal-500">
                {timeframe} Zaman Diliminde En Doğru Katmanlar
              </div>
              <div className="space-y-1.5">
                {sortedOverlayOptions
                  .filter((opt) => {
                    const q = layerSearchQuery.trim().toLowerCase();
                    return !q || opt.label.toLowerCase().includes(q) || opt.desc.toLowerCase().includes(q);
                  })
                  .map(({ key: k, label, desc, accuracyPct, rank }) => {
                    const enabled = overlays[k];
                    const accTone =
                      accuracyPct >= 75
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : accuracyPct >= 62
                        ? 'border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                        : 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400';
                    return (
                      <div
                        key={k}
                        className={`rounded-xl border px-3 py-2.5 sm:px-2.5 sm:py-2 transition-colors ${
                          enabled
                            ? 'border-sky-500/45 bg-sky-500/8 dark:bg-sky-500/12'
                            : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0b101b] hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          onClick={() => onUpdateOverlays({ ...overlays, [k]: !overlays[k] })}
                          className="w-full flex items-center justify-between gap-3 text-left cursor-pointer min-h-[36px]"
                        >
                          <div className="flex-1 min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs sm:text-[11.5px] font-semibold text-slate-800 dark:text-slate-100 leading-tight">
                              <span className="font-mono text-[10px] text-slate-400">#{rank}</span>
                              <span>{label}</span>
                              <span className={`px-1.5 py-0.2 rounded border font-mono text-[9.5px] font-bold tabular-nums ${accTone}`}>
                                %{accuracyPct}
                              </span>
                            </div>
                            <p className="text-[10.5px] sm:text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                              {desc}
                            </p>
                          </div>
                          <span
                            aria-hidden="true"
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                              enabled ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                                enabled ? 'translate-x-4.5' : 'translate-x-1'
                              }`}
                            />
                          </span>
                        </button>
                      </div>
                    );
                  })}
              </div>
            </div>
          ) : (
            visibleGroups.map((grp) => {
              const q = layerSearchQuery.trim().toLowerCase();
              const groupOpts = sortedOverlayOptions.filter(
                (opt) =>
                  opt.group === grp.id &&
                  (!q || opt.label.toLowerCase().includes(q) || opt.desc.toLowerCase().includes(q))
              );
              if (groupOpts.length === 0) return null;
              return (
              <div key={grp.id} className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className={`text-[10px] font-mono font-bold uppercase tracking-wider ${grp.accent}`}>
                    {grp.title}
                  </span>
                  <span className="text-[9.5px] font-mono text-slate-400">{timeframe} doğruluk sıralı</span>
                </div>
                <div className="space-y-1.5">
                  {groupOpts.map(({ key: k, label, desc, accuracyPct, rank }) => {
                    const enabled = overlays[k];
                    const accTone =
                      accuracyPct >= 75
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : accuracyPct >= 62
                        ? 'border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                        : 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400';
                    return (
                      <div
                        key={k}
                        className={`rounded-xl border px-3 py-2.5 sm:px-2.5 sm:py-2 transition-colors ${
                          enabled
                            ? 'border-sky-500/45 bg-sky-500/8 dark:bg-sky-500/12'
                            : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0b101b] hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          onClick={() => onUpdateOverlays({ ...overlays, [k]: !overlays[k] })}
                          className="w-full flex items-center justify-between gap-3 text-left cursor-pointer min-h-[36px]"
                        >
                          <div className="flex-1 min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs sm:text-[11.5px] font-semibold text-slate-800 dark:text-slate-100 leading-tight">
                              <span>{label}</span>
                              <span className={`px-1.5 py-0.2 rounded border font-mono text-[9.5px] font-bold tabular-nums ${accTone}`}>
                                %{accuracyPct}
                              </span>
                              {rank <= 3 && (
                                <span className="px-1 py-0.2 rounded bg-teal-500/15 text-teal-600 dark:text-teal-400 font-mono text-[9px] font-bold">
                                  {timeframe} #{rank}
                                </span>
                              )}
                            </div>
                            <p className="text-[10.5px] sm:text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                              {desc}
                            </p>
                          </div>
                          <span
                            aria-hidden="true"
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                              enabled ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                                enabled ? 'translate-x-4.5' : 'translate-x-1'
                              }`}
                            />
                          </span>
                        </button>
                      {k === 'markers' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAlgoInfoOpen(true);
                          }}
                          className="mt-1.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-500/15 text-sky-600 dark:text-sky-400 font-mono text-[10px] font-bold hover:bg-sky-500/25 cursor-pointer"
                          title="Sinyal İşaretleri algoritmasını incele"
                        >
                          <Info className="w-3 h-3" />
                          <span>Algoritma Detayı</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            );
          })
          )}
        </div>
      </>
    );

    if (!isSideDock) {
      return (
        <div
          className="fixed inset-0 z-[95] flex flex-col justify-end bg-black/55 backdrop-blur-xs"
          onClick={() => setOverlayMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Grafik Katmanları"
        >
          <div
            ref={katmanlarPanelRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[84dvh] flex flex-col rounded-t-2xl border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0e1525] shadow-2xl pb-safe"
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600 mx-auto mt-2.5 mb-1 shrink-0" />
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Layers className="w-4 h-4 text-sky-500 shrink-0" />
                <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  Grafik Katmanları
                </span>
                <span className="font-mono text-[11px] font-semibold text-sky-600 dark:text-sky-400 tabular-nums shrink-0">
                  {isCleanChart ? 'Temiz (0)' : `${activeLayerCount} aktif`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOverlayMenuOpen(false)}
                aria-label="Katmanları kapat"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 space-y-3">
              {innerBody}
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] shrink-0">
              <button
                type="button"
                onClick={() => setOverlayMenuOpen(false)}
                className="w-full min-h-[44px] rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold tracking-wide cursor-pointer transition-colors"
              >
                Grafiğe Uygula ({activeLayerCount} katman)
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <aside
        ref={katmanlarPanelRef}
        aria-label="Grafik Katmanları Paneli"
        className={`w-80 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-[#0e1525] overflow-y-auto overscroll-contain p-3 space-y-3 ${
          isFullscreen ? 'max-h-[calc(100dvh-96px)]' : 'max-h-[480px]'
        }`}
      >
        {/* Sticky Header */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
              Grafik Katmanları
            </span>
            <span className="font-mono text-[10px] font-semibold text-sky-600 dark:text-sky-400 tabular-nums shrink-0">
              {isCleanChart ? 'Temiz (0)' : `${activeLayerCount} aktif`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOverlayMenuOpen(false)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 cursor-pointer shrink-0"
          >
            <span>Tamam</span>
            <X className="w-3 h-3" />
          </button>
        </div>

        {innerBody}
      </aside>
    );
  };

  const renderIndicatorPanelDrawer = (isFullscreen: boolean) => {
    const isSideDock = viewport.width >= 768 || isLandscapeMobile;
    const MOMENTUM_KEYS: SubPanelType[] = [
      'COMPOSITE_REVERSAL',
      'NQ_REVERSAL_MATRIX',
      'NQ_MOMENTUM_VECTOR',
      'NQ_DIVERGENCE_GRAPH',
      'NQ_IMPULSE_COMPRESSION',
      'QQE_MOD',
      'STC',
      'TDI_PRO',
      'QUANTUM_TREND',
      'EARLY_PULSE',
    ];
    const FLOW_KEYS: SubPanelType[] = [
      'NQ_FLOW_PULSE',
      'NQ_PRESSURE_RADAR',
      'NQ_PROBABILITY_COMPASS',
      'SMART_FLOW',
      'MARKET_REGIME',
      'NEXUS_POWER',
      'BUB3',
    ];
    const CLASSIC_KEYS: SubPanelType[] = [
      'RSI',
      'STOCHRSI',
      'MACD',
      'OBV_CVD',
      'WAVETREND',
      'SQUEEZE',
      'VOLUME',
    ];

    const q = indicatorSearch.trim().toLowerCase();
    const filteredPanels = sortedSubPanelOptions.filter((opt) => {
      if (q && !opt.label.toLowerCase().includes(q) && !opt.key.toLowerCase().includes(q)) return false;
      if (indicatorCatFilter === 'TOP') return opt.rank <= 6;
      if (indicatorCatFilter === 'MOMENTUM') return MOMENTUM_KEYS.includes(opt.key);
      if (indicatorCatFilter === 'FLOW') return FLOW_KEYS.includes(opt.key);
      if (indicatorCatFilter === 'CLASSIC') return CLASSIC_KEYS.includes(opt.key);
      return true;
    });

    const handleAssignIndicatorPanel = (panelKey: SubPanelType) => {
      setSubPanelsHiddenByClean(false);
      if (indicatorSlotTarget === 2) {
        onChangeSubPanel2(panelKey);
      } else {
        onChangeSubPanel1(panelKey);
      }
    };

    const panelBody = (
      <>
        {/* Panel Visibility & Dual-Stack Controls */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setSubPanelsHiddenByClean((v) => !v)}
            className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              !subPanelsHiddenByClean
                ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-300'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b101b] text-slate-600 dark:text-slate-300 hover:border-sky-500'
            }`}
          >
            {subPanelsHiddenByClean ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{subPanelsHiddenByClean ? 'Panelleri Göster' : 'Panelleri Gizle'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (subPanel2) {
                onChangeSubPanel2(null);
                setIndicatorSlotTarget(1);
              } else {
                setSubPanelsHiddenByClean(false);
                const nextBest =
                  sortedSubPanelOptions.find((o) => o.key !== subPanel1)?.key ?? 'QQE_MOD';
                onChangeSubPanel2(nextBest);
                setIndicatorSlotTarget(2);
              }
            }}
            className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              subPanel2
                ? 'border-rose-500/45 bg-rose-500/10 text-rose-600 dark:text-rose-300 hover:bg-rose-500/15'
                : 'border-emerald-500/45 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/20'
            }`}
          >
            {subPanel2 ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{subPanel2 ? '2. Paneli Kapat' : '2. Panel Ekle'}</span>
          </button>
        </div>

        {/* Active Slot Assignment Selector */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
            Atanacak Alt Panel Slotu
          </div>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => setIndicatorSlotTarget(1)}
              className={`min-h-[34px] px-2 py-1 rounded-lg text-[10.5px] font-semibold text-left truncate cursor-pointer transition-colors ${
                indicatorSlotTarget === 1
                  ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span className="font-mono text-[9.5px] text-sky-500 mr-1">P1</span>
              {SUB_PANEL_OPTIONS.find((o) => o.key === subPanel1)?.label.split('·')[0].trim() ?? subPanel1}
            </button>
            <button
              type="button"
              onClick={() => setIndicatorSlotTarget(2)}
              className={`min-h-[34px] px-2 py-1 rounded-lg text-[10.5px] font-semibold text-left truncate cursor-pointer transition-colors ${
                indicatorSlotTarget === 2
                  ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span className="font-mono text-[9.5px] text-emerald-500 mr-1">P2</span>
              {subPanel2
                ? SUB_PANEL_OPTIONS.find((o) => o.key === subPanel2)?.label.split('·')[0].trim() ?? subPanel2
                : 'Boş (Ekle)'}
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={indicatorSearch}
            onChange={(e) => setIndicatorSearch(e.target.value)}
            placeholder="24 indikatör içinde ara (RSI, MACD, TDI...)"
            className="w-full min-h-[36px] pl-8 pr-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b101b] text-xs focus:outline-none focus:border-sky-500"
          />
        </div>

        {/* Category Filter Tabs */}
        <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
          {(
            [
              { id: 'ALL', label: 'Tümü' },
              { id: 'TOP', label: `${timeframe} ★` },
              { id: 'MOMENTUM', label: 'Dönüş' },
              { id: 'FLOW', label: 'Akış' },
              { id: 'CLASSIC', label: 'Klasik' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setIndicatorCatFilter(tab.id)}
              className={`min-h-[32px] sm:min-h-[28px] rounded-lg text-[10.5px] font-semibold cursor-pointer transition-colors ${
                indicatorCatFilter === tab.id
                  ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* All 24 Indicator Panels List */}
        <div className="space-y-1.5">
          {filteredPanels.map((opt) => {
            const isP1 = subPanel1 === opt.key;
            const isP2 = subPanel2 === opt.key;
            const isSelectedForTarget =
              (indicatorSlotTarget === 1 && isP1) || (indicatorSlotTarget === 2 && isP2);

            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => handleAssignIndicatorPanel(opt.key)}
                className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left cursor-pointer transition-colors min-h-[42px] ${
                  isSelectedForTarget
                    ? 'border-sky-500 bg-sky-500/12 dark:bg-sky-500/15'
                    : isP1 || isP2
                    ? 'border-emerald-500/40 bg-emerald-500/6 dark:bg-emerald-500/10'
                    : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0b101b] hover:border-sky-500/50'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs sm:text-[11.5px] font-semibold text-slate-800 dark:text-slate-100 leading-tight">
                    <span className="truncate">{opt.label}</span>
                  </div>
                  {(isP1 || isP2) && (
                    <div className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {isP1 && isP2 ? 'Panel 1 & Panel 2 Aktif' : isP1 ? 'Panel 1 Aktif' : 'Panel 2 Aktif'}
                    </div>
                  )}
                </div>
                {opt.rank <= 3 && (
                  <span className="font-mono text-[10px] font-bold text-teal-600 dark:text-teal-400 shrink-0">
                    ★ Önerilen
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </>
    );

    if (!isSideDock) {
      return (
        <div
          className="fixed inset-0 z-[95] flex flex-col justify-end bg-black/55 backdrop-blur-xs"
          onClick={() => setIndicatorDrawerOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="İndikatör Panelleri"
        >
          <div
            ref={indicatorDrawerRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[84dvh] flex flex-col rounded-t-2xl border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0e1525] shadow-2xl pb-safe"
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600 mx-auto mt-2.5 mb-1 shrink-0" />
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Rows2 className="w-4 h-4 text-sky-500 shrink-0" />
                <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  İndikatör Panelleri (24)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIndicatorDrawerOpen(false)}
                aria-label="İndikatör paneli penceresini kapat"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 space-y-3">
              {panelBody}
            </div>
          </div>
        </div>
      );
    }

    return (
      <aside
        ref={indicatorDrawerRef}
        aria-label="İndikatör Panelleri Yönetimi"
        className={`w-80 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-[#0e1525] overflow-y-auto overscroll-contain p-3 space-y-3 ${
          isFullscreen ? 'max-h-[calc(100dvh-96px)]' : 'max-h-[480px]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <Rows2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
              İndikatör Panelleri (24)
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIndicatorDrawerOpen(false)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 cursor-pointer shrink-0"
          >
            <span>Tamam</span>
            <X className="w-3 h-3" />
          </button>
        </div>
        {panelBody}
      </aside>
    );
  };

  return (
    <section
      ref={workspaceRef}
      onMouseEnter={() => {
        chartAreaHoveredRef.current = true;
      }}
      onMouseLeave={() => {
        chartAreaHoveredRef.current = false;
      }}
      className={
        captureMode
          ? 'fixed inset-0 z-[100] w-full max-w-[100vw] overflow-x-hidden overflow-y-auto overscroll-contain scroll-y-smooth bg-slate-50 dark:bg-[#090d16] px-2 sm:px-4 py-1.5 sm:py-2 space-y-1.5 pt-safe pb-safe px-safe'
          : isFullscreenLayout
          ? 'fixed inset-0 z-[70] w-full max-w-[100vw] overflow-x-hidden overflow-y-auto overscroll-contain scroll-y-smooth bg-slate-50 dark:bg-[#090d16] px-2 sm:px-3 py-1.5 sm:py-2 space-y-2 pt-safe pb-safe px-safe'
          : 'w-full max-w-full min-w-0 space-y-2.5 main-scroll-area'
      }
    >
      {/* Top Bar: Clean Capture Presentation Header OR Fullscreen Compact Strip OR Standard Header */}
      {captureMode ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b101b] px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0 font-mono">
            <div className="flex items-center gap-1.5">
              <CoinLogo symbol={symbol} size={18} />
              <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                {symbol}
              </span>
              <span className="text-slate-400">·</span>
              <span className="text-xs font-bold text-sky-600 dark:text-sky-400">{timeframe}</span>
            </div>
            <span className="text-xs sm:text-sm font-bold tabular-nums text-slate-800 dark:text-slate-100">
              ${formatPrice(livePrice)}
            </span>
            {pct24h !== null && (
              <span
                className={`text-[11px] font-bold tabular-nums ${
                  pct24h >= 0 ? 'text-emerald-500' : 'text-rose-500'
                }`}
              >
                {formatPct(pct24h)}
              </span>
            )}
            {captureOptions.showGuideHeader && assessment && assessment.simpleVerdict.action !== 'BEKLE' && (
              <>
                <span className="text-slate-400 hidden sm:inline">·</span>
                <span
                  className={`text-[11px] font-extrabold ${
                    assessment.simpleVerdict.action === 'AL' ? 'text-emerald-500' : 'text-rose-500'
                  }`}
                >
                  {assessment.simpleVerdict.badgeText} (Güven %{assessment.confidence})
                </span>
              </>
            )}
            {captureOptions.showGuideHeader && activeOverlayLabels.length > 0 && (
              <span className="hidden md:inline font-sans text-[11px] text-slate-500 dark:text-slate-400 truncate">
                · {activeOverlayLabels.join(' · ')}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCaptureMode(false)}
            aria-label="Paylaşım görünümünden çık"
            title="Çık (ESC)"
            className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : isFullscreenLayout ? (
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

            {assessment && assessment.simpleVerdict.action !== 'BEKLE' && (
              <span
                className={`hidden sm:inline-flex font-mono font-extrabold text-[11px] px-2 py-0.5 rounded ${
                  assessment.simpleVerdict.action === 'AL'
                    ? 'bg-emerald-500 text-white'
                    : 'bg-rose-500 text-white'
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

          {/* Right: Layers, Split, Save/Share, Exit Fullscreen */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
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

            <button
              type="button"
              onClick={triggerCleanChart}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                isCleanChart && subPanelsHiddenByClean
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-600 dark:text-sky-400'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-rose-500'
              }`}
              title="Tüm çizim, işaret ve alt panelleri temizle (yalnız mum + hacim)"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>TEMİZLE</span>
            </button>

            <button
              type="button"
              onClick={handleUndoCleanChart}
              disabled={!hasUndoSnapshot && !isCleanChart}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-40 cursor-pointer"
              title="Önceki görünümü geri al"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Geri Al</span>
            </button>

            <button
              type="button"
              onClick={() => setShareModalOpen(true)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-[11px] font-semibold hover:bg-sky-500/20 cursor-pointer"
              title="Grafik ve indikatörleri temiz paylaşım görseli olarak kaydet"
            >
              <Camera className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Kaydet</span>
            </button>

            <div ref={fsIndicatorBoxRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setOverlayMenuOpen(false);
                  setIndicatorDrawerOpen((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                  indicatorDrawerOpen
                    ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-400'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                title="24 Alt İndikatör Panelini Aç/Kapat ve Yönet"
              >
                <Rows2 className="w-3.5 h-3.5" />
                <span>İndikatör</span>
              </button>
            </div>

            <div ref={fsOverlayBoxRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setIndicatorDrawerOpen(false);
                  setOverlayMenuOpen((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                  overlayMenuOpen
                    ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-400'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Katmanlar</span>
              </button>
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

          {/* Row 2: Balanced Coin Search & Active Timeframe/Layer Status (Zamanlar & Katmanlar pinned directly on Chart Toolbar) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div ref={searchBoxRef} className="relative flex-1 min-w-0 sm:max-w-xs">
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2.5 h-8">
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
                <div className="absolute left-0 right-0 top-9 z-50 max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] shadow-xl">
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

            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span>{timeframe} · {autoGeometry?.lookbackBars ?? Math.min(240, safeCandles.length)} bar</span>
              {assessment?.commanderV3 && (
                <span className="hidden sm:inline font-semibold text-sky-600 dark:text-sky-400">
                  {assessment.commanderV3.statusLabel}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 15-System Evidence Strip ("Teyit eden ve çelişen kanıtlar") */}
      {autoGeometry && !isFullscreenLayout && !captureMode && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-2.5 sm:px-3 py-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              <Compass className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Teyit eden ve çelişen kanıtlar</span>
              <span className="text-slate-400 font-normal">·</span>
              <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                {autoGeometry.evidence.length} sistem tarandı
              </span>
              {assessment && assessment.simpleVerdict.action !== 'BEKLE' && (
                <span
                  className={`font-mono font-extrabold text-[10.5px] px-1.5 py-0.5 rounded shrink-0 ${
                    assessment.simpleVerdict.action === 'AL'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                  }`}
                >
                  {assessment.simpleVerdict.badgeText}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] tabular-nums">
              {assessment && (
                <>
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {assessment.simpleVerdict.action === 'BEKLE' ? 'Yön Güveni' : 'Sinyal Güveni'} %{assessment.confidence}
                  </span>
                  <span className="text-slate-400">·</span>
                </>
              )}
              {(assessment?.macroImpact || macro?.intelligence) && (
                <>
                  <span
                    className={`font-semibold ${
                      (assessment?.macroImpact?.macroScore ?? macro?.intelligence?.macroScore ?? 50) >= 56
                        ? 'text-emerald-500'
                        : (assessment?.macroImpact?.macroScore ?? macro?.intelligence?.macroScore ?? 50) <= 44
                        ? 'text-rose-500'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Makro: {assessment?.macroImpact?.marketTone ?? macro?.intelligence?.marketTone ?? 'NÖTR'}
                  </span>
                  <span className="text-slate-400">·</span>
                </>
              )}
              {(() => {
                const isBearBias =
                  assessment?.simpleVerdict.action === 'SAT' ||
                  (assessment?.simpleVerdict.action === 'BEKLE' && (assessment?.unifiedScore ?? 50) < 50);
                return (
                  <>
                    <span className={`font-bold ${isBearBias ? 'text-rose-500' : 'text-emerald-500'}`}>
                      {autoGeometry.confirmCount} teyit
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className={`font-bold ${isBearBias ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {autoGeometry.conflictCount} çelişki
                    </span>
                  </>
                );
              })()}
              <button
                type="button"
                onClick={() => setShowAllEvidence((v) => !v)}
                className="ml-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-300 hover:border-sky-500 cursor-pointer"
              >
                {showAllEvidence ? 'Özet (6)' : `Tümü (${autoGeometry.evidence.length})`}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(showAllEvidence
              ? autoGeometry.evidence
              : autoGeometry.evidence.filter((e) => e.featured)
            ).map((item: SystemEvidenceItem) => {
              const isSelected = focusedEvidenceId === item.id;
              const biasDir =
                assessment?.simpleVerdict.action === 'SAT' ||
                (assessment?.simpleVerdict.action === 'BEKLE' && (assessment?.unifiedScore ?? 50) < 50)
                  ? 'SHORT'
                  : 'LONG';
              const itemDir =
                item.direction ??
                (item.status === 'TEYİT'
                  ? biasDir
                  : item.status === 'ÇELİŞKİ'
                  ? biasDir === 'LONG'
                    ? 'SHORT'
                    : 'LONG'
                  : 'NÖTR');
              const toneClass =
                itemDir === 'LONG'
                  ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : itemDir === 'SHORT'
                  ? 'border-rose-500/45 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300';
              const iconTone =
                itemDir === 'LONG'
                  ? 'text-emerald-500'
                  : itemDir === 'SHORT'
                  ? 'text-rose-500'
                  : 'text-slate-400';
              const selectedRing =
                isSelected
                  ? itemDir === 'LONG'
                    ? 'ring-1 ring-emerald-500 bg-emerald-500/20'
                    : itemDir === 'SHORT'
                    ? 'ring-1 ring-rose-500 bg-rose-500/20'
                    : 'ring-1 ring-sky-500'
                  : '';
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
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-all cursor-pointer ${toneClass} ${selectedRing}`}
                >
                  {item.status === 'TEYİT' ? (
                    <Check className={`w-3 h-3 shrink-0 ${iconTone}`} />
                  ) : item.status === 'ÇELİŞKİ' ? (
                    <AlertTriangle className={`w-3 h-3 shrink-0 ${iconTone}`} />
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
            const activeDir = activeItem?.direction ?? 'NÖTR';
            const summaryLine = activeItem
              ? `${activeItem.label} (${activeDir} · ${activeItem.status}): ${activeItem.detail}`
              : `${autoGeometry.geometryPatternLabel}${
                  autoGeometry.fib ? ` · ${autoGeometry.fib.summaryText}` : ''
                }`;
            return (
              <div className="flex items-center justify-between gap-2 pt-0.5 text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                <span
                  className={`truncate ${
                    activeItem
                      ? activeDir === 'LONG'
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : activeDir === 'SHORT'
                        ? 'text-rose-600 dark:text-rose-400 font-semibold'
                        : ''
                      : ''
                  }`}
                >
                  {summaryLine}
                </span>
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
          {autoGeometry.mtfSharedSrAlerts && autoGeometry.mtfSharedSrAlerts.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
              {autoGeometry.mtfSharedSrAlerts.slice(0, 3).map((al, i) => (
                <button
                  key={`${al.kind}-${al.price}-${i}`}
                  type="button"
                  onClick={() => {
                    setFocusedEvidenceId('memory_sr');
                    if (!overlays.supportResistance) {
                      onUpdateOverlays({ ...overlays, supportResistance: true });
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10.5px] font-mono font-bold cursor-pointer transition-colors ${
                    al.kind === 'SUPPORT'
                      ? 'border-emerald-700/70 bg-emerald-950/80 text-emerald-300 hover:bg-emerald-900/90'
                      : 'border-rose-700/70 bg-rose-950/75 text-rose-300 hover:bg-rose-900/85'
                  }`}
                  title="Ortak zaman dilimlerinde aynı fiyata denk gelen S/R bölgesini grafikte vurgula"
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>
                    {al.timeframes.join('·')} AYNI FİYATTA {al.kind === 'SUPPORT' ? 'DESTEK' : 'DİRENÇ'}: ${formatPrice(al.price)}
                    {al.nearPrice ? ' (YAKIN)' : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Collapsible Structure Break Directional Prediction + Multi-Candle Formation Encyclopedia */}
      {autoGeometry &&
        !isFullscreenLayout &&
        !captureMode &&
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

            {(inspectedFormation || (autoGeometry.formations && autoGeometry.formations.length > 0)) && (
              <div className={autoGeometry.structureForecast ? 'lg:col-span-7' : 'lg:col-span-12'}>
                <PatternOverlay
                  candles={safeCandles}
                  timeframe={timeframe}
                  formations={autoGeometry.formations}
                  selectedFormationIdx={selectedFormationIdx}
                  onSelectFormationIdx={(idx) => setSelectedFormationIdx(idx)}
                  inspectedFormation={inspectedFormation}
                  onInspectFormation={(fm) => setInspectedFormation(fm)}
                  overlayEnabled={overlays.patternOverlay}
                  onToggleOverlay={() =>
                    onUpdateOverlays({ ...overlays, patternOverlay: !overlays.patternOverlay })
                  }
                  onFocusOnChart={() => {
                    setFocusedEvidenceId('pattern');
                    if (!overlays.patternOverlay) {
                      onUpdateOverlays({ ...overlays, patternOverlay: true });
                    }
                  }}
                  expanded={formationsExpanded}
                  onToggleExpanded={() => setFormationsExpanded((v) => !v)}
                />
              </div>
            )}
          </div>
        )}

      {/* Main Chart Container (edge-to-edge on mobile without horizontal overflow; sticky toolbar wraps cleanly within 100vw) */}
      <div
        className={`${
          captureMode || isFullscreenLayout
            ? 'rounded-lg border border-slate-200 dark:border-slate-800'
            : 'mx-0 rounded-xl border border-slate-200 dark:border-slate-800'
        } w-full max-w-full min-w-0 bg-white dark:bg-[#0b101b] overflow-visible`}
      >
        {!captureMode && (
        <div className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-2.5 sm:px-3 py-1.5 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#0b101b]/95 backdrop-blur-sm text-[10px] sm:text-[11px] font-mono text-slate-500 dark:text-slate-400 rounded-t-xl">
          <div className="flex items-center gap-1.5 min-w-0 max-w-full">
            <span className="font-semibold text-slate-700 dark:text-slate-200 shrink-0">Kanıt</span>
            <span className="hidden lg:inline truncate text-slate-400">
              {symbol} · {autoGeometry?.lookbackBars ?? Math.min(240, safeCandles.length)} bar
            </span>
            {!isFullscreenLayout && (
              <div className="flex items-center gap-0.5 pl-1 border-l border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar max-w-full">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => onSelectTimeframe(tf)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      timeframe === tf
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 min-w-0 w-full sm:w-auto">
            {!isFullscreenLayout && (
              <>
                <div ref={overlayBoxRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIndicatorDrawerOpen(false);
                      setOverlayMenuOpen((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[10.5px] font-bold whitespace-nowrap cursor-pointer transition-colors ${
                      overlayMenuOpen
                        ? 'border-sky-500 bg-sky-600 text-white'
                        : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0f1626] text-slate-700 dark:text-slate-200 hover:border-sky-500'
                    }`}
                    title="Grafik Katmanlarını Aç/Kapat"
                  >
                    <Layers className="w-3 h-3" />
                    <span>Katmanlar ({activeLayerCount})</span>
                  </button>
                </div>
                <div ref={indicatorBoxRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setOverlayMenuOpen(false);
                      setIndicatorDrawerOpen((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[10.5px] font-bold whitespace-nowrap cursor-pointer transition-colors ${
                      indicatorDrawerOpen
                        ? 'border-sky-500 bg-sky-600 text-white'
                        : subPanelsHiddenByClean
                        ? 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-300 hover:border-sky-500'
                        : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0f1626] text-slate-700 dark:text-slate-200 hover:border-sky-500'
                    }`}
                    title="24 Alt İndikatör Panelini Aç/Kapat ve Çift Panel Yönet"
                  >
                    <Rows2 className="w-3 h-3" />
                    <span>
                      İndikatör {subPanelsHiddenByClean ? '(Gizli)' : subPanel2 ? '(2)' : '(1)'}
                    </span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleToggleAutoOptimize}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10.5px] font-bold whitespace-nowrap cursor-pointer transition-colors ${
                    autoOptimizeByTf
                      ? 'border-teal-500/55 bg-teal-500/15 text-teal-600 dark:text-teal-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-500 hover:border-teal-500'
                  }`}
                  title="Zaman dilimi değiştikçe en yüksek verimlilikteki alt panelleri, indikatörleri ve formasyonu otomatik seç"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Oto En İyi</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={triggerCleanChart}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap cursor-pointer ${
                isCleanChart && subPanelsHiddenByClean
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-600 dark:text-sky-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-rose-500 hover:text-rose-500'
              }`}
              title="Tüm indikatör, işaret ve alt panelleri temizleyip yalnızca mum + hacim göster"
            >
              <Eraser className="w-2.5 h-2.5" />
              <span>{isCleanChart && subPanelsHiddenByClean ? 'Temiz ✓' : 'TEMİZLE'}</span>
            </button>
            <button
              type="button"
              onClick={handleUndoCleanChart}
              disabled={!hasUndoSnapshot && !isCleanChart && !subPanelsHiddenByClean}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[10px] font-bold whitespace-nowrap text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 disabled:opacity-40 cursor-pointer"
              title="Önceki katman ve alt panel görünümünü geri al"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Geri Al</span>
            </button>
            <div className="hidden md:inline-flex items-center gap-0.5 border-l border-slate-200 dark:border-slate-800 pl-1.5">
              {OVERLAY_PRESETS.map((preset) => {
                const isAct =
                  preset.label === 'Temiz'
                    ? isCleanChart && subPanelsHiddenByClean
                    : !subPanelsHiddenByClean &&
                      (Object.keys(overlays) as (keyof OverlayConfig)[]).every((k) =>
                        preset.keys.includes(k) ? overlays[k] : !overlays[k]
                      );
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer ${
                      isAct
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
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
            <button
              type="button"
              onClick={() => onUpdateOverlays({ ...overlays, utNadaraya: !overlays.utNadaraya })}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap cursor-pointer ${
                overlays.utNadaraya
                  ? 'border-teal-500/45 bg-teal-500/15 text-teal-600 dark:text-teal-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-500'
              }`}
              title="LuxAlgo Nadaraya-Watson Kanalı + UT Bot Alerts Birleşimi ve Çoklu İndikatör Teyidi"
            >
              <span>UT + Nadaraya</span>
            </button>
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
            <button
              type="button"
              onClick={openComboPanels}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[10px] font-bold whitespace-nowrap hover:bg-amber-500/20 cursor-pointer transition-colors"
              title="K1–K5 kombo panellerini ve Birleşik Sinyali aç (grafiğin altında)"
            >
              <span>K1–K5</span>
            </button>
            <button
              type="button"
              onClick={() => setBotOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap cursor-pointer transition-colors ${
                botOpen
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500 hover:text-emerald-500'
              }`}
              title="Canlı grafik, formasyon ve makro verilerle NEXUS AI Quant Botu ile sohbet et"
            >
              <Bot className="w-3 h-3" />
              <span>AI Bot</span>
            </button>
            <button
              type="button"
              onClick={() => setShareModalOpen(true)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-sky-500/45 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-[10px] font-bold whitespace-nowrap hover:bg-sky-500/20 cursor-pointer transition-colors"
              title="Fiyat grafiği, formasyon ve seçili indikatörleri temiz tam ekran görünüm / PNG olarak kaydet ve paylaş"
            >
              <Camera className="w-3 h-3" />
              <span>Kaydet</span>
            </button>
          </div>
        </div>
        )}
        <div
          className={`flex ${
            viewport.width >= 768 || isLandscapeMobile ? 'flex-row items-stretch' : 'flex-col'
          } min-w-0 w-full overflow-hidden rounded-b-xl`}
        >
        <div className="flex-1 min-w-0 flex flex-col">
        <div
          ref={mainChartWrapperRef}
          tabIndex={0}
          onContextMenu={handleChartContextMenu}
          onTouchStartCapture={handleChartTouchStartCapture}
          onTouchMoveCapture={handleChartTouchMoveCapture}
          onTouchEndCapture={cancelLongPressTimer}
          onTouchCancelCapture={cancelLongPressTimer}
          className="relative w-full overflow-hidden rounded-b-none sm:rounded-b-xl outline-none"
        >
          <div ref={mainContainerRef} className="w-full touch-none" />
          {/* Right Price-Axis Interactive Controls: Alerts / Oto / Son Mum / Fullscreen */}
          {!captureMode && (
          <div className="pointer-events-none absolute top-2 right-[82px] z-20 flex items-center gap-1.5">
            {symbolActiveAlerts.length > 0 && (
              <span
                className="pointer-events-auto inline-flex items-center gap-1 px-2 h-7 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-600 dark:text-amber-300 font-mono text-[10px] font-bold shadow-sm"
                title={`${symbol} için ${symbolActiveAlerts.length} aktif fiyat alarmı`}
              >
                <Bell className="w-3 h-3" />
                <span>{symbolActiveAlerts.length}</span>
              </span>
            )}
            {isScrolledBack && (
              <button
                type="button"
                onClick={jumpToLatestCandle}
                className="pointer-events-auto px-2 h-7 rounded-md bg-emerald-600/90 hover:bg-emerald-500 text-white font-mono text-[10px] font-bold shadow-sm cursor-pointer"
                title="En güncel son muma git (End)"
              >
                Son Mum →
              </button>
            )}
            {isYZoomed && (
              <button
                type="button"
                onClick={() => {
                  mainChartRef.current?.priceScale('right').applyOptions({ autoScale: true });
                  manualYZoomRef.current = false;
                  setIsYZoomed(false);
                }}
                className="pointer-events-auto px-2 h-7 rounded-md bg-sky-600/90 hover:bg-sky-500 text-white font-mono text-[10px] font-bold shadow-sm cursor-pointer"
                title="Dikey mum ölçeğini otomatiğe sıfırla (Alt+R)"
              >
                Oto
              </button>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreenLayout ? 'Tam ekrandan çık' : 'Tam ekran grafik'}
              title={isFullscreenLayout ? 'Tam Ekrandan Çık' : 'Tam Ekran Grafik'}
              className="pointer-events-auto w-8 h-8 sm:w-7 sm:h-7 flex items-center justify-center rounded-md bg-white/85 dark:bg-[#0f1626]/85 backdrop-blur-sm border border-slate-300/70 dark:border-slate-700/70 text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 shadow-sm transition-colors cursor-pointer"
            >
              {isFullscreenLayout ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
          )}

          {/* Direct In-Chart PatternOverlay Click Explanation Card (works in normal & fullscreen) */}
          {!captureMode && !isCleanChart && overlays.patternOverlay && inspectedFormation && (
            <div
              role="dialog"
              aria-label="Formasyon Açıklaması"
              className="absolute bottom-7 left-2.5 z-30 w-[calc(100%-92px)] max-w-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#0f1626]/95 backdrop-blur-md shadow-xl p-2.5 space-y-1.5 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Shapes className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                    <span className="font-bold text-slate-900 dark:text-white truncate">
                      {inspectedFormation.name}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                    <span
                      className={`font-bold ${
                        inspectedFormation.predictedDirection === 'YUKARI'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : inspectedFormation.predictedDirection === 'AŞAĞI'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {inspectedFormation.predictedDirection}
                    </span>
                    {' · '}Güven %{inspectedFormation.confidence}
                    {' · '}
                    {Math.max(1, inspectedFormation.endIdx - inspectedFormation.startIdx + 1)} mum
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedFormation(null)}
                  aria-label="Formasyon açıklamasını kapat"
                  className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11.5px] text-slate-700 dark:text-slate-300 leading-snug">
                {inspectedFormation.commentary}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-1 border-t border-slate-200/80 dark:border-slate-800 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                {inspectedFormation.triggerPrice !== null && (
                  <span>
                    Tetik: <strong className="text-sky-500">${formatPrice(inspectedFormation.triggerPrice)}</strong>
                  </span>
                )}
                {inspectedFormation.targetPrice !== null && (
                  <span>
                    Hedef:{' '}
                    <strong
                      className={
                        inspectedFormation.predictedDirection === 'AŞAĞI' ? 'text-rose-500' : 'text-emerald-500'
                      }
                    >
                      ${formatPrice(inspectedFormation.targetPrice)}
                    </strong>
                  </span>
                )}
                {inspectedFormation.invalidationPrice !== null && (
                  <span>
                    İptal:{' '}
                    <strong className="text-amber-500">${formatPrice(inspectedFormation.invalidationPrice)}</strong>
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Right-Click / Long-Press Price-Level Context Menu */}
          {priceContextMenu && (() => {
            const parsedDraft = Number(priceContextMenu.draftPrice.replace(',', '.'));
            const activePrice =
              Number.isFinite(parsedDraft) && parsedDraft > 0 ? parsedDraft : priceContextMenu.price;
            const diffPct =
              livePrice > 0 ? ((activePrice - livePrice) / livePrice) * 100 : 0;

            return (
              <div
                ref={priceMenuRef}
                role="menu"
                aria-label="Fiyat seviyesi alarm menüsü"
                style={{ left: `${priceContextMenu.x}px`, top: `${priceContextMenu.y}px` }}
                className="absolute z-40 w-[264px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#0f1626]/95 backdrop-blur-md shadow-2xl p-2.5 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Bell className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                      {symbol} Fiyat Alarmı
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPriceContextMenu(null)}
                    aria-label="Menüyü kapat"
                    className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                    <span>Hedef Seviye</span>
                    <span
                      className={`font-mono font-bold ${
                        diffPct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      {diffPct >= 0 ? '+' : ''}
                      {diffPct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={priceContextMenu.draftPrice}
                      onChange={(e) =>
                        setPriceContextMenu((prev) =>
                          prev ? { ...prev, draftPrice: e.target.value } : prev
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] px-2.5 py-1.5 font-mono text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(priceContextMenu.draftPrice).catch(() => {});
                        setCopiedPriceFlag(true);
                      }}
                      title="Fiyatı kopyala"
                      className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 cursor-pointer shrink-0"
                    >
                      {copiedPriceFlag ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={() => submitContextPriceAlert('ABOVE')}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold text-[11px] cursor-pointer transition-colors"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      <span>Üstüne Çıkınca Alarm (≥)</span>
                    </span>
                    <span className="font-mono text-[10.5px]">${formatPrice(activePrice)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => submitContextPriceAlert('BELOW')}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 font-semibold text-[11px] cursor-pointer transition-colors"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <ArrowDownRight className="w-3.5 h-3.5" />
                      <span>Altına İnince Alarm (≤)</span>
                    </span>
                    <span className="font-mono text-[10.5px]">${formatPrice(activePrice)}</span>
                  </button>
                </div>

                {symbolActiveAlerts.length > 0 && (
                  <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      Aktif Alarmlar ({symbolActiveAlerts.length})
                    </div>
                    <div className="max-h-24 overflow-y-auto space-y-1">
                      {symbolActiveAlerts.map((al) => (
                        <div
                          key={al.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] px-2 py-1 text-[10.5px] font-mono"
                        >
                          <span
                            className={
                              al.condition === 'ABOVE'
                                ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                                : 'text-rose-600 dark:text-rose-400 font-bold'
                            }
                          >
                            {al.condition === 'ABOVE' ? '≥' : '≤'} ${formatPrice(al.targetPrice)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRemovePriceAlert?.(al.id)}
                            aria-label="Alarmı sil"
                            className="text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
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

        {overlays.utNadaraya && computedOverlays?.utNadarayaCombo && (() => {
          const combo = computedOverlays.utNadarayaCombo;
          const latestSig = combo.latestSignal;
          const alignedList = latestSig?.alignedIndicators ?? combo.alignedIndicators ?? [];
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0d1424] px-3 py-1.5 text-[11px] font-mono">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="font-bold text-teal-600 dark:text-teal-400 whitespace-nowrap">
                  UT + Nadaraya
                </span>
                <span className="text-slate-400">·</span>
                <span
                  className={`font-semibold whitespace-nowrap ${
                    combo.currentDirection === 'AL'
                      ? 'text-emerald-500'
                      : combo.currentDirection === 'SAT'
                      ? 'text-rose-500'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {combo.currentDirection === 'AL'
                    ? 'Yükseliş (Al)'
                    : combo.currentDirection === 'SAT'
                    ? 'Düşüş (Sat)'
                    : 'Nötr · Bekle'}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap">{combo.currentZone}</span>
                {alignedList.length > 0 && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="text-[10px] text-sky-600 dark:text-sky-400 truncate max-w-[46vw] sm:max-w-none">
                      {alignedList.slice(0, 4).join(' + ')}
                    </span>
                  </>
                )}
              </div>
              {latestSig && (
                <button
                  type="button"
                  onClick={() => {
                    const isBull = latestSig.direction === 'AL';
                    setInspectedMarker({
                      barIndex: latestSig.barIndex,
                      time: latestSig.time,
                      direction: latestSig.direction,
                      confidence: latestSig.confidence,
                      score: isBull ? latestSig.confidence : -latestSig.confidence,
                      isEarly:
                        latestSig.kind === 'NW_TOUCH_LOW' ||
                        latestSig.kind === 'NW_TOUCH_HIGH' ||
                        latestSig.kind === 'DIP_BUY' ||
                        latestSig.kind === 'TOP_SELL',
                      isCandidate: false,
                      isCounterTrend: false,
                      label: `${latestSig.label} %${latestSig.confidence}`,
                      position: isBull ? 'belowBar' : 'aboveBar',
                      reasons: [latestSig.reason],
                      plan: {
                        direction: isBull ? 'LONG' : 'SHORT',
                        entry: latestSig.price,
                        retestZoneLow: latestSig.price * 0.998,
                        retestZoneHigh: latestSig.price * 1.002,
                        stopLoss: latestSig.stopLoss,
                        tp1: latestSig.tp1,
                        tp2: latestSig.tp2,
                        tp3: latestSig.tp2,
                        riskReward: latestSig.riskReward,
                        estimatedDuration: timeframe,
                        invalidation: latestSig.reason,
                        positionSizeUsdt: 0,
                        positionQty: 0,
                        riskAmountUsdt: 0,
                      },
                    });
                  }}
                  className="text-[10.5px] font-semibold text-teal-600 dark:text-teal-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Son: {latestSig.label} · ${formatPrice(latestSig.price)} (İncele)
                </button>
              )}
            </div>
          );
        })()}

        {overlays.nqIchimokuFusion && computedOverlays?.nqSuite.ichimokuFusion && (() => {
          const icf = computedOverlays.nqSuite.ichimokuFusion;
          const latestSig = icf.latestSignal;
          const ttmIsGreen = icf.ttmColor === 'LIME' || icf.ttmColor === 'GREEN';
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0d1424] px-3 py-1.5 text-[11px] font-mono tabular-nums">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-bold text-cyan-600 dark:text-cyan-400 whitespace-nowrap">
                  NQ-Ichimoku-Fusion
                </span>
                <span className="text-slate-400">·</span>
                <span
                  className={`font-semibold whitespace-nowrap ${
                    icf.positionState === 'LONG'
                      ? 'text-emerald-500'
                      : icf.positionState === 'SHORT'
                      ? 'text-rose-500'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Poz: {icf.positionState}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap">{icf.cloudPos}</span>
                <span className="text-slate-400">·</span>
                <span className={ttmIsGreen ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}>
                  {icf.momentumLabel}
                </span>
                <span className="text-slate-400">·</span>
                <span className={icf.macroAligned ? 'text-sky-500' : 'text-amber-500'}>
                  {icf.macroAligned ? 'Makro Uyumlu' : 'Makro Ters Rüzgar'}
                </span>
              </div>
              {latestSig && (
                <button
                  type="button"
                  onClick={() => {
                    const isBull = latestSig.kind === 'ENTRY_LONG' || latestSig.kind === 'EXIT_SHORT';
                    const isExit = latestSig.kind === 'EXIT_LONG' || latestSig.kind === 'EXIT_SHORT';
                    setInspectedMarker({
                      barIndex: latestSig.barIndex,
                      time: latestSig.time,
                      direction: isBull ? 'AL' : 'SAT',
                      confidence: latestSig.confidence,
                      score: isBull ? latestSig.confidence : -latestSig.confidence,
                      isEarly: false,
                      isCandidate: false,
                      isCounterTrend: false,
                      label: latestSig.label,
                      position: isBull ? 'belowBar' : 'aboveBar',
                      reasons: [latestSig.reason],
                      plan: {
                        direction: isExit ? 'BEKLE' : isBull ? 'LONG' : 'SHORT',
                        entry: latestSig.price,
                        retestZoneLow: latestSig.price * 0.998,
                        retestZoneHigh: latestSig.price * 1.002,
                        stopLoss: latestSig.stopLoss,
                        tp1: latestSig.tp1,
                        tp2: latestSig.tp2,
                        tp3: latestSig.tp2,
                        riskReward: latestSig.riskReward,
                        estimatedDuration: timeframe,
                        invalidation: latestSig.reason,
                        positionSizeUsdt: 0,
                        positionQty: 0,
                        riskAmountUsdt: 0,
                      },
                    });
                  }}
                  className="text-[10.5px] font-semibold text-sky-500 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Son: {latestSig.label} · ${formatPrice(latestSig.price)} (İncele)
                </button>
              )}
            </div>
          );
        })()}
        </div>
        {overlayMenuOpen && !captureMode && renderKatmanlarPanel(isFullscreenLayout)}
        {indicatorDrawerOpen && !captureMode && renderIndicatorPanelDrawer(isFullscreenLayout)}
        </div>
      </div>

      {subPanelsHiddenByClean && !captureMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b101b] px-3 py-2 text-[11px]">
          <span className="font-mono text-slate-500 dark:text-slate-400">
            İndikatör alt panelleri gizli (Temiz görünüm aktif)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSubPanelsHiddenByClean(false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer whitespace-nowrap"
            >
              <Rows2 className="w-3 h-3" />
              <span>İndikatör Panelini Geri Getir</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSubPanelsHiddenByClean(false);
                setIndicatorDrawerOpen(true);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-sky-500 font-semibold cursor-pointer whitespace-nowrap"
            >
              <span>24 Panel Seç</span>
            </button>
          </div>
        </div>
      )}

      {/* Synchronized Sub-Panel 1 (Hidden when TEMİZLE active to leave pure candlestick + volume) */}
      <div
        className={`${subPanelsHiddenByClean || (captureMode && !captureOptions.showSub1) ? 'hidden ' : ''}${
          captureMode || isFullscreenLayout
            ? 'rounded-lg border border-slate-200 dark:border-slate-800'
            : 'mx-0 rounded-xl border border-slate-200 dark:border-slate-800'
        } w-full max-w-full min-w-0 bg-white dark:bg-[#0b101b] overflow-hidden`}
      >
        {captureMode ? (
          <div className="flex items-center justify-between gap-2 px-3 py-1 border-b border-slate-200 dark:border-slate-800/80 text-[10.5px] font-mono">
            <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
              {sub1CaptureMeta.label}
            </span>
            {sub1CaptureMeta.summary && (
              <span className="font-semibold text-sky-600 dark:text-sky-400 truncate">
                {sub1CaptureMeta.summary}
              </span>
            )}
          </div>
        ) : (
        <div className="px-2.5 sm:px-3 py-1.5 border-b border-slate-200 dark:border-slate-800/80 text-[11px] space-y-1">
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <select
                value={subPanel1}
                onChange={(e) => onChangeSubPanel1(e.target.value as SubPanelType)}
                className="bg-transparent font-mono font-semibold text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer min-w-0 flex-1 max-w-[46vw] sm:max-w-none truncate"
              >
                {sortedSubPanelOptions.map((opt) => (
                  <option key={opt.key} value={opt.key} className="bg-white dark:bg-[#0f1626]">
                    {opt.label}{opt.rank <= 3 ? ' ★' : ''}
                  </option>
                ))}
              </select>
              {renderMiniVerdictBadge(sub1Verdict)}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {computedOverlays?.subPanelConfluence && (
                <span
                  className={`hidden md:inline-flex items-center gap-1 font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                    computedOverlays.subPanelConfluence.direction === 'AL'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : computedOverlays.subPanelConfluence.direction === 'SAT'
                      ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300'
                  }`}
                  title={computedOverlays.subPanelConfluence.summary}
                >
                  <span>{computedOverlays.subPanelConfluence.consensus}</span>
                  {!computedOverlays.subPanelConfluence.macroAligned && (
                    <span className="text-amber-500">· Makro Karşı</span>
                  )}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setOverlayMenuOpen(false);
                  setIndicatorDrawerOpen(true);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 font-semibold whitespace-nowrap cursor-pointer"
                title="Tüm 24 indikatör panelini aç ve sırala"
              >
                <Rows2 className="w-3 h-3" />
                <span className="hidden sm:inline">24 Panel</span>
              </button>
              {!subPanel2 && (
                <button
                  type="button"
                  onClick={() => {
                    const nextBest =
                      sortedSubPanelOptions.find((o) => o.key !== subPanel1)?.key ?? 'QQE_MOD';
                    onChangeSubPanel2(nextBest);
                  }}
                  className="inline-flex items-center gap-1 text-sky-500 hover:text-sky-400 font-semibold whitespace-nowrap cursor-pointer"
                  title="Altına 2. indikatör paneli ekle"
                >
                  <Plus className="w-3 h-3" /> Panel Ekle
                </button>
              )}
              <button
                type="button"
                onClick={() => setSubPanelsHiddenByClean(true)}
                className="text-slate-400 hover:text-rose-500 cursor-pointer"
                title="İndikatör panelini gizle"
                aria-label="İndikatör panelini gizle"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Timeframe-ranked top 4 panel quick selector */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <span className="text-[9.5px] font-mono font-bold text-teal-600 dark:text-teal-400 whitespace-nowrap shrink-0">
              {timeframe} En İyi:
            </span>
            {sortedSubPanelOptions.slice(0, 4).map((opt) => {
              const shortName = opt.label.split('·')[0].split('(')[0].trim();
              const isP1 = subPanel1 === opt.key;
              const isP2 = subPanel2 === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => onChangeSubPanel1(opt.key)}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[9.5px] font-semibold whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
                    isP1
                      ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-300'
                      : isP2
                      ? 'border-teal-500/60 bg-teal-500/12 text-teal-600 dark:text-teal-300'
                      : 'border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-[#0b101b] text-slate-600 dark:text-slate-300 hover:border-sky-500/50'
                  }`}
                  title={`${opt.label} · ${timeframe} Verimlilik %${opt.accuracyPct}`}
                >
                  <span>{shortName}</span>
                  <span className="text-[9px] opacity-80">%{opt.accuracyPct}</span>
                </button>
              );
            })}
          </div>

          {sub1Verdict && (
            <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-0.5 text-[11px]">
              <span className="font-bold text-slate-600 dark:text-slate-300">
                <span
                  className={
                    sub1Verdict.tone === 'BULL'
                      ? 'text-emerald-500'
                      : sub1Verdict.tone === 'BEAR'
                      ? 'text-rose-500'
                      : sub1Verdict.tone === 'WARN'
                      ? 'text-amber-500'
                      : 'text-slate-500 dark:text-slate-400'
                  }
                >
                  {sub1Verdict.verdict}
                </span>
                {' · '}
                <span className="font-medium text-slate-600 dark:text-slate-300">{sub1Verdict.detail}</span>
              </span>
              {sub1Verdict.lastSignalText && (
                <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                  Son sinyal: {sub1Verdict.lastSignalText}
                </span>
              )}
            </div>
          )}
        </div>
        )}
        <div ref={sub1ContainerRef} className="w-full touch-pan-y" />
      </div>

      {/* Optional Stacked Sub-Panel 2 (Pro View Only / Hidden on TEMİZLE) */}
      {subPanel2 && (
        <div
          className={`${subPanelsHiddenByClean || (captureMode && !captureOptions.showSub2) ? 'hidden ' : ''}${
            captureMode || isFullscreenLayout
              ? 'rounded-lg border border-slate-200 dark:border-slate-800'
              : 'mx-0 rounded-xl border border-slate-200 dark:border-slate-800'
          } w-full max-w-full min-w-0 bg-white dark:bg-[#0b101b] overflow-hidden`}
        >
          {captureMode ? (
            <div className="flex items-center justify-between gap-2 px-3 py-1 border-b border-slate-200 dark:border-slate-800/80 text-[10.5px] font-mono">
              <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                {sub2CaptureMeta.label}
              </span>
              {sub2CaptureMeta.summary && (
                <span className="font-semibold text-sky-600 dark:text-sky-400 truncate">
                  {sub2CaptureMeta.summary}
                </span>
              )}
            </div>
          ) : (
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 sm:px-3 py-1.5 border-b border-slate-200 dark:border-slate-800/80 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full">
              <select
                value={subPanel2}
                onChange={(e) => onChangeSubPanel2(e.target.value as SubPanelType)}
                className="bg-transparent font-mono font-semibold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer max-w-[46vw] sm:max-w-none truncate"
              >
                {sortedSubPanelOptions.map((opt) => (
                  <option key={opt.key} value={opt.key} className="bg-white dark:bg-[#0f1626]">
                    {opt.label}{opt.rank <= 3 ? ' ★' : ''}
                  </option>
                ))}
              </select>
              {tfRankings.subPanelMap[subPanel2] && (
                <span className="font-mono text-[9.5px] font-bold text-teal-600 dark:text-teal-400 shrink-0">
                  %{tfRankings.subPanelMap[subPanel2].accuracyPct}
                </span>
              )}
              {renderMiniVerdictBadge(sub2Verdict)}
              {sub2Verdict && (
                <span className="text-[10.5px] font-medium text-slate-600 dark:text-slate-300 truncate max-w-[260px] sm:max-w-[360px]">
                  {sub2Verdict.detail}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              {sub2Verdict?.lastSignalText && (
                <span className="hidden sm:inline text-[10.5px] text-slate-500 dark:text-slate-400">
                  Son: {sub2Verdict.lastSignalText}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  userClosedSub2ForKeyRef.current = `${symbol}|${timeframe}`;
                  onChangeSubPanel2(null);
                }}
                className="text-slate-400 hover:text-rose-500 cursor-pointer"
                aria-label="İkinci indikatör panelini kapat"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          )}
          <div ref={sub2ContainerRef} className="w-full touch-pan-y" />
        </div>
      )}

      {/* K1–K5 Kombo Özeti Şeridi ve Paralel Alt Panelleri (Gölge Modu) */}
      {!captureMode && (!isFullscreenLayout || comboOpenReq > 0) && (
        <ComboPanelsBar
          openRequest={comboOpenReq}
          symbol={symbol}
          timeframe={timeframe}
          candles={safeCandles}
          htfCandles={
            timeframe === '4h' || timeframe === '1d'
              ? mtfCandles?.['1d']
              : mtfCandles?.['4h']
          }
          derivatives={derivatives}
        />
      )}

      {/* Collapsible Integrated NEXUS AI Quant Bot Panel */}
      {botOpen && !captureMode && (
        <div
          className={`${
            isFullscreenLayout
              ? 'rounded-lg border border-slate-200 dark:border-slate-800'
              : 'mx-0 rounded-xl border border-slate-200 dark:border-slate-800'
          } w-full max-w-full min-w-0 bg-white dark:bg-[#0b101b] overflow-hidden`}
        >
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <Bot className="w-4 h-4 text-emerald-500 shrink-0" />
              <span className="font-mono text-xs font-bold text-slate-900 dark:text-white truncate">
                NEXUS AI Quant Bot · {symbol} ({timeframe})
              </span>
              {assessment && (
                <span className="hidden sm:inline font-mono text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Güven %{assessment.confidence} · ${formatPrice(livePrice)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {botMessages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setBotMessages([]);
                    setBotError(null);
                  }}
                  className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-500 cursor-pointer"
                  title="Sohbeti temizle"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setBotOpen(false)}
                className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                title="AI Bot panelini kapat"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="p-3 space-y-2.5">
            {/* 4 Quick Prompts */}
            <div className="flex flex-wrap gap-1.5">
              {[
                'Makro + Tüm İndikatörler Özeti',
                'Giriş & TP1/TP2/TP3 Planı',
                'Alt Grafik & Tepe/Dip Okuması',
                '100+ Mum Formasyon & Likidite',
              ].map((presetPrompt) => (
                <button
                  key={presetPrompt}
                  type="button"
                  disabled={botLoading}
                  onClick={() => void sendBotMessage(presetPrompt)}
                  className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0f1626] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  {presetPrompt}
                </button>
              ))}
            </div>

            {/* Conversation History */}
            <div
              ref={botScrollRef}
              className="max-h-64 overflow-y-auto space-y-2 rounded-lg border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#090d16] p-2.5 text-xs"
            >
              {botMessages.length === 0 && !botLoading ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Canlı grafik, {autoGeometry?.formations?.length ?? 0} formasyon, alt panel bağlamı ve makro verilerle
                  senkronize AI Quant Bot hazır. Yukarıdaki kısa sorulardan birini seçin veya sorunuzu yazın.
                </p>
              ) : (
                botMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-lg px-2.5 py-2 leading-relaxed whitespace-pre-wrap ${
                      msg.role === 'user'
                        ? 'ml-6 bg-sky-600/12 border border-sky-500/25 text-slate-900 dark:text-slate-100'
                        : 'mr-4 bg-white dark:bg-[#0f1626] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5 text-[10px] font-mono text-slate-400">
                      <span className="font-bold">
                        {msg.role === 'user' ? 'Siz' : 'NEXUS AI Bot'}
                      </span>
                      <span className="tabular-nums">
                        {new Date(msg.timestamp).toLocaleTimeString('tr-TR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div>{msg.text}</div>
                  </div>
                ))
              )}
              {botLoading && (
                <div className="rounded-lg px-2.5 py-2 mr-4 bg-white dark:bg-[#0f1626] border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-emerald-500">
                  Canlı veriler ve formasyonlar analiz ediliyor...
                </div>
              )}
              {botError && (
                <div className="rounded-lg px-2.5 py-1.5 border border-rose-500/35 bg-rose-500/10 text-[11px] text-rose-600 dark:text-rose-400">
                  {botError}
                </div>
              )}
            </div>

            {/* Input Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendBotMessage(botInput);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={botInput}
                onChange={(e) => setBotInput(e.target.value)}
                disabled={botLoading}
                placeholder={`${symbol} (${timeframe}) için AI Bot'a soru sorun...`}
                className="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2.5 h-8 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={botLoading || !botInput.trim()}
                className="inline-flex items-center gap-1 px-3 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Sor</span>
              </button>
            </form>
          </div>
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

      <ChartShareModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        onEnterCaptureMode={(opts) => {
          setCaptureOptions(opts);
          setCaptureMode(true);
        }}
        symbol={symbol}
        timeframe={timeframe}
        livePrice={livePrice}
        pct24h={pct24h}
        theme={theme}
        assessment={assessment}
        activeOverlayLabels={activeOverlayLabels}
        subPanel1Label={sub1CaptureMeta.label}
        subPanel1Summary={sub1CaptureMeta.summary}
        subPanel2Label={subPanel2 ? sub2CaptureMeta.label : null}
        subPanel2Summary={subPanel2 ? sub2CaptureMeta.summary : null}
        captureCanvases={() => ({
          main: mainChartRef.current?.takeScreenshot() ?? null,
          sub1: sub1ChartRef.current?.takeScreenshot() ?? null,
          sub2: sub2ChartRef.current?.takeScreenshot() ?? null,
        })}
      />
    </section>
  );
});
