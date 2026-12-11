// Bar-by-bar replay of the live main engine (evaluateSignalEngine) on closed bars only.
import fs from 'node:fs';
import { loadCandles, aggregate, simTrade, summarize } from './load';
import { evaluateSignalEngine } from '../../src/engine/signalEngine';
import { NEXUS_CONFIG } from '../../src/config/nexusConfig';
const sym = process.argv[2]; const bars = Number(process.argv[3] ?? 3000); const tag = process.argv[4] ?? 'base';
const c1 = loadCandles(sym,'1h'); const c4 = loadCandles(sym,'4h'); const c1d = aggregate(c4, 86400);
const btc = sym === 'BTCUSDT' ? undefined : loadCandles('BTCUSDT','1h');
const start = c1.length - bars - 50;
const rows: any[] = [];
let i4 = 0, i1d = 0;
for (let e = start; e < c1.length - 49; e++) {
  const w = c1.slice(e - 600, e + 1); const tEnd = w[w.length-1].time + 3600;
  while (i4 < c4.length && c4[i4].time + 14400 <= tEnd) i4++;
  while (i1d < c1d.length && c1d[i1d].time + 86400 <= tEnd) i1d++;
  let r;
  try {
    r = evaluateSignalEngine({ symbol: sym, timeframe:'1h', candles:w, candles4H: c4.slice(Math.max(0,i4-300), i4), candles1D: c1d.slice(Math.max(0,i1d-300), i1d),
      btcCandles: btc ? btc.slice(e-600, e+1) : undefined,
      weights: NEXUS_CONFIG.defaultWeights, params: NEXUS_CONFIG.defaultParams, confidenceThreshold: 72, aggressiveness:'BALANCED', accountBalanceUsdt:1000, riskPerTradePct:1 });
  } catch (err) { rows.push({ e, err: String(err) }); continue; }
  const p = r.tradePlan;
  rows.push({ e, cls: r.finalClass, conf: r.confidence, score: r.unifiedScore, entry: p.entry, sl: p.stopLoss, tp1: p.tp1, tp2: p.tp2, rr: p.riskReward,
    res: (r as any).structure?.resistances ?? null });
}
fs.writeFileSync(`${process.env.DENETIM_OUT ?? "/tmp/denetim"}/out-live-${tag}-${sym}.json`, JSON.stringify(rows));
console.log(sym, 'done', rows.length);
