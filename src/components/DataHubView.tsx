import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  Candle,
  ChartVisionResult,
  CrossVenueComparison,
  DataBrainCandle,
  DataBrainProviderHealth,
  DatasetManifestRecord,
  MacroData,
  SignalAssessment,
  Timeframe,
} from '../types/nexus';
import {
  analyzeChartScreenshotClient,
  fetchAuxiliarySeriesClient,
  fetchCrossVenueCheck,
  fetchDataBrainHealth,
  importCsvDatasetClient,
  ingestDatasetClient,
  listDatasetsClient,
  loadDatasetClient,
} from '../services/marketData';
import { formatPrice } from '../utils/format';
import { TradingViewWidget } from './TradingViewWidget';

interface DataHubViewProps {
  symbol: string;
  timeframe: Timeframe;
  theme: 'dark' | 'light';
  candles: Candle[];
  assessment: SignalAssessment | null;
  macro?: MacroData | null;
  onOpenChartTab?: () => void;
  onApplyDatasetCandles?: (candles: Candle[], label: string) => void;
}

type HubSection = 'BRAIN' | 'DATASET' | 'OMEGA' | 'TRADINGVIEW';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

function getDefaultPrevMonth(): string {
  const now = new Date();
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
}

export const DataHubView: React.FC<DataHubViewProps> = ({
  symbol,
  timeframe,
  theme,
  candles,
  assessment,
  macro,
  onOpenChartTab,
  onApplyDatasetCandles,
}) => {
  const [section, setSection] = useState<HubSection>('BRAIN');
  const [showGuide, setShowGuide] = useState<boolean>(true);

  // NX-DATA BRAIN State
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [freeOnly, setFreeOnly] = useState(true);
  const [providers, setProviders] = useState<DataBrainProviderHealth[]>([]);
  const [wsConfig, setWsConfig] = useState<{
    futuresPublic: string;
    futuresMarket: string;
    futuresPrivateOrderNote: string;
    spotStream: string;
    ruleSummary: string;
  } | null>(null);
  const [crossVenue, setCrossVenue] = useState<CrossVenueComparison | null>(null);
  const [crossLoading, setCrossLoading] = useState(false);
  const [crossError, setCrossError] = useState<string | null>(null);
  const [auxSeriesId, setAuxSeriesId] = useState<string>('fear_greed');
  const [auxSeriesData, setAuxSeriesData] = useState<{
    source: string;
    points: { timeMs: number; value: number; label?: string }[];
    meta: Record<string, unknown>;
  } | null>(null);
  const [auxError, setAuxError] = useState<string | null>(null);
  const [auxLoading, setAuxLoading] = useState(false);

  // NEXUS DATASET LAB State
  const [dsSymbol, setDsSymbol] = useState<string>(symbol);
  const [dsTf, setDsTf] = useState<Timeframe>(timeframe);
  const [dsMonth, setDsMonth] = useState<string>(() => getDefaultPrevMonth());
  const [dsMode, setDsMode] = useState<'ARCHIVE_ZIP' | 'REST_PAGINATED'>('REST_PAGINATED');
  const [dsMarket, setDsMarket] = useState<'futures_um' | 'spot'>('futures_um');
  const [dsLoading, setDsLoading] = useState(false);
  const [dsError, setDsError] = useState<string | null>(null);
  const [manifests, setManifests] = useState<DatasetManifestRecord[]>([]);
  const [activeDataset, setActiveDataset] = useState<{
    manifest: DatasetManifestRecord;
    candles: DataBrainCandle[];
  } | null>(null);

  // Chart Vision State
  const [visionLoading, setVisionLoading] = useState(false);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [visionResult, setVisionResult] = useState<ChartVisionResult | null>(null);
  const [visionPreviewUrl, setVisionPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    setDsSymbol(symbol);
    setDsTf(timeframe);
  }, [symbol, timeframe]);

  const loadHealthAndCross = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    setCrossLoading(true);
    setCrossError(null);

    const [hRes, cRes] = await Promise.allSettled([
      fetchDataBrainHealth(),
      fetchCrossVenueCheck(symbol, timeframe),
    ]);

    if (hRes.status === 'fulfilled') {
      setFreeOnly(hRes.value.freeOnly);
      setProviders(hRes.value.providers);
      setWsConfig(hRes.value.wsConfig);
    } else {
      setHealthError(hRes.reason instanceof Error ? hRes.reason.message : 'Kaynak kontrolü başarısız');
    }
    setHealthLoading(false);

    if (cRes.status === 'fulfilled') {
      setCrossVenue(cRes.value);
    } else {
      setCrossError(cRes.reason instanceof Error ? cRes.reason.message : 'Çapraz borsa kontrolü başarısız');
    }
    setCrossLoading(false);
  }, [symbol, timeframe]);

  const refreshDatasets = useCallback(async () => {
    try {
      const list = await listDatasetsClient();
      setManifests(list);
    } catch {
      // ignore initial list failure
    }
  }, []);

  useEffect(() => {
    void loadHealthAndCross();
    void refreshDatasets();
  }, [loadHealthAndCross, refreshDatasets]);

  const handleLoadAuxSeries = async (id: string) => {
    setAuxSeriesId(id);
    setAuxLoading(true);
    setAuxError(null);
    try {
      const res = await fetchAuxiliarySeriesClient(id);
      setAuxSeriesData({ source: res.source, points: res.points, meta: res.meta });
    } catch (err) {
      setAuxError(err instanceof Error ? err.message : 'Makro seri alınamadı');
      setAuxSeriesData(null);
    } finally {
      setAuxLoading(false);
    }
  };

  const handleIngestDataset = async () => {
    setDsLoading(true);
    setDsError(null);
    try {
      const res = await ingestDatasetClient({
        symbol: dsSymbol.trim().toUpperCase(),
        timeframe: dsTf,
        month: dsMode === 'ARCHIVE_ZIP' ? dsMonth : undefined,
        mode: dsMode,
        market: dsMarket,
        bars: 1000,
      });
      setActiveDataset(res);
      await refreshDatasets();
    } catch (err) {
      setDsError(err instanceof Error ? err.message : 'Veri seti alınamadı');
    } finally {
      setDsLoading(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDsLoading(true);
    setDsError(null);
    try {
      const text = await file.text();
      const res = await importCsvDatasetClient({
        symbol: dsSymbol.trim().toUpperCase(),
        timeframe: dsTf,
        csvText: text,
        label: file.name.slice(0, 48),
      });
      setActiveDataset(res);
      await refreshDatasets();
    } catch (err) {
      setDsError(err instanceof Error ? err.message : 'CSV doğrulanamadı');
    } finally {
      setDsLoading(false);
      e.target.value = '';
    }
  };

  const handleSelectManifest = async (id: string) => {
    setDsLoading(true);
    setDsError(null);
    try {
      const loaded = await loadDatasetClient(id);
      setActiveDataset(loaded);
    } catch (err) {
      setDsError(err instanceof Error ? err.message : 'Veri seti açılamadı');
    } finally {
      setDsLoading(false);
    }
  };

  const handleExportDataset = (format: 'csv' | 'json') => {
    if (!activeDataset) return;
    let content = '';
    let mime = 'text/csv;charset=utf-8';
    const ext = format;
    if (format === 'json') {
      mime = 'application/json;charset=utf-8';
      content = JSON.stringify(
        { manifest: activeDataset.manifest, candles: activeDataset.candles },
        null,
        2
      );
    } else {
      const header = 'open_ms,close_ms,open,high,low,close,base_volume,quote_volume,taker_buy_base,closed,source';
      const rows = activeDataset.candles.map((c) =>
        [
          c.openMs,
          c.closeMs,
          c.open,
          c.high,
          c.low,
          c.close,
          c.baseVolume,
          c.quoteVolume ?? '',
          c.takerBuyBase ?? '',
          c.closed,
          c.source,
        ].join(',')
      );
      content = [header, ...rows].join('\n');
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeDataset.manifest.symbol}_${activeDataset.manifest.timeframe}_${activeDataset.manifest.month}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyToBacktestOrChart = () => {
    if (!activeDataset || !onApplyDatasetCandles) return;
    const converted: Candle[] = activeDataset.candles.map((c) => ({
      time: Math.floor(c.openMs / 1000),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.baseVolume,
      quoteVolume: c.quoteVolume ?? undefined,
      takerBuyBaseVolume: c.takerBuyBase ?? undefined,
      hasRealTakerFlow: c.takerBuyBase !== null,
      isClosed: c.closed,
    }));
    onApplyDatasetCandles(
      converted,
      `${activeDataset.manifest.symbol} ${activeDataset.manifest.timeframe} (${activeDataset.manifest.month})`
    );
  };

  const handleChartScreenshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVisionError(null);
    setVisionResult(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setVisionError('Yalnızca PNG, JPEG veya WEBP grafik görselleri desteklenir.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setVisionError('Görsel boyutu 4 MB sınırını aşamaz.');
      return;
    }
    setVisionLoading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Dosya okunamadı'));
        reader.readAsDataURL(file);
      });
      setVisionPreviewUrl(dataUrl);
      const base64Data = dataUrl.split(',')[1] || '';
      const res = await analyzeChartScreenshotClient({
        mimeType: file.type as 'image/png' | 'image/jpeg' | 'image/webp',
        base64Data,
        symbolHint: symbol,
        timeframeHint: timeframe,
      });
      setVisionResult(res);
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : 'Görsel analiz başarısız');
    } finally {
      setVisionLoading(false);
      e.target.value = '';
    }
  };

  const nxOmega = assessment?.nxOmega;
  const closedCount = useMemo(() => candles.filter((c) => c.isClosed).length, [candles]);

  return (
    <div className="space-y-4">
      {/* Header & Section Switcher */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            Veri Merkezi &amp; NX-OMEGA Çekirdeği
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Aktif Sembol: {symbol}</span>
            <span aria-hidden="true">·</span>
            <span>Periyot: {timeframe.toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>Kapalı Mum: {closedCount}</span>
            <span aria-hidden="true">·</span>
            <span>Politika: {freeOnly ? 'Ücretsiz Açık Kaynak Modu' : 'Genişletilmiş'}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0b101b] border border-slate-200 dark:border-slate-800">
          {(
            [
              { key: 'BRAIN', label: 'NX-DATA BRAIN', icon: Activity },
              { key: 'DATASET', label: 'Dataset Lab', icon: Database },
              { key: 'OMEGA', label: 'Mum DNA & Tuzak', icon: ShieldCheck },
              { key: 'TRADINGVIEW', label: 'TradingView Mod B', icon: Eye },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSection(item.key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-[#152036] text-sky-600 dark:text-sky-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Decision Synthesis + Workflow Guidance */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Canlı Karar Özeti &amp; Yönlendirme Zinciri ({symbol} · {timeframe})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Veri Merkezi doğrudan emir üretmez; önce kaynak kalitesini ve piyasa yönünü doğrular, ardından kapalı mumlardan AL/SAT ve ERKEN AL çıkarımını besler.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              {showGuide ? 'Rehberi Gizle' : 'Nasıl Yönlendirir?'}
            </button>
            {onOpenChartTab && (
              <button
                type="button"
                onClick={onOpenChartTab}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Mod A Grafik &amp; İndikatörler</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* 4 Live Decision Readouts */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs border-t border-slate-100 dark:border-slate-800 pt-3">
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              1. Net İşlem Kararı (AL / SAT)
            </div>
            <div
              className={`text-sm font-bold font-mono tabular-nums ${
                assessment?.simpleVerdict.action === 'AL'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : assessment?.simpleVerdict.action === 'SAT'
                  ? 'text-rose-500'
                  : 'text-slate-800 dark:text-slate-100'
              }`}
            >
              {assessment ? `${assessment.simpleVerdict.badgeText} · ${assessment.simpleVerdict.confidenceLabel}` : 'Hesaplanıyor'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {assessment?.tradePlan.direction && assessment.tradePlan.direction !== 'BEKLE'
                ? `Plan: ${assessment.tradePlan.direction} · R:R ${assessment.tradePlan.riskReward.toFixed(2)}`
                : 'Kapalı mum ve R:R kapıları bekleniyor'}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              2. Piyasa Yönü &amp; Makro Rejim
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">
              {assessment?.directionalEvidence?.dominantDirection ?? assessment?.regime ?? 'VERİ BEKLENİYOR'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {assessment?.htfAlignmentLabel || 'Üst zaman dilimi kontrol ediliyor'}
              {macro?.intelligence?.marketTone ? ` · Makro: ${macro.intelligence.marketTone}` : ''}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              3. Erken Al / Tuzak Durumu
            </div>
            <div
              className={`text-sm font-bold font-mono tabular-nums ${
                assessment?.radarLabel === 'ERKEN AL'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : assessment?.radarLabel === 'ERKEN SAT'
                  ? 'text-rose-500'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {assessment?.radarLabel && assessment.radarLabel !== 'YOK'
                ? `${assessment.radarLabel} · ${nxOmega?.stateLabel ?? ''}`
                : nxOmega?.stateLabel ?? 'Sinyal Yok'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {nxOmega
                ? `Tuzak Riski: ${nxOmega.trapShield.trapRiskScore}/100 · ${nxOmega.trapShield.chaseVeto ? 'Kovalama Veto' : 'Kovalama Temiz'}`
                : assessment?.radarStatusText || 'Mum DNA analizi bekleniyor'}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              4. Borsa &amp; Veri Sağlığı
            </div>
            <div
              className={`text-sm font-bold font-mono tabular-nums ${
                crossVenue?.sanityStatus === 'UYUMLU'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : crossVenue?.sanityStatus === 'SAPMA_VAR'
                  ? 'text-amber-500'
                  : 'text-slate-800 dark:text-slate-100'
              }`}
            >
              {crossVenue ? `${crossVenue.sanityStatus} (${crossVenue.maxDivergenceBps ?? 0} bps)` : 'Denetleniyor'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {assessment?.directionalEvidence?.guidanceAction ||
                'Çapraz borsa ve kapalı mum uyumu doğrulandıktan sonra sinyal kilitlenir.'}
            </div>
          </div>
        </div>

        {/* 4-Step Actionable Explanation */}
        {showGuide && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 border-t border-slate-100 dark:border-slate-800 pt-3 text-xs">
            <button
              type="button"
              onClick={() => setSection('BRAIN')}
              className={`text-left rounded-lg border p-3 space-y-1 transition-colors cursor-pointer ${
                section === 'BRAIN'
                  ? 'border-sky-500/60 bg-sky-500/5'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="font-bold text-slate-900 dark:text-white">
                01. NX-DATA BRAIN · Yön &amp; Güvenlik
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                Binance, Bybit, OKX ve Coinbase kapanışlarını kıyaslayıp tek borsada oluşan sahte iğneleri eler; Fear&amp;Greed, DVOL ve Stablecoin arzı ile piyasa yönünü kurar.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSection('DATASET')}
              className={`text-left rounded-lg border p-3 space-y-1 transition-colors cursor-pointer ${
                section === 'DATASET'
                  ? 'border-sky-500/60 bg-sky-500/5'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="font-bold text-slate-900 dark:text-white">
                02. Dataset Lab · Geçmiş Doğrulama
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                Binance Vision SHA-256 arşivini veya kendi CSV verinizi indirip boşluksuz denetler; tek tıkla Grafik ve Kalibrasyon sekmesine aktararak geçmiş başarıyı test eder.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSection('OMEGA')}
              className={`text-left rounded-lg border p-3 space-y-1 transition-colors cursor-pointer ${
                section === 'OMEGA'
                  ? 'border-sky-500/60 bg-sky-500/5'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="font-bold text-slate-900 dark:text-white">
                03. Mum DNA · ERKEN AL &amp; Veto
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                Son kapanmış mumun gövde/fitil yapısını, taker alıcı baskısını ve 3–21 bar akışını ölçerek tepeden kovalamayı veto eder; dip dönüşte erken AL adayını ayırır.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSection('TRADINGVIEW')}
              className={`text-left rounded-lg border p-3 space-y-1 transition-colors cursor-pointer ${
                section === 'TRADINGVIEW'
                  ? 'border-sky-500/60 bg-sky-500/5'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="font-bold text-slate-900 dark:text-white">
                04. TradingView Mod B · Görsel Teyit
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                TradingView üzerinde EMA, Supertrend, RSI ve BTC.D/USDT.D/DXY grafiklerini gösterir. Özel NQ ve ERKEN AL indikatörleri Mod A (Grafik) sekmesinde çalışır.
              </p>
            </button>
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* 1. NX-DATA BRAIN */}
      {/* ===================================================================== */}
      {section === 'BRAIN' && (
        <div className="space-y-4">
          {/* Cross-Venue Sanity Check */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Çapraz Borsa Kapanış Doğrulaması ({symbol} · {timeframe})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Binance Futures, Binance Spot, Bybit, OKX ve Coinbase son kapalı mum fiyat sapmasını karşılaştırır.
                </p>
              </div>
              <button
                type="button"
                onClick={loadHealthAndCross}
                disabled={healthLoading || crossLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${healthLoading || crossLoading ? 'animate-spin' : ''}`} />
                <span>Kaynakları Denetle</span>
              </button>
            </div>

            {crossError ? (
              <div className="text-xs text-rose-500 font-medium">{crossError}</div>
            ) : crossLoading && !crossVenue ? (
              <div className="text-xs font-mono text-slate-500">Çapraz borsa verileri sorgulanıyor...</div>
            ) : crossVenue ? (
              <>
                <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums border-y border-slate-100 dark:border-slate-800 py-2">
                  <span>
                    Medyan Kapanış:{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {crossVenue.medianClose !== null ? `$${formatPrice(crossVenue.medianClose)}` : 'VERİ YOK'}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Maks. Sapma:{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {crossVenue.maxDivergenceBps !== null ? `${crossVenue.maxDivergenceBps} bps` : '—'}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-bold ${
                      crossVenue.sanityStatus === 'UYUMLU'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : crossVenue.sanityStatus === 'SAPMA_VAR'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-500'
                    }`}
                  >
                    Durum: {crossVenue.sanityStatus}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="text-left py-2 pr-3 font-semibold">Borsa / Kaynak</th>
                        <th className="text-right py-2 px-3 font-semibold">Son Kapalı Mum</th>
                        <th className="text-right py-2 px-3 font-semibold">Medyan Fark (bps)</th>
                        <th className="text-right py-2 px-3 font-semibold">Bar Sayısı</th>
                        <th className="text-right py-2 px-3 font-semibold">Gecikme</th>
                        <th className="text-right py-2 pl-3 font-semibold">Durum</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                      {crossVenue.venues.map((v) => (
                        <tr key={v.provider}>
                          <td className="py-2 pr-3 font-sans font-semibold text-slate-800 dark:text-slate-200">
                            {v.label}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {v.lastClose !== null ? `$${formatPrice(v.lastClose)}` : '—'}
                          </td>
                          <td
                            className={`py-2 px-3 text-right ${
                              v.spreadVsMedianBps !== null && Math.abs(v.spreadVsMedianBps) > 25
                                ? 'text-amber-500 font-bold'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {v.spreadVsMedianBps !== null
                              ? `${v.spreadVsMedianBps >= 0 ? '+' : ''}${v.spreadVsMedianBps}`
                              : '—'}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-500">{v.barCount}</td>
                          <td className="py-2 px-3 text-right text-slate-500">
                            {v.latencyMs > 0 ? `${v.latencyMs} ms` : '—'}
                          </td>
                          <td className="py-2 pl-3 text-right">
                            <span
                              title={v.error}
                              className={`font-bold ${
                                v.status === 'OK' ? 'text-emerald-500' : 'text-rose-500'
                              }`}
                            >
                              {v.status === 'OK' ? 'UYUMLU' : 'HATA'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </div>

          {/* Provider Registry & Health Matrix */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Sağlayıcı Kayıt Defteri &amp; Kota Şeffaflığı
                </h2>
                {wsConfig && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{wsConfig.ruleSummary}</p>
                )}
              </div>
              {healthError && <span className="text-xs text-rose-500">{healthError}</span>}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left py-2 pr-3 font-semibold">Sağlayıcı</th>
                    <th className="text-left py-2 px-3 font-semibold">Kategori</th>
                    <th className="text-left py-2 px-3 font-semibold">Ücretsiz Politika &amp; Limit</th>
                    <th className="text-right py-2 px-3 font-semibold">Gecikme</th>
                    <th className="text-right py-2 pl-3 font-semibold">Durum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {providers.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">{p.label}</div>
                        <div className="text-[11px] font-mono text-slate-400 truncate max-w-[260px]">
                          {p.wsEndpoint || p.endpoint}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{p.category}</td>
                      <td className="py-2 px-3">
                        <div className="text-slate-700 dark:text-slate-200">{p.freePolicy}</div>
                        <div className="text-[11px] text-slate-500">{p.rateLimitNote}</div>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                        {p.latencyMs !== null ? `${p.latencyMs} ms` : '—'}
                      </td>
                      <td className="py-2 pl-3 text-right font-mono font-bold">
                        <span
                          title={p.error}
                          className={
                            p.status === 'LIVE'
                              ? 'text-emerald-500'
                              : p.status === 'KEY_REQUIRED'
                              ? 'text-amber-500'
                              : 'text-rose-500'
                          }
                        >
                          {p.status === 'LIVE'
                            ? 'AKTİF'
                            : p.status === 'KEY_REQUIRED'
                            ? 'ANAHTAR GEREKLİ'
                            : 'ERİŞİLEMEDİ'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Auxiliary Macro Series Inspector */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Makro &amp; Opsiyon Seri Sorgulayıcı
              </h2>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'fear_greed', label: 'Fear & Greed' },
                  { id: 'deribit_dvol', label: 'Deribit DVOL' },
                  { id: 'defi_tvl', label: 'DefiLlama TVL' },
                  { id: 'stablecoins', label: 'Stablecoin Arzı' },
                  { id: 'global_market', label: 'CoinGecko Global' },
                  { id: 'fred_dgs10', label: 'FRED 10Y (Ops.)' },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleLoadAuxSeries(s.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      auxSeriesId === s.id && auxSeriesData
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            {auxLoading ? (
              <div className="text-xs font-mono text-slate-500">Seri getiriliyor...</div>
            ) : auxError ? (
              <div className="text-xs text-amber-600 dark:text-amber-400">{auxError}</div>
            ) : auxSeriesData ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums pt-1">
                {auxSeriesData.points.slice(-4).map((pt, i) => (
                  <div
                    key={`${pt.timeMs}-${i}`}
                    className="border-t border-slate-200 dark:border-slate-800 pt-2"
                  >
                    <div className="text-[11px] text-slate-500 font-sans">
                      {pt.label || new Date(pt.timeMs).toLocaleDateString('tr-TR')}
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                      {pt.value >= 1e9
                        ? `$${(pt.value / 1e9).toFixed(2)}B`
                        : pt.value >= 1e6
                        ? `$${(pt.value / 1e6).toFixed(2)}M`
                        : pt.value.toLocaleString('tr-TR', { maximumFractionDigits: 3 })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Canlı değerleri incelemek için yukarıdaki seri düğmelerinden birine tıklayın.
              </p>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 2. NEXUS DATASET LAB */}
      {/* ===================================================================== */}
      {section === 'DATASET' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Tekrarlanabilir Tarihsel Veri Seti İndirme &amp; Denetleme
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Binance Vision aylık ZIP + SHA-256 doğrulaması, sayfalı REST çekimi veya kendi CSV dosyanız ile boşluk/tekrar denetimi yapın.
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <span>CSV İçe Aktar</span>
                <input
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  onChange={handleCsvUpload}
                  className="hidden"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-500">Sembol</label>
                <input
                  type="text"
                  value={dsSymbol}
                  onChange={(e) => setDsSymbol(e.target.value.toUpperCase())}
                  placeholder="BTCUSDT"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-500">Periyot</label>
                <select
                  value={dsTf}
                  onChange={(e) => setDsTf(e.target.value as Timeframe)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] font-mono"
                >
                  {TIMEFRAMES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-500">Piyasa</label>
                <select
                  value={dsMarket}
                  onChange={(e) => setDsMarket(e.target.value as 'futures_um' | 'spot')}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b]"
                >
                  <option value="futures_um">USDT-M Vadeli</option>
                  <option value="spot">Spot</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-500">Kaynak Yöntemi</label>
                <select
                  value={dsMode}
                  onChange={(e) => setDsMode(e.target.value as 'ARCHIVE_ZIP' | 'REST_PAGINATED')}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b]"
                >
                  <option value="REST_PAGINATED">REST 1000 Bar</option>
                  <option value="ARCHIVE_ZIP">Binance Vision ZIP</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-500">Ay (ZIP için)</label>
                <input
                  type="text"
                  value={dsMonth}
                  disabled={dsMode !== 'ARCHIVE_ZIP'}
                  onChange={(e) => setDsMonth(e.target.value)}
                  placeholder="2026-10"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101b] font-mono disabled:opacity-50"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleIngestDataset}
                  disabled={dsLoading}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>{dsLoading ? 'Alınıyor...' : 'Veri Seti Al'}</span>
                </button>
              </div>
            </div>

            {dsError && <div className="text-xs text-rose-500 font-medium">{dsError}</div>}
          </div>

          {/* Active Dataset Audit + Export */}
          {activeDataset && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {activeDataset.manifest.symbol} · {activeDataset.manifest.timeframe} ·{' '}
                    {activeDataset.manifest.month}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 mt-0.5">
                    <span>SHA-256: {activeDataset.manifest.sha256.slice(0, 16)}…</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        activeDataset.manifest.checksumVerified ? 'text-emerald-500 font-bold' : 'text-amber-500'
                      }
                    >
                      {activeDataset.manifest.checksumVerified ? 'Sağlama Doğrulandı' : 'Checksum Yok'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onApplyDatasetCandles && (
                    <button
                      type="button"
                      onClick={handleApplyToBacktestOrChart}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Grafik &amp; Backtest’e Aktar</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleExportDataset('csv')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV İndir</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportDataset('json')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>JSON İndir</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums border-t border-slate-100 dark:border-slate-800 pt-3">
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Toplam Mum</div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    {activeDataset.manifest.audit.barCount}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Kapsama Oranı</div>
                  <div className="font-bold text-emerald-500">
                    %{activeDataset.manifest.audit.coveragePct}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Eksik Boşluk</div>
                  <div
                    className={`font-bold ${
                      activeDataset.manifest.audit.missingGaps > 0 ? 'text-amber-500' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {activeDataset.manifest.audit.missingGaps}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Tekrarlanan Mum</div>
                  <div className="font-bold">{activeDataset.manifest.audit.duplicateBars}</div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Sıfır Hacimli Bar</div>
                  <div className="font-bold">{activeDataset.manifest.audit.zeroVolumeBars}</div>
                </div>
              </div>
            </div>
          )}

          {/* Stored Manifests List */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Kayıtlı Veri Seti Manifestoları ({manifests.length})
            </h3>
            {manifests.length === 0 ? (
              <p className="text-xs text-slate-500">
                Henüz kaydedilmiş bir veri seti yok. Yukarıdan arşiv indirin veya CSV yükleyin.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="text-left py-2 pr-3 font-semibold">Sembol / Periyot</th>
                      <th className="text-left py-2 px-3 font-semibold">Tür</th>
                      <th className="text-right py-2 px-3 font-semibold">Mum</th>
                      <th className="text-right py-2 px-3 font-semibold">Kapsama</th>
                      <th className="text-right py-2 pl-3 font-semibold">İşlem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                    {manifests.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2 pr-3 font-sans font-semibold text-slate-800 dark:text-slate-200">
                          {m.symbol} · {m.timeframe} · {m.month}
                        </td>
                        <td className="py-2 px-3 font-sans text-slate-500">{m.kind}</td>
                        <td className="py-2 px-3 text-right">{m.audit.barCount}</td>
                        <td className="py-2 px-3 text-right text-emerald-500">%{m.audit.coveragePct}</td>
                        <td className="py-2 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleSelectManifest(m.id)}
                            className="text-sky-500 hover:underline font-sans font-semibold cursor-pointer"
                          >
                            İncele
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 3. NX-CANDLE DNA & GRAFİK OKUMA */}
      {/* ===================================================================== */}
      {section === 'OMEGA' && (
        <div className="space-y-4">
          {!nxOmega ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-6 text-xs text-slate-500">
              NX-OMEGA analizi için aktif grafik verisi bekleniyor.
            </div>
          ) : (
            <>
              {/* Deterministic Chart Read + State Verdict */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {symbol} ({timeframe}) · Kapalı Mum Deterministik Karar Makinesi
                    </div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Durum: {nxOmega.stateLabel}
                    </h2>
                  </div>

                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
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
                    <span>
                      Veri Kapsamı: <strong>%{nxOmega.decisionCoveragePct}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      CUSUM:{' '}
                      <strong>
                        {nxOmega.cusumEvent === 'UP_SHIFT'
                          ? 'YUKARI KAYMA'
                          : nxOmega.cusumEvent === 'DOWN_SHIFT'
                          ? 'AŞAĞI KAYMA'
                          : 'DENGELİ'}
                      </strong>
                    </span>
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed border-y border-slate-100 dark:border-slate-800 py-3">
                  {nxOmega.chartReadNarrative}
                </p>

                {/* Candle DNA Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">Mum Anatomisi</div>
                    <div className="font-bold font-sans text-slate-900 dark:text-white mt-0.5">
                      {nxOmega.candleDna.label}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">Gövde / Fitil</div>
                    <div className="font-bold mt-0.5">
                      %{nxOmega.candleDna.bodyPct} / Ü:%{nxOmega.candleDna.upperWickPct} · A:%
                      {nxOmega.candleDna.lowerWickPct}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">Kapanış Konumu</div>
                    <div className="font-bold mt-0.5">{nxOmega.candleDna.closePos}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">Bar / ATR Oranı</div>
                    <div className="font-bold mt-0.5">{nxOmega.candleDna.rangeAtr} ATR</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">Hacim / Ort(20)</div>
                    <div className="font-bold mt-0.5">{nxOmega.candleDna.volumeRatio}x</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-slate-500">Taker Alıcı Payı</div>
                    <div className="font-bold mt-0.5">
                      {nxOmega.candleDna.takerBuyRatio !== null
                        ? `%${Math.round(nxOmega.candleDna.takerBuyRatio * 100)}`
                        : 'VERİ YOK'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Multi-bar Sequences & Trap Shield */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Çoklu Mum Dizi Okuması (3 / 5 / 8 / 13 / 21)
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="text-left py-1.5 font-semibold">Pencere</th>
                          <th className="text-right py-1.5 font-semibold">Net %</th>
                          <th className="text-right py-1.5 font-semibold">Örtüşme</th>
                          <th className="text-right py-1.5 font-semibold">ER</th>
                          <th className="text-right py-1.5 font-semibold">Akış Teşhisi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                        {nxOmega.sequences.map((seq) => (
                          <tr key={seq.bars}>
                            <td className="py-1.5 font-semibold">{seq.bars} Bar</td>
                            <td
                              className={`py-1.5 text-right ${
                                seq.netReturnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                              }`}
                            >
                              {seq.netReturnPct >= 0 ? '+' : ''}
                              {seq.netReturnPct}%
                            </td>
                            <td className="py-1.5 text-right">{Math.round(seq.overlapRatio * 100)}%</td>
                            <td className="py-1.5 text-right">{seq.efficiencyRatio}</td>
                            <td className="py-1.5 text-right font-sans font-semibold text-slate-700 dark:text-slate-200">
                              {seq.flowDiagnosis}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Tuzak Kalkanı &amp; İptal Koşulları
                    </h3>
                    <span className="text-xs font-mono font-bold text-slate-500">
                      {nxOmega.trapShield.chaseVeto ? 'KOVALAMA VETO' : 'KOVALAMA TEMİZ'}
                    </span>
                  </div>

                  {nxOmega.trapShield.flags.length === 0 ? (
                    <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Aktif tuzak, aşırı uzama veya sahte 2-mum uyarısı tespit edilmedi.</span>
                    </div>
                  ) : (
                    <ul className="space-y-1.5 text-xs text-amber-600 dark:text-amber-400">
                      {nxOmega.trapShield.flags.map((f) => (
                        <li key={f} className="flex items-start gap-1.5">
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="border-t border-slate-100 dark:border-slate-800 pt-2.5 space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500">İptal Kuralları &amp; Formasyonlar</div>
                    {nxOmega.invalidations.map((inv) => (
                      <div key={inv} className="text-xs text-slate-700 dark:text-slate-300">
                        • {inv}
                      </div>
                    ))}
                    {nxOmega.patterns.length > 0 && (
                      <div className="text-xs text-slate-500 pt-1">
                        Son formasyonlar:{' '}
                        {nxOmega.patterns
                          .slice(0, 3)
                          .map((p) => `${p.name} (${p.barsAgo === 0 ? 'güncel' : `${p.barsAgo}b`})`)
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Optional Chart Screenshot Multimodal Vision Reader */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Grafik Ekran Görüntüsü Okuyucu (Opsiyonel Görsel Yardımcı)
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Sadece yapısal yorum üretir; piksellerden sayısal AL/SAT emri veya backtest çıkarmaz.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{visionLoading ? 'Okunuyor...' : 'Grafik Görseli Yükle'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleChartScreenshotUpload}
                      disabled={visionLoading}
                      className="hidden"
                    />
                  </label>
                </div>

                {visionError && <div className="text-xs text-rose-500">{visionError}</div>}

                {visionResult && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-100 dark:border-slate-800 pt-3">
                    {visionPreviewUrl && (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-950">
                        <img
                          src={visionPreviewUrl}
                          alt="Yüklenen grafik ekran görüntüsü"
                          className="w-full h-44 object-contain"
                        />
                      </div>
                    )}
                    <div className="md:col-span-2 space-y-2 text-xs">
                      <div className="flex items-center gap-1.5 font-bold text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{visionResult.warningBanner}</span>
                      </div>
                      <div className="text-slate-700 dark:text-slate-200">
                        <strong>Görsel Trend:</strong> {visionResult.visualTrend} ·{' '}
                        <strong>Formasyon:</strong> {visionResult.candlePatternVisual}
                      </div>
                      {visionResult.visibleLevels.length > 0 && (
                        <div className="text-slate-600 dark:text-slate-300">
                          <strong>Görünen Seviyeler:</strong> {visionResult.visibleLevels.join(' · ')}
                        </div>
                      )}
                      {visionResult.notes.map((n, i) => (
                        <div key={i} className="text-slate-600 dark:text-slate-300">
                          • {n}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* 4. TRADINGVIEW MOD B */}
      {/* ===================================================================== */}
      {section === 'TRADINGVIEW' && (
        <TradingViewWidget
          symbol={symbol}
          timeframe={timeframe}
          theme={theme}
          height={560}
          onOpenNexusChart={onOpenChartTab}
        />
      )}
    </div>
  );
};
