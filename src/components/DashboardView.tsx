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

export const DashboardView: React.FC<DashboardViewProps> = ({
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

  const topBuy = [...scannerRows]
    .filter((r) => r.regime !== 'CHOP' && (r.isConfirmed || (r.primaryScore >= 61 && r.confidence >= 68)))
    .sort(
      (a, b) =>
        (b.isConfirmed ? 35 : 0) +
        (b.isHtfAligned ? 15 : 0) +
        b.primaryScore +
        b.confidence * 0.5 -
        ((a.isConfirmed ? 35 : 0) + (a.isHtfAligned ? 15 : 0) + a.primaryScore + a.confidence * 0.5)
    )
    .slice(0, 5);

  const topSell = [...scannerRows]
    .filter((r) => r.regime !== 'CHOP' && (r.isConfirmed || (r.primaryScore <= 39 && r.confidence >= 68)))
    .sort(
      (a, b) =>
        (b.isConfirmed ? 35 : 0) +
        (b.isHtfAligned ? 15 : 0) +
        (100 - b.primaryScore) +
        b.confidence * 0.5 -
        ((a.isConfirmed ? 35 : 0) + (a.isHtfAligned ? 15 : 0) + (100 - a.primaryScore) + a.confidence * 0.5)
    )
    .slice(0, 5);

  const earlyRadar = scannerRows.filter((r) => r.isEarly).slice(0, 8);

  // Unified 4H + Daily + Weekly + Monthly Direction & Buy/Sell Signal Strength Engine (Macro + Indicators)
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
  const liqNorm = macro?.intelligence?.liquidityPulse
    ? clamp(50 + macro.intelligence.liquidityPulse.score * 0.5, 0, 100)
    : macroScore;

  const totalScanned = scannerRows.length;
  const buyRows = scannerRows.filter((r) => r.primaryScore >= 58 || r.signalClass.includes('AL'));
  const sellRows = scannerRows.filter((r) => r.primaryScore <= 42 || r.signalClass.includes('SAT'));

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

  // Alım Güveni (0..100): Strictly penalizes buying against Weekly/Daily downtrends or Risk-Off macro
  const fourHourPenalty = fourHourVerdict?.bias === 'SAT' ? -4 : fourHourVerdict?.bias === 'AL' ? 3 : 0;
  const dailyPenalty = dailyVerdict?.bias === 'SAT' ? -9 : dailyVerdict?.bias === 'AL' ? 5 : -2;
  const weeklyPenalty = weeklyVerdict?.bias === 'SAT' ? -9 : weeklyVerdict?.bias === 'AL' ? 5 : -2;
  const buyConfidence = Math.round(
    clamp(
      alSignalStrength * 0.72 +
        (alSignalStrength - satSignalStrength) * 0.22 +
        macroScore * 0.18 +
        fourHourPenalty +
        dailyPenalty +
        weeklyPenalty,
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
      ? 'YUKARI YÖNLÜ TREND · AL ÖNCELİKLİ'
      : overallBias === 'SAT'
      ? 'AŞAĞI YÖNLÜ BASKI · SAT / KORUMA ÖNCELİKLİ'
      : 'KARARSIZ BANT · SEÇİCİ İŞLEM & BEKLE';

  const overallSummary =
    overallBias === 'AL'
      ? 'Günlük ve haftalık indikatörlerin büyük bölümü makro likidite desteğiyle yukarı hizalı; geri çekilmelerde güçlü AL sinyalleri öne çıkıyor.'
      : overallBias === 'SAT'
      ? 'Günlük ve haftalık yapı makro baskı altında aşağı yönlü seyrediyor; yeni alımlar için acele edilmemeli, yalnızca teyitli dönüş veya kısa yönlü fırsatlar izlenmeli.'
      : 'Günlük ve haftalık yönler geçiş fazında; yalnızca yüksek alım güvenine sahip ve ana destek/dirençten teyit alan işlemler tercih edilmeli.';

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
      {/* Top Clean Market Anchors (BTC & ETH Price Only — Zero Dominance/TOTAL Clutter) */}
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

      {/* Primary Uncluttered Market Direction + Daily/Weekly Synthesis + Buy Confidence & AL/SAT Power */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
        {/* Main Direction Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span>Piyasa Yön Tayini</span>
              <span aria-hidden="true">·</span>
              <span>Makro &amp; Çoklu İndikatör Sentezi</span>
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
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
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
              <span className="font-semibold text-slate-600 dark:text-slate-300">AL Sinyal Gücü</span>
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
                <span className="font-mono tabular-nums">{buyRows.length} parite AL</span>
              )}
            </div>
          </div>

          <div className="p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">SAT Sinyal Gücü</span>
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
                <span className="font-mono tabular-nums">{sellRows.length} parite SAT</span>
              )}
            </div>
          </div>
        </div>

        {/* Clean 4H · 1D · 1W · 1M Direction Strip (Closed-Candle Macro & Indicators) */}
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
            return (
              <div key={title} className="px-4 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{title}</span>
                  <span className={`inline-flex items-center gap-1 font-mono text-xs font-extrabold ${meta.color}`}>
                    <DirIcon className="w-3.5 h-3.5" />
                    <span>{verdict?.direction || meta.label}</span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-medium truncate">{desc}</span>
                  {verdict?.keyLevels && (verdict.keyLevels.support || verdict.keyLevels.resistance) && (
                    <span className="font-mono text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">
                      D:{verdict.keyLevels.support ? `$${formatPrice(verdict.keyLevels.support)}` : '—'}
                      {' · '}R:{verdict.keyLevels.resistance ? `$${formatPrice(verdict.keyLevels.resistance)}` : '—'}
                    </span>
                  )}
                </div>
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

      {/* Top 5 AL & Top 5 SHORT */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-xs font-bold tracking-wide text-emerald-500">TOP 5 AL FIRSATLARI</h2>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">{topBuy.length} / 5 öneri</span>
          </div>
          {topBuy.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              {scanProgress.running ? 'Tarama sonuçları geliyor...' : 'Henüz kriterlere uyan güçlü AL adayı yok.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {topBuy.map((row) => (
                <button
                  key={row.symbol}
                  type="button"
                  onClick={() => onOpenCoin(row.symbol)}
                  className="flex w-full items-center justify-between gap-2 px-3 sm:px-4 py-2.5 min-h-[48px] hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CoinLogo symbol={row.symbol} size={24} />
                    <div className="min-w-0">
                      <div className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                        {row.symbol}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {getHorizonText(row)} · R:R {row.riskReward} · {row.estimatedDuration}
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
            <h2 className="text-xs font-bold tracking-wide text-rose-500">TOP 5 SHORT (SAT) FIRSATLARI</h2>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">{topSell.length} / 5 öneri</span>
          </div>
          {topSell.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              {scanProgress.running ? 'Tarama sonuçları geliyor...' : 'Henüz kriterlere uyan güçlü SHORT adayı yok.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {topSell.map((row) => (
                <button
                  key={row.symbol}
                  type="button"
                  onClick={() => onOpenCoin(row.symbol)}
                  className="flex w-full items-center justify-between gap-2 px-3 sm:px-4 py-2.5 min-h-[48px] hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CoinLogo symbol={row.symbol} size={24} />
                    <div className="min-w-0">
                      <div className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                        {row.symbol}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {getHorizonText(row)} · R:R {row.riskReward} · {row.estimatedDuration}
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

      {/* Aktif ERKEN Radar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">
            AKTİF ERKEN DÖNÜŞ RADARI ({earlyRadar.length})
          </h2>
        </div>
        {earlyRadar.length === 0 ? (
          <p className="text-xs text-slate-500">Şu anda taramada aktif ERKEN dönüş sinyali bulunmuyor.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {earlyRadar.map((row) => (
              <button
                key={row.symbol}
                type="button"
                onClick={() => onOpenCoin(row.symbol)}
                className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CoinLogo symbol={row.symbol} size={22} />
                  <div className="min-w-0">
                    <div className="text-xs font-mono font-bold truncate">{row.symbol}</div>
                    <div className="text-[10px] text-slate-500 truncate">{row.reasonSummary}</div>
                  </div>
                </div>
                <span
                  className={`font-mono text-[11px] font-bold shrink-0 ${
                    row.signalClass.includes('AL') ? 'text-sky-400' : 'text-amber-500'
                  }`}
                >
                  {row.signalClass}
                </span>
              </button>
            ))}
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
};
