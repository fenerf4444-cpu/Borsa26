import React from 'react';
import { ArrowRight, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { MacroAssetKey, MacroData, ScannerCoinRow, SignalAssessment, Ticker24h, VolumeBurstEvent } from '../types/nexus';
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
    .filter((r) => r.primaryScore >= 56)
    .sort(
      (a, b) =>
        (b.isConfirmed ? 25 : 0) +
        b.primaryScore +
        b.confidence * 0.5 -
        ((a.isConfirmed ? 25 : 0) + a.primaryScore + a.confidence * 0.5)
    )
    .slice(0, 5);

  const topSell = [...scannerRows]
    .filter((r) => r.primaryScore <= 44)
    .sort(
      (a, b) =>
        (b.isConfirmed ? 25 : 0) +
        (100 - b.primaryScore) +
        b.confidence * 0.5 -
        ((a.isConfirmed ? 25 : 0) + (100 - a.primaryScore) + a.confidence * 0.5)
    )
    .slice(0, 5);

  const earlyRadar = scannerRows.filter((r) => r.isEarly).slice(0, 8);

  // Market breadth + BTC + F&G objective score
  const buyCount = scannerRows.filter((r) => r.primaryScore >= 58).length;
  const sellCount = scannerRows.filter((r) => r.primaryScore <= 42).length;
  const breadthRatio = scannerRows.length > 0 ? ((buyCount - sellCount) / scannerRows.length) * 50 + 50 : 50;
  const btcScore = btcAssessment?.unifiedScore ?? 50;
  const fngNorm = macro?.fearGreedValue ?? 50;
  const marketScore = Math.round(btcScore * 0.45 + breadthRatio * 0.4 + fngNorm * 0.15);

  const btcDomTech = macro?.intelligence?.assets?.BTCDOM;
  const othersTech = macro?.intelligence?.assets?.OTHERSD;
  const btcDomPct = macro?.btcDominance ?? btcDomTech?.lastValue ?? null;
  const othersDomPct =
    othersTech?.lastValue ??
    (macro?.total3MarketCapUsd && macro?.totalMarketCapUsd
      ? (macro.total3MarketCapUsd / macro.totalMarketCapUsd) * 100
      : null);
  const fngVal = macro?.fearGreedValue ?? null;

  return (
    <div className="space-y-4">
      {/* Top Symmetrical 6-Card Interactive KPI Strip (2x3 mobile, 3x2 tablet, 6x1 desktop) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => onOpenCoin('BTCUSDT')}
          className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3 text-left hover:border-sky-500/50 transition-colors cursor-pointer"
        >
          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">BTCUSDT</div>
            <div className="text-sm font-bold font-mono tabular-nums mt-0.5 text-slate-900 dark:text-white">
              {btcTicker ? `$${formatPrice(btcTicker.lastPrice)}` : 'Veri yok'}
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums">
            <span className={(btcTicker?.priceChangePercent ?? 0) >= 0 ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}>
              {btcTicker ? formatPct(btcTicker.priceChangePercent) : '—'}
            </span>
            <span className="text-[10px] text-slate-400">24s</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenCoin('ETHUSDT')}
          className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3 text-left hover:border-sky-500/50 transition-colors cursor-pointer"
        >
          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">ETHUSDT</div>
            <div className="text-sm font-bold font-mono tabular-nums mt-0.5 text-slate-900 dark:text-white">
              {ethTicker ? `$${formatPrice(ethTicker.lastPrice)}` : 'Veri yok'}
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums">
            <span className={(ethTicker?.priceChangePercent ?? 0) >= 0 ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}>
              {ethTicker ? formatPct(ethTicker.priceChangePercent) : '—'}
            </span>
            <span className="text-[10px] text-slate-400">24s</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenMacro?.('BTCDOM')}
          className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3 text-left hover:border-sky-500/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">BTC.D</span>
            {btcDomTech && (
              <span className="text-[10px] font-mono tabular-nums text-slate-500">
                RSI {btcDomTech.rsi !== null ? btcDomTech.rsi.toFixed(0) : '—'}
              </span>
            )}
          </div>
          <div className="text-sm font-bold font-mono tabular-nums mt-0.5 text-slate-900 dark:text-white">
            {btcDomPct !== null ? `${btcDomPct.toFixed(2)}%` : 'Veri yok'}
          </div>
          <div className="mt-2 space-y-1">
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-500 transition-all"
                style={{ width: `${btcDomPct !== null ? Math.max(8, Math.min(100, btcDomPct)) : 0}%` }}
              />
            </div>
            <div className="text-[10px] text-slate-400 truncate">{macro?.btcDomSource || 'Makro Grafik →'}</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenMacro?.('OTHERSD')}
          className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3 text-left hover:border-sky-500/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">TOTAL3 / OTHERS</span>
            {othersDomPct !== null && (
              <span className="text-[10px] font-mono tabular-nums text-sky-500 font-semibold">
                {othersDomPct.toFixed(1)}%
              </span>
            )}
          </div>
          <div className="text-sm font-bold font-mono tabular-nums mt-0.5 text-slate-900 dark:text-white">
            {formatCompactUsd(macro?.total3MarketCapUsd)}
          </div>
          <div className="mt-2 space-y-1">
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-500 transition-all"
                style={{ width: `${othersDomPct !== null ? Math.max(8, Math.min(100, othersDomPct * 1.8)) : 28}%` }}
              />
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              {othersTech
                ? `RSI ${othersTech.rsi !== null ? othersTech.rsi.toFixed(0) : '—'} · BUB3 ${othersTech.bub3Value}`
                : 'Altcoin Grafiği →'}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenMacro?.('BTC')}
          className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3 text-left hover:border-sky-500/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Fear & Greed</span>
            <span className="text-[10px] font-mono tabular-nums text-slate-400">
              {fngVal !== null ? `${fngVal}` : '—'}
            </span>
          </div>
          <div
            className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
              fngVal === null
                ? 'text-slate-400'
                : fngVal <= 25
                ? 'text-rose-500'
                : fngVal <= 45
                ? 'text-amber-500'
                : fngVal >= 65
                ? 'text-emerald-500'
                : 'text-sky-500'
            }`}
          >
            {fngVal !== null ? `${fngVal}/100` : 'Veri yok'}
          </div>
          <div className="mt-2 space-y-1">
            <div className="relative h-1.5 w-full rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500">
              {fngVal !== null && (
                <span
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-white dark:bg-slate-950 border-2 border-slate-800 dark:border-white shadow-sm"
                  style={{ left: `${Math.max(4, Math.min(96, fngVal))}%` }}
                />
              )}
            </div>
            <div className="text-[10px] text-slate-400 truncate">{macro?.fearGreedLabel || '—'}</div>
          </div>
        </button>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Piyasa Skoru</span>
            <span className="text-[10px] font-mono tabular-nums text-slate-400">
              {buyCount}A/{sellCount}S
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 mt-0.5">
            <div
              className={`text-sm font-bold font-mono tabular-nums ${
                marketScore >= 60 ? 'text-emerald-500' : marketScore <= 40 ? 'text-rose-500' : 'text-amber-500'
              }`}
            >
              {marketScore}/100
            </div>
            <svg viewBox="0 0 36 20" className="w-10 h-5 shrink-0" aria-hidden="true">
              <path
                d="M 4 18 A 14 14 0 0 1 32 18"
                fill="none"
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-800"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
              <path
                d="M 4 18 A 14 14 0 0 1 32 18"
                fill="none"
                stroke="currentColor"
                className={marketScore >= 60 ? 'text-emerald-500' : marketScore <= 40 ? 'text-rose-500' : 'text-amber-500'}
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray="44"
                strokeDashoffset={44 - (44 * Math.max(0, Math.min(100, marketScore))) / 100}
              />
            </svg>
          </div>
          <div className="mt-1.5 text-[10px] text-slate-400 font-mono tabular-nums truncate">
            {buyCount} AL · {sellCount} SAT
          </div>
        </div>
      </div>

      {/* Interactive Cross-Asset Macro & RSI/BUB3 Gauge Commentary Strip */}
      {macro?.intelligence && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 space-y-2.5 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] font-bold text-sky-600 dark:text-sky-400 tabular-nums shrink-0">
                  {macro.intelligence.marketTone} · {macro.intelligence.macroScore}/100
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-bold text-slate-900 dark:text-white truncate">
                  {macro.intelligence.regimeTitle}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                {macro.intelligence.commentaryHeadline}
              </p>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-3 font-mono text-[11px] text-slate-500 shrink-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800 pt-2 sm:pt-0 tabular-nums">
              <span>
                FR:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {macro.btcFunding !== null && macro.btcFunding !== undefined ? `${(macro.btcFunding * 100).toFixed(3)}%` : '—'}
                </strong>
                {' · '}
                L/S:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {macro.btcLongShort !== null && macro.btcLongShort !== undefined ? macro.btcLongShort.toFixed(2) : '—'}
                </strong>
              </span>
              <span>
                Alt AL:{' '}
                <strong className={macro.intelligence.altBuyBoost >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                  {macro.intelligence.altBuyBoost >= 0 ? `+${macro.intelligence.altBuyBoost}` : macro.intelligence.altBuyBoost}
                </strong>
              </span>
              {onOpenMacro && (
                <button
                  type="button"
                  onClick={() => onOpenMacro('BTCDOM')}
                  className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline font-sans font-semibold whitespace-nowrap cursor-pointer"
                >
                  Makro <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {(btcDomTech || othersTech) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
              {[
                { key: 'BTCDOM' as MacroAssetKey, label: 'BTC.D', tech: btcDomTech },
                { key: 'OTHERSD' as MacroAssetKey, label: 'OTHERS.D', tech: othersTech },
              ]
                .filter((x) => Boolean(x.tech))
                .map(({ key, label, tech }) => {
                  const t = tech!;
                  const rsiPct = t.rsi !== null ? Math.max(0, Math.min(100, t.rsi)) : 0;
                  const bubClamped = Math.max(-60, Math.min(60, t.bub3Value));
                  const bubWidthPct = (Math.abs(bubClamped) / 60) * 50;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onOpenMacro?.(key)}
                      className="grid grid-cols-[84px_1fr_1fr] items-center gap-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] px-2.5 py-1.5 text-left hover:border-sky-500/40 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold font-mono text-slate-900 dark:text-white truncate">
                          {label}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-slate-500">
                          {t.lastValue.toFixed(2)}{t.unit === '%' ? '%' : ''}
                        </div>
                      </div>

                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                          <span className="text-slate-400">RSI</span>
                          <span
                            className={`font-bold ${
                              t.rsi === null
                                ? 'text-slate-400'
                                : t.rsi >= 70
                                ? 'text-rose-500'
                                : t.rsi <= 30
                                ? 'text-emerald-500'
                                : 'text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {t.rsi !== null ? t.rsi.toFixed(1) : 'VERİ YOK'}
                          </span>
                        </div>
                        <div className="relative h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className="absolute inset-y-0 left-0 w-[30%] bg-emerald-500/20" />
                          <div className="absolute inset-y-0 right-0 w-[30%] bg-rose-500/20" />
                          <div
                            className={`h-full rounded-full ${
                              t.rsi === null
                                ? 'bg-slate-400'
                                : t.rsi >= 70
                                ? 'bg-rose-500'
                                : t.rsi <= 30
                                ? 'bg-emerald-500'
                                : 'bg-sky-500'
                            }`}
                            style={{ width: `${rsiPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                          <span className="text-slate-400">BUB3</span>
                          <span
                            className={`font-bold ${
                              t.bub3Value >= 25 ? 'text-rose-500' : t.bub3Value <= -25 ? 'text-emerald-500' : 'text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {t.bub3Value > 0 ? `+${t.bub3Value}` : t.bub3Value}
                          </span>
                        </div>
                        <div className="relative h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className="absolute inset-y-0 left-1/2 w-px bg-slate-400/60" />
                          <div
                            className={`absolute inset-y-0 ${bubClamped >= 0 ? 'bg-rose-500' : 'bg-emerald-500'}`}
                            style={{
                              left: bubClamped >= 0 ? '50%' : `${50 - bubWidthPct}%`,
                              width: `${Math.max(3, bubWidthPct)}%`,
                            }}
                          />
                        </div>
                      </div>
                    </button>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* Definitive 1D · 1W · 1M Market Direction Diagnosis */}
      {macro?.intelligence?.horizonDiagnosis && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h2 className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
                PİYASA YÖNÜ TEŞHİSİ (GÜNLÜK · HAFTALIK · AYLIK)
              </h2>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-[11px] font-mono font-semibold text-sky-600 dark:text-sky-400 truncate">
                {macro.intelligence.horizonDiagnosis.alignmentTitle}
              </span>
            </div>
            {onOpenMacro && (
              <button
                type="button"
                onClick={() => onOpenMacro('BTC')}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer shrink-0"
              >
                Detay <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
            {[
              macro.intelligence.horizonDiagnosis.daily,
              macro.intelligence.horizonDiagnosis.weekly,
              macro.intelligence.horizonDiagnosis.monthly,
            ].map((hv) => {
              const dirColor =
                hv.bias === 'AL'
                  ? 'text-emerald-500'
                  : hv.bias === 'SAT'
                  ? 'text-rose-500'
                  : 'text-amber-500';
              return (
                <div key={hv.horizon} className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono font-bold text-slate-500 dark:text-slate-400">
                      {hv.label}
                    </span>
                    <span className={`text-xs font-mono font-bold tabular-nums ${dirColor}`}>
                      {hv.direction} · {hv.isUncalibratedScore ? `Skor ${hv.score}/100` : `%${hv.confidence}`}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-white">{hv.stance}</span>
                    {hv.consensusLabel && (
                      <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {hv.consensusLabel}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                    {hv.summary}
                  </p>

                  {hv.factors && hv.factors.length > 0 && (
                    <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 divide-y divide-slate-100 dark:divide-slate-800/60 text-[10.5px] font-mono tabular-nums">
                      {hv.factors.map((f) => (
                        <div key={f.label} className="flex items-center justify-between gap-2 py-1">
                          <span className="text-slate-500 dark:text-slate-400 truncate">{f.label}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-slate-600 dark:text-slate-300">{f.valueText}</span>
                            <span
                              className={`font-bold w-8 text-right ${
                                f.vote === 'AL'
                                  ? 'text-emerald-500'
                                  : f.vote === 'SAT'
                                  ? 'text-rose-500'
                                  : 'text-slate-400'
                              }`}
                            >
                              {f.vote}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-1 pt-1.5 border-t border-slate-100 dark:border-slate-800/80 text-[10px] font-mono tabular-nums text-slate-500">
                    <div>
                      Destek:{' '}
                      <strong className="text-emerald-500">
                        {hv.keyLevels.support ? `$${formatPrice(hv.keyLevels.support)}` : '—'}
                      </strong>
                    </div>
                    <div className="text-center">
                      Pivot:{' '}
                      <strong className="text-slate-700 dark:text-slate-200">
                        {hv.keyLevels.pivot ? `$${formatPrice(hv.keyLevels.pivot)}` : '—'}
                      </strong>
                    </div>
                    <div className="text-right">
                      Direnç:{' '}
                      <strong className="text-rose-500">
                        {hv.keyLevels.resistance ? `$${formatPrice(hv.keyLevels.resistance)}` : '—'}
                      </strong>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b] text-[11px] text-slate-600 dark:text-slate-300">
            <strong className="font-mono text-slate-900 dark:text-white mr-1.5">Strateji:</strong>
            {macro.intelligence.horizonDiagnosis.actionDirective}
          </div>
        </div>
      )}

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
            <span className="text-[11px] font-mono text-slate-400">{topBuy.length} / 5 öneri</span>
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
            <span className="text-[11px] font-mono text-slate-400">{topSell.length} / 5 öneri</span>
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
              Yeni hacim patlaması (RVOL ≥ 2.0x) eklendiğinde 5. sıradaki en eski kayıt otomatik düşer
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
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
