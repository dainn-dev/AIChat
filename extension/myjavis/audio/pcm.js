/** Collects float samples into fixed-size s16le frames. */
export class PcmFramer {
    constructor(frameSamples = 1600) { // 100 ms at 16 kHz
        this._frame = new Int16Array(frameSamples);
        this._n = 0;
    }

    /** @returns {ArrayBuffer[]} completed frames */
    push(float32) {
        const out = [];
        for (const raw of float32) {
            const v = Math.max(-1, Math.min(1, raw));
            this._frame[this._n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
            if (this._n === this._frame.length) {
                out.push(this._frame.buffer);
                this._frame = new Int16Array(this._n);
                this._n = 0;
            }
        }
        return out;
    }
}
