import { CanvasRenderingTarget2D } from 'fancy-canvas';
import {
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitivePaneRenderer,
  ISeriesPrimitivePaneView,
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
      const refTime = candles[lastIdx]?.time;
      if (!Number.isFinite(refTime)) return;
      let refXRaw: number | null = null;
      let pxPerBar = 6;
      try {
        const raw = timeScale.timeToCoordinate(refTime as Time);
        refXRaw = raw !== null ? Number(raw) : null;
        pxPerBar = timeScale.options().barSpacing || 6;
      } catch {
        return;
      }
      const secPerBar =
        candles.length >= 2 ? Math.max(1, candles[lastIdx].time - candles[lastIdx - 1].time) : 3600;

      if (candles.length >= 2) {
        const idxA = Math.max(0, candles.length - 25);
        try {
          const xA = timeScale.timeToCoordinate(candles[idxA].time as Time);
          const xB = refXRaw;
          if (xA !== null && xB !== null && Number.isFinite(xA) && Number.isFinite(xB) && lastIdx > idxA) {
            pxPerBar = Math.max(0.5, (Number(xB) - Number(xA)) / (lastIdx - idxA));
          }
        } catch {
          // ignore transient timeScale errors
        }
      }
      const refX = refXRaw !== null && Number.isFinite(refXRaw) ? Number(refXRaw) : null;

      const timeToX = (t: number): number | null => {
        if (!Number.isFinite(t)) return null;
        try {
          const direct = timeScale.timeToCoordinate(t as Time);
          if (direct !== null && Number.isFinite(direct)) return Number(direct);
        } catch {
          return null;
        }
        if (refX !== null) {
          return refX + ((t - refTime) / secPerBar) * pxPerBar;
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

            ctx.fillStyle =
              z.kind === 'RESISTANCE'
                ? `rgba(244, 63, 94, ${0.09 * boost})`
                : z.kind === 'PIVOT'
                ? `rgba(245, 158, 11, ${0.06 * boost})`
                : `rgba(16, 185, 129, ${0.09 * boost})`;
            ctx.fillRect(bandStartX, topY, plotW - bandStartX, Math.max(4, botY - topY));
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
            const h = Math.max(3, Math.abs(gyBot - gyTop));
            if (top + h >= 0 && top <= plotH) {
              ctx.fillStyle = fibFocused ? 'rgba(245, 158, 11, 0.16)' : 'rgba(245, 158, 11, 0.08)';
              ctx.fillRect(startX, top, plotW - startX, h);
            }
          }

          // Subtle shading between EXT 1.272 and EXT 1.618
          if (fib.extensionLevels && fib.extensionLevels.length >= 2) {
            const ey1 = priceToY(fib.extensionLevels[0].price);
            const ey2 = priceToY(fib.extensionLevels[1].price);
            if (ey1 !== null && ey2 !== null) {
              const top = Math.min(ey1, ey2);
              const h = Math.max(2, Math.abs(ey2 - ey1));
              if (top + h >= 0 && top <= plotH) {
                ctx.fillStyle = fibFocused ? 'rgba(168, 85, 247, 0.12)' : 'rgba(168, 85, 247, 0.055)';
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

      // Foreground Layer: Hairline Geometry, Diagonal Fib Leg, Thin Trendlines & Non-Overlapping Labels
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

      ctx.font = "600 10px 'JetBrains Mono', monospace";
      ctx.textBaseline = 'middle';

      // 1. Support / Resistance / Pivot Hairline Midlines & Labels
      if (overlays.supportResistance) {
        const srFocused = focusedEvidenceId === 'memory_sr';
        const bandStartX = Math.max(8, Math.round(plotW * 0.12));

        for (const z of geo.srZones) {
          const yMid = priceToY(z.mid);
          if (yMid === null || yMid < 2 || yMid > plotH - 2) continue;

          const strokeColor =
            z.kind === 'RESISTANCE'
              ? isDark
                ? 'rgba(251, 113, 133, 0.72)'
                : 'rgba(225, 29, 72, 0.72)'
              : z.kind === 'PIVOT'
              ? isDark
                ? 'rgba(251, 191, 36, 0.65)'
                : 'rgba(217, 119, 6, 0.68)'
              : isDark
              ? 'rgba(52, 211, 153, 0.74)'
              : 'rgba(5, 150, 105, 0.74)';

          ctx.save();
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = srFocused ? 1.2 : 0.85;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(bandStartX, yMid);
          ctx.lineTo(plotW, yMid);
          ctx.stroke();
          ctx.restore();

          const lblY = reserveLabelY(yMid - 8);
          if (lblY !== null) {
            ctx.save();
            const textW = ctx.measureText(z.label).width;
            const drawX = Math.min(bandStartX + 4, Math.max(8, plotW - textW - 14));
            ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.80)' : 'rgba(255, 255, 255, 0.86)';
            ctx.fillRect(drawX - 3, lblY - 7, Math.min(textW + 6, plotW - drawX), 14);
            ctx.fillStyle = strokeColor;
            ctx.fillText(z.label, drawX, lblY);
            ctx.restore();
          }
        }
      }

      // 2. AutoFib Retracements + Extensions + Diagonal Anchor Leg (Thin Hairlines)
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
          ctx.save();
          ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.42)' : 'rgba(71, 85, 105, 0.42)';
          ctx.lineWidth = 0.85;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(hx, hy);
          ctx.lineTo(lx, ly);
          ctx.stroke();
          ctx.restore();
        }

        const allFibLevels = [...fib.levels, ...(fib.extensionLevels || [])];
        for (const lv of allFibLevels) {
          const y = priceToY(lv.price);
          if (y === null || y < 3 || y > plotH - 3) continue;

          const isAnchor = !lv.isExtension && (lv.ratio === 0 || lv.ratio === 1);
          const lineColor = lv.isExtension
            ? isDark
              ? 'rgba(192, 132, 252, 0.78)'
              : 'rgba(147, 51, 234, 0.78)'
            : lv.isGolden
            ? isDark
              ? 'rgba(251, 191, 36, 0.82)'
              : 'rgba(217, 119, 6, 0.82)'
            : isAnchor
            ? isDark
              ? 'rgba(148, 163, 184, 0.36)'
              : 'rgba(100, 116, 139, 0.40)'
            : isDark
            ? 'rgba(56, 189, 248, 0.60)'
            : 'rgba(2, 132, 199, 0.60)';

          ctx.save();
          ctx.strokeStyle = lineColor;
          ctx.lineWidth = lv.isGolden ? (fibFocused ? 1.25 : 1.0) : 0.8;
          ctx.setLineDash(isAnchor ? [2, 4] : lv.isExtension ? [5, 3] : [4, 3]);
          ctx.beginPath();
          ctx.moveTo(startX, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.restore();

          if (!isAnchor) {
            const labelText = `${lv.label} ${formatPrice(lv.price)}`;
            const lblY = reserveLabelY(y - 7);
            if (lblY !== null) {
              const tw = ctx.measureText(labelText).width;
              const lxPos = lv.isExtension
                ? Math.max(8, plotW - tw - 12)
                : Math.max(8, Math.min(startX + 4, plotW - tw - 12));
              ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.80)' : 'rgba(255, 255, 255, 0.88)';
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

      // 3. Swing Trendlines & Formation Hairlines (Refined Ultra-Thin Clutter-Free Aesthetic)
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

          ctx.save();
          ctx.strokeStyle = tl.color;
          ctx.lineWidth = trendFocused ? 1.1 : 0.75;
          ctx.globalAlpha = trendFocused ? 0.92 : 0.74;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(xEnd, yEnd);
          ctx.stroke();
          ctx.restore();

          for (const [ax, ay] of [
            [x1, y1],
            [x2, y2],
          ]) {
            if (ax !== null && ay !== null && ax >= 0 && ax <= plotW && ay >= 3 && ay <= plotH - 3) {
              ctx.save();
              ctx.fillStyle = tl.color;
              ctx.globalAlpha = trendFocused ? 0.92 : 0.75;
              ctx.beginPath();
              ctx.arc(ax, ay, trendFocused ? 2.2 : 1.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }

          const midX = x2 !== null ? (x2 + xEnd) / 2 : (x1 + xEnd) / 2;
          const midY = y2 !== null ? (y2 + yEnd) / 2 : (y1 + yEnd) / 2;
          const lblY = reserveLabelY(midY + (tl.kind === 'RESISTANCE' ? -10 : 10));
          if (lblY !== null && midX > 12) {
            ctx.save();
            ctx.font = "500 9px 'JetBrains Mono', monospace";
            const tw = ctx.measureText(tl.label).width;
            const drawX = Math.max(8, Math.min(plotW - tw - 14, midX - tw / 2));
            ctx.globalAlpha = trendFocused ? 0.9 : 0.72;
            ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.72)' : 'rgba(255, 255, 255, 0.80)';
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
    const refTime = candles[lastIdx]?.time;
    if (!Number.isFinite(refTime)) return null;
    let refXRaw: number | null = null;
    let pxPerBar = 6;
    try {
      const raw = timeScale.timeToCoordinate(refTime as Time);
      refXRaw = raw !== null ? Number(raw) : null;
      pxPerBar = timeScale.options().barSpacing || 6;
    } catch {
      return null;
    }
    const secPerBar =
      candles.length >= 2 ? Math.max(1, candles[lastIdx].time - candles[lastIdx - 1].time) : 3600;
    if (candles.length >= 2) {
      const idxA = Math.max(0, candles.length - 25);
      try {
        const xA = timeScale.timeToCoordinate(candles[idxA].time as Time);
        if (xA !== null && refXRaw !== null && Number.isFinite(xA) && Number.isFinite(refXRaw) && lastIdx > idxA) {
          pxPerBar = Math.max(0.5, (Number(refXRaw) - Number(xA)) / (lastIdx - idxA));
        }
      } catch {
        // ignore transient errors
      }
    }
    const refX = refXRaw !== null && Number.isFinite(refXRaw) ? Number(refXRaw) : null;

    const timeToX = (t: number): number | null => {
      if (!Number.isFinite(t)) return null;
      try {
        const direct = timeScale.timeToCoordinate(t as Time);
        if (direct !== null && Number.isFinite(direct)) return Number(direct);
      } catch {
        return null;
      }
      if (refX !== null) return refX + ((t - refTime) / secPerBar) * pxPerBar;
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
