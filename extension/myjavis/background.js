// Service worker: opens the panel, starts/stops the offscreen session and
// relays its events to the captured tab. Keeps no state of its own — Chrome
// may kill it at any time.

import { loadSettings, missingConfig } from './lib/settings.js';
import * as auth from './lib/auth.js';
import { CONNECT_URL, runtimeSettings, useLocalAuth } from './lib/backend.js';
import { PORTAL_URL } from './lib/config.js';

// This worker holds the sign-in; pages and the offscreen session ask it.
useLocalAuth(auth);
const sessionSettings = () => runtimeSettings(loadSettings);

const OFFSCREEN = 'offscreen/offscreen.html';
const OVERLAY_EVENTS = new Set(['state', 'segment', 'provisional']);

// API keys are kept from content scripts by entrypoints/background.ts.

// The toolbar button opens the Chippi Assistant popup, whose "Live subtitles" button
// opens this panel. Opening the popup or pressing the shortcut grants
// activeTab, which tabCapture needs for that tab.
chrome.commands.onCommand.addListener((command, tab) => {
    // sidePanel is missing until a newly added permission takes effect.
    if (command !== 'open-panel' || !tab || !chrome.sidePanel?.open) return;
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
});

async function hasOffscreen() {
    const found = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    return found.length > 0;
}

async function closeOffscreen() {
    if (await hasOffscreen()) await chrome.offscreen.closeDocument();
    chrome.action.setBadgeText({ text: '' });
}

async function callOffscreen(type, data = {}) {
    if (!(await hasOffscreen())) return null;
    const resp = await chrome.runtime.sendMessage({ to: 'offscreen', type, ...data });
    if (!resp?.ok) throw new Error(resp?.error || 'The session is not responding.');
    return resp.result;
}

async function injectOverlay(tabId) {
    try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content/overlay.js'] });
        return true;
    } catch {
        return false; // restricted page, or the tab moved to another site
    }
}

function explainCapture(err) {
    if (/not been invoked|activeTab/i.test(err.message)) {
        return new Error('On the tab you want to translate, click the Chippi Assistant icon (or press Alt+Shift+J), then press ▶.');
    }
    if (/chrome pages|cannot be captured/i.test(err.message)) return new Error('The browser does not allow capturing this page.');
    if (/active stream/i.test(err.message)) return new Error('This tab is already being captured. Reload the tab or stop the other capture, then try again.');
    return err;
}

let starting = false;

async function start({ tabId }) {
    if (starting) throw new Error('Already starting…');
    starting = true;
    try {
        const settings = await sessionSettings();
        if (settings.mode === 'own') {
            const missing = missingConfig(settings);
            if (missing) throw new Error(missing);
        } else if (!settings.signedIn) {
            throw new Error('Sign in to Chippi first: click the Chippi Assistant icon, then Sign in.');
        }
        if (await hasOffscreen()) {
            if (await callOffscreen('snapshot')) throw new Error('A session is already running.');
            await closeOffscreen();
        }
        await chrome.offscreen.createDocument({
            url: OFFSCREEN, reasons: ['USER_MEDIA'], justification: 'Capture tab and microphone audio for live subtitles.',
        });
        try {
            const tab = await chrome.tabs.get(tabId);
            const streamId = settings.audio_source === 'mic' ? null
                : await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }).catch((e) => { throw explainCapture(e); });
            if (settings.overlay_enabled) await injectOverlay(tabId);
            await callOffscreen('start', {
                tabId, tabTitle: tab.title || 'Session', streamId, source: settings.audio_source, settings,
            });
        } catch (err) {
            await closeOffscreen();
            throw err;
        }
        chrome.action.setBadgeBackgroundColor({ color: '#d33' });
        chrome.action.setBadgeText({ text: 'ON' });
    } finally {
        starting = false;
    }
}

const handlers = {
    start,
    stop: () => callOffscreen('stop'),
    snapshot: () => callOffscreen('snapshot'),
    suggest: ({ draft }) => callOffscreen('suggest', { draft }),
    summary: ({ id, text }) => callOffscreen('summary', { id, text }),
    read: () => callOffscreen('read'),
    region: ({ region }) => callOffscreen('region', { region }),
    overlay: ({ tabId, action }) => chrome.tabs.sendMessage(tabId, { to: 'ui', type: 'overlay', action }).catch(() => null),
    hold: ({ on }) => callOffscreen('hold', { on }),
    ended: closeOffscreen,
    // Extension pages only (checked below); content scripts never get a token.
    token: ({ force }) => auth.accessToken({ force: force === true }),
    account: () => auth.account(),
    signOut: () => auth.signOut(),
    signIn: () => chrome.tabs.create({ url: CONNECT_URL }).then(() => null),
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    // Only our own pages may talk to us; content scripts have a web origin.
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    if (msg?.to === 'ui') {
        if (msg.tabId != null && OVERLAY_EVENTS.has(msg.type)) chrome.tabs.sendMessage(msg.tabId, msg).catch(() => {});
        return false;
    }
    if (msg?.to !== 'sw' || !handlers[msg.type]) return false;
    Promise.resolve().then(() => handlers[msg.type](msg)).then(
        (result) => reply({ ok: true, result: result ?? null }),
        (err) => reply({ ok: false, error: err?.message || String(err) }),
    );
    return true;
});

// A reload drops the overlay; put it back while the session runs.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
    if (info.status !== 'complete') return;
    const snap = await callOffscreen('snapshot').catch(() => null);
    if (snap?.state.tabId !== tabId || !snap.state.display.enabled) return;
    if (await injectOverlay(tabId)) {
        chrome.tabs.sendMessage(tabId, { to: 'ui', type: 'state', state: snap.state }).catch(() => {});
    }
});

// The portal's /connect-extension page hands over a sign-in
// (externally_connectable lists only the portal origin; checked again here).
chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
    if (sender.origin !== PORTAL_URL) return false;
    if (msg?.type === 'chippi.ping') {
        reply({ ok: true });
        return false;
    }
    if (msg?.type !== 'chippi.connect') return false;
    auth.signIn(msg).then(
        (email) => reply({ ok: true, email }),
        () => reply({ ok: false }),
    );
    return true;
});

chrome.storage.onChanged.addListener(async (_changes, area) => {
    if (area !== 'local') return;
    const settings = await sessionSettings().catch(() => null);
    if (!settings) return;
    const snap = await callOffscreen('snapshot').catch(() => null);
    if (!snap) return;
    if (settings.overlay_enabled && !snap.state.display.enabled) await injectOverlay(snap.state.tabId);
    await callOffscreen('settings', { settings }).catch(() => {});
});
