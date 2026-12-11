import { useEffect, useRef, useState } from 'react';

export interface ServerHealth {
  ok: boolean;
  authRequired?: boolean;
  uptime?: number;
  cacheEntries?: number;
  activeUpstreamCount?: number;
  memory?: { rssMb: number; heapUsedMb: number; heapTotalMb: number };
  strategyVersion?: string;
  timestamp?: number;
}

export type ServerLinkState = 'unknown' | 'online' | 'waking' | 'offline';

export interface ServerHealthState {
  state: ServerLinkState;
  health: ServerHealth | null;
  latencyMs: number | null;
  lastOkAt: number | null;
  failures: number;
  /** True for a short while after the server came back (e.g. after a Render cold start). */
  recovered: boolean;
  checkNow: () => void;
}

async function probe(): Promise<{ health: ServerHealth | null; latencyMs: number; waking: boolean }> {
  const t0 = performance.now();
  try {
    const res = await fetch('/api/health', {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(12_000),
    });
    const latencyMs = Math.round(performance.now() - t0);
    const text = await res.text();
    const trimmed = text.trim();
    // Render's cold-start page and gateway errors return HTML instead of JSON.
    if (!res.ok || !trimmed.startsWith('{')) {
      return { health: null, latencyMs, waking: res.status === 502 || res.status === 503 || trimmed.startsWith('<') };
    }
    return { health: JSON.parse(trimmed) as ServerHealth, latencyMs, waking: false };
  } catch {
    return { health: null, latencyMs: Math.round(performance.now() - t0), waking: false };
  }
}

/** Polls /api/health (every 45 s when healthy, every 5 s while the server is down or waking). */
export function useServerHealth(): ServerHealthState {
  const [state, setState] = useState<ServerLinkState>('unknown');
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const [latencyMs, setLatency] = useState<number | null>(null);
  const [lastOkAt, setLastOkAt] = useState<number | null>(null);
  const [failures, setFailures] = useState(0);
  const [recovered, setRecovered] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failRef = useRef(0);
  const tickRef = useRef<() => void>(() => {});

  useEffect(() => {
    let cancelled = false;
    let recoverTimer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (timer.current) clearTimeout(timer.current);
      const r = await probe();
      if (cancelled) return;
      setLatency(r.latencyMs);
      if (r.health?.ok) {
        if (failRef.current >= 2) {
          setRecovered(true);
          if (recoverTimer) clearTimeout(recoverTimer);
          recoverTimer = setTimeout(() => setRecovered(false), 6000);
        }
        failRef.current = 0;
        setFailures(0);
        setHealth(r.health);
        setLastOkAt(Date.now());
        setState('online');
      } else {
        failRef.current += 1;
        setFailures(failRef.current);
        if (failRef.current >= 2) setState(r.waking ? 'waking' : 'offline');
      }
      const next = failRef.current > 0 ? 5_000 : document.visibilityState === 'hidden' ? 120_000 : 45_000;
      timer.current = setTimeout(tick, next);
    };
    tickRef.current = () => void tick();
    void tick();
    const onOnline = () => void tick();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      if (timer.current) clearTimeout(timer.current);
      if (recoverTimer) clearTimeout(recoverTimer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return { state, health, latencyMs, lastOkAt, failures, recovered, checkNow: () => tickRef.current() };
}
