// Decides when the screen shows something new worth reading. Pure: feed it
// small grayscale grids. A slide = the picture changed, then held still.
// Cells that keep moving (webcams, cursors, video) are ignored.

export const GRID_W = 64;
export const GRID_H = 36;
const CELL_DELTA = 18;      // gray levels that count as "this cell changed"
const STILL = 0.02;         // max share of moving cells in a still picture
const NEW = 0.06;           // min share of changed cells to be a new picture
const STILL_TICKS = 2;
const NOISY = 0.5;
const MIN_USABLE = 0.3;     // mostly moving → it is a video, not a slide
const MIN_CONTRAST = 12;    // blank or DRM-black frames
const HISTORY = 8;

export class ChangeDetector {
    constructor() {
        this._prev = null;
        this._activity = new Float32Array(GRID_W * GRID_H);
        this._still = 0;
        this._seen = []; // pictures already read, newest last
    }

    /**
     * @param {Uint8Array|Uint8ClampedArray} grid GRID_W × GRID_H gray values
     * @param {{x:number,y:number,w:number,h:number}|null} mask ignored area, 0..1
     * @returns {boolean} true when this picture should be read; call `accept` if it was
     */
    push(grid, mask = null) {
        const prev = this._prev;
        this._prev = grid;
        if (!prev) return false;
        const usable = [];
        for (let i = 0; i < grid.length; i++) {
            const moved = Math.abs(grid[i] - prev[i]) > CELL_DELTA;
            this._activity[i] = this._activity[i] * 0.7 + (moved ? 0.3 : 0);
            const x = (i % GRID_W + 0.5) / GRID_W;
            const y = (Math.floor(i / GRID_W) + 0.5) / GRID_H;
            const masked = mask && x >= mask.x && x <= mask.x + mask.w && y >= mask.y && y <= mask.y + mask.h;
            if (!masked && this._activity[i] < NOISY) usable.push(i);
        }
        this._usable = usable;
        if (usable.length < grid.length * MIN_USABLE) {
            this._still = 0;
            return false;
        }
        this._still = this._diff(grid, prev) <= STILL ? this._still + 1 : 0;
        if (this._still < STILL_TICKS) return false;
        let min = 255;
        let max = 0;
        for (const i of usable) {
            min = Math.min(min, grid[i]);
            max = Math.max(max, grid[i]);
        }
        if (max - min < MIN_CONTRAST) return false;
        return !this._seen.some((s) => this._diff(grid, s) < NEW);
    }

    /** Remember the latest picture as read. */
    accept() {
        if (this._prev) this._seen = [...this._seen, this._prev].slice(-HISTORY);
    }

    _diff(a, b) {
        let n = 0;
        for (const i of this._usable) if (Math.abs(a[i] - b[i]) > CELL_DELTA) n++;
        return n / this._usable.length;
    }
}
