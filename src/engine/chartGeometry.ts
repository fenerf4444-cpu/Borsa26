import {
  AutoChartGeometry,
  AutoFibAnalysis,
  AutoFibLevel,
  AutoSRZone,
  AutoTrendlineSegment,
  Candle,
  MtfSharedSrAlert,
  MultiCandleFormation,
  SignalAssessment,
  StructureBreakForecast,
  SubPanelConfluenceSummary,
  SystemEvidenceItem,
  Timeframe,
} from '../types/nexus';
import { calcATR, candlesToArrays } from './indicators';
import { formatPrice } from '../utils/format';

const TF_ORDER: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
const getTfRank = (tf: Timeframe): number => {
  const idx = TF_ORDER.indexOf(tf);
  return idx === -1 ? 4 : idx;
};
const sortTimeframes = (tfs: Timeframe[]): Timeframe[] =>
  Array.from(new Set(tfs)).sort((a, b) => getTfRank(a) - getTfRank(b));

interface MtfFibRef {
  tf: Timeframe;
  rank: number;
  fib: AutoFibAnalysis;
}

interface SwingPoint {
  index: number;
  time: number;
  price: number;
}

function getTfSeconds(tf: Timeframe, candles: Candle[]): number {
  if (candles.length >= 2) {
    const diff = candles[candles.length - 1].time - candles[candles.length - 2].time;
    if (diff > 0) return diff;
  }
  switch (tf) {
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '4h':
      return 14400;
    case '1d':
      return 86400;
    case '1w':
      return 604800;
  }
}

interface WickPivot extends SwingPoint {
  prominenceAtr: number;
}

function findConfirmedSwings(
  candles: Candle[],
  atr: Float64Array,
  startIdx: number,
  radius = 4
): { highs: SwingPoint[]; lows: SwingPoint[] } {
  const n = candles.length;
  const highs: SwingPoint[] = [];
  const lows: SwingPoint[] = [];

  for (let i = startIdx + radius; i < n - radius; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    let isHigh = true;
    let isLow = true;

    for (let j = i - radius; j <= i + radius; j++) {
      if (j === i) continue;
      if (candles[j].high >= h) isHigh = false;
      if (candles[j].low <= l) isLow = false;
      if (!isHigh && !isLow) break;
    }

    const localAtr = Math.max(atr[i] || 0, h * 0.0015);
    if (isHigh) {
      const prev = highs[highs.length - 1];
      if (!prev || i - prev.index >= 6 || Math.abs(h - prev.price) >= localAtr * 0.8) {
        highs.push({ index: i, time: candles[i].time, price: h });
      } else if (h > prev.price) {
        highs[highs.length - 1] = { index: i, time: candles[i].time, price: h };
      }
    }
    if (isLow) {
      const prev = lows[lows.length - 1];
      if (!prev || i - prev.index >= 6 || Math.abs(l - prev.price) >= localAtr * 0.8) {
        lows.push({ index: i, time: candles[i].time, price: l });
      } else if (l < prev.price) {
        lows[lows.length - 1] = { index: i, time: candles[i].time, price: l };
      }
    }
  }

  return { highs, lows };
}

/**
 * Multi-scale exact candle-wick pivot extractor (radius=2 tactical + radius=4 structural).
 * Always pins exact candle wick extremes (high/low) on closed candles up to lastClosedIdx-1
 * so trendlines snap cleanly to true wick tips without missing recent touches.
 */
function findPreciseWickPivots(
  candles: Candle[],
  atr: Float64Array,
  startIdx: number
): { highs: WickPivot[]; lows: WickPivot[] } {
  const n = candles.length;
  const lastClosedIdx = n >= 10 && !candles[n - 1].isClosed ? n - 2 : n - 1;

  const highMap = new Map<number, WickPivot>();
  const lowMap = new Map<number, WickPivot>();

  for (const radius of [4, 2]) {
    const endBound = Math.min(lastClosedIdx - 1, n - radius - 1);
    for (let i = startIdx + radius; i <= endBound; i++) {
      const h = candles[i].high;
      const l = candles[i].low;
      let isHigh = true;
      let isLow = true;
      let winMinLow = l;
      let winMaxHigh = h;

      for (let j = i - radius; j <= i + radius; j++) {
        if (candles[j].low < winMinLow) winMinLow = candles[j].low;
        if (candles[j].high > winMaxHigh) winMaxHigh = candles[j].high;
        if (j === i) continue;
        if (candles[j].high > h || (j < i && candles[j].high === h)) isHigh = false;
        if (candles[j].low < l || (j < i && candles[j].low === l)) isLow = false;
      }

      const localAtr = Math.max(atr[i] || 0, candles[i].close * 0.0015, 1e-9);
      if (isHigh) {
        const prom = (h - winMinLow) / localAtr;
        if (radius === 4 || prom >= 0.75) {
          const prev = highMap.get(i);
          if (!prev || prom > prev.prominenceAtr) {
            highMap.set(i, {
              index: i,
              time: candles[i].time,
              price: h,
              prominenceAtr: Number(prom.toFixed(2)) + (radius === 4 ? 0.6 : 0),
            });
          }
        }
      }
      if (isLow) {
        const prom = (winMaxHigh - l) / localAtr;
        if (radius === 4 || prom >= 0.75) {
          const prev = lowMap.get(i);
          if (!prev || prom > prev.prominenceAtr) {
            lowMap.set(i, {
              index: i,
              time: candles[i].time,
              price: l,
              prominenceAtr: Number(prom.toFixed(2)) + (radius === 4 ? 0.6 : 0),
            });
          }
        }
      }
    }
  }

  const dedupeNearby = (pts: WickPivot[], isHigh: boolean): WickPivot[] => {
    const sorted = [...pts].sort((a, b) => a.index - b.index);
    const out: WickPivot[] = [];
    for (const pt of sorted) {
      const prev = out[out.length - 1];
      if (!prev || pt.index - prev.index >= 4) {
        out.push(pt);
      } else if (isHigh ? pt.price >= prev.price : pt.price <= prev.price) {
        out[out.length - 1] = pt;
      }
    }
    return out;
  };

  return {
    highs: dedupeNearby(Array.from(highMap.values()), true),
    lows: dedupeNearby(Array.from(lowMap.values()), false),
  };
}

/**
 * Professional Institutional Auto-Fibonacci:
 * Picks the strongest active structural swing leg (prioritizing active retracement / OTE Golden Pocket 0.618-0.65)
 * and computes 0 / 0.236 / 0.382 / 0.5 / 0.618 / 0.65 / 0.786 / 1.0 + 1.272 / 1.414 / 1.618 extensions.
 */
function buildAutoFibonacci(
  candles: Candle[],
  atrLast: number,
  startIdx: number,
  highs: SwingPoint[],
  lows: SwingPoint[],
  actionDir: 'AL' | 'SAT' | 'BEKLE',
  structureBias: 'YUKARI' | 'AŞAĞI' | 'KARARSIZ' = 'KARARSIZ',
  timeframe: Timeframe = '1h',
  mtfFibRefs?: MtfFibRef[]
): AutoFibAnalysis | null {
  const n = candles.length;
  if (n - startIdx < 24) return null;

  const lastClosedIdx = n >= 10 && !candles[n - 1].isClosed ? n - 2 : n - 1;
  const lastClose = candles[lastClosedIdx].close;
  const minSpan = Math.max(atrLast * 2.8, lastClose * 0.0045);

  let macroHigh: SwingPoint = { index: startIdx, time: candles[startIdx].time, price: candles[startIdx].high };
  let macroLow: SwingPoint = { index: startIdx, time: candles[startIdx].time, price: candles[startIdx].low };
  for (let i = startIdx + 1; i <= lastClosedIdx; i++) {
    if (candles[i].high > macroHigh.price) macroHigh = { index: i, time: candles[i].time, price: candles[i].high };
    if (candles[i].low < macroLow.price) macroLow = { index: i, time: candles[i].time, price: candles[i].low };
  }

  const fullWindowRange = Math.max(macroHigh.price - macroLow.price, atrLast * 2.5, 1e-9);

  // Merge recent confirmed swings, highest/lowest structural swings, and true window macro extremes
  const dedupePoints = (pts: SwingPoint[], isHigh: boolean): SwingPoint[] => {
    const out: SwingPoint[] = [];
    for (const pt of pts) {
      if (pt.index < startIdx || pt.index > lastClosedIdx) continue;
      const existingIdx = out.findIndex((x) => Math.abs(x.index - pt.index) <= 2);
      if (existingIdx === -1) {
        out.push(pt);
      } else if (isHigh ? pt.price > out[existingIdx].price : pt.price < out[existingIdx].price) {
        out[existingIdx] = pt;
      }
    }
    return out;
  };

  const topHighSwings = [...highs].sort((a, b) => b.price - a.price).slice(0, 4);
  const botLowSwings = [...lows].sort((a, b) => a.price - b.price).slice(0, 4);
  const candHighs = dedupePoints([macroHigh, ...topHighSwings, ...highs.slice(-6)], true);
  const candLows = dedupePoints([macroLow, ...botLowSwings, ...lows.slice(-6)], false);

  let chosenHigh = candHighs[candHighs.length - 1] ?? macroHigh;
  let chosenLow = candLows[candLows.length - 1] ?? macroLow;
  let bestScore = -Infinity;

  const evaluatePairs = (hiPool: SwingPoint[], loPool: SwingPoint[]) => {
    for (const ch of hiPool) {
      for (const cl of loPool) {
        const span = ch.price - cl.price;
        const barDist = Math.abs(ch.index - cl.index);
        if (span < minSpan || barDist < 8) continue;

        // Validate leg integrity: check if candles strictly inside [cl, ch] exceed anchor bounds
        const leftIdx = Math.min(ch.index, cl.index);
        const rightIdx = Math.max(ch.index, cl.index);
        let maxInteriorBreach = 0;
        for (let k = leftIdx + 1; k < rightIdx; k++) {
          const overHigh = Math.max(0, candles[k].high - ch.price);
          const underLow = Math.max(0, cl.price - candles[k].low);
          const breach = Math.max(overHigh, underLow);
          if (breach > maxInteriorBreach) maxInteriorBreach = breach;
        }
        const breachAtr = maxInteriorBreach / Math.max(atrLast, 1e-9);
        const legIntegrityScore =
          breachAtr <= 0.08
            ? 16
            : breachAtr <= 0.25
            ? 4
            : -Math.min(44, breachAtr * 22);

        const spanAtr = span / Math.max(atrLast, 1e-9);
        const spanRatio = Math.min(1, span / fullWindowRange);
        const latestAnchorIdx = Math.max(ch.index, cl.index);
        const recencyNorm = (latestAnchorIdx - startIdx) / Math.max(1, lastClosedIdx - startIdx);
        const extUpper = ch.price + span * 0.618;
        const extLower = Math.max(0, cl.price - span * 0.618);
        const insideRetrace = lastClose >= cl.price - atrLast * 0.35 && lastClose <= ch.price + atrLast * 0.35;
        const insideExt = lastClose >= extLower && lastClose <= extUpper;
        const activeBonus = insideRetrace ? 34 : insideExt ? 10 : -24;

        // Reward if price is currently reacting near the 0.382-0.786 retracement heart
        const retraceRatio =
          ch.index < cl.index ? (lastClose - cl.price) / span : (ch.price - lastClose) / span;
        const inOteZoneBonus =
          insideRetrace && retraceRatio >= 0.35 && retraceRatio <= 0.79 ? 10 : 0;

        const legBias: 'YUKARI' | 'AŞAĞI' = ch.index > cl.index ? 'YUKARI' : 'AŞAĞI';
        const structureAlignBonus =
          structureBias !== 'KARARSIZ' && structureBias === legBias ? 9 : 0;

        // Multi-Timeframe Fibonacci Harmony: bias candidate leg toward parent/higher-TF Fib anchors & levels
        let mtfHarmonyBonus = 0;
        if (mtfFibRefs && mtfFibRefs.length > 0) {
          const curRank = getTfRank(timeframe);
          const candDir: AutoFibAnalysis['direction'] =
            ch.index < cl.index ? 'RETRACE_UP' : 'RETRACE_DOWN';
          const anchorTol = Math.max(atrLast * 1.15, lastClose * 0.0065);
          const levelTol = Math.max(atrLast * 0.85, lastClose * 0.005);
          const checkRatios = [0.382, 0.5, 0.618, 0.65, 0.786];

          for (const ref of mtfFibRefs) {
            const isHigherTf = ref.rank > curRank;
            const tfWeight = isHigherTf ? 1.0 : 0.45;
            let refScore = 0;

            if (ref.fib.direction === candDir) {
              refScore += 10;
            }
            if (
              Math.abs(ch.price - ref.fib.anchorHigh.price) <= anchorTol ||
              Math.abs(cl.price - ref.fib.anchorLow.price) <= anchorTol
            ) {
              refScore += 11;
            }

            let levelMatches = 0;
            for (const r of checkRatios) {
              const candLvPrice =
                candDir === 'RETRACE_UP' ? cl.price + span * r : ch.price - span * r;
              const hit = ref.fib.levels.some(
                (rl) => rl.ratio > 0 && rl.ratio < 1 && Math.abs(rl.price - candLvPrice) <= levelTol
              );
              if (hit) levelMatches++;
            }
            refScore += Math.min(14, levelMatches * 4.5);
            mtfHarmonyBonus = Math.max(mtfHarmonyBonus, refScore * tfWeight);
          }
        }

        const score =
          Math.min(22, spanAtr * 1.65) +
          spanRatio * 26 +
          legIntegrityScore +
          recencyNorm * 18 +
          activeBonus +
          inOteZoneBonus +
          structureAlignBonus +
          mtfHarmonyBonus;

        if (score > bestScore) {
          bestScore = score;
          chosenHigh = ch;
          chosenLow = cl;
        }
      }
    }
  };

  evaluatePairs(candHighs, candLows);
  if (bestScore === -Infinity) {
    evaluatePairs([macroHigh, ...candHighs], [macroLow, ...candLows]);
  }

  const span = chosenHigh.price - chosenLow.price;
  if (span <= Math.max(atrLast * 2.2, chosenHigh.price * 0.004) || Math.abs(chosenHigh.index - chosenLow.index) < 6) {
    return null;
  }

  // High before Low -> bearish impulse leg (0 = Dip, 100 = Tepe bounce retracement)
  // Low before High -> bullish impulse leg (0 = Tepe, 100 = Dip pullback retracement)
  const direction: AutoFibAnalysis['direction'] =
    chosenHigh.index < chosenLow.index ? 'RETRACE_UP' : 'RETRACE_DOWN';

  const ratios = [0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.786, 1];
  const labelMap: Record<number, string> = {
    0: direction === 'RETRACE_UP' ? 'FIB %0 (DİP)' : 'FIB %0 (TEPE)',
    0.236: 'FIB %23,6',
    0.382: 'FIB %38,2',
    0.5: 'FIB %50 (Denge)',
    0.618: 'FIB %61,8 (Altın)',
    0.65: 'FIB %65 (Altın Cep)',
    0.786: 'FIB %78,6',
    1: direction === 'RETRACE_UP' ? 'FIB %100 (TEPE)' : 'FIB %100 (DİP)',
  };

  const levels: AutoFibLevel[] = ratios.map((r) => {
    const price =
      direction === 'RETRACE_UP' ? chosenLow.price + span * r : chosenHigh.price - span * r;
    return {
      ratio: r,
      label: labelMap[r],
      price,
      isGolden: r === 0.5 || r === 0.618 || r === 0.65,
      isExtension: false,
    };
  });

  // Institutional Extension Targets (1.272, 1.414, 1.618) — ONLY emit when price & market structure allow breakout
  const inExtTarget =
    (direction === 'RETRACE_DOWN' && lastClose > chosenHigh.price) ||
    (direction === 'RETRACE_UP' && lastClose < chosenLow.price);
  const priceNearBreakoutEdge =
    direction === 'RETRACE_DOWN'
      ? lastClose >= chosenHigh.price - span * 0.382
      : lastClose <= chosenLow.price + span * 0.382;
  const structureOpposesExt =
    (direction === 'RETRACE_DOWN' && structureBias === 'AŞAĞI') ||
    (direction === 'RETRACE_UP' && structureBias === 'YUKARI');
  const shouldEmitExtensions = inExtTarget || (priceNearBreakoutEdge && !structureOpposesExt);

  const extRatios = [1.272, 1.414, 1.618];
  const extLabelMap: Record<number, string> = {
    1.272: 'EXT %127,2',
    1.414: 'EXT %141,4',
    1.618: 'EXT %161,8',
  };
  const extensionLevels: AutoFibLevel[] = shouldEmitExtensions
    ? extRatios.map((r) => {
        const price =
          direction === 'RETRACE_DOWN'
            ? chosenHigh.price + span * (r - 1)
            : Math.max(atrLast * 0.5, chosenLow.price - span * (r - 1));
        return {
          ratio: r,
          label: extLabelMap[r],
          price,
          isGolden: r === 1.618,
          isExtension: true,
        };
      })
    : [];

  // Institutional Golden Pocket = 0.618 - 0.65
  const p618 = levels.find((l) => l.ratio === 0.618)!.price;
  const p65 = levels.find((l) => l.ratio === 0.65)!.price;
  const goldenZoneTop = Math.max(p618, p65);
  const goldenZoneBottom = Math.min(p618, p65);

  const candidateLevels = [
    ...levels.filter((l) => l.ratio > 0 && l.ratio < 1),
    ...extensionLevels,
  ];
  let nearestLevel: AutoFibLevel | null = null;
  let minDiff = Infinity;
  for (const lv of candidateLevels) {
    const d = Math.abs(lastClose - lv.price);
    if (d < minDiff) {
      minDiff = d;
      nearestLevel = lv;
    }
  }

  const distanceAtr = atrLast > 0 ? minDiff / atrLast : 99;
  const inGolden = lastClose >= goldenZoneBottom - atrLast * 0.28 && lastClose <= goldenZoneTop + atrLast * 0.28;

  let status: AutoFibAnalysis['status'] = 'NÖTR';
  if (inGolden || distanceAtr <= 0.48 || inExtTarget) {
    const ext1618 = extensionLevels[2];
    if (actionDir === 'AL' && direction === 'RETRACE_DOWN') {
      status = ext1618 && lastClose >= ext1618.price - atrLast * 0.35 ? 'ÇELİŞKİ' : 'TEYİT';
    } else if (actionDir === 'SAT' && direction === 'RETRACE_UP') {
      status = ext1618 && lastClose <= ext1618.price + atrLast * 0.35 ? 'ÇELİŞKİ' : 'TEYİT';
    } else if (
      actionDir === 'AL' &&
      direction === 'RETRACE_UP' &&
      nearestLevel &&
      nearestLevel.ratio >= 0.618 &&
      !nearestLevel.isExtension
    ) {
      status = 'ÇELİŞKİ';
    } else if (
      actionDir === 'SAT' &&
      direction === 'RETRACE_DOWN' &&
      nearestLevel &&
      nearestLevel.ratio >= 0.618 &&
      !nearestLevel.isExtension
    ) {
      status = 'ÇELİŞKİ';
    } else {
      status = 'TEYİT';
    }
  }

  // Annotate Multi-Timeframe Fibonacci Confluence across sibling/parent timeframes
  const alignedHtfList: Timeframe[] = [];
  if (mtfFibRefs && mtfFibRefs.length > 0) {
    const curRank = getTfRank(timeframe);
    const lvTol = Math.max(atrLast * 0.72, lastClose * 0.0045);

    const annotateLevel = (lv: AutoFibLevel) => {
      const hits: Timeframe[] = [];
      for (const ref of mtfFibRefs) {
        const refAll = [...ref.fib.levels, ...(ref.fib.extensionLevels || [])];
        if (refAll.some((rl) => Math.abs(rl.price - lv.price) <= lvTol)) {
          hits.push(ref.tf);
        }
      }
      if (hits.length > 0) {
        lv.confluentTfs = sortTimeframes(hits);
      }
    };

    levels.forEach(annotateLevel);
    extensionLevels.forEach(annotateLevel);

    for (const ref of mtfFibRefs) {
      if (ref.rank <= curRank) continue;
      const sameDir = ref.fib.direction === direction;
      const sharedHits = levels.filter((lv) => lv.confluentTfs?.includes(ref.tf)).length;
      if (sameDir || sharedHits >= 2) {
        alignedHtfList.push(ref.tf);
      }
    }
  }

  const htfAligned = alignedHtfList.length > 0;
  const htfReferenceLabel = htfAligned
    ? `${sortTimeframes(alignedHtfList).join('·')} Fib Uyumlu`
    : undefined;

  const ext1618 = extensionLevels[2];
  const anchorStart = chosenHigh.index < chosenLow.index ? chosenHigh : chosenLow;
  const targetSuffix = ext1618 ? ` · Hedef ${ext1618.label} ${formatPrice(ext1618.price)}` : '';
  const harmonySuffix = htfReferenceLabel ? ` · ${htfReferenceLabel}` : '';
  const summaryText = nearestLevel
    ? `${nearestLevel.label} (${formatPrice(nearestLevel.price)}) · Altın Cep ${formatPrice(goldenZoneBottom)}–${formatPrice(goldenZoneTop)}${targetSuffix}${harmonySuffix}`
    : `Dalga ${formatPrice(chosenLow.price)}–${formatPrice(chosenHigh.price)}${targetSuffix}${harmonySuffix}`;

  return {
    direction,
    anchorHigh: chosenHigh,
    anchorLow: chosenLow,
    startTime: anchorStart.time,
    endTime: candles[lastClosedIdx].time,
    startBarIdx: anchorStart.index,
    endBarIdx: lastClosedIdx,
    legDirectionLabel: direction === 'RETRACE_UP' ? 'Ayı Bacağı' : 'Boğa Bacağı',
    levels,
    extensionLevels,
    goldenZoneTop,
    goldenZoneBottom,
    nearestLevel,
    distanceAtr: Number(distanceAtr.toFixed(2)),
    status,
    summaryText,
    htfAligned,
    htfReferenceLabel,
  };
}

function fitBestTrendlines(
  candles: Candle[],
  atr: Float64Array,
  wickHighs: WickPivot[],
  wickLows: WickPivot[],
  tfSeconds: number
): AutoTrendlineSegment[] {
  const n = candles.length;
  const lastIdx = n - 1;
  let lastClosedIdx = lastIdx;
  while (lastClosedIdx > 1 && !candles[lastClosedIdx].isClosed) {
    lastClosedIdx--;
  }
  const lastClose = candles[lastClosedIdx].close;
  const atrLast = Math.max(atr[lastClosedIdx] || 0, lastClose * 0.002);
  const projectedBars = 4;
  const projectedEndTime = candles[lastIdx].time + projectedBars * tfSeconds;
  const minSpan = n >= 80 ? 22 : Math.max(10, Math.floor(n * 0.24));
  const minLeftExtent = Math.min(54, Math.floor(n * 0.45));
  const maxSlopePerBar = atrLast * 0.58;
  const out: AutoTrendlineSegment[] = [];

  // Extend p1 backward along the exact slope to the earliest non-violating touch pivot/wick on the left side
  const extendLeftAnchor = (
    p1: WickPivot,
    slope: number,
    isRes: boolean
  ): { anchor: WickPivot; extraTouches: number } => {
    let earliestAnchor = p1;
    let extraTouches = 0;
    let lastLeftTouch = p1.index;
    const minSearchIdx = Math.max(0, p1.index - 110);

    for (let k = p1.index - 1; k >= minSearchIdx; k--) {
      const lineY = p1.price + slope * (k - p1.index);
      if (!Number.isFinite(lineY) || lineY <= 0) break;
      const localAtr = Math.max(atr[k] || atrLast, lastClose * 0.0015);
      // Stop extending left if steep projection drifts unrealistically far from price action
      if (Math.abs(lineY - candles[k].close) > localAtr * 11.5) break;

      const wickCutTol = Math.max(localAtr * 0.08, lineY * 0.0007);
      const touchTol = Math.max(localAtr * 0.18, lineY * 0.0015);

      if (isRes) {
        if (candles[k].high > lineY + wickCutTol || candles[k].close > lineY + wickCutTol * 0.65) {
          break;
        }
        if (
          lastLeftTouch - k >= 4 &&
          candles[k].high >= lineY - touchTol &&
          candles[k].high <= lineY + wickCutTol
        ) {
          earliestAnchor = {
            index: k,
            time: candles[k].time,
            price: lineY,
            prominenceAtr: p1.prominenceAtr,
          };
          lastLeftTouch = k;
          extraTouches++;
        }
      } else {
        if (candles[k].low < lineY - wickCutTol || candles[k].close < lineY - wickCutTol * 0.65) {
          break;
        }
        if (
          lastLeftTouch - k >= 4 &&
          candles[k].low <= lineY + touchTol &&
          candles[k].low >= lineY - wickCutTol
        ) {
          earliestAnchor = {
            index: k,
            time: candles[k].time,
            price: lineY,
            prominenceAtr: p1.prominenceAtr,
          };
          lastLeftTouch = k;
          extraTouches++;
        }
      }
    }
    return { anchor: earliestAnchor, extraTouches };
  };

  // 1. Strict Outer-Wick Resistance Trendline across high wicks (left-anchored)
  let bestRes: {
    p1: WickPivot;
    p2: WickPivot;
    slope: number;
    score: number;
    endPrice: number;
    touches: number;
  } | null = null;

  const recentHighs = wickHighs.slice(-42);
  for (let a = 0; a < recentHighs.length; a++) {
    for (let b = a + 1; b < recentHighs.length; b++) {
      const p1 = recentHighs[a];
      const p2 = recentHighs[b];
      const span = p2.index - p1.index;
      if (span < minSpan) continue;

      const slope = (p2.price - p1.price) / span;
      if (Math.abs(slope) > maxSlopePerBar) continue;

      let innerWickCut = false;
      let postCloseBreaks = 0;
      let firstPostBreakIdx = -1;
      let extraWickTouches = 0;
      let lastTouchIdx = p1.index;

      for (let k = p1.index + 1; k <= lastClosedIdx; k++) {
        const lineY = p1.price + slope * (k - p1.index);
        const localAtr = Math.max(atr[k] || atrLast, lastClose * 0.0015);
        const wickCutTol = Math.max(localAtr * 0.07, lineY * 0.0006);
        const touchTol = Math.max(localAtr * 0.16, lineY * 0.0014);
        const closeBreakTol = Math.max(localAtr * 0.18, lineY * 0.0015);

        if (k < p2.index) {
          if (candles[k].high > lineY + wickCutTol || candles[k].close > lineY + wickCutTol * 0.6) {
            innerWickCut = true;
            break;
          }
          if (
            k - lastTouchIdx >= 3 &&
            p2.index - k >= 3 &&
            candles[k].high >= lineY - touchTol &&
            candles[k].high <= lineY + wickCutTol
          ) {
            extraWickTouches++;
            lastTouchIdx = k;
          }
        } else if (k > p2.index) {
          if (candles[k].close > lineY + closeBreakTol) {
            postCloseBreaks++;
            if (firstPostBreakIdx === -1) firstPostBreakIdx = k;
          } else if (
            candles[k].high <= lineY + wickCutTol &&
            candles[k].high >= lineY - touchTol &&
            k - lastTouchIdx >= 3
          ) {
            extraWickTouches++;
            lastTouchIdx = k;
          }
        }
      }

      if (innerWickCut) continue;

      const barsSinceBreak = firstPostBreakIdx >= 0 ? lastClosedIdx - firstPostBreakIdx : 0;
      if (postCloseBreaks >= 3 && barsSinceBreak > 5) continue;
      if (postCloseBreaks >= 2 && barsSinceBreak > 7) continue;

      const endPrice = p1.price + slope * (lastClosedIdx - p1.index);
      const projPriceCheck = p1.price + slope * (lastIdx + projectedBars - p1.index);
      if (!Number.isFinite(endPrice) || endPrice <= 0 || projPriceCheck <= 0) continue;

      const distNorm = Math.abs(endPrice - lastClose) / atrLast;
      const projDistNorm = Math.abs(projPriceCheck - lastClose) / atrLast;
      if (distNorm > 9.5 || projDistNorm > 10.5) continue;
      if (postCloseBreaks >= 2 && distNorm > 6.2) continue;

      const totalTouches = 2 + extraWickTouches;
      if (slope > 0 && distNorm > 7.2 && totalTouches < 3) continue;

      const leftExtent = lastClosedIdx - p1.index;
      const leftAnchorScore = Math.min(160, leftExtent) * 0.22;
      const midStubPenalty = leftExtent < minLeftExtent ? -24 : 0;
      const recencyScore = (p2.index / n) * 12;
      const spanScore = Math.min(span, 180) * 0.2;
      const prominenceScore = Math.min(7, (p1.prominenceAtr + p2.prominenceAtr) * 1.15);
      const descBonus = slope < 0 ? 5 : 0;
      const intactBonus = postCloseBreaks === 0 ? 10 : barsSinceBreak <= 4 ? 2 : -12;
      const score =
        leftAnchorScore +
        midStubPenalty +
        recencyScore +
        spanScore +
        prominenceScore +
        extraWickTouches * 7.5 +
        descBonus +
        intactBonus -
        postCloseBreaks * 2.8 -
        distNorm * 0.85;

      if (!bestRes || score > bestRes.score) {
        bestRes = { p1, p2, slope, score, endPrice, touches: totalTouches };
      }
    }
  }

  if (bestRes) {
    const ext = extendLeftAnchor(bestRes.p1, bestRes.slope, true);
    const anchoredP1 = ext.anchor;
    const totalTouches = bestRes.touches + ext.extraTouches;
    const projectedEndPrice =
      anchoredP1.price + bestRes.slope * (lastIdx + projectedBars - anchoredP1.index);
    const brokenUp = lastClose > bestRes.endPrice + atrLast * 0.2;
    const touchTag = totalTouches >= 3 ? ` (${totalTouches} temas)` : '';
    out.push({
      id: 'AUTO_RES_TREND',
      kind: 'RESISTANCE',
      label: brokenUp
        ? `Düşen Trend Kırılımı ↑${touchTag}`
        : bestRes.slope < 0
        ? `Alçalan Direnç${touchTag}`
        : `Üst Kanal Hattı${touchTag}`,
      p1: anchoredP1,
      p2: bestRes.p2,
      projectedEndTime,
      projectedEndPrice,
      slopePerBar: bestRes.slope,
      broken: brokenUp,
      breakDirection: brokenUp ? 'UP' : 'NONE',
      color: brokenUp ? '#10b981' : '#f43f5e',
    });
  }

  // 2. Strict Outer-Wick Support Trendline across low wicks (left-anchored)
  let bestSup: {
    p1: WickPivot;
    p2: WickPivot;
    slope: number;
    score: number;
    endPrice: number;
    touches: number;
  } | null = null;

  const recentLows = wickLows.slice(-42);
  for (let a = 0; a < recentLows.length; a++) {
    for (let b = a + 1; b < recentLows.length; b++) {
      const p1 = recentLows[a];
      const p2 = recentLows[b];
      const span = p2.index - p1.index;
      if (span < minSpan) continue;

      const slope = (p2.price - p1.price) / span;
      if (Math.abs(slope) > maxSlopePerBar) continue;

      let innerWickCut = false;
      let postCloseBreaks = 0;
      let firstPostBreakIdx = -1;
      let extraWickTouches = 0;
      let lastTouchIdx = p1.index;

      for (let k = p1.index + 1; k <= lastClosedIdx; k++) {
        const lineY = p1.price + slope * (k - p1.index);
        const localAtr = Math.max(atr[k] || atrLast, lastClose * 0.0015);
        const wickCutTol = Math.max(localAtr * 0.07, lineY * 0.0006);
        const touchTol = Math.max(localAtr * 0.16, lineY * 0.0014);
        const closeBreakTol = Math.max(localAtr * 0.18, lineY * 0.0015);

        if (k < p2.index) {
          if (candles[k].low < lineY - wickCutTol || candles[k].close < lineY - wickCutTol * 0.6) {
            innerWickCut = true;
            break;
          }
          if (
            k - lastTouchIdx >= 3 &&
            p2.index - k >= 3 &&
            candles[k].low <= lineY + touchTol &&
            candles[k].low >= lineY - wickCutTol
          ) {
            extraWickTouches++;
            lastTouchIdx = k;
          }
        } else if (k > p2.index) {
          if (candles[k].close < lineY - closeBreakTol) {
            postCloseBreaks++;
            if (firstPostBreakIdx === -1) firstPostBreakIdx = k;
          } else if (
            candles[k].low >= lineY - wickCutTol &&
            candles[k].low <= lineY + touchTol &&
            k - lastTouchIdx >= 3
          ) {
            extraWickTouches++;
            lastTouchIdx = k;
          }
        }
      }

      if (innerWickCut) continue;

      const barsSinceBreak = firstPostBreakIdx >= 0 ? lastClosedIdx - firstPostBreakIdx : 0;
      if (postCloseBreaks >= 3 && barsSinceBreak > 5) continue;
      if (postCloseBreaks >= 2 && barsSinceBreak > 7) continue;

      const endPrice = p1.price + slope * (lastClosedIdx - p1.index);
      const projPriceCheck = p1.price + slope * (lastIdx + projectedBars - p1.index);
      if (!Number.isFinite(endPrice) || endPrice <= 0 || projPriceCheck <= 0) continue;

      const distNorm = Math.abs(lastClose - endPrice) / atrLast;
      const projDistNorm = Math.abs(lastClose - projPriceCheck) / atrLast;
      if (distNorm > 9.5 || projDistNorm > 10.5) continue;
      if (postCloseBreaks >= 2 && distNorm > 6.2) continue;

      const totalTouches = 2 + extraWickTouches;
      if (slope < 0 && distNorm > 5.5 && totalTouches < 3) continue;

      const leftExtent = lastClosedIdx - p1.index;
      const leftAnchorScore = Math.min(160, leftExtent) * 0.22;
      const midStubPenalty = leftExtent < minLeftExtent ? -24 : 0;
      const recencyScore = (p2.index / n) * 12;
      const spanScore = Math.min(span, 180) * 0.2;
      const prominenceScore = Math.min(7, (p1.prominenceAtr + p2.prominenceAtr) * 1.15);
      const ascBonus = slope > 0 ? 5 : 0;
      const intactBonus = postCloseBreaks === 0 ? 10 : barsSinceBreak <= 4 ? 2 : -12;
      const parallelBonus =
        bestRes &&
        Math.sign(bestRes.slope) === Math.sign(slope) &&
        Math.abs(bestRes.slope - slope) <= Math.max(Math.abs(bestRes.slope), atrLast * 0.1) * 0.45
          ? 4
          : 0;

      const score =
        leftAnchorScore +
        midStubPenalty +
        recencyScore +
        spanScore +
        prominenceScore +
        extraWickTouches * 7.5 +
        ascBonus +
        intactBonus +
        parallelBonus -
        postCloseBreaks * 2.8 -
        distNorm * 0.85;

      if (!bestSup || score > bestSup.score) {
        bestSup = { p1, p2, slope, score, endPrice, touches: totalTouches };
      }
    }
  }

  if (bestSup) {
    const ext = extendLeftAnchor(bestSup.p1, bestSup.slope, false);
    const anchoredP1 = ext.anchor;
    const totalTouches = bestSup.touches + ext.extraTouches;
    const projectedEndPrice =
      anchoredP1.price + bestSup.slope * (lastIdx + projectedBars - anchoredP1.index);
    const brokenDown = lastClose < bestSup.endPrice - atrLast * 0.2;
    const touchTag = totalTouches >= 3 ? ` (${totalTouches} temas)` : '';
    out.push({
      id: 'AUTO_SUP_TREND',
      kind: 'SUPPORT',
      label: brokenDown
        ? `Destek Kırılımı ↓${touchTag}`
        : bestSup.slope > 0
        ? `Yükselen Destek${touchTag}`
        : `Alt Taban Hattı${touchTag}`,
      p1: anchoredP1,
      p2: bestSup.p2,
      projectedEndTime,
      projectedEndPrice,
      slopePerBar: bestSup.slope,
      broken: brokenDown,
      breakDirection: brokenDown ? 'DOWN' : 'NONE',
      color: brokenDown ? '#f43f5e' : '#10b981',
    });
  }

  // Fallback outer trendline when strict innerWickCut filtered all candidates on choppy pairs
  if (out.length === 0 && n >= 30) {
    const fbSpan = Math.max(10, Math.floor(minSpan * 0.6));
    const fbHighs = wickHighs.slice(-28);
    let fbRes: { p1: WickPivot; p2: WickPivot; slope: number; endPrice: number; score: number } | null = null;
    for (let a = 0; a < fbHighs.length; a++) {
      for (let b = a + 1; b < fbHighs.length; b++) {
        const p1 = fbHighs[a];
        const p2 = fbHighs[b];
        const span = p2.index - p1.index;
        if (span < fbSpan) continue;
        const slope = (p2.price - p1.price) / span;
        if (Math.abs(slope) > maxSlopePerBar * 1.15) continue;
        let cuts = 0;
        for (let k = p1.index + 1; k < p2.index; k++) {
          const lineY = p1.price + slope * (k - p1.index);
          const localAtr = Math.max(atr[k] || atrLast, lastClose * 0.0015);
          if (candles[k].close > lineY + localAtr * 0.25) {
            cuts += 2;
            break;
          }
          if (candles[k].high > lineY + localAtr * 0.22) cuts++;
        }
        if (cuts > 1) continue;
        const endPrice = p1.price + slope * (lastIdx - p1.index);
        if (!Number.isFinite(endPrice) || endPrice <= 0) continue;
        const distNorm = Math.abs(endPrice - lastClose) / atrLast;
        if (distNorm > 10.5) continue;
        const score = span * 0.25 + (p2.index / n) * 14 - cuts * 6 - distNorm * 0.8;
        if (!fbRes || score > fbRes.score) fbRes = { p1, p2, slope, endPrice, score };
      }
    }
    if (fbRes) {
      const brokenUp = lastClose > fbRes.endPrice + atrLast * 0.2;
      out.push({
        id: 'AUTO_RES_TREND',
        kind: 'RESISTANCE',
        label: brokenUp ? 'Düşen Trend Kırılımı ↑' : fbRes.slope < 0 ? 'Alçalan Direnç' : 'Üst Kanal Hattı',
        p1: fbRes.p1,
        p2: fbRes.p2,
        projectedEndTime,
        projectedEndPrice: fbRes.p1.price + fbRes.slope * (lastIdx + projectedBars - fbRes.p1.index),
        slopePerBar: fbRes.slope,
        broken: brokenUp,
        breakDirection: brokenUp ? 'UP' : 'NONE',
        color: brokenUp ? '#10b981' : '#f43f5e',
      });
    }
  }

  return out;
}

/**
 * Multi-Touch, Volume-Weighted, Role-Flip Aware S/R Engine
 */
function buildSRZonesAndPivots(
  candles: Candle[],
  atrLast: number,
  highs: SwingPoint[],
  lows: SwingPoint[],
  startIdx: number
): { zones: AutoSRZone[]; pivot: number; r1: number; s1: number; atrPct: number } {
  const n = candles.length;
  const lastClosedIdx = n >= 10 && !candles[n - 1].isClosed ? n - 2 : n - 1;
  const lastClose = candles[lastClosedIdx].close;
  const atrPct = lastClose > 0 ? Number(((atrLast / lastClose) * 100).toFixed(1)) : 0;

  // Classic Structural Pivot over the recent 55-bar institutional swing range
  const pStart = Math.max(startIdx, n - 55);
  let blockH = -Infinity;
  let blockL = Infinity;
  for (let i = pStart; i <= lastClosedIdx; i++) {
    if (candles[i].high > blockH) blockH = candles[i].high;
    if (candles[i].low < blockL) blockL = candles[i].low;
  }
  const blockC = candles[lastClosedIdx].close;
  const pivot = (blockH + blockL + blockC) / 3;
  const r1 = 2 * pivot - blockL;
  const s1 = 2 * pivot - blockH;

  let avgVol20 = 0;
  const vStart = Math.max(0, lastClosedIdx - 20);
  for (let i = vStart; i <= lastClosedIdx; i++) avgVol20 += candles[i].volume;
  avgVol20 = avgVol20 / Math.max(1, lastClosedIdx - vStart + 1);

  const tol = Math.max(atrLast * 0.48, lastClose * 0.0035);
  const allPivots = [
    ...highs.map((p) => ({ ...p, origKind: 'RESISTANCE' as const })),
    ...lows.map((p) => ({ ...p, origKind: 'SUPPORT' as const })),
  ].sort((a, b) => a.price - b.price);

  const groups: (typeof allPivots)[] = [];
  for (const pt of allPivots) {
    const g = groups[groups.length - 1];
    if (!g || Math.abs(pt.price - g[0].price) > tol) {
      groups.push([pt]);
    } else {
      g.push(pt);
    }
  }

  const scoredZones = groups.map((g, idx) => {
    const rawLow = Math.min(...g.map((x) => x.price));
    const rawHigh = Math.max(...g.map((x) => x.price));
    const low = rawLow - atrLast * 0.14;
    const high = rawHigh + atrLast * 0.14;
    const mid = (low + high) / 2;

    // Count real candle reactions (wick tests / rejections) inside [low, high]
    let reactionTouches = 0;
    let lastTouchBar = -99;
    let volSum = 0;
    let lastTouchIdx = g[0].index;

    for (let k = startIdx; k <= lastClosedIdx; k++) {
      const c = candles[k];
      const testsZone = c.high >= low && c.low <= high;
      if (testsZone && k - lastTouchBar >= 3) {
        reactionTouches++;
        lastTouchBar = k;
        volSum += c.volume;
        lastTouchIdx = k;
      }
    }

    const touches = Math.max(g.length, reactionTouches);
    const avgReactionVol = reactionTouches > 0 ? volSum / reactionTouches : avgVol20;
    const volumeConfirmed = avgVol20 > 0 && avgReactionVol >= avgVol20 * 1.12;
    const recency = (lastTouchIdx - startIdx) / Math.max(1, lastClosedIdx - startIdx);
    const distAtr = Math.abs(mid - lastClose) / Math.max(atrLast, 1e-9);

    const isAbove = mid > lastClose + atrLast * 0.18;
    const isBelow = mid < lastClose - atrLast * 0.18;
    const kind: 'RESISTANCE' | 'SUPPORT' = isAbove
      ? 'RESISTANCE'
      : isBelow
      ? 'SUPPORT'
      : g.filter((x) => x.origKind === 'RESISTANCE').length >= g.length / 2
      ? 'RESISTANCE'
      : 'SUPPORT';

    // S/R Role Flip check: originally resistance cluster that is now holding below price as support (or vice versa)
    const hadOrigRes = g.some((x) => x.origKind === 'RESISTANCE');
    const hadOrigSup = g.some((x) => x.origKind === 'SUPPORT');
    const roleFlipped =
      (kind === 'SUPPORT' && hadOrigRes && !hadOrigSup) ||
      (kind === 'RESISTANCE' && hadOrigSup && !hadOrigRes);

    const strengthScore = Number(
      (
        touches * 2.4 +
        (volumeConfirmed ? 2.8 : 0) +
        (roleFlipped ? 1.5 : 0) +
        recency * 2.2 -
        distAtr * 0.22
      ).toFixed(2)
    );

    return {
      id: `SR_${kind}_${idx}`,
      kind,
      low,
      high,
      mid,
      touches,
      strengthScore,
      volumeConfirmed,
      roleFlipped,
      distAtr,
    };
  });

  const resZones = scoredZones
    .filter((z) => z.kind === 'RESISTANCE' && z.mid >= lastClose - atrLast * 0.25)
    .sort((a, b) => a.mid - b.mid)
    .slice(0, 2);

  const supZones = scoredZones
    .filter((z) => z.kind === 'SUPPORT' && z.mid <= lastClose + atrLast * 0.25)
    .sort((a, b) => b.mid - a.mid)
    .slice(0, 2);

  const zones: AutoSRZone[] = [];

  resZones.forEach((rz, idx) => {
    const tag = `${rz.touches} temas${rz.volumeConfirmed ? ' · Hacimli' : ''}${rz.roleFlipped ? ' · Dönüşüm' : ''}`;
    zones.push({
      id: `SR_RES_${idx + 1}`,
      kind: 'RESISTANCE',
      label: `${idx === 0 ? 'DİRENÇ' : 'ÜST DİRENÇ'} (${tag}) ${formatPrice(rz.mid)}`,
      low: rz.low,
      high: rz.high,
      mid: rz.mid,
      touches: rz.touches,
      strengthScore: rz.strengthScore,
      volumeConfirmed: rz.volumeConfirmed,
      roleFlipped: rz.roleFlipped,
    });
  });

  if (resZones.length === 0) {
    zones.push({
      id: 'SR_RES_1',
      kind: 'RESISTANCE',
      label: `DİRENÇ R1 · ${formatPrice(r1)}`,
      low: r1 - atrLast * 0.22,
      high: r1 + atrLast * 0.22,
      mid: r1,
      touches: 1,
      strengthScore: 2,
    });
  }

  zones.push({
    id: 'SR_PIVOT_S1',
    kind: 'PIVOT',
    label: `PİVOT ${formatPrice(pivot)}`,
    low: pivot - atrLast * 0.1,
    high: pivot + atrLast * 0.1,
    mid: pivot,
    touches: 2,
  });

  supZones.forEach((sz, idx) => {
    const tag = `${sz.touches} temas${sz.volumeConfirmed ? ' · Hacimli' : ''}${sz.roleFlipped ? ' · Dönüşüm' : ''}`;
    zones.push({
      id: `SR_SUP_${idx + 1}`,
      kind: 'SUPPORT',
      label: `${idx === 0 ? 'DESTEK' : 'ALT DESTEK'} (${tag}) ${formatPrice(sz.mid)}`,
      low: sz.low,
      high: sz.high,
      mid: sz.mid,
      touches: sz.touches,
      strengthScore: sz.strengthScore,
      volumeConfirmed: sz.volumeConfirmed,
      roleFlipped: sz.roleFlipped,
    });
  });

  if (supZones.length === 0) {
    const fallbackSup = Math.min(blockL, s1);
    zones.push({
      id: 'SR_SUP_1',
      kind: 'SUPPORT',
      label: `DESTEK ${formatPrice(fallbackSup)}`,
      low: fallbackSup - atrLast * 0.22,
      high: fallbackSup + atrLast * 0.22,
      mid: fallbackSup,
      touches: 1,
      strengthScore: 2,
    });
  }

  return { zones, pivot, r1, s1, atrPct };
}

/**
 * Structure Break (BOS / CHoCH) Directional Forecast Engine
 */
function predictStructureBreak(
  candles: Candle[],
  atrLast: number,
  highs: SwingPoint[],
  lows: SwingPoint[],
  trendlines: AutoTrendlineSegment[],
  assessment: SignalAssessment | null
): StructureBreakForecast {
  const n = candles.length;
  const lastClosedIdx = n >= 10 && !candles[n - 1].isClosed ? n - 2 : n - 1;
  const lastClose = candles[lastClosedIdx].close;

  const h1 = highs[highs.length - 1] ?? null;
  const h2 = highs[highs.length - 2] ?? null;
  const l1 = lows[lows.length - 1] ?? null;
  const l2 = lows[lows.length - 2] ?? null;

  const resLine = trendlines.find((t) => t.kind === 'RESISTANCE');
  const supLine = trendlines.find((t) => t.kind === 'SUPPORT');

  const hh = Boolean(h1 && h2 && h1.price > h2.price);
  const hl = Boolean(l1 && l2 && l1.price > l2.price);
  const lh = Boolean(h1 && h2 && h1.price < h2.price);
  const ll = Boolean(l1 && l2 && l1.price < l2.price);

  const bosUp = h1 ? lastClose > h1.price : false;
  const bosDown = l1 ? lastClose < l1.price : false;

  let currentEvent: StructureBreakForecast['currentEvent'] = 'BEKLEMEDE';
  if (bosUp) {
    currentEvent = lh && ll ? 'CHOCH_UP' : 'BOS_UP';
  } else if (bosDown) {
    currentEvent = hh && hl ? 'CHOCH_DOWN' : 'BOS_DOWN';
  } else if (resLine?.broken && resLine.breakDirection === 'UP') {
    currentEvent = 'CHOCH_UP';
  } else if (supLine?.broken && supLine.breakDirection === 'DOWN') {
    currentEvent = 'CHOCH_DOWN';
  }

  // Score directional probability bias (-100 .. +100) from purely causal structure metrics
  let dirScore = 0;
  if (hh) dirScore += 22;
  if (hl) dirScore += 26;
  if (lh) dirScore -= 22;
  if (ll) dirScore -= 26;
  if (currentEvent === 'BOS_UP' || currentEvent === 'CHOCH_UP') dirScore += 28;
  if (currentEvent === 'BOS_DOWN' || currentEvent === 'CHOCH_DOWN') dirScore -= 28;
  if (resLine?.broken && resLine.breakDirection === 'UP') dirScore += 18;
  if (supLine?.broken && supLine.breakDirection === 'DOWN') dirScore -= 18;

  // Proximity pressure: price pressing near upper resistance with HL boosts upward break odds
  if (h1 && l1 && h1.price > l1.price) {
    const posInRange = (lastClose - l1.price) / Math.max(1e-9, h1.price - l1.price);
    if (posInRange >= 0.72 && hl) dirScore += 15;
    else if (posInRange <= 0.28 && lh) dirScore -= 15;
  }

  if (assessment?.keyMetrics.obvSlope === 'UP') dirScore += 8;
  else if (assessment?.keyMetrics.obvSlope === 'DOWN') dirScore -= 8;

  // Synchronize currentEvent (BOS/CHoCH) with predictedDirection so headline & direction badge never contradict
  if (currentEvent === 'BOS_UP' || currentEvent === 'CHOCH_UP') {
    dirScore = Math.max(dirScore, 34);
  } else if (currentEvent === 'BOS_DOWN' || currentEvent === 'CHOCH_DOWN') {
    dirScore = Math.min(dirScore, -34);
  }

  const predictedDirection: StructureBreakForecast['predictedDirection'] =
    currentEvent === 'BOS_UP' || currentEvent === 'CHOCH_UP'
      ? 'YUKARI'
      : currentEvent === 'BOS_DOWN' || currentEvent === 'CHOCH_DOWN'
      ? 'AŞAĞI'
      : dirScore >= 18
      ? 'YUKARI'
      : dirScore <= -18
      ? 'AŞAĞI'
      : 'KARARSIZ';

  const strengthPct = Math.min(92, Math.max(45, Math.round(50 + Math.abs(dirScore) * 0.45)));
  const triggerUpPrice = h1 ? h1.price : resLine ? resLine.projectedEndPrice : null;
  const triggerDownPrice = l1 ? l1.price : supLine ? supLine.projectedEndPrice : null;
  const invalidationPrice =
    predictedDirection === 'YUKARI'
      ? l1?.price ?? (lastClose - atrLast * 1.5)
      : predictedDirection === 'AŞAĞI'
      ? h1?.price ?? (lastClose + atrLast * 1.5)
      : null;

  let headline = 'Yapı Dengede · Kırılım Bekleniyor';
  let explanation = 'Fiyat son salınım tepe ve dip bandı içinde dengeleniyor; yön teyidi için hacimli kapanış bekleniyor.';

  if (currentEvent === 'BOS_UP' || currentEvent === 'CHOCH_UP') {
    headline =
      currentEvent === 'CHOCH_UP'
        ? `Karakter Değişimi (CHoCH↑) → Yön Tahmini: YUKARI`
        : `Yukarı Yapı Kırılımı (BOS↑) → Yön Tahmini: YUKARI`;
    explanation = `Son salınım tepesi (${triggerUpPrice ? formatPrice(triggerUpPrice) : '—'}) üzerinde kapanış gerçekleşti. ${
      hl ? 'Yükselen dipler (HL) alıcı kontrolünü doğruluyor; ' : ''
    }${invalidationPrice ? `${formatPrice(invalidationPrice)} altı kapanış senaryoyu bozar.` : ''}`;
  } else if (currentEvent === 'BOS_DOWN' || currentEvent === 'CHOCH_DOWN') {
    headline =
      currentEvent === 'CHOCH_DOWN'
        ? `Karakter Değişimi (CHoCH↓) → Yön Tahmini: AŞAĞI`
        : `Aşağı Yapı Kırılımı (BOS↓) → Yön Tahmini: AŞAĞI`;
    explanation = `Son salınım dibi (${triggerDownPrice ? formatPrice(triggerDownPrice) : '—'}) aşağı kırıldı. ${
      lh ? 'Alçalan tepeler (LH) satıcı baskısını gösteriyor; ' : ''
    }${invalidationPrice ? `${formatPrice(invalidationPrice)} üstü geri alış senaryoyu bozar.` : ''}`;
  } else if (predictedDirection === 'YUKARI') {
    headline = `Yukarı Kırılım Tahmini (BOS↑ Adayı · %${strengthPct})`;
    explanation = `Yüksek dipler korunuyor ve alıcılar üst banda baskı kuruyor. ${
      triggerUpPrice ? `${formatPrice(triggerUpPrice)} üstü kapanış yukarı kırılımı teyit eder; ` : ''
    }${invalidationPrice ? `${formatPrice(invalidationPrice)} altı iptal seviyesidir.` : ''}`;
  } else if (predictedDirection === 'AŞAĞI') {
    headline = `Aşağı Kırılım Tahmini (BOS↓ Adayı · %${strengthPct})`;
    explanation = `Alçalan tepeler direnç baskısını artırıyor. ${
      triggerDownPrice ? `${formatPrice(triggerDownPrice)} altı kapanış aşağı kırılımı tetikler; ` : ''
    }${invalidationPrice ? `${formatPrice(invalidationPrice)} üstü iptal seviyesidir.` : ''}`;
  }

  return {
    currentEvent,
    predictedDirection,
    strengthPct,
    triggerUpPrice,
    triggerDownPrice,
    invalidationPrice,
    headline,
    explanation,
  };
}

/**
 * Multi-Candle & Structural Chart Formation Encyclopedia (Strictly Causal on Closed Candles)
 * Recognizes completed AND developing multi-candle formations + forecasts breakout direction.
 */
function detectMultiCandleFormations(
  candles: Candle[],
  atr: Float64Array,
  highs: SwingPoint[],
  lows: SwingPoint[],
  trendlines: AutoTrendlineSegment[],
  macroHighs: SwingPoint[] = [],
  macroLows: SwingPoint[] = [],
  wickHighs: WickPivot[] = [],
  wickLows: WickPivot[] = [],
  timeframe: Timeframe = '4h'
): MultiCandleFormation[] {
  const n = candles.length;
  const lastClosedIdx = n >= 10 && !candles[n - 1].isClosed ? n - 2 : n - 1;
  if (lastClosedIdx < 20) return [];

  const formations: MultiCandleFormation[] = [];
  const last = candles[lastClosedIdx];
  const lastClose = last.close;
  const atrLast = Math.max(atr[lastClosedIdx] || 0, lastClose * 0.002, 1e-9);

  // Avg 20 volume up to lastClosedIdx
  let avgVol20 = 0;
  const vStart = Math.max(0, lastClosedIdx - 19);
  for (let i = vStart; i <= lastClosedIdx; i++) avgVol20 += candles[i].volume;
  avgVol20 /= Math.max(1, lastClosedIdx - vStart + 1);

  const buildSmoothCupCurve = (
    leftIdx: number,
    leftPrice: number,
    centerIdx: number,
    centerPrice: number,
    rightIdx: number,
    rightPrice: number,
    steps = 16
  ): { time: number; price: number }[] => {
    const l = Math.max(0, Math.min(lastClosedIdx - 2, leftIdx));
    const r = Math.max(l + 2, Math.min(lastClosedIdx, rightIdx));
    const c = Math.max(l + 1, Math.min(r - 1, centerIdx));
    const span = r - l;
    const t0 = (c - l) / span;
    const pts: { time: number; price: number }[] = [];
    let lastTime = -1;
    for (let s = 0; s <= steps; s++) {
      const frac = s / steps;
      const idx = Math.min(lastClosedIdx, Math.max(0, Math.round(l + frac * span)));
      const t = candles[idx]?.time ?? candles[l].time;
      if (t <= lastTime && s > 0 && s < steps) continue;
      lastTime = t;
      let price: number;
      if (frac <= t0) {
        const u = t0 > 1e-6 ? (t0 - frac) / t0 : 0;
        price = centerPrice + (leftPrice - centerPrice) * Math.pow(Math.max(0, Math.min(1, u)), 1.75);
      } else {
        const denom = 1 - t0;
        const u = denom > 1e-6 ? (frac - t0) / denom : 0;
        price = centerPrice + (rightPrice - centerPrice) * Math.pow(Math.max(0, Math.min(1, u)), 1.75);
      }
      pts.push({ time: t, price });
    }
    return pts;
  };

  const calcCurveFitRmse = (
    startIdx: number,
    endIdx: number,
    curvePts: { time: number; price: number }[],
    height: number
  ): number => {
    if (curvePts.length < 2 || height <= 1e-12) return 1;
    const s = Math.max(0, startIdx);
    const e = Math.min(lastClosedIdx, endIdx);
    if (e - s < 4) return 1;
    let sqErr = 0;
    let count = 0;
    let ptIdx = 0;
    for (let k = s; k <= e; k++) {
      const t = candles[k].time;
      while (ptIdx < curvePts.length - 2 && curvePts[ptIdx + 1].time < t) ptIdx++;
      const a = curvePts[ptIdx];
      const b = curvePts[Math.min(curvePts.length - 1, ptIdx + 1)];
      const dt = Math.max(1, b.time - a.time);
      const frac = Math.max(0, Math.min(1, (t - a.time) / dt));
      const expected = a.price + (b.price - a.price) * frac;
      const midPrice = (candles[k].close + (candles[k].high + candles[k].low) * 0.5) * 0.5;
      const err = (midPrice - expected) / height;
      sqErr += err * err;
      count++;
    }
    return count > 0 ? Math.sqrt(sqErr / count) : 1;
  };

  // 0. Compact High-Similarity Curved Structures (Cup & Handle / Rounding Top & Bottom <= 56 bars)
  for (const mLen of [54, 40, 28]) {
    if (lastClosedIdx < mLen + 4) continue;
    const mStart = lastClosedIdx - mLen + 1;
    const q1Len = Math.floor(mLen * 0.28);
    const midEnd = Math.floor(mLen * 0.74);
    const q1 = candles.slice(mStart, mStart + q1Len);
    const mid = candles.slice(mStart + q1Len, mStart + midEnd);
    const right = candles.slice(mStart + midEnd, lastClosedIdx + 1);
    if (q1.length < 6 || mid.length < 9 || right.length < 6) continue;

    let leftHighRel = 0;
    let leftLowRel = 0;
    for (let i = 1; i < q1.length; i++) {
      if (q1[i].high > q1[leftHighRel].high) leftHighRel = i;
      if (q1[i].low < q1[leftLowRel].low) leftLowRel = i;
    }
    const leftRimHigh = q1[leftHighRel].high;
    const leftRimHighIdx = mStart + leftHighRel;
    const leftRimLow = q1[leftLowRel].low;
    const leftRimLowIdx = mStart + leftLowRel;

    let midDipRel = 0;
    let midPeakRel = 0;
    for (let i = 1; i < mid.length; i++) {
      if (mid[i].low < mid[midDipRel].low) midDipRel = i;
      if (mid[i].high > mid[midPeakRel].high) midPeakRel = i;
    }
    const midDip = mid[midDipRel].low;
    const midDipIdx = mStart + q1Len + midDipRel;
    const midPeak = mid[midPeakRel].high;
    const midPeakIdx = mStart + q1Len + midPeakRel;

    let rightHighRel = 0;
    let rightLowRel = 0;
    for (let i = 1; i < right.length; i++) {
      if (right[i].high > right[rightHighRel].high) rightHighRel = i;
      if (right[i].low < right[rightLowRel].low) rightLowRel = i;
    }
    const rightLow = right[rightLowRel].low;
    const rightHigh = right[rightHighRel].high;
    const rightHighIdx = mStart + midEnd + rightHighRel;
    const rightLowIdx = mStart + midEnd + rightLowRel;

    const q1AvgClose = q1.reduce((s, c) => s + c.close, 0) / q1.length;
    const midAvgClose = mid.reduce((s, c) => s + c.close, 0) / mid.length;
    const rightAvgClose = right.reduce((s, c) => s + c.close, 0) / right.length;
    const cupDepth = leftRimHigh - midDip;

    // 0a. Compact Cup & Handle / Rounding Bottom (RMSE-verified)
    if (
      cupDepth >= atrLast * 3.0 &&
      midDip < leftRimHigh - cupDepth * 0.62 &&
      midAvgClose < q1AvgClose &&
      midAvgClose < rightAvgClose &&
      rightLow > midDip + cupDepth * 0.34 &&
      lastClose >= midDip + cupDepth * 0.6 &&
      lastClose <= leftRimHigh + atrLast * 0.9 &&
      Math.abs(leftRimHigh - rightHigh) <= Math.max(atrLast * 2.1, cupDepth * 0.34) &&
      leftRimHighIdx < midDipIdx - 3 &&
      midDipIdx < rightHighIdx - 3 &&
      !formations.some((f) => f.id === 'MACRO_CUP_HANDLE')
    ) {
      const handleSlice = right.slice(-Math.max(4, Math.floor(right.length * 0.42)));
      let handleLowRel = 0;
      for (let i = 1; i < handleSlice.length; i++) {
        if (handleSlice[i].low < handleSlice[handleLowRel].low) handleLowRel = i;
      }
      const handleLow = handleSlice[handleLowRel].low;
      const handleLowIdx = lastClosedIdx - handleSlice.length + 1 + handleLowRel;
      const handleHigh = Math.max(...handleSlice.map((c) => c.high));
      const hasHandle =
        handleHigh <= leftRimHigh + atrLast * 0.45 &&
        handleLow > midDip + cupDepth * 0.48 &&
        handleLowIdx > rightHighIdx;
      const broken = lastClose > leftRimHigh;
      const bowlRightIdx = hasHandle ? rightHighIdx : lastClosedIdx;
      const bowlRightPrice = hasHandle ? Math.min(leftRimHigh, rightHigh) : Math.min(leftRimHigh, lastClose);
      const curvePoints = buildSmoothCupCurve(
        leftRimHighIdx,
        leftRimHigh,
        midDipIdx,
        midDip,
        bowlRightIdx,
        bowlRightPrice,
        14
      );
      const fitRmse = calcCurveFitRmse(leftRimHighIdx, bowlRightIdx, curvePoints, cupDepth);
      if (fitRmse <= 0.23) {
        if (hasHandle && handleLowIdx < lastClosedIdx) {
          curvePoints.push(
            { time: candles[handleLowIdx].time, price: handleLow },
            { time: last.time, price: lastClose }
          );
        }
        const fitPct = Math.round(Math.max(76, Math.min(93, (1 - fitRmse * 1.45) * 100 + (broken ? 4 : 0))));
        formations.push({
          id: 'MACRO_CUP_HANDLE',
          name: hasHandle
            ? `Fincan & Kulp (${mLen} Mum)`
            : `Çanak Toparlanma (${mLen} Mum)`,
          category: 'BİRİKİM / KAVİS',
          stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'YUKARI',
          confidence: fitPct,
          startIdx: leftRimHighIdx,
          endIdx: lastClosedIdx,
          startTime: candles[leftRimHighIdx].time,
          endTime: last.time,
          triggerPrice: leftRimHigh,
          targetPrice: leftRimHigh + cupDepth * 0.85,
          invalidationPrice: handleLow - atrLast * 0.45,
          commentary: `${mLen} mumluk simetrik çanak kavisi (${formatPrice(midDip)} taban → ${formatPrice(
            leftRimHigh
          )} boyun). ${
            broken
              ? `Boyun hattı kırıldı; ölçülü hedef ${formatPrice(leftRimHigh + cupDepth * 0.85)}.`
              : `${formatPrice(handleLow)} tabanı korundukça boyun kırılımında YUKARI hareket beklenir.`
          }`,
          visualShape: {
            kind: 'CURVE',
            points: curvePoints,
            points2: [
              { time: candles[leftRimHighIdx].time, price: leftRimHigh },
              { time: last.time, price: leftRimHigh },
            ],
            label: `ÇANAK (${mLen}m) ↑`,
            color: '#10b981',
          },
        });
      }
    }

    // 0b. Compact Rounding Top / Inverse Cup (RMSE-verified)
    const domeBase = Math.max(leftRimLow, Math.min(leftRimLow, rightLow));
    const domeHeight = midPeak - leftRimLow;
    if (
      domeHeight >= atrLast * 3.0 &&
      midPeak > leftRimLow + domeHeight * 0.62 &&
      midAvgClose > q1AvgClose &&
      midAvgClose > rightAvgClose &&
      rightHigh < midPeak - domeHeight * 0.34 &&
      lastClose <= midPeak - domeHeight * 0.6 &&
      lastClose >= leftRimLow - atrLast * 0.9 &&
      Math.abs(leftRimLow - rightLow) <= Math.max(atrLast * 2.1, domeHeight * 0.34) &&
      leftRimLowIdx < midPeakIdx - 3 &&
      midPeakIdx < rightLowIdx - 3 &&
      !formations.some((f) => f.id === 'MACRO_ROUNDING_TOP')
    ) {
      const broken = lastClose < leftRimLow;
      const rightRimAnchorIdx = rightLowIdx > midPeakIdx + 3 ? rightLowIdx : lastClosedIdx;
      const rightRimAnchorPrice = rightLowIdx > midPeakIdx + 3 ? Math.max(domeBase, rightLow) : Math.max(domeBase, lastClose);
      const domePoints = buildSmoothCupCurve(
        leftRimLowIdx,
        leftRimLow,
        midPeakIdx,
        midPeak,
        rightRimAnchorIdx,
        rightRimAnchorPrice,
        14
      );
      const fitRmse = calcCurveFitRmse(leftRimLowIdx, rightRimAnchorIdx, domePoints, domeHeight);
      if (fitRmse <= 0.23) {
        if (rightRimAnchorIdx < lastClosedIdx) {
          domePoints.push({ time: last.time, price: lastClose });
        }
        const fitPct = Math.round(Math.max(76, Math.min(93, (1 - fitRmse * 1.45) * 100 + (broken ? 4 : 0))));
        formations.push({
          id: 'MACRO_ROUNDING_TOP',
          name: `Ters Çanak / Dağıtım Kubbesi (${mLen} Mum)`,
          category: 'BİRİKİM / KAVİS',
          stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'AŞAĞI',
          confidence: fitPct,
          startIdx: leftRimLowIdx,
          endIdx: lastClosedIdx,
          startTime: candles[leftRimLowIdx].time,
          endTime: last.time,
          triggerPrice: leftRimLow,
          targetPrice: Math.max(atrLast, leftRimLow - domeHeight * 0.85),
          invalidationPrice: rightHigh + atrLast * 0.45,
          commentary: `${mLen} mumluk simetrik dağıtım kubbesi (${formatPrice(midPeak)} zirve → ${formatPrice(
            leftRimLow
          )} boyun). ${
            broken
              ? `Boyun desteği kırıldı; ölçülü AŞAĞI hedef ${formatPrice(Math.max(atrLast, leftRimLow - domeHeight * 0.85))}.`
              : `${formatPrice(leftRimLow)} altı kapanışta AŞAĞI kırılım hızlanabilir.`
          }`,
          visualShape: {
            kind: 'CURVE',
            points: domePoints,
            points2: [
              { time: candles[leftRimLowIdx].time, price: leftRimLow },
              { time: last.time, price: leftRimLow },
            ],
            label: `TERS ÇANAK (${mLen}m) ↓`,
            color: '#f43f5e',
          },
        });
      }
    }
  }

  // 0c. Compact Wyckoff Accumulation / Distribution Phase (40-56 closed bars, >=72% box containment)
  for (const wLen of [56, 40]) {
    if (lastClosedIdx < wLen + 10) continue;
    const wStart = lastClosedIdx - wLen + 1;
    const prior = candles.slice(Math.max(0, wStart - 16), wStart);
    const boxSlice = candles.slice(wStart, lastClosedIdx - 6);
    const tail = candles.slice(lastClosedIdx - 6, lastClosedIdx + 1);
    if (prior.length < 8 || boxSlice.length < 24 || tail.length < 5) continue;

    const boxHigh = Math.max(...boxSlice.map((c) => c.high));
    const boxLow = Math.min(...boxSlice.map((c) => c.low));
    const boxSpan = boxHigh - boxLow;
    if (boxSpan < atrLast * 2.2 || boxSpan > atrLast * 8.5) continue;

    const insideCount = boxSlice.filter(
      (c) => c.close >= boxLow + boxSpan * 0.08 && c.close <= boxHigh - boxSpan * 0.08
    ).length;
    if (insideCount / boxSlice.length < 0.72) continue;

    const tailMin = Math.min(...tail.map((c) => c.low));
    const tailMax = Math.max(...tail.map((c) => c.high));
    const priorHigh = Math.max(...prior.map((c) => c.high));
    const priorLow = Math.min(...prior.map((c) => c.low));
    const boxVol = boxSlice.reduce((s, c) => s + c.volume, 0) / boxSlice.length;
    const tailVol = tail.reduce((s, c) => s + c.volume, 0) / tail.length;
    const volExpand = tailVol >= boxVol * 1.1;

    const springDetected =
      priorHigh > boxHigh + atrLast * 1.1 &&
      tailMin < boxLow &&
      lastClose > boxLow + boxSpan * 0.3 &&
      !formations.some((f) => f.id === 'WYCKOFF_ACCUMULATION');

    const upthrustDetected =
      priorLow < boxLow - atrLast * 1.1 &&
      tailMax > boxHigh &&
      lastClose < boxHigh - boxSpan * 0.3 &&
      !formations.some((f) => f.id === 'WYCKOFF_DISTRIBUTION');

    if (springDetected) {
      formations.push({
        id: 'WYCKOFF_ACCUMULATION',
        name: `Wyckoff Birikim & Spring (${wLen} Mum)`,
        category: 'BİRİKİM / KAVİS',
        stage: lastClose > boxLow + boxSpan * 0.55 ? 'TAMAMLANDI' : 'OLUŞUYOR',
        predictedDirection: 'YUKARI',
        confidence: volExpand ? 86 : 80,
        startIdx: wStart,
        endIdx: lastClosedIdx,
        startTime: candles[wStart].time,
        endTime: last.time,
        triggerPrice: boxHigh,
        targetPrice: boxHigh + boxSpan * 1.1,
        invalidationPrice: tailMin - atrLast * 0.3,
        commentary: `${wLen} mumluk sıkı birikim bandı (${formatPrice(boxLow)}–${formatPrice(
          boxHigh
        )}) altında Spring likidite süpürmesi sonrası bant içi geri alım gerçekleşti; ${formatPrice(
          boxHigh
        )} üstü ana yükselişi başlatır.`,
        visualShape: {
          kind: 'BOX',
          points: [
            { time: candles[wStart].time, price: boxLow },
            { time: last.time, price: boxHigh },
          ],
          boxLow,
          boxHigh,
          label: `WYCKOFF BİRİKİM (${wLen}m)`,
          color: '#10b981',
        },
      });
    } else if (upthrustDetected) {
      formations.push({
        id: 'WYCKOFF_DISTRIBUTION',
        name: `Wyckoff Dağıtım & UTAD (${wLen} Mum)`,
        category: 'BİRİKİM / KAVİS',
        stage: lastClose < boxHigh - boxSpan * 0.55 ? 'TAMAMLANDI' : 'OLUŞUYOR',
        predictedDirection: 'AŞAĞI',
        confidence: volExpand ? 86 : 80,
        startIdx: wStart,
        endIdx: lastClosedIdx,
        startTime: candles[wStart].time,
        endTime: last.time,
        triggerPrice: boxLow,
        targetPrice: Math.max(atrLast, boxLow - boxSpan * 1.1),
        invalidationPrice: tailMax + atrLast * 0.3,
        commentary: `${wLen} mumluk sıkı dağıtım koridoru (${formatPrice(boxLow)}–${formatPrice(
          boxHigh
        )}) üstünde Upthrust sonrası bant içine geri dönüş oldu; ${formatPrice(
          boxLow
        )} altı Markdown düşüş fazını tetikler.`,
        visualShape: {
          kind: 'BOX',
          points: [
            { time: candles[wStart].time, price: boxLow },
            { time: last.time, price: boxHigh },
          ],
          boxLow,
          boxHigh,
          label: `WYCKOFF DAĞITIM (${wLen}m)`,
          color: '#f43f5e',
        },
      });
    }
  }

  // 0d. Structural Multi-Swing Formations (TOBO/OBO & Double Bottom/Top capped to <= 62 bars)
  if (macroLows.length >= 3) {
    const ls = macroLows[macroLows.length - 3];
    const hd = macroLows[macroLows.length - 2];
    const rs = macroLows[macroLows.length - 1];
    const span = rs.index - ls.index;
    if (
      span >= 24 &&
      span <= 62 &&
      rs.index <= lastClosedIdx &&
      hd.price < ls.price - atrLast * 0.7 &&
      hd.price < rs.price - atrLast * 0.7 &&
      Math.abs(ls.price - rs.price) <= atrLast * 1.15
    ) {
      const p1 = Math.max(...candles.slice(ls.index, hd.index + 1).map((c) => c.high));
      const p2 = Math.max(...candles.slice(hd.index, rs.index + 1).map((c) => c.high));
      const neck = (p1 + p2) / 2;
      const p1Idx = ls.index + candles.slice(ls.index, hd.index + 1).reduce((best, c, idx, arr) => (c.high > arr[best].high ? idx : best), 0);
      const p2Idx = hd.index + candles.slice(hd.index, rs.index + 1).reduce((best, c, idx, arr) => (c.high > arr[best].high ? idx : best), 0);
      const broken = lastClose > neck;
      formations.push({
        id: 'MACRO_TOBO',
        name: `Yapısal TOBO (${span} Mum)`,
        category: 'YAPI FORMASYONU',
        stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
        predictedDirection: 'YUKARI',
        confidence: broken ? 90 : 81,
        startIdx: ls.index,
        endIdx: lastClosedIdx,
        startTime: ls.time,
        endTime: last.time,
        triggerPrice: neck,
        targetPrice: neck + (neck - hd.price),
        invalidationPrice: rs.price - atrLast * 0.45,
        commentary: `${span} mumluk Ters Omuz Baş Omuz yapısı. ${
          broken
            ? `Boyun hattı (${formatPrice(neck)}) kırıldı; hedef ${formatPrice(neck + (neck - hd.price))}.`
            : `Sağ omuz (${formatPrice(rs.price)}) korunuyor; ${formatPrice(neck)} üstü kapanışta YUKARI dönüş teyit olur.`
        }`,
        visualShape: {
          kind: 'NECKLINE',
          points: [
            { time: ls.time, price: ls.price },
            { time: candles[p1Idx]?.time ?? ls.time, price: p1 },
            { time: hd.time, price: hd.price },
            { time: candles[p2Idx]?.time ?? rs.time, price: p2 },
            { time: rs.time, price: rs.price },
          ],
          points2: [
            { time: ls.time, price: p1 },
            { time: last.time, price: p2 },
          ],
          label: `TOBO (${span}m)`,
          color: '#10b981',
        },
      });
    }
  }
  if (macroHighs.length >= 3) {
    const ls = macroHighs[macroHighs.length - 3];
    const hd = macroHighs[macroHighs.length - 2];
    const rs = macroHighs[macroHighs.length - 1];
    const span = rs.index - ls.index;
    if (
      span >= 24 &&
      span <= 62 &&
      rs.index <= lastClosedIdx &&
      hd.price > ls.price + atrLast * 0.7 &&
      hd.price > rs.price + atrLast * 0.7 &&
      Math.abs(ls.price - rs.price) <= atrLast * 1.15
    ) {
      const t1 = Math.min(...candles.slice(ls.index, hd.index + 1).map((c) => c.low));
      const t2 = Math.min(...candles.slice(hd.index, rs.index + 1).map((c) => c.low));
      const t1Idx = ls.index + candles.slice(ls.index, hd.index + 1).reduce((best, c, idx, arr) => (c.low < arr[best].low ? idx : best), 0);
      const t2Idx = hd.index + candles.slice(hd.index, rs.index + 1).reduce((best, c, idx, arr) => (c.low < arr[best].low ? idx : best), 0);
      const neck = (t1 + t2) / 2;
      const broken = lastClose < neck;
      formations.push({
        id: 'MACRO_OBO',
        name: `Yapısal OBO (${span} Mum)`,
        category: 'YAPI FORMASYONU',
        stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
        predictedDirection: 'AŞAĞI',
        confidence: broken ? 90 : 81,
        startIdx: ls.index,
        endIdx: lastClosedIdx,
        startTime: ls.time,
        endTime: last.time,
        triggerPrice: neck,
        targetPrice: Math.max(atrLast, neck - (hd.price - neck)),
        invalidationPrice: rs.price + atrLast * 0.45,
        commentary: `${span} mumluk Omuz Baş Omuz dağıtımı. ${
          broken
            ? `Boyun desteği (${formatPrice(neck)}) kırıldı; hedef ${formatPrice(Math.max(atrLast, neck - (hd.price - neck)))}.`
            : `Sağ omuz (${formatPrice(rs.price)}) direnç altında; ${formatPrice(neck)} altı kapanış AŞAĞI trendi tetikler.`
        }`,
        visualShape: {
          kind: 'NECKLINE',
          points: [
            { time: ls.time, price: ls.price },
            { time: candles[t1Idx]?.time ?? ls.time, price: t1 },
            { time: hd.time, price: hd.price },
            { time: candles[t2Idx]?.time ?? rs.time, price: t2 },
            { time: rs.time, price: rs.price },
          ],
          points2: [
            { time: ls.time, price: t1 },
            { time: last.time, price: t2 },
          ],
          label: `OBO (${span}m)`,
          color: '#f43f5e',
        },
      });
    }
  }
  if (macroLows.length >= 2) {
    const lA = macroLows[macroLows.length - 2];
    const lB = macroLows[macroLows.length - 1];
    const span = lB.index - lA.index;
    if (span >= 22 && span <= 60 && lB.index <= lastClosedIdx && Math.abs(lA.price - lB.price) <= atrLast * 0.9) {
      const neck = Math.max(...candles.slice(lA.index, lB.index + 1).map((c) => c.high));
      const neckIdx = lA.index + candles.slice(lA.index, lB.index + 1).reduce((best, c, idx, arr) => (c.high > arr[best].high ? idx : best), 0);
      const height = neck - Math.min(lA.price, lB.price);
      if (height >= atrLast * 2.8 && lastClose >= lB.price) {
        const broken = lastClose > neck;
        formations.push({
          id: 'MACRO_DOUBLE_BOTTOM',
          name: `Yapısal Çift Dip W (${span} Mum)`,
          category: 'YAPI FORMASYONU',
          stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'YUKARI',
          confidence: broken ? 88 : 79,
          startIdx: lA.index,
          endIdx: lastClosedIdx,
          startTime: lA.time,
          endTime: last.time,
          triggerPrice: neck,
          targetPrice: neck + height,
          invalidationPrice: Math.min(lA.price, lB.price) - atrLast * 0.35,
          commentary: `${span} mumluk Çift Dip (W) tabanı. ${
            broken
              ? `Boyun (${formatPrice(neck)}) kırıldı; hedef ${formatPrice(neck + height)}.`
              : `${formatPrice(Math.min(lA.price, lB.price))} ikili tabanı tutuyor; ${formatPrice(neck)} üstü YUKARI kırılımı onaylar.`
          }`,
          visualShape: {
            kind: 'NECKLINE',
            points: [
              { time: lA.time, price: lA.price },
              { time: candles[neckIdx]?.time ?? lA.time, price: neck },
              { time: lB.time, price: lB.price },
              { time: last.time, price: lastClose },
            ],
            points2: [
              { time: lA.time, price: neck },
              { time: last.time, price: neck },
            ],
            label: `W DİP (${span}m)`,
            color: '#10b981',
          },
        });
      }
    }
  }
  if (macroHighs.length >= 2) {
    const hA = macroHighs[macroHighs.length - 2];
    const hB = macroHighs[macroHighs.length - 1];
    const span = hB.index - hA.index;
    if (span >= 22 && span <= 60 && hB.index <= lastClosedIdx && Math.abs(hA.price - hB.price) <= atrLast * 0.9) {
      const neck = Math.min(...candles.slice(hA.index, hB.index + 1).map((c) => c.low));
      const neckIdx = hA.index + candles.slice(hA.index, hB.index + 1).reduce((best, c, idx, arr) => (c.low < arr[best].low ? idx : best), 0);
      const height = Math.max(hA.price, hB.price) - neck;
      if (height >= atrLast * 2.8 && lastClose <= hB.price) {
        const broken = lastClose < neck;
        formations.push({
          id: 'MACRO_DOUBLE_TOP',
          name: `Yapısal Çift Tepe M (${span} Mum)`,
          category: 'YAPI FORMASYONU',
          stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'AŞAĞI',
          confidence: broken ? 88 : 79,
          startIdx: hA.index,
          endIdx: lastClosedIdx,
          startTime: hA.time,
          endTime: last.time,
          triggerPrice: neck,
          targetPrice: Math.max(atrLast, neck - height),
          invalidationPrice: Math.max(hA.price, hB.price) + atrLast * 0.35,
          commentary: `${span} mumluk Çift Tepe (M) direnci. ${
            broken
              ? `Boyun desteği (${formatPrice(neck)}) kırıldı; hedef ${formatPrice(Math.max(atrLast, neck - height))}.`
              : `${formatPrice(Math.max(hA.price, hB.price))} ikili tepesi korunuyor; ${formatPrice(neck)} altı AŞAĞI kırılımı onaylar.`
          }`,
          visualShape: {
            kind: 'NECKLINE',
            points: [
              { time: hA.time, price: hA.price },
              { time: candles[neckIdx]?.time ?? hA.time, price: neck },
              { time: hB.time, price: hB.price },
              { time: last.time, price: lastClose },
            ],
            points2: [
              { time: hA.time, price: neck },
              { time: last.time, price: neck },
            ],
            label: `M TEPE (${span}m)`,
            color: '#f43f5e',
          },
        });
      }
    }
  }

  // 1. Dip Birikim Kutusu (Accumulation Base)
  if (lastClosedIdx >= 24) {
    const baseLen = 7;
    const baseStart = lastClosedIdx - baseLen + 1;
    const priorStart = Math.max(0, baseStart - 10);
    const priorHigh = Math.max(...candles.slice(priorStart, baseStart).map((c) => c.high));
    const baseSlice = candles.slice(baseStart, lastClosedIdx + 1);
    const baseHigh = Math.max(...baseSlice.map((c) => c.high));
    const baseLow = Math.min(...baseSlice.map((c) => c.low));
    const baseSpan = baseHigh - baseLow;
    const priorDrop = priorHigh - baseLow;
    const baseVolAvg = baseSlice.reduce((s, c) => s + c.volume, 0) / baseSlice.length;

    // Check tight consolidation after meaningful drop, calmer volume, and closing stability
    if (
      priorDrop >= atrLast * 2.35 &&
      baseSpan >= atrLast * 0.45 &&
      baseSpan <= atrLast * 1.95 &&
      baseVolAvg <= avgVol20 * 1.2 &&
      lastClose <= baseLow + baseSpan * 0.95 &&
      candles[lastClosedIdx].close >= baseSlice[0].close * 0.995
    ) {
      const emergingBreak = last.close > last.open && last.close >= baseLow + baseSpan * 0.65;
      formations.push({
        id: 'ACCUMULATION_BASE',
        name: 'Dip Birikim / Toparlanma Kutusu',
        category: 'BİRİKİM / KAVİS',
        stage: emergingBreak ? 'TAMAMLANDI' : 'OLUŞUYOR',
        predictedDirection: 'YUKARI',
        confidence: emergingBreak ? 82 : 76,
        startIdx: baseStart,
        endIdx: lastClosedIdx,
        startTime: candles[baseStart].time,
        endTime: last.time,
        triggerPrice: baseHigh,
        targetPrice: baseHigh + Math.max(baseSpan * 1.6, priorDrop * 0.5),
        invalidationPrice: baseLow - atrLast * 0.35,
        commentary: `Sert düşüş ardından son ${baseLen} mum ${formatPrice(baseLow)}–${formatPrice(
          baseHigh
        )} aralığında sakinleşti. Satıcı baskısı zayıflıyor; ${formatPrice(
          baseHigh
        )} üstüne çıkışta yukarı toparlanma hızlanabilir.`,
        visualShape: {
          kind: 'BOX',
          points: [
            { time: candles[baseStart].time, price: baseLow },
            { time: last.time, price: baseHigh },
          ],
          boxLow: baseLow,
          boxHigh: baseHigh,
          label: 'DİP BİRİKİM KUTUSU',
          color: '#10b981',
        },
      });
    }
  }

  // 2. Çanak / Yuvarlak Dip & Ters Fincan (Rounding Bottom / Inverse Cup — smooth parabolic curve + neckline)
  if (lastClosedIdx >= 22) {
    const winLen = Math.min(30, lastClosedIdx + 1);
    const winStart = lastClosedIdx - winLen + 1;
    const qLen = Math.floor(winLen * 0.32);
    const midEnd = Math.floor(winLen * 0.72);
    const leftSlice = candles.slice(winStart, winStart + qLen);
    const midSlice = candles.slice(winStart + qLen, winStart + midEnd);
    const rightSlice = candles.slice(winStart + midEnd, lastClosedIdx + 1);

    if (leftSlice.length >= 4 && midSlice.length >= 5 && rightSlice.length >= 4) {
      let lHighRel = 0;
      let lLowRel = 0;
      for (let i = 1; i < leftSlice.length; i++) {
        if (leftSlice[i].high > leftSlice[lHighRel].high) lHighRel = i;
        if (leftSlice[i].low < leftSlice[lLowRel].low) lLowRel = i;
      }
      let mLowRel = 0;
      let mHighRel = 0;
      for (let i = 1; i < midSlice.length; i++) {
        if (midSlice[i].low < midSlice[mLowRel].low) mLowRel = i;
        if (midSlice[i].high > midSlice[mHighRel].high) mHighRel = i;
      }
      let rHighRel = 0;
      let rLowRel = 0;
      for (let i = 1; i < rightSlice.length; i++) {
        if (rightSlice[i].high > rightSlice[rHighRel].high) rHighRel = i;
        if (rightSlice[i].low < rightSlice[rLowRel].low) rLowRel = i;
      }

      const leftStartHigh = leftSlice[lHighRel].high;
      const leftHighIdx = winStart + lHighRel;
      const leftStartLow = leftSlice[lLowRel].low;
      const leftLowIdx = winStart + lLowRel;

      const midMinLow = midSlice[mLowRel].low;
      const midLowIdx = winStart + qLen + mLowRel;
      const midMaxHigh = midSlice[mHighRel].high;
      const midHighIdx = winStart + qLen + mHighRel;

      const rightMinLow = rightSlice[rLowRel].low;
      const rightMaxHigh = rightSlice[rHighRel].high;
      const rightHighIdx = winStart + midEnd + rHighRel;
      const rightLowIdx = winStart + midEnd + rLowRel;
      const rightEndClose = rightSlice[rightSlice.length - 1].close;
      const depth = leftStartHigh - midMinLow;

      if (
        depth >= atrLast * 2.4 &&
        rightMinLow > midMinLow + atrLast * 0.25 &&
        rightEndClose > midMinLow + depth * 0.42 &&
        rightEndClose <= leftStartHigh + atrLast * 0.45 &&
        leftHighIdx < midLowIdx - 2
      ) {
        const arcPoints = buildSmoothCupCurve(
          leftHighIdx,
          leftStartHigh,
          midLowIdx,
          midMinLow,
          lastClosedIdx,
          Math.min(leftStartHigh, rightEndClose),
          14
        );
        const nearNeck = rightEndClose >= leftStartHigh - atrLast * 0.5;
        formations.push({
          id: 'ROUNDING_BOTTOM',
          name: 'Çanak / Yuvarlak Dip (Toparlanma)',
          category: 'BİRİKİM / KAVİS',
          stage: nearNeck ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'YUKARI',
          confidence: nearNeck ? 84 : 77,
          startIdx: leftHighIdx,
          endIdx: lastClosedIdx,
          startTime: candles[leftHighIdx].time,
          endTime: last.time,
          triggerPrice: leftStartHigh,
          targetPrice: leftStartHigh + depth * 0.85,
          invalidationPrice: midMinLow - atrLast * 0.3,
          commentary: nearNeck
            ? `Yuvarlak dip boyun direncine (${formatPrice(leftStartHigh)}) dayandı — üst bölgede KOVALAMA YOK, kırılım + retest izlenmeli.`
            : `${winLen} mumluk yuvarlak dip kavisi dipten toparlanıyor; geçersizlik (${formatPrice(
                midMinLow
              )}) korundukça sağ duvarda YUKARI devam beklenir.`,
          visualShape: {
            kind: 'CURVE',
            points: arcPoints,
            points2: [
              { time: candles[leftHighIdx].time, price: leftStartHigh },
              { time: last.time, price: leftStartHigh },
            ],
            label: 'ÇANAK / YUVARLAK DİP',
            color: '#10b981',
          },
        });
      }

      // Inverse Cup & Handle (Ters Fincan Kulpu — smooth dome + neckline)
      const invHeight = midMaxHigh - leftStartLow;
      if (
        invHeight >= atrLast * 2.4 &&
        rightMaxHigh < midMaxHigh - atrLast * 0.25 &&
        rightEndClose < midMaxHigh - invHeight * 0.42 &&
        rightEndClose >= leftStartLow - atrLast * 0.45 &&
        leftLowIdx < midHighIdx - 2
      ) {
        const invRightIdx = rightLowIdx > midHighIdx + 2 ? rightLowIdx : lastClosedIdx;
        const invRightPrice = rightLowIdx > midHighIdx + 2 ? Math.max(leftStartLow, rightMinLow) : Math.max(leftStartLow, rightEndClose);
        const invArc = buildSmoothCupCurve(
          leftLowIdx,
          leftStartLow,
          midHighIdx,
          midMaxHigh,
          invRightIdx,
          invRightPrice,
          14
        );
        if (invRightIdx < lastClosedIdx) {
          invArc.push({ time: last.time, price: rightEndClose });
        }
        const nearInvNeck = rightEndClose <= leftStartLow + atrLast * 0.5;
        formations.push({
          id: 'INVERSE_CUP_HANDLE',
          name: 'Ters Fincan Kulpu (Dağıtım Kubbesi)',
          category: 'BİRİKİM / KAVİS',
          stage: nearInvNeck ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'AŞAĞI',
          confidence: nearInvNeck ? 83 : 76,
          startIdx: leftLowIdx,
          endIdx: lastClosedIdx,
          startTime: candles[leftLowIdx].time,
          endTime: last.time,
          triggerPrice: leftStartLow,
          targetPrice: Math.max(atrLast, leftStartLow - invHeight * 0.85),
          invalidationPrice: midMaxHigh + atrLast * 0.3,
          commentary: nearInvNeck
            ? `${winLen} mumluk kubbe dağıtımı taban boyun hattına (${formatPrice(leftStartLow)}) oturdu; sağ kulp sekmesi zayıf kalırsa AŞAĞI kırılım riski yüksek.`
            : `${winLen} mumluk ters çanak kavisinde alıcı iştahı sönümleniyor; ${formatPrice(midMaxHigh)} aşılmadıkça AŞAĞI baskı korunur.`,
          visualShape: {
            kind: 'CURVE',
            points: invArc,
            points2: [
              { time: candles[leftLowIdx].time, price: leftStartLow },
              { time: last.time, price: leftStartLow },
            ],
            label: 'TERS FİNCAN KULPU ↓',
            color: '#f43f5e',
          },
        });
      }

      // Cup & Handle refinement when rounding bottom forms a tight right-side handle pullback
      const handleBars = rightSlice.slice(-4);
      let handleLowRel = 0;
      for (let i = 1; i < handleBars.length; i++) {
        if (handleBars[i].low < handleBars[handleLowRel].low) handleLowRel = i;
      }
      const handleHigh = Math.max(...handleBars.map((c) => c.high));
      const handleLow = handleBars[handleLowRel].low;
      const handleLowIdx = lastClosedIdx - handleBars.length + 1 + handleLowRel;
      const depthCheck = leftStartHigh - midMinLow;
      if (
        depthCheck >= atrLast * 2.4 &&
        rightMinLow > midMinLow + depthCheck * 0.45 &&
        handleHigh <= leftStartHigh + atrLast * 0.25 &&
        handleHigh - handleLow <= atrLast * 1.6 &&
        lastClose >= handleLow &&
        leftHighIdx < midLowIdx - 2 &&
        midLowIdx < rightHighIdx
      ) {
        const cupRightIdx = rightHighIdx < handleLowIdx ? rightHighIdx : Math.max(midLowIdx + 2, handleLowIdx - 1);
        const cupPoints = buildSmoothCupCurve(
          leftHighIdx,
          leftStartHigh,
          midLowIdx,
          midMinLow,
          cupRightIdx,
          Math.min(leftStartHigh, rightMaxHigh),
          14
        );
        if (handleLowIdx < lastClosedIdx) {
          cupPoints.push(
            { time: candles[handleLowIdx].time, price: handleLow },
            { time: last.time, price: lastClose }
          );
        }
        formations.push({
          id: 'CUP_AND_HANDLE',
          name: 'Fincan & Kulp Formasyonu',
          category: 'BİRİKİM / KAVİS',
          stage: lastClose >= leftStartHigh ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'YUKARI',
          confidence: lastClose >= leftStartHigh ? 86 : 79,
          startIdx: leftHighIdx,
          endIdx: lastClosedIdx,
          startTime: candles[leftHighIdx].time,
          endTime: last.time,
          triggerPrice: leftStartHigh,
          targetPrice: leftStartHigh + depthCheck * 0.9,
          invalidationPrice: handleLow - atrLast * 0.25,
          commentary: `Yuvarlak dip sonrası sağ kenarda dar kulp konsolidasyonu (${formatPrice(handleLow)}–${formatPrice(
            handleHigh
          )}) oluştu. ${formatPrice(leftStartHigh)} üstü hacimli kapanışta YUKARI kırılım beklenir.`,
          visualShape: {
            kind: 'CURVE',
            points: cupPoints,
            points2: [
              { time: candles[leftHighIdx].time, price: leftStartHigh },
              { time: last.time, price: leftStartHigh },
            ],
            label: 'FİNCAN & KULP ↑',
            color: '#10b981',
          },
        });
      }
    }
  }

  // 2b. Bull Flag / Bear Flag (Yükselen / Alçalan Bayrak) & Rectangle Range
  if (lastClosedIdx >= 22) {
    const flagLen = 8;
    const fStart = lastClosedIdx - flagLen + 1;
    const poleStart = Math.max(0, fStart - 8);
    const poleSlice = candles.slice(poleStart, fStart);
    const flagSlice = candles.slice(fStart, lastClosedIdx + 1);
    const poleGain = poleSlice[poleSlice.length - 1].close - poleSlice[0].open;
    const poleHigh = Math.max(...poleSlice.map((c) => c.high));
    const poleLow = Math.min(...poleSlice.map((c) => c.low));
    const flagHigh = Math.max(...flagSlice.map((c) => c.high));
    const flagLow = Math.min(...flagSlice.map((c) => c.low));
    const flagSpan = flagHigh - flagLow;
    const fHalf = Math.floor(flagLen / 2);
    const firstHalfAvg = flagSlice.slice(0, fHalf).reduce((s, c) => s + c.close, 0) / Math.max(1, fHalf);
    const secondHalfAvg = flagSlice.slice(fHalf).reduce((s, c) => s + c.close, 0) / Math.max(1, flagLen - fHalf);

    if (
      poleGain >= atrLast * 2.6 &&
      flagSpan <= Math.abs(poleGain) * 0.55 &&
      flagLow > poleLow + Math.abs(poleGain) * 0.42 &&
      secondHalfAvg <= firstHalfAvg + atrLast * 0.35
    ) {
      const broken = lastClose > flagHigh - atrLast * 0.12 && last.close > last.open;
      formations.push({
        id: 'BULL_FLAG',
        name: 'Yükselen Bayrak (Boğa Bayrağı)',
        category: 'YAPI FORMASYONU',
        stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
        predictedDirection: 'YUKARI',
        confidence: broken ? 85 : 78,
        startIdx: fStart,
        endIdx: lastClosedIdx,
        startTime: flagSlice[0].time,
        endTime: last.time,
        triggerPrice: flagHigh,
        targetPrice: flagHigh + Math.abs(poleGain) * 0.9,
        invalidationPrice: flagLow - atrLast * 0.25,
        commentary: `Güçlü boğa bayrak direği (+${formatPrice(Math.abs(poleGain))}) sonrası ${flagLen} mumluk dar geri çekilme kanalı izleniyor; satıcı hacmi zayıf, ${formatPrice(
          flagHigh
        )} kırılımında YUKARI devam beklenir.`,
        visualShape: {
          kind: 'CHANNEL',
          points: [
            { time: flagSlice[0].time, price: Math.max(...flagSlice.slice(0, fHalf).map((c) => c.high)) },
            { time: last.time, price: Math.max(...flagSlice.slice(fHalf).map((c) => c.high)) },
          ],
          points2: [
            { time: flagSlice[0].time, price: Math.min(...flagSlice.slice(0, fHalf).map((c) => c.low)) },
            { time: last.time, price: Math.min(...flagSlice.slice(fHalf).map((c) => c.low)) },
          ],
          label: 'BOĞA BAYRAĞI ↑',
          color: '#10b981',
        },
      });
    } else if (
      -poleGain >= atrLast * 2.6 &&
      flagSpan <= Math.abs(poleGain) * 0.55 &&
      flagHigh < poleHigh - Math.abs(poleGain) * 0.42 &&
      secondHalfAvg >= firstHalfAvg - atrLast * 0.35
    ) {
      const broken = lastClose < flagLow + atrLast * 0.12 && last.close < last.open;
      formations.push({
        id: 'BEAR_FLAG',
        name: 'Alçalan Bayrak (Ayı Bayrağı)',
        category: 'YAPI FORMASYONU',
        stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
        predictedDirection: 'AŞAĞI',
        confidence: broken ? 85 : 78,
        startIdx: fStart,
        endIdx: lastClosedIdx,
        startTime: flagSlice[0].time,
        endTime: last.time,
        triggerPrice: flagLow,
        targetPrice: Math.max(atrLast, flagLow - Math.abs(poleGain) * 0.9),
        invalidationPrice: flagHigh + atrLast * 0.25,
        commentary: `Sert düşüş direği (-${formatPrice(Math.abs(poleGain))}) ardından ${flagLen} mumluk zayıf tepki kanalı oluştu; ${formatPrice(
          flagLow
        )} aşağı kırılırsa AŞAĞI düşüş devam eder.`,
        visualShape: {
          kind: 'CHANNEL',
          points: [
            { time: flagSlice[0].time, price: Math.max(...flagSlice.slice(0, fHalf).map((c) => c.high)) },
            { time: last.time, price: Math.max(...flagSlice.slice(fHalf).map((c) => c.high)) },
          ],
          points2: [
            { time: flagSlice[0].time, price: Math.min(...flagSlice.slice(0, fHalf).map((c) => c.low)) },
            { time: last.time, price: Math.min(...flagSlice.slice(fHalf).map((c) => c.low)) },
          ],
          label: 'AYI BAYRAĞI ↓',
          color: '#f43f5e',
        },
      });
    } else if (flagSpan >= atrLast * 1.15 && flagSpan <= atrLast * 2.4) {
      let topTouchesRect = 0;
      let botTouchesRect = 0;
      let lastTopIdx = -9;
      let lastBotIdx = -9;
      for (let k = 0; k < flagSlice.length; k++) {
        if (flagSlice[k].high >= flagHigh - atrLast * 0.25 && k - lastTopIdx >= 2) {
          topTouchesRect++;
          lastTopIdx = k;
        }
        if (flagSlice[k].low <= flagLow + atrLast * 0.25 && k - lastBotIdx >= 2) {
          botTouchesRect++;
          lastBotIdx = k;
        }
      }
      if (topTouchesRect >= 2 && botTouchesRect >= 2) {
        const rectBear = lastClose < flagLow + flagSpan * 0.35;
        const rectBull = lastClose > flagHigh - flagSpan * 0.35;
        formations.push({
          id: 'RECTANGLE_RANGE',
          name: rectBear ? 'Alçalan Dikdörtgen (Kırılım Adayı)' : 'Yatay Dikdörtgen Konsolidasyon',
          category: 'YAPI FORMASYONU',
          stage: 'OLUŞUYOR',
          predictedDirection: rectBear ? 'AŞAĞI' : rectBull ? 'YUKARI' : 'NÖTR',
          confidence: 76,
          startIdx: fStart,
          endIdx: lastClosedIdx,
          startTime: flagSlice[0].time,
          endTime: last.time,
          triggerPrice: rectBear ? flagLow : flagHigh,
          targetPrice: rectBear ? Math.max(atrLast, flagLow - flagSpan * 1.4) : flagHigh + flagSpan * 1.4,
          invalidationPrice: rectBear ? flagHigh : flagLow,
          commentary: `Fiyat ${flagLen} mumdur ${formatPrice(flagLow)} ile ${formatPrice(
            flagHigh
          )} arasında yatay sıkışıyor; bu kutu dışına net kapanış yeni yönü başlatır.`,
          visualShape: {
            kind: 'BOX',
            points: [
              { time: flagSlice[0].time, price: flagLow },
              { time: last.time, price: flagHigh },
            ],
            boxLow: flagLow,
            boxHigh: flagHigh,
            label: 'DİKDÖRTGEN BANT',
            color: rectBear ? '#f43f5e' : rectBull ? '#10b981' : '#38bdf8',
          },
        });
      }
    }
  // 2b end (compact flags only; bloated 76-bar macro flag removed for clean formation hygiene)
  }

  // 3. Yükselen Parabolik Kavis (indir__2__a4e7272d.svg) vs Yatay Direnç + Düşen Taban (indir__1__d0d1f4c1.svg)
  if (lastClosedIdx >= 12) {
    const sl = candles.slice(lastClosedIdx - 9, lastClosedIdx + 1);
    const lowsSteppingUp =
      sl[2].low <= sl[5].low &&
      sl[5].low <= sl[8].low &&
      sl[9].close > sl[0].close + atrLast * 1.4 &&
      sl.slice(-4).filter((c) => c.close > c.open).length >= 3;
    const step1 = sl[5].low - sl[2].low;
    const step2 = sl[9].low - sl[5].low;
    if (lowsSteppingUp && step2 > step1 * 1.05) {
      formations.push({
        id: 'PARABOLIC_ARC_UP',
        name: 'Yükselen Parabolik Kavis',
        category: 'BİRİKİM / KAVİS',
        stage: 'OLUŞUYOR',
        predictedDirection: 'YUKARI',
        confidence: 76,
        startIdx: lastClosedIdx - 9,
        endIdx: lastClosedIdx,
        startTime: sl[0].time,
        endTime: last.time,
        triggerPrice: sl[9].high,
        targetPrice: sl[9].close + atrLast * 2.0,
        invalidationPrice: sl[6].low,
        commentary:
          'Dipler ivmelenerek yükseliyor (parabolik destek). Momentum YUKARI ancak son mumlar aşırı uzadıysa KOVALAMA YOK kuralıyla geri çekilme beklenmelidir.',
        visualShape: {
          kind: 'CURVE',
          points: [
            { time: sl[0].time, price: sl[0].low },
            { time: sl[3].time, price: sl[3].low },
            { time: sl[6].time, price: sl[6].low },
            { time: sl[9].time, price: sl[9].low },
          ],
          label: 'PARABOLİK KAVİS ↑',
          color: '#10b981',
        },
      });
    }

    // Flat Top Resistance + Accelerating Downward Base (indir__1__d0d1f4c1.svg)
    const topMax = Math.max(...sl.map((c) => c.high));
    const topTouches = sl.filter((c) => c.high >= topMax - atrLast * 0.35).length;
    const lowsDroppingFast =
      sl[9].low < sl[5].low &&
      sl[5].low <= sl[2].low + atrLast * 0.2 &&
      lastClose < sl[5].low;
    if (topTouches >= 2 && lowsDroppingFast) {
      formations.push({
        id: 'FLAT_TOP_BEAR_BREAK',
        name: 'Yatay Direnç + Düşen Taban (Satış Baskısı)',
        category: 'BİRİKİM / KAVİS',
        stage: 'TAMAMLANDI',
        predictedDirection: 'AŞAĞI',
        confidence: 79,
        startIdx: lastClosedIdx - 9,
        endIdx: lastClosedIdx,
        startTime: sl[0].time,
        endTime: last.time,
        triggerPrice: sl[5].low,
        targetPrice: sl[9].low - atrLast * 1.8,
        invalidationPrice: topMax + atrLast * 0.25,
        commentary: `Fiyat ${formatPrice(topMax)} yatay direncinden reddedilirken alt taban hızla aşağı eğildi. Satıcı baskısı baskın; yön tahmini AŞAĞI.`,
        visualShape: {
          kind: 'CURVE',
          points: [
            { time: sl[0].time, price: sl[0].low },
            { time: sl[3].time, price: sl[3].low },
            { time: sl[6].time, price: sl[6].low },
            { time: sl[9].time, price: sl[9].low },
          ],
          label: 'DÜŞEN TABAN ↓',
          color: '#f43f5e',
        },
      });
    }
  }

  // 4. Double Bottom (W) & Double Top (M) & Triple Bottom / Triple Top
  if (lows.length >= 3) {
    const l1 = lows[lows.length - 3];
    const l2 = lows[lows.length - 2];
    const l3 = lows[lows.length - 1];
    const spread = Math.max(l1.price, l2.price, l3.price) - Math.min(l1.price, l2.price, l3.price);
    if (l3.index - l1.index >= 12 && l3.index - l1.index <= 78 && spread <= atrLast * 0.95) {
      const neck = Math.max(...candles.slice(l1.index, l3.index + 1).map((c) => c.high));
      const base = Math.min(l1.price, l2.price, l3.price);
      const height = neck - base;
      if (height >= atrLast * 1.8 && lastClose >= base) {
        const broken = lastClose > neck;
        formations.push({
          id: 'TRIPLE_BOTTOM',
          name: 'Üçlü Dip Formasyonu',
          category: 'YAPI FORMASYONU',
          stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'YUKARI',
          confidence: broken ? 87 : 79,
          startIdx: l1.index,
          endIdx: lastClosedIdx,
          startTime: l1.time,
          endTime: last.time,
          triggerPrice: neck,
          targetPrice: neck + height,
          invalidationPrice: base - atrLast * 0.25,
          commentary: broken
            ? `3. dip testi sonrası boyun direnci (${formatPrice(neck)}) aşıldı; alıcı emilimi güçlü, hedef ${formatPrice(neck + height)}.`
            : `${formatPrice(base)} bölgesinde 3. dip desteği korunuyor; ${formatPrice(neck)} üstü kapanışta YUKARI dönüş tetiklenir.`,
          visualShape: {
            kind: 'NECKLINE',
            points: [
              { time: l1.time, price: neck },
              { time: last.time, price: neck },
            ],
            label: 'ÜÇLÜ DİP BOYUN',
            color: '#10b981',
          },
        });
      }
    }
  }

  if (highs.length >= 3) {
    const h1 = highs[highs.length - 3];
    const h2 = highs[highs.length - 2];
    const h3 = highs[highs.length - 1];
    const spread = Math.max(h1.price, h2.price, h3.price) - Math.min(h1.price, h2.price, h3.price);
    if (h3.index - h1.index >= 12 && h3.index - h1.index <= 78 && spread <= atrLast * 0.95) {
      const neck = Math.min(...candles.slice(h1.index, h3.index + 1).map((c) => c.low));
      const peak = Math.max(h1.price, h2.price, h3.price);
      const height = peak - neck;
      if (height >= atrLast * 1.8 && lastClose <= peak) {
        const broken = lastClose < neck;
        formations.push({
          id: 'TRIPLE_TOP',
          name: 'Üçlü Tepe Formasyonu',
          category: 'YAPI FORMASYONU',
          stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'AŞAĞI',
          confidence: broken ? 87 : 79,
          startIdx: h1.index,
          endIdx: lastClosedIdx,
          startTime: h1.time,
          endTime: last.time,
          triggerPrice: neck,
          targetPrice: Math.max(atrLast, neck - height),
          invalidationPrice: peak + atrLast * 0.25,
          commentary: broken
            ? `3. tepe reddi sonrası boyun desteği (${formatPrice(neck)}) kırıldı; düşüş hedefi ${formatPrice(Math.max(atrLast, neck - height))}.`
            : `${formatPrice(peak)} direnci 3 kez geçilemedi; ${formatPrice(neck)} altı kapanışta AŞAĞI yön teyit olur.`,
          visualShape: {
            kind: 'NECKLINE',
            points: [
              { time: h1.time, price: neck },
              { time: last.time, price: neck },
            ],
            label: 'ÜÇLÜ TEPE BOYUN',
            color: '#f43f5e',
          },
        });
      }
    }
  }

  if (lows.length >= 2) {
    const lA = lows[lows.length - 2];
    const lB = lows[lows.length - 1];
    if (lB.index - lA.index >= 6 && lB.index - lA.index <= 42 && Math.abs(lA.price - lB.price) <= atrLast * 0.85) {
      const midSlice = candles.slice(lA.index, lB.index + 1);
      const neckline = Math.max(...midSlice.map((c) => c.high));
      const height = neckline - Math.min(lA.price, lB.price);
      if (height >= atrLast * 1.8 && lastClose >= lB.price) {
        const broken = lastClose > neckline;
        formations.push({
          id: 'DOUBLE_BOTTOM_W',
          name: 'Çift Dip (W Formasyonu)',
          category: 'YAPI FORMASYONU',
          stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'YUKARI',
          confidence: broken ? 85 : 75,
          startIdx: lA.index,
          endIdx: lastClosedIdx,
          startTime: lA.time,
          endTime: last.time,
          triggerPrice: neckline,
          targetPrice: neckline + height,
          invalidationPrice: Math.min(lA.price, lB.price) - atrLast * 0.25,
          commentary: broken
            ? `Çift dip boyun çizgisi (${formatPrice(neckline)}) kırıldı; ölçülen hedef ${formatPrice(neckline + height)}.`
            : `Çift dip tabanı oluşuyor; ${formatPrice(neckline)} üstü kapanışta YUKARI kırılım tetiklenir.`,
          visualShape: {
            kind: 'NECKLINE',
            points: [
              { time: lA.time, price: neckline },
              { time: last.time, price: neckline },
            ],
            label: 'ÇİFT DİP (W) BOYUN',
            color: '#10b981',
          },
        });
      }
    }
  }

  if (highs.length >= 2) {
    const hA = highs[highs.length - 2];
    const hB = highs[highs.length - 1];
    if (hB.index - hA.index >= 6 && hB.index - hA.index <= 42 && Math.abs(hA.price - hB.price) <= atrLast * 0.85) {
      const midSlice = candles.slice(hA.index, hB.index + 1);
      const neckline = Math.min(...midSlice.map((c) => c.low));
      const height = Math.max(hA.price, hB.price) - neckline;
      if (height >= atrLast * 1.8 && lastClose <= hB.price) {
        const broken = lastClose < neckline;
        formations.push({
          id: 'DOUBLE_TOP_M',
          name: 'Çift Tepe (M Formasyonu)',
          category: 'YAPI FORMASYONU',
          stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
          predictedDirection: 'AŞAĞI',
          confidence: broken ? 85 : 75,
          startIdx: hA.index,
          endIdx: lastClosedIdx,
          startTime: hA.time,
          endTime: last.time,
          triggerPrice: neckline,
          targetPrice: Math.max(atrLast, neckline - height),
          invalidationPrice: Math.max(hA.price, hB.price) + atrLast * 0.25,
          commentary: broken
            ? `Çift tepe boyun çizgisi (${formatPrice(neckline)}) aşağı kırıldı; hedef ${formatPrice(
                Math.max(atrLast, neckline - height)
              )}.`
            : `Çift tepe direnci test ediliyor; ${formatPrice(neckline)} altı kapanışta AŞAĞI kırılım beklenir.`,
          visualShape: {
            kind: 'NECKLINE',
            points: [
              { time: hA.time, price: neckline },
              { time: last.time, price: neckline },
            ],
            label: 'ÇİFT TEPE (M) BOYUN',
            color: '#f43f5e',
          },
        });
      }
    }
  }

  // 5. TOBO (Inverse Head & Shoulders) / OBO (Head & Shoulders)
  if (lows.length >= 3) {
    const ls = lows[lows.length - 3];
    const hd = lows[lows.length - 2];
    const rs = lows[lows.length - 1];
    if (
      hd.price < ls.price - atrLast * 0.4 &&
      hd.price < rs.price - atrLast * 0.4 &&
      Math.abs(ls.price - rs.price) <= atrLast * 1.2 &&
      rs.index - ls.index <= 75
    ) {
      const p1 = Math.max(...candles.slice(ls.index, hd.index + 1).map((c) => c.high));
      const p2 = Math.max(...candles.slice(hd.index, rs.index + 1).map((c) => c.high));
      const neck = (p1 + p2) / 2;
      const p1Idx = ls.index + candles.slice(ls.index, hd.index + 1).reduce((best, c, idx, arr) => (c.high > arr[best].high ? idx : best), 0);
      const p2Idx = hd.index + candles.slice(hd.index, rs.index + 1).reduce((best, c, idx, arr) => (c.high > arr[best].high ? idx : best), 0);
      const broken = lastClose > neck;
      formations.push({
        id: 'INVERSE_HS_TOBO',
        name: 'TOBO (Ters Omuz Baş Omuz)',
        category: 'YAPI FORMASYONU',
        stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
        predictedDirection: 'YUKARI',
        confidence: broken ? 88 : 78,
        startIdx: ls.index,
        endIdx: lastClosedIdx,
        startTime: ls.time,
        endTime: last.time,
        triggerPrice: neck,
        targetPrice: neck + (neck - hd.price),
        invalidationPrice: rs.price - atrLast * 0.3,
        commentary: broken
          ? `TOBO boyun hattı (${formatPrice(neck)}) kırıldı; yükseliş hedefi ${formatPrice(neck + (neck - hd.price))}.`
          : `TOBO sağ omuz (${formatPrice(rs.price)}) tamamlanıyor; ${formatPrice(neck)} üstü kapanışta güçlü YUKARI dönüş beklenir.`,
        visualShape: {
          kind: 'NECKLINE',
          points: [
            { time: ls.time, price: ls.price },
            { time: candles[p1Idx]?.time ?? ls.time, price: p1 },
            { time: hd.time, price: hd.price },
            { time: candles[p2Idx]?.time ?? rs.time, price: p2 },
            { time: rs.time, price: rs.price },
          ],
          points2: [
            { time: ls.time, price: p1 },
            { time: last.time, price: p2 },
          ],
          label: 'TOBO BOYUN HATTI',
          color: '#10b981',
        },
      });
    }
  }

  if (highs.length >= 3) {
    const ls = highs[highs.length - 3];
    const hd = highs[highs.length - 2];
    const rs = highs[highs.length - 1];
    if (
      hd.price > ls.price + atrLast * 0.4 &&
      hd.price > rs.price + atrLast * 0.4 &&
      Math.abs(ls.price - rs.price) <= atrLast * 1.2 &&
      rs.index - ls.index <= 75
    ) {
      const t1 = Math.min(...candles.slice(ls.index, hd.index + 1).map((c) => c.low));
      const t2 = Math.min(...candles.slice(hd.index, rs.index + 1).map((c) => c.low));
      const t1Idx = ls.index + candles.slice(ls.index, hd.index + 1).reduce((best, c, idx, arr) => (c.low < arr[best].low ? idx : best), 0);
      const t2Idx = hd.index + candles.slice(hd.index, rs.index + 1).reduce((best, c, idx, arr) => (c.low < arr[best].low ? idx : best), 0);
      const neck = (t1 + t2) / 2;
      const broken = lastClose < neck;
      formations.push({
        id: 'HEAD_SHOULDERS_OBO',
        name: 'OBO (Omuz Baş Omuz)',
        category: 'YAPI FORMASYONU',
        stage: broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
        predictedDirection: 'AŞAĞI',
        confidence: broken ? 88 : 78,
        startIdx: ls.index,
        endIdx: lastClosedIdx,
        startTime: ls.time,
        endTime: last.time,
        triggerPrice: neck,
        targetPrice: Math.max(atrLast, neck - (hd.price - neck)),
        invalidationPrice: rs.price + atrLast * 0.3,
        commentary: broken
          ? `OBO boyun hattı (${formatPrice(neck)}) aşağı kırıldı; düşüş hedefi ${formatPrice(
              Math.max(atrLast, neck - (hd.price - neck))
            )}.`
          : `OBO sağ omuz (${formatPrice(rs.price)}) zayıflığı izleniyor; ${formatPrice(neck)} altı kırılımda AŞAĞI yön teyit olur.`,
        visualShape: {
          kind: 'NECKLINE',
          points: [
            { time: ls.time, price: ls.price },
            { time: candles[t1Idx]?.time ?? ls.time, price: t1 },
            { time: hd.time, price: hd.price },
            { time: candles[t2Idx]?.time ?? rs.time, price: t2 },
            { time: rs.time, price: rs.price },
          ],
          points2: [
            { time: ls.time, price: t1 },
            { time: last.time, price: t2 },
          ],
          label: 'OBO BOYUN HATTI',
          color: '#f43f5e',
        },
      });
    }
  }

  // 5b. Diamond Top / Bottom (Elmas Formasyonu — broadening left half + contracting right half)
  if (lastClosedIdx >= 36) {
    const dLen = 28;
    const dStart = lastClosedIdx - dLen + 1;
    const leftQ = candles.slice(dStart, dStart + 7);
    const centerH = candles.slice(dStart + 7, dStart + 21);
    const rightQ = candles.slice(dStart + 21, lastClosedIdx + 1);
    if (leftQ.length >= 5 && centerH.length >= 10 && rightQ.length >= 5) {
      const leftSpan = Math.max(...leftQ.map((c) => c.high)) - Math.min(...leftQ.map((c) => c.low));
      const midHigh = Math.max(...centerH.map((c) => c.high));
      const midLow = Math.min(...centerH.map((c) => c.low));
      const midSpan = midHigh - midLow;
      const rightSpan = Math.max(...rightQ.map((c) => c.high)) - Math.min(...rightQ.map((c) => c.low));
      if (midSpan >= atrLast * 2.5 && leftSpan <= midSpan * 0.62 && rightSpan <= midSpan * 0.62) {
        const leftMid = (leftQ[0].high + leftQ[0].low) / 2;
        const rightMid = lastClose;
        const peakBar = centerH.reduce((best, c) => (c.high > best.high ? c : best), centerH[0]);
        const troughBar = centerH.reduce((best, c) => (c.low < best.low ? c : best), centerH[0]);
        const priorClose = candles[Math.max(0, dStart - 10)].close;
        const dir: 'YUKARI' | 'AŞAĞI' = leftMid >= priorClose + atrLast * 0.8 ? 'AŞAĞI' : 'YUKARI';
        formations.push({
          id: dir === 'AŞAĞI' ? 'DIAMOND_TOP' : 'DIAMOND_BOTTOM',
          name: dir === 'AŞAĞI' ? 'Elmas Tepe Formasyonu' : 'Elmas Dip Formasyonu',
          category: 'YAPI FORMASYONU',
          stage: 'OLUŞUYOR',
          predictedDirection: dir,
          confidence: 77,
          startIdx: dStart,
          endIdx: lastClosedIdx,
          startTime: candles[dStart].time,
          endTime: last.time,
          triggerPrice: dir === 'AŞAĞI' ? rightQ[0].low : rightQ[0].high,
          targetPrice: dir === 'AŞAĞI' ? Math.max(atrLast, midLow - midSpan * 0.5) : midHigh + midSpan * 0.5,
          invalidationPrice: dir === 'AŞAĞI' ? midHigh : midLow,
          commentary: `Önce genişleyen ardından simetrik daralan Elmas yapısı (${formatPrice(midLow)}–${formatPrice(
            midHigh
          )}) sıkışması son evrede; sağ kanat kırılımı ${dir} yönlü sert hareket üretebilir.`,
          visualShape: {
            kind: 'POLYGON',
            points: [
              { time: candles[dStart].time, price: leftMid },
              { time: peakBar.time, price: midHigh },
              { time: last.time, price: rightMid },
              { time: troughBar.time, price: midLow },
            ],
            label: dir === 'AŞAĞI' ? 'ELMAS TEPE ↓' : 'ELMAS DİP ↑',
            color: dir === 'AŞAĞI' ? '#f43f5e' : '#10b981',
          },
        });
      }
    }
  }

  // 6. Triangle / Wedge / Parallel Trend Channel over active trendlines or recent 64-bar outer-wick geometry
  const resLineGlobal = trendlines.find((t) => t.kind === 'RESISTANCE');
  const supLineGlobal = trendlines.find((t) => t.kind === 'SUPPORT');
  let resLine = resLineGlobal;
  let supLine = supLineGlobal;

  const evalChannelFit = (rL: AutoTrendlineSegment, sL: AutoTrendlineSegment, sIdx: number) => {
    let touches = 0;
    let closeOut = 0;
    const span = Math.max(10, lastClosedIdx - sIdx + 1);
    for (let k = sIdx; k <= lastClosedIdx - 1; k++) {
      const rY = rL.p1.price + rL.slopePerBar * (k - rL.p1.index);
      const sY = sL.p1.price + sL.slopePerBar * (k - sL.p1.index);
      if (candles[k].high >= rY - atrLast * 0.42 && candles[k].high <= rY + atrLast * 0.42) touches++;
      if (candles[k].low <= sY + atrLast * 0.42 && candles[k].low >= sY - atrLast * 0.42) touches++;
      if (candles[k].close > rY + atrLast * 0.42 || candles[k].close < sY - atrLast * 0.42) closeOut++;
    }
    return { touches, leakRatio: closeOut / span, span };
  };

  let structStartIdx =
    resLine && supLine ? Math.max(lastClosedIdx - 63, Math.min(resLine.p1.index, supLine.p1.index)) : 0;
  let fitCheck =
    resLine && supLine ? evalChannelFit(resLine, supLine, structStartIdx) : { touches: 0, leakRatio: 1, span: 0 };

  // If global lines don't have >= 2 recent touches in the last 64 bars, fit best local non-cutting wick pair
  if (!resLine || !supLine || fitCheck.touches < 2 || fitCheck.leakRatio > 0.25) {
    const winStart = Math.max(0, lastClosedIdx - 63);
    const locWickHighs = wickHighs.filter((h) => h.index >= winStart && h.index <= lastClosedIdx - 1);
    const locWickLows = wickLows.filter((l) => l.index >= winStart && l.index <= lastClosedIdx - 1);

    const findLocalOuter = (
      pool: Array<{ index: number; time: number; price: number }>,
      isRes: boolean
    ): AutoTrendlineSegment | undefined => {
      let best: { a: number; b: number; slope: number; score: number } | null = null;
      for (let i = 0; i < pool.length; i++) {
        for (let j = i + 1; j < pool.length; j++) {
          const p1 = pool[i];
          const p2 = pool[j];
          const span = p2.index - p1.index;
          if (span < 10) continue;
          const slope = (p2.price - p1.price) / span;
          if (Math.abs(slope) > atrLast * 0.65) continue;
          let cuts = 0;
          let touches = 2;
          for (let k = p1.index + 1; k <= lastClosedIdx - 1; k++) {
            const lineY = p1.price + slope * (k - p1.index);
            if (isRes) {
              if (candles[k].close > lineY + atrLast * 0.28) {
                cuts++;
                if (k < p2.index) cuts += 2;
              } else if (candles[k].high >= lineY - atrLast * 0.35 && candles[k].high <= lineY + atrLast * 0.25) {
                touches++;
              }
            } else {
              if (candles[k].close < lineY - atrLast * 0.28) {
                cuts++;
                if (k < p2.index) cuts += 2;
              } else if (candles[k].low <= lineY + atrLast * 0.35 && candles[k].low >= lineY - atrLast * 0.25) {
                touches++;
              }
            }
          }
          if (cuts > 2) continue;
          const endP = p1.price + slope * (lastClosedIdx - p1.index);
          if (endP <= 0) continue;
          const dist = Math.abs(endP - lastClose) / atrLast;
          if (dist > 8) continue;
          const score = span * 0.22 + touches * 4 - cuts * 6 - dist * 0.6;
          if (!best || score > best.score) best = { a: i, b: j, slope, score };
        }
      }
      if (!best) return undefined;
      const p1 = pool[best.a];
      const p2 = pool[best.b];
      const endP = p1.price + best.slope * (lastClosedIdx - p1.index);
      return {
        id: isRes ? 'LOC_RES' : 'LOC_SUP',
        kind: isRes ? 'RESISTANCE' : 'SUPPORT',
        label: isRes ? 'Lokal Direnç' : 'Lokal Destek',
        p1: { index: p1.index, time: p1.time, price: p1.price },
        p2: { index: p2.index, time: p2.time, price: p2.price },
        projectedEndTime: last.time,
        projectedEndPrice: endP,
        slopePerBar: best.slope,
        broken: isRes ? lastClose > endP + atrLast * 0.2 : lastClose < endP - atrLast * 0.2,
        breakDirection: isRes
          ? lastClose > endP + atrLast * 0.2
            ? 'UP'
            : 'NONE'
          : lastClose < endP - atrLast * 0.2
          ? 'DOWN'
          : 'NONE',
        color: isRes ? '#f43f5e' : '#10b981',
      };
    };

    const locR = findLocalOuter(locWickHighs, true);
    const locS = findLocalOuter(locWickLows, false);
    if (locR && locS) {
      const locStart = Math.min(locR.p1.index, locS.p1.index);
      const locCheck = evalChannelFit(locR, locS, locStart);
      if (locCheck.touches >= 3 && locCheck.leakRatio <= 0.24) {
        resLine = locR;
        supLine = locS;
        structStartIdx = locStart;
        fitCheck = locCheck;
      }
    }
  }

  if (resLine && supLine) {
    const structSpan = fitCheck.span;
    const rSlope = resLine.slopePerBar / atrLast;
    const sSlope = supLine.slopePerBar / atrLast;
    const touchCount = fitCheck.touches;
    const leakRatio = fitCheck.leakRatio;

    if (structSpan >= 10 && structSpan <= 72 && touchCount >= 2 && leakRatio <= 0.24) {
      const rEndClosed = resLine.p1.price + resLine.slopePerBar * (lastClosedIdx - resLine.p1.index);
      const sEndClosed = supLine.p1.price + supLine.slopePerBar * (lastClosedIdx - supLine.p1.index);
      if (rEndClosed > 0 && sEndClosed > 0 && rEndClosed >= sEndClosed - atrLast * 0.3) {
        const rStartAtStruct = resLine.p1.price + resLine.slopePerBar * (structStartIdx - resLine.p1.index);
        const sStartAtStruct = supLine.p1.price + supLine.slopePerBar * (structStartIdx - supLine.p1.index);
        const channelPts1 = [
          { time: candles[structStartIdx].time, price: rStartAtStruct },
          { time: last.time, price: rEndClosed },
        ];
        const channelPts2 = [
          { time: candles[structStartIdx].time, price: sStartAtStruct },
          { time: last.time, price: sEndClosed },
        ];
        const channelWidth = Math.max(atrLast, Math.abs(rEndClosed - sEndClosed));

        if (rSlope < -0.02 && sSlope < -0.005 && Math.abs(rSlope) > Math.abs(sSlope) * 1.18) {
          formations.push({
            id: 'FALLING_WEDGE',
            name: `Alçalan Takoz (${structSpan} Mum)`,
            category: 'YAPI FORMASYONU',
            stage: resLine.broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
            predictedDirection: 'YUKARI',
            confidence: resLine.broken ? 86 : touchCount >= 5 ? 81 : 77,
            startIdx: structStartIdx,
            endIdx: lastClosedIdx,
            startTime: candles[structStartIdx].time,
            endTime: last.time,
            triggerPrice: rEndClosed,
            targetPrice: resLine.p1.price,
            invalidationPrice: sEndClosed - atrLast * 0.3,
            commentary: `Satıcı baskısı ${structSpan} mumdur daralan bir kanalda zayıflıyor (${touchCount} temas). ${formatPrice(
              rEndClosed
            )} üstüne çıkış yukarı dönüşü tetikler; ${formatPrice(sEndClosed)} altı bozulma sınırıdır.`,
            visualShape: {
              kind: 'CHANNEL',
              points: channelPts1,
              points2: channelPts2,
              label: `ALÇALAN TAKOZ (${structSpan}m) ↑`,
              color: '#10b981',
            },
          });
        } else if (rSlope > 0.005 && sSlope > 0.02 && sSlope > rSlope * 1.18) {
          formations.push({
            id: 'RISING_WEDGE',
            name: `Yükselen Takoz (${structSpan} Mum)`,
            category: 'YAPI FORMASYONU',
            stage: supLine.broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
            predictedDirection: 'AŞAĞI',
            confidence: supLine.broken ? 86 : touchCount >= 5 ? 81 : 77,
            startIdx: structStartIdx,
            endIdx: lastClosedIdx,
            startTime: candles[structStartIdx].time,
            endTime: last.time,
            triggerPrice: sEndClosed,
            targetPrice: supLine.p1.price,
            invalidationPrice: rEndClosed + atrLast * 0.3,
            commentary: `Fiyat ${structSpan} mumluk daralan bir yükseliş kanalında yoruluyor (${touchCount} temas). ${formatPrice(
              sEndClosed
            )} altı kapanışta aşağı düşüş riski artar; ${formatPrice(rEndClosed)} üstü geçersizliktir.`,
            visualShape: {
              kind: 'CHANNEL',
              points: channelPts1,
              points2: channelPts2,
              label: `YÜKSELEN TAKOZ (${structSpan}m) ↓`,
              color: '#f43f5e',
            },
          });
        } else if (Math.abs(rSlope) <= 0.025 && sSlope > 0.022) {
          formations.push({
            id: 'ASCENDING_TRIANGLE',
            name: `Yükselen Üçgen (${structSpan} Mum)`,
            category: 'YAPI FORMASYONU',
            stage: resLine.broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
            predictedDirection: 'YUKARI',
            confidence: resLine.broken ? 87 : touchCount >= 5 ? 82 : 77,
            startIdx: structStartIdx,
            endIdx: lastClosedIdx,
            startTime: candles[structStartIdx].time,
            endTime: last.time,
            triggerPrice: rEndClosed,
            targetPrice: rEndClosed + (resLine.p1.price - supLine.p1.price) * 0.8,
            invalidationPrice: sEndClosed,
            commentary: `Alıcılar her düşüşte daha yukarıdan destek verip ${formatPrice(
              rEndClosed
            )} direncini zorluyor (${touchCount} temas). Bu seviye aşılırsa yukarı hareket hızlanır.`,
            visualShape: {
              kind: 'CHANNEL',
              points: channelPts1,
              points2: channelPts2,
              label: `YÜKSELEN ÜÇGEN (${structSpan}m) ↑`,
              color: '#10b981',
            },
          });
        } else if (rSlope < -0.022 && Math.abs(sSlope) <= 0.025) {
          formations.push({
            id: 'DESCENDING_TRIANGLE',
            name: `Alçalan Üçgen (${structSpan} Mum)`,
            category: 'YAPI FORMASYONU',
            stage: supLine.broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
            predictedDirection: 'AŞAĞI',
            confidence: supLine.broken ? 87 : touchCount >= 5 ? 82 : 77,
            startIdx: structStartIdx,
            endIdx: lastClosedIdx,
            startTime: candles[structStartIdx].time,
            endTime: last.time,
            triggerPrice: sEndClosed,
            targetPrice: Math.max(atrLast, sEndClosed - (resLine.p1.price - supLine.p1.price) * 0.8),
            invalidationPrice: rEndClosed,
            commentary: `Tepeler giderek alçalırken fiyat ${formatPrice(
              sEndClosed
            )} desteğine baskı kuruyor (${touchCount} temas). Destek kırılırsa aşağı yön hızlanabilir.`,
            visualShape: {
              kind: 'CHANNEL',
              points: channelPts1,
              points2: channelPts2,
              label: `ALÇALAN ÜÇGEN (${structSpan}m) ↓`,
              color: '#f43f5e',
            },
          });
        } else if (rSlope < -0.018 && sSlope > 0.018) {
          const symDir: 'YUKARI' | 'AŞAĞI' = resLine.broken
            ? 'YUKARI'
            : supLine.broken
            ? 'AŞAĞI'
            : lastClose >= (rEndClosed + sEndClosed) / 2
            ? 'YUKARI'
            : 'AŞAĞI';
          formations.push({
            id: 'SYMMETRICAL_TRIANGLE',
            name: `Simetrik Üçgen (${structSpan} Mum)`,
            category: 'YAPI FORMASYONU',
            stage: resLine.broken || supLine.broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
            predictedDirection: symDir,
            confidence: resLine.broken || supLine.broken ? 86 : touchCount >= 5 ? 81 : 77,
            startIdx: structStartIdx,
            endIdx: lastClosedIdx,
            startTime: candles[structStartIdx].time,
            endTime: last.time,
            triggerPrice: symDir === 'YUKARI' ? rEndClosed : sEndClosed,
            targetPrice:
              symDir === 'YUKARI'
                ? rEndClosed + (resLine.p1.price - supLine.p1.price) * 0.75
                : Math.max(atrLast, sEndClosed - (resLine.p1.price - supLine.p1.price) * 0.75),
            invalidationPrice: symDir === 'YUKARI' ? sEndClosed : rEndClosed,
            commentary: `Alıcı ve satıcılar ${structSpan} mumluk simetrik bir üçgende sıkıştı (${touchCount} temas); ${
              symDir === 'YUKARI' ? formatPrice(rEndClosed) : formatPrice(sEndClosed)
            } kırılımıyla sert hareket beklenir.`,
            visualShape: {
              kind: 'CHANNEL',
              points: channelPts1,
              points2: channelPts2,
              label: `SİMETRİK ÜÇGEN (${structSpan}m) ${symDir === 'YUKARI' ? '↑' : '↓'}`,
              color: symDir === 'YUKARI' ? '#10b981' : '#f43f5e',
            },
          });
        } else if (rSlope < -0.015 && sSlope < -0.01) {
          const dir: 'YUKARI' | 'AŞAĞI' = resLine.broken ? 'YUKARI' : 'AŞAĞI';
          formations.push({
            id: 'FALLING_CHANNEL',
            name: `Alçalan Trend Kanalı (${structSpan} Mum)`,
            category: 'YAPI FORMASYONU',
            stage: resLine.broken || supLine.broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
            predictedDirection: dir,
            confidence: resLine.broken ? 83 : touchCount >= 5 ? 78 : 74,
            startIdx: structStartIdx,
            endIdx: lastClosedIdx,
            startTime: candles[structStartIdx].time,
            endTime: last.time,
            triggerPrice: dir === 'YUKARI' ? rEndClosed : sEndClosed,
            targetPrice: dir === 'YUKARI' ? rEndClosed + channelWidth * 0.75 : Math.max(atrLast, sEndClosed - channelWidth * 0.7),
            invalidationPrice: dir === 'YUKARI' ? sEndClosed : rEndClosed,
            commentary:
              dir === 'YUKARI'
                ? `Alçalan trend kanalı (${touchCount} temas) yukarı kırıldı; kanal üstü kalıcılık yükseliş devamını destekler.`
                : `Fiyat ${structSpan} mumdur düzenli alçalan kanalda ilerliyor (${touchCount} temas). Üst bant ${formatPrice(
                    rEndClosed
                  )} aşılmadıkça aşağı baskı sürer.`,
            visualShape: {
              kind: 'CHANNEL',
              points: channelPts1,
              points2: channelPts2,
              label: `ALÇALAN KANAL (${structSpan}m) ${dir === 'YUKARI' ? '↑' : '↓'}`,
              color: dir === 'YUKARI' ? '#10b981' : '#f43f5e',
            },
          });
        } else if (rSlope > 0.01 && sSlope > 0.015) {
          const dir: 'YUKARI' | 'AŞAĞI' = supLine.broken ? 'AŞAĞI' : 'YUKARI';
          formations.push({
            id: 'RISING_CHANNEL',
            name: `Yükselen Trend Kanalı (${structSpan} Mum)`,
            category: 'YAPI FORMASYONU',
            stage: resLine.broken || supLine.broken ? 'TAMAMLANDI' : 'OLUŞUYOR',
            predictedDirection: dir,
            confidence: supLine.broken ? 83 : touchCount >= 5 ? 78 : 74,
            startIdx: structStartIdx,
            endIdx: lastClosedIdx,
            startTime: candles[structStartIdx].time,
            endTime: last.time,
            triggerPrice: dir === 'AŞAĞI' ? sEndClosed : rEndClosed,
            targetPrice: dir === 'AŞAĞI' ? Math.max(atrLast, sEndClosed - channelWidth * 0.7) : rEndClosed + channelWidth * 0.75,
            invalidationPrice: dir === 'AŞAĞI' ? rEndClosed : sEndClosed,
            commentary:
              dir === 'AŞAĞI'
                ? `Yükselen kanal desteği (${formatPrice(sEndClosed)}) aşağı kırıldı; kâr satışı riski arttı.`
                : `Fiyat ${structSpan} mumdur yükselen kanal içinde (${touchCount} temas) destekten güç alarak tırmanıyor.`,
            visualShape: {
              kind: 'CHANNEL',
              points: channelPts1,
              points2: channelPts2,
              label: `YÜKSELEN KANAL (${structSpan}m) ${dir === 'YUKARI' ? '↑' : '↓'}`,
              color: dir === 'YUKARI' ? '#10b981' : '#f43f5e',
            },
          });
        }
      }
    }
  }

  // 7. Multi-Candle Candlestick Sequences (2-5 closed bars + prior trend & volume commentary)
  const c0 = candles[lastClosedIdx];
  const c1 = candles[lastClosedIdx - 1];
  const c2 = candles[lastClosedIdx - 2];
  const c3 = candles[lastClosedIdx - 3];

  const body0 = Math.abs(c0.close - c0.open);
  const body1 = Math.abs(c1.close - c1.open);
  const body2 = Math.abs(c2.close - c2.open);
  const r0 = Math.max(1e-12, c0.high - c0.low);
  const r1 = Math.max(1e-12, c1.high - c1.low);
  const r2 = Math.max(1e-12, c2.high - c2.low);
  const prior5Close = candles[Math.max(0, lastClosedIdx - 6)].close;
  const inShortDowntrend = c2.close < prior5Close - atrLast * 0.45;
  const inShortUptrend = c2.close > prior5Close + atrLast * 0.45;
  const volStrong = c0.volume >= avgVol20 * 1.1;

  const makeBarBox = (sIdx: number, eIdx: number, label: string, color: string): MultiCandleFormation['visualShape'] => {
    const slBars = candles.slice(Math.max(0, sIdx), eIdx + 1);
    const boxLow = Math.min(...slBars.map((c) => c.low));
    const boxHigh = Math.max(...slBars.map((c) => c.high));
    return {
      kind: 'BOX',
      points: [
        { time: candles[Math.max(0, sIdx)].time, price: boxLow },
        { time: candles[eIdx].time, price: boxHigh },
      ],
      boxLow,
      boxHigh,
      label,
      color,
    };
  };

  // Three White Soldiers / Three Black Crows
  if (
    c2.close > c2.open &&
    c1.close > c1.open &&
    c0.close > c0.open &&
    body2 / r2 >= 0.55 &&
    body1 / r1 >= 0.55 &&
    body0 / r0 >= 0.55 &&
    c1.close > c2.close &&
    c0.close > c1.close &&
    c0.open >= c1.open &&
    c1.open >= c2.open
  ) {
    formations.push({
      id: 'THREE_WHITE_SOLDIERS',
      name: 'Üç Beyaz Asker (3 Mumlu Güçlü Yükseliş)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'YUKARI',
      confidence: volStrong ? 85 : 78,
      startIdx: lastClosedIdx - 2,
      endIdx: lastClosedIdx,
      startTime: c2.time,
      endTime: c0.time,
      triggerPrice: c0.close,
      targetPrice: c0.close + atrLast * 1.8,
      invalidationPrice: c2.low,
      commentary: `Arka arkaya 3 tam gövdeli yeşil mum üst üste yüksek kapanış yaptı (${
        volStrong ? 'hacim ortalamanın üstünde' : 'normal hacim'
      }). Kısa üst fitiller alıcı hakimiyetini teyit ediyor; YUKARI devam beklenir.`,
      visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'ÜÇ BEYAZ ASKER ↑', '#10b981'),
    });
  } else if (
    c2.close < c2.open &&
    c1.close < c1.open &&
    c0.close < c0.open &&
    body2 / r2 >= 0.55 &&
    body1 / r1 >= 0.55 &&
    body0 / r0 >= 0.55 &&
    c1.close < c2.close &&
    c0.close < c1.close &&
    c0.open <= c1.open &&
    c1.open <= c2.open
  ) {
    formations.push({
      id: 'THREE_BLACK_CROWS',
      name: 'Üç Siyah Karga (3 Mumlu Güçlü Düşüş)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'AŞAĞI',
      confidence: volStrong ? 85 : 78,
      startIdx: lastClosedIdx - 2,
      endIdx: lastClosedIdx,
      startTime: c2.time,
      endTime: c0.time,
      triggerPrice: c0.close,
      targetPrice: Math.max(atrLast, c0.close - atrLast * 1.8),
      invalidationPrice: c2.high,
      commentary: `3 ardışık güçlü kırmızı gövde bir önceki kapanışın altında eriyerek satıcı hakimiyetini gösterdi (${
        volStrong ? 'hacim destekli' : 'kademeli satış'
      }). Devam yönü AŞAĞI.`,
      visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'ÜÇ SİYAH KARGA ↓', '#f43f5e'),
    });
  }

  // Morning Star / Evening Star (3-bar)
  if (
    c2.close < c2.open &&
    body2 / r2 >= 0.45 &&
    body1 / r1 <= 0.34 &&
    c0.close > c0.open &&
    c0.close >= (c2.open + c2.close) / 2
  ) {
    formations.push({
      id: 'MORNING_STAR_3BAR',
      name: 'Sabah Yıldızı (3 Mumlu Dip Dönüşü)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'YUKARI',
      confidence: inShortDowntrend ? 86 : 82,
      startIdx: lastClosedIdx - 2,
      endIdx: lastClosedIdx,
      startTime: c2.time,
      endTime: c0.time,
      triggerPrice: c0.high,
      targetPrice: c0.close + atrLast * 1.6,
      invalidationPrice: Math.min(c2.low, c1.low, c0.low),
      commentary: `1. satıcı mumu ardından kararsız yıldız gövdesi ve 3. alıcı mumunun ilk gövdenin %50+ üstünde kapanmasıyla dip dönüşü teyit edildi. Yön YUKARI.`,
      visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'SABAH YILDIZI ↑', '#10b981'),
    });
  } else if (
    c2.close > c2.open &&
    body2 / r2 >= 0.45 &&
    body1 / r1 <= 0.34 &&
    c0.close < c0.open &&
    c0.close <= (c2.open + c2.close) / 2
  ) {
    formations.push({
      id: 'EVENING_STAR_3BAR',
      name: 'Akşam Yıldızı (3 Mumlu Tepe Dönüşü)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'AŞAĞI',
      confidence: inShortUptrend ? 86 : 82,
      startIdx: lastClosedIdx - 2,
      endIdx: lastClosedIdx,
      startTime: c2.time,
      endTime: c0.time,
      triggerPrice: c0.low,
      targetPrice: Math.max(atrLast, c0.close - atrLast * 1.6),
      invalidationPrice: Math.max(c2.high, c1.high, c0.high),
      commentary: `Alıcı mumu sonrası tepede sıkışan yıldız barı ve 3. güçlü kırmızı kapanış alım iştahının tükendiğini gösteriyor. Yön AŞAĞI.`,
      visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'AKŞAM YILDIZI ↓', '#f43f5e'),
    });
  }

  // Bullish / Bearish Engulfing (Yutan Boğa / Yutan Ayı — 2-bar)
  if (
    c1.close < c1.open &&
    c0.close > c0.open &&
    c0.open <= c1.close &&
    c0.close >= c1.open &&
    body0 > body1 * 1.15 &&
    body0 / r0 >= 0.5
  ) {
    formations.push({
      id: 'BULLISH_ENGULFING',
      name: 'Yutan Boğa (Bullish Engulfing)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'YUKARI',
      confidence: inShortDowntrend && volStrong ? 86 : inShortDowntrend ? 82 : 76,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: c0.high,
      targetPrice: c0.close + atrLast * 1.6,
      invalidationPrice: Math.min(c1.low, c0.low),
      commentary: `Son yeşil gövde bir önceki kırmızı mumu tamamen yutarak satıcıları kısa sürede ters ayakta bıraktı${
        inShortDowntrend ? ' (düşüş dalgası sonunda kuvvetli tepki)' : ''
      }. YUKARI dönüş beklentisi güçlü.`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'YUTAN BOĞA ↑', '#10b981'),
    });
  } else if (
    c1.close > c1.open &&
    c0.close < c0.open &&
    c0.open >= c1.close &&
    c0.close <= c1.open &&
    body0 > body1 * 1.15 &&
    body0 / r0 >= 0.5
  ) {
    formations.push({
      id: 'BEARISH_ENGULFING',
      name: 'Yutan Ayı (Bearish Engulfing)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'AŞAĞI',
      confidence: inShortUptrend && volStrong ? 86 : inShortUptrend ? 82 : 76,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: c0.low,
      targetPrice: Math.max(atrLast, c0.close - atrLast * 1.6),
      invalidationPrice: Math.max(c1.high, c0.high),
      commentary: `Son kırmızı mum bir önceki yeşil gövdeyi tamamen örterek alım dalgasını kırdı${
        inShortUptrend ? ' (tepe bölgesinde sert dağıtım sinyali)' : ''
      }. AŞAĞI geri çekilme riski yüksek.`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'YUTAN AYI ↓', '#f43f5e'),
    });
  }

  // Tweezer Bottom / Tweezer Top (Cımbız Dip / Cımbız Tepe — 2-bar)
  if (
    Math.abs(c1.low - c0.low) <= atrLast * 0.18 &&
    c1.close < c1.open &&
    c0.close > c0.open &&
    c0.close > c1.close + body1 * 0.35
  ) {
    formations.push({
      id: 'TWEEZER_BOTTOM',
      name: 'Cımbız Dip (Tweezer Bottom)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'YUKARI',
      confidence: inShortDowntrend ? 81 : 75,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: Math.max(c1.high, c0.high),
      targetPrice: c0.close + atrLast * 1.5,
      invalidationPrice: Math.min(c1.low, c0.low) - atrLast * 0.15,
      commentary: `Ardışık 2 mum ${formatPrice(Math.min(c1.low, c0.low))} tabanında milimetrik eşit dip yaptı ve alıcı mumuyla tepki verdi; kısa vadeli taban korunuyor (YUKARI).`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'CIMBIZ DİP ↑', '#10b981'),
    });
  } else if (
    Math.abs(c1.high - c0.high) <= atrLast * 0.18 &&
    c1.close > c1.open &&
    c0.close < c0.open &&
    c0.close < c1.close - body1 * 0.35
  ) {
    formations.push({
      id: 'TWEEZER_TOP',
      name: 'Cımbız Tepe (Tweezer Top)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'AŞAĞI',
      confidence: inShortUptrend ? 81 : 75,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: Math.min(c1.low, c0.low),
      targetPrice: Math.max(atrLast, c0.close - atrLast * 1.5),
      invalidationPrice: Math.max(c1.high, c0.high) + atrLast * 0.15,
      commentary: `Ardışık 2 mum ${formatPrice(Math.max(c1.high, c0.high))} tavanından aynı noktadan reddedilip satıcı kapanışı verdi; tepe baskısı AŞAĞI yönü işaret ediyor.`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'CIMBIZ TEPE ↓', '#f43f5e'),
    });
  }

  // Piercing Line / Dark Cloud Cover (Delen Mum / Kara Bulut Örtüsü — 2-bar)
  if (
    c1.close < c1.open &&
    body1 / r1 >= 0.45 &&
    c0.close > c0.open &&
    c0.low < c1.close &&
    c0.close > (c1.open + c1.close) / 2 &&
    c0.close < c1.open
  ) {
    formations.push({
      id: 'PIERCING_LINE',
      name: 'Delen Mum (Piercing Line)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'YUKARI',
      confidence: 78,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: c1.open,
      targetPrice: c1.open + atrLast * 1.4,
      invalidationPrice: Math.min(c1.low, c0.low),
      commentary: `2. boğa mumu bir önceki kırmızı gövdenin orta noktasını (%50+) yukarı delerek düşüş ivmesini kırdı; toparlanma yönü YUKARI.`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'DELEN MUM ↑', '#10b981'),
    });
  } else if (
    c1.close > c1.open &&
    body1 / r1 >= 0.45 &&
    c0.close < c0.open &&
    c0.high > c1.close &&
    c0.close < (c1.open + c1.close) / 2 &&
    c0.close > c1.open
  ) {
    formations.push({
      id: 'DARK_CLOUD_COVER',
      name: 'Kara Bulut Örtüsü (Dark Cloud)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'AŞAĞI',
      confidence: 78,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: c1.open,
      targetPrice: Math.max(atrLast, c1.open - atrLast * 1.4),
      invalidationPrice: Math.max(c1.high, c0.high),
      commentary: `2. ayı mumu önceki yeşil tepeyi test ettikten sonra gövdenin %50'sinden fazla aşağı kapandı; tepe zayıflığı AŞAĞI baskı üretiyor.`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'KARA BULUT ↓', '#f43f5e'),
    });
  }

  // Three Inside Up / Three Inside Down (Harami + Confirmation)
  if (
    c2.close < c2.open &&
    c1.close > c1.open &&
    c1.high <= c2.open &&
    c1.low >= c2.close &&
    c0.close > c2.open
  ) {
    formations.push({
      id: 'THREE_INSIDE_UP',
      name: 'Üç İçten Yükseliş (Harami Onaylı)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'YUKARI',
      confidence: 80,
      startIdx: lastClosedIdx - 2,
      endIdx: lastClosedIdx,
      startTime: c2.time,
      endTime: c0.time,
      triggerPrice: c0.close,
      targetPrice: c0.close + atrLast * 1.5,
      invalidationPrice: c2.low,
      commentary: 'İç bar (Harami) sıkışması 3. mumda ana mum tepe sınırını yukarı kırarak alıcı teyidini verdi; kısa vadeli yön YUKARI.',
      visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'ÜÇ İÇTEN YÜKSELİŞ ↑', '#10b981'),
    });
  } else if (
    c2.close > c2.open &&
    c1.close < c1.open &&
    c1.high <= c2.close &&
    c1.low >= c2.open &&
    c0.close < c2.open
  ) {
    formations.push({
      id: 'THREE_INSIDE_DOWN',
      name: 'Üç İçten Düşüş (Harami Onaylı)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'AŞAĞI',
      confidence: 80,
      startIdx: lastClosedIdx - 2,
      endIdx: lastClosedIdx,
      startTime: c2.time,
      endTime: c0.time,
      triggerPrice: c0.close,
      targetPrice: Math.max(atrLast, c0.close - atrLast * 1.5),
      invalidationPrice: c2.high,
      commentary: 'İç bar (Harami) sıkışması 3. mumda ana mum tabanını aşağı kırarak satıcı teyidini verdi; kısa vadeli yön AŞAĞI.',
      visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'ÜÇ İÇTEN DÜŞÜŞ ↓', '#f43f5e'),
    });
  } else if (
    c1.close < c1.open &&
    body1 / r1 >= 0.45 &&
    body0 / r0 <= 0.25 &&
    c0.high <= c1.open &&
    c0.low >= c1.close
  ) {
    formations.push({
      id: 'HARAMI_CROSS_BULL',
      name: 'Boğa Hamile Doji (İç Bar Sıkışması)',
      category: 'ÇOKLU MUM',
      stage: 'OLUŞUYOR',
      predictedDirection: 'YUKARI',
      confidence: 73,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: c1.open,
      targetPrice: c1.open + atrLast * 1.4,
      invalidationPrice: c1.low,
      commentary: `Geniş kırmızı gövde içine hapsolan kararsız Doji/İç Bar satış hızının durduğunu gösterir; ${formatPrice(
        c1.open
      )} üstünde YUKARI dönüş tetiklenir.`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'BOĞA HARAMİ DOJI', '#10b981'),
    });
  } else if (
    c1.close > c1.open &&
    body1 / r1 >= 0.45 &&
    body0 / r0 <= 0.25 &&
    c0.high <= c1.close &&
    c0.low >= c1.open
  ) {
    formations.push({
      id: 'HARAMI_CROSS_BEAR',
      name: 'Ayı Hamile Doji (İç Bar Sıkışması)',
      category: 'ÇOKLU MUM',
      stage: 'OLUŞUYOR',
      predictedDirection: 'AŞAĞI',
      confidence: 73,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: c1.open,
      targetPrice: Math.max(atrLast, c1.open - atrLast * 1.4),
      invalidationPrice: c1.high,
      commentary: `Geniş yeşil gövde içinde sıkışan Doji/İç Bar yükseliş momentumunun zayıfladığını gösterir; ${formatPrice(
        c1.open
      )} altında AŞAĞI dönüş riski doğar.`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'AYI HARAMİ DOJI', '#f43f5e'),
    });
  }

  // Multi-Bar Coiled Inside Squeeze (NR4 / Mother Bar)
  if (c1.high <= c2.high && c1.low >= c2.low && c0.high <= c2.high && c0.low >= c2.low) {
    const preBiasUp = c2.close > c3.close;
    formations.push({
      id: 'MULTI_INSIDE_COIL',
      name: 'Çoklu İç Bar Sıkışması (Yaylanma)',
      category: 'ÇOKLU MUM',
      stage: 'OLUŞUYOR',
      predictedDirection: preBiasUp ? 'YUKARI' : 'AŞAĞI',
      confidence: 71,
      startIdx: lastClosedIdx - 2,
      endIdx: lastClosedIdx,
      startTime: c2.time,
      endTime: c0.time,
      triggerPrice: preBiasUp ? c2.high : c2.low,
      targetPrice: preBiasUp ? c2.high + (c2.high - c2.low) : Math.max(atrLast, c2.low - (c2.high - c2.low)),
      invalidationPrice: preBiasUp ? c2.low : c2.high,
      commentary: `Son 2 mum ana bar (${formatPrice(c2.low)}–${formatPrice(
        c2.high
      )}) içinde sıkıştı. Volatilite yaylanması yakın; ${formatPrice(c2.high)} üstü YUKARI, ${formatPrice(c2.low)} altı AŞAĞI sert çıkış üretir.`,
      visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'İÇ BAR SIKIŞMASI', '#f59e0b'),
    });
  }

  // Liquidity Sweep & Reclaim (Spring / Upthrust over last 12 bars)
  const priorLows = candles.slice(Math.max(0, lastClosedIdx - 14), lastClosedIdx - 1);
  if (priorLows.length >= 8) {
    const prevSupport = Math.min(...priorLows.map((c) => c.low));
    const prevResistance = Math.max(...priorLows.map((c) => c.high));
    if (c0.low < prevSupport && c0.close > prevSupport && c0.close > c0.open) {
      formations.push({
        id: 'SPRING_SWEEP',
        name: 'Likidite Süpürme & Geri Alma (Spring)',
        category: 'ÇOKLU MUM',
        stage: 'TAMAMLANDI',
        predictedDirection: 'YUKARI',
        confidence: 84,
        startIdx: lastClosedIdx - 1,
        endIdx: lastClosedIdx,
        startTime: c1.time,
        endTime: c0.time,
        triggerPrice: c0.high,
        targetPrice: prevResistance,
        invalidationPrice: c0.low,
        commentary: `Alt likidite (${formatPrice(prevSupport)}) fitille süpürülüp üstünde kapandı; stop avı sonrası YUKARI tepki olasılığı yüksek.`,
        visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'SPRING SÜPÜRME ↑', '#10b981'),
      });
    } else if (c0.high > prevResistance && c0.close < prevResistance && c0.close < c0.open) {
      formations.push({
        id: 'UPTHRUST_SWEEP',
        name: 'Üst Likidite Süpürme & Red (Upthrust)',
        category: 'ÇOKLU MUM',
        stage: 'TAMAMLANDI',
        predictedDirection: 'AŞAĞI',
        confidence: 84,
        startIdx: lastClosedIdx - 1,
        endIdx: lastClosedIdx,
        startTime: c1.time,
        endTime: c0.time,
        triggerPrice: c0.low,
        targetPrice: prevSupport,
        invalidationPrice: c0.high,
        commentary: `Üst likidite (${formatPrice(prevResistance)}) fitille aşılıp altında kapandı; boğa tuzağı sonrası AŞAĞI dönüş riski yüksek.`,
        visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'UPTHRUST RED ↓', '#f43f5e'),
      });
    }
  }

  // Inside Bar Breakout & Pin Bar Reversal (strong closed-bar price action)
  if (c1.high <= c2.high && c1.low >= c2.low) {
    if (c0.close > c2.high && c0.close > c0.open) {
      formations.push({
        id: 'INSIDE_BAR_BREAK_BULL',
        name: 'İç Bar Yukarı Kırılımı',
        category: 'ÇOKLU MUM',
        stage: 'TAMAMLANDI',
        predictedDirection: 'YUKARI',
        confidence: volStrong ? 81 : 76,
        startIdx: lastClosedIdx - 2,
        endIdx: lastClosedIdx,
        startTime: c2.time,
        endTime: c0.time,
        triggerPrice: c2.high,
        targetPrice: c0.close + (c2.high - c2.low) * 1.1,
        invalidationPrice: c1.low,
        commentary: `Sıkışan iç bar sonrası ${formatPrice(c2.high)} ana bar tepesi hacimli aşıldı; kırılım yönü YUKARI.`,
        visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'İÇ BAR KIRILIM ↑', '#10b981'),
      });
    } else if (c0.close < c2.low && c0.close < c0.open) {
      formations.push({
        id: 'INSIDE_BAR_BREAK_BEAR',
        name: 'İç Bar Aşağı Kırılımı',
        category: 'ÇOKLU MUM',
        stage: 'TAMAMLANDI',
        predictedDirection: 'AŞAĞI',
        confidence: volStrong ? 81 : 76,
        startIdx: lastClosedIdx - 2,
        endIdx: lastClosedIdx,
        startTime: c2.time,
        endTime: c0.time,
        triggerPrice: c2.low,
        targetPrice: Math.max(atrLast, c0.close - (c2.high - c2.low) * 1.1),
        invalidationPrice: c1.high,
        commentary: `Sıkışan iç bar sonrası ${formatPrice(c2.low)} ana bar tabanı aşağı kırıldı; kırılım yönü AŞAĞI.`,
        visualShape: makeBarBox(lastClosedIdx - 2, lastClosedIdx, 'İÇ BAR KIRILIM ↓', '#f43f5e'),
      });
    }
  }

  // Pin Bar Reversal (Hammer / Shooting Star at local 10-bar extreme)
  const lowerWick0 = Math.min(c0.open, c0.close) - c0.low;
  const upperWick0 = c0.high - Math.max(c0.open, c0.close);
  const recentWin10 = candles.slice(Math.max(0, lastClosedIdx - 10), lastClosedIdx + 1);
  const minLow10 = Math.min(...recentWin10.map((c) => c.low));
  const maxHigh10 = Math.max(...recentWin10.map((c) => c.high));
  if (
    r0 >= atrLast * 0.7 &&
    lowerWick0 >= Math.max(body0 * 2.1, r0 * 0.54) &&
    upperWick0 <= r0 * 0.22 &&
    c0.low <= minLow10 + atrLast * 0.25
  ) {
    formations.push({
      id: 'BULL_PIN_BAR',
      name: 'Çekiç / Alt Fitil Tepkisi (Pin Bar)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'YUKARI',
      confidence: inShortDowntrend ? 79 : 74,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: c0.high,
      targetPrice: c0.close + atrLast * 1.5,
      invalidationPrice: c0.low - atrLast * 0.15,
      commentary: `Uzun alt fitil (${formatPrice(c0.low)}) satıcı likiditesini süpürüp hızlı alıcı tepkisi üretti; YUKARI tepki olasılığı yüksek.`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'PİN BAR DİP ↑', '#10b981'),
    });
  } else if (
    r0 >= atrLast * 0.7 &&
    upperWick0 >= Math.max(body0 * 2.1, r0 * 0.54) &&
    lowerWick0 <= r0 * 0.22 &&
    c0.high >= maxHigh10 - atrLast * 0.25
  ) {
    formations.push({
      id: 'BEAR_PIN_BAR',
      name: 'Kayan Yıldız / Üst Fitil Reddi (Pin Bar)',
      category: 'ÇOKLU MUM',
      stage: 'TAMAMLANDI',
      predictedDirection: 'AŞAĞI',
      confidence: inShortUptrend ? 79 : 74,
      startIdx: lastClosedIdx - 1,
      endIdx: lastClosedIdx,
      startTime: c1.time,
      endTime: c0.time,
      triggerPrice: c0.low,
      targetPrice: Math.max(atrLast, c0.close - atrLast * 1.5),
      invalidationPrice: c0.high + atrLast * 0.15,
      commentary: `Uzun üst fitil (${formatPrice(c0.high)}) alıcı denemesini reddetti; tepe baskısı AŞAĞI yönü destekliyor.`,
      visualShape: makeBarBox(lastClosedIdx - 1, lastClosedIdx, 'PİN BAR TEPE ↓', '#f43f5e'),
    });
  }

  // Link tactical 2-5 bar candlestick signals to active 24-64 bar structural context
  const macroRef = formations.find((f) => f.category !== 'ÇOKLU MUM' && f.endIdx - f.startIdx >= 22) ?? null;
  if (macroRef) {
    for (const fm of formations) {
      if (fm.category === 'ÇOKLU MUM') {
        const alignTag =
          fm.predictedDirection === macroRef.predictedDirection
            ? `Ana ${macroRef.name} yapısını (${macroRef.predictedDirection}) destekleyen tetik barı.`
            : `Not: Büyük ölçekli ${macroRef.name} (${macroRef.predictedDirection}) yapısına karşı kısa vadeli tepki barı.`;
        fm.commentary = `${fm.commentary} ${alignTag}`;
        if (fm.predictedDirection === macroRef.predictedDirection) {
          fm.confidence = Math.min(93, fm.confidence + 3);
        }
      }
    }
  }

  // Quality filter (>= 72% confidence) + timeframe-efficiency weighting + overlap deduplication (max 4 clean formations)
  const isScalpTf = timeframe === '1m' || timeframe === '5m';
  const isIntradayTf = timeframe === '15m' || timeframe === '30m';
  const getFormationTfWeight = (f: MultiCandleFormation): number => {
    const bars = f.endIdx - f.startIdx + 1;
    if (isScalpTf) {
      if (f.category === 'ÇOKLU MUM' || bars <= 16) return 4;
      if (f.category === 'YAPI FORMASYONU' && bars <= 34) return 2;
      return -1;
    }
    if (isIntradayTf) {
      if (bars >= 8 && bars <= 42) return 3;
      if (f.category === 'ÇOKLU MUM') return 2;
      return 1;
    }
    // 1h / 4h / 1d / 1w favor structural swings, wedges, channels, cup/H&S, flags
    if (f.category === 'YAPI FORMASYONU' || f.category === 'BİRİKİM / KAVİS') {
      return bars >= 14 ? 5 : 3;
    }
    return bars >= 3 ? 1 : 0;
  };

  const sorted = formations
    .filter((f) => f.confidence >= 72 && f.endIdx - f.startIdx <= 72)
    .sort((a, b) => {
      const aDone = a.stage === 'TAMAMLANDI' ? 4 : 0;
      const bDone = b.stage === 'TAMAMLANDI' ? 4 : 0;
      const aCompact = a.endIdx - a.startIdx >= 12 && a.endIdx - a.startIdx <= 54 ? 2 : 0;
      const bCompact = b.endIdx - b.startIdx >= 12 && b.endIdx - b.startIdx <= 54 ? 2 : 0;
      const aTf = getFormationTfWeight(a);
      const bTf = getFormationTfWeight(b);
      return bDone + bCompact + bTf + b.confidence - (aDone + aCompact + aTf + a.confidence);
    });

  const deduped: MultiCandleFormation[] = [];
  for (const cand of sorted) {
    const isRedundant = deduped.some((kept) => {
      if (kept.predictedDirection !== cand.predictedDirection) return false;
      const overlapStart = Math.max(kept.startIdx, cand.startIdx);
      const overlapEnd = Math.min(kept.endIdx, cand.endIdx);
      const overlapLen = Math.max(0, overlapEnd - overlapStart + 1);
      const minLen = Math.max(1, Math.min(kept.endIdx - kept.startIdx + 1, cand.endIdx - cand.startIdx + 1));
      const sameFamily =
        kept.category === cand.category && overlapLen / minLen >= 0.6;
      const cupDup =
        (kept.id.includes('CUP') || kept.id.includes('ROUNDING')) &&
        (cand.id.includes('CUP') || cand.id.includes('ROUNDING'));
      return sameFamily || cupDup;
    });
    if (!isRedundant) {
      deduped.push(cand);
      if (deduped.length >= 4) break;
    }
  }

  return deduped.map((fm) =>
    fm.stage === 'OLUŞUYOR'
      ? {
          ...fm,
          confidence: 0,
          commentary: fm.commentary.includes('Yön Onaysız')
            ? fm.commentary
            : `${fm.commentary} (Oluşuyor — Yön Onaysız)`,
        }
      : fm
  );
}

interface CachedMtfSlice {
  fib: AutoFibAnalysis | null;
  zones: AutoSRZone[];
}
const MTF_SLICE_CACHE = new Map<string, CachedMtfSlice>();
const MAX_MTF_SLICE_CACHE = 40;

export function computeAutoChartGeometry(
  candles: Candle[],
  timeframe: Timeframe,
  assessment: SignalAssessment | null,
  subPanelConfluence?: SubPanelConfluenceSummary | null,
  mtfCandles?: Partial<Record<Timeframe, Candle[]>>
): AutoChartGeometry | null {
  const n = candles.length;
  if (n < 35) return null;

  const lookbackBars = Math.min(240, n);
  const startIdx = Math.max(0, n - lookbackBars);
  const arr = candlesToArrays(candles);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const atrLast = Math.max(atr[n - 1] || 0, candles[n - 1].close * 0.002);
  const tfSeconds = getTfSeconds(timeframe, candles);

  const { highs, lows } = findConfirmedSwings(candles, atr, startIdx, 4);
  const macroSwings = findConfirmedSwings(candles, atr, startIdx, 7);
  const wickPivots = findPreciseWickPivots(candles, atr, startIdx);
  const actionDir = assessment?.simpleVerdict.action ?? 'BEKLE';

  const trendlines = fitBestTrendlines(candles, atr, wickPivots.highs, wickPivots.lows, tfSeconds);
  const { zones: srZones, pivot, r1, s1, atrPct } = buildSRZonesAndPivots(
    candles,
    atrLast,
    highs,
    lows,
    startIdx
  );

  // Multi-Timeframe Fib Harmony + Multi-Timeframe Shared S/R Confluence
  const mtfFibRefs: MtfFibRef[] = [];
  const otherSrSets: { tf: Timeframe; zones: AutoSRZone[] }[] = [];

  if (mtfCandles) {
    for (const tfKey of TF_ORDER) {
      if (tfKey === timeframe) continue;
      const oCandles = mtfCandles[tfKey];
      if (!oCandles || oCandles.length < 35) continue;

      const oLast = oCandles[oCandles.length - 1];
      const oPrev = oCandles[oCandles.length - 2];
      const mtfKey = `${tfKey}|${oCandles.length}|${oCandles[0]?.time ?? 0}|${oLast.time}|${oLast.close}|${oPrev?.time ?? 0}`;
      let cachedSlice = MTF_SLICE_CACHE.get(mtfKey);
      if (!cachedSlice) {
        const oLookback = Math.min(240, oCandles.length);
        const oStart = Math.max(0, oCandles.length - oLookback);
        const oArr = candlesToArrays(oCandles);
        const oAtr = calcATR(oArr.high, oArr.low, oArr.close, 14);
        const oAtrLast = Math.max(oAtr[oCandles.length - 1] || 0, oLast.close * 0.002);
        const oSwings = findConfirmedSwings(oCandles, oAtr, oStart, 4);

        const oFib = buildAutoFibonacci(
          oCandles,
          oAtrLast,
          oStart,
          oSwings.highs,
          oSwings.lows,
          'BEKLE',
          'KARARSIZ',
          tfKey
        );
        const oSr = buildSRZonesAndPivots(oCandles, oAtrLast, oSwings.highs, oSwings.lows, oStart);
        cachedSlice = { fib: oFib, zones: oSr.zones };
        if (MTF_SLICE_CACHE.size >= MAX_MTF_SLICE_CACHE) {
          const oldest = MTF_SLICE_CACHE.keys().next().value;
          if (oldest !== undefined) MTF_SLICE_CACHE.delete(oldest);
        }
        MTF_SLICE_CACHE.set(mtfKey, cachedSlice);
      }

      if (cachedSlice.fib) {
        mtfFibRefs.push({ tf: tfKey, rank: getTfRank(tfKey), fib: cachedSlice.fib });
      }
      if (cachedSlice.zones.length > 0) {
        otherSrSets.push({ tf: tfKey, zones: cachedSlice.zones });
      }
    }
  }

  const mtfSharedSrAlerts: MtfSharedSrAlert[] = [];
  if (otherSrSets.length > 0) {
    const curClose = candles[n - 1].close;
    for (const z of srZones) {
      if (z.kind === 'PIVOT') continue;
      const matchTol = Math.max(atrLast * 0.72, z.mid * 0.0045);
      const matchedTfs: Timeframe[] = [];

      for (const other of otherSrSets) {
        const hit = other.zones.some((oz) => {
          if (oz.kind === 'PIVOT') return false;
          const sameOrFlip = oz.kind === z.kind || Math.abs(oz.mid - z.mid) <= matchTol * 0.65;
          if (!sameOrFlip) return false;
          const midClose = Math.abs(oz.mid - z.mid) <= matchTol;
          const bandOverlap = oz.low <= z.high + atrLast * 0.15 && oz.high >= z.low - atrLast * 0.15;
          return midClose || bandOverlap;
        });
        if (hit) matchedTfs.push(other.tf);
      }

      if (matchedTfs.length >= 1) {
        const allTfs = sortTimeframes([timeframe, ...matchedTfs]);
        const kindLabel = z.kind === 'SUPPORT' ? 'DESTEK' : 'DİRENÇ';
        z.sharedTimeframes = allTfs;
        z.isMtfShared = true;
        z.mtfWarningText = `⚠ ${allTfs.join('·')} ZAMANSALLIKTA AYNI FİYATTA ${kindLabel}`;
        z.strengthScore = Number(((z.strengthScore ?? 0) + matchedTfs.length * 4.5).toFixed(2));
        z.label = `[${allTfs.join('·')} AYNI FİYATTA] ${z.label}`;

        mtfSharedSrAlerts.push({
          kind: z.kind,
          price: z.mid,
          timeframes: allTfs,
          warningText: z.mtfWarningText,
          nearPrice: Math.abs(curClose - z.mid) <= Math.max(atrLast * 2.2, curClose * 0.015),
        });
      }
    }

    mtfSharedSrAlerts.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'SUPPORT' ? -1 : 1;
      if (a.nearPrice !== b.nearPrice) return a.nearPrice ? -1 : 1;
      return b.timeframes.length - a.timeframes.length;
    });
  }

  const structureForecast = predictStructureBreak(candles, atrLast, highs, lows, trendlines, assessment);
  const formations = detectMultiCandleFormations(
    candles,
    atr,
    highs,
    lows,
    trendlines,
    macroSwings.highs,
    macroSwings.lows,
    wickPivots.highs,
    wickPivots.lows,
    timeframe
  );
  const fib = buildAutoFibonacci(
    candles,
    atrLast,
    startIdx,
    highs,
    lows,
    actionDir,
    structureForecast.predictedDirection,
    timeframe,
    mtfFibRefs
  );

  // Classify geometric structure
  const resLine = trendlines.find((t) => t.kind === 'RESISTANCE');
  const supLine = trendlines.find((t) => t.kind === 'SUPPORT');
  let geometryPatternLabel = 'Yatay Konsolidasyon';
  if (formations.length > 0 && formations[0].category !== 'ÇOKLU MUM') {
    geometryPatternLabel = `${formations[0].name} → ${formations[0].predictedDirection}`;
  } else if (resLine && supLine) {
    if (resLine.slopePerBar < 0 && supLine.slopePerBar > 0) geometryPatternLabel = 'Simetrik Sıkışma / Üçgen';
    else if (resLine.slopePerBar < 0 && supLine.slopePerBar <= 0) geometryPatternLabel = 'Alçalan Kama / Kanal';
    else if (resLine.slopePerBar > 0 && supLine.slopePerBar > 0) geometryPatternLabel = 'Yükselen Trend Kanalı';
    else geometryPatternLabel = 'Genişleyen Formasyon';
  } else if (resLine) {
    geometryPatternLabel = resLine.broken ? 'Düşen Trend Yukarı Kırıldı' : 'Alçalan Trend Direnci';
  } else if (supLine) {
    geometryPatternLabel = supLine.broken ? 'Yükselen Destek Aşağı Kırıldı' : 'Yükselen Destek Hattı';
  }

  // Evaluate 15 Systems ("Teyit eden ve çelişen kanıtlar") relative to dominant bias
  const lastClose = candles[n - 1].close;
  const bias: 'AL' | 'SAT' =
    actionDir === 'AL'
      ? 'AL'
      : actionDir === 'SAT'
      ? 'SAT'
      : (assessment?.unifiedScore ?? 50) >= 50
      ? 'AL'
      : 'SAT';

  const maxSrNearDist = Math.min(atrLast * 1.4, lastClose * 0.035);
  const supZone = srZones.find((z) => z.kind === 'SUPPORT' && z.mid <= lastClose + atrLast * 0.35);
  const resZone = srZones.find((z) => z.kind === 'RESISTANCE' && z.mid >= lastClose - atrLast * 0.35);
  const supDist = supZone ? Math.abs(lastClose - supZone.mid) : Infinity;
  const resDist = resZone ? Math.abs(lastClose - resZone.mid) : Infinity;
  const rawNearSupport = supDist <= maxSrNearDist;
  const rawNearResistance = resDist <= maxSrNearDist;
  const nearSupport = rawNearSupport && (!rawNearResistance || supDist <= resDist);
  const nearResistance = rawNearResistance && (!rawNearSupport || resDist < supDist);

  const trendGeoStatus: SystemEvidenceItem['status'] =
    (resLine?.broken && resLine.breakDirection === 'UP' && bias === 'AL') ||
    (supLine?.broken && supLine.breakDirection === 'DOWN' && bias === 'SAT') ||
    (supLine && !supLine.broken && supLine.slopePerBar > 0 && bias === 'AL') ||
    (resLine && !resLine.broken && resLine.slopePerBar < 0 && bias === 'SAT')
      ? 'TEYİT'
      : (resLine?.broken && bias === 'SAT') || (supLine?.broken && bias === 'AL')
      ? 'ÇELİŞKİ'
      : 'NÖTR';

  const bosStatus: SystemEvidenceItem['status'] =
    (structureForecast.predictedDirection === 'YUKARI' && bias === 'AL') ||
    (structureForecast.predictedDirection === 'AŞAĞI' && bias === 'SAT')
      ? 'TEYİT'
      : (structureForecast.predictedDirection === 'YUKARI' && bias === 'SAT') ||
        (structureForecast.predictedDirection === 'AŞAĞI' && bias === 'AL')
      ? 'ÇELİŞKİ'
      : 'NÖTR';

  const htfStatus: SystemEvidenceItem['status'] = assessment
    ? assessment.htfAligned
      ? 'TEYİT'
      : 'ÇELİŞKİ'
    : 'NÖTR';

  const topFormation = formations[0] ?? null;
  const pat = assessment?.keyMetrics.patternCurrent || assessment?.keyMetrics.pattern4H;
  const patDir: 'AL' | 'SAT' | 'NÖTR' =
    topFormation?.predictedDirection === 'YUKARI'
      ? 'AL'
      : topFormation?.predictedDirection === 'AŞAĞI'
      ? 'SAT'
      : pat?.direction ?? 'NÖTR';

  const patStatus: SystemEvidenceItem['status'] =
    patDir === bias ? 'TEYİT' : patDir !== 'NÖTR' ? 'ÇELİŞKİ' : 'NÖTR';

  const srStatus: SystemEvidenceItem['status'] =
    (nearSupport && bias === 'AL') || (nearResistance && bias === 'SAT')
      ? 'TEYİT'
      : (nearResistance && bias === 'AL') || (nearSupport && bias === 'SAT')
      ? 'ÇELİŞKİ'
      : 'NÖTR';

  const fibStatus: SystemEvidenceItem['status'] = fib ? fib.status : 'NÖTR';

  const dirStatus = (d?: string): SystemEvidenceItem['status'] =>
    d === bias ? 'TEYİT' : d && d !== 'NÖTR' ? 'ÇELİŞKİ' : 'NÖTR';

  const obvDir =
    assessment?.keyMetrics.obvSlope === 'UP'
      ? 'AL'
      : assessment?.keyMetrics.obvSlope === 'DOWN'
      ? 'SAT'
      : 'NÖTR';

  const divDir = assessment?.keyMetrics.rsiDivergence5P?.direction;
  const tdiDir = assessment?.tdiPro
    ? assessment.tdiPro.currentPl > assessment.tdiPro.currentTsl
      ? 'AL'
      : 'SAT'
    : 'NÖTR';
  const epDir = assessment?.earlyPulse
    ? assessment.earlyPulse.currentValue > assessment.earlyPulse.currentSignalLine
      ? 'AL'
      : 'SAT'
    : 'NÖTR';
  const bubDir = assessment?.bub3
    ? assessment.bub3.currentValue <= -22
      ? 'AL'
      : assessment.bub3.currentValue >= 22
      ? 'SAT'
      : 'NÖTR'
    : 'NÖTR';
  const macdDir =
    assessment?.keyMetrics.macdHistDir === 'UP'
      ? 'AL'
      : assessment?.keyMetrics.macdHistDir === 'DOWN'
      ? 'SAT'
      : 'NÖTR';

  const toDir = (d?: string): 'LONG' | 'SHORT' | 'NÖTR' =>
    d === 'AL' || d === 'YUKARI' || d === 'LONG'
      ? 'LONG'
      : d === 'SAT' || d === 'AŞAĞI' || d === 'SHORT'
      ? 'SHORT'
      : 'NÖTR';

  const statusToDir = (st: SystemEvidenceItem['status']): 'LONG' | 'SHORT' | 'NÖTR' =>
    st === 'TEYİT'
      ? bias === 'AL'
        ? 'LONG'
        : 'SHORT'
      : st === 'ÇELİŞKİ'
      ? bias === 'AL'
        ? 'SHORT'
        : 'LONG'
      : 'NÖTR';

  const trendGeoDir: 'LONG' | 'SHORT' | 'NÖTR' =
    (resLine?.broken && resLine.breakDirection === 'UP') ||
    (supLine && !supLine.broken && supLine.slopePerBar > 0)
      ? 'LONG'
      : (supLine?.broken && supLine.breakDirection === 'DOWN') ||
        (resLine && !resLine.broken && resLine.slopePerBar < 0)
      ? 'SHORT'
      : statusToDir(trendGeoStatus);

  const srDir: 'LONG' | 'SHORT' | 'NÖTR' =
    nearSupport && !nearResistance
      ? 'LONG'
      : nearResistance && !nearSupport
      ? 'SHORT'
      : statusToDir(srStatus);

  const macroDir: 'LONG' | 'SHORT' | 'NÖTR' = (() => {
    const tone = assessment?.macroImpact?.marketTone;
    const mScore = assessment?.macroImpact?.macroScore;
    if (tone === 'RİSK-OFF' || (typeof mScore === 'number' && mScore <= 44)) return 'SHORT';
    if (
      tone === 'ALTCOİN ROTASYONU' ||
      tone === 'RİSK-ON' ||
      tone === 'BTC LİDERLİĞİ' ||
      (typeof mScore === 'number' && mScore >= 56)
    ) {
      return 'LONG';
    }
    if (assessment?.macroImpact?.status === 'GÜÇLENDİRİCİ') return bias === 'AL' ? 'LONG' : 'SHORT';
    if (assessment?.macroImpact?.status === 'VETO') return bias === 'AL' ? 'SHORT' : 'LONG';
    return 'NÖTR';
  })();

  const adxVote = assessment?.votes?.find((v) => v.name.toUpperCase().includes('ADX'))?.vote;
  const adxStatus: SystemEvidenceItem['status'] =
    assessment && assessment.keyMetrics.adx >= 18.5 && assessment.keyMetrics.choppiness < 55.8
      ? 'TEYİT'
      : assessment && assessment.keyMetrics.choppiness >= 60
      ? 'ÇELİŞKİ'
      : 'NÖTR';
  const adxDir: 'LONG' | 'SHORT' | 'NÖTR' =
    adxVote === 'AL'
      ? 'LONG'
      : adxVote === 'SAT'
      ? 'SHORT'
      : adxStatus === 'TEYİT'
      ? bias === 'AL'
        ? 'LONG'
        : 'SHORT'
      : 'NÖTR';

  const evidence: SystemEvidenceItem[] = [
    {
      id: 'trend_geo',
      label: 'Trend geometrisi',
      status: trendGeoStatus,
      direction: trendGeoDir,
      detail: geometryPatternLabel,
      featured: true,
      chartLayer: 'trendlines',
    },
    {
      id: 'bos',
      label: 'Yapı kırılımı',
      status: bosStatus,
      direction: toDir(structureForecast.predictedDirection),
      detail: `${structureForecast.headline} — ${structureForecast.explanation}`,
      featured: true,
      chartLayer: 'trendlines',
    },
    {
      id: 'htf',
      label: 'Çok ölçek',
      status: htfStatus,
      direction: statusToDir(htfStatus),
      detail: assessment?.htfAlignmentLabel || '4H / 1D zaman dilimi kontrolü',
      featured: true,
    },
    {
      id: 'pattern',
      label: 'Mum formasyonu',
      status: patStatus,
      direction: toDir(patDir),
      detail: topFormation
        ? `${topFormation.name} [${topFormation.stage} · Tahmin: ${topFormation.predictedDirection}]${
            formations.length > 1 ? ` (+${formations.length - 1} ek yapı: ${formations[1].name})` : ''
          } — ${topFormation.commentary}`
        : pat
        ? `${pat.name} (${pat.timeframe})`
        : 'Belirgin çoklu mum formasyonu yok',
      featured: true,
      chartLayer: 'patternOverlay',
    },
    {
      id: 'memory_sr',
      label: 'Para hafızası',
      status: srStatus,
      direction: srDir,
      detail: nearSupport
        ? `${supZone!.label} tepki alanında`
        : nearResistance
        ? `${resZone!.label} temas yakınında`
        : `Pivot ${formatPrice(pivot)} · Destek ${formatPrice(supZone?.mid ?? s1)}`,
      featured: true,
      chartLayer: 'supportResistance',
    },
    {
      id: 'fibonacci',
      label: 'Fibonacci',
      status: fibStatus,
      direction: statusToDir(fibStatus),
      detail: fib ? fib.summaryText : 'Belirgin Fibonacci swing aralığı bekleniyor',
      featured: true,
      chartLayer: 'fibonacci',
    },
    {
      id: 'subpanel_confluence',
      label: 'Alt Panel Bağlamı',
      status: subPanelConfluence
        ? subPanelConfluence.direction === bias
          ? 'TEYİT'
          : subPanelConfluence.direction !== 'NÖTR'
          ? 'ÇELİŞKİ'
          : 'NÖTR'
        : 'NÖTR',
      direction: toDir(subPanelConfluence?.direction),
      detail: subPanelConfluence
        ? `${subPanelConfluence.consensus} (${subPanelConfluence.alignedCount}/${subPanelConfluence.totalCount}) — ${subPanelConfluence.summary}`
        : 'Alt panel verisi bekleniyor',
      featured: false,
    },
    {
      id: 'macro_regime',
      label: 'Makro Rüzgar',
      status:
        assessment?.macroImpact?.status === 'GÜÇLENDİRİCİ'
          ? 'TEYİT'
          : assessment?.macroImpact?.status === 'VETO'
          ? 'ÇELİŞKİ'
          : 'NÖTR',
      direction: macroDir,
      detail: assessment?.macroImpact
        ? `${assessment.macroImpact.regimeTitle} · ${assessment.macroImpact.marketTone} (×${(assessment.macroImpact.multiplier ?? 1).toFixed(2)})`
        : 'Makro rejim dengede',
      featured: false,
    },
    {
      id: 'tdi',
      label: 'TDI Pro (VB)',
      status: dirStatus(tdiDir),
      direction: toDir(tdiDir),
      detail: assessment?.tdiPro
        ? `PL ${assessment.tdiPro.currentPl.toFixed(1)} vs TSL ${assessment.tdiPro.currentTsl.toFixed(1)} (${assessment.tdiPro.stateLabel})`
        : '—',
      featured: false,
    },
    {
      id: 'early_pulse',
      label: 'Öncü Motor',
      status: dirStatus(epDir),
      direction: toDir(epDir),
      detail: assessment?.earlyPulse?.phase || 'DENGE',
      featured: false,
    },
    {
      id: 'obv_cvd',
      label: 'OBV / CVD Akışı',
      status: dirStatus(obvDir),
      direction: toDir(obvDir),
      detail: `OBV ${assessment?.keyMetrics.obvSlope ?? 'FLAT'} · RVOL ${assessment?.keyMetrics.rvol.toFixed(2) ?? '1.00'}×`,
      featured: false,
    },
    {
      id: 'bub3',
      label: 'BUB3 Dip/Tepe',
      status: dirStatus(bubDir),
      direction: toDir(bubDir),
      detail: assessment ? `${assessment.bub3.stateLabel} (${assessment.bub3.currentValue})` : '—',
      featured: false,
    },
    {
      id: 'adx_regime',
      label: 'ADX & Chop Rejimi',
      status: adxStatus,
      direction: adxDir,
      detail: assessment
        ? `ADX ${assessment.keyMetrics.adx.toFixed(1)} · CHOP ${assessment.keyMetrics.choppiness.toFixed(1)}`
        : '—',
      featured: false,
    },
    {
      id: 'macd',
      label: 'MACD İvmesi',
      status: dirStatus(macdDir),
      direction: toDir(macdDir),
      detail: `Histogram ${assessment?.keyMetrics.macdHistDir ?? 'FLAT'}`,
      featured: false,
    },
    {
      id: 'div_macro',
      label: '5P RSI Diverjans',
      status: divDir ? dirStatus(divDir) : 'NÖTR',
      direction: toDir(divDir),
      detail: assessment?.keyMetrics.rsiDivergence5P?.detail || 'Onaylı 5P uyumsuzluk yok',
      featured: false,
    },
  ];

  const confirmCount = evidence.filter((e) => e.status === 'TEYİT').length;
  const conflictCount = evidence.filter((e) => e.status === 'ÇELİŞKİ').length;
  const neutralCount = evidence.filter((e) => e.status === 'NÖTR').length;

  return {
    lookbackBars,
    geometryPatternLabel,
    fib,
    trendlines,
    srZones,
    mtfSharedSrAlerts: mtfSharedSrAlerts.length > 0 ? mtfSharedSrAlerts : undefined,
    structureForecast,
    formations,
    pivotPrice: pivot,
    r1Price: r1,
    s1Price: s1,
    atrPct,
    evidence,
    confirmCount,
    conflictCount,
    neutralCount,
    subPanelConfluence: subPanelConfluence ?? undefined,
  };
}

/**
 * Lightweight, strictly causal formation detector for closed-candle slices.
 * Caller passes candles ending at the evaluated closed bar (no future candles).
 */
export function evaluateClosedBarFormationsSnapshot(
  candles: Candle[],
  timeframe: Timeframe,
  precomputedAtr?: Float64Array,
  lookbackBars = 180
): MultiCandleFormation[] {
  const n = candles.length;
  if (n < 35) return [];
  const win = Math.min(lookbackBars, n);
  const startIdx = Math.max(0, n - win);
  let atr = precomputedAtr;
  if (!atr || atr.length !== n) {
    const arr = candlesToArrays(candles);
    atr = calcATR(arr.high, arr.low, arr.close, 14);
  }
  const tfSeconds = getTfSeconds(timeframe, candles);
  const { highs, lows } = findConfirmedSwings(candles, atr, startIdx, 4);
  const macroSwings = findConfirmedSwings(candles, atr, startIdx, 7);
  const wickPivots = findPreciseWickPivots(candles, atr, startIdx);
  const trendlines = fitBestTrendlines(candles, atr, wickPivots.highs, wickPivots.lows, tfSeconds);

  return detectMultiCandleFormations(
    candles,
    atr,
    highs,
    lows,
    trendlines,
    macroSwings.highs,
    macroSwings.lows,
    wickPivots.highs,
    wickPivots.lows,
    timeframe
  );
}
