import { ComboId } from '../calibration/types';

export interface ComboInventoryEntry {
  combo: ComboId;
  family: string;
  componentName: string;
  file: string;
  exportedSymbol: string;
  causalClass: 'A_TAM_KAUSAL' | 'B_ONAY_GECIKMELI' | 'C_YALNIZCA_CANLI';
  status: 'MEVCUT' | 'KISMI' | 'EKSİK';
  notes: string;
}

export const COMBO_COMPONENT_INVENTORY: ComboInventoryEntry[] = [
  // K1 — NQ TREND OMURGASI
  {
    combo: 'K1',
    family: 'Trend Bileşiği',
    componentName: 'Çok-ufuklu MA oranı ln(close/EMA_h)/ATR% (h=10/20/50/100)',
    file: 'src/combos/comboEngine.ts',
    exportedSymbol: 'evaluateFiveCombosSuite',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'v3: tek MA türü (EMA), her ufuk kayan yüzdelikle normalize edilip ortalanır',
  },
  {
    combo: 'K1',
    family: 'K0/Risk',
    componentName: 'Kayan karakter (Variance Ratio + lag-1 otokorelasyon) & vol şoku',
    file: 'src/calibration/regime/marketCharacter.ts',
    exportedSymbol: 'rollingMarketCharacterSeries',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Ortalamaya dönüş karakterinde K1 kurulumu yok; RASTGELE’de daha yüksek kanıt eşiği',
  },
  {
    combo: 'K1',
    family: 'Çıkış/Stop',
    componentName: 'Ampirik MAE stop (kausal)',
    file: 'src/combos/comboEngine.ts',
    exportedSymbol: 'CausalMaeTracker',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Yalnızca ufku tamamen kapanmış geçmiş tetiklerin MAE’si kullanılır',
  },
  {
    combo: 'K1',
    family: 'Yön',
    componentName: 'Supertrend (10,3)',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcSupertrend',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Tam kausal yön & trailing hattı',
  },
  {
    combo: 'K1',
    family: 'Yön',
    componentName: 'Heikin-Ashi Supertrend',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcHeikinAshiSupertrend',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'HA OHLC üzerinden kausal Supertrend',
  },
  {
    combo: 'K1',
    family: 'Yön',
    componentName: 'NQ-Vektör Trend',
    file: 'src/engine/nqOverlays.ts',
    exportedSymbol: 'computeNqVectorTrend',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'KAMA eğimi, EMA/HMA dizilimi, faz & geri çekilme bandı',
  },
  {
    combo: 'K1',
    family: 'Yön',
    componentName: 'EMA 21/50/200 Dizilimi',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcEMA',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Kausal üstel ortalamalar',
  },
  {
    combo: 'K1',
    family: 'Güç',
    componentName: 'ADX & +DI/-DI',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcADX',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Yön gücü ve DMI spread',
  },
  {
    combo: 'K1',
    family: 'Güç',
    componentName: 'Kaufman ER',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcKaufmanER',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Verimlilik oranı',
  },
  {
    combo: 'K1',
    family: 'Güç',
    componentName: 'Choppiness Index',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcChoppiness',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Ters çevrilmiş sıkışma/trend filtresi',
  },
  {
    combo: 'K1',
    family: 'Geri Çekilme / Zamanlama',
    componentName: 'Hull Suite (HMA 55)',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcHullSuite',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Yön ve geri çekilme teması',
  },
  {
    combo: 'K1',
    family: 'Çıkış / Stop',
    componentName: 'UT Bot & Chandelier (NQ-UT Fusion X)',
    file: 'src/engine/nqOverlays.ts',
    exportedSymbol: 'computeNqUtFusionX',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Adaptif ATR stop ve Chandelier trailing',
  },

  // K2 — NQ DÖNÜŞ KONFLUANSI
  {
    combo: 'K2',
    family: 'Mum Teyidi',
    componentName: 'Kausal dönüş mumu (Pin/Çekiç/Kayan Yıldız, Yutan, Cımbız, Sabah/Akşam Yıldızı)',
    file: 'src/combos/comboEngine.ts',
    exportedSymbol: 'detectReversalCandle',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'v3: her kapanmış barda aynı kural (son-bar istisnası kaldırıldı → toplu = bar-bar)',
  },
  {
    combo: 'K2',
    family: 'Klimaks/Emilim',
    componentName: 'Seans-normalize RVOL klimaksı + uzun fitil',
    file: 'src/combos/comboEngine.ts',
    exportedSymbol: 'evaluateFiveCombosSuite',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Seans RVOL yüzdeliği ≥ 90 ve dönüş yönünde fitil ≥ %45',
  },
  {
    combo: 'K2',
    family: 'Konum (Aşırılık)',
    componentName: 'Nadaraya-Watson Envelope (Kausal)',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcNonRepaintingNW',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Gerçek zamanlı winsorized kausal Gaussian çekirdek',
  },
  {
    combo: 'K2',
    family: 'Konum (Aşırılık)',
    componentName: 'NQ-Kernel Fusion %90/%97 & Z-Stretch',
    file: 'src/engine/nqOverlays.ts',
    exportedSymbol: 'computeNqKernelFusionPro',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Geçmiş rezidüel kuantil bantları + geri giriş',
  },
  {
    combo: 'K2',
    family: 'Konum (Aşırılık)',
    componentName: 'Bollinger Bantları (20,2)',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcBollinger',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Bant dışı kapanış & band-walk vetosu',
  },
  {
    combo: 'K2',
    family: 'Momentum Tükenmesi',
    componentName: 'TDI Pro',
    file: 'src/engine/tdiPro.ts',
    exportedSymbol: 'computeTdiPro',
    causalClass: 'B_ONAY_GECIKMELI',
    status: 'MEVCUT',
    notes: 'PL/TSL/MBL/VB hatları kausal; pivot diverjansı onay barında mühürlenir',
  },
  {
    combo: 'K2',
    family: 'Momentum Tükenmesi',
    componentName: 'BUB3',
    file: 'src/engine/bub3.ts',
    exportedSymbol: 'computeBub3',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Çoklu osilatör tepe/dip bileşimi',
  },
  {
    combo: 'K2',
    family: 'Momentum Tükenmesi',
    componentName: 'WaveTrend & StochRSI & Bileşik Tepe/Dip',
    file: 'src/engine/quantumOscillators.ts',
    exportedSymbol: 'computeCompositeReversalOscillator',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Kausal momentum tükenmesi',
  },
  {
    combo: 'K2',
    family: 'Uyumsuzluk',
    componentName: '5-Pivot RSI & NQ Divergence Graph',
    file: 'src/engine/nqSubPanels.ts',
    exportedSymbol: 'computeNqDivergenceGraph',
    causalClass: 'B_ONAY_GECIKMELI',
    status: 'MEVCUT',
    notes: 'Sağ kol onayı sonrası onay barı damgası (zero repaint)',
  },
  {
    combo: 'K2',
    family: 'Uyumsuzluk',
    componentName: 'MACD Diverjansı',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'detectDivergence',
    causalClass: 'B_ONAY_GECIKMELI',
    status: 'MEVCUT',
    notes: 'Onaylı pivot bazlı tarama',
  },
  {
    combo: 'K2',
    family: 'Tükenme / Emilim',
    componentName: 'Williams VixFix + Absorpsiyon + RVOL Klimaks',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcVixFix / detectBarAbsorption',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Dip panik & hacim emilim tespiti',
  },
  {
    combo: 'K2',
    family: 'Mum Teyidi',
    componentName: 'Pin Bar / Yutan / Çekiç / Yıldız',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'detectCandlePatterns',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Kapanmış mum üzerinde tek bar / iki-üç bar formasyonları',
  },

  // K3 — NQ SIKIŞMA PATLAMASI
  {
    combo: 'K3',
    family: 'Sıkışma',
    componentName: 'TTM Squeeze + NQ Sıkışma Koridoru + NQ İmpuls Sıkışma',
    file: 'src/engine/nqOverlays.ts',
    exportedSymbol: 'computeNqCompressionCorridor / computeNqImpulseCompression',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'BB/KC içi sıkışma, Parkinson volatilite ve ATR yüzdeliği',
  },
  {
    combo: 'K3',
    family: 'Yön',
    componentName: 'TTM Momentum + MACD Eğimi + Ichimoku Bulutu',
    file: 'src/engine/nqIchimokuFusion.ts',
    exportedSymbol: 'computeNqIchimokuFusion / calcSqueezeMomentum',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Bulut yönü ve sıkışma yön tayini',
  },
  {
    combo: 'K3',
    family: 'Kırılım & Teyit',
    componentName: 'Donchian / Keltner Kırılımı + Seans İçi RVOL + Taker CVD',
    file: 'src/engine/indicators.ts',
    exportedSymbol: 'calcDonchian / calcKeltner / calcCVD',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Aynı barda geri alma = sahte kırılım (GEÇERSİZ)',
  },

  // K4 — NQ AKIŞ DOĞRULAYICI (Tam Bağımsız)
  {
    combo: 'K4',
    family: 'Gerçekleşmiş Akış (A)',
    componentName: 'Taker-Buy CVD + OBV + CMF + MFI + SmartFlow',
    file: 'src/engine/quantumOscillators.ts',
    exportedSymbol: 'calcCVD / computeSmartFlowOscillator',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'K1/K2/K3/K5 girdisi almaz; taker-buy eksikse GEÇERSİZ',
  },
  {
    combo: 'K4',
    family: 'Baskı / Niyet (B)',
    componentName: 'NQ-FlowPulse + Absorpsiyon + RVOL',
    file: 'src/engine/nqSubPanels.ts',
    exportedSymbol: 'computeNqFlowPulse',
    causalClass: 'A_TAM_KAUSAL',
    status: 'MEVCUT',
    notes: 'Çaba/sonuç dengesizliği ve kapanışta absorpsiyon',
  },
  {
    combo: 'K4',
    family: 'Türev / Canlı Gölge (C)',
    componentName: 'NQ-Basınç Radarı (L2/OI/Funding)',
    file: 'src/engine/nqSubPanels.ts',
    exportedSymbol: 'computeNqPressureRadar',
    causalClass: 'C_YALNIZCA_CANLI',
    status: 'KISMI',
    notes: 'L2 ve canlı OI geçmiş barlarda mevcut değil; gölge kayda yazılır, tarihsel skora girmez',
  },

  // K5 — NQ YAPI & SEVİYE
  {
    combo: 'K5',
    family: 'Yapı',
    componentName: 'BOS / CHoCH / Sweep (Onay Gecikmeli) + OB / FVG / Breaker',
    file: 'src/engine/nqOverlays.ts',
    exportedSymbol: 'computeNqStructureAtlas / detectOrderBlocksAndFVG',
    causalClass: 'B_ONAY_GECIKMELI',
    status: 'MEVCUT',
    notes: 'OB/FVG yalnızca bar i+2 onayından sonra aktif olur; pivotlar sağ-kol onay damgalıdır',
  },
  {
    combo: 'K5',
    family: 'Fibonacci',
    componentName: 'Kausal Swing AutoFib 0.5–0.786 Cebi',
    file: 'src/engine/chartGeometry.ts',
    exportedSymbol: 'computeAutoChartGeometry / kausal swing fib',
    causalClass: 'B_ONAY_GECIKMELI',
    status: 'MEVCUT',
    notes: 'Aynı swing kaynaklı Fib seviyeleri tek bağımsız kaynak sayılır',
  },
  {
    combo: 'K5',
    family: 'Hacim & S/R Seviyeleri',
    componentName: 'Rolling Volume Profile (POC/VAH/VAL) + Oto-Swing AVWAP + S/R',
    file: 'src/engine/nqOverlays.ts',
    exportedSymbol: 'computeNqStructureAtlas',
    causalClass: 'B_ONAY_GECIKMELI',
    status: 'MEVCUT',
    notes: 'Bağımsız kaynak grubu başına en fazla 1 konfluans oyu verilir',
  },
];

export function summarizeInventoryCoverage(): {
  total: number;
  available: number;
  partial: number;
  missing: number;
} {
  let available = 0;
  let partial = 0;
  let missing = 0;
  for (const row of COMBO_COMPONENT_INVENTORY) {
    if (row.status === 'MEVCUT') available++;
    else if (row.status === 'KISMI') partial++;
    else missing++;
  }
  return {
    total: COMBO_COMPONENT_INVENTORY.length,
    available,
    partial,
    missing,
  };
}
