import { AiNarrative, AiNarrativeSchema, CommanderIntent, DecisionClass } from '../ai/schemas';
import { routeFreeAiCall } from '../ai/router';
import { buildDecisionSnapshot, DecisionSnapshot } from './snapshot';
import { runOpportunityScan, ScanJobResult, ScanMode } from './scanner';
import { getPosition, listPositions, reviewPositionWithSnapshot } from './positions';
import { Timeframe } from '../../src/types/nexus';

const COMMANDER_SYSTEM_PROMPT = `Sen NEXUS AI COMMANDER, Türkçe konuşan, kanıta dayalı kripto piyasa araştırma ve risk asistanısın.
Kullanıcıya genel ifadelerle zaman kaybettirme. Önce sonuç, sonra kanıt, sonra uygulanabilir koşullu senaryo ver.
Sadece sana verilen güncel, zaman damgalı NEXUS verilerini kullan. Bilmediğin fiyatı, indikatörü, makro veriyi, olasılığı veya geçmiş sonucu uydurma. Eksik veriyi eksik olarak söyle.
Aleyhte kanıtları ve hangi durumda fikrinin geçersiz olacağını açıkça belirt.
'Kesin kazanır', 'garanti', 'zarar etmez' deme. Kalibre olasılık yoksa yüzde verme.
Risk vetosunu aşma. Veto varsa NO_TRADE veya WATCH/RESEARCH dışında giriş sonucu verme.
Zarar eden pozisyon için sırf başa başa dönmek amacıyla stopu uzaklaştırmayı veya plansız eklemeyi önerme.
Yanıtını STRICT JSON olarak döndür:
{
  "snapshotId": "string",
  "candidateId": "string|null",
  "decision": "AL_ADAYI|TAKIP|BEKLE|POZISYONU_KORU_ADAYI|KAR_ALMA_ADAYI|RISK_AZALTMA_ADAYI|CIKIS_ADAYI|NO_TRADE|RESEARCH",
  "summaryTr": "string (kısa, net, kanıtlı Türkçe özet)",
  "bullishEvidenceIds": ["ev_..."],
  "bearishEvidenceIds": ["ev_..."],
  "conditionalTriggerTr": "string",
  "invalidationTr": "string",
  "alternativeScenarioTr": "string",
  "limitations": ["string"]
}`;

export interface AgentReportItem {
  agent: string;
  role: string;
  verdict: string;
  detail: string;
}

export interface CommanderResponse {
  ok: true;
  intent: CommanderIntent;
  snapshot: {
    id: string;
    symbol: string;
    timeframe: Timeframe;
    price: number;
    asOf: string;
    expiresAt: string;
    vetoes: string[];
    evidence: DecisionSnapshot['evidence'];
    missing: string[];
    plan: DecisionSnapshot['plan'];
  };
  scan: ScanJobResult | null;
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
  paperOnly: true;
}

export function classifyCommanderIntent(message: string, hasPositionId: boolean): CommanderIntent {
  const m = message.toLowerCase();
  if (hasPositionId || /aldım|tutmalı|pozisyon|stop.*değiştir|kâr.*koru|kar.*koru/.test(m)) {
    return 'POSITION_REVIEW';
  }
  if (/scalp|dakika|kısa vade/.test(m)) return 'SCALP_SCAN';
  if (/dip|kırılım|kirilim|en yüksek|fırsat|firsat|takip|hangi coin/.test(m)) return 'RANK_OPPORTUNITIES';
  if (/altcoin sezonu|piyasa|likidite tuzağı|sert düşüş|makro/.test(m)) return 'MARKET_REGIME';
  if (/giriş|giris|bekleyeyim|şimdi al|alınır mı|alinir mi|trend bozuldu/.test(m)) return 'SYMBOL_REVIEW';
  if (/neden|açıkla|acikla|indikatör/.test(m)) return 'EXPLAIN_SIGNAL';
  if (/kalibrasyon|başarı|basari|son 30 gün/.test(m)) return 'CALIBRATION_REVIEW';
  return 'SYMBOL_REVIEW';
}

function extractSymbolFromMessage(message: string, fallbackSymbol: string): string {
  const match = message.toUpperCase().match(/\b([A-Z]{2,8})(USDT)?\b/g);
  const stopWords = new Set(['AI', 'AL', 'SAT', 'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'AVAX', 'DOGE', 'LINK', 'SUI', 'TON', 'ARB', 'OP']);
  if (match) {
    for (const token of match) {
      const clean = token.endsWith('USDT') ? token : `${token}USDT`;
      if (stopWords.has(token) || token.endsWith('USDT')) {
        return clean;
      }
    }
  }
  return fallbackSymbol || 'BTCUSDT';
}

function buildTwelveAgentReports(
  snap: DecisionSnapshot,
  scan: ScanJobResult | null,
  posReview: ReturnType<typeof reviewPositionWithSnapshot> | null
): AgentReportItem[] {
  const a = snap.assessment;
  const km = a.keyMetrics;
  return [
    {
      agent: 'Data Guardian',
      role: 'Veri Tazeliği & Bütünlük',
      verdict: snap.vetoes.some((v) => v.includes('STALE') || v.includes('SPREAD')) ? 'UYARI' : 'TEMİZ',
      detail: `Kalite ${(snap.dataQualityScore * 100).toFixed(0)}%, Spread=${snap.spreadBps ?? '—'} bps, Eksik=${snap.missing.join(', ') || 'Yok'}`,
    },
    {
      agent: 'Macro Strategist',
      role: 'Makro Rejim & Rotasyon',
      verdict: snap.evidence.find((e) => e.id === 'ev_macro')?.value ? String(snap.evidence.find((e) => e.id === 'ev_macro')?.value) : 'VERİ SINIRLI',
      detail: 'Korku/Açgözlülük ve piyasa risk iştahı izleniyor.',
    },
    {
      agent: 'Universe Hunter',
      role: 'Likit Evren Taraması',
      verdict: scan ? `${scan.passedCount}/${scan.evaluatedCount} ADAY` : 'TEK SEMBOL',
      detail: scan ? `${scan.scannedUniverseCount} USDT pariteden en likit ${scan.evaluatedCount} aday tarandı.` : `${snap.symbol} odak analizi.`,
    },
    {
      agent: 'Trend Architect',
      role: 'VectorTrend / UT / Kernel',
      verdict: `${a.supertrendSignal?.direction || 'NÖTR'} / ${a.utBotSignal?.direction || 'NÖTR'}`,
      detail: `Rejim: ${a.regime}, Unified Skor: ${a.unifiedScore}/100`,
    },
    {
      agent: 'Reversal Specialist',
      role: 'Dip/Tepe & Diverjans',
      detail: `5P Diverjans: ${km?.rsiDivergence5P?.detail || 'Belirgin uyumsuzluk yok'}`,
      verdict: km?.rsiDivergence5P?.type || 'NÖTR',
    },
    {
      agent: 'Flow & Derivatives',
      role: 'RVOL, Funding & OI',
      verdict: `RVOL ${km?.rvol ?? '—'}x`,
      detail: String(snap.evidence.find((e) => e.id === 'ev_flow')?.value || 'Türev verisi kısıtlı'),
    },
    {
      agent: 'Execution Researcher',
      role: 'Giriş, SL, TP & Maliyet',
      verdict: snap.plan.direction,
      detail: `Net R/R: ${snap.plan.netRR ?? '—'} | ${snap.plan.costBreakdown}`,
    },
    {
      agent: 'Quant Validator',
      role: 'Olasılık & Kalibrasyon',
      verdict: snap.plan.probabilityInterval ? 'KALİBRE' : 'KALİBRASYON YOK',
      detail: 'Ham indikatör skoru olasılık değildir; kalibre örneklem yoksa WATCH/RESEARCH uygulanır.',
    },
    {
      agent: 'Portfolio Risk Officer',
      role: 'Nihai Veto Otoritesi',
      verdict: snap.vetoes.length > 0 ? `VETO (${snap.vetoes.length})` : 'ONAYLI',
      detail: snap.vetoes.join(' | ') || 'Hard veto tetiklenmedi.',
    },
    {
      agent: 'Position Mentor',
      role: 'Açık Pozisyon Yönetimi',
      verdict: posReview ? posReview.recommendation : 'POZİSYON SEÇİLMEDİ',
      detail: posReview ? `${posReview.explanation} (PnL: $${posReview.unrealizedPnlUsdt})` : 'Açık pozisyon bağlamı yok.',
    },
    {
      agent: 'Red Team Critic',
      role: 'Karşıt Kanıt & İptal',
      verdict: `${(a.votes || []).filter((v) => v.vote !== 'NÖTR').length} OY`,
      detail: (a.votes || []).filter((v) => v.vote === 'SAT').slice(0, 2).map((v) => v.name).join(', ') || 'Belirgin karşıt sinyal yok; yine de stop disiplini zorunludur.',
    },
    {
      agent: 'Commander',
      role: 'Karar Orkestratörü',
      verdict: snap.plan.direction === 'NO_TRADE' ? 'BEKLE / NO_TRADE' : a.finalClass,
      detail: `Snapshot ${snap.id} üzerinden kanıta dayalı sentez.`,
    },
  ];
}

function buildDeterministicNarrative(
  snap: DecisionSnapshot,
  scan: ScanJobResult | null,
  posReview: ReturnType<typeof reviewPositionWithSnapshot> | null
): AiNarrative {
  const validEvidenceIds = snap.evidence.map((e) => e.id);
  const topCand = scan?.candidates[0];

  let decision: DecisionClass = 'BEKLE';
  if (posReview) {
    decision = posReview.recommendation;
  } else if (snap.vetoes.length > 0 || snap.plan.direction === 'NO_TRADE') {
    decision = 'NO_TRADE';
  } else if (snap.assessment.finalClass === 'AL' || snap.assessment.finalClass === 'GÜÇLÜ AL') {
    decision = 'AL_ADAYI';
  } else {
    decision = 'TAKIP';
  }

  const summaryParts: string[] = [];
  if (posReview) {
    summaryParts.push(`${posReview.symbol} pozisyonu için güncel fiyat $${posReview.currentPrice} (Açık PnL: $${posReview.unrealizedPnlUsdt}, %${posReview.pnlPct}). ${posReview.explanation}`);
  } else if (scan) {
    summaryParts.push(
      `${scan.mode} taramasında ${scan.scannedUniverseCount} likit parite içinden ${scan.evaluatedCount} aday değerlendirildi; tüm kapıları geçen ${scan.passedCount} işlem adayı bulundu.`
    );
    if (topCand) {
      summaryParts.push(
        `En yüksek risk ayarlı aday: ${topCand.symbol} ($${topCand.price}, Karar: ${topCand.finalClass}, Skor: ${topCand.unifiedScore}/100, Net R/R: ${topCand.netRR ?? '—'}).`
      );
    }
  } else {
    summaryParts.push(
      `${snap.symbol} (${snap.timeframe}) güncel fiyatı $${snap.price}. NEXUS motoru: ${snap.assessment.finalClass} (Skor ${snap.assessment.unifiedScore}/100, Rejim ${snap.assessment.regime}).`
    );
  }

  if (snap.vetoes.length > 0) {
    summaryParts.push(`Risk/Veri Vetosu aktif: ${snap.vetoes[0]}. Bu nedenle yeni giriş önerilmiyor.`);
  }

  return {
    snapshotId: snap.id,
    candidateId: topCand?.candidateId ?? null,
    decision,
    summaryTr: summaryParts.join(' ').slice(0, 1550),
    bullishEvidenceIds: validEvidenceIds.slice(0, 3),
    bearishEvidenceIds: validEvidenceIds.slice(3, 5),
    conditionalTriggerTr: snap.plan.trigger,
    invalidationTr: snap.plan.invalidation,
    alternativeScenarioTr:
      snap.assessment.riskNote ||
      'Kapanmış mum teyidi gelmezse veya spread/volatilite artarsa işlem açmadan beklemede kalın.',
    limitations: [
      'Bu analiz kişisel araştırma ve paper planlama amaçlıdır; kesin kazanç garantisi vermez.',
      ...(snap.missing.length > 0 ? [`Eksik veri alanları: ${snap.missing.join(', ')}`] : []),
    ],
  };
}

export async function executeCommanderQuery(params: {
  message: string;
  symbol?: string;
  timeframe?: Timeframe;
  mode?: ScanMode;
  positionId?: string;
}): Promise<CommanderResponse> {
  const intent = classifyCommanderIntent(params.message, Boolean(params.positionId));
  const targetSymbol = extractSymbolFromMessage(params.message, params.symbol || 'BTCUSDT');
  const tf: Timeframe =
    params.timeframe ||
    (intent === 'SCALP_SCAN' ? '5m' : intent === 'MARKET_REGIME' ? '4h' : '1h');

  let scan: ScanJobResult | null = null;
  if (intent === 'SCALP_SCAN' || intent === 'RANK_OPPORTUNITIES') {
    const scanMode: ScanMode =
      params.mode || (intent === 'SCALP_SCAN' ? 'SCALP' : /dip|kırılım/.test(params.message.toLowerCase()) ? 'REVERSAL' : 'DAY');
    scan = await runOpportunityScan(scanMode, 5, 10_000_000);
  }

  const snapSymbol = scan?.candidates[0]?.symbol || targetSymbol;
  const snap = await buildDecisionSnapshot(snapSymbol, tf, 'PERP_RESEARCH');

  const pos = params.positionId
    ? getPosition(params.positionId)
    : intent === 'POSITION_REVIEW'
    ? listPositions().find((p) => p.symbol === snapSymbol && p.status === 'OPEN')
    : undefined;
  const posReview = pos ? reviewPositionWithSnapshot(pos, snap) : null;

  const agentReports = buildTwelveAgentReports(snap, scan, posReview);
  const deterministicFallback = () => JSON.stringify(buildDeterministicNarrative(snap, scan, posReview));

  const compactDossier = {
    intent,
    question: params.message.slice(0, 400),
    snapshotId: snap.id,
    symbol: snap.symbol,
    timeframe: snap.timeframe,
    price: snap.price,
    asOf: snap.asOf,
    vetoes: snap.vetoes,
    evidence: snap.evidence,
    plan: snap.plan,
    topScanCandidates: scan?.candidates.slice(0, 3).map((c) => ({
      symbol: c.symbol,
      price: c.price,
      direction: c.direction,
      finalClass: c.finalClass,
      score: c.unifiedScore,
      netRR: c.netRR,
      vetoes: c.vetoes,
    })),
    positionReview: posReview,
  };

  const aiResult = await routeFreeAiCall(
    {
      intent,
      cacheKey: `cmd_${intent}_${snap.hash}_${params.message.slice(0, 60)}`,
      cacheTtlMs: tf === '1m' || tf === '5m' ? 30_000 : 120_000,
      expectJson: true,
      messages: [
        { role: 'system', content: COMMANDER_SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(compactDossier) },
      ],
    },
    deterministicFallback
  );

  let narrative: AiNarrative;
  try {
    const parsedJson = JSON.parse(aiResult.text);
    const validated = AiNarrativeSchema.safeParse(parsedJson);
    if (validated.success) {
      narrative = validated.data;
      // Enforce Risk Officer veto: LLM cannot output AL_ADAYI when hard vetoes exist
      if ((snap.vetoes.length > 0 || snap.plan.direction === 'NO_TRADE') && narrative.decision === 'AL_ADAYI') {
        narrative.decision = 'NO_TRADE';
      }
      // Enforce valid snapshotId & evidenceIds
      narrative.snapshotId = snap.id;
      const validIds = new Set(snap.evidence.map((e) => e.id));
      narrative.bullishEvidenceIds = narrative.bullishEvidenceIds.filter((id) => validIds.has(id));
      narrative.bearishEvidenceIds = narrative.bearishEvidenceIds.filter((id) => validIds.has(id));
    } else {
      narrative = buildDeterministicNarrative(snap, scan, posReview);
    }
  } catch {
    narrative = buildDeterministicNarrative(snap, scan, posReview);
  }

  return {
    ok: true,
    intent,
    snapshot: {
      id: snap.id,
      symbol: snap.symbol,
      timeframe: snap.timeframe,
      price: snap.price,
      asOf: snap.asOf,
      expiresAt: snap.expiresAt,
      vetoes: snap.vetoes,
      evidence: snap.evidence,
      missing: snap.missing,
      plan: snap.plan,
    },
    scan,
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
    paperOnly: true,
  };
}
