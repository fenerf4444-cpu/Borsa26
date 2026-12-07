export type FreeProviderId = 'groq' | 'openrouter' | 'gemini' | 'nvidia' | 'local_nexus';

export interface ProviderPolicyEntry {
  id: FreeProviderId;
  label: string;
  chatUrl: string;
  modelsUrl: string | null;
  allowlistedModels: string[];
  defaultModel: string;
  freeVerifiedAt: string;
  pricingEvidenceUrl: string;
  maxInputTokens: number;
  maxOutputTokens: number;
  rpmLimit: number;
  dailyLimit: number;
  supportsJsonMode: boolean;
  enabled: boolean;
  envKeyName: string | null;
  envModelName: string | null;
  notes: string;
}

export interface DisabledProviderNotice {
  id: string;
  label: string;
  reason: string;
  evidenceUrl: string;
}

export const DISABLED_PROVIDERS: DisabledProviderNotice[] = [
  {
    id: 'github_models',
    label: 'GitHub Models',
    reason: 'Resmi servis 30 Temmuz 2026 itibarıyla kapatıldı (retired).',
    evidenceUrl: 'https://github.com/marketplace/models',
  },
  {
    id: 'cerebras',
    label: 'Cerebras Cloud',
    reason: 'Kalıcı ücretsiz katman yok; yalnızca 30 günlük $5 deneme kredisi ve ödeme yöntemi gerektirir.',
    evidenceUrl: 'https://cloud.cerebras.ai/',
  },
  {
    id: 'huggingface',
    label: 'Hugging Face Inference',
    reason: 'Ücretsiz hesapta aylık $0.10 kredi sınırı çok hızlı tükenir (402 Payment Required).',
    evidenceUrl: 'https://huggingface.co/docs/inference-providers/pricing',
  },
  {
    id: 'opencode_zen',
    label: 'OpenCode Zen',
    reason: 'Harici web uygulamalarından ücretsiz model çağrısı 403 kısıtına takılıyor.',
    evidenceUrl: 'https://github.com/anomalyco/opencode/issues/56702',
  },
  {
    id: 'deepseek_official',
    label: 'DeepSeek Resmi API',
    reason: 'Ücretli API; FREE_ONLY=true politikası gereği devre dışı.',
    evidenceUrl: 'https://api-docs.deepseek.com/',
  },
];

export const FREE_PROVIDER_REGISTRY: Record<FreeProviderId, ProviderPolicyEntry> = {
  groq: {
    id: 'groq',
    label: 'Groq LPU (Free Tier)',
    chatUrl: 'https://api.groq.com/openai/v1/chat/completions',
    modelsUrl: 'https://api.groq.com/openai/v1/models',
    allowlistedModels: [
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'llama-3.3-70b-versatile',
      'llama-3.1-8b-instant',
      'qwen/qwen3-32b',
    ],
    defaultModel: 'openai/gpt-oss-120b',
    freeVerifiedAt: '2026-11-27',
    pricingEvidenceUrl: 'https://console.groq.com/docs/rate-limits',
    maxInputTokens: 5500, // Keep safely under Groq's 8,000 TPM free-tier ceiling
    maxOutputTokens: 1100,
    rpmLimit: 25,
    dailyLimit: 900,
    supportsJsonMode: true,
    enabled: true,
    envKeyName: 'GROQ_API_KEY',
    envModelName: 'GROQ_MODEL',
    notes: 'Free Tier: 30 RPM, 1000 RPD, 8K TPM, 200K TPD (openai/gpt-oss-120b).',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter (:free)',
    chatUrl: 'https://openrouter.ai/api/v1/chat/completions',
    modelsUrl: 'https://openrouter.ai/api/v1/models',
    allowlistedModels: [
      'openrouter/free',
      'deepseek/deepseek-r1-0528:free',
      'deepseek/deepseek-chat-v3-0324:free',
      'qwen/qwen3-235b-a22b:free',
      'meta-llama/llama-3.3-70b-instruct:free',
      'google/gemma-3-27b-it:free',
    ],
    defaultModel: 'openrouter/free',
    freeVerifiedAt: '2026-11-27',
    pricingEvidenceUrl: 'https://openrouter.ai/docs/api/reference/limits',
    maxInputTokens: 7000,
    maxOutputTokens: 1200,
    rpmLimit: 18,
    dailyLimit: 45, // Standard free account limit is 50 RPD without $10 credit
    supportsJsonMode: true,
    enabled: true,
    envKeyName: 'OPENROUTER_API_KEY',
    envModelName: 'OPENROUTER_MODEL',
    notes: 'Free Tier: 20 RPM, 50 RPD. Yalnızca :free modelleri veya openrouter/free izinli.',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini 4 (AI Motoru)',
    chatUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelsUrl: null,
    allowlistedModels: [
      'gemini-4-hydrogen',
      'gemini-2.5-flash',
      'gemini-3.1-flash-lite',
      'gemini-2.5-flash-lite',
    ],
    defaultModel: 'gemini-4-hydrogen',
    freeVerifiedAt: '2026-11-27',
    pricingEvidenceUrl: 'https://ai.google.dev/gemini-api/docs/rate-limits',
    maxInputTokens: 12000,
    maxOutputTokens: 2048,
    rpmLimit: 10,
    dailyLimit: 250,
    supportsJsonMode: true,
    enabled: true,
    envKeyName: 'GEMINI_API_KEY',
    envModelName: 'GEMINI_MODEL',
    notes: 'Gemini 4 Hydrogen birincil model; structured JSON schema + düşük gecikme thinking desteği.',
  },
  nvidia: {
    id: 'nvidia',
    label: 'NVIDIA NIM (Prototyping Free)',
    chatUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    modelsUrl: 'https://integrate.api.nvidia.com/v1/models',
    allowlistedModels: [
      'deepseek-ai/deepseek-v3.1',
      'qwen/qwen3-235b-a22b',
      'meta/llama-3.3-70b-instruct',
    ],
    defaultModel: 'meta/llama-3.3-70b-instruct',
    freeVerifiedAt: '2026-11-27',
    pricingEvidenceUrl: 'https://build.nvidia.com/',
    maxInputTokens: 6000,
    maxOutputTokens: 1100,
    rpmLimit: 10,
    dailyLimit: 150,
    supportsJsonMode: false,
    enabled: true,
    envKeyName: 'NVIDIA_API_KEY',
    envModelName: 'NVIDIA_MODEL',
    notes: 'Kişisel araştırma/prototipleme amaçlı ücretsiz API; kredi kartı gerekmez.',
  },
  local_nexus: {
    id: 'local_nexus',
    label: 'NEXUS Kurallı Motor (Yerel)',
    chatUrl: 'local://nexus-deterministic',
    modelsUrl: null,
    allowlistedModels: ['nexus-qe-4.0-deterministic'],
    defaultModel: 'nexus-qe-4.0-deterministic',
    freeVerifiedAt: '2026-11-27',
    pricingEvidenceUrl: 'local://nexus',
    maxInputTokens: 100000,
    maxOutputTokens: 4000,
    rpmLimit: 999,
    dailyLimit: 99999,
    supportsJsonMode: true,
    enabled: true,
    envKeyName: null,
    envModelName: null,
    notes: 'Sıfır maliyetli deterministik nicel karar motoru; kota/erişim yokken otomatik devreye girer.',
  },
};

export function assertFreeOnlyPolicy(): void {
  const freeOnly = process.env.FREE_ONLY !== 'false' && process.env.AI_FREE_ONLY !== 'false';
  const maxCost = Number(process.env.AI_MAX_COST_USD || '0');
  if (!freeOnly || maxCost > 0) {
    throw new Error('FREE_ONLY_POLICY_VIOLATION: Ücretli AI modeli kullanımı kesinlikle engellendi.');
  }
}

export function resolveConfiguredModel(provider: ProviderPolicyEntry): string {
  if (!provider.envModelName) return provider.defaultModel;
  const raw = (process.env[provider.envModelName] || '').trim();
  if (!raw) return provider.defaultModel;

  // Enforce allowlist; for OpenRouter also allow any explicit :free model only if it ends with :free
  if (provider.allowlistedModels.includes(raw)) {
    return raw;
  }
  if (provider.id === 'openrouter' && raw.endsWith(':free')) {
    return raw;
  }
  return provider.defaultModel;
}

export function getProviderKey(provider: ProviderPolicyEntry): string {
  if (!provider.envKeyName) return 'local';
  return (process.env[provider.envKeyName] || '').trim();
}
