import { AiNarrative, AiNarrativeSchema, DecisionClass } from '../ai/schemas';
import { routeFreeAiCall } from '../ai/router';
import { buildDecisionSnapshot, DecisionSnapshot } from './snapshot';
import { runOpportunityScan, ScanJobResult, ScanMode } from './scanner';
import { getPosition, listPositions, reviewPositionWithSnapshot } from './positions';
import { resolveCommanderQuery, V2Intent } from './intent';
import { getSharedMacroContext, SharedMacroContext } from './marketContext';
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
  paperOnly: true;
}

function buildTwelveAgentReports(
  snap: DecisionSnapshot,
  scan: ScanJobResult | null,
  posReview: ReturnType<typeof reviewPositionWithSnapshot> | null
): AgentReportItem[] {
  const a = snap.assessment;
  const km = a.keyMetrics;
  const byFamily = (fam: DecisionSnapshot['evidence'][number]['family']) =>
    snap.evidence.find((e) => e.family === fam);

  const macroEv = byFamily('Macro');
  const derivEv = byFamily('Derivatives');
  const flowEv = byFamily('Flow');
  const quantEv = byFamily('Quant');
  const m = snap.macroContext;

  return [
    {
      agent: 'Data Guardian',
      role: 'Veri Tazeliği & Bütünlük',
      verdict: snap.vetoes.some((v) => v.includes('STALE') || v.includes('SPREAD') || v.includes('EKSİK'))
        ? 'UYARI'
        : 'TEMİZ',
      detail: `Kalite ${(snap.dataQualityScore * 100).toFixed(0)}%, Venue=${snap.venue}, Spread=${
        snap.spreadBps !== null ? `${snap.spreadBps} bps` : 'MISSING'
      }, Eksik=${snap.missing.join(', ') || 'Yok'}`,
    },
    {
      agent: 'Macro Strategist',
      role: 'Makro Rejim & Rotasyon',
      verdict: `${m.marketTone} / ${m.rotationState}`,
      detail: `${macroEv?.interpretation || 'Makro veri sınırlı.'} | BTC.D=${
        m.btcDominancePct !== null ? `${m.btcDominancePct}%` : 'MISSING'
      }, BTCDOM=${m.btcDomFuturesIndex ?? 'MISSING'}, 1W=${m.horizons.weekly.direction}, 1M=${m.horizons.monthly.direction}`,
    },
    {
      agent: 'Universe Hunter',
      role: 'Kademeli Evren Taraması',
      verdict: scan ? `${scan.passedCount} ADAY / ${scan.watchCount} İZLEME` : 'TEK SEMBOL',
      detail: scan
        ? `${scan.universeTotalCount} USDT pariteden ${scan.evaluatedCount} kısa liste tarandı (Hata: ${scan.errorCount}, Veto: ${scan.vetoedCount}).`
        : `${snap.symbol} (${snap.marketType}) odak analizi.`,
    },
    {
      agent: 'Trend Architect',
      role: 'VectorTrend / UT / Kernel',
      verdict: `${a.supertrendSignal?.direction || 'NÖTR'} / ${a.utBotSignal?.direction || 'NÖTR'}`,
      detail: `Rejim: ${a.regime}, Unified Skor: ${a.unifiedScore}/100, TF: ${snap.timeframe}`,
    },
    {
      agent: 'Reversal Specialist',
      role: 'Dip/Tepe & Diverjans',
      verdict: km?.rsiDivergence5P?.type || 'NÖTR',
      detail: `5P Diverjans: ${km?.rsiDivergence5P?.detail || 'Belirgin uyumsuzluk yok'}`,
    },
    {
      agent: 'Flow & Derivatives',
      role: 'Kapalı RVOL, Funding Z & OI',
      verdict: `Kapalı RVOL ${snap.closedRvol !== null ? `${snap.closedRvol}x` : 'MISSING'}`,
      detail: `${flowEv?.interpretation || ''} | ${derivEv?.interpretation || 'Türev verisi eksik'}`,
    },
    {
      agent: 'Execution Researcher',
      role: 'Giriş, SL, TP & Maliyet',
      verdict: snap.plan.direction,
      detail: `Brüt R/R: ${snap.plan.grossRR ?? '—'} | Net R/R: ${snap.plan.netRR ?? '—'} | ${snap.plan.costBreakdown}`,
    },
    {
      agent: 'Quant Validator',
      role: 'Olasılık & Kalibrasyon',
      verdict: snap.plan.calibrationStatus === 'CALIBRATED' ? 'KALİBRE' : 'KALİBRASYON YOK',
      detail: quantEv?.interpretation || 'OOS kalibrasyon örneklemi yok; EV/olasılık gizlendi.',
    },
    {
      agent: 'Portfolio Risk Officer',
      role: 'Nihai Veto Otoritesi',
      verdict: snap.vetoes.length > 0 ? `VETO (${snap.vetoes.length})` : snap.classification,
      detail: snap.vetoes.join(' | ') || 'Hard veto tetiklenmedi.',
    },
    {
      agent: 'Position Mentor',
      role: 'Açık Pozisyon Yönetimi',
      verdict: posReview ? posReview.recommendation : 'POZİSYON SEÇİLMEDİ',
      detail: posReview
        ? `${posReview.explanation} (PnL: $${posReview.unrealizedPnlUsdt})`
        : 'Açık pozisyon bağlamı yok.',
    },
    {
      agent: 'Red Team Critic',
      role: 'Karşıt Kanıt & İptal',
      verdict: `${(a.votes || []).filter((v) => v.vote === 'SAT').length} KARŞI OY`,
      detail:
        (a.votes || [])
          .filter((v) => v.vote === 'SAT')
          .slice(0, 3)
          .map((v) => v.name)
          .join(', ') || 'Belirgin karşıt indikatör oyu yok; yine de geçersizlik koşulu izlenmeli.',
    },
    {
      agent: 'Commander',
      role: 'Karar Orkestratörü',
      verdict: snap.plan.direction === 'NO_TRADE' ? 'BEKLE / NO_TRADE' : `${snap.classification} (${a.finalClass})`,
      detail: `Snapshot ${snap.id} | ${snap.timeframe} | ${snap.venue}`,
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
    summaryParts.push(
      `${posReview.symbol} pozisyonu (${snap.venue}, ${snap.timeframe}) güncel fiyat $${posReview.currentPrice} (Açık PnL: $${posReview.unrealizedPnlUsdt}, %${posReview.pnlPct}). ${posReview.explanation}`
    );
  } else if (intent === 'MARKET_REGIME') {
    const m = snap.macroContext;
    summaryParts.push(
      `Piyasa Rejimi (${m.marketTone} / ${m.rotationState}): F&G=${m.fearGreedValue ?? 'MISSING'} (${m.fearGreedLabel}), BTC.D=${
        m.btcDominancePct !== null ? `${m.btcDominancePct}%` : 'MISSING'
      }, BTCDOM Vadeli Endeks=${m.btcDomFuturesIndex ?? 'MISSING'}, ETH/BTC=${m.ethBtcPrice ?? 'MISSING'} (7g %${
        m.ethBtcChange7dPct ?? '—'
      }).`
    );
    summaryParts.push(
      `BTC Çoklu Ufuk: 1G=${m.horizons.daily.direction} (%${m.horizons.daily.returnPct ?? '—'}), 1H=${
        m.horizons.weekly.direction
      } (%${m.horizons.weekly.returnPct ?? '—'}), 1A=${m.horizons.monthly.direction} (${m.horizons.monthly.status}).`
    );
  } else if (intent === 'COMPARE' && comparison && comparison.length >= 2) {
    const lines = comparison.map(
      (c) =>
        `${c.symbol}: $${c.price} | ${c.finalClass} (${c.unifiedScore}/100) | Net R/R: ${c.netRR ?? '—'} | RVOL: ${
          c.closedRvol !== null ? `${c.closedRvol}x` : 'MISSING'
        } | Durum: ${c.classification}`
    );
    summaryParts.push(`Karşılaştırma (${snap.timeframe}): ${lines.join(' vs ')}.`);
  } else if (scan) {
    summaryParts.push(
      `${scan.mode} (${scan.timeframe}, ${scan.marketType}) taramasında ${scan.universeTotalCount} likit pariteden ${scan.evaluatedCount} aday değerlendirildi: ${scan.passedCount} aday, ${scan.watchCount} izleme, ${scan.vetoedCount} veto (hata: ${scan.errorCount}).`
    );
    if (topCand) {
      summaryParts.push(
        `En güçlü araştırma adayı: ${topCand.symbol} ($${topCand.price}, ${topCand.finalClass}, Skor ${topCand.unifiedScore}/100, Brüt R/R ${
          topCand.grossRR ?? '—'
        }, Net R/R ${topCand.netRR ?? '—'}, Kapalı RVOL ${topCand.closedRvol ?? '—'}x).`
      );
    } else if (scan.noTradeMessage) {
      summaryParts.push(scan.noTradeMessage);
    }
  } else {
    summaryParts.push(
      `${snap.symbol} (${snap.venue}, ${snap.timeframe}) güncel fiyatı $${snap.price}. NEXUS: ${snap.assessment.finalClass} (Skor ${snap.assessment.unifiedScore}/100, Rejim ${snap.assessment.regime}, Sınıf ${snap.classification}). Kapalı RVOL=${
        snap.closedRvol !== null ? `${snap.closedRvol}x` : 'MISSING'
      }, Brüt R/R=${snap.plan.grossRR ?? '—'}, Net R/R=${snap.plan.netRR ?? '—'}.`
    );
  }

  if (snap.vetoes.length > 0) {
    summaryParts.push(`Aktif Veto: ${snap.vetoes[0]}. Yeni giriş önerilmiyor.`);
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
      snap.assessment.riskNote ||
      'Kapanmış mum teyidi gelmezse veya spread/volatilite artarsa işlem açmadan beklemede kalın.',
    limitations: [
      'Bu analiz kişisel araştırma ve paper planlama amaçlıdır; kesin kazanç garantisi vermez.',
      ...(snap.plan.calibrationStatus === 'UNCALIBRATED'
        ? ['OOS kalibrasyon örneklemi henüz yok; kesin kazanma olasılığı ve EV üretilmemiştir.']
        : []),
      ...(snap.missing.length > 0 ? [`Eksik veri alanları: ${snap.missing.join(', ')}`] : []),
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

    // 1. Reject wrong snapshotId if LLM hallucinated a completely different id
    if (n.snapshotId !== snap.id) {
      return { narrative: fallbackNarrative, rejectedReason: 'SNAPSHOT_ID_MISMATCH' };
    }

    // 2. Reject if vetoed/NO_TRADE snapshot gets an aggressive entry decision
    const hasHardBlock = snap.vetoes.length > 0 || snap.plan.direction === 'NO_TRADE';
    if (hasHardBlock && n.decision === 'AL_ADAYI') {
      return { narrative: fallbackNarrative, rejectedReason: 'VETO_CONFLICT' };
    }

    // 3. Reject if uncalibrated snapshot claims calibrated probability percentages
    if (snap.plan.calibrationStatus === 'UNCALIBRATED' && /%\d+\s*(olasılık|ihtimal|kazanma)/i.test(n.summaryTr)) {
      return { narrative: fallbackNarrative, rejectedReason: 'UNCALIBRATED_PROBABILITY_CLAIM' };
    }

    // 4. Reject if a specific target symbol was requested and summary mentions a different ticker without mentioning expectedSymbol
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
}): Promise<CommanderResponse> {
  const posInput = params.positionId ? getPosition(params.positionId) : undefined;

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
    scan = await runOpportunityScan(scanMode, 5, 10_000_000, resolved.marketType);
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

  // Build comparison snapshots if COMPARE intent with >= 2 symbols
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

  const agentReports = buildTwelveAgentReports(snap, scan, posReview);
  const detNarrative = buildDeterministicNarrative(snap, scan, posReview, resolved.intent, comparison);
  const deterministicFallback = () => JSON.stringify(detNarrative);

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
    closedRvol: snap.closedRvol,
    openCandleRvolPreview: snap.openCandleRvolPreview,
    derivatives: snap.derivatives,
    macro: {
      fearGreedValue: snap.macroContext.fearGreedValue,
      btcDominancePct: snap.macroContext.btcDominancePct,
      btcDomFuturesIndex: snap.macroContext.btcDomFuturesIndex,
      ethBtcPrice: snap.macroContext.ethBtcPrice,
      marketTone: snap.macroContext.marketTone,
      rotationState: snap.macroContext.rotationState,
      horizons: snap.macroContext.horizons,
    },
    evidence: snap.evidence.map((e) => ({
      id: e.id,
      family: e.family,
      metric: e.metric,
      value: e.value,
      direction: e.direction,
      freshness: e.freshness,
      interpretation: e.interpretation,
    })),
    plan: snap.plan,
    topScanCandidates: scan?.candidates.slice(0, 3).map((c) => ({
      symbol: c.symbol,
      price: c.price,
      direction: c.direction,
      classification: c.classification,
      finalClass: c.finalClass,
      score: c.unifiedScore,
      grossRR: c.grossRR,
      netRR: c.netRR,
      vetoes: c.vetoes,
    })),
    comparison,
    positionReview: posReview,
  };

  const aiResult = await routeFreeAiCall(
    {
      intent: resolved.intent,
      cacheKey: `cmd_v2_${resolved.intent}_${resolved.marketType}_${resolved.decisionTimeframe}_${snap.hash}_${params.message.slice(0, 60)}`,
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
    paperOnly: true,
  };
}
