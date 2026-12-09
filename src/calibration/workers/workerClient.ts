import {
  MultiTfHistoryMap,
  ResearchCalibrationReport,
  ResearchRunConfig,
} from '../types';
import { evaluateResearchPipeline } from '../pipeline/researchEngine';
import { runKatkiLabEvaluation } from '../../combos/katkiLab';
import type {
  CalibrationWorkerRequest,
  CalibrationWorkerResponse,
} from './calibration.worker';

export function runCalibrationInWorker(params: {
  historyMap: MultiTfHistoryMap;
  config: ResearchRunConfig;
  survivalBiasWarning: boolean;
  burnSealedHoldout?: boolean;
  onProgress?: (pct: number, label: string) => void;
  signal?: AbortSignal;
}): Promise<ResearchCalibrationReport> {
  const {
    historyMap,
    config,
    survivalBiasWarning,
    burnSealedHoldout = false,
    onProgress,
    signal,
  } = params;

  if (typeof Worker === 'undefined') {
    return new Promise((resolve, reject) => {
      try {
        onProgress?.(10, 'K1–K5 Katkı Lab hesaplanıyor...');
        const comboLab = runKatkiLabEvaluation({
          historyMap,
          timeframes: config.timeframes,
          seed: config.seed,
          costModel: config.costModel,
          disabledCombos: config.disabledCombos,
        });
        const report = evaluateResearchPipeline(
          historyMap,
          config,
          comboLab,
          survivalBiasWarning,
          burnSealedHoldout,
          onProgress
        );
        resolve(report);
      } catch (err) {
        reject(err);
      }
    });
  }

  return new Promise((resolve, reject) => {
    const requestId = `cal_${Date.now()}_${config.seed}`;
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./calibration.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      // Fallback if bundler blocks module worker
      const comboLab = runKatkiLabEvaluation({
        historyMap,
        timeframes: config.timeframes,
        seed: config.seed,
        costModel: config.costModel,
        disabledCombos: config.disabledCombos,
      });
      resolve(
        evaluateResearchPipeline(
          historyMap,
          config,
          comboLab,
          survivalBiasWarning,
          burnSealedHoldout,
          onProgress
        )
      );
      return;
    }

    const cleanup = () => {
      if (worker) {
        worker.terminate();
        worker = null;
      }
    };

    const onAbort = () => {
      cleanup();
      reject(new Error('Kalibrasyon çalıştırması kullanıcı tarafından durduruldu.'));
    };
    if (signal) {
      if (signal.aborted) {
        cleanup();
        reject(new Error('İptal edildi.'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    worker.onmessage = (ev: MessageEvent<CalibrationWorkerResponse>) => {
      const msg = ev.data;
      if (msg.requestId !== requestId) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.pct, msg.label);
      } else if (msg.type === 'result') {
        signal?.removeEventListener('abort', onAbort);
        cleanup();
        resolve(msg.report);
      } else if (msg.type === 'error') {
        signal?.removeEventListener('abort', onAbort);
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      signal?.removeEventListener('abort', onAbort);
      cleanup();
      reject(new Error(err.message || 'Web Worker beklenmeyen hatası'));
    };

    const payload: CalibrationWorkerRequest = {
      requestId,
      historyMap,
      config,
      survivalBiasWarning,
      burnSealedHoldout,
    };
    worker.postMessage(payload);
  });
}
