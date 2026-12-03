// Transcript store: pairs originals with translations, per audio source.

const SENTENCE_END = /[.?!。？！…]["'”’)]?\s*$/;
const SOFT_SPLIT_CHARS = 160;
const SCREEN_CONTEXT_CHARS = 1500;

export class Transcript {
    /** @param {{ now?: () => number, onSegment?: (seg: object) => void }} [opts] */
    constructor({ now = () => Date.now(), onSegment = () => {} } = {}) {
        this._now = now;
        this._onSegment = onSegment;
        this._t0 = now();
        this._nextId = 1;
        this.segments = [];
        this._open = { tab: null, mic: null };
        this.provisional = { tab: '', mic: '' };
    }

    /** `ref` marks a complete utterance whose translation arrives with the same ref. */
    addOriginal(source, text, { speaker = null, language = null, ref = null } = {}) {
        let seg = this._open[source];
        const changed = speaker && seg?.speaker && speaker !== seg.speaker;
        if (changed && !text.trim()) return;
        if (seg && (changed || ref !== null)) {
            this.endpoint(source);
            seg = null;
        }
        if (!seg) {
            if (!text.trim()) return;
            seg = {
                id: this._nextId++, source, speaker, language, ref,
                original: '', translation: '',
                startMs: this._now() - this._t0, endMs: 0, ended: false,
            };
            text = text.trimStart();
            this.segments.push(seg);
            this._open[source] = seg;
        }
        seg.original += text;
        seg.speaker ??= speaker;
        seg.language ??= language;
        seg.endMs = this._now() - this._t0;
        if (ref !== null) this.endpoint(source);
        this._onSegment(seg);
    }

    addTranslation(source, text, { ref = null } = {}) {
        const mine = this.segments.filter((s) => s.source === source);
        let seg;
        if (ref !== null) {
            seg = mine.find((s) => s.ref === ref);
        } else {
            // A translation can land just after its segment closed and the
            // next one opened — give it to the untranslated predecessor.
            const [prev, last] = mine.slice(-2).length === 2 ? mine.slice(-2) : [null, mine.at(-1)];
            seg = prev && !prev.translation && last && !last.ended ? prev : last;
        }
        if (!seg) return;
        seg.translation = (seg.translation + text).trimStart();
        if (ref === null && !seg.ended && seg.original.length > SOFT_SPLIT_CHARS
            && SENTENCE_END.test(seg.original) && SENTENCE_END.test(seg.translation)) {
            this.endpoint(source);
        }
        this._onSegment(seg);
    }

    /** Text read from the shared screen. */
    addScreen(text) {
        const ms = this._now() - this._t0;
        const seg = {
            id: this._nextId++, source: 'screen', speaker: null, language: null, ref: null,
            original: text, translation: '', startMs: ms, endMs: ms, ended: true,
        };
        this.segments.push(seg);
        this._onSegment(seg);
    }

    setProvisional(source, text) {
        this.provisional[source] = text || '';
    }

    /** Close the open segment. Returns it, or null when nothing was open. */
    endpoint(source) {
        const seg = this._open[source];
        if (!seg) return null;
        seg.ended = true;
        this._open[source] = null;
        return seg;
    }

    /** Text of the turn still being spoken (committed part + provisional tail). */
    liveText(source) {
        return `${this._open[source]?.original || ''} ${this.provisional[source] || ''}`.replace(/\s+/g, ' ').trim();
    }

    recentLines(n, labels) {
        // The slide being discussed may be many lines old; always keep it.
        const screen = this.segments.findLast((s) => s.source === 'screen');
        const lines = this.segments.filter((s) => s.source !== 'screen').slice(-n)
            .map((s) => `- [${labels[s.source]}] ${s.original.trim()}`);
        if (screen) lines.unshift(`[Last read from the shared screen]\n${screen.original.slice(0, SCREEN_CONTEXT_CHARS)}\n[Dialogue]`);
        return lines.join('\n');
    }

    serialize() {
        return this.segments.filter((s) => s.original.trim()).map(
            ({ id, source, speaker, language, original, translation, startMs, endMs }) =>
                ({ id, source, speaker, language, original, translation, startMs, endMs }),
        );
    }
}
