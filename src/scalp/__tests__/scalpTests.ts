/**
 * Scalp Tarayıcı testleri: npx tsx src/scalp/__tests__/scalpTests.ts
 */
import { Candle } from '../../types/nexus';
import { computeScalpTf, simulateScalpTrade, scalpCostR } from '../scalpCompute';
import { klineRequestWeight, mergeCandles, parseClosedKlines, refreshLimitFor } from '../scalpFetcher';
import { buildScalpSetup, costLevelOf, summarizeR } from '../scalpPlan';
import { resolveLedgerEntry, ScalpLedgerEntry } from '../scalpLedger';

let failed = 0;
let passed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) passed++;
  else {
    failed++;
    console.error(`✗ ${name} ${detail}`);
  }
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function genCandles(n: number, stepSec: number, seed: number, endSec = Math.floor(Date.now() / 1000 / stepSec) * stepSec - stepSec): Candle[] {
  const r = rng(seed);
  const out: Candle[] = [];
  let p = 100;
  const t0 = endSec - (n - 1) * stepSec;
  let drift = 0;
  for (let i = 0; i < n; i++) {
    if (i % 60 === 0) drift = (r() - 0.5) * 0.004;
    const o = p;
    p = p * (1 + drift + (r() - 0.5) * 0.012);
    const h = Math.max(o, p) * (1 + r() * 0.003);
    const l = Math.min(o, p) * (1 - r() * 0.003);
    const v = 1000 + r() * 800;
    out.push({ time: t0 + i * stepSec, open: o, high: h, low: l, close: p, volume: v, quoteVolume: v * p, takerBuyBaseVolume: v * (0.3 + r() * 0.4), hasRealTakerFlow: true, isClosed: true });
  }
  return out;
}

// ---- 1. kline parsing drops the forming bar
{
  const now = 1_700_000_000_000;
  const row = (openMs: number, closeMs: number) => [openMs, '1', '2', '0.5', '1.5', '10', closeMs, '15', 1, '4'];
  const rows = [row(now - 180_000, now - 120_001), row(now - 120_000, now - 60_001), row(now - 60_000, now + 59_999)];
  const parsed = parseClosedKlines(rows, '1m', now);
  check('parse: last (forming) row dropped', parsed.length === 2, `got ${parsed.length}`);
  check('parse: all closed', parsed.every((c) => c.isClosed));
  // Even if the API omitted the forming bar, a row whose close time is in the future is never kept
  const rows2 = [row(now - 120_000, now + 10), row(now - 60_000, now + 59_999)];
  check('parse: future close time rejected', parseClosedKlines(rows2, '1m', now).length === 0);
}

// ---- 2. request weights + incremental refresh
{
  check('weight 99 -> 1', klineRequestWeight(99) === 1);
  check('weight 100 -> 2', klineRequestWeight(100) === 2);
  check('weight 499 -> 2', klineRequestWeight(499) === 2);
  check('weight 500 -> 5', klineRequestWeight(500) === 5);
  const step = 300;
  const nowMs = 1_700_000_000_000;
  const nowSec = nowMs / 1000;
  const newestClosedOpen = Math.floor(nowSec / step) * step - step;
  const upToDate = genCandles(50, step, 1, newestClosedOpen);
  check('refresh: nothing new ⇒ 0 requests', refreshLimitFor(upToDate, '5m', 498, nowMs) === 0);
  const behind2 = genCandles(50, step, 1, newestClosedOpen - 2 * step);
  const lim = refreshLimitFor(behind2, '5m', 498, nowMs);
  check('refresh: 2 bars behind ⇒ small request', lim === 5, `got ${lim}`);
  check('refresh: small request is weight 1', klineRequestWeight(lim) === 1);
  check('refresh: empty ⇒ full depth', refreshLimitFor(undefined, '5m', 498, nowMs) === 499);
  const merged = mergeCandles(upToDate.slice(0, 40), upToDate.slice(35), 45);
  check('merge: dedupe + cap', merged.length === 45 && merged[44].time === upToDate[49].time);
}

// ---- 3. trade simulation rules
{
  const open = [100, 100, 100, 100];
  const high = [101, 103, 101, 101];
  const low = [99, 97, 99, 99];
  const close = [100, 100, 100, 100];
  const both = simulateScalpTrade({ side: 'AL', entry: 100, stop: 98, target: 102, startIdx: 1, timeStopBars: 3, open, high, low, close });
  check('sim: stop counted before target in same bar', both?.reason === 'STOP' && both.grossR === -1, JSON.stringify(both));
  const gapOpen = [100, 100, 96, 100];
  const gap = simulateScalpTrade({ side: 'AL', entry: 100, stop: 98, target: 110, startIdx: 1, timeStopBars: 3, open: gapOpen, high: [101, 101, 97, 101], low: [99, 99, 95, 99], close });
  check('sim: gap through stop fills at open', gap?.reason === 'STOP' && gap.exitPrice === 96, JSON.stringify(gap));
  const time = simulateScalpTrade({ side: 'SAT', entry: 100, stop: 102, target: 95, startIdx: 1, timeStopBars: 2, open, high: [101, 101, 101, 101], low: [99, 99, 99, 99], close: [100, 99, 99.5, 100] });
  check('sim: time-stop exits at close of last bar', time?.reason === 'ZAMAN' && time.exitIdx === 2 && Math.abs(time.grossR - 0.25) < 1e-9, JSON.stringify(time));
  const incomplete = simulateScalpTrade({ side: 'AL', entry: 100, stop: 98, target: 110, startIdx: 2, timeStopBars: 5, open, high: [101, 101, 101, 101], low: [99, 99, 99, 99], close });
  check('sim: unfinished window ⇒ null (no peeking)', incomplete === null);
  const c1 = scalpCostR(100, 99.7, 0.3, 10, '1m');
  const c2 = scalpCostR(100, 97, 1.2, 10, '1h');
  check('cost: tight 1m stop costs much more R than wide 1h stop', c1 > 0.4 && c2 < 0.1, `${c1} ${c2}`);
  check('cost level thresholds', costLevelOf(0.1) === 'OK' && costLevelOf(0.2) === 'YUKSEK' && costLevelOf(0.5) === 'DUVAR');
}

// ---- 4. compute: closed bars only, deterministic, sane output
{
  const candles = genCandles(499, 300, 7);
  const htf = genCandles(99, 3600, 8);
  const base = { symbol: 'TESTUSDT', tf: '5m' as const, htfCandles: htf, timeStopBars: 10, targetMode: 'KOMBO' as const };
  const t0 = performance.now();
  const a = computeScalpTf({ ...base, candles });
  const ms = performance.now() - t0;
  const forming: Candle = { ...candles[candles.length - 1], time: candles[candles.length - 1].time + 300, close: 1e6, high: 1e6, isClosed: false };
  const b = computeScalpTf({ ...base, candles: [...candles, forming] });
  check('compute: forming bar ignored', JSON.stringify(a) === JSON.stringify(b));
  check('compute: no error', !a.error, a.error);
  check('compute: replay values finite', a.replay.netR.every(Number.isFinite));
  check('compute: signal fields finite when present', !a.signal || [a.signal.stop, a.signal.comboTarget, a.signal.entryRef].every(Number.isFinite));
  console.log(`  compute 5m/499 bar: ${ms.toFixed(0)} ms · replay n=${a.replay.netR.length} · son durum ${a.fusedState}`);
  const short = computeScalpTf({ ...base, candles: candles.slice(0, 80) });
  check('compute: too few bars ⇒ honest error, no signal', Boolean(short.error) && short.signal === null);

  // replay must not change when bars AFTER a resolved trade's window are altered (causality of past results)
  const k = 420;
  const r1 = computeScalpTf({ ...base, candles: candles.slice(0, k) });
  const altered = candles.slice(0, k + 30).map((c, i) => (i >= k ? { ...c, close: c.close * 1.5, high: c.high * 1.5 } : c));
  const r2 = computeScalpTf({ ...base, candles: altered });
  const prefix = r2.replay.netR.slice(0, r1.replay.netR.length);
  check('compute: resolved past replay trades are not rewritten by later bars', JSON.stringify(prefix) === JSON.stringify(r1.replay.netR), `${r1.replay.netR.length}`);

  // scan many seeds to find signals and exercise plan building
  let withSignal = 0;
  let setups = 0;
  for (let seed = 10; seed < 40; seed++) {
    const cs = genCandles(499, 300, seed);
    const r = computeScalpTf({ ...base, candles: cs });
    if (!r.signal) continue;
    withSignal++;
    const nowMs = (cs[cs.length - 1].time + 300 + 30) * 1000;
    const { setup, excluded } = buildScalpSetup({ r, nowMs, book: { bid: r.lastClose * 0.9999, ask: r.lastClose * 1.0001 }, ticker: null, targetMode: 'KOMBO', timeStopBars: 10, higher: [], sameSymbolOthers: [] });
    if (setup) {
      setups++;
      const numeric = [setup.livePrice, setup.stop, setup.target, setup.rrGross, setup.rrNet, setup.costR, setup.costPct, setup.driftR];
      check(`plan ${seed}: numbers finite`, numeric.every(Number.isFinite), JSON.stringify(numeric));
      check(`plan ${seed}: stop on the losing side`, setup.side === 'AL' ? setup.stop < setup.livePrice : setup.stop > setup.livePrice);
      check(`plan ${seed}: net R:R below gross`, setup.rrNet < setup.rrGross);
      check(`plan ${seed}: ladder ascending`, setup.ladder.every((l, i) => i === 0 || l.r > setup.ladder[i - 1].r));
    } else {
      check(`plan ${seed}: exclusion reason given`, Boolean(excluded));
    }
  }
  console.log(`  ${withSignal} sinyal / ${setups} plan (30 sentetik seri)`);
}

// ---- 5. plan exclusions
{
  const fake = {
    symbol: 'XUSDT',
    tf: '5m' as const,
    barCount: 499,
    lastClosedTs: Math.floor(Date.now() / 1000 / 300) * 300 - 300,
    lastClose: 100,
    atrPct: 0.4,
    calibrated: false,
    fusedState: 'AL' as const,
    directionScore: 0.6,
    fusedSide: 'AL' as const,
    fusedReasons: [],
    comboStates: { K1: null, K2: null, K3: null, K4: null, K5: null },
    signal: { side: 'AL' as const, ageBars: 0, triggerTs: Math.floor(Date.now() / 1000 / 300) * 300 - 300, entryRef: 100, stop: 99, comboTarget: 102, supporting: [], opposing: [], reasons: [], primaryReasons: [] },
    replay: { netR: [], skipped: 0, unresolved: 0, fromTs: 0, toTs: 0 },
  };
  const now = Date.now();
  const crossed = buildScalpSetup({ r: fake, nowMs: now, book: { bid: 98.9, ask: 98.95 }, targetMode: 'KOMBO', timeStopBars: 10, higher: [], sameSymbolOthers: [] });
  check('plan: price beyond stop ⇒ excluded', crossed.setup === null && crossed.excluded === 'STOP_GECILDI');
  const chased = buildScalpSetup({ r: fake, nowMs: now, book: { bid: 100.6, ask: 100.62 }, targetMode: 'KOMBO', timeStopBars: 10, higher: [], sameSymbolOthers: [] });
  check('plan: moved >0.5R ⇒ KAÇTI', chased.setup?.status === 'KACTI', JSON.stringify(chased.setup?.driftR));
  const ok = buildScalpSetup({ r: fake, nowMs: now, book: { bid: 99.99, ask: 100.01 }, targetMode: 'R1', timeStopBars: 10, higher: [], sameSymbolOthers: [] });
  check('plan: R1 target = entry + risk', ok.setup !== null && Math.abs(ok.setup.target - (100.01 + (100.01 - 99))) < 1e-9);
  check('plan: fresh status', ok.setup?.status === 'TAZE');
  check('plan: AL uses ask', ok.setup?.livePrice === 100.01);
  const stale = buildScalpSetup({ r: { ...fake, lastClosedTs: fake.lastClosedTs - 3600 }, nowMs: now, book: null, targetMode: 'KOMBO', timeStopBars: 10, higher: [], sameSymbolOthers: [] });
  check('plan: stale data ⇒ excluded', stale.excluded === 'BAYAT_VERI');
  const htfAgainst = buildScalpSetup({
    r: fake,
    nowMs: now,
    book: { bid: 99.99, ask: 100.01 },
    targetMode: 'KOMBO',
    timeStopBars: 10,
    higher: [{ ...fake, tf: '1h', fusedState: 'AKTIF_SAT', fusedSide: 'SAT', directionScore: -0.7, signal: null }],
    sameSymbolOthers: [],
  });
  check('plan: opposite HTF flagged', htfAgainst.setup?.htfAgainst === true);
}

// ---- 6. ledger resolution + summary
{
  const step = 300;
  const cs = genCandles(30, step, 3);
  const seenAt = (cs[10].time + 60) * 1000;
  const entry = cs[10].open;
  const e: ScalpLedgerEntry = {
    id: 'x', symbol: 'X', tf: '5m', side: 'AL', seenAt, entry, stop: entry * 0.5, target: entry * 2, timeStopBars: 5, costR: 0.1,
    costLevel: 'OK', htfAgainst: false, fresh: true, status: 'ACIK',
  };
  const res = resolveLedgerEntry(e, cs, Date.now());
  check('ledger: time-stop resolves on 5th bar incl. entry bar', res.status === 'KAPANDI' && res.exitReason === 'ZAMAN', JSON.stringify(res));
  const expected = (cs[14].close - entry) / (entry - entry * 0.5) - 0.1;
  check('ledger: net R = gross − cost', Math.abs((res.netR ?? 0) - expected) < 1e-3);
  const notYet = resolveLedgerEntry({ ...e, seenAt: (cs[28].time + 10) * 1000 }, cs, Date.now());
  check('ledger: stays open until window closes', notYet.status === 'ACIK');
  const s = summarizeR([0.5, -1, 1, -0.2]);
  check('summary: mean', s.meanR === 0.075 && s.n === 4 && s.ci95 !== null);
  check('summary: empty', summarizeR([]).meanR === null);
}

console.log(`\nScalp testleri: ${passed} geçti, ${failed} başarısız`);
if (failed > 0) process.exit(1);
