import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Candle, MacroCorrelationSummary } from '../types/nexus';

type CorrelationWindowDays = 7 | 14 | 30;
type CorrelationPairKey = 'BTCD_USDTD' | 'BTC_USDTD' | 'BTCD_OTHERSD' | 'BTC_DXY';

interface MacroCorrelationChartProps {
  btcdomCandles?: Candle[];
  usdtdCandles?: Candle[];
  btcCandles?: Candle[];
  othersdCandles?: Candle[];
  dxyCandles?: Candle[];
  correlations?: MacroCorrelationSummary;
  theme: 'dark' | 'light';
  loading?: boolean;
}

interface AlignedPoint {
  time: number;
  date: Date;
  aRaw: number;
  bRaw: number;
  aPct: number;
  bPct: number;
}

const PAIR_META: Record<
  CorrelationPairKey,
  { label: string; aLabel: string; bLabel: string; aColor: string; bColor: string }
> = {
  BTCD_USDTD: {
    label: 'BTC.D ↔ USDT.D',
    aLabel: 'BTC.D',
    bLabel: 'USDT.D',
    aColor: '#38bdf8',
    bColor: '#f59e0b',
  },
  BTC_USDTD: {
    label: 'BTC ↔ USDT.D',
    aLabel: 'BTC',
    bLabel: 'USDT.D',
    aColor: '#10b981',
    bColor: '#f59e0b',
  },
  BTCD_OTHERSD: {
    label: 'BTC.D ↔ OTHERS.D',
    aLabel: 'BTC.D',
    bLabel: 'OTHERS.D',
    aColor: '#38bdf8',
    bColor: '#a855f7',
  },
  BTC_DXY: {
    label: 'BTC ↔ DXY',
    aLabel: 'BTC',
    bLabel: 'DXY',
    aColor: '#10b981',
    bColor: '#f43f5e',
  },
};

function interpolateValueAtTime(candles: Candle[], targetTime: number): number | null {
  if (candles.length === 0) return null;
  if (targetTime <= candles[0].time) return candles[0].close;
  if (targetTime >= candles[candles.length - 1].time) return candles[candles.length - 1].close;

  let lo = 0;
  let hi = candles.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= targetTime) lo = mid;
    else hi = mid;
  }

  const c0 = candles[lo];
  const c1 = candles[hi];
  const dt = c1.time - c0.time;
  if (dt <= 0) return c0.close;
  const ratio = (targetTime - c0.time) / dt;
  return c0.close + (c1.close - c0.close) * ratio;
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den > 1e-12 ? num / den : 0;
}

export const MacroCorrelationChart: React.FC<MacroCorrelationChartProps> = ({
  btcdomCandles,
  usdtdCandles,
  btcCandles,
  othersdCandles,
  dxyCandles,
  correlations,
  theme,
  loading = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [width, setWidth] = useState<number>(640);
  const [hovered, setHovered] = useState<AlignedPoint | null>(null);
  const [windowDays, setWindowDays] = useState<CorrelationWindowDays>(14);
  const [pairKey, setPairKey] = useState<CorrelationPairKey>('BTCD_USDTD');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const meta = PAIR_META[pairKey];

  const { seriesA, seriesB } = useMemo(() => {
    if (pairKey === 'BTCD_USDTD') return { seriesA: btcdomCandles, seriesB: usdtdCandles };
    if (pairKey === 'BTC_USDTD') return { seriesA: btcCandles, seriesB: usdtdCandles };
    if (pairKey === 'BTCD_OTHERSD') return { seriesA: btcdomCandles, seriesB: othersdCandles };
    return { seriesA: btcCandles, seriesB: dxyCandles };
  }, [pairKey, btcdomCandles, usdtdCandles, btcCandles, othersdCandles, dxyCandles]);

  const analysis = useMemo(() => {
    if (!seriesA || !seriesB || seriesA.length < 8 || seriesB.length < 6) {
      return null;
    }

    const sortedA = [...seriesA].sort((a, b) => a.time - b.time);
    const sortedB = [...seriesB].sort((a, b) => a.time - b.time);

    const endTs = Math.min(
      sortedA[sortedA.length - 1].time,
      sortedB[sortedB.length - 1].time + 86400
    );
    const startTs = endTs - windowDays * 86400;

    let windowBars = sortedA.filter((c) => c.time >= startTs && c.time <= endTs);
    if (windowBars.length < 6) {
      windowBars = sortedA.slice(-Math.min(sortedA.length, 24));
    }
    if (windowBars.length < 5) return null;

    const baseA = windowBars[0].close;
    const baseB = interpolateValueAtTime(sortedB, windowBars[0].time);
    if (!baseA || !baseB || baseA <= 0 || baseB <= 0) return null;

    const points: AlignedPoint[] = [];
    for (const bar of windowBars) {
      const bVal = interpolateValueAtTime(sortedB, bar.time);
      if (bVal === null || !Number.isFinite(bVal)) continue;
      points.push({
        time: bar.time,
        date: new Date(bar.time * 1000),
        aRaw: bar.close,
        bRaw: bVal,
        aPct: Number((((bar.close - baseA) / baseA) * 100).toFixed(2)),
        bPct: Number((((bVal - baseB) / baseB) * 100).toFixed(2)),
      });
    }

    if (points.length < 5) return null;

    const logA: number[] = [];
    const logB: number[] = [];
    for (let i = 1; i < points.length; i++) {
      const a0 = points[i - 1].aRaw;
      const a1 = points[i].aRaw;
      const b0 = points[i - 1].bRaw;
      const b1 = points[i].bRaw;
      if (a0 > 0 && a1 > 0 && b0 > 0 && b1 > 0) {
        logA.push(Math.log(a1 / a0));
        logB.push(Math.log(b1 / b0));
      }
    }
    if (logA.length < 4) return null;
    const sampleCount = logA.length;
    const corr = Number(pearsonCorrelation(logA, logB).toFixed(2));

    const last = points[points.length - 1];
    const aChg = last.aPct;
    const bChg = last.bPct;

    let suitability: {
      badge: string;
      tone: 'BULL' | 'ROTATION' | 'BEAR' | 'NEUTRAL';
      explanation: string;
    };

    if (pairKey === 'BTCD_USDTD') {
      if (aChg <= -0.35 && bChg <= -0.35) {
        suitability = {
          badge: 'ALTCOİN RALLİSİNE UYGUN',
          tone: 'BULL',
          explanation: `${windowDays}g r=${corr >= 0 ? '+' : ''}${corr}: Hem BTC.D (%${aChg}) hem USDT.D (%${bChg}) düşüyor — stablecoin nakdi doğrudan altcoinlere akıyor.`,
        };
      } else if (bChg <= -0.25 && aChg <= 0.5) {
        suitability = {
          badge: 'ALTCOİN ROTASYONU AKTİF',
          tone: 'ROTATION',
          explanation: `${windowDays}g r=${corr >= 0 ? '+' : ''}${corr}: Stablecoin payı geriliyor (USDT.D %${bChg}) — seçili güçlü altcoinlerde AL fırsatları öne çıkıyor.`,
        };
      } else if (bChg >= 0.35 && aChg >= 0.35) {
        suitability = {
          badge: 'RİSK-OFF · NAKDE KAÇIŞ',
          tone: 'BEAR',
          explanation: `${windowDays}g r=${corr >= 0 ? '+' : ''}${corr}: Hem BTC.D (+%${aChg}) hem USDT.D (+%${bChg}) yükseliyor — altcoinlerden nakde çıkış baskısı hakim.`,
        };
      } else if (aChg > 0.55 && bChg < 0.25) {
        suitability = {
          badge: 'BTC LİDERLİĞİ',
          tone: 'NEUTRAL',
          explanation: `${windowDays}g r=${corr >= 0 ? '+' : ''}${corr}: BTC.D güçlenirken (+%${aChg}) USDT.D zayıflıyor (%${bChg}) — yükselişi Bitcoin domine ediyor.`,
        };
      } else {
        suitability = {
          badge: 'DENGE / BEKLEME REJİMİ',
          tone: 'NEUTRAL',
          explanation: `${windowDays}g r=${corr >= 0 ? '+' : ''}${corr}: BTC.D (%${aChg >= 0 ? '+' : ''}${aChg}) ve USDT.D (%${bChg >= 0 ? '+' : ''}${bChg}) dengede — yön teyidi izleniyor.`,
        };
      }
    } else if (pairKey === 'BTC_USDTD') {
      if (aChg > 0.5 && bChg < -0.3) {
        suitability = {
          badge: 'SAĞLIKLI BTC RALLİSİ',
          tone: 'BULL',
          explanation: `${windowDays}g ters korelasyon r=${corr}: BTC yükselirken (+%${aChg}) USDT.D düşüyor (%${bChg}) — gerçek spot/nakit girişi teyitli.`,
        };
      } else if (aChg < -0.5 && bChg > 0.3) {
        suitability = {
          badge: 'TEYİTLİ RİSK-OFF DÜŞÜŞÜ',
          tone: 'BEAR',
          explanation: `${windowDays}g r=${corr}: BTC geri çekilirken (%${aChg}) USDT.D tırmanıyor (+%${bChg}) — piyasa savunmada, SAT sinyalleri öncelikli.`,
        };
      } else {
        suitability = {
          badge: 'KISMİ AYRIŞMA',
          tone: 'NEUTRAL',
          explanation: `${windowDays}g r=${corr}: BTC (%${aChg >= 0 ? '+' : ''}${aChg}) ile USDT.D (%${bChg >= 0 ? '+' : ''}${bChg}) arasındaki ters ilişki izleniyor.`,
        };
      }
    } else if (pairKey === 'BTCD_OTHERSD') {
      if (bChg > 0.5 && aChg <= 0.1) {
        suitability = {
          badge: 'OTHERS.D ALTCOİN ÇIKIŞI',
          tone: 'BULL',
          explanation: `${windowDays}g r=${corr}: OTHERS.D (+%${bChg}) yükselirken BTC.D (%${aChg}) gevşiyor — sermaye doğrudan altcoin sepetine kayıyor.`,
        };
      } else if (aChg > 0.4 && bChg < -0.4) {
        suitability = {
          badge: 'ALTCOİNLERDE BASKI (BTC.D↑)',
          tone: 'BEAR',
          explanation: `${windowDays}g r=${corr}: BTC.D (+%${aChg}) tırmanırken OTHERS.D (%${bChg}) eriyor — altcoin long pozisyonlarda sıkı stop şart.`,
        };
      } else {
        suitability = {
          badge: 'SEKTÖREL DENGE',
          tone: 'NEUTRAL',
          explanation: `${windowDays}g r=${corr}: BTC.D (%${aChg >= 0 ? '+' : ''}${aChg}) vs OTHERS.D (%${bChg >= 0 ? '+' : ''}${bChg}) sermaye dağılımı yatay.`,
        };
      }
    } else {
      if (aChg > 0.4 && bChg < -0.2) {
        suitability = {
          badge: 'DXY DESTEKLİ YÜKSELİŞ',
          tone: 'BULL',
          explanation: `${windowDays}g r=${corr}: Dolar Endeksi DXY (%${bChg}) gevşerken BTC (+%${aChg}) güçleniyor — makro likidite rüzgarı arkada.`,
        };
      } else if (bChg > 0.25 && aChg < -0.3) {
        suitability = {
          badge: 'DXY MAKRO BASKISI',
          tone: 'BEAR',
          explanation: `${windowDays}g r=${corr}: DXY (+%${bChg}) yükselirken BTC (%${aChg}) baskılanıyor — küresel dolar sıkılaşması risk-off üretiyor.`,
        };
      } else {
        suitability = {
          badge: 'MAKRO NÖTR',
          tone: 'NEUTRAL',
          explanation: `${windowDays}g r=${corr}: BTC (%${aChg >= 0 ? '+' : ''}${aChg}) ile DXY (%${bChg >= 0 ? '+' : ''}${bChg}) paralel konsolidasyonda.`,
        };
      }
    }

    return { points, corr, sampleCount, aChg, bChg, suitability };
  }, [seriesA, seriesB, windowDays, pairKey]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !analysis) return;

    const { points } = analysis;
    const isDark = theme === 'dark';
    const height = 220;
    const margin = { top: 14, right: 14, bottom: 26, left: 44 };
    const innerW = Math.max(180, width - margin.left - margin.right);
    const innerH = height - margin.top - margin.bottom;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const xExtent = d3.extent(points, (d) => d.date) as [Date, Date];
    const xScale = d3.scaleTime().domain(xExtent).range([0, innerW]);

    const allVals = points.flatMap((d) => [d.aPct, d.bPct, 0]);
    const minVal = d3.min(allVals) ?? -2;
    const maxVal = d3.max(allVals) ?? 2;
    const pad = Math.max((maxVal - minVal) * 0.16, 0.4);
    const yScale = d3
      .scaleLinear()
      .domain([minVal - pad, maxVal + pad])
      .range([innerH, 0]);

    const zeroY = yScale(0);

    if (zeroY > 0 && zeroY < innerH) {
      g.append('rect')
        .attr('x', 0)
        .attr('y', zeroY)
        .attr('width', innerW)
        .attr('height', innerH - zeroY)
        .attr('fill', isDark ? 'rgba(16,185,129,0.05)' : 'rgba(16,185,129,0.06)');

      g.append('rect')
        .attr('x', 0)
        .attr('y', 0)
        .attr('width', innerW)
        .attr('height', zeroY)
        .attr('fill', isDark ? 'rgba(244,63,94,0.04)' : 'rgba(244,63,94,0.04)');
    }

    const yTicks = yScale.ticks(5);
    g.selectAll('.h-grid')
      .data(yTicks)
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', isDark ? 'rgba(148,163,184,0.1)' : 'rgba(15,23,42,0.08)')
      .attr('stroke-width', 1);

    g.append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', zeroY)
      .attr('y2', zeroY)
      .attr('stroke', isDark ? 'rgba(148,163,184,0.45)' : 'rgba(71,85,105,0.45)')
      .attr('stroke-dasharray', '4 3')
      .attr('stroke-width', 1.2);

    const xAxis = d3
      .axisBottom<Date>(xScale)
      .ticks(width < 460 ? 4 : 7)
      .tickFormat(d3.timeFormat('%d.%m'));

    const yAxis = d3
      .axisLeft<number>(yScale)
      .ticks(5)
      .tickFormat((d) => `${d >= 0 ? '+' : ''}${Number(d).toFixed(1)}%`);

    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(xAxis)
      .call((sel) => sel.select('.domain').attr('stroke', isDark ? '#334155' : '#cbd5e1'))
      .call((sel) =>
        sel
          .selectAll('text')
          .attr('fill', isDark ? '#94a3b8' : '#475569')
          .style('font-family', "'JetBrains Mono', monospace")
          .style('font-size', '10px')
      );

    g.append('g')
      .call(yAxis)
      .call((sel) => sel.select('.domain').remove())
      .call((sel) => sel.selectAll('.tick line').remove())
      .call((sel) =>
        sel
          .selectAll('text')
          .attr('fill', isDark ? '#94a3b8' : '#475569')
          .style('font-family', "'JetBrains Mono', monospace")
          .style('font-size', '10px')
      );

    const aArea = d3
      .area<AlignedPoint>()
      .x((d) => xScale(d.date))
      .y0(zeroY)
      .y1((d) => yScale(d.aPct))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(points)
      .attr('fill', `${meta.aColor}1f`)
      .attr('d', aArea);

    const aLine = d3
      .line<AlignedPoint>()
      .x((d) => xScale(d.date))
      .y((d) => yScale(d.aPct))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(points)
      .attr('fill', 'none')
      .attr('stroke', meta.aColor)
      .attr('stroke-width', 2.2)
      .attr('d', aLine);

    const bLine = d3
      .line<AlignedPoint>()
      .x((d) => xScale(d.date))
      .y((d) => yScale(d.bPct))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(points)
      .attr('fill', 'none')
      .attr('stroke', meta.bColor)
      .attr('stroke-width', 2.2)
      .attr('d', bLine);

    const lastPt = points[points.length - 1];
    g.append('circle')
      .attr('cx', xScale(lastPt.date))
      .attr('cy', yScale(lastPt.aPct))
      .attr('r', 3.5)
      .attr('fill', meta.aColor);

    g.append('circle')
      .attr('cx', xScale(lastPt.date))
      .attr('cy', yScale(lastPt.bPct))
      .attr('r', 3.5)
      .attr('fill', meta.bColor);

    const focusGroup = g.append('g').style('display', 'none');
    const focusLine = focusGroup
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', isDark ? 'rgba(226,232,240,0.35)' : 'rgba(15,23,42,0.3)')
      .attr('stroke-dasharray', '3 3');

    const focusADot = focusGroup.append('circle').attr('r', 4).attr('fill', meta.aColor).attr('stroke', '#fff').attr('stroke-width', 1.2);
    const focusBDot = focusGroup.append('circle').attr('r', 4).attr('fill', meta.bColor).attr('stroke', '#fff').attr('stroke-width', 1.2);

    const bisectDate = d3.bisector<AlignedPoint, Date>((d) => d.date).center;

    const overlayRect = g
      .append('rect')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .style('touch-action', 'pan-y');

    overlayRect
      .on('mouseenter', () => focusGroup.style('display', null))
      .on('mouseleave touchend touchcancel', () => {
        focusGroup.style('display', 'none');
        setHovered(null);
      })
      .on('mousemove touchstart touchmove', (event: MouseEvent | TouchEvent) => {
        const srcEvent =
          'touches' in event
            ? event.touches[0] ?? event.changedTouches?.[0] ?? null
            : event;
        if (
          !srcEvent ||
          !Number.isFinite(srcEvent.clientX) ||
          !Number.isFinite(srcEvent.clientY)
        ) {
          return;
        }
        const rectNode = overlayRect.node();
        if (!rectNode) return;
        const [mx] = d3.pointer(srcEvent, rectNode);
        if (!Number.isFinite(mx)) return;

        const clampedX = Math.max(0, Math.min(innerW, mx));
        const targetDate = xScale.invert(clampedX);
        if (!targetDate || Number.isNaN(targetDate.getTime())) return;

        const idx = Math.max(0, Math.min(points.length - 1, bisectDate(points, targetDate)));
        const pt = points[idx];
        const px = xScale(pt.date);
        const pyA = yScale(pt.aPct);
        const pyB = yScale(pt.bPct);
        if (!Number.isFinite(px) || !Number.isFinite(pyA) || !Number.isFinite(pyB)) return;

        focusGroup.style('display', null);
        focusLine.attr('x1', px).attr('x2', px);
        focusADot.attr('cx', px).attr('cy', pyA);
        focusBDot.attr('cx', px).attr('cy', pyB);
        setHovered(pt);
      });
  }, [analysis, width, theme, meta]);

  const badgeToneClass =
    analysis?.suitability.tone === 'BULL' || analysis?.suitability.tone === 'ROTATION'
      ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
      : analysis?.suitability.tone === 'BEAR'
      ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
      : 'bg-amber-500/15 text-amber-500 border-amber-500/30';

  const activePt = hovered || analysis?.points[analysis.points.length - 1] || null;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
              ZAMANSAL ÇAPRAZ MAKRO KORELASYON (D3.js)
            </h3>
            {analysis && (
              <span className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${badgeToneClass}`}>
                {analysis.suitability.badge}
              </span>
            )}
          </div>
          {analysis && (
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {analysis.suitability.explanation}
            </p>
          )}
        </div>

        {/* Pair & Window Switchers */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-[10px] font-mono">
            {(Object.keys(PAIR_META) as CorrelationPairKey[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setPairKey(k)}
                className={`px-2 py-1 rounded cursor-pointer font-semibold transition-colors ${
                  pairKey === k
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {PAIR_META[k].label}
              </button>
            ))}
          </div>
          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-[10px] font-mono">
            {([7, 14, 30] as CorrelationWindowDays[]).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setWindowDays(d)}
                className={`px-2 py-1 rounded cursor-pointer font-semibold ${
                  windowDays === d
                    ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {d}g
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Live Pair Stats + Global Correlation Strip */}
      {analysis && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums border-y border-slate-100 dark:border-slate-800/70 py-1.5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: meta.aColor }} />
              {meta.aLabel}:{' '}
              <strong>
                {analysis.aChg >= 0 ? '+' : ''}
                {analysis.aChg}%
              </strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: meta.bColor }} />
              {meta.bLabel}:{' '}
              <strong>
                {analysis.bChg >= 0 ? '+' : ''}
                {analysis.bChg}%
              </strong>
            </span>
            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold">
              r ({windowDays}g · n={analysis.sampleCount} log-getiri) = {analysis.corr >= 0 ? `+${analysis.corr}` : analysis.corr}
            </span>
          </div>
          {correlations && (
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              BTC↔USDT.D: {correlations.btcVsUsdtD >= 0 ? '+' : ''}{correlations.btcVsUsdtD} · OTHERS↔BTC.D:{' '}
              {correlations.othersVsBtcDom >= 0 ? '+' : ''}{correlations.othersVsBtcDom}
            </span>
          )}
        </div>
      )}

      {!analysis ? (
        <div className="h-44 flex items-center justify-center text-xs font-mono text-slate-500">
          {loading
            ? `${meta.label} (${windowDays}g) korelasyon verileri yükleniyor...`
            : `${meta.label} (${windowDays}g) korelasyonu için yeterli tarihsel veri henüz yok.`}
        </div>
      ) : (
        <div ref={containerRef} className="w-full space-y-1.5">
          <svg ref={svgRef} width={width} height={220} className="w-full block overflow-visible" />
          {activePt && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800/70 pt-2">
              <span>
                Tarih: {d3.timeFormat('%d.%m %H:%M')(activePt.date)}
                {correlations?.leadLagNote ? ` · ${correlations.leadLagNote}` : ''}
              </span>
              <span>
                {meta.aLabel}: {activePt.aRaw.toFixed(2)} ({activePt.aPct >= 0 ? '+' : ''}
                {activePt.aPct}%) · {meta.bLabel}: {activePt.bRaw.toFixed(2)} ({activePt.bPct >= 0 ? '+' : ''}
                {activePt.bPct}%)
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
