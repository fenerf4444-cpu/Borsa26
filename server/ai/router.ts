import { GoogleGenAI, ThinkingLevel, type Schema } from '@google/genai';
import { aiBudget } from './budget';
import {
  FREE_PROVIDER_REGISTRY,
  FreeProviderId,
  ProviderPolicyEntry,
  assertFreeOnlyPolicy,
  getProviderKey,
  resolveConfiguredModel,
} from './registry';

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface RouterCallOptions {
  intent: string;
  cacheKey: string;
  cacheTtlMs: number;
  messages: AiChatMessage[];
  expectJson?: boolean;
  responseSchema?: Schema;
  thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
  temperature?: number;
}

export interface RouterCallResult {
  text: string;
  providerId: FreeProviderId;
  providerLabel: string;
  model: string;
  usedFallback: boolean;
  fallbackBadge: string | null;
  fallbackError?: string | null;
  cached: boolean;
  latencyMs: number;
}

function getProviderOrder(): FreeProviderId[] {
  const explicitPrimary = (process.env.AI_PRIMARY_PROVIDER || '').trim().toLowerCase() as FreeProviderId;
  const hasGeminiKey = Boolean(getProviderKey(FREE_PROVIDER_REGISTRY.gemini));
  const defaultPrimary: FreeProviderId = hasGeminiKey ? 'gemini' : 'groq';
  const primary = explicitPrimary || defaultPrimary;
  const baseOrder: FreeProviderId[] = ['gemini', 'groq', 'openrouter', 'nvidia'];
  const ordered = baseOrder.includes(primary)
    ? [primary, ...baseOrder.filter((p) => p !== primary)]
    : baseOrder;
  return ordered;
}

async function callOpenAiCompatible(
  provider: ProviderPolicyEntry,
  apiKey: string,
  model: string,
  messages: AiChatMessage[],
  expectJson: boolean,
  temperature: number
): Promise<string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (provider.id === 'openrouter') {
    headers['HTTP-Referer'] = process.env.APP_URL || 'https://borsa26.onrender.com';
    headers['X-Title'] = 'NEXUS QE Borsa26';
  }

  const body: Record<string, unknown> = {
    model,
    messages,
    stream: false,
    temperature,
    max_tokens: provider.maxOutputTokens,
  };
  if (expectJson && provider.supportsJsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch(provider.chatUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(18_000),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    const retryAfter = Number(res.headers.get('retry-after') || '0') || undefined;
    throw Object.assign(new Error(`${provider.id} HTTP ${res.status}: ${errBody.slice(0, 180)}`), {
      statusCode: res.status,
      retryAfterSec: retryAfter,
    });
  }

  const rawText = await res.text();
  if (rawText.length > 256_000) {
    throw Object.assign(new Error(`${provider.id} yanıtı boyut sınırını aştı.`), { statusCode: 502 });
  }
  const data = JSON.parse(rawText) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw Object.assign(new Error(`${provider.id} boş yanıt döndürdü.`), { statusCode: 502 });
  }
  return content;
}

async function callGeminiFree(
  provider: ProviderPolicyEntry,
  apiKey: string,
  model: string,
  messages: AiChatMessage[],
  expectJson: boolean,
  temperature: number,
  responseSchema?: Schema,
  thinkingLevel: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW'
): Promise<string> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  const systemMsg = messages.find((m) => m.role === 'system')?.content || '';
  const userContent = messages
    .filter((m) => m.role !== 'system')
    .map((m) => m.content)
    .join('\n\n');

  const isGemini4 = model.startsWith('gemini-4');
  const thinkingEnum =
    thinkingLevel === 'MINIMAL'
      ? ThinkingLevel.MINIMAL
      : thinkingLevel === 'MEDIUM'
      ? ThinkingLevel.MEDIUM
      : thinkingLevel === 'HIGH'
      ? ThinkingLevel.HIGH
      : ThinkingLevel.LOW;

  const config: Record<string, unknown> = {
    systemInstruction: systemMsg,
    ...(expectJson ? { responseMimeType: 'application/json' } : {}),
    ...(expectJson && responseSchema ? { responseSchema } : {}),
  };

  if (isGemini4) {
    config.thinkingConfig = { thinkingLevel: thinkingEnum };
  } else {
    config.temperature = temperature;
    config.maxOutputTokens = provider.maxOutputTokens;
  }

  const response = await ai.models.generateContent({
    model,
    contents: userContent,
    config,
  });

  const text = response.text?.trim();
  if (!text) {
    throw Object.assign(new Error('Gemini boş yanıt döndürdü.'), { statusCode: 502 });
  }
  return text;
}

export async function routeFreeAiCall(
  options: RouterCallOptions,
  deterministicFallbackFn: () => string
): Promise<RouterCallResult> {
  assertFreeOnlyPolicy();

  const cached = aiBudget.getCached<RouterCallResult>(options.cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  return aiBudget.singleFlight(options.cacheKey, async () => {
    const start = Date.now();
    const budgetCheck = aiBudget.canSpendGlobal();
    if (!budgetCheck.ok) {
      return {
        text: deterministicFallbackFn(),
        providerId: 'local_nexus',
        providerLabel: FREE_PROVIDER_REGISTRY.local_nexus.label,
        model: FREE_PROVIDER_REGISTRY.local_nexus.defaultModel,
        usedFallback: true,
        fallbackBadge: `NEXUS Kurallı Analiz — ${budgetCheck.reason}`,
        cached: false,
        latencyMs: Date.now() - start,
      };
    }

    const order = getProviderOrder();
    let attempts = 0;
    const maxAttemptsPerRequest = 2; // 1 primary + max 1 failover
    let lastErrorMessage: string | null = null;

    for (const providerId of order) {
      if (attempts >= maxAttemptsPerRequest) break;
      const provider = FREE_PROVIDER_REGISTRY[providerId];
      if (!provider || !provider.enabled) continue;

      const apiKey = getProviderKey(provider);
      if (!apiKey) continue;

      if (!aiBudget.isProviderAvailable(providerId, provider.dailyLimit)) continue;

      const model = resolveConfiguredModel(provider);
      attempts += 1;
      aiBudget.recordAttempt(providerId);

      try {
        const text =
          providerId === 'gemini'
            ? await callGeminiFree(
                provider,
                apiKey,
                model,
                options.messages,
                Boolean(options.expectJson),
                options.temperature ?? 0.2,
                options.responseSchema,
                options.thinkingLevel ?? 'LOW'
              )
            : await callOpenAiCompatible(
                provider,
                apiKey,
                model,
                options.messages,
                Boolean(options.expectJson),
                options.temperature ?? 0.2
              );

        aiBudget.recordSuccess(providerId);
        const result: RouterCallResult = {
          text,
          providerId,
          providerLabel: provider.label,
          model,
          usedFallback: attempts > 1,
          fallbackBadge: attempts > 1 ? `Yedek Ücretsiz Sağlayıcı: ${provider.label}` : null,
          fallbackError: attempts > 1 ? lastErrorMessage : null,
          cached: false,
          latencyMs: Date.now() - start,
        };
        aiBudget.setCached(options.cacheKey, result, options.cacheTtlMs);
        return result;
      } catch (err) {
        const status =
          typeof (err as { statusCode?: number; status?: number })?.statusCode === 'number'
            ? (err as { statusCode: number }).statusCode
            : typeof (err as { status?: number })?.status === 'number'
            ? (err as { status: number }).status
            : 500;
        const retryAfterSec = (err as { retryAfterSec?: number })?.retryAfterSec;
        const msg = err instanceof Error ? err.message : String(err);
        lastErrorMessage = msg;
        aiBudget.recordError(providerId, status, msg, retryAfterSec);
      }
    }

    return {
      text: deterministicFallbackFn(),
      providerId: 'local_nexus',
      providerLabel: FREE_PROVIDER_REGISTRY.local_nexus.label,
      model: FREE_PROVIDER_REGISTRY.local_nexus.defaultModel,
      usedFallback: true,
      fallbackBadge: 'NEXUS Kurallı Analiz — AI kotası/erişimi yok',
      fallbackError: lastErrorMessage,
      cached: false,
      latencyMs: Date.now() - start,
    };
  });
}

export function getFreeRouterStatus() {
  const order = getProviderOrder();
  const providers = order.map((id) => {
    const p = FREE_PROVIDER_REGISTRY[id];
    const keyConfigured = Boolean(getProviderKey(p));
    return {
      id: p.id,
      label: p.label,
      keyConfigured,
      activeModel: resolveConfiguredModel(p),
      allowlistedModels: p.allowlistedModels,
      freeVerifiedAt: p.freeVerifiedAt,
      pricingEvidenceUrl: p.pricingEvidenceUrl,
      notes: p.notes,
    };
  });

  return {
    freeOnly: true,
    maxCostUsd: 0,
    providers,
    budget: aiBudget.getStatusSnapshot(),
  };
}
