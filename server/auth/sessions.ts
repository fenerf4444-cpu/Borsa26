import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'borsa26_session';
export const CSRF_COOKIE_NAME = 'borsa26_csrf';

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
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

export class SessionStore {
  private sessions = new Map<string, SessionRecord>();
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
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const csrfToken = crypto.randomBytes(24).toString('base64url');
    const idHash = hashSessionId(rawToken, secret);
    const now = Date.now();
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
    const rec = this.sessions.get(idHash);
    if (!rec) return null;

    const now = Date.now();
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
  }

  revokeAll(): void {
    this.sessions.clear();
  }

  activeCount(): number {
    this.pruneExpired();
    return this.sessions.size;
  }

  private pruneExpired(): void {
    const now = Date.now();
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
