import { Candle, Timeframe } from '../../types/nexus';
import {
  calcADX,
  calcBollinger,
  calcCMF,
  calcCVD,
  calcChoppiness,
  calcEMA,
  calcHullSuite,
  calcIchimoku,
  calcKaufmanER,
  calcKeltner,
  calcMACD,
  calcMFI,
  calcNonRepaintingNW,
  calcOBV,
  calcRSI,
  calcRVOL,
  calcStochRSI,
  calcSupertrend,
  calcUTBot,
  calcVixFix,
  calcWaveTrend,
  calcSqueezeMomentum,
  candlesToArrays,
} from '../../engine/indicators';
import { computeTdiPro } from '../../engine/tdiPro';
import { computeBub3 } from '../../engine/bub3';
import {
  computeQQEMod,
  computeSchaffTrendCycle,
  computeCompositeReversalOscillator,
  computeSmartFlowOscillator,
} from '../../engine/quantumOscillators';
import {
  computeNqKernelFusionPro,
  computeNqUtFusionX,
  computeNqVectorTrend,
  computeNqCompressionCorridor,
} from '../../engine/nqOverlays';
import { evaluateFiveCombosSuite } from '../../combos/comboEngine';
import {
  computeNqFlowPulse,
  computeNqPressureRadar,
  computeNqImpulseCompression,
} from '../../engine/nqSubPanels';
import { IndicatorAuditRow, FeatureClass } from '../types';
import { computeTempoClock } from '../../engine/nqCore';
import { computeNqStructureAtlas } from '../../engine/nqOverlays';
import { calcATR } from '../../engine/indicators';

export interface IndicatorInventoryEntry {
  id: string;
  name: string;
  file: string;
  family: string;
  featureClass: FeatureClass;
  hasRepaintRisk: boolean;
  noteTr: string;
}

export const SYSTEM_INDICATOR_INVENTORY: IndicatorInventoryEntry[] = [
  { id: 'supertrend', name: 'Supertrend (10,3)', file: 'src/engine/indicators.ts', family: 'Trend', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Nedensel ATR bantları' },
  { id: 'ema', name: 'EMA 9/21/50/200', file: 'src/engine/indicators.ts', family: 'Trend', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Salt kapanış bazlı üssel ortalama' },
  { id: 'hull', name: 'Hull Suite (55)', file: 'src/engine/indicators.ts', family: 'Trend', featureClass: 'A', hasRepaintRisk: false, noteTr: 'HMA nedensel pencere' },
  { id: 'utBot', name: 'UT Bot (ATR İz Süren)', file: 'src/engine/indicators.ts', family: 'Trend', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Kapanış geçişli ATR takip' },
  { id: 'adx', name: 'ADX / DI+ / DI-', file: 'src/engine/indicators.ts', family: 'Trend Gücü', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Wilder düzleştirme' },
  { id: 'kaufmanER', name: 'Kaufman Efficiency Ratio', file: 'src/engine/indicators.ts', family: 'Rejim', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Gürültü/yön verimliliği' },
  { id: 'choppiness', name: 'Choppiness Index', file: 'src/engine/indicators.ts', family: 'Rejim', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Yatay vs trend ölçümü' },
  { id: 'nw', name: 'Non-Repainting Nadaraya-Watson', file: 'src/engine/indicators.ts', family: 'Trend/Bant', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Tek taraflı geriye bakan Gaussian çekirdek' },
  { id: 'ichimoku', name: 'Ichimoku Cloud', file: 'src/engine/indicators.ts', family: 'Trend', featureClass: 'A', hasRepaintRisk: false, noteTr: 'İleri kaydırma görsel; bar[t] değeri nedensel' },
  { id: 'bollinger', name: 'Bollinger Bantları', file: 'src/engine/indicators.ts', family: 'Volatilite', featureClass: 'A', hasRepaintRisk: false, noteTr: '20 bar SMA ± 2σ' },
  { id: 'keltner', name: 'Keltner Kanalı', file: 'src/engine/indicators.ts', family: 'Volatilite', featureClass: 'A', hasRepaintRisk: false, noteTr: 'EMA20 ± 1.5·ATR' },
  { id: 'squeeze', name: 'TTM Squeeze Momentum', file: 'src/engine/indicators.ts', family: 'Volatilite', featureClass: 'A', hasRepaintRisk: false, noteTr: 'BB/KC sıkışma + doğrusal regresyon momentum' },
  { id: 'vixFix', name: 'Williams VixFix', file: 'src/engine/indicators.ts', family: 'Volatilite', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Sentetik dip korku zirvesi' },
  { id: 'rsi', name: 'RSI (14)', file: 'src/engine/indicators.ts', family: 'Momentum', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Wilder RSI' },
  { id: 'stochRsi', name: 'Stochastic RSI', file: 'src/engine/indicators.ts', family: 'Momentum', featureClass: 'A', hasRepaintRisk: false, noteTr: 'RSI üzerinde K/D salınımı' },
  { id: 'macd', name: 'MACD (12,26,9)', file: 'src/engine/indicators.ts', family: 'Momentum', featureClass: 'A', hasRepaintRisk: false, noteTr: 'EMA farkı ve histogram' },
  { id: 'waveTrend', name: 'WaveTrend Oscillator', file: 'src/engine/indicators.ts', family: 'Momentum', featureClass: 'A', hasRepaintRisk: false, noteTr: 'HLC3 kanal momentum' },
  { id: 'tdiPro', name: 'TDI Pro (VB)', file: 'src/engine/tdiPro.ts', family: 'Momentum/Dönüş', featureClass: 'A', hasRepaintRisk: false, noteTr: 'RSI bantları + pivot uyumsuzluk teyidi' },
  { id: 'bub3', name: 'BUB3 Tepe/Dip Motoru', file: 'src/engine/bub3.ts', family: 'Dönüş', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Bileşik dip/tepe sinyali (teyid gecikmesi işaretli)' },
  { id: 'qqe', name: 'QQE Mod', file: 'src/engine/quantumOscillators.ts', family: 'Momentum', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Düzleştirilmiş RSI + ATR izi' },
  { id: 'stc', name: 'Schaff Trend Cycle', file: 'src/engine/quantumOscillators.ts', family: 'Momentum', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Çift stokastik MACD çevrimi' },
  { id: 'compRev', name: 'Bileşik Tepe/Dip', file: 'src/engine/quantumOscillators.ts', family: 'Dönüş', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Çoklu osilatör dönüş bileşiği' },
  { id: 'smartFlow', name: 'Smart Flow Osilatör', file: 'src/engine/quantumOscillators.ts', family: 'Akış', featureClass: 'A', hasRepaintRisk: false, noteTr: 'OHLCV + takerBuy akış skoru' },
  { id: 'obv', name: 'OBV', file: 'src/engine/indicators.ts', family: 'Hacim', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Kümülatif yönlü hacim' },
  { id: 'cvd', name: 'Taker-Buy CVD', file: 'src/engine/indicators.ts', family: 'Akış/CVD', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Gerçek takerBuyQuote delta (tahmin değil)' },
  { id: 'cmf', name: 'Chaikin Money Flow (20)', file: 'src/engine/indicators.ts', family: 'Hacim/Akış', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Kapanış konumu ağırlıklı hacim' },
  { id: 'mfi', name: 'Money Flow Index (14)', file: 'src/engine/indicators.ts', family: 'Hacim', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Hacim ağırlıklı RSI' },
  { id: 'rvol', name: 'Relative Volume (RVOL)', file: 'src/engine/indicators.ts', family: 'Hacim', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Son 20 bara göre hacim oranı' },
  { id: 'nqKernel', name: 'NQ Kernel Fusion Pro', file: 'src/engine/nqOverlays.ts', family: 'Trend/Bant', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Nedensel NW çekirdek rejimi' },
  { id: 'nqUtX', name: 'NQ UT Fusion X', file: 'src/engine/nqOverlays.ts', family: 'Trend', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Hızlı/yavaş çift UT çekirdeği' },
  { id: 'nqVec', name: 'NQ Vector Trend', file: 'src/engine/nqOverlays.ts', family: 'Trend', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Çoklu EMA eğim vektörü' },
  { id: 'nqCorridor', name: 'NQ Compression Corridor', file: 'src/engine/nqOverlays.ts', family: 'Volatilite', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Sıkışma koridoru genişliği' },
  { id: 'nqFlowPulse', name: 'NQ Flow Pulse', file: 'src/engine/nqSubPanels.ts', family: 'Akış', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Hacim & CVD nabız alt paneli' },
  { id: 'nqPressure', name: 'NQ Pressure Radar', file: 'src/engine/nqSubPanels.ts', family: 'Akış/Rejim', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Alıcı/satıcı basınç radarı' },
  { id: 'nqImpulse', name: 'NQ Impulse Compression', file: 'src/engine/nqSubPanels.ts', family: 'Volatilite', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Sıkışma + momentum patlama skoru' },
  { id: 'derivE', name: 'Türevler (Funding/OI/Basis)', file: 'src/services/marketData.ts', family: 'Türev', featureClass: 'B', hasRepaintRisk: false, noteTr: 'Kısmi tarihçe — yalnızca snapshot/tarihçeli pencerede test edilebilir' },
  { id: 'whaleG', name: 'Balina / Likidasyon (L2/OI/ForceOrder)', file: 'src/services/marketData.ts', family: 'Balina', featureClass: 'C', hasRepaintRisk: false, noteTr: 'Sınıf C (Canlı Anlık Görüntü) — tarihsel backtestte mutasyona uğratılmaz' },
  { id: 'orderFlowH', name: 'Emir Defteri / Order Flow L2', file: 'src/services/marketData.ts', family: 'OrderFlow', featureClass: 'C', hasRepaintRisk: false, noteTr: 'Sınıf C (Canlı DOM) — snapshot deposunda birikmeden optimize edilemez' },
  { id: 'onChainI', name: 'On-Chain Akış (MVRV/Netflow)', file: 'src/services/marketData.ts', family: 'On-Chain', featureClass: 'C', hasRepaintRisk: false, noteTr: 'Sınıf C — serbest veriyle tarihsel test dışı, gölge katman' },
  { id: 'comboK1', name: 'K1 Trend Omurgası (skor+durum)', file: 'src/combos/comboEngine.ts', family: 'Kombo', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Kombo çıktısı toplu vs bar-bar' },
  { id: 'comboK2', name: 'K2 Dönüş Konfluansı (skor+durum)', file: 'src/combos/comboEngine.ts', family: 'Kombo', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Kombo çıktısı toplu vs bar-bar' },
  { id: 'comboK3', name: 'K3 Sıkışma Patlaması (skor+durum)', file: 'src/combos/comboEngine.ts', family: 'Kombo', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Kombo çıktısı toplu vs bar-bar' },
  { id: 'comboK4', name: 'K4 Akış Doğrulayıcı (skor+durum)', file: 'src/combos/comboEngine.ts', family: 'Kombo', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Kombo çıktısı toplu vs bar-bar' },
  { id: 'comboK5', name: 'K5 Yapı & Seviye (skor+durum)', file: 'src/combos/comboEngine.ts', family: 'Kombo', featureClass: 'A', hasRepaintRisk: false, noteTr: 'Kombo çıktısı toplu vs bar-bar' },
];

/** One probe = one indicator turned into a per-bar numeric series (aligned with candles). */
type Probe = { id: string; compute: (candles: Candle[]) => ArrayLike<number> };

const STATE_CODE: Record<string, number> = { NOTR: 0, HAZIR: 1, TETIK: 2, AKTIF: 3, CIKIS: 4, GECERSIZ: 5 };

function seriesOf<T>(list: T[], pick: (p: T) => number): number[] {
  return list.map((p) => {
    const v = pick(p);
    return Number.isFinite(v) ? v : 0;
  });
}

function buildProbes(timeframe: Timeframe): Probe[] {
  const A = (c: Candle[]) => candlesToArrays(c);
  const comboProbe = (key: 'k1' | 'k2' | 'k3' | 'k4' | 'k5'): Probe => ({
    id: `combo${key.toUpperCase()}`,
    compute: (c) => {
      const suite = evaluateFiveCombosSuite({ token: 'AUDIT', tf: timeframe, candles: c });
      // Encode score + state so both a score drift and a state flip are detected
      return suite[key].map((o) => o.score * 10 + (STATE_CODE[o.state] ?? 0) * 100 + (o.side === 'AL' ? 1000 : o.side === 'SAT' ? 2000 : 0));
    },
  });
  return [
    { id: 'supertrend', compute: (c) => { const a = A(c); return calcSupertrend(a.high, a.low, a.close, 10, 3).direction; } },
    { id: 'ema', compute: (c) => calcEMA(A(c).close, 21) },
    { id: 'hull', compute: (c) => calcHullSuite(A(c).close, 55).mhull },
    { id: 'utBot', compute: (c) => { const a = A(c); return calcUTBot(a.high, a.low, a.close).stop; } },
    { id: 'adx', compute: (c) => { const a = A(c); return calcADX(a.high, a.low, a.close, 14).adx; } },
    { id: 'kaufmanER', compute: (c) => calcKaufmanER(A(c).close, 10) },
    { id: 'choppiness', compute: (c) => { const a = A(c); return calcChoppiness(a.high, a.low, a.close, 14); } },
    { id: 'nw', compute: (c) => { const a = A(c); return calcNonRepaintingNW(a.high, a.low, a.close, 8.0, 2.6, 120).mid; } },
    { id: 'ichimoku', compute: (c) => { const a = A(c); return calcIchimoku(a.high, a.low).tenkan; } },
    { id: 'bollinger', compute: (c) => calcBollinger(A(c).close, 20, 2.0).upper },
    { id: 'keltner', compute: (c) => { const a = A(c); return calcKeltner(a.high, a.low, a.close, 20, 1.5).upper; } },
    { id: 'squeeze', compute: (c) => { const a = A(c); return calcSqueezeMomentum(a.high, a.low, a.close, 20).momentum; } },
    { id: 'vixFix', compute: (c) => { const a = A(c); return calcVixFix(a.low, a.close, 22); } },
    { id: 'rsi', compute: (c) => calcRSI(A(c).close, 14) },
    { id: 'stochRsi', compute: (c) => calcStochRSI(A(c).close, 14, 14, 3, 3).k },
    { id: 'macd', compute: (c) => calcMACD(A(c).close, 12, 26, 9).hist },
    { id: 'waveTrend', compute: (c) => { const a = A(c); return calcWaveTrend(a.high, a.low, a.close, 10, 21).wt1; } },
    { id: 'obv', compute: (c) => { const a = A(c); return calcOBV(a.close, a.volume); } },
    { id: 'cvd', compute: (c) => { const a = A(c); return calcCVD(a.volume, a.takerBuy).cvd; } },
    { id: 'cmf', compute: (c) => { const a = A(c); return calcCMF(a.high, a.low, a.close, a.volume, 20); } },
    { id: 'mfi', compute: (c) => { const a = A(c); return calcMFI(a.high, a.low, a.close, a.volume, 14); } },
    { id: 'rvol', compute: (c) => calcRVOL(A(c).volume, 20) },
    { id: 'tdiPro', compute: (c) => seriesOf(computeTdiPro(c, A(c)).series, (p) => p.rsiPl) },
    { id: 'bub3', compute: (c) => seriesOf(computeBub3(c, A(c)).series, (p) => p.bub3) },
    { id: 'qqe', compute: (c) => seriesOf(computeQQEMod(c, A(c)).series, (p) => p.hist) },
    { id: 'stc', compute: (c) => seriesOf(computeSchaffTrendCycle(c, A(c)).series, (p) => p.stc) },
    { id: 'compRev', compute: (c) => seriesOf(computeCompositeReversalOscillator(c, A(c)).series, (p) => p.composite) },
    { id: 'smartFlow', compute: (c) => seriesOf(computeSmartFlowOscillator(c, A(c)).series, (p) => p.flowLine) },
    {
      id: 'nqKernel',
      compute: (c) => {
        const a = A(c);
        const atr = calcATR(a.high, a.low, a.close, 14);
        return seriesOf(computeNqKernelFusionPro(c, a, computeTempoClock(c, a, atr), atr).series, (p) => p.z);
      },
    },
    {
      id: 'nqUtX',
      compute: (c) => {
        const a = A(c);
        const atr = calcATR(a.high, a.low, a.close, 14);
        return seriesOf(
          computeNqUtFusionX(c, a, computeTempoClock(c, a, atr), calcATR(a.high, a.low, a.close, 7), calcATR(a.high, a.low, a.close, 21)).series,
          (p) => p.fastStop
        );
      },
    },
    {
      id: 'nqVec',
      compute: (c) => {
        const a = A(c);
        const atr = calcATR(a.high, a.low, a.close, 14);
        const st = calcSupertrend(a.high, a.low, a.close, 10, 3);
        const adx = calcADX(a.high, a.low, a.close, 14);
        const atlas = computeNqStructureAtlas(c, a, atr);
        return seriesOf(
          computeNqVectorTrend(c, a, atr, calcEMA(a.close, 9), calcEMA(a.close, 21), calcEMA(a.close, 50), calcEMA(a.close, 200), calcHullSuite(a.close, 55).mhull, st.direction, adx.diPlus, adx.diMinus, adx.adx, atlas).series,
          (p) => p.trendScore
        );
      },
    },
    {
      id: 'nqCorridor',
      compute: (c) => {
        const a = A(c);
        const atr = calcATR(a.high, a.low, a.close, 14);
        const bb = calcBollinger(a.close, 20, 2.0);
        const kc = calcKeltner(a.high, a.low, a.close, 20, 1.5);
        return seriesOf(
          computeNqCompressionCorridor(c, a, atr, bb.upper, bb.lower, bb.widthPct, kc.upper, kc.lower, calcRVOL(a.volume, 20)).series,
          (p) => p.squeezeBars
        );
      },
    },
    {
      id: 'nqFlowPulse',
      compute: (c) => {
        const a = A(c);
        return seriesOf(computeNqFlowPulse(c, a, calcATR(a.high, a.low, a.close, 14)).series, (p) => p.imbalance);
      },
    },
    { id: 'nqPressure', compute: (c) => seriesOf(computeNqPressureRadar(c, A(c), null).series, (p) => p.crowdingZ ?? 0) },
    {
      id: 'nqImpulse',
      compute: (c) => {
        const a = A(c);
        const atr = calcATR(a.high, a.low, a.close, 14);
        const atrFast = calcATR(a.high, a.low, a.close, 7);
        const atrSlow = calcATR(a.high, a.low, a.close, 21);
        const bb = calcBollinger(a.close, 20, 2.0);
        const kc = calcKeltner(a.high, a.low, a.close, 20, 1.5);
        const cc = computeNqCompressionCorridor(c, a, atr, bb.upper, bb.lower, bb.widthPct, kc.upper, kc.lower, calcRVOL(a.volume, 20));
        return seriesOf(
          computeNqImpulseCompression(c, a, atrFast, atrSlow, cc, calcADX(a.high, a.low, a.close, 14), calcEMA(a.close, 21)).series,
          (p) => p.composite
        );
      },
    },
    comboProbe('k1'),
    comboProbe('k2'),
    comboProbe('k3'),
    comboProbe('k4'),
    comboProbe('k5'),
  ];
}

/**
 * Automated Batch vs. Bar-by-Bar Repaint Audit (Test T4).
 * Compares the full-series output at bar t against the output computed on candles.slice(0, t + 1).
 * Any difference means the value at t used information from bars after t (repaint / look-ahead).
 */
export function runBatchVsIncrementalRepaintAudit(
  candles: Candle[],
  timeframe: Timeframe = '1h',
  sampleOffsets: number[] = [-15, -10, -5, -2],
  onlyIds?: string[]
): IndicatorAuditRow[] {
  const n = candles.length;
  if (n < 90) return [];

  const evalIndices = sampleOffsets
    .map((off) => (off < 0 ? n + off : off))
    .filter((idx) => idx >= 65 && idx < n - 1);
  if (evalIndices.length === 0) return [];

  const probes = buildProbes(timeframe).filter((p) => !onlyIds || onlyIds.includes(p.id));
  const maxDiffById = new Map<string, number>();
  const errorsById = new Map<string, string>();

  for (const probe of probes) {
    try {
      const full = probe.compute(candles);
      let maxDiff = 0;
      for (const idx of evalIndices) {
        const sub = probe.compute(candles.slice(0, idx + 1));
        const a = full[idx];
        const b = sub[idx];
        const diff = Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a - b) : Number.isFinite(a) === Number.isFinite(b) ? 0 : 1;
        if (diff > maxDiff) maxDiff = diff;
      }
      maxDiffById.set(probe.id, maxDiff);
    } catch (err) {
      errorsById.set(probe.id, err instanceof Error ? err.message : String(err));
    }
  }

  const probeIds = new Set(probes.map((p) => p.id));
  return SYSTEM_INDICATOR_INVENTORY.filter((item) => item.featureClass !== 'A' || probeIds.has(item.id)).map((item) => {
    const diff = maxDiffById.get(item.id) ?? 0;
    const err = errorsById.get(item.id);
    const isCausal = item.featureClass !== 'A' || (!err && diff <= 1e-6);
    return {
      id: item.id,
      name: item.name,
      file: item.file,
      family: item.family,
      featureClass: item.featureClass,
      repaintStatus: item.featureClass !== 'A' ? 'CANLI_SINIRLI' : isCausal ? 'TEMİZ' : 'REPAINT_TESPİT',
      maxBatchVsBarDiff: Number(diff.toFixed(8)),
      noteTr: err ? `Hesaplama hatası: ${err}` : item.noteTr,
    };
  });
}
