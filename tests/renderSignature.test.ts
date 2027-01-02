import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
	computeRenderSignature,
	fileHeadingDigest,
	outlineVisualSignature,
	type RenderSigInput,
} from '../renderSignature.ts';

// One baseline input; each test flips exactly one field.
const makeInput = (overrides: Partial<RenderSigInput> = {}): RenderSigInput => ({
	folderPath: 'book',
	activeFilePath: 'book/Chapter 2.md',
	entries: [
		{ path: 'book/Intro.md', isFolder: false },
		{ path: 'book/Chapter 2.md', isFolder: false },
		{ path: 'book/Chapter 10.md', isFolder: true },
	],
	fileCount: 3,
	showNavigation: true,
	includeOutline: true,
	filtersKey: '_index||false|backlinks',
	sortKey: 'folderSortKey',
	themeGroup: 'typographic',
	variantIndex: 0,
	vaultMode: 'dark',
	renderEpoch: 0,
	backlinksKey: '',
	headingDigests: [],
	...overrides,
});

describe('computeRenderSignature', () => {
	it('identical inputs produce equal signatures', () => {
		assert.strictEqual(computeRenderSignature(makeInput()), computeRenderSignature(makeInput()));
	});

	it('empty entries are stable across calls', () => {
		const a = computeRenderSignature(makeInput({ entries: [], fileCount: 0 }));
		const b = computeRenderSignature(makeInput({ entries: [], fileCount: 0 }));
		assert.strictEqual(a, b);
	});

	it('differs on renderEpoch', () => {
		assert.notStrictEqual(
			computeRenderSignature(makeInput({ renderEpoch: 0 })),
			computeRenderSignature(makeInput({ renderEpoch: 1 })),
		);
	});

	it('differs on folderPath', () => {
		assert.notStrictEqual(
			computeRenderSignature(makeInput({ folderPath: 'book' })),
			computeRenderSignature(makeInput({ folderPath: 'notes' })),
		);
	});

	it('differs on activeFilePath', () => {
		assert.notStrictEqual(
			computeRenderSignature(makeInput({ activeFilePath: 'book/Chapter 2.md' })),
			computeRenderSignature(makeInput({ activeFilePath: 'book/Intro.md' })),
		);
	});

	it('differs on theme group, variant index and vault mode', () => {
		const base = computeRenderSignature(makeInput());
		assert.notStrictEqual(base, computeRenderSignature(makeInput({ themeGroup: 'identity' })));
		assert.notStrictEqual(base, computeRenderSignature(makeInput({ variantIndex: 2 })));
		assert.notStrictEqual(base, computeRenderSignature(makeInput({ vaultMode: 'light' })));
	});

	it('differs on settings fields', () => {
		const base = computeRenderSignature(makeInput());
		assert.notStrictEqual(base, computeRenderSignature(makeInput({ showNavigation: false })));
		assert.notStrictEqual(base, computeRenderSignature(makeInput({ includeOutline: false })));
		assert.notStrictEqual(base, computeRenderSignature(makeInput({ filtersKey: 'draft||false|backlinks' })));
		assert.notStrictEqual(base, computeRenderSignature(makeInput({ sortKey: 'other' })));
		assert.notStrictEqual(base, computeRenderSignature(makeInput({ fileCount: 4 })));
	});

	it('differs on entry order', () => {
		const reordered = makeInput({
			entries: [
				{ path: 'book/Chapter 2.md', isFolder: false },
				{ path: 'book/Intro.md', isFolder: false },
				{ path: 'book/Chapter 10.md', isFolder: true },
			],
		});
		assert.notStrictEqual(computeRenderSignature(makeInput()), computeRenderSignature(reordered));
	});

	it('differs on entry path', () => {
		const renamed = makeInput({
			entries: [
				{ path: 'book/Intro.md', isFolder: false },
				{ path: 'book/Chapter 2.md', isFolder: false },
				{ path: 'book/Chapter 11.md', isFolder: true },
			],
		});
		assert.notStrictEqual(computeRenderSignature(makeInput()), computeRenderSignature(renamed));
	});

	it('differs when an entry changes file/folder kind', () => {
		const flipped = makeInput({
			entries: [
				{ path: 'book/Intro.md', isFolder: false },
				{ path: 'book/Chapter 2.md', isFolder: false },
				{ path: 'book/Chapter 10.md', isFolder: false },
			],
		});
		assert.notStrictEqual(computeRenderSignature(makeInput()), computeRenderSignature(flipped));
	});

	it('differs on backlinksKey', () => {
		assert.notStrictEqual(
			computeRenderSignature(makeInput({ backlinksKey: '' })),
			computeRenderSignature(makeInput({ backlinksKey: 'book/Index.md' })),
		);
	});

	it('differs on headingDigests', () => {
		const base = computeRenderSignature(makeInput());
		assert.notStrictEqual(base, computeRenderSignature(makeInput({ headingDigests: ['1:Opening'] })));
	});

	it('contains no timestamp-like content', () => {
		const sig = computeRenderSignature(makeInput({ renderEpoch: 7 }));
		assert.doesNotMatch(sig, /\d{10,}/); // mtime/epoch-style digit runs never appear
		assert.doesNotMatch(sig, /mtime|Date|time/i);
	});
});

describe('outlineVisualSignature', () => {
	const headings = [
		{ level: 1, heading: 'Opening' },
		{ level: 2, heading: 'The Road' },
	];

	it('is equal for the same level+text headings (line shifts are not input)', () => {
		const shifted = [
			{ level: 1, heading: 'Opening' },
			{ level: 2, heading: 'The Road' },
		];
		assert.strictEqual(outlineVisualSignature(headings), outlineVisualSignature(shifted));
	});

	it('differs when heading text changes', () => {
		const edited = [
			{ level: 1, heading: 'Opening' },
			{ level: 2, heading: 'The River' },
		];
		assert.notStrictEqual(outlineVisualSignature(headings), outlineVisualSignature(edited));
	});

	it('differs when heading level changes', () => {
		const releveled = [
			{ level: 1, heading: 'Opening' },
			{ level: 3, heading: 'The Road' },
		];
		assert.notStrictEqual(outlineVisualSignature(headings), outlineVisualSignature(releveled));
	});

	it('differs when a heading is added or removed', () => {
		assert.notStrictEqual(outlineVisualSignature(headings), outlineVisualSignature(headings.slice(0, 1)));
		assert.notStrictEqual(outlineVisualSignature(headings), outlineVisualSignature([]));
	});

	it('empty headings give an empty signature', () => {
		assert.strictEqual(outlineVisualSignature([]), '');
	});
});

describe('fileHeadingDigest', () => {
	const headings = [
		{ level: 1, heading: 'Opening', line: 4 },
		{ level: 2, heading: 'The Road', line: 12 },
	];

	it('is stable when only the active file\u2019s lines shift (lines are not input)', () => {
		const shifted = [
			{ level: 1, heading: 'Opening', line: 40 },
			{ level: 2, heading: 'The Road', line: 90 },
		];
		assert.strictEqual(fileHeadingDigest(headings, false), fileHeadingDigest(shifted, false));
	});

	it('differs when a heading text changes, even without lines', () => {
		const edited = [
			{ level: 1, heading: 'Opening', line: 4 },
			{ level: 2, heading: 'The River', line: 12 },
		];
		assert.notStrictEqual(fileHeadingDigest(headings, false), fileHeadingDigest(edited, false));
	});

	it('differs when a non-active file\u2019s heading positions shift', () => {
		const shifted = [
			{ level: 1, heading: 'Opening', line: 5 },
			{ level: 2, heading: 'The Road', line: 12 },
		];
		assert.notStrictEqual(fileHeadingDigest(headings, true), fileHeadingDigest(shifted, true));
	});

	it('differs when a heading is added or removed', () => {
		assert.notStrictEqual(fileHeadingDigest(headings, true), fileHeadingDigest(headings.slice(0, 1), true));
		assert.notStrictEqual(fileHeadingDigest(headings, true), fileHeadingDigest([], true));
	});

	it('empty headings give an empty digest', () => {
		assert.strictEqual(fileHeadingDigest([], true), '');
	});
});
