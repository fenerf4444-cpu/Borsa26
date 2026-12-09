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
import {
  computeNqFlowPulse,
  computeNqPressureRadar,
  computeNqImpulseCompression,
} from '../../engine/nqSubPanels';
import { IndicatorAuditRow, FeatureClass } from '../types';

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
];

/**
 * Automated Batch vs. Bar-by-Bar Repaint Audit (Test T4).
 * Compares full-series computed indicator output at indices t in [start..end]
 * against prefix slices candles.slice(0, t + 1).
 */
export function runBatchVsIncrementalRepaintAudit(
  candles: Candle[],
  timeframe: Timeframe = '1h',
  sampleOffsets: number[] = [-15, -10, -5, -2]
): IndicatorAuditRow[] {
  const n = candles.length;
  if (n < 90) return [];

  const evalIndices = sampleOffsets
    .map((off) => (off < 0 ? n + off : off))
    .filter((idx) => idx >= 65 && idx < n - 1);

  if (evalIndices.length === 0) return [];

  const fullArr = candlesToArrays(candles);
  const fullSupertrend = calcSupertrend(fullArr.high, fullArr.low, fullArr.close, 10, 3).direction;
  const fullEma21 = calcEMA(fullArr.close, 21);
  const fullHull = calcHullSuite(fullArr.close, 55).hma;
  const fullUt = calcUTBot(fullArr.high, fullArr.low, fullArr.close, 1.5, 10, 1).trail;
  const fullAdx = calcADX(fullArr.high, fullArr.low, fullArr.close, 14).adx;
  const fullEr = calcKaufmanER(fullArr.close, 10);
  const fullChop = calcChoppiness(fullArr.high, fullArr.low, fullArr.close, 14);
  const fullNw = calcNonRepaintingNW(fullArr.high, fullArr.low, fullArr.close, 8.0, 2.5, 120).mid;
  const fullBb = calcBollinger(fullArr.close, 20, 2.0).upper;
  const fullKc = calcKeltner(fullArr.high, fullArr.low, fullArr.close, 20, 1.5).upper;
  const fullSqz = calcSqueezeMomentum(fullArr.high, fullArr.low, fullArr.close, 20).momentum;
  const fullVix = calcVixFix(fullArr.close, fullArr.low);
  const fullRsi = calcRSI(fullArr.close, 14);
  const fullStoch = calcStochRSI(fullArr.close, 14, 14, 3, 3).k;
  const fullMacd = calcMACD(fullArr.close, 12, 26, 9).hist;
  const fullWt = calcWaveTrend(fullArr.high, fullArr.low, fullArr.close, 10, 21).wt1;
  const fullObv = calcOBV(fullArr.close, fullArr.volume);
  const fullCvd = calcCVD(fullArr.volume, fullArr.takerBuy).cvd;
  const fullCmf = calcCMF(fullArr.high, fullArr.low, fullArr.close, fullArr.volume, 20);
  const fullMfi = calcMFI(fullArr.high, fullArr.low, fullArr.close, fullArr.volume, 14);
  const fullRvol = calcRVOL(fullArr.volume, 20);
  const fullIchi = calcIchimoku(fullArr.high, fullArr.low).tenkan;
  const fullTdi = computeTdiPro(candles, 1.0, timeframe).points;
  const fullBub = computeBub3(candles, 3).series;
  const fullQqe = computeQQEMod(fullArr.close);
  const fullStc = computeSchaffTrendCycle(fullArr.close);
  const fullComp = computeCompositeReversalOscillator(fullArr.high, fullArr.low, fullArr.close, fullArr.volume);
  const fullSf = computeSmartFlowOscillator(fullArr.open, fullArr.high, fullArr.low, fullArr.close, fullArr.volume, fullArr.takerBuy);
  const fullKernel = computeNqKernelFusionPro(candles);
  const fullUtX = computeNqUtFusionX(candles);
  const fullVec = computeNqVectorTrend(candles);
  const fullCorr = computeNqCompressionCorridor(candles);
  const fullFlowP = computeNqFlowPulse(candles);
  const fullPress = computeNqPressureRadar(candles);
  const fullImp = computeNqImpulseCompression(candles);

  const maxDiffById = new Map<string, number>();
  const bump = (id: string, a: number, b: number) => {
    const diff = Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a - b) : 0;
    const prev = maxDiffById.get(id) ?? 0;
    if (diff > prev) maxDiffById.set(id, diff);
  };

  for (const idx of evalIndices) {
    const sub = candles.slice(0, idx + 1);
    const sArr = candlesToArrays(sub);
    const t = idx;

    bump('supertrend', fullSupertrend[t], calcSupertrend(sArr.high, sArr.low, sArr.close, 10, 3).direction[t]);
    bump('ema', fullEma21[t], calcEMA(sArr.close, 21)[t]);
    bump('hull', fullHull[t], calcHullSuite(sArr.close, 55).hma[t]);
    bump('utBot', fullUt[t], calcUTBot(sArr.high, sArr.low, sArr.close, 1.5, 10, 1).trail[t]);
    bump('adx', fullAdx[t], calcADX(sArr.high, sArr.low, sArr.close, 14).adx[t]);
    bump('kaufmanER', fullEr[t], calcKaufmanER(sArr.close, 10)[t]);
    bump('choppiness', fullChop[t], calcChoppiness(sArr.high, sArr.low, sArr.close, 14)[t]);
    bump('nw', fullNw[t], calcNonRepaintingNW(sArr.high, sArr.low, sArr.close, 8.0, 2.5, 120).mid[t]);
    bump('bollinger', fullBb[t], calcBollinger(sArr.close, 20, 2.0).upper[t]);
    bump('keltner', fullKc[t], calcKeltner(sArr.high, sArr.low, sArr.close, 20, 1.5).upper[t]);
    bump('squeeze', fullSqz[t], calcSqueezeMomentum(sArr.high, sArr.low, sArr.close, 20).momentum[t]);
    bump('vixFix', fullVix[t], calcVixFix(sArr.close, sArr.low)[t]);
    bump('rsi', fullRsi[t], calcRSI(sArr.close, 14)[t]);
    bump('stochRsi', fullStoch[t], calcStochRSI(sArr.close, 14, 14, 3, 3).k[t]);
    bump('macd', fullMacd[t], calcMACD(sArr.close, 12, 26, 9).hist[t]);
    bump('waveTrend', fullWt[t], calcWaveTrend(sArr.high, sArr.low, sArr.close, 10, 21).wt1[t]);
    bump('obv', fullObv[t], calcOBV(sArr.close, sArr.volume)[t]);
    bump('cvd', fullCvd[t], calcCVD(sArr.volume, sArr.takerBuy).cvd[t]);
    bump('cmf', fullCmf[t], calcCMF(sArr.high, sArr.low, sArr.close, sArr.volume, 20)[t]);
    bump('mfi', fullMfi[t], calcMFI(sArr.high, sArr.low, sArr.close, sArr.volume, 14)[t]);
    bump('rvol', fullRvol[t], calcRVOL(sArr.volume, 20)[t]);
    bump('ichimoku', fullIchi[t], calcIchimoku(sArr.high, sArr.low).tenkan[t]);

    const subTdi = computeTdiPro(sub, 1.0, timeframe).points;
    bump('tdiPro', fullTdi[t]?.rsi ?? 0, subTdi[t]?.rsi ?? 0);

    const subBub = computeBub3(sub, 3).series;
    bump('bub3', fullBub[t]?.bub3 ?? 0, subBub[t]?.bub3 ?? 0);

    const subQqe = computeQQEMod(sArr.close);
    bump('qqe', fullQqe.primary[t], subQqe.primary[t]);

    const subStc = computeSchaffTrendCycle(sArr.close);
    bump('stc', fullStc.stc[t], subStc.stc[t]);

    const subComp = computeCompositeReversalOscillator(sArr.high, sArr.low, sArr.close, sArr.volume);
    bump('compRev', fullComp.value[t], subComp.value[t]);

    const subSf = computeSmartFlowOscillator(sArr.open, sArr.high, sArr.low, sArr.close, sArr.volume, sArr.takerBuy);
    bump('smartFlow', fullSf.score[t], subSf.score[t]);

    const subKernel = computeNqKernelFusionPro(sub);
    bump('nqKernel', fullKernel.points[t]?.fastMid ?? 0, subKernel.points[t]?.fastMid ?? 0);

    const subUtX = computeNqUtFusionX(sub);
    bump('nqUtX', fullUtX.points[t]?.fastStop ?? 0, subUtX.points[t]?.fastStop ?? 0);

    const subVec = computeNqVectorTrend(sub);
    bump('nqVec', fullVec.points[t]?.score ?? 0, subVec.points[t]?.score ?? 0);

    const subCorr = computeNqCompressionCorridor(sub);
    bump('nqCorridor', fullCorr.points[t]?.widthPct ?? 0, subCorr.points[t]?.widthPct ?? 0);

    const subFp = computeNqFlowPulse(sub);
    bump('nqFlowPulse', fullFlowP.points[t]?.flowScore ?? 0, subFp.points[t]?.flowScore ?? 0);

    const subPr = computeNqPressureRadar(sub);
    bump('nqPressure', fullPress.points[t]?.netPressure ?? 0, subPr.points[t]?.netPressure ?? 0);

    const subImp = computeNqImpulseCompression(sub);
    bump('nqImpulse', fullImp.points[t]?.composite ?? 0, subImp.points[t]?.composite ?? 0);
  }

  return SYSTEM_INDICATOR_INVENTORY.map((item) => {
    const diff = maxDiffById.get(item.id) ?? 0;
    const isCausal = item.featureClass !== 'A' || diff <= 1e-6;
    return {
      name: item.name,
      file: item.file,
      family: item.family,
      featureClass: item.featureClass,
      repaintStatus: item.featureClass !== 'A' ? 'CANLI_SINIRLI' : isCausal ? 'TEMİZ' : 'REPAINT_TESPİT',
      maxBatchVsBarDiff: Number(diff.toFixed(8)),
      noteTr: item.noteTr,
    };
  });
}
