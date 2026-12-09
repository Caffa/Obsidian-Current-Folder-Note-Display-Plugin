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

/**
 * Mirror of sticky-headings' setHeadingsInView positioning: given pixel offsets of
 * each heading (ascending, in document order) and the scroller's scrollTop,
 * return the index of the heading currently "at" the viewport top.
 *
 * - Empty list → -1.
 * - cutoff = scrollTop + pad; returns the last index whose offset <= cutoff.
 * - If nothing is at/before the cutoff but we are scrolled (scrollTop > 0),
 *   fall back to the first heading (sticky parity) so a heading is always shown.
 * - If nothing matched and scrollTop <= 0 → -1 (top of document, no heading yet).
 */
export function findCurrentHeadingIndexByScroll(offsets: number[], scrollTop: number, pad = 0): number {
	if (offsets.length === 0) return -1;
	const cutoff = scrollTop + pad;
	let result = -1;
	for (let i = 0; i < offsets.length; i++) {
		if (offsets[i] <= cutoff) {
			result = i;
		}
	}
	if (result === -1) {
		return scrollTop > 0 ? 0 : -1;
	}
	return result;
}

/**
 * Leading + trailing throttle. The leading call fires immediately; further calls
 * inside `waitMs` coalesce into a single trailing call fired `waitMs` after the
 * first. No requestAnimationFrame. Used for the 50 ms editor scroll tracking.
 */
export function createScrollThrottle(waitMs: number, fn: () => void): { call: () => void; cancel: () => void } {
	let timer: ReturnType<typeof setTimeout> | null = null;
	let pending = false;

	const call = (): void => {
		if (timer === null) {
			fn();
			timer = setTimeout(() => {
				if (pending) {
					pending = false;
					fn();
				}
				timer = null;
			}, waitMs);
		} else {
			pending = true;
		}
	};

	const cancel = (): void => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
		pending = false;
	};

	return { call, cancel };
}