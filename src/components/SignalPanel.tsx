import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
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
  DerivativesData,
  MacroData,
  OnChainWhaleData,
  SignalAssessment,
  TrackedSignalRecord,
  TrendDirection,
} from '../types/nexus';
import { formatPrice, formatShortDateTime } from '../utils/format';

interface SignalPanelProps {
  assessment: SignalAssessment;
  derivatives: DerivativesData | null;
  onChain: OnChainWhaleData | null;
  macro?: MacroData | null;
  ledger: TrackedSignalRecord[];
  showTradePlanLines: boolean;
  onToggleTradePlanLines: () => void;
}

function getDirTextColor(dir: TrendDirection): string {
  if (dir === 'AL') return 'text-emerald-500';
  if (dir === 'SAT') return 'text-rose-500';
  return 'text-slate-400';
}

export const SignalPanel: React.FC<SignalPanelProps> = ({
  assessment,
  derivatives,
  onChain,
  macro,
  ledger,
  showTradePlanLines,
  onToggleTradePlanLines,
}) => {
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [grafikOkuOpen, setGrafikOkuOpen] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const { tradePlan, votes, voteSummary, gates, simpleVerdict, nxOmega } = assessment;
  const symbolLedger = ledger.filter((r) => r.symbol === assessment.symbol).slice(0, 8);

  useEffect(() => {
    setAiSummary(null);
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

  const actionTone =
    simpleVerdict.action === 'AL'
      ? {
          border: 'border-emerald-500/40',
          bg: 'bg-emerald-500/5',
          badge: 'bg-emerald-500 text-white',
          bar: 'bg-emerald-500',
        }
      : simpleVerdict.action === 'SAT'
      ? {
          border: 'border-rose-500/40',
          bg: 'bg-rose-500/5',
          badge: 'bg-rose-500 text-white',
          bar: 'bg-rose-500',
        }
      : {
          border: 'border-slate-300 dark:border-slate-700',
          bg: 'bg-white dark:bg-[#0f1626]',
          badge: 'bg-slate-600 text-white',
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
        }),
      });
      const rawText = await res.text();
      let data: { ok?: boolean; summary?: string; error?: string } | null = null;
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
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
              {assessment.symbol} ({assessment.timeframe})
            </span>
            <span className={`px-2.5 py-0.5 rounded-md font-mono text-xs sm:text-sm font-extrabold shrink-0 ${actionTone.badge}`}>
              {simpleVerdict.badgeText}
            </span>
          </div>

          <div className="w-28 sm:w-44 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] px-2.5 py-1.5 space-y-1 shrink-0">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500">Güven</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">%{assessment.confidence}</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${actionTone.bar}`}
                style={{ width: `${Math.max(5, Math.min(100, assessment.confidence))}%` }}
              />
            </div>
          </div>
        </div>

        {/* 4-Katman Özeti: Supertrend + UT Bot + Rejim + Balina (G) */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] px-2.5 sm:px-3 py-2 flex items-center justify-between gap-1.5 min-w-0">
            <span className="text-[11px] font-semibold text-slate-500 truncate">Supertrend</span>
            <span className={`font-mono font-extrabold text-[11px] sm:text-xs shrink-0 ${getDirTextColor(supertrendSig.direction)}`}>
              {supertrendSig.text}
            </span>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] px-2.5 sm:px-3 py-2 flex items-center justify-between gap-1.5 min-w-0">
            <span className="text-[11px] font-semibold text-slate-500 truncate">UT Bot</span>
            <span className={`font-mono font-extrabold text-[11px] sm:text-xs shrink-0 ${getDirTextColor(utBotSig.direction)}`}>
              {utBotSig.text}
            </span>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] px-2.5 sm:px-3 py-2 flex items-center justify-between gap-1.5 min-w-0">
            <span className="text-[11px] font-semibold text-slate-500 truncate">Rejim</span>
            <span className="font-mono font-bold text-[11px] sm:text-xs text-sky-500 truncate">
              {assessment.regime}
              {assessment.macroImpact?.multiplier !== undefined && assessment.macroImpact.multiplier !== 1
                ? ` ×${assessment.macroImpact.multiplier.toFixed(2)}`
                : ''}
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
          {tradePlan.direction === 'BEKLE' ? (
            <span className="font-mono font-semibold text-slate-500">İşlem Planı: BEKLE</span>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
              <strong className={tradePlan.direction === 'LONG' ? 'text-emerald-500' : 'text-rose-500'}>
                {tradePlan.direction}
              </strong>
              <span>
                <span className="text-slate-500">Giriş:</span> <strong>${formatPrice(tradePlan.entry)}</strong>
              </span>
              <span>
                <span className="text-rose-500">SL:</span>{' '}
                <strong className="text-rose-500">${formatPrice(tradePlan.stopLoss)}</strong>
              </span>
              <span>
                <span className="text-emerald-500">TP1:</span>{' '}
                <strong className="text-emerald-500">${formatPrice(tradePlan.tp1)}</strong>
              </span>
              <span>
                <span className="text-slate-500">R:R:</span>{' '}
                <strong className="text-sky-500">{tradePlan.riskReward}x</strong>
              </span>
            </div>
          )}

          <div className="flex items-center gap-3 sm:gap-4 ml-auto">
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
              onClick={() => setShowTechnicalDetails((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-500 hover:text-sky-400 cursor-pointer"
            >
              {showTechnicalDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>{showTechnicalDetails ? 'Gizle' : 'Detaylar'}</span>
            </button>
          </div>
        </div>

        {/* NX-OMEGA Compact Telemetry Strip */}
        {nxOmega && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 border-t border-slate-200/80 dark:border-slate-800/80 pt-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="font-sans font-bold text-slate-800 dark:text-slate-100">
                NX-OMEGA: {nxOmega.stateLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span>{nxOmega.candleDna.label}</span>
              <span aria-hidden="true">·</span>
              <span>
                Tuzak Riski:{' '}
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
              <span aria-hidden="true">·</span>
              <span>Kapsam: %{nxOmega.decisionCoveragePct}</span>
            </div>
            {nxOmega.trapShield.chaseVeto && (
              <span className="font-bold text-amber-600 dark:text-amber-400">KOVALAMA YOK</span>
            )}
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
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{aiSummary}</p>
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
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                  {/* Confirming */}
                  <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.03] p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        TEYİT EDEN KANITLAR ({de.confirmingItems.length})
                      </span>
                      <span className="font-mono text-emerald-500">Güç {de.confirmingScore}/100</span>
                    </div>

                    {de.confirmingItems.length === 0 ? (
                      <div className="text-[11px] text-slate-500 py-2">
                        Güçlü yönlü teyit kanıtı henüz oluşmadı.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {de.confirmingItems.map((it) => (
                          <div
                            key={it.id}
                            className="rounded-md border border-emerald-500/20 bg-white/80 dark:bg-[#0b101b]/90 px-2.5 py-1.5 space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                                <span className="text-emerald-500 font-mono mr-1">[{it.dimension}]</span>
                                {it.title}
                              </span>
                              <span className="font-mono font-bold text-emerald-500 shrink-0">
                                {it.direction} %{it.reliabilityPct}
                              </span>
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                              {it.detail}
                            </div>
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-300/90">
                              → {it.actionCue}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Conflicting */}
                  <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.03] p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        ÇELİŞEN KANITLAR ({de.conflictingItems.length})
                      </span>
                      <span className="font-mono text-rose-500">Risk {de.conflictingScore}/100</span>
                    </div>

                    {de.conflictingItems.length === 0 ? (
                      <div className="text-[11px] text-emerald-600 dark:text-emerald-400 py-2">
                        Aktif çelişen ana katman bulunmuyor — yön uyumu yüksek.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {de.conflictingItems.map((it) => (
                          <div
                            key={it.id}
                            className="rounded-md border border-rose-500/20 bg-white/80 dark:bg-[#0b101b]/90 px-2.5 py-1.5 space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                                <span className="text-rose-500 font-mono mr-1">[{it.dimension}]</span>
                                {it.title}
                              </span>
                              <span className="font-mono font-bold text-rose-500 shrink-0">
                                {it.direction} %{it.reliabilityPct}
                              </span>
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                              {it.detail}
                            </div>
                            <div className="text-[11px] text-rose-700 dark:text-rose-300/90">
                              ! {it.actionCue}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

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
                {gates.map((g) => (
                  <div
                    key={g.name}
                    title={g.detail}
                    className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-800 px-2 py-1"
                  >
                    {g.passed ? (
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    )}
                    <span className="truncate text-slate-700 dark:text-slate-300">{g.name}</span>
                  </div>
                ))}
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
                  <div className="text-[10px] text-slate-500">Balina Endeksi</div>
                  <div className="font-semibold">
                    {onChain?.whaleIndex !== undefined ? `${onChain.whaleIndex}/100` : '—'}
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
};
