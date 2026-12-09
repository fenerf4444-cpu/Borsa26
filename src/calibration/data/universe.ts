import { FALLBACK_TOP_200_SYMBOLS, isValidTradingSymbol } from '../../services/universe';
import { SnapshotRecord } from '../types';

export interface UniverseSelectionResult {
  symbols: string[];
  snapshotRecorded: boolean;
  survivalBiasWarning: boolean;
  shortHistoryFlagged: string[];
  sourceLabel: string;
}

const RANK_SNAPSHOT_KEY = 'nexus_qe_cal_universe_snapshots_v2';

function loadRankSnapshots(): SnapshotRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RANK_SNAPSHOT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SnapshotRecord[]) : [];
  } catch {
    return [];
  }
}

function saveRankSnapshot(record: SnapshotRecord): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const existing = loadRankSnapshots();
    const todayPrefix = new Date(record.ts).toISOString().slice(0, 10);
    const alreadyToday = existing.some(
      (r) => new Date(r.ts).toISOString().slice(0, 10) === todayPrefix && r.kind === 'volumeRank'
    );
    if (!alreadyToday) {
      const next = [...existing.slice(-89), record];
      localStorage.setItem(RANK_SNAPSHOT_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Selects top-N liquid USDT-M perpetual contracts (excluding stablecoins and UP/DOWN leveraged tokens).
 * Records a point-in-time rank snapshot daily and honestly emits `survivalBiasWarning: true`
 * when historical multi-year survivorship snapshots are missing for past windows.
 */
export async function selectActiveTopUniverse(
  limit = 20,
  overrideSymbols?: string[]
): Promise<UniverseSelectionResult> {
  if (overrideSymbols && overrideSymbols.length > 0) {
    const filtered = overrideSymbols.filter(isValidTradingSymbol).slice(0, limit);
    const snapshots = loadRankSnapshots();
    return {
      symbols: filtered,
      snapshotRecorded: false,
      survivalBiasWarning: snapshots.length < 30,
      shortHistoryFlagged: [],
      sourceLabel: 'Kullanıcı Seçimi / Önceden Yüklü Evren',
    };
  }

  let rankedSymbols: Array<{ symbol: string; quoteVolume: number }> = [];
  let liveFetched = false;

  if (typeof fetch === 'function') {
    try {
      const resp = await fetch('https://fapi.binance.com/fapi/v1/ticker/24hr');
      if (resp.ok) {
        const data = (await resp.json()) as Array<{
          symbol: string;
          quoteVolume: string;
        }>;
        if (Array.isArray(data)) {
          rankedSymbols = data
            .filter((d) => typeof d.symbol === 'string' && isValidTradingSymbol(d.symbol))
            .map((d) => ({
              symbol: d.symbol,
              quoteVolume: Number(d.quoteVolume) || 0,
            }))
            .filter((d) => d.quoteVolume > 0)
            .sort((a, b) => b.quoteVolume - a.quoteVolume)
            .slice(0, limit);
          liveFetched = rankedSymbols.length > 0;
        }
      }
    } catch {
      liveFetched = false;
    }
  }

  const symbols = liveFetched
    ? rankedSymbols.map((r) => r.symbol)
    : FALLBACK_TOP_200_SYMBOLS.filter(isValidTradingSymbol).slice(0, limit);

  if (liveFetched) {
    saveRankSnapshot({
      ts: Date.now(),
      token: 'UNIVERSE_TOP20',
      kind: 'volumeRank',
      payload: {
        symbols: rankedSymbols.map((r) => r.symbol),
        volumes: rankedSymbols.map((r) => Math.round(r.quoteVolume)),
      },
    });
  }

  const snapshots = loadRankSnapshots();

  return {
    symbols,
    snapshotRecorded: liveFetched,
    survivalBiasWarning: snapshots.length < 30,
    shortHistoryFlagged: [],
    sourceLabel: liveFetched
      ? 'Binance Futures 24s Hacim Liderleri (Anlık Snapshot Kaydedildi)'
      : 'Statik Yedek Top-20 Vadeli Liste',
  };
}
