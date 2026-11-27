import assert from 'node:assert/strict';
import { Candle } from '../src/types/nexus';
import { evaluateSignalEngine } from '../src/engine/signalEngine';
import { DEFAULT_SETTINGS } from '../src/utils/storage';
import {
  computeCandleDna,
  computeTrapShield,
  computeSequenceWindows,
} from '../src/engine/nxOmega';
import {
  MonthSchema,
  SymbolSchema,
  auditDatasetCandles,
  loadManifestCandles,
  parseCsvToDataBrainCandles,
  validateDataBrainUrl,
} from '../server/dataBrain';

function makeCandles(count: number): Candle[] {
  const out: Candle[] = [];
  let price = 60_000;
  const start = 1_700_000_000;
  for (let i = 0; i < count; i++) {
    const ret = 0.002 + Math.sin(i * 0.3) * 0.008;
    const open = price;
    const close = open * Math.exp(ret);
    const high = Math.max(open, close) * 1.004;
    const low = Math.min(open, close) * 0.996;
    out.push({
      time: start + i * 3600,
      open,
      high,
      low,
      close,
      volume: 1000 + (i % 5) * 150,
      hasRealTakerFlow: false,
      isClosed: true,
    });
    price = close;
  }
  return out;
}

console.log('1. Testing Candle DNA zero-range & null taker-flow guards...');
const zeroRangeBar: Candle[] = [
  { time: 1700000000, open: 100, high: 100, low: 100, close: 100, volume: 50, isClosed: true },
  { time: 1700003600, open: 100, high: 100, low: 100, close: 100, volume: 50, isClosed: true },
];
const dnaZero = computeCandleDna(zeroRangeBar, [1, 1]);
assert.equal(dnaZero.bodyPct, 0);
assert.equal(dnaZero.closePos, 0.5);
assert.equal(dnaZero.takerBuyRatio, null);

console.log('2. Testing 2-green-candles non-buy & chase veto Trap Shield guards...');
const baseClosed = makeCandles(40);
const weakGreen1: Candle = {
  time: baseClosed[baseClosed.length - 1].time + 3600,
  open: 62000,
  high: 62600,
  low: 61950,
  close: 62150,
  volume: 300,
  isClosed: true,
};
const weakGreen2: Candle = {
  time: weakGreen1.time + 3600,
  open: 62150,
  high: 62800,
  low: 62100,
  close: 62250,
  volume: 280,
  isClosed: true,
};
const trapSeries = [...baseClosed, weakGreen1, weakGreen2];
const atrMock = trapSeries.map(() => 300);
const trapDna = computeCandleDna(trapSeries, atrMock);
const trapSeq = computeSequenceWindows(trapSeries);
const trapRes = computeTrapShield({
  symbol: 'BTCUSDT',
  closedCandles: trapSeries,
  atrSeries: atrMock,
  candleDna: trapDna,
  sequences: trapSeq,
  tradePlan: {
    direction: 'LONG',
    entry: 62250,
    retestZoneLow: 62100,
    retestZoneHigh: 62300,
    stopLoss: 61500,
    tp1: 62800,
    tp2: 63500,
    tp3: 64200,
    riskReward: 1.67,
    estimatedDuration: '4-12 saat',
    invalidation: 'test',
    positionSizeUsdt: 100,
    positionQty: 0.001,
    riskAmountUsdt: 1,
  },
  action: 'AL',
  zScore: 2.35,
  nearestResistance: 62400,
});
assert.equal(trapRes.twoGreenNotBuyBlocked, true, '2 weak green candles should trigger guard');
assert.equal(trapRes.chaseVeto, true, '|z|>2 and wide bar/stop should trigger chaseVeto');

console.log('3. Testing open trailing candle invariance of nxOmega inside evaluateSignalEngine...');
const closed160 = makeCandles(160);
const withOpenSpike: Candle[] = [
  ...closed160,
  {
    time: closed160[closed160.length - 1].time + 3600,
    open: closed160[closed160.length - 1].close,
    high: closed160[closed160.length - 1].close * 2.5,
    low: closed160[closed160.length - 1].close * 0.4,
    close: closed160[closed160.length - 1].close * 2.1,
    volume: 9_999_999,
    isClosed: false,
  },
];
const evalBase = evaluateSignalEngine({
  symbol: 'BTCUSDT',
  timeframe: '1h',
  candles: closed160,
  weights: DEFAULT_SETTINGS.weights,
  params: DEFAULT_SETTINGS.indicatorParams,
  confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
  aggressiveness: DEFAULT_SETTINGS.aggressiveness,
  accountBalanceUsdt: 1000,
  riskPerTradePct: 1,
});
const evalWithOpen = evaluateSignalEngine({
  symbol: 'BTCUSDT',
  timeframe: '1h',
  candles: withOpenSpike,
  weights: DEFAULT_SETTINGS.weights,
  params: DEFAULT_SETTINGS.indicatorParams,
  confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
  aggressiveness: DEFAULT_SETTINGS.aggressiveness,
  accountBalanceUsdt: 1000,
  riskPerTradePct: 1,
});
assert.ok(evalBase.nxOmega && evalWithOpen.nxOmega);
assert.equal(evalWithOpen.nxOmega.isPreview, true);
assert.equal(evalBase.nxOmega.stateLabel, evalWithOpen.nxOmega.stateLabel);
assert.equal(evalBase.nxOmega.trapShield.trapRiskScore, evalWithOpen.nxOmega.trapShield.trapRiskScore);
assert.equal(evalBase.nxOmega.candleDna.barTime, evalWithOpen.nxOmega.candleDna.barTime);

console.log('4. Testing Data Brain Zod schemas, URL/path safeguards, and CSV audit...');
assert.equal(SymbolSchema.safeParse('btcusdt').success, true);
assert.equal(SymbolSchema.safeParse('../etc/passwd').success, false);
assert.equal(MonthSchema.safeParse('2026-10').success, true);
assert.equal(MonthSchema.safeParse('2026-13').success, false);

for (const badUrl of [
  'http://fapi.binance.com/fapi/v1/klines',
  'https://127.0.0.1/fapi/v1/klines',
  'https://169.254.169.254/latest/meta-data/',
  'https://evil.example.com/api/v3/klines',
  'https://api.binance.com/sapi/v1/capital/config/getall',
]) {
  assert.throws(() => validateDataBrainUrl(badUrl), `Expected blocked URL: ${badUrl}`);
}

assert.equal(loadManifestCandles('../../etc/passwd'), null);

const csvSample = [
  '1700000000000,100,105,99,104,500',
  '1700003600000,104,106,102,105,600',
  '1700003600000,104,106,102,105,600', // duplicate
  '1700010800000,105,108,104,107,0', // 1 missing gap + 0 volume
].join('\n');
const parsedCsv = parseCsvToDataBrainCandles(csvSample, '1h', 'binance_futures');
const audit = auditDatasetCandles(parsedCsv, '1h');
assert.equal(audit.barCount, 3);
assert.equal(audit.missingGaps, 1);
assert.equal(audit.zeroVolumeBars, 1);

console.log('ALL DATA BRAIN & NX-OMEGA CHECKS PASSED!');
