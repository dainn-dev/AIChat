import { $, el } from '../lib/dom.js';
import { DEFAULT_SETTINGS, SECRET_KEYS, clearSecrets, loadSettings, saveSettings } from '../lib/settings.js';
import { LANGUAGES } from '../lib/languages.js';
import * as db from '../lib/db.js';
import { PRESETS } from '../copilot/presets.js';
import { readDocument } from '../copilot/documents.js';
import { complete } from '../llm/client.js';

for (const sel of document.querySelectorAll('[data-langs]')) {
    if (sel.dataset.langs === 'auto') sel.append(new Option('Detect automatically', 'auto'));
    for (const [code, name] of Object.entries(LANGUAGES)) sel.append(new Option(name, code));
}

// audio_source lives in the side panel only.
const fields = [...Object.keys(DEFAULT_SETTINGS), ...SECRET_KEYS].filter((k) => $(k));

function read(input) {
    if (input.type === 'checkbox') return input.checked;
    if (input.type === 'range') return Number(input.value);
    if (input.type === 'number') {
        const n = Number(input.value) || DEFAULT_SETTINGS[input.id];
        return Math.min(Number(input.max), Math.max(Number(input.min), n));
    }
    return input.type === 'password' || input.tagName === 'INPUT' ? input.value.trim() : input.value;
}

function fill(s) {
    for (const k of fields) {
        if ($(k) === document.activeElement) continue;
        if ($(k).type === 'checkbox') $(k).checked = s[k];
        else $(k).value = s[k];
    }
    toggleSections();
}

function toggleSections() {
    for (const n of document.querySelectorAll('[data-provider]')) n.hidden = n.dataset.provider !== $('stt_provider').value;
    for (const n of document.querySelectorAll('[data-tt]')) n.hidden = n.dataset.tt !== $('translation_type').value;
    for (const n of document.querySelectorAll('[data-modes]')) n.hidden = !n.dataset.modes.split(' ').includes($('copilot').value);
}

for (const k of fields) {
    $(k).addEventListener('change', async () => {
        toggleSections();
        const value = read($(k));
        await saveSettings({ [k]: value });
        $('saved').textContent = 'Saved';
        setTimeout(() => { $('saved').textContent = ''; }, 1500);
    });
}
chrome.storage.onChanged.addListener(async () => fill(await loadSettings()));

$('btn-clear').addEventListener('click', async () => {
    if (!confirm('Delete all stored API keys?')) return;
    await clearSecrets();
    fill(await loadSettings());
});

$('btn-test').addEventListener('click', async () => {
    const out = $('test-result');
    const s = Object.fromEntries(['llm_url', 'llm_model', 'llm_api_key'].map((k) => [k, read($(k))]));
    let url;
    try { url = new URL(s.llm_url); } catch { url = null; }
    if (!url || !/^https?:$/.test(url.protocol) || !s.llm_model) {
        out.textContent = 'Enter a valid http(s) URL and a model name.';
        return;
    }
    // Must run first: permission prompts need the click's user gesture.
    const granted = await chrome.permissions.request({ origins: [`${url.protocol}//${url.hostname}/*`] });
    await saveSettings(s);
    out.textContent = granted ? 'Testing…' : 'Access not granted — trying anyway…';
    try {
        await complete(s, 'Reply with the single word: ok', { maxTokens: 200 });
        out.textContent = 'Connected.';
    } catch (err) {
        out.textContent = err.message;
    }
});

async function renderDocs() {
    const docs = await db.getAll('documents');
    $('docs').replaceChildren(...Object.values(PRESETS).flatMap((p) => p.docs.map(({ type, label }) => {
        const doc = docs.find((d) => d.docType === type);
        const status = el('span', { className: 'grow dim' }, doc ? `${doc.filename} — ${doc.chunks.length} excerpts` : 'No file');
        const file = el('input', { type: 'file', accept: '.pdf,.docx,.txt,.md', hidden: true });
        file.addEventListener('change', async () => {
            const f = file.files[0];
            if (!f) return;
            status.textContent = `Reading ${f.name}…`;
            try {
                await db.put('documents', { docType: type, filename: f.name, updatedAt: Date.now(), ...await readDocument(f) });
                await renderDocs();
            } catch (err) {
                status.textContent = err.message;
                file.value = '';
            }
        });
        const pick = el('button', { onclick: () => file.click() }, doc ? 'Replace' : 'Upload');
        const del = doc ? el('button', { className: 'danger', onclick: async () => { await db.remove('documents', type); renderDocs(); } }, 'Delete') : null;
        const row = el('div', { className: 'row', style: 'margin:6px 0' }, el('strong', { style: 'width:80px' }, label), status, file, pick, del);
        row.dataset.modes = p.id;
        return row;
    })));
    toggleSections();
}

fill(await loadSettings());
renderDocs();
