// Grouped theme system — pure logic only (no Obsidian imports) so it stays unit-testable.
// Design source of truth: cfn-designs/index10.html + MOCKUPS.md "Round 10".

export type CfnThemeGroup = 'classic' | 'typographic' | 'numeral' | 'status' | 'position' | 'identity';

export type CfnVariantName =
	| 'classic'                                                // group 0 (restored pre-feature look)
	| 'word-bars' | 'leader-dots'                              // group 1 (auto light/dark)
	| 'book-plates'                                            // group 2 · Numeral Hero (the plates × deck cross)
	| 'departure-board' | 're-hud'                             // group 3 · Status
	| 'scrub-reader'                                           // group 4 · Position (reading-player archived)
	| 'tracklist' | 'ink-vermilion';                           // group 5 · Identity (mode-independent mood themes)

export type CfnHeadingMarker = 'underline' | 'scribble';

export interface CfnGroupDef {
	/** Whether the "⟳ Style n/m" button is shown for this group. */
	cycleEnabled: boolean;
	/** Variant lists per vault mode. Mode-independent groups intentionally duplicate the list. */
	dark: CfnVariantName[];
	light: CfnVariantName[];
}

export const THEME_GROUPS: Record<CfnThemeGroup, CfnGroupDef> = {
	classic: { cycleEnabled: false, dark: ['classic'], light: ['classic'] },
	// Single-variant groups set cycleEnabled: false — ensureControlBar hides the
	// Style button unless cycleEnabled && count > 1, so no special-casing needed.
	typographic: { cycleEnabled: false, dark: ['word-bars'], light: ['leader-dots'] },
	numeral: { cycleEnabled: false, dark: ['book-plates'], light: ['book-plates'] },
	status: { cycleEnabled: true, dark: ['departure-board', 're-hud'], light: ['departure-board', 're-hud'] },
	position: { cycleEnabled: false, dark: ['scrub-reader'], light: ['scrub-reader'] },
	// Mood themes are mode-independent (DESIGN.md §3): one concept in both vault
	// modes, palette adapted by the vault variables. edge-tabs / swiss-index archived.
	identity: { cycleEnabled: true, dark: ['tracklist', 'ink-vermilion'], light: ['tracklist', 'ink-vermilion'] },
};

/** Control-bar group cycle order: classic FIRST so it is one click from typographic. */
export const THEME_GROUP_CYCLE_ORDER: CfnThemeGroup[] = [
	'classic', 'typographic', 'numeral', 'status', 'position', 'identity',
];

/** Dropdown order: [value, label] — classic first to match the cycle order. */
export const THEME_GROUP_LABELS: Array<[CfnThemeGroup, string]> = [
	['classic', 'Classic (original design)'],
	['typographic', 'Typographic (auto light/dark)'],
	['numeral', 'Numeral Hero'],
	['status', 'Status'],
	['position', 'Position First'],
	['identity', 'Identity'],
];

export function isThemeGroup(value: unknown): value is CfnThemeGroup {
	return typeof value === 'string' && Object.prototype.hasOwnProperty.call(THEME_GROUPS, value);
}

export function isHeadingMarker(value: unknown): value is CfnHeadingMarker {
	return value === 'underline' || value === 'scribble';
}

export interface ResolvedThemeVariant {
	/** Variant whose data-attribute + CSS scope applies right now. */
	variant: CfnVariantName;
	/** 0-based index of the variant within the CURRENT mode's list. */
	index: number;
	/** Number of variants available in the CURRENT mode's list. */
	count: number;
}

/**
 * Resolves which variant the panel should render. The persisted variantIndex is clamped
 * (not wrapped) — cycling wraps at cycle time, so a stale/persisted index only ever needs clamping.
 */
export function resolveThemeVariant(group: CfnThemeGroup, variantIndex: number, isDark: boolean): ResolvedThemeVariant {
	const def = THEME_GROUPS[group];
	const list = isDark ? def.dark : def.light;
	const raw = Number.isFinite(variantIndex) ? Math.floor(variantIndex) : 0;
	const index = Math.min(Math.max(raw, 0), list.length - 1);
	return { variant: list[index], index, count: list.length };
}

/** Themes whose rows show word-count chips/bars/tags. */
export const WORD_COUNT_VARIANTS: ReadonlySet<CfnVariantName> = new Set([
	'word-bars', 'book-plates', 're-hud', 'scrub-reader', 'tracklist',
]);

export type CfnReadingState = 'read' | 'due' | 'current';

/**
 * Read/due glyphs are positional inferences under the declared reading-in-order
 * model (DESIGN.md §3): she reads chapters in order, so every file BEFORE the
 * current one is read, the current file is here, and later files are due.
 * Position is real data; the glyph states the model — not measured reads.
 * Returns null when there is no current file (currentIndex < 0) or the index is
 * out of range (< 0), so no glyph is rendered at all.
 */
export function readingState(index: number, currentIndex: number): CfnReadingState | null {
	if (currentIndex < 0 || index < 0) return null;
	if (index < currentIndex) return 'read';
	if (index === currentIndex) return 'current';
	return 'due';
}

/**
 * Chapter number for `.file-number`: the first digit run in the basename that is NOT
 * part of a date/timestamp. Runs joined to another digit run by a `.`, `:` or dash
 * ("2024-07-18", "00.23.23") are date fragments, not chapter numbers, and are skipped —
 * so export-style names ("About - Quiet Mistress 2024-07-18 00.23.23.excalidraw") fall
 * through to ◆. A run with no separator-adjacent digits survives even if it *could* be
 * a date: a bare trailing year ("About - Quiet Mistress 2024") is not provably a date
 * and is still the most useful number, so it is kept. Unnumbered files get the real ◆
 * symbol — never a padded fake position (DESIGN.md law 3). One glyph, so it renders
 * fine in serif and mono slots.
 */
export function fileNumber(basename: string): string {
	const run = /\d+/g;
	let match: RegExpExecArray | null;
	while ((match = run.exec(basename)) !== null) {
		// Date/time adjacency: the run sits on one side of a `. : - – —` with another
		// digit run on the other side ("2024-07", "07-18", "00.23", "23.23").
		const joinedRight = /^\s*[-–—:.]\s*\d/.test(basename.slice(match.index + match[0].length));
		const joinedLeft = /\d\s*[-–—:.]\s*$/.test(basename.slice(0, match.index));
		if (!joinedRight && !joinedLeft) return match[0];
	}
	return '◆';
}

/** count → label in 'K' format: "3.4K", sub-1k counts render bare ("937"). */
export function formatWordCount(count: number): string {
	return count >= 1000 ? `${(count / 1000).toFixed(1)}K` : String(count);
}

/** Word-bars row: length bar width in px (6..44), proportional to the largest count on display. */
export function wordBarWidth(count: number, maxCount: number): number {
	if (!Number.isFinite(count) || maxCount <= 0) return 6;
	return Math.round(6 + (Math.max(count, 0) / maxCount) * 38);
}

/** Board headline (departure board): text after an em/en/hyphen dash, else the full basename. */
export function boardTitle(basename: string): string {
	const match = basename.match(/[—–-]\s*([^—–-]+)\s*$/);
	return match ? match[1].trim() : basename;
}

/**
 * Row display title: strips the leading chapter label + number + separator
 * ("Chapter 06 — The Salt Road" → "The Salt Road", "06 - Northward" → "Northward").
 * Bare digit prefixes ("06 Northward") also strip; titles without a leading number
 * ("Preamble") pass through untouched; a number with no remainder ("06") keeps the
 * basename. The full basename stays available for aria-labels.
 */
export function fileDisplayTitle(basename: string): string {
	// Optional leading label ("Chapter", "Part", …) before the number.
	const withoutLabel = basename.replace(/^\s*(?:chapter|chap|part|track|scene)\b\s*/i, '');
	// Digits, then either a separator run or plain whitespace, then a non-empty remainder.
	// (The separator/whitespace requirement prevents backtracking from eating the last digit.)
	const match = withoutLabel.match(/^(\d+)(?:\s*[—–\-:.\]]+\s*|\s+)(\S.*?)\s*$/);
	if (match && match[2].trim().length > 0) {
		return match[2].trim();
	}
	return basename;
}

export function pad2(n: number): string {
	return String(Math.max(1, Math.floor(n))).padStart(2, '0');
}

export function toRoman(n: number): string {
	const num = Math.max(1, Math.floor(n));
	const table: Array<[number, string]> = [
		[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
		[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
	];
	let rest = num;
	let out = '';
	for (const [value, glyph] of table) {
		while (rest >= value) {
			out += glyph;
			rest -= value;
		}
	}
	return out;
}

/**
 * Char length of each heading's section: distance from a heading to the next heading,
 * measured on raw file content. 0-based line numbers as in HeadingCache positions.
 */
export function computeSectionLengths(content: string, headingLines: number[]): number[] {
	const unique = [...new Set(headingLines.filter((line) => Number.isFinite(line) && line >= 0))].sort((a, b) => a - b);
	if (unique.length === 0) return [];

	const lastLine = unique[unique.length - 1];
	const offsets: number[] = new Array<number>(lastLine + 1);
	let pos = 0;
	for (let line = 0; line <= lastLine; line++) {
		offsets[line] = pos;
		const nl = content.indexOf('\n', pos);
		pos = nl === -1 ? content.length : nl + 1;
	}

	return unique.map((line, i) => {
		const start = offsets[line];
		const end = i + 1 < unique.length ? offsets[unique[i + 1]] : content.length;
		return Math.max(1, end - start);
	});
}

export const WAVE_BAR_COUNT = 47;
export const WAVE_BAR_FALLBACK_HEIGHT = 12;

export interface WaveBarsLayout {
	heights: number[];
	/** Which heading section each bar belongs to (index into the heading list). */
	barSection: number[];
}

/**
 * Waveform for the scrub reader: `barCount` bars spread across the heading sections
 * proportionally to their char length. Fallback: even heights when the outline is empty.
 */
export function computeWaveBars(sectionLengths: number[], barCount = WAVE_BAR_COUNT): WaveBarsLayout {
	const heights: number[] = [];
	const barSection: number[] = [];
	if (sectionLengths.length === 0) {
		for (let i = 0; i < barCount; i++) {
			heights.push(WAVE_BAR_FALLBACK_HEIGHT);
			barSection.push(0);
		}
		return { heights, barSection };
	}

	const total = sectionLengths.reduce((sum, len) => sum + Math.max(len, 1), 0);
	const max = Math.max(...sectionLengths);
	if (total <= 0) {
		return computeWaveBars([], barCount);
	}

	// Cumulative section end fractions.
	let acc = 0;
	const ends = sectionLengths.map((len) => (acc += Math.max(len, 1)) / total);

	for (let j = 0; j < barCount; j++) {
		const t = (j + 0.5) / barCount;
		let s = 0;
		while (s < ends.length - 1 && ends[s] < t) s++;
		const base = 6 + 38 * (sectionLengths[s] / max);
		const wobble = 0.62 + 0.38 * Math.abs(Math.sin(j * 0.9 + s * 2.3));
		heights.push(Math.min(44, Math.max(6, Math.round(base * wobble))));
		barSection.push(s);
	}
	return { heights, barSection };
}

/** Needle position (%) for a wave strip: chars elapsed before the active section's start. */
export function waveNeedlePct(sectionLengths: number[], activeIndex: number): number {
	if (sectionLengths.length === 0) return 50;
	const total = sectionLengths.reduce((sum, len) => sum + Math.max(len, 1), 0);
	if (total <= 0) return 50;
	const clamped = Math.min(Math.max(activeIndex, 0), sectionLengths.length);
	let before = 0;
	for (let i = 0; i < clamped; i++) before += Math.max(sectionLengths[i], 1);
	return Math.round((before / total) * 100);
}
