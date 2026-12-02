import {
  AiQuantDeskSummary,
  AutoChartGeometry,
  Candle,
  DerivativesData,
  MacroData,
  OnChainWhaleData,
  SignalAssessment,
  Timeframe,
  TrendDirection,
} from '../types/nexus';

export interface EvaluateAiQuantDeskInput {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  mainAssess: SignalAssessment;
  geometry: AutoChartGeometry | null;
  mtfSummary: {
    tf: Timeframe;
    direction: TrendDirection;
    score: number;
    confidence: number;
    regime: string;
  }[];
  stcValue: number;
  stcZone: string;
  qqeHist: number;
  qqeZone: string;
  derivatives: DerivativesData | null;
  onChain: OnChainWhaleData | null;
  macro: MacroData | null;
  accountBalanceUsdt?: number;
  riskPerTradePct?: number;
}

/**
 * Deterministic NEXUS AI Quant Desk Evaluator:
 * - Chief (Macro Regime Controller): YEŞİL / SESSİZ / KIRMIZI / PANİK
 * - Analyst (0-100 Net Score): Synthesizes ALL Chart Indicators, Formations, MTF & Macro
 * - Skeptic (Adversarial Trap & Divergence Auditor): Hard counter-evidence check
 * - Executor & Guard (Clean Entry / SL / TP1 / TP2 + Size Multiplier)
 */
export function evaluateAiQuantDesk(input: EvaluateAiQuantDeskInput): AiQuantDeskSummary {
  const {
    candles,
    mainAssess,
    geometry,
    mtfSummary,
    stcValue,
    stcZone,
    qqeHist,
    qqeZone,
    derivatives,
    macro,
    accountBalanceUsdt = 1000,
    riskPerTradePct = 1.5,
  } = input;

  const price = mainAssess.price || (candles.length > 0 ? candles[candles.length - 1].close : 0);
  const km = mainAssess.keyMetrics;
  const sub = mainAssess.subPanelConfluence;
  const icf = mainAssess.nqSuite?.ichimokuFusion;
  const formations = geometry?.formations ?? [];
  const intel = macro?.intelligence;

  // 1. CHIEF — Macro Regime Mode
  const macroScore = intel?.macroScore ?? 50;
  const fg = macro?.fearGreedValue ?? 50;
  const btcChg = intel?.assets?.BTC?.changePct24h ?? 0;
  const tone = intel?.marketTone ?? 'NÖTR';

  let regimeMode: AiQuantDeskSummary['regimeMode'] = 'YEŞİL';
  let regimeNote = 'Normal piyasa rejimi · Tam boyut (1.0x) ve standart hedefler.';
  let sizeMultiplier = 1.0;

  if (fg <= 18 || btcChg <= -5.5 || macroScore <= 30) {
    regimeMode = 'PANİK';
    regimeNote = 'Aşırı korku / sert satış şoku · Defansif mod (0.5x boyut, sıkı stop).';
    sizeMultiplier = 0.5;
  } else if (tone === 'RİSK-OFF' || macroScore <= 43 || fg <= 28) {
    regimeMode = 'KIRMIZI';
    regimeNote = 'Makro RİSK-OFF baskısı · Yarım boyut (0.5x) ve hızlı TP1 kâr al öncelikli.';
    sizeMultiplier = 0.5;
  } else if (mainAssess.regime === 'RANGE' || km.choppiness >= 56 || km.adx < 17) {
    regimeMode = 'SESSİZ';
    regimeNote = 'Yatay / sıkışma rejimi · Yalnız net destek/direnç kırılımlarında işlem.';
    sizeMultiplier = 0.75;
  }

  // 2. ANALYST — Unified Multi-Factor Score (0-100)
  // Combines: Engine Unified Score + SubPanel Confluence + Formations + MTF + Ichimoku-Fusion + Macro
  let bullPts = 0;
  let bearPts = 0;
  const confirmations: string[] = [];

  // 2a. Chart Signal Engine Core
  if (mainAssess.unifiedScore >= 58) {
    bullPts += (mainAssess.unifiedScore - 50) * 0.9;
  } else if (mainAssess.unifiedScore <= 42) {
    bearPts += (50 - mainAssess.unifiedScore) * 0.9;
  }

  // 2b. Ichimoku-Fusion + TTM Squeeze + QQE + STC
  if (icf) {
    if (icf.cloudPos === 'BULUT ÜSTÜ' && (icf.ttmColor === 'LIME' || icf.ttmColor === 'GREEN')) {
      bullPts += 11;
      confirmations.push('Ichimoku Kumo üstü + TTM pozitif momentum');
    } else if (icf.cloudPos === 'BULUT ALTI' && (icf.ttmColor === 'RED' || icf.ttmColor === 'MAROON')) {
      bearPts += 11;
      confirmations.push('Ichimoku Kumo altı + TTM negatif momentum');
    }
  }
  if (qqeZone.includes('YUKARI') && qqeHist > 0) bullPts += 5;
  if (qqeZone.includes('AŞAĞI') && qqeHist < 0) bearPts += 5;
  if (stcValue <= 25 || stcZone.includes('YÜKSELİŞ')) bullPts += 4;
  if (stcValue >= 75 || stcZone.includes('DÜŞÜŞ')) bearPts += 4;

  // 2c. 8-Engine SubPanel Confluence
  if (sub) {
    if (sub.direction === 'AL' && sub.alignedCount >= 5) {
      bullPts += 12;
      confirmations.push(`Alt panel konsensüsü AL (${sub.alignedCount}/${sub.totalCount})`);
    } else if (sub.direction === 'SAT' && sub.alignedCount >= 5) {
      bearPts += 12;
      confirmations.push(`Alt panel konsensüsü SAT (${sub.alignedCount}/${sub.totalCount})`);
    }
  }

  // 2d. Multi-Timeframe (MTF) Matrix
  const bullTfs = mtfSummary.filter((m) => m.direction === 'AL').length;
  const bearTfs = mtfSummary.filter((m) => m.direction === 'SAT').length;
  if (bullTfs >= 4) {
    bullPts += 10;
    confirmations.push(`Çoklu-TF uyumu YUKARI (${bullTfs}/${mtfSummary.length} periyot)`);
  } else if (bearTfs >= 4) {
    bearPts += 10;
    confirmations.push(`Çoklu-TF uyumu AŞAĞI (${bearTfs}/${mtfSummary.length} periyot)`);
  }

  // 2e. Active Candle & Structural Formations
  const bullForms = formations.filter((f) => f.predictedDirection === 'YUKARI');
  const bearForms = formations.filter((f) => f.predictedDirection === 'AŞAĞI');
  const topForm = formations[0];
  if (topForm) {
    if (topForm.predictedDirection === 'YUKARI') {
      bullPts += topForm.stage === 'TAMAMLANDI' ? 11 : 7;
      confirmations.push(`${topForm.name} (${topForm.stage})`);
    } else if (topForm.predictedDirection === 'AŞAĞI') {
      bearPts += topForm.stage === 'TAMAMLANDI' ? 11 : 7;
      confirmations.push(`${topForm.name} (${topForm.stage})`);
    }
  }

  // 2f. Macro & Derivatives Flow
  if (tone === 'RİSK-ON' || macroScore >= 58) {
    bullPts += 6;
    confirmations.push(`Makro RİSK-ON destekli (${macroScore}/100)`);
  } else if (tone === 'RİSK-OFF' || macroScore <= 42) {
    bearPts += 6;
    confirmations.push(`Makro RİSK-OFF baskılı (${macroScore}/100)`);
  }

  const takerRatio = derivatives?.takerBuySellRatio ?? 1;
  if (takerRatio >= 1.12 || km.cvdDelta > 0) bullPts += 4;
  if (takerRatio <= 0.88 || km.cvdDelta < 0) bearPts += 4;

  // Compute deterministic 0-100 Desk Score (50 = neutral, >50 bullish, <50 bearish)
  const netDelta = bullPts - bearPts;
  const deskScore = Math.max(5, Math.min(96, Math.round(50 + netDelta * 0.9)));
  const rawSide: 'AL' | 'SAT' | 'BEKLE' =
    deskScore >= 60 ? 'AL' : deskScore <= 40 ? 'SAT' : 'BEKLE';

  // 3. SKEPTIC — Adversarial Devil's Advocate (Inspects raw metrics blind to score)
  const skepticObjections: string[] = [];

  // P1: Chop / Flat Range Regime Trap
  if (mainAssess.regime === 'CHOP' || (km.choppiness >= 60 && km.adx < 18)) {
    skepticObjections.push(`P1 Rejim Uyarısı: Yüksek testere/yatay piyasa (Chop ${km.choppiness.toFixed(0)}, ADX ${km.adx.toFixed(0)}).`);
  }

  // P2: Crowded Funding
  const fz = derivatives?.fundingZScore ?? 0;
  if (rawSide === 'AL' && fz >= 1.5) {
    skepticObjections.push(`P2 Fonlama Uyarısı: Long taraf aşırı kalabalık (Funding Z +${fz.toFixed(2)}).`);
  } else if (rawSide === 'SAT' && fz <= -1.5) {
    skepticObjections.push(`P2 Fonlama Uyarısı: Short taraf aşırı kalabalık (Funding Z ${fz.toFixed(2)}).`);
  }

  // P3: OI / Price / CVD Divergence
  const oiDelta = derivatives?.openInterestDeltaPct ?? 0;
  if (rawSide === 'AL' && oiDelta > 2.5 && km.cvdDelta < 0) {
    skepticObjections.push('P3 Akış Çelişkisi: Açık pozisyon artarken spot/taker CVD negatif.');
  } else if (rawSide === 'SAT' && oiDelta > 2.5 && km.cvdDelta > 0) {
    skepticObjections.push('P3 Akış Çelişkisi: Açık pozisyon artarken alıcı hacmi (CVD) pozitif.');
  }

  // Structural / Formation Clash
  if (rawSide === 'AL' && bearForms.some((f) => f.stage === 'TAMAMLANDI' || f.confidence >= 80)) {
    const bf = bearForms[0];
    skepticObjections.push(`Karşıt Formasyon: ${bf.name} (%${bf.confidence}) aşağı risk oluşturuyor.`);
  } else if (rawSide === 'SAT' && bullForms.some((f) => f.stage === 'TAMAMLANDI' || f.confidence >= 80)) {
    const bf = bullForms[0];
    skepticObjections.push(`Karşıt Formasyon: ${bf.name} (%${bf.confidence}) yukarı tepki riski taşıyor.`);
  }

  // Macro Headwind
  if (rawSide === 'AL' && (regimeMode === 'PANİK' || (regimeMode === 'KIRMIZI' && deskScore < 72))) {
    skepticObjections.push(`Makro Rüzgar: ${regimeMode} rejiminde Long girişi sıkı teyit gerektirir.`);
  } else if (rawSide === 'SAT' && tone === 'RİSK-ON' && deskScore > 28) {
    skepticObjections.push('Makro Rüzgar: RİSK-ON likidite ortamında agresif Short riskli.');
  }

  // Overbought / Oversold Chasing Check
  if (rawSide === 'AL' && km.rsi >= 72) {
    skepticObjections.push(`Aşırı Alım Bölgesi: RSI ${km.rsi.toFixed(1)} — tepeden kovalamak yerine geri çekilme beklenmeli.`);
  } else if (rawSide === 'SAT' && km.rsi <= 28) {
    skepticObjections.push(`Aşırı Satım Bölgesi: RSI ${km.rsi.toFixed(1)} — dipten satış tepki sıçramasına yakalanabilir.`);
  }

  const skepticVeto = skepticObjections.length >= 2;

  // Final Deterministic Verdict
  let deterministicVerdict: AiQuantDeskSummary['deterministicVerdict'] = 'BEKLE';
  if (!skepticVeto) {
    if (deskScore >= 76 && !(regimeMode === 'PANİK')) {
      deterministicVerdict = 'GÜÇLÜ AL';
    } else if (deskScore >= 62 && !(regimeMode === 'KIRMIZI' && deskScore < 68)) {
      deterministicVerdict = 'AL';
    } else if (deskScore <= 24) {
      deterministicVerdict = 'GÜÇLÜ SAT';
    } else if (deskScore <= 38) {
      deterministicVerdict = 'SAT';
    }
  }

  // 4. EXECUTOR & GUARD — Clean Levels
  const tp = mainAssess.tradePlan;
  const direction: 'AL' | 'SAT' | 'BEKLE' = deterministicVerdict.includes('AL')
    ? 'AL'
    : deterministicVerdict.includes('SAT')
    ? 'SAT'
    : 'BEKLE';

  const entry = tp.entry || price;
  const stopLoss = tp.stopLoss || (direction === 'SAT' ? price * 1.02 : price * 0.98);
  const tp1 = tp.tp1 || (direction === 'SAT' ? price * 0.97 : price * 1.03);
  const tp2 = tp.tp2 || (direction === 'SAT' ? price * 0.945 : price * 1.055);
  const riskReward = tp.riskReward || 2.0;

  const stopDistPct = entry > 0 ? Math.abs(entry - stopLoss) / entry : 0.02;
  const riskBudgetUsdt = accountBalanceUsdt * (riskPerTradePct / 100) * sizeMultiplier;
  const positionUsdt = stopDistPct > 0.001 ? Math.round(Math.min(accountBalanceUsdt * 3, riskBudgetUsdt / stopDistPct)) : 0;

  const guardRule =
    regimeMode === 'PANİK' || regimeMode === 'KIRMIZI'
      ? `${regimeMode} Mod: ${sizeMultiplier}x boyut · TP1'de %50 kâr al ve stopu girişe çek.`
      : skepticVeto
      ? 'Skeptic Veto aktif: Koşullu tetik kırılımı gelmeden piyasa emri açma.'
      : "TP1'de %50 pozisyon kapat · Stopu girişe (BE) çek ve kalanını TP2'ye taşı.";

  return {
    regimeMode,
    regimeNote,
    deskScore,
    deterministicVerdict,
    sizeMultiplier,
    skepticVeto,
    skepticObjections: skepticObjections.slice(0, 3),
    confirmations: confirmations.slice(0, 3),
    guardRule,
    tradeLevels: {
      direction,
      entry,
      stopLoss,
      tp1,
      tp2,
      riskReward: Number(riskReward.toFixed(2)),
      positionUsdt,
    },
    formationsUsed: formations.slice(0, 4).map((f) => ({
      name: f.name,
      direction: f.predictedDirection,
      stage: f.stage,
      confidence: f.confidence,
    })),
  };
}
