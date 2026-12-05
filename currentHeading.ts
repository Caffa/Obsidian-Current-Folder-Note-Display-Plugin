// With >100 headings the finder works on the rendered (MAX_HEADINGS-truncated) subset.
export interface HeadingLine { line: number }

export function findCurrentHeadingLine(headings: HeadingLine[], cursorLine: number): number | null {
	let best: number | null = null;
	for (const h of headings) {
		if (h.line <= cursorLine && (best === null || h.line > best)) {
			best = h.line;
		}
	}
	return best;
}
