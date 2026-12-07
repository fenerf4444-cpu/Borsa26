import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  ISeriesApi,
  LineStyle,
  SeriesMarker,
  Time,
  createChart,
} from 'lightweight-charts';
import { ChevronDown, ChevronUp, Maximize2, Minimize2, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import {
  Candle,
  MacroAssetKey,
  MacroData,
  MacroMarketSeriesBundle,
  OnChainWhaleData,
} from '../types/nexus';
import { computeBub3 } from '../engine/bub3';
import {
  calcEMA,
  calcNonRepaintingNW,
  calcRSI,
  calcSupertrend,
  calcUTBot,
  candlesToArrays,
} from '../engine/indicators';
import { analyzeMacroRegime } from '../engine/macroEngine';
import { computeSmartFlowOscillator } from '../engine/quantumOscillators';
import { computeTdiPro } from '../engine/tdiPro';
import {
  fetchAltcoinSeasonIndex,
  fetchMacroMarketSeries,
} from '../services/marketData';
import { formatCompactUsd, formatPct, formatPrice, formatShortDateTime } from '../utils/format';
import { MacroCorrelationChart } from './MacroCorrelationChart';

interface MacroViewProps {
  macro: MacroData | null;
  macroSeries?: MacroMarketSeriesBundle | null;
  onChain: OnChainWhaleData | null;
  topSymbols: string[];
  theme: 'dark' | 'light';
  focusedAsset?: MacroAssetKey;
  onRefreshMacro: () => void;
}

const ASSET_TABS: { key: MacroAssetKey; shortLabel: string; desc: string }[] = [
  { key: 'BTCDOM', shortLabel: 'BTC.D', desc: 'BTCDOMUSDT · 4H' },
  { key: 'BTC', shortLabel: 'BTC', desc: 'BTCUSDT · 4H' },
  { key: 'USDTD', shortLabel: 'USDT.D', desc: 'Stablecoin Payı · 1D' },
  { key: 'OTHERSD', shortLabel: 'OTHERS.D', desc: 'Altcoin Payı · 4H' },
  { key: 'DXY', shortLabel: 'DXY', desc: 'Dolar Endeksi · 1D' },
];

function sanitizeMacroCandles(raw: Candle[]): Candle[] {
  const valid = raw
    .filter(
      (c) =>
        c &&
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.open > 0 &&
        c.high > 0 &&
        c.low > 0 &&
        c.close > 0
    )
    .sort((a, b) => a.time - b.time);
  const out: Candle[] = [];
  let prevTime = -Infinity;
  for (const c of valid) {
    const fixedHigh = Math.max(c.open, c.high, c.low, c.close);
    const fixedLow = Math.min(c.open, c.high, c.low, c.close);
    const normalized: Candle = {
      ...c,
      high: fixedHigh,
      low: fixedLow,
      volume: Number.isFinite(c.volume) ? Math.max(0, c.volume) : 0,
    };
    if (normalized.time > prevTime) {
      out.push(normalized);
      prevTime = normalized.time;
    } else if (normalized.time === prevTime && out.length > 0) {
      out[out.length - 1] = normalized;
    }
  }
  return out;
}

function sanitizeMacroLine(
  pts: { time: number; value: number }[]
): ({ time: Time; value: number } | { time: Time })[] {
  const out: ({ time: Time; value: number } | { time: Time })[] = [];
  let prevTime = -Infinity;
  for (const p of pts) {
    if (!Number.isFinite(p.time) || p.time <= prevTime) continue;
    prevTime = p.time;
    if (Number.isFinite(p.value)) {
      out.push({ time: p.time as Time, value: p.value });
    } else {
      out.push({ time: p.time as Time });
    }
  }
  return out;
}

function sanitizeMacroHist(
  pts: { time: number; value: number; color?: string }[]
): ({ time: Time; value: number; color?: string } | { time: Time })[] {
  const out: ({ time: Time; value: number; color?: string } | { time: Time })[] = [];
  let prevTime = -Infinity;
  for (const p of pts) {
    if (!Number.isFinite(p.time) || p.time <= prevTime) continue;
    prevTime = p.time;
    out.push({
      time: p.time as Time,
      value: Number.isFinite(p.value) ? p.value : 0,
      ...(p.color ? { color: p.color } : {}),
    });
  }
  return out;
}

function sanitizeMacroMarkers(markers: SeriesMarker<Time>[]): SeriesMarker<Time>[] {
  return markers
    .filter((m) => Number.isFinite(Number(m.time)))
    .sort((a, b) => Number(a.time) - Number(b.time));
}

function splitSegmentedTrend(
  candles: Candle[],
  values: Float64Array,
  direction: Int8Array,
  targetDir: 1 | -1
): ({ time: Time; value: number } | { time: Time })[] {
  const out: ({ time: Time; value: number } | { time: Time })[] = [];
  let prevTime = -Infinity;
  for (let i = 0; i < candles.length; i++) {
    const t = candles[i].time;
    if (!Number.isFinite(t) || t <= prevTime) continue;
    prevTime = t;
    const v = values[i];
    if (direction[i] === targetDir && Number.isFinite(v) && v > 0) {
      out.push({ time: t as Time, value: v });
    } else {
      out.push({ time: t as Time });
    }
  }
  return out;
}

function RsiZoneGauge({ rsi }: { rsi: number | null }) {
  if (rsi === null || !Number.isFinite(rsi)) {
    return (
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-2.5 py-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
          <span className="font-bold text-slate-500 dark:text-slate-400">RSI (14)</span>
          <span className="font-bold text-slate-400">VERİ YOK</span>
        </div>
        <div className="relative h-2 rounded-full bg-slate-200 dark:bg-slate-800" />
        <div className="flex items-center justify-between text-[9px] font-mono tabular-nums text-slate-400">
          <span>Yetersiz mum (&lt;20)</span>
        </div>
      </div>
    );
  }
  const clamped = Math.max(0, Math.min(100, rsi));
  const zoneLabel = clamped >= 70 ? 'Aşırı Alım' : clamped <= 30 ? 'Aşırı Satım' : 'Nötr Bölge';
  const valueTone =
    clamped >= 70 ? 'text-rose-500' : clamped <= 30 ? 'text-emerald-500' : 'text-sky-500';
  const dotTone =
    clamped >= 70
      ? 'bg-rose-500 ring-rose-500/30'
      : clamped <= 30
      ? 'bg-emerald-500 ring-emerald-500/30'
      : 'bg-sky-500 ring-sky-500/30';

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-2.5 py-2 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
        <span className="font-bold text-slate-500 dark:text-slate-400">RSI (14)</span>
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className={`font-extrabold ${valueTone}`}>{clamped.toFixed(1)}</span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">· {zoneLabel}</span>
        </div>
      </div>
      <div className="relative h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-visible">
        <div className="absolute inset-y-0 left-0 w-[30%] rounded-l-full bg-emerald-500/30" />
        <div className="absolute inset-y-0 left-[30%] w-[40%] bg-slate-400/15" />
        <div className="absolute inset-y-0 right-0 w-[30%] rounded-r-full bg-rose-500/30" />
        <div className="absolute top-0 bottom-0 left-[30%] w-px bg-slate-400/50" />
        <div className="absolute top-0 bottom-0 left-[70%] w-px bg-slate-400/50" />
        <span
          className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full ring-2 border border-white dark:border-[#0f1626] ${dotTone}`}
          style={{ left: `${clamped}%` }}
        />
      </div>
      <div className="flex items-center justify-between text-[9px] font-mono tabular-nums text-slate-400">
        <span>0 · Dip</span>
        <span>30</span>
        <span>50</span>
        <span>70</span>
        <span>100 · Tepe</span>
      </div>
    </div>
  );
}

function Bub3BipolarGauge({
  value,
  stateLabel,
  lastAlertType,
  lastAlertTime,
}: {
  value: number;
  stateLabel: 'AŞIRI ALIM' | 'AŞIRI SATIM' | 'NÖTR';
  lastAlertType?: 'DİP' | 'TEPE' | null;
  lastAlertTime?: number | null;
}) {
  const clamped = Math.max(-60, Math.min(60, value));
  const pctFromCenter = (Math.abs(clamped) / 60) * 50;
  const isNeg = clamped < 0;
  const tone =
    stateLabel === 'AŞIRI ALIM'
      ? 'text-rose-500'
      : stateLabel === 'AŞIRI SATIM'
      ? 'text-emerald-500'
      : 'text-slate-600 dark:text-slate-300';

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-2.5 py-2 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
        <span className="font-bold text-slate-500 dark:text-slate-400">BUB3 (-60..+60)</span>
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className={`font-extrabold ${tone}`}>
            {value > 0 ? `+${value}` : value}
          </span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">· {stateLabel}</span>
        </div>
      </div>
      <div className="relative h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        <div className="absolute top-0 bottom-0 left-[20.8%] w-px bg-emerald-500/45" />
        <div className="absolute top-0 bottom-0 left-1/2 w-px bg-slate-400/70 z-10" />
        <div className="absolute top-0 bottom-0 right-[20.8%] w-px bg-rose-500/45" />
        {isNeg ? (
          <div
            className="absolute inset-y-0 bg-emerald-500 rounded-l-full transition-all"
            style={{ right: '50%', width: `${pctFromCenter}%` }}
          />
        ) : (
          <div
            className="absolute inset-y-0 bg-rose-500 rounded-r-full transition-all"
            style={{ left: '50%', width: `${pctFromCenter}%` }}
          />
        )}
      </div>
      <div className="flex items-center justify-between gap-2 text-[9.5px] font-mono tabular-nums text-slate-400">
        <span>-35 Dip</span>
        {lastAlertType && lastAlertTime ? (
          <span
            className={`truncate font-semibold ${
              lastAlertType === 'DİP' ? 'text-emerald-500' : 'text-rose-500'
            }`}
          >
            Son {lastAlertType} · {formatShortDateTime(lastAlertTime)}
          </span>
        ) : (
          <span>0 Nötr</span>
        )}
        <span>+35 Tepe</span>
      </div>
    </div>
  );
}

export const MacroView: React.FC<MacroViewProps> = ({
  macro,
  macroSeries: propSeries,
  onChain,
  topSymbols,
  theme,
  focusedAsset,
  onRefreshMacro,
}) => {
  const [localSeries, setLocalSeries] = useState<MacroMarketSeriesBundle | null>(propSeries ?? null);
  const [loadingSeries, setLoadingSeries] = useState<boolean>(!propSeries);
  const [selectedAsset, setSelectedAsset] = useState<MacroAssetKey>(focusedAsset ?? 'BTCDOM');
  const [altSeason, setAltSeason] = useState<number | null>(null);
  const [loadingAlt, setLoadingAlt] = useState(false);

  // Sync externally focused asset (e.g. clicking BTC.D or OTHERS.D on Dashboard)
  useEffect(() => {
    if (focusedAsset) {
      setSelectedAsset(focusedAsset);
    }
  }, [focusedAsset]);

  // Macro chart indicator toggles
  const [showSupertrend, setShowSupertrend] = useState(true);
  const [showUtBot, setShowUtBot] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [showNw, setShowNw] = useState(true);
  const [macroSubPanel, setMacroSubPanel] = useState<'BUB3' | 'TDI_PRO' | 'SMART_FLOW'>('BUB3');
  const [macroWindowDays, setMacroWindowDays] = useState<'ALL' | 7 | 14 | 30>('ALL');
  const [macroFullscreen, setMacroFullscreen] = useState(false);
  const [isMacroYZoomed, setIsMacroYZoomed] = useState(false);
  const [showOthersPanel, setShowOthersPanel] = useState(true);
  const [isOthersYZoomed, setIsOthersYZoomed] = useState(false);
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const chartRef = useRef<HTMLDivElement | null>(null);
  const bubChartRef = useRef<HTMLDivElement | null>(null);
  const c1Ref = useRef<ReturnType<typeof createChart> | null>(null);
  const c2Ref = useRef<ReturnType<typeof createChart> | null>(null);
  const othersChartRef = useRef<HTMLDivElement | null>(null);
  const othersSubRef = useRef<HTMLDivElement | null>(null);
  const oc1Ref = useRef<ReturnType<typeof createChart> | null>(null);
  const oc2Ref = useRef<ReturnType<typeof createChart> | null>(null);

  useEffect(() => {
    const update = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onOrient = () => {
      update();
      if (timer) clearTimeout(timer);
      timer = setTimeout(update, 120);
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', onOrient);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', onOrient);
      if (timer) clearTimeout(timer);
    };
  }, []);

  const isLandscapeMobile = viewport.width > viewport.height && viewport.height <= 560;
  const getMacroHeights = () => {
    if (macroFullscreen) {
      if (viewport.height <= 560) {
        return {
          mainH: Math.max(175, Math.round((viewport.height - 68) * 0.59)),
          subH: Math.max(115, Math.round((viewport.height - 68) * 0.34)),
        };
      }
      return {
        mainH: Math.max(280, Math.round((viewport.height - 108) * 0.60)),
        subH: Math.max(165, Math.round((viewport.height - 108) * 0.34)),
      };
    }
    if (isLandscapeMobile) {
      return {
        mainH: Math.max(185, Math.round((viewport.height - 72) * 0.58)),
        subH: Math.max(115, Math.round((viewport.height - 72) * 0.34)),
      };
    }
    if (viewport.width < 640) {
      return {
        mainH: Math.min(340, Math.max(255, Math.round(viewport.height * 0.39))),
        subH: 155,
      };
    }
    return { mainH: 270, subH: 155 };
  };

  useEffect(() => {
    if (propSeries) {
      setLocalSeries(propSeries);
      setLoadingSeries(false);
    }
  }, [propSeries]);

  const loadSeries = async () => {
    setLoadingSeries(true);
    try {
      const bundle = await fetchMacroMarketSeries(macro);
      setLocalSeries(bundle);
    } finally {
      setLoadingSeries(false);
    }
  };

  useEffect(() => {
    if (!propSeries) {
      loadSeries();
    }
  }, [macro?.usdtDominance, macro?.total3MarketCapUsd, macro?.totalMarketCapUsd]);

  const handleFullRefresh = () => {
    onRefreshMacro();
    loadSeries();
  };

  const loadAltSeason = async () => {
    if (loadingAlt || topSymbols.length === 0) return;
    setLoadingAlt(true);
    const val = await fetchAltcoinSeasonIndex(topSymbols);
    setAltSeason(val);
    setLoadingAlt(false);
  };

  useEffect(() => {
    if (topSymbols.length > 0 && altSeason === null) {
      loadAltSeason();
    }
  }, [topSymbols.length]);

  const activeSeries = propSeries ?? localSeries;

  const intelligence = useMemo(() => {
    if (macro?.intelligence && !localSeries) return macro.intelligence;
    return analyzeMacroRegime(macro, activeSeries);
  }, [macro, activeSeries, localSeries]);

  const selectedEntry = useMemo(() => {
    if (!activeSeries) return null;
    if (selectedAsset === 'BTCDOM') return activeSeries.btcdom;
    if (selectedAsset === 'BTC') return activeSeries.btc;
    if (selectedAsset === 'USDTD') return activeSeries.usdtd;
    if (selectedAsset === 'OTHERSD') return activeSeries.othersd;
    return activeSeries.dxy;
  }, [activeSeries, selectedAsset]);

  const activeCandles = useMemo(() => {
    return sanitizeMacroCandles(selectedEntry?.candles || []);
  }, [selectedEntry]);

  const chartComputations = useMemo(() => {
    if (activeCandles.length < 30) return null;
    const arr = candlesToArrays(activeCandles);
    const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
    const ut = calcUTBot(arr.high, arr.low, arr.close, 1.45, 10, 2);
    const ema21 = calcEMA(arr.close, 21);
    const ema50 = calcEMA(arr.close, 50);
    const nw = calcNonRepaintingNW(arr.high, arr.low, arr.close, 8.0, 2.4);
    const rsi = calcRSI(arr.close, 14);
    // Strict >= 12 bar gap prevents TEPE/DİP markers from ever overlapping on mobile screens
    const bub3 = computeBub3(activeCandles, arr, 3, 12);
    const tdi = computeTdiPro(activeCandles, arr);
    const smartFlow = computeSmartFlowOscillator(activeCandles, arr);
    return { st, ut, ema21, ema50, nw, rsi, bub3, tdi, smartFlow };
  }, [activeCandles]);

  // Dedicated OTHERS.D series & indicator computations so Altcoin Dominance is always visible with full indicators
  const othersCandles = useMemo(() => {
    return sanitizeMacroCandles(activeSeries?.othersd?.candles || []);
  }, [activeSeries]);

  const othersComputations = useMemo(() => {
    if (othersCandles.length < 30) return null;
    const arr = candlesToArrays(othersCandles);
    const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
    const ut = calcUTBot(arr.high, arr.low, arr.close, 1.45, 10, 2);
    const ema21 = calcEMA(arr.close, 21);
    const ema50 = calcEMA(arr.close, 50);
    const nw = calcNonRepaintingNW(arr.high, arr.low, arr.close, 8.0, 2.4);
    const rsi = calcRSI(arr.close, 14);
    const bub3 = computeBub3(othersCandles, arr, 3, 12);
    const tdi = computeTdiPro(othersCandles, arr);
    const smartFlow = computeSmartFlowOscillator(othersCandles, arr);
    return { st, ut, ema21, ema50, nw, rsi, bub3, tdi, smartFlow };
  }, [othersCandles]);

  // Render Synchronized Macro Chart + Indicators + BUB3/TDI/SmartFlow
  useEffect(() => {
    if (!chartRef.current || !bubChartRef.current || activeCandles.length < 30 || !chartComputations) {
      return;
    }

    const isDark = theme === 'dark';
    const precision = selectedAsset === 'BTC' ? 2 : selectedAsset === 'BTCDOM' ? 1 : 2;
    const minMove = selectedAsset === 'BTC' ? 0.5 : 0.01;

    const commonOpts = {
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0b101b' : '#ffffff' },
        textColor: isDark ? '#94a3b8' : '#475569',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.06)' },
        horzLines: { color: isDark ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.06)' },
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false, // Prevents mobile vertical scroll lock in LightweightCharts body
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: false, price: true },
        axisDoubleClickReset: { time: true, price: true },
      },
      rightPriceScale: { minimumWidth: 64 },
      localization: {
        timeFormatter: (timeVal: number) => {
          const d = new Date(Number(timeVal) * 1000);
          const dd = String(d.getUTCDate()).padStart(2, '0');
          const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
          const hh = String(d.getUTCHours()).padStart(2, '0');
          const mi = String(d.getUTCMinutes()).padStart(2, '0');
          return `${dd}.${mm} ${hh}:${mi} UTC`;
        },
      },
    };

    const { mainH, subH } = getMacroHeights();
    const c1 = createChart(chartRef.current, {
      ...commonOpts,
      width: chartRef.current.clientWidth || 360,
      height: mainH,
      timeScale: { visible: false },
    });
    const c2 = createChart(bubChartRef.current, {
      ...commonOpts,
      width: bubChartRef.current.clientWidth || 360,
      height: subH,
      timeScale: {
        visible: true,
        timeVisible: true,
        tickMarkFormatter: (timeVal: number) => {
          const d = new Date(Number(timeVal) * 1000);
          const dd = String(d.getUTCDate()).padStart(2, '0');
          const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
          return `${dd}.${mm}`;
        },
      },
    });
    c1Ref.current = c1;
    c2Ref.current = c2;

    const cs = c1.addCandlestickSeries({
      upColor: '#10b981',
      downColor: '#ef4444',
      borderUpColor: '#10b981',
      borderDownColor: '#ef4444',
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
      priceFormat: { type: 'price', precision, minMove },
    });
    cs.setMarkers([]);
    cs.setData(
      activeCandles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    const { st, ut, ema21, ema50, nw, rsi, bub3, tdi, smartFlow } = chartComputations;

    // 1. EMA 21 / 50
    if (showEma) {
      const e21Line = c1.addLineSeries({
        color: '#f59e0b',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        title: 'EMA21',
      });
      e21Line.setData(
        sanitizeMacroLine(
          activeCandles.map((c, idx) => ({
            time: c.time,
            value: Number.isFinite(ema21[idx]) && ema21[idx] > 0 ? ema21[idx] : Number.NaN,
          }))
        )
      );

      const e50Line = c1.addLineSeries({
        color: '#8b5cf6',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        title: 'EMA50',
      });
      e50Line.setData(
        sanitizeMacroLine(
          activeCandles.map((c, idx) => ({
            time: c.time,
            value: Number.isFinite(ema50[idx]) && ema50[idx] > 0 ? ema50[idx] : Number.NaN,
          }))
        )
      );
    }

    // 2. NW Envelope
    if (showNw) {
      const nwUp = c1.addLineSeries({
        color: 'rgba(244,63,94,0.65)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      nwUp.setData(
        sanitizeMacroLine(
          activeCandles.map((c, idx) => ({
            time: c.time,
            value: Number.isFinite(nw.upper[idx]) && nw.upper[idx] > 0 ? nw.upper[idx] : Number.NaN,
          }))
        )
      );

      const nwLo = c1.addLineSeries({
        color: 'rgba(16,185,129,0.65)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      nwLo.setData(
        sanitizeMacroLine(
          activeCandles.map((c, idx) => ({
            time: c.time,
            value: Number.isFinite(nw.lower[idx]) && nw.lower[idx] > 0 ? nw.lower[idx] : Number.NaN,
          }))
        )
      );
    }

    // 3. Segmented Supertrend (no diagonal jump between flip regimes)
    if (showSupertrend) {
      const stBull = c1.addLineSeries({
        color: '#10b981',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      stBull.setData(splitSegmentedTrend(activeCandles, st.line, st.direction, 1) as { time: Time; value: number }[]);

      const stBear = c1.addLineSeries({
        color: '#ef4444',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      stBear.setData(splitSegmentedTrend(activeCandles, st.line, st.direction, -1) as { time: Time; value: number }[]);
    }

    // 4. Segmented UT Bot Trailing Stop
    if (showUtBot) {
      const utBull = c1.addLineSeries({
        color: '#38bdf8',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      utBull.setData(splitSegmentedTrend(activeCandles, ut.stop, ut.direction, 1) as { time: Time; value: number }[]);

      const utBear = c1.addLineSeries({
        color: '#fb923c',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      utBear.setData(splitSegmentedTrend(activeCandles, ut.stop, ut.direction, -1) as { time: Time; value: number }[]);
    }

    // Main chart markers: spaced Supertrend / UT Bot consensus flips (never overlapping!)
    const priceMarkers: SeriesMarker<Time>[] = [];
    let lastPriceMarkerIdx = -20;
    for (let i = 20; i < activeCandles.length; i++) {
      if (i - lastPriceMarkerIdx < 12) continue;
      if (st.flip[i] === 1 && ut.direction[i] === 1) {
        priceMarkers.push({
          time: activeCandles[i].time as Time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: 'ST AL',
        });
        lastPriceMarkerIdx = i;
      } else if (st.flip[i] === -1 && ut.direction[i] === -1) {
        priceMarkers.push({
          time: activeCandles[i].time as Time,
          position: 'aboveBar',
          color: '#ef4444',
          shape: 'arrowDown',
          text: 'ST SAT',
        });
        lastPriceMarkerIdx = i;
      }
    }
    cs.setMarkers(sanitizeMacroMarkers(priceMarkers));

    // Sub-chart: Switchable between BUB3+RSI, TDI Pro, and Smart Flow
    if (macroSubPanel === 'TDI_PRO' && tdi.series.length > 0) {
      const vbH = c2.addLineSeries({ color: 'rgba(18,188,201,0.7)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      const vbL = c2.addLineSeries({ color: 'rgba(18,188,201,0.7)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      const mbl = c2.addLineSeries({ color: '#f59e0b', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
      const tsl = c2.addLineSeries({ color: '#ef4444', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
      const pl = c2.addLineSeries({ color: '#10b981', lineWidth: 2, priceLineVisible: false, lastValueVisible: true });
      vbH.setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.vbHigh }))) as { time: Time; value: number }[]);
      vbL.setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.vbLow }))) as { time: Time; value: number }[]);
      mbl.setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.mbl }))) as { time: Time; value: number }[]);
      tsl.setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.tsl }))) as { time: Time; value: number }[]);
      pl.setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.rsiPl }))) as { time: Time; value: number }[]);
      pl.createPriceLine({ price: 70, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
      pl.createPriceLine({ price: 30, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
      const tMarkers: SeriesMarker<Time>[] = [];
      for (const p of tdi.series) {
        if (p.divergence) {
          const bull = p.divergence === 'BULL' || p.divergence === 'H-BULL';
          tMarkers.push({
            time: p.time as Time,
            position: bull ? 'belowBar' : 'aboveBar',
            color: bull ? '#10b981' : '#f43f5e',
            shape: bull ? 'arrowUp' : 'arrowDown',
            text: p.divergence,
          });
        } else if (p.signal) {
          tMarkers.push({
            time: p.time as Time,
            position: p.signal === 'DİP' ? 'belowBar' : 'aboveBar',
            color: p.signal === 'DİP' ? '#0ea5e9' : '#f59e0b',
            shape: 'circle',
            text: p.signal,
          });
        }
      }
      pl.setMarkers(sanitizeMacroMarkers(tMarkers));
    } else if (macroSubPanel === 'SMART_FLOW' && smartFlow.series.length > 0) {
      const cvdHist = c2.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false, priceScaleId: 'msf_cvd' });
      cvdHist.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
      const cmfLine = c2.addLineSeries({ color: '#f59e0b', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
      const flowLine = c2.addLineSeries({ color: '#10b981', lineWidth: 2, priceLineVisible: false, lastValueVisible: true });
      cvdHist.setData(
        sanitizeMacroHist(
          smartFlow.series.map((p) => ({
            time: p.time,
            value: p.cvdPulse,
            color: p.cvdPulse >= 0 ? 'rgba(16,185,129,0.45)' : 'rgba(244,63,94,0.45)',
          }))
        ) as { time: Time; value: number; color?: string }[]
      );
      cmfLine.setData(sanitizeMacroLine(smartFlow.series.map((p) => ({ time: p.time, value: p.cmfLine }))) as { time: Time; value: number }[]);
      flowLine.setData(sanitizeMacroLine(smartFlow.series.map((p) => ({ time: p.time, value: p.flowLine }))) as { time: Time; value: number }[]);
      flowLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.3)', lineWidth: 1, lineStyle: 0, title: '', axisLabelVisible: false });
      flowLine.setMarkers(
        sanitizeMacroMarkers(
          smartFlow.series
            .filter((p) => p.signal !== null)
            .map((p) => ({
              time: p.time as Time,
              position: p.signal === 'BİRİKİM' ? 'belowBar' : 'aboveBar',
              color: p.signal === 'BİRİKİM' ? '#10b981' : '#f43f5e',
              shape: p.signal === 'BİRİKİM' ? 'arrowUp' : 'arrowDown',
              text: `${p.signal} %${p.strength}`,
            }))
        )
      );
    } else {
      const bLine = c2.addLineSeries({
        color: '#38bdf8',
        lineWidth: 2,
        priceLineVisible: false,
      });
      bLine.setData(sanitizeMacroLine(bub3.series.map((p) => ({ time: p.time, value: p.bub3 }))) as { time: Time; value: number }[]);
      bLine.createPriceLine({ price: 35, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
      bLine.createPriceLine({ price: -35, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });

      const rsiLine = c2.addLineSeries({
        color: 'rgba(168,85,247,0.75)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      rsiLine.setData(
        sanitizeMacroLine(
          activeCandles.map((c, idx) => ({
            time: c.time,
            value: Number((((Number.isFinite(rsi[idx]) ? rsi[idx] : 50) - 50) * 1.6).toFixed(1)),
          }))
        ) as { time: Time; value: number }[]
      );

      const bubMarkers: SeriesMarker<Time>[] = [];
      let lastBubIdx = -20;
      bub3.series.forEach((p, idx) => {
        if (p.signal !== null && idx - lastBubIdx >= 14) {
          bubMarkers.push({
            time: p.time as Time,
            position: p.signal === 'DİP' ? 'belowBar' : 'aboveBar',
            color: p.signal === 'DİP' ? '#10b981' : '#ef4444',
            shape: p.signal === 'DİP' ? 'arrowUp' : 'arrowDown',
            text: `${p.signal} ${p.strength}`,
          });
          lastBubIdx = idx;
        }
      });
      bLine.setMarkers(sanitizeMacroMarkers(bubMarkers));
    }

    if (macroWindowDays !== 'ALL' && activeCandles.length > 5) {
      const lastT = activeCandles[activeCandles.length - 1].time;
      const firstT = activeCandles[0].time;
      const fromT = Math.max(firstT, lastT - macroWindowDays * 86400);
      if (lastT > fromT) {
        c1.timeScale().setVisibleRange({ from: fromT as Time, to: lastT as Time });
        c2.timeScale().setVisibleRange({ from: fromT as Time, to: lastT as Time });
      } else {
        c1.timeScale().fitContent();
        c2.timeScale().fitContent();
      }
    } else {
      c1.timeScale().fitContent();
      c2.timeScale().fitContent();
    }
    setIsMacroYZoomed(false);

    let isDisposed = false;
    let lock = false;
    c1.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (isDisposed || !r || lock) return;
      try {
        lock = true;
        c2.timeScale().setVisibleLogicalRange(r);
      } catch {
        // ignore transient sync error
      } finally {
        lock = false;
      }
    });
    c2.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (isDisposed || !r || lock) return;
      try {
        lock = true;
        c1.timeScale().setVisibleLogicalRange(r);
      } catch {
        // ignore transient sync error
      } finally {
        lock = false;
      }
    });

    // Enable TradingView-style right price-axis vertical scaling on both desktop mouse AND mobile touch
    const macroHostEl = chartRef.current;
    const rightAxisCell = c1.chartElement()?.querySelectorAll('tr')[0]?.children[2] as HTMLElement | undefined;
    if (rightAxisCell) {
      rightAxisCell.style.touchAction = 'none';
      rightAxisCell.style.cursor = 'ns-resize';
    }
    let macroAxisTouchActive = false;
    let macroSyncTimer: ReturnType<typeof setTimeout> | null = null;
    const syncMacroYZoom = () => {
      if (isDisposed) return;
      try {
        setIsMacroYZoomed(!c1.priceScale('right').options().autoScale);
      } catch {
        // ignore disposed chart
      }
    };
    const onMacroAxisStart = (clientX: number, isTouch: boolean) => {
      if (isDisposed) return;
      const rect = macroHostEl.getBoundingClientRect();
      if (clientX >= rect.right - 70) {
        macroAxisTouchActive = true;
        if (isTouch) c1.applyOptions({ handleScroll: { vertTouchDrag: true } });
      }
    };
    const onMacroTouchStart = (ev: TouchEvent) => {
      if (ev.touches.length === 1) onMacroAxisStart(ev.touches[0].clientX, true);
    };
    const onMacroMouseDown = (ev: MouseEvent) => onMacroAxisStart(ev.clientX, false);
    const onMacroAxisEnd = () => {
      if (macroAxisTouchActive && !isDisposed) {
        macroAxisTouchActive = false;
        c1.applyOptions({ handleScroll: { vertTouchDrag: false } });
        if (macroSyncTimer) clearTimeout(macroSyncTimer);
        macroSyncTimer = setTimeout(syncMacroYZoom, 30);
      }
    };
    const onMacroDbl = () => {
      if (macroSyncTimer) clearTimeout(macroSyncTimer);
      macroSyncTimer = setTimeout(syncMacroYZoom, 30);
    };
    macroHostEl.addEventListener('touchstart', onMacroTouchStart, { capture: true, passive: true });
    macroHostEl.addEventListener('mousedown', onMacroMouseDown, { capture: true });
    window.addEventListener('touchend', onMacroAxisEnd, { passive: true });
    window.addEventListener('touchcancel', onMacroAxisEnd, { passive: true });
    window.addEventListener('mouseup', onMacroAxisEnd);
    macroHostEl.addEventListener('dblclick', onMacroDbl);

    const onResize = () => {
      if (isDisposed) return;
      if (chartRef.current && chartRef.current.clientWidth > 0) {
        c1.applyOptions({ width: chartRef.current.clientWidth });
      }
      if (bubChartRef.current && bubChartRef.current.clientWidth > 0) {
        c2.applyOptions({ width: bubChartRef.current.clientWidth });
      }
    };
    const ro = new ResizeObserver(onResize);
    if (chartRef.current) ro.observe(chartRef.current);
    if (bubChartRef.current) ro.observe(bubChartRef.current);
    window.addEventListener('resize', onResize);

    // Ensure chart disposes safely
    const safeRemove = (chart: { remove: () => void } & { _disposed?: boolean }) => {
      try {
        chart.remove();
      } catch {
        // ignore dispose errors
      }
    };

    return () => {
      isDisposed = true;
      if (macroSyncTimer) clearTimeout(macroSyncTimer);
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      macroHostEl.removeEventListener('touchstart', onMacroTouchStart, true);
      macroHostEl.removeEventListener('mousedown', onMacroMouseDown, true);
      window.removeEventListener('touchend', onMacroAxisEnd);
      window.removeEventListener('touchcancel', onMacroAxisEnd);
      window.removeEventListener('mouseup', onMacroAxisEnd);
      macroHostEl.removeEventListener('dblclick', onMacroDbl);
      c1Ref.current = null;
      c2Ref.current = null;
      safeRemove(c1 as unknown as ISeriesApi<'Line'> & { remove: () => void });
      safeRemove(c2 as unknown as ISeriesApi<'Line'> & { remove: () => void });
    };
  }, [activeCandles, chartComputations, theme, selectedAsset, showSupertrend, showUtBot, showEma, showNw, macroSubPanel, macroWindowDays]);

  useEffect(() => {
    const { mainH, subH } = getMacroHeights();
    if (c1Ref.current && chartRef.current) {
      c1Ref.current.applyOptions({
        width: chartRef.current.clientWidth || viewport.width,
        height: mainH,
      });
    }
    if (c2Ref.current && bubChartRef.current) {
      c2Ref.current.applyOptions({
        width: bubChartRef.current.clientWidth || viewport.width,
        height: subH,
      });
    }
  }, [viewport.width, viewport.height, macroFullscreen]);

  // Dedicated OTHERS.D (Altcoin Dominance) Indicator Chart when selectedAsset !== 'OTHERSD'
  useEffect(() => {
    if (
      selectedAsset === 'OTHERSD' ||
      !showOthersPanel ||
      macroFullscreen ||
      !othersChartRef.current ||
      !othersSubRef.current ||
      othersCandles.length < 30 ||
      !othersComputations
    ) {
      return;
    }

    const isDark = theme === 'dark';
    const commonOpts = {
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0b101b' : '#ffffff' },
        textColor: isDark ? '#94a3b8' : '#475569',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.06)' },
        horzLines: { color: isDark ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.06)' },
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: false, price: true },
        axisDoubleClickReset: { time: true, price: true },
      },
      rightPriceScale: { minimumWidth: 64 },
    };

    const mainH = viewport.width < 640 ? 235 : 250;
    const subH = 140;
    const oc1 = createChart(othersChartRef.current, {
      ...commonOpts,
      width: othersChartRef.current.clientWidth || 360,
      height: mainH,
      timeScale: { visible: false },
    });
    const oc2 = createChart(othersSubRef.current, {
      ...commonOpts,
      width: othersSubRef.current.clientWidth || 360,
      height: subH,
      timeScale: { visible: true, timeVisible: true },
    });
    oc1Ref.current = oc1;
    oc2Ref.current = oc2;

    const cs = oc1.addCandlestickSeries({
      upColor: '#10b981',
      downColor: '#ef4444',
      borderUpColor: '#10b981',
      borderDownColor: '#ef4444',
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
    });
    cs.setMarkers([]);
    cs.setData(
      othersCandles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    const { st, ut, ema21, ema50, nw, rsi, bub3, tdi, smartFlow } = othersComputations;

    if (showEma) {
      oc1
        .addLineSeries({ color: '#f59e0b', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'EMA21' })
        .setData(
          sanitizeMacroLine(
            othersCandles.map((c, idx) => ({
              time: c.time,
              value: Number.isFinite(ema21[idx]) && ema21[idx] > 0 ? ema21[idx] : Number.NaN,
            }))
          )
        );
      oc1
        .addLineSeries({ color: '#8b5cf6', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'EMA50' })
        .setData(
          sanitizeMacroLine(
            othersCandles.map((c, idx) => ({
              time: c.time,
              value: Number.isFinite(ema50[idx]) && ema50[idx] > 0 ? ema50[idx] : Number.NaN,
            }))
          )
        );
    }

    if (showNw) {
      oc1
        .addLineSeries({ color: 'rgba(244,63,94,0.65)', lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false })
        .setData(
          sanitizeMacroLine(
            othersCandles.map((c, idx) => ({
              time: c.time,
              value: Number.isFinite(nw.upper[idx]) && nw.upper[idx] > 0 ? nw.upper[idx] : Number.NaN,
            }))
          )
        );
      oc1
        .addLineSeries({ color: 'rgba(16,185,129,0.65)', lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false })
        .setData(
          sanitizeMacroLine(
            othersCandles.map((c, idx) => ({
              time: c.time,
              value: Number.isFinite(nw.lower[idx]) && nw.lower[idx] > 0 ? nw.lower[idx] : Number.NaN,
            }))
          )
        );
    }

    if (showSupertrend) {
      oc1
        .addLineSeries({ color: '#10b981', lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
        .setData(splitSegmentedTrend(othersCandles, st.line, st.direction, 1) as { time: Time; value: number }[]);
      oc1
        .addLineSeries({ color: '#ef4444', lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
        .setData(splitSegmentedTrend(othersCandles, st.line, st.direction, -1) as { time: Time; value: number }[]);
    }

    if (showUtBot) {
      oc1
        .addLineSeries({ color: '#38bdf8', lineWidth: 1, lineStyle: LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false })
        .setData(splitSegmentedTrend(othersCandles, ut.stop, ut.direction, 1) as { time: Time; value: number }[]);
      oc1
        .addLineSeries({ color: '#fb923c', lineWidth: 1, lineStyle: LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false })
        .setData(splitSegmentedTrend(othersCandles, ut.stop, ut.direction, -1) as { time: Time; value: number }[]);
    }

    const priceMarkers: SeriesMarker<Time>[] = [];
    let lastIdx = -20;
    for (let i = 20; i < othersCandles.length; i++) {
      if (i - lastIdx < 12) continue;
      if (st.flip[i] === 1 && ut.direction[i] === 1) {
        priceMarkers.push({
          time: othersCandles[i].time as Time,
          position: 'belowBar',
          color: '#10b981',
          shape: 'arrowUp',
          text: 'ALT AL',
        });
        lastIdx = i;
      } else if (st.flip[i] === -1 && ut.direction[i] === -1) {
        priceMarkers.push({
          time: othersCandles[i].time as Time,
          position: 'aboveBar',
          color: '#ef4444',
          shape: 'arrowDown',
          text: 'ALT SAT',
        });
        lastIdx = i;
      }
    }
    cs.setMarkers(sanitizeMacroMarkers(priceMarkers));

    if (macroSubPanel === 'TDI_PRO' && tdi.series.length > 0) {
      oc2.addLineSeries({ color: 'rgba(18,188,201,0.7)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.vbHigh }))) as { time: Time; value: number }[]);
      oc2.addLineSeries({ color: 'rgba(18,188,201,0.7)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.vbLow }))) as { time: Time; value: number }[]);
      oc2.addLineSeries({ color: '#f59e0b', lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
        .setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.mbl }))) as { time: Time; value: number }[]);
      oc2.addLineSeries({ color: '#ef4444', lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
        .setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.tsl }))) as { time: Time; value: number }[]);
      const pl = oc2.addLineSeries({ color: '#10b981', lineWidth: 2, priceLineVisible: false, lastValueVisible: true });
      pl.setData(sanitizeMacroLine(tdi.series.map((p) => ({ time: p.time, value: p.rsiPl }))) as { time: Time; value: number }[]);
    } else if (macroSubPanel === 'SMART_FLOW' && smartFlow.series.length > 0) {
      const cvdHist = oc2.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false, priceScaleId: 'o_sf' });
      cvdHist.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
      cvdHist.setData(
        sanitizeMacroHist(
          smartFlow.series.map((p) => ({
            time: p.time,
            value: p.cvdPulse,
            color: p.cvdPulse >= 0 ? 'rgba(16,185,129,0.45)' : 'rgba(244,63,94,0.45)',
          }))
        ) as { time: Time; value: number; color?: string }[]
      );
      oc2.addLineSeries({ color: '#f59e0b', lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
        .setData(sanitizeMacroLine(smartFlow.series.map((p) => ({ time: p.time, value: p.cmfLine }))) as { time: Time; value: number }[]);
      oc2.addLineSeries({ color: '#10b981', lineWidth: 2, priceLineVisible: false, lastValueVisible: true })
        .setData(sanitizeMacroLine(smartFlow.series.map((p) => ({ time: p.time, value: p.flowLine }))) as { time: Time; value: number }[]);
    } else {
      const bLine = oc2.addLineSeries({ color: '#38bdf8', lineWidth: 2, priceLineVisible: false });
      bLine.setData(sanitizeMacroLine(bub3.series.map((p) => ({ time: p.time, value: p.bub3 }))) as { time: Time; value: number }[]);
      bLine.createPriceLine({ price: 35, color: 'rgba(239,68,68,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
      bLine.createPriceLine({ price: -35, color: 'rgba(16,185,129,0.42)', lineWidth: 1, lineStyle: 2, title: '', axisLabelVisible: false });
      oc2
        .addLineSeries({ color: 'rgba(168,85,247,0.75)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
        .setData(
          sanitizeMacroLine(
            othersCandles.map((c, idx) => ({
              time: c.time,
              value: Number((((Number.isFinite(rsi[idx]) ? rsi[idx] : 50) - 50) * 1.6).toFixed(1)),
            }))
          ) as { time: Time; value: number }[]
        );
      const bubMarkers: SeriesMarker<Time>[] = [];
      let lastBubIdx = -20;
      bub3.series.forEach((p, idx) => {
        if (p.signal !== null && idx - lastBubIdx >= 14) {
          bubMarkers.push({
            time: p.time as Time,
            position: p.signal === 'DİP' ? 'belowBar' : 'aboveBar',
            color: p.signal === 'DİP' ? '#10b981' : '#ef4444',
            shape: p.signal === 'DİP' ? 'arrowUp' : 'arrowDown',
            text: `${p.signal} ${p.strength}`,
          });
          lastBubIdx = idx;
        }
      });
      bLine.setMarkers(sanitizeMacroMarkers(bubMarkers));
    }

    oc1.timeScale().fitContent();
    oc2.timeScale().fitContent();
    setIsOthersYZoomed(false);

    let isDisposed = false;
    let lock = false;
    oc1.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (isDisposed || !r || lock) return;
      try {
        lock = true;
        oc2.timeScale().setVisibleLogicalRange(r);
      } catch {
        // ignore transient sync error
      } finally {
        lock = false;
      }
    });
    oc2.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (isDisposed || !r || lock) return;
      try {
        lock = true;
        oc1.timeScale().setVisibleLogicalRange(r);
      } catch {
        // ignore transient sync error
      } finally {
        lock = false;
      }
    });

    const hostEl = othersChartRef.current;
    const rightAxisCell = oc1.chartElement()?.querySelectorAll('tr')[0]?.children[2] as HTMLElement | undefined;
    if (rightAxisCell) {
      rightAxisCell.style.touchAction = 'none';
      rightAxisCell.style.cursor = 'ns-resize';
    }
    let axisTouchActive = false;
    let othersSyncTimer: ReturnType<typeof setTimeout> | null = null;
    const syncYZoom = () => {
      if (isDisposed) return;
      try {
        setIsOthersYZoomed(!oc1.priceScale('right').options().autoScale);
      } catch {
        // ignore disposed chart
      }
    };
    const onAxisStart = (clientX: number, isTouch: boolean) => {
      if (isDisposed) return;
      const rect = hostEl.getBoundingClientRect();
      if (clientX >= rect.right - 70) {
        axisTouchActive = true;
        if (isTouch) oc1.applyOptions({ handleScroll: { vertTouchDrag: true } });
      }
    };
    const onTouchStart = (ev: TouchEvent) => {
      if (ev.touches.length === 1) onAxisStart(ev.touches[0].clientX, true);
    };
    const onMouseDown = (ev: MouseEvent) => onAxisStart(ev.clientX, false);
    const onAxisEnd = () => {
      if (axisTouchActive && !isDisposed) {
        axisTouchActive = false;
        oc1.applyOptions({ handleScroll: { vertTouchDrag: false } });
        if (othersSyncTimer) clearTimeout(othersSyncTimer);
        othersSyncTimer = setTimeout(syncYZoom, 30);
      }
    };
    const onDbl = () => {
      if (othersSyncTimer) clearTimeout(othersSyncTimer);
      othersSyncTimer = setTimeout(syncYZoom, 30);
    };
    hostEl.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    hostEl.addEventListener('mousedown', onMouseDown, { capture: true });
    window.addEventListener('touchend', onAxisEnd, { passive: true });
    window.addEventListener('touchcancel', onAxisEnd, { passive: true });
    window.addEventListener('mouseup', onAxisEnd);
    hostEl.addEventListener('dblclick', onDbl);

    const onResize = () => {
      if (isDisposed) return;
      if (othersChartRef.current && othersChartRef.current.clientWidth > 0) {
        oc1.applyOptions({ width: othersChartRef.current.clientWidth });
      }
      if (othersSubRef.current && othersSubRef.current.clientWidth > 0) {
        oc2.applyOptions({ width: othersSubRef.current.clientWidth });
      }
    };
    const ro = new ResizeObserver(onResize);
    if (othersChartRef.current) ro.observe(othersChartRef.current);
    if (othersSubRef.current) ro.observe(othersSubRef.current);
    window.addEventListener('resize', onResize);

    const safeRemove = (chart: { remove: () => void }) => {
      try {
        chart.remove();
      } catch {
        // ignore dispose errors
      }
    };

    return () => {
      isDisposed = true;
      if (othersSyncTimer) clearTimeout(othersSyncTimer);
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      hostEl.removeEventListener('touchstart', onTouchStart, true);
      hostEl.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('touchend', onAxisEnd);
      window.removeEventListener('touchcancel', onAxisEnd);
      window.removeEventListener('mouseup', onAxisEnd);
      hostEl.removeEventListener('dblclick', onDbl);
      oc1Ref.current = null;
      oc2Ref.current = null;
      safeRemove(oc1 as unknown as { remove: () => void });
      safeRemove(oc2 as unknown as { remove: () => void });
    };
  }, [
    selectedAsset,
    showOthersPanel,
    macroFullscreen,
    othersCandles,
    othersComputations,
    theme,
    showSupertrend,
    showUtBot,
    showEma,
    showNw,
    macroSubPanel,
    viewport.width,
  ]);

  const fngVal = macro?.fearGreedValue;
  const fngColor =
    fngVal === null || fngVal === undefined
      ? 'text-slate-400'
      : fngVal <= 25
      ? 'text-rose-500'
      : fngVal <= 45
      ? 'text-amber-500'
      : fngVal >= 70
      ? 'text-emerald-500'
      : 'text-sky-400';

  const activeTech = intelligence.assets[selectedAsset];
  const toneStyle =
    intelligence.marketTone === 'ALTCOİN ROTASYONU' || intelligence.marketTone === 'RİSK-ON'
      ? { border: 'border-emerald-500/40', bg: 'bg-emerald-500/5', badge: 'bg-emerald-500 text-white', bar: 'bg-emerald-500' }
      : intelligence.marketTone === 'BTC LİDERLİĞİ'
      ? { border: 'border-sky-500/40', bg: 'bg-sky-500/5', badge: 'bg-sky-500 text-white', bar: 'bg-sky-500' }
      : intelligence.marketTone === 'RİSK-OFF'
      ? { border: 'border-rose-500/40', bg: 'bg-rose-500/5', badge: 'bg-rose-500 text-white', bar: 'bg-rose-500' }
      : { border: 'border-slate-300 dark:border-slate-700', bg: 'bg-white dark:bg-[#0f1626]', badge: 'bg-slate-600 text-white', bar: 'bg-amber-500' };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">Makro · Dominans · DXY & Çapraz Piyasa Motoru</h2>
        <button
          type="button"
          onClick={handleFullRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingSeries ? 'animate-spin' : ''}`} /> Yenile
        </button>
      </div>

      {/* HERO: Makro Piyasa Yorumu & AL/SAT Sinyal Çarpanı */}
      <div className={`rounded-xl border ${toneStyle.border} ${toneStyle.bg} p-4 space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                ÇAPRAZ MAKRO ANALİZİ (BTC.D · BTC · USDT.D · OTHERS.D · DXY)
              </span>
              <span className={`px-2.5 py-0.5 rounded-md font-mono text-[11px] font-bold ${toneStyle.badge}`}>
                {intelligence.marketTone}
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              {intelligence.regimeTitle}
            </h3>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {intelligence.commentaryHeadline}
            </p>
          </div>

          <div className="w-full sm:w-44 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] p-3 space-y-1 shrink-0">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500">Makro Risk Skoru</span>
              <span className="font-mono font-bold">{intelligence.macroScore}/100</span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div className={`h-full rounded-full ${toneStyle.bar}`} style={{ width: `${intelligence.macroScore}%` }} />
            </div>
            <div className="flex justify-between text-[10px] font-mono text-slate-500 pt-0.5">
              <span>Alt AL: {intelligence.altBuyBoost >= 0 ? `+${intelligence.altBuyBoost}` : intelligence.altBuyBoost}</span>
              <span>Alt SAT: {intelligence.altSellBoost >= 0 ? `+${intelligence.altSellBoost}` : intelligence.altSellBoost}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] p-3">
            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">
              Altcoin AL / SAT Sinyallerine Doğrudan Etki
            </div>
            <div className="text-slate-800 dark:text-slate-200 font-medium">{intelligence.altcoinEffectNote}</div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] p-3">
            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">
              BTC Sinyallerine Doğrudan Etki
            </div>
            <div className="text-slate-800 dark:text-slate-200 font-medium">{intelligence.btcEffectNote}</div>
          </div>
        </div>

        {(intelligence.liquidityPulse || intelligence.rotationPhase) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            {intelligence.liquidityPulse && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    Likidite Nabzı (USDT.D · DXY · BTC)
                  </span>
                  <span
                    className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded ${
                      intelligence.liquidityPulse.score >= 15
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : intelligence.liquidityPulse.score <= -15
                        ? 'bg-rose-500/15 text-rose-500'
                        : 'bg-slate-500/15 text-slate-400'
                    }`}
                  >
                    {intelligence.liquidityPulse.label} ({intelligence.liquidityPulse.score >= 0 ? '+' : ''}
                    {intelligence.liquidityPulse.score})
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      intelligence.liquidityPulse.score >= 15
                        ? 'bg-emerald-500'
                        : intelligence.liquidityPulse.score <= -15
                        ? 'bg-rose-500'
                        : 'bg-amber-500'
                    }`}
                    style={{ width: `${Math.max(6, Math.min(100, Math.round((intelligence.liquidityPulse.score + 100) / 2)))}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                  {intelligence.liquidityPulse.detail}
                </p>
              </div>
            )}

            {intelligence.rotationPhase && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    Sermaye Rotasyon Fazı
                  </span>
                  <span
                    className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded ${
                      intelligence.rotationPhase.altcoinExposure === 'YÜKSEK'
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : intelligence.rotationPhase.altcoinExposure === 'DEFANSİF'
                        ? 'bg-rose-500/15 text-rose-500'
                        : 'bg-sky-500/15 text-sky-500'
                    }`}
                  >
                    Altcoin Riski: {intelligence.rotationPhase.altcoinExposure}
                  </span>
                </div>
                <div className="text-xs font-mono font-bold text-slate-900 dark:text-white">
                  {intelligence.rotationPhase.label}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                  {intelligence.rotationPhase.actionBias}
                </p>
              </div>
            )}
          </div>
        )}

        {intelligence.correlations && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] p-3 space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
              {[
                {
                  label: 'BTC ↔ USDT.D',
                  val: intelligence.correlations.btcVsUsdtD,
                  n: intelligence.correlations.sampleCounts?.btcVsUsdtD,
                },
                {
                  label: 'BTCDOM ↔ USDT.D',
                  val: intelligence.correlations.btcDomVsUsdtD,
                  n: intelligence.correlations.sampleCounts?.btcDomVsUsdtD,
                },
                {
                  label: 'OTHERS ↔ BTCDOM',
                  val: intelligence.correlations.othersVsBtcDom,
                  n: intelligence.correlations.sampleCounts?.othersVsBtcDom,
                },
                {
                  label: 'BTC ↔ DXY',
                  val: intelligence.correlations.btcVsDxy,
                  n: intelligence.correlations.sampleCounts?.btcVsDxy,
                },
              ].map((item) => {
                const col =
                  item.val <= -0.4
                    ? 'text-sky-500'
                    : item.val >= 0.4
                    ? 'text-emerald-500'
                    : 'text-slate-600 dark:text-slate-300';
                return (
                  <div
                    key={item.label}
                    className="flex items-center justify-between rounded-md bg-slate-50 dark:bg-[#090d16] px-2.5 py-1.5 border border-slate-200/70 dark:border-slate-800/80"
                  >
                    <span className="text-slate-500 truncate mr-1">
                      {item.label}
                      {item.n ? ` (n=${item.n})` : ''}
                    </span>
                    <span className={`font-bold shrink-0 ${col}`}>
                      {item.val >= 0 ? `+${item.val.toFixed(2)}` : item.val.toFixed(2)}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              <strong className="font-mono text-sky-500 mr-1.5">
                {intelligence.correlations.isLogReturn ? 'Log-Getiri Akışı:' : 'Öncül/Gecikmeli Akış:'}
              </strong>
              {intelligence.correlations.leadLagNote}
            </div>
          </div>
        )}

        {intelligence.commentaryBullets.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 pt-1">
            {intelligence.commentaryBullets.map((b, idx) => (
              <div
                key={idx}
                className="text-[11px] font-mono tabular-nums px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0b101b] text-slate-700 dark:text-slate-300 leading-snug"
              >
                {b}
              </div>
            ))}
          </div>
        )}

        {intelligence.horizonDiagnosis && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#0b101b] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 text-[11px]">
              <span className="font-bold tracking-wide text-slate-900 dark:text-white">
                4 SAATLİK · GÜNLÜK · HAFTALIK · AYLIK PİYASA YÖNÜ TEŞHİSİ
              </span>
              <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">
                {intelligence.horizonDiagnosis.alignmentTitle}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
              {[
                intelligence.horizonDiagnosis.fourHour,
                intelligence.horizonDiagnosis.daily,
                intelligence.horizonDiagnosis.weekly,
                intelligence.horizonDiagnosis.monthly,
              ]
                .filter((hv): hv is NonNullable<typeof hv> => Boolean(hv))
                .map((hv) => {
                  const dirColor =
                    hv.bias === 'AL'
                      ? 'text-emerald-500'
                      : hv.bias === 'SAT'
                      ? 'text-rose-500'
                      : 'text-amber-500';
                  return (
                    <div key={hv.horizon} className="p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono font-bold text-slate-500">
                          {hv.label}
                          {hv.closedBarOnly ? ' · KAPANIŞ' : ''}
                        </span>
                        <span className={`text-xs font-mono font-bold tabular-nums ${dirColor}`}>
                          {hv.direction} · {hv.isUncalibratedScore ? `Skor ${hv.score}/100` : `%${hv.confidence}`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-white">{hv.stance}</span>
                        {hv.structureLabel && (
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {hv.structureLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">{hv.summary}</p>
                      {hv.provisionalNote && (
                        <div className="text-[10px] font-mono text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1 leading-snug">
                          {hv.provisionalNote}
                        </div>
                      )}
                      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 pt-0.5">
                        <span>{hv.rsi !== null ? `RSI ${hv.rsi}` : 'RSI VERİ YOK'}</span>
                        <span>
                          D:{hv.keyLevels.support ? `$${formatPrice(hv.keyLevels.support)}` : '—'} · R:
                          {hv.keyLevels.resistance ? `$${formatPrice(hv.keyLevels.resistance)}` : '—'}
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>
            <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
              <strong className="font-mono text-slate-900 dark:text-white mr-1.5">Ana Karar:</strong>
              {intelligence.horizonDiagnosis.actionDirective}
            </div>
          </div>
        )}
      </div>

      {/* D3.js Multi-Window Cross-Asset Correlation Chart */}
      <MacroCorrelationChart
        btcdomCandles={activeSeries?.btcdom?.candles}
        usdtdCandles={activeSeries?.usdtd?.candles}
        btcCandles={activeSeries?.btc?.candles}
        othersdCandles={activeSeries?.othersd?.candles}
        dxyCandles={activeSeries?.dxy?.candles}
        correlations={intelligence.correlations}
        theme={theme}
        loading={loadingSeries}
      />

      {/* Interactive 5-Asset Technical Selector Cards with Visual RSI & BUB3 Bars */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 items-stretch">
        {ASSET_TABS.map((tab, idx) => {
          const tech = intelligence.assets[tab.key];
          const active = selectedAsset === tab.key;
          const trendColor =
            tech?.trend === 'YÜKSELİŞ'
              ? 'text-emerald-500'
              : tech?.trend === 'DÜŞÜŞ'
              ? 'text-rose-500'
              : 'text-amber-500';
          const rsiPct = tech && tech.rsi !== null ? Math.max(0, Math.min(100, tech.rsi)) : 0;
          const bubAbsPct = tech ? Math.min(50, (Math.abs(tech.bub3Value) / 60) * 50) : 0;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSelectedAsset(tab.key)}
              className={`rounded-xl border p-2.5 sm:p-3 text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                idx === ASSET_TABS.length - 1 ? 'col-span-2 sm:col-span-1' : ''
              } ${
                active
                  ? 'border-sky-500 bg-sky-500/10 ring-1 ring-sky-500/40'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] hover:border-slate-400 dark:hover:border-slate-600'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold font-mono text-slate-900 dark:text-white">{tab.shortLabel}</span>
                  {tech && (
                    <span className={`inline-flex items-center gap-0.5 text-[10px] font-mono font-bold whitespace-nowrap ${trendColor}`}>
                      {tech.trend === 'YÜKSELİŞ' ? (
                        <TrendingUp className="w-3 h-3 shrink-0" />
                      ) : tech.trend === 'DÜŞÜŞ' ? (
                        <TrendingDown className="w-3 h-3 shrink-0" />
                      ) : null}
                      {tech.trend}
                    </span>
                  )}
                </div>
                <div className="text-base font-bold font-mono tabular-nums mt-1 text-slate-900 dark:text-white">
                  {tech
                    ? `${tech.unit === '$' ? '$' : ''}${
                        tech.key === 'BTC' ? formatPrice(tech.lastValue) : tech.lastValue.toFixed(2)
                      }${tech.unit === '%' ? '%' : ''}`
                    : loadingSeries
                    ? '...'
                    : 'Veri yok'}
                </div>
              </div>

              <div className="space-y-1.5">
                {tech && (
                  <div className="grid grid-cols-2 gap-1.5 text-[9.5px] font-mono tabular-nums">
                    <div>
                      <div className="flex justify-between text-slate-500">
                        <span>RSI</span>
                        <span className="font-bold text-slate-700 dark:text-slate-200">
                          {tech.rsi !== null ? tech.rsi : 'VERİ YOK'}
                        </span>
                      </div>
                      <div className="mt-0.5 h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            rsiPct >= 70 ? 'bg-rose-500' : rsiPct <= 30 ? 'bg-emerald-500' : 'bg-sky-500'
                          }`}
                          style={{ width: `${rsiPct}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-500">
                        <span>BUB3</span>
                        <span
                          className={`font-bold ${
                            tech.bub3Value >= 35
                              ? 'text-rose-500'
                              : tech.bub3Value <= -35
                              ? 'text-emerald-500'
                              : 'text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {tech.bub3Value > 0 ? `+${tech.bub3Value}` : tech.bub3Value}
                        </span>
                      </div>
                      <div className="relative mt-0.5 h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div className="absolute inset-y-0 left-1/2 w-px bg-slate-400/70" />
                        {tech.bub3Value < 0 ? (
                          <div
                            className="absolute inset-y-0 bg-emerald-500 rounded-l-full"
                            style={{ right: '50%', width: `${bubAbsPct}%` }}
                          />
                        ) : (
                          <div
                            className="absolute inset-y-0 bg-rose-500 rounded-r-full"
                            style={{ left: '50%', width: `${bubAbsPct}%` }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div className="text-[10px] font-mono tabular-nums text-slate-500 flex items-center justify-between gap-1 pt-0.5 border-t border-slate-200/60 dark:border-slate-800/70">
                  <span className="truncate">
                    {tech
                      ? (() => {
                          const winPct =
                            macroWindowDays === 14
                              ? tech.changePct14d ?? tech.changePct7d
                              : macroWindowDays === 30
                              ? tech.changePct30d ?? tech.changePct7d
                              : tech.changePct7d;
                          const winLabel = macroWindowDays === 'ALL' ? '7g' : `${macroWindowDays}g`;
                          return `${winLabel}: ${winPct >= 0 ? '+' : ''}${winPct}%`;
                        })()
                      : tab.desc}
                  </span>
                  {tech && (
                    <span className="whitespace-nowrap shrink-0">
                      ST:{tech.supertrendDir === 1 ? 'AL' : 'SAT'}·UT:{tech.utBotDir === 1 ? 'AL' : 'SAT'}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Synchronized Multi-Asset Macro Chart with Full Technical Indicators */}
      <div
        className={
          macroFullscreen
            ? 'fixed inset-0 z-50 bg-slate-50 dark:bg-[#090d16] overflow-y-auto overscroll-contain scroll-y-smooth p-2 sm:p-3 space-y-2 pt-safe pb-safe px-safe'
            : '-mx-2.5 sm:mx-0 rounded-none sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden'
        }
      >
        <div
          className={`px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2 ${
            macroFullscreen
              ? 'sticky top-0 z-40 rounded-xl border bg-white/95 dark:bg-[#0f1626]/95 backdrop-blur-md'
              : ''
          }`}
        >
          {macroFullscreen && (
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar scroll-x-smooth pb-0.5">
              {ASSET_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setSelectedAsset(tab.key)}
                  className={`px-2 py-1 rounded text-[11px] font-mono font-bold whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedAsset === tab.key
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  {tab.shortLabel}
                </button>
              ))}
            </div>
          )}

          {/* Row 1: Title on Left + Compact Single-Line Toolbar on Right */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="text-xs sm:text-sm font-bold tracking-wide text-slate-900 dark:text-white truncate">
                {activeTech?.title || ASSET_TABS.find((t) => t.key === selectedAsset)?.shortLabel}
              </h3>
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                {ASSET_TABS.find((t) => t.key === selectedAsset)?.desc}
              </span>
            </div>

            <div className="flex items-center gap-1 text-[10.5px] font-mono overflow-x-auto no-scrollbar max-w-full">
              <div className="flex items-center rounded border border-slate-200 dark:border-slate-700 p-0.5 mr-0.5 shrink-0">
                {(['7', '14', '30', 'ALL'] as const).map((w) => {
                  const val: 'ALL' | 7 | 14 | 30 = w === 'ALL' ? 'ALL' : (Number(w) as 7 | 14 | 30);
                  const activeW = macroWindowDays === val;
                  return (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setMacroWindowDays(val)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer whitespace-nowrap ${
                        activeW
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {val === 'ALL' ? 'Tümü' : `${val}g`}
                    </button>
                  );
                })}
              </div>
              {[
                ['Supertrend', showSupertrend, () => setShowSupertrend((v) => !v)],
                ['UT Bot', showUtBot, () => setShowUtBot((v) => !v)],
                ['EMA', showEma, () => setShowEma((v) => !v)],
                ['NW', showNw, () => setShowNw((v) => !v)],
              ].map(([label, enabled, toggle]) => (
                <button
                  key={label as string}
                  type="button"
                  onClick={toggle as () => void}
                  className={`px-2 py-1 rounded border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    enabled
                      ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-400 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500'
                  }`}
                >
                  {label as string}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setMacroFullscreen((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                title={macroFullscreen ? 'Küçült' : 'Tam Ekran Grafik'}
              >
                {macroFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{macroFullscreen ? 'Küçült' : 'Tam Ekran'}</span>
              </button>
            </div>
          </div>

          {/* Row 2: Symmetrical Visual RSI & BUB3 Gauges + Aligned Signal Interpretation */}
          {activeTech && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-stretch rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-[#090d16] p-2">
              <div className="md:col-span-4">
                <RsiZoneGauge rsi={activeTech.rsi} />
              </div>
              <div className="md:col-span-4">
                <Bub3BipolarGauge
                  value={activeTech.bub3Value}
                  stateLabel={activeTech.bub3State}
                  lastAlertType={activeTech.lastAlertType}
                  lastAlertTime={activeTech.lastAlertTime}
                />
              </div>
              {!macroFullscreen && (
                <div
                  className={`md:col-span-4 flex flex-col justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-3 py-2 border-l-2 ${
                    activeTech.trend === 'YÜKSELİŞ'
                      ? 'border-l-emerald-500 text-emerald-600 dark:text-emerald-400'
                      : activeTech.trend === 'DÜŞÜŞ'
                      ? 'border-l-rose-500 text-rose-600 dark:text-rose-400'
                      : 'border-l-amber-500 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-0.5">
                    Sinyal Özeti · ST {activeTech.supertrendDir === 1 ? 'AL' : 'SAT'} / UT{' '}
                    {activeTech.utBotDir === 1 ? 'AL' : 'SAT'}
                  </div>
                  <div className="text-[11px] font-medium leading-snug">{activeTech.signalInterpretation}</div>
                </div>
              )}
            </div>
          )}
        </div>

        {activeCandles.length < 30 ? (
          <div className="p-8 text-center text-xs text-slate-500 font-mono">
            {loadingSeries
              ? `${selectedAsset} tarihsel serisi ve indikatörler yükleniyor...`
              : `${selectedAsset} için yeterli veri alınamadı. Yenile butonunu deneyin.`}
          </div>
        ) : (
          <div className={macroFullscreen ? 'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b101b] overflow-hidden' : ''}>
            <div className="relative w-full">
              <div ref={chartRef} className="w-full" />
              <div className="pointer-events-none absolute top-2 right-[70px] z-20 flex items-center gap-1.5">
                {isMacroYZoomed && (
                  <button
                    type="button"
                    onClick={() => {
                      c1Ref.current?.priceScale('right').applyOptions({ autoScale: true });
                      setIsMacroYZoomed(false);
                    }}
                    className="pointer-events-auto px-2 h-7 rounded-md bg-sky-600/90 hover:bg-sky-500 text-white font-mono text-[10px] font-bold shadow-sm cursor-pointer"
                    title="Dikey ölçeği otomatiğe sıfırla"
                  >
                    Oto
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMacroFullscreen((v) => !v)}
                  aria-label={macroFullscreen ? 'Tam ekrandan çık' : 'Tam ekran makro grafik'}
                  title={macroFullscreen ? 'Tam Ekrandan Çık' : 'Tam Ekran Grafik'}
                  className="pointer-events-auto w-7 h-7 flex items-center justify-center rounded-md bg-white/80 dark:bg-[#0f1626]/80 backdrop-blur-sm border border-slate-300/70 dark:border-slate-700/70 text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 shadow-sm transition-colors cursor-pointer"
                >
                  {macroFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                </button>
              </div>
              <div
                className="pointer-events-none absolute bottom-1.5 right-1 z-20 px-1 rounded bg-slate-900/45 dark:bg-slate-950/60 text-[9px] font-mono text-white/85 select-none"
                title="Sağ fiyat eksenini yukarı/aşağı sürükleyerek mumları büyütüp küçültün"
              >
                ↕ Ölçek
              </div>
            </div>
            <div className="border-t border-slate-200 dark:border-slate-800 relative">
              <div className="px-3 pt-1.5 pb-1 text-[10px] font-mono text-slate-400 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <select
                    value={macroSubPanel}
                    onChange={(e) => setMacroSubPanel(e.target.value as 'BUB3' | 'TDI_PRO' | 'SMART_FLOW')}
                    className="bg-transparent font-mono font-bold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                  >
                    <option value="BUB3" className="bg-white dark:bg-[#0f1626]">BUB3 (Mavi) + Normalize RSI (Mor)</option>
                    <option value="TDI_PRO" className="bg-white dark:bg-[#0f1626]">TDI Pro · VB + Dip/Tepe</option>
                    <option value="SMART_FLOW" className="bg-white dark:bg-[#0f1626]">Akıllı Para Akışı (CMF · CVD)</option>
                  </select>
                </div>
                <span>Kaynak: {selectedEntry?.source}</span>
              </div>
              <div ref={bubChartRef} className="w-full" />
            </div>
          </div>
        )}
      </div>

      {/* Dedicated OTHERS.D (Altcoin Dominansı) Chart With Full Indicators */}
      {selectedAsset !== 'OTHERSD' && !macroFullscreen && (
        <div className="-mx-2.5 sm:mx-0 rounded-none sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] overflow-hidden">
          <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-xs sm:text-sm font-bold tracking-wide text-slate-900 dark:text-white truncate">
                  {intelligence.assets.OTHERSD?.title || 'OTHERS.D (Altcoin Dominansı) · İNDİKATÖRLÜ GRAFİK'}
                </h3>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                  Altcoin Payı · 4H
                </span>
              </div>

              <div className="flex items-center gap-1.5 text-[10.5px] font-mono">
                <button
                  type="button"
                  onClick={() => setSelectedAsset('OTHERSD')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 font-semibold hover:bg-sky-500/20 cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" /> Tam Boyutta Aç
                </button>
                <button
                  type="button"
                  onClick={() => setShowOthersPanel((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {showOthersPanel ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  <span>{showOthersPanel ? 'Gizle' : 'Göster'}</span>
                </button>
              </div>
            </div>

            {intelligence.assets.OTHERSD && (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-stretch rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-[#090d16] p-2">
                <div className="md:col-span-4">
                  <RsiZoneGauge rsi={intelligence.assets.OTHERSD.rsi} />
                </div>
                <div className="md:col-span-4">
                  <Bub3BipolarGauge
                    value={intelligence.assets.OTHERSD.bub3Value}
                    stateLabel={intelligence.assets.OTHERSD.bub3State}
                    lastAlertType={intelligence.assets.OTHERSD.lastAlertType}
                    lastAlertTime={intelligence.assets.OTHERSD.lastAlertTime}
                  />
                </div>
                <div
                  className={`md:col-span-4 flex flex-col justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-3 py-2 border-l-2 ${
                    intelligence.assets.OTHERSD.trend === 'YÜKSELİŞ'
                      ? 'border-l-emerald-500 text-emerald-600 dark:text-emerald-400'
                      : intelligence.assets.OTHERSD.trend === 'DÜŞÜŞ'
                      ? 'border-l-rose-500 text-rose-600 dark:text-rose-400'
                      : 'border-l-amber-500 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400 mb-0.5">
                    <span>
                      OTHERS.D %{intelligence.assets.OTHERSD.lastValue.toFixed(2)} (7g:{' '}
                      {intelligence.assets.OTHERSD.changePct7d >= 0 ? '+' : ''}
                      {intelligence.assets.OTHERSD.changePct7d}%)
                    </span>
                    <span>
                      ST:{intelligence.assets.OTHERSD.supertrendDir === 1 ? 'AL' : 'SAT'}·UT:
                      {intelligence.assets.OTHERSD.utBotDir === 1 ? 'AL' : 'SAT'}
                    </span>
                  </div>
                  <div className="text-[11px] font-medium leading-snug">
                    {intelligence.assets.OTHERSD.signalInterpretation}
                  </div>
                </div>
              </div>
            )}
          </div>

          {showOthersPanel &&
            (othersCandles.length < 30 ? (
              <div className="p-6 text-center text-xs text-slate-500 font-mono">
                {loadingSeries
                  ? 'OTHERS.D tarihsel serisi ve indikatörler hesaplanıyor...'
                  : 'OTHERS.D grafiği için yeterli veri alınamadı.'}
              </div>
            ) : (
              <div>
                <div className="relative w-full">
                  <div ref={othersChartRef} className="w-full" />
                  {isOthersYZoomed && (
                    <button
                      type="button"
                      onClick={() => {
                        oc1Ref.current?.priceScale('right').applyOptions({ autoScale: true });
                        setIsOthersYZoomed(false);
                      }}
                      className="absolute top-2 right-[70px] z-20 px-2 h-7 rounded-md bg-sky-600/90 hover:bg-sky-500 text-white font-mono text-[10px] font-bold shadow-sm cursor-pointer"
                    >
                      Oto
                    </button>
                  )}
                  <div className="pointer-events-none absolute bottom-1.5 right-1 z-20 px-1 rounded bg-slate-900/45 dark:bg-slate-950/60 text-[9px] font-mono text-white/85 select-none">
                    ↕ Ölçek
                  </div>
                </div>
                <div className="border-t border-slate-200 dark:border-slate-800">
                  <div className="px-3 pt-1.5 pb-1 text-[10px] font-mono text-slate-400 flex items-center justify-between">
                    <span>
                      {macroSubPanel === 'TDI_PRO'
                        ? 'OTHERS.D · TDI Pro (VB + Dip/Tepe)'
                        : macroSubPanel === 'SMART_FLOW'
                        ? 'OTHERS.D · Akıllı Para Akışı (CMF · CVD)'
                        : 'OTHERS.D · BUB3 (Mavi) + Normalize RSI (Mor)'}
                    </span>
                    <span>Kaynak: {activeSeries?.othersd?.source || 'TOTAL3 / Alt Sepet'}</span>
                  </div>
                  <div ref={othersSubRef} className="w-full" />
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Macro & On-Chain Fundamentals Grid (2x4 mobile, 4x2 sm+) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5">
          <div className="text-[11px] text-slate-500">Fear & Greed</div>
          <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${fngColor}`}>
            {fngVal !== null && fngVal !== undefined ? fngVal : 'Veri yok'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {macro?.fearGreedLabel}
            {macro?.fearGreed7dTrend !== null && macro?.fearGreed7dTrend !== undefined && (
              <span> · 7g: {macro.fearGreed7dTrend >= 0 ? '+' : ''}{macro.fearGreed7dTrend}</span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5">
          <div className="text-[11px] text-slate-500">BTC Dominans (Spot Pay)</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1">
            {macro?.btcDominance !== null && macro?.btcDominance !== undefined ? `${macro.btcDominance.toFixed(2)}%` : 'Veri yok'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Kaynak: {macro?.btcDomSource}
            {macro?.btcDomEstimated ? ' (tahmini)' : ''}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5">
          <div className="text-[11px] text-slate-500">USDT.D & Stablecoin</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1">
            {macro?.usdtDominance !== null && macro?.usdtDominance !== undefined ? `${macro.usdtDominance.toFixed(2)}%` : 'Veri yok'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Toplam Stable: {formatCompactUsd(macro?.stablecoinMcapUsd)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5">
          <div className="text-[11px] text-slate-500">TOTAL / TOTAL3</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1">
            {formatCompactUsd(macro?.total3MarketCapUsd)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            TOTAL: {formatCompactUsd(macro?.totalMarketCapUsd)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5">
          <div className="text-[11px] text-slate-500">BTC / ETH 24s</div>
          <div className="text-sm font-bold font-mono tabular-nums mt-1">
            BTC {macro?.btcTicker ? `$${formatPrice(macro.btcTicker.lastPrice)} (${formatPct(macro.btcTicker.priceChangePercent)})` : '—'}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 mt-1">
            ETH {macro?.ethTicker ? `$${formatPrice(macro.ethTicker.lastPrice)} (${formatPct(macro.ethTicker.priceChangePercent)})` : '—'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5">
          <div className="text-[11px] text-slate-500">ETH/BTC & DeFi TVL</div>
          <div className="text-sm font-bold font-mono tabular-nums mt-1">
            ETH/BTC: {macro?.ethBtcRatio ?? 'Veri yok'}
          </div>
          <div className="text-xs font-mono text-slate-500 mt-1">
            DeFi TVL: {formatCompactUsd(macro?.defiTvlUsd)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5">
          <div className="text-[11px] text-slate-500">Altcoin Sezonu Endeksi (90g)</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1">
            {loadingAlt ? '...' : altSeason !== null ? `${altSeason}/100` : 'Veri yok'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {altSeason !== null ? (altSeason >= 75 ? 'Altcoin Sezonu' : altSeason <= 25 ? 'Bitcoin Sezonu' : 'Karışık Rotasyon') : 'Top-30 vs BTC'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5">
          <div className="text-[11px] text-slate-500">On-Chain & Ağ Verileri (Canlı)</div>
          <div className="text-sm font-bold font-mono tabular-nums mt-1">
            {onChain?.mvrvZScore !== undefined ? (
              <span className={onChain.mvrvZScore >= 3.2 ? 'text-rose-500' : onChain.mvrvZScore <= 0.5 ? 'text-emerald-500' : ''}>
                MVRV-Z: {onChain.mvrvZScore.toFixed(2)}
              </span>
            ) : onChain?.mempoolFastFee !== undefined ? (
              `Mempool: ${onChain.mempoolFastFee} sat/vB`
            ) : (
              'Bağlanıyor...'
            )}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1 space-y-0.5">
            {(onChain?.sopr !== undefined || onChain?.nupl !== undefined) && (
              <div className="truncate">
                {onChain?.sopr !== undefined ? `SOPR ${onChain.sopr.toFixed(3)}` : ''}
                {onChain?.nupl !== undefined ? `${onChain?.sopr !== undefined ? ' · ' : ''}NUPL ${onChain.nupl.toFixed(2)}` : ''}
              </div>
            )}
            <div className="truncate">
              {onChain?.realizedPrice ? `Realized $${formatPrice(onChain.realizedPrice)}` : ''}
              {onChain?.mempoolFastFee !== undefined
                ? `${onChain?.realizedPrice ? ' · ' : ''}${onChain.mempoolFastFee} sat/vB${onChain.mempoolCount ? ` (${onChain.mempoolCount} tx)` : ''}`
                : onChain?.source || '—'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
