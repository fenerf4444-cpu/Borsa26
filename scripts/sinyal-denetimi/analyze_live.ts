import fs from 'node:fs';
import { loadCandles, simTrade, summarize, aggregate } from './load';
import { analyzeStructureAndSR, calcATR, candlesToArrays } from '../../src/engine/indicators';
const tag = process.argv[2] ?? 'base'; const syms = process.argv.slice(3);
const groups: Record<string, number[]> = {};
const add = (k: string, r: number) => (groups[k] ??= []).push(r);
let rrSeen: Record<string, number> = {};
for (const sym of syms) {
  const rows = JSON.parse(fs.readFileSync(`${process.env.DENETIM_OUT ?? "/tmp/denetim"}/out-live-${tag}-${sym}.json`, 'utf8'));
  const c = loadCandles(sym, '1h');
  let busy = -1; let prevCls = 'NÖTR';
  for (const r of rows) {
    if (r.err) { add('ERR', 0); continue; }
    const rrKey = String(r.rr); rrSeen[rrKey] = (rrSeen[rrKey] ?? 0) + 1;
    const cls: string = r.cls; const fresh = cls !== prevCls; prevCls = cls;
    if (!fresh || r.e <= busy) continue;
    const isAct = cls === 'AL' || cls === 'SAT' || cls === 'GÜÇLÜ AL' || cls === 'GÜÇLÜ SAT';
    const isEarly = cls === 'ERKEN AL' || cls === 'ERKEN SAT';
    if (!isAct && !isEarly) continue;
    const side = cls.includes('AL') ? 'AL' : 'SAT';
    const sd = Math.abs(r.entry - r.sl) / r.entry, td = Math.abs(r.tp2 - r.entry) / r.entry;
    if (!(sd > 0) || !(td > 0)) continue;
    const t = simTrade(c, r.e, side, sd, td, 48); if (!t) continue;
    const key = isAct ? 'AKSİYON (AL/SAT/GÜÇLÜ)' : 'ERKEN';
    add(key, t.r); add(`${key} ${side}`, t.r);
    if (isAct) { add(cls.startsWith('GÜÇLÜ') ? 'sınıf GÜÇLÜ' : 'sınıf düz AL/SAT', t.r); add(r.conf >= 80 ? 'güven ≥80' : r.conf >= 70 ? 'güven 70-79' : 'güven <70', t.r); add('yıl-ay ' + new Date(c[r.e].time*1000).toISOString().slice(0,7) , t.r); }
    // structural barrier R:R (nearest opposing swing level between entry and TP2)
    if (isAct) {
      const w = c.slice(r.e - 600, r.e + 1); const a = candlesToArrays(w);
      const st = analyzeStructureAndSR(a.high, a.low, a.close, calcATR(a.high, a.low, a.close, 14));
      const risk = Math.abs(r.entry - r.sl);
      const bar = side === 'AL' ? st.resistances.find((x) => x > r.entry) : st.supports.find((x) => x < r.entry);
      const barrierRR = bar !== undefined ? Math.min(Math.abs(bar - r.entry), Math.abs(r.tp2 - r.entry)) / risk : Math.abs(r.tp2 - r.entry) / risk;
      add(barrierRR < 1.5 ? 'AKSİYON engel R:R<1.5' : 'AKSİYON engel R:R≥1.5', t.r);
    }
    if (isAct) busy = t.exitIdx;
  }
  // baseline: same geometry (2 ATR stop, 1.65R target) entered every 24 bars in a random side
}
console.log(JSON.stringify(Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, summarize(v)])), null, 1));
const top = Object.entries(rrSeen).sort((a,b)=>b[1]-a[1]).slice(0,5); console.log('most common plan R:R values', top);
