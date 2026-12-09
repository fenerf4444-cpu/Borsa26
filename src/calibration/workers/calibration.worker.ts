import {
  MultiTfHistoryMap,
  ResearchCalibrationReport,
  ResearchRunConfig,
} from '../types';
import { evaluateResearchPipeline } from '../pipeline/researchEngine';
import { runKatkiLabEvaluation } from '../../combos/katkiLab';

export interface CalibrationWorkerRequest {
  requestId: string;
  historyMap: MultiTfHistoryMap;
  config: ResearchRunConfig;
  survivalBiasWarning: boolean;
  burnSealedHoldout: boolean;
}

export type CalibrationWorkerResponse =
  | { type: 'progress'; requestId: string; pct: number; label: string }
  | { type: 'result'; requestId: string; report: ResearchCalibrationReport }
  | { type: 'error'; requestId: string; message: string };

declare const self: {
  onmessage: ((ev: MessageEvent<CalibrationWorkerRequest>) => void) | null;
  postMessage: (msg: CalibrationWorkerResponse) => void;
};

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = (ev: MessageEvent<CalibrationWorkerRequest>) => {
    const req = ev.data;
    try {
      self.postMessage({
        type: 'progress',
        requestId: req.requestId,
        pct: 5,
        label: 'K1–K5 Katkı Laboratuvarı başlatılıyor...',
      });
      const comboLab = runKatkiLabEvaluation({
        historyMap: req.historyMap,
        timeframes: req.config.timeframes,
        seed: req.config.seed,
        costModel: req.config.costModel,
        disabledCombos: req.config.disabledCombos,
      });

      const report = evaluateResearchPipeline(
        req.historyMap,
        req.config,
        comboLab,
        req.survivalBiasWarning,
        req.burnSealedHoldout,
        (pct, label) => {
          self.postMessage({
            type: 'progress',
            requestId: req.requestId,
            pct,
            label,
          });
        }
      );

      self.postMessage({
        type: 'result',
        requestId: req.requestId,
        report,
      });
    } catch (err) {
      self.postMessage({
        type: 'error',
        requestId: req.requestId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };
}
