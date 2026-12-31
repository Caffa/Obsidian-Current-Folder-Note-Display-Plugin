import type { TFile } from 'obsidian';

/** The settings fields the folder-listing sort/filter helpers read (subset of the plugin settings). */
export interface FolderListingSettings {
	excludeTitlesFilter: string;
	includeTitleFilter: string;
	includeSubfolderNotes: boolean;
}

/** Sort key per basename: T<number> wins, then Y<number> (+1000), else the max digit run (0 when no digits).
 * `cache` memoizes keys across the comparisons of one sort call — same per-call
 * Map semantics the original inline sort's `sortKeyCache` had. */
export function folderSortKey(str: string, cache?: Map<string, number>): number {
	if (cache?.has(str)) {
		return cache.get(str)!;
	}

	const tMatches = str.match(/T(\d+)/);
	let key: number;
	if (tMatches) {
		key = parseInt(tMatches[1]);
	} else {
		const yMatches = str.match(/Y(\d+)/);
		if (yMatches) {
			key = parseInt(yMatches[1]) + 1000;
		} else {
			const matches = str.match(/\d+/g) || [];
			key = Math.max(...matches.map(numStr => parseInt(numStr)), 0);
		}
	}

	cache?.set(str, key);
	return key;
}

/** In-place, stable sort — the exact order the pane's file listing displays.
 * Sort keys are memoized for the duration of this call only (fresh Map per sort,
 * mirroring the original per-render `sortKeyCache`). */
export function sortFolderListing(files: TFile[]): void {
	const sortKeyCache = new Map<string, number>();
	files.sort((a, b) => folderSortKey(a.basename, sortKeyCache) - folderSortKey(b.basename, sortKeyCache));
}

export function titleMatchesFilters(settings: FolderListingSettings, basename: string, skipIncludeFilter = false): boolean {
	const lowerBasename = basename.toLowerCase();

	// Check exclude filter
	const excludeFilter = settings.excludeTitlesFilter;
	if (excludeFilter && excludeFilter.length > 0) {
		const excludeWords = excludeFilter.split(/[,\s]+/).filter(word => word.trim().length > 0)
			.map(word => word.trim().toLowerCase());

		if (excludeWords.length > 0 &&
			excludeWords.some(word => lowerBasename.includes(word))) {
			return false;
		}
	}

	// Check include filter (skip if requested)
	if (!skipIncludeFilter) {
		const includesFilter = settings.includeTitleFilter;
		if (includesFilter && includesFilter.length > 0) {
			const includeWords = includesFilter.split(/[,\s]+/).filter(word => word.trim().length > 0)
				.map(word => word.trim().toLowerCase());

			if (includeWords.length > 0 &&
				!includeWords.some(word => lowerBasename.includes(word))) {
				return false;
			}
		}
	}

	return true;
}

export function applyFolderFilters(settings: FolderListingSettings, files: TFile[], parentFolderPath: string, skipIncludeFilter = false): TFile[] {
	// Create a single-pass filter function to avoid multiple array iterations
	return files.filter(file => {
		// Skip files in subfolders if that setting is disabled
		if (!settings.includeSubfolderNotes &&
			file.path.substring(parentFolderPath.length + 1).includes('/')) {
			return false;
		}

		return titleMatchesFilters(settings, file.basename, skipIncludeFilter);
	});
}
