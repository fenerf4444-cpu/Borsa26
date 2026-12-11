import React, { useMemo, useRef, useState } from 'react';
import { Candle, Timeframe } from '../types/nexus';
import {
  ComboId,
  ComboMatrixCell,
  DataCoverageCell,
  MultiTfHistoryMap,
  ResearchCalibrationReport,
  ResearchRunConfig,
} from '../calibration/types';
import { AppSettings } from '../types/nexus';
import { DEFAULT_COST_MODEL } from '../calibration/labeling/costs';
import { fetchPaginatedFuturesCandles } from '../calibration/data/history';
import { selectActiveTopUniverse } from '../calibration/data/universe';
import { runCalibrationInWorker } from '../calibration/workers/workerClient';
import { exportResearchReportMarkdown } from '../calibration/pipeline/researchEngine';
import { runBatchVsIncrementalRepaintAudit, SYSTEM_INDICATOR_INVENTORY } from '../calibration/audit/repaintAudit';
import { COMBO_COMPONENT_INVENTORY, summarizeInventoryCoverage } from '../combos/inventory';
import { saveComboProfile } from '../combos/comboProfileStore';
import { formatShortDateTime } from '../utils/format';

interface ResearchCalibrationLabProps {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  settings: AppSettings;
  allSymbols?: string[];
}

const LAB_TIMEFRAMES: Timeframe[] = ['5m', '15m', '30m', '1h', '4h', '1d'];
const FULL_EIGHT_TFS: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

type LabTab = 'KATKI' | 'VERI_KARAKTER' | 'KALIBRASYON' | 'OOS_DRIFT' | 'ENVANTER';

export const ResearchCalibrationLab: React.FC<ResearchCalibrationLabProps> = ({
  symbol,
  timeframe,
  candles,
  settings,
  allSymbols = [],
}) => {
  const [activeTab, setActiveTab] = useState<LabTab>('KATKI');
  const [seedInput, setSeedInput] = useState<number>(20261209);
  const [universeMode, setUniverseMode] = useState<'AKTIF_COIN' | 'TOP_6' | 'TOP_20'>('TOP_6');
  const [selectedTfs, setSelectedTfs] = useState<Timeframe[]>(LAB_TIMEFRAMES);
  const [disabledCombos, setDisabledCombos] = useState<Record<string, boolean>>({});
  const [running, setRunning] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<ResearchCalibrationReport | null>(null);
  const [selectedCell, setSelectedCell] = useState<ComboMatrixCell | null>(null);
  const [selectedCovCell, setSelectedCovCell] = useState<DataCoverageCell | null>(null);
  const [repaintAuditRows, setRepaintAuditRows] = useState<ReturnType<typeof runBatchVsIncrementalRepaintAudit> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const inventorySummary = useMemo(() => summarizeInventoryCoverage(), []);

  const handleRunRepaintAudit = () => {
    const sample = candles.filter((c) => c.isClosed !== false).slice(-320);
    if (sample.length < 260) {
      setErrorMsg('Repaint denetimi için en az 260 kapanmış mum gerekli.');
      return;
    }
    const rows = runBatchVsIncrementalRepaintAudit(sample, timeframe);
    setRepaintAuditRows(rows);
  };

  const handleStartPipeline = async () => {
    if (running) return;
    setErrorMsg(null);
    setRunning(true);
    setProgressPct(2);
    setProgressLabel('Aktif evren & kline verisi hazırlanıyor...');
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const targetSymbols =
        universeMode === 'AKTIF_COIN'
          ? [symbol]
          : universeMode === 'TOP_6'
          ? Array.from(new Set([symbol, 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'])).slice(0, 6)
          : (await selectActiveTopUniverse(20)).symbols;

      const fallbackSymbols =
        targetSymbols.length > 0
          ? targetSymbols
          : Array.from(new Set([symbol, ...allSymbols])).slice(0, universeMode === 'TOP_20' ? 20 : 6);

      const historyMap: MultiTfHistoryMap = {};
      const tfsToFetch = selectedTfs.length > 0 ? selectedTfs : LAB_TIMEFRAMES;
      const maxBarsPerTf = universeMode === 'TOP_20' ? 750 : 1200;

      for (let i = 0; i < fallbackSymbols.length; i++) {
        if (ctrl.signal.aborted) throw new Error('İptal edildi.');
        const tk = fallbackSymbols[i];
        historyMap[tk] = {};
        for (const tf of tfsToFetch) {
          if (ctrl.signal.aborted) throw new Error('İptal edildi.');
          setProgressPct(Math.round(3 + ((i * tfsToFetch.length + tfsToFetch.indexOf(tf)) / Math.max(1, fallbackSymbols.length * tfsToFetch.length)) * 32));
          setProgressLabel(`${tk} · ${tf} Binance Futures kline çekiliyor...`);
          if (tk === symbol && tf === timeframe && candles.length >= 250) {
            historyMap[tk][tf] = candles.filter((c) => c.isClosed !== false);
          } else {
            try {
              const fetched = await fetchPaginatedFuturesCandles(tk, tf, maxBarsPerTf);
              historyMap[tk][tf] = fetched.candles;
            } catch {
              // On offline sandbox / fetch block, keep active symbol candles if available
              if (tk === symbol && tf === timeframe) {
                historyMap[tk][tf] = candles.filter((c) => c.isClosed !== false);
              }
            }
          }
        }
      }

      // Ensure at least active symbol/timeframe is populated so pipeline can evaluate deterministically
      if (!historyMap[symbol]?.[timeframe] || (historyMap[symbol]?.[timeframe]?.length ?? 0) < 60) {
        historyMap[symbol] = {
          ...(historyMap[symbol] ?? {}),
          [timeframe]: candles.filter((c) => c.isClosed !== false),
        };
      }

      const config: ResearchRunConfig = {
        seed: seedInput,
        universeLimit: fallbackSymbols.length,
        timeframes: tfsToFetch,
        costModel: DEFAULT_COST_MODEL,
        targetPrecisionPoints: 5,
        baseWeights: settings.weights,
        baseParams: settings.indicatorParams,
        disabledCombos,
      };

      const res = await runCalibrationInWorker({
        historyMap,
        config,
        survivalBiasWarning: universeMode !== 'AKTIF_COIN',
        burnSealedHoldout: false,
        signal: ctrl.signal,
        onProgress: (pct, lbl) => {
          setProgressPct(Math.min(100, Math.round(35 + pct * 0.65)));
          setProgressLabel(lbl);
        },
      });

      setReport(res);
      // Live chart picks up the MEASURED weights / OOS-gated parameters from this run
      if (res.comboLab) saveComboProfile(res.comboLab);
      setSelectedCell(null);
      setSelectedCovCell(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const handleStopPipeline = () => {
    abortRef.current?.abort();
  };

  const downloadFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toggleComboTfDisabled = (cid: ComboId, tf: Timeframe) => {
    const key = `${cid}_${tf}`;
    setDisabledCombos((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const phaseTextColor =
    report?.phase === 'DOĞRULANDI' || report?.phase === 'ŞAMPİYON'
      ? 'text-emerald-600 dark:text-emerald-400'
      : report?.phase === 'BOZULDU'
      ? 'text-rose-600 dark:text-rose-400'
      : report?.phase === 'ADAY'
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-slate-600 dark:text-slate-300';

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden space-y-0">
      {/* Header Control Bar */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
            <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">
              Araştırma Kalibrasyon Motoru v2 & K1–K5 Katkı Laboratuvarı
            </span>
            <span className="text-slate-400">·</span>
            <span className={`font-bold ${phaseTextColor}`}>
              Evre: {report?.phase ?? 'ARAŞTIRMA'}
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-amber-600 dark:text-amber-400 font-semibold">
              {report && !report.shadowMode ? 'TERFİ ONAYLI' : 'GÖLGE MOD (Şampiyon Değiştirilmez)'}
            </span>
          </div>
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
            <span>Seed: {seedInput}</span>
            <span>·</span>
            <span>Maliyet: %0.10 gidiş-dönüş + ATR kayma + funding</span>
            {report && (
              <>
                <span>·</span>
                <span>Veri Hash: {report.dataHash}</span>
                <span>·</span>
                <span>Param Hash: {report.paramHash}</span>
                <span>·</span>
                <span>Aralık: {report.candleDatasetRangeLabel}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={universeMode}
            onChange={(e) => setUniverseMode(e.target.value as typeof universeMode)}
            disabled={running}
            className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] text-xs font-mono text-slate-800 dark:text-slate-200"
          >
            <option value="AKTIF_COIN">Tek Coin ({symbol})</option>
            <option value="TOP_6">Top 6 Yüksek Hacim</option>
            <option value="TOP_20">Top 20 Vadeli Evren</option>
          </select>

          <input
            type="number"
            value={seedInput}
            onChange={(e) => setSeedInput(Number(e.target.value) || 20261209)}
            disabled={running}
            aria-label="Deterministik Seed"
            className="w-28 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200"
          />

          {!running ? (
            <button
              type="button"
              onClick={() => void handleStartPipeline()}
              className="px-4 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              OOS Doğrulamayı Çalıştır
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStopPipeline}
              className="px-4 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Durdur ({progressPct}%)
            </button>
          )}

          {report && (
            <>
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    `nexus_qe_v2_${report.dataHash}.json`,
                    JSON.stringify(report, null, 2),
                    'application/json'
                  )
                }
                className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 hover:border-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                JSON İndir
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    `nexus_qe_v2_${report.dataHash}.md`,
                    exportResearchReportMarkdown(report),
                    'text/markdown'
                  )
                }
                className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 hover:border-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Markdown İndir
              </button>
            </>
          )}
        </div>
      </div>

      {/* Timeframe selector strip */}
      <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-slate-500 dark:text-slate-400">Zaman Dilimleri:</span>
          {FULL_EIGHT_TFS.map((tf) => {
            const active = selectedTfs.includes(tf);
            return (
              <button
                key={tf}
                type="button"
                disabled={running}
                onClick={() =>
                  setSelectedTfs((prev) =>
                    prev.includes(tf)
                      ? prev.length > 1
                        ? prev.filter((x) => x !== tf)
                        : prev
                      : [...prev, tf]
                  )
                }
                className={`px-2 py-0.5 rounded border text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-sky-500 bg-sky-600 text-white'
                    : 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>
        {running && (
          <div className="text-sky-600 dark:text-sky-400 font-semibold">
            {progressPct}% · {progressLabel}
          </div>
        )}
        {errorMsg && (
          <div className="text-rose-600 dark:text-rose-400 font-semibold">{errorMsg}</div>
        )}
      </div>

      {/* Honesty Banner & Survivorship Bias Disclosure */}
      {report && (
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#090e18] space-y-1 text-xs font-mono">
          <div className="font-semibold text-slate-800 dark:text-slate-100">
            {report.honestMaxVerifiedStatement}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            <span>Net R: {report.totalNetR >= 0 ? '+' : ''}{report.totalNetR}R</span>
            <span>·</span>
            <span>MaxDD: {report.maxDrawdownR}R</span>
            <span>·</span>
            <span>DSR: {report.dsr.toFixed(2)}</span>
            <span>·</span>
            <span>CPCV PBO: {report.pbo.toFixed(2)}</span>
            <span>·</span>
            <span>Deneme Sayısı: {report.trialsCount}</span>
            {report.survivalBiasWarning && (
              <>
                <span>·</span>
                <span className="text-amber-600 dark:text-amber-400">
                  Hayatta Kalma Yanlılığı Uyarısı: Delist olmuş eski tokenlar evrende yok.
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="px-4 pt-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5">
        {(
          [
            { id: 'KATKI', label: 'Katkı Matrisi (5×8) & Playbooks' },
            { id: 'VERI_KARAKTER', label: 'Veri Kapsamı, Karakter & Zamansallık' },
            { id: 'KALIBRASYON', label: 'Murphy, Risk–Kapsama & Ağırlıklar' },
            { id: 'OOS_DRIFT', label: 'OOS Defter, Özsermaye & Drift' },
            { id: 'ENVANTER', label: 'Bileşen Envanteri & Repaint Denetimi' },
          ] as { id: LabTab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-3 py-1.5 text-xs font-semibold border-b-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === t.id
                ? 'border-sky-500 text-sky-600 dark:text-sky-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Main Content Area */}
      <div className="p-4 space-y-5">
        {!report && activeTab !== 'ENVANTER' ? (
          <div className="py-8 text-center space-y-3">
            <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Henüz OOS Araştırma & Katkı Raporu Çalıştırılmadı
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl mx-auto">
              Bu laboratuvar sahte kazanma oranı veya sabit katkı yüzdesi üretmez. Gerçek kapanmış mumlardan
              maliyet dahil Triple-Barrier R birimi, CPCV PBO, DSR, K1–K5 5×8 ablasyon matrisi ve Playbook P1–P3
              sonuçlarını Web Worker içinde deterministik olarak hesaplamak için yukarıdaki &quot;OOS Doğrulamayı Çalıştır&quot;
              düğmesini kullanın.
            </p>
          </div>
        ) : null}

        {/* TAB 1: KATKI MATRIX 5x8 + ORTHOGONALITY + PLAYBOOKS */}
        {report && activeTab === 'KATKI' && (
          <div className="space-y-5">
            {/* Section 4 Promotion Gate Strip */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Terfi Kapıları (Bölüm 4 · Şampiyon Değişikliği İçin 7/7 Şart)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                {report.gates.gates.map((g) => (
                  <div
                    key={g.key}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0b101b]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                        {g.label}
                      </span>
                      <span
                        className={`font-bold shrink-0 ${
                          g.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {g.passed ? 'GEÇTİ' : 'KALDI'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Gerçek: {g.actualText} · Eşik: {g.thresholdText}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {report.comboLab?.fusedByTf && report.comboLab.fusedByTf.length > 0 && (
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-mono space-y-2">
                <div className="font-bold text-slate-800 dark:text-slate-100">
                  Birleşik K1–K5 Sinyali — OOS sonuç (maliyet dahil, öncül ağırlıklar)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] tabular-nums">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="text-left px-2 py-1">TF</th>
                        <th className="text-right px-2 py-1">n</th>
                        <th className="text-right px-2 py-1">İsabet % (Wilson alt)</th>
                        <th className="text-right px-2 py-1">Beklenti R [%90 CI]</th>
                        <th className="text-right px-2 py-1">PF</th>
                        <th className="text-left px-2 py-1">Durum</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {report.comboLab.fusedByTf.map((f) => (
                        <tr key={f.tf}>
                          <td className="px-2 py-1 font-semibold">{f.tf}</td>
                          <td className="px-2 py-1 text-right">{f.n}</td>
                          <td className="px-2 py-1 text-right">{f.winRatePct} ({f.wilsonLowPct})</td>
                          <td className={`px-2 py-1 text-right ${f.ciLowR > 0 ? 'text-emerald-500' : f.expectancyR < 0 ? 'text-rose-500' : ''}`}>
                            {f.expectancyR} [{f.ciLowR}, {f.ciHighR}]
                          </td>
                          <td className="px-2 py-1 text-right">{f.profitFactor ?? '—'}</td>
                          <td className="px-2 py-1">{f.statusText}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {report.comboLab?.tuning && report.comboLab.tuning.rows.length > 0 && (
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-mono space-y-2">
                <div className="font-bold text-slate-800 dark:text-slate-100">
                  Parametre Izgarası — eğitim %{Math.round(report.comboLab.tuning.trainFrac * 100)} ile seçim, dokunulmamış OOS ile onay
                  (deneme sayısı {report.comboLab.tuning.trialsCount})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] tabular-nums">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="text-left px-2 py-1">TF</th>
                        <th className="text-left px-2 py-1">Kombo · Parametre</th>
                        <th className="text-left px-2 py-1">Değerler (eğitim R / OOS R, n)</th>
                        <th className="text-right px-2 py-1">Kullanılan</th>
                        <th className="text-left px-2 py-1">Sonuç</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {report.comboLab.tuning.rows.map((r) => (
                        <tr key={`${r.tf}-${r.param}`}>
                          <td className="px-2 py-1 font-semibold">{r.tf}</td>
                          <td className="px-2 py-1">{r.combo} · {r.param}</td>
                          <td className="px-2 py-1">
                            {r.results.map((v) => `${v.value}: ${v.trainR}/${v.testR} (${v.trainN}/${v.testN})`).join(' · ')}
                          </td>
                          <td className={`px-2 py-1 text-right font-bold ${r.adopted ? 'text-emerald-500' : 'text-slate-500'}`}>{r.chosenValue}</td>
                          <td className="px-2 py-1">{r.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {report.comboLab && (
              <>
                {/* Honest Combo Summary */}
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] text-xs font-mono">
                  <div className="font-bold text-slate-800 dark:text-slate-100 mb-1">
                    K1–K5 Katkı Dürüstlük Raporu (Ort |ρ|={report.comboLab.avgAbsSpearman})
                  </div>
                  <div className="text-slate-600 dark:text-slate-300">{report.comboLab.honestSummary}</div>
                </div>

                {/* 5x8 Contribution Matrix */}
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-[11px] font-mono tabular-nums whitespace-nowrap">
                    <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="text-left px-3 py-2">Kombo \ TF</th>
                        {report.timeframesEvaluated.map((tf) => (
                          <th key={tf} className="text-left px-2.5 py-2">{tf}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {(['K1', 'K2', 'K3', 'K4', 'K5'] as ComboId[]).map((cid) => (
                        <tr key={cid}>
                          <td className="px-3 py-2 font-bold text-slate-800 dark:text-slate-100">
                            {cid}
                          </td>
                          {report.timeframesEvaluated.map((tf) => {
                            const cell = report.comboLab?.matrix.find(
                              (m) => m.combo === cid && m.tf === tf
                            );
                            const isOff = Boolean(disabledCombos[`${cid}_${tf}`]);
                            if (!cell) {
                              return (
                                <td key={tf} className="px-2.5 py-2 text-slate-400">
                                  —
                                </td>
                              );
                            }
                            const cellStyle =
                              cell.status === 'KATKI_VAR'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : cell.status === 'DOĞRULANAMAZ'
                                ? 'text-slate-400'
                                : 'text-rose-500 dark:text-rose-400';

                            return (
                              <td key={tf} className="px-2.5 py-2 align-top">
                                <button
                                  type="button"
                                  onClick={() => setSelectedCell(cell)}
                                  className="text-left hover:underline cursor-pointer block"
                                >
                                  <div className={`font-bold ${cellStyle}`}>
                                    {cell.status === 'KATKI_VAR'
                                      ? 'KATKI VAR'
                                      : cell.status === 'DOĞRULANAMAZ'
                                      ? 'DOĞRULANAMAZ'
                                      : 'KATKISIZ'}
                                  </div>
                                  <div className="text-slate-600 dark:text-slate-300">
                                    ΔE: {cell.marginalDeltaExpectancyR >= 0 ? '+' : ''}
                                    {cell.marginalDeltaExpectancyR.toFixed(2)}R · ΔBSS:{' '}
                                    {cell.marginalDeltaBss >= 0 ? '+' : ''}
                                    {cell.marginalDeltaBss.toFixed(3)}
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    n={cell.n} · w={cell.weightAssigned.toFixed(2)}
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleComboTfDisabled(cid, tf)}
                                  className="mt-0.5 text-[10px] text-sky-500 hover:underline cursor-pointer"
                                >
                                  {isOff ? 'Aktifleştir' : 'Devre Dışı Bırak'}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Selected Matrix Cell Provenance */}
                {selectedCell && (
                  <div className="p-3 rounded-lg border border-sky-500/40 bg-slate-50 dark:bg-[#0b101b] text-xs font-mono space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        Hücre Kanıtı: {selectedCell.combo} · {selectedCell.tf} ({selectedCell.status})
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedCell(null)}
                        className="text-sky-500 hover:underline cursor-pointer"
                      >
                        Kapat
                      </button>
                    </div>
                    <div className="text-slate-600 dark:text-slate-300 tabular-nums">
                      n={selectedCell.n} (n_eff={selectedCell.nEff}) · İzole Beklenti:{' '}
                      {selectedCell.isolatedExpectancyR.toFixed(3)}R (Küçültülmüş:{' '}
                      {selectedCell.shrunkExpectancyR.toFixed(3)}R) · Bootstrap %90 CI: [
                      {selectedCell.ciLowR.toFixed(3)}, {selectedCell.ciHighR.toFixed(3)}] · Wilson: [
                      {selectedCell.wilsonLowPct}%–{selectedCell.wilsonHighPct}%] · Koşullu Lift:{' '}
                      {selectedCell.conditionalLiftR >= 0 ? '+' : ''}
                      {selectedCell.conditionalLiftR.toFixed(3)}R · FDR q={selectedCell.fdrQValue} ·{' '}
                      {selectedCell.requiredYearsNote}
                    </div>
                    <div className="text-[10.5px] text-slate-500">
                      Kaynak: Seed={report.comboLab.seed} · DataHash={report.comboLab.dataHash} · ParamHash=
                      {report.comboLab.paramHash} · Aralık={report.candleDatasetRangeLabel}
                    </div>
                  </div>
                )}

                {/* Playbooks P1-P3 & Orthogonality */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b101b] border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                      Playbook Hipotez Testleri (P1–P3)
                    </div>
                    <table className="w-full text-[11px] font-mono tabular-nums">
                      <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="text-left px-3 py-1.5">Playbook</th>
                          <th className="text-right px-2 py-1.5">n</th>
                          <th className="text-right px-2 py-1.5">Ort R</th>
                          <th className="text-right px-2 py-1.5">FDR q</th>
                          <th className="text-right px-3 py-1.5">Durum</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {report.comboLab.playbooks.map((pb) => (
                          <tr key={pb.id}>
                            <td className="px-3 py-2">
                              <div className="font-bold text-slate-800 dark:text-slate-100">{pb.id}</div>
                              <div className="text-[10px] text-slate-500">{pb.name}</div>
                            </td>
                            <td className="px-2 py-2 text-right">{pb.n}</td>
                            <td className={`px-2 py-2 text-right font-bold ${pb.expectancyR > 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                              {pb.expectancyR >= 0 ? '+' : ''}
                              {pb.expectancyR.toFixed(3)}R
                            </td>
                            <td className="px-2 py-2 text-right">{pb.fdrQValue.toFixed(3)}</td>
                            <td className={`px-3 py-2 text-right font-semibold ${pb.promoted ? 'text-emerald-500' : 'text-amber-500'}`}>
                              {pb.statusText}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b101b] border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                      5×5 Ortogonallik (Spearman Korelasyon Testi · Hedef Ort |ρ| &lt; 0.40)
                    </div>
                    <table className="w-full text-[11px] font-mono tabular-nums">
                      <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="text-left px-3 py-1.5">Çift</th>
                          <th className="text-right px-3 py-1.5">Spearman ρ</th>
                          <th className="text-right px-3 py-1.5">Değerlendirme</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {report.comboLab.orthogonality.map((pair) => (
                          <tr key={`${pair.a}-${pair.b}`}>
                            <td className="px-3 py-1.5 font-semibold text-slate-800 dark:text-slate-100">
                              {pair.a} ↔ {pair.b}
                            </td>
                            <td className="px-3 py-1.5 text-right">
                              {pair.spearmanRho >= 0 ? '+' : ''}
                              {pair.spearmanRho.toFixed(3)}
                            </td>
                            <td className={`px-3 py-1.5 text-right font-semibold ${pair.severe ? 'text-rose-500' : pair.warning ? 'text-amber-500' : 'text-emerald-500'}`}>
                              {pair.severe
                                ? 'Yüksek Çakışma (Rezidüel Gerekli)'
                                : pair.warning
                                ? 'Uyarı (|ρ| > 0.60)'
                                : 'Bağımsız'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 2: DATA COVERAGE, CHARACTER & TIMEFRAME PROFILES */}
        {report && activeTab === 'VERI_KARAKTER' && (
          <div className="space-y-5">
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b101b] border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                Zamansallık Profilleri (Maliyet Duvarı ≤ 0.15R & Walk-Forward Seçimi)
              </div>
              <table className="w-full text-[11px] font-mono tabular-nums whitespace-nowrap">
                <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-3 py-2">Token</th>
                    <th className="text-left px-2 py-2">Sinyal TF</th>
                    <th className="text-left px-2 py-2">HTF Bias</th>
                    <th className="text-left px-2 py-2">Tetik TF</th>
                    <th className="text-right px-2 py-2">Stop×ATR</th>
                    <th className="text-right px-2 py-2">OOS Beklenti</th>
                    <th className="text-left px-3 py-2">Kaçınılan Seanslar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {report.timeframeProfiles.map((p) => (
                    <tr key={p.token}>
                      <td className="px-3 py-2 font-bold text-slate-800 dark:text-slate-100">{p.token}</td>
                      <td className="px-2 py-2 font-semibold text-sky-600 dark:text-sky-400">
                        {p.signalTf ?? 'Yok'}
                      </td>
                      <td className="px-2 py-2">
                        {p.htfBiasTf ?? '—'} {p.htfFilterActive ? '(Aktif)' : '(Sadece Ters-Veto)'}
                      </td>
                      <td className="px-2 py-2">{p.triggerTf ?? '—'}</td>
                      <td className="px-2 py-2 text-right">{p.stopAtrMult}×</td>
                      <td className={`px-2 py-2 text-right font-bold ${p.evidence.expectancyR > 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {p.evidence.expectancyR >= 0 ? '+' : ''}
                        {p.evidence.expectancyR.toFixed(3)}R (n={p.evidence.n})
                      </td>
                      <td className="px-3 py-2 text-slate-500">{p.avoidSessions.join(', ') || 'Yok'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b101b] border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                  Piyasa Karakteri (Variance Ratio & DFA Hurst H)
                </div>
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-1.5">Token · TF</th>
                      <th className="text-left px-2 py-1.5">Karakter</th>
                      <th className="text-right px-2 py-1.5">DFA H</th>
                      <th className="text-right px-3 py-1.5">ER Medyan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {report.characters.slice(0, 24).map((ch) => (
                      <tr key={`${ch.token}-${ch.tf}`}>
                        <td className="px-3 py-1.5 font-semibold">{ch.token} · {ch.tf}</td>
                        <td className="px-2 py-1.5">{ch.character}</td>
                        <td className="px-2 py-1.5 text-right">{ch.hurstDfa.toFixed(3)}</td>
                        <td className="px-3 py-1.5 text-right">{ch.erMedian.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b101b] border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                  Veri Kapsam Matrisi (Kanıt Çekmecesi için Tıklayın)
                </div>
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-1.5">Token · TF</th>
                      <th className="text-right px-2 py-1.5">Mum</th>
                      <th className="text-right px-2 py-1.5">Boşluk %</th>
                      <th className="text-right px-3 py-1.5">Taker Akışı</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {report.coverageGrid.slice(0, 24).map((cov) => (
                      <tr
                        key={`${cov.token}-${cov.tf}`}
                        onClick={() => setSelectedCovCell(cov)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                      >
                        <td className="px-3 py-1.5 font-semibold text-sky-600 dark:text-sky-400">
                          {cov.token} · {cov.tf}
                        </td>
                        <td className="px-2 py-1.5 text-right">{cov.bars}</td>
                        <td className="px-2 py-1.5 text-right">{cov.gapPct}%</td>
                        <td className="px-3 py-1.5 text-right">{cov.hasRealTakerFlow ? 'Gerçek' : 'Eksik'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {selectedCovCell && (
              <div className="p-3 rounded-lg border border-sky-500/40 bg-slate-50 dark:bg-[#0b101b] text-xs font-mono">
                <div className="flex justify-between font-bold">
                  <span>Veri Kanıtı: {selectedCovCell.token} ({selectedCovCell.tf})</span>
                  <button type="button" onClick={() => setSelectedCovCell(null)} className="text-sky-500 cursor-pointer">Kapat</button>
                </div>
                <div className="text-slate-500 mt-1 tabular-nums">
                  Başlangıç: {selectedCovCell.startTs ? formatShortDateTime(selectedCovCell.startTs) : '—'} ·
                  Bitiş: {selectedCovCell.endTs ? formatShortDateTime(selectedCovCell.endTs) : '—'} ·
                  DataHash: {selectedCovCell.dataHash} · Mum: {selectedCovCell.bars}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: MURPHY DECOMPOSITION, RISK-COVERAGE, LIFTS & LEARNED WEIGHTS */}
        {report && activeTab === 'KALIBRASYON' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs font-mono tabular-nums">
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Brier / Baz</div>
                <div className="font-bold text-slate-900 dark:text-white">
                  {report.murphy.brier} / {report.murphy.baselineBrier}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">BSS</div>
                <div className={`font-bold ${report.murphy.bss >= 0.02 ? 'text-emerald-500' : 'text-rose-500'}`}>
                  {report.murphy.bss >= 0 ? '+' : ''}
                  {report.murphy.bss}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Adaptive ECE</div>
                <div className={`font-bold ${report.murphy.ece <= 0.05 ? 'text-emerald-500' : 'text-amber-500'}`}>
                  {report.murphy.ece}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Reliability / Resolution</div>
                <div className="font-bold">{report.murphy.reliability} / {report.murphy.resolution}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Eğim / Kesişim</div>
                <div className="font-bold">{report.murphy.slope} / {report.murphy.intercept}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">A+ Eşik</div>
                <div className="font-bold text-sky-500">
                  {report.recommendedAPlusThresholdPct !== null ? `≥%${report.recommendedAPlusThresholdPct}` : 'Bulunamadı'}
                </div>
              </div>
            </div>

            {report.murphy.calibratedButUninformative && (
              <div className="p-2.5 rounded border border-amber-500/40 bg-amber-500/10 text-xs font-mono text-amber-600 dark:text-amber-300">
                Uyarı: Kalibre ama bilgisiz (Resolution çok düşük / BSS ≤ 0). Sadece baz oran tahmini kadar ayırım gücü var.
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Risk-Coverage Table */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b101b] border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                  Risk–Kapsama Eğrisi (Seçici Eşikler)
                </div>
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-1.5">Eşik</th>
                      <th className="text-right px-2 py-1.5">Kapsam</th>
                      <th className="text-right px-2 py-1.5">n</th>
                      <th className="text-right px-2 py-1.5">İsabet (Wilson Alt)</th>
                      <th className="text-right px-3 py-1.5">Beklenti R</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {report.riskCoverage.map((pt) => (
                      <tr key={pt.thresholdPct}>
                        <td className="px-3 py-1.5 font-bold">≥%{pt.thresholdPct}</td>
                        <td className="px-2 py-1.5 text-right">%{pt.coveragePct}</td>
                        <td className="px-2 py-1.5 text-right">{pt.signals}</td>
                        <td className="px-2 py-1.5 text-right">%{pt.winRatePct} (Alt %{pt.wilsonLowPct})</td>
                        <td className={`px-3 py-1.5 text-right font-bold ${pt.expectancyR > 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {pt.expectancyR >= 0 ? '+' : ''}
                          {pt.expectancyR.toFixed(3)}R
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Learned vs Prior Weights with Class A/B/C tagging */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b101b] border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                  Katman Ağırlıkları ({report.usingEqualWeightBaseline ? 'Eşit/Öncül Güvenli Dönüş' : 'OOS Lojistik Stacker'})
                </div>
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-1.5">Katman (Veri Sınıfı)</th>
                      <th className="text-right px-2 py-1.5">Öncül</th>
                      <th className="text-right px-2 py-1.5">Öğrenilen</th>
                      <th className="text-right px-3 py-1.5">Durum</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {report.learnedWeights.map((w) => (
                      <tr key={w.key}>
                        <td className="px-3 py-1.5">
                          <span className="font-bold">{w.label}</span>
                          <span className="text-[10px] text-slate-400"> · {w.dataClass}</span>
                        </td>
                        <td className="px-2 py-1.5 text-right">{w.priorWeight}</td>
                        <td className="px-2 py-1.5 text-right font-bold">{w.learnedWeight}</td>
                        <td className="px-3 py-1.5 text-right text-slate-500">{w.learned ? 'Öğrenildi' : 'Sabit'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Conditional Lift & Veto Validation */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b101b] border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                  Koşullu Lift Tablosu (FDR Kontrollü)
                </div>
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-1.5">Bileşen</th>
                      <th className="text-right px-2 py-1.5">n</th>
                      <th className="text-right px-2 py-1.5">Lift R</th>
                      <th className="text-right px-3 py-1.5">FDR q</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {report.conditionalLifts.map((row) => (
                      <tr key={row.featureName}>
                        <td className="px-3 py-1.5">{row.featureName}</td>
                        <td className="px-2 py-1.5 text-right">{row.nTriggered}</td>
                        <td className={`px-2 py-1.5 text-right font-bold ${row.liftR > 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {row.liftR >= 0 ? '+' : ''}
                          {row.liftR.toFixed(3)}R
                        </td>
                        <td className="px-3 py-1.5 text-right">{row.fdrQValue.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b101b] border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                  Veto Kuralı Doğrulayıcı (OOS)
                </div>
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-1.5">Veto Kuralı</th>
                      <th className="text-right px-2 py-1.5">Veto Edilen R</th>
                      <th className="text-right px-2 py-1.5">Geçen R</th>
                      <th className="text-right px-3 py-1.5">Mod</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {report.vetoValidation.map((v) => (
                      <tr key={v.code}>
                        <td className="px-3 py-1.5">{v.label}</td>
                        <td className="px-2 py-1.5 text-right">{v.vetoedExpectancyR.toFixed(3)}R</td>
                        <td className="px-2 py-1.5 text-right">{v.passedExpectancyR.toFixed(3)}R</td>
                        <td className={`px-3 py-1.5 text-right font-semibold ${v.effective ? 'text-emerald-500' : 'text-amber-500'}`}>
                          {v.mode}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: OOS LEDGER, EQUITY CURVE & DRIFT KILL-SWITCH */}
        {report && activeTab === 'OOS_DRIFT' && (
          <div className="space-y-4">
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] text-xs font-mono tabular-nums flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold">Rejim & Kayma İzleme (Kill-Switch): </span>
                <span className={report.drift.killSwitchTriggered ? 'text-rose-500 font-bold' : 'text-emerald-500 font-bold'}>
                  {report.drift.killSwitchTriggered ? 'BOZULDU (Otomatik Devre Kesici)' : 'Normal'}
                </span>
              </div>
              <div className="text-slate-500">
                PSI: {report.drift.psi.toFixed(3)} · CUSUM: {report.drift.cusumStat.toFixed(2)} · Son-30 CI Alt:{' '}
                {report.drift.rolling30ExpectancyLowerR !== null ? `${report.drift.rolling30ExpectancyLowerR}R` : '—'}
              </div>
            </div>

            {/* Equity SVG */}
            {report.equityCurveR.length >= 2 && (
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#080c15]">
                <div className="text-xs font-mono font-bold mb-2 text-slate-700 dark:text-slate-200">
                  OOS Kümülatif Net R Eğrisi ({report.oosTrades.length} işlem)
                </div>
                <svg viewBox="0 0 600 110" className="w-full h-28" preserveAspectRatio="none">
                  {(() => {
                    const pts = report.equityCurveR;
                    const vals = pts.map((p) => p.cumR);
                    const minV = Math.min(0, ...vals);
                    const maxV = Math.max(0.5, ...vals);
                    const span = Math.max(0.5, maxV - minV);
                    const zeroY = 100 - ((0 - minV) / span) * 90;
                    const poly = pts
                      .map((p, i) => {
                        const x = (i / (pts.length - 1)) * 600;
                        const y = 100 - ((p.cumR - minV) / span) * 90;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ');
                    return (
                      <>
                        <line x1="0" y1={zeroY} x2="600" y2={zeroY} stroke="currentColor" strokeOpacity="0.2" strokeDasharray="3 3" />
                        <polyline
                          fill="none"
                          stroke={report.totalNetR >= 0 ? '#10b981' : '#f43f5e'}
                          strokeWidth="2"
                          points={poly}
                        />
                      </>
                    );
                  })()}
                </svg>
              </div>
            )}

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-[11px] font-mono tabular-nums whitespace-nowrap">
                <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-3 py-1.5">Token · TF</th>
                    <th className="text-left px-2 py-1.5">Aile / Yön</th>
                    <th className="text-left px-2 py-1.5">Giriş Zamanı</th>
                    <th className="text-right px-2 py-1.5">Maliyet R</th>
                    <th className="text-right px-2 py-1.5">Olasılık (Kal)</th>
                    <th className="text-right px-2 py-1.5">Sonuç</th>
                    <th className="text-right px-3 py-1.5">Net R</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {report.oosTrades.slice(-30).reverse().map((tr) => (
                    <tr key={tr.id}>
                      <td className="px-3 py-1.5 font-semibold">{tr.token} · {tr.tf}</td>
                      <td className="px-2 py-1.5">
                        {tr.family} ·{' '}
                        <span className={tr.side === 'AL' ? 'text-emerald-500' : 'text-rose-500'}>
                          {tr.side}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-slate-500">{formatShortDateTime(tr.entryTs)}</td>
                      <td className="px-2 py-1.5 text-right">{tr.costR.toFixed(3)}R</td>
                      <td className="px-2 py-1.5 text-right">%{(tr.pCal * 100).toFixed(1)}</td>
                      <td className="px-2 py-1.5 text-right">{tr.outcome}</td>
                      <td className={`px-3 py-1.5 text-right font-bold ${(tr.rNet ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {(tr.rNet ?? 0) >= 0 ? '+' : ''}
                        {(tr.rNet ?? 0).toFixed(3)}R
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 5: COMPONENT INVENTORY & BATCH VS INCREMENTAL REPAINT AUDIT */}
        {activeTab === 'ENVANTER' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
              <div>
                Sistem İndikatörleri ({SYSTEM_INDICATOR_INVENTORY.length} bileşen) · K1–K5 Envanteri:{' '}
                {inventorySummary.available}/{inventorySummary.total} Mevcut, {inventorySummary.partial} Kısmi
              </div>
              <button
                type="button"
                onClick={handleRunRepaintAudit}
                className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-bold cursor-pointer"
              >
                Toplu vs Bar-Bar Repaint Denetimi (T4)
              </button>
            </div>

            {repaintAuditRows && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left px-3 py-1.5">Gösterge / Motor</th>
                      <th className="text-right px-2 py-1.5">Maks Fark</th>
                      <th className="text-right px-3 py-1.5">Sonuç</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {repaintAuditRows.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-1.5 font-semibold">{row.name}</td>
                        <td className="px-2 py-1.5 text-right">{row.maxBatchVsBarDiff}</td>
                        <td className={`px-3 py-1.5 text-right font-bold ${row.repaintStatus === 'REPAINT_TESPİT' ? 'text-rose-500' : 'text-emerald-500'}`}>
                          {row.repaintStatus === 'TEMİZ' ? 'GEÇTİ (0 Repaint)' : row.repaintStatus === 'CANLI_SINIRLI' ? 'CANLI / SINIRLI' : 'FARK VAR'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-[11px] font-mono">
                <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-3 py-1.5">Kombo</th>
                    <th className="text-left px-2 py-1.5">Aile</th>
                    <th className="text-left px-2 py-1.5">Bileşen</th>
                    <th className="text-left px-2 py-1.5">Dosya / Fonksiyon</th>
                    <th className="text-right px-3 py-1.5">Durum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {COMBO_COMPONENT_INVENTORY.map((item, idx) => (
                    <tr key={`${item.combo}-${idx}`}>
                      <td className="px-3 py-1.5 font-bold">{item.combo}</td>
                      <td className="px-2 py-1.5">{item.family}</td>
                      <td className="px-2 py-1.5 font-semibold text-slate-800 dark:text-slate-100">{item.componentName}</td>
                      <td className="px-2 py-1.5 text-slate-500">{item.file} → {item.exportedSymbol}</td>
                      <td className={`px-3 py-1.5 text-right font-semibold ${item.status === 'MEVCUT' ? 'text-emerald-500' : 'text-amber-500'}`}>
                        {item.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Mandatory Footer Disclaimer */}
      <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
        Yatırım tavsiyesi değildir. Geçmiş performans gelecek sonucu garanti etmez.
      </div>
    </section>
  );
};
