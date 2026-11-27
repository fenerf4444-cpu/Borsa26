import { Candle, TrendDirection } from '../types/nexus';
import { calcRSI } from './indicators';

export type RsiDivergence5PKind =
  | 'REGULAR_BULL'
  | 'HIDDEN_BULL'
  | 'REGULAR_BEAR'
  | 'HIDDEN_BEAR';

export interface ConfirmedDivergenceEvent {
  type: RsiDivergence5PKind;
  direction: TrendDirection;
  pivotIndex: number;
  confirmIndex: number;
  time: number;
  price: number;
  prevPrice: number;
  oscValue: number;
  prevOscValue: number;
  strength: number;
  label: string;
}

export interface DivergenceEngineResult {
  events: ConfirmedDivergenceEvent[];
  latest: (ConfirmedDivergenceEvent & { barsAgo: number }) | null;
  directionalScore: number; // -1 .. +1
}

/**
 * Non-repainting DivergenceEngine on RSI across a 5-pivot window.
 * Strictly processes closed candles (`isClosed: true`) and confirms turning points
 * only after `rightPivot` (5) closed right-side bars complete.
 */
export class DivergenceEngine {
  constructor(
    private readonly leftPivot = 5,
    private readonly rightPivot = 5,
    private readonly minPivotGap = 5,
    private readonly maxPivotGap = 60,
    private readonly minOscDiff = 2.5
  ) {}

  detect(candles: Candle[], rsiValues?: Float64Array): DivergenceEngineResult {
    const closedIdxMap: number[] = [];
    const closedCandles: Candle[] = [];
    for (let i = 0; i < candles.length; i++) {
      if (candles[i]?.isClosed) {
        closedIdxMap.push(i);
        closedCandles.push(candles[i]);
      }
    }

    const m = closedCandles.length;
    if (m < this.leftPivot + this.rightPivot + 18) {
      return { events: [], latest: null, directionalScore: 0 };
    }

    const rsiSeries =
      rsiValues && rsiValues.length === candles.length
        ? Float64Array.from(closedIdxMap, (origIdx) => rsiValues[origIdx] ?? 50)
        : calcRSI(Float64Array.from(closedCandles, (c) => c.close), 14);

    interface PivotNode {
      closedIdx: number;
      origIdx: number;
      price: number;
      osc: number;
    }

    const lowPivots: PivotNode[] = [];
    const highPivots: PivotNode[] = [];
    const events: ConfirmedDivergenceEvent[] = [];

    for (let i = this.leftPivot + this.rightPivot; i < m; i++) {
      const p = i - this.rightPivot;
      if (p < this.leftPivot + 14) continue;

      const pLow = closedCandles[p].low;
      const pHigh = closedCandles[p].high;

      let isPivotLow = true;
      let isPivotHigh = true;
      for (let k = p - this.leftPivot; k <= p + this.rightPivot; k++) {
        if (k === p) continue;
        if (closedCandles[k].low <= pLow) isPivotLow = false;
        if (closedCandles[k].high >= pHigh) isPivotHigh = false;
        if (!isPivotLow && !isPivotHigh) break;
      }

      if (isPivotLow) {
        const curLow: PivotNode = {
          closedIdx: p,
          origIdx: closedIdxMap[p],
          price: pLow,
          osc: rsiSeries[p],
        };

        for (let j = lowPivots.length - 1; j >= 0; j--) {
          const prev = lowPivots[j];
          const gap = p - prev.closedIdx;
          if (gap < this.minPivotGap) continue;
          if (gap > this.maxPivotGap) break;

          if (curLow.price < prev.price && curLow.osc > prev.osc + this.minOscDiff && prev.osc <= 44) {
            const oscDelta = curLow.osc - prev.osc;
            const strength = Math.min(98, Math.round(68 + Math.min(22, oscDelta * 1.6) + (prev.osc <= 32 ? 8 : 0)));
            events.push({
              type: 'REGULAR_BULL',
              direction: 'AL',
              pivotIndex: curLow.origIdx,
              confirmIndex: closedIdxMap[i],
              time: closedCandles[i].time,
              price: curLow.price,
              prevPrice: prev.price,
              oscValue: Number(curLow.osc.toFixed(1)),
              prevOscValue: Number(prev.osc.toFixed(1)),
              strength,
              label: 'Price LL / Osc HL',
            });
            break;
          }

          if (curLow.price > prev.price && curLow.osc < prev.osc - this.minOscDiff && curLow.osc <= 52) {
            const oscDelta = prev.osc - curLow.osc;
            const strength = Math.min(94, Math.round(64 + Math.min(20, oscDelta * 1.4)));
            events.push({
              type: 'HIDDEN_BULL',
              direction: 'AL',
              pivotIndex: curLow.origIdx,
              confirmIndex: closedIdxMap[i],
              time: closedCandles[i].time,
              price: curLow.price,
              prevPrice: prev.price,
              oscValue: Number(curLow.osc.toFixed(1)),
              prevOscValue: Number(prev.osc.toFixed(1)),
              strength,
              label: 'Price HL / Osc LL',
            });
            break;
          }
        }

        lowPivots.push(curLow);
        if (lowPivots.length > 16) lowPivots.shift();
      }

      if (isPivotHigh) {
        const curHigh: PivotNode = {
          closedIdx: p,
          origIdx: closedIdxMap[p],
          price: pHigh,
          osc: rsiSeries[p],
        };

        for (let j = highPivots.length - 1; j >= 0; j--) {
          const prev = highPivots[j];
          const gap = p - prev.closedIdx;
          if (gap < this.minPivotGap) continue;
          if (gap > this.maxPivotGap) break;

          if (curHigh.price > prev.price && curHigh.osc < prev.osc - this.minOscDiff && prev.osc >= 56) {
            const oscDelta = prev.osc - curHigh.osc;
            const strength = Math.min(98, Math.round(68 + Math.min(22, oscDelta * 1.6) + (prev.osc >= 68 ? 8 : 0)));
            events.push({
              type: 'REGULAR_BEAR',
              direction: 'SAT',
              pivotIndex: curHigh.origIdx,
              confirmIndex: closedIdxMap[i],
              time: closedCandles[i].time,
              price: curHigh.price,
              prevPrice: prev.price,
              oscValue: Number(curHigh.osc.toFixed(1)),
              prevOscValue: Number(prev.osc.toFixed(1)),
              strength,
              label: 'Price HH / Osc LH',
            });
            break;
          }

          if (curHigh.price < prev.price && curHigh.osc > prev.osc + this.minOscDiff && curHigh.osc >= 48) {
            const oscDelta = curHigh.osc - prev.osc;
            const strength = Math.min(94, Math.round(64 + Math.min(20, oscDelta * 1.4)));
            events.push({
              type: 'HIDDEN_BEAR',
              direction: 'SAT',
              pivotIndex: curHigh.origIdx,
              confirmIndex: closedIdxMap[i],
              time: closedCandles[i].time,
              price: curHigh.price,
              prevPrice: prev.price,
              oscValue: Number(curHigh.osc.toFixed(1)),
              prevOscValue: Number(prev.osc.toFixed(1)),
              strength,
              label: 'Price LH / Osc HH',
            });
            break;
          }
        }

        highPivots.push(curHigh);
        if (highPivots.length > 16) highPivots.shift();
      }
    }

    const lastClosedOrigIdx = closedIdxMap[m - 1];
    const lastEv = events.length > 0 ? events[events.length - 1] : null;
    const barsAgo = lastEv ? Math.max(0, lastClosedOrigIdx - lastEv.confirmIndex) : 999;
    const latest = lastEv && barsAgo <= 20 ? { ...lastEv, barsAgo } : null;

    let directionalScore = 0;
    if (latest) {
      const decay = Math.max(0.25, 1 - latest.barsAgo / 22);
      const sign = latest.direction === 'AL' ? 1 : -1;
      directionalScore = Number((sign * (latest.strength / 100) * decay).toFixed(3));
    }

    return { events, latest, directionalScore };
  }
}
