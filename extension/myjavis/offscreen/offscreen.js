// Hosts the running session. Offscreen documents only get chrome.runtime, so
// settings arrive in messages from the service worker.

import { Session } from './session.js';

let session = null;

const emit = (event) => chrome.runtime.sendMessage({ to: 'ui', tabId: session?.tabId ?? null, ...event }).catch(() => {});

const handlers = {
    async start(msg) {
        if (session) throw new Error('A session is already running.');
        session = new Session({
            ...msg,
            emit,
            onEnded: () => {
                session = null;
                // Let a pending `stop` reply out before the worker closes this document.
                setTimeout(() => chrome.runtime.sendMessage({ to: 'sw', type: 'ended' }).catch(() => {}), 50);
            },
        });
        try {
            await session.start();
        } catch (err) {
            const failed = session;
            session = null;
            failed.dispose();
            throw err;
        }
    },
    stop: () => session?.stop(),
    snapshot: () => session?.snapshot() ?? null,
    settings: (msg) => session?.updateSettings(msg.settings),
    suggest: (msg) => session?.suggest(msg.draft),
    summary: (msg) => session?.setSummary(msg.id, msg.text) ?? false,
    read: () => session?.readScreen() ?? null,
    region: (msg) => session?.setRegion(msg.region),
    hold: (msg) => session?.setHold(msg.on),
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.to !== 'offscreen' || sender.tab || !handlers[msg.type]) return false;
    Promise.resolve().then(() => handlers[msg.type](msg)).then(
        (result) => reply({ ok: true, result: result ?? null }),
        (err) => reply({ ok: false, error: err?.message || String(err) }),
    );
    return true;
});
