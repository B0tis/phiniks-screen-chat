import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSnapBounds, withHorizontal, splitAnchor } from '../src/shared/geometry.js';
import { normalizeSettings } from '../src/shared/defaults.js';

const work = { x: 0, y: 0, width: 1920, height: 1032 };
const left = { x: -1920, y: 0, width: 1920, height: 1032 }; // monitor left of the primary one
const size = { x: 100, y: 300, width: 440, height: 620 };

test('computeSnapBounds docks to all corners with margin', () => {
  assert.deepEqual(computeSnapBounds(work, size, 'top-left', 24), { x: 24, y: 24, width: 440, height: 620 });
  assert.deepEqual(computeSnapBounds(work, size, 'bottom-right', 24), { x: 1456, y: 388, width: 440, height: 620 });
  assert.deepEqual(computeSnapBounds(work, size, 'middle-center', 0), { x: 740, y: 206, width: 440, height: 620 });
});

test('computeSnapBounds works on monitors with negative coordinates', () => {
  assert.deepEqual(computeSnapBounds(left, size, 'bottom-left', 10), { x: -1910, y: 402, width: 440, height: 620 });
  assert.equal(computeSnapBounds(left, size, 'top-right', 10).x, -10 - 440);
});

test('horizontalOnly keeps the vertical position and clamps it into the display', () => {
  assert.deepEqual(computeSnapBounds(work, size, 'bottom-right', 24, { horizontalOnly: true }), { x: 1456, y: 300, width: 440, height: 620 });
  const low = { ...size, y: 900 };
  assert.equal(computeSnapBounds(work, low, 'top-left', 24, { horizontalOnly: true }).y, 1032 - 620);
});

test('window larger than the display is shrunk to fit', () => {
  const huge = { x: 0, y: 0, width: 3000, height: 2000 };
  assert.deepEqual(computeSnapBounds(work, huge, 'top-left', 20), { x: 20, y: 20, width: 1880, height: 992 });
});

test('anchor helpers', () => {
  assert.equal(withHorizontal('top-left', 'right'), 'top-right');
  assert.equal(withHorizontal('middle-right', 'center'), 'middle-center');
  assert.deepEqual(splitAnchor('nonsense'), { v: 'bottom', h: 'left' });
});

test('outdated or invalid enum settings fall back to defaults', () => {
  const s = normalizeSettings({ layout: { stackDirection: 'auto', anchor: 'somewhere', mode: 'list' } });
  assert.equal(s.layout.stackDirection, 'newest-bottom');
  assert.equal(s.layout.anchor, 'bottom-left');
  assert.equal(s.layout.mode, 'list');
});

test('verticalOnly keeps the horizontal position', async () => {
  const { computeSnapBounds: snap } = await import('../src/shared/geometry.js');
  assert.deepEqual(snap(work, size, 'top-right', 24, { verticalOnly: true }), { x: 100, y: 24, width: 440, height: 620 });
});

test('inferAnchor picks the third the window centre lies in', async () => {
  const { inferAnchor, withVertical } = await import('../src/shared/geometry.js');
  assert.equal(inferAnchor({ x: 24, y: 388, width: 440, height: 620 }, work), 'bottom-left');
  assert.equal(inferAnchor({ x: 24, y: 206, width: 440, height: 620 }, work), 'middle-left');
  assert.equal(inferAnchor({ x: 1456, y: 700, width: 440, height: 300 }, work), 'bottom-right');
  assert.equal(inferAnchor({ x: 740, y: 10, width: 440, height: 200 }, work), 'top-center');
  assert.equal(inferAnchor({ x: -1900, y: 800, width: 400, height: 200 }, left), 'bottom-left');
  assert.equal(withVertical('bottom-right', 'top'), 'top-right');
});
