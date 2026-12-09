import { Express } from 'express';
import { DISABLED_PROVIDERS } from './registry';
import { getFreeRouterStatus } from './router';
import {
  AiCalibrateRequestSchema,
  AiCalibrationApplyRequestSchema,
  CommanderChatRequestSchema,
  ScanRequestSchema,
} from './schemas';
import { executeCommanderQuery } from '../intelligence/commander';
import { buildDecisionSnapshot, getStoredSnapshot } from '../intelligence/snapshot';
import { cancelScanJob, getScanJob, runOpportunityScan } from '../intelligence/scanner';
import {
  getActiveCalibrationProfile,
  resetAiCalibration,
  runAiCalibration,
  setExternalCalibrationProfile,
} from '../intelligence/calibrator';
import {
  CreateAlertSchema,
  CreatePositionSchema,
  UpdatePositionSchema,
  ackAlert,
  createAlert,
  createPosition,
  getPerformanceSummary,
  getPosition,
  listAlerts,
  listPositions,
  reviewPositionWithSnapshot,
  updatePosition,
} from '../intelligence/positions';
import { Timeframe } from '../../src/types/nexus';

export function registerAiCommanderRoutes(app: Express): void {
  app.get('/api/ai/v1/status', (_req, res) => {
    res.json({
      ok: true,
      ...getFreeRouterStatus(),
      disabledProviders: DISABLED_PROVIDERS,
    });
  });

  app.post('/api/ai/v1/scan', async (req, res) => {
    const parsed = ScanRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Geçersiz tarama parametreleri.' });
    }
    try {
      const cal = getActiveCalibrationProfile();
      const result = await runOpportunityScan(
        parsed.data.mode,
        parsed.data.limit,
        parsed.data.minQuoteVolumeUsdt,
        parsed.data.marketType,
        cal.version
      );
      return res.json({ ok: true, scan: result });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Fırsat taraması başarısız.',
      });
    }
  });

  app.get('/api/ai/v1/scans/:id', (req, res) => {
    const job = getScanJob(String(req.params.id || ''));
    if (!job) {
      return res.status(404).json({ ok: false, error: 'Tarama kaydı bulunamadı.' });
    }
    return res.json({ ok: true, scan: job });
  });

  app.post('/api/ai/v1/scans/:id/cancel', (req, res) => {
    cancelScanJob(String(req.params.id || ''));
    return res.json({ ok: true });
  });

  app.post('/api/ai/v1/chat', async (req, res) => {
    const parsed = CommanderChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Geçersiz sohbet isteği.' });
    }
    try {
      const response = await executeCommanderQuery(parsed.data);
      return res.json(response);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'AI Komutan yanıt üretemedi.',
      });
    }
  });

  app.get('/api/ai/v1/calibration', (_req, res) => {
    return res.json({ ok: true, profile: getActiveCalibrationProfile() });
  });

  app.post('/api/ai/v1/calibrate', async (req, res) => {
    const parsed = AiCalibrateRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Geçersiz kalibrasyon verisi.' });
    }
    try {
      const out = await runAiCalibration(parsed.data);
      return res.json({ ok: true, ...out });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'AI kalibrasyonu çalıştırılamadı.',
      });
    }
  });

  app.post('/api/ai/v1/calibration/reset', (_req, res) => {
    return res.json({ ok: true, profile: resetAiCalibration() });
  });

  app.post('/api/ai/v1/calibration/apply', (req, res) => {
    const parsed = AiCalibrationApplyRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Geçersiz kalibrasyon profili.' });
    }
    const profile = setExternalCalibrationProfile({
      symbol: parsed.data.symbol,
      timeframe: parsed.data.timeframe as Timeframe,
      source: parsed.data.source,
      weights: parsed.data.weights,
      indicatorParams: parsed.data.indicatorParams,
      confidenceThreshold: parsed.data.confidenceThreshold,
      strategyNameTr: parsed.data.strategyNameTr,
      riskModeTr: parsed.data.riskModeTr,
      expectedImpactTr: parsed.data.expectedImpactTr,
      diagnosisTr: parsed.data.diagnosisTr,
      changesTr: parsed.data.changesTr,
      indicatorFocus: parsed.data.indicatorFocus,
      signalsLocked: parsed.data.signalsLocked,
      targetReached70: parsed.data.targetReached70,
    });
    return res.json({ ok: true, profile });
  });

  app.get('/api/ai/v1/snapshots/:id', (req, res) => {
    const snap = getStoredSnapshot(String(req.params.id || ''));
    if (!snap) {
      return res.status(404).json({ ok: false, error: 'Snapshot bulunamadı.' });
    }
    return res.json({
      ok: true,
      snapshot: {
        id: snap.id,
        hash: snap.hash,
        symbol: snap.symbol,
        venue: snap.venue,
        marketType: snap.marketType,
        timeframe: snap.timeframe,
        price: snap.price,
        closedRvol: snap.closedRvol,
        openCandleRvolPreview: snap.openCandleRvolPreview,
        classification: snap.classification,
        asOf: snap.asOf,
        expiresAt: snap.expiresAt,
        vetoes: snap.vetoes,
        evidence: snap.evidence,
        missing: snap.missing,
        plan: snap.plan,
        derivatives: snap.derivatives,
        macroContext: snap.macroContext,
      },
    });
  });

  app.get('/api/ai/v1/positions', (req, res) => {
    const mode = req.query.mode === 'MANUAL' || req.query.mode === 'PAPER' ? req.query.mode : undefined;
    return res.json({ ok: true, positions: listPositions(mode) });
  });

  app.post('/api/ai/v1/positions', (req, res) => {
    const parsed = CreatePositionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        error: parsed.error.issues[0]?.message || 'Geçersiz pozisyon verisi.',
      });
    }
    const created = createPosition(parsed.data);
    return res.status(201).json({ ok: true, position: created });
  });

  app.patch('/api/ai/v1/positions/:id', (req, res) => {
    const parsed = UpdatePositionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Geçersiz pozisyon güncellemesi.' });
    }
    const updated = updatePosition(String(req.params.id || ''), parsed.data);
    if (!updated) {
      return res.status(404).json({ ok: false, error: 'Pozisyon bulunamadı.' });
    }
    return res.json({ ok: true, position: updated });
  });

  app.post('/api/ai/v1/positions/:id/review', async (req, res) => {
    const pos = getPosition(String(req.params.id || ''));
    if (!pos) {
      return res.status(404).json({ ok: false, error: 'Pozisyon bulunamadı.' });
    }
    const tf: Timeframe =
      typeof req.body?.timeframe === 'string' && ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'].includes(req.body.timeframe)
        ? (req.body.timeframe as Timeframe)
        : '1h';
    try {
      const snap = await buildDecisionSnapshot(pos.symbol, tf, pos.marketType);
      const review = reviewPositionWithSnapshot(pos, snap);
      return res.json({ ok: true, review, plan: snap.plan, vetoes: snap.vetoes });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Pozisyon değerlendirilemedi.',
      });
    }
  });

  app.get('/api/ai/v1/performance', (_req, res) => {
    return res.json({ ok: true, performance: getPerformanceSummary() });
  });

  app.get('/api/ai/v1/alerts', (_req, res) => {
    return res.json({ ok: true, alerts: listAlerts() });
  });

  app.post('/api/ai/v1/alerts', (req, res) => {
    const parsed = CreateAlertSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Geçersiz alarm verisi.' });
    }
    return res.status(201).json({ ok: true, alert: createAlert(parsed.data) });
  });

  app.patch('/api/ai/v1/alerts/:id', (req, res) => {
    const updated = ackAlert(String(req.params.id || ''));
    if (!updated) {
      return res.status(404).json({ ok: false, error: 'Alarm bulunamadı.' });
    }
    return res.json({ ok: true, alert: updated });
  });
}
