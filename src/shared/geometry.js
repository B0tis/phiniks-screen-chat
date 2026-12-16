// Pure helpers for placing the overlay window on a display.

export const HORIZONTALS = ['left', 'center', 'right'];
export const VERTICALS = ['top', 'middle', 'bottom'];

export function splitAnchor(anchor) {
  const [v, h] = String(anchor || '').split('-');
  return {
    v: VERTICALS.includes(v) ? v : 'bottom',
    h: HORIZONTALS.includes(h) ? h : 'left',
  };
}

/** Replaces the horizontal part of an anchor: ('bottom-left', 'right') -> 'bottom-right'. */
export function withHorizontal(anchor, h) {
  return `${splitAnchor(anchor).v}-${HORIZONTALS.includes(h) ? h : 'left'}`;
}

/** Replaces the vertical part of an anchor: ('bottom-left', 'top') -> 'top-left'. */
export function withVertical(anchor, v) {
  return `${VERTICALS.includes(v) ? v : 'bottom'}-${splitAnchor(anchor).h}`;
}

/**
 * Guesses the anchor from where the window sits inside the work area, by
 * splitting it into thirds. Used after the user dragged the overlay by hand.
 */
export function inferAnchor(bounds, workArea) {
  const cx = bounds.x + bounds.width / 2 - workArea.x;
  const cy = bounds.y + bounds.height / 2 - workArea.y;
  const third = (pos, size, names) => names[Math.min(2, Math.max(0, Math.floor((pos / size) * 3)))];
  return `${third(cy, workArea.height, VERTICALS)}-${third(cx, workArea.width, HORIZONTALS)}`;
}

function clampSize(size, workArea, margin) {
  return {
    width: Math.min(size.width, Math.max(1, workArea.width - 2 * margin)),
    height: Math.min(size.height, Math.max(1, workArea.height - 2 * margin)),
  };
}

function xFor(h, workArea, width, margin) {
  if (h === 'left') return workArea.x + margin;
  if (h === 'right') return workArea.x + workArea.width - width - margin;
  return workArea.x + Math.round((workArea.width - width) / 2);
}

function yFor(v, workArea, height, margin) {
  if (v === 'top') return workArea.y + margin;
  if (v === 'bottom') return workArea.y + workArea.height - height - margin;
  return workArea.y + Math.round((workArea.height - height) / 2);
}

/**
 * Bounds for the window docked at `anchor` inside `workArea`.
 * With `horizontalOnly` the window keeps its current y position (clamped to the display).
 */
export function computeSnapBounds(workArea, current, anchor, margin = 24, { horizontalOnly = false, verticalOnly = false } = {}) {
  const m = Math.max(0, Number(margin) || 0);
  const { width, height } = clampSize(current, workArea, m);
  const { v, h } = splitAnchor(anchor);
  const x = xFor(h, workArea, width, m);
  let y = yFor(v, workArea, height, m);
  let finalX = x;
  if (horizontalOnly) {
    y = Math.min(Math.max(current.y, workArea.y), workArea.y + workArea.height - height);
  }
  if (verticalOnly) {
    finalX = Math.min(Math.max(current.x, workArea.x), workArea.x + workArea.width - width);
  }
  return { x: finalX, y, width, height };
}
