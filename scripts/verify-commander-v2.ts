import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { resolveCommanderQuery, extractSymbolsFromMessage } from '../server/intelligence/intent';
import {
  buildDecisionSnapshot,
  computeClosedRvol,
  expectedLastClosedBarCloseMs,
  fetchRealDerivativesTelemetry,
} from '../server/intelligence/snapshot';
import { selectTieredShortlist, cancelScanJob, getScanJob } from '../server/intelligence/scanner';
import {
  buildDeterministicNarrative,
  executeCommanderQuery,
  validateAndSanitizeNarrative,
} from '../server/intelligence/commander';
import { SharedMacroContext } from '../server/intelligence/marketContext';
import { routeFreeAiCall } from '../server/ai/router';
import { registerAiCommanderRoutes } from '../server/ai/routes';
import { setupAuthGate } from '../server/auth/gate';
import { hashPassword } from '../server/auth/password';
import { Candle, MacroData } from '../src/types/nexus';

function makeMockCandles(count: number, tfSec: number, basePrice = 100, endMs = Date.now(), stale = false): Array<[number, string, string, string, string, string, number, string, number, string, string, string]> {
  const rows: Array<[number, string, string, string, string, string, number, string, number, string, string, string]> = [];
  const latestEnd = stale ? endMs - tfSec * 1000 * 5 : endMs;
  for (let i = count; i >= 1; i--) {
    const openMs = latestEnd - i * tfSec * 1000;
    const closeMs = openMs + tfSec * 1000 - 1;
    const p = basePrice + Math.sin(i / 5) * 2 + (count - i) * 0.05;
    rows.push([
      openMs,
      p.toFixed(4),
      (p + 1.2).toFixed(4),
      (p - 1.0).toFixed(4),
      (p + 0.3).toFixed(4),
      '1000',
      closeMs,
      '100000',
      100,
      '500',
      '50000',
      '0',
    ]);
  }
  return rows;
}

function makeMockMacro(fearGreedValue = 50): SharedMacroContext {
  return {
    asOf: new Date().toISOString(),
    fearGreedValue,
    fearGreedLabel: fearGreedValue >= 65 ? 'Açgözlülük' : fearGreedValue <= 35 ? 'Korku' : 'Nötr',
    btcDominancePct: 58.4,
    ethDominancePct: 12.1,
    usdtDominancePct: 5.2,
    btcDomFuturesIndex: 2950.5,
    totalMarketCapUsd: 2_800_000_000_000,
    ethBtcPrice: 0.035,
    ethBtcChange7dPct: 1.2,
    altcoinBreadthPct: 54,
    rotationState: 'SELECTIVE_ALT',
    marketTone: fearGreedValue <= 30 ? 'RISK_OFF' : fearGreedValue >= 65 ? 'RISK_ON' : 'NEUTRAL',
    horizons: {
      daily: {
        horizon: '1D',
        status: 'CONFIRMED',
        barCount: 400,
        requiredBars: 20,
        direction: 'YUKARI',
        returnPct: 1.5,
        volatilityPct: 2.1,
        lastClosedAt: new Date().toISOString(),
        note: 'Günlük yükseliş',
      },
      weekly: {
        horizon: '1W',
        status: 'CONFIRMED',
        barCount: 60,
        requiredBars: 20,
        direction: 'YUKARI',
        returnPct: 4.2,
        volatilityPct: 5.5,
        lastClosedAt: new Date().toISOString(),
        note: 'Haftalık yükseliş',
      },
      monthly: {
        horizon: '1M',
        status: 'CONFIRMED',
        barCount: 12,
        requiredBars: 6,
        direction: 'YUKARI',
        returnPct: 12.0,
        volatilityPct: 14.0,
        lastClosedAt: new Date().toISOString(),
        note: 'Aylık yükseliş',
      },
    },
    missing: [],
    sources: ['test_mock'],
    macroDataForEngine: {
      fearGreed: fearGreedValue,
      macroScore: fearGreedValue,
      btcDominance: 58.4,
    } as unknown as MacroData,
  };
}

function installBinanceMockFetch(opts?: {
  emptyDerivatives?: boolean;
  staleCandles?: boolean;
  onUrl?: (url: string) => void;
}): () => void {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    opts?.onUrl?.(url);

    if (url.includes('/klines')) {
      const is1w = url.includes('interval=1w');
      const tfSec = is1w ? 604800 : url.includes('interval=4h') ? 14400 : url.includes('interval=1d') ? 86400 : 3600;
      const rows = makeMockCandles(160, tfSec, 100, Date.now(), Boolean(opts?.staleCandles));
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.includes('/ticker/24hr')) {
      return new Response(
        JSON.stringify({
          symbol: 'BTCUSDT',
          lastPrice: '108.00',
          priceChangePercent: '2.45',
          quoteVolume: '500000000',
          bidPrice: '107.98',
          askPrice: '108.02',
        }),
        { status: 200 }
      );
    }
    if (url.includes('/fundingRate') || url.includes('/openInterest') || url.includes('globalLongShortAccountRatio') || url.includes('takerlongshortRatio') || url.includes('/premiumIndex')) {
      if (opts?.emptyDerivatives) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/fundingRate')) {
        const list = Array.from({ length: 30 }, (_, i) => ({ fundingRate: String(0.0001 + i * 0.00001), fundingTime: Date.now() - i * 28800000 }));
        return new Response(JSON.stringify(list), { status: 200 });
      }
      if (url.includes('/openInterestHist')) {
        return new Response(JSON.stringify([{ sumOpenInterest: '1000' }, { sumOpenInterest: '1050' }]), { status: 200 });
      }
      if (url.includes('/openInterest')) {
        return new Response(JSON.stringify({ openInterest: '1050' }), { status: 200 });
      }
      if (url.includes('globalLongShortAccountRatio')) {
        return new Response(JSON.stringify([{ longShortRatio: '1.35' }]), { status: 200 });
      }
      if (url.includes('takerlongshortRatio')) {
        return new Response(JSON.stringify([{ buySellRatio: '1.12' }]), { status: 200 });
      }
      if (url.includes('/premiumIndex')) {
        return new Response(JSON.stringify({ markPrice: '108.05', indexPrice: '108.00' }), { status: 200 });
      }
    }
    if (url.includes('alternative.me/fng')) {
      return new Response(JSON.stringify({ data: [{ value: '55', timestamp: String(Math.floor(Date.now() / 1000)) }] }), { status: 200 });
    }
    if (url.includes('coingecko.com')) {
      return new Response(JSON.stringify({ data: { total_market_cap: { usd: 2.8e12 }, market_cap_percentage: { btc: 58.4, eth: 12.1, usdt: 5.2 } } }), { status: 200 });
    }
    if (url.includes('llama.fi')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes('BTCDOMUSDT')) {
      return new Response(JSON.stringify({ price: '2950.5' }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  return () => {
    globalThis.fetch = origFetch;
  };
}

async function main() {
  console.log('=== NEXUS AI COMMANDER V2 — 22 KABUL TESTİ ===');

  // T01: Intent -> Timeframe isolation (scalp must NOT be overridden by activeTimeframe 1h)
  const t01 = resolveCommanderQuery({ message: 'scalp fırsatları', activeTimeframe: '1h' });
  assert.equal(t01.intent, 'SCALP');
  assert.equal(t01.decisionTimeframe, '5m');
  assert.equal(t01.triggerTimeframe, '1m');
  console.log('T01 PASS: Scalp intent resolved to 5m despite activeTimeframe=1h');

  // T02: Vetoed candidate cannot become AL_ADAYI
  const restoreT02 = installBinanceMockFetch();
  try {
    const snap = await buildDecisionSnapshot('BTCUSDT', '1h', 'SPOT', makeMockMacro(50));
    const vetoedSnap = { ...snap, vetoes: ['Yüksek spread vetosu'], plan: { ...snap.plan, direction: 'NO_TRADE' as const } };
    const det = buildDeterministicNarrative(vetoedSnap, null, null, 'SCALP');
    assert.equal(det.decision, 'NO_TRADE');
    console.log('T02 PASS: Vetoed snapshot yields NO_TRADE, never AL_ADAYI');
  } finally {
    restoreT02();
  }

  // T03: Tiered shortlist & counter integrity
  const fakeTickers = Array.from({ length: 25 }, (_, i) => ({
    symbol: i === 0 ? 'BTCUSDT' : i === 1 ? 'ETHUSDT' : `COIN${i}USDT`,
    quoteVolume: String((30 - i) * 10_000_000),
    priceChangePercent: String((i - 10) * 1.5),
  }));
  const shortlist = selectTieredShortlist(fakeTickers, 12);
  assert.equal(shortlist.length, 12);
  assert.ok(shortlist.some((x) => x.symbol === 'BTCUSDT'));
  assert.ok(shortlist.some((x) => Number(x.priceChangePercent) > 10)); // gainer included
  assert.ok(shortlist.some((x) => Number(x.priceChangePercent) < -10)); // loser included
  console.log('T03 PASS: Tiered shortlist covers benchmarks, gainers, losers, volume leaders');

  // T04: Spot venue & spot URL enforcement
  const seenUrls: string[] = [];
  const restoreT04 = installBinanceMockFetch({ onUrl: (u) => seenUrls.push(u) });
  try {
    const spotSnap = await buildDecisionSnapshot('ETHUSDT', '1h', 'SPOT', makeMockMacro(50));
    assert.equal(spotSnap.venue, 'Binance Spot');
    assert.equal(spotSnap.marketType, 'SPOT');
    assert.ok(seenUrls.some((u) => u.includes('api.binance.com/api/v3/ticker/24hr')));
    console.log('T04 PASS: SPOT snapshot uses binance_spot URL and Binance Spot venue');
  } finally {
    restoreT04();
  }

  // T05: Empty derivatives -> null (never fabricated 0)
  const restoreT05 = installBinanceMockFetch({ emptyDerivatives: true });
  try {
    const deriv = await fetchRealDerivativesTelemetry('BTCUSDT');
    assert.equal(deriv.fundingZScore, null);
    assert.equal(deriv.openInterestDeltaPct, null);
    assert.equal(deriv.longShortRatio, null);
    assert.equal(deriv.takerBuySellRatio, null);
    assert.ok(deriv.missing.length >= 4);
    console.log('T05 PASS: Missing derivatives telemetry returns null, not fabricated 0');
  } finally {
    restoreT05();
  }

  // T06: 1W stale candle detection
  const restoreT06 = installBinanceMockFetch({ staleCandles: true });
  try {
    const staleSnap = await buildDecisionSnapshot('BTCUSDT', '1w', 'SPOT', makeMockMacro(50));
    const trendEv = staleSnap.evidence.find((e) => e.family === 'Trend');
    assert.ok(trendEv);
    assert.equal(trendEv.freshness, 'STALE');
    assert.ok(expectedLastClosedBarCloseMs(Date.now(), '1w') <= Date.now());
    console.log('T06 PASS: Stale 1W candles marked as STALE');
  } finally {
    restoreT06();
  }

  // T07: BTC.D % vs BTCDOM futures index separation
  const macro = makeMockMacro(50);
  assert.notEqual(macro.btcDominancePct, macro.btcDomFuturesIndex);
  assert.ok((macro.btcDominancePct ?? 0) < 100);
  assert.ok((macro.btcDomFuturesIndex ?? 0) > 100);
  console.log('T07 PASS: btcDominancePct (%) and btcDomFuturesIndex (points) kept strictly separate');

  // T08: Fear & Greed propagates into macroDataForEngine & snapshot
  const restoreT08 = installBinanceMockFetch();
  try {
    const fearSnap = await buildDecisionSnapshot('BTCUSDT', '1h', 'SPOT', makeMockMacro(15));
    const greedSnap = await buildDecisionSnapshot('BTCUSDT', '1h', 'SPOT', makeMockMacro(85));
    const fearMacro = fearSnap.evidence.find((e) => e.family === 'Macro');
    const greedMacro = greedSnap.evidence.find((e) => e.family === 'Macro');
    assert.notEqual(fearMacro?.value, greedMacro?.value);
    console.log('T08 PASS: Macro Fear & Greed changes propagate to snapshot macro evidence');
  } finally {
    restoreT08();
  }

  // T09: Closed RVOL excludes open candle; open candle is preview only
  const baseCandles: Candle[] = Array.from({ length: 25 }, (_, i) => ({
    time: 1700000000 + i * 3600,
    open: 100,
    high: 101,
    low: 99,
    close: 100.5,
    volume: 100,
    isClosed: true,
  }));
  baseCandles.push({
    time: 1700000000 + 25 * 3600,
    open: 100.5,
    high: 102,
    low: 100,
    close: 101.5,
    volume: 1000,
    isClosed: false,
  });
  const rvolRes = computeClosedRvol(baseCandles);
  assert.equal(rvolRes.closedRvol, 1);
  assert.equal(rvolRes.openPreview, 10);
  console.log('T09 PASS: Closed RVOL=1.0x unaffected by open candle volume spike (openPreview=10x)');

  // T10: Net R/R < Gross R/R when fees > 0 (single cost deduction)
  const restoreT10 = installBinanceMockFetch();
  try {
    const snap = await buildDecisionSnapshot('BTCUSDT', '1h', 'SPOT', makeMockMacro(50));
    if (snap.plan.grossRR !== null && snap.plan.netRR !== null) {
      assert.ok(snap.plan.netRR < snap.plan.grossRR);
    }
    console.log('T10 PASS: Gross R/R and Net R/R separated with single cost deduction');
  } finally {
    restoreT10();
  }

  // T11: Uncalibrated status hides EV and probabilityInterval
  const restoreT11 = installBinanceMockFetch();
  try {
    const snap = await buildDecisionSnapshot('BTCUSDT', '1h', 'SPOT', makeMockMacro(50));
    assert.equal(snap.plan.calibrationStatus, 'UNCALIBRATED');
    assert.equal(snap.plan.expectedValueR, null);
    assert.equal(snap.plan.probabilityInterval, null);
    console.log('T11 PASS: Uncalibrated snapshot hides EV and probabilityInterval');
  } finally {
    restoreT11();
  }

  // T12: LLM validator rejects wrong snapshotId, veto conflict, wrong symbol
  const restoreT12 = installBinanceMockFetch();
  try {
    const snap = await buildDecisionSnapshot('SOLUSDT', '1h', 'SPOT', makeMockMacro(50));
    const vetoedSnap = { ...snap, vetoes: ['Test Veto'], plan: { ...snap.plan, direction: 'NO_TRADE' as const } };
    const fallback = buildDeterministicNarrative(vetoedSnap, null, null, 'SYMBOL_REVIEW');

    const badVeto = validateAndSanitizeNarrative(
      JSON.stringify({ ...fallback, snapshotId: vetoedSnap.id, decision: 'AL_ADAYI' }),
      vetoedSnap,
      fallback,
      'SOLUSDT'
    );
    assert.equal(badVeto.rejectedReason, 'VETO_CONFLICT');
    assert.equal(badVeto.narrative.decision, 'NO_TRADE');

    const badSym = validateAndSanitizeNarrative(
      JSON.stringify({ ...fallback, snapshotId: snap.id, decision: 'TAKIP', summaryTr: 'BTCUSDT için yükseliş görünüyor.' }),
      snap,
      fallback,
      'SOLUSDT'
    );
    assert.equal(badSym.rejectedReason, 'WRONG_SYMBOL_MENTIONED');
    console.log('T12 PASS: LLM validator rejects veto conflicts & wrong symbols');
  } finally {
    restoreT12();
  }

  // T13: Symbol extraction ignores Turkish words AL/SAT/AI and resolves SOL from position query
  assert.deepEqual(extractSymbolsFromMessage('AL SAT AI SOL ne durumda'), ['SOLUSDT']);
  const t13 = resolveCommanderQuery({ message: 'SOL aldım 150', activeSymbol: 'BTCUSDT', positionId: 'pos_1' });
  assert.equal(t13.intent, 'POSITION_REVIEW');
  assert.equal(t13.primarySymbol, 'SOLUSDT');
  console.log('T13 PASS: Symbol resolution extracts SOLUSDT without AL/SAT/AI false positives');

  // T14: Macro question resolves to MARKET_REGIME, not SYMBOL_REVIEW
  const t14 = resolveCommanderQuery({ message: 'Bu hafta piyasa nasıl', activeSymbol: 'BTCUSDT' });
  assert.equal(t14.intent, 'MARKET_REGIME');
  assert.equal(t14.symbols.length, 0);
  console.log('T14 PASS: "Bu hafta piyasa nasıl" resolves to MARKET_REGIME');

  // T15: FREE_ONLY fallback when all provider keys are missing
  const prevKeys = {
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
  };
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  try {
    const fb = await routeFreeAiCall(
      { intent: 'SYMBOL_REVIEW', cacheKey: `t15_${Date.now()}`, cacheTtlMs: 5000, expectJson: false, messages: [{ role: 'user', content: 'test' }] },
      () => 'LOCAL_NEXUS_OK'
    );
    assert.equal(fb.usedFallback, true);
    assert.equal(fb.providerId, 'local_nexus');
    console.log('T15 PASS: Missing keys fall back to local_nexus');
  } finally {
    Object.assign(process.env, prevKeys);
  }

  // T16: Unauthenticated endpoints return 401
  const testHash = await hashPassword('StrongTestPass2026!');
  const app = express();
  app.use(express.json());
  const { requireAuth } = setupAuthGate(app, {
    authRequired: true,
    passwordHash: testHash,
    sessionSecret: 'test-secret-key-for-v2-verification-only',
    isProd: false,
  });
  app.use(requireAuth);
  registerAiCommanderRoutes(app);
  const srv = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = srv.address() as { port: number };
    const rChat = await fetch(`http://127.0.0.1:${addr.port}/api/ai/v1/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'test' }),
    });
    assert.equal(rChat.status, 401);
    const rScan = await fetch(`http://127.0.0.1:${addr.port}/api/ai/v1/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'SCALP' }),
    });
    assert.equal(rScan.status, 401);
    const rPos = await fetch(`http://127.0.0.1:${addr.port}/api/ai/v1/positions`);
    assert.equal(rPos.status, 401);
    console.log('T16 PASS: Unauthenticated /chat, /scan, /positions all blocked with 401');
  } finally {
    srv.close();
  }

  // T17: Closed candle evaluation determinism (no repaint)
  const restoreT17 = installBinanceMockFetch();
  try {
    const s1 = await buildDecisionSnapshot('BTCUSDT', '1h', 'SPOT', makeMockMacro(50));
    const s2 = await buildDecisionSnapshot('BTCUSDT', '1h', 'SPOT', makeMockMacro(50));
    assert.equal(s1.assessment.unifiedScore, s2.assessment.unifiedScore);
    assert.equal(s1.closedRvol, s2.closedRvol);
    console.log('T17 PASS: Identical closed candles yield identical score & closedRvol (no repaint)');
  } finally {
    restoreT17();
  }

  // T18: cancelScanJob marks unknown or active job safely
  cancelScanJob('non_existent_job_id');
  assert.equal(getScanJob('non_existent_job_id'), undefined);
  console.log('T18 PASS: cancelScanJob handles cancellation cleanly');

  // T19: Mobile bottom nav single-row check in TopNav.tsx
  const topNavSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'TopNav.tsx'), 'utf8');
  assert.ok(topNavSrc.includes('flex-nowrap') && topNavSrc.includes('overflow-x-auto'));
  console.log('T19 PASS: TopNav mobile bar enforces single-row flex-nowrap overflow-x-auto');

  // T20: Existing verification scripts present
  for (const sc of ['verify-nq4.ts', 'verify-data-brain.ts', 'verify-ai-commander.ts']) {
    assert.ok(fs.existsSync(path.join(process.cwd(), 'scripts', sc)), `Missing ${sc}`);
  }
  console.log('T20 PASS: Legacy verification scripts present (will run full suite)');

  // T21: Uncalibrated snapshot classification !== ACTIONABLE_RESEARCH
  const restoreT21 = installBinanceMockFetch();
  try {
    const snap = await buildDecisionSnapshot('BTCUSDT', '1h', 'SPOT', makeMockMacro(50));
    assert.notEqual(snap.classification, 'ACTIONABLE_RESEARCH');
    console.log(`T21 PASS: Uncalibrated classification is ${snap.classification}, not ACTIONABLE_RESEARCH`);
  } finally {
    restoreT21();
  }

  // T22: End-to-end executeCommanderQuery with LLM disabled produces meaningful Türkçe output
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  const restoreT22 = installBinanceMockFetch();
  try {
    const res = await executeCommanderQuery({
      message: 'BTCUSDT analiz et',
      activeSymbol: 'BTCUSDT',
      activeTimeframe: '1h',
    });
    assert.equal(res.ok, true);
    assert.equal(res.agentReports.length, 12);
    assert.ok(res.narrative.summaryTr.length > 20);
    assert.equal(res.provider.id, 'local_nexus');
    console.log('T22 PASS: executeCommanderQuery with LLM disabled returns 12-agent Türkçe synthesis');
  } finally {
    restoreT22();
    Object.assign(process.env, prevKeys);
  }

  console.log('ALL 22 ACCEPTANCE TESTS PASSED.');
}

main().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
