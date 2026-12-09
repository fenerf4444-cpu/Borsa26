import React from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Minus,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  MacroAssetKey,
  MacroData,
  ScannerCoinRow,
  SignalAssessment,
  Ticker24h,
  VolumeBurstEvent,
} from '../types/nexus';
import { formatCompactUsd, formatPct, formatPrice, formatTimeAgo } from '../utils/format';
import { CoinLogo } from './CoinLogo';

interface DashboardViewProps {
  macro: MacroData | null;
  btcAssessment: SignalAssessment | null;
  scannerRows: ScannerCoinRow[];
  lastScanAt: number | null;
  universeCount: number;
  tickers: Map<string, Ticker24h>;
  scanProgress: { running: boolean; done: number; total: number; currentSymbol: string };
  onStartScan: () => void;
  onOpenCoin: (symbol: string) => void;
  onOpenMacro?: (asset?: MacroAssetKey) => void;
  dataSourceLabel: string;
  volumeBursts?: VolumeBurstEvent[];
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

function describeStrengthLevel(val: number): string {
  if (val >= 70) return 'Güçlü';
  if (val >= 48) return 'Orta';
  return 'Zayıf';
}

export const DashboardView: React.FC<DashboardViewProps> = React.memo(({
  macro,
  btcAssessment,
  scannerRows,
  lastScanAt,
  universeCount,
  tickers,
  scanProgress,
  onStartScan,
  onOpenCoin,
  onOpenMacro,
  dataSourceLabel,
  volumeBursts = [],
}) => {
  const btcTicker = macro?.btcTicker || tickers.get('BTCUSDT');
  const ethTicker = macro?.ethTicker || tickers.get('ETHUSDT');

  const getHorizonText = (r: ScannerCoinRow) =>
    r.tradeHorizonLabel ||
    (r.tfAlignmentScore >= 75 || r.isHtfAligned
      ? 'Orta / Uzun Süreli (Ana Trend)'
      : 'Kısa Süreli (Scalp / Gün İçi)');

  const isStrictLong = (r: ScannerCoinRow) =>
    !r.signalClass.includes('SAT') &&
    r.signalClass.includes('AL') &&
    r.primaryScore >= 52 &&
    Number.isFinite(r.price) &&
    r.price > 0;

  const isStrictShort = (r: ScannerCoinRow) =>
    !r.signalClass.includes('AL') &&
    r.signalClass.includes('SAT') &&
    r.primaryScore <= 48 &&
    Number.isFinite(r.price) &&
    r.price > 0;

  const scoreLongCandidate = (r: ScannerCoinRow) =>
    (r.isConfirmed ? 36 : 12) +
    (r.isHtfAligned ? 16 : 0) +
    r.tfAlignmentScore * 0.22 +
    r.primaryScore +
    r.confidence * 0.55 +
    Math.min(Math.max(r.riskReward || 0, 0), 4) * 6 +
    (r.fibStatus === 'TEYİT' ? 8 : r.fibStatus === 'ÇELİŞKİ' ? -10 : 0) +
    (r.formationLabel && r.formationLabel !== '—' && r.formationLabel.includes('(AL)') ? 9 : 0);

  const scoreShortCandidate = (r: ScannerCoinRow) =>
    (r.isConfirmed ? 36 : 12) +
    (r.isHtfAligned ? 16 : 0) +
    r.tfAlignmentScore * 0.22 +
    (100 - r.primaryScore) +
    r.confidence * 0.55 +
    Math.min(Math.max(r.riskReward || 0, 0), 4) * 6 +
    (r.fibStatus === 'TEYİT' ? 8 : r.fibStatus === 'ÇELİŞKİ' ? -10 : 0) +
    (r.formationLabel && r.formationLabel !== '—' && r.formationLabel.includes('(SAT)') ? 9 : 0);

  const strictConfirmedLongs = [...scannerRows]
    .filter(
      (r) =>
        isStrictLong(r) &&
        r.regime !== 'CHOP' &&
        (r.signalClass === 'GÜÇLÜ AL' || r.signalClass === 'AL') &&
        (r.isConfirmed || (r.primaryScore >= 60 && r.confidence >= 66))
    )
    .sort((a, b) => scoreLongCandidate(b) - scoreLongCandidate(a) || a.symbol.localeCompare(b.symbol));

  const fallbackEarlyLongs =
    strictConfirmedLongs.length < 5
      ? [...scannerRows]
          .filter(
            (r) =>
              isStrictLong(r) &&
              r.confidence >= 56 &&
              !strictConfirmedLongs.some((x) => x.symbol === r.symbol)
          )
          .sort((a, b) => scoreLongCandidate(b) - scoreLongCandidate(a) || a.symbol.localeCompare(b.symbol))
      : [];

  const topLong = [...strictConfirmedLongs, ...fallbackEarlyLongs].slice(0, 5);

  const strictConfirmedShorts = [...scannerRows]
    .filter(
      (r) =>
        isStrictShort(r) &&
        r.regime !== 'CHOP' &&
        (r.signalClass === 'GÜÇLÜ SAT' || r.signalClass === 'SAT') &&
        (r.isConfirmed || (r.primaryScore <= 40 && r.confidence >= 66))
    )
    .sort((a, b) => scoreShortCandidate(b) - scoreShortCandidate(a) || a.symbol.localeCompare(b.symbol));

  const fallbackEarlyShorts =
    strictConfirmedShorts.length < 5
      ? [...scannerRows]
          .filter(
            (r) =>
              isStrictShort(r) &&
              r.confidence >= 56 &&
              !strictConfirmedShorts.some((x) => x.symbol === r.symbol)
          )
          .sort((a, b) => scoreShortCandidate(b) - scoreShortCandidate(a) || a.symbol.localeCompare(b.symbol))
      : [];

  const topShort = [...strictConfirmedShorts, ...fallbackEarlyShorts].slice(0, 5);

  // Unified 4H + Daily + Weekly + Monthly Direction & Buy/Sell Signal Strength Engine (Macro + Indicators + Formations)
  const hd = macro?.intelligence?.horizonDiagnosis;
  const fourHourVerdict = hd?.fourHour;
  const dailyVerdict = hd?.daily;
  const weeklyVerdict = hd?.weekly;
  const monthlyVerdict = hd?.monthly;

  const dailyScore = dailyVerdict?.score ?? btcAssessment?.unifiedScore ?? 50;
  const fourHourScore = fourHourVerdict?.score ?? dailyScore;
  const weeklyScore = weeklyVerdict?.score ?? dailyScore;
  const monthlyScore = monthlyVerdict?.score ?? weeklyScore;
  const macroScore = macro?.intelligence?.macroScore ?? 50;
  const altBuyBoost = macro?.intelligence?.altBuyBoost ?? 0;
  const altSellBoost = macro?.intelligence?.altSellBoost ?? 0;
  const liqNorm = macro?.intelligence?.liquidityPulse
    ? clamp(50 + macro.intelligence.liquidityPulse.score * 0.5, 0, 100)
    : macroScore;

  // Recommended Top-5 Overall Opportunities (Consortium: Macro + Formations + Leading Indicators + HTF + R:R)
  const recommendedTop5 = [...scannerRows]
    .filter((r) => {
      const validDir = isStrictLong(r) || isStrictShort(r);
      return (
        validDir &&
        r.regime !== 'CHOP' &&
        r.confidence >= 60 &&
        r.fibStatus !== 'ÇELİŞKİ' &&
        (r.riskReward || 0) >= 1.25 &&
        (r.isConfirmed || r.confidence >= 70)
      );
    })
    .map((r) => {
      const side: 'LONG' | 'SHORT' = isStrictLong(r) ? 'LONG' : 'SHORT';
      const dirScore = side === 'LONG' ? r.primaryScore : 100 - r.primaryScore;
      const formMatchesSide = Boolean(
        r.formationLabel &&
          r.formationLabel !== '—' &&
          ((side === 'LONG' && r.formationLabel.includes('(AL)')) ||
            (side === 'SHORT' && r.formationLabel.includes('(SAT)')))
      );
      const macroBoost =
        side === 'LONG'
          ? altBuyBoost * 1.15 + (dailyVerdict?.bias === 'AL' ? 6 : dailyVerdict?.bias === 'SAT' ? -4 : 0) + (weeklyVerdict?.bias === 'AL' ? 5 : weeklyVerdict?.bias === 'SAT' ? -3 : 0)
          : altSellBoost * 1.15 + (dailyVerdict?.bias === 'SAT' ? 6 : dailyVerdict?.bias === 'AL' ? -4 : 0) + (weeklyVerdict?.bias === 'SAT' ? 5 : weeklyVerdict?.bias === 'AL' ? -3 : 0);
      const consortiumScore =
        (r.isConfirmed ? 26 : 8) +
        (r.isHtfAligned ? 14 : 0) +
        r.tfAlignmentScore * 0.22 +
        dirScore * 0.72 +
        r.confidence * 0.5 +
        Math.min(Math.max(r.riskReward || 0, 0), 4) * 5.5 +
        (formMatchesSide ? 10 : r.formationLabel && r.formationLabel !== '—' ? 3 : 0) +
        (r.fibStatus === 'TEYİT' ? 9 : 0) +
        (r.temporalSupportPct ?? 0) * 0.14 +
        (r.stabilityTag === 'STABİL' || r.stabilityTag === 'KİLİTLİ' ? 5 : 0) +
        macroBoost;
      const macroAligned =
        (side === 'LONG' && (macro?.intelligence?.marketTone === 'RİSK-ON' || dailyVerdict?.bias === 'AL')) ||
        (side === 'SHORT' && (macro?.intelligence?.marketTone === 'RİSK-OFF' || dailyVerdict?.bias === 'SAT'));
      return { row: r, side, consortiumScore, formMatchesSide, macroAligned };
    })
    .sort((a, b) => b.consortiumScore - a.consortiumScore || a.row.symbol.localeCompare(b.row.symbol))
    .slice(0, 5);

  // Flawless Early Reversal Radar (Dip / Tepe Balanced & Quality-Sorted)
  const validEarlyAll = [...scannerRows]
    .filter((r) => {
      if (!r.isEarly || !Number.isFinite(r.price) || r.price <= 0) return false;
      if (r.confidence < 52 || r.fibStatus === 'ÇELİŞKİ') return false;
      if (r.signalClass === 'ERKEN AL') return r.primaryScore >= 44;
      if (r.signalClass === 'ERKEN SAT') return r.primaryScore <= 56;
      return false;
    })
    .map((r) => {
      const isDip = r.signalClass === 'ERKEN AL';
      const bubMatch = (isDip && r.bub3State === 'DİP') || (!isDip && r.bub3State === 'TEPE');
      const formMatch = Boolean(
        r.formationLabel &&
          r.formationLabel !== '—' &&
          ((isDip && r.formationLabel.includes('(AL)')) || (!isDip && r.formationLabel.includes('(SAT)')))
      );
      const quality =
        r.confidence * 0.65 +
        r.tfAlignmentScore * 0.2 +
        Math.min(Math.max(r.riskReward || 1, 0.8), 3.5) * 8 +
        (bubMatch ? 10 : 0) +
        (formMatch ? 10 : r.formationLabel && r.formationLabel !== '—' ? 4 : 0) +
        (r.fibStatus === 'TEYİT' ? 7 : 0) +
        (r.temporalSupportPct ?? 0) * 0.1;
      return { row: r, isDip, quality };
    })
    .sort((a, b) => b.quality - a.quality || a.row.symbol.localeCompare(b.row.symbol));

  const earlyDips = validEarlyAll.filter((x) => x.isDip);
  const earlyTops = validEarlyAll.filter((x) => !x.isDip);
  const pickedDips = earlyDips.slice(0, earlyTops.length >= 4 ? 4 : 8 - Math.min(earlyTops.length, 4));
  const pickedTops = earlyTops.slice(0, 8 - pickedDips.length);
  const earlyRadar = [...pickedDips, ...pickedTops]
    .sort((a, b) => b.quality - a.quality)
    .slice(0, 8)
    .map((x) => x.row);

  const totalScanned = scannerRows.length;
  const buyRows = scannerRows.filter((r) => isStrictLong(r));
  const sellRows = scannerRows.filter((r) => isStrictShort(r));

  const scannerBullShare = totalScanned > 0 ? (buyRows.length / totalScanned) * 100 : dailyScore;
  const scannerBearShare = totalScanned > 0 ? (sellRows.length / totalScanned) * 100 : 100 - dailyScore;

  const confirmedBuyAvgConf =
    buyRows.length > 0
      ? buyRows.slice(0, 12).reduce((acc, r) => acc + r.confidence, 0) / Math.min(12, buyRows.length)
      : dailyScore;
  const confirmedSellAvgConf =
    sellRows.length > 0
      ? sellRows.slice(0, 12).reduce((acc, r) => acc + r.confidence, 0) / Math.min(12, sellRows.length)
      : 100 - dailyScore;

  const btcScore = btcAssessment?.unifiedScore ?? dailyScore;

  // AL Signal Strength (0..100): 4H + Daily + Weekly + Monthly + Macro Liquidity + BTC + Scanner Bull Breadth
  const alSignalStrength = Math.round(
    clamp(
      fourHourScore * 0.12 +
        dailyScore * 0.22 +
        weeklyScore * 0.18 +
        monthlyScore * 0.1 +
        macroScore * 0.16 +
        liqNorm * 0.08 +
        btcScore * 0.06 +
        (totalScanned > 0 ? scannerBullShare * 0.65 + confirmedBuyAvgConf * 0.35 : dailyScore) * 0.08,
      4,
      96
    )
  );

  // SAT Signal Strength (0..100): Inverse 4H + Daily + Weekly + Monthly + Risk-Off Macro + Scanner Bear Breadth
  const satSignalStrength = Math.round(
    clamp(
      (100 - fourHourScore) * 0.12 +
        (100 - dailyScore) * 0.22 +
        (100 - weeklyScore) * 0.18 +
        (100 - monthlyScore) * 0.1 +
        (100 - macroScore) * 0.16 +
        (100 - liqNorm) * 0.08 +
        (100 - btcScore) * 0.06 +
        (totalScanned > 0 ? scannerBearShare * 0.65 + confirmedSellAvgConf * 0.35 : 100 - dailyScore) * 0.08,
      4,
      96
    )
  );

  // Alım Güveni (0..100): Strictly penalizes buying against Weekly/Daily/Monthly downtrends or Risk-Off macro
  const fourHourPenalty = fourHourVerdict?.bias === 'SAT' ? -4 : fourHourVerdict?.bias === 'AL' ? 3 : 0;
  const dailyPenalty = dailyVerdict?.bias === 'SAT' ? -9 : dailyVerdict?.bias === 'AL' ? 5 : -2;
  const weeklyPenalty = weeklyVerdict?.bias === 'SAT' ? -9 : weeklyVerdict?.bias === 'AL' ? 5 : -2;
  const monthlyPenalty = monthlyVerdict?.bias === 'SAT' ? -5 : monthlyVerdict?.bias === 'AL' ? 3 : 0;
  const buyConfidence = Math.round(
    clamp(
      alSignalStrength * 0.72 +
        (alSignalStrength - satSignalStrength) * 0.22 +
        macroScore * 0.18 +
        fourHourPenalty +
        dailyPenalty +
        weeklyPenalty +
        monthlyPenalty,
      5,
      95
    )
  );

  const netDirectionalEdge = alSignalStrength - satSignalStrength;
  const overallBias: 'AL' | 'SAT' | 'BEKLE' =
    netDirectionalEdge >= 14 && buyConfidence >= 56
      ? 'AL'
      : netDirectionalEdge <= -14
      ? 'SAT'
      : 'BEKLE';

  const overallHeadline =
    overallBias === 'AL'
      ? 'YUKARI YÖNLÜ TREND · LONG ÖNCELİKLİ'
      : overallBias === 'SAT'
      ? 'AŞAĞI YÖNLÜ BASKI · SHORT / KORUMA ÖNCELİKLİ'
      : 'KARARSIZ BANT · SEÇİCİ İŞLEM & BEKLE';

  const activeHorizonForms = [weeklyVerdict, dailyVerdict, monthlyVerdict, fourHourVerdict]
    .map((v) => (v?.formationTag ? `${v.horizon.toUpperCase()}: ${v.formationTag}` : null))
    .filter((x): x is string => Boolean(x));

  const overallSummary =
    overallBias === 'AL'
      ? `Günlük, haftalık ve aylık indikatörler (UT+NW · TDI · STC · Supertrend), mum formasyonları ve makro likidite konsensüsü yukarı hizalı${
          activeHorizonForms.length > 0 ? ` (${activeHorizonForms[0]})` : ''
        }; geri çekilmelerde güçlü LONG sinyalleri öne çıkıyor.`
      : overallBias === 'SAT'
      ? `Günlük, haftalık ve aylık yapı; makro baskı, güçlü indikatörler (ST · UT+NW · TDI · STC) ve formasyon konsensüsüyle aşağı eğilimde${
          activeHorizonForms.length > 0 ? ` (${activeHorizonForms[0]})` : ''
        }; yeni alımlarda acele edilmemeli, teyitli SHORT veya dip dönüşleri izlenmeli.`
      : `Günlük, haftalık ve aylık makro/indikatör/formasyon konsensüsü geçiş fazında${
          activeHorizonForms.length > 0 ? ` (${activeHorizonForms[0]})` : ''
        }; yalnızca yüksek güvene sahip destek/direnç teyitli işlemler tercih edilmeli.`;

  const buyConfidenceVerdict =
    buyConfidence >= 68
      ? 'Yüksek · Alıma Uygun'
      : buyConfidence >= 48
      ? 'Orta · Seçici Kurulum'
      : 'Düşük · Alım İçin Bekle';

  const renderBiasChip = (bias?: 'AL' | 'SAT' | 'NÖTR') => {
    if (bias === 'AL') {
      return {
        label: 'YUKARI',
        color: 'text-emerald-600 dark:text-emerald-400',
        Icon: ArrowUpRight,
      };
    }
    if (bias === 'SAT') {
      return {
        label: 'AŞAĞI',
        color: 'text-rose-600 dark:text-rose-400',
        Icon: ArrowDownRight,
      };
    }
    return {
      label: 'YATAY',
      color: 'text-amber-600 dark:text-amber-400',
      Icon: Minus,
    };
  };

  return (
    <div className="space-y-4">
      {/* Top Clean Market Anchors (BTC & ETH Price Only) */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onOpenCoin('BTCUSDT')}
          className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-3.5 py-2.5 text-left hover:border-sky-500/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <CoinLogo symbol="BTCUSDT" size={24} />
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">BTCUSDT</div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                {btcTicker ? `$${formatPrice(btcTicker.lastPrice)}` : 'Veri bekleniyor'}
              </div>
            </div>
          </div>
          <div className="text-right font-mono tabular-nums shrink-0">
            <div
              className={`text-xs font-bold ${
                (btcTicker?.priceChangePercent ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {btcTicker ? formatPct(btcTicker.priceChangePercent) : '—'}
            </div>
            <div className="text-[10px] text-slate-400">24s</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenCoin('ETHUSDT')}
          className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-3.5 py-2.5 text-left hover:border-sky-500/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <CoinLogo symbol="ETHUSDT" size={24} />
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">ETHUSDT</div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                {ethTicker ? `$${formatPrice(ethTicker.lastPrice)}` : 'Veri bekleniyor'}
              </div>
            </div>
          </div>
          <div className="text-right font-mono tabular-nums shrink-0">
            <div
              className={`text-xs font-bold ${
                (ethTicker?.priceChangePercent ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {ethTicker ? formatPct(ethTicker.priceChangePercent) : '—'}
            </div>
            <div className="text-[10px] text-slate-400">24s</div>
          </div>
        </button>
      </div>

      {/* Primary Uncluttered Market Direction + 4H/1D/1W/1M Macro + Indicator + Formation Consortium */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
        {/* Main Direction Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span>Piyasa Yön Tayini</span>
              <span aria-hidden="true">·</span>
              <span>Makro, Mum Formasyonu &amp; Güçlü İndikatör Konsensüsü</span>
            </div>
            <h1
              className={`text-sm sm:text-base font-extrabold tracking-tight ${
                overallBias === 'AL'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : overallBias === 'SAT'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {overallHeadline}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-4xl">
              {overallSummary}
            </p>
          </div>
          {onOpenMacro && (
            <button
              type="button"
              onClick={() => onOpenMacro('BTC')}
              className="inline-flex items-center gap-1 self-start sm:self-center text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Makro Detay</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* 3 Decision Gauges: Alım Güveni, AL Sinyal Gücü, SAT Sinyal Gücü */}
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800">
          <div className="p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">Alım Güveni</span>
              <span
                className={`font-mono font-extrabold text-sm tabular-nums ${
                  buyConfidence >= 65
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : buyConfidence >= 48
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                %{buyConfidence}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  buyConfidence >= 65
                    ? 'bg-emerald-500'
                    : buyConfidence >= 48
                    ? 'bg-amber-500'
                    : 'bg-rose-500'
                }`}
                style={{ width: `${buyConfidence}%` }}
              />
            </div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {buyConfidenceVerdict}
            </div>
          </div>

          <div className="p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">LONG (AL) Sinyal Gücü</span>
              <span className="font-mono font-extrabold text-sm tabular-nums text-emerald-600 dark:text-emerald-400">
                {alSignalStrength}/100
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${alSignalStrength}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>{describeStrengthLevel(alSignalStrength)} Alım İvmesi</span>
              {totalScanned > 0 && (
                <span className="font-mono tabular-nums">{buyRows.length} parite LONG</span>
              )}
            </div>
          </div>

          <div className="p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">SHORT (SAT) Sinyal Gücü</span>
              <span className="font-mono font-extrabold text-sm tabular-nums text-rose-600 dark:text-rose-400">
                {satSignalStrength}/100
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-rose-500 transition-all"
                style={{ width: `${satSignalStrength}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>{describeStrengthLevel(satSignalStrength)} Satış Baskısı</span>
              {totalScanned > 0 && (
                <span className="font-mono tabular-nums">{sellRows.length} parite SHORT</span>
              )}
            </div>
          </div>
        </div>

        {/* Clean 4H · 1D · 1W · 1M Consortium Strip (Macro + Leading Indicators + Candle/Chart Formations) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
          {[
            {
              title: '4 Saatlik Yön (4H)',
              verdict: fourHourVerdict,
              fallbackScore: fourHourScore,
              desc:
                fourHourVerdict?.stance ||
                (fourHourScore >= 58
                  ? '4H momentum yukarı hizalı'
                  : fourHourScore <= 42
                  ? '4H kısa vadeli satış baskısı'
                  : '4H konsolidasyon bandı'),
            },
            {
              title: 'Günlük Yön (1D)',
              verdict: dailyVerdict,
              fallbackScore: dailyScore,
              desc:
                dailyVerdict?.stance ||
                (dailyScore >= 58
                  ? 'Günlük trend pozitif bölgede'
                  : dailyScore <= 42
                  ? 'Günlük yapıda satış baskısı hakim'
                  : 'Günlük fiyat dengelenme bandında'),
            },
            {
              title: 'Haftalık Yön (1W)',
              verdict: weeklyVerdict,
              fallbackScore: weeklyScore,
              desc:
                weeklyVerdict?.stance ||
                (weeklyScore >= 58
                  ? 'Haftalık ana trend yukarı'
                  : weeklyScore <= 42
                  ? 'Haftalık ana trend aşağı baskıda'
                  : 'Haftalık yapı geçiş fazında'),
            },
            {
              title: 'Aylık Yön (1M)',
              verdict: monthlyVerdict,
              fallbackScore: monthlyScore,
              desc:
                monthlyVerdict?.stance ||
                (monthlyScore >= 58
                  ? 'Aylık makro döngü yukarı'
                  : monthlyScore <= 42
                  ? 'Aylık makro yapı aşağı baskıda'
                  : 'Aylık yapı denge fazında'),
            },
          ].map(({ title, verdict, fallbackScore, desc }) => {
            const derivedBias: 'AL' | 'SAT' | 'NÖTR' =
              verdict?.bias ?? (fallbackScore >= 58 ? 'AL' : fallbackScore <= 42 ? 'SAT' : 'NÖTR');
            const meta = renderBiasChip(derivedBias);
            const DirIcon = meta.Icon;
            const scoreVal = verdict?.score ?? Math.round(fallbackScore);
            return (
              <div key={title} className="px-4 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{title}</span>
                  <span className={`inline-flex items-center gap-1 font-mono text-xs font-extrabold ${meta.color}`}>
                    <DirIcon className="w-3.5 h-3.5" />
                    <span>{verdict?.direction || meta.label}</span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="font-medium">{desc}</span>
                  <span className="font-mono tabular-nums text-slate-400">
                    {verdict?.consensusLabel || `Skor ${scoreVal}/100`}
                  </span>
                </div>
                {(verdict?.indicatorConsensusTag || verdict?.trendTag || verdict?.formationTag) && (
                  <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 leading-snug space-y-0.5">
                    <div>{verdict?.indicatorConsensusTag || verdict?.trendTag}</div>
                    {verdict?.formationTag && (
                      <div className="text-slate-600 dark:text-slate-300">
                        Formasyon: {verdict.formationTag}
                      </div>
                    )}
                  </div>
                )}
                {verdict?.keyLevels && (verdict.keyLevels.support || verdict.keyLevels.resistance) && (
                  <div className="font-mono text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400 pt-0.5">
                    D: {verdict.keyLevels.support ? `$${formatPrice(verdict.keyLevels.support)}` : '—'}
                    {' · '}
                    R: {verdict.keyLevels.resistance ? `$${formatPrice(verdict.keyLevels.resistance)}` : '—'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Scanner Status & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-3 sm:px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300 font-mono min-w-0">
          <span>Evren: {universeCount} coin</span>
          <span className="text-slate-400">·</span>
          <span>Son tarama: {formatTimeAgo(lastScanAt)}</span>
          <span className="text-slate-400">·</span>
          <span>Kaynak: {dataSourceLabel}</span>
        </div>
        <button
          type="button"
          onClick={onStartScan}
          disabled={scanProgress.running}
          className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-3.5 py-2 min-h-[40px] rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanProgress.running ? 'animate-spin' : ''}`} />
          <span>
            {scanProgress.running
              ? `Taranıyor ${scanProgress.done}/${scanProgress.total} (${scanProgress.currentSymbol})`
              : '200 Coin Tara'}
          </span>
        </button>
      </div>

      {/* Separated Best Long & Best Short Opportunities */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-xs font-bold tracking-wide text-emerald-500">EN İYİ LONG FIRSATLARI</h2>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">{topLong.length} / 5 fırsat</span>
          </div>
          {topLong.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              {scanProgress.running
                ? 'Tarama sonuçları geliyor...'
                : 'Şu anda kriterlere uyan net LONG fırsatı bulunmuyor.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {topLong.map((row) => (
                <button
                  key={row.symbol}
                  type="button"
                  onClick={() => onOpenCoin(row.symbol)}
                  className="flex w-full items-center justify-between gap-2 px-3 sm:px-4 py-2.5 min-h-[50px] hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CoinLogo symbol={row.symbol} size={24} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold font-mono text-slate-900 dark:text-white">
                        <span className="truncate">{row.symbol}</span>
                        <span className="text-[10px] font-semibold text-emerald-500">LONG</span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {getHorizonText(row)} · R:R {row.riskReward} · {row.estimatedDuration}
                        {row.formationLabel && row.formationLabel !== '—' ? ` · ${row.formationLabel}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 sm:gap-3 shrink-0 font-mono text-xs tabular-nums">
                    <div className="text-right">
                      <div className="font-semibold">${formatPrice(row.price)}</div>
                      <div className={row.change24h >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                        {formatPct(row.change24h)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-emerald-500">{row.signalClass}</div>
                      <div className="text-[11px] text-slate-400">%{row.confidence}</div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-xs font-bold tracking-wide text-rose-500">EN İYİ SHORT FIRSATLARI</h2>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">{topShort.length} / 5 fırsat</span>
          </div>
          {topShort.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              {scanProgress.running
                ? 'Tarama sonuçları geliyor...'
                : 'Şu anda kriterlere uyan net SHORT fırsatı bulunmuyor.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {topShort.map((row) => (
                <button
                  key={row.symbol}
                  type="button"
                  onClick={() => onOpenCoin(row.symbol)}
                  className="flex w-full items-center justify-between gap-2 px-3 sm:px-4 py-2.5 min-h-[50px] hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CoinLogo symbol={row.symbol} size={24} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold font-mono text-slate-900 dark:text-white">
                        <span className="truncate">{row.symbol}</span>
                        <span className="text-[10px] font-semibold text-rose-500">SHORT</span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {getHorizonText(row)} · R:R {row.riskReward} · {row.estimatedDuration}
                        {row.formationLabel && row.formationLabel !== '—' ? ` · ${row.formationLabel}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 sm:gap-3 shrink-0 font-mono text-xs tabular-nums">
                    <div className="text-right">
                      <div className="font-semibold">${formatPrice(row.price)}</div>
                      <div className={row.change24h >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                        {formatPct(row.change24h)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-rose-500">{row.signalClass}</div>
                      <div className="text-[11px] text-slate-400">%{row.confidence}</div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recommended Top 5 Opportunities in Clean Full-Width Rows */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
              ÖNERİLEN EN İYİ 5 FIRSAT (MAKRO · FORMASYON · İNDİKATÖR KONSENSÜSÜ)
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Makro rejim, çoklu zaman dilimi uyumu, AutoFib ve formasyon onayına göre en yüksek verimli 5 işlem satırı
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {recommendedTop5.length} / 5 öneri
          </span>
        </div>

        {recommendedTop5.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            {scanProgress.running
              ? 'Konsensüs taraması devam ediyor...'
              : 'Yüksek konsensüs kriterlerini sağlayan en iyi 5 fırsat için 200 coin taramasını çalıştırın.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {recommendedTop5.map(({ row, side, macroAligned }, idx) => {
              const isLongSide = side === 'LONG';
              const consParts = [
                macroAligned ? 'Makro Uyumlu' : 'Seçici Kurulum',
                `TF Uyum %${row.tfAlignmentScore}`,
                row.fibStatus && row.fibStatus !== 'NÖTR' ? `Fib ${row.fibStatus}` : null,
                row.formationLabel && row.formationLabel !== '—' ? row.formationLabel : null,
                row.temporalSupportPct ? `İndikatör %${row.temporalSupportPct}` : null,
              ].filter((x): x is string => Boolean(x));

              return (
                <button
                  key={row.symbol}
                  type="button"
                  onClick={() => onOpenCoin(row.symbol)}
                  className="grid w-full grid-cols-1 md:grid-cols-[190px_130px_1fr_auto] items-center gap-2 md:gap-4 px-4 py-3 min-h-[54px] hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs font-mono font-bold text-slate-400 w-5 shrink-0 tabular-nums">
                      #{idx + 1}
                    </span>
                    <CoinLogo symbol={row.symbol} size={24} />
                    <div className="min-w-0">
                      <div className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                        {row.symbol}
                      </div>
                      <div className="text-[10.5px] font-mono text-slate-500 truncate">
                        {row.tradeHorizon === 'UZUN SÜRELİ' ? 'Ana Trend' : 'Scalp / Gün İçi'} · {row.estimatedDuration}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center md:block gap-3 font-mono text-xs tabular-nums">
                    <div className={`font-extrabold ${isLongSide ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {side} · {row.signalClass}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Güven %{row.confidence} · R:R {row.riskReward}
                    </div>
                  </div>

                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 leading-snug">
                    {consParts.join(' · ')}
                  </div>

                  <div className="flex items-center justify-between md:justify-end gap-3 font-mono text-xs tabular-nums shrink-0">
                    <div className="md:text-right">
                      <div className="font-semibold text-slate-900 dark:text-white">${formatPrice(row.price)}</div>
                      <div className={row.change24h >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                        {formatPct(row.change24h)}
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Aktif ERKEN Dönüş Radar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold tracking-wide text-slate-700 dark:text-slate-200">
            AKTİF ERKEN DÖNÜŞ RADARI ({earlyRadar.length})
          </h2>
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            Dip Dönüşü (ERKEN AL): {earlyDips.length} · Tepe Dönüşü (ERKEN SAT): {earlyTops.length}
          </div>
        </div>
        {earlyRadar.length === 0 ? (
          <p className="text-xs text-slate-500">Şu anda taramada kriterlere uyan aktif ERKEN dönüş sinyali bulunmuyor.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {earlyRadar.map((row) => {
              const isEarlyBuy = row.signalClass === 'ERKEN AL';
              const metaParts = [
                `R:R ${row.riskReward}`,
                row.bub3State !== 'NÖTR' ? `BUB3 ${row.bub3State}` : `RSI ${Math.round(row.rsi)}`,
                row.formationLabel && row.formationLabel !== '—' ? row.formationLabel : null,
              ].filter((x): x is string => Boolean(x));

              return (
                <button
                  key={row.symbol}
                  type="button"
                  onClick={() => onOpenCoin(row.symbol)}
                  className="flex flex-col justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <CoinLogo symbol={row.symbol} size={22} />
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-bold text-slate-900 dark:text-white truncate">
                          {row.symbol}
                        </div>
                        <div className="text-[10.5px] font-mono tabular-nums text-slate-500">
                          ${formatPrice(row.price)} ·{' '}
                          <span className={row.change24h >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                            {formatPct(row.change24h)}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono shrink-0 tabular-nums">
                      <div
                        className={`text-[11px] font-bold ${
                          isEarlyBuy ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {isEarlyBuy ? 'ERKEN AL · DİP' : 'ERKEN SAT · TEPE'}
                      </div>
                      <div className="text-[10px] text-slate-400">Güven %{row.confidence}</div>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug line-clamp-2">
                    {row.reasonSummary || `${row.pattern4H !== '—' ? row.pattern4H : 'Çoklu osilatör dönüş teyidi'}`}
                  </p>

                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate border-t border-slate-100 dark:border-slate-800/70 pt-1.5">
                    {metaParts.join(' · ')}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Top-5 FIFO Volume Bursts (Bottom of Dashboard) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
              ANLIK HACİM PATLAMALARI (SON 5 · YUKARI / AŞAĞI)
            </h2>
            <p className="text-[10px] font-mono text-slate-500">
              Yalnızca kapanmış mumlarda anlamlı hacim sıçramaları (RVOL ≥ 2.4x · |Δ| ≥ %0.8 · 30 dk tekil koruma)
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {volumeBursts.slice(0, 5).length} / 5 kayıt
          </span>
        </div>

        {volumeBursts.length === 0 ? (
          <div className="p-5 text-center text-xs text-slate-500">
            Canlı akış ve 200 coin taraması sırasında tespit edilen ani yukarı/aşağı hacim girişleri burada zaman damgasıyla listelenir.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {volumeBursts.slice(0, 5).map((b, idx) => {
              const isUp = b.direction === 'YUKARI';
              const candleClock = new Date(b.candleTime * 1000).toLocaleTimeString('tr-TR', {
                hour: '2-digit',
                minute: '2-digit',
              });
              const detectedClock = new Date(b.detectedAt).toLocaleTimeString('tr-TR', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onOpenCoin(b.symbol)}
                  className="flex w-full items-center justify-between gap-2 px-3 sm:px-4 py-2.5 min-h-[48px] hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[11px] font-mono font-bold text-slate-400 w-4 shrink-0">
                      #{idx + 1}
                    </span>
                    <CoinLogo symbol={b.symbol} size={22} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                          {b.symbol}
                        </span>
                        <span
                          className={`inline-flex items-center gap-0.5 text-[10px] font-mono font-bold ${
                            isUp ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          {isUp ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                          {b.direction}
                        </span>
                        <span className="text-[10px] font-mono text-sky-500 font-semibold">
                          · RVOL {b.rvol.toFixed(1)}x
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 truncate">
                        Mum: {candleClock} ({b.timeframe}) · Tespit: {detectedClock} · Hacim {formatCompactUsd(b.quoteVolumeUsdt)}
                      </div>
                    </div>
                  </div>

                  <div className="text-right font-mono text-xs tabular-nums shrink-0">
                    <div className="font-semibold text-slate-900 dark:text-white">${formatPrice(b.price)}</div>
                    <div className={isUp ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                      {b.priceChangePct >= 0 ? `+${b.priceChangePct.toFixed(2)}%` : `${b.priceChangePct.toFixed(2)}%`}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});
