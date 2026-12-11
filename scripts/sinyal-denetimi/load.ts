import fs from 'node:fs';
import path from 'node:path';
import type { Candle } from '../../src/types/nexus';
export const DATA = process.env.BINANCE_DATA ?? '/tmp/bdata';
export function loadCandles(sym: string, tf: '1h' | '4h'): Candle[] {
  const dir = path.join(DATA, sym, tf);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.csv')).sort();
  const out: Candle[] = [];
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      const p = line.split(',');
      if (p.length < 11 || !/^\d/.test(p[0])) continue;
      let t = Number(p[0]);
      t = t > 1e15 ? t / 1e6 : t / 1e3; // µs (2025+) or ms
      out.push({ time: Math.round(t), open: +p[1], high: +p[2], low: +p[3], close: +p[4], volume: +p[5],
        quoteVolume: +p[7], takerBuyBaseVolume: +p[9], hasRealTakerFlow: true, isClosed: true });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}
export function aggregate(c: Candle[], secs: number): Candle[] {
  const m = new Map<number, Candle>();
  for (const k of c) {
    const b = Math.floor(k.time / secs) * secs;
    const e = m.get(b);
    if (!e) m.set(b, { ...k, time: b });
    else { e.high = Math.max(e.high, k.high); e.low = Math.min(e.low, k.low); e.close = k.close; e.volume += k.volume;
      e.quoteVolume = (e.quoteVolume ?? 0) + (k.quoteVolume ?? 0); e.takerBuyBaseVolume = (e.takerBuyBaseVolume ?? 0) + (k.takerBuyBaseVolume ?? 0); }
  }
  return [...m.values()].sort((a, b) => a.time - b.time);
}
/** Simulate one trade: entry next open, stop/target, gap-aware fills, stop-first on ambiguous bars, round-trip cost. */
export function simTrade(c: Candle[], i: number, side: 'AL'|'SAT', stopDistFrac: number, tpDistFrac: number, maxBars: number, costPct = 0.1) {
  if (i + 1 >= c.length) return null;
  const entry = c[i + 1].open;
  const sgn = side === 'AL' ? 1 : -1;
  const sl = entry * (1 - sgn * stopDistFrac), tp = entry * (1 + sgn * tpDistFrac);
  let exit = c[Math.min(c.length - 1, i + maxBars)].close, exitIdx = Math.min(c.length - 1, i + maxBars), out = 'TIME';
  for (let j = i + 1; j <= Math.min(c.length - 1, i + maxBars); j++) {
    const b = c[j];
    const o = j === i + 1 ? entry : b.open;
    if (sgn === 1 ? o <= sl : o >= sl) { exit = o; exitIdx = j; out = 'SL'; break; }
    if (sgn === 1 ? b.low <= sl : b.high >= sl) { exit = sl; exitIdx = j; out = 'SL'; break; }
    if (sgn === 1 ? o >= tp : o <= tp) { exit = o; exitIdx = j; out = 'TP'; break; }
    if (sgn === 1 ? b.high >= tp : b.low <= tp) { exit = tp; exitIdx = j; out = 'TP'; break; }
  }
  const retPct = sgn * (exit - entry) / entry * 100 - costPct;
  return { r: retPct / (stopDistFrac * 100), retPct, out, exitIdx };
}
export function summarize(rs: number[]) {
  const n = rs.length; if (!n) return { n: 0 };
  const mean = rs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(rs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const wins = rs.filter((r) => r > 0).length;
  const gw = rs.filter(r=>r>0).reduce((a,b)=>a+b,0), gl = -rs.filter(r=>r<=0).reduce((a,b)=>a+b,0);
  return { n, winPct: +(wins / n * 100).toFixed(1), expR: +mean.toFixed(3), ci95: [+(mean - 1.96*sd/Math.sqrt(n)).toFixed(3), +(mean + 1.96*sd/Math.sqrt(n)).toFixed(3)], pf: gl > 0 ? +(gw/gl).toFixed(2) : null };
}
