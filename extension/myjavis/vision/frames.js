import { GRID_H, GRID_W } from './change-detector.js';

const MAX_SIDE = 1600;

/** Reads frames from the captured tab's video track. */
export class FrameGrabber {
    constructor(stream) {
        this._video = document.createElement('video');
        this._video.muted = true;
        this._video.srcObject = new MediaStream(stream.getVideoTracks());
        this._video.play().catch(() => {});
    }

    _draw(region, size) {
        const { videoWidth: vw, videoHeight: vh } = this._video;
        if (!vw) throw new Error('No picture from the tab yet — try again in a moment.');
        const r = region || { x: 0, y: 0, w: 1, h: 1 };
        const sw = Math.max(1, r.w * vw);
        const sh = Math.max(1, r.h * vh);
        const [w, h] = size(sw, sh);
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(this._video, r.x * vw, r.y * vh, sw, sh, 0, 0, w, h);
        return { canvas, ctx };
    }

    /** Small grayscale grid for change detection. */
    grid(region) {
        const { ctx } = this._draw(region, () => [GRID_W, GRID_H]);
        const { data } = ctx.getImageData(0, 0, GRID_W, GRID_H);
        const out = new Uint8Array(GRID_W * GRID_H);
        for (let i = 0; i < out.length; i++) {
            out[i] = data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11;
        }
        return out;
    }

    async jpegDataUrl(region) {
        const { canvas } = this._draw(region, (w, h) => {
            const k = Math.min(1, MAX_SIDE / Math.max(w, h));
            return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
        });
        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return `data:image/jpeg;base64,${btoa(bin)}`;
    }
}

/** Overlay rect (tab fractions) expressed inside the captured region. */
export function maskInRegion(rect, region) {
    if (!rect || !region) return rect;
    return {
        x: (rect.x - region.x) / region.w, y: (rect.y - region.y) / region.h,
        w: rect.w / region.w, h: rect.h / region.h,
    };
}
