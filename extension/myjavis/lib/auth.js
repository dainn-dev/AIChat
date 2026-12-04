// The Chippi sign-in. Service worker only: it is the one place that refreshes
// tokens (a refresh token works once, so two refreshers would sign the user
// out), and storage.local is closed to content scripts (TRUSTED_CONTEXTS,
// entrypoints/background.ts). Tokens are never logged.

import { API_URL } from './config.js';
import { BackendError } from './backend.js';
import { loadSettings } from './settings.js';

const KEY = 'chippi_auth';
/** Refresh this long before the access token expires. */
const MARGIN_S = 60;

/** The claims of an access token (`sub`, `email`, `tier`, `exp`), or null. */
export function claimsOf(jwt) {
    try {
        const part = String(jwt).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const json = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4)));
        return json && typeof json === 'object' ? json : null;
    } catch {
        return null;
    }
}

const load = async () => (await chrome.storage.local.get(KEY))[KEY] || null;
const save = ({ access_token, refresh_token }) => chrome.storage.local.set({ [KEY]: { access_token, refresh_token } });

const isToken = (v) => typeof v === 'string' && v.length > 20 && v.length < 4096;

/** Stores tokens handed over by the portal. Returns the account email. */
export async function signIn(tokens) {
    if (!isToken(tokens?.access_token) || !isToken(tokens?.refresh_token)) {
        throw new BackendError('BAD_REQUEST', 'Bad sign-in.');
    }
    const claims = claimsOf(tokens.access_token);
    if (!claims?.sub || !claims.email) throw new BackendError('BAD_REQUEST', 'Bad sign-in.');
    refreshing = null;
    await save(tokens);
    return claims.email;
}

let refreshing = null;

async function refresh(auth) {
    let res;
    try {
        res = await fetch(`${API_URL}/auth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: auth.refresh_token }),
            signal: AbortSignal.timeout(15_000),
        });
    } catch (err) {
        throw new BackendError('NETWORK_ERROR', err?.message);
    }
    // A sign-in that landed meanwhile wins over this refresh.
    const current = await load();
    if (current?.refresh_token !== auth.refresh_token) return current?.access_token ?? null;
    if (res.status === 401) {
        // Revoked (signed out on the portal) or expired: signed out here too.
        await chrome.storage.local.remove(KEY);
        return null;
    }
    if (!res.ok) throw new BackendError('UPSTREAM_ERROR', `refresh ${res.status}`);
    const tokens = await res.json();
    if (!isToken(tokens?.access_token) || !isToken(tokens?.refresh_token)) {
        throw new BackendError('UPSTREAM_ERROR', 'bad refresh reply');
    }
    await save(tokens);
    return tokens.access_token;
}

/** A valid access token, refreshed when it is about to expire; null when signed out. */
export async function accessToken({ force = false } = {}) {
    const auth = await load();
    if (!auth) return null;
    const exp = claimsOf(auth.access_token)?.exp ?? 0;
    if (!force && exp - Date.now() / 1000 > MARGIN_S) return auth.access_token;
    // One refresh at a time; everyone waiting shares its result.
    refreshing ??= refresh(auth).finally(() => { refreshing = null; });
    return refreshing;
}

/**
 * Who is signed in, from the (refreshed) access token: its tier follows the
 * plan. `ownKeys`: the user chose their own keys and has the Max plan.
 */
export async function account() {
    let token = null;
    try {
        token = await accessToken();
    } catch {
        // Offline: fall back to the stored token's claims.
        token = (await load())?.access_token ?? null;
    }
    const claims = token ? claimsOf(token) : null;
    const tier = claims?.tier ?? null;
    const settings = await loadSettings();
    return {
        signedIn: Boolean(claims),
        email: claims?.email ?? null,
        tier,
        ownKeys: Boolean(settings.own_keys) && tier === 'max',
    };
}

/** Forgets the sign-in here and revokes it on the server (best effort). */
export async function signOut() {
    const auth = await load();
    refreshing = null;
    await chrome.storage.local.remove(KEY);
    if (!auth) return;
    await fetch(`${API_URL}/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: auth.refresh_token }),
        signal: AbortSignal.timeout(10_000),
    }).catch(() => {});
}
