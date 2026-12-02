import React, { useMemo } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Minus,
  Shapes,
  X,
} from 'lucide-react';
import { Candle, MultiCandleFormation, Timeframe } from '../types/nexus';
import { computeAutoChartGeometry } from '../engine/chartGeometry';
import { formatPrice } from '../utils/format';

interface PatternOverlayProps {
  candles: Candle[];
  timeframe: Timeframe;
  formations?: MultiCandleFormation[];
  selectedFormationIdx: number;
  onSelectFormationIdx: (idx: number) => void;
  inspectedFormation: MultiCandleFormation | null;
  onInspectFormation: (formation: MultiCandleFormation | null) => void;
  overlayEnabled: boolean;
  onToggleOverlay: () => void;
  onFocusOnChart: () => void;
  expanded: boolean;
  onToggleExpanded: () => void;
}

export const PatternOverlay: React.FC<PatternOverlayProps> = ({
  candles,
  timeframe,
  formations: externalFormations,
  selectedFormationIdx,
  onSelectFormationIdx,
  inspectedFormation,
  onInspectFormation,
  overlayEnabled,
  onToggleOverlay,
  onFocusOnChart,
  expanded,
  onToggleExpanded,
}) => {
  const formations = useMemo(() => {
    if (externalFormations && externalFormations.length > 0) {
      return externalFormations.slice(0, 6);
    }
    if (candles.length < 35) return [];
    const geo = computeAutoChartGeometry(candles, timeframe, null);
    return (geo?.formations ?? []).slice(0, 6);
  }, [externalFormations, candles, timeframe]);

  if (formations.length === 0 && !inspectedFormation) {
    return null;
  }

  const safeIdx = formations.length > 0 ? Math.min(selectedFormationIdx, formations.length - 1) : 0;
  const activeFm = inspectedFormation || formations[safeIdx];
  if (!activeFm) return null;

  const spanBars = Math.max(1, activeFm.endIdx - activeFm.startIdx + 1);
  const dirTone =
    activeFm.predictedDirection === 'YUKARI'
      ? 'text-emerald-600 dark:text-emerald-400'
      : activeFm.predictedDirection === 'AŞAĞI'
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-amber-600 dark:text-amber-400';

  const DirIcon =
    activeFm.predictedDirection === 'YUKARI'
      ? ArrowUpRight
      : activeFm.predictedDirection === 'AŞAĞI'
      ? ArrowDownRight
      : Minus;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
      {/* Compact Interactive Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
          className="flex flex-1 items-center justify-between gap-2 min-w-0 text-left hover:opacity-90 cursor-pointer"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Shapes className="w-3.5 h-3.5 text-violet-500 shrink-0" />
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 shrink-0">
              Formasyonlar ({formations.length})
            </span>
            <span className={`text-[11px] font-semibold truncate ${dirTone}`}>
              {activeFm.name}
            </span>
            <span className="hidden sm:inline text-[10.5px] font-mono text-slate-400 tabular-nums shrink-0">
              {spanBars} mum
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className={`inline-flex items-center gap-0.5 font-mono text-[11px] font-extrabold tabular-nums ${dirTone}`}>
              <DirIcon className="w-3.5 h-3.5" />
              <span>
                {activeFm.predictedDirection} · %{activeFm.confidence}
              </span>
            </span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={onToggleOverlay}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10.5px] font-mono font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            overlayEnabled
              ? 'border-violet-500/45 bg-violet-500/12 text-violet-600 dark:text-violet-400'
              : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:border-slate-400'
          }`}
          title="Grafikteki silik formasyon çizimlerini aç/kapat"
        >
          {overlayEnabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
          <span>Çizim</span>
        </button>
      </div>

      {/* Expandable OR Click-Inspected Pattern Interpretation */}
      {(expanded || inspectedFormation) && (
        <div className="px-3 pb-3 pt-2 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2.5">
          {formations.length > 1 && (
            <div className="flex flex-wrap items-center gap-1">
              {formations.map((fm, idx) => {
                const isSelected = inspectedFormation
                  ? inspectedFormation.id === fm.id
                  : idx === safeIdx;
                const isLongFm = fm.predictedDirection === 'YUKARI';
                const isShortFm = fm.predictedDirection === 'AŞAĞI';
                const chipColor = isLongFm
                  ? isSelected
                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/50'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:border-emerald-500/70'
                  : isShortFm
                  ? isSelected
                    ? 'border-rose-500 bg-rose-500/20 text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/50'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:border-rose-500/70'
                  : isSelected
                  ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-400';
                return (
                  <button
                    key={fm.id}
                    type="button"
                    onClick={() => {
                      onSelectFormationIdx(idx);
                      onInspectFormation(fm);
                      onFocusOnChart();
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10.5px] font-mono font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${chipColor}`}
                  >
                    {isLongFm ? (
                      <ArrowUpRight className="w-3 h-3 shrink-0 text-emerald-500" />
                    ) : isShortFm ? (
                      <ArrowDownRight className="w-3 h-3 shrink-0 text-rose-500" />
                    ) : null}
                    <span>{fm.name}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className={`font-bold ${dirTone}`}>{activeFm.name}</span>
              <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {activeFm.category} · {activeFm.stage} · {spanBars} mum penceresi
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={`inline-flex items-center gap-0.5 font-mono text-[11px] font-extrabold tabular-nums ${dirTone}`}>
                <DirIcon className="w-3.5 h-3.5" />
                <span>
                  Yön: {activeFm.predictedDirection} · Güven %{activeFm.confidence}
                </span>
              </span>
              {inspectedFormation && (
                <button
                  type="button"
                  onClick={() => onInspectFormation(null)}
                  className="p-0.5 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  title="Formasyon incelemesini kapat"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <p className="text-[12px] text-slate-600 dark:text-slate-300 leading-relaxed">
            {activeFm.commentary}
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/80 dark:border-slate-800/80 text-[10.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {activeFm.triggerPrice !== null && (
                <span>
                  Tetik Eşiği: <strong className="text-sky-500">${formatPrice(activeFm.triggerPrice)}</strong>
                </span>
              )}
              {activeFm.targetPrice !== null && (
                <span>
                  Ölçülü Hedef: <strong className={dirTone}>${formatPrice(activeFm.targetPrice)}</strong>
                </span>
              )}
              {activeFm.invalidationPrice !== null && (
                <span>
                  Bozulma (İptal): <strong className="text-amber-500">${formatPrice(activeFm.invalidationPrice)}</strong>
                </span>
              )}
            </div>
            {activeFm.visualShape && (
              <button
                type="button"
                onClick={onFocusOnChart}
                className="text-sky-500 hover:underline font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                {!overlayEnabled ? 'Grafikte Çiz & Vurgula' : 'Grafikte Vurgula'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
