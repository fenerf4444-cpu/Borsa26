import {
  AutoChartGeometry,
  Candle,
  MarketRegime,
  MultiCandleFormation,
  NqSuiteOutput,
  NxOmegaAssessment,
  Timeframe,
} from '../types/nexus';

export interface ChartReadoutSwing {
  idx: number;
  price: number;
  kind: 'H' | 'L';
  confirmedAt: number;
  strength: number;
}

export interface ChartReadoutZone {
  kind: 'SUPPORT' | 'RESISTANCE' | 'OB' | 'FVG' | 'POC';
  lo: number;
  hi: number;
  touches: number;
  lastTestAt: number;
  strength: number;
}

export interface ChartReadoutCandlePattern {
  patternId: string;
  barIdx: number;
  context: {
    location: 'AT_SUPPORT' | 'AT_RESISTANCE' | 'MID';
    trendBefore: 'UP' | 'DOWN' | 'FLAT';
    volumeRel: number;
  };
  confirmed: boolean;
  validContext: boolean;
}

export interface ChartReadoutEvent {
  type: 'SWEEP_RECLAIM' | 'BREAKOUT_CLOSE' | 'RETEST_HOLD' | 'FAKE_BREAK' | 'DIVERGENCE';
  barIdx: number;
  confirmedAt: number;
  ageBars: number;
  detail: string;
}

export interface ChartReadout {
  symbol: string;
  venue: string;
  marketType: 'PERP' | 'SPOT';
  timeframe: Timeframe;
  barCloseAt: number;
  snapshotId: string;
  swings: ChartReadoutSwing[];
  structure: {
    state: 'HH_HL' | 'LH_LL' | 'RANGE' | 'TRANSITION';
    lastBOS?: string;
    lastCHoCH?: string;
    ageBars: number;
  };
  zones: ChartReadoutZone[];
  trend: {
    dir: 'UP' | 'DOWN' | 'NONE';
    slopeATRperBar: number;
    phase: 'EARLY' | 'MATURE' | 'EXHAUSTED' | 'NONE';
    htfAgree: boolean;
  };
  volatility: {
    regime: 'COMPRESSION' | 'NORMAL' | 'EXPANSION';
    atrPct: number;
    bbwPctile: number;
    corridor?: { lo: number; hi: number; bars: number };
  };
  candles: ChartReadoutCandlePattern[];
  events: ChartReadoutEvent[];
  invalidations: { level: number; basis: string }[];
  formationsSummary: { name: string; stage: MultiCandleFormation['stage']; dir: string; confidence: number }[];
  status: 'COMPUTED' | 'MISSING' | 'NOT_APPLICABLE';
  missingReason?: string;
}

export function buildChartReadout(params: {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  atrValue: number;
  regime: MarketRegime;
  htfAligned: boolean;
  geometry: AutoChartGeometry | null | undefined;
  nqSuite: NqSuiteOutput | undefined;
  nxOmega: NxOmegaAssessment | undefined;
  smcZones: { type: string; top: number; bottom: number; barIndex: number }[];
  pocPrice: number;
  supports: number[];
  resistances: number[];
  stopLoss: number;
  snapshotId: string;
}): ChartReadout {
  const closed = params.candles.filter((c) => c.isClosed);
  const lastClosed = closed[closed.length - 1];
  const barCloseAt = lastClosed ? lastClosed.time : 0;

  if (closed.length < 25 || !lastClosed) {
    return {
      symbol: params.symbol,
      venue: 'binance_futures',
      marketType: 'PERP',
      timeframe: params.timeframe,
      barCloseAt,
      snapshotId: params.snapshotId,
      swings: [],
      structure: { state: 'TRANSITION', ageBars: 0 },
      zones: [],
      trend: { dir: 'NONE', slopeATRperBar: 0, phase: 'NONE', htfAgree: false },
      volatility: { regime: 'NORMAL', atrPct: 0, bbwPctile: 50 },
      candles: [],
      events: [],
      invalidations: [],
      formationsSummary: [],
      status: 'MISSING',
      missingReason: `Yetersiz kapalı mum sayısı (${closed.length}/25)`,
    };
  }

  const safeAtr = Math.max(params.atrValue || 0, lastClosed.close * 0.002);
  const atrPct = lastClosed.close > 0 ? Number(((safeAtr / lastClosed.close) * 100).toFixed(2)) : 0;

  // 1. Confirmed right-confirmed swings from NQ Structure Atlas (zero repaint)
  const pivots = params.nqSuite?.structureAtlas?.pivots ?? [];
  const swings: ChartReadoutSwing[] = pivots.slice(-10).map((p, i, arr) => {
    const prev = i > 0 ? arr[i - 1] : null;
    const strength = prev
      ? Number(Math.min(5, Math.abs(p.price - prev.price) / safeAtr).toFixed(2))
      : 1;
    return {
      idx: p.pivotIndex,
      price: p.price,
      kind: p.kind === 'HIGH' ? 'H' : 'L',
      confirmedAt: p.confirmedTime,
      strength,
    };
  });

  // 2. Structure State (HH_HL / LH_LL / RANGE / TRANSITION)
  const highs = swings.filter((s) => s.kind === 'H');
  const lows = swings.filter((s) => s.kind === 'L');
  let structState: ChartReadout['structure']['state'] = 'TRANSITION';
  if (highs.length >= 2 && lows.length >= 2) {
    const hh = highs[highs.length - 1].price > highs[highs.length - 2].price;
    const hl = lows[lows.length - 1].price > lows[lows.length - 2].price;
    const lh = highs[highs.length - 1].price < highs[highs.length - 2].price;
    const ll = lows[lows.length - 1].price < lows[lows.length - 2].price;
    if (hh && hl) structState = 'HH_HL';
    else if (lh && ll) structState = 'LH_LL';
    else if (params.regime === 'RANGE' || params.regime === 'CHOP') structState = 'RANGE';
  } else if (params.regime === 'RANGE' || params.regime === 'CHOP') {
    structState = 'RANGE';
  }

  const atlasEvents = params.nqSuite?.structureAtlas?.events ?? [];
  const lastBosEv = [...atlasEvents].reverse().find((e) => e.type.startsWith('BOS_'));
  const lastChochEv = [...atlasEvents].reverse().find((e) => e.type.startsWith('CHOCH_'));
  const latestStructEv = atlasEvents[atlasEvents.length - 1];
  const ageBars = latestStructEv ? Math.max(0, closed.length - 1 - latestStructEv.barIndex) : closed.length;

  // 3. Clustered ATR Zones (Support/Resistance/OB/FVG/POC — never single arbitrary thin line)
  const zones: ChartReadoutZone[] = [];
  if (params.geometry?.srZones) {
    for (const z of params.geometry.srZones.slice(0, 6)) {
      if (z.kind === 'PIVOT') continue;
      zones.push({
        kind: z.kind === 'SUPPORT' ? 'SUPPORT' : 'RESISTANCE',
        lo: z.low,
        hi: z.high,
        touches: z.touches,
        lastTestAt: barCloseAt,
        strength: z.strengthScore ?? z.touches * 20,
      });
    }
  } else {
    for (const s of params.supports.slice(0, 2)) {
      zones.push({
        kind: 'SUPPORT',
        lo: s - safeAtr * 0.25,
        hi: s + safeAtr * 0.25,
        touches: 2,
        lastTestAt: barCloseAt,
        strength: 60,
      });
    }
    for (const r of params.resistances.slice(0, 2)) {
      zones.push({
        kind: 'RESISTANCE',
        lo: r - safeAtr * 0.25,
        hi: r + safeAtr * 0.25,
        touches: 2,
        lastTestAt: barCloseAt,
        strength: 60,
      });
    }
  }

  for (const smc of params.smcZones.slice(-4)) {
    zones.push({
      kind: smc.type.includes('OB') ? 'OB' : 'FVG',
      lo: smc.bottom,
      hi: smc.top,
      touches: 1,
      lastTestAt: closed[Math.min(closed.length - 1, Math.max(0, smc.barIndex))]?.time || barCloseAt,
      strength: 68,
    });
  }

  if (params.pocPrice > 0) {
    zones.push({
      kind: 'POC',
      lo: params.pocPrice - safeAtr * 0.18,
      hi: params.pocPrice + safeAtr * 0.18,
      touches: 3,
      lastTestAt: barCloseAt,
      strength: 72,
    });
  }

  // 4. Trend Phase & Slope
  const vt = params.nqSuite?.vectorTrend;
  const vtSeriesLast = vt?.series?.[vt.series.length - 1];
  const slopeAtr = vtSeriesLast?.slopeAtr ?? 0;
  const trendDir: ChartReadout['trend']['dir'] =
    (vt?.currentScore ?? 0) >= 0.22 ? 'UP' : (vt?.currentScore ?? 0) <= -0.22 ? 'DOWN' : 'NONE';
  const trendPhase: ChartReadout['trend']['phase'] =
    vt?.currentPhase === 'BAŞLANGIÇ'
      ? 'EARLY'
      : vt?.currentPhase === 'OLGUN'
      ? 'MATURE'
      : vt?.currentPhase === 'ZAYIFLAMA'
      ? 'EXHAUSTED'
      : 'NONE';

  // 5. Volatility Regime & Corridor
  const comp = params.nqSuite?.compressionCorridor;
  const compLast = comp?.series?.[comp.series.length - 1];
  const bbwPctile = Math.round((compLast?.bbWidthPctRank ?? 0.5) * 100);
  const volRegime: ChartReadout['volatility']['regime'] = comp?.isSqueeze
    ? 'COMPRESSION'
    : params.regime === 'EXPANSION' || bbwPctile >= 80
    ? 'EXPANSION'
    : 'NORMAL';

  // 6. Contextualized Closed-Bar Candle Patterns (V3 §3.2 rule: location + trendBefore + volumeRel)
  const atSupport = zones.some(
    (z) => (z.kind === 'SUPPORT' || z.kind === 'OB') && lastClosed.low <= z.hi + safeAtr * 0.25 && lastClosed.close >= z.lo - safeAtr * 0.25
  );
  const atResistance = zones.some(
    (z) => (z.kind === 'RESISTANCE' || z.kind === 'OB') && lastClosed.high >= z.lo - safeAtr * 0.25 && lastClosed.close <= z.hi + safeAtr * 0.25
  );
  const location: ChartReadoutCandlePattern['context']['location'] = atSupport
    ? 'AT_SUPPORT'
    : atResistance
    ? 'AT_RESISTANCE'
    : 'MID';

  const priorIdx = Math.max(0, closed.length - 7);
  const priorMoveAtr = (lastClosed.close - closed[priorIdx].close) / safeAtr;
  const trendBefore: 'UP' | 'DOWN' | 'FLAT' =
    priorMoveAtr >= 0.9 ? 'UP' : priorMoveAtr <= -0.9 ? 'DOWN' : 'FLAT';
  const volumeRel = params.nxOmega?.candleDna?.volumeRatio ?? 1;

  const candlePatterns: ChartReadoutCandlePattern[] = (params.nxOmega?.patterns ?? []).map((p) => {
    const barIdx = Math.max(0, closed.length - 1 - p.barsAgo);
    const alignsLocation =
      (p.direction === 'AL' && location === 'AT_SUPPORT') ||
      (p.direction === 'SAT' && location === 'AT_RESISTANCE');
    const alignsReversal =
      (p.direction === 'AL' && trendBefore === 'DOWN') ||
      (p.direction === 'SAT' && trendBefore === 'UP');
    const validContext = alignsLocation && volumeRel >= 0.9 && (alignsReversal || trendBefore === 'FLAT');
    return {
      patternId: p.name,
      barIdx,
      context: { location, trendBefore, volumeRel },
      confirmed: p.barsAgo >= 0, // computed strictly on closed slice
      validContext,
    };
  });

  // 7. Structural & Divergence Events
  const events: ChartReadoutEvent[] = [];
  for (const ev of atlasEvents.slice(-5)) {
    const type: ChartReadoutEvent['type'] = ev.type.startsWith('SWEEP')
      ? 'SWEEP_RECLAIM'
      : 'BREAKOUT_CLOSE';
    events.push({
      type,
      barIdx: ev.barIndex,
      confirmedAt: ev.confirmedFromTime,
      ageBars: Math.max(0, closed.length - 1 - ev.barIndex),
      detail: ev.label,
    });
  }
  const compEv = comp?.lastEvent;
  if (compEv && compEv.type.startsWith('FAILED_BREAKOUT')) {
    events.push({
      type: 'FAKE_BREAK',
      barIdx: closed.length - 1,
      confirmedAt: compEv.time,
      ageBars: 1,
      detail: `Sahte kırılım (${compEv.type})`,
    });
  }
  const lastDiv = params.nqSuite?.divergenceGraph?.lastEvent;
  if (lastDiv) {
    events.push({
      type: 'DIVERGENCE',
      barIdx: lastDiv.confirmedBarIndex,
      confirmedAt: lastDiv.confirmedTime,
      ageBars: Math.max(0, closed.length - 1 - lastDiv.confirmedBarIndex),
      detail: `${lastDiv.kind} (güç %${lastDiv.strength})`,
    });
  }

  // 8. Invalidation levels
  const invalidations: ChartReadout['invalidations'] = [];
  if (params.stopLoss > 0) {
    invalidations.push({ level: params.stopLoss, basis: 'Plan Stop-Loss Seviyesi' });
  }
  if (params.geometry?.structureForecast?.invalidationPrice) {
    invalidations.push({
      level: params.geometry.structureForecast.invalidationPrice,
      basis: 'Yapısal Kırılım İptal Eşiği',
    });
  }

  const formationsSummary = (params.geometry?.formations ?? []).slice(0, 4).map((f) => ({
    name: f.name,
    stage: f.stage,
    dir: f.predictedDirection,
    confidence: f.confidence,
  }));

  return {
    symbol: params.symbol,
    venue: 'binance_futures',
    marketType: 'PERP',
    timeframe: params.timeframe,
    barCloseAt,
    snapshotId: params.snapshotId,
    swings,
    structure: {
      state: structState,
      lastBOS: lastBosEv?.label,
      lastCHoCH: lastChochEv?.label,
      ageBars,
    },
    zones,
    trend: {
      dir: trendDir,
      slopeATRperBar: Number(slopeAtr.toFixed(2)),
      phase: trendPhase,
      htfAgree: params.htfAligned,
    },
    volatility: {
      regime: volRegime,
      atrPct,
      bbwPctile,
      corridor:
        compLast && compLast.donchianHigh > 0
          ? { lo: compLast.donchianLow, hi: compLast.donchianHigh, bars: comp?.squeezeBars ?? 0 }
          : undefined,
    },
    candles: candlePatterns,
    events,
    invalidations,
    formationsSummary,
    status: 'COMPUTED',
  };
}
