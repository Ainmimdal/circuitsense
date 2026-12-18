export const AI_SETTINGS_STORAGE_KEY = 'elera_ai_settings';
export const AI_KEY_SESSION_STORAGE_KEY = 'elera_ai_api_key';
export const MIN_AI_TOOL_ROUNDS = 5;
export const MAX_AI_TOOL_ROUNDS = 50;

// The free built-in model: the site's own Worker (worker/index.js) relays it to Gemini, with
// Groq as a fallback, so students need no key. VITE_FREE_AI_URL points elsewhere, for example during `npm run dev`.
export const FREE_AI_BASE_URL = (() => {
    const configured = import.meta.env?.VITE_FREE_AI_URL || globalThis.process?.env?.VITE_FREE_AI_URL;
    if (configured) return String(configured).replace(/\/+$/, '');
    const origin = globalThis.location?.origin;
    return origin && /^https?:/.test(origin) ? `${origin}/api/ai` : '';
})();
// 3: the free model moved from Groq to Gemini, so saved free-model choices reset to the new default.
export const AI_SETTINGS_VERSION = 3;

export const AI_PROVIDERS = Object.freeze({
    free: Object.freeze({
        id: 'free',
        label: 'Free built-in model (no key needed)',
        shortLabel: 'Free model',
        baseUrl: FREE_AI_BASE_URL,
        // Keep in step with FREE_AI_MODELS in worker/index.js.
        models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
        keyless: true,
    }),
    deepseek: Object.freeze({
        id: 'deepseek',
        label: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com',
        models: ['deepseek-v4-flash', 'deepseek-v4-pro'],
    }),
    gemini: Object.freeze({
        id: 'gemini',
        label: 'Google Gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        models: ['gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash'],
    }),
    openai: Object.freeze({
        id: 'openai',
        label: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        models: ['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'],
    }),
    openrouter: Object.freeze({
        id: 'openrouter',
        label: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        models: ['google/gemini-2.5-flash', 'deepseek/deepseek-chat-v3.1', 'openai/gpt-4.1-mini'],
        configurableBaseUrl: true,
    }),
    custom: Object.freeze({
        id: 'custom',
        label: 'Custom OpenAI-compatible',
        baseUrl: '',
        models: ['custom-model'],
        configurableBaseUrl: true,
    }),
});

export const DEFAULT_AI_SETTINGS = Object.freeze({
    provider: 'free',
    apiKey: '',
    baseUrl: '',
    model: AI_PROVIDERS.free.models[0],
    reasoning: 'balanced',
    actionMode: 'ask-before-apply',
    includeCircuitJson: true,
    includeValidationErrors: true,
    includeProjectMetadata: false,
    preferArduinoUno: true,
    preferMinimalComponents: false,
    includeCodeByDefault: true,
    maxToolRounds: 20,
});

function storageValue(storage, key) {
    try {
        return storage?.getItem?.(key) || '';
    } catch {
        return '';
    }
}

function setStorageValue(storage, key, value) {
    try {
        if (value) storage?.setItem?.(key, value);
        else storage?.removeItem?.(key);
    } catch {
        // Storage may be blocked in private or sandboxed browsing contexts.
    }
}

export function providerDefinition(providerId) {
    return AI_PROVIDERS[providerId] || AI_PROVIDERS.custom;
}

/** True when the provider works without a key (the free built-in model). */
export function providerIsKeyless(providerId) {
    return Boolean(providerDefinition(providerId).keyless);
}

/** The assistant can run: the free model, or a provider with a key. */
export function aiSettingsReady(settings) {
    return providerIsKeyless(settings?.provider) || Boolean(String(settings?.apiKey || '').trim());
}

export function normalizeAiSettings(raw = {}) {
    const provider = AI_PROVIDERS[raw.provider] ? raw.provider : DEFAULT_AI_SETTINGS.provider;
    const definition = providerDefinition(provider);
    const model = String(raw.model || definition.models[0]).trim();
    const requestedToolRounds = Number(raw.maxToolRounds);
    const maxToolRounds = Number.isFinite(requestedToolRounds)
        ? Math.min(MAX_AI_TOOL_ROUNDS, Math.max(MIN_AI_TOOL_ROUNDS, Math.round(requestedToolRounds)))
        : DEFAULT_AI_SETTINGS.maxToolRounds;
    return {
        ...DEFAULT_AI_SETTINGS,
        ...raw,
        provider,
        model: model || definition.models[0],
        apiKey: String(raw.apiKey || '').trim(),
        baseUrl: String(raw.baseUrl || '').trim(),
        maxToolRounds,
    };
}

export function loadAiSettings({ local = globalThis.localStorage, session = globalThis.sessionStorage } = {}) {
    let persisted = {};
    try {
        persisted = JSON.parse(storageValue(local, AI_SETTINGS_STORAGE_KEY) || '{}');
    } catch {
        persisted = {};
    }

    // Migrate keys written by the earlier prototype out of persistent storage.
    const migratedKey = String(persisted.apiKey || '').trim();
    if (migratedKey && !storageValue(session, AI_KEY_SESSION_STORAGE_KEY)) {
        setStorageValue(session, AI_KEY_SESSION_STORAGE_KEY, migratedKey);
    }
    delete persisted.apiKey;
    if (migratedKey) setStorageValue(local, AI_SETTINGS_STORAGE_KEY, JSON.stringify(persisted));

    // Settings saved before the free model existed defaulted to a provider that needs a key.
    // Move them to the free model unless this tab already has a key for that provider.
    const tabKey = storageValue(session, AI_KEY_SESSION_STORAGE_KEY) || migratedKey;
    const savedVersion = persisted.settingsVersion || 1;
    if (savedVersion < 2 && !tabKey) {
        persisted = { ...persisted, provider: 'free', model: AI_PROVIDERS.free.models[0], baseUrl: '' };
    } else if (savedVersion < AI_SETTINGS_VERSION && persisted.provider === 'free') {
        persisted = { ...persisted, model: AI_PROVIDERS.free.models[0] };
    }

    return normalizeAiSettings({ ...persisted, apiKey: tabKey });
}

export function saveAiSettings(settings, { local = globalThis.localStorage, session = globalThis.sessionStorage } = {}) {
    const normalized = normalizeAiSettings(settings);
    const { apiKey, ...persisted } = normalized;
    setStorageValue(local, AI_SETTINGS_STORAGE_KEY, JSON.stringify({ ...persisted, settingsVersion: AI_SETTINGS_VERSION }));
    setStorageValue(session, AI_KEY_SESSION_STORAGE_KEY, apiKey);
    return normalized;
}

export function providerBaseUrl(settings) {
    const normalized = normalizeAiSettings(settings);
    const definition = providerDefinition(normalized.provider);
    const baseUrl = (definition.configurableBaseUrl && normalized.baseUrl
        ? normalized.baseUrl
        : definition.baseUrl).replace(/\/+$/, '');
    if (!baseUrl && definition.keyless) throw new TypeError('The free AI model is not available on this site. Choose a provider and add your own key in AI settings.');
    if (!baseUrl) throw new TypeError('A base URL is required for a custom provider.');

    let parsed;
    try {
        parsed = new URL(baseUrl);
    } catch {
        throw new TypeError('The AI provider base URL is invalid.');
    }
    const localHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !localHttp) {
        throw new TypeError('AI provider URLs must use HTTPS (HTTP is allowed only for localhost).');
    }
    return parsed.toString().replace(/\/$/, '');
}

export function chatCompletionsUrl(settings) {
    const baseUrl = providerBaseUrl(settings);
    const parsed = new URL(baseUrl);
    return /\/chat\/completions$/i.test(parsed.pathname)
        ? parsed.toString().replace(/\/$/, '')
        : `${baseUrl}/chat/completions`;
}

export function modelsUrl(settings) {
    const normalized = normalizeAiSettings(settings);
    const baseUrl = providerBaseUrl(normalized).replace(/\/chat\/completions$/i, '');
    const url = new URL(`${baseUrl.replace(/\/+$/, '')}/models`);
    if (normalized.provider === 'openrouter') {
        url.searchParams.set('output_modalities', 'text');
        url.searchParams.set('supported_parameters', 'tools');
    }
    return url.toString();
}
