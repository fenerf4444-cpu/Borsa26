import {
  AutoChartGeometry,
  Candle,
  SignalAssessment,
  SignalNotificationDirection,
  SignalNotificationRuleConfig,
  Timeframe,
} from '../types/nexus';
import {
  calcIchimoku,
  calcMACD,
  calcRSI,
  calcSqueezeMomentum,
  calcStochRSI,
  calcSupertrend,
  calcUTBot,
  calcWaveTrend,
  candlesToArrays,
} from './indicators';
import {
  computeAutoChartGeometry,
  evaluateClosedBarFormationsSnapshot,
} from './chartGeometry';
import { computeUtNadarayaCombo } from './utNadarayaCombo';
import { computeNqSuite } from './nqSubPanels';
import {
  computeCompositeReversalOscillator,
  computeQQEMod,
  computeSchaffTrendCycle,
  computeSmartFlowOscillator,
} from './quantumOscillators';
import { computeTdiPro } from './tdiPro';
import { formatPrice } from '../utils/format';

export const ALERT_TIMEFRAME_OPTIONS: Timeframe[] = [
  '1m',
  '5m',
  '15m',
  '30m',
  '1h',
  '4h',
  '1d',
  '1w',
];

export const ALERT_DIRECTION_OPTIONS: {
  key: SignalNotificationDirection;
  label: string;
  tone: 'bull' | 'bear';
}[] = [
  { key: 'AL', label: 'AL Sinyali', tone: 'bull' },
  { key: 'DİP', label: 'DİP Dönüşü', tone: 'bull' },
  { key: 'SAT', label: 'SAT Sinyali', tone: 'bear' },
  { key: 'TEPE', label: 'TEPE Dönüşü', tone: 'bear' },
];

export const ALERT_FORMATION_OPTIONS: { key: string; label: string }[] = [
  { key: 'ALL', label: 'Tümü' },
  { key: 'YUTAN', label: 'Yutan Boğa / Ayı' },
  { key: 'YILDIZ', label: 'Sabah / Akşam Yıldızı' },
  { key: 'PINBAR', label: 'Çekiç / Kayan Yıldız (Pin Bar)' },
  { key: 'CIFT_DIP_TEPE', label: 'Çift / Üçlü Dip & Tepe' },
  { key: 'OBO_TOBO', label: 'OBO / TOBO' },
  { key: 'CANAK_KULP', label: 'Fincan Kulp / Çanak' },
  { key: 'BAYRAK_UCGEN', label: 'Bayrak / Yatay Kırılım' },
  { key: 'SPRING_UPTHRUST', label: 'Spring / Upthrust (Likidite)' },
  { key: 'HARAMI_IC_BAR', label: 'İç Bar / Harami / 3 Asker' },
];

export const ALERT_LAYER_OPTIONS: { key: string; label: string }[] = [
  { key: 'ALL', label: 'Tümü' },
  { key: 'UT_NADARAYA', label: 'UT + Nadaraya' },
  { key: 'UT_BOT', label: 'UT Bot Alerts' },
  { key: 'SUPERTREND', label: 'Supertrend' },
  { key: 'ICHIMOKU', label: 'Ichimoku Kumo' },
  { key: 'NQ_KERNEL', label: 'NQ Kernel Fusion' },
  { key: 'NQ_UT_X', label: 'NQ UT Fusion X' },
  { key: 'BOS_CHOCH', label: 'Yapı Kırılımı (BOS/CHoCH)' },
  { key: 'AUTOFIB', label: 'AutoFib Altın Cep' },
  { key: 'MTF_SR', label: 'Ortak Zaman S/R' },
];

export const ALERT_PANEL_OPTIONS: { key: string; label: string }[] = [
  { key: 'ALL', label: 'Tümü' },
  { key: 'COMPOSITE_REVERSAL', label: 'Bileşik Tepe/Dip' },
  { key: 'NQ_REVERSAL_MATRIX', label: 'Reversal Matrix' },
  { key: 'TDI_PRO', label: 'TDI Pro (Tepe/Dip)' },
  { key: 'BUB3', label: 'BUB3 Tepe/Dip' },
  { key: 'QQE_MOD', label: 'QQE Mod' },
  { key: 'STC', label: 'Schaff Trend Cycle' },
  { key: 'RSI', label: 'RSI Pro' },
  { key: 'STOCHRSI', label: 'Stoch RSI' },
  { key: 'MACD', label: 'MACD' },
  { key: 'WAVETREND', label: 'WaveTrend' },
  { key: 'SQUEEZE', label: 'Squeeze' },
  { key: 'SMART_FLOW', label: 'SmartFlow / CVD' },
  { key: 'EARLY_PULSE', label: 'Öncü / Smart-Entry' },
];

export interface TriggeredRuleNotification {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  barTime: number;
  direction: SignalNotificationDirection;
  confidence: number;
  title: string;
  body: string;
  sources: string[];
}

function matchFormationKey(formationName: string, key: string): boolean {
  if (key === 'ALL') return true;
  const up = formationName.toLocaleUpperCase('tr-TR');
  switch (key) {
    case 'YUTAN':
      return up.includes('YUTAN');
    case 'YILDIZ':
      return up.includes('YILDIZ');
    case 'PINBAR':
      return up.includes('PİN BAR') || up.includes('PIN BAR') || up.includes('ÇEKİÇ') || up.includes('KAYAN');
    case 'CIFT_DIP_TEPE':
      return up.includes('ÇİFT DİP') || up.includes('ÇİFT TEPE') || up.includes('ÜÇLÜ DİP') || up.includes('ÜÇLÜ TEPE');
    case 'OBO_TOBO':
      return up.includes('OBO') || up.includes('TOBO');
    case 'CANAK_KULP':
      return up.includes('FİNCAN') || up.includes('ÇANAK') || up.includes('KUBBE');
    case 'BAYRAK_UCGEN':
      return up.includes('BAYRAK') || up.includes('YATAY') || up.includes('PARABOLİK') || up.includes('BİRİKİM');
    case 'SPRING_UPTHRUST':
      return up.includes('SPRİNG') || up.includes('SPRING') || up.includes('UPTHRUST') || up.includes('LİKİDİTE');
    case 'HARAMI_IC_BAR':
      return up.includes('HARAMİ') || up.includes('İÇ BAR') || up.includes('ASKER') || up.includes('KARGA') || up.includes('CIMBIZ') || up.includes('DELEN') || up.includes('BULUT');
    default:
      return false;
  }
}

interface CandidateHit {
  category: 'CORE' | 'FORMATION' | 'LAYER' | 'PANEL';
  key: string;
  direction: SignalNotificationDirection;
  confidence: number;
  label: string;
}

export function evaluateNotificationRulesForSnapshot(params: {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  assessment?: SignalAssessment | null;
  rules: SignalNotificationRuleConfig;
  mtfCandles?: Partial<Record<Timeframe, Candle[]>>;
}): TriggeredRuleNotification | null {
  const { symbol, timeframe, candles, assessment, rules, mtfCandles } = params;
  if (!rules.enabled || candles.length < 40) return null;
  if (rules.timeframes.length > 0 && !rules.timeframes.includes(timeframe)) return null;

  // Strictly evaluate on closed candles only
  let lastClosedIdx = candles.length - 1;
  while (lastClosedIdx > 0 && candles[lastClosedIdx].isClosed === false) {
    lastClosedIdx--;
  }
  if (lastClosedIdx < 35) return null;

  const closedCandles =
    lastClosedIdx === candles.length - 1 ? candles : candles.slice(0, lastClosedIdx + 1);
  const barTime = closedCandles[lastClosedIdx].time;
  const closePrice = closedCandles[lastClosedIdx].close;
  const arr = candlesToArrays(closedCandles);

  const allowAllFormations = rules.formations.length === 0 || rules.formations.includes('ALL');
  const allowAllLayers = rules.layers.length === 0 || rules.layers.includes('ALL');
  const allowAllPanels = rules.panels.length === 0 || rules.panels.includes('ALL');
  const allWildcards = allowAllFormations && allowAllLayers && allowAllPanels;

  const dirSet = new Set<SignalNotificationDirection>(rules.directions);
  if (dirSet.size === 0) return null;

  const hits: CandidateHit[] = [];

  // 1. Core Assessment & Smart-Entry (when ALL is active or EARLY_PULSE/BUB3 selected)
  if (assessment) {
    const act = assessment.simpleVerdict.action;
    if (allWildcards && (act === 'AL' || act === 'SAT') && assessment.confidence >= rules.minConfidence) {
      hits.push({
        category: 'CORE',
        key: 'CORE_SIGNAL',
        direction: act,
        confidence: assessment.confidence,
        label: `${assessment.finalClass} (%${assessment.confidence})`,
      });
    }
    if (
      (allowAllPanels || rules.panels.includes('BUB3')) &&
      (assessment.bub3.stateLabel === 'AŞIRI SATIM' || assessment.bub3.stateLabel === 'AŞIRI ALIM')
    ) {
      const bubDir: SignalNotificationDirection =
        assessment.bub3.stateLabel === 'AŞIRI SATIM' ? 'DİP' : 'TEPE';
      hits.push({
        category: 'PANEL',
        key: 'BUB3',
        direction: bubDir,
        confidence: Math.max(72, Math.min(92, Math.round(62 + Math.abs(assessment.bub3.currentValue)))),
        label: `BUB3 ${bubDir} (${assessment.bub3.currentValue})`,
      });
    }
    if (
      (allowAllPanels || rules.panels.includes('EARLY_PULSE')) &&
      assessment.earlyPulse?.lastSignal &&
      assessment.earlyPulse.lastSignal.barsAgo <= 1
    ) {
      const epType = assessment.earlyPulse.lastSignal.type;
      const epDir: SignalNotificationDirection =
        epType === 'DİP'
          ? 'DİP'
          : epType === 'TEPE'
          ? 'TEPE'
          : epType === 'ÖN AL'
          ? 'AL'
          : 'SAT';
      hits.push({
        category: 'PANEL',
        key: 'EARLY_PULSE',
        direction: epDir,
        confidence: Math.round(assessment.earlyPulse.lastSignal.strength || 75),
        label: `Öncü Motor ${epType}`,
      });
    }
  }

  // 2. Closed-Bar Chart Formations
  const needFormations = allowAllFormations || rules.formations.length > 0;
  let cachedGeo: AutoChartGeometry | null = null;
  if (needFormations) {
    const formations = evaluateClosedBarFormationsSnapshot(closedCandles, timeframe);
    for (const fm of formations) {
      if (fm.predictedDirection === 'NÖTR') continue;
      const isRecent = lastClosedIdx - fm.endIdx <= 2;
      if (!isRecent || fm.confidence < rules.minConfidence) continue;
      const fmDir: SignalNotificationDirection =
        fm.predictedDirection === 'YUKARI'
          ? fm.name.toLocaleUpperCase('tr-TR').includes('DİP')
            ? 'DİP'
            : 'AL'
          : fm.name.toLocaleUpperCase('tr-TR').includes('TEPE')
          ? 'TEPE'
          : 'SAT';

      const matched = rules.formations.some((fk) => matchFormationKey(fm.name, fk));
      if (matched) {
        hits.push({
          category: 'FORMATION',
          key: fm.id,
          direction: fmDir,
          confidence: Math.round(fm.confidence),
          label: `Formasyon: ${fm.name}`,
        });
      }
    }
  }

  // 3. Chart Layers
  const wantsLayer = (k: string) => allowAllLayers || rules.layers.includes(k);

  if (wantsLayer('UT_NADARAYA')) {
    const utNw = computeUtNadarayaCombo({ candles: closedCandles, arr });
    const latestSig = utNw.signals[utNw.signals.length - 1];
    if (latestSig && latestSig.barIndex >= lastClosedIdx - 1) {
      const dir: SignalNotificationDirection =
        latestSig.kind === 'DIP_BUY' || latestSig.kind === 'NW_TOUCH_LOW'
          ? 'DİP'
          : latestSig.kind === 'TOP_SELL' || latestSig.kind === 'NW_TOUCH_HIGH'
          ? 'TEPE'
          : latestSig.direction;
      hits.push({
        category: 'LAYER',
        key: 'UT_NADARAYA',
        direction: dir,
        confidence: Math.round(latestSig.confidence || 78),
        label: `UT+Nadaraya ${latestSig.label}`,
      });
    }
  }

  if (wantsLayer('UT_BOT')) {
    const ut = calcUTBot(arr.high, arr.low, arr.close, 1.45, 10, 2);
    const sig = ut.signal[lastClosedIdx];
    if (sig === 1 || sig === -1) {
      hits.push({
        category: 'LAYER',
        key: 'UT_BOT',
        direction: sig === 1 ? 'AL' : 'SAT',
        confidence: 76,
        label: `UT Bot ${sig === 1 ? 'AL' : 'SAT'}`,
      });
    }
  }

  if (wantsLayer('SUPERTREND')) {
    const st = calcSupertrend(arr.high, arr.low, arr.close, 10, 3);
    const curD = st.direction[lastClosedIdx];
    const prevD = st.direction[lastClosedIdx - 1];
    if (curD !== prevD && (curD === 1 || curD === -1)) {
      hits.push({
        category: 'LAYER',
        key: 'SUPERTREND',
        direction: curD === 1 ? 'AL' : 'SAT',
        confidence: 77,
        label: `Supertrend ${curD === 1 ? 'AL Dönüşü' : 'SAT Dönüşü'}`,
      });
    }
  }

  if (wantsLayer('ICHIMOKU')) {
    const ichi = calcIchimoku(arr.high, arr.low);
    const t0 = ichi.tenkan[lastClosedIdx - 1];
    const k0 = ichi.kijun[lastClosedIdx - 1];
    const t1 = ichi.tenkan[lastClosedIdx];
    const k1 = ichi.kijun[lastClosedIdx];
    if (Number.isFinite(t0) && Number.isFinite(k0) && Number.isFinite(t1) && Number.isFinite(k1)) {
      if (t0 <= k0 && t1 > k1) {
        hits.push({
          category: 'LAYER',
          key: 'ICHIMOKU',
          direction: 'AL',
          confidence: 74,
          label: 'Ichimoku Tenkan/Kijun AL Kesişimi',
        });
      } else if (t0 >= k0 && t1 < k1) {
        hits.push({
          category: 'LAYER',
          key: 'ICHIMOKU',
          direction: 'SAT',
          confidence: 74,
          label: 'Ichimoku Tenkan/Kijun SAT Kesişimi',
        });
      }
    }
  }

  if (wantsLayer('NQ_KERNEL') || wantsLayer('NQ_UT_X') || (!allowAllPanels && rules.panels.includes('NQ_REVERSAL_MATRIX'))) {
    const nq = computeNqSuite(closedCandles, null, assessment?.regime ?? 'RANGE');
    const prevClosedTime = closedCandles[Math.max(0, lastClosedIdx - 1)].time;
    if (wantsLayer('NQ_KERNEL')) {
      const re = nq.kernelFusion.lastReentry;
      if (re && re.time >= prevClosedTime) {
        hits.push({
          category: 'LAYER',
          key: 'NQ_KERNEL',
          direction: re.type === 'BULL' ? 'AL' : 'SAT',
          confidence: 78,
          label: `NQ Kernel ${re.type === 'BULL' ? 'AL Dönüşü' : 'SAT Dönüşü'}`,
        });
      }
    }
    if (wantsLayer('NQ_UT_X')) {
      const uc = nq.utFusionX.lastConfirmed;
      if (uc && uc.time >= prevClosedTime) {
        hits.push({
          category: 'LAYER',
          key: 'NQ_UT_X',
          direction: uc.type === 'AL' ? 'AL' : 'SAT',
          confidence: 79,
          label: `NQ UT Fusion X ${uc.type}`,
        });
      }
    }
    if (allowAllPanels || rules.panels.includes('NQ_REVERSAL_MATRIX')) {
      const lastRev = nq.reversalMatrix.series[nq.reversalMatrix.series.length - 1];
      if (lastRev?.signal) {
        const isBot = lastRev.signal.includes('DİP');
        const score = isBot ? lastRev.bottomScore : lastRev.topScore;
        hits.push({
          category: 'PANEL',
          key: 'NQ_REVERSAL_MATRIX',
          direction: isBot ? 'DİP' : 'TEPE',
          confidence: Math.round(Math.max(70, Math.min(95, score))),
          label: `Reversal Matrix ${lastRev.signal}`,
        });
      }
    }
  }

  if (wantsLayer('BOS_CHOCH') || wantsLayer('AUTOFIB') || wantsLayer('MTF_SR')) {
    cachedGeo = computeAutoChartGeometry(
      closedCandles,
      timeframe,
      assessment ?? null,
      null,
      mtfCandles
    );
    if (cachedGeo) {
      if (wantsLayer('BOS_CHOCH') && cachedGeo.structureForecast) {
        const sf = cachedGeo.structureForecast;
        if (sf.currentEvent !== 'BEKLEMEDE' && sf.strengthPct >= rules.minConfidence) {
          const dir: SignalNotificationDirection = sf.predictedDirection === 'YUKARI' ? 'AL' : 'SAT';
          hits.push({
            category: 'LAYER',
            key: 'BOS_CHOCH',
            direction: dir,
            confidence: Math.round(sf.strengthPct),
            label: `Yapı Kırılımı: ${sf.headline}`,
          });
        }
      }
      if (wantsLayer('AUTOFIB') && cachedGeo.fib && cachedGeo.fib.status === 'TEYİT' && cachedGeo.fib.distanceAtr <= 0.48) {
        const fibDir: SignalNotificationDirection =
          cachedGeo.fib.direction === 'RETRACE_DOWN' ? 'DİP' : 'TEPE';
        hits.push({
          category: 'LAYER',
          key: 'AUTOFIB',
          direction: fibDir,
          confidence: 76,
          label: `AutoFib ${cachedGeo.fib.nearestLevel?.label || 'Altın Cep'} Tepkisi`,
        });
      }
      if (wantsLayer('MTF_SR') && cachedGeo.mtfSharedSrAlerts) {
        const nearShared = cachedGeo.mtfSharedSrAlerts.find((a) => a.nearPrice);
        if (nearShared) {
          hits.push({
            category: 'LAYER',
            key: 'MTF_SR',
            direction: nearShared.kind === 'SUPPORT' ? 'DİP' : 'TEPE',
            confidence: 82,
            label: `${nearShared.timeframes.join('·')} Ortak ${nearShared.kind === 'SUPPORT' ? 'Destek' : 'Direnç'} ($${formatPrice(nearShared.price)})`,
          });
        }
      }
    }
  }

  // 4. Sub-Panels
  const wantsPanel = (k: string) => allowAllPanels || rules.panels.includes(k);

  if (wantsPanel('COMPOSITE_REVERSAL')) {
    const comp = computeCompositeReversalOscillator(closedCandles, arr);
    if (comp.lastSignal && comp.lastSignal.barsAgo <= 1) {
      const dir: SignalNotificationDirection = comp.lastSignal.type === 'DİP AL' ? 'DİP' : 'TEPE';
      hits.push({
        category: 'PANEL',
        key: 'COMPOSITE_REVERSAL',
        direction: dir,
        confidence: Math.round(Math.max(72, comp.lastSignal.strength)),
        label: `Bileşik ${comp.lastSignal.type}`,
      });
    }
  }

  if (wantsPanel('TDI_PRO')) {
    const tdi = computeTdiPro(closedCandles, arr);
    if (tdi.lastSignal && tdi.lastSignal.barsAgo <= 1) {
      hits.push({
        category: 'PANEL',
        key: 'TDI_PRO',
        direction: tdi.lastSignal.type,
        confidence: Math.round(Math.max(72, tdi.lastSignal.strength)),
        label: `TDI Pro ${tdi.lastSignal.type}`,
      });
    }
  }

  if (wantsPanel('QQE_MOD')) {
    const qqe = computeQQEMod(closedCandles, arr);
    if (qqe.lastSignal && qqe.lastSignal.barsAgo <= 1) {
      hits.push({
        category: 'PANEL',
        key: 'QQE_MOD',
        direction: qqe.lastSignal.type === 'QQE AL' ? 'AL' : 'SAT',
        confidence: 76,
        label: qqe.lastSignal.type,
      });
    }
  }

  if (wantsPanel('STC')) {
    const stc = computeSchaffTrendCycle(closedCandles, arr);
    if (stc.lastSignal && stc.lastSignal.barsAgo <= 1) {
      hits.push({
        category: 'PANEL',
        key: 'STC',
        direction: stc.lastSignal.type === 'STC AL' ? 'AL' : 'SAT',
        confidence: 74,
        label: stc.lastSignal.type,
      });
    }
  }

  if (wantsPanel('SMART_FLOW')) {
    const sf = computeSmartFlowOscillator(closedCandles, arr);
    if (sf.lastSignal && sf.lastSignal.barsAgo <= 1) {
      hits.push({
        category: 'PANEL',
        key: 'SMART_FLOW',
        direction: sf.lastSignal.type === 'BİRİKİM' ? 'DİP' : 'TEPE',
        confidence: Math.round(Math.max(72, sf.lastSignal.strength)),
        label: `SmartFlow ${sf.lastSignal.type}`,
      });
    }
  }

  if (wantsPanel('RSI')) {
    const rsi = calcRSI(arr.close, 14);
    const rPrev = rsi[lastClosedIdx - 1];
    const rCur = rsi[lastClosedIdx];
    if (rPrev <= 32 && rCur > 32) {
      hits.push({ category: 'PANEL', key: 'RSI', direction: 'DİP', confidence: 73, label: 'RSI Aşırı Satım Dönüşü' });
    } else if (rPrev >= 68 && rCur < 68) {
      hits.push({ category: 'PANEL', key: 'RSI', direction: 'TEPE', confidence: 73, label: 'RSI Aşırı Alım Dönüşü' });
    }
  }

  if (wantsPanel('STOCHRSI')) {
    const st = calcStochRSI(arr.close, 14, 14, 3, 3);
    const k0 = st.k[lastClosedIdx - 1];
    const d0 = st.d[lastClosedIdx - 1];
    const k1 = st.k[lastClosedIdx];
    const d1 = st.d[lastClosedIdx];
    if (k0 <= d0 && k1 > d1 && k1 <= 28) {
      hits.push({ category: 'PANEL', key: 'STOCHRSI', direction: 'DİP', confidence: 74, label: 'StochRSI Dip AL Kesişimi' });
    } else if (k0 >= d0 && k1 < d1 && k1 >= 72) {
      hits.push({ category: 'PANEL', key: 'STOCHRSI', direction: 'TEPE', confidence: 74, label: 'StochRSI Tepe SAT Kesişimi' });
    }
  }

  if (wantsPanel('MACD')) {
    const macd = calcMACD(arr.close, 12, 26, 9);
    const h0 = macd.hist[lastClosedIdx - 1];
    const h1 = macd.hist[lastClosedIdx];
    if (h0 <= 0 && h1 > 0) {
      hits.push({ category: 'PANEL', key: 'MACD', direction: 'AL', confidence: 72, label: 'MACD Pozitif Kesişim' });
    } else if (h0 >= 0 && h1 < 0) {
      hits.push({ category: 'PANEL', key: 'MACD', direction: 'SAT', confidence: 72, label: 'MACD Negatif Kesişim' });
    }
  }

  if (wantsPanel('WAVETREND')) {
    const wt = calcWaveTrend(arr.high, arr.low, arr.close, 10, 21);
    const w10 = wt.wt1[lastClosedIdx - 1];
    const w20 = wt.wt2[lastClosedIdx - 1];
    const w11 = wt.wt1[lastClosedIdx];
    const w21 = wt.wt2[lastClosedIdx];
    if (w10 <= w20 && w11 > w21 && w11 <= -45) {
      hits.push({ category: 'PANEL', key: 'WAVETREND', direction: 'DİP', confidence: 78, label: 'WaveTrend Yeşil Dip' });
    } else if (w10 >= w20 && w11 < w21 && w11 >= 45) {
      hits.push({ category: 'PANEL', key: 'WAVETREND', direction: 'TEPE', confidence: 78, label: 'WaveTrend Kırmızı Tepe' });
    }
  }

  if (wantsPanel('SQUEEZE')) {
    const sqz = calcSqueezeMomentum(arr.high, arr.low, arr.close, 20);
    const s0 = sqz.squeezeOn[lastClosedIdx - 1] === 1;
    const s1 = sqz.squeezeOn[lastClosedIdx] === 1;
    const v1 = sqz.momentum[lastClosedIdx];
    if (s0 && !s1 && Math.abs(v1) > 0) {
      hits.push({
        category: 'PANEL',
        key: 'SQUEEZE',
        direction: v1 > 0 ? 'AL' : 'SAT',
        confidence: 76,
        label: `Squeeze ${v1 > 0 ? 'Yukarı Patlama' : 'Aşağı Patlama'}`,
      });
    }
  }

  // Filter hits by selected directions, minConfidence, and non-ALL category specificity
  const eligibleHits = hits.filter((h) => {
    if (!dirSet.has(h.direction)) return false;
    if (h.confidence < rules.minConfidence) return false;
    if (!allWildcards) {
      if (h.category === 'CORE') return false;
      if (h.category === 'FORMATION' && allowAllFormations) return false;
      if (h.category === 'LAYER' && allowAllLayers) return false;
      if (h.category === 'PANEL' && allowAllPanels) return false;
    }
    return true;
  });

  if (eligibleHits.length === 0) return null;

  // Group by highest-scoring direction
  const bestHit = [...eligibleHits].sort((a, b) => b.confidence - a.confidence)[0];
  const dirHits = eligibleHits.filter((h) => h.direction === bestHit.direction);
  const sources = Array.from(new Set(dirHits.map((h) => h.label))).slice(0, 4);
  const maxConf = Math.max(...dirHits.map((h) => h.confidence));

  const dirHeadline =
    bestHit.direction === 'DİP'
      ? 'DİP / AL Sinyali'
      : bestHit.direction === 'TEPE'
      ? 'TEPE / SAT Sinyali'
      : `${bestHit.direction} Sinyali`;

  return {
    id: `${symbol}|${timeframe}|${barTime}|${bestHit.direction}|${dirHits.map((h) => h.key).sort().join('+')}`,
    symbol,
    timeframe,
    barTime,
    direction: bestHit.direction,
    confidence: maxConf,
    title: `NEXUS ${dirHeadline} · ${symbol} (${timeframe})`,
    body: `${sources.join(' · ')} · Fiyat $${formatPrice(closePrice)} · Güven %${maxConf}`,
    sources,
  };
}
