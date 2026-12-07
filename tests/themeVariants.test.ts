import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
	fileDisplayTitle,
	fileNumber,
	formatWordCount,
	computeSectionLengths,
	computeWaveBars,
	pad2,
	readingState,
	resolveThemeVariant,
	toRoman,
	waveNeedlePct,
	wordBarWidth,
	THEME_GROUPS,
	THEME_GROUP_CYCLE_ORDER,
	THEME_GROUP_LABELS,
	WORD_COUNT_VARIANTS,
} from '../themeVariants.ts';

describe('resolveThemeVariant', () => {
	it('clamps a persisted index instead of wrapping', () => {
		assert.deepStrictEqual(resolveThemeVariant('status', -3, true), { variant: 'departure-board', index: 0, count: 2 });
		assert.deepStrictEqual(resolveThemeVariant('status', 7, true), { variant: 're-hud', index: 1, count: 2 });
	});

	it('treats classic as a single non-cycling variant', () => {
		assert.strictEqual(THEME_GROUPS.classic.cycleEnabled, false);
		assert.deepStrictEqual(resolveThemeVariant('classic', 0, true), { variant: 'classic', index: 0, count: 1 });
		assert.deepStrictEqual(resolveThemeVariant('classic', 9, false), { variant: 'classic', index: 0, count: 1 });
	});

	it('resolves the group-1 mode pair and never cycles', () => {
		assert.deepStrictEqual(resolveThemeVariant('typographic', 0, true), { variant: 'word-bars', index: 0, count: 1 });
		assert.deepStrictEqual(resolveThemeVariant('typographic', 4, false), { variant: 'leader-dots', index: 0, count: 1 });
		assert.strictEqual(THEME_GROUPS.typographic.cycleEnabled, false);
	});

	it('resolves the numeral cross as one mode-independent variant', () => {
		assert.deepStrictEqual(resolveThemeVariant('numeral', 0, true), { variant: 'book-plates', index: 0, count: 1 });
		assert.deepStrictEqual(resolveThemeVariant('numeral', 7, false), { variant: 'book-plates', index: 0, count: 1 });
		assert.strictEqual(THEME_GROUPS.numeral.cycleEnabled, false);
	});

	it('archives leave position with one non-cycling variant', () => {
		assert.deepStrictEqual(resolveThemeVariant('position', 1, true), { variant: 'scrub-reader', index: 0, count: 1 });
		assert.strictEqual(THEME_GROUPS.position.cycleEnabled, false);
	});

	it('identity becomes mode-independent: tracklist + ink-vermilion in both modes', () => {
		assert.deepStrictEqual(resolveThemeVariant('identity', 2, true), { variant: 'ink-vermilion', index: 1, count: 2 });
		assert.deepStrictEqual(resolveThemeVariant('identity', 99, false), { variant: 'ink-vermilion', index: 1, count: 2 });
		assert.deepStrictEqual(THEME_GROUPS.identity.dark, THEME_GROUPS.identity.light);
		assert.strictEqual(THEME_GROUPS.identity.cycleEnabled, true);
	});

	it('keeps mode-independent groups identical per mode', () => {
		for (const group of ['numeral', 'status', 'position', 'identity'] as const) {
			assert.deepStrictEqual(THEME_GROUPS[group].dark, THEME_GROUPS[group].light);
		}
		assert.strictEqual(THEME_GROUPS.status.cycleEnabled, true);
	});
	it('cycles groups classic-first with a stable wrap', () => {
		const order = THEME_GROUP_CYCLE_ORDER;
		assert.strictEqual(order[0], 'classic');
		assert.strictEqual(order[1], 'typographic');
		assert.strictEqual(order[order.length - 1], 'identity');
		assert.strictEqual(order[(order.indexOf('typographic') + 1) % order.length], 'numeral');
		assert.strictEqual(order[(order.indexOf('identity') + 1) % order.length], 'classic');
		assert.ok(order.every((group) => Object.prototype.hasOwnProperty.call(THEME_GROUPS, group)));
		assert.ok(THEME_GROUP_LABELS.some(([value, label]) => value === 'classic' && label.includes('Classic')));
	});
});

describe('word-count gating', () => {
	it('covers exactly the themes that display counts', () => {
		for (const variant of ['word-bars', 'book-plates', 're-hud', 'scrub-reader', 'tracklist']) {
			assert.ok(WORD_COUNT_VARIANTS.has(variant as any), variant);
		}
		for (const variant of ['classic', 'leader-dots', 'flat-deck', 'departure-board', 'reading-player', 'edge-tabs', 'swiss-index', 'ink-vermilion']) {
			assert.ok(!WORD_COUNT_VARIANTS.has(variant as any), variant);
		}
	});

	it('formats the right-edge tags in 3.6K style', () => {
		assert.strictEqual(formatWordCount(3600), '3.6K');
		assert.strictEqual(formatWordCount(940), '940');
	});
});

describe('fileNumber', () => {
	it('uses the first digit run in the basename', () => {
		assert.strictEqual(fileNumber('Chapter 06 — The Salt Road'), '06');
		assert.strictEqual(fileNumber('T12 Foo'), '12');
		assert.strictEqual(fileNumber('Untitled 2'), '2');
	});

	it('falls back to the real ◆ symbol for unnumbered files (never a fake padded position)', () => {
		assert.strictEqual(fileNumber('Hollow Bells'), '◆');
		assert.strictEqual(fileNumber('About — X'), '◆');
		assert.strictEqual(fileNumber('Preamble'), '◆');
	});

	it('keeps the live chapter formats: label-prefixed runs and leading numbers', () => {
		assert.strictEqual(fileNumber('Chapter — T1 xxx'), '1');
		assert.strictEqual(fileNumber('Chapter - T11 Children'), '11');
		assert.strictEqual(fileNumber('06 - Northward'), '06');
	});

	it('skips digit runs that are part of a date/timestamp', () => {
		// Every run in the name sits inside "2024-07-18" / "00.23.23" → nothing survives.
		assert.strictEqual(fileNumber('About -  Quiet Mistress 2024-07-18 00.23.23.excalidraw'), '◆');
		assert.strictEqual(fileNumber('Recording 12:30'), '◆');
	});

	it('accepts a bare year: not provably a date, so it survives (documented heuristic)', () => {
		assert.strictEqual(fileNumber('About - Quiet Mistress 2024'), '2024');
	});
});

describe('fileDisplayTitle', () => {
	it('strips chapter label + number + separator', () => {
		assert.strictEqual(fileDisplayTitle('Chapter 06 — The Salt Road'), 'The Salt Road');
		assert.strictEqual(fileDisplayTitle('Chapter 06 - The Salt Road'), 'The Salt Road');
		assert.strictEqual(fileDisplayTitle('Chapter 06: Crossing the Flats'), 'Crossing the Flats');
	});

	it('strips bare leading numbers with any separator', () => {
		assert.strictEqual(fileDisplayTitle('06 - Northward'), 'Northward');
		assert.strictEqual(fileDisplayTitle('06 — Northward'), 'Northward');
		assert.strictEqual(fileDisplayTitle('06: Ink & Ash'), 'Ink & Ash');
		assert.strictEqual(fileDisplayTitle('06. Ink & Ash'), 'Ink & Ash');
		assert.strictEqual(fileDisplayTitle('06 Northward'), 'Northward');
	});

	it('passes plain titles through untouched', () => {
		assert.strictEqual(fileDisplayTitle('Preamble'), 'Preamble');
		assert.strictEqual(fileDisplayTitle('The 06th floor'), 'The 06th floor');
		assert.strictEqual(fileDisplayTitle('Chapter Six'), 'Chapter Six');
	});

	it('falls back to the basename when nothing would remain', () => {
		assert.strictEqual(fileDisplayTitle('06'), '06');
	});
});

describe('formatWordCount', () => {
	it('formats K-style counts, bare below 1000', () => {
		assert.strictEqual(formatWordCount(3412), '3.4K');
		assert.strictEqual(formatWordCount(937), '937');
		assert.strictEqual(formatWordCount(3000), '3.0K');
	});

	it('scales word bars 6..44px', () => {
		assert.strictEqual(wordBarWidth(0, 4800), 6);
		assert.strictEqual(wordBarWidth(4800, 4800), 44);
		assert.strictEqual(wordBarWidth(2400, 4800), 25);
		assert.strictEqual(wordBarWidth(4800, 0), 6);
	});
});

describe('computeSectionLengths', () => {
	const content = [
		'# A',      // line 0
		'aa',       // line 1
		'## B',     // line 2
		'',         // line 3
		'ccc',      // line 4
		'### C',    // line 5
		'dddd',     // line 6
	];

	it('measures chars from each heading to the next', () => {
		const text = content.join('\n');
		const at = (needle: string): number => text.indexOf(needle);
		const lens = computeSectionLengths(text, [0, 2, 5]);
		assert.deepStrictEqual(lens, [at('## B'), at('### C') - at('## B'), text.length - at('### C')]);
		assert.ok(lens[1] > lens[0]);
	});

	it('last section reaches the end of the file', () => {
		const text = content.join('\n');
		const lens = computeSectionLengths(text, [5]);
		assert.strictEqual(lens[0], text.length - text.indexOf('### C'));
	});

	it('survives headings past EOF and empty inputs', () => {
		assert.deepStrictEqual(computeSectionLengths('', []), []);
		assert.ok(computeSectionLengths('x', [0, 5, 9]).every((n) => n >= 1));
	});
});

describe('computeWaveBars', () => {
	it('returns even fallback heights with an empty outline', () => {
		const layout = computeWaveBars([]);
		assert.strictEqual(layout.heights.length, 47);
		assert.ok(layout.heights.every((h) => h === 12));
		assert.ok(layout.barSection.every((s) => s === 0));
	});

	it('produces 47 bars clamped to 6..44px mapped to sections', () => {
		const layout = computeWaveBars([10, 1000, 500, 50]);
		assert.strictEqual(layout.heights.length, 47);
		assert.ok(layout.heights.every((h) => h >= 6 && h <= 44));
		// Fat middle section claims the middle bars; tiny last section only gets the tail.
		assert.ok(layout.barSection.filter((s) => s === 1).length > layout.barSection.filter((s) => s === 0).length);
		assert.strictEqual(layout.barSection[46], 3);
	});
});

describe('waveNeedlePct', () => {
	it('sits at the cumulative length before the active section', () => {
		assert.strictEqual(waveNeedlePct([50, 50], 0), 0);
		assert.strictEqual(waveNeedlePct([50, 50], 1), 50);
		assert.strictEqual(waveNeedlePct([50, 50], 2), 100);
		assert.strictEqual(waveNeedlePct([], 3), 50);
	});
});

describe('readingState', () => {
	it('files before the current are read, after are due (reading-in-order model)', () => {
		assert.strictEqual(readingState(0, 3), 'read');
		assert.strictEqual(readingState(2, 3), 'read');
		assert.strictEqual(readingState(4, 3), 'due');
		assert.strictEqual(readingState(9, 3), 'due');
	});

	it('the current index is here — neither read nor due', () => {
		assert.strictEqual(readingState(3, 3), 'current');
		assert.strictEqual(readingState(0, 0), 'current');
	});

	it('no current file (-1) yields null — nothing states a model without a position', () => {
		assert.strictEqual(readingState(0, -1), null);
		assert.strictEqual(readingState(5, -1), null);
	});

	it('out-of-range indices yield null', () => {
		assert.strictEqual(readingState(-1, 3), null);
	});
});

describe('roman + padding helpers', () => {
	it('renders roman numerals for the ink colophon', () => {
		assert.strictEqual(toRoman(6), 'VI');
		assert.strictEqual(toRoman(1), 'I');
		assert.strictEqual(toRoman(11), 'XI');
	});

	it('pads 1-based counters', () => {
		assert.strictEqual(pad2(5), '05');
		assert.strictEqual(pad2(0), '01');
	});
});
