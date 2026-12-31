import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { TFile } from 'obsidian';
import {
	applyFolderFilters,
	folderSortKey,
	sortFolderListing,
} from '../folderListing.ts';

const fakeFile = (basename: string, path: string): TFile =>
	({ basename, path }) as unknown as TFile;

// Only the fields the helpers read (partial plugin settings).
const makeSettings = (overrides: Partial<{
	excludeTitlesFilter: string;
	includeTitleFilter: string;
	includeSubfolderNotes: boolean;
}> = {}) => ({
	excludeTitlesFilter: '_index',
	includeTitleFilter: '',
	includeSubfolderNotes: false,
	...overrides,
});

describe('folderSortKey', () => {
	it('gives unnumbered basenames key 0', () => {
		assert.strictEqual(folderSortKey('Intro'), 0);
		assert.strictEqual(folderSortKey('no digits here'), 0);
	});

	it('uses the plain digit run when there is no T/Y marker', () => {
		assert.strictEqual(folderSortKey('Chapter 07'), 7);
		assert.strictEqual(folderSortKey('Chapter 10'), 10);
	});

	it('prefers T<number> markers', () => {
		assert.strictEqual(folderSortKey('T3 scene'), 3);
	});

	it('pushes Y<number> markers past the same plain number (+1000)', () => {
		// Verbatim key logic: 2024 + 1000 = 3024 (the plan's "12024" was arithmetic slip;
		// the sort itself must stay byte-identical to the UI's).
		assert.strictEqual(folderSortKey('Y2024 note'), 3024);
		assert.ok(folderSortKey('Y2024 note') > folderSortKey('Chapter 2024'));
	});
});

describe('sortFolderListing', () => {
	it('orders unnumbered, numbered, then Y-marked files', () => {
		const files = [
			fakeFile('Chapter 10', 'book/Chapter 10.md'),
			fakeFile('Intro', 'book/Intro.md'),
			fakeFile('Chapter 2', 'book/Chapter 2.md'),
			fakeFile('Y2023 note', 'book/Y2023 note.md'),
		];
		sortFolderListing(files);
		assert.deepStrictEqual(
			files.map(f => f.basename),
			['Intro', 'Chapter 2', 'Chapter 10', 'Y2023 note']
		);
	});

	it('keeps input (children) order on ties', () => {
		const files = [
			fakeFile('beta 1', 'book/beta 1.md'),
			fakeFile('alpha 1', 'book/alpha 1.md'),
			fakeFile('gamma 1', 'book/gamma 1.md'),
		];
		sortFolderListing(files);
		assert.deepStrictEqual(
			files.map(f => f.basename),
			['beta 1', 'alpha 1', 'gamma 1']
		);
	});

	it('memoized sort produces identical results to the uncached sort', () => {
		const names = ['Chapter 10', 'Intro', 'Chapter 2', 'Y2023 note', 'T3 scene', 'Chapter 2', 'Intro'];
		const cached = names.map((n, i) => fakeFile(n, `book/${i}-${n}.md`));
		const uncached = names.map((n, i) => fakeFile(n, `book/${i}-${n}.md`));
		sortFolderListing(cached);
		uncached.sort((a, b) => folderSortKey(a.basename) - folderSortKey(b.basename));
		assert.deepStrictEqual(cached.map(f => f.basename), uncached.map(f => f.basename));
	});
});

describe('applyFolderFilters', () => {
	const parent = 'book';

	it('drops files whose basename hits the exclude filter', () => {
		const files = [
			fakeFile('chapter_index', 'book/chapter_index.md'),
			fakeFile('Chapter 1', 'book/Chapter 1.md'),
		];
		const result = applyFolderFilters(makeSettings(), files, parent);
		assert.deepStrictEqual(result.map(f => f.basename), ['Chapter 1']);
	});

	it('keeps only files matching a non-empty include filter', () => {
		const files = [
			fakeFile('Chapter 1', 'book/Chapter 1.md'),
			fakeFile('Intro', 'book/Intro.md'),
		];
		const result = applyFolderFilters(makeSettings({ includeTitleFilter: 'chapter' }), files, parent);
		assert.deepStrictEqual(result.map(f => f.basename), ['Chapter 1']);
	});

	it('returns empty when nothing matches the include filter', () => {
		const files = [fakeFile('Intro', 'book/Intro.md')];
		const result = applyFolderFilters(makeSettings({ includeTitleFilter: 'chapter' }), files, parent);
		assert.deepStrictEqual(result, []);
	});

	it('drops subfolder files unless includeSubfolderNotes is on', () => {
		const files = [
			fakeFile('note', 'book/sub/note.md'),
			fakeFile('top', 'book/top.md'),
		];
		const dropped = applyFolderFilters(makeSettings(), files, parent);
		assert.deepStrictEqual(dropped.map(f => f.basename), ['top']);
		const kept = applyFolderFilters(makeSettings({ includeSubfolderNotes: true }), files, parent);
		assert.deepStrictEqual(kept.map(f => f.basename), ['note', 'top']);
	});

	it('skipIncludeFilter bypasses the include filter only', () => {
		const settings = makeSettings({ includeTitleFilter: 'chapter' });
		const files = [
			fakeFile('Intro', 'book/Intro.md'),
			fakeFile('chapter_index', 'book/chapter_index.md'),
		];
		const result = applyFolderFilters(settings, files, parent, true);
		assert.deepStrictEqual(result.map(f => f.basename), ['Intro']);
	});
});
