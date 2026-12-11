import crypto from 'node:crypto';
import { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { hashPassword, isWeakPassword, verifyPassword } from './password';
import { AuthRateLimiter, SlidingWindowRateLimiter } from './rateLimit';
import { renderLoginPageHtml } from './loginPage';
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SessionRecord,
  SessionStore,
  parseCookies,
} from './sessions';

declare global {
  namespace Express {
    interface Request {
      authSession?: SessionRecord | null;
    }
  }
}

const LoginBodySchema = z.object({
  password: z.string().min(1).max(256),
});

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(8, 'Yeni şifre en az 8 karakter olmalıdır.').max(256),
});

export interface AuthRuntimeConfig {
  authRequired: boolean;
  passwordHash: string;
  sessionSecret: string;
  isProd: boolean;
}

export function loadAuthRuntimeConfig(): AuthRuntimeConfig {
  const isProd = process.env.NODE_ENV === 'production';
  const authRequired = process.env.AUTH_REQUIRED !== 'false';
  const passwordHash = (process.env.APP_PASSWORD_HASH || '').trim();
  const sessionSecret = (process.env.SESSION_SECRET || '').trim();
  return { authRequired, passwordHash, sessionSecret, isProd };
}

function getClientIp(req: Request): string {
  return (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
}

function setSessionCookies(
  res: Response,
  rawToken: string,
  csrfToken: string,
  isProd: boolean
): void {
  const secureFlag = isProd ? '; Secure' : '';
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${secureFlag}`
  );
  res.append(
    'Set-Cookie',
    `${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}; Path=/; SameSite=Lax; Max-Age=43200${secureFlag}`
  );
}

function clearSessionCookies(res: Response, isProd: boolean): void {
  const secureFlag = isProd ? '; Secure' : '';
  res.append('Set-Cookie', `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`);
  res.append('Set-Cookie', `${CSRF_COOKIE_NAME}=; Path=/; SameSite=Lax; Max-Age=0${secureFlag}`);
}

export function applySecurityHeaders(app: Express): void {
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });
}

export function setupAuthGate(app: Express, config: AuthRuntimeConfig): {
  sessionStore: SessionStore;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
} {
  const sessionStore = new SessionStore();
  const loginLimiter = new AuthRateLimiter();
  // Market-data proxy traffic (200-coin scanner, multi-timeframe charts) easily exceeds
  // 120 req/min from a single browser; the old shared limit turned a scan into a wave of
  // 429 "API hız sınırına ulaşıldı" errors across every panel. Data reads get their own,
  // larger bucket (the proxy has its own upstream cache, backoff and circuit breaker).
  const apiLimiter = new SlidingWindowRateLimiter(
    Number(process.env.API_RATE_LIMIT_PER_MIN) || 300,
    60 * 1000
  );
  const dataLimiter = new SlidingWindowRateLimiter(
    Number(process.env.DATA_RATE_LIMIT_PER_MIN) || 1800,
    60 * 1000
  );
  const isDataRead = (req: Request) =>
    req.method === 'GET' &&
    (req.path === '/api/proxy' ||
      req.path.startsWith('/api/v1/candles') ||
      req.path.startsWith('/api/v1/series') ||
      req.path.startsWith('/api/v1/cross-venue'));

  let activePasswordHash = config.passwordHash;
  const sessionSecret = config.sessionSecret;

  const isConfigured = Boolean(activePasswordHash && sessionSecret && sessionSecret.length >= 32);

  // Public minimal health check (no sensitive details)
  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      authRequired: config.authRequired,
      timestamp: Date.now(),
    });
  });

  // Public minimal login page
  app.get('/login', (req, res) => {
    if (!config.authRequired) {
      return res.redirect(303, '/');
    }
    if (isConfigured) {
      const cookies = parseCookies(req.headers.cookie);
      const existing = sessionStore.verifySession(cookies[SESSION_COOKIE_NAME], sessionSecret);
      if (existing) {
        return res.redirect(303, '/');
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(renderLoginPageHtml(!isConfigured));
  });

  // Session inspection endpoint
  app.get('/api/auth/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!config.authRequired) {
      return res.json({
        ok: true,
        authRequired: false,
        authenticated: true,
        weakPasswordWarning: false,
      });
    }
    if (!isConfigured) {
      return res.status(503).json({
        ok: false,
        authRequired: true,
        authenticated: false,
        error: 'Sunucu şifre yapılandırması eksik.',
      });
    }
    const cookies = parseCookies(req.headers.cookie);
    const session = sessionStore.verifySession(cookies[SESSION_COOKIE_NAME], sessionSecret);
    if (!session) {
      return res.json({
        ok: true,
        authRequired: true,
        authenticated: false,
      });
    }
    return res.json({
      ok: true,
      authRequired: true,
      authenticated: true,
      csrfToken: session.csrfToken,
      weakPasswordWarning: session.weakPasswordWarning,
      expiresAt: session.expiresAt,
    });
  });

  // Login endpoint
  app.post('/api/auth/login', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!config.authRequired) {
      return res.json({ ok: true, authenticated: true });
    }
    if (!isConfigured) {
      return res.status(503).json({
        ok: false,
        error: 'Sunucu şifre yapılandırması eksik (APP_PASSWORD_HASH / SESSION_SECRET).',
      });
    }

    const ip = getClientIp(req);
    const rateCheck = loginLimiter.checkAllowed(ip);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      return res.status(429).json({ ok: false, error: rateCheck.reason });
    }

    const parsed = LoginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Geçersiz giriş isteği.' });
    }

    const valid = await verifyPassword(parsed.data.password, activePasswordHash);
    if (!valid) {
      const fail = loginLimiter.recordFailure(ip);
      if (fail.locked) {
        res.setHeader('Retry-After', String(fail.retryAfterSec));
        return res.status(429).json({
          ok: false,
          error: '5 kez hatalı şifre girildi. Güvenlik nedeniyle erişim geçici olarak kilitlendi.',
        });
      }
      return res.status(401).json({
        ok: false,
        error: `Şifre hatalı. Kalan deneme hakkı: ${fail.remainingAttempts}`,
      });
    }

    loginLimiter.recordSuccess(ip);

    // Rotate any prior session
    const oldCookies = parseCookies(req.headers.cookie);
    if (oldCookies[SESSION_COOKIE_NAME]) {
      sessionStore.revokeSession(oldCookies[SESSION_COOKIE_NAME], sessionSecret);
    }

    const weak = isWeakPassword(parsed.data.password);
    const { rawToken, csrfToken } = sessionStore.createSession(sessionSecret, {
      ip,
      userAgent: String(req.headers['user-agent'] || ''),
      weakPasswordWarning: weak,
    });

    setSessionCookies(res, rawToken, csrfToken, config.isProd);
    return res.json({
      ok: true,
      authenticated: true,
      weakPasswordWarning: weak,
      csrfToken,
    });
  });

  // Logout endpoint
  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[SESSION_COOKIE_NAME] && sessionSecret) {
      sessionStore.revokeSession(cookies[SESSION_COOKIE_NAME], sessionSecret);
    }
    clearSessionCookies(res, config.isProd);
    return res.json({ ok: true });
  });

  // Auth gate middleware for all other routes
  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    // Allow public login/health endpoints
    if (
      req.path === '/api/health' ||
      req.path === '/login' ||
      req.path === '/api/auth/login' ||
      req.path === '/api/auth/logout' ||
      req.path === '/api/auth/session'
    ) {
      return next();
    }

    // Block unused public/assets/aistudio files from being served in production
    if (req.path.startsWith('/assets/aistudio')) {
      return res.status(404).end();
    }

    if (!config.authRequired) {
      return next();
    }

    // Fail closed if secrets are not configured
    if (!isConfigured) {
      if (req.path.startsWith('/api/')) {
        return res.status(503).json({
          ok: false,
          error: 'Sunucu kimlik doğrulaması yapılandırılmamış (fail-closed).',
        });
      }
      return res.redirect(303, '/login');
    }

    const cookies = parseCookies(req.headers.cookie);
    const session = sessionStore.verifySession(cookies[SESSION_COOKIE_NAME], sessionSecret);
    if (!session) {
      if (req.path.startsWith('/api/')) {
        return res.status(401).json({
          ok: false,
          error: 'Yetkisiz erişim. Lütfen giriş yapın.',
        });
      }
      if (req.accepts('html') && !req.path.includes('.')) {
        return res.redirect(303, '/login');
      }
      return res.status(401).send('Unauthorized');
    }

    // CSRF & Same-Origin check on mutating API requests
    if (req.path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const csrfHeader = String(req.headers['x-csrf-token'] || '');
      const csrfCookie = cookies[CSRF_COOKIE_NAME] || '';
      const validCsrf =
        csrfHeader.length > 0 &&
        csrfCookie.length > 0 &&
        csrfHeader.length === csrfCookie.length &&
        crypto.timingSafeEqual(Buffer.from(csrfHeader), Buffer.from(csrfCookie)) &&
        csrfHeader === session.csrfToken;

      if (!validCsrf) {
        return res.status(403).json({
          ok: false,
          error: 'CSRF doğrulaması başarısız. Sayfayı yenileyip tekrar deneyin.',
        });
      }
    }

    // Rate limit API calls per authenticated IP
    if (req.path.startsWith('/api/')) {
      const ip = getClientIp(req);
      const rl = (isDataRead(req) ? dataLimiter : apiLimiter).consume(ip);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ ok: false, error: 'API hız sınırına ulaşıldı.' });
      }
    }

    req.authSession = session;
    return next();
  };

  // Change password (protected)
  app.post('/api/auth/change-password', requireAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!config.authRequired || !isConfigured) {
      return res.status(400).json({ ok: false, error: 'Şifre koruması aktif değil.' });
    }
    const parsed = ChangePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        error: parsed.error.issues[0]?.message || 'Geçersiz şifre formatı.',
      });
    }
    const currentValid = await verifyPassword(parsed.data.currentPassword, activePasswordHash);
    if (!currentValid) {
      return res.status(401).json({ ok: false, error: 'Mevcut şifre hatalı.' });
    }
    const newHash = await hashPassword(parsed.data.newPassword);
    activePasswordHash = newHash;

    // Invalidate all existing sessions and issue a fresh one for the caller
    sessionStore.revokeAll();
    const { rawToken, csrfToken } = sessionStore.createSession(sessionSecret, {
      ip: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
      weakPasswordWarning: isWeakPassword(parsed.data.newPassword),
    });
    setSessionCookies(res, rawToken, csrfToken, config.isProd);

    return res.json({
      ok: true,
      newHash,
      csrfToken,
      note: 'Şifre aktif oturum için güncellendi. Kalıcı olması için Render Environment -> APP_PASSWORD_HASH değerini bu yeni hash ile güncelleyin.',
    });
  });

  return { sessionStore, requireAuth };
}
