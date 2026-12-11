import { computeScalpTf, ScalpComputeInput, ScalpTfResult } from './scalpCompute';

export interface ScalpWorkerRequest {
  id: number;
  jobs: ScalpComputeInput[];
}

export interface ScalpWorkerResponse {
  id: number;
  results: ScalpTfResult[];
  error?: string;
}

declare const self: {
  onmessage: ((ev: MessageEvent<ScalpWorkerRequest>) => void) | null;
  postMessage: (msg: ScalpWorkerResponse) => void;
};

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = (ev: MessageEvent<ScalpWorkerRequest>) => {
    const { id, jobs } = ev.data;
    const results: ScalpTfResult[] = [];
    for (const job of jobs) {
      try {
        results.push(computeScalpTf(job));
      } catch (err) {
        results.push({
          symbol: job.symbol,
          tf: job.tf,
          barCount: job.candles.length,
          lastClosedTs: 0,
          lastClose: 0,
          atrPct: 0,
          calibrated: false,
          fusedState: 'NOTR',
          directionScore: 0,
          fusedReasons: [],
          comboStates: { K1: null, K2: null, K3: null, K4: null, K5: null },
          signal: null,
          replay: { netR: [], skipped: 0, unresolved: 0, fromTs: 0, toTs: 0 },
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    self.postMessage({ id, results });
  };
}
