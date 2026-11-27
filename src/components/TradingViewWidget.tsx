import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, ExternalLink, Layers, SlidersHorizontal } from 'lucide-react';
import { Timeframe } from '../types/nexus';

interface TradingViewWidgetProps {
  symbol: string;
  timeframe: Timeframe;
  theme: 'dark' | 'light';
  height?: number;
  onOpenNexusChart?: () => void;
}

type TvStudyPresetKey = 'TREND' | 'BREAKOUT' | 'MOMENTUM' | 'CLEAN';

const TV_STUDY_PRESETS: {
  key: TvStudyPresetKey;
  label: string;
  detail: string;
  studies: string[];
}[] = [
  {
    key: 'TREND',
    label: 'Trend (EMA · Supertrend · RSI)',
    detail: 'EMA + Supertrend + RSI(14)',
    studies: ['STD;EMA', 'STD;Supertrend', 'RSI@tv-basicstudies'],
  },
  {
    key: 'BREAKOUT',
    label: 'Kırılım (BB · VWAP · MACD)',
    detail: 'Bollinger Bantları + VWAP + MACD',
    studies: ['STD;Bollinger_Bands', 'STD;VWAP', 'MACD@tv-basicstudies'],
  },
  {
    key: 'MOMENTUM',
    label: 'Momentum (MA · RSI · StochRSI)',
    detail: 'Hareketli Ortalama + RSI + StochRSI',
    studies: ['MASimple@tv-basicstudies', 'RSI@tv-basicstudies', 'StochasticRSI@tv-basicstudies'],
  },
  {
    key: 'CLEAN',
    label: 'Sade (Göstergesiz)',
    detail: 'Yalnızca fiyat mumları + hacim',
    studies: [],
  },
];

const REFERENCE_PRESETS: { tvSymbol: string; label: string }[] = [
  { tvSymbol: 'BINANCE:BTCUSDT.P', label: 'BTCUSDT Vadeli' },
  { tvSymbol: 'BINANCE:ETHUSDT.P', label: 'ETHUSDT Vadeli' },
  { tvSymbol: 'CRYPTOCAP:BTC.D', label: 'BTC.D Dominans' },
  { tvSymbol: 'CRYPTOCAP:USDT.D', label: 'USDT.D Likidite' },
  { tvSymbol: 'CRYPTOCAP:OTHERS', label: 'OTHERS Altlar' },
  { tvSymbol: 'TVC:DXY', label: 'DXY Dolar Endeksi' },
  { tvSymbol: 'CBOE:VIX', label: 'VIX Volatilite' },
];

function mapTimeframeToTvInterval(tf: Timeframe): string {
  switch (tf) {
    case '1m':
      return '1';
    case '5m':
      return '5';
    case '15m':
      return '15';
    case '30m':
      return '30';
    case '1h':
      return '60';
    case '4h':
      return '240';
    case '1d':
      return 'D';
    case '1w':
      return 'W';
  }
}

export const TradingViewWidget: React.FC<TradingViewWidgetProps> = ({
  symbol,
  timeframe,
  theme,
  height = 560,
  onOpenNexusChart,
}) => {
  const activeTvSymbol = useMemo(() => {
    const clean = symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase() || 'BTCUSDT';
    return `BINANCE:${clean}.P`;
  }, [symbol]);

  const [selectedTvSymbol, setSelectedTvSymbol] = useState<string>(activeTvSymbol);
  const [tvInterval, setTvInterval] = useState<string>(() => mapTimeframeToTvInterval(timeframe));
  const [studyPreset, setStudyPreset] = useState<TvStudyPresetKey>('TREND');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const activePreset = useMemo(
    () => TV_STUDY_PRESETS.find((p) => p.key === studyPreset) ?? TV_STUDY_PRESETS[0],
    [studyPreset]
  );

  useEffect(() => {
    setSelectedTvSymbol(activeTvSymbol);
  }, [activeTvSymbol]);

  useEffect(() => {
    setTvInterval(mapTimeframeToTvInterval(timeframe));
  }, [timeframe]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.innerHTML = '';

    const widgetHost = document.createElement('div');
    widgetHost.className = 'tradingview-widget-container__widget';
    widgetHost.style.height = `${height}px`;
    widgetHost.style.width = '100%';
    container.appendChild(widgetHost);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    script.text = JSON.stringify({
      autosize: true,
      symbol: selectedTvSymbol,
      interval: tvInterval,
      timezone: 'Europe/Istanbul',
      theme: theme === 'dark' ? 'dark' : 'light',
      style: '1',
      locale: 'tr',
      allow_symbol_change: true,
      calendar: false,
      hide_top_toolbar: false,
      hide_side_toolbar: false,
      withdateranges: true,
      save_image: true,
      hide_volume: false,
      details: false,
      studies: activePreset.studies,
      support_host: 'https://www.tradingview.com',
    });
    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [selectedTvSymbol, tvInterval, theme, height, activePreset]);

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 mr-1">
              <Layers className="w-3.5 h-3.5 text-sky-500" />
              Mod B · Resmi TradingView Referans
            </span>
            <button
              type="button"
              onClick={() => setSelectedTvSymbol(activeTvSymbol)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedTvSymbol === activeTvSymbol
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {symbol}
            </button>
            {REFERENCE_PRESETS.map((preset) => (
              <button
                key={preset.tvSymbol}
                type="button"
                onClick={() => setSelectedTvSymbol(preset.tvSymbol)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedTvSymbol === preset.tvSymbol
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {onOpenNexusChart && (
              <button
                type="button"
                onClick={onOpenNexusChart}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>NQ &amp; ERKEN AL için Mod A (Grafik)</span>
              </button>
            )}
            <a
              href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(selectedTvSymbol)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-sky-500 hover:underline whitespace-nowrap shrink-0"
            >
              <span>TradingView’da Aç</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {/* Built-in TradingView Indicator Preset Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 mr-1">
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-500" />
              TradingView Göstergeleri:
            </span>
            {TV_STUDY_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setStudyPreset(p.key)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  studyPreset === p.key
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Üst araç çubuğundaki Göstergeler (fx) menüsünden ek TradingView indikatörü ekleyebilirsiniz. Özel NQ, BUB3, TDI Pro ve ERKEN AL işaretleri Mod A (Grafik sekmesi) üzerindedir.
          </span>
        </div>
      </div>

      <div
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden"
        style={{ height: `${height}px` }}
      >
        <div ref={containerRef} className="tradingview-widget-container w-full h-full" />
      </div>
    </div>
  );
};
