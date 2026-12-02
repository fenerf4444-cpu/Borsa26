import assert from 'node:assert/strict';
import { Candle, TrackedSignalRecord } from '../src/types/nexus';
import { evaluateSignalEngine } from '../src/engine/signalEngine';
import { buildChartReadout } from '../src/engine/chartReadout';
import { evaluateCommanderV3, selectSetupFamily } from '../src/engine/commanderV3';
import {
  attemptImmutableSignalUpdate,
  computeScoreboardMetrics,
  resolveSignalOutcomeConservative,
} from '../src/engine/outcomeResolver';
import {
  computePBO,
  deflatedSharpeRatio,
  wilsonInterval,
} from '../src/engine/stats';
import {
  evaluateInvariantCore,
  getInvariantCoreHash,
  INVARIANT_CORE_HASH,
} from '../server/intelligence/invariantCore';
import { validateCommanderLlmResponse } from '../server/intelligence/commanderValidator';
import { SignalManager } from '../src/services/SignalManager';
import { getConfigHash } from '../src/config/nexusConfig';
import { DEFAULT_SETTINGS } from '../src/utils/storage';

function makeClosedCandles(count: number, mode: 'trend_up' | 'chop' | 'range'): Candle[] {
  const out: Candle[] = [];
  let price = 100;
  const startTime = 1710000000;
  for (let i = 0; i < count; i++) {
    let ret = 0;
    let volScale = 0.01;
    if (mode === 'trend_up') {
      ret = 0.0045 + Math.sin(i * 0.25) * 0.006;
    } else if (mode === 'chop') {
      ret = (i % 2 === 0 ? 1 : -1) * 0.009 + Math.sin(i * 0.8) * 0.004;
      volScale = 0.014;
    } else {
      ret = Math.sin(i * 0.35) * 0.011;
    }
    const open = price;
    const close = Math.max(10, open * Math.exp(ret));
    const spread = Math.max(open, close) * volScale;
    const high = Math.max(open, close) + spread * 0.6;
    const low = Math.max(1, Math.min(open, close) - spread * 0.6);
    const volume = 1500 + ((i * 137) % 700);
    out.push({
      time: startTime + i * 3600,
      open,
      high,
      low,
      close,
      volume,
      takerBuyBaseVolume: volume * (close >= open ? 0.6 : 0.4),
      quoteVolume: volume * close,
      hasRealTakerFlow: true,
      isClosed: true,
    });
    price = close;
  }
  return out;
}

console.log('T23. Deterministic ChartReadout equality across repeated runs...');
const candlesUp = makeClosedCandles(200, 'trend_up');
const runA = evaluateSignalEngine({
  symbol: 'BTCUSDT',
  timeframe: '1h',
  candles: candlesUp,
  weights: DEFAULT_SETTINGS.weights,
  params: DEFAULT_SETTINGS.indicatorParams,
  confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
  aggressiveness: DEFAULT_SETTINGS.aggressiveness,
  accountBalanceUsdt: 1000,
  riskPerTradePct: 1.5,
});
const runB = evaluateSignalEngine({
  symbol: 'BTCUSDT',
  timeframe: '1h',
  candles: candlesUp,
  weights: DEFAULT_SETTINGS.weights,
  params: DEFAULT_SETTINGS.indicatorParams,
  confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
  aggressiveness: DEFAULT_SETTINGS.aggressiveness,
  accountBalanceUsdt: 1000,
  riskPerTradePct: 1.5,
});
assert.ok(runA.chartReadout && runB.chartReadout, 'ChartReadout must be populated');
assert.deepEqual(runA.chartReadout, runB.chartReadout, 'ChartReadout must be bit-for-bit deterministic');
assert.equal(runA.chartReadout.status, 'COMPUTED');
console.log('   OK.');

console.log('T24. Unclosed trailing candle wild spike invariance on ChartReadout & CommanderV3...');
const withOpenTailSpike: Candle[] = [
  ...candlesUp,
  {
    time: candlesUp[candlesUp.length - 1].time + 3600,
    open: candlesUp[candlesUp.length - 1].close,
    high: candlesUp[candlesUp.length - 1].close * 4.0,
    low: candlesUp[candlesUp.length - 1].close * 0.25,
    close: candlesUp[candlesUp.length - 1].close * 2.5,
    volume: 99_999_999,
    isClosed: false,
  },
];
const runSpike = evaluateSignalEngine({
  symbol: 'BTCUSDT',
  timeframe: '1h',
  candles: withOpenTailSpike,
  weights: DEFAULT_SETTINGS.weights,
  params: DEFAULT_SETTINGS.indicatorParams,
  confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
  aggressiveness: DEFAULT_SETTINGS.aggressiveness,
  accountBalanceUsdt: 1000,
  riskPerTradePct: 1.5,
});
assert.deepEqual(runSpike.chartReadout, runA.chartReadout, 'Open candle must not alter ChartReadout');
assert.equal(runSpike.commanderV3?.statusLabel, runA.commanderV3?.statusLabel);
console.log('   OK.');

console.log('T25. MID / low-volume candle pattern context gets validContext=false...');
const midCandles = makeClosedCandles(60, 'range');
const midReadout = buildChartReadout({
  symbol: 'BTCUSDT',
  timeframe: '1h',
  candles: midCandles,
  atrValue: 2,
  regime: 'RANGE',
  htfAligned: true,
  geometry: null,
  nqSuite: undefined,
  nxOmega: {
    stateLabel: 'BEKLE',
    isPreview: false,
    candleDna: {
      barTime: midCandles[midCandles.length - 1].time,
      bodyPct: 40,
      upperWickPct: 30,
      lowerWickPct: 30,
      closePos: 0.5,
      rangeAtr: 0.9,
      volumeRatio: 0.5, // low relative volume < 0.9
      takerBuyRatio: 0.5,
      direction: 'NÖTR',
      label: 'Nötr Bar',
    },
    sequences: [],
    cusumEvent: 'NONE',
    cusumScore: 0,
    trapShield: {
      trapRiskScore: 10,
      chaseVeto: false,
      twoGreenNotBuyBlocked: false,
      btcShockFlag: false,
      flags: [],
      invalidationDistAtr: 1.5,
      zScore: 0.2,
    },
    patterns: [
      {
        name: 'Yutan Boğa',
        direction: 'AL',
        strength: 70,
        barTime: midCandles[midCandles.length - 1].time,
        barsAgo: 0,
        context: 'MID location pattern',
      },
    ],
    decisionCoveragePct: 70,
    availableFamilies: ['Trend'],
    missingFamilies: [],
    chartReadNarrative: 'Test',
    invalidations: [],
  },
  smcZones: [],
  pocPrice: 0,
  supports: [10], // far from price ~100 -> location = MID
  resistances: [500],
  stopLoss: 95,
  snapshotId: 'snap_mid_test',
});
assert.equal(midReadout.candles.length, 1);
assert.equal(midReadout.candles[0].context.location, 'MID');
assert.equal(midReadout.candles[0].validContext, false);
assert.equal(selectSetupFamily('RANGE', midReadout), 'NONE');
console.log('   OK.');

console.log('T26 & T29. Deflated Sharpe Ratio & PBO anti-overfit gates...');
const dsrSingle = deflatedSharpeRatio(0.35, 60, 1);
const dsrManyTrials = deflatedSharpeRatio(0.35, 60, 200);
assert.ok(
  dsrManyTrials < dsrSingle,
  `DSR with 200 trials (${dsrManyTrials}) must be stricter than 1 trial (${dsrSingle})`
);
const pboRandom = computePBO([0.12, 0.25, 0.41, 0.18, 0.35]);
assert.equal(pboRandom, 1);
const wilsonLowSmall = wilsonInterval(7, 10).low;
assert.ok(wilsonLowSmall < 0.5, 'Small n=10 Wilson lower bound should guard against false 70% certainty');
console.log('   OK.');

console.log('T32. Asymmetric Commander LLM validator rejects upgrades & flips, allows downgrade...');
const upgradeAttempt = validateCommanderLlmResponse(
  {
    summary: 'Fiyat güçlü görünüyor ama bu sadece test özeti.',
    bullCase: ['Momentum pozitif'],
    bearCase: ['Direnç yakın'],
    weakestAssumption: 'Hacim düşük',
    whatWouldChangeMyMind: 'Destek kırılımı',
    downgradeRecommended: false,
    proposedAction: 'AL',
  },
  'BEKLE',
  INVARIANT_CORE_HASH
);
assert.equal(upgradeAttempt.ok, false);
assert.match(upgradeAttempt.error ?? '', /UPGRADE_REJECTED/);

const flipAttempt = validateCommanderLlmResponse(
  {
    summary: 'Yönü tersine çevirmeye çalışan geçersiz çıktı testi.',
    bullCase: ['Boğa'],
    bearCase: ['Ayı'],
    weakestAssumption: 'Test',
    whatWouldChangeMyMind: 'Test',
    downgradeRecommended: false,
    proposedAction: 'SAT',
  },
  'AL',
  INVARIANT_CORE_HASH
);
assert.equal(flipAttempt.ok, false);
assert.match(flipAttempt.error ?? '', /DIRECTION_FLIP_REJECTED/);

const validDowngrade = validateCommanderLlmResponse(
  {
    summary: 'Makro rüzgar ters olduğu için mevcut AL adayı BEKLE seviyesine çekilmelidir.',
    bullCase: ['LTF trend yukarı'],
    bearCase: ['Makro BTC.D ters baskı yapıyor'],
    weakestAssumption: 'RVOL eşik sınırında',
    whatWouldChangeMyMind: 'BTC.D geri çekilirse',
    downgradeRecommended: true,
    downgradeReason: 'Makro USDT.D sıçraması nedeniyle likidite riski yüksek.',
  },
  'AL',
  INVARIANT_CORE_HASH
);
assert.equal(validDowngrade.ok, true);
assert.equal(validDowngrade.downgraded, true);
assert.equal(validDowngrade.validatedAction, 'BEKLE');
console.log('   OK.');

console.log('T33. Deterministic CommanderV3 works without LLM...');
assert.ok(runA.commanderV3, 'commanderV3 must be computed deterministically');
assert.ok(runA.commanderV3.bullCase.length >= 1);
assert.ok(runA.commanderV3.bearCase.length >= 1);
assert.ok(runA.commanderV3.weakestAssumption.length > 5);
assert.ok(runA.commanderV3.whatWouldChangeMyMind.length > 5);
assert.match(runA.commanderV3.calibrationLabel, /KALİBRASYON YOK/);
console.log('   OK.');

console.log('T35 & T36. Conservative outcome resolution (stop-first) & immutable ledger guard...');
const openSig: TrackedSignalRecord = {
  id: 'sig_test_1',
  symbol: 'BTCUSDT',
  timeframe: '1h',
  time: 1710000000,
  direction: 'AL',
  signalClass: 'AL',
  confidence: 82,
  entryPrice: 100,
  stopLoss: 95,
  tp1: 110,
  tp2: 120,
  status: 'AÇIK',
  resultR: 0,
  reasons: ['Test kurulumu'],
};
const bothHitCandle: Candle = {
  time: 1710003600,
  open: 100,
  high: 125, // hits TP2
  low: 92,   // AND hits SL on same bar
  close: 115,
  volume: 5000,
  isClosed: true,
};
const resolved = resolveSignalOutcomeConservative(openSig, [bothHitCandle], 0.06);
assert.equal(resolved.status, 'SL VURDU', 'Same-candle SL + TP hit must resolve conservatively as SL first');
assert.ok(resolved.resultR < 0);

const mutatedAttempt = attemptImmutableSignalUpdate(openSig, { ...resolved, entryPrice: 105 });
assert.equal(mutatedAttempt.ok, false, 'Historical entry/SL/TP/direction mutation must be rejected');
const validOutcomeUpdate = attemptImmutableSignalUpdate(openSig, resolved);
assert.equal(validOutcomeUpdate.ok, true);
assert.equal(validOutcomeUpdate.record.status, 'SL VURDU');

const scoreboard = computeScoreboardMetrics([resolved]);
assert.equal(scoreboard.shadowModeActive, true, '< 30 resolved signals must keep shadow mode active');
console.log('   OK.');

console.log('T38, T39, T40. INVARIANT_CORE hash & hard vetoes (CHOP, HTF conflict, R:R < 1.5, loss streak)...');
assert.equal(INVARIANT_CORE_HASH, getInvariantCoreHash());
const invChop = evaluateInvariantCore({
  action: 'AL',
  regime: 'CHOP',
  entryPrice: 100,
  stopLoss: 95,
  atr: 2,
  netRR: 2.2,
  grossRR: 2.3,
  dataQuality: 0.9,
});
assert.equal(invChop.passed, false);
assert.ok(invChop.vetoCodes.includes('INV_CHOP_NO_TRADE'));

const invLowRR = evaluateInvariantCore({
  action: 'AL',
  regime: 'TREND',
  entryPrice: 100,
  stopLoss: 95,
  atr: 2,
  netRR: 1.2,
  grossRR: 1.3,
  dataQuality: 0.9,
});
assert.equal(invLowRR.passed, false);
assert.ok(invLowRR.vetoCodes.includes('INV_NET_RR_BELOW_MIN'));

const invStreak = evaluateInvariantCore({
  action: 'AL',
  regime: 'TREND',
  entryPrice: 100,
  stopLoss: 95,
  atr: 2,
  netRR: 2.0,
  grossRR: 2.1,
  dataQuality: 0.9,
  consecutiveLosses: 3,
});
assert.equal(invStreak.downgradeToWatch, true);
assert.equal(invStreak.passed, false);

// T39: HTF opposite conflict must not produce actionable AL
const htfConflicted = evaluateCommanderV3({
  symbol: 'BTCUSDT',
  timeframe: '1h',
  action: 'AL',
  finalClass: 'AL',
  confidence: 84,
  regime: 'TREND',
  htfAligned: false,
  htfDir4H: 'SAT',
  htfDir1D: 'SAT',
  rvol: 1.4,
  atr: 2,
  tradePlan: {
    direction: 'LONG',
    entry: 100,
    retestZoneLow: 99.5,
    retestZoneHigh: 100.5,
    stopLoss: 96,
    tp1: 106,
    tp2: 110,
    tp3: 114,
    riskReward: 2.0,
    estimatedDuration: '12s',
    invalidation: '96 altı',
    positionSizeUsdt: 100,
    positionQty: 1,
    riskAmountUsdt: 4,
  },
  chartReadout: runA.chartReadout,
});
assert.equal(htfConflicted.statusLabel, 'İZLE (HTF / REJİM)');
assert.equal(htfConflicted.actionableCandidate, false);
console.log('   OK.');

console.log('T41. SignalManager 3-bar anti-flip hysteresis...');
const mgr = new SignalManager();
const cfgHash = getConfigHash();
const baseAssess = {
  ...runA,
  unifiedScore: 62,
  confidence: 78,
  regime: 'TREND' as const,
  gates: runA.gates.map((g) => ({ ...g, veto: false })),
  simpleVerdict: { ...runA.simpleVerdict, action: 'AL' as const, badgeText: 'AL %78' },
  finalClass: 'AL' as const,
  tradePlan: { ...runA.tradePlan, direction: 'LONG' as const, entry: 100, stopLoss: 95 },
  commanderV3: runA.commanderV3 ? { ...runA.commanderV3, invariantPassed: true } : undefined,
};
const prevLock = mgr.buildCandidateLock(baseAssess, 1710000000, cfgHash, 72, null);
assert.equal(prevLock.action, 'AL');

// 1 bar later, mild pullback turns raw action to BEKLE with score 56 (>53) and SL intact -> should hold AL
const holdAssess = {
  ...baseAssess,
  unifiedScore: 56,
  simpleVerdict: { ...baseAssess.simpleVerdict, action: 'BEKLE' as const },
  finalClass: 'NÖTR' as const,
  tradePlan: { ...baseAssess.tradePlan, direction: 'BEKLE' as const },
};
const heldLock = mgr.buildCandidateLock(holdAssess, 1710003600, cfgHash, 72, prevLock);
assert.equal(heldLock.action, 'AL', 'Mild 1-bar pause without SL breach should hold settled AL');

// 1 bar later, weak counter-flip SAT with confidence 74 (< flipThreshold 82) -> filtered to BEKLE instead of flip-flopping
const flipAssess = {
  ...baseAssess,
  unifiedScore: 39,
  confidence: 74,
  simpleVerdict: { ...baseAssess.simpleVerdict, action: 'SAT' as const },
  finalClass: 'SAT' as const,
  tradePlan: { ...baseAssess.tradePlan, direction: 'SHORT' as const },
};
const filteredFlip = mgr.buildCandidateLock(flipAssess, 1710003600, cfgHash, 72, prevLock);
assert.equal(filteredFlip.action, 'BEKLE', 'Weak counter-flip within 3 bars must be dampened');
console.log('   OK.');

console.log('ALL NEXUS V3 COMMANDER VERIFICATION CHECKS PASSED.');
process.exit(0);
