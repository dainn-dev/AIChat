// Decides when a partially spoken question is stable enough to ask for hints.
// Pure: no timers, no DOM. Feed `observe` on every tick and `endpoint` when
// the speaker finishes.

const MIN_SPACING_MS = 1500;
const MAX_PER_TURN = 3;
const MAX_PER_MINUTE = 20;
const STABLE_OBSERVATIONS = 2;

const normalize = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();

function isMeaningful(t) {
    const cjk = (t.match(/[一-鿿぀-ヿ가-힯]/g) || []).length;
    return t.split(' ').filter(Boolean).length >= 4 || cjk >= 12;
}

export class EarlyScheduler {
    /** @param {{ now?: () => number, fire: (text: string) => void, cancel: () => void }} o */
    constructor({ now = () => Date.now(), fire, cancel }) {
        this._now = now;
        this._fire = fire;
        this._cancel = cancel;
        this._fires = []; // timestamps in the last minute
        this._inFlight = false;
        this._resetTurn();
    }

    _resetTurn() {
        this._last = '';
        this._stable = 0;
        this._turnFires = 0;
        this._fired = '';
    }

    observe(text) {
        const t = normalize(text);
        if (!t) return;
        if (t === this._last) {
            if (++this._stable >= STABLE_OBSERVATIONS) this._try(t);
            return;
        }
        // The recognizer rewrote what we already asked about — drop that answer.
        if (this._inFlight && !t.startsWith(this._fired)) this._abort();
        this._last = t;
        this._stable = 1;
    }

    /** Speaker finished; `text` is the final wording of the turn. */
    endpoint(text) {
        const t = normalize(text) || this._last;
        if (t && t !== this._fired) {
            if (this._inFlight && isMeaningful(t)) this._abort();
            this._try(t, true);
        }
        this._resetTurn();
    }

    done() {
        this._inFlight = false;
    }

    _abort() {
        this._inFlight = false;
        this._cancel();
    }

    _try(t, final = false) {
        if (this._inFlight || t === this._fired || !isMeaningful(t)) return;
        const now = this._now();
        this._fires = this._fires.filter((x) => x > now - 60_000);
        if (this._fires.length >= MAX_PER_MINUTE) return;
        if (!final && (this._turnFires >= MAX_PER_TURN || now - (this._fires.at(-1) ?? -Infinity) < MIN_SPACING_MS)) return;
        this._fires.push(now);
        this._turnFires++;
        this._fired = t;
        this._inFlight = true;
        this._fire(t);
    }
}
