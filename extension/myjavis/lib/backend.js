// Calls to the Chippi service (docs: backend/docs/extension-api.md). Works in
// the service worker and in extension pages (side panel, options, sessions,
// offscreen). Only the service worker holds and refreshes the sign-in; every
// other context asks it for an access token.

import { API_URL, PORTAL_URL } from './config.js';
import { SseParser } from '../llm/client.js';

export const BILLING_URL = `${PORTAL_URL}/billing`;
export const CONNECT_URL = `${PORTAL_URL}/connect-extension`;
export const ACCOUNT_URL = `${PORTAL_URL}/account`;
export const STT_URL = `${API_URL.replace(/^http/, 'ws')}/v1/stt/stream`;

const TIMEOUT_MS = 60_000;
const PLAN_NAMES = { free: 'Free', plus: 'Plus', pro: 'Pro', max: 'Max' };
const METRICS = {
    assist: 'your assists',
    copilot: 'your copilot calls',
    vision: 'your screen reads',
    stt_seconds: 'your live subtitle minutes',
    reply: 'your replies',
};

/** The words shown to the user for a service error code. */
export function friendlyMessage(code, message = '', details = {}) {
    switch (code) {
        case 'NOT_SIGNED_IN':
        case 'UNAUTHORIZED':
            return 'Sign in to Chippi first: click the Chippi Assistant icon, then Sign in.';
        case 'UPGRADE_REQUIRED':
            return `This needs the ${PLAN_NAMES[details?.required_tier] || 'a paid'} plan. Upgrade at ${BILLING_URL}`;
        case 'QUOTA_EXCEEDED': {
            const what = METRICS[details?.metric] || 'your allowance';
            const when = details?.scope === 'monthly' ? 'this month' : 'today';
            return `You have used ${what} for ${when}. Upgrade for more at ${BILLING_URL}`;
        }
        case 'SPEND_CAP_EXCEEDED':
            return 'You reached today\'s usage cap. It resets at midnight UTC.';
        case 'AI_BAD_OUTPUT':
            return 'The AI gave no usable answer. Try again.';
        case 'UPSTREAM_ERROR':
            return 'The AI service is busy. Try again in a moment.';
        case 'NETWORK_ERROR':
            return 'Cannot reach Chippi. Check your connection.';
        case 'BAD_REQUEST':
            return message || 'The request was not accepted.';
        default:
            return message || 'Something went wrong. Please try again.';
    }
}

export class BackendError extends Error {
    constructor(code, message = '', details = undefined, status = 0) {
        super(friendlyMessage(code, message, details));
        this.code = code;
        this.details = details;
        this.status = status;
    }
}

// ── Token and account source ─────────────────────────────────

const askSw = async (type, data = {}) => {
    const resp = await chrome.runtime.sendMessage({ to: 'sw', type, ...data });
    if (!resp?.ok) throw new Error(resp?.error || 'Extension is not responding.');
    return resp.result;
};

let local = null;

/** The service worker serves tokens itself (it cannot message itself). */
export function useLocalAuth(source) {
    local = source;
}

/** A valid access token; `force` refreshes it. Throws NOT_SIGNED_IN. */
export async function accessToken({ force = false } = {}) {
    let token;
    try {
        token = local ? await local.accessToken({ force }) : await askSw('token', { force });
    } catch (err) {
        if (err instanceof BackendError) throw err;
        throw new BackendError('NETWORK_ERROR', err?.message);
    }
    if (!token) throw new BackendError('NOT_SIGNED_IN');
    return token;
}

/** `{ signedIn, email, tier, ownKeys }`; `ownKeys`: use the user's own keys (Max plan). */
export function accountInfo() {
    return local ? local.account() : askSw('account');
}

// ── HTTP ─────────────────────────────────────────────────────

async function errorOf(res) {
    const body = await res.json().catch(() => null);
    const e = body?.error || {};
    return new BackendError(e.code || (res.status === 401 ? 'UNAUTHORIZED' : 'UPSTREAM_ERROR'), e.message, e.details, res.status);
}

async function send(path, body, signal, force) {
    const token = await accessToken({ force });
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
        return await fetch(`${API_URL}${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
    } catch (err) {
        if (signal?.aborted) throw signal.reason;
        throw new BackendError('NETWORK_ERROR', err?.message);
    }
}

/** A token that expired in flight gets one retry with a refreshed token. */
async function call(path, body, signal) {
    let res = await send(path, body, signal, false);
    if (res.status === 401) res = await send(path, body, signal, true);
    if (!res.ok) throw await errorOf(res);
    return res;
}

/**
 * GET (no body) or POST; resolves with the JSON answer.
 * @param {string} path
 * @param {unknown} [body]
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<any>}
 */
export async function api(path, body = undefined, { signal } = {}) {
    return (await call(path, body, signal)).json();
}

/** POST to a server-sent events endpoint; `onEvent` gets each JSON event. */
export async function apiStream(path, body, { signal, onEvent }) {
    const res = await call(path, body, signal);
    const parser = new SseParser();
    for (const reader = res.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) return;
        for (const payload of parser.feed(value)) {
            let event;
            try { event = JSON.parse(payload); } catch { continue; }
            if (event.error) throw new BackendError(event.error.code, event.error.message, event.error.details);
            onEvent(event);
        }
    }
}

// ── Live-session request bodies ─────────────────────────────

/** The language being spoken and the one the user reads. */
export function languages(s) {
    return s.translation_type === 'two_way'
        ? { spoken: s.language_a, reading: s.language_b }
        : { spoken: s.source_language, reading: s.target_language };
}

const tail = (text, max) => (text.length > max ? text.slice(-max) : text);

/** Body of `/v1/live/hints` and `/v1/live/suggest`, within the server's limits. */
export function copilotBody(preset, s, { question, recent, context, draft }) {
    const { spoken, reading } = languages(s);
    return {
        preset: preset.id,
        suggestion_type: s.suggestion_type,
        spoken,
        reading,
        question: tail(question || '', 4000),
        recent: tail(recent || '', 8000),
        context: (context || '').slice(0, 12_000),
        ...(draft === undefined ? {} : { draft: tail(draft, 4000) }),
    };
}

/** Plans that include a feature (backend src/common/plans.ts). */
const FEATURE_TIERS = { copilot: ['plus', 'pro', 'max'], vision: ['plus', 'pro', 'max'], auto_translate: ['plus', 'pro', 'max'] };
export const planHas = (tier, feature) => FEATURE_TIERS[feature]?.includes(tier) ?? false;

/** Settings plus how this run reaches the AI: `mode` is `own` (Max keys) or `service`. */
export async function runtimeSettings(loadSettings) {
    const [s, account] = await Promise.all([loadSettings(), accountInfo()]);
    return { ...s, mode: account.ownKeys ? 'own' : 'service', tier: account.tier || null, signedIn: account.signedIn };
}
