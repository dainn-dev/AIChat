import type { JSX } from 'preact';

/** Movement before a press counts as a drag rather than a click. */
const DRAG_PX = 5;

export interface DragHandlers {
  /** Total movement since the press. */
  move(dx: number, dy: number): void;
  end(): void;
}

/**
 * Pointer handlers that drag the button. The click that ends a drag must not
 * also open the panel: the click handler asks `endedDrag()` first.
 */
export function dragProps(drag: DragHandlers): {
  props: JSX.IntrinsicElements['button'];
  endedDrag(): boolean;
} {
  let start: { x: number; y: number; id: number } | null = null;
  let dragging = false;
  let swallow = false;
  const props: JSX.IntrinsicElements['button'] = {
    onPointerDown: (e) => {
      if (e.button !== 0 || !e.isTrusted) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      // Moves keep coming even once the pointer leaves the small button.
      e.currentTarget.setPointerCapture(e.pointerId);
      dragging = false;
      swallow = false;
    },
    onPointerMove: (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!dragging && Math.hypot(dx, dy) < DRAG_PX) return;
      dragging = true;
      drag.move(dx, dy);
    },
    onPointerUp: () => {
      if (dragging) {
        drag.end();
        swallow = true;
      }
      start = null;
      dragging = false;
    },
    onPointerCancel: () => {
      if (dragging) drag.end();
      start = null;
      dragging = false;
    },
  };
  return {
    props,
    endedDrag() {
      const was = swallow;
      swallow = false;
      return was;
    },
  };
}
