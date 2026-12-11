import React, { useEffect, useMemo, useState } from 'react';
import { Candle, DerivativesData, Timeframe } from '../types/nexus';
import { ComboId, ComboOutput, ComboState } from '../calibration/types';
import { evaluateFiveCombosSuite } from '../combos/comboEngine';
import { COMBO_COMPONENT_INVENTORY } from '../combos/inventory';
import { fuseComboSeries, FusedSignal } from '../combos/fusionEngine';
import { liveComboSettings, loadComboProfile } from '../combos/comboProfileStore';
import { suiteArgsFromParams } from '../combos/paramTuner';
import { formatPrice, formatShortDateTime } from '../utils/format';

interface ComboPanelsBarProps {
  /** Increment to open the detailed K1–K5 panels from outside (toolbar button). */
  openRequest?: number;
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  htfCandles?: Candle[];
  derivatives?: DerivativesData | null;
}

const COMBO_META: Record<ComboId, { name: string; role: string }> = {
  K1: { name: 'K1 Trend Omurgası', role: 'Yön / Geri Çekilme' },
  K2: { name: 'K2 Dönüş Konfluansı', role: 'Tepe / Dip Tükenme' },
  K3: { name: 'K3 Sıkışma Patlaması', role: 'Volatilite Genişlemesi' },
  K4: { name: 'K4 Akış Doğrulayıcı', role: 'Bağımsız Taker / CVD' },
  K5: { name: 'K5 Yapı & Seviye', role: 'Bağımsız Konfluans' },
};

function stateLabelText(state: ComboState): string {
  switch (state) {
    case 'NOTR':
      return 'NÖTR';
    case 'HAZIR':
      return 'HAZIR';
    case 'TETIK':
      return 'TETİK';
    case 'AKTIF':
      return 'AKTİF';
    case 'CIKIS':
      return 'ÇIKIŞ';
    case 'GECERSIZ':
      return 'GEÇERSİZ';
  }
}

function stateTextColor(state: ComboState, side?: 'AL' | 'SAT'): string {
  if (state === 'GECERSIZ') return 'text-slate-500 dark:text-slate-500 line-through';
  if (state === 'TETIK' || state === 'AKTIF') {
    if (side === 'AL') return 'text-emerald-600 dark:text-emerald-400';
    if (side === 'SAT') return 'text-rose-600 dark:text-rose-400';
  }
  if (state === 'HAZIR') return 'text-amber-600 dark:text-amber-400';
  return 'text-slate-600 dark:text-slate-300';
}

function scoreSparklinePoints(series: ComboOutput[], width = 320, height = 44): string {
  const tail = series.slice(-60);
  if (tail.length < 2) return '';
  return tail
    .map((pt, idx) => {
      const x = (idx / (tail.length - 1)) * width;
      const clamped = Math.max(-1, Math.min(1, pt.score));
      const y = height * 0.5 - clamped * (height * 0.42);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export const ComboPanelsBar: React.FC<ComboPanelsBarProps> = ({
  symbol,
  timeframe,
  candles,
  htfCandles,
  derivatives,
  openRequest = 0,
}) => {
  const [panelsOpen, setPanelsOpen] = useState(false);
  useEffect(() => {
    if (openRequest > 0) setPanelsOpen(true);
  }, [openRequest]);
  const [enabledPanels, setEnabledPanels] = useState<Record<ComboId, boolean>>({
    K1: true,
    K2: true,
    K3: true,
    K4: true,
    K5: true,
  });

  // Combos only read CLOSED bars, so recompute only when a new bar closes (not on every live tick).
  const closedKey = useMemo(() => {
    let count = 0;
    let lastTs = 0;
    for (const c of candles ?? []) {
      if (c.isClosed !== false) {
        count++;
        lastTs = c.time;
      }
    }
    return `${count}:${lastTs}`;
  }, [candles]);
  const htfKey = useMemo(() => {
    const list = (htfCandles ?? []).filter((c) => c.isClosed !== false);
    return `${list.length}:${list[list.length - 1]?.time ?? 0}`;
  }, [htfCandles]);

  const [suiteError, setSuiteError] = useState<string | null>(null);
  // Measured profile from the last Kalibrasyon run (weights + OOS-gated params); defaults otherwise
  const [profile] = useState(() => loadComboProfile());
  const live = useMemo(() => liveComboSettings(timeframe, profile), [timeframe, profile]);
  const suite = useMemo(() => {
    if (!candles || candles.length < 40) return null;
    try {
      return evaluateFiveCombosSuite({
        token: symbol,
        tf: timeframe,
        candles,
        htfCandles,
        derivatives,
        ...suiteArgsFromParams(live.params),
      });
    } catch (err) {
      // A combo failure must never take the chart down with it
      console.error('[K1-K5] kombo motoru hatası', err);
      queueMicrotask(() => setSuiteError(err instanceof Error ? err.message : String(err)));
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, timeframe, closedKey, htfKey, derivatives, live]);

  const fused: FusedSignal | null = useMemo(() => {
    if (!suite || suite.k1.length === 0) return null;
    try {
      const closes = suite.closedCandles.map((c) => c.close);
      const series = fuseComboSeries({
        series: { K1: suite.k1, K2: suite.k2, K3: suite.k3, K4: suite.k4, K5: suite.k5 },
        closes,
        weights: live.weights,
      });
      return series[series.length - 1] ?? null;
    } catch {
      return null;
    }
  }, [suite, live]);

  if (!suite || suite.k1.length === 0) {
    return suiteError ? (
      <section id="kombo-k1-k5" className="rounded-xl border border-rose-300/60 dark:border-rose-900 px-3 py-2 text-[11px] font-mono text-rose-600 dark:text-rose-400">
        K1–K5 kombo motoru bu veride hesaplanamadı: {suiteError}
      </section>
    ) : (
      <section id="kombo-k1-k5" className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
        K1–K5 Kombo Özeti: en az 40 kapanmış mum gerekiyor, veri yükleniyor…
      </section>
    );
  }

  const comboSeriesMap: Record<ComboId, ComboOutput[]> = {
    K1: suite.k1,
    K2: suite.k2,
    K3: suite.k3,
    K4: suite.k4,
    K5: suite.k5,
  };

  const recentPlaybooks = suite.playbookSignals.slice(-3);

  return (
    <section
      id="kombo-k1-k5"
      aria-label="K1-K5 Kombo Özeti ve Alt Paneller"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b101b] overflow-hidden"
    >
      {/* Kombo Özeti Şeridi (Zero-pill clean tabular layout, Shadow Mode clearly labeled) */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <span className="font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0">
            K1–K5 Kombo Özeti
          </span>
          <span className="text-slate-400">·</span>
          <span className="text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">
            Paralel Gölge Modu (Şampiyon sinyalinden ayrı)
          </span>
          <span className="text-slate-400">·</span>
          <span
            className={
              suite.hasDirectionalConflict
                ? 'font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap shrink-0'
                : 'text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0'
            }
          >
            {suite.hasDirectionalConflict
              ? `Uyuşmazlık Var (${suite.disagreementCount} ters kombo)`
              : 'Yön Uyuşmazlığı Yok'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setPanelsOpen((v) => !v)}
          className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[10.5px] font-semibold text-slate-700 dark:text-slate-200 hover:border-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {panelsOpen ? 'Kombo Panellerini Gizle' : 'Kombo Panellerini Aç (K1–K5)'}
        </button>
      </div>

      {fused && (
        <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <span className="font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">Birleşik Sinyal</span>
            <span
              className={`font-bold whitespace-nowrap ${
                fused.state === 'AL' || fused.state === 'AKTIF_AL'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : fused.state === 'SAT' || fused.state === 'AKTIF_SAT'
                  ? 'text-rose-600 dark:text-rose-400'
                  : fused.state === 'CELISKI'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-500'
              }`}
            >
              {{ NOTR: 'NÖTR', IZLE: `İZLE${fused.side ? ` (${fused.side})` : ''}`, AL: 'AL', SAT: 'SAT', AKTIF_AL: 'AKTİF AL', AKTIF_SAT: 'AKTİF SAT', CELISKI: 'NÖTR · ÇELİŞKİ' }[fused.state]}
            </span>
            <span className="text-slate-500 whitespace-nowrap">
              Yön skoru {fused.directionScore >= 0 ? '+' : ''}
              {fused.directionScore.toFixed(2)}
            </span>
            {fused.primary && <span className="text-slate-500 whitespace-nowrap">Ana tetik: {fused.primary}</span>}
            {fused.rr !== undefined && <span className="text-slate-500 whitespace-nowrap">R:R {fused.rr.toFixed(2)}</span>}
            {fused.stopRef !== undefined && fused.tpRef !== undefined && (fused.state !== 'NOTR' && fused.state !== 'CELISKI') && (
              <span className="text-slate-500 whitespace-nowrap">
                Stop {formatPrice(fused.stopRef)} / Hedef {formatPrice(fused.tpRef)}
              </span>
            )}
            {fused.reasons.length > 0 && <span className="text-slate-500 truncate">{fused.reasons.join(' · ')}</span>}
          </div>
          <span className={`whitespace-nowrap ${live.weights.calibrated ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
            {live.weights.calibrated ? 'Ağırlıklar ölçüldü (Katkı Matrisi)' : 'Kalibre edilmedi · kanıt öncülü'}
            {live.paramsMeasured ? ' · ayarlar OOS onaylı' : ' · varsayılan ayarlar'}
          </span>
        </div>
      )}

      {/* 5-Column Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        {(['K1', 'K2', 'K3', 'K4', 'K5'] as ComboId[]).map((cid) => {
          const out = suite.latest[cid];
          const score = out?.score ?? 0;
          const state = out?.state ?? 'NOTR';
          const scoreColor =
            score >= 0.25
              ? 'text-emerald-600 dark:text-emerald-400'
              : score <= -0.25
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-slate-500 dark:text-slate-400';

          return (
            <div key={cid} className="px-3 py-2 space-y-0.5 text-[11px] font-mono tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                  {COMBO_META[cid].name}
                </span>
                <span className={`font-bold shrink-0 ${scoreColor}`}>
                  {score >= 0 ? '+' : ''}
                  {score.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span className={`font-semibold ${stateTextColor(state, out?.side)}`}>
                  {stateLabelText(state)}
                  {out?.side ? ` · ${out.side}` : ''}
                </span>
                <span className="text-slate-500 dark:text-slate-400 truncate">
                  {out?.regime ?? 'RANGE'}
                </span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                {out?.reasons?.[0]?.component ?? 'Yetersiz veri'}
              </div>
            </div>
          );
        })}
      </div>

      {/* Collapsible Detailed K1-K5 Panels */}
      {panelsOpen && (
        <div className="border-t border-slate-200 dark:border-slate-800 p-3 space-y-3 bg-slate-50/50 dark:bg-[#080c15]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500 dark:text-slate-400">Paneller:</span>
              {(['K1', 'K2', 'K3', 'K4', 'K5'] as ComboId[]).map((cid) => (
                <button
                  key={cid}
                  type="button"
                  onClick={() =>
                    setEnabledPanels((prev) => ({ ...prev, [cid]: !prev[cid] }))
                  }
                  className={`px-2 py-0.5 rounded border text-[10.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    enabledPanels[cid]
                      ? 'border-sky-500/60 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-400'
                  }`}
                >
                  {cid} {enabledPanels[cid] ? 'Açık' : 'Kapalı'}
                </button>
              ))}
            </div>
            {recentPlaybooks.length > 0 && (
              <div className="text-[10.5px] text-slate-600 dark:text-slate-300 truncate">
                Son Playbook Gölge Tetik:{' '}
                <strong className={recentPlaybooks[recentPlaybooks.length - 1].side === 'AL' ? 'text-emerald-500' : 'text-rose-500'}>
                  {recentPlaybooks[recentPlaybooks.length - 1].playbook} ({recentPlaybooks[recentPlaybooks.length - 1].side})
                </strong>
                {' · '}
                {recentPlaybooks[recentPlaybooks.length - 1].reason}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {(['K1', 'K2', 'K3', 'K4', 'K5'] as ComboId[])
              .filter((cid) => enabledPanels[cid])
              .map((cid) => {
                const list = comboSeriesMap[cid];
                const last = list[list.length - 1];
                const lastTrigger = [...list].reverse().find((x) => x.state === 'TETIK');
                const pts = scoreSparklinePoints(list);
                const compCount = COMBO_COMPONENT_INVENTORY.filter((e) => e.combo === cid).length;

                return (
                  <div
                    key={cid}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-2.5 space-y-2 text-[11px] font-mono tabular-nums"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {COMBO_META[cid].name}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {COMBO_META[cid].role} · {compCount} bileşen
                        </div>
                      </div>
                      <div className="text-right">
                        <div
                          className={`text-sm font-bold ${
                            (last?.score ?? 0) >= 0.25
                              ? 'text-emerald-500'
                              : (last?.score ?? 0) <= -0.25
                              ? 'text-rose-500'
                              : 'text-slate-400'
                          }`}
                        >
                          {(last?.score ?? 0) >= 0 ? '+' : ''}
                          {(last?.score ?? 0).toFixed(3)}
                        </div>
                        <div className={`text-[10px] font-semibold ${stateTextColor(last?.state ?? 'NOTR', last?.side)}`}>
                          {stateLabelText(last?.state ?? 'NOTR')}
                          {last?.side ? ` · ${last.side}` : ''}
                        </div>
                      </div>
                    </div>

                    {/* -1..+1 Causal Score Curve */}
                    <div className="relative h-12 w-full rounded bg-slate-50 dark:bg-[#090e18] border border-slate-200/70 dark:border-slate-800/80 overflow-hidden">
                      <svg viewBox="0 0 320 44" preserveAspectRatio="none" className="w-full h-full">
                        <line x1="0" y1="22" x2="320" y2="22" stroke="currentColor" strokeOpacity="0.18" strokeDasharray="3 3" />
                        {pts && (
                          <polyline
                            fill="none"
                            stroke={(last?.score ?? 0) >= 0 ? '#10b981' : '#f43f5e'}
                            strokeWidth="1.6"
                            points={pts}
                          />
                        )}
                      </svg>
                    </div>

                    {/* Reasons & Levels */}
                    <div className="space-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-300">
                      {(last?.reasons ?? []).map((r, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-2">
                          <span className="truncate">{r.family}: {r.component}</span>
                          <span className="shrink-0 text-slate-500 dark:text-slate-400">
                            {r.contributes >= 0 ? '+' : ''}
                            {r.contributes.toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {(last?.character || last?.riskGate) && (
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-1">
                        <span>
                          Karakter: <strong className="text-slate-700 dark:text-slate-200">{last?.character ?? '—'}</strong>
                        </span>
                        {last?.riskGate && (
                          <span className={last.riskGate.allowed ? '' : 'text-rose-500 font-semibold'}>
                            K0 {last.riskGate.allowed ? 'izinli' : 'kapalı'} · boyut ×{last.riskGate.sizeMult.toFixed(2)}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                      <span>
                        Son Tetik:{' '}
                        {lastTrigger
                          ? `${lastTrigger.side ?? ''} (${formatShortDateTime(lastTrigger.barCloseTs)})`
                          : 'Yok'}
                      </span>
                      {last?.stopRef !== undefined && last?.tpRef !== undefined && (
                        <span>
                          Stop ${formatPrice(last.stopRef)} / TP ${formatPrice(last.tpRef)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
            Kombolar gölge modda çalışır; katkıları Kalibrasyon › Katkı Matrisi ile ölçülmeden işlem sinyali sayılmaz.
            Yatırım tavsiyesi değildir. Geçmiş performans gelecek sonucu garanti etmez.
          </div>
        </div>
      )}
    </section>
  );
};
