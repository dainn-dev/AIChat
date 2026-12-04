// Settings live in chrome.storage.local. API keys sit under their own storage
// key so they can be wiped separately; never log either object.

export const DEFAULT_SETTINGS = {
    own_keys: false,                 // Max plan: use the keys below instead of the Chippi service
    stt_provider: 'soniox',          // 'soniox' | 'deepgram' (own keys)
    soniox_model: 'stt-rt-v4',
    deepgram_model: 'nova-3',
    audio_source: 'both',            // 'both' | 'tab' | 'mic'
    translation_type: 'one_way',     // 'one_way' | 'two_way'
    source_language: 'auto',
    target_language: 'vi',
    language_a: 'en',
    language_b: 'vi',
    endpoint_delay: 2000,
    terms: '',                       // one term per line
    translation_terms: '',           // "source = target" per line
    // Overlay
    overlay_enabled: true,
    overlay_opacity: 0.8,
    font_size: 22,
    max_lines: 3,
    show_original: true,
    // Screen reading
    vision_mode: 'manual',           // 'off' | 'manual' | 'auto'
    vision_model: '',                // blank = llm_model
    vision_per_minute: 3,
    // Copilot
    copilot: 'off',                  // 'off' | 'interview' | 'meeting'
    early_suggestions: true,
    suggestion_type: 'both',         // 'target' | 'translation' | 'both'
    llm_url: '',
    llm_model: '',
    profile_summary: '',
    profile_stories: '',             // blank-line separated
};

export const SECRET_KEYS = ['soniox_api_key', 'deepgram_api_key', 'llm_api_key'];

/** Merge stored values over defaults, dropping unknown keys. */
export function mergeSettings(stored = {}, secrets = {}) {
    const out = { ...DEFAULT_SETTINGS };
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
        if (stored?.[k] !== undefined && stored[k] !== null) out[k] = stored[k];
    }
    for (const k of SECRET_KEYS) out[k] = secrets?.[k] || '';
    return out;
}

export async function loadSettings() {
    const { settings, secrets } = await chrome.storage.local.get(['settings', 'secrets']);
    return mergeSettings(settings, secrets);
}

// Writes are read-modify-write, so concurrent patches from one page queue up.
let writeTail = Promise.resolve();

/** Save a partial patch; secret fields are routed to the secrets bucket. */
export function saveSettings(patch) {
    const run = async () => {
        const { settings = {}, secrets = {} } = await chrome.storage.local.get(['settings', 'secrets']);
        for (const [k, v] of Object.entries(patch)) {
            if (SECRET_KEYS.includes(k)) secrets[k] = v;
            else if (k in DEFAULT_SETTINGS) settings[k] = v;
        }
        await chrome.storage.local.set({ settings, secrets });
    };
    writeTail = writeTail.then(run, run);
    return writeTail;
}

export async function clearSecrets() {
    await chrome.storage.local.remove('secrets');
}

export function parseLines(text) {
    return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
}

/** "source = target" lines → [{source, target}] */
export function parseTermPairs(text) {
    return parseLines(text).map((l) => {
        const i = l.indexOf('=');
        return i < 0 ? null : { source: l.slice(0, i).trim(), target: l.slice(i + 1).trim() };
    }).filter((p) => p && p.source && p.target);
}

/** With own keys (Max): error text when the settings can't start a session, else null. */
export function missingConfig(s) {
    const llmReady = s.llm_url && s.llm_model;
    if (s.stt_provider === 'deepgram') {
        if (!s.deepgram_api_key) return 'Deepgram API key is missing. Add it in Settings.';
        if (!llmReady) return 'Deepgram translates through the LLM. Configure it in Settings.';
    } else if (!s.soniox_api_key) {
        return 'Soniox API key is missing. Add it in Settings.';
    }
    if (s.copilot !== 'off' && !llmReady) return 'The copilot needs the LLM. Configure it in Settings.';
    return null;
}
