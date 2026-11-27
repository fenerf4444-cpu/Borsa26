import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { DecisionSnapshot } from './snapshot';

export const CreatePositionSchema = z.object({
  symbol: z.string().min(3).max(24),
  marketType: z.enum(['SPOT', 'PERP_RESEARCH']).default('SPOT'),
  side: z.enum(['LONG', 'SHORT']).default('LONG'),
  mode: z.enum(['MANUAL', 'PAPER']).default('MANUAL'),
  quantity: z.number().positive(),
  entryPrice: z.number().positive(),
  entryFeeUsdt: z.number().min(0).default(0),
  stopLoss: z.number().positive().nullable().default(null),
  tp1: z.number().positive().nullable().default(null),
  tp2: z.number().positive().nullable().default(null),
  note: z.string().max(400).default(''),
  snapshotId: z.string().max(120).nullable().default(null),
});

export const UpdatePositionSchema = z.object({
  stopLoss: z.number().positive().nullable().optional(),
  tp1: z.number().positive().nullable().optional(),
  tp2: z.number().positive().nullable().optional(),
  closeQuantity: z.number().positive().optional(),
  closePrice: z.number().positive().optional(),
  closeFeeUsdt: z.number().min(0).default(0),
  note: z.string().max(400).optional(),
});

export const CreateAlertSchema = z.object({
  symbol: z.string().min(3).max(24),
  condition: z.enum(['PRICE_ABOVE', 'PRICE_BELOW', 'STOP_RISK', 'TARGET_REACHED']),
  targetPrice: z.number().positive(),
  note: z.string().max(200).default(''),
});

export interface PositionRecord {
  id: string;
  symbol: string;
  marketType: 'SPOT' | 'PERP_RESEARCH';
  side: 'LONG' | 'SHORT';
  mode: 'MANUAL' | 'PAPER';
  status: 'OPEN' | 'CLOSED';
  initialQuantity: number;
  remainingQuantity: number;
  avgEntryPrice: number;
  totalEntryFeeUsdt: number;
  realizedPnlUsdt: number;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  note: string;
  snapshotId: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  auditLog: Array<{ at: string; action: string; detail: string }>;
}

export interface AlertRecord {
  id: string;
  symbol: string;
  condition: 'PRICE_ABOVE' | 'PRICE_BELOW' | 'STOP_RISK' | 'TARGET_REACHED';
  targetPrice: number;
  note: string;
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'TRIGGERED';
  createdAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'nexus-data', 'commander');
const POSITIONS_FILE = path.join(DATA_DIR, 'positions.json');
const ALERTS_FILE = path.join(DATA_DIR, 'alerts.json');

function safeLoadJson<T>(filePath: string, fallback: T): T {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
    }
  } catch {
    // ignore read/parse error
  }
  return fallback;
}

function safeSaveJson(filePath: string, data: unknown): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // Render Free ephemeral FS or read-only dir: keep in-memory
  }
}

let positions: PositionRecord[] = safeLoadJson<PositionRecord[]>(POSITIONS_FILE, []);
let alerts: AlertRecord[] = safeLoadJson<AlertRecord[]>(ALERTS_FILE, []);

export function listPositions(mode?: 'MANUAL' | 'PAPER'): PositionRecord[] {
  return mode ? positions.filter((p) => p.mode === mode) : [...positions];
}

export function getPosition(id: string): PositionRecord | undefined {
  return positions.find((p) => p.id === id);
}

export function createPosition(input: z.infer<typeof CreatePositionSchema>): PositionRecord {
  const now = new Date().toISOString();
  const rec: PositionRecord = {
    id: `pos_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    symbol: input.symbol.toUpperCase().replace(/[^A-Z0-9]/g, ''),
    marketType: input.marketType,
    side: input.side,
    mode: input.mode,
    status: 'OPEN',
    initialQuantity: input.quantity,
    remainingQuantity: input.quantity,
    avgEntryPrice: input.entryPrice,
    totalEntryFeeUsdt: input.entryFeeUsdt,
    realizedPnlUsdt: 0,
    stopLoss: input.stopLoss,
    tp1: input.tp1,
    tp2: input.tp2,
    note: input.note,
    snapshotId: input.snapshotId,
    createdAt: now,
    updatedAt: now,
    closedAt: null,
    auditLog: [{ at: now, action: 'CREATED', detail: `${input.quantity} @ $${input.entryPrice}` }],
  };
  positions.unshift(rec);
  safeSaveJson(POSITIONS_FILE, positions);
  return rec;
}

export function updatePosition(id: string, patch: z.infer<typeof UpdatePositionSchema>): PositionRecord | null {
  const pos = positions.find((p) => p.id === id);
  if (!pos) return null;

  const now = new Date().toISOString();
  if (patch.stopLoss !== undefined) {
    pos.stopLoss = patch.stopLoss;
    pos.auditLog.push({ at: now, action: 'STOP_UPDATED', detail: `SL -> ${patch.stopLoss ?? 'yok'}` });
  }
  if (patch.tp1 !== undefined) pos.tp1 = patch.tp1;
  if (patch.tp2 !== undefined) pos.tp2 = patch.tp2;
  if (patch.note !== undefined) pos.note = patch.note;

  if (patch.closeQuantity && patch.closePrice && pos.remainingQuantity > 0) {
    const qty = Math.min(patch.closeQuantity, pos.remainingQuantity);
    const gross =
      pos.side === 'LONG'
        ? qty * (patch.closePrice - pos.avgEntryPrice)
        : qty * (pos.avgEntryPrice - patch.closePrice);
    const entryFeePortion = (qty / pos.initialQuantity) * pos.totalEntryFeeUsdt;
    const net = gross - entryFeePortion - (patch.closeFeeUsdt || 0);
    pos.realizedPnlUsdt = Number((pos.realizedPnlUsdt + net).toFixed(4));
    pos.remainingQuantity = Number((pos.remainingQuantity - qty).toFixed(8));
    pos.auditLog.push({
      at: now,
      action: 'PARTIAL_OR_FULL_CLOSE',
      detail: `${qty} @ $${patch.closePrice} (Net PnL: $${net.toFixed(2)})`,
    });
    if (pos.remainingQuantity <= 1e-8) {
      pos.remainingQuantity = 0;
      pos.status = 'CLOSED';
      pos.closedAt = now;
    }
  }

  pos.updatedAt = now;
  safeSaveJson(POSITIONS_FILE, positions);
  return pos;
}

export function reviewPositionWithSnapshot(pos: PositionRecord, snap: DecisionSnapshot) {
  const currentPrice = snap.price;
  const estExitFee = pos.remainingQuantity * currentPrice * 0.0005;
  const grossUnrealized =
    pos.side === 'LONG'
      ? pos.remainingQuantity * (currentPrice - pos.avgEntryPrice)
      : pos.remainingQuantity * (pos.avgEntryPrice - currentPrice);
  const unrealizedPnlUsdt = Number((grossUnrealized - estExitFee).toFixed(2));
  const pnlPct =
    pos.avgEntryPrice > 0
      ? Number(
          (
            ((pos.side === 'LONG' ? currentPrice - pos.avgEntryPrice : pos.avgEntryPrice - currentPrice) /
              pos.avgEntryPrice) *
            100
          ).toFixed(2)
        )
      : 0;

  const stopBreached =
    pos.stopLoss !== null &&
    ((pos.side === 'LONG' && currentPrice <= pos.stopLoss) ||
      (pos.side === 'SHORT' && currentPrice >= pos.stopLoss));

  const thesisBroken =
    (pos.side === 'LONG' && (snap.assessment.finalClass === 'SAT' || snap.assessment.finalClass === 'GÜÇLÜ SAT')) ||
    (pos.side === 'SHORT' && (snap.assessment.finalClass === 'AL' || snap.assessment.finalClass === 'GÜÇLÜ AL'));

  let recommendation: 'POZISYONU_KORU_ADAYI' | 'KAR_ALMA_ADAYI' | 'RISK_AZALTMA_ADAYI' | 'CIKIS_ADAYI' =
    'POZISYONU_KORU_ADAYI';
  let explanation = 'Mevcut trend ve risk parametreleri pozisyonu korumaya uygun görünüyor.';

  if (stopBreached) {
    recommendation = 'CIKIS_ADAYI';
    explanation = `Fiyat ($${currentPrice}) stop-loss seviyesini ($${pos.stopLoss}) ihlal etti. Stopu aşağı/uzağa çekmek yerine planlı çıkış değerlendirilmelidir.`;
  } else if (thesisBroken) {
    recommendation = 'RISK_AZALTMA_ADAYI';
    explanation = `Güncel NEXUS motoru (${snap.assessment.finalClass}) pozisyon yönünün tersine döndü. Kısmi kâr alma veya risk azaltma önerilir.`;
  } else if (pos.tp1 && ((pos.side === 'LONG' && currentPrice >= pos.tp1) || (pos.side === 'SHORT' && currentPrice <= pos.tp1))) {
    recommendation = 'KAR_ALMA_ADAYI';
    explanation = `Fiyat TP1 ($${pos.tp1}) bölgesine ulaştı. Kısmi kâr kilitleyip stopu başa baş veya koruyucu seviyeye çekmek mantıklıdır.`;
  }

  return {
    positionId: pos.id,
    symbol: pos.symbol,
    currentPrice,
    avgEntryPrice: pos.avgEntryPrice,
    remainingQuantity: pos.remainingQuantity,
    unrealizedPnlUsdt,
    pnlPct,
    realizedPnlUsdt: pos.realizedPnlUsdt,
    stopBreached,
    thesisBroken,
    recommendation,
    explanation,
    snapshotId: snap.id,
    asOf: snap.asOf,
  };
}

export function getPerformanceSummary() {
  const closedPaper = positions.filter((p) => p.mode === 'PAPER' && p.status === 'CLOSED');
  const closedManual = positions.filter((p) => p.mode === 'MANUAL' && p.status === 'CLOSED');
  const calcStats = (list: PositionRecord[]) => {
    const n = list.length;
    const wins = list.filter((p) => p.realizedPnlUsdt > 0).length;
    const totalPnl = list.reduce((acc, p) => acc + p.realizedPnlUsdt, 0);
    return {
      count: n,
      wins,
      winRatePct: n > 0 ? Number(((wins / n) * 100).toFixed(1)) : null,
      totalRealizedPnlUsdt: Number(totalPnl.toFixed(2)),
      sampleWarning: n < 30 ? 'Örneklem 30 işlemden az; istatistiksel güvenilirlik sınırlıdır.' : null,
    };
  };
  return {
    paper: calcStats(closedPaper),
    manual: calcStats(closedManual),
    openCount: positions.filter((p) => p.status === 'OPEN').length,
  };
}

export function listAlerts(): AlertRecord[] {
  return [...alerts];
}

export function createAlert(input: z.infer<typeof CreateAlertSchema>): AlertRecord {
  const rec: AlertRecord = {
    id: `al_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    symbol: input.symbol.toUpperCase().replace(/[^A-Z0-9]/g, ''),
    condition: input.condition,
    targetPrice: input.targetPrice,
    note: input.note,
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
  };
  alerts.unshift(rec);
  safeSaveJson(ALERTS_FILE, alerts);
  return rec;
}

export function ackAlert(id: string): AlertRecord | null {
  const al = alerts.find((a) => a.id === id);
  if (!al) return null;
  al.status = 'ACKNOWLEDGED';
  safeSaveJson(ALERTS_FILE, alerts);
  return al;
}
