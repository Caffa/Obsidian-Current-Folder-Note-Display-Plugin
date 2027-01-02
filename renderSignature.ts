// Pure render-signature helpers backing the no-flicker gate in
// main.ts displayNotesInCurrentFolder. A signature captures only what the panel
// SHOWS — never mtimes, line numbers, or object identity — so unchanged data
// compares equal across renders and the existing DOM is left untouched.

export interface RenderSigEntry {
	path: string;
	isFolder: boolean;
}

export interface RenderSigInput {
	folderPath: string;
	activeFilePath: string;
	/** Filtered + sorted listing, in render order. */
	entries: RenderSigEntry[];
	/** Per displayed file (render order): heading digest from fileHeadingDigest. */
	headingDigests: string[];
	fileCount: number;
	showNavigation: boolean;
	includeOutline: boolean;
	filtersKey: string;
	sortKey: string;
	themeGroup: string;
	variantIndex: number;
	vaultMode: string;
	renderEpoch: number;
	/** Backlinks fallback state only: source paths linking to the active file ('' elsewhere). */
	backlinksKey: string;
}

export function computeRenderSignature(i: RenderSigInput): string {
	return JSON.stringify([
		i.renderEpoch,
		i.vaultMode,
		i.themeGroup,
		i.variantIndex,
		i.folderPath,
		i.activeFilePath,
		i.fileCount,
		i.showNavigation,
		i.includeOutline,
		i.filtersKey,
		i.sortKey,
		i.entries.map(e => (e.isFolder ? 'D' : 'F') + ':' + e.path),
		i.headingDigests,
		i.backlinksKey,
	]);
}

export interface HeadingDigestEntry {
	level: number;
	heading: string;
	/** 0-based start line (HeadingCache scale); ignored when includeLines is false. */
	line?: number;
}

/**
 * Digest of one displayed file's headings for the render signature: level+text always,
 * start lines only when includeLines is set. Non-active files get lines (they cannot
 * shift while the user types, so their edits refresh the row waveform); the active
 * file's lines shift on every keystroke and must not, so its digest is text-only.
 */
export function fileHeadingDigest(headings: HeadingDigestEntry[], includeLines: boolean): string {
	return headings
		.map((h) => `${h.level}:${h.heading}${includeLines && h.line !== undefined ? `:${h.line}` : ''}`)
		.join('|');
}

/** Outline gate signature: heading level + text only — line shifts are not change. */
export function outlineVisualSignature(headings: { level: number; heading: string }[]): string {
	return headings.map(h => `${h.level}:${h.heading}`).join('|');
}
