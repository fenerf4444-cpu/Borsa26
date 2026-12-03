import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CandlestickChart,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  Layers,
  MessageSquare,
  Minus,
  OctagonAlert,
  Play,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  AgentCoinLifecycleRecord,
  AgentEntryType,
  AgentExchangeOrder,
  AgentExecutionMode,
  AgentExecutionSafetyConfig,
  AgentFunnelResult,
  AgentJournalRecord,
  AgentLifecycleState,
  AgentTradeCall,
  AgentVisualSecondOpinion,
  AiAnalysisReport,
  AiBotChatMessage,
  AiQuantDeskSummary,
  AiTemporalItem,
  AppSettings,
  Candle,
  DerivativesData,
  MacroData,
  OnChainWhaleData,
  ProbabilityCalibrationModel,
  ScannerCoinRow,
  SignalAssessment,
  Ticker24h,
  Timeframe,
  TrendDirection,
} from '../types/nexus';
import { evaluateSignalEngine } from '../engine/signalEngine';
import { ScoreboardMetrics } from '../engine/outcomeResolver';
import { computeAutoChartGeometry } from '../engine/chartGeometry';
import { computeQQEMod, computeSchaffTrendCycle } from '../engine/quantumOscillators';
import { evaluateAiQuantDesk } from '../engine/aiQuantDesk';
import {
  computeSafeLeverage,
  evaluateAgentTradeCall,
  evaluatePositionGuardianDetailed,
  renderSimplifiedChartPng,
  runThreeStageFunnelScan,
} from '../engine/nexusAgentEngine';
import { fetchDerivativesData, fetchFuturesKlines } from '../services/marketData';
import {
  loadAgentJournal,
  loadAgentLifecycles,
  loadAgentOrders,
  loadAgentSafetyConfig,
  saveAgentJournal,
  saveAgentLifecycles,
  saveAgentOrders,
  saveAgentSafetyConfig,
} from '../utils/storage';
import { CoinLogo } from './CoinLogo';
import { formatPct, formatPrice, formatShortDateTime, formatTimeAgo } from '../utils/format';

interface AiAnalysisViewProps {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  candles4H: Candle[];
  candles1D: Candle[];
  assessment: SignalAssessment | null;
  derivatives: DerivativesData | null;
  onChain: OnChainWhaleData | null;
  macro: MacroData | null;
  scannerRows?: ScannerCoinRow[];
  calibrationModel?: ProbabilityCalibrationModel | null;
  scoreboard?: ScoreboardMetrics | null;
  settings: AppSettings;
  allSymbols: string[];
  tickers: Map<string, Ticker24h>;
  aiReports: Record<string, AiAnalysisReport>;
  onSaveReport: (report: AiAnalysisReport) => void;
  onDeleteReport: (sym: string) => void;
  onSelectSymbol: (sym: string) => void;
  onOpenCoinChart: (sym: string) => void;
}

type AgentSubTab = 'AJAN' | 'POZİSYONLAR' | 'PERFORMANS' | 'AI_RAPORU';

const LIFECYCLE_STEPS: AgentLifecycleState[] = ['İZLE', 'HAZIR', 'GİRİŞ', 'AKTİF', 'ÇIKIŞ', 'SOĞUMA'];
const MTF_ORDER: Timeframe[] = ['15m', '30m', '1h', '4h', '1d', '1w'];
const QUICK_DESK_PROMPTS = ['Neden bu karar?', 'Karşıt risk ne?', 'Giriş & TP planı'];

function formatCountdown(targetMs: number, nowMs: number): string {
  const diff = Math.max(0, targetMs - nowMs);
  if (diff === 0) return 'Süre Doldu';
  const totalMin = Math.floor(diff / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}s ${m}dk` : `${m}dk`;
}

function getVerdictClasses(verdict: AiAnalysisReport['overallVerdict'] | 'LONG' | 'SHORT' | 'BEKLE') {
  if (verdict === 'GÜÇLÜ AL' || verdict === 'AL' || verdict === 'LONG') {
    return {
      text: 'text-emerald-600 dark:text-emerald-400',
      border: 'border-emerald-500/40',
      bar: 'bg-emerald-500',
    };
  }
  if (verdict === 'GÜÇLÜ SAT' || verdict === 'SAT' || verdict === 'SHORT') {
    return {
      text: 'text-rose-600 dark:text-rose-400',
      border: 'border-rose-500/40',
      bar: 'bg-rose-500',
    };
  }
  return {
    text: 'text-amber-600 dark:text-amber-400',
    border: 'border-amber-500/35',
    bar: 'bg-amber-500',
  };
}

function getBiasMeta(bias: AiTemporalItem['bias']) {
  if (bias === 'YUKARI') {
    return { color: 'text-emerald-600 dark:text-emerald-400', borderTop: 'border-t-emerald-500', Icon: TrendingUp };
  }
  if (bias === 'AŞAĞI') {
    return { color: 'text-rose-600 dark:text-rose-400', borderTop: 'border-t-rose-500', Icon: TrendingDown };
  }
  return { color: 'text-amber-600 dark:text-amber-400', borderTop: 'border-t-amber-500', Icon: Minus };
}

function getDirColor(dir: TrendDirection): string {
  if (dir === 'AL') return 'text-emerald-600 dark:text-emerald-400';
  if (dir === 'SAT') return 'text-rose-600 dark:text-rose-400';
  return 'text-slate-500 dark:text-slate-400';
}

export const AiAnalysisView: React.FC<AiAnalysisViewProps> = ({
  symbol,
  timeframe,
  candles,
  candles4H,
  candles1D,
  assessment,
  derivatives,
  onChain,
  macro,
  scannerRows,
  calibrationModel,
  scoreboard,
  settings,
  allSymbols,
  tickers,
  aiReports,
  onSaveReport,
  onDeleteReport,
  onSelectSymbol,
  onOpenCoinChart,
}) => {
  const [subTab, setSubTab] = useState<AgentSubTab>('AJAN');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Coin selector dropdown
  const [searchQuery, setSearchQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  // Persistent Agent State (Lifecycles, Orders/Positions, Journal, Safety/Mode Config)
  const [lifecycles, setLifecycles] = useState<Record<string, AgentCoinLifecycleRecord>>(() => loadAgentLifecycles());
  const [orders, setOrders] = useState<AgentExchangeOrder[]>(() => loadAgentOrders());
  const [journal, setJournal] = useState<AgentJournalRecord[]>(() => loadAgentJournal());
  const [safetyConfig, setSafetyConfig] = useState<AgentExecutionSafetyConfig>(() => loadAgentSafetyConfig());

  // Agent UI state
  const [whyOpen, setWhyOpen] = useState(false);
  const [showRawInWhy, setShowRawInWhy] = useState(false);
  const [aiOnline, setAiOnline] = useState<boolean>(true);
  const [synthNote, setSynthNote] = useState<string | null>(null);
  const [synthLoading, setSynthLoading] = useState(false);
  const [funnelResult, setFunnelResult] = useState<AgentFunnelResult | null>(null);
  const [funnelLoading, setFunnelLoading] = useState(false);
  const [funnelStageMsg, setFunnelStageMsg] = useState('');
  const [visionResult, setVisionResult] = useState<Record<string, AgentVisualSecondOpinion>>({});
  const [visionLoading, setVisionLoading] = useState(false);
  const [dataInfoOpen, setDataInfoOpen] = useState(false);

  // "Girdim" 4-field entry drawer + Order Execution Mode confirmation
  const [entryFormOpen, setEntryFormOpen] = useState(false);
  const [entrySide, setEntrySide] = useState<'LONG' | 'SHORT'>('LONG');
  const [entryPriceInput, setEntryPriceInput] = useState('');
  const [entryMarginInput, setEntryMarginInput] = useState('100');
  const [entryLeverageInput, setEntryLeverageInput] = useState('3');
  const [entryStopInput, setEntryStopInput] = useState('');
  const [entryOrderType, setEntryOrderType] = useState<AgentEntryType>('LIMIT');
  const [autoModePromptOpen, setAutoModePromptOpen] = useState(false);

  // Full AI Deep Report state
  const [loadingSymbol, setLoadingSymbol] = useState<string | null>(null);
  const [loadingStage, setLoadingStage] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showNumericDetails, setShowNumericDetails] = useState(false);

  // Quick Desk Q&A state
  const [chatMessages, setChatMessages] = useState<AiBotChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setChatMessages([]);
    setChatError(null);
    setSynthNote(null);
  }, [symbol]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (target && !dropdownRef.current?.contains(target)) setDropdownOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setDropdownOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [dropdownOpen]);

  const updateLifecycles = (next: Record<string, AgentCoinLifecycleRecord>) => {
    setLifecycles(next);
    saveAgentLifecycles(next);
  };

  const updateOrders = (next: AgentExchangeOrder[]) => {
    setOrders(next);
    saveAgentOrders(next);
  };

  const appendJournal = (rec: AgentJournalRecord) => {
    setJournal((prev) => {
      const next = [rec, ...prev.filter((p) => p.id !== rec.id)].slice(0, 300);
      saveAgentJournal(next);
      return next;
    });
  };

  const updateSafety = (next: AgentExecutionSafetyConfig) => {
    setSafetyConfig(next);
    saveAgentSafetyConfig(next);
  };

  const activeTicker = tickers.get(symbol);
  const activeReport = aiReports[symbol] || null;
  const livePrice =
    activeTicker?.lastPrice ||
    (candles.length > 0 ? candles[candles.length - 1].close : undefined) ||
    activeReport?.priceAtAnalysis ||
    0;
  const liveChange24h = activeTicker?.priceChangePercent ?? activeReport?.change24hAtAnalysis ?? null;

  const openPositions = useMemo(
    () => orders.filter((o) => o.status === 'OPEN' || o.status === 'PENDING_CONFIRM'),
    [orders]
  );

  const hasOpenPositionOnSymbol = useMemo(
    () => orders.some((o) => o.symbol === symbol && o.status === 'OPEN'),
    [orders, symbol]
  );

  // Core Deterministic NEXUS AGENT Evaluation for active coin (Closed-Bar Stable!)
  const agentPack = useMemo(() => {
    if (candles.length < 40) return null;
    return evaluateAgentTradeCall({
      symbol,
      timeframe,
      candles,
      candles4H: candles4H.length >= 40 ? candles4H : undefined,
      candles1D: candles1D.length >= 40 ? candles1D : undefined,
      derivatives,
      onChain,
      macro,
      scannerRows,
      calibrationModel,
      scoreboard,
      settings,
      lifecycles,
      hasOpenPosition: hasOpenPositionOnSymbol,
      aiOnline,
      nowMs,
    });
  }, [
    aiOnline,
    calibrationModel,
    candles,
    candles1D,
    candles4H,
    derivatives,
    hasOpenPositionOnSymbol,
    lifecycles,
    macro,
    nowMs,
    onChain,
    scannerRows,
    scoreboard,
    settings,
    symbol,
    timeframe,
  ]);

  // Persist lifecycle updates cleanly when closed bar advances
  useEffect(() => {
    if (!agentPack) return;
    const lc = agentPack.updatedLifecycle;
    const prev = lifecycles[lc.key];
    if (
      !prev ||
      prev.lastClosedBarTime !== lc.lastClosedBarTime ||
      prev.state !== lc.state ||
      prev.side !== lc.side
    ) {
      updateLifecycles({ ...lifecycles, [lc.key]: lc });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentPack?.updatedLifecycle.lastClosedBarTime, agentPack?.updatedLifecycle.state, agentPack?.updatedLifecycle.side]);

  const activeTradeCall: AgentTradeCall | null = useMemo(() => {
    if (!agentPack) return null;
    const vOp = visionResult[symbol] || null;
    return vOp ? { ...agentPack.tradeCall, visualSecondOpinion: vOp } : agentPack.tradeCall;
  }, [agentPack, symbol, visionResult]);

  // Pre-fill "Girdim" form from active TradeCall
  const openGirdimModal = (call: AgentTradeCall) => {
    const chosenSide: 'LONG' | 'SHORT' = call.side === 'BEKLE' ? 'LONG' : call.side;
    setEntrySide(chosenSide);
    setEntryPriceInput(String(call.entryPrice || livePrice));
    setEntryStopInput(String(call.stop));
    setEntryLeverageInput(String(Math.min(10, Math.max(1, call.leverage || 3))));
    setEntryMarginInput(String(Math.max(25, Math.round(call.maxLossUSD * 10) || 100)));
    setEntryOrderType(call.entryType);
    setEntryFormOpen(true);
  };

  const handleConfirmEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTradeCall) return;
    if (safetyConfig.killSwitchActive) {
      setErrorMsg('Kill Switch aktifken yeni pozisyon açılamaz. Önce Kill Switch kilidini kapatın.');
      return;
    }
    if (openPositions.filter((p) => p.status === 'OPEN').length >= safetyConfig.maxConcurrentPositions) {
      setErrorMsg(`Maksimum eşzamanlı pozisyon sınırına (${safetyConfig.maxConcurrentPositions}) ulaşıldı.`);
      return;
    }

    const entryP = Number(entryPriceInput) || livePrice || activeTradeCall.entryPrice;
    const stopP = Number(entryStopInput) || activeTradeCall.stop;
    const margin = Math.max(10, Number(entryMarginInput) || 100);
    const lev = Math.min(10, Math.max(1, Math.round(Number(entryLeverageInput) || 3)));

    const safeCheck = computeSafeLeverage({
      entryPrice: entryP,
      stopLoss: stopP,
      side: entrySide,
      mode: activeTradeCall.mode,
      confidence: activeTradeCall.score,
      dataQuality: activeTradeCall.dataQuality,
      isEarly: false,
      calibratedP: activeTradeCall.calibratedP,
    });
    const clampedLev = Math.min(lev, safeCheck.maxSafeLeverage);
    const liqRatio = Math.max(0.5, 100 / clampedLev - 0.62) / 100;
    const liqPrice =
      entrySide === 'LONG'
        ? Number((entryP * (1 - liqRatio)).toPrecision(7))
        : Number((entryP * (1 + liqRatio)).toPrecision(7));

    const tp1 = activeTradeCall.targets[0]?.price || (entrySide === 'LONG' ? entryP * 1.02 : entryP * 0.98);
    const tp2 = activeTradeCall.targets[1]?.price || (entrySide === 'LONG' ? entryP * 1.04 : entryP * 0.96);
    const tp3 = activeTradeCall.targets[2]?.price || (entrySide === 'LONG' ? entryP * 1.065 : entryP * 0.935);

    const isSemiAuto = safetyConfig.mode === 'YARI_OTO';
    const orderStatus: AgentExchangeOrder['status'] = isSemiAuto ? 'PENDING_CONFIRM' : 'OPEN';

    const newOrder: AgentExchangeOrder = {
      id: `ord-${symbol}-${Date.now()}`,
      tradeCallId: activeTradeCall.id,
      symbol,
      timeframe,
      side: entrySide,
      mode: safetyConfig.mode,
      tradeMode: activeTradeCall.mode,
      entryType: entryOrderType,
      entryPrice: entryP,
      ladderTranches:
        entryOrderType === 'LADDER'
          ? [
              { price: entryP, pct: 40, filled: !isSemiAuto },
              {
                price: Number((entryP * (entrySide === 'LONG' ? 0.996 : 1.004)).toPrecision(7)),
                pct: 35,
                filled: false,
              },
              {
                price: Number((entryP * (entrySide === 'LONG' ? 0.991 : 1.009)).toPrecision(7)),
                pct: 25,
                filled: false,
              },
            ]
          : undefined,
      stopLoss: stopP,
      initialStopLoss: stopP,
      tp1,
      tp2,
      tp3,
      leverage: clampedLev,
      marginUsdt: margin,
      notionalUsdt: Number((margin * clampedLev).toFixed(2)),
      liqPrice,
      trailingActive: safetyConfig.trailingEnabled,
      partialTp1Done: false,
      status: orderStatus,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    updateOrders([newOrder, ...orders]);
    const lcKey = `${symbol}|${timeframe}`;
    const prevLc = lifecycles[lcKey];
    if (prevLc) {
      updateLifecycles({
        ...lifecycles,
        [lcKey]: {
          ...prevLc,
          state: 'AKTİF',
          side: entrySide,
          lastChange: {
            at: Date.now(),
            barTime: prevLc.lastClosedBarTime,
            fromState: prevLc.state,
            toState: 'AKTİF',
            why: `Pozisyon başlatıldı (${safetyConfig.mode} · ${clampedLev}x ${entryOrderType}).`,
          },
        },
      });
    }
    setEntryFormOpen(false);
    setSubTab('POZİSYONLAR');
  };

  const handleSkipCoin = () => {
    if (!agentPack) return;
    const lc = agentPack.updatedLifecycle;
    const cooldownBars = activeTradeCall?.mode === 'SCALP' ? 6 : 4;
    updateLifecycles({
      ...lifecycles,
      [lc.key]: {
        ...lc,
        state: 'SOĞUMA',
        side: 'BEKLE',
        cooldownRemainingBars: cooldownBars,
        lastChange: {
          at: Date.now(),
          barTime: lc.lastClosedBarTime,
          fromState: lc.state,
          toState: 'SOĞUMA',
          why: `Kullanıcı tarafından atlandı — ${cooldownBars} mum soğuma başlatıldı.`,
        },
      },
    });
  };

  // Position Guardian real-time checks across active positions
  const guardianEvaluations = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluatePositionGuardianDetailed>>();
    openPositions.forEach((ord) => {
      if (ord.status !== 'OPEN') return;
      const t = tickers.get(ord.symbol);
      const refP = t?.lastPrice || (ord.symbol === symbol ? livePrice : ord.entryPrice);
      const evalRes = evaluatePositionGuardianDetailed({
        order: ord,
        livePrice: refP,
        candles: ord.symbol === symbol ? candles : [],
        assess: ord.symbol === symbol ? agentPack?.assessment || assessment : null,
        derivatives: ord.symbol === symbol ? derivatives : null,
        macro,
        nowMs,
      });
      map.set(ord.id, evalRes);
    });
    return map;
  }, [agentPack?.assessment, assessment, candles, derivatives, livePrice, macro, nowMs, openPositions, symbol, tickers]);

  const handlePositionAction = (
    ord: AgentExchangeOrder,
    action: 'CONFIRM_PENDING' | 'MOVE_STOP' | 'PARTIAL_CLOSE' | 'CLOSE_ALL',
    suggestedStop?: number | null,
    reason?: string
  ) => {
    const t = tickers.get(ord.symbol);
    const exitP = t?.lastPrice || (ord.symbol === symbol ? livePrice : ord.entryPrice);
    const guard = guardianEvaluations.get(ord.id);

    if (action === 'CONFIRM_PENDING') {
      updateOrders(
        orders.map((o) =>
          o.id === ord.id ? { ...o, status: 'OPEN', updatedAt: Date.now() } : o
        )
      );
      return;
    }

    if (action === 'MOVE_STOP' && suggestedStop) {
      updateOrders(
        orders.map((o) =>
          o.id === ord.id
            ? { ...o, stopLoss: suggestedStop, partialTp1Done: true, updatedAt: Date.now() }
            : o
        )
      );
      return;
    }

    if (action === 'PARTIAL_CLOSE') {
      const realizedHalfUsd = Number(((guard?.pnlUsd ?? 0) * 0.5).toFixed(2));
      const newStop = suggestedStop || ord.entryPrice;
      updateOrders(
        orders.map((o) =>
          o.id === ord.id
            ? {
                ...o,
                marginUsdt: Number((o.marginUsdt * 0.5).toFixed(2)),
                stopLoss: newStop,
                partialTp1Done: true,
                updatedAt: Date.now(),
              }
            : o
        )
      );
      appendJournal({
        id: `j-part-${ord.id}-${Date.now()}`,
        eventId: ord.tradeCallId,
        symbol: ord.symbol,
        timeframe: ord.timeframe,
        mode: ord.tradeMode,
        side: ord.side,
        source: ord.mode === 'DANIŞMAN' ? 'ADVISOR' : ord.mode,
        entryPrice: ord.entryPrice,
        exitPrice: exitP,
        pnlR: Number(((guard?.pnlR ?? 0) * 0.5).toFixed(2)),
        pnlPct: guard?.pnlPct ?? 0,
        pnlUsd: realizedHalfUsd,
        closedAt: Date.now(),
        reason: reason || 'Kısmi Kâr Al (%50) + Stop BE',
      });
      return;
    }

    if (action === 'CLOSE_ALL') {
      const pnlR = guard?.pnlR ?? 0;
      const pnlPct = guard?.pnlPct ?? 0;
      const pnlUsd = guard?.pnlUsd ?? 0;
      updateOrders(
        orders.map((o) =>
          o.id === ord.id
            ? {
                ...o,
                status: 'CLOSED',
                closedAt: Date.now(),
                exitPrice: exitP,
                realizedPnlUsd: pnlUsd,
                realizedPnlR: pnlR,
                closeReason: reason || 'Kullanıcı / Guardian Çıkışı',
                updatedAt: Date.now(),
              }
            : o
        )
      );
      appendJournal({
        id: `j-cls-${ord.id}-${Date.now()}`,
        eventId: ord.tradeCallId,
        symbol: ord.symbol,
        timeframe: ord.timeframe,
        mode: ord.tradeMode,
        side: ord.side,
        source: ord.mode === 'DANIŞMAN' ? 'ADVISOR' : ord.mode,
        entryPrice: ord.entryPrice,
        exitPrice: exitP,
        pnlR,
        pnlPct,
        pnlUsd,
        closedAt: Date.now(),
        reason: reason || 'Pozisyon kapatıldı',
      });
      const lcKey = `${ord.symbol}|${ord.timeframe}`;
      const lc = lifecycles[lcKey];
      if (lc) {
        updateLifecycles({
          ...lifecycles,
          [lcKey]: {
            ...lc,
            state: 'SOĞUMA',
            side: 'BEKLE',
            cooldownRemainingBars: ord.tradeMode === 'SCALP' ? 6 : 4,
            lastChange: {
              at: Date.now(),
              barTime: lc.lastClosedBarTime,
              fromState: lc.state,
              toState: 'SOĞUMA',
              why: 'Pozisyon kapatıldı, otomatik soğuma başlatıldı.',
            },
          },
        });
      }
    }
  };

  // §9 Kill Switch: Cancels all pending orders and closes all active agent/paper positions reduce-only
  const handleKillSwitch = () => {
    const activeOnes = orders.filter((o) => o.status === 'OPEN' || o.status === 'PENDING_CONFIRM');
    const now = Date.now();
    const nextOrders = orders.map((o) => {
      if (o.status === 'PENDING_CONFIRM') {
        return { ...o, status: 'CANCELLED' as const, closedAt: now, closeReason: 'Kill Switch İptali' };
      }
      if (o.status === 'OPEN') {
        const g = guardianEvaluations.get(o.id);
        const exitP = tickers.get(o.symbol)?.lastPrice || o.entryPrice;
        appendJournal({
          id: `j-ks-${o.id}-${now}`,
          eventId: o.tradeCallId,
          symbol: o.symbol,
          timeframe: o.timeframe,
          mode: o.tradeMode,
          side: o.side,
          source: o.mode === 'DANIŞMAN' ? 'ADVISOR' : o.mode,
          entryPrice: o.entryPrice,
          exitPrice: exitP,
          pnlR: g?.pnlR ?? 0,
          pnlPct: g?.pnlPct ?? 0,
          pnlUsd: g?.pnlUsd ?? 0,
          closedAt: now,
          reason: 'KILL SWITCH (Acil Çıkış)',
        });
        return {
          ...o,
          status: 'CLOSED' as const,
          closedAt: now,
          exitPrice: exitP,
          realizedPnlUsd: g?.pnlUsd ?? 0,
          realizedPnlR: g?.pnlR ?? 0,
          closeReason: 'KILL SWITCH',
        };
      }
      return o;
    });
    updateOrders(nextOrders);
    updateSafety({ ...safetyConfig, killSwitchActive: activeOnes.length > 0 ? true : !safetyConfig.killSwitchActive, autoEnabled: false });
  };

  // Run Top-200 3-Stage Funnel Scan + Optional AI Brain Ranking
  const handleRunFunnelScan = async () => {
    if (funnelLoading) return;
    setFunnelLoading(true);
    setErrorMsg(null);
    try {
      const res = await runThreeStageFunnelScan({
        universe: allSymbols,
        tickers,
        macro,
        onChain,
        calibrationModel: calibrationModel ?? null,
        scoreboard: scoreboard ?? null,
        settings,
        lifecycles,
        onProgress: setFunnelStageMsg,
      });
      updateLifecycles(res.updatedLifecycles);

      // Call LLM Brain on top <= 8 candidates only if opportunities exist
      if (res.funnel.opportunities.length > 0) {
        setFunnelStageMsg('AI Beyin adayları doğruluyor (kural yedekli)...');
        try {
          const aiRes = await fetch('/api/gemini/agent-synthesize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(25000),
            body: JSON.stringify({
              candidates: res.funnel.opportunities,
              inputHash: res.funnel.opportunities.map((o) => o.inputHash).join('|'),
            }),
          });
          const json = await aiRes.json();
          setAiOnline(Boolean(json?.aiOnline));
          if (Array.isArray(json?.picks)) {
            const enriched = res.funnel.opportunities.map((opp) => {
              const match = json.picks.find((p: { symbol?: string }) => p.symbol === opp.symbol);
              if (!match) return opp;
              return {
                ...opp,
                reasons: Array.isArray(match.reasons) ? match.reasons.slice(0, 3) : opp.reasons,
                risks: Array.isArray(match.risks) ? match.risks.slice(0, 2) : opp.risks,
                conflicts: match.conflictNote ? [match.conflictNote, ...opp.conflicts] : opp.conflicts,
                aiOnline: Boolean(json?.aiOnline),
              };
            });
            setFunnelResult({ ...res.funnel, opportunities: enriched, aiOnline: Boolean(json?.aiOnline) });
            return;
          }
        } catch {
          setAiOnline(false);
        }
      }
      setFunnelResult(res.funnel);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Top-200 huni taraması başarısız oldu.');
    } finally {
      setFunnelLoading(false);
      setFunnelStageMsg('');
    }
  };

  // Single-coin LLM Brain Check (inputHash cached, ±0.05% validator)
  const handleSynthesizeActive = async () => {
    if (!activeTradeCall || synthLoading) return;
    setSynthLoading(true);
    setSynthNote(null);
    try {
      const res = await fetch('/api/gemini/agent-synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          candidates: [activeTradeCall],
          inputHash: activeTradeCall.inputHash,
        }),
      });
      const json = await res.json();
      setAiOnline(Boolean(json?.aiOnline));
      const pick = Array.isArray(json?.picks) ? json.picks[0] : null;
      if (pick) {
        setSynthNote(
          `${json.aiOnline ? 'AI Sentez' : 'AI Çevrimdışı (Kural Motoru)'}: ${pick.verdict} · ${(pick.reasons || []).slice(0, 2).join(' · ')}`
        );
      }
    } catch {
      setAiOnline(false);
      setSynthNote('AI Çevrimdışı — deterministik motor kararı aktif.');
    } finally {
      setSynthLoading(false);
    }
  };

  // §2.1 Visual Second Opinion
  const handleVisualSecondOpinion = async () => {
    if (!activeTradeCall || visionLoading || candles.length < 25) return;
    setVisionLoading(true);
    try {
      const png = renderSimplifiedChartPng({
        symbol,
        timeframe,
        candles,
        entryPrice: activeTradeCall.entryPrice,
        stopLoss: activeTradeCall.stop,
        tp1: activeTradeCall.targets[0]?.price,
      });
      if (!png) throw new Error('Sade grafik görüntüsü oluşturulamadı.');

      const res = await fetch('/api/gemini/visual-second-opinion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          symbol,
          timeframe,
          imageBase64: png,
          detectorPatterns: activeTradeCall.patterns,
        }),
      });
      const json = await res.json();
      if (json?.ok && json.opinion) {
        setVisionResult((prev) => ({ ...prev, [symbol]: json.opinion as AgentVisualSecondOpinion }));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Görsel ikinci görüş alınamadı.');
    } finally {
      setVisionLoading(false);
    }
  };

  // Full Multi-Timeframe Gemini Report (AI_RAPORU sub-tab)
  const handleRunAnalysis = async () => {
    const targetSym = symbol;
    setLoadingSymbol(targetSym);
    setErrorMsg(null);
    setLoadingStage('Çoklu zaman dilimi verileri (15m – 1W) toplanıyor...');

    try {
      const [r15m, r30m, r1h, r4h, r1d, r1w, derivRes] = await Promise.allSettled([
        timeframe === '15m' && candles.length >= 60 ? Promise.resolve({ candles }) : fetchFuturesKlines(targetSym, '15m', 140),
        timeframe === '30m' && candles.length >= 60 ? Promise.resolve({ candles }) : fetchFuturesKlines(targetSym, '30m', 140),
        timeframe === '1h' && candles.length >= 80 ? Promise.resolve({ candles }) : fetchFuturesKlines(targetSym, '1h', 220),
        candles4H.length >= 60 && assessment?.symbol === targetSym ? Promise.resolve({ candles: candles4H }) : fetchFuturesKlines(targetSym, '4h', 150),
        candles1D.length >= 60 && assessment?.symbol === targetSym ? Promise.resolve({ candles: candles1D }) : fetchFuturesKlines(targetSym, '1d', 140),
        timeframe === '1w' && candles.length >= 40 ? Promise.resolve({ candles }) : fetchFuturesKlines(targetSym, '1w', 90),
        derivatives && assessment?.symbol === targetSym ? Promise.resolve(derivatives) : fetchDerivativesData(targetSym),
      ]);

      const tfCandles: Partial<Record<Timeframe, Candle[]>> = {
        '15m': r15m.status === 'fulfilled' ? r15m.value.candles : undefined,
        '30m': r30m.status === 'fulfilled' ? r30m.value.candles : undefined,
        '1h': r1h.status === 'fulfilled' ? r1h.value.candles : undefined,
        '4h': r4h.status === 'fulfilled' ? r4h.value.candles : undefined,
        '1d': r1d.status === 'fulfilled' ? r1d.value.candles : undefined,
        '1w': r1w.status === 'fulfilled' ? r1w.value.candles : undefined,
      };

      const activeTf: Timeframe =
        tfCandles[timeframe] && tfCandles[timeframe]!.length >= 40
          ? timeframe
          : tfCandles['1h'] && tfCandles['1h']!.length >= 40
          ? '1h'
          : '4h';

      const mainCandles = tfCandles[activeTf] || candles;
      if (!mainCandles || mainCandles.length < 40) throw new Error(`${targetSym} için yeterli mum verisi alınamadı.`);

      const c4h = tfCandles['4h'];
      const c1d = tfCandles['1d'];
      const resolvedDeriv = derivRes.status === 'fulfilled' ? derivRes.value : null;

      setLoadingStage('Tüm indikatörler, formasyonlar ve Quant Desk denetimi çalışıyor...');

      const mainAssess = evaluateSignalEngine({
        symbol: targetSym,
        timeframe: activeTf,
        candles: mainCandles,
        candles4H: c4h,
        candles1D: c1d,
        derivatives: resolvedDeriv,
        onChain,
        macro,
        scannerRows,
        calibrationModel,
        scoreboard,
        weights: settings.weights,
        params: settings.indicatorParams,
        confidenceThreshold: settings.confidenceThreshold,
        aggressiveness: settings.aggressiveness,
        accountBalanceUsdt: settings.accountBalanceUsdt,
        riskPerTradePct: settings.riskPerTradePct,
      });

      const mtfSummary = MTF_ORDER.map((tfKey) => {
        const list = tfCandles[tfKey];
        if (!list || list.length < 40) {
          return { tf: tfKey, direction: 'NÖTR' as TrendDirection, score: 50, confidence: 0, regime: '—' };
        }
        const res =
          tfKey === activeTf
            ? mainAssess
            : evaluateSignalEngine({
                symbol: targetSym,
                timeframe: tfKey,
                candles: list,
                candles4H: c4h,
                candles1D: c1d,
                derivatives: resolvedDeriv,
                onChain,
                macro,
                scannerRows,
                calibrationModel,
                scoreboard,
                weights: settings.weights,
                params: settings.indicatorParams,
                confidenceThreshold: settings.confidenceThreshold,
                aggressiveness: settings.aggressiveness,
                accountBalanceUsdt: settings.accountBalanceUsdt,
                riskPerTradePct: settings.riskPerTradePct,
              });
        const dir: TrendDirection = res.finalClass.includes('AL') ? 'AL' : res.finalClass.includes('SAT') ? 'SAT' : 'NÖTR';
        return { tf: tfKey, direction: dir, score: res.unifiedScore, confidence: res.confidence, regime: res.regime };
      });

      const stcSummary = computeSchaffTrendCycle(mainCandles);
      const qqeSummary = computeQQEMod(mainCandles);
      const geo = computeAutoChartGeometry(mainCandles, activeTf, mainAssess);

      const deskAudit: AiQuantDeskSummary = evaluateAiQuantDesk({
        symbol: targetSym,
        timeframe: activeTf,
        candles: mainCandles,
        mainAssess,
        geometry: geo,
        mtfSummary,
        stcValue: stcSummary.currentStc,
        stcZone: stcSummary.zone,
        qqeHist: qqeSummary.currentHist,
        qqeZone: qqeSummary.zone,
        derivatives: resolvedDeriv,
        onChain,
        macro,
        accountBalanceUsdt: settings.accountBalanceUsdt,
        riskPerTradePct: settings.riskPerTradePct,
      });

      const hd = macro?.intelligence?.horizonDiagnosis;
      const horizonSummary = hd
        ? [hd.fourHour, hd.daily, hd.weekly, hd.monthly]
            .filter((h): h is NonNullable<typeof h> => Boolean(h))
            .map((h) => `${h.label}: ${h.direction} (${h.score}/100)`)
            .join(' | ')
        : undefined;

      setLoadingStage('Yapay zeka derin analiz raporu hazırlanıyor...');
      const response = await fetch('/api/gemini/deep-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          symbol: targetSym,
          timeframe: activeTf,
          price: livePrice || mainAssess.price,
          change24h: liveChange24h,
          finalClass: mainAssess.finalClass,
          unifiedScore: mainAssess.unifiedScore,
          confidence: mainAssess.confidence,
          regime: mainAssess.regime,
          htfAlignmentLabel: mainAssess.htfAlignmentLabel,
          votes: mainAssess.votes,
          mtfSummary,
          keyMetrics: mainAssess.keyMetrics,
          oscillators: { stcValue: stcSummary.currentStc, stcZone: stcSummary.zone, qqeHist: qqeSummary.currentHist, qqeZone: qqeSummary.zone },
          geometry: {
            patternLabel: geo?.geometryPatternLabel,
            fibStatus: geo?.fib?.status,
            goldenZoneBottom: geo?.fib?.goldenZoneBottom,
            goldenZoneTop: geo?.fib?.goldenZoneTop,
            pivotPrice: geo?.pivotPrice,
            r1Price: geo?.r1Price,
            s1Price: geo?.s1Price,
            confirmCount: geo?.confirmCount,
            conflictCount: geo?.conflictCount,
          },
          formations: (geo?.formations ?? []).slice(0, 6).map((f) => ({
            name: f.name,
            stage: f.stage,
            predictedDirection: f.predictedDirection,
            confidence: f.confidence,
            triggerPrice: f.triggerPrice,
            targetPrice: f.targetPrice,
          })),
          subPanelConfluence: mainAssess.subPanelConfluence,
          ichimokuFusion: mainAssess.nqSuite?.ichimokuFusion,
          quantDesk: deskAudit,
          derivatives: {
            fundingZScore: resolvedDeriv?.fundingZScore,
            oiDeltaPct: resolvedDeriv?.openInterestDeltaPct,
            longShortRatio: resolvedDeriv?.longShortAccountRatio,
            takerRatio: resolvedDeriv?.takerBuySellRatio,
            imbalanceScore: resolvedDeriv?.imbalanceScore,
          },
          layerG: mainAssess.layerG,
          macro: {
            regimeTitle: macro?.intelligence?.regimeTitle,
            marketTone: macro?.intelligence?.marketTone,
            macroScore: macro?.intelligence?.macroScore,
            btcDominance: macro?.btcDominance,
            usdtDominance: macro?.usdtDominance,
            dxyPrice: macro?.intelligence?.assets?.DXY?.lastValue,
            fearGreedValue: macro?.fearGreedValue,
            horizonSummary,
          },
          tradePlan: mainAssess.tradePlan,
          reasons: mainAssess.reasons,
        }),
      });

      const payload = await response.json();
      if (!response.ok || !payload?.ok || !payload?.analysis) {
        throw new Error(payload?.error || 'AI raporu oluşturulamadı.');
      }

      const ai = payload.analysis;
      let resolvedVerdict: AiAnalysisReport['overallVerdict'] = ai.overallVerdict || deskAudit.deterministicVerdict || 'BEKLE';
      if (deskAudit.skepticVeto && resolvedVerdict !== 'BEKLE') resolvedVerdict = 'BEKLE';

      onSaveReport({
        symbol: targetSym,
        timeframe: activeTf,
        generatedAt: Number(payload.generatedAt) || Date.now(),
        priceAtAnalysis: livePrice || mainAssess.price,
        change24hAtAnalysis: liveChange24h,
        model: String(payload.model || 'gemini-4-hydrogen'),
        headline: String(ai.headline || `${targetSym} AI Analiz Raporu`),
        overallVerdict: resolvedVerdict,
        confidenceScore: Math.max(0, Math.min(100, Number(ai.confidenceScore) || mainAssess.confidence)),
        executiveSummary: String(ai.executiveSummary || ''),
        temporalAnalysis: {
          shortTerm: ai.temporalAnalysis?.shortTerm || { horizon: 'Kısa Vade (15m – 1h)', bias: 'YATAY', title: 'Kısa Vade', summary: '' },
          mediumTerm: ai.temporalAnalysis?.mediumTerm || { horizon: 'Orta Vade (4h)', bias: 'YATAY', title: 'Orta Vade', summary: '' },
          longTerm: ai.temporalAnalysis?.longTerm || { horizon: 'Uzun Vade (1D – 1W)', bias: 'YATAY', title: 'Uzun Vade', summary: '' },
        },
        indicatorSynthesis: String(ai.indicatorSynthesis || ''),
        fibonacciAndStructure: String(ai.fibonacciAndStructure || ''),
        macroAndWhaleImpact: String(ai.macroAndWhaleImpact || ''),
        actionPlan: String(ai.actionPlan || ''),
        riskWarnings: Array.isArray(ai.riskWarnings) ? ai.riskWarnings.map(String).slice(0, 4) : [],
        quantDesk: deskAudit,
        snapshotIndicators: {
          finalClass: mainAssess.finalClass,
          unifiedScore: mainAssess.unifiedScore,
          confidence: mainAssess.confidence,
          regime: mainAssess.regime,
          rsi: mainAssess.keyMetrics.rsi,
          adx: mainAssess.keyMetrics.adx,
          stcValue: stcSummary.currentStc,
          qqeHist: qqeSummary.currentHist,
          mtfSummary: mtfSummary.map(({ tf, direction, score, confidence: conf }) => ({ tf, direction, score, confidence: conf })),
        },
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI derin analiz isteği başarısız oldu.');
    } finally {
      setLoadingSymbol(null);
      setLoadingStage('');
    }
  };

  // Desk Q&A Assistant
  const askDeskQuestion = async (rawPrompt: string) => {
    const text = rawPrompt.trim();
    if (!text || chatLoading) return;
    setChatError(null);
    const userMsg: AiBotChatMessage = { id: `u-${Date.now()}`, role: 'user', text, timestamp: Date.now() };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    setChatInput('');
    setChatLoading(true);
    try {
      const assess = agentPack?.assessment || assessment;
      const res = await fetch('/api/gemini/bot-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(35000),
        body: JSON.stringify({
          messages: nextHistory.slice(-6).map((m) => ({ role: m.role, text: m.text })),
          context: {
            symbol,
            timeframe,
            price: livePrice,
            change24h: liveChange24h,
            finalClass: activeTradeCall?.side || assess?.finalClass || 'BEKLE',
            confidence: activeTradeCall?.score ?? assess?.confidence ?? 50,
            regime: activeTradeCall?.regime || assess?.regime || 'RANGE',
            htfAlignmentLabel: activeTradeCall?.htfBias || assess?.htfAlignmentLabel || '',
            tradePlan: activeTradeCall
              ? {
                  direction: activeTradeCall.side,
                  entry: activeTradeCall.entryPrice,
                  stopLoss: activeTradeCall.stop,
                  tp1: activeTradeCall.targets[0]?.price,
                  tp2: activeTradeCall.targets[1]?.price,
                  tp3: activeTradeCall.targets[2]?.price,
                  riskReward: activeTradeCall.netRR,
                }
              : assess?.tradePlan || {},
            formations: (agentPack?.geometry?.formations ?? []).slice(0, 5),
            macro: {
              marketTone: macro?.intelligence?.marketTone,
              macroScore: macro?.intelligence?.macroScore,
              btcDominance: macro?.btcDominance,
              usdtDominance: macro?.usdtDominance,
            },
            evidenceSummary: activeTradeCall
              ? `Durum=${activeTradeCall.state} | Mod=${activeTradeCall.mode} | Kaldıraç=${activeTradeCall.leverage}x | Veto=${activeTradeCall.vetoReasons.join(',') || 'Yok'}`
              : '',
          },
        }),
      });
      const parsed = await res.json();
      if (!res.ok || !parsed?.ok || !parsed.reply) throw new Error(parsed?.error || 'Yanıt alınamadı.');
      setChatMessages((prev) => [...prev, { id: `m-${Date.now()}`, role: 'model', text: parsed.reply, timestamp: Date.now() }]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Soru yanıtlanamadı.');
    } finally {
      setChatLoading(false);
    }
  };

  // Performance Metrics
  const perfStats = useMemo(() => {
    const count = journal.length;
    const wins = journal.filter((j) => j.pnlR > 0).length;
    const totalR = journal.reduce((acc, j) => acc + j.pnlR, 0);
    const totalUsd = journal.reduce((acc, j) => acc + j.pnlUsd, 0);
    let peak = 0;
    let cum = 0;
    let maxDd = 0;
    [...journal].reverse().forEach((j) => {
      cum += j.pnlR;
      if (cum > peak) peak = cum;
      maxDd = Math.min(maxDd, cum - peak);
    });
    const avgFlipRate =
      Object.values(lifecycles).length > 0
        ? (
            Object.values(lifecycles).reduce((s, r) => s + r.flipTimestamps24h.length, 0) /
            Object.values(lifecycles).length
          ).toFixed(2)
        : '0.00';

    return {
      count,
      winRatePct: count > 0 ? Math.round((wins / count) * 100) : 0,
      totalR: Number(totalR.toFixed(2)),
      avgR: count > 0 ? Number((totalR / count).toFixed(2)) : 0,
      totalUsd: Number(totalUsd.toFixed(2)),
      maxDdR: Number(maxDd.toFixed(2)),
      avgFlipRate,
    };
  }, [journal, lifecycles]);

  const filteredSymbols = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    if (!q) return allSymbols.slice(0, 40);
    return allSymbols.filter((s) => s.includes(q)).slice(0, 40);
  }, [allSymbols, searchQuery]);

  const savedList = useMemo(
    () => Object.values(aiReports).sort((a, b) => b.generatedAt - a.generatedAt),
    [aiReports]
  );

  const marketRegimeWord = useMemo(() => {
    const tone = macro?.intelligence?.marketTone;
    if (tone === 'RİSK-OFF') return 'RİSKLİ';
    if (activeTradeCall?.regime === 'CHOP' || activeTradeCall?.regime === 'RANGE') return 'YATAY';
    if (activeTradeCall?.side === 'LONG') return 'TREND↑';
    if (activeTradeCall?.side === 'SHORT') return 'TREND↓';
    return 'YATAY';
  }, [activeTradeCall?.regime, activeTradeCall?.side, macro?.intelligence?.marketTone]);

  const hasDataDegradation = Boolean(activeTradeCall && activeTradeCall.degradedLayers.length > 0);
  const verdictCls = getVerdictClasses(activeTradeCall?.side || 'BEKLE');

  return (
    <div className="space-y-3 sm:space-y-4 pb-4">
      {/* 1. AGENT STATUS STRIP & MODE SWITCHER */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Status Line */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono text-slate-500 dark:text-slate-400">
            <span className="font-extrabold text-slate-900 dark:text-white tracking-tight">
              NEXUS AGENT
            </span>
            <span>·</span>
            <span>
              Rejim: <strong className="text-slate-800 dark:text-slate-200">{marketRegimeWord}</strong>
            </span>
            <span>·</span>
            <button
              type="button"
              onClick={() => setDataInfoOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 text-left hover:text-slate-900 dark:hover:text-white cursor-pointer"
              title="Veri kalitesi detayını göster"
            >
              {hasDataDegradation && (
                <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" aria-label="Kısmi veri" />
              )}
              <span>
                Veri: {activeTradeCall ? `%${Math.round(activeTradeCall.dataQuality * 100)}` : 'CANLI'}
              </span>
            </button>
            <span>·</span>
            <span className={aiOnline ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-500 font-semibold'}>
              {aiOnline ? 'AI Çevrimiçi' : 'AI Çevrimdışı (Kural Motoru)'}
            </span>
          </div>

          {/* Exchange Execution Mode Switcher & Kill Switch (§9) */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0b101b] border border-slate-200 dark:border-slate-800">
              {(
                [
                  { id: 'DANIŞMAN', label: 'Danışman' },
                  { id: 'PAPER', label: 'Paper' },
                  { id: 'YARI_OTO', label: 'Yarı-Oto' },
                  { id: 'OTO', label: 'Oto' },
                ] as { id: AgentExecutionMode; label: string }[]
              ).map((m) => {
                const isAct = safetyConfig.mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      if (m.id === 'OTO' && !safetyConfig.autoEnabled) {
                        setAutoModePromptOpen(true);
                        return;
                      }
                      updateSafety({
                        ...safetyConfig,
                        mode: m.id,
                        autoEnabled: m.id === 'OTO' ? safetyConfig.autoEnabled : false,
                      });
                    }}
                    className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      isAct
                        ? m.id === 'OTO'
                          ? 'bg-rose-600 text-white'
                          : 'bg-sky-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleKillSwitch}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                safetyConfig.killSwitchActive
                  ? 'border-rose-500 bg-rose-600 text-white'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-600 hover:text-white'
              }`}
              title="Tüm açık emirleri iptal et ve açık pozisyonları reduce-only kapat"
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              <span>{safetyConfig.killSwitchActive ? 'Kill Switch Aktif (Aç)' : 'Kill Switch'}</span>
            </button>
          </div>
        </div>

        {/* Explicit OTO Mode Guardrail Confirmation (Off by Default) */}
        {autoModePromptOpen && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/8 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-rose-700 dark:text-rose-300 font-medium">
              <strong>OTO Modu Uyarı:</strong> Otomatik mod varsayılan kapalıdır. Günlük %3 kayıp kilidi ve en fazla 3 eşzamanlı pozisyon sınırıyla açmayı onaylıyor musunuz?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAutoModePromptOpen(false)}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={() => {
                  updateSafety({ ...safetyConfig, mode: 'OTO', autoEnabled: true, killSwitchActive: false });
                  setAutoModePromptOpen(false);
                }}
                className="min-h-[36px] px-3 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
              >
                Oto Modu Aç
              </button>
            </div>
          </div>
        )}

        {dataInfoOpen && activeTradeCall && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-2.5 text-xs font-mono text-slate-600 dark:text-slate-300">
            Kaynak: Binance Futures ({timeframe}) · Kalite %{Math.round(activeTradeCall.dataQuality * 100)} ·{' '}
            {activeTradeCall.degradedLayers.length > 0
              ? `Eksik/Bayat Katmanlar: ${activeTradeCall.degradedLayers.join(', ')}`
              : 'Tüm algı katmanları taze ve senkron.'}
          </div>
        )}

        {/* Sub-Tab Navigation */}
        <div className="grid grid-cols-4 gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-800/80">
          {(
            [
              { id: 'AJAN', label: 'Ajan Kararı' },
              { id: 'POZİSYONLAR', label: `Pozisyonlarım (${openPositions.length})` },
              { id: 'PERFORMANS', label: 'Performans' },
              { id: 'AI_RAPORU', label: 'AI Raporu' },
            ] as { id: AgentSubTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`min-h-[44px] px-2 rounded-lg text-xs font-bold whitespace-nowrap truncate cursor-pointer transition-colors ${
                subTab === t.id
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 dark:bg-[#0b101b] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/8 p-3.5 flex items-center justify-between gap-2 text-xs text-rose-600 dark:text-rose-400">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="font-bold cursor-pointer">
            Kapat
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 1: AJAN KARARI + TOP-200 HUNI FIRSATLARI (EN FAZLA 3)         */}
      {/* ===================================================================== */}
      {subTab === 'AJAN' && (
        <div className="space-y-3 sm:space-y-4">
          {/* Coin Selector & Top-200 Funnel Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3">
            <div ref={dropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setDropdownOpen((v) => !v)}
                className="min-h-[44px] flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] px-3 py-1.5 hover:border-sky-500 cursor-pointer"
              >
                <CoinLogo symbol={symbol} size={24} />
                <div className="text-left">
                  <div className="text-sm font-bold text-slate-900 dark:text-white leading-none">{symbol}</div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    ${formatPrice(livePrice)} ·{' '}
                    <span className={liveChange24h !== null && liveChange24h >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                      {formatPct(liveChange24h)}
                    </span>
                  </div>
                </div>
                <Search className="w-3.5 h-3.5 text-slate-400 ml-1" />
              </button>

              {dropdownOpen && (
                <div className="absolute left-0 top-full mt-1.5 z-50 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] shadow-xl p-2 space-y-2">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Coin ara (örn: SOL, BTC, ETH)..."
                    autoFocus
                    className="w-full min-h-[38px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] focus:outline-none focus:border-sky-500"
                  />
                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                    {filteredSymbols.map((sym) => {
                      const t = tickers.get(sym);
                      return (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => {
                            onSelectSymbol(sym);
                            setDropdownOpen(false);
                            setSearchQuery('');
                          }}
                          className={`w-full min-h-[40px] flex items-center justify-between px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800/60 cursor-pointer ${
                            sym === symbol ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400 font-bold' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <CoinLogo symbol={sym} size={18} />
                            <span>{sym}</span>
                          </div>
                          <span className="font-mono tabular-nums text-[11px] text-slate-500">
                            {t ? `$${formatPrice(t.lastPrice)}` : '—'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSynthesizeActive}
                disabled={synthLoading || !activeTradeCall}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-sky-500" />
                <span>{synthLoading ? 'Doğrulanıyor...' : 'AI Beyin Sentezle'}</span>
              </button>

              <button
                type="button"
                onClick={handleRunFunnelScan}
                disabled={funnelLoading}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {funnelLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                <span>{funnelLoading ? 'Taranıyor...' : 'Top-200 Huni Tara (Max 3)'}</span>
              </button>
            </div>
          </div>

          {funnelStageMsg && (
            <div className="rounded-xl border border-sky-500/35 bg-sky-500/5 px-4 py-2.5 text-xs font-mono text-sky-600 dark:text-sky-400">
              {funnelStageMsg}
            </div>
          )}

          {/* HERO: 1 ANA KARAR KARTI (§11.2) */}
          {activeTradeCall && (
            <section className={`rounded-xl border ${verdictCls.border} bg-white dark:bg-[#0f1626] p-4 sm:p-5 space-y-4`}>
              {/* Lifecycle Step Bar (§4) */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800/80">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                  {LIFECYCLE_STEPS.map((st, idx) => {
                    const isCur = activeTradeCall.state === st;
                    return (
                      <React.Fragment key={st}>
                        {idx > 0 && <span className="text-slate-400">→</span>}
                        <span
                          className={
                            isCur
                              ? 'font-extrabold text-sky-600 dark:text-sky-400 underline underline-offset-4'
                              : 'text-slate-400'
                          }
                        >
                          {st}
                        </span>
                      </React.Fragment>
                    );
                  })}
                </div>
                <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                  Süre: {formatCountdown(activeTradeCall.validUntilMs, nowMs)} · Flip/24s: {activeTradeCall.flipRate24h}
                </div>
              </div>

              {/* Main Single Decision Headline */}
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <h1 className={`text-lg sm:text-xl font-black tracking-tight ${verdictCls.text}`}>
                    {activeTradeCall.side === 'BEKLE'
                      ? `ŞU AN İŞLEM YOK — BEKLE (${activeTradeCall.symbol})`
                      : `ŞİMDİ: ${activeTradeCall.symbol} — ${activeTradeCall.side} · ${activeTradeCall.mode} · ${activeTradeCall.leverage}x`}
                  </h1>

                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    Son değişim: {formatTimeAgo(activeTradeCall.lastChange.at)} · Neden: {activeTradeCall.lastChange.why}
                  </div>
                  {activeTradeCall.jumpWarning && (
                    <div className="text-xs font-mono text-amber-500 font-semibold">
                      {activeTradeCall.jumpWarning}
                    </div>
                  )}
                  {synthNote && (
                    <div className="text-xs font-mono text-sky-600 dark:text-sky-400 font-semibold">
                      {synthNote}
                    </div>
                  )}
                </div>

                <div className="w-full md:w-52 shrink-0 space-y-1">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-slate-500">
                      {activeTradeCall.calibratedP !== null ? 'Kalibre Olasılık' : 'Karar Skoru'}
                    </span>
                    <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                      {activeTradeCall.calibratedP !== null && activeTradeCall.ciP
                        ? `%${Math.round(activeTradeCall.calibratedP * 100)} (±${Math.round(((activeTradeCall.ciP[1] - activeTradeCall.ciP[0]) / 2) * 100)}%)`
                        : `${activeTradeCall.emaScore}/100`}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${verdictCls.bar}`}
                      style={{ width: `${Math.max(5, Math.min(100, activeTradeCall.emaScore))}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* 4-Column Trade Plan Strip (Entry Zone, Stop, TP1-3, Liquidation & Max Loss) */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-3">
                  <div className="text-[11px] text-slate-500">
                    Giriş Bölgesi ({activeTradeCall.entryType})
                  </div>
                  <div className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                    ${formatPrice(activeTradeCall.entryZone[0])} – ${formatPrice(activeTradeCall.entryZone[1])}
                  </div>
                </div>

                <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 p-3">
                  <div className="text-[11px] text-rose-600 dark:text-rose-400">
                    Stop (İptal · %{activeTradeCall.stopDistPct})
                  </div>
                  <div className="text-sm font-mono font-bold tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
                    ${formatPrice(activeTradeCall.stop)}
                  </div>
                </div>

                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3">
                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                    TP1 / TP2 · Net R:R ({activeTradeCall.netRR}x)
                  </div>
                  <div className="text-sm font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                    ${formatPrice(activeTradeCall.targets[0]?.price)} / ${formatPrice(activeTradeCall.targets[1]?.price)}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-3">
                  <div className="text-[11px] text-slate-500">
                    Likidasyon · Maks Kayıp
                  </div>
                  <div className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {activeTradeCall.liqPrice ? `$${formatPrice(activeTradeCall.liqPrice)}` : '—'} · ${activeTradeCall.maxLossUSD} (%{activeTradeCall.riskPct})
                  </div>
                </div>
              </div>

              {/* Action Row (min 44px touch targets) */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openGirdimModal(activeTradeCall)}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Girdim (Takibi Başlat)</span>
                </button>

                <button
                  type="button"
                  onClick={handleSkipCoin}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Atla
                </button>

                <button
                  type="button"
                  onClick={() => setWhyOpen((v) => !v)}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-xs font-bold cursor-pointer"
                >
                  <span>Neden?</span>
                  {whyOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  onClick={handleVisualSecondOpinion}
                  disabled={visionLoading}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-50 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-amber-500" />
                  <span>{visionLoading ? 'Bakılıyor...' : 'Görsel İkinci Görüş'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenCoinChart(symbol)}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <CandlestickChart className="w-3.5 h-3.5 text-sky-500" />
                  <span>Grafikte Aç</span>
                </button>
              </div>

              {/* Visual Second Opinion Result (§2.1: secondary confirmation only) */}
              {activeTradeCall.visualSecondOpinion && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-3 text-xs space-y-1">
                  <div className="font-mono font-bold text-slate-700 dark:text-slate-200">
                    Görsel AI İkinci Görüş: {activeTradeCall.visualSecondOpinion.verdict}{' '}
                    {activeTradeCall.visualSecondOpinion.detectedNames.length > 0
                      ? `(${activeTradeCall.visualSecondOpinion.detectedNames.join(', ')})`
                      : ''}
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    {activeTradeCall.visualSecondOpinion.note}
                  </p>
                </div>
              )}

              {/* Progressive Disclosure "Neden?" Drawer (§11.6) */}
              {whyOpen && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-4 text-xs">
                  {/* 1. 3 Reasons + 2 Risks */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <div className="font-bold text-emerald-600 dark:text-emerald-400">3 Temel Gerekçe</div>
                      <ul className="space-y-1 text-slate-700 dark:text-slate-200">
                        {activeTradeCall.reasons.map((r, i) => (
                          <li key={i}>• {r}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-bold text-rose-600 dark:text-rose-400">2 Kritik Risk</div>
                      <ul className="space-y-1 text-rose-600 dark:text-rose-400">
                        {activeTradeCall.risks.map((r, i) => (
                          <li key={i}>• {r}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* 2. 7 Family Votes + N_eff */}
                  <div className="space-y-1.5">
                    <div className="font-bold text-slate-600 dark:text-slate-300">
                      7 Aile Oylaması · Etkin Bağımsız Sayı (N_eff): {activeTradeCall.nEff}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 font-mono tabular-nums">
                      {activeTradeCall.familyVotes.map((fv) => (
                        <div key={fv.family} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-2">
                          <div className="text-[10px] text-slate-500">{fv.family}</div>
                          <div className={`font-bold ${fv.direction === 'LONG' ? 'text-emerald-500' : fv.direction === 'SHORT' ? 'text-rose-500' : 'text-slate-400'}`}>
                            {fv.direction} ({fv.score})
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 3. Formations (Q >= 55 vs muted < 55) */}
                  {activeTradeCall.patterns.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-bold text-slate-600 dark:text-slate-300">
                        Deterministik Dedektör Formasyonları (Q &lt; 55 Sinyale Katkı Yapmaz)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {activeTradeCall.patterns.map((p, i) => (
                          <div
                            key={i}
                            className={`rounded-lg border px-2.5 py-2 flex items-center justify-between ${
                              p.qScore >= 55
                                ? 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                                : 'border-slate-200/50 dark:border-slate-800/50 text-slate-400'
                            }`}
                          >
                            <span>{p.name} ({p.stage})</span>
                            <span className="font-mono font-bold">Q={p.qScore} · {p.direction}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 4. Conflicting Evidence */}
                  {activeTradeCall.conflicts.length > 0 && (
                    <div className="space-y-1 text-rose-600 dark:text-rose-400">
                      <div className="font-bold">Çelişen Kanıtlar</div>
                      <ul className="space-y-0.5">
                        {activeTradeCall.conflicts.map((c, i) => (
                          <li key={i}>• {c}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* 5. Optional Raw Values */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowRawInWhy((v) => !v)}
                      className="text-sky-600 dark:text-sky-400 font-semibold cursor-pointer"
                    >
                      {showRawInWhy ? 'Ham Değerleri Gizle' : 'Ham Değerleri Göster'}
                    </button>
                    {showRawInWhy && (
                      <div className="mt-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-2.5 font-mono text-[11px] text-slate-500">
                        Rejim={activeTradeCall.regime} · HTF={activeTradeCall.htfBias} · RSI={agentPack?.assessment.keyMetrics.rsi} · ADX={agentPack?.assessment.keyMetrics.adx} · Chop={agentPack?.assessment.keyMetrics.choppiness} · NetEV={activeTradeCall.netEV_R}R · Config={activeTradeCall.configHash}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* MAX 3 FUNNEL OPPORTUNITIES (§5) */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-800 dark:text-slate-100">
                Top-200 Fırsat Listesi (En Çok 3 Seçim)
              </span>
              {funnelResult && (
                <span className="font-mono text-[11px] text-slate-500">
                  Huni: {funnelResult.universeCount} → {funnelResult.stage0Count} → {funnelResult.stage1Count} → {funnelResult.opportunities.length} fırsat
                </span>
              )}
            </div>

            {!funnelResult ? (
              <p className="text-xs text-slate-500">
                Top-200 taramasını başlatmak için yukarıdaki <strong>Top-200 Huni Tara</strong> düğmesine dokunun.
              </p>
            ) : funnelResult.opportunities.length === 0 ? (
              <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                Üç kademeli taramada net R:R ≥ 1.5 ve veto kurallarını geçen fırsat bulunamadı — sabırla beklemede kalın.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {funnelResult.opportunities.map((opp) => {
                  const cls = getVerdictClasses(opp.side);
                  return (
                    <button
                      key={opp.id}
                      type="button"
                      onClick={() => onSelectSymbol(opp.symbol)}
                      className={`text-left rounded-xl border p-3 hover:border-sky-500 transition-colors cursor-pointer space-y-1.5 ${
                        opp.symbol === symbol ? 'border-sky-500 bg-sky-500/5' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <CoinLogo symbol={opp.symbol} size={20} />
                          <span className="font-bold text-sm text-slate-900 dark:text-white">{opp.symbol}</span>
                        </div>
                        <span className={`font-mono text-xs font-black ${cls.text}`}>
                          {opp.side} · {opp.leverage}x
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {opp.mode} · {opp.state} · Skor {opp.emaScore} · R:R {opp.netRR}x · {formatCountdown(opp.validUntilMs, nowMs)}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* COMPACT DESK QUICK-ASK */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                <MessageSquare className="w-4 h-4 text-sky-500" />
                <span>Ajan Asistanı ({symbol})</span>
              </div>
              {chatMessages.length > 0 && (
                <button type="button" onClick={() => setChatMessages([])} className="text-xs text-slate-400 cursor-pointer">
                  Temizle
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {QUICK_DESK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={chatLoading}
                  onClick={() => askDeskQuestion(q)}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>

            {chatMessages.length > 0 && (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {chatMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-lg p-3 text-xs leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-sky-600/10 border border-sky-500/25 ml-6'
                        : 'bg-slate-50 dark:bg-[#0b101b] border border-slate-200 dark:border-slate-800 mr-2'
                    }`}
                  >
                    {m.text}
                  </div>
                ))}
              </div>
            )}
            {chatError && <div className="text-xs text-rose-500">{chatError}</div>}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                askDeskQuestion(chatInput);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={`${symbol} hakkında ajanla konuş...`}
                className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] text-xs focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={chatLoading || !chatInput.trim()}
                className="min-h-[44px] px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>Sor</span>
              </button>
            </form>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 2: POZİSYONLARIM (POSITION GUARDIAN + BORSA EMİRLERİ)        */}
      {/* ===================================================================== */}
      {subTab === 'POZİSYONLAR' && (
        <div className="space-y-3 sm:space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Pozisyon Koruyucu &amp; Borsa Emir Takibi ({safetyConfig.mode})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Bracket (TP1/TP2/TP3 + Mark Stop), kademeli giriş, izleyen stop ve likidasyon güvenliği aktif.
              </p>
            </div>
            {activeTradeCall && (
              <button
                type="button"
                onClick={() => openGirdimModal(activeTradeCall)}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
              >
                + Yeni Pozisyon / Girdim ({symbol})
              </button>
            )}
          </div>

          {openPositions.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-8 text-center text-xs text-slate-500">
              Takip edilen açık pozisyon yok. Ajan kararında <strong>Girdim</strong> diyerek pozisyon koruyucuyu başlatabilirsiniz.
            </div>
          ) : (
            <div className="space-y-3">
              {openPositions.map((ord) => {
                const guard = guardianEvaluations.get(ord.id);
                const isPending = ord.status === 'PENDING_CONFIRM';
                return (
                  <article
                    key={ord.id}
                    className={`rounded-xl border bg-white dark:bg-[#0f1626] p-4 space-y-3 ${
                      guard?.urgency === 'ACİL'
                        ? 'border-rose-500/55'
                        : guard?.urgency === 'DİKKAT'
                        ? 'border-amber-500/45'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <CoinLogo symbol={ord.symbol} size={22} />
                        <span className="font-bold text-sm text-slate-900 dark:text-white">{ord.symbol}</span>
                        <span className={`font-mono text-xs font-black ${ord.side === 'LONG' ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {ord.side} · {ord.leverage}x · {ord.tradeMode}
                        </span>
                        <span className="text-xs font-mono text-slate-500">({ord.mode} · {ord.entryType})</span>
                      </div>
                      {guard && (
                        <div className={`font-mono text-sm font-black tabular-nums ${guard.pnlR >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {guard.pnlR >= 0 ? '+' : ''}{guard.pnlR}R ({guard.pnlPct >= 0 ? '+' : ''}{guard.pnlPct}% · ${guard.pnlUsd})
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                      <div className="rounded-lg bg-slate-50 dark:bg-[#0b101b] p-2 border border-slate-200 dark:border-slate-800">
                        Giriş: <strong>${formatPrice(ord.entryPrice)}</strong>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-[#0b101b] p-2 border border-slate-200 dark:border-slate-800">
                        Stop: <strong className="text-rose-500">${formatPrice(ord.stopLoss)}</strong>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-[#0b101b] p-2 border border-slate-200 dark:border-slate-800">
                        TP1/TP2: <strong className="text-emerald-500">${formatPrice(ord.tp1)} / ${formatPrice(ord.tp2)}</strong>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-[#0b101b] p-2 border border-slate-200 dark:border-slate-800">
                        Likidasyon Mes.: <strong>%{guard?.liqDistancePct ?? '—'} ({guard?.liqToStopRatio ?? '—'}x)</strong>
                      </div>
                    </div>

                    {isPending ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                          Yarı-Oto Emri Hazır: Onayınız bekleniyor.
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handlePositionAction(ord, 'CONFIRM_PENDING')}
                            className="min-h-[40px] px-3.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                          >
                            Tek Dokunuşla Onayla
                          </button>
                          <button
                            type="button"
                            onClick={() => updateOrders(orders.map((o) => (o.id === ord.id ? { ...o, status: 'CANCELLED' } : o)))}
                            className="min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            İptal Et
                          </button>
                        </div>
                      </div>
                    ) : guard && (
                      <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className={`font-bold ${guard.action === 'CIK' ? 'text-rose-500' : guard.action === 'TUT' ? 'text-emerald-500' : 'text-amber-500'}`}>
                            Ajan Tavsiyesi: {guard.action} ({guard.urgency}) · Plan Geçerli mi? {guard.planStillValid ? 'EVET' : 'HAYIR'}
                          </span>
                          <span className="text-slate-600 dark:text-slate-300">{guard.explanation}</span>
                        </div>

                        {guard.martingaleWarning && (
                          <div className="text-xs font-semibold text-rose-500">
                            {guard.martingaleWarning}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-2">
                          {guard.newStop && (
                            <button
                              type="button"
                              onClick={() => handlePositionAction(ord, 'MOVE_STOP', guard.newStop)}
                              className="min-h-[40px] px-3 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-xs font-bold cursor-pointer"
                            >
                              Stop&apos;u ${formatPrice(guard.newStop)} Taşıdım
                            </button>
                          )}
                          {guard.closePct && guard.closePct < 100 && (
                            <button
                              type="button"
                              onClick={() => handlePositionAction(ord, 'PARTIAL_CLOSE', guard.newStop, guard.explanation)}
                              className="min-h-[40px] px-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-bold cursor-pointer"
                            >
                              %{guard.closePct} Kâr Al &amp; Stop BE
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handlePositionAction(ord, 'CLOSE_ALL', null, guard.explanation)}
                            className="min-h-[40px] px-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-bold cursor-pointer"
                          >
                            Pozisyonu Kapattım
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 3: PERFORMANS & ÖĞRENME GÜNLÜĞÜ                               */}
      {/* ===================================================================== */}
      {subTab === 'PERFORMANS' && (
        <div className="space-y-3 sm:space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono tabular-nums">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3">
              <div className="text-[11px] text-slate-500">Toplam İşlem</div>
              <div className="text-base font-bold mt-0.5">{perfStats.count}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3">
              <div className="text-[11px] text-slate-500">İsabet Oranı</div>
              <div className="text-base font-bold mt-0.5">%{perfStats.winRatePct}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3">
              <div className="text-[11px] text-slate-500">Toplam R</div>
              <div className={`text-base font-bold mt-0.5 ${perfStats.totalR >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                {perfStats.totalR >= 0 ? '+' : ''}{perfStats.totalR}R
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3">
              <div className="text-[11px] text-slate-500">Ortalama R</div>
              <div className="text-base font-bold mt-0.5">{perfStats.avgR}R</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3">
              <div className="text-[11px] text-slate-500">Maks. Düşüş</div>
              <div className="text-base font-bold text-rose-500 mt-0.5">{perfStats.maxDdR}R</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3">
              <div className="text-[11px] text-slate-500">Ort. FlipRate (24s)</div>
              <div className="text-base font-bold text-sky-500 mt-0.5">{perfStats.avgFlipRate}</div>
            </div>
          </div>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2">
            <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
              Kalibrasyon &amp; Günlük Kaydı (Paper / Danışman Ayrımı)
            </div>
            <p className="text-xs text-slate-500">
              {calibrationModel && calibrationModel.sampleCount >= 24
                ? `Kalibrasyon aktif (${calibrationModel.sampleCount} örnek) · Brier: ${calibrationModel.brierScore?.toFixed(3) ?? '—'}`
                : 'Yetersiz kalibrasyon örneği (<24) — kararlar "olasılık" yerine dürüstçe deterministik Skor olarak gösterilmektedir.'}
            </p>
            {journal.length === 0 ? (
              <p className="text-xs text-slate-500 pt-2">Henüz kapatılmış ajan veya paper işlemi kaydedilmedi.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs font-mono tabular-nums pt-2">
                {journal.slice(0, 20).map((j) => (
                  <div key={j.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>{j.symbol}</strong> · {j.side} ({j.mode} / {j.source}) · {j.reason}
                    </div>
                    <div className={j.pnlR >= 0 ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                      {j.pnlR >= 0 ? '+' : ''}{j.pnlR}R (${j.pnlUsd}) · {formatShortDateTime(Math.floor(j.closedAt / 1000))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 4: DETAYLI AI RAPORU (ZAMANSAL 15m-1W SENTEZİ)               */}
      {/* ===================================================================== */}
      {subTab === 'AI_RAPORU' && (
        <div className="space-y-3 sm:space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500">
              <strong>{symbol}</strong> için 15m–1W çoklu zaman dilimi yapay zeka raporu.
            </div>
            <button
              type="button"
              onClick={handleRunAnalysis}
              disabled={Boolean(loadingSymbol)}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
            >
              {loadingSymbol ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              <span>{loadingSymbol ? 'Analiz Ediliyor...' : activeReport ? 'Raporu Güncelle' : 'Derin AI Raporu Üret'}</span>
            </button>
          </div>

          {loadingSymbol && (
            <div className="rounded-xl border border-sky-500/40 bg-sky-500/5 p-4 text-xs font-mono text-sky-600 dark:text-sky-400">
              {loadingStage}
            </div>
          )}

          {savedList.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {savedList.map((rep) => (
                <div
                  key={rep.symbol}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs shrink-0 ${
                    rep.symbol === symbol
                      ? 'border-sky-500 bg-sky-500/10'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626]'
                  }`}
                >
                  <button type="button" onClick={() => onSelectSymbol(rep.symbol)} className="flex items-center gap-1.5 cursor-pointer">
                    <CoinLogo symbol={rep.symbol} size={16} />
                    <span className="font-bold">{rep.symbol.replace('USDT', '')}</span>
                    <span className={`font-mono text-[11px] font-bold ${getVerdictClasses(rep.overallVerdict).text}`}>
                      {rep.overallVerdict}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteReport(rep.symbol)}
                    aria-label={`${rep.symbol} raporunu sil`}
                    className="p-0.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {activeReport ? (
            <div className="space-y-3">
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
                  <span className={`font-black text-sm ${getVerdictClasses(activeReport.overallVerdict).text}`}>
                    {activeReport.overallVerdict}
                  </span>
                  <span>·</span>
                  <span>Güven %{activeReport.confidenceScore}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {formatShortDateTime(Math.floor(activeReport.generatedAt / 1000))} ({activeReport.timeframe})
                  </span>
                </div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">{activeReport.headline}</h2>
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{activeReport.executiveSummary}</p>
              </section>

              <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[activeReport.temporalAnalysis.shortTerm, activeReport.temporalAnalysis.mediumTerm, activeReport.temporalAnalysis.longTerm].map((item, idx) => {
                  const meta = getBiasMeta(item.bias);
                  const BiasIcon = meta.Icon;
                  return (
                    <article key={idx} className={`rounded-xl border border-slate-200 dark:border-slate-800 border-t-2 ${meta.borderTop} bg-white dark:bg-[#0f1626] p-4 space-y-1.5`}>
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-slate-500">{item.horizon}</span>
                        <span className={`inline-flex items-center gap-1 font-bold ${meta.color}`}>
                          <BiasIcon className="w-3.5 h-3.5" />
                          {item.bias}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{item.title}</h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{item.summary}</p>
                    </article>
                  );
                })}
              </section>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowNumericDetails((v) => !v)}
                  className="min-h-[46px] flex w-full items-center justify-between px-4 py-2.5 text-xs font-bold cursor-pointer"
                >
                  <span>MTF Matrisi &amp; Detaylı Teknik Döküm</span>
                  {showNumericDetails ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {showNumericDetails && (
                  <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 font-mono tabular-nums">
                      {activeReport.snapshotIndicators.mtfSummary.map((cell) => (
                        <div key={cell.tf} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-2">
                          <div className="text-[11px] text-slate-500 uppercase">{cell.tf}</div>
                          <div className={`font-bold ${getDirColor(cell.direction)}`}>{cell.direction}</div>
                          <div className="text-[10px] text-slate-400">Skor {cell.score}</div>
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 pt-2">
                      <div>
                        <div className="font-bold text-sky-500 flex items-center gap-1"><Activity className="w-3.5 h-3.5" /> İndikatörler</div>
                        <p className="text-slate-600 dark:text-slate-300 mt-1">{activeReport.indicatorSynthesis}</p>
                      </div>
                      <div>
                        <div className="font-bold text-amber-500 flex items-center gap-1"><Layers className="w-3.5 h-3.5" /> Yapı &amp; Formasyon</div>
                        <p className="text-slate-600 dark:text-slate-300 mt-1">{activeReport.fibonacciAndStructure}</p>
                      </div>
                      <div>
                        <div className="font-bold text-emerald-500 flex items-center gap-1"><ArrowUpRight className="w-3.5 h-3.5" /> Makro &amp; Akış</div>
                        <p className="text-slate-600 dark:text-slate-300 mt-1">{activeReport.macroAndWhaleImpact}</p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-8 text-center text-xs text-slate-500">
              {symbol} için henüz kayıtlı derin AI raporu yok.
            </div>
          )}
        </div>
      )}

      {/* "GİRDİM" 4-FIELD ENTRY MODAL */}
      {entryFormOpen && activeTradeCall && (
        <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4">
          <form
            onSubmit={handleConfirmEntry}
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Girdim — {symbol} Pozisyon Takibini Başlat ({safetyConfig.mode})
              </h3>
              <button type="button" onClick={() => setEntryFormOpen(false)} className="text-xs text-slate-400 cursor-pointer">
                Kapat
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">1. Yön</label>
                <div className="grid grid-cols-2 gap-1">
                  {(['LONG', 'SHORT'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setEntrySide(s)}
                      className={`min-h-[40px] rounded-lg font-bold cursor-pointer ${
                        entrySide === s
                          ? s === 'LONG'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-600 text-white'
                          : 'border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-slate-500 mb-1">2. Giriş Fiyatı ($)</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={entryPriceInput}
                  onChange={(e) => setEntryPriceInput(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-slate-500 mb-1">3. Marjin ($) / Kaldıraç (≤{activeTradeCall.maxSafeLeverage}x)</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={10}
                    required
                    value={entryMarginInput}
                    onChange={(e) => setEntryMarginInput(e.target.value)}
                    className="w-1/2 min-h-[40px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] font-mono tabular-nums"
                  />
                  <input
                    type="number"
                    min={1}
                    max={10}
                    required
                    value={entryLeverageInput}
                    onChange={(e) => setEntryLeverageInput(e.target.value)}
                    className="w-1/2 min-h-[40px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-500 mb-1">4. Stop Fiyatı ($)</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={entryStopInput}
                  onChange={(e) => setEntryStopInput(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1 text-xs">
              <div className="text-slate-500">Emir Tipi (Bracket TP1/TP2/TP3 + İzleyen Stop Otomatik Eklenir)</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['MARKET', 'LIMIT', 'LADDER'] as AgentEntryType[]).map((et) => (
                  <button
                    key={et}
                    type="button"
                    onClick={() => setEntryOrderType(et)}
                    className={`min-h-[38px] rounded-lg font-mono font-semibold cursor-pointer ${
                      entryOrderType === et
                        ? 'bg-sky-600 text-white'
                        : 'border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {et === 'LADDER' ? 'KADEMELİ' : et}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              className="w-full min-h-[44px] rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer"
            >
              Takibi ve Bracket Korumasını Başlat
            </button>
          </form>
        </div>
      )}

      {/* Persistent Legal Micro-Disclaimer (§11.8) */}
      <footer className="text-center text-[11px] text-slate-500 dark:text-slate-400 pt-1">
        Yatırım tavsiyesi değildir; kaldıraçlı işlem sermayenin tamamını kaybettirebilir.
      </footer>
    </div>
  );
};
