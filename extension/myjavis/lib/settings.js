// Settings live in chrome.storage.local. Every AI and speech call goes through
// the Chippi service, so no provider key is ever stored in the browser.

export const DEFAULT_SETTINGS = {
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
    vision_per_minute: 3,
    // Copilot
    copilot: 'off',                  // 'off' | 'interview' | 'meeting'
    early_suggestions: true,
    suggestion_type: 'both',         // 'target' | 'translation' | 'both'
    profile_summary: '',
    profile_stories: '',             // blank-line separated
};

/** Settings of the removed own-API-key mode, deleted from storage by purgeOwnKeySettings. */
const LEGACY_KEYS = ['own_keys', 'stt_provider', 'soniox_model', 'deepgram_model', 'vision_model', 'llm_url', 'llm_model'];

/** Merge stored values over defaults, dropping unknown keys. */
export function mergeSettings(stored = {}) {
    const out = { ...DEFAULT_SETTINGS };
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
        if (stored?.[k] !== undefined && stored[k] !== null) out[k] = stored[k];
    }
    return out;
}

export async function loadSettings() {
    const { settings } = await chrome.storage.local.get('settings');
    return mergeSettings(settings);
}

// Writes are read-modify-write, so concurrent patches from one page queue up.
let writeTail = Promise.resolve();

/** Save a partial patch of known settings. */
export function saveSettings(patch) {
    const run = async () => {
        const { settings = {} } = await chrome.storage.local.get('settings');
        for (const [k, v] of Object.entries(patch)) {
            if (k in DEFAULT_SETTINGS) settings[k] = v;
        }
        await chrome.storage.local.set({ settings });
    };
    writeTail = writeTail.then(run, run);
    return writeTail;
}

/**
 * Deletes provider API keys and settings saved by the removed own-key mode.
 * Idempotent; runs on every service-worker start so old installs are cleaned.
 */
export function purgeOwnKeySettings() {
    const run = async () => {
        await chrome.storage.local.remove('secrets');
        const { settings } = await chrome.storage.local.get('settings');
        if (!settings || !LEGACY_KEYS.some((k) => k in settings)) return;
        for (const k of LEGACY_KEYS) delete settings[k];
        await chrome.storage.local.set({ settings });
    };
    writeTail = writeTail.then(run, run);
    return writeTail;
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
