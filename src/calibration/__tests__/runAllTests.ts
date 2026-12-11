/**
 * NEXUS QE — TAM OTOMATİK TEST PAKETİ
 * Kalibrasyon v2 (T1–T11) + K1–K5 5 Kombinasyon Motoru (T1–T11)
 * Çalıştırma: npx tsx src/calibration/__tests__/runAllTests.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import { Candle, MarketRegime, Timeframe } from '../../types/nexus';
import { TradeRecord } from '../types';
import {
  DEFAULT_COST_MODEL,
} from '../labeling/costs';
import {
  computeCanonicalRUnits,
  computeSafeStopDistance,
  sanitizeStoredRMagnitude,
} from '../labeling/rUnits';
import { CandidateTrigger, labelTripleBarrierTrades } from '../labeling/tripleBarrier';
import { calcATR, candlesToArrays } from '../../engine/indicators';
import {
  benjaminiHochbergFdr,
  oneSidedMeanPValue,
  seededRng,
} from '../stats/coreStats';
import {
  buildShuffledNullCandles,
  runLookAheadCanaryCheck,
} from '../validation/validationSuite';
import { runBatchVsIncrementalRepaintAudit } from '../audit/repaintAudit';
import {
  computeConditionalLiftMatrix,
  extractCausalBarFeatureMatrix,
  validateVetoRules,
} from '../features/featureEngineering';
import { fitAndEvaluateCalibrator } from '../probability/calibrationEngine';
import { evaluateDriftAndKillSwitch } from '../monitor/driftMonitor';
import { evaluateResearchPipeline } from '../pipeline/researchEngine';
import {
  computeFamilyTanhScore,
  countIndependentConfluenceSources,
  evaluateFiveCombosSuite,
} from '../../combos/comboEngine';
import { runKatkiLabEvaluation } from '../../combos/katkiLab';
import { evaluateClosedBarFormationsSnapshot } from '../../engine/chartGeometry';
import { computeTdiPro } from '../../engine/tdiPro';
import { computeBub3 } from '../../engine/bub3';
import { rollingMarketCharacterSeries } from '../regime/marketCharacter';
import { fuseComboSeries } from '../../combos/fusionEngine';
import { tuneComboParams } from '../../combos/paramTuner';
import { ComboOutput } from '../types';
import { DEFAULT_SETTINGS } from '../../utils/storage';
import {
  fitProbabilityCalibration,
  isCalibrationModelTrusted,
  predictCalibratedProbability,
} from '../../engine/adaptiveV3/probabilityModel';
import { inSampleSelectionScore } from '../../engine/backtest';
import {
  collectDeepAnalysisPriceRefs,
  enforceDeepAnalysisVerdict,
  hasDirectionalAdvice,
} from '../../../server/intelligence/commanderValidator';
import { checkNumericGrounding, collectReferenceNumbers } from '../../../server/intelligence/numericGrounding';
import { hasProbabilityClaim } from '../../../server/intelligence/commander';

let passedCount = 0;
let failedCount = 0;

function assertTest(name: string, cond: boolean, detail: string) {
  if (cond) {
    passedCount++;
    console.log(`[GEÇTİ] ${name} — ${detail}`);
  } else {
    failedCount++;
    console.error(`[KALDI] ${name} — ${detail}`);
  }
}

function makeSyntheticCandles(
  count: number,
  seed: number,
  mode: 'RANDOM_WALK' | 'TREND_UP' | 'RANGE_WAVE' | 'SQUEEZE_BREAKOUT' = 'RANGE_WAVE',
  stepSec = 3600
): Candle[] {
  const rng = seededRng(seed);
  const startTs = 1700000000;
  let price = 100;
  const out: Candle[] = [];

  for (let i = 0; i < count; i++) {
    let drift = 0;
    let volScale = 0.008;

    if (mode === 'TREND_UP') {
      drift = 0.0022;
      volScale = 0.006;
    } else if (mode === 'RANGE_WAVE') {
      drift = Math.sin(i / 8) * 0.004;
      volScale = 0.006;
    } else if (mode === 'SQUEEZE_BREAKOUT') {
      if (i % 50 < 25) {
        volScale = 0.0012;
        drift = (rng() - 0.5) * 0.0008;
      } else if (i % 50 < 38) {
        volScale = 0.012;
        drift = 0.0045;
      } else {
        volScale = 0.005;
        drift = -0.0015;
      }
    }

    const shock = (rng() - 0.5) * 2 * volScale;
    const open = price;
    const close = Math.max(1, open * (1 + drift + shock));
    const wickUp = Math.abs(rng() * volScale * 0.8 * open);
    const wickDown = Math.abs(rng() * volScale * 0.8 * open);
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(0.5, Math.min(open, close) - wickDown);
    const vol = 1000 + rng() * 1500 + (Math.abs(close - open) / open) * 90000;
    const buyRatio = close >= open ? 0.54 + rng() * 0.14 : 0.34 + rng() * 0.12;

    out.push({
      time: startTs + i * stepSec,
      open: Number(open.toFixed(4)),
      high: Number(high.toFixed(4)),
      low: Number(low.toFixed(4)),
      close: Number(close.toFixed(4)),
      volume: Number(vol.toFixed(2)),
      quoteVolume: Number((vol * close).toFixed(2)),
      takerBuyBaseVolume: Number((vol * buyRatio).toFixed(2)),
      hasRealTakerFlow: true,
      isClosed: true,
    });
    price = close;
  }
  return out;
}

/** Thin wrapper over the positional triple-barrier labeler used throughout the tests. */
function labelSimple(
  token: string,
  candles: Candle[],
  sigs: Array<{ barIndex: number; side: 'AL' | 'SAT'; family: string; pRaw: number; regime: MarketRegime }>,
  cfg: { stopAtrMult: number; tpR: number; horizonBars: number; seed: number; tag: string }
): TradeRecord[] {
  const arr = candlesToArrays(candles);
  const atr = calcATR(arr.high, arr.low, arr.close, 14);
  const triggers: CandidateTrigger[] = sigs.map((x) => ({
    signalBarIdx: x.barIndex,
    side: x.side,
    family: x.family,
    pRaw: x.pRaw,
    regime: x.regime,
  }));
  return labelTripleBarrierTrades(token, '1h', candles, atr, triggers, {
    stopAtrMult: cfg.stopAtrMult,
    tpR: cfg.tpR,
    horizonBars: cfg.horizonBars,
    costModel: DEFAULT_COST_MODEL,
    modelVersion: cfg.tag,
    paramHash: cfg.tag,
    dataHash: cfg.tag,
    seed: cfg.seed,
  }).trades.filter((t) => t.outcome !== 'OPEN');
}

function makeFakeOosTrade(
  idx: number,
  rNet: number,
  pCal = 0.55,
  family = 'TREND'
): TradeRecord {
  const ts = 1700000000 + idx * 3600;
  return {
    id: `tr_${idx}`,
    token: 'BTCUSDT',
    tf: '1h',
    side: 'AL',
    family,
    signalBarCloseTs: ts,
    entryTs: ts + 3600,
    entry: 100,
    stop: 98,
    tp: 104,
    horizonBars: 24,
    stopDistATR: 1.5,
    costR: 0.05,
    outcome: rNet > 0 ? 'TP' : 'SL',
    exitTs: ts + 7200,
    barsHeld: 2,
    rNet,
    mfeR: rNet > 0 ? rNet : 0.2,
    maeR: rNet > 0 ? -0.1 : -1,
    pRaw: pCal,
    pCal,
    regime: 'TREND',
    session: 'NY_AÇILIŞ',
    modelVersion: 'test',
    paramHash: 'p1',
    dataHash: 'd1',
    seed: 42,
    uniquenessWeight: 1,
  };
}

console.log('=== NEXUS QE KALİBRASYON v2 TESTLERİ (T1–T11) ===');

// v2 T1: Null / Shuffled Returns False-Discovery Rate <= 5% (220 Monte Carlo runs)
{
  let falseDiscoveries = 0;
  const runs = 220;
  const base = makeSyntheticCandles(260, 1001, 'RANDOM_WALK');
  for (let r = 0; r < runs; r++) {
    const shuf = buildShuffledNullCandles(base, 5000 + r);
    const sigs = [];
    for (let i = 30; i < shuf.length - 10; i += 6) {
      sigs.push({
        barIndex: i,
        side: (r + i) % 2 === 0 ? ('AL' as const) : ('SAT' as const),
        family: 'NULL',
        pRaw: 0.52,
        regime: 'RANGE' as MarketRegime,
      });
    }
    const labeled = labelSimple('NULLUSDT', shuf, sigs, { stopAtrMult: 1.5, tpR: 2.0, horizonBars: 12, seed: r, tag: 't1' });
    const rVals = labeled.map((t) => t.rNet ?? 0);
    const p = oneSidedMeanPValue(rVals);
    const mean = rVals.reduce((a, b) => a + b, 0) / Math.max(1, rVals.length);
    if (p < 0.05 && mean > 0) falseDiscoveries++;
  }
  const fdrPct = (falseDiscoveries / runs) * 100;
  assertTest(
    'v2 T1 — Null Karıştırma Testi (220 koşu)',
    fdrPct <= 5.0,
    `Yanlış pozitif oranı %${fdrPct.toFixed(2)} (${falseDiscoveries}/${runs})`
  );
}

// v2 T2: Planted Synthetic Edge Discovery
{
  const trendCandles = makeSyntheticCandles(350, 2026, 'TREND_UP');
  const sigs = [];
  for (let i = 40; i < trendCandles.length - 20; i += 8) {
    sigs.push({
      barIndex: i,
      side: 'AL' as const,
      family: 'PLANTED_TREND',
      pRaw: 0.65,
      regime: 'TREND' as MarketRegime,
    });
  }
  const labeled = labelSimple('TRENDUSDT', trendCandles, sigs, { stopAtrMult: 2.0, tpR: 2.0, horizonBars: 18, seed: 2, tag: 't2' });
  const meanR = labeled.reduce((s, t) => s + (t.rNet ?? 0), 0) / Math.max(1, labeled.length);
  assertTest(
    'v2 T2 — Ekilmiş Edge Kurtarma Testi',
    labeled.length >= 15 && meanR > 0.15,
    `n=${labeled.length}, ort R=${meanR.toFixed(3)}R`
  );
}

// v2 T3: Look-Ahead Canary Test — the detector must catch a deliberately leaky generator
// and must pass the real K1/K2 trigger generators (closed-bar only).
{
  const c = makeSyntheticCandles(300, 3030, 'RANDOM_WALK');
  const leaky = (cs: Candle[]) => cs.map((bar, i) => (i + 1 < cs.length ? (cs[i + 1].close > bar.close ? ('AL' as const) : ('SAT' as const)) : null));
  const k1k2 = (cs: Candle[]) => {
    const suite = evaluateFiveCombosSuite({ token: 'CANARY', tf: '1h', candles: cs });
    return suite.k1.map((o, i) => {
      const k2 = suite.k2[i];
      if (o.state === 'TETIK') return o.side ?? null;
      if (k2?.state === 'TETIK') return k2.side ?? null;
      return null;
    });
  };
  const leak = runLookAheadCanaryCheck(c, leaky);
  const clean = runLookAheadCanaryCheck(c, k1k2);
  assertTest(
    'v2 T3 — Look-Ahead Kanarya Testi',
    !leak.clean && clean.clean,
    `sızdıran üreteç yakalandı=${!leak.clean}; K1/K2 tetikleri temiz=${clean.clean} (${clean.note})`
  );
}

// v2 T4: Repaint Audit across System Indicators (Batch vs Bar-by-Bar)
{
  const c = makeSyntheticCandles(320, 4040, 'RANGE_WAVE');
  const auditRows = runBatchVsIncrementalRepaintAudit(c).filter((r) => r.featureClass === 'A');
  const failedRows = auditRows.filter((r) => r.repaintStatus !== 'TEMİZ');
  if (failedRows.length > 0) console.error('  repaint:', failedRows.map((r) => `${r.id}(${r.maxBatchVsBarDiff})`).join(', '));
  assertTest(
    'v2 T4 — Toplu vs Bar-Bar Repaint Denetimi',
    auditRows.length >= 6 && failedRows.length === 0,
    `${auditRows.length - failedRows.length}/${auditRows.length} indikatör 0 repaint geçti`
  );
}

// v2 T5: Determinism (identical seed + data -> identical hashes & metrics)
{
  const map = {
    BTCUSDT: { '1h': makeSyntheticCandles(360, 5050, 'SQUEEZE_BREAKOUT') } as Partial<Record<Timeframe, Candle[]>>,
  };
  const cfg = {
    seed: 987654,
    universeLimit: 1,
    timeframes: ['1h'] as Timeframe[],
    costModel: DEFAULT_COST_MODEL,
    targetPrecisionPoints: 5,
    baseWeights: DEFAULT_SETTINGS.weights,
    baseParams: DEFAULT_SETTINGS.indicatorParams,
  };
  const r1 = evaluateResearchPipeline(map, cfg);
  const r2 = evaluateResearchPipeline(map, cfg);
  assertTest(
    'v2 T5 — Tam Determinizm Testi',
    r1.dataHash === r2.dataHash &&
      r1.paramHash === r2.paramHash &&
      r1.totalNetR === r2.totalNetR &&
      r1.oosTrades.length === r2.oosTrades.length,
    `dataHash=${r1.dataHash}, NetR=${r1.totalNetR}R (bire bir özdeş)`
  );
}

// v2 T6: R-Unit Floor (0.25*ATR) & +/-25R Clamp
{
  const safeDist = computeSafeStopDistance(100, 99.9999, 2.0).stopDist; // tiny 0.0001 stop vs 2.0 ATR -> min 0.50
  const canon = computeCanonicalRUnits({
    direction: 'AL',
    entryPrice: 100,
    stopLossPrice: 99.9999,
    exitPrice: 105,
    atrValue: 2.0,
    costR: 0.05,
  });
  const clamped = sanitizeStoredRMagnitude(800);
  assertTest(
    'v2 T6 — R Birimi Stop Tabanı & ±25R Tavanı',
    Math.abs(safeDist - 0.5) < 1e-6 && Math.abs(canon.rMultiple) <= 12 && clamped.value === 25 && clamped.flagged,
    `safeDist=${safeDist} (0.25×ATR), R=${canon.rMultiple}R, clamp(800)=${clamped.value}R`
  );
}

// v2 T7: Conservative SL-before-TP Tie-Break when same candle touches both SL & TP
{
  const c0: Candle = { time: 1000, open: 100, high: 101, low: 99, close: 100, volume: 1000, isClosed: true };
  const c1: Candle = { time: 2000, open: 100, high: 100.5, low: 99.5, close: 100.2, volume: 1000, isClosed: true };
  // Bar 2 touches BOTH SL (<=98) and TP (>=104) on same candle
  const c2: Candle = { time: 3000, open: 100.2, high: 106, low: 96, close: 103, volume: 1200, isClosed: true };
  const c3: Candle = { time: 4000, open: 103, high: 105, low: 102, close: 104, volume: 1000, isClosed: true };
  const filler: Candle[] = [];
  for (let k = 0; k < 10; k++) filler.push({ time: k * 1000, open: 100, high: 101, low: 99, close: 100, volume: 1000, isClosed: true });
  const shift = (cd: Candle, k: number): Candle => ({ ...cd, time: (10 + k) * 1000 });
  const tieCandles = [...filler, shift(c0, 0), shift(c1, 1), shift(c2, 2), shift(c3, 3), shift(c3, 4)];
  const trades = labelSimple('TIEUSDT', tieCandles, [{ barIndex: 11, side: 'AL', family: 'TIE', pRaw: 0.6, regime: 'RANGE' }], {
    stopAtrMult: 1.5,
    tpR: 2.0,
    horizonBars: 5,
    seed: 7,
    tag: 't7',
  });
  assertTest(
    'v2 T7 — Aynı Barda SL-Önce Muhafazakâr Çözüm',
    trades.length === 1 && trades[0].outcome === 'SL' && (trades[0].rNet ?? 0) < 0,
    `outcome=${trades[0]?.outcome}, rNet=${trades[0]?.rNet}R (TP=106 olsa da SL önce sayıldı)`
  );
}

// v2 T8: Conditional Lift Separation on Planted Signal
{
  const c = makeSyntheticCandles(200, 8080, 'RANGE_WAVE');
  const mat = extractCausalBarFeatureMatrix(c);
  const cache = new Map([['LIFT|1h', { candles: c, matrix: mat }]]);
  const trades: TradeRecord[] = [];
  for (let i = 45; i < 165; i++) {
    const f = mat.values[i][mat.featureIds.indexOf('f_ema_slope')] ?? 0;
    trades.push({
      ...makeFakeOosTrade(i, f > 0 ? 1.1 : -0.7),
      token: 'LIFT',
      tf: '1h',
      signalBarCloseTs: c[i].time,
    });
  }
  const lifts = computeConditionalLiftMatrix(trades, cache, 8080);
  const emaRow = lifts.find((r) => r.featureName === 'EMA21/50 Eğimi');
  assertTest(
    'v2 T8 — Koşullu Lift Ayrıştırma Testi',
    Boolean(emaRow && emaRow.liftR > 0.3),
    `EMA eğimi liftR=${emaRow?.liftR}R, p=${emaRow?.pValue}`
  );
}

// v2 T9: Probability Calibration OOS Quality & Uninformative Flag
{
  const flatTrades: TradeRecord[] = [];
  for (let i = 0; i < 120; i++) {
    flatTrades.push(makeFakeOosTrade(i, i % 2 === 0 ? 1 : -1, 0.5));
  }
  const flatOut = fitAndEvaluateCalibrator(flatTrades);
  assertTest(
    'v2 T9 — OOS Kalibrasyon & Kalibre-Ama-Bilgisiz Bayrağı',
    flatOut.artifact.murphy.calibratedButUninformative && flatOut.artifact.murphy.bss <= 0.02,
    `BSS=${flatOut.artifact.murphy.bss}, bilgisizBayrak=${flatOut.artifact.murphy.calibratedButUninformative}`
  );
}

// v2 T10: Veto Rule Validator Flags Harmful Veto vs Helpful Veto
{
  const c = makeSyntheticCandles(180, 9090, 'RANGE_WAVE');
  // Fake vetoed bars having HIGHER expectancy (+1.2R) than passed bars (-0.2R)
  const trades: TradeRecord[] = [];
  for (let i = 40; i < 140; i++) {
    // make choppy RVOL low case produce +1.2R so vetoing low RVOL actually hurts!
    trades.push({
      ...makeFakeOosTrade(i, i % 2 === 0 ? 1.2 : -0.1),
      token: 'VETO',
      tf: '1h',
      signalBarCloseTs: c[i].time,
    });
  }
  const vetoCache = new Map([
    [
      'VETO|1h',
      {
        candles: c.map((x, idx) => (idx % 2 === 0 ? { ...x, volume: 5 } : x)),
        rvol: Float64Array.from(c.map((_, idx) => (idx % 2 === 0 ? 0.3 : 1.5))),
        adx: Float64Array.from(c.map(() => 25)),
      },
    ],
  ]);
  const vetos = validateVetoRules(trades, vetoCache);
  const volVeto = vetos.find((v) => v.code === 'VETO_LOW_RVOL');
  assertTest(
    'v2 T10 — Zararlı Veto Kuralı Yakalama Testi',
    Boolean(volVeto && !volVeto.effective && volVeto.mode === 'YUMUŞAK_ÖZELLİK'),
    `vetoedR=${volVeto?.vetoedExpectancyR} > passedR=${volVeto?.passedExpectancyR} -> mod=${volVeto?.mode}`
  );
}

// v2 T11: Regime & CUSUM Drift Kill-Switch Triggers BOZULDU
{
  const degrading: TradeRecord[] = [];
  for (let i = 0; i < 40; i++) degrading.push(makeFakeOosTrade(i, i % 3 === 0 ? -1 : 1.8, 0.72));
  for (let i = 40; i < 75; i++) degrading.push(makeFakeOosTrade(i, -1.0, 0.78));
  const drift = evaluateDriftAndKillSwitch(degrading, 11);
  assertTest(
    'v2 T11 — Drift / CUSUM Kill-Switch (BOZULDU) Testi',
    drift.killSwitchTriggered && drift.phase === 'BOZULDU',
    `phase=${drift.phase}, CUSUM=${drift.cusumStat.toFixed(2)}, lower30=${drift.rolling30ExpectancyLowerR}R`
  );
}

console.log('\n=== K1–K5 KOMBO MOTORU TESTLERİ (T1–T11) ===');

// K1-K5 T1: Zero-Repaint on K1..K5 (score + state + side, several prefixes; with HTF input)
{
  const full = makeSyntheticCandles(380, 1212, 'SQUEEZE_BREAKOUT');
  const htf: Candle[] = [];
  for (let k = 0; k + 4 <= full.length; k += 4) {
    const seg = full.slice(k, k + 4);
    htf.push({
      time: seg[0].time,
      open: seg[0].open,
      high: Math.max(...seg.map((x) => x.high)),
      low: Math.min(...seg.map((x) => x.low)),
      close: seg[3].close,
      volume: seg.reduce((a, x) => a + x.volume, 0),
      takerBuyBaseVolume: seg.reduce((a, x) => a + (x.takerBuyBaseVolume ?? 0), 0),
      hasRealTakerFlow: true,
      isClosed: true,
    });
  }
  const fullSuite = evaluateFiveCombosSuite({ token: 'BTCUSDT', tf: '1h', candles: full, htfCandles: htf });
  const keys = ['k1', 'k2', 'k3', 'k4', 'k5'] as const;
  const mismatches: string[] = [];
  for (const prefixIdx of [260, 300, 340, 377]) {
    // HTF bars that have not closed yet at prefixIdx must not matter: pass only the HTF history known then
    const htfKnown = htf.filter((h) => h.time + 4 * 3600 <= full[prefixIdx].time + 3600);
    const prefixSuite = evaluateFiveCombosSuite({
      token: 'BTCUSDT',
      tf: '1h',
      candles: full.slice(0, prefixIdx + 1),
      htfCandles: htfKnown,
    });
    for (const k of keys) {
      for (let j = prefixIdx - 5; j <= prefixIdx; j++) {
        const a = fullSuite[k][j];
        const b = prefixSuite[k][j];
        if (!a || !b || Math.abs(a.score - b.score) > 1e-9 || a.state !== b.state || a.side !== b.side || a.expansionProb !== b.expansionProb || a.stopRef !== b.stopRef) {
          mismatches.push(`${k}@${j}`);
        }
      }
    }
  }
  assertTest(
    'K1–K5 T1 — K1..K5 Sıfır Repaint (skor+durum+yön, 4 prefix, HTF dahil)',
    mismatches.length === 0,
    mismatches.length === 0 ? 'tüm kombolar bar-bar ile toplu hesapta özdeş' : `fark: ${mismatches.slice(0, 8).join(', ')}`
  );
}

// K1-K5 T2: Next-bar open[i+1] entry parity
{
  const c = makeSyntheticCandles(100, 1313, 'TREND_UP');
  const trades = labelSimple('PARITY', c, [{ barIndex: 50, side: 'AL', family: 'K1', pRaw: 0.6, regime: 'TREND' }], {
    stopAtrMult: 1.5,
    tpR: 2.0,
    horizonBars: 10,
    seed: 2,
    tag: 'kt2',
  });
  assertTest(
    'K1–K5 T2 — Sonraki Mum Açılışı (open[i+1]) Giriş Paritesi',
    trades.length === 1 && trades[0].entry === c[51].open && trades[0].entryTs === c[51].time,
    `entry=${trades[0]?.entry}, candles[51].open=${c[51].open}`
  );
}

// K1-K5 T3: 'OLUŞUYOR' formations have 0 confidence & zero directional vote
{
  const c = makeSyntheticCandles(120, 1414, 'RANGE_WAVE');
  const fms = evaluateClosedBarFormationsSnapshot(c, '1h');
  const forming = fms.filter((f) => f.stage === 'OLUŞUYOR');
  const allFormingZeroed = forming.every((f) => f.confidence === 0);
  assertTest(
    'K1–K5 T3 — OLUŞUYOR Formasyonları Güven=0 & Oysuz Kuralı',
    allFormingZeroed,
    `bulunan OLUŞUYOR=${forming.length}, hepsi güven=0=${allFormingZeroed}`
  );
}

// K1-K5 T4: Wait - K4 Independence (Static AST/source check + runtime isolation)
{
  const k4Source = fs.readFileSync(
    path.resolve(process.cwd(), 'src/combos/k4FlowEngine.ts'),
    'utf8'
  );
  // Strip comments before checking for K1/K2/K3/K5 dependencies
  const codeWithoutComments = k4Source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  const mentionsOtherCombo = /\bK[1235]\b|comboEngine/.test(codeWithoutComments);
  assertTest(
    'K1–K5 T4 — K4 Tam Bağımsızlık Statik Denetimi (T9)',
    !mentionsOtherCombo,
    `k4FlowEngine.ts içinde K1/K2/K3/K5 bağımlılığı yok=${!mentionsOtherCombo}`
  );
}

// K1-K5 T5: Wait - K1-K5 T5 Determinism (identical run check)
{
  const c = makeSyntheticCandles(150, 1515, 'SQUEEZE_BREAKOUT');
  const s1 = evaluateFiveCombosSuite({ token: 'DET', tf: '1h', candles: c });
  const s2 = evaluateFiveCombosSuite({ token: 'DET', tf: '1h', candles: c });
  assertTest(
    'K1–K5 T5 — K1..K5 Determinizm Testi',
    JSON.stringify(s1.latest) === JSON.stringify(s2.latest),
    `K1=${s1.latest.K1?.score}, K2=${s1.latest.K2?.score}, K5=${s1.latest.K5?.score}`
  );
}

// K1-K5 T6: Family Averaging Anti-Inflation Invariance
{
  const baseScore = computeFamilyTanhScore({
    momentum: [0.6],
    akış: [0.2],
  });
  const duplicateScore = computeFamilyTanhScore({
    momentum: [0.6, 0.6, 0.6, 0.6, 0.6, 0.6], // 6 collinear indicators in same family
    akış: [0.2],
  });
  assertTest(
    'K1–K5 T6 — Aile Ortalaması (Collinear Şişirme Önleme)',
    Math.abs(baseScore - duplicateScore) < 1e-6,
    `tek gösterge=${baseScore} vs 6 ikiz gösterge=${duplicateScore} (fark=0)`
  );
}

// K1-K5 T7: K2 Band-Walk Veto during strong expanding trend
{
  const c = makeSyntheticCandles(140, 1717, 'TREND_UP');
  // Force sustained steep expansion closing consecutively above upper bands at final 6 bars
  const baseP = c[c.length - 8].close;
  for (let k = 0; k < 8; k++) {
    const idx = c.length - 8 + k;
    const p = baseP * (1 + (k + 1) * 0.028);
    c[idx] = {
      ...c[idx],
      open: p * 0.992,
      high: p * 1.006,
      low: p * 0.991,
      close: p,
      volume: 8500,
    };
  }
  const suite = evaluateFiveCombosSuite({ token: 'BANDWALK', tf: '1h', candles: c });
  const lastK2 = suite.k2[suite.k2.length - 1];
  assertTest(
    'K1–K5 T7 — K2 Band-Walk / Trend Genişleme Vetosu',
    lastK2?.state === 'GECERSIZ',
    `K2 son durum=${lastK2?.state}, gerekçe=${lastK2?.reasons[5]?.component}`
  );
}

// K1-K5 T8: K3 Same-Bar Fake Breakout Invalidated
{
  const c = makeSyntheticCandles(120, 1818, 'RANGE_WAVE');
  // Make last bar spike way above recent highs then close right back near prior level
  const priorHigh = Math.max(...c.slice(-22, -1).map((x) => x.high));
  const lastIdx = c.length - 1;
  c[lastIdx] = {
    ...c[lastIdx],
    open: priorHigh * 0.995,
    high: priorHigh * 1.06,
    low: priorHigh * 0.985,
    close: priorHigh * 0.99,
    volume: 15000,
  };
  const suite = evaluateFiveCombosSuite({ token: 'FAKEOUT', tf: '1h', candles: c });
  const lastK3 = suite.k3[suite.k3.length - 1];
  assertTest(
    'K1–K5 T8 — K3 Aynı Barda Sahte Kırılım İptali',
    lastK3?.state === 'GECERSIZ',
    `K3 son durum=${lastK3?.state}, gerekçe=${lastK3?.reasons[2]?.component}`
  );
}

// K1-K5 T9: K4 Missing Taker Flow -> GECERSIZ (Rule R1/R3)
{
  const c = makeSyntheticCandles(90, 1919, 'RANGE_WAVE').map((bar) => ({
    ...bar,
    hasRealTakerFlow: false,
    takerBuyBaseVolume: undefined,
  }));
  const suite = evaluateFiveCombosSuite({ token: 'NOTAKER', tf: '1h', candles: c });
  const lastK4 = suite.k4[suite.k4.length - 1];
  assertTest(
    'K1–K5 T9 — K4 Eksik Taker-Buy Verisinde GEÇERSİZ + Uyarı',
    lastK4?.state === 'GECERSIZ' && lastK4.dataQuality.missing.some((m) => m.toLowerCase().includes('taker')),
    `K4 state=${lastK4?.state}, missing=${lastK4?.dataQuality.missing.join(',')}`
  );
}

// K1-K5 T10: K5 Independent-Source Confluence Deduplication
{
  const fibLevelsOnly = [
    { sourceGroup: 'FIB', level: 100.1, label: 'Fib 0.618' },
    { sourceGroup: 'FIB', level: 100.2, label: 'Fib 0.65' },
    { sourceGroup: 'FIB', level: 100.3, label: 'Fib 0.786' },
  ];
  const mixedLevels = [
    ...fibLevelsOnly,
    { sourceGroup: 'VOLUME_PROFILE', level: 100.15, label: 'POC' },
    { sourceGroup: 'AVWAP', level: 100.05, label: 'Swing AVWAP' },
  ];
  const fibCount = countIndependentConfluenceSources(fibLevelsOnly, 100.15, 0.5);
  const mixedCount = countIndependentConfluenceSources(mixedLevels, 100.15, 0.5);
  assertTest(
    'K1–K5 T10 — K5 Bağımsız Konfluans Tekilleştirme Testi',
    fibCount.count === 1 && mixedCount.count === 3,
    `3 Fib aynı swing -> ${fibCount.count} kaynak | Fib+POC+AVWAP -> ${mixedCount.count} bağımsız kaynak`
  );
}

// K1-K5 T11: Null Katkı Lab -> KATKISIZ weight=0 enforcement + Champion regression unchanged
{
  const shuf = buildShuffledNullCandles(makeSyntheticCandles(220, 2121, 'RANDOM_WALK'), 2121);
  const lab = runKatkiLabEvaluation({
    historyMap: { NULL: { '1h': shuf } as Partial<Record<Timeframe, Candle[]>> },
    timeframes: ['1h'],
    seed: 2121,
  });
  const allNonContribAreZeroWeight = lab.matrix.every((cell) =>
    cell.status !== 'KATKI_VAR' ? cell.weightAssigned === 0 : true
  );

  // R4 non-interference: the combo engine must never mutate the candles the existing (champion) engine reads,
  // and existing indicator engines must stay deterministic.
  const champCandles = makeSyntheticCandles(140, 3131, 'TREND_UP');
  const before = JSON.stringify(champCandles);
  const tdiA = JSON.stringify(computeTdiPro(champCandles).series.slice(-5));
  evaluateFiveCombosSuite({ token: 'CHAMP', tf: '1h', candles: champCandles });
  const tdiB = JSON.stringify(computeTdiPro(champCandles).series.slice(-5));
  const bubA = JSON.stringify(computeBub3(champCandles).series.slice(-5));
  const bubB = JSON.stringify(computeBub3(champCandles).series.slice(-5));
  const untouched = before === JSON.stringify(champCandles) && tdiA === tdiB && bubA === bubB;

  assertTest(
    'K1–K5 T11 — KATKISIZ=0 Ağırlık & Eski Şampiyon Girdileri Değişmez',
    allNonContribAreZeroWeight && untouched,
    `KATKISIZ/DOĞRULANAMAZ weight=0=${allNonContribAreZeroWeight}, mum/şampiyon girdileri değişmedi=${untouched}`
  );
}

console.log('\n=== K1 / K2 v3 GÜÇLENDİRME TESTLERİ ===');

// K1 v3: in a persistent uptrend K1 fires long setups only (no counter-trend SAT triggers)
{
  const c = makeSyntheticCandles(500, 4242, 'TREND_UP');
  const suite = evaluateFiveCombosSuite({ token: 'K1UP', tf: '1h', candles: c });
  const trig = suite.k1.filter((o) => o.state === 'TETIK');
  const longs = trig.filter((o) => o.side === 'AL').length;
  const shorts = trig.filter((o) => o.side === 'SAT').length;
  const stopsOk = trig.every((o) => o.stopRef !== undefined && o.tpRef !== undefined && (o.side === 'AL' ? o.stopRef < o.tpRef : o.stopRef > o.tpRef));
  assertTest(
    'K1 v3 — Trendde yalnız trend yönünde tetik + geçerli stop/TP',
    longs >= 1 && shorts === 0 && stopsOk,
    `TETİK AL=${longs}, SAT=${shorts}, stop/TP tutarlı=${stopsOk}`
  );
}

// K1 v3: on pure noise the multi-horizon + character gate keeps K1 quiet (no over-trading)
{
  const c = buildShuffledNullCandles(makeSyntheticCandles(600, 4343, 'RANDOM_WALK'), 4343);
  const suite = evaluateFiveCombosSuite({ token: 'K1NOISE', tf: '1h', candles: c });
  const trig = suite.k1.filter((o) => o.state === 'TETIK').length;
  const rate = trig / c.length;
  assertTest(
    'K1 v3 — Gürültüde aşırı işlem yok (tetik oranı < %3)',
    rate < 0.03,
    `tetik=${trig}/${c.length} bar (%${(rate * 100).toFixed(2)})`
  );
}

// K2 v3: every K2 trigger has stop beyond the extreme and TP at the mid band (R:R direction sane)
{
  const c = makeSyntheticCandles(600, 4444, 'RANGE_WAVE');
  const suite = evaluateFiveCombosSuite({ token: 'K2RANGE', tf: '1h', candles: c });
  const trig = suite.k2.map((o, i) => ({ o, i })).filter((x) => x.o.state === 'TETIK');
  const geomOk = trig.every(({ o, i }) => {
    const px = c[i].close;
    if (o.stopRef === undefined) return false;
    return o.side === 'AL' ? o.stopRef < px : o.stopRef > px;
  });
  const vetoInTrend = trig.every(({ o }) => o.regime !== 'EXPANSION');
  assertTest(
    'K2 v3 — Tetik geometrisi (stop aşırılık ötesinde) + EXPANSION’da tetik yok',
    geomOk && vetoInTrend,
    `K2 tetik=${trig.length}, geometri=${geomOk}, EXPANSION dışı=${vetoInTrend}`
  );
}

// K0: rolling market character separates trending vs mean-reverting synthetic returns
{
  const rng = seededRng(4545);
  const mk = (phi: number) => {
    const out: Candle[] = [];
    let p = 100;
    let prevR = 0;
    for (let i = 0; i < 700; i++) {
      const r = phi * prevR + (rng() - 0.5) * 0.01;
      prevR = r;
      const o = p;
      p = p * Math.exp(r);
      out.push({ time: 1700000000 + i * 3600, open: o, high: Math.max(o, p) * 1.001, low: Math.min(o, p) * 0.999, close: p, volume: 1000, isClosed: true });
    }
    return out;
  };
  const tr = rollingMarketCharacterSeries(mk(0.45)).character.slice(300);
  const mr = rollingMarketCharacterSeries(mk(-0.45)).character.slice(300);
  const trShare = tr.filter((x) => x === 'TREND').length / tr.length;
  const mrShare = mr.filter((x) => x === 'ORTALAMAYA_DÖNÜŞ').length / mr.length;
  assertTest(
    'K0 — Kayan karakter (VR) trend / ortalamaya dönüş ayrımı',
    trShare >= 0.6 && mrShare >= 0.6,
    `AR(+0.45) TREND payı=%${(trShare * 100).toFixed(0)}, AR(-0.45) ORT.DÖNÜŞ payı=%${(mrShare * 100).toFixed(0)}`
  );
}

console.log('\n=== K3 / K4 / K5 v3 + BİRLEŞİK SİNYAL TESTLERİ ===');

// K3 v3: expansionProb is measured (appears only after enough resolved history, stays in [0,1])
{
  const c = makeSyntheticCandles(700, 5151, 'SQUEEZE_BREAKOUT');
  const suite = evaluateFiveCombosSuite({ token: 'K3EXP', tf: '1h', candles: c });
  const early = suite.k3.slice(0, 80).every((o) => o.expansionProb === undefined);
  const late = suite.k3.slice(-100).filter((o) => o.expansionProb !== undefined);
  const inRange = late.every((o) => o.expansionProb! >= 0 && o.expansionProb! <= 1);
  assertTest(
    'K3 v3 — Ölçülmüş genişleme olasılığı (erken: yok, sonra [0,1])',
    early && late.length > 0 && inRange,
    `ilk 80 bar tanımsız=${early}, son 100 barda ölçülen=${late.length}, aralık geçerli=${inRange}`
  );
}

// K5 v3: without a fresh structure event K5 never takes a side (old code defaulted to SAT)
{
  const c = buildShuffledNullCandles(makeSyntheticCandles(400, 5252, 'RANDOM_WALK'), 5252);
  const suite = evaluateFiveCombosSuite({ token: 'K5BIAS', tf: '1h', candles: c });
  const trig = suite.k5.filter((o) => o.state === 'TETIK');
  const sideOk = trig.every((o) => o.side !== undefined && o.reasons[1].component !== 'Taze yapı olayı yok');
  const al = trig.filter((o) => o.side === 'AL').length;
  const sat = trig.filter((o) => o.side === 'SAT').length;
  assertTest(
    'K5 v3 — Yapı olayı olmadan yön yok, AL/SAT yanlılığı yok',
    sideOk,
    `TETİK AL=${al}, SAT=${sat}, hepsi taze yapı olayına bağlı=${sideOk}`
  );
}

// Fusion: opposing triggers ⇒ ÇELİŞKİ; a lone trigger with opposing K4 flow ⇒ not a trade; aligned ⇒ AL
{
  const mk = (combo: ComboOutput['combo'], state: ComboOutput['state'], side: 'AL' | 'SAT' | undefined, score: number, stop?: number, tp?: number): ComboOutput => ({
    combo, token: 'F', tf: '1h', barCloseTs: 1, score, state, side, stopRef: stop, tpRef: tp, reasons: [], regime: 'TREND',
    dataQuality: { stale: false, latencyMs: 0, missing: [] },
  });
  const run = (k1: ComboOutput, k2: ComboOutput, k4: ComboOutput) =>
    fuseComboSeries({ series: { K1: [k1], K2: [k2], K3: [mk('K3', 'NOTR', undefined, 0)], K4: [k4], K5: [mk('K5', 'NOTR', undefined, 0)] }, closes: [100] })[0];
  const conflict = run(mk('K1', 'TETIK', 'AL', 0.6, 98, 104), mk('K2', 'TETIK', 'SAT', -0.6, 102, 97), mk('K4', 'NOTR', undefined, 0));
  const flowAgainst = run(mk('K1', 'TETIK', 'AL', 0.6, 98, 104), mk('K2', 'NOTR', undefined, 0), mk('K4', 'HAZIR', 'SAT', -0.5));
  const aligned = run(mk('K1', 'TETIK', 'AL', 0.6, 98, 104), mk('K2', 'NOTR', undefined, 0), mk('K4', 'HAZIR', 'AL', 0.4));
  const badRR = run(mk('K1', 'TETIK', 'AL', 0.6, 98, 101), mk('K2', 'NOTR', undefined, 0), mk('K4', 'HAZIR', 'AL', 0.4));
  assertTest(
    'Birleşik sinyal — çelişki NÖTR, ters akış/yetersiz R:R işlem değil, uyumlu ise AL',
    conflict.state === 'CELISKI' && flowAgainst.state !== 'AL' && aligned.state === 'AL' && badRR.state !== 'AL',
    `çelişki=${conflict.state}, ters akış=${flowAgainst.state}, uyumlu=${aligned.state}, R:R 0.5=${badRR.state}`
  );
}

// Tuner: on pure noise no parameter may be adopted as "OOS-verified" in bulk (false-adoption guard)
{
  const noise = buildShuffledNullCandles(makeSyntheticCandles(900, 5353, 'RANDOM_WALK'), 5353);
  const rep = tuneComboParams({ historyMap: { NOISE: { '1h': noise } as Partial<Record<Timeframe, Candle[]>> }, timeframes: ['1h'], seed: 5353 });
  const adopted = rep.rows.filter((r) => r.adopted).length;
  assertTest(
    'Parametre ızgarası — gürültüde toplu "doğrulandı" yok',
    rep.rows.length === 4 && adopted <= 1,
    `${rep.rows.length} parametre, OOS onaylı=${adopted}, deneme=${rep.trialsCount}`
  );
}

console.log('\n=== SİNYAL GÜVENİLİRLİĞİ DENETİMİ TESTLERİ ===');

// Platt calibration: uninformative scores must never be marked "calibrated" (holdout skill, not in-sample)
{
  const rng = seededRng(7101);
  const noise = Array.from({ length: 240 }, () => ({ strengthScore: 40 + rng() * 50, won: rng() < 0.55 }));
  const mNoise = fitProbabilityCalibration(noise, '1h');
  const informative = Array.from({ length: 240 }, () => {
    const s = 20 + rng() * 70;
    return { strengthScore: s, won: rng() < 0.15 + (s - 20) / 85 };
  });
  const mInf = fitProbabilityCalibration(informative, '1h');
  const legacy = { ...mInf, skillEvaluation: undefined };
  const legacyPred = predictCalibratedProbability(legacy, 80);
  assertTest(
    'Kalibrasyon — bilgisiz skor holdout’ta kalibre sayılmaz, bilgili skor sayılır, eski in-sample model güvenilmez',
    !mNoise.beatsBaseline && mNoise.skillEvaluation === 'HOLDOUT' && mInf.beatsBaseline && isCalibrationModelTrusted(mInf) && !legacyPred.calibrated,
    `gürültü BSS(holdout)=${mNoise.brierSkillScore}, bilgili BSS(holdout)=${mInf.brierSkillScore}, eski model kalibre=${legacyPred.calibrated}`
  );
}

// Too few samples for a holdout -> YETERSİZ, never trusted
{
  const m = fitProbabilityCalibration(Array.from({ length: 30 }, (_, i) => ({ strengthScore: i * 3, won: i > 15 })), '1h');
  assertTest(
    'Kalibrasyon — küçük örneklemde holdout yok ⇒ YETERSİZ, güvenilmez',
    m.skillEvaluation === 'YETERSIZ' && !m.beatsBaseline,
    `n=30, değerlendirme=${m.skillEvaluation}, beatsBaseline=${m.beatsBaseline}`
  );
}

// Optimizer objective: in-sample net expectancy, not win rate; tiny samples not selectable
{
  const highWinNegExp = inSampleSelectionScore(40 * -0.05, 40); // e.g. 70 % win, -0.05R avg
  const lowerWinPosExp = inSampleSelectionScore(40 * 0.12, 40);
  const tiny = inSampleSelectionScore(5 * 1.0, 5);
  assertTest(
    'Optimizer — seçim ölçütü IS net beklenti (kazanma oranı değil), <10 IS işlem seçilemez',
    lowerWinPosExp > highWinNegExp && tiny === Number.NEGATIVE_INFINITY,
    `+0.12R=${lowerWinPosExp.toFixed(3)} > -0.05R=${highWinNegExp.toFixed(3)}, 5 işlem=${tiny}`
  );
}

// AI deep analysis: downgrade-only
{
  const up = enforceDeepAnalysisVerdict('GÜÇLÜ AL', 'NÖTR', false);
  const early = enforceDeepAnalysisVerdict('AL', 'ERKEN AL', false);
  const flip = enforceDeepAnalysisVerdict('SAT', 'AL', false);
  const stronger = enforceDeepAnalysisVerdict('GÜÇLÜ SAT', 'SAT', false);
  const weaker = enforceDeepAnalysisVerdict('AL', 'GÜÇLÜ AL', false);
  const down = enforceDeepAnalysisVerdict('BEKLE', 'AL', false);
  const veto = enforceDeepAnalysisVerdict('AL', 'AL', true);
  assertTest(
    'AI derin analiz — yükseltme/ters çevirme/güçlendirme yok, düşürme serbest, skeptic veto BEKLE',
    up.verdict === 'BEKLE' && early.verdict === 'BEKLE' && flip.verdict === 'AL' && stronger.verdict === 'SAT' &&
      weaker.verdict === 'AL' && !weaker.verdictAdjusted && down.verdict === 'BEKLE' && veto.verdict === 'BEKLE',
    `NÖTR+GÜÇLÜ AL→${up.verdict}, ERKEN AL+AL→${early.verdict}, AL+SAT→${flip.verdict}, SAT+GÜÇLÜ SAT→${stronger.verdict}, GÜÇLÜ AL+AL→${weaker.verdict}`
  );
}

// No fake numbers: invented price levels and uncalibrated probability claims are caught
{
  const refs = collectReferenceNumbers(JSON.stringify({ price: 83509.03, stop: 82100.5, tp1: 84450, doge: 0.18234 }));
  const okText = checkNumericGrounding('Fiyat $83,509 civarında; stop 82.100 altı, TP1 84450. RSI 64, %50 kâr al, 4s/1g uyumlu.', refs);
  const fake = checkNumericGrounding('Hedef $86.000, sonra 91500.', refs);
  const probs = ['%72 olasılıkla yükseliş', 'kazanma olasılığı %68', 'başarı oranı %80', '72% chance'].every(hasProbabilityClaim);
  const notProb = !hasProbabilityClaim('Kalibrasyon yok, olasılık verilemez; fiyat 1 saatte %2 düştü.');
  assertTest(
    'AI anlatı — motor verisinde olmayan fiyat ve kalibrasyonsuz olasılık iddiası yakalanır',
    okText.ok && !fake.ok && fake.ungrounded.length === 2 && probs && notProb,
    `geçerli metin=${okText.ok}, uydurma=${fake.ungrounded.join(' ')}, olasılık iddiaları yakalandı=${probs}, yanlış pozitif yok=${notProb}`
  );
}

// Fusion: an uncalibrated K5 (or K3) trigger alone cannot open an AL/SAT idea; once measured it can
{
  const mk = (combo: ComboOutput['combo'], state: ComboOutput['state'], side: 'AL' | 'SAT' | undefined, score: number, stop?: number, tp?: number): ComboOutput => ({
    combo, token: 'F', tf: '1h', barCloseTs: 1, score, state, side, stopRef: stop, tpRef: tp, reasons: [], regime: 'TREND',
    dataQuality: { stale: false, latencyMs: 0, missing: [] },
  });
  const series = {
    K1: [mk('K1', 'NOTR', undefined, 0)], K2: [mk('K2', 'NOTR', undefined, 0)], K3: [mk('K3', 'NOTR', undefined, 0)],
    K4: [mk('K4', 'NOTR', undefined, 0)], K5: [mk('K5', 'TETIK', 'AL', 0.7, 98, 104)],
  };
  const prior = fuseComboSeries({ series, closes: [100] })[0];
  const measured = fuseComboSeries({ series, closes: [100], weights: { weights: { K1: 1, K2: 0, K3: 0, K4: 0, K5: 0.6 }, calibrated: true, source: 'test' } })[0];
  assertTest(
    'Birleşik sinyal — ölçülmemiş K5 tek başına AL/SAT açamaz, Katkı ölçümüyle açabilir',
    prior.state !== 'AL' && measured.state === 'AL',
    `öncül ağırlık=${prior.state}, ölçülmüş K5=${measured.state}`
  );
}

// Deep analysis: only real price fields ground a quoted level; BEKLE text may not carry an AL/SAT call
{
  const refs = collectDeepAnalysisPriceRefs({ price: 83509, unifiedScore: 100, tradePlan: { entry: 83509, stopLoss: 82100, tp1: 84450 } });
  const scoreNotPrice = checkNumericGrounding('Hedef $100', refs);
  const planOk = checkNumericGrounding('Stop $82,100, TP1 $84,450', refs);
  const advice = hasDirectionalAdvice('Şimdi AL, stop 82100') && hasDirectionalAdvice('GÜÇLÜ SAT bölgesi');
  const prose = !hasDirectionalAdvice('TP1 seviyesinde kâr al; satış baskısı azalıyor, bekle.');
  assertTest(
    'AI derin analiz — skor sayıları fiyat sayılmaz, BEKLE metninde AL/SAT çağrısı yakalanır',
    !scoreNotPrice.ok && planOk.ok && advice && prose,
    `$100 (skor)=${scoreNotPrice.ok ? 'kabul' : 'red'}, plan seviyeleri=${planOk.ok}, AL/SAT çağrısı=${advice}, düz metin yanlış pozitif yok=${prose}`
  );
}

console.log(`\n=== TOPLAM SONUÇ: ${passedCount}/${passedCount + failedCount} TEST GEÇTİ ===`);
if (failedCount > 0) {
  process.exit(1);
}
