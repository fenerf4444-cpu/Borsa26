import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Minus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  AppSettings,
  DerivativesData,
  MacroData,
  OnChainWhaleData,
  SignalAssessment,
  SignalNotificationRuleConfig,
  TrackedSignalRecord,
  TrendDirection,
} from '../types/nexus';
import { computeScoreboardMetrics } from '../engine/outcomeResolver';
import { formatPrice, formatShortDateTime } from '../utils/format';
import { NotificationModal } from './NotificationModal';

interface SignalPanelProps {
  assessment: SignalAssessment;
  derivatives: DerivativesData | null;
  onChain: OnChainWhaleData | null;
  macro?: MacroData | null;
  ledger: TrackedSignalRecord[];
  showTradePlanLines: boolean;
  onToggleTradePlanLines: () => void;
  notificationsEnabled?: boolean;
  vibrationEnabled?: boolean;
  soundAlertsEnabled?: boolean;
  strongSignalAlertsOnly?: boolean;
  alertRules?: SignalNotificationRuleConfig;
  smartEntryEnabled?: boolean;
  onToggleSmartEntry?: () => void;
  onUpdateNotificationPrefs?: (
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
  ) => void;
}

function getDirTextColor(dir: TrendDirection): string {
  if (dir === 'AL') return 'text-emerald-500';
  if (dir === 'SAT') return 'text-rose-500';
  return 'text-slate-400';
}

export const SignalPanel: React.FC<SignalPanelProps> = React.memo(({
  assessment,
  derivatives,
  onChain,
  macro,
  ledger,
  showTradePlanLines,
  onToggleTradePlanLines,
  notificationsEnabled = false,
  vibrationEnabled = true,
  soundAlertsEnabled = true,
  strongSignalAlertsOnly = true,
  alertRules,
  smartEntryEnabled = true,
  onToggleSmartEntry,
  onUpdateNotificationPrefs,
}) => {
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [grafikOkuOpen, setGrafikOkuOpen] = useState(false);
  const [commanderOpen, setCommanderOpen] = useState(false);
  const [notifModalOpen, setNotifModalOpen] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiCommander, setAiCommander] = useState<{
    validatedAction?: string;
    downgraded?: boolean;
    invariantCoreHash?: string;
    bullCase?: string[];
    bearCase?: string[];
    weakestAssumption?: string;
    whatWouldChangeMyMind?: string;
    downgradeRecommended?: boolean;
    downgradeReason?: string | null;
  } | null>(null);
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const { tradePlan, votes, voteSummary, gates, simpleVerdict, nxOmega, commanderV3, chartReadout } = assessment;
  const liveScoreboard = useMemo(() => computeScoreboardMetrics(ledger), [ledger]);
  const symbolLedger = useMemo(
    () => ledger.filter((r) => r.symbol === assessment.symbol).slice(0, 8),
    [ledger, assessment.symbol]
  );

  useEffect(() => {
    setAiSummary(null);
    setAiCommander(null);
    setAiError(null);
  }, [assessment.symbol, assessment.timeframe]);

  const stVote = votes.find((v) => v.name.startsWith('Supertrend'));
  const utVote = votes.find((v) => v.name.startsWith('UT Bot'));

  const supertrendSig = assessment.supertrendSignal || {
    direction: stVote?.vote ?? 'NÖTR',
    strength: stVote?.strengthPct ?? 50,
    text: stVote?.vote && stVote.vote !== 'NÖTR' ? `${stVote.vote} %${stVote.strengthPct ?? 70}` : 'NÖTR',
  };

  const utBotSig = assessment.utBotSignal || {
    direction: utVote?.vote ?? 'NÖTR',
    strength: utVote?.strengthPct ?? 50,
    text: utVote?.vote && utVote.vote !== 'NÖTR' ? `${utVote.vote} %${utVote.strengthPct ?? 70}` : 'NÖTR',
  };

  // Smart-Entry Dynamic Retail-Liquidity Trap Guard (uses liveDerivatives.bidAskImbalance + Regime + RVOL)
  const rawAction = simpleVerdict.action;
  const liveImb = derivatives?.bidAskImbalance ?? 0;
  const absImb = Math.abs(liveImb);
  const liveRvol = assessment.keyMetrics.rvol;
  const isChopTrap = assessment.regime === 'CHOP' && absImb >= 0.28;
  const isRetailLureTrap =
    assessment.regime !== 'EXPANSION' &&
    ((rawAction === 'AL' && liveImb >= 0.45 && liveRvol < 1.35) ||
      (rawAction === 'SAT' && liveImb <= -0.45 && liveRvol < 1.35));
  const isCounterAbsorptionTrap =
    (rawAction === 'AL' && liveImb <= -0.35) || (rawAction === 'SAT' && liveImb >= 0.35);
  const trapPatternReason = isChopTrap
    ? `Chop / Yatay Rejimde Retail Likidite Tuzağı (L2 Dengesizlik ${(liveImb * 100).toFixed(0)}%)`
    : isRetailLureTrap
    ? `Düşük Hacimli Tek Taraflı Emir Defteri Yemi (L2 ${(liveImb * 100).toFixed(0)}%, RVOL ${liveRvol.toFixed(2)}x)`
    : isCounterAbsorptionTrap
    ? `Ters Emir Defteri Emilim Baskısı (L2 ${(liveImb * 100).toFixed(0)}%)`
    : null;
  const smartEntrySuppressed =
    smartEntryEnabled && Boolean(trapPatternReason) && (rawAction === 'AL' || rawAction === 'SAT');

  const effectiveAction = smartEntrySuppressed ? 'BEKLE' : rawAction;
  const effectiveBadgeText = smartEntrySuppressed ? 'BASTIRILDI · TUZAK' : simpleVerdict.badgeText;
  const effectiveTradePlan = smartEntrySuppressed
    ? { ...tradePlan, direction: 'BEKLE' as const }
    : tradePlan;

  const actionTone =
    effectiveAction === 'AL'
      ? {
          border: 'border-emerald-500/40',
          bg: 'bg-emerald-500/5',
          badge: 'bg-emerald-500 text-white',
          bar: 'bg-emerald-500',
        }
      : effectiveAction === 'SAT'
      ? {
          border: 'border-rose-500/40',
          bg: 'bg-rose-500/5',
          badge: 'bg-rose-500 text-white',
          bar: 'bg-rose-500',
        }
      : {
          border: smartEntrySuppressed ? 'border-amber-500/45' : 'border-slate-300 dark:border-slate-700',
          bg: smartEntrySuppressed ? 'bg-amber-500/[0.04]' : 'bg-white dark:bg-[#0f1626]',
          badge: smartEntrySuppressed ? 'bg-amber-600 text-white' : 'bg-slate-600 text-white',
          bar: 'bg-amber-500',
        };

  const handleGenerateAiSummary = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch('/api/gemini/trade-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          symbol: assessment.symbol,
          timeframe: assessment.timeframe,
          price: assessment.price,
          finalClass: assessment.finalClass,
          confidence: assessment.confidence,
          regime: assessment.regime,
          supertrend: supertrendSig.text,
          utBot: utBotSig.text,
          reasons: assessment.reasons,
          tradePlan: {
            direction: tradePlan.direction,
            entry: tradePlan.entry,
            stopLoss: tradePlan.stopLoss,
            tp1: tradePlan.tp1,
            tp2: tradePlan.tp2,
            riskReward: tradePlan.riskReward,
          },
          layerG: assessment.layerG,
          keyMetrics: {
            rsi: assessment.keyMetrics.rsi,
            adx: assessment.keyMetrics.adx,
            choppiness: assessment.keyMetrics.choppiness,
            rvol: assessment.keyMetrics.rvol,
            obvSlope: assessment.keyMetrics.obvSlope,
            tdiVbQuality: assessment.keyMetrics.tdiVbQuality,
            rsiDivergence5P: assessment.keyMetrics.rsiDivergence5P,
          },
          macro: {
            marketTone: assessment.macroImpact?.marketTone || macro?.intelligence?.marketTone || 'NÖTR',
            macroScore: assessment.macroImpact?.macroScore ?? macro?.intelligence?.macroScore,
            regimeTitle: assessment.macroImpact?.regimeTitle || macro?.intelligence?.regimeTitle,
            note: assessment.macroImpact?.note,
            btcDominance: macro?.btcDominance,
            usdtDominance: macro?.usdtDominance,
            fearGreedValue: macro?.fearGreedValue,
            altcoinEffectNote: macro?.intelligence?.altcoinEffectNote,
            corrSummary: macro?.intelligence?.correlations?.summaryText,
          },
          commanderV3: commanderV3 ?? null,
          chartReadout: chartReadout ?? null,
          scoreboard: liveScoreboard,
        }),
      });
      const rawText = await res.text();
      let data: {
        ok?: boolean;
        summary?: string;
        commander?: {
          validatedAction?: string;
          downgraded?: boolean;
          invariantCoreHash?: string;
          bullCase?: string[];
          bearCase?: string[];
          weakestAssumption?: string;
          whatWouldChangeMyMind?: string;
          downgradeRecommended?: boolean;
          downgradeReason?: string | null;
        };
        error?: string;
      } | null = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
      if (!res.ok || !data?.ok || !data?.summary) {
        const fallbackMsg =
          res.status >= 500
            ? `AI servisi geçici olarak yanıt veremedi (HTTP ${res.status}). Lütfen tekrar deneyin.`
            : 'AI özeti oluşturulurken hata oluştu.';
        throw new Error(data?.error || fallbackMsg);
      }
      setAiSummary(String(data.summary));
      setAiCommander(data.commander ?? null);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI servisine bağlanılamadı.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* HERO: Az ve Öz Karar Kartı */}
      <div className={`rounded-xl border ${actionTone.border} ${actionTone.bg} p-3.5 sm:p-4 space-y-2.5`}>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
              {assessment.symbol} ({assessment.timeframe})
            </span>
            {effectiveAction !== 'BEKLE' ? (
              <span className={`px-2.5 py-0.5 rounded-md font-mono text-xs sm:text-sm font-extrabold tabular-nums shrink-0 ${actionTone.badge}`}>
                {effectiveBadgeText}
              </span>
            ) : smartEntrySuppressed ? (
              <span className={`px-2 py-0.5 rounded-md font-mono text-[11px] font-extrabold tabular-nums shrink-0 ${actionTone.badge}`}>
                {effectiveBadgeText}
              </span>
            ) : (
              <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                NÖTR / İZLEME
              </span>
            )}
            {onToggleSmartEntry && (
              <button
                type="button"
                data-testid="smart-entry-toggle"
                aria-pressed={smartEntryEnabled}
                onClick={onToggleSmartEntry}
                title="Smart-Entry: Emir defteri (bidAskImbalance) retail likidite tuzağı ve yatay chop sahte sinyallerini otomatik bastırır"
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-mono font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  smartEntryEnabled
                    ? smartEntrySuppressed
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                      : 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-[#0b101b] text-slate-500 dark:text-slate-400'
                }`}
              >
                {smartEntryEnabled ? (
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Smart-Entry {smartEntryEnabled ? 'AÇIK' : 'KAPALI'}</span>
                <span className="text-[10px] opacity-80 tabular-nums">
                  {liveImb >= 0 ? '+' : ''}
                  {Math.round(liveImb * 100)}%
                </span>
              </button>
            )}
          </div>

          {(() => {
            const confidencePct = Math.max(0, Math.min(100, Math.round(assessment.confidence)));
            const isHighConfidence = confidencePct >= 80;
            const isBullBias =
              effectiveAction === 'AL' ||
              (effectiveAction === 'BEKLE' && assessment.unifiedScore >= 55);
            const isBearBias =
              effectiveAction === 'SAT' ||
              (effectiveAction === 'BEKLE' && assessment.unifiedScore <= 45);

            // Macro-Regime Filter threshold (dynamic reference point for Trend-Strength-Gradient)
            const macroStatus = assessment.macroImpact?.status ?? 'NÖTR';
            const macroBase = macroStatus === 'VETO' ? 82 : macroStatus === 'GÜÇLENDİRİCİ' ? 66 : 72;
            const regimeAdj = assessment.regime === 'CHOP' ? 6 : assessment.regime === 'RANGE' ? 4 : assessment.regime === 'TREND' ? -2 : 0;
            const macroFilterPct = Math.max(58, Math.min(90, macroBase + regimeAdj));
            const depthDelta = confidencePct - macroFilterPct;

            const boxTone = isHighConfidence && !smartEntrySuppressed
              ? isBullBias
                ? 'border-emerald-500/60 bg-emerald-500/10 animate-nexus-glow-bull'
                : isBearBias
                ? 'border-rose-500/60 bg-rose-500/10 animate-nexus-glow-bear'
                : 'border-amber-500/50 bg-amber-500/10'
              : 'border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b]';

            const pctTextColor =
              smartEntrySuppressed
                ? 'text-amber-500'
                : isHighConfidence
                ? isBullBias
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : isBearBias
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-500'
                : 'text-slate-900 dark:text-white';

            const gradientSpectrum = isBullBias
              ? 'linear-gradient(90deg, #475569 0%, #f59e0b 45%, #10b981 78%, #34d399 100%)'
              : isBearBias
              ? 'linear-gradient(90deg, #475569 0%, #f59e0b 45%, #f43f5e 78%, #fb7185 100%)'
              : 'linear-gradient(90deg, #475569 0%, #94a3b8 55%, #f59e0b 100%)';

            const isActiveSignal = effectiveAction !== 'BEKLE';
            const biasHint = smartEntrySuppressed
              ? `Tuzak koruması aktif · Makro eşik %${macroFilterPct}`
              : `${isActiveSignal ? `${effectiveAction} teyitli` : isBullBias ? 'Yukarı eğilim' : isBearBias ? 'Aşağı eğilim' : 'Yatay'} · Makro Eşik %${macroFilterPct} (${depthDelta >= 0 ? `+${depthDelta}` : depthDelta})`;

            return (
              <div
                data-testid="trend-strength-gradient"
                className={`w-full sm:w-64 rounded-lg border px-2.5 py-1.5 space-y-1 shrink-0 transition-all duration-300 ${boxTone}`}
                title="Trend-Strength-Gradient: Sinyal güven skorunun Makro-Rejim filtresi eşiğine göre derinliğini gösterir"
              >
                <div className="flex items-center justify-between gap-1.5 text-[11px]">
                  <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 font-semibold truncate">
                    <span>{isActiveSignal ? 'Sinyal Güveni' : 'Yön Güveni'}</span>
                    {isHighConfidence && !smartEntrySuppressed && (
                      <span className={`text-[9.5px] font-mono font-extrabold tracking-tight ${pctTextColor}`}>
                        80+
                      </span>
                    )}
                  </span>
                  <span className={`font-mono font-extrabold tabular-nums shrink-0 ${pctTextColor}`}>
                    %{confidencePct}
                    <span className="ml-1 text-[10px] font-semibold text-slate-400">
                      ({depthDelta >= 0 ? `+${depthDelta}` : depthDelta})
                    </span>
                  </span>
                </div>
                <div
                  className="relative h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800/90 overflow-hidden"
                  role="progressbar"
                  aria-valuenow={confidencePct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Trend güç gradyanı ve makro rejim eşiği"
                >
                  <div
                    className="relative h-full rounded-full transition-all duration-500 overflow-hidden"
                    style={{
                      width: `${Math.max(6, confidencePct)}%`,
                      backgroundImage: gradientSpectrum,
                    }}
                  >
                    {isHighConfidence && !smartEntrySuppressed && (
                      <div className="absolute inset-0 w-1/2 bg-gradient-to-r from-transparent via-white/55 to-transparent animate-nexus-shimmer" />
                    )}
                  </div>
                  {/* Macro-Regime Filter threshold pin */}
                  <span
                    className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-slate-900 dark:bg-white shadow-sm z-10"
                    style={{ left: `${macroFilterPct}%` }}
                    title={`Makro-Rejim Filtre Eşiği: %${macroFilterPct} (${macroStatus} · ${assessment.regime})`}
                  />
                  {/* 80+ strong signal reference */}
                  <span
                    className="pointer-events-none absolute top-0 bottom-0 left-[80%] w-px bg-slate-400/60 dark:bg-slate-500/70"
                    title="%80 yüksek güven eşiği"
                  />
                </div>
                <div className="flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span className="truncate">{biasHint}</span>
                  <span className={depthDelta >= 0 ? 'text-emerald-500 font-bold shrink-0' : 'text-amber-500 font-semibold shrink-0'}>
                    {depthDelta >= 0 ? 'Eşik Üstü' : 'Eşik Altı'}
                  </span>
                </div>
              </div>
            );
          })()}
        </div>

        {trapPatternReason && (
          <div
            className={`rounded-lg border px-3 py-1.5 text-[11px] font-mono flex flex-wrap items-center justify-between gap-2 ${
              smartEntryEnabled
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] text-slate-500 dark:text-slate-400'
            }`}
          >
            <span>
              <strong>{smartEntryEnabled ? 'Smart-Entry Bastırdı:' : 'Smart-Entry Kapalı (Uyarı):'}</strong> {trapPatternReason}
            </span>
          </div>
        )}

        {/* 4-Katman Özeti: Makro Rüzgar + Alt Panel Bağlamı + Rejim + Balina (G) */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] px-2.5 sm:px-3 py-2 flex items-center justify-between gap-1.5 min-w-0">
            <span className="text-[11px] font-semibold text-slate-500 truncate">Makro Rüzgar</span>
            <span
              className={`font-mono font-extrabold text-[11px] sm:text-xs shrink-0 truncate ${
                assessment.macroImpact?.status === 'GÜÇLENDİRİCİ'
                  ? 'text-emerald-500'
                  : assessment.macroImpact?.status === 'VETO'
                  ? 'text-rose-500'
                  : 'text-slate-500 dark:text-slate-300'
              }`}
              title={assessment.macroImpact?.note || 'Makro rejim dengede'}
            >
              {assessment.macroImpact
                ? `${assessment.macroImpact.marketTone} ×${(assessment.macroImpact.multiplier ?? 1).toFixed(2)}`
                : 'NÖTR'}
            </span>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] px-2.5 sm:px-3 py-2 flex items-center justify-between gap-1.5 min-w-0">
            <span className="text-[11px] font-semibold text-slate-500 truncate">Alt Panel</span>
            <span
              className={`font-mono font-extrabold text-[11px] sm:text-xs shrink-0 tabular-nums truncate ${
                assessment.subPanelConfluence?.direction === 'AL'
                  ? 'text-emerald-500'
                  : assessment.subPanelConfluence?.direction === 'SAT'
                  ? 'text-rose-500'
                  : 'text-amber-500'
              }`}
              title={assessment.subPanelConfluence?.summary || 'Alt panel bağlamı'}
            >
              {assessment.subPanelConfluence
                ? `${assessment.subPanelConfluence.direction} ${assessment.subPanelConfluence.alignedCount}/${assessment.subPanelConfluence.totalCount}`
                : 'NÖTR'}
            </span>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] px-2.5 sm:px-3 py-2 flex items-center justify-between gap-1.5 min-w-0">
            <span className="text-[11px] font-semibold text-slate-500 truncate">Rejim</span>
            <span className="font-mono font-bold text-[11px] sm:text-xs text-sky-500 truncate">
              {assessment.regime}
            </span>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] px-2.5 sm:px-3 py-2 flex items-center justify-between gap-1.5 min-w-0">
            <span className="text-[11px] font-semibold text-slate-500 truncate">Balina (G)</span>
            <span
              className={`font-mono font-bold text-[11px] sm:text-xs truncate ${
                assessment.layerG?.status === 'GÜÇLENDİRİCİ'
                  ? 'text-emerald-500'
                  : assessment.layerG?.status === 'VETO'
                  ? 'text-rose-500'
                  : 'text-slate-400'
              }`}
            >
              {assessment.layerG?.status || 'NÖTR'}
              {assessment.layerG && assessment.layerG.multiplier !== 1
                ? ` ×${assessment.layerG.multiplier.toFixed(2)}`
                : ''}
            </span>
          </div>
        </div>

        {/* Sade İşlem Planı Satırı */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#0b101b] px-3.5 py-2 text-xs">
          {effectiveTradePlan.direction === 'BEKLE' ? (
            <span className="font-mono font-semibold text-slate-500">
              {smartEntrySuppressed ? 'İşlem Planı: BASTIRILDI (Smart-Entry)' : 'İşlem Planı: BEKLE'}
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
              <strong className={effectiveTradePlan.direction === 'LONG' ? 'text-emerald-500' : 'text-rose-500'}>
                {effectiveTradePlan.direction}
              </strong>
              <span>
                <span className="text-slate-500">Giriş:</span> <strong>${formatPrice(effectiveTradePlan.entry)}</strong>
              </span>
              <span>
                <span className="text-rose-500">SL:</span>{' '}
                <strong className="text-rose-500">${formatPrice(effectiveTradePlan.stopLoss)}</strong>
              </span>
              <span>
                <span className="text-emerald-500">TP1:</span>{' '}
                <strong className="text-emerald-500">${formatPrice(effectiveTradePlan.tp1)}</strong>
              </span>
              <span>
                <span className="text-slate-500">R:R:</span>{' '}
                <strong className="text-sky-500">{effectiveTradePlan.riskReward}x</strong>
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 sm:gap-4 ml-auto">
            {commanderV3 && (
              <button
                type="button"
                onClick={() => setCommanderOpen((v) => !v)}
                className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                {commanderOpen ? 'V3 Brifingi Gizle' : 'Komutan V3'}
              </button>
            )}
            {nxOmega && (
              <button
                type="button"
                onClick={() => setGrafikOkuOpen((v) => !v)}
                className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                {grafikOkuOpen ? 'Grafik Okumayı Gizle' : 'Grafik Oku'}
              </button>
            )}
            <button
              type="button"
              onClick={handleGenerateAiSummary}
              disabled={aiLoading}
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-500 hover:text-amber-400 disabled:opacity-60 cursor-pointer"
            >
              <Sparkles className={`w-3.5 h-3.5 ${aiLoading ? 'animate-pulse' : ''}`} />
              <span>{aiLoading ? 'Yorumlanıyor...' : aiSummary ? 'AI Yenile' : 'AI Özet'}</span>
            </button>
            <button
              type="button"
              onClick={onToggleTradePlanLines}
              className="text-xs font-medium text-slate-500 hover:text-sky-500 cursor-pointer"
            >
              {showTradePlanLines ? 'SL/TP Gizle' : 'Grafikte SL/TP'}
            </button>
            <button
              type="button"
              onClick={() => setNotifModalOpen(true)}
              className={`inline-flex items-center gap-1 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                notificationsEnabled || vibrationEnabled
                  ? 'text-sky-600 dark:text-sky-400 hover:text-sky-500'
                  : 'text-slate-500 hover:text-sky-500'
              }`}
              title="Güçlü sinyal ve fiyat alarmı bildirim / titreşim ayarları"
            >
              {notificationsEnabled ? (
                <BellRing className="w-3.5 h-3.5" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              <span>Bildirimler</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTechnicalDetails((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-500 hover:text-sky-400 cursor-pointer"
            >
              {showTechnicalDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>{showTechnicalDetails ? 'Gizle' : 'Detaylar'}</span>
            </button>
          </div>
        </div>

        <NotificationModal
          open={notifModalOpen}
          onClose={() => setNotifModalOpen(false)}
          notificationsEnabled={notificationsEnabled}
          vibrationEnabled={vibrationEnabled}
          soundAlertsEnabled={soundAlertsEnabled}
          strongSignalAlertsOnly={strongSignalAlertsOnly}
          alertRules={alertRules}
          onUpdatePrefs={(patch) => onUpdateNotificationPrefs?.(patch)}
          symbol={assessment.symbol}
          timeframe={assessment.timeframe}
        />

        {/* NX-OMEGA + Commander V3 Compact Telemetry Strip */}
        {(nxOmega || commanderV3) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 border-t border-slate-200/80 dark:border-slate-800/80 pt-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {commanderV3 && (
                <>
                  <span
                    className={`font-sans font-bold ${
                      commanderV3.statusLabel === 'İŞLEM ADAYI'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : commanderV3.statusLabel === 'RİSK VETOSU'
                        ? 'text-rose-500'
                        : 'text-indigo-600 dark:text-indigo-400'
                    }`}
                  >
                    V3: {commanderV3.statusLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Kapı {commanderV3.gates.filter((g) => g.passed).length}/{commanderV3.gates.length}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-500 dark:text-slate-400">{commanderV3.calibrationLabel}</span>
                </>
              )}
              {nxOmega && (
                <>
                  {commanderV3 && <span aria-hidden="true">·</span>}
                  <span>{nxOmega.candleDna.label}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Tuzak:{' '}
                    <strong
                      className={
                        nxOmega.trapShield.trapRiskScore >= 60
                          ? 'text-rose-500'
                          : nxOmega.trapShield.trapRiskScore >= 35
                          ? 'text-amber-500'
                          : 'text-emerald-500'
                      }
                    >
                      {nxOmega.trapShield.trapRiskScore}/100
                    </strong>
                  </span>
                </>
              )}
              {assessment.nqSuite?.ichimokuFusion && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      assessment.nqSuite.ichimokuFusion.positionState === 'LONG'
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : assessment.nqSuite.ichimokuFusion.positionState === 'SHORT'
                        ? 'text-rose-500 font-semibold'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                    title={assessment.nqSuite.ichimokuFusion.momentumLabel}
                  >
                    Kumo: {assessment.nqSuite.ichimokuFusion.positionState === 'LONG' ? 'AL' : assessment.nqSuite.ichimokuFusion.positionState === 'SHORT' ? 'SAT' : assessment.nqSuite.ichimokuFusion.cloudPos}
                  </span>
                </>
              )}
              {macro?.intelligence?.liquidityPulse && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      macro.intelligence.liquidityPulse.score >= 15
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : macro.intelligence.liquidityPulse.score <= -15
                        ? 'text-rose-500'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                    title={macro.intelligence.liquidityPulse.detail}
                  >
                    Likidite: {macro.intelligence.liquidityPulse.label}
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              {commanderV3 && (
                <span className="text-[10px] text-slate-400" title={`INVARIANT_CORE: ${commanderV3.invariantCoreHash}`}>
                  CORE:{commanderV3.invariantCoreHash}
                </span>
              )}
              {nxOmega?.trapShield.chaseVeto && (
                <span className="font-bold text-amber-600 dark:text-amber-400">KOVALAMA YOK</span>
              )}
            </div>
          </div>
        )}

        {/* Deterministic Commander V3 Red-Team & Calibration Briefing Drawer */}
        {commanderV3 && commanderOpen && (
          <div className="rounded-lg border border-indigo-500/30 bg-white/95 dark:bg-[#0b101b] p-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-indigo-600 dark:text-indigo-400">
                  NEXUS V3 BAŞ KOMUTAN BRİFİNGİ
                </span>
                <span className="font-mono text-[10.5px] text-slate-500">
                  Rejim: {commanderV3.regimeCode} · Aile: {commanderV3.setupFamily} · Net R:R {commanderV3.netRR}x
                </span>
              </div>
              <span className="font-mono text-[10.5px] text-slate-500">
                {liveScoreboard.statusText}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="rounded-md border border-emerald-500/25 bg-emerald-500/[0.04] p-2.5 space-y-1">
                <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                  BOĞA SENARYOSU (BULL CASE)
                </div>
                {(aiCommander?.bullCase?.length ? aiCommander.bullCase : commanderV3.bullCase).map((line, i) => (
                  <div key={i} className="text-[11px] text-slate-700 dark:text-slate-200 leading-snug">
                    • {line}
                  </div>
                ))}
              </div>
              <div className="rounded-md border border-rose-500/25 bg-rose-500/[0.04] p-2.5 space-y-1">
                <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                  AYI / KARŞIT SENARYO (BEAR CASE)
                </div>
                {(aiCommander?.bearCase?.length ? aiCommander.bearCase : commanderV3.bearCase).map((line, i) => (
                  <div key={i} className="text-[11px] text-slate-700 dark:text-slate-200 leading-snug">
                    • {line}
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
              <div className="rounded border border-slate-200 dark:border-slate-800 px-2.5 py-1.5">
                <span className="font-bold text-amber-600 dark:text-amber-400">En Zayıf Varsayım: </span>
                <span className="text-slate-700 dark:text-slate-300">
                  {aiCommander?.weakestAssumption || commanderV3.weakestAssumption}
                </span>
              </div>
              <div className="rounded border border-slate-200 dark:border-slate-800 px-2.5 py-1.5">
                <span className="font-bold text-sky-600 dark:text-sky-400">Fikrimi Ne Değiştirir: </span>
                <span className="text-slate-700 dark:text-slate-300">
                  {aiCommander?.whatWouldChangeMyMind || commanderV3.whatWouldChangeMyMind}
                </span>
              </div>
            </div>

            <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
              {commanderV3.disclaimer}
            </div>
          </div>
        )}

        {/* Deterministic Grafik Oku Drawer */}
        {nxOmega && grafikOkuOpen && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0b101b] p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-800 dark:text-slate-100">
              <span>Grafik Okuma Özeti (Kapalı Mum · Zero-Repaint)</span>
              <span className="font-mono text-[11px] text-slate-500">
                CUSUM: {nxOmega.cusumEvent === 'NONE' ? 'Dengeli' : nxOmega.cusumEvent}
              </span>
            </div>
            <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{nxOmega.chartReadNarrative}</p>
            {assessment.structureForecast && (
              <div className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0f1626] p-2 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-slate-700 dark:text-slate-200">
                    Yapı Kırılımı Tahmini: {assessment.structureForecast.headline}
                  </span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      assessment.structureForecast.predictedDirection === 'YUKARI'
                        ? 'text-emerald-500'
                        : assessment.structureForecast.predictedDirection === 'AŞAĞI'
                        ? 'text-rose-500'
                        : 'text-amber-500'
                    }`}
                  >
                    {assessment.structureForecast.predictedDirection} · %{assessment.structureForecast.strengthPct}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                  {assessment.structureForecast.explanation}
                </p>
              </div>
            )}
            {assessment.formations && assessment.formations.length > 0 && (
              <div className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0f1626] p-2 space-y-1.5">
                <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                  Çoklu Mum &amp; Yapı Formasyonları
                </div>
                {assessment.formations.slice(0, 2).map((fm) => (
                  <div key={fm.id} className="text-[11px] space-y-0.5 border-t border-slate-200/70 dark:border-slate-800/70 pt-1 first:border-t-0 first:pt-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                        {fm.name} · <span className="font-mono text-[10px] text-slate-500">{fm.stage}</span>
                      </span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          fm.predictedDirection === 'YUKARI'
                            ? 'text-emerald-500'
                            : fm.predictedDirection === 'AŞAĞI'
                            ? 'text-rose-500'
                            : 'text-amber-500'
                        }`}
                      >
                        {fm.predictedDirection} %{fm.confidence}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 leading-snug">{fm.commentary}</p>
                  </div>
                ))}
              </div>
            )}
            {nxOmega.trapShield.flags.length > 0 && (
              <div className="text-[11px] text-amber-600 dark:text-amber-400 space-y-0.5">
                {nxOmega.trapShield.flags.map((flag) => (
                  <div key={flag}>! {flag}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Gemini AI Natural-Language Trade Plan & Macro/Technical Interplay Summary */}
        {(aiLoading || aiSummary || aiError) && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0b101b] p-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-500">
                <Sparkles className="w-3.5 h-3.5" />
                <span>AI İşlem Planı &amp; Makro/Teknik Etkileşim Özeti</span>
              </div>
              {aiSummary && !aiLoading && (
                <button
                  type="button"
                  onClick={handleGenerateAiSummary}
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400 hover:text-sky-500 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Güncelle</span>
                </button>
              )}
            </div>
            {aiLoading ? (
              <div className="text-[11px] font-mono text-slate-500 animate-pulse">
                Makro koşullar ve teknik göstergeler sentezleniyor...
              </div>
            ) : aiError ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-rose-500">
                <span>{aiError}</span>
                <button
                  type="button"
                  onClick={handleGenerateAiSummary}
                  className="font-mono font-semibold text-sky-500 hover:underline cursor-pointer"
                >
                  Tekrar Dene
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {aiCommander?.downgraded && aiCommander.downgradeReason && (
                  <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                    <strong>Asimetrik Güvenlik Düşürmesi (BEKLE Önerisi):</strong> {aiCommander.downgradeReason}
                  </div>
                )}
                <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{aiSummary}</p>
                {aiCommander && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 text-[11px]">
                    <div className="rounded border border-slate-200 dark:border-slate-800 px-2 py-1.5">
                      <span className="font-bold text-amber-500">En Zayıf Varsayım: </span>
                      <span className="text-slate-600 dark:text-slate-300">{aiCommander.weakestAssumption}</span>
                    </div>
                    <div className="rounded border border-slate-200 dark:border-slate-800 px-2 py-1.5">
                      <span className="font-bold text-sky-500">Fikri Değiştiren Şart: </span>
                      <span className="text-slate-600 dark:text-slate-300">{aiCommander.whatWouldChangeMyMind}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Yön Pusulası & Teyit/Çelişki Kanıt Analizi */}
      {assessment.directionalEvidence && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 sm:p-4 space-y-3">
          {(() => {
            const de = assessment.directionalEvidence;
            const isUp = de.actionBias === 'AL';
            const isDown = de.actionBias === 'SAT';
            const dirColor = isUp
              ? 'text-emerald-500'
              : isDown
              ? 'text-rose-500'
              : 'text-amber-500';
            const dirBg = isUp
              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-emerald-400'
              : isDown
              ? 'bg-rose-500/15 border-rose-500/35 text-rose-600 dark:text-rose-400'
              : 'bg-amber-500/15 border-amber-500/35 text-amber-600 dark:text-amber-400';

            const edgePct = Math.max(0, Math.min(100, Math.round(((de.netDirectionalEdge + 100) / 200) * 100)));
            const isBullSideRef =
              de.actionBias === 'AL' || (de.actionBias === 'BEKLE' && de.netDirectionalEdge >= 0);
            const upSideScore = isBullSideRef ? de.confirmingScore : de.conflictingScore;
            const downSideScore = isBullSideRef ? de.conflictingScore : de.confirmingScore;

            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <Compass className={`w-4 h-4 shrink-0 ${dirColor}`} />
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                      Yön Pusulası &amp; Kanıt Analizi
                    </span>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-mono text-[11px] font-extrabold ${dirBg}`}>
                      {isUp ? (
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      ) : isDown ? (
                        <ArrowDownRight className="w-3.5 h-3.5" />
                      ) : (
                        <Minus className="w-3.5 h-3.5" />
                      )}
                      {de.dominantDirection}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
                    <span className="text-slate-500">
                      Net Yön:{' '}
                      <strong className={dirColor}>
                        {de.netDirectionalEdge >= 0 ? '+' : ''}
                        {de.netDirectionalEdge}
                      </strong>
                    </span>
                    <span className="text-slate-500">
                      Kalite: <strong className="text-slate-800 dark:text-slate-200">%{de.evidenceQualityScore}</strong>
                    </span>
                  </div>
                </div>

                {/* Net Directional Edge Tug-of-War Bar + Actionable Guidance */}
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0b101b] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono tabular-nums text-slate-500">
                    <span className="text-rose-500 font-semibold shrink-0">AŞAĞI ({downSideScore})</span>
                    <span className="font-bold text-slate-700 dark:text-slate-200 text-center truncate">{de.guidanceHeadline}</span>
                    <span className="text-emerald-500 font-semibold shrink-0">YUKARI ({upSideScore})</span>
                  </div>
                  <div className="relative h-2 w-full rounded-full bg-gradient-to-r from-rose-500/35 via-slate-300 dark:via-slate-700 to-emerald-500/35 overflow-hidden">
                    <div
                      className="absolute top-0 bottom-0 w-2 -ml-1 rounded-full bg-slate-900 dark:bg-white shadow"
                      style={{ left: `${edgePct}%` }}
                    />
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-200 leading-snug pt-0.5">
                    {de.guidanceAction}
                  </p>
                </div>

                {/* Confirming vs Conflicting Evidence Two-Column Cards */}
                {(() => {
                  const confirmIsShort = de.actionBias === 'SAT';
                  const confirmWrapClass = confirmIsShort
                    ? 'border-rose-500/25 bg-rose-500/[0.03]'
                    : 'border-emerald-500/25 bg-emerald-500/[0.03]';
                  const confirmHeadText = confirmIsShort
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400';
                  const confirmSubText = confirmIsShort ? 'text-rose-500' : 'text-emerald-500';

                  const conflictIsLong = de.actionBias === 'SAT';
                  const conflictWrapClass = conflictIsLong
                    ? 'border-emerald-500/25 bg-emerald-500/[0.03]'
                    : 'border-rose-500/25 bg-rose-500/[0.03]';
                  const conflictHeadText = conflictIsLong
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400';
                  const conflictSubText = conflictIsLong ? 'text-emerald-500' : 'text-rose-500';

                  const getEvidenceCardClasses = (dir: string) => {
                    if (dir === 'AL') {
                      return {
                        card: 'border-emerald-500/30 bg-emerald-500/[0.04] dark:bg-emerald-500/[0.06]',
                        accent: 'text-emerald-500',
                        title: 'text-emerald-700 dark:text-emerald-300',
                        cue: 'text-emerald-700 dark:text-emerald-300/90',
                      };
                    }
                    if (dir === 'SAT') {
                      return {
                        card: 'border-rose-500/30 bg-rose-500/[0.04] dark:bg-rose-500/[0.06]',
                        accent: 'text-rose-500',
                        title: 'text-rose-700 dark:text-rose-300',
                        cue: 'text-rose-700 dark:text-rose-300/90',
                      };
                    }
                    return {
                      card: 'border-slate-300/60 dark:border-slate-700/60 bg-white/80 dark:bg-[#0b101b]/90',
                      accent: 'text-slate-500',
                      title: 'text-slate-800 dark:text-slate-100',
                      cue: 'text-slate-600 dark:text-slate-300',
                    };
                  };

                  return (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                      {/* Confirming */}
                      <div className={`rounded-lg border p-2.5 space-y-2 ${confirmWrapClass}`}>
                        <div className="flex items-center justify-between text-[11px] font-bold">
                          <span className={`inline-flex items-center gap-1.5 ${confirmHeadText}`}>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            TEYİT EDEN KANITLAR ({de.confirmingItems.length})
                          </span>
                          <span className={`font-mono ${confirmSubText}`}>Güç {de.confirmingScore}/100</span>
                        </div>

                        {de.confirmingItems.length === 0 ? (
                          <div className="text-[11px] text-slate-500 py-2">
                            Güçlü yönlü teyit kanıtı henüz oluşmadı.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {de.confirmingItems.map((it) => {
                              const st = getEvidenceCardClasses(it.direction);
                              return (
                                <div
                                  key={it.id}
                                  className={`rounded-md border px-2.5 py-1.5 space-y-0.5 ${st.card}`}
                                >
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className={`font-bold truncate ${st.title}`}>
                                      <span className={`${st.accent} font-mono mr-1`}>[{it.dimension}]</span>
                                      {it.title}
                                    </span>
                                    <span className={`font-mono font-bold shrink-0 ${st.accent}`}>
                                      {it.direction === 'AL' ? 'LONG' : it.direction === 'SAT' ? 'SHORT' : it.direction} %{it.reliabilityPct}
                                    </span>
                                  </div>
                                  <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                                    {it.detail}
                                  </div>
                                  <div className={`text-[11px] ${st.cue}`}>
                                    → {it.actionCue}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Conflicting */}
                      <div className={`rounded-lg border p-2.5 space-y-2 ${conflictWrapClass}`}>
                        <div className="flex items-center justify-between text-[11px] font-bold">
                          <span className={`inline-flex items-center gap-1.5 ${conflictHeadText}`}>
                            <AlertTriangle className="w-3.5 h-3.5" />
                            ÇELİŞEN KANITLAR ({de.conflictingItems.length})
                          </span>
                          <span className={`font-mono ${conflictSubText}`}>Risk {de.conflictingScore}/100</span>
                        </div>

                        {de.conflictingItems.length === 0 ? (
                          <div className="text-[11px] text-slate-500 py-2">
                            Aktif çelişen ana katman bulunmuyor — yön uyumu yüksek.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {de.conflictingItems.map((it) => {
                              const st = getEvidenceCardClasses(it.direction);
                              return (
                                <div
                                  key={it.id}
                                  className={`rounded-md border px-2.5 py-1.5 space-y-0.5 ${st.card}`}
                                >
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className={`font-bold truncate ${st.title}`}>
                                      <span className={`${st.accent} font-mono mr-1`}>[{it.dimension}]</span>
                                      {it.title}
                                    </span>
                                    <span className={`font-mono font-bold shrink-0 ${st.accent}`}>
                                      {it.direction === 'AL' ? 'LONG' : it.direction === 'SAT' ? 'SHORT' : it.direction} %{it.reliabilityPct}
                                    </span>
                                  </div>
                                  <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                                    {it.detail}
                                  </div>
                                  <div className={`text-[11px] ${st.cue}`}>
                                    ! {it.actionCue}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Conflict Resolution Trigger */}
                <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-sky-600 dark:text-sky-400 shrink-0">
                    NET YÖN TETİKLEYİCİSİ:
                  </span>
                  <span className="font-mono text-slate-700 dark:text-slate-200 flex-1">
                    {de.conflictResolutionTrigger}
                  </span>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {showTechnicalDetails && (
        <div className="space-y-3">
          {/* Kapılar + Seviyeler */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold tracking-wide text-slate-500 dark:text-slate-400">GÜVENLİK KAPILARI</span>
                <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                  Skor {assessment.unifiedScore}/100 · {assessment.htfAlignmentLabel}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                {(commanderV3 ? commanderV3.gates : gates).map((g) => {
                  const key = 'id' in g ? g.id : g.name;
                  const titleText = 'label' in g ? g.label : g.name;
                  return (
                    <div
                      key={key}
                      title={g.detail}
                      className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-800 px-2 py-1"
                    >
                      {g.passed ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      )}
                      <span className="truncate text-slate-700 dark:text-slate-300">{titleText}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold tracking-wide text-slate-500 dark:text-slate-400">HEDEFLER & AKIŞ</span>
                <span className="font-mono text-slate-400">
                  {tradePlan.direction === 'BEKLE' ? 'BEKLE' : `${tradePlan.positionSizeUsdt}$ (${tradePlan.riskAmountUsdt}$ risk)`}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div>
                  <div className="text-[10px] text-slate-500">TP2 / TP3</div>
                  <div className="font-semibold text-emerald-500">
                    ${formatPrice(tradePlan.tp2)} / ${formatPrice(tradePlan.tp3)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Imbalance</div>
                  <div className="font-semibold">
                    {derivatives?.imbalanceScore !== undefined
                      ? `${derivatives.imbalanceScore >= 0 ? '+' : ''}${derivatives.imbalanceScore}`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">On-Chain (MVRV / SOPR)</div>
                  <div className="font-semibold">
                    {onChain?.mvrvZScore !== undefined
                      ? `MVRV ${onChain.mvrvZScore.toFixed(2)}`
                      : onChain?.sopr !== undefined
                      ? `SOPR ${onChain.sopr.toFixed(3)}`
                      : onChain?.mempoolFastFee !== undefined
                      ? `${onChain.mempoolFastFee} sat/vB`
                      : '—'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4-Katman Oylaması + Son Teyitli Sinyaller */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">
                  4-KATMAN OYLAMASI ({votes.length})
                </h3>
                <span className="font-mono text-xs font-semibold">
                  <span className="text-emerald-500">{voteSummary.buy} AL</span>
                  <span className="text-slate-400"> / </span>
                  <span className="text-rose-500">{voteSummary.sell} SAT</span>
                  <span className="text-slate-400"> / </span>
                  <span className="text-slate-500">{voteSummary.neutral} NÖTR</span>
                </span>
              </div>
              <div className="max-h-64 overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-[#0b101b] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Bileşen</th>
                      <th className="text-right px-3 py-2 font-semibold">Sinyal</th>
                      <th className="text-right px-3 py-2 font-semibold">Ağırlık</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {votes.map((v) => {
                      const signalText =
                        v.vote === 'NÖTR'
                          ? 'NÖTR'
                          : v.strengthPct !== undefined
                          ? `${v.vote} %${v.strengthPct}`
                          : v.vote;
                      return (
                        <tr key={v.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200">{v.name}</td>
                          <td className={`px-3 py-2 text-right font-mono font-bold ${getDirTextColor(v.vote)}`}>
                            {signalText}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-400">
                            {v.weight.toFixed(1)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">
                  SON YÜKSEK GÜVENLİ SİNYALLER ({assessment.symbol})
                </h3>
                <span className="text-[11px] font-mono text-slate-400">≥ %85</span>
              </div>
              <div className="max-h-64 overflow-auto">
                {symbolLedger.length === 0 && assessment.markers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    ≥ %85 güven eşiğinde teyitli sinyal bekleniyor.
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-[#0b101b] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="text-left px-3 py-2 font-semibold">Tarih</th>
                        <th className="text-left px-3 py-2 font-semibold">Sinyal</th>
                        <th className="text-right px-3 py-2 font-semibold">Fiyat</th>
                        <th className="text-right px-3 py-2 font-semibold">Durum</th>
                        <th className="text-right px-3 py-2 font-semibold">Doğruluk</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {symbolLedger.map((r) => {
                        const verdict = r.audit?.verdict;
                        const verdictTone =
                          verdict === 'DOĞRU'
                            ? 'text-emerald-500'
                            : verdict === 'KISMİ DOĞRU'
                            ? 'text-amber-500'
                            : verdict === 'HATALI'
                            ? 'text-rose-500'
                            : 'text-slate-400';
                        return (
                          <tr key={r.id} title={r.audit?.lessonNote || ''}>
                            <td className="px-3 py-2 font-mono text-slate-500">{formatShortDateTime(r.time)}</td>
                            <td
                              className={`px-3 py-2 font-mono font-bold ${
                                r.direction === 'AL' ? 'text-emerald-500' : 'text-rose-500'
                              }`}
                            >
                              {r.direction} %{r.confidence}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">${formatPrice(r.entryPrice)}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold">
                              {r.status} ({r.resultR >= 0 ? '+' : ''}
                              {r.resultR}R)
                            </td>
                            <td className={`px-3 py-2 text-right font-mono font-bold ${verdictTone}`}>
                              {verdict || (r.status === 'AÇIK' ? 'BEKLİYOR' : r.resultR > 0 ? 'DOĞRU' : 'HATALI')}
                              {r.audit ? ` (${r.audit.mfeR >= 0 ? '+' : ''}${r.audit.mfeR}R)` : ''}
                            </td>
                          </tr>
                        );
                      })}
                      {symbolLedger.length === 0 &&
                        assessment.markers
                          .slice(-8)
                          .reverse()
                          .map((m, idx) => (
                            <tr key={`${m.time}-${idx}`}>
                              <td className="px-3 py-2 font-mono text-slate-500">{formatShortDateTime(m.time)}</td>
                              <td
                                className={`px-3 py-2 font-mono font-bold ${
                                  m.direction === 'AL' ? 'text-emerald-500' : 'text-rose-500'
                                }`}
                              >
                                {m.label}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                ${formatPrice(m.plan.entry)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-slate-400">
                                {m.isCandidate ? 'Aday' : 'Teyitli'}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-slate-400">—</td>
                            </tr>
                          ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
