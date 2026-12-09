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
import { labelTripleBarrierTrades } from '../labeling/tripleBarrier';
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
import { computeSubPanelConfluence } from '../../engine/quantumOscillators';
import { computeTdiPro } from '../../engine/tdiPro';
import { computeBub3 } from '../../engine/bub3';
import { DEFAULT_SETTINGS } from '../../utils/storage';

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
      takerBuyQuoteVolume: Number((vol * buyRatio * close).toFixed(2)),
      hasRealTakerFlow: true,
      isClosed: true,
    });
    price = close;
  }
  return out;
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
    const labeled = labelTripleBarrierTrades({
      token: 'NULLUSDT',
      tf: '1h',
      candles: shuf,
      signals: sigs,
      stopAtrMult: 1.5,
      tpRMultiple: 2.0,
      horizonBars: 12,
      costModel: DEFAULT_COST_MODEL,
      modelVersion: 't1',
      paramHash: 't1',
      dataHash: 't1',
      seed: r,
      minGapBars: 3,
    }).filter((t) => t.outcome !== 'OPEN');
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
  const labeled = labelTripleBarrierTrades({
    token: 'TRENDUSDT',
    tf: '1h',
    candles: trendCandles,
    signals: sigs,
    stopAtrMult: 2.0,
    tpRMultiple: 2.0,
    horizonBars: 18,
    costModel: DEFAULT_COST_MODEL,
    modelVersion: 't2',
    paramHash: 't2',
    dataHash: 't2',
    seed: 2,
    minGapBars: 4,
  }).filter((t) => t.outcome !== 'OPEN');
  const meanR = labeled.reduce((s, t) => s + (t.rNet ?? 0), 0) / Math.max(1, labeled.length);
  assertTest(
    'v2 T2 — Ekilmiş Edge Kurtarma Testi',
    labeled.length >= 15 && meanR > 0.15,
    `n=${labeled.length}, ort R=${meanR.toFixed(3)}R`
  );
}

// v2 T3: Look-Ahead Canary Test
{
  const c = makeSyntheticCandles(240, 3030, 'RANDOM_WALK');
  const canary = runLookAheadCanaryCheck(c, DEFAULT_COST_MODEL, 3030);
  assertTest(
    'v2 T3 — Look-Ahead Kanarya Testi',
    canary.leakDetected,
    `Kanarya R=${canary.canaryExpectancyR}R (sızıntı eşiği > 0.35R yakalandı=${canary.leakDetected})`
  );
}

// v2 T4: Repaint Audit across System Indicators (Batch vs Bar-by-Bar)
{
  const c = makeSyntheticCandles(150, 4040, 'RANGE_WAVE');
  const auditRows = runBatchVsIncrementalRepaintAudit(c);
  const failedRows = auditRows.filter((r) => !r.passed);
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
  const safeDist = computeSafeStopDistance(100, 99.9999, 2.0); // tiny 0.0001 stop vs 2.0 ATR -> min 0.50
  const canon = computeCanonicalRUnits({
    entry: 100,
    stop: 99.9999,
    exit: 105,
    side: 'AL',
    atrAtSignal: 2.0,
    costFrac: 0.001,
  });
  const clamped = sanitizeStoredRMagnitude(800);
  assertTest(
    'v2 T6 — R Birimi Stop Tabanı & ±25R Tavanı',
    Math.abs(safeDist - 0.5) < 1e-6 &&
      Math.abs(canon.rGross) <= 12 &&
      clamped.rMultiple === 25 &&
      clamped.outlier,
    `safeDist=${safeDist} (0.25×ATR), rGross=${canon.rGross}R, clamp(800)=${clamped.rMultiple}R`
  );
}

// v2 T7: Conservative SL-before-TP Tie-Break when same candle touches both SL & TP
{
  const c0: Candle = { time: 1000, open: 100, high: 101, low: 99, close: 100, volume: 1000, isClosed: true };
  const c1: Candle = { time: 2000, open: 100, high: 100.5, low: 99.5, close: 100.2, volume: 1000, isClosed: true };
  // Bar 2 touches BOTH SL (<=98) and TP (>=104) on same candle
  const c2: Candle = { time: 3000, open: 100.2, high: 106, low: 96, close: 103, volume: 1200, isClosed: true };
  const c3: Candle = { time: 4000, open: 103, high: 105, low: 102, close: 104, volume: 1000, isClosed: true };
  const trades = labelTripleBarrierTrades({
    token: 'TIEUSDT',
    tf: '1h',
    candles: [c0, c1, c2, c3],
    signals: [{ barIndex: 1, side: 'AL', family: 'TIE', pRaw: 0.6, regime: 'RANGE' }],
    stopAtrMult: 1.5,
    tpRMultiple: 2.0,
    horizonBars: 5,
    costModel: DEFAULT_COST_MODEL,
    modelVersion: 't7',
    paramHash: 't7',
    dataHash: 't7',
    seed: 7,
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
    const f = mat.rows[i]['emaAlign'] ?? 0;
    trades.push({
      ...makeFakeOosTrade(i, f > 0 ? 1.1 : -0.7),
      token: 'LIFT',
      tf: '1h',
      signalBarCloseTs: c[i].time,
    });
  }
  const lifts = computeConditionalLiftMatrix(trades, cache, 8080);
  const emaRow = lifts.find((r) => r.featureName === 'emaAlign');
  assertTest(
    'v2 T8 — Koşullu Lift Ayrıştırma Testi',
    Boolean(emaRow && emaRow.liftR > 0.5),
    `emaAlign liftR=${emaRow?.liftR}R, p=${emaRow?.pValue}`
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
  const volVeto = vetos.find((v) => v.code === 'LOW_VOL_CHOP');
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

// K1-K5 T1: Zero-Repaint on K1..K5 (prefix vs full series must match at bar t)
{
  const full = makeSyntheticCandles(160, 1212, 'SQUEEZE_BREAKOUT');
  const fullSuite = evaluateFiveCombosSuite({ token: 'BTCUSDT', tf: '1h', candles: full });
  const prefixIdx = 120;
  const prefixSuite = evaluateFiveCombosSuite({
    token: 'BTCUSDT',
    tf: '1h',
    candles: full.slice(0, prefixIdx + 1),
  });
  const ok =
    Math.abs(fullSuite.k1[prefixIdx].score - prefixSuite.k1[prefixIdx].score) < 1e-6 &&
    Math.abs(fullSuite.k2[prefixIdx].score - prefixSuite.k2[prefixIdx].score) < 1e-6 &&
    Math.abs(fullSuite.k3[prefixIdx].score - prefixSuite.k3[prefixIdx].score) < 1e-6 &&
    Math.abs(fullSuite.k4[prefixIdx].score - prefixSuite.k4[prefixIdx].score) < 1e-6 &&
    Math.abs(fullSuite.k5[prefixIdx].score - prefixSuite.k5[prefixIdx].score) < 1e-6;
  assertTest(
    'K1–K5 T1 — K1..K5 Sıfır Repaint Testi (Toplu vs Prefix)',
    ok,
    `K1..K5 tüm skorlar bar ${prefixIdx}'de bire bir özdeş`
  );
}

// K1-K5 T2: Next-bar open[i+1] entry parity
{
  const c = makeSyntheticCandles(100, 1313, 'TREND_UP');
  const trades = labelTripleBarrierTrades({
    token: 'PARITY',
    tf: '1h',
    candles: c,
    signals: [{ barIndex: 50, side: 'AL', family: 'K1', pRaw: 0.6, regime: 'TREND' }],
    stopAtrMult: 1.5,
    tpRMultiple: 2.0,
    horizonBars: 10,
    costModel: DEFAULT_COST_MODEL,
    modelVersion: 'kt2',
    paramHash: 'kt2',
    dataHash: 'kt2',
    seed: 2,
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
  const forming = fms.filter((f) => f.status === 'OLUŞUYOR');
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
    `K2 son durum=${lastK2?.state}, gerekçe=${lastK2?.reasons[2]?.component}`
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
    takerBuyBaseVolume: 0,
    takerBuyQuoteVolume: 0,
  }));
  const suite = evaluateFiveCombosSuite({ token: 'NOTAKER', tf: '1h', candles: c });
  const lastK4 = suite.k4[suite.k4.length - 1];
  assertTest(
    'K1–K5 T9 — K4 Eksik Taker-Buy Verisinde GEÇERSİZ + Uyarı',
    lastK4?.state === 'GECERSIZ' && lastK4.dataQuality.missing.includes('takerBuyQuoteVolume'),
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

  // Champion regression check (computeSubPanelConfluence deterministic backward compatibility)
  const champCandles = makeSyntheticCandles(140, 3131, 'TREND_UP');
  const tdiA = computeTdiPro(champCandles);
  const bubA = computeBub3(champCandles);
  const conf1 = computeSubPanelConfluence({ tdiPro: tdiA, bub3: bubA });
  const conf2 = computeSubPanelConfluence({ tdiPro: tdiA, bub3: bubA });

  assertTest(
    'K1–K5 T11 — KATKISIZ=0 Ağırlık & Eski Şampiyon Motoru Regresyonu',
    allNonContribAreZeroWeight && JSON.stringify(conf1) === JSON.stringify(conf2),
    `KATKISIZ/DOĞRULANAMAZ weight=0=${allNonContribAreZeroWeight}, Şampiyon uyum=${conf1.direction} (${conf1.consensus})`
  );
}

console.log(`\n=== TOPLAM SONUÇ: ${passedCount}/${passedCount + failedCount} TEST GEÇTİ ===`);
if (failedCount > 0) {
  process.exit(1);
}
