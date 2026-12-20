import { describe, it } from 'node:test';
import assert from 'node:assert';
import { findCurrentHeadingLine, findCurrentHeadingIndexByScroll, createScrollThrottle, type HeadingLine } from '../currentHeading.ts';

// The plugin code calls window.setTimeout / window.clearTimeout (popout-safe in
// Obsidian). Under node:test there is no window, so alias it to globalThis so
// `t.mock.timers` mock the very same timer functions.
(globalThis as unknown as { window: unknown }).window = globalThis;

const h = (line: number): HeadingLine => ({ line });

describe('findCurrentHeadingLine', () => {
	it('returns null for an empty list', () => {
		assert.strictEqual(findCurrentHeadingLine([], 5), null);
	});

	it('returns the first heading when cursor is below it', () => {
		assert.strictEqual(findCurrentHeadingLine([h(10)], 15), 10);
	});

	it('returns the heading line on exact match', () => {
		assert.strictEqual(findCurrentHeadingLine([h(3), h(8)], 8), 8);
	});

	it('returns the lower heading when cursor sits between two', () => {
		assert.strictEqual(findCurrentHeadingLine([h(3), h(8)], 5), 3);
	});

	it('returns null when cursor is above the first heading', () => {
		assert.strictEqual(findCurrentHeadingLine([h(3), h(8)], 2), null);
	});

	it('returns the last heading when cursor is after it', () => {
		assert.strictEqual(findCurrentHeadingLine([h(3), h(8), h(12)], 99), 12);
	});

	it('still finds the nearest at-or-above heading when input is unsorted', () => {
		assert.strictEqual(findCurrentHeadingLine([h(12), h(3), h(8)], 9), 8);
	});
});

describe('findCurrentHeadingIndexByScroll', () => {
	it('returns -1 for an empty list', () => {
		assert.strictEqual(findCurrentHeadingIndexByScroll([], 50), -1);
	});

	it('returns -1 when scrollTop is 0 and first offset is > 0', () => {
		assert.strictEqual(findCurrentHeadingIndexByScroll([10, 50], 0), -1);
	});

	it('returns 0 when first offset is 0 and scrollTop is 0', () => {
		assert.strictEqual(findCurrentHeadingIndexByScroll([0, 50], 0), 0);
	});

	it('boundary equality picks the heading at the cutoff', () => {
		assert.strictEqual(findCurrentHeadingIndexByScroll([0, 120, 240], 120), 1);
	});

	it('mid-file picks the enclosing heading', () => {
		assert.strictEqual(findCurrentHeadingIndexByScroll([0, 120, 240], 130), 1);
	});

	it('past the end returns the last index', () => {
		assert.strictEqual(findCurrentHeadingIndexByScroll([0, 120, 240], 1000), 2);
	});

	it('sticky fallback returns first heading when scrolled but nothing matched', () => {
		assert.strictEqual(findCurrentHeadingIndexByScroll([500], 300), 0);
	});

	it('honors the pixel pad (cut-off shifted down)', () => {
		assert.strictEqual(findCurrentHeadingIndexByScroll([50], 0, 60), 0);
	});

	it('top of document with pad still before first heading returns -1', () => {
		assert.strictEqual(findCurrentHeadingIndexByScroll([100], 0, 60), -1);
	});
});

describe('createScrollThrottle', () => {
	it('fires the leading call immediately', (t: any) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const fn = t.mock.fn();
		const th = createScrollThrottle(50, fn);
		th.call();
		assert.equal(fn.mock.calls.length, 1);
		t.mock.timers.reset();
	});

	it('coalesces 3 rapid calls into one trailing call', (t: any) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const fn = t.mock.fn();
		const th = createScrollThrottle(50, fn);
		th.call();
		th.call();
		th.call();
		t.mock.timers.tick(50);
		assert.equal(fn.mock.calls.length, 2);
		t.mock.timers.reset();
	});

	it('cancel() suppresses the trailing call', (t: any) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const fn = t.mock.fn();
		const th = createScrollThrottle(50, fn);
		th.call();
		th.call();
		th.cancel();
		t.mock.timers.tick(50);
		assert.equal(fn.mock.calls.length, 1);
		t.mock.timers.reset();
	});
});
