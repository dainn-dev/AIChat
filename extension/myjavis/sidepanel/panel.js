import { $, el, callSw } from '../lib/dom.js';
import { setIcon } from '../lib/icons.js';
import { runtimeSettings } from '../lib/backend.js';
import { loadSettings, saveSettings } from '../lib/settings.js';
import * as db from '../lib/db.js';
import { presetFor, PLAIN_LABELS } from '../copilot/presets.js';
import { summarize } from '../copilot/summary.js';

// Settings chosen in the header; captions for the status line.
const CHOICES = {
    audio_source: { both: 'Tab + mic', tab: 'Tab', mic: 'Mic' },
    copilot: { off: '', interview: 'Interview', meeting: 'Meeting' },
};
const chosen = {};
function renderChoice(key, value) {
    chosen[key] = value;
    $(key).value = value;
}
for (const key of Object.keys(CHOICES)) {
    $(key).addEventListener('change', () => {
        chosen[key] = $(key).value;
        saveSettings({ [key]: $(key).value });
        renderState();
    });
}
const STATUS_SOURCES = { tab: 'Tab', mic: 'Micro' };
const transcript = $('transcript');
let state = { running: false };
let busy = false;
let picking = false;
let sessionId = null; // current session, or the one that just ended
let summary = '';
const rows = new Map();
const live = {};

function showError(message) {
    $('error').textContent = message || '';
    $('error').hidden = !message;
}

function renderState() {
    if (state.running) setIcon($('btn-toggle'), 'stop', 'Stop');
    else setIcon($('btn-toggle'), 'play', 'Start live subtitles on this tab');
    $('btn-toggle').disabled = busy;
    $('btn-toggle').classList.toggle('running', Boolean(state.running));
    $('audio_source').disabled = state.running;
    $('copilot-box').hidden = !state.running || state.copilot === 'off';
    if (state.startedAt) sessionId = state.startedAt;
    $('summary-box').hidden = !sessionId;
    $('vision-box').hidden = !state.vision?.ready;
    $('btn-read').disabled = picking || Boolean(state.vision?.reading);
    $('btn-region').disabled = picking;
    $('btn-cancel-region').hidden = !picking;
    if (state.vision?.region) setIcon($('btn-region'), 'fullscreen', 'Read the whole tab');
    else setIcon($('btn-region'), 'crop', 'Choose an area to read');
    if (state.vision?.reading) $('vision-status').textContent = 'Reading…';
    else if ($('vision-status').textContent === 'Reading…') $('vision-status').textContent = '';
    if (state.hold) setIcon($('btn-hold'), 'play', 'Resume suggestions');
    else setIcon($('btn-hold'), 'pause', 'Hold the current suggestions');
    $('hold-label').textContent = { auto: '(held while you speak)', manual: '(held)' }[state.hold] || '';
    const parts = Object.entries(state.status || {}).map(([src, st]) => `${STATUS_SOURCES[src] || src}: ${st}`);
    $('status').textContent = state.running
        ? [state.title, CHOICES.audio_source[chosen.audio_source], CHOICES.copilot[state.copilot ?? chosen.copilot]].filter(Boolean).join(' · ')
        : '';
    $('live').title = state.running ? parts.join(', ') : '';
    $('live').hidden = !state.running;
}

const nearBottom = () => transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 80;

function appendScrolled(fn) {
    const stick = nearBottom();
    fn();
    if (stick) transcript.scrollTop = transcript.scrollHeight;
}

function renderSegment(s) {
    appendScrolled(() => {
        const row = el('div', { className: `seg ${s.source}` },
            el('div', { className: 'who' }, (state.labels?.[s.source] || s.source)
                + (s.speaker && s.source === 'tab' ? ` · speaker ${s.speaker}` : '')),
            el('div', { className: 'orig' }, s.original),
            s.translation ? el('div', { className: 'tr' }, s.translation) : null);
        if (rows.has(s.id)) rows.get(s.id).replaceWith(row);
        else transcript.insertBefore(row, live.tab || live.mic || null);
        rows.set(s.id, row);
    });
}

function renderProvisional(source, text) {
    appendScrolled(() => {
        if (!text.trim()) {
            live[source]?.remove();
            delete live[source];
            return;
        }
        if (!live[source]) transcript.append(live[source] = el('div', { className: 'live' }));
        live[source].textContent = text;
    });
}

function renderSuggestions(items) {
    $('suggestions').replaceChildren(...items.map((it) => el('div', { className: 'sug' },
        it.target ? el('div', {}, it.target) : null,
        it.translation ? el('div', { className: it.target ? 'dim' : '' }, it.translation) : null)));
}

function renderSummary(text) {
    summary = text;
    $('summary').textContent = text;
    if (text) setIcon($('btn-summary'), 'refresh', 'Update the summary');
    else setIcon($('btn-summary'), 'summary', 'Summarize key points');
    $('btn-copy-summary').hidden = !text;
}

function reset() {
    sessionId = null;
    renderSummary('');
    rows.clear();
    delete live.tab;
    delete live.mic;
    transcript.replaceChildren();
    $('hint').textContent = '';
    renderSuggestions([]);
}

chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.to !== 'ui') return;
    if (msg.type === 'state') { state = msg.state; renderState(); }
    else if (msg.type === 'segment') renderSegment(msg.segment);
    else if (msg.type === 'provisional') renderProvisional(msg.source, msg.text);
    else if (msg.type === 'hint') $('hint').textContent = msg.text;
    else if (msg.type === 'suggestions') renderSuggestions(msg.items);
    else if (msg.type === 'error') showError(msg.message);
});

// Offscreen documents cannot prompt, so get mic permission from a tab first.
async function micReady() {
    const { state: perm } = await navigator.permissions.query({ name: 'microphone' });
    if (perm === 'granted') return true;
    chrome.tabs.create({ url: chrome.runtime.getURL('permissions/permissions.html') });
    showError('Allow the microphone in the new tab, then return to your tab and press ▶ again.');
    return false;
}

// The same page runs in the side panel or, popped out, in its own window
// that can be moved to another screen.
const DETACHED = new URLSearchParams(location.search).has('window');
const PANEL_URL = chrome.runtime.getURL('sidepanel/panel.html');
const BOUNDS_KEY = 'panel_window';

/** The tab ▶ starts on: the active tab of the browser window in use. */
async function targetTab() {
    if (!DETACHED) return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
    const [tab] = win ? await chrome.tabs.query({ active: true, windowId: win.id }) : [];
    if (!tab) throw new Error('Open the tab to translate in a browser window first.');
    return tab;
}

async function popOut() {
    const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'] })
        .then((all) => all.filter((c) => c.documentUrl?.startsWith(`${PANEL_URL}?window`)));
    if (open) {
        await chrome.windows.update(open.windowId, { focused: true });
    } else {
        const { [BOUNDS_KEY]: b } = await chrome.storage.local.get(BOUNDS_KEY);
        await chrome.windows.create({
            url: `${PANEL_URL}?window`, type: 'popup', focused: true,
            ...(b ? { left: b.left, top: b.top, width: b.width, height: b.height } : { width: 420, height: 720 }),
        });
    }
    window.close(); // closes the side panel
}

// Known before the click: sidePanel.open must run right inside the user gesture.
let browserWindowId = null;
const trackWindow = (id) => chrome.windows.get(id).then((w) => {
    if (w.type === 'normal') browserWindowId = w.id;
}, () => {});
if (DETACHED) {
    chrome.windows.getLastFocused({ windowTypes: ['normal'] }).then((w) => { browserWindowId = w.id; }, () => {});
    chrome.windows.onFocusChanged.addListener((id) => { if (id !== chrome.windows.WINDOW_ID_NONE) trackWindow(id); });
}

async function dock() {
    if (browserWindowId == null || !chrome.sidePanel?.open) throw new Error('Open a browser window first.');
    await chrome.sidePanel.open({ windowId: browserWindowId });
    window.close();
}

if (DETACHED) {
    document.documentElement.classList.add('detached');
    const hint = $('transcript').querySelector('p.dim');
    if (hint) hint.textContent = 'Switch to the tab to translate in your browser window, choose the audio and copilot, then press ▶ here.';
    // Remember where the window was, e.g. on the second screen.
    const saveBounds = () => chrome.storage.local.set({ [BOUNDS_KEY]: {
        left: window.screenX, top: window.screenY, width: window.outerWidth, height: window.outerHeight,
    } });
    let boundsTimer;
    const scheduleSave = () => { clearTimeout(boundsTimer); boundsTimer = setTimeout(saveBounds, 400); };
    window.addEventListener('resize', scheduleSave);
    // There is no move event: poll the position while the window is open.
    let last = `${window.screenX},${window.screenY}`;
    setInterval(() => {
        const now = `${window.screenX},${window.screenY}`;
        if (now !== last) { last = now; scheduleSave(); }
    }, 1000);
    window.addEventListener('pagehide', saveBounds);
}
setIcon($('btn-popout'), DETACHED ? 'dock' : 'popout', DETACHED ? 'Back to the side panel' : 'Pop out into a window');
$('btn-popout').addEventListener('click', () => (DETACHED ? dock() : popOut()).catch((e) => showError(e.message)));

$('btn-toggle').addEventListener('click', async () => {
    showError('');
    busy = true;
    renderState();
    try {
        if (state.running) {
            await callSw('stop');
        } else {
            const tab = await targetTab();
            const { audio_source } = await loadSettings();
            if (audio_source !== 'tab' && !(await micReady())) return;
            reset();
            await callSw('start', { tabId: tab.id });
        }
    } catch (err) {
        showError(err.message);
    } finally {
        busy = false;
        renderState();
    }
});

$('btn-hold').addEventListener('click', () => callSw('hold', { on: !state.hold }).catch((e) => showError(e.message)));
$('btn-read').addEventListener('click', async () => {
    showError('');
    try {
        const found = await callSw('read');
        $('vision-status').textContent = found ? '' : 'Nothing to read';
    } catch (err) {
        showError(err.message);
    }
});

$('btn-region').addEventListener('click', async () => {
    showError('');
    try {
        let region = null;
        if (!state.vision.region) {
            $('vision-status').textContent = 'Drag on the page…';
            picking = true;
            renderState();
            region = await chrome.tabs.sendMessage(state.tabId, { to: 'ui', type: 'pick-region' })
                .catch(() => { throw new Error('Cannot draw on this page. Turn the subtitle overlay on in Settings, then press ▶ again.'); });
            if (!region) return;
        }
        await callSw('region', { region });
    } catch (err) {
        showError(err.message);
    } finally {
        if (picking) $('vision-status').textContent = '';
        picking = false;
        renderState();
    }
});

function cancelPick() {
    if (picking) chrome.tabs.sendMessage(state.tabId, { to: 'ui', type: 'cancel-pick' }).catch(() => {});
}
$('btn-cancel-region').addEventListener('click', cancelPick);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cancelPick(); });

$('auto-read').addEventListener('change', () => saveSettings({ vision_mode: $('auto-read').checked ? 'auto' : 'manual' }));

// Icons whose look never changes; the others are set by renderState/renderSummary.
setIcon($('btn-sessions'), 'history', 'Saved sessions');
setIcon($('btn-settings'), 'settings', 'Settings');
setIcon($('btn-read'), 'read', 'Read screen');
setIcon($('btn-cancel-region'), 'close', 'Cancel');
setIcon($('btn-copy-summary'), 'copy', 'Copy summary');
setIcon($('btn-suggest'), 'spark', 'Suggest');
renderState();
renderSummary('');

$('btn-settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('btn-sessions').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('sessions/sessions.html') }));

$('ask').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('ask').querySelector('button');
    btn.disabled = true;
    showError('');
    try {
        await callSw('suggest', { draft: $('draft').value });
        $('draft').value = '';
    } catch (err) {
        showError(err.message);
    } finally {
        btn.disabled = false;
    }
});

$('btn-summary').addEventListener('click', async () => {
    const id = sessionId;
    $('btn-summary').disabled = true;
    $('summary').textContent = 'Summarizing…';
    showError('');
    try {
        const live = await callSw('snapshot');
        const source = live?.state.startedAt === id
            ? { copilot: live.state.copilot, segments: live.segments } : await db.get('sessions', id);
        const labels = presetFor(source?.copilot)?.labels || PLAIN_LABELS;
        const text = await summarize(source?.segments || [], labels, await runtimeSettings(loadSettings));
        // The running session saves it; a finished one is updated directly.
        if (!(await callSw('summary', { id, text }))) {
            const saved = await db.get('sessions', id);
            if (saved) await db.put('sessions', { ...saved, summary: text });
        }
        if (id === sessionId) renderSummary(text);
    } catch (err) {
        if (id === sessionId) renderSummary(summary);
        showError(err.message);
    } finally {
        $('btn-summary').disabled = false;
    }
});

$('btn-copy-summary').addEventListener('click', async () => {
    await navigator.clipboard.writeText(summary);
    setIcon($('btn-copy-summary'), 'check', 'Copied');
    setTimeout(() => setIcon($('btn-copy-summary'), 'copy', 'Copy summary'), 1500);
});

async function loadQuick() {
    const s = await loadSettings();
    for (const key of Object.keys(CHOICES)) renderChoice(key, s[key]);
    $('auto-read').checked = s.vision_mode === 'auto';
}
chrome.storage.onChanged.addListener(loadQuick);

await loadQuick();
const snap = await callSw('snapshot').catch(() => null);
if (snap) {
    state = snap.state;
    reset();
    snap.segments.forEach(renderSegment);
    for (const [src, t] of Object.entries(snap.provisional)) renderProvisional(src, t);
    $('hint').textContent = snap.hint;
    renderSummary(snap.summary);
    renderSuggestions(snap.suggestions);
    transcript.scrollTop = transcript.scrollHeight;
}
renderState();
