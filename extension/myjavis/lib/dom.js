export const $ = (id) => document.getElementById(id);

/** el('div', { className: 'x' }, 'text', child) — text is never parsed as HTML. */
export function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null));
    return node;
}

/** Call the service worker; rejects with its error message. */
export async function callSw(type, data = {}) {
    const resp = await chrome.runtime.sendMessage({ to: 'sw', type, ...data });
    if (!resp?.ok) throw new Error(resp?.error || 'Extension is not responding.');
    return resp.result;
}
