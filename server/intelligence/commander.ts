import { AiNarrative, AiNarrativeSchema, DecisionClass } from '../ai/schemas';
import { routeFreeAiCall } from '../ai/router';
import { checkNumericGrounding, collectReferenceNumbers } from './numericGrounding';
import { buildDecisionSnapshot, DecisionSnapshot, TfDirectionItem } from './snapshot';
import { runOpportunityScan, ScanJobResult, ScanMode } from './scanner';
import { getPosition, listPositions, reviewPositionWithSnapshot } from './positions';
import { resolveCommanderQuery, V2Intent } from './intent';
import { getSharedMacroContext, SharedMacroContext } from './marketContext';
import {
  applyCommanderSearchLearning,
  ClientEngineContext,
  getActiveCalibrationProfile,
} from './calibrator';
import { IndicatorParams, LayerWeights, Timeframe } from '../../src/types/nexus';

const COMMANDER_SYSTEM_PROMPT = `Sen KOMUTAN, sade ve net piyasa rehberisin.
ASLA uzun paragraflar veya token listesi tekrarı yazma! Arayüz zaten zaman dilimlerini (AL/SAT), giriş/TP/stop, güven % ve risk % değerlerini kartlarda gösterir.
ASLA uydurma fiyat veya "%100 kesin" gibi garanti vaatleri verme.
Kurallar:
1) summaryTr EN FAZLA 1-2 kısa cümle olsun (makro ton + tek cümle ana sonuç). Asla "#1 ... #2 ... #3 ..." listesini summaryTr içine yazma!
2) "AL" / "SAT" / "LONG" / "SHORT" yönünü net belirt.
3) Güvenlik engeli (veto) varsa veya üst zaman dilimleri (4s/1g) + makro yön ters ise ASLA "AL_ADAYI" veya "SAT_ADAYI" seçme; "TAKIP" veya "NO_TRADE" seç. SAT/SHORT yönü netse ve engel yoksa "SAT_ADAYI" seç.
Yanıtını SADECE şu JSON şemasında döndür:
{
  "snapshotId": "string",
  "candidateId": "string|null",
  "decision": "AL_ADAYI|SAT_ADAYI|TAKIP|BEKLE|POZISYONU_KORU_ADAYI|KAR_ALMA_ADAYI|RISK_AZALTMA_ADAYI|CIKIS_ADAYI|NO_TRADE|RESEARCH",
  "summaryTr": "string (1-2 kısa net cümle; listeleme yok)",
  "bullishEvidenceIds": ["ev_..."],
  "bearishEvidenceIds": ["ev_..."],
  "conditionalTriggerTr": "string (kısa tetik şartı)",
  "invalidationTr": "string (kısa iptal şartı)",
  "alternativeScenarioTr": "string (kısa B planı)",
  "limitations": ["string"]
}`;

export interface AgentReportItem {
  agent: string;
  role: string;
  verdict: string;
  detail: string;
}

export interface ComparisonItem {
  symbol: string;
  price: number;
  timeframe: Timeframe;
  classification: DecisionSnapshot['classification'];
  finalClass: string;
  unifiedScore: number;
  grossRR: number | null;
  netRR: number | null;
  closedRvol: number | null;
  vetoes: string[];
}

export interface CommanderResponse {
  ok: true;
  intent: V2Intent;
  timeframeReason: string;
  decisionTimeframe: Timeframe;
  triggerTimeframe: Timeframe;
  htfTimeframes: Timeframe[];
  marketType: 'SPOT' | 'PERP_RESEARCH';
  snapshot: {
    id: string;
    symbol: string;
    venue: string;
    marketType: 'SPOT' | 'PERP_RESEARCH';
    timeframe: Timeframe;
    price: number;
    change24hPct: number | null;
    closedRvol: number | null;
    openCandleRvolPreview: number | null;
    dataQualityScore: number;
    classification: DecisionSnapshot['classification'];
    asOf: string;
    expiresAt: string;
    vetoes: string[];
    evidence: DecisionSnapshot['evidence'];
    missing: string[];
    plan: DecisionSnapshot['plan'];
    confidence: number;
    riskPct: number;
    stopRiskPct: number | null;
    tfSignals?: TfDirectionItem[];
    derivatives: DecisionSnapshot['derivatives'];
    macroContext: SharedMacroContext;
  };
  scan: ScanJobResult | null;
  comparison: ComparisonItem[] | null;
  agentReports: AgentReportItem[];
  narrative: AiNarrative;
  provider: {
    id: string;
    label: string;
    model: string;
    usedFallback: boolean;
    fallbackBadge: string | null;
    cached: boolean;
    latencyMs: number;
  };
  calibrationUpdate?: {
    version: number;
    learningCount: number;
    source: string;
    confidenceThreshold: number;
    weights: LayerWeights;
    indicatorParams: IndicatorParams;
    noteTr: string;
  };
  paperOnly: true;
}

function formatPriceSimple(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p) || p <= 0) return '—';
  if (p >= 1000) return `$${p.toFixed(2)}`;
  if (p >= 10) return `$${p.toFixed(3)}`;
  if (p >= 1) return `$${p.toFixed(4)}`;
  if (p >= 0.01) return `$${p.toFixed(5)}`;
  return `$${p.toFixed(6)}`;
}

function plainDirectionLabel(dir: string | undefined): string {
  if (!dir) return 'Kararsız';
  if (dir === 'AL' || dir === 'LONG' || dir === 'YUKARI') return 'Yükseliş';
  if (dir === 'SAT' || dir === 'SHORT' || dir === 'AŞAĞI') return 'Düşüş';
  return 'Yatay / Bekle';
}

function plainClassificationLabel(c: DecisionSnapshot['classification']): string {
  switch (c) {
    case 'ACTIONABLE_RESEARCH':
      return 'Fırsat Uygun';
    case 'WATCH':
      return 'İzlemeye Uygun';
    case 'VETOED':
      return 'Şu An Beklemek Güvenli';
    case 'DATA_MISSING':
      return 'Veri Eksik';
  }
}

function plainMacroTone(m: SharedMacroContext): string {
  if (m.marketTone === 'RISK_ON') return 'Piyasa iştahlı, alıcılar aktif';
  if (m.marketTone === 'RISK_OFF') return 'Piyasa tedirgin, savunmada kalmak güvenli';
  return 'Piyasa dengeli, seçici hareket ediyor';
}

function plainPosRecommendation(rec: string): string {
  switch (rec) {
    case 'POZISYONU_KORU_ADAYI':
      return 'Elindekini Koru';
    case 'KAR_ALMA_ADAYI':
      return 'Kısmi Kâr Al';
    case 'RISK_AZALTMA_ADAYI':
      return 'Riski Azalt';
    case 'CIKIS_ADAYI':
      return 'Çıkış Düşün';
    default:
      return 'İzlemede Kal';
  }
}

function buildTwelveAgentReports(
  snap: DecisionSnapshot,
  scan: ScanJobResult | null,
  posReview: ReturnType<typeof reviewPositionWithSnapshot> | null,
  clientContext?: ClientEngineContext
): AgentReportItem[] {
  const a = snap.assessment;
  const byFamily = (fam: DecisionSnapshot['evidence'][number]['family']) =>
    snap.evidence.find((e) => e.family === fam);

  const flowEv = byFamily('Flow');
  const derivEv = byFamily('Derivatives');
  const trendEv = byFamily('Trend');
  const momEv = byFamily('Momentum');
  const volEv = byFamily('Volatility');
  const m = snap.macroContext;

  const opposingVotes = (a.votes || []).filter(
    (v) =>
      (snap.plan.direction === 'LONG' && v.vote === 'SAT') ||
      (snap.plan.direction === 'SHORT' && v.vote === 'AL')
  ).length;

  const activeFormations = clientContext?.formations || a.formations || [];
  const topForm = activeFormations[0];
  const temporalLeaders = clientContext?.temporalTopIndicators || a.temporalTopIndicators || [];
  const temporalAgree = temporalLeaders.filter((t) =>
    snap.plan.direction === 'LONG' ? t.vote === 'AL' : snap.plan.direction === 'SHORT' ? t.vote === 'SAT' : t.vote !== 'NÖTR'
  ).length;
  const fibInfo = clientContext?.fibSummary || a.fibAlignmentSummary || '';

  return [
    {
      agent: 'Veri Kontrol Uzmanı',
      role: 'Fiyat ve veri güncelliği',
      verdict: snap.dataQualityScore >= 0.8 ? 'TEMİZ' : 'DİKKAT',
      detail: `Canlı veriler %${Math.round(snap.dataQualityScore * 100)} oranında tam ve güncel (${snap.venue === 'Binance Spot' ? 'Spot Piyasa' : 'Vadeli Piyasa'}).`,
    },
    {
      agent: 'Büyük Resim Rehberi',
      role: 'Genel piyasa havası',
      verdict: m.marketTone === 'RISK_ON' ? 'OLUMLU' : m.marketTone === 'RISK_OFF' ? 'TEDİRGİN' : 'DENGELİ',
      detail: `${plainMacroTone(m)}. Günlük yön: ${plainDirectionLabel(m.horizons.daily.direction)}, Haftalık yön: ${plainDirectionLabel(m.horizons.weekly.direction)}.`,
    },
    {
      agent: 'Fırsat Tarayıcı',
      role: 'Piyasadaki öne çıkanlar',
      verdict: scan ? `${scan.passedCount} TEMİZ · ${scan.watchCount} İZLEME` : 'TEK COİN',
      detail: scan
        ? `Yüksek hacimli ${scan.evaluatedCount} token tarandı (${scan.marketType === 'PERP_RESEARCH' ? 'Long & Short Vadeli' : 'Spot'}); ${scan.passedCount} temiz aday ve ${scan.watchCount} koşullu aday güven puanına göre sıralandı.`
        : `${snap.symbol.replace('USDT', '')} için ayrıntılı inceleme yapıldı.`,
    },
    {
      agent: 'Yön Okuyucu',
      role: 'Ana gidişat yönü',
      verdict: plainDirectionLabel(a.supertrendSignal?.direction),
      detail: `${trendEv?.interpretation || 'Ana yön göstergeleri değerlendirildi.'}${
        temporalLeaders.length > 0 ? ` Bu zaman aralığının en başarılı öncülerinden ${temporalAgree}/${temporalLeaders.length} tanesi uyumlu.` : ''
      }`,
    },
    {
      agent: 'Dönüş Gözlemcisi',
      role: 'Fiyat yorgunluğu ve yapı şekli',
      verdict: snap.utNadaraya ? plainDirectionLabel(snap.utNadaraya.direction) : 'DENGELİ',
      detail: `${momEv?.interpretation || 'Fiyatın aşırı yükselip yükselmediği kontrol edildi.'}${
        topForm ? ` Grafikte belirgin "${topForm.name.toLowerCase()}" fiyat şekli izleniyor.` : ''
      }${fibInfo && fibInfo !== '—' ? ` Kritik fiyat bölgesi: ${fibInfo.toLowerCase()}.` : ''}`,
    },
    {
      agent: 'Hacim ve İlgi Uzmanı',
      role: 'Alıcı-satıcı canlılığı',
      verdict: snap.closedRvol !== null && snap.closedRvol >= 1.2 ? 'CANLI' : 'NORMAL',
      detail: `${flowEv?.interpretation || ''} ${snap.marketType === 'PERP_RESEARCH' ? derivEv?.interpretation || '' : ''}`.trim(),
    },
    {
      agent: 'Fiyat Planlayıcı',
      role: 'Alış, koruma ve hedef noktaları',
      verdict: snap.plan.direction === 'NO_TRADE' ? 'BEKLE' : snap.plan.direction === 'LONG' ? 'YUKARI PLAN' : 'AŞAĞI PLAN',
      detail:
        snap.plan.direction === 'NO_TRADE'
          ? 'Şu an uygun bir alış-satış planı önerilmiyor.'
          : `Olası kazanç, riske göre ${snap.plan.netRR ?? '—'} kat seviyesinde. ${snap.plan.costBreakdown}`,
    },
    {
      agent: 'Gerçekçilik Denetçisi',
      role: 'Geçmiş doğrulama sınırı',
      verdict: 'TEMKİNLİ',
      detail: `Genel uyum puanı 100 üzerinden ${a.unifiedScore}. Piyasa kesin garanti vermez; puan sadece mevcut durumu özetler.`,
    },
    {
      agent: 'Güvenlik Kalkanı',
      role: 'Zararı önleme kontrolü',
      verdict: snap.vetoes.length > 0 ? 'DUR / BEKLE' : plainClassificationLabel(snap.classification),
      detail: snap.vetoes[0] || 'Önemli bir güvenlik engeli tespit edilmedi.',
    },
    {
      agent: 'İşlem Koçu',
      role: 'Elindeki işlemi koruma',
      verdict: posReview ? plainPosRecommendation(posReview.recommendation) : 'İŞLEM SEÇİLMEDİ',
      detail: posReview
        ? posReview.explanation
        : 'Şu an bağlı açık bir işlemin yok; yalnızca piyasa incelendi.',
    },
    {
      agent: 'Karşı Görüş Uzmanı',
      role: 'Ters gidebilecek durumlar',
      verdict: opposingVotes > 0 ? `${opposingVotes} UYARI` : 'UYUMLU',
      detail: volEv?.interpretation || 'Her planda koruma sınırı belirlemek zorunludur.',
    },
    {
      agent: 'Baş Danışman',
      role: 'Nihai sade özet',
      verdict: snap.plan.direction === 'NO_TRADE' ? 'ACELE ETME' : plainDirectionLabel(snap.plan.direction),
      detail: `${snap.symbol.replace('USDT', '')} için güncel fiyat ${formatPriceSimple(snap.price)}. ${plainClassificationLabel(snap.classification)}.`,
    },
  ];
}

export function buildDeterministicNarrative(
  snap: DecisionSnapshot,
  scan: ScanJobResult | null,
  posReview: ReturnType<typeof reviewPositionWithSnapshot> | null,
  intent: V2Intent,
  comparison: ComparisonItem[] | null = null
): AiNarrative {
  const bullishIds = snap.evidence.filter((e) => e.direction === 'AL').map((e) => e.id).slice(0, 4);
  const bearishIds = snap.evidence
    .filter((e) => e.direction === 'SAT' || e.direction === 'MISSING')
    .map((e) => e.id)
    .slice(0, 4);
  const topCand = scan?.candidates[0] || scan?.watchCandidates[0];
  const coinName = snap.symbol.replace('USDT', '');

  let decision: DecisionClass = 'BEKLE';
  if (posReview) {
    decision = posReview.recommendation;
  } else if (scan) {
    if (scan.candidates.length > 0) {
      decision =
        scan.candidates[0].direction === 'LONG'
          ? 'AL_ADAYI'
          : scan.candidates[0].direction === 'SHORT'
          ? 'SAT_ADAYI'
          : 'TAKIP';
    } else if (scan.watchCandidates.length > 0) {
      decision = 'TAKIP';
    } else {
      decision = 'NO_TRADE';
    }
  } else if (intent === 'MARKET_REGIME' || intent === 'CALIBRATION' || intent === 'EXPLAIN') {
    decision = 'RESEARCH';
  } else if (snap.vetoes.length > 0 || snap.plan.direction === 'NO_TRADE') {
    decision = 'NO_TRADE';
  } else if (
    snap.plan.direction === 'SHORT' ||
    snap.assessment.finalClass === 'SAT' ||
    snap.assessment.finalClass === 'GÜÇLÜ SAT'
  ) {
    decision = snap.marketType === 'PERP_RESEARCH' ? 'SAT_ADAYI' : 'NO_TRADE';
  } else if (snap.classification === 'WATCH') {
    decision = 'TAKIP';
  } else if (
    snap.plan.direction === 'LONG' ||
    snap.assessment.finalClass === 'AL' ||
    snap.assessment.finalClass === 'GÜÇLÜ AL'
  ) {
    decision = 'AL_ADAYI';
  } else {
    decision = 'BEKLE';
  }

  const summaryParts: string[] = [];

  if (posReview) {
    const posCoin = posReview.symbol.replace('USDT', '');
    summaryParts.push(
      `${posCoin} işlemin şu an ${formatPriceSimple(posReview.currentPrice)} fiyatında (%${posReview.pnlPct} ${
        posReview.pnlPct >= 0 ? 'kâr' : 'zarar'
      }). ${posReview.explanation}`
    );
  } else if (intent === 'MARKET_REGIME') {
    const m = snap.macroContext;
    summaryParts.push(
      `Genel piyasa şu an ${m.marketTone === 'RISK_ON' ? 'olumlu ve iştahlı' : m.marketTone === 'RISK_OFF' ? 'tedirgin ve savunmacı' : 'dengeli ve bekle-gör'} modunda.`
    );
    summaryParts.push(
      `Bitcoin büyük resimde 4 saatlikte ${plainDirectionLabel(m.horizons.fourHour?.direction).toLowerCase()}, günlükte ${plainDirectionLabel(m.horizons.daily.direction).toLowerCase()}, haftalıkta ${plainDirectionLabel(m.horizons.weekly.direction).toLowerCase()} görünüyor.`
    );
    if (m.fearGreedValue !== null) {
      summaryParts.push(`Piyasa ruh hali 100 üzerinden ${m.fearGreedValue} (${m.fearGreedLabel}).`);
    }
  } else if (intent === 'COMPARE' && comparison && comparison.length >= 2) {
    const lines = comparison.map((c) => {
      const name = c.symbol.replace('USDT', '');
      const statusTxt = c.vetoes.length > 0 ? 'beklemede kalmak güvenli' : `${c.unifiedScore}/100 uyum puanı`;
      return `${name} (${formatPriceSimple(c.price)}): ${statusTxt}`;
    });
    summaryParts.push(`Karşılaştırma özeti: ${lines.join(' · ')}.`);
  } else if (scan) {
    const m = snap.macroContext;
    const macroToneTxt =
      m.marketTone === 'RISK_OFF'
        ? 'Makro ortam Risk-Off (SAT baskılı); Short veya hızlı kâr al-çık disiplini öne çıkıyor.'
        : m.marketTone === 'RISK_ON'
        ? 'Makro ortam Risk-On (AL destekli); yukarı yönlü fırsatlar öne çıkıyor.'
        : 'Makro ortam dengeli; seçici fırsatlar listelendi.';
    const totalCount = scan.candidates.length + scan.watchCandidates.filter((w) => w.direction !== 'NO_TRADE').length;
    summaryParts.push(
      totalCount > 0
        ? `${scan.evaluatedCount} token (${scan.timeframe}) tarandı. ${macroToneTxt}`
        : scan.noTradeMessage || `${scan.evaluatedCount} token tarandı, şu an net işlem yok.`
    );
  } else {
    const dirWord =
      snap.plan.direction === 'LONG'
        ? 'AL (LONG) yönünde uygun'
        : snap.plan.direction === 'SHORT'
        ? 'SAT (SHORT) yönünde uygun'
        : snap.assessment.finalClass.includes('AL')
        ? 'AL eğilimli (teyit bekleniyor)'
        : snap.assessment.finalClass.includes('SAT')
        ? 'SAT eğilimli (baskı altında)'
        : 'kararsız / beklemede';
    summaryParts.push(
      `${coinName} (${formatPriceSimple(snap.price)}) ${snap.timeframe} yapısında ${dirWord} — Güven %${snap.assessment.confidence}.`
    );
  }

  if (!scan && snap.vetoes.length > 0 && !posReview) {
    summaryParts.push(`Uyarı: ${snap.vetoes[0]}`);
  } else if (!scan && !posReview && snap.tfSignals && snap.tfSignals.length >= 4) {
    const htfSat = snap.tfSignals.filter((t) => (t.tf === '1h' || t.tf === '4h' || t.tf === '1d') && t.signal === 'SAT').length;
    const htfAl = snap.tfSignals.filter((t) => (t.tf === '1h' || t.tf === '4h' || t.tf === '1d') && t.signal === 'AL').length;
    if (snap.plan.direction === 'LONG' && htfSat >= 2) {
      summaryParts.push('Not: Kısa vadede tepki görülse de üst zaman dilimleri (1s/4s/1g) düşüş eğiliminde.');
    } else if (snap.plan.direction === 'SHORT' && htfAl >= 2) {
      summaryParts.push('Not: Kısa vadede satış görülse de üst zaman dilimleri (1s/4s/1g) yükseliş eğiliminde.');
    }
  }

  return {
    snapshotId: snap.id,
    candidateId: topCand?.candidateId ?? null,
    decision,
    summaryTr: summaryParts.join(' ').slice(0, 1550),
    bullishEvidenceIds: bullishIds.length > 0 ? bullishIds : snap.evidence.slice(0, 2).map((e) => e.id),
    bearishEvidenceIds: bearishIds,
    conditionalTriggerTr: topCand ? topCand.plan.trigger : snap.plan.trigger,
    invalidationTr: topCand ? topCand.plan.invalidation : snap.plan.invalidation,
    alternativeScenarioTr:
      'Hızlı scalp işlemlerinde TP1 seviyesine ulaşınca kârın büyük kısmını alıp stop seviyesini girişe çekmek, ters harekette hemen çıkmak esastır.',
    limitations: [
      'Bu sıralama mevcut canlı piyasa verileri, formasyonlar ve göstergelerin güven skorunu yansıtır; kesin kazanç garantisi vermez.',
      ...(snap.missing.length > 0
        ? ['Bazı yardımcı piyasa verilerine şu an erişilemediği için mevcut olan net verilerle değerlendirme yapıldı.']
        : []),
    ],
  };
}

/**
 * Win-probability / success-rate claims in Turkish or English, in either order
 * ("%72 olasılık", "olasılığı %72", "başarı oranı %80", "72% chance", "kazanma ihtimali yüksek değil" is fine).
 */
export function hasProbabilityClaim(text: string): boolean {
  const word = '(olasılı[kğ]\\w*|ihtimal\\w*|kazanma\\w*|başarı\\w*|isabet\\w*|win\\s?rate|probability|chance)';
  const pct = '(%\\s?\\d{1,3}([.,]\\d+)?|\\d{1,3}([.,]\\d+)?\\s?%)';
  return new RegExp(`${pct}\\s*(lık|lik|luk|lük)?\\s*${word}`, 'i').test(text) || new RegExp(`${word}[^.%\\d]{0,24}${pct}`, 'i').test(text);
}

export function validateAndSanitizeNarrative(
  rawText: string,
  snap: DecisionSnapshot,
  fallbackNarrative: AiNarrative,
  expectedSymbol?: string | null,
  /** Everything the model was shown (dossier JSON). Price-like numbers in its text must come from here or the snapshot. */
  referenceText?: string
): { narrative: AiNarrative; rejectedReason: string | null } {
  try {
    const parsedJson = JSON.parse(rawText);
    const validated = AiNarrativeSchema.safeParse(parsedJson);
    if (!validated.success) {
      return { narrative: fallbackNarrative, rejectedReason: 'SCHEMA_INVALID' };
    }

    const n = validated.data;

    if (n.snapshotId !== snap.id) {
      return { narrative: fallbackNarrative, rejectedReason: 'SNAPSHOT_ID_MISMATCH' };
    }

    const hasHardBlock = snap.vetoes.length > 0 || snap.plan.direction === 'NO_TRADE';
    if (hasHardBlock && (n.decision === 'AL_ADAYI' || n.decision === 'SAT_ADAYI')) {
      return { narrative: fallbackNarrative, rejectedReason: 'VETO_CONFLICT' };
    }
    if (snap.plan.direction === 'SHORT' && n.decision === 'AL_ADAYI') {
      return { narrative: fallbackNarrative, rejectedReason: 'DIRECTION_CONFLICT' };
    }
    if (snap.plan.direction === 'LONG' && n.decision === 'SAT_ADAYI') {
      return { narrative: fallbackNarrative, rejectedReason: 'DIRECTION_CONFLICT' };
    }

    if (snap.plan.calibrationStatus === 'UNCALIBRATED') {
      const narrativeText = [n.summaryTr, n.conditionalTriggerTr, n.invalidationTr, n.alternativeScenarioTr].join(' ');
      if (hasProbabilityClaim(narrativeText)) {
        return { narrative: fallbackNarrative, rejectedReason: 'UNCALIBRATED_PROBABILITY_CLAIM' };
      }
    }

    // No fake numbers: every price-like number the model writes must exist in the data it was given
    const refs = collectReferenceNumbers(`${referenceText ?? ''} ${JSON.stringify(snap)}`);
    const grounding = checkNumericGrounding(
      [n.summaryTr, n.conditionalTriggerTr, n.invalidationTr, n.alternativeScenarioTr].join(' \n '),
      refs
    );
    if (!grounding.ok) {
      return { narrative: fallbackNarrative, rejectedReason: `UNGROUNDED_NUMBER: ${grounding.ungrounded.join(', ')}` };
    }

    if (expectedSymbol) {
      const base = expectedSymbol.replace(/USDT$/i, '').toUpperCase();
      const mentionsExpected = new RegExp(`\\b${base}(USDT)?\\b`, 'i').test(n.summaryTr);
      if (!mentionsExpected && /\b(BTC|ETH|SOL|BNB|XRP|ADA|AVAX|DOGE)USDT\b/i.test(n.summaryTr)) {
        return { narrative: fallbackNarrative, rejectedReason: 'WRONG_SYMBOL_MENTIONED' };
      }
    }

    const validIds = new Set(snap.evidence.map((e) => e.id));
    n.bullishEvidenceIds = n.bullishEvidenceIds.filter((id) => validIds.has(id));
    n.bearishEvidenceIds = n.bearishEvidenceIds.filter((id) => validIds.has(id));
    return { narrative: n, rejectedReason: null };
  } catch {
    return { narrative: fallbackNarrative, rejectedReason: 'JSON_PARSE_ERROR' };
  }
}

export async function executeCommanderQuery(params: {
  message: string;
  symbol?: string;
  activeSymbol?: string;
  explicitSymbol?: string;
  timeframe?: Timeframe;
  activeTimeframe?: Timeframe;
  explicitTimeframe?: Timeframe;
  explicitMarketType?: 'SPOT' | 'PERP_RESEARCH';
  mode?: ScanMode;
  positionId?: string;
  candidateId?: string;
  conversationId?: string;
  clientContext?: ClientEngineContext;
}): Promise<CommanderResponse> {
  const posInput = params.positionId ? getPosition(params.positionId) : undefined;
  const activeCal = getActiveCalibrationProfile();

  const resolved = resolveCommanderQuery({
    message: params.message,
    activeSymbol: params.activeSymbol || params.symbol,
    activeTimeframe: params.activeTimeframe || params.timeframe,
    explicitSymbol: params.explicitSymbol,
    explicitTimeframe: params.explicitTimeframe,
    explicitMarketType: params.explicitMarketType,
    positionId: params.positionId,
    positionSymbol: posInput?.symbol,
    positionMarketType: posInput?.marketType,
  });

  const sharedMacro = await getSharedMacroContext();

  let scan: ScanJobResult | null = null;
  const isScanIntent =
    resolved.scanRequested ||
    resolved.intent === 'SCALP' ||
    resolved.intent === 'DAY' ||
    resolved.intent === 'REVERSAL' ||
    resolved.intent === 'BREAKOUT' ||
    resolved.intent === 'SWING';

  if (isScanIntent && resolved.symbols.length === 0) {
    const scanMode: ScanMode =
      params.mode ||
      (resolved.intent === 'SCALP'
        ? 'SCALP'
        : resolved.intent === 'REVERSAL'
        ? 'REVERSAL'
        : resolved.intent === 'SWING'
        ? 'SWING'
        : 'DAY');
    scan = await runOpportunityScan(scanMode, 8, 10_000_000, resolved.marketType, activeCal.version);
  }

  let primarySymbol = resolved.primarySymbol;
  if (!primarySymbol) {
    primarySymbol = scan?.candidates[0]?.symbol || scan?.watchCandidates[0]?.symbol || 'BTCUSDT';
  }

  const snap = await buildDecisionSnapshot(
    primarySymbol,
    resolved.decisionTimeframe,
    resolved.marketType,
    sharedMacro,
    { isScalpScan: resolved.intent === 'SCALP', includeMultiTf: true }
  );

  // Enforce HTF & Active Chart Directional Consensus Guard on single-coin snapshot
  const htfTfs = (snap.tfSignals || []).filter((t) => t.tf === '1h' || t.tf === '4h' || t.tf === '1d');
  const htfSatCount = htfTfs.filter((t) => t.signal === 'SAT').length;
  const htfAlCount = htfTfs.filter((t) => t.signal === 'AL').length;

  const isSameSymbol = params.clientContext?.activeSymbol === snap.symbol;
  const isSameTimeframe = params.clientContext?.activeTimeframe === snap.timeframe;
  const isChartAlignedContext =
    isSameSymbol &&
    (isSameTimeframe ||
      (params.clientContext?.htfDir4H !== 'NÖTR' &&
        params.clientContext?.htfDir4H === params.clientContext?.htfDir1D));
  const chartStronglyBearish = Boolean(
    isChartAlignedContext &&
      (params.clientContext?.action === 'SAT' ||
        ((params.clientContext?.netDirectionalEdge ?? 0) <= -25 && params.clientContext?.htfDir4H === 'SAT'))
  );
  const chartStronglyBullish = Boolean(
    isChartAlignedContext &&
      (params.clientContext?.action === 'AL' ||
        ((params.clientContext?.netDirectionalEdge ?? 0) >= 25 && params.clientContext?.htfDir4H === 'AL'))
  );

  if (
    !scan &&
    snap.plan.direction === 'LONG' &&
    ((htfSatCount >= 2 && htfAlCount === 0) ||
      (sharedMacro.marketTone === 'RISK_OFF' && htfSatCount >= 2) ||
      chartStronglyBearish)
  ) {
    const vetoReason = chartStronglyBearish
      ? 'Canlı grafik katmanları ve üst zaman dilimi (4s/1g) SAT baskısı gösteriyor; çelişki nedeniyle AL yönü engellendi.'
      : 'Üst zaman dilimleri (1s/4s/1g) ve makro piyasa SAT (düşüş) eğiliminde olduğu için karşı yön AL engellendi.';
    if (!snap.vetoes.includes(vetoReason)) snap.vetoes.unshift(vetoReason);
    snap.classification = 'VETOED';
    snap.plan = {
      ...snap.plan,
      direction: 'NO_TRADE',
      entryLow: null,
      entryHigh: null,
      stop: null,
      tp1: null,
      tp2: null,
      tp3: null,
      trigger: 'Üst zaman dilimleri ve makro akış düşüş yönünde; teyit gelene kadar yeni AL açılmaması daha güvenli.',
    };
  } else if (
    !scan &&
    snap.plan.direction === 'SHORT' &&
    ((htfAlCount >= 2 && htfSatCount === 0) ||
      (sharedMacro.marketTone === 'RISK_ON' && htfAlCount >= 2) ||
      chartStronglyBullish)
  ) {
    const vetoReason = chartStronglyBullish
      ? 'Canlı grafik katmanları ve üst zaman dilimi (4s/1g) AL baskısı gösteriyor; çelişki nedeniyle SHORT yönü engellendi.'
      : 'Üst zaman dilimleri (1s/4s/1g) ve makro piyasa AL (yükseliş) eğiliminde olduğu için karşı yön SHORT engellendi.';
    if (!snap.vetoes.includes(vetoReason)) snap.vetoes.unshift(vetoReason);
    snap.classification = 'VETOED';
    snap.plan = {
      ...snap.plan,
      direction: 'NO_TRADE',
      entryLow: null,
      entryHigh: null,
      stop: null,
      tp1: null,
      tp2: null,
      tp3: null,
      trigger: 'Üst zaman dilimleri ve makro akış yükseliş yönünde; teyit gelene kadar yeni SHORT açılmaması daha güvenli.',
    };
  }

  let comparison: ComparisonItem[] | null = null;
  if (resolved.intent === 'COMPARE' && resolved.symbols.length >= 2) {
    const compareSyms = resolved.symbols.slice(0, 3);
    const compareSnaps = await Promise.all(
      compareSyms.map((s) =>
        s === snap.symbol
          ? Promise.resolve(snap)
          : buildDecisionSnapshot(s, resolved.decisionTimeframe, resolved.marketType, sharedMacro)
      )
    );
    comparison = compareSnaps.map((cs) => ({
      symbol: cs.symbol,
      price: cs.price,
      timeframe: cs.timeframe,
      classification: cs.classification,
      finalClass: cs.assessment.finalClass,
      unifiedScore: cs.assessment.unifiedScore,
      grossRR: cs.plan.grossRR,
      netRR: cs.plan.netRR,
      closedRvol: cs.closedRvol,
      vetoes: cs.vetoes,
    }));
  }

  const pos =
    posInput ||
    (resolved.intent === 'POSITION_REVIEW'
      ? listPositions().find((p) => p.symbol === snap.symbol && p.status === 'OPEN')
      : undefined);
  const posReview = pos ? reviewPositionWithSnapshot(pos, snap) : null;

  const agentReports = buildTwelveAgentReports(snap, scan, posReview, params.clientContext);
  const detNarrative = buildDeterministicNarrative(snap, scan, posReview, resolved.intent, comparison);
  const deterministicFallback = () => JSON.stringify(detNarrative);

  const mergedTemporal = params.clientContext?.temporalTopIndicators || snap.assessment.temporalTopIndicators || [];
  const mergedFormations =
    params.clientContext?.formations ||
    (snap.assessment.formations || []).map((f) => ({
      name: f.name,
      direction: (f.predictedDirection === 'YUKARI' ? 'AL' : f.predictedDirection === 'AŞAĞI' ? 'SAT' : 'NÖTR') as
        | 'AL'
        | 'SAT'
        | 'NÖTR',
      confidence: f.confidence,
    }));
  const mergedFibSummary = params.clientContext?.fibSummary || snap.assessment.fibAlignmentSummary || null;

  const compactDossier = {
    intent: resolved.intent,
    decisionTimeframe: resolved.decisionTimeframe,
    timeframeReason: resolved.timeframeReason,
    marketType: resolved.marketType,
    question: params.message.slice(0, 400),
    snapshotId: snap.id,
    symbol: snap.symbol,
    venue: snap.venue,
    price: snap.price,
    asOf: snap.asOf,
    classification: snap.classification,
    vetoes: snap.vetoes,
    utNadaraya: snap.utNadaraya,
    temporalLeaders: mergedTemporal.slice(0, 5),
    activeFormations: mergedFormations.slice(0, 4).map((f) => ({
      name: f.name,
      direction: f.direction,
      confidence: f.confidence,
    })),
    priceZoneSummary: mergedFibSummary,
    nqConsensus:
      params.clientContext?.nqSuiteSummary ||
      (snap.assessment.nqSuite
        ? `${snap.assessment.nqSuite.vectorTrend.currentPhase} (${snap.assessment.nqSuite.utFusionX.slowDir > 0 ? 'Yukarı yön' : 'Aşağı yön'})`
        : null),
    activeCalibration: {
      version: activeCal.version,
      source: activeCal.source,
      confidenceThreshold: activeCal.confidenceThreshold,
      learningCount: activeCal.learningCount,
    },
    macro: {
      fearGreedValue: snap.macroContext.fearGreedValue,
      fearGreedLabel: snap.macroContext.fearGreedLabel,
      btcDominancePct: snap.macroContext.btcDominancePct,
      marketTone: snap.macroContext.marketTone,
      horizons: {
        fourHour: snap.macroContext.horizons.fourHour?.direction,
        daily: snap.macroContext.horizons.daily.direction,
        weekly: snap.macroContext.horizons.weekly.direction,
        monthly: snap.macroContext.horizons.monthly.direction,
      },
    },
    evidence: snap.evidence.map((e) => ({
      id: e.id,
      metric: e.metric,
      value: e.value,
      direction: e.direction,
      interpretation: e.interpretation,
    })),
    plan: snap.plan,
    topScanCandidates: scan?.candidates.slice(0, 8).map((c, idx) => ({
      rank: idx + 1,
      symbol: c.symbol,
      price: c.price,
      direction: c.direction,
      confidence: c.confidence,
      score: c.unifiedScore,
      netRR: c.netRR,
      entryLow: c.plan.entryLow,
      entryHigh: c.plan.entryHigh,
      stop: c.plan.stop,
      tp1: c.plan.tp1,
      tp2: c.plan.tp2,
      topFormation: c.topFormation,
      indicatorSummaryTr: c.indicatorSummaryTr,
      macroAlignmentTr: c.macroAlignmentTr,
      scalpHoldTr: c.scalpHoldTr,
      reasons: c.reasons,
    })),
    watchScanCandidates: scan?.watchCandidates.slice(0, 6).map((c, idx) => ({
      rank: idx + 1,
      symbol: c.symbol,
      price: c.price,
      direction: c.direction,
      confidence: c.confidence,
      score: c.unifiedScore,
      netRR: c.netRR,
      entryLow: c.plan.entryLow,
      entryHigh: c.plan.entryHigh,
      stop: c.plan.stop,
      tp1: c.plan.tp1,
      tp2: c.plan.tp2,
      topFormation: c.topFormation,
      indicatorSummaryTr: c.indicatorSummaryTr,
      macroAlignmentTr: c.macroAlignmentTr,
      cautionNote: c.cautionNote,
    })),
    comparison,
    positionReview: posReview,
  };

  const aiResult = await routeFreeAiCall(
    {
      intent: resolved.intent,
      cacheKey: `cmd_v4_${resolved.intent}_${resolved.marketType}_${resolved.decisionTimeframe}_${snap.hash}_${scan?.jobId || 'single'}_${params.message.slice(0, 60)}`,
      cacheTtlMs: resolved.decisionTimeframe === '1m' || resolved.decisionTimeframe === '5m' ? 30_000 : 120_000,
      expectJson: true,
      messages: [
        { role: 'system', content: COMMANDER_SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(compactDossier) },
      ],
    },
    deterministicFallback
  );

  const { narrative } = validateAndSanitizeNarrative(
    aiResult.text,
    snap,
    detNarrative,
    resolved.primarySymbol,
    JSON.stringify(compactDossier)
  );

  // Enforce concise non-redundant summary on scans & long LLM paragraphs
  if (scan || /#1\s+[A-Z0-9]+/.test(narrative.summaryTr) || narrative.summaryTr.length > 240) {
    narrative.summaryTr = detNarrative.summaryTr;
  }

  const snapConfidence = Math.max(20, Math.min(96, Math.round(snap.assessment.confidence)));
  const snapRiskPct = Math.max(4, Math.min(95, 100 - snapConfidence));
  const snapEntryRef =
    snap.plan.entryLow && snap.plan.entryHigh
      ? (snap.plan.entryLow + snap.plan.entryHigh) / 2
      : snap.plan.entryLow || snap.price;
  const snapStopRiskPct =
    snapEntryRef > 0 && snap.plan.stop && snap.plan.stop > 0
      ? Number(((Math.abs(snapEntryRef - snap.plan.stop) / snapEntryRef) * 100).toFixed(2))
      : null;

  const learned = applyCommanderSearchLearning({
    message: params.message,
    symbol: snap.symbol,
    timeframe: snap.timeframe,
    snapshot: snap,
    clientContext: params.clientContext,
  });

  return {
    ok: true,
    intent: resolved.intent,
    timeframeReason: resolved.timeframeReason,
    decisionTimeframe: resolved.decisionTimeframe,
    triggerTimeframe: resolved.triggerTimeframe,
    htfTimeframes: resolved.htfTimeframes,
    marketType: resolved.marketType,
    snapshot: {
      id: snap.id,
      symbol: snap.symbol,
      venue: snap.venue,
      marketType: snap.marketType,
      timeframe: snap.timeframe,
      price: snap.price,
      change24hPct: snap.change24hPct,
      closedRvol: snap.closedRvol,
      openCandleRvolPreview: snap.openCandleRvolPreview,
      dataQualityScore: snap.dataQualityScore,
      classification: snap.classification,
      asOf: snap.asOf,
      expiresAt: snap.expiresAt,
      vetoes: snap.vetoes,
      evidence: snap.evidence,
      missing: snap.missing,
      plan: snap.plan,
      confidence: snapConfidence,
      riskPct: snapRiskPct,
      stopRiskPct: snapStopRiskPct,
      tfSignals: snap.tfSignals,
      derivatives: snap.derivatives,
      macroContext: snap.macroContext,
    },
    scan,
    comparison,
    agentReports,
    narrative,
    provider: {
      id: aiResult.providerId,
      label: aiResult.providerLabel,
      model: aiResult.model,
      usedFallback: aiResult.usedFallback,
      fallbackBadge: aiResult.fallbackBadge,
      cached: aiResult.cached,
      latencyMs: aiResult.latencyMs,
    },
    calibrationUpdate: {
      version: learned.profile.version,
      learningCount: learned.profile.learningCount,
      source: learned.profile.source,
      confidenceThreshold: learned.profile.confidenceThreshold,
      weights: learned.profile.weights,
      indicatorParams: learned.profile.indicatorParams,
      noteTr: learned.noteTr,
    },
    paperOnly: true,
  };
}
