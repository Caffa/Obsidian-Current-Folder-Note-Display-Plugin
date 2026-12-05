import { describe, it } from 'node:test';
import assert from 'node:assert';
import { findCurrentHeadingLine, type HeadingLine } from '../currentHeading.ts';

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
