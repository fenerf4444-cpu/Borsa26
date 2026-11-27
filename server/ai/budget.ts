import { FreeProviderId } from './registry';

interface ProviderCircuit {
  failures: number;
  openUntil: number;
  disabledReason: string | null;
  backoffUntil: number;
  lastError: string | null;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class AiBudgetManager {
  private dailyDateUtc: string = new Date().toISOString().slice(0, 10);
  private dailyCallsTotal = 0;
  private minuteWindowStart = Date.now();
  private minuteCalls = 0;
  private providerCallsToday = new Map<FreeProviderId, number>();
  private circuits = new Map<FreeProviderId, ProviderCircuit>();
  private responseCache = new Map<string, CacheEntry<unknown>>();
  private inFlight = new Map<string, Promise<unknown>>();

  getDailyLimit(): number {
    return Math.max(1, Math.min(200, Number(process.env.AI_DAILY_CALL_LIMIT || '60') || 60));
  }

  getRpmLimit(): number {
    return Math.max(1, Math.min(30, Number(process.env.AI_RPM_LIMIT || '4') || 4));
  }

  private rollDayIfNeeded(): void {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.dailyDateUtc) {
      this.dailyDateUtc = today;
      this.dailyCallsTotal = 0;
      this.providerCallsToday.clear();
    }
    const now = Date.now();
    if (now - this.minuteWindowStart >= 60_000) {
      this.minuteWindowStart = now;
      this.minuteCalls = 0;
    }
  }

  canSpendGlobal(): { ok: true } | { ok: false; reason: string } {
    this.rollDayIfNeeded();
    if (this.dailyCallsTotal >= this.getDailyLimit()) {
      return { ok: false, reason: `Günlük ücretsiz AI çağrı limiti (${this.getDailyLimit()}) doldu.` };
    }
    if (this.minuteCalls >= this.getRpmLimit()) {
      return { ok: false, reason: `Dakikalık AI hız sınırı (${this.getRpmLimit()} RPM) doldu.` };
    }
    return { ok: true };
  }

  recordAttempt(providerId: FreeProviderId): void {
    this.rollDayIfNeeded();
    this.dailyCallsTotal += 1;
    this.minuteCalls += 1;
    this.providerCallsToday.set(providerId, (this.providerCallsToday.get(providerId) || 0) + 1);
  }

  isProviderAvailable(providerId: FreeProviderId, providerDailyCap: number): boolean {
    this.rollDayIfNeeded();
    if ((this.providerCallsToday.get(providerId) || 0) >= providerDailyCap) {
      return false;
    }
    const c = this.circuits.get(providerId);
    if (!c) return true;
    if (c.disabledReason) return false;
    const now = Date.now();
    if (c.openUntil > now || c.backoffUntil > now) return false;
    return true;
  }

  recordSuccess(providerId: FreeProviderId): void {
    const c = this.circuits.get(providerId);
    if (c) {
      c.failures = 0;
      c.openUntil = 0;
      c.backoffUntil = 0;
      c.lastError = null;
    }
  }

  recordError(providerId: FreeProviderId, status: number, message: string, retryAfterSec?: number): void {
    const c = this.circuits.get(providerId) || {
      failures: 0,
      openUntil: 0,
      disabledReason: null,
      backoffUntil: 0,
      lastError: null,
    };
    c.lastError = message.slice(0, 180);

    if (status === 401 || status === 402 || status === 403) {
      c.disabledReason = `HTTP ${status}: ${c.lastError}`;
    } else if (status === 429) {
      const waitMs = Math.min(Math.max(retryAfterSec ?? 30, 10), 300) * 1000;
      c.backoffUntil = Date.now() + waitMs;
    } else {
      c.failures += 1;
      if (c.failures >= 3) {
        c.openUntil = Date.now() + 60_000;
      }
    }
    this.circuits.set(providerId, c);
  }

  getCached<T>(key: string): T | null {
    const entry = this.responseCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.responseCache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  setCached<T>(key: string, value: T, ttlMs: number): void {
    if (this.responseCache.size > 200) {
      const oldestKey = this.responseCache.keys().next().value;
      if (oldestKey) this.responseCache.delete(oldestKey);
    }
    this.responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  async singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key);
    if (existing) {
      return existing as Promise<T>;
    }
    const p = fn().finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, p);
    return p;
  }

  getStatusSnapshot() {
    this.rollDayIfNeeded();
    const circuitSummary: Record<string, { state: string; lastError: string | null; callsToday: number }> = {};
    for (const id of ['groq', 'openrouter', 'gemini', 'nvidia', 'local_nexus'] as FreeProviderId[]) {
      const c = this.circuits.get(id);
      const now = Date.now();
      let state = 'READY';
      if (c?.disabledReason) state = 'DISABLED_AUTH_OR_BILLING';
      else if (c && c.backoffUntil > now) state = 'RATE_LIMITED';
      else if (c && c.openUntil > now) state = 'CIRCUIT_OPEN';
      circuitSummary[id] = {
        state,
        lastError: c?.lastError ?? null,
        callsToday: this.providerCallsToday.get(id) || 0,
      };
    }
    return {
      dailyDateUtc: this.dailyDateUtc,
      dailyCallsUsed: this.dailyCallsTotal,
      dailyCallLimit: this.getDailyLimit(),
      minuteCallsUsed: this.minuteCalls,
      rpmLimit: this.getRpmLimit(),
      circuits: circuitSummary,
    };
  }
}

export const aiBudget = new AiBudgetManager();
