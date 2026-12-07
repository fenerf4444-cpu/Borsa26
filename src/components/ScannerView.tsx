import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, RefreshCw, Search, Star, Table, LayoutGrid } from 'lucide-react';
import { MacroData, ScannerCoinRow } from '../types/nexus';
import { ScannerFilterState } from '../utils/storage';
import { formatPct, formatPrice, formatTimeAgo } from '../utils/format';
import { CoinLogo } from './CoinLogo';

interface ScannerViewProps {
  rows: ScannerCoinRow[];
  lastScanAt: number | null;
  scanProgress: { running: boolean; done: number; total: number; currentSymbol: string };
  onStartScan: () => void;
  filters: ScannerFilterState;
  onUpdateFilters: (next: ScannerFilterState) => void;
  watchlist: string[];
  onToggleWatchlist: (symbol: string) => void;
  onOpenCoin: (symbol: string) => void;
  macro?: MacroData | null;
}

type SortKey =
  | 'symbol'
  | 'price'
  | 'change24h'
  | 'signalRank'
  | 'primaryScore'
  | 'confidence'
  | 'tfAlignmentScore'
  | 'rsi'
  | 'stochK'
  | 'adx'
  | 'atrPct'
  | 'rvol'
  | 'riskReward'
  | 'tfBullCount'
  | 'bub3Value'
  | 'momentumCombo'
  | 'patternRank'
  | 'entryQualityRank';

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'primaryScore', label: 'Skor' },
  { key: 'confidence', label: 'Güven' },
  { key: 'signalRank', label: 'Sinyal' },
  { key: 'tfAlignmentScore', label: 'TF Uyum' },
  { key: 'change24h', label: '24s %' },
  { key: 'price', label: 'Fiyat' },
  { key: 'riskReward', label: 'R:R' },
  { key: 'rsi', label: 'RSI' },
  { key: 'adx', label: 'ADX' },
  { key: 'rvol', label: 'RVOL' },
  { key: 'symbol', label: 'Coin (A-Z)' },
];

const PRESETS: { key: ScannerFilterState['preset']; label: string }[] = [
  { key: 'STRONG_BUY', label: 'En güçlü AL' },
  { key: 'STRONG_SELL', label: 'En güçlü SAT' },
  { key: 'LATEST_CONFIRMED', label: 'En yeni teyit' },
  { key: 'HIGHEST_RR', label: 'En yüksek R:R' },
  { key: 'HIGHEST_ALIGNMENT', label: 'En yüksek TF uyumu' },
  { key: 'DIP_CANDIDATES', label: 'Dip adayları' },
  { key: 'TOP_CANDIDATES', label: 'Tepe adayları' },
];

const TF_KEYS: ('15m' | '30m' | '1h' | '4h' | '1d' | '1w')[] = ['15m', '30m', '1h', '4h', '1d', '1w'];

export const ScannerView: React.FC<ScannerViewProps> = ({
  rows,
  lastScanAt,
  scanProgress,
  onStartScan,
  filters,
  onUpdateFilters,
  watchlist,
  onToggleWatchlist,
  onOpenCoin,
  macro,
}) => {
  const [viewMode, setViewMode] = useState<'cards' | 'table'>(
    typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'table' : 'cards'
  );
  const [sortKey, setSortKey] = useState<SortKey>('primaryScore');
  const [sortAsc, setSortAsc] = useState(false);

  const applyPreset = (preset: ScannerFilterState['preset']) => {
    onUpdateFilters({ ...filters, preset });
    if (preset === 'STRONG_BUY') {
      setSortKey('primaryScore');
      setSortAsc(false);
    } else if (preset === 'STRONG_SELL') {
      setSortKey('primaryScore');
      setSortAsc(true);
    } else if (preset === 'HIGHEST_RR') {
      setSortKey('riskReward');
      setSortAsc(false);
    } else if (preset === 'HIGHEST_ALIGNMENT') {
      setSortKey('tfAlignmentScore');
      setSortAsc(false);
    } else if (preset === 'DIP_CANDIDATES') {
      setSortKey('rsi');
      setSortAsc(true);
    } else if (preset === 'TOP_CANDIDATES') {
      setSortKey('rsi');
      setSortAsc(false);
    } else {
      setSortKey('confidence');
      setSortAsc(false);
    }
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const resolveHorizon = (r: ScannerCoinRow) => {
    const isLong =
      r.tradeHorizon === 'UZUN SÜRELİ' ||
      (!r.tradeHorizon && (r.tfAlignmentScore >= 75 || r.isHtfAligned));
    return {
      isLong,
      short: isLong ? 'UZUN SÜRELİ' : 'KISA SÜRELİ',
      full: r.tradeHorizonLabel || (isLong ? 'Orta / Uzun Süreli (Ana Trend)' : 'Kısa Süreli (Scalp / Gün İçi)'),
    };
  };

  const { top5Buy, top5Sell } = useMemo(() => {
    const scoreCandidate = (r: ScannerCoinRow, dir: 'AL' | 'SAT') => {
      const dirScore = dir === 'AL' ? r.primaryScore : 100 - r.primaryScore;
      const formBonus = r.formationLabel && r.formationLabel !== '—' ? 7 : 0;
      const fibBonus = r.fibStatus === 'TEYİT' ? 8 : 0;
      const temporalBonus = (r.temporalSupportPct ?? 0) * 0.12;
      const stabilityBonus = r.stabilityTag === 'STABİL' || r.stabilityTag === 'KİLİTLİ' ? 6 : 0;
      return (
        (r.isConfirmed ? 28 : 10) +
        (r.isHtfAligned ? 16 : 0) +
        r.tfAlignmentScore * 0.25 +
        dirScore * 0.8 +
        r.confidence * 0.45 +
        Math.min(Math.max(r.riskReward || 0, 0), 4) * 5 +
        formBonus +
        fibBonus +
        temporalBonus +
        stabilityBonus
      );
    };

    const buys = [...rows]
      .filter(
        (r) =>
          r.signalClass.includes('AL') &&
          r.regime !== 'CHOP' &&
          r.riskReward >= 1.4 &&
          r.fibStatus !== 'ÇELİŞKİ' &&
          r.tfAlignmentScore >= 55 &&
          (r.isConfirmed || (r.primaryScore >= 62 && r.confidence >= 68))
      )
      .sort((a, b) => scoreCandidate(b, 'AL') - scoreCandidate(a, 'AL') || a.symbol.localeCompare(b.symbol))
      .slice(0, 5);

    const sells = [...rows]
      .filter(
        (r) =>
          r.signalClass.includes('SAT') &&
          r.regime !== 'CHOP' &&
          r.riskReward >= 1.4 &&
          r.fibStatus !== 'ÇELİŞKİ' &&
          r.tfAlignmentScore >= 55 &&
          (r.isConfirmed || (r.primaryScore <= 38 && r.confidence >= 68))
      )
      .sort((a, b) => scoreCandidate(b, 'SAT') - scoreCandidate(a, 'SAT') || a.symbol.localeCompare(b.symbol))
      .slice(0, 5);

    return { top5Buy: buys, top5Sell: sells };
  }, [rows]);

  const macroJointContext = useMemo(() => {
    const intel = macro?.intelligence;
    const buyCount = rows.filter((r) => r.signalClass === 'AL' || r.signalClass === 'GÜÇLÜ AL').length;
    const sellCount = rows.filter((r) => r.signalClass === 'SAT' || r.signalClass === 'GÜÇLÜ SAT').length;
    const earlyBuy = rows.filter((r) => r.signalClass === 'ERKEN AL').length;
    const earlySell = rows.filter((r) => r.signalClass === 'ERKEN SAT').length;
    const neutralCount = Math.max(0, rows.length - buyCount - sellCount - earlyBuy - earlySell);

    const tone = intel?.marketTone ?? 'NÖTR';
    const liq = intel?.liquidityPulse ?? 'NÖTR';

    let guidance = 'Makro veri bekleniyor — "Şimdi Tara" ile piyasa genişliğini ve destek/direnç fırsatlarını ölçün.';
    if (intel) {
      if (tone === 'RİSK-ON' || intel.altBuyBoost >= 5) {
        guidance =
          rows.length > 0 && sellCount > buyCount * 1.4
            ? 'Makro risk iştahı açık ancak taramada satıcı ağırlığı var → Yalnızca teyitli destek dönüşleri (ERKEN AL) seçilmeli.'
            : 'Makro likidite RİSK-ON · Altcoin/BTC alım penceresi destekli → Güçlü kırılım & destek tepkilerine öncelik verilebilir.';
      } else if (tone === 'RİSK-OFF' || intel.altSellBoost >= 5) {
        guidance =
          rows.length > 0 && buyCount > sellCount * 1.4
            ? 'Makro RİSK-OFF baskısına rağmen bazı coinlerde tepki alımı var → Kâr hedefleri kısa, stop sıkı tutulmalı.'
            : 'Makro RİSK-OFF · USDT.D / DXY baskısı aktif → Zayıf tepkilerde SHORT (SAT) veya nakit koruması öncelikli.';
      } else {
        guidance =
          rows.length > 0
            ? buyCount > sellCount
              ? 'Makro dengeli · Tarama verisinde alıcılar hafif önde → Yalnız yüksek R:R’lı destek girişleri tercih edilmeli.'
              : sellCount > buyCount
              ? 'Makro dengeli · Tarama verisinde satıcılar önde → Direnç reddi ve zayıf trendlerde temkinli kal.'
              : 'Makro ve piyasa genişliği dengede → Yön netleşene kadar sıkışma kırılımları izlenmeli.'
            : 'Makro dengeli · Güncel piyasa yönü ve fırsatları görmek için "Şimdi Tara" butonuna basın.';
      }
    }

    return {
      tone,
      liq,
      regimeTitle: intel?.regimeTitle || 'Makro Rejim Analizi',
      btcDom: macro?.btcDominance ?? null,
      usdtDom: macro?.usdtDominance ?? null,
      buyCount,
      sellCount,
      earlyBuy,
      earlySell,
      neutralCount,
      guidance,
    };
  }, [macro, rows]);

  const getSortValue = (r: ScannerCoinRow, key: SortKey): number | string => {
    switch (key) {
      case 'symbol':
        return r.symbol;
      case 'price':
        return r.price;
      case 'change24h':
        return r.change24h;
      case 'signalRank': {
        const order: Record<string, number> = {
          'GÜÇLÜ AL': 6,
          AL: 5,
          'ERKEN AL': 4,
          BEKLE: 3,
          'ERKEN SAT': 2,
          SAT: 1,
          'GÜÇLÜ SAT': 0,
        };
        return order[r.signalClass] ?? 3;
      }
      case 'tfBullCount':
        return TF_KEYS.reduce((acc, tf) => {
          const d = r.tfCells[tf]?.direction;
          return acc + (d === 'AL' ? 1 : d === 'SAT' ? -1 : 0);
        }, 0);
      case 'bub3Value':
        return r.bub3Value ?? 50;
      case 'momentumCombo': {
        const obvPts = r.obvSlope === 'UP' ? 1 : r.obvSlope === 'DOWN' ? -1 : 0;
        const macdPts = r.macdHistDir === 'UP' ? 1 : r.macdHistDir === 'DOWN' ? -1 : 0;
        return obvPts + macdPts;
      }
      case 'patternRank': {
        const has4H = r.pattern4H && r.pattern4H !== '—' ? 1 : 0;
        const has1D = r.pattern1D && r.pattern1D !== '—' ? 1 : 0;
        return has4H + has1D;
      }
      case 'entryQualityRank': {
        const q = String(r.entryQuality || '');
        if (q.includes('A+')) return 4;
        if (q.includes('A')) return 3;
        if (q.includes('B')) return 2;
        if (q.includes('C')) return 1;
        return 0;
      }
      default:
        return Number(r[key] ?? 0);
    }
  };

  const filteredAndSorted = useMemo(() => {
    const q = filters.search.trim().toUpperCase();
    const list = rows.filter((r) => {
      if (q && !r.symbol.includes(q)) return false;
      if (filters.watchlistOnly && !watchlist.includes(r.symbol)) return false;
      if (filters.direction === 'AL' && !r.signalClass.includes('AL')) return false;
      if (filters.direction === 'SAT' && !r.signalClass.includes('SAT')) return false;
      if (r.confidence < filters.minConfidence) return false;
      if (r.tfAlignmentScore < filters.minAlignment) return false;
      if (filters.regime !== 'ALL' && r.regime !== filters.regime) return false;
      if (filters.confirmedOnly && !r.isConfirmed) return false;
      if (filters.earlyOnly && !r.isEarly) return false;
      if (filters.hasPattern && r.pattern4H === '—' && r.pattern1D === '—') return false;
      if (filters.extremeFunding && Math.abs(r.fundingZ) < 1.5) return false;
      if (filters.preset === 'DIP_CANDIDATES' && r.bub3State !== 'DİP' && r.rsi > 38) return false;
      if (filters.preset === 'TOP_CANDIDATES' && r.bub3State !== 'TEPE' && r.rsi < 62) return false;
      if (filters.preset === 'LATEST_CONFIRMED' && !r.isConfirmed) return false;
      return true;
    });

    list.sort((a, b) => {
      const va = getSortValue(a, sortKey);
      const vb = getSortValue(b, sortKey);
      if (typeof va === 'string' && typeof vb === 'string') {
        const cmp = sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
        return cmp !== 0 ? cmp : a.symbol.localeCompare(b.symbol);
      }
      const na = Number(va);
      const nb = Number(vb);
      const diff = sortAsc ? na - nb : nb - na;
      return diff !== 0 ? diff : a.symbol.localeCompare(b.symbol);
    });
    return list;
  }, [rows, filters, watchlist, sortKey, sortAsc]);

  const progressPct = scanProgress.total > 0 ? Math.round((scanProgress.done / scanProgress.total) * 100) : 0;

  return (
    <div className="space-y-3">
      {/* Scanner Header + Progress */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              200 Coin Çoklu-TF Tarayıcı ({filteredAndSorted.length} / {rows.length})
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Manuel tarama (otomatik tarama kapalı) · Son kayıt: {formatTimeAgo(lastScanAt)} · 6 Zaman Dilimi
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`p-2 rounded-md cursor-pointer ${
                  viewMode === 'cards' ? 'bg-sky-600 text-white' : 'text-slate-500'
                }`}
                aria-label="Kart görünümü"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`p-2 rounded-md cursor-pointer ${
                  viewMode === 'table' ? 'bg-sky-600 text-white' : 'text-slate-500'
                }`}
                aria-label="Tablo görünümü"
              >
                <Table className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={onStartScan}
              disabled={scanProgress.running}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanProgress.running ? 'animate-spin' : ''}`} />
              <span>{scanProgress.running ? 'Taranıyor...' : 'Şimdi Tara'}</span>
            </button>
          </div>
        </div>

        {scanProgress.running && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
              <span>
                {scanProgress.done}/{scanProgress.total} — {scanProgress.currentSymbol}
              </span>
              <span>%{progressPct}</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-sky-500 transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {/* Presets */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => applyPreset(p.key)}
              className={`px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                filters.preset === p.key
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Filters: Symmetrical Grid on Mobile, Compact Row on Desktop */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 text-xs">
          <div className="col-span-2 sm:w-44 flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2.5 h-9">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => onUpdateFilters({ ...filters, search: e.target.value })}
              placeholder="Sembol filtrele..."
              className="w-full bg-transparent text-xs focus:outline-none"
            />
          </div>

          <select
            value={filters.direction}
            onChange={(e) => onUpdateFilters({ ...filters, direction: e.target.value as ScannerFilterState['direction'] })}
            className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2 text-xs w-full sm:w-auto"
          >
            <option value="ALL">Yön: Hepsi</option>
            <option value="AL">Yalnız AL</option>
            <option value="SAT">Yalnız SAT</option>
          </select>

          <select
            value={filters.regime}
            onChange={(e) => onUpdateFilters({ ...filters, regime: e.target.value as ScannerFilterState['regime'] })}
            className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2 text-xs w-full sm:w-auto"
          >
            <option value="ALL">Rejim: Hepsi</option>
            <option value="TREND">TREND</option>
            <option value="RANGE">RANGE</option>
            <option value="EXPANSION">EXPANSION</option>
            <option value="CHOP">CHOP</option>
          </select>

          <div className="col-span-2 sm:col-span-1 grid grid-cols-4 sm:flex items-center gap-1.5 sm:gap-2">
            <label className="inline-flex items-center justify-center sm:justify-start gap-1.5 px-1.5 sm:px-2 h-8 sm:h-9 rounded-lg border border-slate-200/70 dark:border-slate-800 sm:border-0 bg-slate-50/70 dark:bg-[#090d16]/70 sm:bg-transparent cursor-pointer">
              <input
                type="checkbox"
                checked={filters.confirmedOnly}
                onChange={(e) => onUpdateFilters({ ...filters, confirmedOnly: e.target.checked })}
                className="accent-sky-500"
              />
              <span className="truncate">Teyitli</span>
            </label>

            <label className="inline-flex items-center justify-center sm:justify-start gap-1.5 px-1.5 sm:px-2 h-8 sm:h-9 rounded-lg border border-slate-200/70 dark:border-slate-800 sm:border-0 bg-slate-50/70 dark:bg-[#090d16]/70 sm:bg-transparent cursor-pointer">
              <input
                type="checkbox"
                checked={filters.earlyOnly}
                onChange={(e) => onUpdateFilters({ ...filters, earlyOnly: e.target.checked })}
                className="accent-sky-500"
              />
              <span className="truncate">ERKEN</span>
            </label>

            <label className="inline-flex items-center justify-center sm:justify-start gap-1.5 px-1.5 sm:px-2 h-8 sm:h-9 rounded-lg border border-slate-200/70 dark:border-slate-800 sm:border-0 bg-slate-50/70 dark:bg-[#090d16]/70 sm:bg-transparent cursor-pointer">
              <input
                type="checkbox"
                checked={filters.hasPattern}
                onChange={(e) => onUpdateFilters({ ...filters, hasPattern: e.target.checked })}
                className="accent-sky-500"
              />
              <span className="truncate">Form.</span>
            </label>

            <label className="inline-flex items-center justify-center sm:justify-start gap-1.5 px-1.5 sm:px-2 h-8 sm:h-9 rounded-lg border border-slate-200/70 dark:border-slate-800 sm:border-0 bg-slate-50/70 dark:bg-[#090d16]/70 sm:bg-transparent cursor-pointer">
              <input
                type="checkbox"
                checked={filters.watchlistOnly}
                onChange={(e) => onUpdateFilters({ ...filters, watchlistOnly: e.target.checked })}
                className="accent-amber-500"
              />
              <span className="truncate">İzleme</span>
            </label>
          </div>
        </div>
      </div>

      {/* Makro & Veri Analizi Ortak Bağlamı */}
      {(macro?.intelligence || rows.length > 0) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-3.5 py-2.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                Makro &amp; Veri Ortak Bağlamı
              </span>
              <span className="text-slate-400">·</span>
              <span
                className={`font-extrabold ${
                  macroJointContext.tone === 'RİSK-ON'
                    ? 'text-emerald-500'
                    : macroJointContext.tone === 'RİSK-OFF'
                    ? 'text-rose-500'
                    : 'text-amber-500'
                }`}
              >
                {macroJointContext.tone}
              </span>
              <span className="text-slate-400">·</span>
              <span className="text-slate-500 dark:text-slate-400">{macroJointContext.regimeTitle}</span>
              {macroJointContext.btcDom !== null && (
                <>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    BTC.D %{macroJointContext.btcDom.toFixed(1)}
                  </span>
                </>
              )}
              {macroJointContext.usdtDom !== null && (
                <>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    USDT.D %{macroJointContext.usdtDom.toFixed(2)}
                  </span>
                </>
              )}
            </div>

            {rows.length > 0 && (
              <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                <span>
                  Veri Genişliği: <strong className="text-emerald-500">{macroJointContext.buyCount} AL</strong>
                </span>
                <span>·</span>
                <span>
                  <strong className="text-sky-500">{macroJointContext.earlyBuy} Erken AL</strong>
                </span>
                <span>·</span>
                <span>
                  <strong className="text-rose-500">{macroJointContext.sellCount} SAT</strong>
                </span>
                <span>·</span>
                <span>{macroJointContext.neutralCount} Nötr</span>
              </div>
            )}
          </div>
          <p className="text-xs font-medium text-slate-700 dark:text-slate-200 leading-snug">
            {macroJointContext.guidance}
          </p>
        </div>
      )}

      {/* End-of-Scan Top 5 AL & Top 5 SHORT Dashboard */}
      {rows.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
                TARAMA SONU ÖNERİLERİ: EN İYİ 5 AL &amp; EN İYİ 5 SHORT (SAT)
              </h3>
              <p className="text-[11px] font-mono text-slate-500">
                Çoklu-TF uyumu, güven skoru ve trend sürekliliğine göre kısa veya uzun vadeli işlem önerisi
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              {scanProgress.running ? 'Canlı güncelleniyor...' : `${rows.length} coin değerlendirildi`}
            </span>
          </div>

          {macro?.intelligence?.horizonDiagnosis && (
            <div className="border-y border-slate-200 dark:border-slate-800 py-2 grid grid-cols-1 md:grid-cols-[1fr_auto] gap-2 items-center text-[11px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
                {[
                  macro.intelligence.horizonDiagnosis.fourHour,
                  macro.intelligence.horizonDiagnosis.daily,
                  macro.intelligence.horizonDiagnosis.weekly,
                  macro.intelligence.horizonDiagnosis.monthly,
                ]
                  .filter((hv): hv is NonNullable<typeof hv> => Boolean(hv))
                  .map((hv) => (
                    <span key={hv.horizon} className="inline-flex items-center gap-1">
                      <span className="text-slate-500">{hv.horizon.toUpperCase()}:</span>
                      <strong
                        className={
                          hv.bias === 'AL'
                            ? 'text-emerald-500'
                            : hv.bias === 'SAT'
                            ? 'text-rose-500'
                            : 'text-amber-500'
                        }
                      >
                        {hv.direction} ({hv.score}/100)
                      </strong>
                    </span>
                  ))}
              </div>
              <div className="font-mono text-slate-600 dark:text-slate-300 truncate">
                {macro.intelligence.horizonDiagnosis.alignmentTitle}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* TOP 5 AL */}
            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.03] overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-emerald-500/20">
                <span className="text-[11px] font-bold font-mono text-emerald-500">EN İYİ 5 AL ÖNERİSİ</span>
                <span className="text-[10px] font-mono text-slate-400">{top5Buy.length} / 5</span>
              </div>
              {top5Buy.length === 0 ? (
                <div className="p-4 text-center text-[11px] text-slate-500">
                  Şu anda kriterleri geçen güçlü AL önerisi yok.
                </div>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {top5Buy.map((r, i) => {
                    const hz = resolveHorizon(r);
                    return (
                      <button
                        key={r.symbol}
                        type="button"
                        onClick={() => onOpenCoin(r.symbol)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 min-h-[44px] hover:bg-emerald-500/5 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] font-mono font-bold text-slate-400 w-4 shrink-0">
                            {i + 1}.
                          </span>
                          <CoinLogo symbol={r.symbol} size={22} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                                {r.symbol}
                              </span>
                              <span
                                className={`text-[10px] font-mono font-semibold ${
                                  hz.isLong ? 'text-sky-500' : 'text-amber-500'
                                }`}
                              >
                                · {hz.short}
                              </span>
                              {r.stabilityTag && (
                                <span className="text-[10px] font-mono text-slate-400">
                                  · {r.stabilityTag}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 truncate">
                              {hz.full} · R:R {r.riskReward} · {r.estimatedDuration}
                              {r.fibStatus && r.fibStatus !== 'NÖTR' ? ` · Fib ${r.fibStatus}` : ''}
                              {r.formationLabel && r.formationLabel !== '—' ? ` · ${r.formationLabel}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="text-right font-mono text-xs tabular-nums shrink-0">
                          <div className="font-bold text-emerald-500">
                            {r.signalClass} %{r.confidence}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            ${formatPrice(r.price)} ·{' '}
                            <span className={r.change24h >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                              {formatPct(r.change24h)}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* TOP 5 SHORT */}
            <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.03] overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-rose-500/20">
                <span className="text-[11px] font-bold font-mono text-rose-500">EN İYİ 5 SHORT (SAT) ÖNERİSİ</span>
                <span className="text-[10px] font-mono text-slate-400">{top5Sell.length} / 5</span>
              </div>
              {top5Sell.length === 0 ? (
                <div className="p-4 text-center text-[11px] text-slate-500">
                  Şu anda kriterleri geçen güçlü SHORT önerisi yok.
                </div>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {top5Sell.map((r, i) => {
                    const hz = resolveHorizon(r);
                    return (
                      <button
                        key={r.symbol}
                        type="button"
                        onClick={() => onOpenCoin(r.symbol)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 min-h-[44px] hover:bg-rose-500/5 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] font-mono font-bold text-slate-400 w-4 shrink-0">
                            {i + 1}.
                          </span>
                          <CoinLogo symbol={r.symbol} size={22} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                                {r.symbol}
                              </span>
                              <span
                                className={`text-[10px] font-mono font-semibold ${
                                  hz.isLong ? 'text-sky-500' : 'text-amber-500'
                                }`}
                              >
                                · {hz.short}
                              </span>
                              {r.stabilityTag && (
                                <span className="text-[10px] font-mono text-slate-400">
                                  · {r.stabilityTag}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 truncate">
                              {hz.full} · R:R {r.riskReward} · {r.estimatedDuration}
                              {r.fibStatus && r.fibStatus !== 'NÖTR' ? ` · Fib ${r.fibStatus}` : ''}
                              {r.formationLabel && r.formationLabel !== '—' ? ` · ${r.formationLabel}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="text-right font-mono text-xs tabular-nums shrink-0">
                          <div className="font-bold text-rose-500">
                            {r.signalClass} %{r.confidence}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            ${formatPrice(r.price)} ·{' '}
                            <span className={r.change24h >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                              {formatPct(r.change24h)}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Results: Mobile Cards or Scrollable Table */}
      {filteredAndSorted.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-8 text-center text-xs text-slate-500">
          {scanProgress.running
            ? 'Tarama devam ediyor, eşleşen coinler burada canlı listelenecek...'
            : 'Tarama başlatılmadı (otomatik tarama kapalı). Başlatmak için "Şimdi Tara" butonuna basın veya filtreleri gevşetin.'}
        </div>
      ) : viewMode === 'cards' ? (
        <div className="space-y-2.5">
          {/* Mobile / Cards Sort Strip */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-3 py-2 text-xs">
            <span className="text-[11px] font-mono text-slate-500 shrink-0">Sırala:</span>
            <div className="flex items-center gap-1.5 flex-1 justify-end min-w-0">
              <select
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                aria-label="Sıralama ölçütü"
                className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2 text-xs font-mono"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setSortAsc((v) => !v)}
                aria-label={sortAsc ? 'Artan sıralama' : 'Azalan sıralama'}
                className="h-8 px-2.5 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                {sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-sky-500" /> : <ArrowDown className="w-3.5 h-3.5 text-sky-500" />}
                <span>{sortAsc ? 'Artan' : 'Azalan'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {filteredAndSorted.map((row) => {
            const isStar = watchlist.includes(row.symbol);
            const sigColor = row.signalClass.includes('AL')
              ? row.isEarly
                ? 'text-sky-400'
                : 'text-emerald-500'
              : row.signalClass.includes('SAT')
              ? row.isEarly
                ? 'text-amber-500'
                : 'text-rose-500'
              : 'text-slate-400';

            return (
              <div
                key={row.symbol}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenCoin(row.symbol)}
                    className="flex items-center gap-2.5 text-left cursor-pointer min-w-0"
                  >
                    <CoinLogo symbol={row.symbol} size={28} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold font-mono text-slate-900 dark:text-white">
                          {row.symbol}
                        </span>
                        {row.isHtfAligned && (
                          <span className="text-[10px] font-mono text-emerald-500 font-semibold">
                            · hizalanmış
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-500">
                        ${formatPrice(row.price)}{' '}
                        <span className={row.change24h >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                          {formatPct(row.change24h)}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <div className={`text-xs font-mono font-bold ${sigColor}`}>{row.signalClass}</div>
                      <div className="text-[11px] font-mono text-slate-400">
                        Skor {row.primaryScore} · %{row.confidence}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleWatchlist(row.symbol)}
                      className="p-2 text-slate-400 hover:text-amber-400 cursor-pointer"
                      aria-label="İzleme listesi"
                    >
                      <Star className={`w-4 h-4 ${isStar ? 'fill-amber-400 text-amber-400' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* 6 TF Dots */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {TF_KEYS.map((tf) => {
                      const c = row.tfCells[tf];
                      const dot =
                        c?.direction === 'AL'
                          ? 'bg-emerald-500'
                          : c?.direction === 'SAT'
                          ? 'bg-rose-500'
                          : 'bg-slate-400';
                      return (
                        <span key={tf} className="inline-flex items-center gap-1 text-slate-500">
                          <span className={`h-2 w-2 rounded-full ${dot}`} />
                          <span>{tf}</span>
                        </span>
                      );
                    })}
                  </div>
                  <span className="text-slate-400 shrink-0">
                    {resolveHorizon(row).short} · R:R {row.riskReward}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenCoin(row.symbol)}
                  className="flex w-full items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-2 text-left cursor-pointer"
                >
                  <span className="truncate">{row.reasonSummary}</span>
                  <span className="font-mono shrink-0 ml-2 text-sky-500">Grafiğe Git →</span>
                </button>
              </div>
            );
          })}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="sticky left-0 z-10 bg-slate-50 dark:bg-[#0b101b] text-left px-3 py-2.5 font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('symbol')}
                    className={`inline-flex items-center gap-1 hover:text-sky-500 cursor-pointer ${
                      sortKey === 'symbol' ? 'text-sky-500' : ''
                    }`}
                  >
                    <span>Coin</span>
                    {sortKey === 'symbol' ? (
                      sortAsc ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 opacity-35" />
                    )}
                  </button>
                </th>
                <th className="text-right px-2.5 py-2.5 font-semibold">
                  <div className="inline-flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => handleSort('price')}
                      className={`inline-flex items-center gap-0.5 hover:text-sky-500 cursor-pointer ${
                        sortKey === 'price' ? 'text-sky-500' : ''
                      }`}
                    >
                      <span>Fiyat</span>
                      {sortKey === 'price' && (sortAsc ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                    </button>
                    <span className="opacity-40">/</span>
                    <button
                      type="button"
                      onClick={() => handleSort('change24h')}
                      className={`inline-flex items-center gap-0.5 hover:text-sky-500 cursor-pointer ${
                        sortKey === 'change24h' ? 'text-sky-500' : ''
                      }`}
                    >
                      <span>24s</span>
                      {sortKey === 'change24h' ? (
                        sortAsc ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                      ) : sortKey !== 'price' ? (
                        <ArrowUpDown className="w-3 h-3 opacity-35" />
                      ) : null}
                    </button>
                  </div>
                </th>
                <th className="text-left px-2.5 py-2.5 font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('signalRank')}
                    className={`inline-flex items-center gap-1 hover:text-sky-500 cursor-pointer ${
                      sortKey === 'signalRank' ? 'text-sky-500' : ''
                    }`}
                  >
                    <span>Sinyal</span>
                    {sortKey === 'signalRank' ? (
                      sortAsc ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 opacity-35" />
                    )}
                  </button>
                </th>
                {(
                  [
                    ['primaryScore', 'Skor'],
                    ['confidence', 'Güven'],
                    ['tfAlignmentScore', 'TF Uyum'],
                    ['rsi', 'RSI'],
                    ['stochK', 'StochK'],
                    ['adx', 'ADX'],
                    ['atrPct', 'ATR%'],
                    ['rvol', 'RVOL'],
                    ['riskReward', 'R:R'],
                  ] as [SortKey, string][]
                ).map(([k, lbl]) => (
                  <th key={k} className="text-right px-2.5 py-2.5 font-semibold">
                    <button
                      type="button"
                      onClick={() => handleSort(k)}
                      className={`inline-flex items-center gap-1 hover:text-sky-500 cursor-pointer ${
                        sortKey === k ? 'text-sky-500' : ''
                      }`}
                    >
                      <span>{lbl}</span>
                      {sortKey === k ? (
                        sortAsc ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-35" />
                      )}
                    </button>
                  </th>
                ))}
                {(
                  [
                    ['tfBullCount', '6 TF (15m→1w)', 'text-center'],
                    ['bub3Value', 'BUB3', 'text-left'],
                    ['momentumCombo', 'OBV / MACD', 'text-left'],
                    ['patternRank', '4H / 1D Formasyon', 'text-left'],
                    ['entryQualityRank', 'Kalite / Süre', 'text-left'],
                  ] as [SortKey, string, string][]
                ).map(([k, lbl, align]) => (
                  <th key={k} className={`${align} px-2.5 py-2.5 font-semibold`}>
                    <button
                      type="button"
                      onClick={() => handleSort(k)}
                      className={`inline-flex items-center gap-1 hover:text-sky-500 cursor-pointer ${
                        sortKey === k ? 'text-sky-500' : ''
                      }`}
                    >
                      <span>{lbl}</span>
                      {sortKey === k ? (
                        sortAsc ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-35" />
                      )}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
              {filteredAndSorted.map((r) => (
                <tr
                  key={r.symbol}
                  onClick={() => onOpenCoin(r.symbol)}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                >
                  <td className="sticky left-0 z-10 bg-white dark:bg-[#0f1626] px-3 py-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatchlist(r.symbol);
                        }}
                        className="text-slate-400 hover:text-amber-400"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${watchlist.includes(r.symbol) ? 'fill-amber-400 text-amber-400' : ''}`}
                        />
                      </button>
                      <CoinLogo symbol={r.symbol} size={20} />
                      <span className="font-bold text-slate-900 dark:text-white">{r.symbol}</span>
                    </div>
                  </td>
                  <td className="px-2.5 py-2 text-right">
                    <div>${formatPrice(r.price)}</div>
                    <div className={r.change24h >= 0 ? 'text-emerald-500 text-[10px]' : 'text-rose-500 text-[10px]'}>
                      {formatPct(r.change24h)}
                    </div>
                  </td>
                  <td
                    className={`px-2.5 py-2 font-bold ${
                      r.signalClass.includes('AL')
                        ? r.isEarly
                          ? 'text-sky-400'
                          : 'text-emerald-500'
                        : r.signalClass.includes('SAT')
                        ? r.isEarly
                          ? 'text-amber-500'
                          : 'text-rose-500'
                        : 'text-slate-400'
                    }`}
                  >
                    {r.signalClass}
                  </td>
                  <td className="px-2.5 py-2 text-right font-bold">{r.primaryScore}</td>
                  <td className="px-2.5 py-2 text-right">%{r.confidence}</td>
                  <td className="px-2.5 py-2 text-right">
                    %{r.tfAlignmentScore} {r.isHtfAligned ? '✓' : ''}
                  </td>
                  <td className="px-2.5 py-2 text-right">{r.rsi}</td>
                  <td className="px-2.5 py-2 text-right">{r.stochK}</td>
                  <td className="px-2.5 py-2 text-right">{r.adx}</td>
                  <td className="px-2.5 py-2 text-right">{r.atrPct}%</td>
                  <td className="px-2.5 py-2 text-right">{r.rvol}x</td>
                  <td className="px-2.5 py-2 text-right font-semibold">{r.riskReward}</td>
                  <td className="px-2.5 py-2">
                    <div className="flex items-center justify-center gap-1">
                      {TF_KEYS.map((tf) => {
                        const d = r.tfCells[tf]?.direction;
                        return (
                          <span
                            key={tf}
                            title={`${tf}: ${d}`}
                            className={`h-2.5 w-2.5 rounded-full ${
                              d === 'AL' ? 'bg-emerald-500' : d === 'SAT' ? 'bg-rose-500' : 'bg-slate-400'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </td>
                  <td
                    className={`px-2.5 py-2 font-semibold ${
                      r.bub3State === 'DİP'
                        ? 'text-emerald-500'
                        : r.bub3State === 'TEPE'
                        ? 'text-rose-500'
                        : 'text-slate-400'
                    }`}
                  >
                    {r.bub3State} ({r.bub3Value})
                  </td>
                  <td className="px-2.5 py-2 text-slate-500">
                    OBV {r.obvSlope} · MACD {r.macdHistDir}
                  </td>
                  <td className="px-2.5 py-2 text-slate-500">
                    {r.pattern4H} / {r.pattern1D}
                  </td>
                  <td className="px-2.5 py-2 text-slate-500">
                    {resolveHorizon(r).short} · {r.entryQuality} · {r.estimatedDuration}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
