import { $, el } from '../lib/dom.js';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../lib/settings.js';
import { LANGUAGES } from '../lib/languages.js';
import * as db from '../lib/db.js';
import { PRESETS } from '../copilot/presets.js';
import { readDocument } from '../copilot/documents.js';
import { ACCOUNT_URL, BILLING_URL, accountInfo } from '../lib/backend.js';
import { callSw } from '../lib/dom.js';

for (const sel of document.querySelectorAll('[data-langs]')) {
    if (sel.dataset.langs === 'auto') sel.append(new Option('Detect automatically', 'auto'));
    for (const [code, name] of Object.entries(LANGUAGES)) sel.append(new Option(name, code));
}

// audio_source lives in the side panel only.
const fields = Object.keys(DEFAULT_SETTINGS).filter((k) => $(k));

function read(input) {
    if (input.type === 'checkbox') return input.checked;
    if (input.type === 'range') return Number(input.value);
    if (input.type === 'number') {
        const n = Number(input.value) || DEFAULT_SETTINGS[input.id];
        return Math.min(Number(input.max), Math.max(Number(input.min), n));
    }
    return input.tagName === 'INPUT' ? input.value.trim() : input.value;
}

// Typed but not saved yet: never overwritten by fill().
const dirty = new Set();
function renderDirty(message) {
    document.querySelector('.savebar').classList.toggle('dirty', dirty.size > 0);
    $('dirty').textContent = message ?? (dirty.size ? 'Unsaved changes' : '');
}

function fill(s) {
    for (const k of fields) {
        if ($(k) === document.activeElement || dirty.has(k)) continue;
        if ($(k).type === 'checkbox') $(k).checked = s[k];
        else $(k).value = s[k];
    }
    toggleSections();
}

function toggleSections() {
    for (const n of document.querySelectorAll('[data-tt]')) n.hidden = n.dataset.tt !== $('translation_type').value;
    for (const n of document.querySelectorAll('[data-modes]')) n.hidden = !n.dataset.modes.split(' ').includes($('copilot').value);
}

function flash(message) {
    renderDirty(message);
    setTimeout(() => renderDirty(), 1500);
}

for (const k of fields) {
    $(k).addEventListener('input', () => {
        dirty.add(k);
        renderDirty();
    });
    const save = async () => {
        toggleSections();
        await saveSettings({ [k]: read($(k)) });
        dirty.delete(k);
        flash('Saved');
    };
    $(k).addEventListener('change', save);
    // No change event when the text went back to its value at focus (e.g. after Ctrl+S).
    $(k).addEventListener('blur', () => { if (dirty.has(k)) save(); });
}

async function saveAll() {
    const keys = [...dirty];
    if (keys.length) await saveSettings(Object.fromEntries(keys.map((k) => [k, read($(k))])));
    keys.forEach((k) => dirty.delete(k));
    flash('All changes saved');
}
$('btn-save').addEventListener('click', () => saveAll().catch((e) => renderDirty(`Not saved: ${e.message}`)));
document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveAll().catch((err) => renderDirty(`Not saved: ${err.message}`));
    }
});
window.addEventListener('beforeunload', (e) => { if (dirty.size) e.preventDefault(); });
chrome.storage.onChanged.addListener(async () => {
    fill(await loadSettings());
    renderAccount();
});

const link = (href, text) => el('a', { href, target: '_blank', rel: 'noreferrer' }, text);
const formatVnd = (value) => `${Number(value || 0).toLocaleString('vi-VN')}₫`;

async function renderAccount() {
    const box = $('account');
    let a;
    try {
        a = await accountInfo();
    } catch (err) {
        box.replaceChildren(el('span', { className: 'dim' }, err.message));
        return;
    }
    if (!a.signedIn) {
        box.replaceChildren(
            el('span', { className: 'grow dim' }, 'Not signed in. Sign in to use translation, replies, subtitles and the copilot.'),
            el('button', { className: 'primary', onclick: () => callSw('signIn') }, 'Sign in'),
        );
    } else {
        box.replaceChildren(
            el('span', { className: 'grow' }, el('strong', {}, a.email), a.wallet ? ` · Wallet ${formatVnd(a.wallet.balance_vnd)}` : ''),
            link(BILLING_URL, 'Wallet'),
            link(ACCOUNT_URL, 'Account'),
            el('button', { onclick: async () => { await callSw('signOut'); renderAccount(); } }, 'Sign out'),
        );
    }
}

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
renderAccount();
