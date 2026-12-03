import { PcmFramer } from './pcm.js';

class PcmProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this._framer = new PcmFramer();
    }

    process([input]) {
        if (input[0]) {
            for (const frame of this._framer.push(input[0])) this.port.postMessage(frame, [frame]);
        }
        return true;
    }
}

registerProcessor('pcm', PcmProcessor);
