interface AttemptBucket {
  consecutiveFailures: number;
  lockedUntil: number;
  windowCount: number;
  windowResetAt: number;
}

const MAX_CONSECUTIVE_FAILURES = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes after 5 consecutive failures
const IP_WINDOW_MS = 60 * 1000;
const IP_MAX_ATTEMPTS_PER_MIN = 15;

export class AuthRateLimiter {
  private ipBuckets = new Map<string, AttemptBucket>();
  private accountBucket: AttemptBucket = {
    consecutiveFailures: 0,
    lockedUntil: 0,
    windowCount: 0,
    windowResetAt: Date.now() + IP_WINDOW_MS,
  };

  checkAllowed(ip: string): { allowed: true } | { allowed: false; retryAfterSec: number; reason: string } {
    const now = Date.now();

    if (this.accountBucket.lockedUntil > now) {
      const retryAfterSec = Math.ceil((this.accountBucket.lockedUntil - now) / 1000);
      return {
        allowed: false,
        retryAfterSec,
        reason: `Çok fazla hatalı giriş denemesi. Güvenlik nedeniyle ${Math.ceil(retryAfterSec / 60)} dakika bekleyin.`,
      };
    }

    const bucket = this.getOrCreateIpBucket(ip, now);
    if (bucket.lockedUntil > now) {
      const retryAfterSec = Math.ceil((bucket.lockedUntil - now) / 1000);
      return {
        allowed: false,
        retryAfterSec,
        reason: `IP adresiniz geçici olarak sınırlandı. ${retryAfterSec} saniye sonra tekrar deneyin.`,
      };
    }

    if (now > bucket.windowResetAt) {
      bucket.windowCount = 0;
      bucket.windowResetAt = now + IP_WINDOW_MS;
    }

    if (bucket.windowCount >= IP_MAX_ATTEMPTS_PER_MIN) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.windowResetAt - now) / 1000));
      return {
        allowed: false,
        retryAfterSec,
        reason: `Çok hızlı istek gönderildi. ${retryAfterSec} saniye sonra tekrar deneyin.`,
      };
    }

    bucket.windowCount += 1;
    return { allowed: true };
  }

  recordFailure(ip: string): { locked: boolean; remainingAttempts: number; retryAfterSec: number } {
    const now = Date.now();
    const bucket = this.getOrCreateIpBucket(ip, now);

    bucket.consecutiveFailures += 1;
    this.accountBucket.consecutiveFailures += 1;

    if (bucket.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      bucket.lockedUntil = now + LOCKOUT_MS;
    }
    if (this.accountBucket.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      this.accountBucket.lockedUntil = now + LOCKOUT_MS;
    }

    const locked = bucket.lockedUntil > now || this.accountBucket.lockedUntil > now;
    const maxFailures = Math.max(bucket.consecutiveFailures, this.accountBucket.consecutiveFailures);
    const remainingAttempts = Math.max(0, MAX_CONSECUTIVE_FAILURES - maxFailures);
    const retryAfterSec = locked ? Math.ceil(LOCKOUT_MS / 1000) : 0;

    return { locked, remainingAttempts, retryAfterSec };
  }

  recordSuccess(ip: string): void {
    this.ipBuckets.delete(ip);
    this.accountBucket.consecutiveFailures = 0;
    this.accountBucket.lockedUntil = 0;
  }

  private getOrCreateIpBucket(ip: string, now: number): AttemptBucket {
    let bucket = this.ipBuckets.get(ip);
    if (!bucket) {
      bucket = {
        consecutiveFailures: 0,
        lockedUntil: 0,
        windowCount: 0,
        windowResetAt: now + IP_WINDOW_MS,
      };
      this.ipBuckets.set(ip, bucket);
    }
    return bucket;
  }
}

export class SlidingWindowRateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly maxHits: number, private readonly windowMs: number) {}

  consume(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    if (this.hits.size > 5000) {
      for (const [k, e] of this.hits.entries()) {
        if (now > e.resetAt) this.hits.delete(k);
      }
    }
    let entry = this.hits.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > this.maxHits) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  }
}
