import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Candle, MacroCorrelationSummary } from '../types/nexus';

type CorrelationWindowDays = 7 | 14 | 30;
type CorrelationPairKey = 'BTCD_USDTD' | 'BTC_USDTD' | 'BTCD_OTHERSD' | 'BTC_DXY';
type ChartViewMode = 'CURVES' | 'SPREAD';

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
  spreadPct: number;
  spreadEmaPct: number;
  bExact: boolean;
}

const PAIR_META: Record<
  CorrelationPairKey,
  {
    label: string;
    aLabel: string;
    bLabel: string;
    aColor: string;
    bColor: string;
    aMeaning: string;
    bMeaning: string;
    aboveZeroLabel: string;
    belowZeroLabel: string;
    spreadAboveLabel: string;
    spreadBelowLabel: string;
    aboveIsBearish: boolean;
    spreadAboveIsBullish: boolean;
    ruleSummary: string;
  }
> = {
  BTCD_USDTD: {
    label: 'BTC.D ↔ USDT.D',
    aLabel: 'BTC.D',
    bLabel: 'USDT.D',
    aColor: '#38bdf8',
    bColor: '#f43f5e',
    aMeaning: 'BTC.D = Bitcoin Pazar Payı',
    bMeaning: 'USDT.D = Stablecoin / Nakde Kaçış Oranı',
    aboveZeroLabel: '▲ %0 Üstü: Nakde Çıkış / BTC Baskısı (Altcoinlerde SAT Baskısı)',
    belowZeroLabel: '▼ %0 Altı: Nakit Piyasaya Giriyor (Altcoinlere Likidite · AL)',
    spreadAboveLabel: '▲ Fark > 0: BTC.D, USDT.D’den Hızlı Artıyor (BTC Hakim)',
    spreadBelowLabel: '▼ Fark < 0: USDT.D Daha Hızlı Artıyor (Nakde Kaçış · SAT)',
    aboveIsBearish: true,
    spreadAboveIsBullish: true,
    ruleSummary: 'İki çizgi de %0 altına inerken (USDT.D↓ + BTC.D↓) altcoinlerde AL fırsatları güçlenir; ikisi yukarı çıkarsa nakde kaçış (SAT) baskısı artar.',
  },
  BTC_USDTD: {
    label: 'BTC ↔ USDT.D',
    aLabel: 'BTC',
    bLabel: 'USDT.D',
    aColor: '#10b981',
    bColor: '#f43f5e',
    aMeaning: 'BTC = Bitcoin Fiyat Değişimi',
    bMeaning: 'USDT.D = Nakde Çıkış Oranı',
    aboveZeroLabel: '▲ %0 Üstü: BTC↑ Alıcı Gücü (AL) · USDT.D↑ Nakde Çıkış (SAT)',
    belowZeroLabel: '▼ %0 Altı: USDT.D↓ Nakit Girişi (AL) · BTC↓ Fiyat Zayıflıyor (SAT)',
    spreadAboveLabel: '▲ Fark > 0: BTC > USDT.D (Alıcı Akışı Hakim · AL Desteği)',
    spreadBelowLabel: '▼ Fark < 0: USDT.D > BTC (Nakde Kaçış Baskısı · SAT)',
    aboveIsBearish: false,
    spreadAboveIsBullish: true,
    ruleSummary: 'Yeşil (BTC) yukarı, kırmızı (USDT.D) aşağı ayrışırsa sağlıklı yükseliş (AL) teyit olur; kırmızı yukarı açılırsa düşüş (SAT) baskısı doğar.',
  },
  BTCD_OTHERSD: {
    label: 'BTC.D ↔ OTHERS.D',
    aLabel: 'BTC.D',
    bLabel: 'OTHERS.D',
    aColor: '#38bdf8',
    bColor: '#10b981',
    aMeaning: 'BTC.D = Bitcoin Pazar Payı',
    bMeaning: 'OTHERS.D = Altcoin Sepeti Pazar Payı',
    aboveZeroLabel: '▲ %0 Üstü: OTHERS.D↑ Altcoin Rallisi (AL) · BTC.D↑ Sermaye BTC’de',
    belowZeroLabel: '▼ %0 Altı: BTC.D↓ Altcoinlere Pay Devri · OTHERS.D↓ Altcoin Çıkışı',
    spreadAboveLabel: '▲ Fark > 0: BTC.D > OTHERS.D (Sermaye BTC’de Toplanıyor)',
    spreadBelowLabel: '▼ Fark < 0: OTHERS.D > BTC.D (Altcoin Rotasyonu · AL Desteği)',
    aboveIsBearish: false,
    spreadAboveIsBullish: false,
    ruleSummary: 'Yeşil (OTHERS.D) çizgisi mavi (BTC.D) çizgisinin üzerine çıktığında altcoin sepetine sermaye rotasyonu (AL) hızlanır.',
  },
  BTC_DXY: {
    label: 'BTC ↔ DXY',
    aLabel: 'BTC',
    bLabel: 'DXY',
    aColor: '#10b981',
    bColor: '#f43f5e',
    aMeaning: 'BTC = Bitcoin Fiyat Değişimi',
    bMeaning: 'DXY = Küresel Dolar Gücü Endeksi',
    aboveZeroLabel: '▲ %0 Üstü: DXY↑ Küresel Dolar Sıkılaşması (SAT Baskısı)',
    belowZeroLabel: '▼ %0 Altı: DXY↓ Dolar Gevşemesi (Kriptoya Likidite · AL)',
    spreadAboveLabel: '▲ Fark > 0: BTC > DXY (Kripto Dolar Baskısını Aşıyor · AL)',
    spreadBelowLabel: '▼ Fark < 0: DXY > BTC (Dolar Baskısı Hakim · SAT)',
    aboveIsBearish: false,
    spreadAboveIsBullish: true,
    ruleSummary: 'Dolar endeksi (kırmızı) aşağı giderken BTC (yeşil) yukarı çıkarsa küresel likidite desteği (AL) oluşur.',
  },
};

function toUtcDayStart(tsSec: number): number {
  return Math.floor(tsSec / 86400) * 86400;
}

function getMedianIntervalSec(candles: Candle[]): number {
  if (candles.length < 3) return 86400;
  const diffs: number[] = [];
  for (let i = 1; i < Math.min(candles.length, 40); i++) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 86400;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

function getCloseAtUtcBucket(
  candles: Candle[],
  bucketStartSec: number,
  bucketSpanSec: number
): { close: number; exact: boolean } | null {
  if (!candles || candles.length === 0) return null;
  const bucketEnd = bucketStartSec + bucketSpanSec - 1;
  let bestSame: Candle | null = null;
  let latestPrior: Candle | null = null;
  for (const c of candles) {
    if (c.time <= bucketEnd) {
      latestPrior = c;
      if (c.time >= bucketStartSec) {
        bestSame = c;
      }
    } else {
      break;
    }
  }
  if (bestSame) return { close: bestSame.close, exact: true };
  if (latestPrior) return { close: latestPrior.close, exact: false };
  return null;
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

const formatUtcShort = d3.utcFormat('%d.%m');
const formatUtcFull = d3.utcFormat('%d.%m.%Y UTC');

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
  const [viewMode, setViewMode] = useState<ChartViewMode>('CURVES');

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
    if (!seriesA || !seriesB || seriesA.length < 6 || seriesB.length < 5) {
      return null;
    }

    const sortedA = [...seriesA].sort((a, b) => a.time - b.time);
    const sortedB = [...seriesB].sort((a, b) => a.time - b.time);

    const medDtA = getMedianIntervalSec(sortedA);
    const medDtB = getMedianIntervalSec(sortedB);
    const hasDailySeries = medDtA >= 43200 || medDtB >= 43200;
    // Use clean UTC daily buckets whenever either series is daily OR window is 14g/30g; 4H only for pure 4H intraday 7g pair
    const stepSec = !hasDailySeries && windowDays === 7 ? 14400 : 86400;

    const endA = sortedA[sortedA.length - 1].time;
    const endB = sortedB[sortedB.length - 1].time;
    const anchorEndRaw = Math.min(endA, endB + (hasDailySeries ? 3 * 86400 : 86400));
    const anchorEnd = stepSec === 86400 ? toUtcDayStart(anchorEndRaw) : Math.floor(anchorEndRaw / stepSec) * stepSec;
    const earliestAvailable = Math.max(
      toUtcDayStart(sortedA[0].time),
      toUtcDayStart(sortedB[0].time)
    );
    const desiredStart = anchorEnd - windowDays * 86400;
    const startTs = Math.max(desiredStart, earliestAvailable);

    const rawBuckets: { time: number; aRaw: number; bRaw: number; bExact: boolean }[] = [];
    for (let ts = startTs; ts <= anchorEnd; ts += stepSec) {
      const aRes = getCloseAtUtcBucket(sortedA, ts, stepSec);
      const bRes = getCloseAtUtcBucket(sortedB, ts, stepSec);
      if (aRes && bRes && aRes.close > 0 && bRes.close > 0) {
        rawBuckets.push({
          time: ts,
          aRaw: aRes.close,
          bRaw: bRes.close,
          bExact: bRes.exact,
        });
      }
    }

    if (rawBuckets.length < 5) return null;

    const baseA = rawBuckets[0].aRaw;
    const baseB = rawBuckets[0].bRaw;
    if (baseA <= 0 || baseB <= 0) return null;

    const points: AlignedPoint[] = [];
    let emaSpread = 0;
    const alpha = 2 / (5 + 1);

    rawBuckets.forEach((b, idx) => {
      const aPct = Number((((b.aRaw - baseA) / baseA) * 100).toFixed(2));
      const bPct = Number((((b.bRaw - baseB) / baseB) * 100).toFixed(2));
      const spreadPct = Number((aPct - bPct).toFixed(2));
      emaSpread = idx === 0 ? spreadPct : alpha * spreadPct + (1 - alpha) * emaSpread;
      points.push({
        time: b.time,
        date: new Date(b.time * 1000),
        aRaw: b.aRaw,
        bRaw: b.bRaw,
        aPct,
        bPct,
        spreadPct,
        spreadEmaPct: Number(emaSpread.toFixed(2)),
        bExact: b.bExact,
      });
    });

    const logA: number[] = [];
    const logB: number[] = [];
    for (let i = 1; i < points.length; i++) {
      const p0 = points[i - 1];
      const p1 = points[i];
      // Skip zero-change carry-forward weekend days (DXY) for unbiased log-return correlation
      if (!p1.bExact && Math.abs(p1.bRaw - p0.bRaw) < 1e-12) continue;
      if (p0.aRaw > 0 && p1.aRaw > 0 && p0.bRaw > 0 && p1.bRaw > 0) {
        logA.push(Math.log(p1.aRaw / p0.aRaw));
        logB.push(Math.log(p1.bRaw / p0.bRaw));
      }
    }
    if (logA.length < 4) return null;

    const sampleCount = logA.length;
    const corr = Number(pearsonCorrelation(logA, logB).toFixed(2));
    const last = points[points.length - 1];
    const aChg = last.aPct;
    const bChg = last.bPct;
    const actualSpanDays = Math.max(1, Math.round((last.time - points[0].time) / 86400));
    const dateSpanLabel = `${formatUtcShort(points[0].date)} – ${formatUtcShort(last.date)} UTC · ${actualSpanDays} Gün`;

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
          explanation: `${actualSpanDays}g r=${corr >= 0 ? '+' : ''}${corr}: Hem BTC.D (%${aChg}) hem USDT.D (%${bChg}) düşüyor — stablecoin nakdi doğrudan altcoinlere akıyor.`,
        };
      } else if (bChg <= -0.25 && aChg <= 0.5) {
        suitability = {
          badge: 'ALTCOİN ROTASYONU AKTİF',
          tone: 'ROTATION',
          explanation: `${actualSpanDays}g r=${corr >= 0 ? '+' : ''}${corr}: Stablecoin payı geriliyor (USDT.D %${bChg}) — seçili güçlü altcoinlerde AL fırsatları öne çıkıyor.`,
        };
      } else if (bChg >= 0.35 && aChg >= 0.35) {
        suitability = {
          badge: 'RİSK-OFF · NAKDE KAÇIŞ',
          tone: 'BEAR',
          explanation: `${actualSpanDays}g r=${corr >= 0 ? '+' : ''}${corr}: Hem BTC.D (+%${aChg}) hem USDT.D (+%${bChg}) yükseliyor — altcoinlerden nakde çıkış baskısı hakim.`,
        };
      } else if (aChg > 0.55 && bChg < 0.25) {
        suitability = {
          badge: 'BTC LİDERLİĞİ',
          tone: 'NEUTRAL',
          explanation: `${actualSpanDays}g r=${corr >= 0 ? '+' : ''}${corr}: BTC.D güçlenirken (+%${aChg}) USDT.D zayıflıyor (%${bChg}) — yükselişi Bitcoin domine ediyor.`,
        };
      } else {
        suitability = {
          badge: 'DENGE / BEKLEME REJİMİ',
          tone: 'NEUTRAL',
          explanation: `${actualSpanDays}g r=${corr >= 0 ? '+' : ''}${corr}: BTC.D (%${aChg >= 0 ? '+' : ''}${aChg}) ve USDT.D (%${bChg >= 0 ? '+' : ''}${bChg}) dengede — yön teyidi izleniyor.`,
        };
      }
    } else if (pairKey === 'BTC_USDTD') {
      if (aChg > 0.5 && bChg < -0.3) {
        suitability = {
          badge: 'SAĞLIKLI BTC RALLİSİ',
          tone: 'BULL',
          explanation: `${actualSpanDays}g ters korelasyon r=${corr}: BTC yükselirken (+%${aChg}) USDT.D düşüyor (%${bChg}) — gerçek spot/nakit girişi teyitli.`,
        };
      } else if (aChg < -0.5 && bChg > 0.3) {
        suitability = {
          badge: 'TEYİTLİ RİSK-OFF DÜŞÜŞÜ',
          tone: 'BEAR',
          explanation: `${actualSpanDays}g r=${corr}: BTC geri çekilirken (%${aChg}) USDT.D tırmanıyor (+%${bChg}) — piyasa savunmada, SAT sinyalleri öncelikli.`,
        };
      } else {
        suitability = {
          badge: 'KISMİ AYRIŞMA',
          tone: 'NEUTRAL',
          explanation: `${actualSpanDays}g r=${corr}: BTC (%${aChg >= 0 ? '+' : ''}${aChg}) ile USDT.D (%${bChg >= 0 ? '+' : ''}${bChg}) arasındaki ters ilişki izleniyor.`,
        };
      }
    } else if (pairKey === 'BTCD_OTHERSD') {
      if (bChg > 0.5 && aChg <= 0.1) {
        suitability = {
          badge: 'OTHERS.D ALTCOİN ÇIKIŞI',
          tone: 'BULL',
          explanation: `${actualSpanDays}g r=${corr}: OTHERS.D (+%${bChg}) yükselirken BTC.D (%${aChg}) gevşiyor — sermaye doğrudan altcoin sepetine kayıyor.`,
        };
      } else if (aChg > 0.4 && bChg < -0.4) {
        suitability = {
          badge: 'ALTCOİNLERDE BASKI (BTC.D↑)',
          tone: 'BEAR',
          explanation: `${actualSpanDays}g r=${corr}: BTC.D (+%${aChg}) tırmanırken OTHERS.D (%${bChg}) eriyor — altcoin long pozisyonlarda sıkı stop şart.`,
        };
      } else {
        suitability = {
          badge: 'SEKTÖREL DENGE',
          tone: 'NEUTRAL',
          explanation: `${actualSpanDays}g r=${corr}: BTC.D (%${aChg >= 0 ? '+' : ''}${aChg}) vs OTHERS.D (%${bChg >= 0 ? '+' : ''}${bChg}) sermaye dağılımı yatay.`,
        };
      }
    } else {
      if (aChg > 0.4 && bChg < -0.2) {
        suitability = {
          badge: 'DXY DESTEKLİ YÜKSELİŞ',
          tone: 'BULL',
          explanation: `${actualSpanDays}g r=${corr}: Dolar Endeksi DXY (%${bChg}) gevşerken BTC (+%${aChg}) güçleniyor — makro likidite rüzgarı arkada.`,
        };
      } else if (bChg > 0.25 && aChg < -0.3) {
        suitability = {
          badge: 'DXY MAKRO BASKISI',
          tone: 'BEAR',
          explanation: `${actualSpanDays}g r=${corr}: DXY (+%${bChg}) yükselirken BTC (%${aChg}) baskılanıyor — küresel dolar sıkılaşması risk-off üretiyor.`,
        };
      } else {
        suitability = {
          badge: 'MAKRO NÖTR',
          tone: 'NEUTRAL',
          explanation: `${actualSpanDays}g r=${corr}: BTC (%${aChg >= 0 ? '+' : ''}${aChg}) ile DXY (%${bChg >= 0 ? '+' : ''}${bChg}) paralel konsolidasyonda.`,
        };
      }
    }

    return { points, corr, sampleCount, aChg, bChg, dateSpanLabel, actualSpanDays, suitability };
  }, [seriesA, seriesB, windowDays, pairKey]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !analysis) return;

    const { points } = analysis;
    const isDark = theme === 'dark';
    const height = 248;
    const rightMargin = width < 480 ? 82 : 104;
    const margin = { top: 22, right: rightMargin, bottom: 28, left: 46 };
    const innerW = Math.max(160, width - margin.left - margin.right);
    const innerH = height - margin.top - margin.bottom;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const xExtent = d3.extent(points, (d) => d.date) as [Date, Date];
    const xScale = d3.scaleUtc().domain(xExtent).range([0, innerW]);

    const allVals =
      viewMode === 'SPREAD'
        ? points.flatMap((d) => [d.spreadPct, d.spreadEmaPct, 0])
        : points.flatMap((d) => [d.aPct, d.bPct, 0]);

    const minVal = d3.min(allVals) ?? -2;
    const maxVal = d3.max(allVals) ?? 2;
    const pad = Math.max((maxVal - minVal) * 0.2, 0.55);
    const yScale = d3
      .scaleLinear()
      .domain([minVal - pad, maxVal + pad])
      .range([innerH, 0]);

    const zeroY = yScale(0);
    const topIsGreen = viewMode === 'SPREAD' ? meta.spreadAboveIsBullish : !meta.aboveIsBearish;

    if (zeroY > 0 && zeroY < innerH) {
      g.append('rect')
        .attr('x', 0)
        .attr('y', zeroY)
        .attr('width', innerW)
        .attr('height', innerH - zeroY)
        .attr(
          'fill',
          topIsGreen
            ? isDark
              ? 'rgba(244,63,94,0.04)'
              : 'rgba(244,63,94,0.045)'
            : isDark
            ? 'rgba(16,185,129,0.045)'
            : 'rgba(16,185,129,0.055)'
        );

      g.append('rect')
        .attr('x', 0)
        .attr('y', 0)
        .attr('width', innerW)
        .attr('height', zeroY)
        .attr(
          'fill',
          topIsGreen
            ? isDark
              ? 'rgba(16,185,129,0.045)'
              : 'rgba(16,185,129,0.055)'
            : isDark
            ? 'rgba(244,63,94,0.04)'
            : 'rgba(244,63,94,0.045)'
        );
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

    // Unique UTC day ticks so dates never duplicate or shift across browser timezones
    const uniqueDayDates: Date[] = [];
    const seenLabels = new Set<string>();
    for (const pt of points) {
      const lbl = formatUtcShort(pt.date);
      if (!seenLabels.has(lbl)) {
        seenLabels.add(lbl);
        uniqueDayDates.push(new Date(toUtcDayStart(pt.time) * 1000));
      }
    }
    const maxTicks = width < 460 ? 5 : 8;
    const tickStride = Math.max(1, Math.ceil(uniqueDayDates.length / maxTicks));
    const chosenTicks = uniqueDayDates.filter((_, i) => i % tickStride === 0 || i === uniqueDayDates.length - 1);

    // Vertical grid lines matching chosen UTC days
    g.selectAll('.v-grid')
      .data(chosenTicks)
      .enter()
      .append('line')
      .attr('x1', (d) => xScale(d))
      .attr('x2', (d) => xScale(d))
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', isDark ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.05)')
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
      .tickValues(chosenTicks)
      .tickFormat(formatUtcShort);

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

    if (viewMode === 'SPREAD') {
      const spreadArea = d3
        .area<AlignedPoint>()
        .x((d) => xScale(d.date))
        .y0(zeroY)
        .y1((d) => yScale(d.spreadPct))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(points)
        .attr('fill', 'rgba(56,189,248,0.16)')
        .attr('d', spreadArea);

      const spreadLine = d3
        .line<AlignedPoint>()
        .x((d) => xScale(d.date))
        .y((d) => yScale(d.spreadPct))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(points)
        .attr('fill', 'none')
        .attr('stroke', '#38bdf8')
        .attr('stroke-width', 2.3)
        .attr('d', spreadLine);

      const emaLine = d3
        .line<AlignedPoint>()
        .x((d) => xScale(d.date))
        .y((d) => yScale(d.spreadEmaPct))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(points)
        .attr('fill', 'none')
        .attr('stroke', '#f59e0b')
        .attr('stroke-dasharray', '4 3')
        .attr('stroke-width', 1.6)
        .attr('d', emaLine);
    } else {
      // Divergence ribbon between A and B
      const ribbon = d3
        .area<AlignedPoint>()
        .x((d) => xScale(d.date))
        .y0((d) => yScale(d.aPct))
        .y1((d) => yScale(d.bPct))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(points)
        .attr('fill', isDark ? 'rgba(56,189,248,0.08)' : 'rgba(14,165,233,0.08)')
        .attr('d', ribbon);

      const aArea = d3
        .area<AlignedPoint>()
        .x((d) => xScale(d.date))
        .y0(zeroY)
        .y1((d) => yScale(d.aPct))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(points)
        .attr('fill', `${meta.aColor}1c`)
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
    }

    const lastPt = points[points.length - 1];

    // On-chart explanatory zone labels (top & bottom meanings + %0 anchor)
    const upperTxt = viewMode === 'SPREAD' ? meta.spreadAboveLabel : meta.aboveZeroLabel;
    const lowerTxt = viewMode === 'SPREAD' ? meta.spreadBelowLabel : meta.belowZeroLabel;

    g.append('text')
      .attr('x', 6)
      .attr('y', -6)
      .attr('fill', topIsGreen ? (isDark ? '#34d399' : '#059669') : isDark ? '#fb7185' : '#e11d48')
      .style('font-family', "'JetBrains Mono', monospace")
      .style('font-size', width < 520 ? '9px' : '10px')
      .style('font-weight', '600')
      .text(upperTxt);

    g.append('text')
      .attr('x', 6)
      .attr('y', innerH - 5)
      .attr('fill', topIsGreen ? (isDark ? '#fb7185' : '#e11d48') : isDark ? '#34d399' : '#059669')
      .style('font-family', "'JetBrains Mono', monospace")
      .style('font-size', width < 520 ? '9px' : '10px')
      .style('font-weight', '600')
      .text(lowerTxt);

    if (zeroY >= 14 && zeroY <= innerH - 14) {
      g.append('text')
        .attr('x', innerW - 4)
        .attr('y', zeroY - 4)
        .attr('text-anchor', 'end')
        .attr('fill', isDark ? 'rgba(148,163,184,0.7)' : 'rgba(71,85,105,0.75)')
        .style('font-family', "'JetBrains Mono', monospace")
        .style('font-size', '9px')
        .text('%0 Başlangıç');
    }

    // Highlight latest crossover / regime flip on chart when present
    for (let k = points.length - 1; k >= 1; k--) {
      const prevDiff = viewMode === 'SPREAD' ? points[k - 1].spreadPct : points[k - 1].aPct - points[k - 1].bPct;
      const currDiff = viewMode === 'SPREAD' ? points[k].spreadPct : points[k].aPct - points[k].bPct;
      if ((prevDiff <= 0 && currDiff > 0) || (prevDiff >= 0 && currDiff < 0)) {
        const cx = xScale(points[k].date);
        const cy = yScale(viewMode === 'SPREAD' ? points[k].spreadPct : (points[k].aPct + points[k].bPct) / 2);
        const crossColor = currDiff > 0 ? (meta.spreadAboveIsBullish ? '#10b981' : '#f43f5e') : meta.spreadAboveIsBullish ? '#f43f5e' : '#10b981';
        g.append('circle')
          .attr('cx', cx)
          .attr('cy', cy)
          .attr('r', 4.5)
          .attr('fill', 'none')
          .attr('stroke', crossColor)
          .attr('stroke-width', 1.6);
        g.append('text')
          .attr('x', Math.min(innerW - 42, Math.max(8, cx)))
          .attr('y', cy > 22 ? cy - 8 : cy + 14)
          .attr('text-anchor', 'middle')
          .attr('fill', crossColor)
          .style('font-family', "'JetBrains Mono', monospace")
          .style('font-size', '9px')
          .style('font-weight', '700')
          .text('Kesişim');
        break;
      }
    }

    // End-of-line dots & direct labeled badges in right margin
    if (viewMode === 'SPREAD') {
      const ySpread = yScale(lastPt.spreadPct);
      const yEma = yScale(lastPt.spreadEmaPct);
      const sep = Math.abs(ySpread - yEma) < 14;
      const spreadLabelY = sep ? (ySpread <= yEma ? ySpread - 4 : ySpread + 8) : ySpread + 3;
      const emaLabelY = sep ? (yEma > ySpread ? yEma + 8 : yEma - 4) : yEma + 3;

      g.append('circle')
        .attr('cx', xScale(lastPt.date))
        .attr('cy', ySpread)
        .attr('r', 3.8)
        .attr('fill', '#38bdf8');
      g.append('text')
        .attr('x', innerW + 6)
        .attr('y', Math.max(10, Math.min(innerH - 2, spreadLabelY)))
        .attr('fill', '#38bdf8')
        .style('font-family', "'JetBrains Mono', monospace")
        .style('font-size', '10px')
        .style('font-weight', '700')
        .text(`Fark ${lastPt.spreadPct >= 0 ? '+' : ''}${lastPt.spreadPct}%`);

      g.append('circle')
        .attr('cx', xScale(lastPt.date))
        .attr('cy', yEma)
        .attr('r', 3)
        .attr('fill', '#f59e0b');
      g.append('text')
        .attr('x', innerW + 6)
        .attr('y', Math.max(10, Math.min(innerH - 2, emaLabelY)))
        .attr('fill', '#f59e0b')
        .style('font-family', "'JetBrains Mono', monospace")
        .style('font-size', '10px')
        .style('font-weight', '600')
        .text(`EMA ${lastPt.spreadEmaPct >= 0 ? '+' : ''}${lastPt.spreadEmaPct}%`);
    } else {
      const yA = yScale(lastPt.aPct);
      const yB = yScale(lastPt.bPct);
      const tooClose = Math.abs(yA - yB) < 15;
      const labelYA = tooClose ? (yA <= yB ? yA - 5 : yA + 9) : yA + 3;
      const labelYB = tooClose ? (yB > yA ? yB + 9 : yB - 5) : yB + 3;

      g.append('circle')
        .attr('cx', xScale(lastPt.date))
        .attr('cy', yA)
        .attr('r', 3.8)
        .attr('fill', meta.aColor);
      g.append('text')
        .attr('x', innerW + 6)
        .attr('y', Math.max(10, Math.min(innerH - 2, labelYA)))
        .attr('fill', meta.aColor)
        .style('font-family', "'JetBrains Mono', monospace")
        .style('font-size', '10px')
        .style('font-weight', '700')
        .text(`${meta.aLabel} ${lastPt.aPct >= 0 ? '+' : ''}${lastPt.aPct}%`);

      g.append('circle')
        .attr('cx', xScale(lastPt.date))
        .attr('cy', yB)
        .attr('r', 3.8)
        .attr('fill', meta.bColor);
      g.append('text')
        .attr('x', innerW + 6)
        .attr('y', Math.max(10, Math.min(innerH - 2, labelYB)))
        .attr('fill', meta.bColor)
        .style('font-family', "'JetBrains Mono', monospace")
        .style('font-size', '10px')
        .style('font-weight', '700')
        .text(`${meta.bLabel} ${lastPt.bPct >= 0 ? '+' : ''}${lastPt.bPct}%`);
    }

    const focusGroup = g.append('g').style('display', 'none');
    const focusLine = focusGroup
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', isDark ? 'rgba(226,232,240,0.35)' : 'rgba(15,23,42,0.3)')
      .attr('stroke-dasharray', '3 3');

    const focusADot = focusGroup
      .append('circle')
      .attr('r', 4)
      .attr('fill', viewMode === 'SPREAD' ? '#38bdf8' : meta.aColor)
      .attr('stroke', '#fff')
      .attr('stroke-width', 1.2);
    const focusBDot = focusGroup
      .append('circle')
      .attr('r', 4)
      .attr('fill', viewMode === 'SPREAD' ? '#f59e0b' : meta.bColor)
      .attr('stroke', '#fff')
      .attr('stroke-width', 1.2);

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
        const pyA = yScale(viewMode === 'SPREAD' ? pt.spreadPct : pt.aPct);
        const pyB = yScale(viewMode === 'SPREAD' ? pt.spreadEmaPct : pt.bPct);
        if (!Number.isFinite(px) || !Number.isFinite(pyA) || !Number.isFinite(pyB)) return;

        focusGroup.style('display', null);
        focusLine.attr('x1', px).attr('x2', px);
        focusADot.attr('cx', px).attr('cy', pyA);
        focusBDot.attr('cx', px).attr('cy', pyB);
        setHovered(pt);
      });
  }, [analysis, width, theme, meta, viewMode]);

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
              ZAMANSAL ÇAPRAZ MAKRO KORELASYON
            </h3>
            {analysis && (
              <span className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${badgeToneClass}`}>
                {analysis.suitability.badge}
              </span>
            )}
            {analysis && (
              <span className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                {analysis.dateSpanLabel}
              </span>
            )}
          </div>
          {analysis && (
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {analysis.suitability.explanation}
            </p>
          )}
        </div>

        {/* Pair, Mode & Window Switchers */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-[10px] font-mono">
            {(Object.keys(PAIR_META) as CorrelationPairKey[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setPairKey(k)}
                className={`px-2 py-1 rounded cursor-pointer font-semibold transition-colors whitespace-nowrap ${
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
            <button
              type="button"
              onClick={() => setViewMode('CURVES')}
              className={`px-2 py-1 rounded cursor-pointer font-semibold whitespace-nowrap ${
                viewMode === 'CURVES'
                  ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Eğriler
            </button>
            <button
              type="button"
              onClick={() => setViewMode('SPREAD')}
              className={`px-2 py-1 rounded cursor-pointer font-semibold whitespace-nowrap ${
                viewMode === 'SPREAD'
                  ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Ayrışma
            </button>
          </div>
          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-[10px] font-mono">
            {([7, 14, 30] as CorrelationWindowDays[]).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setWindowDays(d)}
                className={`px-2 py-1 rounded cursor-pointer font-semibold ${
                  windowDays === d
                    ? 'bg-sky-600 text-white'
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
            {viewMode === 'SPREAD' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full inline-block bg-sky-400" />
                  Fark ({meta.aLabel} − {meta.bLabel}):{' '}
                  <strong>
                    {(analysis.points[analysis.points.length - 1]?.spreadPct ?? 0) >= 0 ? '+' : ''}
                    {analysis.points[analysis.points.length - 1]?.spreadPct ?? 0}%
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full inline-block bg-amber-400" />
                  5g EMA Trend:{' '}
                  <strong>
                    {(analysis.points[analysis.points.length - 1]?.spreadEmaPct ?? 0) >= 0 ? '+' : ''}
                    {analysis.points[analysis.points.length - 1]?.spreadEmaPct ?? 0}%
                  </strong>
                </span>
              </>
            ) : (
              <>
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
              </>
            )}
            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold">
              r ({analysis.actualSpanDays}g · n={analysis.sampleCount}) = {analysis.corr >= 0 ? `+${analysis.corr}` : analysis.corr}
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

      {/* Clear line-meaning & reading guide right above chart */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-600 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-900/40 rounded-lg px-2.5 py-1.5 border border-slate-200/70 dark:border-slate-800/70">
        <span className="font-semibold text-slate-800 dark:text-slate-100">Çizgiler Ne Anlatır:</span>
        <span>
          <span className="font-semibold" style={{ color: meta.aColor }}>{meta.aMeaning}</span>
          {' · '}
          <span className="font-semibold" style={{ color: meta.bColor }}>{meta.bMeaning}</span>
        </span>
        <span className="text-slate-500 dark:text-slate-400">— {meta.ruleSummary}</span>
      </div>

      {!analysis ? (
        <div className="h-44 flex items-center justify-center text-xs font-mono text-slate-500">
          {loading
            ? `${meta.label} (${windowDays}g) korelasyon verileri yükleniyor...`
            : `${meta.label} (${windowDays}g) korelasyonu için yeterli tarihsel veri henüz yok.`}
        </div>
      ) : (
        <div ref={containerRef} className="w-full space-y-1.5">
          <svg ref={svgRef} width={width} height={248} className="w-full block overflow-visible" />
          {activePt && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800/70 pt-2">
              <span>
                Tarih: {formatUtcFull(activePt.date)}
                {correlations?.leadLagNote ? ` · ${correlations.leadLagNote}` : ''}
              </span>
              <span>
                {meta.aLabel}: {activePt.aRaw.toFixed(2)} ({activePt.aPct >= 0 ? '+' : ''}
                {activePt.aPct}%) · {meta.bLabel}: {activePt.bRaw.toFixed(2)} ({activePt.bPct >= 0 ? '+' : ''}
                {activePt.bPct}%) · Fark: {activePt.spreadPct >= 0 ? '+' : ''}{activePt.spreadPct}%
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
