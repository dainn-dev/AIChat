/** What a meeting hint answers when nothing is directed at the user. */
export const SILENCE_TOKEN = 'NONE';

export function isSilent(full) {
    return full.trim().replace(/[.!]+$/, '').toUpperCase() === SILENCE_TOKEN;
}

/** Holds deltas back while they could still spell the token. */
export class SilenceFilter {
    constructor() {
        this._pending = '';
        this._released = false;
    }

    push(delta) {
        if (this._released) return delta;
        this._pending += delta;
        const head = this._pending.trimStart().toUpperCase();
        if (SILENCE_TOKEN.startsWith(head) || isSilent(head)) return '';
        this._released = true;
        return this._pending;
    }
}
