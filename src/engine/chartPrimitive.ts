import { CanvasRenderingTarget2D } from 'fancy-canvas';
import {
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitivePaneRenderer,
  ISeriesPrimitivePaneView,
  Logical,
  SeriesAttachedParameter,
  SeriesPrimitivePaneViewZOrder,
  SeriesType,
  Time,
} from 'lightweight-charts';
import { AutoChartGeometry, Candle, MultiCandleFormation, OverlayConfig } from '../types/nexus';
import { formatPrice } from '../utils/format';
import {
  hitTestPatternOverlay,
  renderPatternOverlayBg,
  renderPatternOverlayFg,
} from './patternOverlay';

export interface AutoGeoPrimitiveData {
  geo: AutoChartGeometry | null;
  overlays: OverlayConfig;
  candles: Candle[];
  isDark: boolean;
  focusedEvidenceId: string | null;
  selectedFormationId?: string | null;
  ichimokuCloud?: { time: number; spanA: number; spanB: number }[];
  vectorTrendBand?: { time: number; top: number; bot: number; score: number }[];
  kernelBand?: { time: number; top: number; bot: number; slopeAtr: number }[];
}

class AutoGeoRenderer implements ISeriesPrimitivePaneRenderer {
  private readonly _layer: 'bg' | 'fg';
  private readonly _getState: () => {
    chart: IChartApi | null;
    series: ISeriesApi<SeriesType, Time> | null;
    data: AutoGeoPrimitiveData | null;
  };

  constructor(
    layer: 'bg' | 'fg',
    getState: () => {
      chart: IChartApi | null;
      series: ISeriesApi<SeriesType, Time> | null;
      data: AutoGeoPrimitiveData | null;
    }
  ) {
    this._layer = layer;
    this._getState = getState;
  }

  draw(target: CanvasRenderingTarget2D): void {
    const { chart, series, data } = this._getState();
    if (!chart || !series || !data || !data.geo || data.candles.length < 10) return;
    const { geo, overlays, candles, isDark, focusedEvidenceId, selectedFormationId } = data;
    const hasAnyOverlay = Object.values(overlays).some(Boolean);
    if (!hasAnyOverlay) return;

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const plotW = mediaSize.width;
      const plotH = mediaSize.height;
      if (plotW <= 40 || plotH <= 30) return;

      const timeScale = chart.timeScale();
      const lastIdx = candles.length - 1;
      const firstTime = candles[0]?.time;
      const refTime = candles[lastIdx]?.time;
      if (!Number.isFinite(refTime) || !Number.isFinite(firstTime)) return;
      const secPerBar =
        candles.length >= 2 ? Math.max(1, candles[lastIdx].time - candles[lastIdx - 1].time) : 3600;
      let pxPerBar = 6;
      try {
        pxPerBar = Math.max(0.5, timeScale.options().barSpacing || 6);
      } catch {
        return;
      }

      const timeToLogicalIndex = (t: number): number => {
        if (t <= firstTime) return (t - firstTime) / secPerBar;
        if (t >= refTime) return lastIdx + (t - refTime) / secPerBar;
        let lo = 0;
        let hi = lastIdx;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const mt = candles[mid].time;
          if (mt === t) return mid;
          if (mt < t) lo = mid + 1;
          else hi = mid - 1;
        }
        const i0 = Math.max(0, Math.min(lastIdx - 1, hi));
        const t0 = candles[i0].time;
        const t1 = candles[i0 + 1].time;
        const span = Math.max(1, t1 - t0);
        return i0 + (t - t0) / span;
      };

      const log0 = (() => {
        try {
          const x = timeScale.logicalToCoordinate(0 as Logical);
          return x !== null && Number.isFinite(x) ? Number(x) : null;
        } catch {
          return null;
        }
      })();
      const logLast = (() => {
        try {
          const x = timeScale.logicalToCoordinate(lastIdx as Logical);
          return x !== null && Number.isFinite(x) ? Number(x) : null;
        } catch {
          return null;
        }
      })();
      if (log0 !== null && logLast !== null && lastIdx > 0) {
        pxPerBar = Math.max(0.25, (logLast - log0) / lastIdx);
      }

      const timeToX = (t: number): number | null => {
        if (!Number.isFinite(t)) return null;
        try {
          const direct = timeScale.timeToCoordinate(t as Time);
          if (direct !== null && Number.isFinite(direct)) return Number(direct);
          const lIdx = timeToLogicalIndex(t);
          const logicalX = timeScale.logicalToCoordinate(lIdx as Logical);
          if (logicalX !== null && Number.isFinite(logicalX)) return Number(logicalX);
          if (logLast !== null) return logLast + (lIdx - lastIdx) * pxPerBar;
          if (log0 !== null) return log0 + lIdx * pxPerBar;
        } catch {
          return null;
        }
        return null;
      };

      const priceToY = (p: number): number | null => {
        if (!Number.isFinite(p)) return null;
        try {
          const y = series.priceToCoordinate(p);
          return y !== null && Number.isFinite(y) ? Number(y) : null;
        } catch {
          return null;
        }
      };

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();

      if (this._layer === 'bg') {
        // Background Layer: S/R Memory Zones + AutoFib Golden Zone + Extension Target Band
        if (overlays.supportResistance) {
          const srFocused = focusedEvidenceId === 'memory_sr';
          const boost = srFocused ? 1.65 : 1;
          const bandStartX = Math.max(8, Math.round(plotW * 0.12));

          for (const z of geo.srZones) {
            const yHigh = priceToY(z.high);
            const yLow = priceToY(z.low);
            const yMid = priceToY(z.mid);
            if (yMid === null) continue;
            const topY = yHigh !== null && yLow !== null ? Math.min(yHigh, yLow) : yMid - 7;
            const botY = yHigh !== null && yLow !== null ? Math.max(yHigh, yLow) : yMid + 7;
            if (botY < 0 || topY > plotH) continue;
            const bandH = Math.max(z.isMtfShared ? 8 : 4, botY - topY);

            if (z.isMtfShared) {
              ctx.fillStyle =
                z.kind === 'RESISTANCE'
                  ? isDark
                    ? `rgba(159, 18, 57, ${Math.min(0.45, 0.30 * boost)})`
                    : `rgba(190, 18, 60, ${Math.min(0.36, 0.24 * boost)})`
                  : isDark
                  ? `rgba(6, 95, 70, ${Math.min(0.52, 0.38 * boost)})`
                  : `rgba(4, 120, 87, ${Math.min(0.42, 0.30 * boost)})`;
              ctx.fillRect(bandStartX, topY, plotW - bandStartX, bandH);
              // Subtle darker edge borders for shared multi-TF zones
              ctx.strokeStyle =
                z.kind === 'RESISTANCE'
                  ? 'rgba(225, 29, 72, 0.50)'
                  : 'rgba(5, 150, 105, 0.62)';
              ctx.lineWidth = 1;
              ctx.strokeRect(bandStartX, topY, plotW - bandStartX, bandH);
            } else {
              ctx.fillStyle =
                z.kind === 'RESISTANCE'
                  ? `rgba(244, 63, 94, ${0.09 * boost})`
                  : z.kind === 'PIVOT'
                  ? `rgba(245, 158, 11, ${0.06 * boost})`
                  : `rgba(16, 185, 129, ${0.09 * boost})`;
              ctx.fillRect(bandStartX, topY, plotW - bandStartX, bandH);
            }
          }
        }

  if (overlays.fibonacci && geo.fib) {
          const fib = geo.fib;
          const fibFocused = focusedEvidenceId === 'fibonacci';
          const rawStartX = timeToX(fib.startTime);
          const startX = Math.max(6, Math.min(plotW - 110, rawStartX ?? Math.round(plotW * 0.12)));

          const gyTop = priceToY(fib.goldenZoneTop);
          const gyBot = priceToY(fib.goldenZoneBottom);
          if (gyTop !== null && gyBot !== null) {
            const top = Math.min(gyTop, gyBot);
            const h = Math.max(4, Math.abs(gyBot - gyTop));
            if (top + h >= 0 && top <= plotH) {
              const grad = ctx.createLinearGradient(0, top, 0, top + h);
              const edgeA = fibFocused ? 0.08 : 0.04;
              const midA = fibFocused ? 0.22 : 0.12;
              grad.addColorStop(0, `rgba(245, 158, 11, ${edgeA})`);
              grad.addColorStop(0.5, `rgba(245, 158, 11, ${midA})`);
              grad.addColorStop(1, `rgba(245, 158, 11, ${edgeA})`);
              ctx.fillStyle = grad;
              ctx.fillRect(startX, top, plotW - startX, h);
            }
          }

          // Subtle vertical gradient between EXT 1.272 and EXT 1.618
          if (fib.extensionLevels && fib.extensionLevels.length >= 2) {
            const lastExt = fib.extensionLevels[fib.extensionLevels.length - 1];
            const ey1 = priceToY(fib.extensionLevels[0].price);
            const ey2 = priceToY(lastExt.price);
            if (ey1 !== null && ey2 !== null) {
              const top = Math.min(ey1, ey2);
              const h = Math.max(3, Math.abs(ey2 - ey1));
              if (top + h >= 0 && top <= plotH) {
                const extGrad = ctx.createLinearGradient(0, top, 0, top + h);
                extGrad.addColorStop(0, `rgba(168, 85, 247, ${fibFocused ? 0.14 : 0.07})`);
                extGrad.addColorStop(1, `rgba(168, 85, 247, ${fibFocused ? 0.05 : 0.02})`);
                ctx.fillStyle = extGrad;
                ctx.fillRect(startX, top, plotW - startX, h);
              }
            }
          }
        }

        if ((overlays.ichimoku || overlays.nqIchimokuFusion) && data.ichimokuCloud && data.ichimokuCloud.length > 2) {
          const cloud = data.ichimokuCloud;
          for (let i = 1; i < cloud.length; i++) {
            const p0 = cloud[i - 1];
            const p1 = cloud[i];
            if (!Number.isFinite(p0.spanA) || !Number.isFinite(p0.spanB) || !Number.isFinite(p1.spanA) || !Number.isFinite(p1.spanB)) {
              continue;
            }
            const x0 = timeToX(p0.time);
            const x1 = timeToX(p1.time);
            const ya0 = priceToY(p0.spanA);
            const yb0 = priceToY(p0.spanB);
            const ya1 = priceToY(p1.spanA);
            const yb1 = priceToY(p1.spanB);
            if (x0 === null || x1 === null || ya0 === null || yb0 === null || ya1 === null || yb1 === null) continue;
            const isBull = (p0.spanA + p1.spanA) * 0.5 >= (p0.spanB + p1.spanB) * 0.5;
            ctx.fillStyle = isBull
              ? overlays.nqIchimokuFusion
                ? 'rgba(16, 185, 129, 0.11)'
                : 'rgba(16, 185, 129, 0.07)'
              : overlays.nqIchimokuFusion
              ? 'rgba(244, 63, 94, 0.11)'
              : 'rgba(244, 63, 94, 0.07)';
            ctx.beginPath();
            ctx.moveTo(x0, ya0);
            ctx.lineTo(x1, ya1);
            ctx.lineTo(x1, yb1);
            ctx.lineTo(x0, yb0);
            ctx.closePath();
            ctx.fill();
          }
        }

        if (overlays.nqVectorTrend && data.vectorTrendBand && data.vectorTrendBand.length > 2) {
          const vb = data.vectorTrendBand;
          for (let i = 1; i < vb.length; i++) {
            const p0 = vb[i - 1];
            const p1 = vb[i];
            const x0 = timeToX(p0.time);
            const x1 = timeToX(p1.time);
            const yt0 = priceToY(p0.top);
            const yb0 = priceToY(p0.bot);
            const yt1 = priceToY(p1.top);
            const yb1 = priceToY(p1.bot);
            if (x0 === null || x1 === null || yt0 === null || yb0 === null || yt1 === null || yb1 === null) continue;
            const sMid = (p0.score + p1.score) * 0.5;
            ctx.fillStyle =
              sMid >= 0.18
                ? 'rgba(16, 185, 129, 0.12)'
                : sMid <= -0.18
                ? 'rgba(244, 63, 94, 0.12)'
                : 'rgba(168, 85, 247, 0.09)';
            ctx.beginPath();
            ctx.moveTo(x0, yt0);
            ctx.lineTo(x1, yt1);
            ctx.lineTo(x1, yb1);
            ctx.lineTo(x0, yb0);
            ctx.closePath();
            ctx.fill();
          }
        }

        if (overlays.nqKernelFusion && data.kernelBand && data.kernelBand.length > 2) {
          const kb = data.kernelBand;
          for (let i = 1; i < kb.length; i++) {
            const p0 = kb[i - 1];
            const p1 = kb[i];
            const x0 = timeToX(p0.time);
            const x1 = timeToX(p1.time);
            const yt0 = priceToY(p0.top);
            const yb0 = priceToY(p0.bot);
            const yt1 = priceToY(p1.top);
            const yb1 = priceToY(p1.bot);
            if (x0 === null || x1 === null || yt0 === null || yb0 === null || yt1 === null || yb1 === null) continue;
            const sl = (p0.slopeAtr + p1.slopeAtr) * 0.5;
            ctx.fillStyle =
              sl >= 0.08
                ? 'rgba(56, 189, 248, 0.07)'
                : sl <= -0.08
                ? 'rgba(244, 63, 94, 0.06)'
                : 'rgba(148, 163, 184, 0.05)';
            ctx.beginPath();
            ctx.moveTo(x0, yt0);
            ctx.lineTo(x1, yt1);
            ctx.lineTo(x1, yb1);
            ctx.lineTo(x0, yb0);
            ctx.closePath();
            ctx.fill();
          }
        }

        if (overlays.patternOverlay && geo.formations && geo.formations.length > 0) {
          renderPatternOverlayBg(
            ctx,
            { plotW, plotH, isDark, timeToX, priceToY },
            geo.formations,
            selectedFormationId,
            focusedEvidenceId
          );
        }

        ctx.restore();
        return;
      }

      // Foreground Layer: Hairline Geometry, Diagonal Fib Leg, Clipped Trendlines & Non-Overlapping Labels
      const usedLabelYs: number[] = [];
      const reserveLabelY = (rawY: number, minGap = 15): number | null => {
        if (rawY < 13 || rawY > plotH - 8) return null;
        const overlaps = (cand: number) => usedLabelYs.some((y) => Math.abs(y - cand) < minGap);
        if (!overlaps(rawY)) {
          usedLabelYs.push(rawY);
          return rawY;
        }
        for (const delta of [-14, 14, -24, 24]) {
          const shifted = rawY + delta;
          if (shifted >= 13 && shifted <= plotH - 8 && !overlaps(shifted)) {
            usedLabelYs.push(shifted);
            return shifted;
          }
        }
        return null;
      };

      const clipSegmentToRect = (
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        minX: number,
        minY: number,
        maxX: number,
        maxY: number
      ): { x1: number; y1: number; x2: number; y2: number } | null => {
        const dx = x2 - x1;
        const dy = y2 - y1;
        let t0 = 0;
        let t1 = 1;
        const p = [-dx, dx, -dy, dy];
        const q = [x1 - minX, maxX - x1, y1 - minY, maxY - y1];
        for (let i = 0; i < 4; i++) {
          if (Math.abs(p[i]) < 1e-9) {
            if (q[i] < 0) return null;
          } else {
            const t = q[i] / p[i];
            if (p[i] < 0) {
              if (t > t1) return null;
              if (t > t0) t0 = t;
            } else {
              if (t < t0) return null;
              if (t < t1) t1 = t;
            }
          }
        }
        if (t0 > t1) return null;
        return {
          x1: x1 + t0 * dx,
          y1: y1 + t0 * dy,
          x2: x1 + t1 * dx,
          y2: y1 + t1 * dy,
        };
      };

      ctx.font = "600 10px 'JetBrains Mono', monospace";
      ctx.textBaseline = 'middle';

      // 1. Support / Resistance / Pivot Hairline Midlines & Labels
      if (overlays.supportResistance) {
        const srFocused = focusedEvidenceId === 'memory_sr';
        const bandStartX = Math.max(8, Math.round(plotW * 0.12));

        for (const z of geo.srZones) {
          const yMid = priceToY(z.mid);
          if (yMid === null || yMid < 2 || yMid > plotH - 2) continue;

          const isShared = Boolean(z.isMtfShared);
          const strokeColor =
            z.kind === 'RESISTANCE'
              ? isShared
                ? isDark
                  ? 'rgba(251, 113, 133, 0.96)'
                  : 'rgba(190, 18, 60, 0.95)'
                : isDark
                ? 'rgba(251, 113, 133, 0.72)'
                : 'rgba(225, 29, 72, 0.72)'
              : z.kind === 'PIVOT'
              ? isDark
                ? 'rgba(251, 191, 36, 0.65)'
                : 'rgba(217, 119, 6, 0.68)'
              : isShared
              ? isDark
                ? 'rgba(52, 211, 153, 0.98)'
                : 'rgba(4, 120, 87, 0.96)'
              : isDark
              ? 'rgba(52, 211, 153, 0.74)'
              : 'rgba(5, 150, 105, 0.74)';

          ctx.save();
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = isShared ? (srFocused ? 2.4 : 1.9) : srFocused ? 1.2 : 0.85;
          ctx.setLineDash(isShared ? [] : [3, 3]);
          ctx.beginPath();
          ctx.moveTo(bandStartX, yMid);
          ctx.lineTo(plotW, yMid);
          ctx.stroke();
          ctx.restore();

          const lblY = reserveLabelY(yMid - (isShared ? 9 : 8));
          if (lblY !== null) {
            ctx.save();
            const displayLabel = isShared && z.mtfWarningText
              ? `${z.mtfWarningText} · ${formatPrice(z.mid)}`
              : z.label;
            ctx.font = isShared
              ? "700 10.5px 'JetBrains Mono', monospace"
              : "600 10px 'JetBrains Mono', monospace";
            const textW = ctx.measureText(displayLabel).width;
            const drawX = Math.min(bandStartX + 4, Math.max(8, plotW - textW - 14));
            if (isShared) {
              ctx.fillStyle =
                z.kind === 'RESISTANCE'
                  ? isDark
                    ? 'rgba(136, 19, 55, 0.92)'
                    : 'rgba(190, 18, 60, 0.92)'
                  : isDark
                  ? 'rgba(6, 78, 59, 0.94)'
                  : 'rgba(4, 120, 87, 0.94)';
              ctx.fillRect(drawX - 4, lblY - 8, Math.min(textW + 8, plotW - drawX), 16);
              ctx.strokeStyle =
                z.kind === 'RESISTANCE' ? 'rgba(251, 113, 133, 0.7)' : 'rgba(52, 211, 153, 0.75)';
              ctx.lineWidth = 1;
              ctx.strokeRect(drawX - 4, lblY - 8, Math.min(textW + 8, plotW - drawX), 16);
              ctx.fillStyle = '#ffffff';
            } else {
              ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.80)' : 'rgba(255, 255, 255, 0.86)';
              ctx.fillRect(drawX - 3, lblY - 7, Math.min(textW + 6, plotW - drawX), 14);
              ctx.fillStyle = strokeColor;
            }
            ctx.fillText(displayLabel, drawX, lblY);
            ctx.restore();
          }
        }
      }

      // 2. AutoFib Retracements + Extensions + Diagonal Anchor Leg & Pivot Rings
      if (overlays.fibonacci && geo.fib) {
        const fib = geo.fib;
        const fibFocused = focusedEvidenceId === 'fibonacci';
        const rawStartX = timeToX(fib.startTime);
        const startX = Math.max(6, Math.min(plotW - 120, rawStartX ?? Math.round(plotW * 0.12)));

        const hx = timeToX(fib.anchorHigh.time);
        const hy = priceToY(fib.anchorHigh.price);
        const lx = timeToX(fib.anchorLow.time);
        const ly = priceToY(fib.anchorLow.price);
        if (hx !== null && hy !== null && lx !== null && ly !== null) {
          const clippedLeg = clipSegmentToRect(hx, hy, lx, ly, 0, 2, plotW, plotH - 2);
          if (clippedLeg) {
            ctx.save();
            ctx.strokeStyle = isDark ? 'rgba(245, 158, 11, 0.45)' : 'rgba(217, 119, 6, 0.48)';
            ctx.lineWidth = fibFocused ? 1.15 : 0.9;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(clippedLeg.x1, clippedLeg.y1);
            ctx.lineTo(clippedLeg.x2, clippedLeg.y2);
            ctx.stroke();
            ctx.restore();
          }
          // Dual-ring pivot markers at true Fib High / Low anchors
          for (const [ax, ay, ringColor] of [
            [hx, hy, isDark ? 'rgba(244, 63, 94, 0.85)' : 'rgba(225, 29, 72, 0.85)'],
            [lx, ly, isDark ? 'rgba(16, 185, 129, 0.85)' : 'rgba(5, 150, 105, 0.85)'],
          ] as [number, number, string][]) {
            if (ax >= 2 && ax <= plotW - 2 && ay >= 4 && ay <= plotH - 4) {
              ctx.save();
              ctx.strokeStyle = ringColor;
              ctx.lineWidth = 1.25;
              ctx.beginPath();
              ctx.arc(ax, ay, 4.2, 0, Math.PI * 2);
              ctx.stroke();
              ctx.fillStyle = ringColor;
              ctx.beginPath();
              ctx.arc(ax, ay, 1.8, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }
        }

        const nearestPrice = fib.nearestLevel && fib.distanceAtr <= 1.2 ? fib.nearestLevel.price : null;
        const allFibLevels = [...fib.levels, ...(fib.extensionLevels || [])];
        for (const lv of allFibLevels) {
          const y = priceToY(lv.price);
          if (y === null || y < 3 || y > plotH - 3) continue;

          const isAnchor = !lv.isExtension && (lv.ratio === 0 || lv.ratio === 1);
          const isNearest = nearestPrice !== null && Math.abs(lv.price - nearestPrice) < 1e-9;
          const lineColor = lv.isExtension
            ? isDark
              ? 'rgba(192, 132, 252, 0.82)'
              : 'rgba(147, 51, 234, 0.82)'
            : lv.isGolden
            ? isDark
              ? 'rgba(251, 191, 36, 0.88)'
              : 'rgba(217, 119, 6, 0.88)'
            : isAnchor
            ? isDark
              ? 'rgba(148, 163, 184, 0.40)'
              : 'rgba(100, 116, 139, 0.44)'
            : isDark
            ? 'rgba(56, 189, 248, 0.65)'
            : 'rgba(2, 132, 199, 0.65)';

          ctx.save();
          ctx.strokeStyle = lineColor;
          ctx.lineWidth = isNearest ? 1.4 : lv.isGolden ? (fibFocused ? 1.25 : 1.05) : 0.8;
          ctx.setLineDash(isNearest ? [] : isAnchor ? [2, 4] : lv.isExtension ? [5, 3] : [4, 3]);
          ctx.beginPath();
          ctx.moveTo(startX, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.restore();

          if (!isAnchor) {
            const mtfTag =
              lv.confluentTfs && lv.confluentTfs.length > 0
                ? ` [${lv.confluentTfs.join('·')} UYUM]`
                : '';
            const labelText = `${isNearest ? '★ ' : ''}${lv.label} ${formatPrice(lv.price)}${mtfTag}`;
            const lblY = reserveLabelY(y - 7);
            if (lblY !== null) {
              const tw = ctx.measureText(labelText).width;
              const lxPos = lv.isExtension
                ? Math.max(8, plotW - tw - 12)
                : Math.max(8, Math.min(startX + 4, plotW - tw - 12));
              ctx.fillStyle = isNearest
                ? isDark
                  ? 'rgba(15, 23, 42, 0.92)'
                  : 'rgba(255, 251, 235, 0.95)'
                : isDark
                ? 'rgba(11, 16, 27, 0.80)'
                : 'rgba(255, 255, 255, 0.88)';
              ctx.fillRect(lxPos - 3, lblY - 7, tw + 6, 14);
              ctx.fillStyle = lineColor;
              ctx.fillText(labelText, lxPos, lblY);
            }
          }
        }

        // Second mini-pass for subtle 0% / 100% anchor tags so golden/mid retracement labels retain priority
        for (const lv of fib.levels) {
          if (lv.ratio !== 0 && lv.ratio !== 1) continue;
          const y = priceToY(lv.price);
          if (y === null || y < 10 || y > plotH - 10) continue;
          const labelText = `${lv.label} ${formatPrice(lv.price)}`;
          const lblY = reserveLabelY(y - 7);
          if (lblY !== null) {
            const tw = ctx.measureText(labelText).width;
            const lxPos = Math.max(8, Math.min(startX + 4, plotW - tw - 12));
            ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.72)' : 'rgba(255, 255, 255, 0.80)';
            ctx.fillRect(lxPos - 3, lblY - 7, tw + 6, 14);
            ctx.fillStyle = fibFocused
              ? isDark
                ? 'rgba(226, 232, 240, 0.85)'
                : 'rgba(51, 65, 85, 0.88)'
              : isDark
              ? 'rgba(148, 163, 184, 0.62)'
              : 'rgba(100, 116, 139, 0.68)';
            ctx.fillText(labelText, lxPos, lblY);
          }
        }
      }

      // 3. Swing Trendlines (Clipped Strictly Inside Plot Bounds + Clean Broken Styling)
      if (overlays.trendlines) {
        const trendFocused = focusedEvidenceId === 'trend_geo' || focusedEvidenceId === 'bos';
        for (const tl of geo.trendlines) {
          const x1 = timeToX(tl.p1.time);
          const y1 = priceToY(tl.p1.price);
          const x2 = timeToX(tl.p2.time);
          const y2 = priceToY(tl.p2.price);
          const xEnd = timeToX(tl.projectedEndTime);
          let yEnd = priceToY(tl.projectedEndPrice);

          if (x1 !== null && y1 !== null && x2 !== null && y2 !== null && xEnd !== null && Math.abs(x2 - x1) > 1) {
            yEnd = y1 + ((y2 - y1) / (x2 - x1)) * (xEnd - x1);
          }

          if (x1 === null || y1 === null || xEnd === null || yEnd === null) continue;

          const clipped = clipSegmentToRect(x1, y1, xEnd, yEnd, 2, 3, plotW - 2, plotH - 3);
          if (!clipped) continue;
          const visibleLen = Math.hypot(clipped.x2 - clipped.x1, clipped.y2 - clipped.y1);
          if (visibleLen < 12) continue;

          ctx.save();
          ctx.strokeStyle = tl.color;
          ctx.lineWidth = trendFocused ? 1.3 : 0.95;
          ctx.globalAlpha = tl.broken ? (trendFocused ? 0.86 : 0.68) : trendFocused ? 0.95 : 0.80;
          if (tl.broken) {
            ctx.setLineDash([5, 4]);
          }
          ctx.beginPath();
          ctx.moveTo(clipped.x1, clipped.y1);
          ctx.lineTo(clipped.x2, clipped.y2);
          ctx.stroke();
          ctx.restore();

          for (const [ax, ay] of [
            [x1, y1],
            [x2, y2],
          ]) {
            if (ax !== null && ay !== null && ax >= 2 && ax <= plotW - 2 && ay >= 4 && ay <= plotH - 4) {
              ctx.save();
              ctx.fillStyle = tl.color;
              ctx.globalAlpha = trendFocused ? 0.94 : 0.78;
              ctx.beginPath();
              ctx.arc(ax, ay, trendFocused ? 2.4 : 1.7, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }

          const labelAnchorX = clipped.x1 * 0.38 + clipped.x2 * 0.62;
          const labelAnchorY = clipped.y1 * 0.38 + clipped.y2 * 0.62;
          const lblY = reserveLabelY(labelAnchorY + (tl.kind === 'RESISTANCE' ? -10 : 10));
          if (lblY !== null && labelAnchorX > 12 && labelAnchorX < plotW - 20) {
            ctx.save();
            ctx.font = "500 9px 'JetBrains Mono', monospace";
            const tw = ctx.measureText(tl.label).width;
            const drawX = Math.max(8, Math.min(plotW - tw - 14, labelAnchorX - tw / 2));
            ctx.globalAlpha = trendFocused ? 0.92 : 0.78;
            ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.78)' : 'rgba(255, 255, 255, 0.84)';
            ctx.fillRect(drawX - 3, lblY - 6, tw + 6, 12);
            ctx.fillStyle = tl.color;
            ctx.fillText(tl.label, drawX, lblY);
            ctx.restore();
          }
        }
      }

      // 4. Dedicated PatternOverlay Layer (Multi-Candle & Structural Formation Hairlines)
      if (overlays.patternOverlay && geo.formations && geo.formations.length > 0) {
        renderPatternOverlayFg(
          ctx,
          { plotW, plotH, isDark, timeToX, priceToY },
          geo.formations,
          selectedFormationId,
          focusedEvidenceId,
          reserveLabelY
        );
      }

      ctx.restore();
    });
  }
}

class AutoGeoPaneView implements ISeriesPrimitivePaneView {
  private readonly _zOrder: SeriesPrimitivePaneViewZOrder;
  private readonly _renderer: AutoGeoRenderer;

  constructor(
    zOrder: SeriesPrimitivePaneViewZOrder,
    getState: () => {
      chart: IChartApi | null;
      series: ISeriesApi<SeriesType, Time> | null;
      data: AutoGeoPrimitiveData | null;
    }
  ) {
    this._zOrder = zOrder;
    this._renderer = new AutoGeoRenderer(zOrder === 'bottom' ? 'bg' : 'fg', getState);
  }

  zOrder(): SeriesPrimitivePaneViewZOrder {
    return this._zOrder;
  }

  renderer(): ISeriesPrimitivePaneRenderer | null {
    return this._renderer;
  }
}

export class NexusAutoGeoPrimitive implements ISeriesPrimitive<Time> {
  private _chart: IChartApi | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private _data: AutoGeoPrimitiveData | null = null;
  private readonly _paneViews: readonly ISeriesPrimitivePaneView[];

  constructor() {
    const getState = () => ({
      chart: this._chart,
      series: this._series,
      data: this._data,
    });
    this._paneViews = [
      new AutoGeoPaneView('bottom', getState),
      new AutoGeoPaneView('normal', getState),
    ];
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this._chart = param.chart as IChartApi;
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;
    this._requestUpdate();
  }

  detached(): void {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
  }

  paneViews(): readonly ISeriesPrimitivePaneView[] {
    return this._paneViews;
  }

  setData(next: AutoGeoPrimitiveData): void {
    this._data = next;
    this._requestUpdate?.();
  }

  hitTestPattern(clickX: number, clickY: number): MultiCandleFormation | null {
    if (!this._chart || !this._series || !this._data?.geo || !this._data.overlays.patternOverlay) {
      return null;
    }
    const { candles, geo, isDark, selectedFormationId } = this._data;
    if (candles.length < 10 || !geo.formations || geo.formations.length === 0) return null;

    const timeScale = this._chart.timeScale();
    const lastIdx = candles.length - 1;
    const firstTime = candles[0]?.time;
    const refTime = candles[lastIdx]?.time;
    if (!Number.isFinite(refTime) || !Number.isFinite(firstTime)) return null;
    const secPerBar =
      candles.length >= 2 ? Math.max(1, candles[lastIdx].time - candles[lastIdx - 1].time) : 3600;
    let pxPerBar = 6;
    try {
      pxPerBar = Math.max(0.5, timeScale.options().barSpacing || 6);
    } catch {
      return null;
    }

    const timeToLogicalIndex = (t: number): number => {
      if (t <= firstTime) return (t - firstTime) / secPerBar;
      if (t >= refTime) return lastIdx + (t - refTime) / secPerBar;
      let lo = 0;
      let hi = lastIdx;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const mt = candles[mid].time;
        if (mt === t) return mid;
        if (mt < t) lo = mid + 1;
        else hi = mid - 1;
      }
      const i0 = Math.max(0, Math.min(lastIdx - 1, hi));
      const span = Math.max(1, candles[i0 + 1].time - candles[i0].time);
      return i0 + (t - candles[i0].time) / span;
    };

    const logLast = (() => {
      try {
        const x = timeScale.logicalToCoordinate(lastIdx as Logical);
        return x !== null && Number.isFinite(x) ? Number(x) : null;
      } catch {
        return null;
      }
    })();

    const timeToX = (t: number): number | null => {
      if (!Number.isFinite(t)) return null;
      try {
        const direct = timeScale.timeToCoordinate(t as Time);
        if (direct !== null && Number.isFinite(direct)) return Number(direct);
        const lIdx = timeToLogicalIndex(t);
        const logicalX = timeScale.logicalToCoordinate(lIdx as Logical);
        if (logicalX !== null && Number.isFinite(logicalX)) return Number(logicalX);
        if (logLast !== null) return logLast + (lIdx - lastIdx) * pxPerBar;
      } catch {
        return null;
      }
      return null;
    };
    const priceToY = (p: number): number | null => {
      if (!Number.isFinite(p) || !this._series) return null;
      try {
        const y = this._series.priceToCoordinate(p);
        return y !== null && Number.isFinite(y) ? Number(y) : null;
      } catch {
        return null;
      }
    };

    return hitTestPatternOverlay(
      clickX,
      clickY,
      { plotW: 1200, plotH: 600, isDark, timeToX, priceToY },
      geo.formations,
      selectedFormationId
    );
  }
}
