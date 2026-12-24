// Pointer dragging for on-image handles: capture the pointer on the handle, report moves in
// coordinates normalised to `frame` (the overlay SVG), and clean up on release or cancel.

/**
 * Captures the pointer so a fast drag keeps reporting moves outside the handle. Synthetic pointers
 * (tests) cannot be captured; the drag then works while events reach the handle.
 */
export function capture(node: Element, pointerId: number): void {
  try {
    node.setPointerCapture(pointerId);
  } catch {
    // not an active pointer (synthetic event)
  }
}

export type DragMove = (u: number, v: number, event: PointerEvent) => void;

/**
 * Makes `node` draggable. `start` runs on pointerdown and returns the move handler for this drag
 * (or nothing to ignore it). Coordinates are not clamped.
 */
export function makeDraggable(node: Element, frame: Element, start: (u: number, v: number, event: PointerEvent) => DragMove | void): void {
  const uv = (e: PointerEvent): [number, number] => {
    const r = frame.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  node.addEventListener('pointerdown', (event) => {
    const e = event as PointerEvent;
    const move = start(...uv(e), e);
    if (!move) return;
    e.preventDefault();
    e.stopPropagation();
    capture(node, e.pointerId);
    const onMove = (ev: Event) => move(...uv(ev as PointerEvent), ev as PointerEvent);
    const stop = () => {
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', stop);
      node.removeEventListener('pointercancel', stop);
    };
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', stop);
    node.addEventListener('pointercancel', stop);
  });
}

const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Makes a handle reachable and movable from the keyboard: arrow keys move it by 0.01 of the frame, with Shift by 0.1. */
export function makeNudgeable(node: Element, label: string, move: (du: number, dv: number) => void): void {
  node.setAttribute('tabindex', '0');
  node.setAttribute('role', 'button');
  node.setAttribute('aria-label', label);
  node.addEventListener('keydown', (event) => {
    const e = event as KeyboardEvent;
    const d = ARROWS[e.key];
    if (!d) return;
    e.preventDefault();
    const step = e.shiftKey ? 0.1 : 0.01;
    move(d[0] * step, d[1] * step);
  });
}
