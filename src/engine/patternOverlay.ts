import { MultiCandleFormation } from '../types/nexus';
import { formatPrice } from '../utils/format';

export interface PatternOverlayCoordHelpers {
  plotW: number;
  plotH: number;
  isDark: boolean;
  timeToX: (time: number) => number | null;
  priceToY: (price: number) => number | null;
}

function createVerticalGlowGradient(
  ctx: CanvasRenderingContext2D,
  minY: number,
  maxY: number,
  direction: MultiCandleFormation['predictedDirection'],
  topAlpha: number,
  botAlpha: number
): CanvasGradient {
  const safeTop = Number.isFinite(minY) ? minY : 0;
  const safeBot = Number.isFinite(maxY) && Math.abs(maxY - safeTop) > 1 ? maxY : safeTop + 10;
  const grad = ctx.createLinearGradient(0, safeTop, 0, safeBot);
  if (direction === 'YUKARI') {
    grad.addColorStop(0, `rgba(16, 185, 129, ${topAlpha})`);
    grad.addColorStop(1, `rgba(16, 185, 129, ${botAlpha})`);
  } else if (direction === 'AŞAĞI') {
    grad.addColorStop(0, `rgba(244, 63, 94, ${topAlpha})`);
    grad.addColorStop(1, `rgba(244, 63, 94, ${botAlpha})`);
  } else {
    grad.addColorStop(0, `rgba(56, 189, 248, ${topAlpha})`);
    grad.addColorStop(1, `rgba(56, 189, 248, ${botAlpha})`);
  }
  return grad;
}

function drawDirectionalArrowTip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  direction: MultiCandleFormation['predictedDirection'],
  color: string,
  alpha: number
): void {
  if (direction === 'NÖTR') return;
  const isUp = direction === 'YUKARI';
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  if (isUp) {
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x - 4, y + 3);
    ctx.lineTo(x + 4, y + 3);
  } else {
    ctx.moveTo(x, y + 5);
    ctx.lineTo(x - 4, y - 3);
    ctx.lineTo(x + 4, y - 3);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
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
  const hiAlpha = focused ? 0.14 : 0.085;
  const loAlpha = focused ? 0.035 : 0.015;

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
      ctx.fillStyle =
        primary.predictedDirection === 'YUKARI'
          ? createVerticalGlowGradient(ctx, ry, ry + rh, primary.predictedDirection, loAlpha, hiAlpha)
          : createVerticalGlowGradient(ctx, ry, ry + rh, primary.predictedDirection, hiAlpha, loAlpha);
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
      const allY = [...c1, ...c2].map((p) => p.y);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(c1[0].x, c1[0].y);
      for (let i = 1; i < c1.length; i++) ctx.lineTo(c1[i].x, c1[i].y);
      for (let i = c2.length - 1; i >= 0; i--) ctx.lineTo(c2[i].x, c2[i].y);
      ctx.closePath();
      ctx.fillStyle = createVerticalGlowGradient(
        ctx,
        Math.min(...allY),
        Math.max(...allY),
        primary.predictedDirection,
        hiAlpha,
        loAlpha
      );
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
      const allY = poly.map((p) => p.y);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.fillStyle = createVerticalGlowGradient(
        ctx,
        Math.min(...allY),
        Math.max(...allY),
        primary.predictedDirection,
        hiAlpha,
        loAlpha
      );
      ctx.fill();
      ctx.restore();
    }
    return;
  }

  if (vs.kind === 'CURVE' && vs.points.length >= 4 && vs.points2 && vs.points2.length >= 2) {
    const curvePts = vs.points
      .map((pt) => ({ x: timeToX(pt.time), y: priceToY(pt.price) }))
      .filter((p): p is { x: number; y: number } => p.x !== null && p.y !== null);
    const neckPts = vs.points2
      .map((pt) => ({ x: timeToX(pt.time), y: priceToY(pt.price) }))
      .filter((p): p is { x: number; y: number } => p.x !== null && p.y !== null);
    if (curvePts.length >= 4 && neckPts.length >= 2) {
      const allY = [...curvePts, ...neckPts].map((p) => p.y);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(curvePts[0].x, curvePts[0].y);
      for (let i = 1; i < curvePts.length - 1; i++) {
        const xc = (curvePts[i].x + curvePts[i + 1].x) / 2;
        const yc = (curvePts[i].y + curvePts[i + 1].y) / 2;
        ctx.quadraticCurveTo(curvePts[i].x, curvePts[i].y, xc, yc);
      }
      ctx.lineTo(curvePts[curvePts.length - 1].x, curvePts[curvePts.length - 1].y);
      for (let i = neckPts.length - 1; i >= 0; i--) ctx.lineTo(neckPts[i].x, neckPts[i].y);
      ctx.closePath();
      ctx.fillStyle =
        primary.predictedDirection === 'YUKARI'
          ? createVerticalGlowGradient(ctx, Math.min(...allY), Math.max(...allY), primary.predictedDirection, loAlpha, hiAlpha)
          : createVerticalGlowGradient(ctx, Math.min(...allY), Math.max(...allY), primary.predictedDirection, hiAlpha, loAlpha);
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

    const strokeAlpha = isPrimary ? (focused ? 0.86 : 0.62) : 0.24;
    const lineWidth = isPrimary ? (focused ? 1.55 : vs.kind === 'CURVE' ? 1.35 : 1.05) : 0.75;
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
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.restore();

        if (isPrimary && fm.triggerPrice !== null) {
          const ty = priceToY(fm.triggerPrice);
          if (ty !== null && ty >= 4 && ty <= plotH - 4) {
            ctx.save();
            ctx.globalAlpha = Math.min(0.95, strokeAlpha + 0.16);
            ctx.strokeStyle = vs.color;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(rx, ty);
            ctx.lineTo(rx + rw, ty);
            ctx.stroke();
            ctx.restore();
            drawDirectionalArrowTip(ctx, rx + rw, ty, fm.predictedDirection, vs.color, 0.85);
          }
        }
        labelAnchor = { x: rx + 2, y: ry - 9 };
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

      if (isPrimary && fm.predictedDirection !== 'NÖTR') {
        const trigCoords = fm.predictedDirection === 'YUKARI' ? coords : coords2.length >= 2 ? coords2 : coords;
        const tipPt = trigCoords[trigCoords.length - 1];
        if (tipPt && tipPt.x >= 4 && tipPt.x <= plotW - 4 && tipPt.y >= 6 && tipPt.y <= plotH - 6) {
          drawDirectionalArrowTip(ctx, tipPt.x, tipPt.y, fm.predictedDirection, vs.color, 0.88);
        }
      }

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
      ctx.setLineDash(vs.kind === 'CURVE' ? [] : vs.kind === 'NECKLINE' ? [4, 3] : [3, 3]);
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

      if (coords2.length >= 2) {
        ctx.globalAlpha = Math.min(0.9, strokeAlpha * 1.18);
        ctx.lineWidth = isPrimary ? 1.25 : 0.8;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(coords2[0].x, coords2[0].y);
        for (let i = 1; i < coords2.length; i++) ctx.lineTo(coords2[i].x, coords2[i].y);
        ctx.stroke();
      }
      ctx.restore();

      if (isPrimary && coords2.length >= 2 && fm.predictedDirection !== 'NÖTR') {
        const neckTip = coords2[coords2.length - 1];
        if (neckTip.x >= 4 && neckTip.x <= plotW - 4 && neckTip.y >= 6 && neckTip.y <= plotH - 6) {
          drawDirectionalArrowTip(ctx, neckTip.x, neckTip.y, fm.predictedDirection, vs.color, 0.88);
        }
      }

      const allPts = [...coords, ...coords2];
      labelAnchor = { x: allPts[0].x + 2, y: Math.min(...allPts.map((c) => c.y)) - 9 };
      if (vs.kind === 'CURVE' && coords.length > 5) {
        let apexIdx = 0;
        if (fm.predictedDirection === 'AŞAĞI') {
          for (let i = 1; i < coords.length; i++) {
            if (coords[i].y < coords[apexIdx].y) apexIdx = i;
          }
        } else {
          for (let i = 1; i < coords.length; i++) {
            if (coords[i].y > coords[apexIdx].y) apexIdx = i;
          }
        }
        anchorVertices.push(coords[0], coords[apexIdx], coords[coords.length - 1]);
      } else {
        anchorVertices.push(...coords);
      }
    }

    // Crisp vertex dots on primary formation
    if (isPrimary) {
      for (const pt of anchorVertices) {
        if (pt.x >= 0 && pt.x <= plotW && pt.y >= 3 && pt.y <= plotH - 3) {
          ctx.save();
          ctx.globalAlpha = focused ? 0.90 : 0.65;
          ctx.fillStyle = vs.color;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, focused ? 2.5 : 2.0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Target & Invalidation micro-guides when focused or high-confidence structural setup
      const showGuides = (focused || fm.confidence >= 80) && fm.category !== 'ÇOKLU MUM';
      const endCoord = coords[coords.length - 1];
      if (showGuides && endCoord) {
        if (fm.targetPrice !== null) {
          const yTarget = priceToY(fm.targetPrice);
          if (yTarget !== null && yTarget >= 8 && yTarget <= plotH - 8) {
            const projX = Math.min(plotW - 8, Math.max(endCoord.x + 26, endCoord.x));
            ctx.save();
            ctx.globalAlpha = focused ? 0.68 : 0.44;
            ctx.strokeStyle = vs.color;
            ctx.lineWidth = 0.9;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(endCoord.x, endCoord.y);
            ctx.lineTo(projX, yTarget);
            ctx.stroke();
            const tgtLblY = reserveLabelY(yTarget);
            if (tgtLblY !== null) {
              ctx.font = "600 9px 'JetBrains Mono', monospace";
              const tgtText = `HEDEF ${formatPrice(fm.targetPrice)}`;
              const tgtW = ctx.measureText(tgtText).width;
              const lblX = Math.max(8, Math.min(plotW - tgtW - 10, projX - tgtW / 2));
              ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.84)' : 'rgba(255, 255, 255, 0.90)';
              ctx.fillRect(lblX - 3, tgtLblY - 6, tgtW + 6, 12);
              ctx.fillStyle = vs.color;
              ctx.fillText(tgtText, lblX, tgtLblY);
            }
            ctx.restore();
          }
        }

        if (focused && fm.invalidationPrice !== null) {
          const yInv = priceToY(fm.invalidationPrice);
          if (yInv !== null && yInv >= 8 && yInv <= plotH - 8) {
            const startX = Math.max(8, Math.min(coords[0]?.x ?? endCoord.x - 40, endCoord.x - 24));
            const stopX = Math.min(plotW - 8, endCoord.x + 18);
            ctx.save();
            ctx.globalAlpha = 0.52;
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 0.85;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(startX, yInv);
            ctx.lineTo(stopX, yInv);
            ctx.stroke();
            const invLblY = reserveLabelY(yInv);
            if (invLblY !== null) {
              ctx.font = "600 8.5px 'JetBrains Mono', monospace";
              const invText = `İPTAL ${formatPrice(fm.invalidationPrice)}`;
              const invW = ctx.measureText(invText).width;
              const lblX = Math.max(8, Math.min(plotW - invW - 10, stopX - invW));
              ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.82)' : 'rgba(255, 255, 255, 0.88)';
              ctx.fillRect(lblX - 3, invLblY - 6, invW + 6, 12);
              ctx.fillStyle = '#f59e0b';
              ctx.fillText(invText, lblX, invLblY);
            }
            ctx.restore();
          }
        }
      }
    }

    const fmText = vs.label || fm.name;
    const allShapeXs = [...coords, ...coords2].map((pt) => pt.x);
    const shapeVisibleHoriz =
      allShapeXs.length > 0 && Math.max(...allShapeXs) >= 8 && Math.min(...allShapeXs) <= plotW - 8;
    if (isPrimary && labelAnchor && fmText && shapeVisibleHoriz) {
      const lblY = reserveLabelY(labelAnchor.y);
      if (lblY !== null) {
        ctx.save();
        ctx.font = "600 9.5px 'JetBrains Mono', monospace";
        const tw = ctx.measureText(fmText).width;
        const drawX = Math.max(8, Math.min(plotW - tw - 12, labelAnchor.x));
        ctx.globalAlpha = focused ? 0.92 : 0.72;
        ctx.fillStyle = isDark ? 'rgba(11, 16, 27, 0.80)' : 'rgba(255, 255, 255, 0.88)';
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

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestPatternOverlay(
  clickX: number,
  clickY: number,
  helpers: PatternOverlayCoordHelpers,
  formations: MultiCandleFormation[] | undefined,
  selectedFormationId?: string | null
): MultiCandleFormation | null {
  const { primary, secondary } = pickRenderFormations(formations, selectedFormationId);
  const candidates = [primary, ...secondary].filter((f): f is MultiCandleFormation => Boolean(f?.visualShape));
  if (candidates.length === 0) return null;

  const { timeToX, priceToY } = helpers;
  let bestHit: MultiCandleFormation | null = null;
  let bestDist = 18; // px click tolerance

  for (const fm of candidates) {
    const vs = fm.visualShape!;
    const coords = vs.points
      .map((pt) => ({ x: timeToX(pt.time), y: priceToY(pt.price) }))
      .filter((pt): pt is { x: number; y: number } => pt.x !== null && pt.y !== null);
    const coords2 = (vs.points2 || [])
      .map((pt) => ({ x: timeToX(pt.time), y: priceToY(pt.price) }))
      .filter((pt): pt is { x: number; y: number } => pt.x !== null && pt.y !== null);

    let minDist = Infinity;

    if (vs.kind === 'BOX' && coords.length >= 2 && vs.boxLow !== undefined && vs.boxHigh !== undefined) {
      const yTop = priceToY(vs.boxHigh);
      const yBot = priceToY(vs.boxLow);
      if (yTop !== null && yBot !== null) {
        const rx = Math.min(coords[0].x, coords[1].x);
        const rw = Math.max(12, Math.abs(coords[1].x - coords[0].x));
        const ry = Math.min(yTop, yBot);
        const rh = Math.max(6, Math.abs(yBot - yTop));
        if (clickX >= rx - 8 && clickX <= rx + rw + 8 && clickY >= ry - 14 && clickY <= ry + rh + 8) {
          minDist = 0;
        }
      }
    } else {
      for (let i = 1; i < coords.length; i++) {
        minDist = Math.min(minDist, pointToSegmentDist(clickX, clickY, coords[i - 1].x, coords[i - 1].y, coords[i].x, coords[i].y));
      }
      if (vs.kind === 'POLYGON' && coords.length >= 3) {
        minDist = Math.min(
          minDist,
          pointToSegmentDist(clickX, clickY, coords[coords.length - 1].x, coords[coords.length - 1].y, coords[0].x, coords[0].y)
        );
      }
      for (let i = 1; i < coords2.length; i++) {
        minDist = Math.min(minDist, pointToSegmentDist(clickX, clickY, coords2[i - 1].x, coords2[i - 1].y, coords2[i].x, coords2[i].y));
      }
      // Also check near label anchor at top-left of shape
      if (coords.length > 0) {
        const topY = Math.min(...coords.map((c) => c.y), ...(coords2.length ? coords2.map((c) => c.y) : [Infinity])) - 9;
        if (Math.abs(clickY - topY) <= 14 && clickX >= coords[0].x - 10 && clickX <= coords[0].x + 150) {
          minDist = Math.min(minDist, 4);
        }
      }
    }

    if (minDist < bestDist) {
      bestDist = minDist;
      bestHit = fm;
    }
  }

  return bestHit;
}
