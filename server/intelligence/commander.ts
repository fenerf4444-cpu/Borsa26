import { AiNarrative, AiNarrativeSchema, DecisionClass } from '../ai/schemas';
import { routeFreeAiCall } from '../ai/router';
import { buildDecisionSnapshot, DecisionSnapshot } from './snapshot';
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

const COMMANDER_SYSTEM_PROMPT = `Sen KOMUTAN, günlük konuşma dilinde net ve güvenilir piyasa rehberisin.
Kullanıcıların teknik analiz bilmediğini varsay.
ASLA teknik terim veya kısaltma kullanma (örneğin RSI, ADX, RVOL, CVD, MACD, bps, Funding Z, OI, OOS, Brüt/Net R:R, Snapshot, Rejim, Diverjans, Likidite, Volatilite kelimelerini YAZMA).
Bunun yerine herkesin hemen anlayacağı sade Türkçe kullan:
- "alıcılar güçlü / satıcılar baskın / fiyat kararsız"
- "işlem hacmi yüksek / düşük"
- "olası kazanç, göze alınan riskin X katı"
- "koruma sınırı / hedef bölge"
Sadece verilen güncel verilere dayan; bilmediğin fiyatı veya garantiyi uydurma. 'Kesin kazanır', 'garanti' deme ve olasılık yüzdesi uydurma.
Güvenlik engeli (veto) varsa ASLA "AL_ADAYI" seçme; "NO_TRADE" veya "TAKIP" / "BEKLE" seç.
Yanıtını SADECE şu JSON şemasında döndür:
{
  "snapshotId": "string",
  "candidateId": "string|null",
  "decision": "AL_ADAYI|TAKIP|BEKLE|POZISYONU_KORU_ADAYI|KAR_ALMA_ADAYI|RISK_AZALTMA_ADAYI|CIKIS_ADAYI|NO_TRADE|RESEARCH",
  "summaryTr": "string (sade, günlük Türkçe ile net karar özeti; teknik terim kullanma)",
  "bullishEvidenceIds": ["ev_..."],
  "bearishEvidenceIds": ["ev_..."],
  "conditionalTriggerTr": "string (sade Türkçe ile hangi şart gerçekleşirse harekete geçileceği)",
  "invalidationTr": "string (sade Türkçe ile fikrin ne zaman iptal olacağı)",
  "alternativeScenarioTr": "string (sade Türkçe ile alternatif güvenli plan)",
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
      verdict: scan ? `${scan.passedCount} UYGUN` : 'TEK COİN',
      detail: scan
        ? `Yüksek hacimli ${scan.evaluatedCount} coin tarandı; ${scan.passedCount} uygun aday bulundu.`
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
  const topCand = scan?.candidates[0];
  const coinName = snap.symbol.replace('USDT', '');

  let decision: DecisionClass = 'BEKLE';
  if (posReview) {
    decision = posReview.recommendation;
  } else if (intent === 'MARKET_REGIME' || intent === 'CALIBRATION' || intent === 'EXPLAIN') {
    decision = 'RESEARCH';
  } else if (snap.vetoes.length > 0 || snap.plan.direction === 'NO_TRADE') {
    decision = 'NO_TRADE';
  } else if (snap.classification === 'WATCH') {
    decision = 'TAKIP';
  } else if (snap.assessment.finalClass === 'AL' || snap.assessment.finalClass === 'GÜÇLÜ AL') {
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
    summaryParts.push(`Piyasadaki yüksek hacimli ${scan.evaluatedCount} coin tek tek incelendi.`);
    if (topCand) {
      summaryParts.push(
        `Şu an en düzenli duran aday ${topCand.symbol.replace('USDT', '')} (fiyat ${formatPriceSimple(topCand.price)}, uyum puanı ${topCand.unifiedScore}/100${
          topCand.netRR ? `, olası kazanç riskin ${topCand.netRR} katı` : ''
        }).`
      );
    } else if (scan.noTradeMessage) {
      summaryParts.push(scan.noTradeMessage);
    }
  } else {
    const dirWord =
      snap.plan.direction === 'LONG'
        ? 'yükseliş yönlü izlemeye uygun'
        : snap.plan.direction === 'SHORT'
        ? 'düşüş yönlü riskli bölgede'
        : 'şu an yeni giriş için uygun değil';
    summaryParts.push(
      `${coinName} güncel fiyatı ${formatPriceSimple(snap.price)}. Yapılan çok katmanlı incelemede durum "${dirWord}" görünüyor (uyum puanı ${snap.assessment.unifiedScore}/100).`
    );
    if (snap.plan.direction !== 'NO_TRADE' && snap.plan.netRR) {
      summaryParts.push(
        `Örnek planda masraflar çıktıktan sonraki kazanç beklentisi, göze alınan riskin ${snap.plan.netRR} katı.`
      );
    }
    const topForm = snap.assessment.formations?.[0];
    if (topForm) {
      summaryParts.push(
        `Grafik yapısında ${topForm.predictedDirection === 'YUKARI' ? 'yükseliş' : topForm.predictedDirection === 'AŞAĞI' ? 'düşüş' : 'denge'} işaret eden bir fiyat şekli oluşmuş.`
      );
    }
  }

  if (snap.vetoes.length > 0 && !posReview) {
    summaryParts.push(`Önemli uyarı: ${snap.vetoes[0]}`);
  }

  return {
    snapshotId: snap.id,
    candidateId: topCand?.candidateId ?? null,
    decision,
    summaryTr: summaryParts.join(' ').slice(0, 1550),
    bullishEvidenceIds: bullishIds.length > 0 ? bullishIds : snap.evidence.slice(0, 2).map((e) => e.id),
    bearishEvidenceIds: bearishIds,
    conditionalTriggerTr: snap.plan.trigger,
    invalidationTr: snap.plan.invalidation,
    alternativeScenarioTr:
      'Beklediğin fiyat tepkisi netleşmezse veya piyasa aniden sertleşirse işlem açmadan beklemek en güvenli seçenektir.',
    limitations: [
      'Bu değerlendirme yalnızca bilgilendirme amaçlıdır; hiçbir gösterge kesin kazanç garantisi vermez.',
      ...(snap.missing.length > 0
        ? ['Bazı yardımcı piyasa verilerine şu an erişilemediği için mevcut olan net verilerle karar verildi.']
        : []),
    ],
  };
}

export function validateAndSanitizeNarrative(
  rawText: string,
  snap: DecisionSnapshot,
  fallbackNarrative: AiNarrative,
  expectedSymbol?: string | null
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
    if (hasHardBlock && n.decision === 'AL_ADAYI') {
      return { narrative: fallbackNarrative, rejectedReason: 'VETO_CONFLICT' };
    }

    if (snap.plan.calibrationStatus === 'UNCALIBRATED' && /%\d+\s*(olasılık|ihtimal|kazanma)/i.test(n.summaryTr)) {
      return { narrative: fallbackNarrative, rejectedReason: 'UNCALIBRATED_PROBABILITY_CLAIM' };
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
    scan = await runOpportunityScan(scanMode, 5, 10_000_000, resolved.marketType, activeCal.version);
  }

  let primarySymbol = resolved.primarySymbol;
  if (!primarySymbol) {
    primarySymbol = scan?.candidates[0]?.symbol || scan?.watchCandidates[0]?.symbol || 'BTCUSDT';
  }

  const snap = await buildDecisionSnapshot(
    primarySymbol,
    resolved.decisionTimeframe,
    resolved.marketType,
    sharedMacro
  );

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
    topScanCandidates: scan?.candidates.slice(0, 3).map((c) => ({
      symbol: c.symbol,
      price: c.price,
      direction: c.direction,
      score: c.unifiedScore,
      netRR: c.netRR,
      reasons: c.reasons,
    })),
    comparison,
    positionReview: posReview,
  };

  const aiResult = await routeFreeAiCall(
    {
      intent: resolved.intent,
      cacheKey: `cmd_v3_${resolved.intent}_${resolved.marketType}_${resolved.decisionTimeframe}_${snap.hash}_${params.message.slice(0, 60)}`,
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
    resolved.primarySymbol
  );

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
