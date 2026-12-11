import fs from 'node:fs';
import { loadCandles, simTrade, summarize } from './load';
import { runWalkForwardBacktest, optimizeWeightsWalkForward } from '../../src/engine/backtest';
import { evaluateFiveCombosSuite } from '../../src/combos/comboEngine';
import { fuseComboSeries } from '../../src/combos/fusionEngine';
import { NEXUS_CONFIG } from '../../src/config/nexusConfig';
const syms = process.argv.slice(3); const mode = process.argv[2];
const W = NEXUS_CONFIG.defaultWeights, P = NEXUS_CONFIG.defaultParams;
const pick = (r: any) => ({ n: r.totalTrades, win: r.winRate, expR: r.expectancyR, pf: r.profitFactor, isWin: r.inSampleWinRate, oosWin: r.outOfSampleWinRate, oosN: r.outOfSampleTrades, status: r.verificationStatus, dd: r.maxDrawdownPct });
const out: any = {};
for (const s of syms) for (const tf of ['1h','4h'] as const) {
  const c = loadCandles(s, tf); const key = `${s} ${tf}`;
  if (mode === 'default') out[key] = pick(runWalkForwardBacktest(s, tf, c, W, P, 72));
  if (mode === 'overfit') {
    // Optimize on the first 65% ONLY, then test chosen vs default on the untouched last 35% (+300 warm-up bars)
    const cut = Math.floor(c.length * 0.65);
    const opt = optimizeWeightsWalkForward(s, tf, c.slice(0, cut), W, P, 72);
    const hold = c.slice(cut - 300);
    out[key] = { optimizer_reported: pick(opt.result), holdout_optimized: pick(runWalkForwardBacktest(s, tf, hold, opt.bestWeights, opt.bestParams, opt.bestThreshold)),
      holdout_default: pick(runWalkForwardBacktest(s, tf, hold, W, P, 72)), chosen: { th: opt.bestThreshold, atr: opt.bestParams.atrMultiplier } };
  }
  if (mode === 'combo' && (tf === '1h' || process.env.COMBO4H)) {
    const htf = tf === '1h' ? loadCandles(s, '4h') : undefined;
    const suite = evaluateFiveCombosSuite({ token: s, tf, candles: c, htfCandles: htf, windowBars: 500 });
    const cc = suite.closedCandles;
    const fused = fuseComboSeries({ series: { K1: suite.k1, K2: suite.k2, K3: suite.k3, K4: suite.k4, K5: suite.k5 }, closes: cc.map(x=>x.close) });
    const rs: number[] = []; const byP: Record<string, number[]> = {};
    let busyUntil = -1;
    fused.forEach((f, i) => {
      if (i <= busyUntil || (f.state !== 'AL' && f.state !== 'SAT') || f.stopRef === undefined || f.tpRef === undefined || i + 1 >= cc.length) return;
      const entry = cc[i+1].open; const sd = Math.abs(entry - f.stopRef) / entry; const td = Math.abs(f.tpRef - entry) / entry;
      if ((f.side === 'AL' && (f.stopRef >= entry || f.tpRef <= entry)) || (f.side === 'SAT' && (f.stopRef <= entry || f.tpRef >= entry))) return;
      const t = simTrade(cc, i, f.side!, sd, td, 48); if (!t) return;
      rs.push(t.r); (byP[f.primary!] ??= []).push(t.r); (byP[f.primary! + ' ' + new Date(cc[i].time*1000).getUTCFullYear()] ??= []).push(t.r); busyUntil = t.exitIdx;
    });
    out[key] = { all: summarize(rs), byPrimary: Object.fromEntries(Object.entries(byP).map(([k,v])=>[k, summarize(v)])) };
  }
  console.error('done', key);
}
fs.writeFileSync(`${process.env.DENETIM_OUT ?? "/tmp/denetim"}/out-${mode}-${syms.join('_')}.json`, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
