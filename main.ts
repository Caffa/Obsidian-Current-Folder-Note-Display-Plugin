import {
	App,
	CachedMetadata,
	Debouncer,
	HeadingCache,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	ItemView,
	WorkspaceLeaf,
	MarkdownView,
	TFolder,
	Platform,
	debounce
} from 'obsidian';

import { EditorView } from '@codemirror/view';

import { claimOrUseHeadingCore, getHeadingCoreApi, HEADING_CORE_UPDATED } from './headingCore';
import type { HeadingCoreApi } from './headingCore';
import { findCurrentHeadingLine, findCurrentHeadingIndexByScroll, createScrollThrottle } from './currentHeading';
import {
	boardTitle,
	fileDisplayTitle,
	fileNumber,
	formatWordCount,
	computeSectionLengths,
	computeWaveBars,
	isHeadingMarker,
	isThemeGroup,
	pad2,
	toRoman,
	waveNeedlePct,
	resolveThemeVariant,
	wordBarWidth,
	readingState,
	THEME_GROUPS,
	THEME_GROUP_CYCLE_ORDER,
	THEME_GROUP_LABELS,
	WORD_COUNT_VARIANTS,
	type CfnHeadingMarker,
	type CfnThemeGroup,
	type CfnVariantName,
} from './themeVariants';
import { applyFolderFilters, sortFolderListing, titleMatchesFilters } from './folderListing';
import { computeRenderSignature, fileHeadingDigest, outlineVisualSignature } from './renderSignature';

interface CurrentFolderNotesDisplaySettings {
	excludeTitlesFilter: string;
	includeTitleFilter: string;
	prettyTitleCase: boolean;
	includeSubfolderNotes: boolean;
	includeCurrentFileOutline: boolean;
	includeListFileOutlines: boolean;
	highlightCurrentHeading: boolean;
	styleMode: 'minimal' | 'fancy' | 'neobrutalist'; // legacy: kept for old data.json files, unused by the new UI
	themeGroup: CfnThemeGroup; // which family of looks is selected
	themeVariantIndex: number; // persisted cycle position within the group (clamped per mode at use sites)
	headingMarker: CfnHeadingMarker; // underline or scribble ellipse on the active heading
	showWordCounts: boolean; // word counts only render in themes that use them
	showNavigation: boolean;
	biggerText: boolean; // Add this line
	biggerTextMobileOnly: boolean; // Add this new setting
	maxFilesDisplay: number; // Add new setting for max files to display
	filterMismatchBehavior: 'backlinks' | 'allFiles'; // What the pane shows when include filter has no matches
	autoRefreshInterval: number; // Auto-refresh interval in minutes (0 disables)
}

const DEFAULT_SETTINGS: Partial<CurrentFolderNotesDisplaySettings> = {
	excludeTitlesFilter: '_index',
	includeTitleFilter: '',
	prettyTitleCase: true,
	includeSubfolderNotes: false,
	includeCurrentFileOutline: true,
	includeListFileOutlines: false,
	highlightCurrentHeading: true,
	styleMode: 'fancy',
	themeGroup: 'typographic',
	themeVariantIndex: 0,
	headingMarker: 'underline',
	showWordCounts: true,
	showNavigation: false,
	biggerText: false,
	biggerTextMobileOnly: false,
	maxFilesDisplay: 100, // Default to showing 100 files
	filterMismatchBehavior: 'backlinks', // Default to showing backlinks of current note when filter has no matches
	autoRefreshInterval: 10 // Default to refreshing every 10 minutes
}

const WORD_COUNT_CACHE_MAX = 300;

/** Undocumented MarkdownView members used to locate the scroll container
 * (currentMode/editMode/previewMode are not part of the public typings). */
interface MarkdownViewInternals {
	currentMode?: { type?: string };
	editMode?: { containerEl?: HTMLElement };
	previewMode?: { containerEl?: HTMLElement };
}

export default class CurrentFolderNotesDisplay extends Plugin {
	settings!: CurrentFolderNotesDisplaySettings;
	/** Bumped on settings save so a settings change always changes the render signature. */
	renderEpoch = 0;
	private refreshIntervalId: number | null = null;
	private headingCore: HeadingCoreApi | null = null;
	private headingCoreIsOwner = false;
	private headingCoreUpdatedListener: (() => void) | null = null;
	/** Path of the file the last 'file-open' event opened — in-panel jumps re-open the
	 * same note and must not trigger a full panel rebuild (the wave strip would flash). */
	private lastOpenedPath: string | null = null;
	editorScrollTarget: { el: HTMLElement; handler: { call: () => void; cancel: () => void } } | null = null;
	outlineViews = new Set<CurrentFolderNotesDisplayView>();

	registerOutlineView(view: CurrentFolderNotesDisplayView): void { this.outlineViews.add(view); }
	unregisterOutlineView(view: CurrentFolderNotesDisplayView): void { this.outlineViews.delete(view); }

	private resolveMarkdownView(filePath: string | null): MarkdownView | null {
		const active = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (active && (!filePath || active.file?.path === filePath)) return active;
		const leaves = this.app.workspace.getLeavesOfType('markdown');
		for (const leaf of leaves) {
			const v = leaf.view;
			if (v instanceof MarkdownView && v.file && (filePath === null || v.file.path === filePath)) return v;
		}
		// fallback: first markdown view with a file
		for (const leaf of leaves) {
			const v = leaf.view;
			if (v instanceof MarkdownView && v.file) return v;
		}
		return null;
	}

	attachEditorScrollTracking(): void {
		// On mobile the outline drawer may be the focused leaf, so getActiveViewOfType
		// can be null — fall back to scanning markdown leaves (prefer the outlined file).
		const activeFile = this.app.workspace.getActiveFile();
		const targetPath = activeFile?.path ?? null;
		const md = this.app.workspace.getActiveViewOfType(MarkdownView) ?? this.resolveMarkdownView(targetPath);
		const el = md?.contentEl ?? null;
		if (!el) {
			this.detachEditorScrollTracking();
			return;
		}
		if (this.editorScrollTarget?.el === el) return;
		this.detachEditorScrollTracking();
		const handler = createScrollThrottle(50, () => {
			for (const view of this.outlineViews) view.applyCurrentHeadingIndicator();
		});
		el.addEventListener('scroll', handler.call, { capture: true, passive: true });
		this.editorScrollTarget = { el, handler };
	}

	detachEditorScrollTracking(): void {
		const t = this.editorScrollTarget;
		if (!t) return;
		t.handler.cancel();
		t.el.removeEventListener('scroll', t.handler.call, true);
		this.editorScrollTarget = null;
	}

	fileChangeHandler(file: TFile) {
		if (file instanceof TFile) {
			this.load();
		}
	}

	// Word counts: path → {mtime → count}, LRU-ish so big folders don't grow it without bound.
	wordCountCache = new Map<string, { mtime: number; count: number }>();

	/** Cached word count; reads happen through the caller's read queue (vault.cachedRead is cheap). */
	async readWordCount(file: TFile): Promise<number> {
		const cached = this.wordCountCache.get(file.path);
		if (cached && cached.mtime === file.stat.mtime) {
			// Refresh LRU order.
			this.wordCountCache.delete(file.path);
			this.wordCountCache.set(file.path, cached);
			return cached.count;
		}
		const content = await this.app.vault.cachedRead(file);
		const count = content.split(/\s+/).reduce((acc, word) => acc + (word.length > 0 ? 1 : 0), 0);
		if (this.wordCountCache.has(file.path)) {
			this.wordCountCache.delete(file.path);
		}
		this.wordCountCache.set(file.path, { mtime: file.stat.mtime, count });
		while (this.wordCountCache.size > WORD_COUNT_CACHE_MAX) {
			const oldest = this.wordCountCache.keys().next().value;
			if (oldest === undefined) break;
			this.wordCountCache.delete(oldest);
		}
		return count;
	}

	setupAutoRefresh() {
		// Clear any existing interval timer before setting up a new one
		if (this.refreshIntervalId !== null) {
			window.clearInterval(this.refreshIntervalId);
			this.refreshIntervalId = null;
		}

		const intervalMinutes = this.settings.autoRefreshInterval;
		if (intervalMinutes <= 0) {
			return;
		}

		const intervalMs = intervalMinutes * 60 * 1000;
		this.refreshIntervalId = window.setInterval(() => {
			void this.refreshView();
		}, intervalMs);
	}

	async onload() {
		await this.loadSettings();

		// This adds a settings tab so the user can configure various aspects of the plugin
		this.addSettingTab(new CurrentFolderNotesDisplaySettingTab(this.app, this));

		// add a panel to the right sidebar - view
		this.registerView(VIEW_TYPE_CURRENT_FOLDER_NOTES_DISPLAY, (leaf) => new CurrentFolderNotesDisplayView(leaf, this));

		// Add a ribbon icon
		this.addRibbonIcon('folder', 'Activate folder notes display', () => {
			void this.activateView();
		});

		// Add a command to open the view
		this.addCommand({
			id: 'activate-folder-notes-display',
			name: 'Open Pane',
			callback: () => {
				void this.activateView();
			}
		});

		// Hotkey-twin of the in-pane previous/next pills: navigate the folder listing
		// in its displayed order. No default hotkeys — bind them in Settings > Hotkeys.
		this.addCommand({
			id: 'go-to-previous-file-in-folder-listing',
			name: 'Go to previous file in folder listing',
			callback: () => {
				void this.stepFolderListing(-1);
			}
		});
		this.addCommand({
			id: 'go-to-next-file-in-folder-listing',
			name: 'Go to next file in folder listing',
			callback: () => {
				void this.stepFolderListing(1);
			}
		});

		// Use Obsidian's built-in debounce helper for better performance
		const debouncedRefresh = debounce(() => {
			void this.refreshView();
		}, 300, false);

		// Use debounced refresh for all file events
		this.registerEvent(this.app.workspace.on('file-open', (file) => {
			// tracker must sync even when the panel rebuild is skipped
			this.attachEditorScrollTracking();
			// In-panel jumps (outline rows, wave bars) re-open the note that
			// is already active. Rebuilding the whole panel for those made the scrub-reader
			// wave strip flash placeholder→real bars on every click; the cursor indicator
			// handles the position move without a rebuild.
			if (file && file.path === this.lastOpenedPath) return;
			this.lastOpenedPath = file?.path ?? null;
			debouncedRefresh();
		}));
		this.registerEvent(this.app.vault.on('delete', debouncedRefresh));
		this.registerEvent(this.app.vault.on('create', debouncedRefresh));
		this.registerEvent(this.app.vault.on('rename', debouncedRefresh));

		// Track editor cursor movement so the outline highlights the heading under the cursor
		this.registerEditorExtension(EditorView.updateListener.of((u) => {
			if (!u.selectionSet && !u.docChanged) return;
			if (!u.view.hasFocus) return;
			if (!this.app.workspace.getActiveFile()) return;
			for (const view of this.outlineViews) view.applyCurrentHeadingIndicator();
		}));

		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.attachEditorScrollTracking()));
		this.registerEvent(this.app.workspace.on('layout-change', () => this.attachEditorScrollTracking()));

		// Start the periodic auto-refresh timer based on the user setting
		this.setupAutoRefresh();

		// Pause auto-refresh while Obsidian is in the background; resume on return
		this.registerDomEvent(activeDocument, 'visibilitychange', () => {
			if (activeDocument.hidden) {
				if (this.refreshIntervalId !== null) {
					window.clearInterval(this.refreshIntervalId);
					this.refreshIntervalId = null;
				}
			} else {
				this.setupAutoRefresh();
			}
		});

		// Adopt or claim the shared heading core.
		const { api, isOwner } = claimOrUseHeadingCore(this, 'current-folder-notes-pamphlet', 2, {
			onFileChange: () => {
				void this.refreshView();
			},
		});
		this.headingCore = api;
		this.headingCoreIsOwner = isOwner;
		// Refresh view when any owner publishes heading updates
		this.headingCoreUpdatedListener = () => {
			void this.refreshView();
		};
		window.addEventListener(HEADING_CORE_UPDATED, this.headingCoreUpdatedListener);

		// Only group 1 (typographic) switches variants with the vault's dark/light mode now
		// (word-bars ↔ leader-dots); all other groups are mode-independent (DESIGN.md §3).
		// Any flip re-runs the render path (same one the cycle button uses): attribute
		// re-stamping alone would leave mode-specific DOM (word-bars meta chips) inside
		// the new variant.
		const themeObserver = new MutationObserver(debounce(() => {
			void this.refreshView();
		}, 100, true));
		themeObserver.observe(activeDocument.body, { attributes: true, attributeFilter: ['class'] });
		this.register(() => themeObserver.disconnect());
	}

	onunload() {

		// Clear the auto-refresh interval timer to prevent memory leaks
		if (this.refreshIntervalId !== null) {
			window.clearInterval(this.refreshIntervalId);
			this.refreshIntervalId = null;
		}

		// Disconnect heading-core update listener
		try {
			if (this.headingCoreUpdatedListener) {
				window.removeEventListener(HEADING_CORE_UPDATED, this.headingCoreUpdatedListener);
				this.headingCoreUpdatedListener = null;
			}
		} catch (error) {
			console.warn('[CFN] heading core listener cleanup failed:', error);
		}

		// Detach viewport scroll tracking for headings
		this.detachEditorScrollTracking();

		// Release shared heading core ownership if we held it
		try {
			if (this.headingCoreIsOwner && this.headingCore && this.headingCore === getHeadingCoreApi() && this.headingCore?.release) {
				this.headingCore.release();
			}
		} catch (error) {
			console.warn('[CFN] heading core release failed:', error);
		}

		// Clean up by detaching any leaves created by this plugin
		const leavesToDetach = this.app.workspace.getLeavesOfType(VIEW_TYPE_CURRENT_FOLDER_NOTES_DISPLAY);
		leavesToDetach.forEach(leaf => {
			leaf.detach();
		});
	}

	async activateView() {
		const { workspace } = this.app;

		// Clean up existing leaves first to prevent duplicates
		const existingLeaves = workspace.getLeavesOfType(VIEW_TYPE_CURRENT_FOLDER_NOTES_DISPLAY);

		// Keep only the first leaf if multiple exist
		if (existingLeaves.length > 1) {
			for (let i = 1; i < existingLeaves.length; i++) {
				existingLeaves[i].detach();
			}
		}

		let leaf: WorkspaceLeaf | null = null;

		if (existingLeaves.length) {
			// A leaf with our view already exists, use that
			leaf = existingLeaves[0];
			await leaf.loadIfDeferred();
		} else {
			// Our view could not be found in the workspace, create a new leaf
			// in the right sidebar for it
			leaf = workspace.getRightLeaf(false);
			if (leaf) {
				await leaf.setViewState({ type: VIEW_TYPE_CURRENT_FOLDER_NOTES_DISPLAY, active: true });
			}
		}

		if (!leaf) {
			new Notice('Could not create a new leaf for the view');
			return;
		}
		await workspace.revealLeaf(leaf);
	}

	async refreshView(force = false) {
		if (!this.app.workspace.layoutReady) {
			return;
		}

		const { workspace } = this.app;
		// console.log("[CFN] Refresh view triggered");
		const leaves = workspace.getLeavesOfType(VIEW_TYPE_CURRENT_FOLDER_NOTES_DISPLAY);
		// console.log("[CFN] Found leaves:", leaves.length);

		if (leaves.length > 1) {
			// console.log("[CFN] Multiple leaves found, cleaning up extras");
			for (let i = 1; i < leaves.length; i++) {
				leaves[i].detach();
			}
		}

		if (leaves.length === 1) {
			// console.log("[CFN] Updating existing view");
			const leaf = leaves[0];
			await leaf.loadIfDeferred();
			const view = leaf.view;

			// Check if view is an instance of CurrentFolderNotesDisplayView
			if (view && view instanceof CurrentFolderNotesDisplayView) {
				try {
					await view.displayNotesInCurrentFolder(force);
				} catch (err) {
					console.error('[CFN] displayNotesInCurrentFolder failed:', err);
				}
			} else {
				// If the view doesn't have the expected method, recreate it
				leaf.detach();
				await this.activateView();
			}
		} else if (leaves.length === 0) {
			// console.log("[CFN] No view found, creating new one");
			void this.activateView();
		}
	}

	/** The exact ordered listing the pane shows, without needing the pane open. [] = nothing to navigate. */
	buildFolderListing(activeFile: TFile): TFile[] {
		const slash = activeFile.path.lastIndexOf('/');
		const parentFolderPath = slash > 0 ? activeFile.path.substring(0, slash) : '';
		if (!parentFolderPath) return []; // root is never listed (pane shows the root warning)
		const folder = this.app.vault.getAbstractFileByPath(parentFolderPath);
		if (!(folder instanceof TFolder)) return [];
		let files = folder.children.filter((f): f is TFile => f instanceof TFile);
		files = applyFolderFilters(this.settings, files, parentFolderPath);
		const hasIncludeFilter = this.settings.includeTitleFilter.length > 0;
		if (files.length === 0 && hasIncludeFilter && this.settings.filterMismatchBehavior === 'allFiles') {
			files = applyFolderFilters(this.settings, folder.children.filter((f): f is TFile => f instanceof TFile), parentFolderPath, true);
		}
		// files.length === 0 here also covers the 'backlinks' fallback state → command no-ops
		sortFolderListing(files);
		return files;
	}

	private async stepFolderListing(delta: 1 | -1): Promise<void> {
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile) return;
		const files = this.buildFolderListing(activeFile);
		const idx = files.findIndex((f) => f.path === activeFile.path);
		if (idx === -1) return; // filtered out / fallback state — MUST check before indexing
		const target = files[idx + delta];
		if (!target) return; // already at first/last
		try {
			await this.app.workspace.getLeaf(false).openFile(target); // same open path as safeOpenFile
		} catch (err) {
			console.error('[CFN] folder-listing step failed:', err);
		}
	}

	async loadSettings() {
		const data = (await this.loadData() ?? {}) as Partial<CurrentFolderNotesDisplaySettings> & Record<string, unknown>;
		const isLegacyFilterMismatch = data.filterMismatchBehavior === undefined && data.showAllFilesOnFilterMismatch !== undefined;
		if (isLegacyFilterMismatch) {
			data.filterMismatchBehavior = data.showAllFilesOnFilterMismatch ? 'allFiles' : 'backlinks';
		}
		delete data.showAllFilesOnFilterMismatch;
		this.settings = Object.assign({} as CurrentFolderNotesDisplaySettings, DEFAULT_SETTINGS, data);
		// Ignore unknown values from old/edited data files: keep the schema valid without
		// touching legacy fields (styleMode is kept for reading but no longer used by the UI).
		if (!isThemeGroup(this.settings.themeGroup)) {
			this.settings.themeGroup = 'typographic';
		}
		if (!isHeadingMarker(this.settings.headingMarker)) {
			this.settings.headingMarker = 'underline';
		}
		if (!Number.isFinite(this.settings.themeVariantIndex) || this.settings.themeVariantIndex < 0) {
			this.settings.themeVariantIndex = 0;
		} else {
			this.settings.themeVariantIndex = Math.floor(this.settings.themeVariantIndex);
		}
		if (typeof this.settings.showWordCounts !== 'boolean') {
			this.settings.showWordCounts = true;
		}
		if (isLegacyFilterMismatch) {
			await this.saveData(this.settings);
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

export const VIEW_TYPE_CURRENT_FOLDER_NOTES_DISPLAY = "current-folder-notes-view";

const MAX_HEADINGS = 100;

export class CurrentFolderNotesDisplayView extends ItemView {
	plugin: CurrentFolderNotesDisplay;
	private titleCaseCache = new Map<string, string>();
	private disposed = false;
	private pendingTimers = new Set<number>();
	outlineFilePath: string | null = null;
	lastOutlineSignature: string | null = null;
	private lastRenderSignature: string | null = null;
	private outlineVisible = true;
	private lastHighlightedLine: number | null = null;
	private debouncedOutlineUpdate: Debouncer<[TFile, CachedMetadata | null], void>;
	private debouncedOutlineReveal: Debouncer<[], void>;

	// ---- grouped theme state (see themeVariants.ts) ----
	private activeVariant: CfnVariantName = 'word-bars';
	private variantIndexInGroup = 0; // 0-based, within the current mode's list
	private variantCount = 1;
	private cycleEnabled = false;
	/** Headings of the outlined file: { text, line, level } in render order. */
	private outlineHeadingData: Array<{ text: string; line: number; level: number }> = [];
	/** Waveform layout for the scrub reader (null until content-derived bars are computed). */
	private waveLayout: { sections: number[]; barSection: number[] } | null = null;
	/** Position of the current file within the sorted folder list, and the folder size (mono labels). */
	private currentFilePosition = -1;
	private currentFolderFileCount = 0;
	// Word-count spans resolved through the read queue, plus the word-bar row bookkeeping.
	private wordCountEntries: Array<{ path: string; count: number; textEl: HTMLElement | null; barEl: HTMLElement | null }> = [];

	// Concurrency-limited read queue (moved from displayNotesInCurrentFolder so outline
	// rebuilds can enqueue reads too, e.g. the scrub reader's waveform bars).
	private readQueue: Array<() => Promise<void>> = [];
	private activeReads = 0;
	private isProcessingQueue = false;

	constructor(leaf: WorkspaceLeaf, plugin: CurrentFolderNotesDisplay) {
		super(leaf);
		this.plugin = plugin;
		this.debouncedOutlineUpdate = debounce<[TFile, CachedMetadata | null], void>((f, c) => this.updateCurrentNoteOutline(f, c), 1500, true);
		this.debouncedOutlineReveal = debounce<[], void>(() => this.revealOutline(), 200, true);
	}

	getViewType() {
		return VIEW_TYPE_CURRENT_FOLDER_NOTES_DISPLAY;
	}

	getDisplayText() {
		return "Current Folder Notes";
	}

	getIcon(): string {
		return 'folder';

	}

	// ================= grouped theme system =================

	private isVaultDark(): boolean {
		// Obsidian toggles theme-dark/theme-light on <body> live; default to dark.
		// activeDocument: theme classes are synced to every window body (incl. popouts).
		return activeDocument.body.classList.contains('theme-dark') || !activeDocument.body.classList.contains('theme-light');
	}

	/**
	 * Resolves group + variant for the current settings and vault mode and stamps the
	 * data-* attributes the styles.css variant blocks scope against (per render).
	 */
	resolveViewTheme(): void {
		const settings = this.plugin.settings;
		const resolved = resolveThemeVariant(settings.themeGroup, settings.themeVariantIndex, this.isVaultDark());
		this.activeVariant = resolved.variant;
		this.variantIndexInGroup = resolved.index;
		this.variantCount = resolved.count;
		this.cycleEnabled = THEME_GROUPS[settings.themeGroup].cycleEnabled && resolved.count > 1;

		const content = this.contentEl;
		content.dataset.cfnGroup = settings.themeGroup;
		content.dataset.cfnVariant = resolved.variant;
		content.dataset.cfnMarker = settings.headingMarker;
		content.dataset.cfnWords = settings.showWordCounts && WORD_COUNT_VARIANTS.has(resolved.variant) ? 'on' : 'off';
	}

	/** Current group label for the control bar / titles. */
	private themeGroupLabel(): string {
		return THEME_GROUP_LABELS.find(([value]) => value === this.plugin.settings.themeGroup)?.[1]
			?? this.plugin.settings.themeGroup;
	}

	/** Bottom control bar: "⟳ Style n/m" (within group) + "Theme: <group>" (cycles groups). */
	ensureControlBar(): void {
		if (this.disposed || !this.contentEl.isConnected) return;
		this.contentEl.querySelector<HTMLElement>('.cfn-control-bar')?.remove();
		const bar = this.contentEl.createDiv({ cls: 'cfn-control-bar' });

		if (this.cycleEnabled) {
			const styleBtn = bar.createEl('button', { cls: 'cfn-control-pill' });
			styleBtn.setAttribute('type', 'button');
			styleBtn.setText(`⟳ Style ${this.variantIndexInGroup + 1}/${this.variantCount}`);
			styleBtn.title = 'Cycle style variant within this theme group';
			styleBtn.addEventListener('click', (event) => {
				event.preventDefault();
				void this.cycleVariant();
			});
		}

		const groupBtn = bar.createEl('button', { cls: 'cfn-control-pill' });
		groupBtn.setAttribute('type', 'button');
		groupBtn.setText(`Theme: ${this.themeGroupLabel()}`);
		groupBtn.title = `Switch theme group (next: ${this.nextThemeGroupLabel()})`;
		groupBtn.addEventListener('click', (event) => {
			event.preventDefault();
			void this.cycleThemeGroup();
		});
	}

	private nextThemeGroupLabel(): string {
		const order = THEME_GROUP_CYCLE_ORDER;
		const next = order[(order.indexOf(this.plugin.settings.themeGroup) + 1) % order.length];
		return THEME_GROUP_LABELS.find(([value]) => value === next)?.[1] ?? next;
	}

	private async cycleThemeGroup(): Promise<void> {
		const settings = this.plugin.settings;
		const order = THEME_GROUP_CYCLE_ORDER;
		const next = order[(order.indexOf(settings.themeGroup) + 1) % order.length];
		settings.themeGroup = next;
		settings.themeVariantIndex = 0;
		await this.plugin.saveSettings();
		await this.plugin.refreshView(true);
	}

	private async cycleVariant(): Promise<void> {
		if (!this.cycleEnabled) return;
		const settings = this.plugin.settings;
		settings.themeVariantIndex = (this.variantIndexInGroup + 1) % this.variantCount;
		await this.plugin.saveSettings();
		await this.plugin.refreshView(true);
	}

	// ================= read queue (shared by outlines, word counts, waveforms) =================

	private enqueueRead(task: () => Promise<void>): void {
		this.readQueue.push(task);
		void this.processReadQueue();
	}

	private async processReadQueue(): Promise<void> {
		const MAX_CONCURRENT_READS = 5;
		if (this.isProcessingQueue) return;
		this.isProcessingQueue = true;
		try {
			while (this.readQueue.length > 0 && this.activeReads < MAX_CONCURRENT_READS) {
				const task = this.readQueue.shift();
				if (task) {
					this.activeReads++;
					void task().finally(() => {
						this.activeReads--;
						void this.processReadQueue();
					});
				}
			}
		} finally {
			this.isProcessingQueue = false;
		}
	}

	async onOpen() {
		this.plugin.registerOutlineView(this);

		await this.displayNotesInCurrentFolder();

		this.plugin.attachEditorScrollTracking();

		this.registerEvent(this.app.metadataCache.on('changed', (file, _data, cache) => {
			if (file.path !== this.outlineFilePath || !this.outlineVisible) return;
			this.debouncedOutlineUpdate(file, cache);
		}));

		this.registerEvent(this.app.workspace.on('layout-change', () => {
			if (this.disposed || !this.contentEl.isConnected) return;
			const visible = this.contentEl.offsetParent !== null;
			if (visible === this.outlineVisible) return;
			this.outlineVisible = visible;
			if (visible) {
				void this.debouncedOutlineReveal();
			} else {
				this.debouncedOutlineUpdate.cancel();
				this.debouncedOutlineReveal.cancel();
			}
		}));

		const ro = new ResizeObserver(entries => {
			const vis = entries[0].contentRect.width > 0;
			if (vis === this.outlineVisible) return;
			this.outlineVisible = vis;
			if (vis) {
				this.debouncedOutlineReveal();
			} else {
				this.debouncedOutlineUpdate.cancel();
				this.debouncedOutlineReveal.cancel();
			}
		});
		ro.observe(this.contentEl);
		this.register(() => ro.disconnect());
	}

	async onClose() {
		this.disposed = true;
		this.lastRenderSignature = null;
		this.plugin.unregisterOutlineView(this);
		this.clearCurrentHeadingHighlight();
		for (const timerId of this.pendingTimers) {
			window.clearTimeout(timerId);
		}
		this.pendingTimers.clear();
		this.debouncedOutlineUpdate.cancel();
		this.debouncedOutlineReveal.cancel();
		this.readQueue.length = 0; // drop any queued reads (outlines, word counts, waveform)
	}

	async safeOpenFile(file: TFile, options?: { line?: number }): Promise<void> {
		const refreshed = this.app.vault.getAbstractFileByPath(file.path);
		if (!refreshed || !(refreshed instanceof TFile)) {
			return;
		}

		if (this.disposed || !this.contentEl.isConnected) {
			return;
		}

		try {
			const leaf = this.app.workspace.getLeaf(false);
			await leaf.openFile(refreshed, options?.line !== undefined ? { eState: { line: options.line } } : undefined);
		} catch (err) {
			console.error('[CFN] safeOpenFile failed:', err);
		}
	}

	// main.ts

	/** One outline heading row: `<p class="basic-heading heading-level-N"><span class="heading-text">…</span></p>`. */
	private createHeadingRow(container: HTMLElement, headingText: string, headingLevel: number, line: number | undefined, addExtraHeadingCSS: boolean, file: TFile): HTMLElement {
		const p = container.createEl('p');
		p.classList.add('basic-heading');
		p.classList.add(`heading-level-${headingLevel}`);
		p.createSpan({ cls: 'heading-text', text: headingText });

		if (line !== undefined) {
			p.dataset.line = String(line);
		}

		if (addExtraHeadingCSS) {
			p.classList.add('extra-heading-style');
		}

		// Shared heading-jump path: outline rows and waveform bars both use this.
		p.addEventListener('click', (event) => {
			event.preventDefault();
			// Lines shift while typing — resolve the heading's line at click time,
			// falling back to the build-time line.
			const targetLine = this.resolveHeadingLineNow(file, headingText, line, headingLevel);
			void this.safeOpenFile(file, targetLine !== undefined ? { line: targetLine } : undefined);
			const selection = window.getSelection();
			if (selection) {
				selection.removeAllRanges();
			}
		});

		p.onmouseover = () => {
			p.classList.add('hover-style-heading');
		};
		p.onmouseout = () => {
			p.classList.remove('hover-style-heading');
		};
		return p;
	}

	// Resolve a heading's CURRENT line from the live metadata cache at click time — the
	// build-time line goes stale while typing. Matched by display text (then level as
	// tiebreak); among same-text duplicates the match nearest the row's build-time line
	// wins, so clicking the second "# Scene" jumps to the second one, not the first.
	private resolveHeadingLineNow(file: TFile, headingText: string, fallbackLine: number | undefined, level?: number): number | undefined {
		const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
		const matches = headings.filter((h) => this.extractAlias(h.heading) === headingText);
		const levelMatches = level !== undefined ? matches.filter((h) => h.level === level) : [];
		const pool = levelMatches.length > 0 ? levelMatches : matches;
		const chosen = fallbackLine === undefined
			? pool[0]
			: pool.reduce<HeadingCache | undefined>((best, h) => {
				const line = h.position?.start?.line;
				const bestLine = best?.position?.start?.line;
				return line !== undefined && (bestLine === undefined || Math.abs(line - fallbackLine) < Math.abs(bestLine - fallbackLine)) ? h : best;
			}, undefined);
		return chosen?.position?.start?.line ?? fallbackLine;
	}

	// Optimized: Use Obsidian's metadata cache for headings when available
	createClickableHeadingsFromCache(container: HTMLElement, file: TFile, addExtraHeadingCSS: boolean): boolean {
		const core = getHeadingCoreApi();
		const coreHeadings = core ? core.getRawHeadings(file) : null;
		const cache = this.app.metadataCache.getFileCache(file);
		const rawHeadings = (coreHeadings && coreHeadings.length > 0)
			? coreHeadings
			: (cache?.headings ?? []);
		if (!rawHeadings || rawHeadings.length === 0) {
			return false; // No cached headings available
		}

		const headings = rawHeadings.slice(0, MAX_HEADINGS);

		for (const heading of headings) {
			let headingText = heading.heading;
			headingText = this.extractAlias(headingText);
			const headingLevel = heading.level;
			const line = heading.position?.start?.line;

			this.createHeadingRow(container, headingText, headingLevel, line, addExtraHeadingCSS, file);
		}

		if (rawHeadings.length > MAX_HEADINGS) {
			container.createEl('p', {
				cls: 'more-headings-note',
				text: '... more headings available (not shown)'
			});
		}

		return true; // Successfully used cache
	}

	// Function to create clickable headings (fallback when cache is unavailable)
	createClickableHeadings(container: HTMLElement, currentFileContent: string, currentFilePath: string, addExtraHeadingCSS: boolean): void {
		// Set a maximum limit on the file content to process for safety
		// Reduced from 500KB to 50KB for better performance
		const MAX_CONTENT_SIZE = 50000; // 50KB max processing size

		if (currentFileContent.length > MAX_CONTENT_SIZE) {
			currentFileContent = currentFileContent.substring(0, MAX_CONTENT_SIZE);
			// Add a note that content was truncated
			container.createEl('p', {
				cls: 'content-truncated-note',
				text: 'Note is very large. Only showing headings from the first portion.'
			});
		}

		// Resolve the file once so each heading click doesn't need to look it up
		const file = this.app.vault.getAbstractFileByPath(currentFilePath);
		if (!(file instanceof TFile)) {
			container.createEl('p', {
				cls: 'error-note',
				text: 'Could not resolve file for headings'
			});
			return;
		}

		// Use a more efficient regex approach for large files
		const headingRegex = /^(#+)\s+(.*)$/gm;
		let match;
		let headingCount = 0;

		// Process headings in batches for very large files
		try {
			while ((match = headingRegex.exec(currentFileContent)) !== null && headingCount < MAX_HEADINGS) {
				const headingLevel = match[1].length;
				let headingText = match[2];

				// Use extractAlias to get the alias from the heading text
				headingText = this.extractAlias(headingText);
				const line = currentFileContent.substring(0, match.index).split('\n').length - 1;

				this.createHeadingRow(container, headingText, headingLevel, line, addExtraHeadingCSS, file);
				headingCount++;
			}

			// Indicate if there are more headings not shown
			if (headingCount >= MAX_HEADINGS) {
				container.createEl('p', {
					cls: 'more-headings-note',
					text: '... more headings available (not shown)'
				});
			}
		} catch (err) {
			console.error("Error processing headings:", err);
			container.createEl('p', {
				cls: 'error-note',
				text: 'Error processing headings'
			});
		}
	}

	// Function to extract alias from heading text
	extractAlias(headingText: string): string {
		const matches = headingText.match(/\[\[.*\|(.*?)\]\]/);
		return matches ? matches[1] : headingText;
	}

	async buildOutlineInto(section: HTMLElement, file: TFile, lazy: boolean): Promise<void> {
		this.outlineFilePath = file.path;
		section.dataset.outlineFile = file.path;
		this.lastOutlineSignature = outlineVisualSignature(this.app.metadataCache.getFileCache(file)?.headings?.slice(0, MAX_HEADINGS) ?? []);

		section.empty();
		this.lastHighlightedLine = null;
		this.outlineHeadingData = [];
		this.waveLayout = null;

		const variant = this.activeVariant;

		// Current note title. The HUD variant routes it into the banner slot the renderer created.
		let titleHost: HTMLElement = section;
		if (variant === 're-hud') {
			const slot = this.contentEl.querySelector<HTMLElement>('.hud-title-slot');
			if (slot) titleHost = slot;
		}
		let titleEl = titleHost.querySelector<HTMLElement>('.current-note-title');
		if (!titleEl) {
			titleEl = titleHost.createDiv({ cls: 'current-note-title' });
		}
		// Departure board shows the tail after a dash as the flap headline, others the full basename.
		titleEl.setText(variant === 'departure-board' ? boardTitle(file.basename) : file.basename);

		// Identity mono labels (tracklist / ink colophon) ride along under the title.
		this.buildVariantTitleExtras(section, variant);

		section.createDiv({
			cls: 'folder-section-header',
			text: 'CURRENT NOTE OUTLINE'
		});

		// Position group replaces the outline visualization with the waveform + position row.
		if (variant === 'scrub-reader') {
			this.buildScrubReaderFrame(section);
		}

		if (lazy) {
			// Add a loading indicator
			const loadingEl = section.createDiv({
				cls: 'loading-indicator',
				text: 'Loading outline...'
			});

			const outlineTimerId = window.setTimeout(() => {
				this.pendingTimers.delete(outlineTimerId);
				if (this.disposed || !this.contentEl.isConnected) {
					return;
				}
				loadingEl.remove();
				void (async () => {
					await this.fillOutline(section, file, variant);
					this.applyCurrentHeadingIndicator();
				})();
			}, 10);
			this.pendingTimers.add(outlineTimerId);
		} else {
			// Live update path: no loading indicator, no setTimeout
			await this.fillOutline(section, file, variant);
			this.applyCurrentHeadingIndicator();
		}
	}

	/** Renders headings into the outline host (cache first, fallback to a queued-style direct read). */
	private async fillOutline(section: HTMLElement, file: TFile, variant: CfnVariantName): Promise<void> {
		// Try cache first
		const usedCache = this.createClickableHeadingsFromCache(section, file, true);

		if (!usedCache) {
			// Fallback to file read if cache unavailable
			try {
				const fileContent = await this.app.vault.cachedRead(file);
				if (this.disposed || !this.contentEl.isConnected) {
					return;
				}
				if (fileContent) {
					this.createClickableHeadings(section, fileContent, file.path, true);
				} else {
					section.createEl('p', { text: 'No content found', cls: 'empty-state-subtext' });
				}
			} catch (err) {
				console.error("Error loading outline:", err);
				section.createEl('p', { text: 'Failed to load outline', cls: 'error-note' });
			}
		}

		// Capture the rendered headings so the variant UI (wave, labels) can react to the cursor.
		this.outlineHeadingData = Array.from(section.querySelectorAll<HTMLElement>('.basic-heading'))
			.filter((el) => el.dataset.line !== undefined)
			.map((el) => ({
				text: el.querySelector('.heading-text')?.textContent ?? el.textContent?.trim() ?? '',
				line: Number(el.dataset.line),
				level: this.headingLevelOfClass(el.classList)
			}));

		if (variant === 'scrub-reader') {
			this.startWaveformRead(section, file);
		}
	}

	private headingLevelOfClass(classList: DOMTokenList): number {
		for (const cls of classList) {
			const match = /^heading-level-(\d)$/.exec(cls);
			if (match) return Number(match[1]);
		}
		return 1;
	}

	/**
	 * Name-derived row number of the current file — the exact value its list row shows
	 * in `.file-number` (law 3: labels must not invent a position the row disagrees with).
	 */
	private currentFileRowNumber(): string {
		const file = this.outlineFilePath ? this.app.vault.getAbstractFileByPath(this.outlineFilePath) : null;
		return file instanceof TFile ? fileNumber(file.basename) : '◆';
	}

	/** Mono labels under the note title that only exist in identity dark variants. */
	private buildVariantTitleExtras(section: HTMLElement, variant: CfnVariantName): void {
		if (variant === 'tracklist') {
			const label = section.createDiv({ cls: 'track-label' });
			// TRACK number = the current row's .file-number (name-derived), not the sort
			// position — the two drift apart, and ◆ passes through verbatim as TRACK ◆.
			const track = this.currentFilePosition >= 0 ? ` · TRACK ${this.currentFileRowNumber()}` : '';
			label.setText(`${pad2(this.currentFolderFileCount)} CHAPTERS${track}`);
		} else if (variant === 'ink-vermilion') {
			// Same >= 0 guard as tracklist; PART = row number in roman, ◆ stays ◆ (law 3).
			if (this.currentFilePosition >= 0) {
				const number = this.currentFileRowNumber();
				const part = number === '◆' ? '◆' : toRoman(Number(number));
				const colophon = section.createDiv({ cls: 'ink-colophon' });
				colophon.setText(`PART ${part} · SCENE 01`);
			}
		}
	}

	private buildScrubReaderFrame(section: HTMLElement): void {
		const waveStrip = section.createDiv({ cls: 'wave-strip' });
		// The bars are decorative <i>s; assistive tech reads the strip's caption instead
		// (individual bars carry no focus ring or role on purpose).
		const caption = section.querySelector<HTMLElement>('.folder-section-header')?.textContent?.trim();
		if (caption) waveStrip.setAttribute('aria-label', caption);
		const posRow = section.createDiv({ cls: 'pos-row' });
		// Placeholder: even-height bars until the queued content read derives real section lengths.
		this.renderWaveBars(waveStrip, computeWaveBars([]), null);
		this.renderNnPosRow(posRow, null);
	}

	private renderWaveBars(waveStrip: HTMLElement, layout: { heights: number[]; barSection: number[] }, file: TFile | null): void {
		waveStrip.empty();
		const headings = this.outlineHeadingData;
		layout.heights.forEach((height, index) => {
			const bar = waveStrip.createEl('i');
			bar.style.height = `${height}px`;
			const heading = headings[index < layout.barSection.length ? layout.barSection[index] : -1];
			if (file && heading) {
				bar.title = heading.text;
				bar.addEventListener('click', () => void this.safeOpenFile(file, { line: heading.line }));
			}
		});
		this.applyWaveState(waveStrip, null);
	}

	/**
	 * Needle position + the single active bar for the waveform. Only ONE bar is lit — the
	 * first bar of the active section (it sits at the needle) — so a click or cursor move
	 * changes exactly one bar plus the needle. The old read/unread sweep re-colored every
	 * bar up to the active section, which read as the whole strip flashing side-to-side.
	 */
	private applyWaveState(waveStrip: HTMLElement, activeIndex: number | null): void {
		const layout = this.waveLayout;
		if (!layout) return;
		const needle = activeIndex !== null && this.outlineHeadingData.length > 0
			? waveNeedlePct(layout.sections, activeIndex)
			: 50;
		waveStrip.style.setProperty('--cfn-needle', `${needle}%`);
		waveStrip.querySelector<HTMLElement>('i.is-active')?.classList.remove('is-active');
		if (activeIndex === null) return;
		const bars = Array.from(waveStrip.querySelectorAll<HTMLElement>('i'));
		const activeBar = bars.find((_, i) => layout.barSection[i] === activeIndex);
		if (activeBar) activeBar.classList.add('is-active');
	}

	/** Waveform bars are derived from heading section lengths via a queued content read. */
	private startWaveformRead(section: HTMLElement, file: TFile): void {
		this.enqueueRead(async () => {
			try {
				const content = await this.plugin.app.vault.cachedRead(file);
				if (this.disposed || !this.contentEl.isConnected || this.outlineFilePath !== file.path) {
					return;
				}
				const waveStrip = section.querySelector<HTMLElement>('.wave-strip');
				if (!waveStrip || this.outlineHeadingData.length === 0) return;
				const sections = computeSectionLengths(content, this.outlineHeadingData.map((heading) => heading.line));
				const layout = computeWaveBars(sections);
				this.waveLayout = { sections, barSection: layout.barSection };
				this.renderWaveBars(waveStrip, layout, file);
				// Re-apply the cursor state so the needle + read bars match the latest position.
				this.applyCurrentHeadingIndicator();
			} catch (err) {
				console.warn('[CFN] waveform read failed:', err);
			}
		});
	}

	/** Scrub-reader position row: "‹ prev-heading · CURRENT ›", arrows step heading-by-heading. */
	private renderNnPosRow(posRow: HTMLElement, activeIndex: number | null): void {
		posRow.empty();
		const headings = this.outlineHeadingData;
		if (headings.length === 0) return;
		const file = this.outlineFilePath ? this.app.vault.getAbstractFileByPath(this.outlineFilePath) : null;
		if (!(file instanceof TFile)) return;
		const index = activeIndex === null ? 0 : Math.min(Math.max(activeIndex, 0), headings.length - 1);

		const makeBtn = (text: string, target: number): void => {
			const btn = posRow.createSpan({ cls: 'pos-btn', text });
			if (target >= 0 && target < headings.length) {
				btn.addEventListener('click', () => void this.safeOpenFile(file, { line: headings[target].line }));
			} else {
				btn.classList.add('is-edge');
			}
		};

		makeBtn('‹', index - 1);
		if (index - 1 >= 0) {
			posRow.createSpan({ cls: 'pos-seg', text: headings[index - 1].text });
			posRow.createSpan({ cls: 'pos-dot', text: '·' });
		}
		posRow.createSpan({ cls: 'pos-seg is-current', text: headings[index].text });
		if (index + 1 < headings.length) {
			posRow.createSpan({ cls: 'pos-dot', text: '·' });
			posRow.createSpan({ cls: 'pos-seg', text: headings[index + 1].text });
		}
		makeBtn('›', index + 1);
	}

	/** Variant-specific bits driven by the cursor's active heading — no re-render involved. */
	private updateVariantDynamicUI(section: HTMLElement, activeIndex: number | null, total: number, activeText: string | null): void {
		switch (this.activeVariant) {
			case 'word-bars': {
				const header = section.querySelector<HTMLElement>('.folder-section-header');
				if (header) {
					if (activeIndex !== null && total > 0) {
						header.dataset.progress = `${activeIndex + 1}/${total}`;
					} else {
						header.removeAttribute('data-progress');
					}
				}
				break;
			}
			case 'departure-board': {
				const navSection = section.parentElement; // the YOU ARE AT strip is a sibling of the outline section
				const yaCurrent = navSection?.querySelector<HTMLElement>('.ya-current');
				if (yaCurrent) yaCurrent.setText(activeText ?? '');
				const yaCount = navSection?.querySelector<HTMLElement>('.ya-count');
				if (yaCount) {
					yaCount.setText(activeIndex !== null && total > 0 ? `${activeIndex + 1}/${total} headings` : (total > 0 ? `–/${total} headings` : ''));
				}
				break;
			}
			case 'scrub-reader': {
				const waveStrip = section.querySelector<HTMLElement>('.wave-strip');
				if (waveStrip) this.applyWaveState(waveStrip, activeIndex);
				const posRow = section.querySelector<HTMLElement>('.pos-row');
				if (posRow) this.renderNnPosRow(posRow, activeIndex);
				break;
			}
			case 'ink-vermilion': {
				const colophon = this.contentEl.querySelector<HTMLElement>('.ink-colophon');
				if (colophon) {
					const scene = activeIndex !== null ? pad2(activeIndex + 1) : '01';
					// Same name-derived row number as the initial render — label and row agree (law 3).
					const number = this.currentFileRowNumber();
					const part = number === '◆' ? '◆' : toRoman(Number(number));
					colophon.setText(`PART ${part} · SCENE ${scene}`);
				}
				break;
			}
		}
	}

	updateCurrentNoteOutline(file: TFile, cache: CachedMetadata | null, force = false): void {
		if (!this.plugin.settings.includeCurrentFileOutline) return;
		if (this.disposed || !this.contentEl.isConnected) return;
		if (!this.outlineVisible) return;
		if (file.path !== this.outlineFilePath) return;
		const section = this.contentEl.querySelector<HTMLElement>('.outline-section') ?? null;
		if (!section) return;
		const headings = (cache ?? this.app.metadataCache.getFileCache(file))?.headings?.slice(0, MAX_HEADINGS) ?? [];
		if (!force && outlineVisualSignature(headings) === this.lastOutlineSignature) {
			// Text unchanged but lines shift while typing — sync the stored line data in
			// place (no empty()/node recreation) so the cursor highlight, wave needle and
			// click targets stay correct on pure line shifts.
			this.syncOutlineLinesInPlace(section, file, headings);
			return;
		}

		void this.buildOutlineInto(section, file, false);
	}

	/** Rewrite dataset.line on heading rows to the fresh cache positions. False = a row no longer matches the cache (text/level/count drifted) — leave it to the rebuild path. */
	private syncHeadingRowLines(rows: HTMLElement[], headings: HeadingCache[]): boolean {
		if (rows.length !== headings.length) return false;
		for (let i = 0; i < rows.length; i++) {
			const row = rows[i];
			const heading = headings[i];
			const rowText = (row.querySelector('.heading-text')?.textContent ?? '').trim();
			if (rowText !== this.extractAlias(heading.heading) || !row.classList.contains(`heading-level-${heading.level}`)) {
				return false;
			}
			const line = heading.position?.start?.line;
			if (line !== undefined && Number(row.dataset.line) !== line) {
				row.dataset.line = String(line);
			}
		}
		return true;
	}

	/**
	 * Outline gate skip path: heading level+text unchanged but start lines moved while
	 * typing. Rewrites the stored line data in place — dataset.line, outlineHeadingData,
	 * waveLayout.sections and the inline list rows — without emptying or recreating any
	 * node, so there is zero flicker. Wave/pos-row click closures captured the stored
	 * entries, so those objects are mutated rather than replaced.
	 */
	private syncOutlineLinesInPlace(section: HTMLElement, file: TFile, headings: HeadingCache[]): void {
		const rows = Array.from(section.querySelectorAll<HTMLElement>('.basic-heading[data-line]'));
		if (!this.syncHeadingRowLines(rows, headings)) return;

		for (let i = 0; i < this.outlineHeadingData.length && i < headings.length; i++) {
			const line = headings[i].position?.start?.line;
			if (line !== undefined) this.outlineHeadingData[i].line = line;
		}

		// The inline outline under the current file's row carries the same stale lines.
		for (const container of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.file-container.current[data-outline-file]'))) {
			if (container.dataset.outlineFile !== file.path) continue;
			const inlineRows = Array.from(container.querySelectorAll<HTMLElement>('.basic-heading[data-line]'));
			this.syncHeadingRowLines(inlineRows, headings);
		}

		// Wave section lengths are measured on the content between heading lines — re-derive
		// them from the shifted lines so the needle tracks the true position.
		if (!this.waveLayout) return;
		this.enqueueRead(async () => {
			try {
				const content = await this.app.vault.cachedRead(file);
				if (this.disposed || !this.contentEl.isConnected || this.outlineFilePath !== file.path || !this.waveLayout) return;
				this.waveLayout.sections = computeSectionLengths(content, this.outlineHeadingData.map((heading) => heading.line));
				this.applyCurrentHeadingIndicator();
			} catch (err) {
				console.warn('[CFN] wave line-sync failed:', err);
			}
		});
	}

	private revealOutline(): void {
		if (this.disposed || !this.contentEl.isConnected) return;
		const file = this.app.vault.getAbstractFileByPath(this.outlineFilePath ?? '');
		if (!(file instanceof TFile)) return;
		this.updateCurrentNoteOutline(file, null, true);
	}

	getCurrentCursorLine(): number | null {
		const md = this.app.workspace.getActiveViewOfType(MarkdownView);
		return md ? md.editor.getCursor('head').line : null;
	}

	private resolveScrollHeadingLine(filePath: string): number | null {
		const activeFile = this.app.workspace.getActiveFile();
		if (filePath !== activeFile?.path) return null;

		// Resolve the markdown view even when the drawer is the focused leaf (mobile).
		let md = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!md || md.file?.path !== filePath) {
			const leaves = this.app.workspace.getLeavesOfType('markdown');
			for (const leaf of leaves) {
				const v = leaf.view;
				if (v instanceof MarkdownView && v.file?.path === filePath) { md = v; break; }
			}
		}
		if (!md || md.file?.path !== filePath) return null;

		const file = md.file;
		const headings = (this.plugin ? (getHeadingCoreApi()?.getRawHeadings(file) ?? (this.app.metadataCache.getFileCache(file)?.headings ?? [])) : (this.app.metadataCache.getFileCache(file)?.headings ?? []));
		if (!headings || headings.length === 0) return null;

		let scroller: HTMLElement | null = null;
		const mdv = md as unknown as MarkdownViewInternals;
		const isPreview = mdv.currentMode?.type === 'preview';
		let cm: { scrollDOM?: HTMLElement; lineBlockAt?: (pos: number) => { top: number } } | null = null;

		if (!isPreview) {
			cm = (md.editor as unknown as { cm?: { scrollDOM?: HTMLElement; lineBlockAt?: (pos: number) => { top: number } } })?.cm ?? null;
			scroller = (cm?.scrollDOM) ?? (mdv.editMode?.containerEl?.querySelector('.cm-scroller') as HTMLElement | null) ?? null;
		} else {
			scroller = mdv.previewMode?.containerEl ?? (md.contentEl?.querySelector('.markdown-preview-view')) ?? null;
		}
		if (!scroller) return null;

		let offsets: number[] = [];
		if (!isPreview) {
			try {
				const contentOffset = (mdv.editMode?.containerEl?.querySelector('.cm-contentContainer') as HTMLElement | null)?.offsetTop || 0;
				for (const h of headings) {
					const top = cm?.lineBlockAt?.(h.position.start.offset)?.top;
					if (top === undefined || top === null) return null;
					offsets.push(top + contentOffset);
				}
			} catch {
				return null;
			}
		} else {
			const dom = Array.from(scroller.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'));
			if (dom.length !== headings.length) return null;
			const rect = scroller.getBoundingClientRect();
			offsets = dom.map((el) => el.getBoundingClientRect().top - rect.top + (scroller).scrollTop);
		}

		const idx = findCurrentHeadingIndexByScroll(offsets, (scroller).scrollTop);
		if (idx < 0) return null;
		return headings[idx].position?.start?.line ?? null;
	}

	private clearCurrentHeadingHighlight(): void {
		for (const el of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.basic-heading.cf-current'))) {
			el.classList.remove('cf-current');
		}
		this.lastHighlightedLine = null;
	}

	applyCurrentHeadingIndicator(): void {
		const markEnabled = this.plugin.settings.highlightCurrentHeading;
		if (!markEnabled) {
			// Only the inline heading marker is gated by the setting; the variant position
			// indicators below must keep updating (needle, pos row, YOU-ARE-AT, progress).
			this.clearCurrentHeadingHighlight();
		}

		const activeFile = this.app.workspace.getActiveFile();
		const sections = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.outline-section[data-outline-file]'));
		for (const section of sections) {
			const isActive = section.dataset.outlineFile === activeFile?.path;
			const scrollLine = isActive ? this.resolveScrollHeadingLine(section.dataset.outlineFile ?? '') : null;
			const cursorLine = isActive && scrollLine === null ? this.getCurrentCursorLine() : null;
			const headingEls = Array.from(section.querySelectorAll<HTMLElement>('.basic-heading'));
			const lineMatches = Array.from(section.querySelectorAll<HTMLElement>('.basic-heading[data-line]'))
				.map(el => ({ line: Number(el.dataset.line), el }));

			let activeIndex: number | null = null;
			let activeText: string | null = null;
			for (const el of headingEls) {
				el.classList.remove('cf-current');
			}

			// Editor lines (Obsidian EditorPosition, 0-based) share the metadataCache scale of data-line, so no conversion.
			const currentLine = scrollLine !== null ? findCurrentHeadingLine(lineMatches, scrollLine) : cursorLine !== null ? findCurrentHeadingLine(lineMatches, cursorLine) : null;
			if (currentLine !== null) {
				const match = lineMatches.find(m => m.line === currentLine);
				if (match) {
					if (markEnabled) {
						match.el.classList.add('cf-current');
						if (currentLine !== this.lastHighlightedLine && this.outlineVisible && !this.disposed) {
							match.el.scrollIntoView({ block: 'nearest' });
						}
					}
					activeIndex = lineMatches.indexOf(match);
					activeText = (match.el.querySelector('.heading-text')?.textContent ?? '').trim() || null;
				}
				this.lastHighlightedLine = currentLine;
			} else {
				this.lastHighlightedLine = null;
			}

			if (this.activeVariant === 're-hud') {
				// HUD outline ticks: ✓ already read / ► here / ○ still due, relative to
				// the active heading. Read/due are positional inferences under the
				// declared reading-in-order model (DESIGN.md §3) — position is real
				// data; the glyph states the model.
				for (let i = 0; i < headingEls.length; i++) {
					const state = readingState(i, activeIndex ?? -1);
					headingEls[i].classList.toggle('is-read', state === 'read');
					headingEls[i].classList.toggle('is-due', state === 'due');
				}
			}

			this.updateVariantDynamicUI(section, activeIndex, lineMatches.length, activeText);
		}

		// Inline outlines under the current file row get the same active-heading marker
		// (also gated by the setting — it is the marker, not a position indicator).
		const inlineContainers = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.file-container.current[data-outline-file]'));
		for (const container of inlineContainers) {
			if (container.dataset.outlineFile !== activeFile?.path) continue;
			const lineMatches = Array.from(container.querySelectorAll<HTMLElement>('.basic-heading[data-line]'))
				.map(el => ({ line: Number(el.dataset.line), el }));
			const scrollLine = this.resolveScrollHeadingLine(container.dataset.outlineFile ?? '');
			const cursorLine = scrollLine === null ? this.getCurrentCursorLine() : null;
			const currentLine = scrollLine !== null ? findCurrentHeadingLine(lineMatches, scrollLine) : cursorLine === null ? null : findCurrentHeadingLine(lineMatches, cursorLine);
			for (const match of lineMatches) {
				match.el.classList.toggle('cf-current', markEnabled && currentLine !== null && match.line === currentLine);
			}
		}
	}

	async displayNotesInCurrentFolder(force = false): Promise<void> {
		try {
			await this.renderFolderNotes(force);
		} catch (err) {
			// Gate self-heal: the render signature is stored before the panel is built, so a
			// mid-render throw (caught upstream) must not pin it — a half-rendered panel
			// would then skip every later refresh.
			this.lastRenderSignature = null;
			throw err;
		}
	}

	private async renderFolderNotes(force = false): Promise<void> {
		if (this.disposed || !this.contentEl.isConnected) {
			return;
		}

		// console.log("[CFN] Starting displayNotesInCurrentFolder");

		// Theme resolution + pure data gathering run BEFORE the wipe so the render signature
		// sees exactly what would render — and data-cfn-* attributes still get stamped even
		// when the render below is skipped (unchanged signature = zero flicker).
		this.resolveViewTheme();

		// Get current file info and folder path
		const activeFile = this.app.workspace.getActiveFile();
		// console.log("[CFN] Active file:", activeFile?.path);

		const currentFilePath = activeFile ? activeFile.path : '';
		let parentFolderPath = '';  // Don't default to root

		if (currentFilePath) {
			const lastSlashIndex = currentFilePath.lastIndexOf('/');
			parentFolderPath = lastSlashIndex > 0 ? currentFilePath.substring(0, lastSlashIndex) : '';
			// console.log("[CFN] Parent folder path from current file:", parentFolderPath);
		} else if (this.app.workspace.getActiveViewOfType(MarkdownView)) {
			const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
			// console.log("[CFN] Found active view:", activeView?.file?.path);
			if (activeView?.file) {
				const viewFilePath = activeView.file.path;
				const lastSlashIndex = viewFilePath.lastIndexOf('/');
				parentFolderPath = lastSlashIndex > 0 ? viewFilePath.substring(0, lastSlashIndex) : '';
				// console.log("[CFN] Parent folder path from view:", parentFolderPath);
			}
		}

		// Get and filter files (pure — hoisted so the signature sees the exact listing).
		const folder = parentFolderPath ? this.app.vault.getAbstractFileByPath(parentFolderPath) : null;
		// console.log("[CFN] Found folder:", folder?.path);
		let files: TFile[] = [];
		// Check if include filter is set but has no matches
		const hasIncludeFilter = this.plugin.settings.includeTitleFilter && this.plugin.settings.includeTitleFilter.length > 0;
		if (folder && folder instanceof TFolder) {
			files = folder.children.filter((file): file is TFile => file instanceof TFile);
			// console.log("[CFN] Initial files count:", files.length);

			files = this.applyFilters(files, parentFolderPath);
			// console.log("[CFN] Files after filtering:", files.length);
			// console.log("[CFN] Current filters - Include:", this.plugin.settings.includeTitleFilter, "Exclude:", this.plugin.settings.excludeTitlesFilter);

			if (files.length === 0 && hasIncludeFilter && this.plugin.settings.filterMismatchBehavior === 'allFiles') {
				// Re-fetch files without the include filter to show all files
				files = this.applyFilters(folder.children.filter((file): file is TFile => file instanceof TFile), parentFolderPath, true);
			}

			// Sort files by name/sequence — shared with the prev/next commands (folderListing.ts)
			sortFolderListing(files);
		}

		// Backlinks fallback state (include filter unmatched → links into the active note).
		const showBacklinks = files.length === 0 && hasIncludeFilter &&
			this.plugin.settings.filterMismatchBehavior !== 'allFiles' && activeFile !== null;

		// Render signature: only what the panel shows (renderSignature.ts) — no mtimes, no
		// line numbers, no object identity. Equal signature → leave every node untouched.
		const settings = this.plugin.settings;
		let backlinksKey = '';
		if (showBacklinks) {
			const sources: string[] = [];
			for (const [sourcePath, targets] of Object.entries(this.app.metadataCache.resolvedLinks)) {
				if (currentFilePath in targets) sources.push(sourcePath);
			}
			backlinksKey = sources.sort().join('|');
		}
		// Per displayed file: heading digest (renderSignature.ts) — level+text of every
		// listed file's headings, plus start lines only for non-active files. Their edits
		// refresh the row's inline outline; the active file's lines shift while typing and
		// its row intentionally stays put.
		const headingDigests = this.computeHeadingDigests(files.slice(0, settings.maxFilesDisplay), currentFilePath);
		const sig = computeRenderSignature({
			folderPath: parentFolderPath,
			activeFilePath: currentFilePath,
			entries: files.map((f) => ({ path: f.path, isFolder: false })),
			headingDigests,
			fileCount: files.length,
			showNavigation: settings.showNavigation,
			includeOutline: settings.includeCurrentFileOutline,
			filtersKey: `${settings.includeTitleFilter}|${settings.excludeTitlesFilter}|${settings.includeSubfolderNotes}|${settings.filterMismatchBehavior}`,
			sortKey: 'folderSortKey',
			themeGroup: settings.themeGroup,
			variantIndex: this.variantIndexInGroup,
			vaultMode: this.isVaultDark() ? 'dark' : 'light',
			renderEpoch: this.plugin.renderEpoch,
			backlinksKey, // sources linking into the active note ('' outside backlinks fallback)
		});
		if (!force && sig === this.lastRenderSignature) {
			// Data unchanged: keep the DOM (and its running transitions/animations) as-is;
			// only word-count values can drift, so refresh those in place.
			void this.refreshWordCountsInPlace();
			return;
		}
		this.lastRenderSignature = sig;

		const container = this.contentEl;
		container.empty();

		// Get display settings
		// const displayMode = this.plugin.settings.displayMode; // Removed
		const showNavigation = this.plugin.settings.showNavigation;
		this.wordCountEntries = [];

		// Create header
		const headerContainer = container.createDiv({ cls: 'folder-view-header' });
		headerContainer.createEl("h6", { text: "Current Folder Notes" });

		// Show warning if no valid folder path found
		if (!parentFolderPath) {
			const warningDiv = container.createDiv({ cls: 'empty-state-message' });
			warningDiv.createEl('p', {
				text: 'Please open a note in a folder to view related notes.',
				cls: 'empty-state-highlight'
			});
			warningDiv.createEl('p', {
				text: 'The root folder cannot be shown to prevent performance issues with large vaults.',
				cls: 'empty-state-subtext'
			});
			this.ensureControlBar();
			return;
		}

		// Show current folder path
		headerContainer.createDiv({
			cls: 'folder-path-display',
			text: parentFolderPath
		});

		// Null check: folder may not exist if deleted or path is invalid
		if (!folder || !(folder instanceof TFolder)) {
			this.showEmptyState(container, activeFile, currentFilePath, []);
			this.ensureControlBar();
			return;
		}

		if (showBacklinks && activeFile) {
			this.showBacklinksState(container, activeFile, currentFilePath);
			this.ensureControlBar();
			return;
		}

		if (files.length === 0) {
			this.showEmptyState(container, activeFile, currentFilePath, files);
			this.ensureControlBar();
			return;
		}

		const currentFileIndex = files.findIndex(file => file.path === currentFilePath);

		// List stats drive the mono labels (tracklist chapter counter / colophon part number).
		this.currentFilePosition = currentFileIndex;
		this.currentFolderFileCount = files.length;

		// Create main content container
		const mainContent = container.createDiv({ cls: 'main-content' });

		// Show navigation section if enabled and we have a current file
		if (showNavigation && currentFileIndex !== -1) {
			const navigationSection = mainContent.createDiv({ cls: 'navigation-section' });

			// Re HUD keeps nav, title and progress bar inside one framed banner; other variants stack plain rows.
			let bannerHost: HTMLElement = navigationSection;
			let hudTitleSlot: HTMLElement | null = null;
			if (this.activeVariant === 're-hud') {
				const hudBanner = navigationSection.createDiv({ cls: 'hud-banner' });
				bannerHost = hudBanner;
				hudTitleSlot = hudBanner.createDiv({ cls: 'hud-title-slot' });
			}

			// Navigation header with prev/next
			const navHeader = bannerHost.createDiv({ cls: 'navigation-header' });

			// Previous note
			if (currentFileIndex > 0) {
				const prevNote = files[currentFileIndex - 1];
				const prevLink = navHeader.createDiv({ cls: 'nav-link prev-note' });
				const prevIcon = prevLink.createSpan({ cls: 'nav-icon' });
				const prevSvg = createSvg('svg', { attr: { viewBox: '0 0 100 100', class: 'arrow-left', width: '16', height: '16' } });
				prevSvg.appendChild(createSvg('path', { attr: { fill: 'currentColor', stroke: 'currentColor', d: 'M 60,20 L 30,50 L 60,80' } }));
				prevIcon.appendChild(prevSvg);
				prevLink.createSpan({ cls: 'nav-direction', text: 'Previous' });
				prevLink.createSpan({
					cls: 'nav-title',
					text: fileNumber(prevNote.basename)
				});
				prevLink.setAttribute('aria-label', `Previous: ${prevNote.basename}`);
				prevLink.addEventListener('click', () => {
					void this.safeOpenFile(prevNote);
				});
			}

			// Departure board overline rides centered between the two pills.
			if (this.activeVariant === 'departure-board') {
				navHeader.createDiv({ cls: 'board-overline', text: 'Folder Notes — Station Board' });
			}

			// Next note
			if (currentFileIndex < files.length - 1) {
				const nextNote = files[currentFileIndex + 1];
				const nextLink = navHeader.createDiv({ cls: 'nav-link next-note' });
				nextLink.createSpan({ cls: 'nav-direction', text: 'Next' });
				const nextIcon = nextLink.createSpan({ cls: 'nav-icon' });
				const nextSvg = createSvg('svg', { attr: { viewBox: '0 0 100 100', class: 'arrow-right', width: '16', height: '16' } });
				nextSvg.appendChild(createSvg('path', { attr: { fill: 'currentColor', stroke: 'currentColor', d: 'M 40,20 L 70,50 L 40,80' } }));
				nextIcon.appendChild(nextSvg);
				nextLink.createSpan({
					cls: 'nav-title',
					text: fileNumber(nextNote.basename)
				});
				nextLink.setAttribute('aria-label', `Next: ${nextNote.basename}`);
				nextLink.addEventListener('click', () => {
					void this.safeOpenFile(nextNote);
				});
			}

			// HUD frame content: title slot (filled by the outline builder) + chapter
			// progress bar. Fill = current chapter position within the folder (the list
			// order is real ordering data); the old "N OF M READ" caption counted
			// unread chapters as read, so it is gone (DESIGN.md law 3).
			if (this.activeVariant === 're-hud' && hudTitleSlot) {
				const progress = bannerHost.createDiv({ cls: 'hud-progress' });
				const progressTrack = progress.createDiv({ cls: 'hud-progress-track' });
				const chapterPct = files.length > 0 ? Math.round(((currentFileIndex + 1) / files.length) * 100) : 0;
				progressTrack.style.setProperty('--cfn-progress-fill', `${chapterPct}%`);
				// Position readout BY DESIGN: this caption reports ordering progress (sort
				// index in the list), unlike the identity labels' name-derived row numbers
				// (.file-number). Do not "align" it with fileNumber — they measure different
				// things (DESIGN.md law 3 keeps each number honest to its own source).
				progress.createDiv({ cls: 'hud-progress-caption', text: `CHAPTER ${currentFileIndex + 1} OF ${files.length}` });
			}

			// YOU ARE AT strip for the departure board (current/count filled by the cursor indicator).
			if (this.activeVariant === 'departure-board') {
				const youAreStrip = navigationSection.createDiv({ cls: 'youare-strip' });
				youAreStrip.createSpan({ cls: 'ya-label', text: 'You Are At' });
				youAreStrip.createSpan({ cls: 'ya-trail', text: boardTitle(files[currentFileIndex].basename) });
				youAreStrip.createSpan({ cls: 'ya-current' });
				youAreStrip.createSpan({ cls: 'ya-count' });
			}

			// Current note outline - LAZY LOAD
			if (this.plugin.settings.includeCurrentFileOutline) {
				// Create the outline section first
				const outlineSection = navigationSection.createDiv({ cls: 'outline-section' });

				void this.buildOutlineInto(outlineSection, files[currentFileIndex], true);
			}

			// Separator between the nav/outline stack and the flat list — only the
			// classic group's replica styling consumes it (frozen pre-feature look).
			if (this.activeVariant === 'classic') {
				mainContent.createDiv({ cls: 'section-separator' });
			}
		}

		// Always show flat list view
		const listContainer = mainContent.createDiv({ cls: 'notes-flat-list' });
		listContainer.createDiv({
			cls: 'folder-section-header',
			text: 'FOLDER NOTES'
		});

		// OPTIMIZE: Limit the number of files displayed at once to prevent memory issues
		const MAX_FILES_DISPLAY = this.plugin.settings.maxFilesDisplay; // Use the setting value
		const displayedFiles = files.slice(0, MAX_FILES_DISPLAY);
		const hasMoreFiles = files.length > MAX_FILES_DISPLAY;

		// Word-count chips render only in variants that display them (see WORD_COUNT_VARIANTS).
		const wordsOn = this.plugin.settings.showWordCounts && WORD_COUNT_VARIANTS.has(this.activeVariant);

		// Process files in batches to prevent UI freezing
		const BATCH_SIZE = 20;
		const processBatch = async (startIdx: number) => {
			const endIdx = Math.min(startIdx + BATCH_SIZE, displayedFiles.length);

			for (let i = startIdx; i < endIdx; i++) {
				const file = displayedFiles[i];
				const isCurrentFile = file.path === currentFilePath;
				const positionState = isCurrentFile ? 'current' : this.statusClassFor(i, currentFileIndex);
				const fileContainer = listContainer.createDiv({
					cls: `file-container ${positionState}`.trim()
				});

				// Inline outlines under the current row are marker targets for the cursor indicator.
				if (isCurrentFile) {
					fileContainer.dataset.outlineFile = file.path;
				}

				this.createFileLink(fileContainer, file, currentFilePath, wordsOn);

				// Only load outlines if explicitly enabled
				if (this.plugin.settings.includeListFileOutlines) {
					// Add a placeholder initially
					const outlinePlaceholder = fileContainer.createDiv({
						cls: 'outline-placeholder',
						text: 'Loading outline...'
					});

					// Queue the file read instead of immediate async
					this.enqueueRead(async () => {
						if (this.disposed || !this.contentEl.isConnected) {
							return;
						}
						try {
							// Try cache first (faster)
							const usedCache = this.createClickableHeadingsFromCache(fileContainer, file, isCurrentFile);

							if (!usedCache) {
								// Fallback to file read if cache unavailable
								const fileContent = await this.app.vault.cachedRead(file);
								if (this.disposed || !this.contentEl.isConnected) {
									return;
								}
								outlinePlaceholder.remove();
								if (fileContent) {
									this.createClickableHeadings(fileContainer, fileContent, file.path, isCurrentFile);
								}
							} else {
								outlinePlaceholder.remove();
							}
							// New inline headings may now carry the active marker.
							this.applyCurrentHeadingIndicator();
						} catch (err) {
							console.error("Error loading outline:", err);
							outlinePlaceholder.setText("Failed to load outline");
						}
					});
				}
			}

			// Process next batch if needed
			if (endIdx < displayedFiles.length) {
				const batchTimerId = window.setTimeout(() => {
					this.pendingTimers.delete(batchTimerId);
					if (this.disposed || !this.contentEl.isConnected) {
						return;
					}
					void processBatch(endIdx);
				}, 50);
				this.pendingTimers.add(batchTimerId);
			}

			// Show message if we're not displaying all files
			if (hasMoreFiles && endIdx === displayedFiles.length) {
				listContainer.createDiv({
					cls: 'more-files-message',
					text: `Showing ${MAX_FILES_DISPLAY} of ${files.length} notes. Use filters to narrow results.`
				});
			}
		};

		// Start processing the first batch
		void processBatch(0);

		// Apply display classes
		container.classList.add('compact-mode'); // Always use compact mode
		const shouldApplyBiggerText = this.plugin.settings.biggerText &&
			(!this.plugin.settings.biggerTextMobileOnly || Platform.isMobile);
		container.classList.toggle('bigger-text', shouldApplyBiggerText);

		// Bottom control bar (style + group cycling) closes the panel.
		this.ensureControlBar();
	}

	/** Heading digest per displayed file for the render signature (renderSignature.ts). */
	private computeHeadingDigests(files: TFile[], activeFilePath: string): string[] {
		return files.map((file) => {
			const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
			return fileHeadingDigest(headings.map((h) => ({
				level: h.level,
				heading: this.extractAlias(h.heading),
				line: h.position?.start?.line,
			})), file.path !== activeFilePath);
		});
	}

	// Helper function to create file links.
	// Chapter links split into <span class="file-number">NN</span><span class="file-title">Title</span>;
	// number = first digit run in the basename, else the real ◆ symbol (DESIGN.md law 3).
	createFileLink(container: HTMLElement, file: TFile, currentFilePath: string, wordsOn = false): void {
		const variant = this.activeVariant;

		// Strip the leading chapter number so the row doesn't repeat the .file-number column.
		// ("Chapter 06 — The Salt Road" → "The Salt Road", "06 - Northward" → "Northward")
		// The classic group keeps the full basename — it restores the pre-feature look verbatim.
		const bareTitle = this.activeVariant === 'classic' ? file.basename : fileDisplayTitle(file.basename);

		// Use cached title case to avoid repeated regex operations
		let titleText = bareTitle;
		if (this.plugin.settings.prettyTitleCase) {
			const cachedTitle = this.titleCaseCache.get(bareTitle);
			if (cachedTitle) {
				titleText = cachedTitle;
			} else {
				const titleCased = bareTitle.replace(/\w\S*/g, (txt: string) => {
					return txt.charAt(0).toUpperCase() + txt.slice(1).toLowerCase();
				});
				this.titleCaseCache.set(bareTitle, titleCased);
				titleText = titleCased;
			}
		}

		const a = container.createEl('a');
		// Full basename (with the chapter number) stays available to assistive tech.
		a.setAttribute('aria-label', file.basename);
		a.createSpan({ cls: 'file-number', text: fileNumber(file.basename) });
		a.createSpan({ cls: 'file-title', text: titleText });

		// Word-count chips where the theme uses them; resolved through the shared read queue.
		// (Tracklist rows used to carry a heading-count .file-tag here — swapped to word counts,
		// so every WORD_COUNT_VARIANTS theme flows through the shared chip path below.)
		let textEl: HTMLElement | null = null;
		let barEl: HTMLElement | null = null;
		if (wordsOn) {
			if (variant === 'word-bars') {
				const meta = a.createSpan({ cls: 'file-meta' });
				barEl = meta.createEl('i', { cls: 'word-bar' });
				textEl = meta.createSpan({ cls: 'file-count' });
			} else {
				textEl = a.createSpan({ cls: 'file-wordcount' });
			}
		}
		const entry = { path: file.path, count: 0, textEl, barEl };
		if (textEl) {
			this.wordCountEntries.push(entry);
			this.enqueueRead(async () => {
				if (this.disposed || !this.contentEl.isConnected) {
					return;
				}
				try {
					const count = await this.plugin.readWordCount(file);
					if (this.disposed || !this.contentEl.isConnected) {
						return;
					}
					entry.count = count;
					entry.textEl?.setText(formatWordCount(count));
					if (variant === 'word-bars') {
						this.applyWordBarEntries();
					}
				} catch (err) {
					console.warn('[CFN] word count read failed:', err);
				}
			});
		}

		// Apply styling
		a.className = 'folder-notes-style';

		// If current file, add special styling (theme CSS carries the visual)
		if (file.path === currentFilePath) {
			a.className += ' current-file';
		}

		// Add hover effects
		a.onmouseover = () => a.classList.add('hover-style-file');
		a.onmouseout = () => a.classList.remove('hover-style-file');

		// Add click handler to open the file
		a.addEventListener('click', () => {
			void this.safeOpenFile(file);
		});
	}

	// Row status class for the departure board / HUD read states ("harmless elsewhere").
	// Read/due glyphs are positional inferences under the declared reading-in-order
	// model (DESIGN.md §3) — position is real data; the glyph states the model.
	private statusClassFor(position: number, currentIndex: number): string {
		const state = readingState(position, currentIndex);
		return state === 'read' ? 'is-read' : state === 'due' ? 'is-due' : (state ?? '');
	}

	// Rescale the word-bars so the longest chapter always spans the largest bar width.
	// Only widths that actually changed are written — unchanged bars keep their running
	// transitions untouched (whole-list restyle churn was visible flicker).
	private applyWordBarEntries(): void {
		const entries = this.wordCountEntries.filter((entry) => entry.barEl !== null && entry.count > 0);
		if (entries.length === 0) return;
		const maxCount = Math.max(...entries.map((entry) => entry.count));
		for (const entry of entries) {
			const width = `${wordBarWidth(entry.count, maxCount)}px`;
			if (entry.barEl?.style.getPropertyValue('width') !== width) {
				entry.barEl?.style.setProperty('width', width);
			}
		}
	}

	// Gate-skip path: refresh word counts in place (text + bars) without rebuilding the
	// list. readWordCount is mtime-cached, so only genuinely changed files re-read.
	private refreshWordCountsInPlace(): void {
		if (this.disposed || !this.contentEl.isConnected) return;
		if (this.wordCountEntries.length === 0) return;
		this.enqueueRead(async () => {
			if (this.disposed || !this.contentEl.isConnected) {
				return;
			}
			let changed = false;
			for (const entry of this.wordCountEntries) {
				if (!entry.textEl) continue;
				const file = this.app.vault.getAbstractFileByPath(entry.path);
				if (!(file instanceof TFile)) continue;
				try {
					const count = await this.plugin.readWordCount(file);
					if (this.disposed || !this.contentEl.isConnected) {
						return;
					}
					if (entry.count === count) continue;
					entry.count = count;
					entry.textEl?.setText(formatWordCount(count));
					changed = true;
				} catch (err) {
					console.warn('[CFN] word count read failed:', err);
				}
			}
			if (changed) {
				this.applyWordBarEntries();
			}
		});
	}

	// Helper method to show empty state
	private showEmptyState(container: HTMLElement, activeFile: TFile | null, currentFilePath: string, files: TFile[]): void {
		this.outlineFilePath = null;
		const emptyStateDiv = container.createDiv({ cls: 'empty-state-message' });
		if (files.length === 0) {
			emptyStateDiv.createEl('p', {
				text: 'No notes found. If you have recently added or moved notes, Obsidian might still be indexing them. Please wait a moment and try again.',
				cls: 'empty-state-highlight'
			});
		}
		if (this.plugin.settings.includeTitleFilter) {
			emptyStateDiv.createEl('p', {
				text: `🔍 No notes match the current filter "${this.plugin.settings.includeTitleFilter}".`,
				cls: 'empty-state-highlight'
			});
		} else if (this.plugin.settings.excludeTitlesFilter) {
			emptyStateDiv.createEl('p', {
				text: `All notes are currently filtered out by the exclude pattern "${this.plugin.settings.excludeTitlesFilter}"`,
			});
		} else {
			emptyStateDiv.createEl('p', {
				text: 'This folder is empty',
			});
		}

		if (currentFilePath && activeFile) {
			emptyStateDiv.createEl('p', {
				text: 'Showing outline of current note:',
				cls: 'empty-state-subtext'
			});

			const outlineSection = container.createDiv({ cls: 'outline-section' });
			outlineSection.dataset.outlineFile = currentFilePath;
			this.lastHighlightedLine = null;

			// Add a loading indicator
			const loadingEl = emptyStateDiv.createDiv({
				cls: 'loading-indicator',
				text: 'Loading outline...'
			});

			// Load content asynchronously with timeout to prevent blocking UI
			const emptyStateTimerId = window.setTimeout(() => {
				this.pendingTimers.delete(emptyStateTimerId);
				if (this.disposed || !this.contentEl.isConnected) {
					return;
				}
				void (async () => {
				try {
					const fileContent = await this.app.vault.cachedRead(activeFile);
					if (this.disposed || !this.contentEl.isConnected) {
						return;
					}
					if (fileContent) {
						// Remove loading indicator
						loadingEl.remove();
						// Create the headings with a limited subset of content if it's large
						const contentSize = fileContent.length;
						if (contentSize > 50000) { // If content is very large (>50KB)
							const truncatedContent = fileContent.substring(0, 50000);
							this.createClickableHeadings(outlineSection, truncatedContent, currentFilePath, true);
							outlineSection.createEl('p', {
								text: 'Note is very large. Only showing first portion of headings.',
								cls: 'empty-state-subtext'
							});
						} else {
							this.createClickableHeadings(outlineSection, fileContent, currentFilePath, true);
						}
						this.applyCurrentHeadingIndicator();
					} else {
						loadingEl.setText('No content found');
					}
				} catch (err) {
					console.error("Error loading outline:", err);
					loadingEl.setText("Failed to load outline");
				}
				})();
			}, 10);
			this.pendingTimers.add(emptyStateTimerId);
		}
	}

	// Helper method to show backlinks of the current note
	private showBacklinksState(container: HTMLElement, activeFile: TFile, currentFilePath: string): void {
		this.outlineFilePath = null;
		const backlinkSources: TFile[] = [];
		for (const [sourcePath, targets] of Object.entries(this.app.metadataCache.resolvedLinks)) {
			if (currentFilePath in targets) {
				const sourceFile = this.app.vault.getAbstractFileByPath(sourcePath);
				if (sourceFile instanceof TFile) {
					backlinkSources.push(sourceFile);
				}
			}
		}

		if (backlinkSources.length === 0) {
			const emptyStateDiv = container.createDiv({ cls: 'empty-state-message' });
			emptyStateDiv.createEl('p', {
				text: `No notes link to "${activeFile.basename}".`,
				cls: 'empty-state-highlight'
			});
			return;
		}

		backlinkSources.sort((a, b) => a.basename.localeCompare(b.basename));

		const includeFilter = this.plugin.settings.includeTitleFilter;
		const excludeFilter = this.plugin.settings.excludeTitlesFilter;
		const hasTitleFilters = !!(includeFilter && includeFilter.length > 0) ||
			!!(excludeFilter && excludeFilter.length > 0);

		if (!hasTitleFilters) {
			this.renderBacklinkSection(container, 'BACKLINKS', backlinkSources, currentFilePath);
			return;
		}

		// Split backlinks into those matching the pane's title filters and the rest
		const matching: TFile[] = [];
		const other: TFile[] = [];
		for (const file of backlinkSources) {
			if (this.titleMatchesFilters(file.basename)) {
				matching.push(file);
			} else {
				other.push(file);
			}
		}

		if (matching.length === 0) {
			this.renderBacklinkSection(container, 'BACKLINKS', other, currentFilePath);
			return;
		}

		const renderedMatching = this.renderBacklinkSection(container, 'MATCHING BACKLINKS', matching, currentFilePath);
		if (renderedMatching && other.length > 0) {
			this.renderBacklinkSection(container, 'OTHER BACKLINKS', other, currentFilePath);
		}
	}

	// Renders one section of backlinks (header + capped file list + more-files note).
	// Returns false if the pane was disposed mid-render; otherwise true.
	private renderBacklinkSection(container: HTMLElement, headerText: string, files: TFile[], currentFilePath: string): boolean {
		if (files.length === 0) {
			return true;
		}

		const listContainer = container.createDiv({ cls: 'notes-flat-list' });
		listContainer.createDiv({
			cls: 'folder-section-header',
			text: headerText
		});

		const MAX_FILES_DISPLAY = this.plugin.settings.maxFilesDisplay; // Use the setting value
		const displayedFiles = files.slice(0, MAX_FILES_DISPLAY);
		const currentIndex = files.findIndex((file) => file.path === currentFilePath);
		const wordsOn = this.plugin.settings.showWordCounts && WORD_COUNT_VARIANTS.has(this.activeVariant);

		for (let i = 0; i < displayedFiles.length; i++) {
			const file = displayedFiles[i];
			if (this.disposed || !this.contentEl.isConnected) {
				return false;
			}
			const isCurrentFile = file.path === currentFilePath;
			const positionState = isCurrentFile ? 'current' : this.statusClassFor(i, currentIndex);
			const fileContainer = listContainer.createDiv({
				cls: `file-container ${positionState}`.trim()
			});
			if (isCurrentFile) {
				fileContainer.dataset.outlineFile = file.path;
			}
			this.createFileLink(fileContainer, file, currentFilePath, wordsOn);
		}

		if (files.length > MAX_FILES_DISPLAY) {
			listContainer.createDiv({
				cls: 'more-files-message',
				text: `Showing ${MAX_FILES_DISPLAY} of ${files.length} notes.`
			});
		}

		return true;
	}

	private titleMatchesFilters(basename: string, skipIncludeFilter = false): boolean {
		return titleMatchesFilters(this.plugin.settings, basename, skipIncludeFilter);
	}

	private applyFilters(files: TFile[], parentFolderPath: string, skipIncludeFilter = false): TFile[] {
		return applyFolderFilters(this.plugin.settings, files, parentFolderPath, skipIncludeFilter);
	}
}

class CurrentFolderNotesDisplaySettingTab extends PluginSettingTab {
	plugin: CurrentFolderNotesDisplay;
	private debouncedSave: ReturnType<typeof debounce>;

	constructor(app: App, plugin: CurrentFolderNotesDisplay) {
		super(app, plugin);
		this.plugin = plugin;
		// Create a debounced save function that waits 300ms before saving
		this.debouncedSave = debounce(() => {
			void (async () => {
				await this.plugin.saveSettings();
				this.plugin.renderEpoch++; // settings changes must always rebuild
				void this.plugin.refreshView(true);
			})();
		}, 300, false);
	}

	display(): void {
		const {containerEl} = this;

		containerEl.empty();

		// Scope the settings styles from styles.css to this tab (cfn-settings)
		containerEl.addClass('cfn-settings');

		// Title section with plugin description
		const titleEl = containerEl.createDiv({ cls: 'settings-section' });
		titleEl.createEl('h2', { text: 'Current Folder Notes Settings' });
		titleEl.createEl('p', {
			cls: 'settings-section-description',
			text: 'Configure how notes from the current folder are displayed in the panel.'
		});

		// Filter settings section
		const filtersEl = containerEl.createDiv({ cls: 'settings-section' });
		filtersEl.createEl('h3', { cls: 'settings-section-header', text: '📂 Filter Settings' });
		filtersEl.createEl('p', {
			cls: 'settings-section-description',
			text: 'Control which notes appear in the folder notes panel.'
		});

		new Setting(filtersEl)
			.setName('Exclude titles filter')
			.setDesc('Notes containing these words will be hidden. Separate multiple words with commas.')
			.addText(text => text
				.setPlaceholder('_index, draft, template')
				.setValue(this.plugin.settings.excludeTitlesFilter)
				.onChange(async (value) => {
					this.plugin.settings.excludeTitlesFilter = value;
					this.debouncedSave();
				}));

		new Setting(filtersEl)
			.setName('Include titles filter')
			.setDesc('Only notes containing these words will be shown. Leave empty to show all notes. Separate multiple words with commas.')
			.addText(text => text
				.setPlaceholder('chapter, section, lesson')
				.setValue(this.plugin.settings.includeTitleFilter)
				.onChange(async (value) => {
					this.plugin.settings.includeTitleFilter = value;
					this.debouncedSave();
				}));

		// Display options section
		const displayEl = containerEl.createDiv({ cls: 'settings-section' });
		displayEl.createEl('h3', { cls: 'settings-section-header', text: '🖥️ Display Options' });
		displayEl.createEl('p', {
			cls: 'settings-section-description',
			text: 'Control how notes and their contents are displayed in the panel.'
		});

		new Setting(displayEl)
			.setName('Show navigation')
			.setDesc('Show navigation links for previous and next notes.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.showNavigation)
				.onChange(async (value) => {
					this.plugin.settings.showNavigation = value;
					this.debouncedSave();
				}));

		new Setting(displayEl)
			.setName('Pretty title case')
			.setDesc('Convert note titles to Title Case for better readability.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.prettyTitleCase)
				.onChange(async (value) => {
					this.plugin.settings.prettyTitleCase = value;
					this.debouncedSave();
				}));

		new Setting(displayEl)
			.setName('Theme group')
			.setDesc('Pick a family of looks for the panel. The footer bar at the bottom of the panel cycles groups ("Theme: …") and, for multi-variant groups, styles ("⟳ Style n/m"); Typographic auto-switches dark/light instead of cycling.')
			.addDropdown(dropdown => {
				for (const [value, label] of THEME_GROUP_LABELS) {
					dropdown.addOption(value, label);
				}
				return dropdown
					.setValue(this.plugin.settings.themeGroup)
					.onChange(async (value) => {
						if (isThemeGroup(value)) {
							this.plugin.settings.themeGroup = value;
							// A new group starts at its first variant.
							this.plugin.settings.themeVariantIndex = 0;
							this.debouncedSave();
						}
					});
			});

		new Setting(displayEl)
			.setName('Active heading marker')
			.setDesc('How the heading under the cursor is marked in the outline and inline lists.')
			.addDropdown(dropdown => dropdown
				.addOption('underline', 'Underline')
				.addOption('scribble', 'Scribble ellipse')
				.setValue(this.plugin.settings.headingMarker)
				.onChange(async (value) => {
					if (isHeadingMarker(value)) {
						this.plugin.settings.headingMarker = value;
						this.debouncedSave();
					}
				}));

		new Setting(displayEl)
			.setName('Show word counts')
			.setDesc(`Compute per-note word counts for themes that display them (${[...WORD_COUNT_VARIANTS].join(', ')}). Turning this off skips the extra reads.`)
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.showWordCounts)
				.onChange(async (value) => {
					this.plugin.settings.showWordCounts = value;
					this.debouncedSave();
				}));

		new Setting(displayEl)
			.setName('Bigger text')
			.setDesc('Make all the text bigger for easier clicking.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.biggerText)
				.onChange(async (value) => {
					this.plugin.settings.biggerText = value;
					this.debouncedSave();
				}));

			// Add this after the existing biggerText setting
			new Setting(displayEl)
				.setName('Mobile-only bigger text')
				.setDesc('Only apply bigger text when using Obsidian on mobile devices.')
				.addToggle(toggle => toggle
					.setValue(this.plugin.settings.biggerTextMobileOnly)
					.onChange(async (value) => {
						this.plugin.settings.biggerTextMobileOnly = value;
						this.debouncedSave();
					}));

		new Setting(displayEl)
			.setName('Highlight current heading')
			.setDesc('Indicate which heading the cursor is under in the current note outline.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.highlightCurrentHeading)
				.onChange(async (value) => {
					this.plugin.settings.highlightCurrentHeading = value;
					this.debouncedSave();
					// Re-apply immediately so toggling off clears the visible highlight at once
					for (const view of this.plugin.outlineViews) view.applyCurrentHeadingIndicator();
				}));

		// Content options section
		const contentEl = containerEl.createDiv({ cls: 'settings-section' });
		contentEl.createEl('h3', { cls: 'settings-section-header', text: '📝 Content Options' });
		contentEl.createEl('p', {
			cls: 'settings-section-description',
			text: 'Configure what content is included in the folder notes panel.'
		});

		new Setting(contentEl)
			.setName('Include subfolder notes')
			.setDesc('Show notes from subfolders within the current folder.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.includeSubfolderNotes)
				.onChange(async (value) => {
					this.plugin.settings.includeSubfolderNotes = value;
					this.debouncedSave();
				}));

		new Setting(contentEl)
			.setName('Show outline in current file section')
			.setDesc('Display headings from the currently active file at the top of the panel.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.includeCurrentFileOutline)
				.onChange(async (value) => {
					this.plugin.settings.includeCurrentFileOutline = value;
					// No refresh needed for current file outline setting
					await this.plugin.saveSettings();
				}));

		new Setting(contentEl)
			.setName('Show outline in files list')
			.setDesc('Display headings under each file in the folder notes list.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.includeListFileOutlines)
				.onChange(async (value) => {
					this.plugin.settings.includeListFileOutlines = value;
					this.debouncedSave();
				}));

		new Setting(contentEl)
			.setName('Auto-refresh interval (minutes)')
			.setDesc('Keeps the panel in sync with vault changes. Outline headings now update live while editing, so this is rarely needed. Set to 0 to disable. Default is 10 minutes.')
			.addSlider(slider => slider
				.setLimits(0, 60, 5)
				.setValue(this.plugin.settings.autoRefreshInterval)
				.setDynamicTooltip()
				.onChange(async (value) => {
					this.plugin.settings.autoRefreshInterval = value;
					this.debouncedSave();
					this.plugin.setupAutoRefresh();
				}));

		new Setting(contentEl)
			.setName('When filters match nothing')
			.setDesc('Choose what the pane shows when the include filter finds no matching files.')
			.addDropdown(dropdown => dropdown
				.addOption('backlinks', 'Show backlinks of current note')
				.addOption('allFiles', 'Show all files in folder')
				.setValue(this.plugin.settings.filterMismatchBehavior)
				.onChange(async (value) => {
					this.plugin.settings.filterMismatchBehavior = value as 'backlinks' | 'allFiles';
					this.debouncedSave();
				}));

		new Setting(contentEl)
			.setName('Maximum files to display')
			.setDesc('Limit the number of files shown in the folder notes list. Use a lower value for better performance in large folders.')
			.addSlider(slider => slider
				.setLimits(10, 500, 10)
				.setValue(this.plugin.settings.maxFilesDisplay)
				.setDynamicTooltip()
				.onChange(async (value) => {
					this.plugin.settings.maxFilesDisplay = value;
					this.debouncedSave();
				}));

		// About section with help text
		const aboutEl = containerEl.createDiv({ cls: 'settings-section' });
		aboutEl.createEl('h3', { cls: 'settings-section-header', text: 'ℹ️ About' });
		aboutEl.createEl('p', {
			cls: 'settings-section-description',
			text: 'Current Folder Notes displays notes and outlines from the current folder for quick navigation. Changes to settings will apply immediately.'
		});

		// Add a refresh button to explicitly refresh the view
		new Setting(aboutEl)
			.setName('Refresh panel')
			.setDesc('Manually refresh the Current Folder Notes panel to apply changes.')
			.addButton(button => button
				.setButtonText('Refresh Now')
				.setCta()
				.onClick(() => {
					void this.plugin.refreshView(true);
					new Notice('Current Folder Notes panel refreshed');
				}));
	}
}

