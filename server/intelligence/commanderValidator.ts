import { z } from 'zod';

export type DeterministicAction = 'AL' | 'SAT' | 'BEKLE';

export const CommanderLlmSchema = z.object({
  summary: z.string().min(10).max(1600),
  bullCase: z.array(z.string().min(3).max(320)).min(1).max(4),
  bearCase: z.array(z.string().min(3).max(320)).min(1).max(4),
  weakestAssumption: z.string().min(4).max(360),
  whatWouldChangeMyMind: z.string().min(4).max(360),
  downgradeRecommended: z.boolean(),
  downgradeReason: z.string().max(360).optional().nullable(),
  proposedAction: z.enum(['AL', 'SAT', 'BEKLE', 'WATCH']).optional().nullable(),
});

export type CommanderLlmPayload = z.infer<typeof CommanderLlmSchema>;

export interface ValidatedCommanderLlmResult {
  ok: boolean;
  error?: string;
  validatedAction: DeterministicAction;
  downgraded: boolean;
  invariantCoreHash: string;
  data?: {
    summary: string;
    bullCase: string[];
    bearCase: string[];
    weakestAssumption: string;
    whatWouldChangeMyMind: string;
    downgradeRecommended: boolean;
    downgradeReason: string | null;
  };
}

/**
 * Enforces the NEXUS V3 asymmetric rule:
 * - LLM can NEVER upgrade BEKLE -> AL/SAT, flip AL <-> SAT, or relax INVARIANT_CORE gates.
 * - LLM may ONLY downgrade an actionable candidate (AL/SAT) -> BEKLE when citing concrete evidence.
 */
export function validateCommanderLlmResponse(
  raw: unknown,
  deterministicAction: DeterministicAction,
  invariantCoreHash: string
): ValidatedCommanderLlmResult {
  const parsed = CommanderLlmSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: `LLM çıktısı V3 şema doğrulamasından geçemedi: ${parsed.error.issues[0]?.message ?? 'geçersiz biçim'}`,
      validatedAction: deterministicAction,
      downgraded: false,
      invariantCoreHash,
    };
  }

  const d = parsed.data;
  const proposed = d.proposedAction ? String(d.proposedAction).toUpperCase() : null;

  // Reject any explicit upgrade or side-flip attempt by the model
  if (proposed) {
    if (deterministicAction === 'BEKLE' && (proposed === 'AL' || proposed === 'SAT')) {
      return {
        ok: false,
        error: 'UPGRADE_REJECTED: LLM BEKLE kararını AL/SAT seviyesine yükseltemez.',
        validatedAction: 'BEKLE',
        downgraded: false,
        invariantCoreHash,
      };
    }
    if (
      (deterministicAction === 'AL' && proposed === 'SAT') ||
      (deterministicAction === 'SAT' && proposed === 'AL')
    ) {
      return {
        ok: false,
        error: 'DIRECTION_FLIP_REJECTED: LLM deterministik yönü tersine çeviremez.',
        validatedAction: deterministicAction,
        downgraded: false,
        invariantCoreHash,
      };
    }
  }

  let downgradeRecommended = d.downgradeRecommended;
  const downgradeReason = d.downgradeReason ? d.downgradeReason.trim() : null;

  if (downgradeRecommended && deterministicAction === 'BEKLE') {
    // Already BEKLE / WATCH — no further downgrade needed
    downgradeRecommended = false;
  }

  if (downgradeRecommended && (!downgradeReason || downgradeReason.length < 6)) {
    return {
      ok: false,
      error: 'DOWNGRADE_REASON_MISSING: Düşürme önerisi somut gerekçe içermelidir.',
      validatedAction: deterministicAction,
      downgraded: false,
      invariantCoreHash,
    };
  }

  const downgraded = downgradeRecommended && deterministicAction !== 'BEKLE';
  const validatedAction: DeterministicAction = downgraded ? 'BEKLE' : deterministicAction;

  return {
    ok: true,
    validatedAction,
    downgraded,
    invariantCoreHash,
    data: {
      summary: d.summary.trim(),
      bullCase: d.bullCase.map((s) => s.trim()),
      bearCase: d.bearCase.map((s) => s.trim()),
      weakestAssumption: d.weakestAssumption.trim(),
      whatWouldChangeMyMind: d.whatWouldChangeMyMind.trim(),
      downgradeRecommended: downgraded,
      downgradeReason: downgraded ? downgradeReason : null,
    },
  };
}

export type V4DeterministicDecision = 'LONG' | 'SHORT' | 'BEKLE';

const V4TemporalItemSchema = z.object({
  horizon: z.string().min(2).max(80),
  bias: z.enum(['YUKARI', 'AŞAĞI', 'YATAY']),
  title: z.string().min(2).max(160),
  summary: z.string().min(4).max(700),
});

export const DeepAnalysisV4LlmSchema = z.object({
  headline: z.string().min(4).max(240),
  decisionExplanation: z.string().min(6).max(1200),
  supportingReasons: z.array(z.string().min(3).max(320)).min(1).max(3),
  risks: z.array(z.string().min(3).max(320)).min(1).max(2),
  conflicts: z.array(z.string().min(2).max(320)).max(5),
  dataWarnings: z.array(z.string().min(2).max(320)).max(6),
  positionAdviceExplanation: z.string().min(3).max(600),
  plainLanguageSummary: z.string().min(6).max(1200),
  nextRequiredTrigger: z.string().min(4).max(400),
  downgradeRecommended: z.boolean(),
  downgradeReason: z.string().max(360).optional().nullable(),
  proposedDecision: z.enum(['LONG', 'SHORT', 'BEKLE', 'AL', 'SAT']).optional().nullable(),
  temporalAnalysis: z.object({
    shortTerm: V4TemporalItemSchema,
    mediumTerm: V4TemporalItemSchema,
    longTerm: V4TemporalItemSchema,
  }),
  indicatorSynthesis: z.string().min(4).max(900),
  fibonacciAndStructure: z.string().min(4).max(900),
  macroAndWhaleImpact: z.string().min(4).max(900),
  actionPlan: z.string().min(4).max(1000),
});

export interface ValidatedDeepAnalysisV4Result {
  ok: boolean;
  error?: string;
  validatedDecision: V4DeterministicDecision;
  downgraded: boolean;
  data?: z.infer<typeof DeepAnalysisV4LlmSchema>;
}

/**
 * Enforces NEXUS v4.0 Section 17 & 43 non-authoritative LLM boundaries:
 * - LLM NEVER upgrades BEKLE -> LONG/SHORT, NEVER flips LONG <-> SHORT, and NEVER bypasses Risk Governor vetoes.
 * - LLM may ONLY downgrade LONG/SHORT -> BEKLE when citing concrete evidence.
 */
export function validateDeepAnalysisV4Response(
  raw: unknown,
  deterministicDecision: V4DeterministicDecision,
  invariantPassed: boolean
): ValidatedDeepAnalysisV4Result {
  const parsed = DeepAnalysisV4LlmSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: `V4_LLM_SCHEMA_INVALID: ${parsed.error.issues[0]?.message ?? 'geçersiz şema'}`,
      validatedDecision: deterministicDecision,
      downgraded: false,
    };
  }

  const d = parsed.data;
  const proposedRaw = d.proposedDecision ? String(d.proposedDecision).toUpperCase() : null;
  const proposedNormalized: V4DeterministicDecision | null =
    proposedRaw === 'AL' || proposedRaw === 'LONG'
      ? 'LONG'
      : proposedRaw === 'SAT' || proposedRaw === 'SHORT'
      ? 'SHORT'
      : proposedRaw === 'BEKLE'
      ? 'BEKLE'
      : null;

  if (proposedNormalized) {
    if ((deterministicDecision === 'BEKLE' || !invariantPassed) && proposedNormalized !== 'BEKLE') {
      return {
        ok: false,
        error: 'R20_UPGRADE_REJECTED: LLM BEKLE veya veto edilmiş kararı LONG/SHORT seviyesine yükseltemez.',
        validatedDecision: 'BEKLE',
        downgraded: false,
      };
    }
    if (
      (deterministicDecision === 'LONG' && proposedNormalized === 'SHORT') ||
      (deterministicDecision === 'SHORT' && proposedNormalized === 'LONG')
    ) {
      return {
        ok: false,
        error: 'R20_DIRECTION_FLIP_REJECTED: LLM deterministik yönü tersine çeviremez.',
        validatedDecision: deterministicDecision,
        downgraded: false,
      };
    }
  }

  let downgradeRecommended = d.downgradeRecommended;
  const downgradeReason = d.downgradeReason ? d.downgradeReason.trim() : null;
  if (downgradeRecommended && deterministicDecision === 'BEKLE') {
    downgradeRecommended = false;
  }
  if (downgradeRecommended && (!downgradeReason || downgradeReason.length < 6)) {
    return {
      ok: false,
      error: 'R20_DOWNGRADE_REASON_MISSING: Düşürme önerisi somut gerekçe içermelidir.',
      validatedDecision: deterministicDecision,
      downgraded: false,
    };
  }

  const downgraded = downgradeRecommended && deterministicDecision !== 'BEKLE';
  const validatedDecision: V4DeterministicDecision = downgraded ? 'BEKLE' : deterministicDecision;

  return {
    ok: true,
    validatedDecision,
    downgraded,
    data: {
      ...d,
      headline: d.headline.trim(),
      decisionExplanation: d.decisionExplanation.trim(),
      supportingReasons: d.supportingReasons.slice(0, 3).map((s) => s.trim()),
      risks: d.risks.slice(0, 2).map((s) => s.trim()),
      conflicts: d.conflicts.map((s) => s.trim()),
      dataWarnings: d.dataWarnings.map((s) => s.trim()),
      positionAdviceExplanation: d.positionAdviceExplanation.trim(),
      plainLanguageSummary: d.plainLanguageSummary.trim(),
      nextRequiredTrigger: d.nextRequiredTrigger.trim(),
      downgradeRecommended: downgraded,
      downgradeReason: downgraded ? downgradeReason : null,
      indicatorSynthesis: d.indicatorSynthesis.trim(),
      fibonacciAndStructure: d.fibonacciAndStructure.trim(),
      macroAndWhaleImpact: d.macroAndWhaleImpact.trim(),
      actionPlan: d.actionPlan.trim(),
    },
  };
}


export type DeepVerdict = 'GÜÇLÜ AL' | 'AL' | 'BEKLE' | 'SAT' | 'GÜÇLÜ SAT';

const VERDICT_RANK: Record<DeepVerdict, number> = { 'GÜÇLÜ AL': 2, AL: 1, BEKLE: 0, SAT: -1, 'GÜÇLÜ SAT': -2 };

/** Engine SignalClass → the strongest verdict the AI report may show. ERKEN/NÖTR are not actionable → BEKLE. */
export function engineClassToVerdict(finalClass: string): DeepVerdict {
  const c = String(finalClass || '').toUpperCase().trim();
  if (c === 'GÜÇLÜ AL') return 'GÜÇLÜ AL';
  if (c === 'AL') return 'AL';
  if (c === 'GÜÇLÜ SAT') return 'GÜÇLÜ SAT';
  if (c === 'SAT') return 'SAT';
  return 'BEKLE';
}

export interface DeepAnalysisGuardResult {
  verdict: DeepVerdict;
  llmVerdict: string | null;
  verdictAdjusted: boolean;
  adjustReason: string | null;
}

/**
 * Downgrade-only rule for the free-form AI deep analysis report: the model may keep the engine's
 * verdict, weaken it on the same side (GÜÇLÜ AL → AL) or drop to BEKLE. It can never upgrade a
 * non-actionable engine state to AL/SAT, strengthen it, or flip its side. A skeptic veto forces BEKLE.
 */
export function enforceDeepAnalysisVerdict(
  llmVerdictRaw: unknown,
  engineFinalClass: string,
  skepticVeto: boolean
): DeepAnalysisGuardResult {
  const ceiling = engineClassToVerdict(engineFinalClass);
  const llm = typeof llmVerdictRaw === 'string' ? (llmVerdictRaw.trim().toUpperCase() as DeepVerdict) : null;
  const llmValid = llm !== null && llm in VERDICT_RANK;
  if (skepticVeto) {
    return {
      verdict: 'BEKLE',
      llmVerdict: llm,
      verdictAdjusted: llm !== 'BEKLE',
      adjustReason: llm !== 'BEKLE' ? 'Skeptic veto aktif — karar BEKLE' : null,
    };
  }
  if (!llmValid) {
    return { verdict: ceiling, llmVerdict: llm, verdictAdjusted: true, adjustReason: 'AI kararı okunamadı — motor kararı gösterildi' };
  }
  const r = VERDICT_RANK[llm as DeepVerdict];
  const c = VERDICT_RANK[ceiling];
  const sameSideWeaker = r === 0 || (Math.sign(r) === Math.sign(c) && Math.abs(r) <= Math.abs(c));
  if (sameSideWeaker) return { verdict: llm as DeepVerdict, llmVerdict: llm, verdictAdjusted: false, adjustReason: null };
  return {
    verdict: ceiling,
    llmVerdict: llm,
    verdictAdjusted: true,
    adjustReason:
      c === 0
        ? `AI "${llm}" önerdi ama motor kararı işlem değil (${engineFinalClass || 'NÖTR'}) — AI karar yükseltemez`
        : Math.sign(r) !== Math.sign(c)
        ? `AI "${llm}" ile motor yönünü (${ceiling}) tersine çeviremez`
        : `AI "${llm}" ile motor kararını (${ceiling}) güçlendiremez`,
  };
}

/**
 * Directional trade advice written in capitals (AL, SAT, LONG, SHORT, ...). Case-sensitive on purpose:
 * Turkish prose such as "kâr al" or "satış baskısı" is description, not a trade call.
 */
export function hasDirectionalAdvice(text: string): boolean {
  return /(^|[^A-ZÇĞİÖŞÜ_])(GÜÇLÜ AL|GÜÇLÜ SAT|AL|SAT|LONG|SHORT|AL_ADAYI|SAT_ADAYI)(?![A-ZÇĞİÖŞÜa-zçğıöşü_])/.test(text);
}

/** Price-type numbers handed to the deep-analysis model: the only levels its text may quote. */
export function collectDeepAnalysisPriceRefs(body: Record<string, unknown>): number[] {
  const out: number[] = [];
  const add = (v: unknown) => {
    const n = Number(v);
    if (v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n > 0) out.push(n);
  };
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  add(body.price);
  const plan = obj(body.tradePlan);
  for (const k of ['entry', 'stopLoss', 'tp1', 'tp2', 'tp3', 'retestZoneLow', 'retestZoneHigh']) add(plan[k]);
  const geo = obj(body.geometry);
  for (const k of ['goldenZoneBottom', 'goldenZoneTop', 'pivotPrice', 'r1Price', 's1Price']) add(geo[k]);
  if (Array.isArray(body.formations)) {
    for (const f of body.formations.slice(0, 6)) {
      add(obj(f).triggerPrice);
      add(obj(f).targetPrice);
    }
  }
  add(obj(obj(body.macro)).dxyPrice);
  return out;
}
