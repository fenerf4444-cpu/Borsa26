import assert from 'node:assert/strict';
import { Candle } from '../src/types/nexus';
import { computeNqSuite } from '../src/engine/nqSubPanels';
import { evaluateSignalEngine } from '../src/engine/signalEngine';
import { DEFAULT_SETTINGS } from '../src/utils/storage';
import { computeMarketHorizonDiagnosis, analyzeMacroAsset } from '../src/engine/macroEngine';
import { runWalkForwardBacktest } from '../src/engine/backtest';

function makeSyntheticCandles(count: number, mode: 'trend' | 'range' | 'squeeze' | 'volatile'): Candle[] {
  const out: Candle[] = [];
  let price = 100;
  const startTime = 1700000000;
  for (let i = 0; i < count; i++) {
    let ret = 0;
    let volScale = 0.012;
    if (mode === 'trend') {
      ret = 0.004 + Math.sin(i * 0.25) * 0.008;
    } else if (mode === 'range') {
      ret = Math.sin(i * 0.35) * 0.011;
    } else if (mode === 'squeeze') {
      volScale = i > count - 40 && i < count - 15 ? 0.0025 : 0.018;
      ret = i >= count - 15 ? 0.015 : Math.sin(i * 0.4) * volScale;
    } else {
      volScale = 0.035;
      ret = Math.cos(i * 0.6) * 0.028 + (i % 7 === 0 ? -0.04 : 0.012);
    }
    const open = price;
    const close = Math.max(5, open * Math.exp(ret));
    const spread = Math.max(open, close) * volScale;
    const high = Math.max(open, close) + spread * (0.4 + ((i * 13) % 10) / 15);
    const low = Math.max(1, Math.min(open, close) - spread * (0.4 + ((i * 7) % 10) / 15));
    const volume = 1000 + ((i * 193) % 900) + (Math.abs(ret) > 0.02 ? 2500 : 0);
    const takerBuyBaseVolume = volume * (close >= open ? 0.58 : 0.42);
    out.push({
      time: startTime + i * 3600,
      open,
      high,
      low,
      close,
      volume,
      takerBuyBaseVolume,
      quoteVolume: volume * close,
      hasRealTakerFlow: true,
      isClosed: true,
    });
    price = close;
  }
  return out;
}

function assertAllFinite(label: string, values: (number | null | undefined)[]) {
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined) continue;
    assert.ok(Number.isFinite(v), `${label}[${i}] is not finite: ${v}`);
  }
}

function approxEq(a: number | null, b: number | null, label: string, eps = 1e-9) {
  if (a === null || b === null) {
    assert.equal(a, b, `${label} null mismatch: ${a} vs ${b}`);
    return;
  }
  assert.ok(Math.abs(a - b) <= eps, `${label} mismatch: ${a} vs ${b}`);
}

console.log('1. Testing numerical stability across regimes...');
for (const mode of ['trend', 'range', 'squeeze', 'volatile'] as const) {
  const c = makeSyntheticCandles(240, mode);
  const suite = computeNqSuite(c, null, 'RANGE');
  assert.equal(suite.kernelFusion.series.length, c.length);
  assert.equal(suite.utFusionX.series.length, c.length);
  assert.equal(suite.vectorTrend.series.length, c.length);
  assert.equal(suite.structureAtlas.series.length, c.length);
  assert.equal(suite.compressionCorridor.series.length, c.length);
  assert.equal(suite.reversalMatrix.series.length, c.length);
  assert.equal(suite.flowPulse.series.length, c.length);
  assert.equal(suite.momentumVector.series.length, c.length);
  assert.equal(suite.divergenceGraph.series.length, c.length);
  assert.equal(suite.pressureRadar.series.length, c.length);
  assert.equal(suite.impulseCompression.series.length, c.length);
  assert.equal(suite.probabilityCompass.series.length, c.length);
  assert.equal(suite.ichimokuFusion?.series.length, c.length);

  assertAllFinite(`${mode}.kf.base`, suite.kernelFusion.series.map((p) => p.base));
  assertAllFinite(`${mode}.kf.upper90`, suite.kernelFusion.series.map((p) => p.upper90));
  assertAllFinite(`${mode}.ut.slowStop`, suite.utFusionX.series.map((p) => p.slowStop));
  assertAllFinite(`${mode}.vt.score`, suite.vectorTrend.series.map((p) => p.trendScore));
  assertAllFinite(`${mode}.cc.dcHigh`, suite.compressionCorridor.series.map((p) => p.donchianHigh));
  assertAllFinite(`${mode}.rm.top`, suite.reversalMatrix.series.map((p) => p.topScore));
  assertAllFinite(`${mode}.rm.bot`, suite.reversalMatrix.series.map((p) => p.bottomScore));
  assertAllFinite(`${mode}.mv.m`, suite.momentumVector.series.map((p) => p.m));
  assertAllFinite(`${mode}.ic.comp`, suite.impulseCompression.series.map((p) => p.composite));
  assertAllFinite(`${mode}.pc.win`, suite.probabilityCompass.series.map((p) => p.pNetWin));
  assertAllFinite(`${mode}.icf.kijun`, (suite.ichimokuFusion?.series ?? []).map((p) => p.kijun));
  assertAllFinite(`${mode}.icf.spanA`, (suite.ichimokuFusion?.series ?? []).map((p) => p.spanA));
}
console.log('   OK.');

console.log('2. Testing strict prefix-invariance (zero lookahead / zero repaint)...');
const full = makeSyntheticCandles(240, 'volatile');
const fullSuite = computeNqSuite(full, null, 'RANGE');
for (const T of [120, 150, 180, 220]) {
  const sliced = full.slice(0, T);
  const subSuite = computeNqSuite(sliced, null, 'RANGE');
  for (let i = 0; i < T; i++) {
    approxEq(subSuite.kernelFusion.series[i].base, fullSuite.kernelFusion.series[i].base, `T=${T} kf.base[${i}]`);
    approxEq(subSuite.kernelFusion.series[i].upper90, fullSuite.kernelFusion.series[i].upper90, `T=${T} kf.upper90[${i}]`);
    approxEq(subSuite.utFusionX.series[i].slowStop, fullSuite.utFusionX.series[i].slowStop, `T=${T} ut.slowStop[${i}]`);
    approxEq(subSuite.vectorTrend.series[i].trendScore, fullSuite.vectorTrend.series[i].trendScore, `T=${T} vt.score[${i}]`);
    approxEq(subSuite.structureAtlas.series[i].avwap, fullSuite.structureAtlas.series[i].avwap, `T=${T} st.avwap[${i}]`);
    approxEq(subSuite.compressionCorridor.series[i].donchianHigh, fullSuite.compressionCorridor.series[i].donchianHigh, `T=${T} cc.dcHigh[${i}]`);
    approxEq(subSuite.reversalMatrix.series[i].topScore, fullSuite.reversalMatrix.series[i].topScore, `T=${T} rm.top[${i}]`);
    approxEq(subSuite.reversalMatrix.series[i].bottomScore, fullSuite.reversalMatrix.series[i].bottomScore, `T=${T} rm.bot[${i}]`);
    approxEq(subSuite.flowPulse.series[i].rollingCvd, fullSuite.flowPulse.series[i].rollingCvd, `T=${T} fp.cvd[${i}]`);
    approxEq(subSuite.momentumVector.series[i].m, fullSuite.momentumVector.series[i].m, `T=${T} mv.m[${i}]`);
    approxEq(subSuite.impulseCompression.series[i].composite, fullSuite.impulseCompression.series[i].composite, `T=${T} ic.comp[${i}]`);
    approxEq(subSuite.probabilityCompass.series[i].pNetWin, fullSuite.probabilityCompass.series[i].pNetWin, `T=${T} pc.win[${i}]`);
    approxEq(subSuite.ichimokuFusion?.series[i]?.kijun ?? null, fullSuite.ichimokuFusion?.series[i]?.kijun ?? null, `T=${T} icf.kijun[${i}]`);
    assert.equal(subSuite.ichimokuFusion?.series[i]?.event ?? null, fullSuite.ichimokuFusion?.series[i]?.event ?? null, `T=${T} icf.event[${i}]`);
  }
}
console.log('   OK (all slices T=120,150,180,220 match prefix identically).');

console.log('3. Testing open trailing candle wild spike invariance in evaluateSignalEngine...');
const closedSet = makeSyntheticCandles(200, 'trend');
const withSpikeOpen: Candle[] = [
  ...closedSet,
  {
    time: closedSet[closedSet.length - 1].time + 3600,
    open: closedSet[closedSet.length - 1].close,
    high: closedSet[closedSet.length - 1].close * 3.5,
    low: closedSet[closedSet.length - 1].close * 0.2,
    close: closedSet[closedSet.length - 1].close * 2.4,
    volume: 9999999,
    isClosed: false,
  },
];
const baseEval = evaluateSignalEngine({
  symbol: 'BTCUSDT',
  timeframe: '1h',
  candles: closedSet,
  weights: DEFAULT_SETTINGS.weights,
  params: DEFAULT_SETTINGS.indicatorParams,
  confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
  aggressiveness: DEFAULT_SETTINGS.aggressiveness,
  accountBalanceUsdt: 1000,
  riskPerTradePct: 1.5,
});
const spikeEval = evaluateSignalEngine({
  symbol: 'BTCUSDT',
  timeframe: '1h',
  candles: withSpikeOpen,
  weights: DEFAULT_SETTINGS.weights,
  params: DEFAULT_SETTINGS.indicatorParams,
  confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
  aggressiveness: DEFAULT_SETTINGS.aggressiveness,
  accountBalanceUsdt: 1000,
  riskPerTradePct: 1.5,
});
assert.equal(spikeEval.finalClass, baseEval.finalClass);
assert.equal(spikeEval.unifiedScore, baseEval.unifiedScore);
assert.equal(spikeEval.confidence, baseEval.confidence);
assert.equal(spikeEval.nqSuite?.kernelFusion.currentZ, baseEval.nqSuite?.kernelFusion.currentZ);
console.log('   OK.');

console.log('4. Testing v2/v4 audit invariants...');
const btSmall = runWalkForwardBacktest(
  'BTCUSDT',
  '1h',
  makeSyntheticCandles(140, 'range'),
  DEFAULT_SETTINGS.weights,
  DEFAULT_SETTINGS.indicatorParams,
  DEFAULT_SETTINGS.confidenceThreshold,
  0
);
assert.notEqual(btSmall.profitFactor, 9.99, 'profitFactor must never use 9.99 placeholder');
if (btSmall.totalTrades < 30) {
  assert.equal(btSmall.isInsufficientSample, true, '< 30 trades must flag isInsufficientSample');
}
assert.equal(btSmall.evaluationMode, 'RESEARCH_REPLAY');

const shortMacro = analyzeMacroAsset('BTC', 'BTC', 'sub', '$', makeSyntheticCandles(10, 'trend'), 'test');
assert.equal(shortMacro, null, 'analyzeMacroAsset returns null for <35 candles');

const horizon = computeMarketHorizonDiagnosis(50, 'NÖTR', null, {}, null, {
  btc4h: makeSyntheticCandles(12, 'trend'),
  btc1d: makeSyntheticCandles(12, 'trend'),
  btc1w: makeSyntheticCandles(12, 'trend'),
  btc1M: makeSyntheticCandles(12, 'trend'),
  eth4h: null,
  eth1d: null,
  eth1w: null,
  updatedAt: Date.now(),
});
assert.equal(horizon.daily.rsi, null, '< 20 candles must yield rsi: null');
assert.equal(horizon.daily.trendTag, 'VERİ YOK');
assert.ok(!horizon.daily.direction.includes('KESİN'));
assert.ok(!horizon.weekly.direction.includes('KESİN'));
assert.ok(!horizon.monthly.direction.includes('KESİN'));
console.log('   OK.');

console.log('ALL NEXUS QE 4.0 VERIFICATION CHECKS PASSED.');
