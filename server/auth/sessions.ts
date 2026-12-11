import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'borsa26_session';
export const CSRF_COOKIE_NAME = 'borsa26_csrf';

// Idle timeout: a phone that sleeps or a backgrounded tab should not be logged out
// after a short break. Absolute expiry still caps every session at 12 hours.
const IDLE_TIMEOUT_MS = 4 * 60 * 60 * 1000; // 4 hours
const ABSOLUTE_TIMEOUT_MS = 12 * 60 * 60 * 1000; // 12 hours

export interface SessionRecord {
  idHash: string;
  csrfToken: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  weakPasswordWarning: boolean;
  ip: string;
  userAgent: string;
}

function hashSessionId(rawToken: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawToken).digest('hex');
}

function sign(data: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`sess|${data}`).digest('base64url');
}

function deriveCsrf(rawToken: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`csrf|${rawToken}`).digest('base64url').slice(0, 32);
}

interface SignedPayload {
  v: 1;
  iat: number;
  exp: number;
  w: 0 | 1;
  n: string;
}

/**
 * Session tokens are HMAC-signed (payload.signature). The in-memory map is only a
 * cache: when the server restarts (Render Free sleeps after 15 minutes, redeploys,
 * crash restarts) a still-valid signed cookie is accepted and the record rebuilt,
 * so the user is not thrown back to the login page or hit by 401 errors mid-session.
 */
function decodeSignedToken(rawToken: string, secret: string): SignedPayload | null {
  const dot = rawToken.indexOf('.');
  if (dot <= 0) return null;
  const data = rawToken.slice(0, dot);
  const sig = rawToken.slice(dot + 1);
  const expected = sign(data, secret);
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SignedPayload;
    if (payload?.v !== 1 || !Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return null;
    return payload;
  } catch {
    return null;
  }
}

export class SessionStore {
  private sessions = new Map<string, SessionRecord>();
  private revoked = new Map<string, number>();
  private revokedAllBefore = 0;
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.cleanupTimer = setInterval(() => {
      this.pruneExpired();
    }, 5 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  createSession(
    secret: string,
    meta: { ip: string; userAgent: string; weakPasswordWarning: boolean }
  ): { rawToken: string; csrfToken: string; record: SessionRecord } {
    const now = Date.now();
    const payload: SignedPayload = {
      v: 1,
      iat: now,
      exp: now + ABSOLUTE_TIMEOUT_MS,
      w: meta.weakPasswordWarning ? 1 : 0,
      n: crypto.randomBytes(18).toString('base64url'),
    };
    const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const rawToken = `${data}.${sign(data, secret)}`;
    const csrfToken = deriveCsrf(rawToken, secret);
    const idHash = hashSessionId(rawToken, secret);
    const record: SessionRecord = {
      idHash,
      csrfToken,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + ABSOLUTE_TIMEOUT_MS,
      weakPasswordWarning: meta.weakPasswordWarning,
      ip: meta.ip.slice(0, 64),
      userAgent: meta.userAgent.slice(0, 160),
    };
    this.sessions.set(idHash, record);
    return { rawToken, csrfToken, record };
  }

  verifySession(rawToken: string | undefined, secret: string): SessionRecord | null {
    if (!rawToken || !secret) return null;
    const idHash = hashSessionId(rawToken, secret);
    const now = Date.now();
    let rec = this.sessions.get(idHash);
    if (!rec) {
      if (this.revoked.has(idHash)) return null;
      const payload = decodeSignedToken(rawToken, secret);
      if (!payload || now > payload.exp || payload.iat < this.revokedAllBefore) return null;
      rec = {
        idHash,
        csrfToken: deriveCsrf(rawToken, secret),
        createdAt: payload.iat,
        lastSeenAt: now,
        expiresAt: payload.exp,
        weakPasswordWarning: payload.w === 1,
        ip: '',
        userAgent: '',
      };
      this.sessions.set(idHash, rec);
    }

    if (now > rec.expiresAt || now - rec.lastSeenAt > IDLE_TIMEOUT_MS) {
      this.sessions.delete(idHash);
      return null;
    }

    rec.lastSeenAt = now;
    return rec;
  }

  revokeSession(rawToken: string | undefined, secret: string): void {
    if (!rawToken || !secret) return;
    const idHash = hashSessionId(rawToken, secret);
    this.sessions.delete(idHash);
    this.revoked.set(idHash, Date.now() + ABSOLUTE_TIMEOUT_MS);
  }

  revokeAll(): void {
    this.revokedAllBefore = Date.now();
    this.sessions.clear();
  }

  activeCount(): number {
    this.pruneExpired();
    return this.sessions.size;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [key, until] of this.revoked.entries()) {
      if (now > until) this.revoked.delete(key);
    }
    for (const [key, rec] of this.sessions.entries()) {
      if (now > rec.expiresAt || now - rec.lastSeenAt > IDLE_TIMEOUT_MS) {
        this.sessions.delete(key);
      }
    }
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}
