const STT_SAMPLE_RATE = 16000;

/** Open tab audio (and low-rate video for screen reading) from a tabCapture stream id. */
export function openTab(streamId, withVideo) {
    return navigator.mediaDevices.getUserMedia({
        audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
        video: withVideo && {
            mandatory: {
                chromeMediaSource: 'tab', chromeMediaSourceId: streamId,
                maxWidth: 1920, maxHeight: 1080, maxFrameRate: 5,
            },
        },
    });
}

export function openMic() {
    return navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
}

/**
 * Stream → 16 kHz mono s16le frames. The 16 kHz AudioContext does the
 * (filtered) resampling. `monitor` plays the stream back: capturing a tab
 * mutes it for the user otherwise.
 * @returns {Promise<{ stop: () => void }>}
 */
export async function pump(stream, onPcm, { monitor = false } = {}) {
    const contexts = [];
    const stop = () => {
        stream.getTracks().forEach((t) => t.stop());
        contexts.forEach((c) => c.close().catch(() => {}));
    };
    try {
        if (monitor) {
            const out = new AudioContext();
            contexts.push(out);
            out.createMediaStreamSource(stream).connect(out.destination);
            await out.resume();
        }
        const ctx = new AudioContext({ sampleRate: STT_SAMPLE_RATE });
        contexts.push(ctx);
        await ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
        const node = new AudioWorkletNode(ctx, 'pcm', {
            numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit',
        });
        node.port.onmessage = (e) => onPcm(e.data);
        ctx.createMediaStreamSource(stream).connect(node);
        await ctx.resume();
    } catch (err) {
        stop();
        throw err;
    }
    return { stop };
}
