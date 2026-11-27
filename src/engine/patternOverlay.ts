import { MultiCandleFormation } from '../types/nexus';
import { formatPrice } from '../utils/format';

export interface PatternOverlayCoordHelpers {
  plotW: number;
  plotH: number;
  isDark: boolean;
  timeToX: (time: number) => number | null;
  priceToY: (price: number) => number | null;
}

function resolveTintRgba(direction: MultiCandleFormation['predictedDirection'], alpha: number): string {
  if (direction === 'AŞAĞI') return `rgba(244, 63, 94, ${alpha})`;
  if (direction === 'YUKARI') return `rgba(16, 185, 129, ${alpha})`;
  return `rgba(56, 189, 248, ${alpha})`;
}

function pickRenderFormations(
  formations: MultiCandleFormation[] | undefined,
  selectedFormationId?: string | null
): { primary: MultiCandleFormation | null; secondary: MultiCandleFormation[] } {
  if (!formations || formations.length === 0) {
    return { primary: null, secondary: [] };
  }
  const withShape = formations.filter((f) => Boolean(f.visualShape));
  if (withShape.length === 0) {
    return { primary: null, secondary: [] };
  }
  const primary =
    (selectedFormationId ? withShape.find((f) => f.id === selectedFormationId) : undefined) ||
    withShape[0];
  // Render at most 1 subtle secondary non-overlapping formation so chart stays uncluttered
  const secondary = withShape
    .filter((f) => f.id !== primary.id)
    .filter((f) => f.category !== primary.category || Math.abs(f.startIdx - primary.startIdx) > 4)
    .slice(0, 1);
  return { primary, secondary };
}

export function renderPatternOverlayBg(
  ctx: CanvasRenderingContext2D,
  helpers: PatternOverlayCoordHelpers,
  formations: MultiCandleFormation[] | undefined,
  selectedFormationId: string | null | undefined,
  focusedEvidenceId: string | null
): void {
  const { primary } = pickRenderFormations(formations, selectedFormationId);
  if (!primary?.visualShape) return;

  const { timeToX, priceToY } = helpers;
  const vs = primary.visualShape;
  const focused = focusedEvidenceId === 'pattern';
  const fillAlpha = focused ? 0.075 : 0.04;

  if (vs.kind === 'BOX' && vs.points.length >= 2 && vs.boxLow !== undefined && vs.boxHigh !== undefined) {
    const x1 = timeToX(vs.points[0].time);
    const x2 = timeToX(vs.points[1].time);
    const yTop = priceToY(vs.boxHigh);
    const yBot = priceToY(vs.boxLow);
    if (x1 !== null && x2 !== null && yTop !== null && yBot !== null) {
      const rx = Math.min(x1, x2);
      const rw = Math.max(12, Math.abs(x2 - x1));
      const ry = Math.min(yTop, yBot);
      const rh = Math.max(6, Math.abs(yBot - yTop));
      ctx.save();
      ctx.fillStyle = resolveTintRgba(primary.predictedDirection, fillAlpha);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.restore();
    }
    return;
  }

  if (vs.kind === 'CHANNEL' && vs.points.length >= 2 && vs.points2 && vs.points2.length >= 2) {
    const c1 = vs.points
      .map((pt) => ({ x: timeToX(pt.time), y: priceToY(pt.price) }))
      .filter((p): p is { x: number; y: number } => p.x !== null && p.y !== null);
    const c2 = vs.points2
      .map((pt) => ({ x: timeToX(pt.time), y: priceToY(pt.price) }))
      .filter((p): p is { x: number; y: number } => p.x !== null && p.y !== null);
    if (c1.length >= 2 && c2.length >= 2) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(c1[0].x, c1[0].y);
      for (let i = 1; i < c1.length; i++) ctx.lineTo(c1[i].x, c1[i].y);
      for (let i = c2.length - 1; i >= 0; i--) ctx.lineTo(c2[i].x, c2[i].y);
      ctx.closePath();
      ctx.fillStyle = resolveTintRgba(primary.predictedDirection, fillAlpha);
      ctx.fill();
      ctx.restore();
    }
    return;
  }

  if (vs.kind === 'POLYGON' && vs.points.length >= 3) {
    const poly = vs.points
      .map((pt) => ({ x: timeToX(pt.time), y: priceToY(pt.price) }))
      .filter((p): p is { x: number; y: number } => p.x !== null && p.y !== null);
    if (poly.length >= 3) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.fillStyle = resolveTintRgba(primary.predictedDirection, fillAlpha);
      ctx.fill();
      ctx.restore();
    }
  }
}

export function renderPatternOverlayFg(
  ctx: CanvasRenderingContext2D,
  helpers: PatternOverlayCoordHelpers,
  formations: MultiCandleFormation[] | undefined,
  selectedFormationId: string | null | undefined,
  focusedEvidenceId: string | null,
  reserveLabelY: (rawY: number, minGap?: number) => number | null
): void {
  const { primary, secondary } = pickRenderFormations(formations, selectedFormationId);
  if (!primary) return;

  const { plotW, plotH, isDark, timeToX, priceToY } = helpers;
  const focused = focusedEvidenceId === 'pattern';

  const drawSingle = (fm: MultiCandleFormation, isPrimary: boolean) => {
    const vs = fm.visualShape;
    if (!vs) return;

    const strokeAlpha = isPrimary ? (focused ? 0.68 : 0.42) : 0.22;
    const lineWidth = isPrimary ? (focused ? 1.15 : 0.85) : 0.75;
    const coords = vs.points
      .map((pt) => ({ x: timeToX(pt.time), y: priceToY(pt.price) }))
      .filter((pt): pt is { x: number; y: number } => pt.x !== null && pt.y !== null);
    const coords2 = (vs.points2 || [])
      .map((pt) => ({ x: timeToX(pt.time), y: priceToY(pt.price) }))
      .filter((pt): pt is { x: number; y: number } => pt.x !== null && pt.y !== null);

    let labelAnchor: { x: number; y: number } | null = null;
    const anchorVertices: { x: number; y: number }[] = [];

    if (vs.kind === 'BOX' && coords.length >= 2 && vs.boxLow !== undefined && vs.boxHigh !== undefined) {
      const yTop = priceToY(vs.boxHigh);
      const yBot = priceToY(vs.boxLow);
      if (yTop !== null && yBot !== null) {
        const rx = Math.min(coords[0].x, coords[1].x);
        const rw = Math.max(12, Math.abs(coords[1].x - coords[0].x));
        const ry = Math.min(yTop, yBot);
        const rh = Math.max(6, Math.abs(yBot - yTop));
        ctx.save();
        ctx.globalAlpha = strokeAlpha;
        ctx.strokeStyle = vs.color;
        ctx.lineWidth = lineWidth;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.restore();
        labelAnchor = { x: rx + 2, y: ry - 8 };
        anchorVertices.push({ x: rx, y: ry }, { x: rx + rw, y: ry + rh });
      }
    } else if (vs.kind === 'CHANNEL' && coords.length >= 2) {
      ctx.save();
      ctx.globalAlpha = strokeAlpha;
      ctx.strokeStyle = vs.color;
      ctx.lineWidth = lineWidth;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(coords[0].x, coords[0].y);
      for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i].x, coords[i].y);
      if (coords2.length >= 2) {
        ctx.moveTo(coords2[0].x, coords2[0].y);
        for (let i = 1; i < coords2.length; i++) ctx.lineTo(coords2[i].x, coords2[i].y);
      }
      ctx.stroke();
      ctx.restore();
      const minY = Math.min(coords[0].y, coords2[0]?.y ?? coords[0].y);
      labelAnchor = { x: coords[0].x + 2, y: minY - 9 };
      anchorVertices.push(...coords, ...coords2);
    } else if (vs.kind === 'POLYGON' && coords.length >= 3) {
      ctx.save();
      ctx.globalAlpha = strokeAlpha;
      ctx.strokeStyle = vs.color;
      ctx.lineWidth = lineWidth;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(coords[0].x, coords[0].y);
      for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i].x, coords[i].y);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      labelAnchor = { x: coords[0].x + 4, y: Math.min(...coords.map((c) => c.y)) - 9 };
      anchorVertices.push(...coords);
    } else if (coords.length >= 2) {
      ctx.save();
      ctx.globalAlpha = strokeAlpha;
      ctx.strokeStyle = vs.color;
      ctx.lineWidth = lineWidth;
      ctx.setLineDash(vs.kind === 'NECKLINE' ? [5, 3] : [3, 3]);
      ctx.beginPath();
      ctx.moveTo(coords[0].x, coords[0].y);
      if (vs.kind === 'CURVE' && coords.length >= 3) {
        for (let i = 1; i < coords.length - 1; i++) {
          const xc = (coords[i].x + coords[i + 1].x) / 2;
          const yc = (coords[i].y + coords[i + 1].y) / 2;
          ctx.quadraticCurveTo(coords[i].x, coords[i].y, xc, yc);
        }
        ctx.lineTo(coords[coords.length - 1].x, coords[coords.length - 1].y);
      } else {
        for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i].x, coords[i].y);
      }
      ctx.stroke();
      ctx.restore();
      labelAnchor = { x: coords[0].x + 2, y: Math.min(...coords.map((c) => c.y)) - 9 };
      anchorVertices.push(coords[0], coords[coords.length - 1]);
    }

    // Subtle vertex dots matching AutoTrendline hairlines
    if (isPrimary) {
      for (const pt of anchorVertices) {
        if (pt.x >= 0 && pt.x <= plotW && pt.y >= 3 && pt.y <= plotH - 3) {
          ctx.save();
          ctx.globalAlpha = focused ? 0.8 : 0.48;
          ctx.fillStyle = vs.color;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, focused ? 2.2 : 1.7, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Faint dotted projected target guide when targetPoint or targetPrice is present
      if (focused && fm.targetPrice !== null) {
        const yTarget = priceToY(fm.targetPrice);
        const endCoord = coords[coords.length - 1];
        if (yTarget !== null && endCoord && yTarget >= 6 && yTarget <= plotH - 6) {
          const projX = Math.min(plotW - 8, Math.max(endCoord.x + 22, endCoord.x));
          ctx.save();
          ctx.globalAlpha = 0.5;
          ctx.strokeStyle = vs.color;
          ctx.lineWidth = 0.85;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(endCoord.x, endCoord.y);
          ctx.lineTo(projX, yTarget);
          ctx.stroke();
          ctx.font = "600 9px 'JetBrains Mono', monospace";
          const tgtText = `HEDEF ${formatPrice(fm.targetPrice)}`;
          const tgtW = ctx.measureText(tgtText).width;
          const lblX = Math.max(8, Math.min(plotW - tgtW - 10, projX - tgtW / 2));
          ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.82)' : 'rgba(255, 255, 255, 0.88)';
          ctx.fillRect(lblX - 3, yTarget - 6, tgtW + 6, 12);
          ctx.fillStyle = vs.color;
          ctx.fillText(tgtText, lblX, yTarget);
          ctx.restore();
        }
      }
    }

    const fmText = vs.label || fm.name;
    if (isPrimary && labelAnchor && fmText) {
      const lblY = reserveLabelY(labelAnchor.y);
      if (lblY !== null) {
        ctx.save();
        ctx.font = "600 9.5px 'JetBrains Mono', monospace";
        const tw = ctx.measureText(fmText).width;
        const drawX = Math.max(8, Math.min(plotW - tw - 12, labelAnchor.x));
        ctx.globalAlpha = focused ? 0.88 : 0.58;
        ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.78)' : 'rgba(255, 255, 255, 0.86)';
        ctx.fillRect(drawX - 3, lblY - 6, tw + 6, 12);
        ctx.fillStyle = vs.color;
        ctx.fillText(fmText, drawX, lblY);
        ctx.restore();
      }
    }
  };

  for (const sec of secondary) {
    drawSingle(sec, false);
  }
  drawSingle(primary, true);
}
