// OpenAI-compatible chat completions (plain and streaming).

const TIMEOUT_MS = 120_000;

/** Accept a full endpoint or a base URL such as https://host/v1. */
export function chatUrl(url) {
    const u = String(url || '').trim().replace(/\/+$/, '');
    return /\/chat\/completions$/.test(u) ? u : `${u}/chat/completions`;
}

/** Incremental SSE parser: returns the complete `data:` payloads in `chunk`. */
export class SseParser {
    constructor() {
        this._decoder = new TextDecoder();
        this._buf = '';
    }

    feed(bytes) {
        this._buf += this._decoder.decode(bytes, { stream: true });
        const lines = this._buf.split('\n');
        this._buf = lines.pop();
        return lines.map((l) => l.replace(/\r$/, ''))
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).replace(/^ /, ''));
    }
}

async function post(s, body, signal) {
    for (let attempt = 0; ; attempt++) {
        let resp;
        try {
            resp = await fetch(chatUrl(s.llm_url), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(s.llm_api_key ? { Authorization: `Bearer ${s.llm_api_key}` } : {}),
                },
                body: JSON.stringify(body),
                signal,
            });
        } catch (err) {
            if (signal.aborted) throw signal.reason;
            throw new Error(`cannot reach the LLM (${err.message}). Check the URL and that Settings granted access to it.`);
        }
        if (resp.ok) return resp;
        const text = (await resp.text()).slice(0, 500);
        // Some models reject these parameters; adapt once per parameter.
        if (resp.status === 400 && attempt < 2) {
            if (/max_tokens/.test(text) && 'max_tokens' in body) {
                const { max_tokens, ...rest } = body;
                body = { ...rest, max_completion_tokens: max_tokens };
                continue;
            }
            if (/temperature/.test(text) && 'temperature' in body) {
                const { temperature, ...rest } = body;
                body = rest;
                continue;
            }
        }
        throw new Error(`LLM HTTP ${resp.status}: ${text.slice(0, 200)}`);
    }
}

// `prompt` is a string or an array of OpenAI content parts (text + image).
function request(s, prompt, maxTokens, temperature, stream, system) {
    return {
        model: s.llm_model, temperature, max_tokens: maxTokens,
        ...(stream ? { stream: true } : {}),
        messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }],
    };
}

const withTimeout = (signal) => {
    const t = AbortSignal.timeout(TIMEOUT_MS);
    return signal ? AbortSignal.any([signal, t]) : t;
};

/** Joins the content deltas of a whole SSE body. */
function fromSse(text) {
    const parser = new SseParser();
    let full = '';
    for (const payload of parser.feed(new TextEncoder().encode(`${text}\n`))) {
        if (payload.trim() === '[DONE]') break;
        let msg;
        try { msg = JSON.parse(payload); } catch { continue; }
        if (msg.error) throw new Error(`LLM: ${msg.error.message || 'stream error'}`);
        const choice = msg.choices?.[0];
        full += choice?.delta?.content ?? choice?.message?.content ?? '';
    }
    return full;
}

/**
 * @param {Record<string, any>} s settings
 * @param {string | object[]} prompt
 * @param {{ maxTokens?: number, temperature?: number, signal?: AbortSignal, system?: string }} [options]
 */
export async function complete(s, prompt, { maxTokens = 400, temperature = 0.5, signal, system } = {}) {
    const resp = await post(s, request(s, prompt, maxTokens, temperature, false, system), withTimeout(signal));
    const text = await resp.text();
    let content;
    if (/^\s*(data|event|:)/.test(text)) {
        // Some gateways stream (SSE) even when `stream` is not requested.
        content = fromSse(text);
    } else {
        let root;
        try { root = JSON.parse(text); } catch { root = null; }
        if (root) content = root.choices?.[0]?.message?.content;
        // An SSE body with an unexpected prefix (BOM, `id:` line, …).
        else if (/^data:/m.test(text)) content = fromSse(text);
        else throw new Error(`LLM reply is not JSON: ${text.slice(0, 200)}`);
    }
    if (!content) throw new Error('LLM returned an empty reply (max_tokens may be too small for this model).');
    return content;
}

/** Stream a completion; resolves with the full text. Rejects on abort. */
export async function completeStream(s, prompt, { maxTokens = 400, signal, onDelta }) {
    const resp = await post(s, request(s, prompt, maxTokens, 0.5, true), withTimeout(signal));
    const parser = new SseParser();
    let full = '';
    for (const reader = resp.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) return full;
        for (const payload of parser.feed(value)) {
            if (payload.trim() === '[DONE]') return full;
            let msg;
            try { msg = JSON.parse(payload); } catch { continue; }
            if (msg.error) throw new Error(`LLM: ${msg.error.message || 'stream error'}`);
            const delta = msg.choices?.[0]?.delta?.content;
            if (delta) {
                full += delta;
                onDelta(delta);
            }
        }
    }
}
