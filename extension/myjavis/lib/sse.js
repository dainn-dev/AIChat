// Server-sent events from the Chippi service (/v1/live/hints).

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
