import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { hashPassword, isWeakPassword, verifyPassword } from '../server/auth/password';
import { AuthRateLimiter } from '../server/auth/rateLimit';
import { SessionStore } from '../server/auth/sessions';
import { applySecurityHeaders, setupAuthGate } from '../server/auth/gate';
import { registerAiCommanderRoutes } from '../server/ai/routes';
import { assertFreeOnlyPolicy, DISABLED_PROVIDERS } from '../server/ai/registry';
import { routeFreeAiCall } from '../server/ai/router';
import { AiNarrativeSchema } from '../server/ai/schemas';
import { createPosition, getPerformanceSummary, updatePosition } from '../server/intelligence/positions';

async function main() {
  console.log('1. Testing password hashing & weak password detection...');
  const hash = await hashPassword('TestStrongPass123!');
  assert.equal(await verifyPassword('TestStrongPass123!', hash), true);
  assert.equal(await verifyPassword('wrong-password', hash), false);
  assert.equal(isWeakPassword('1907'), true);
  assert.equal(isWeakPassword('StrongPass2026!'), false);
  console.log('   OK.');

  console.log('2. Testing SessionStore lifecycle...');
  const store = new SessionStore();
  const secret = crypto.randomBytes(32).toString('hex');
  const created = store.createSession(secret, { ip: '127.0.0.1', userAgent: 'test', weakPasswordWarning: false });
  assert.ok(store.verifySession(created.rawToken, secret));
  store.revokeSession(created.rawToken, secret);
  assert.equal(store.verifySession(created.rawToken, secret), null);
  console.log('   OK.');

  console.log('3. Testing AuthRateLimiter 5-failure lockout...');
  const limiter = new AuthRateLimiter();
  for (let i = 0; i < 4; i++) {
    const r = limiter.recordFailure('10.0.0.1');
    assert.equal(r.locked, false);
  }
  const fifth = limiter.recordFailure('10.0.0.1');
  assert.equal(fifth.locked, true);
  assert.equal(limiter.checkAllowed('10.0.0.1').allowed, false);
  limiter.recordSuccess('10.0.0.1');
  assert.equal(limiter.checkAllowed('10.0.0.1').allowed, true);
  console.log('   OK.');

  console.log('4. Testing FREE_ONLY_AI_ROUTER policy & deterministic fallback...');
  assertFreeOnlyPolicy();
  assert.ok(DISABLED_PROVIDERS.some((d) => d.id === 'github_models'));
  assert.ok(DISABLED_PROVIDERS.some((d) => d.id === 'cerebras'));
  const prevGroq = process.env.GROQ_API_KEY;
  const prevOr = process.env.OPENROUTER_API_KEY;
  const prevGem = process.env.GEMINI_API_KEY;
  const prevNv = process.env.NVIDIA_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.NVIDIA_API_KEY;

  const fbRes = await routeFreeAiCall(
    {
      intent: 'SYMBOL_REVIEW',
      cacheKey: 'test_fallback_' + Date.now(),
      cacheTtlMs: 1000,
      messages: [{ role: 'user', content: 'test' }],
    },
    () => '{"deterministic":true}'
  );
  assert.equal(fbRes.providerId, 'local_nexus');
  assert.equal(fbRes.usedFallback, true);

  if (prevGroq) process.env.GROQ_API_KEY = prevGroq;
  if (prevOr) process.env.OPENROUTER_API_KEY = prevOr;
  if (prevGem) process.env.GEMINI_API_KEY = prevGem;
  if (prevNv) process.env.NVIDIA_API_KEY = prevNv;
  console.log('   OK.');

  console.log('5. Testing AiNarrativeSchema & Position accounting...');
  const validNarr = AiNarrativeSchema.safeParse({
    snapshotId: 'snap_1',
    candidateId: null,
    decision: 'NO_TRADE',
    summaryTr: 'Doğrulanmış giriş yok, beklemede kalın.',
    bullishEvidenceIds: ['ev_1'],
    bearishEvidenceIds: ['ev_2'],
    conditionalTriggerTr: 'Kapanış beklenir.',
    invalidationTr: 'Stop altı kapanış.',
    alternativeScenarioTr: 'Yatay seyir.',
    limitations: ['Paper only'],
  });
  assert.equal(validNarr.success, true);

  const pos = createPosition({
    symbol: 'BTCUSDT',
    marketType: 'SPOT',
    side: 'LONG',
    mode: 'PAPER',
    quantity: 2,
    entryPrice: 50000,
    entryFeeUsdt: 0,
    stopLoss: 48000,
    tp1: 55000,
    tp2: 60000,
    note: 'unit test',
    snapshotId: null,
  });
  const closed = updatePosition(pos.id, { closeQuantity: 1, closePrice: 55000, closeFeeUsdt: 0 });
  assert.equal(closed?.remainingQuantity, 1);
  assert.equal(closed?.realizedPnlUsdt, 5000);
  const perf = getPerformanceSummary();
  assert.ok(perf.openCount >= 1);
  console.log('   OK.');

  console.log('6. Testing full HTTP Auth Gate + CSRF + AI Commander routes...');
  const app = express();
  app.use(express.json());
  applySecurityHeaders(app);
  const testHash = await hashPassword('TestGatePass2026!');
  const { requireAuth } = setupAuthGate(app, {
    authRequired: true,
    passwordHash: testHash,
    sessionSecret: secret,
    isProd: false,
  });
  app.use(requireAuth);
  registerAiCommanderRoutes(app);
  app.get('/', (_req, res) => res.send('<html>protected</html>'));

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);

    const anonRoot = await fetch(`${base}/`, { redirect: 'manual', headers: { Accept: 'text/html' } });
    assert.equal(anonRoot.status, 303);
    assert.equal(anonRoot.headers.get('location'), '/login');

    const anonApi = await fetch(`${base}/api/ai/v1/status`);
    assert.equal(anonApi.status, 401);

    const aistudioAsset = await fetch(`${base}/assets/aistudio/secret.png`);
    assert.equal(aistudioAsset.status, 404);

    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const okLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'TestGatePass2026!' }),
    });
    assert.equal(okLogin.status, 200);
    const setCookies = okLogin.headers.getSetCookie();
    const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
    const loginJson = (await okLogin.json()) as { csrfToken: string };
    assert.ok(setCookies.some((c) => c.includes('HttpOnly')));

    const authStatus = await fetch(`${base}/api/ai/v1/status`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(authStatus.status, 200);

    // CSRF rejection
    const noCsrfPost = await fetch(`${base}/api/ai/v1/positions`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'ETHUSDT', quantity: 1, entryPrice: 3000 }),
    });
    assert.equal(noCsrfPost.status, 403);

    // Valid CSRF POST
    const okPost = await fetch(`${base}/api/ai/v1/positions`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'Content-Type': 'application/json',
        'X-CSRF-Token': loginJson.csrfToken,
      },
      body: JSON.stringify({ symbol: 'ETHUSDT', quantity: 1, entryPrice: 3000 }),
    });
    assert.equal(okPost.status, 201);

    // Logout revokes session
    const logoutRes = await fetch(`${base}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookieHeader },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${base}/api/ai/v1/status`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(afterLogout.status, 401);
    console.log('   OK.');
  } finally {
    server.close();
  }

  console.log('ALL AI COMMANDER & SECURITY CHECKS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
