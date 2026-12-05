import {
	App,
	CachedMetadata,
	Debouncer,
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
import { findCurrentHeadingLine } from './currentHeading';

interface CurrentFolderNotesDisplaySettings {
	excludeTitlesFilter: string;
	includeTitleFilter: string;
	prettyTitleCase: boolean;
	includeSubfolderNotes: boolean;
	includeCurrentFileOutline: boolean;
	includeListFileOutlines: boolean;
	highlightCurrentHeading: boolean;
	styleMode: 'minimal' | 'fancy' | 'neobrutalist';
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
	showNavigation: false,
	biggerText: false,
	biggerTextMobileOnly: false,
	maxFilesDisplay: 100, // Default to showing 100 files
	filterMismatchBehavior: 'backlinks', // Default to showing backlinks of current note when filter has no matches
	autoRefreshInterval: 10 // Default to refreshing every 10 minutes
}

export default class CurrentFolderNotesDisplay extends Plugin {
	settings!: CurrentFolderNotesDisplaySettings;
	private refreshIntervalId: number | null = null;
	private headingCore: any = null;
	private headingCoreIsOwner = false;
	private headingCoreUpdatedListener: (() => void) | null = null;
	outlineViews = new Set<CurrentFolderNotesDisplayView>();

	registerOutlineView(view: CurrentFolderNotesDisplayView): void { this.outlineViews.add(view); }
	unregisterOutlineView(view: CurrentFolderNotesDisplayView): void { this.outlineViews.delete(view); }

	fileChangeHandler(file: TFile) {
		if (file instanceof TFile) {
			this.load();
		}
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
			this.refreshView();
		}, intervalMs);
	}

	async onload() {
		await this.loadSettings();

		// Load custom styles
		this.loadStyles();

		// This adds a settings tab so the user can configure various aspects of the plugin
		this.addSettingTab(new CurrentFolderNotesDisplaySettingTab(this.app, this));

		// add a panel to the right sidebar - view
		this.registerView(VIEW_TYPE_CURRENT_FOLDER_NOTES_DISPLAY, (leaf) => new CurrentFolderNotesDisplayView(leaf, this));

		// Add a ribbon icon
		this.addRibbonIcon('folder', 'Activate folder notes display', () => {
			this.activateView();
		});

		// Add a command to open the view
		this.addCommand({
			id: 'activate-folder-notes-display',
			name: 'Open Pane',
			callback: () => {
				this.activateView();
			}
		});

		// Use Obsidian's built-in debounce helper for better performance
		const debouncedRefresh = debounce(() => {
			this.refreshView();
		}, 300, false);

		// Use debounced refresh for all file events
		this.registerEvent(this.app.workspace.on('file-open', debouncedRefresh));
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

		// Start the periodic auto-refresh timer based on the user setting
		this.setupAutoRefresh();

		// Pause auto-refresh while Obsidian is in the background; resume on return
		this.registerDomEvent(document, 'visibilitychange', () => {
			if (document.hidden) {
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
				this.refreshView();
			},
		});
		this.headingCore = api;
		this.headingCoreIsOwner = isOwner;
		// Refresh view when any owner publishes heading updates
		this.headingCoreUpdatedListener = () => {
			this.refreshView();
		};
		window.addEventListener(HEADING_CORE_UPDATED, this.headingCoreUpdatedListener);
	}

	async onunload() {
		console.log('unloading plugin');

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
		workspace.revealLeaf(leaf);
	}

	async refreshView() {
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
					await view.displayNotesInCurrentFolder();
				} catch (err) {
					console.error('[CFN] displayNotesInCurrentFolder failed:', err);
				}
			} else {
				// If the view doesn't have the expected method, recreate it
				console.log("[CFN] View is not a CurrentFolderNotesDisplayView, recreating view");
				leaf.detach();
				await this.activateView();
			}
		} else if (leaves.length === 0) {
			// console.log("[CFN] No view found, creating new one");
			this.activateView();
		}
	}

	async loadSettings() {
		const data: any = await this.loadData() ?? {};
		const isLegacyFilterMismatch = data.filterMismatchBehavior === undefined && data.showAllFilesOnFilterMismatch !== undefined;
		if (isLegacyFilterMismatch) {
			data.filterMismatchBehavior = data.showAllFilesOnFilterMismatch ? 'allFiles' : 'backlinks';
		}
		delete data.showAllFilesOnFilterMismatch;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
		if (isLegacyFilterMismatch) {
			await this.saveData(this.settings);
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	// Add this method to load styles
	loadStyles() {
		// Load styles from the plugin's styles.css
		const styleEl = document.createElement('style');
		styleEl.id = 'current-folder-notes-styles';
		document.head.appendChild(styleEl);

		// Register the stylesheet to be removed when the plugin unloads
		this.register(() => styleEl.remove());

		// Load the CSS file from the plugin directory
		this.loadData().then(data => {
			// You can add default styles here if needed
			const defaultStyles = `
				.folder-notes-style { font-weight: 500; }
				.folder-notes-style.current-file { font-weight: bold; }
				.hover-style-file { text-decoration: underline; }
				.hover-style-heading { font-style: italic; }
				/* Add more default styles as needed */
			`;
			styleEl.textContent = defaultStyles;
		});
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
	private outlineVisible = true;
	private lastHighlightedLine: number | null = null;
	private debouncedOutlineUpdate: Debouncer<[TFile, CachedMetadata | null], void>;
	private debouncedOutlineReveal: Debouncer<[], void>;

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

	async onOpen() {
		this.plugin.registerOutlineView(this);

		await this.displayNotesInCurrentFolder();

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
		this.plugin.unregisterOutlineView(this);
		this.clearCurrentHeadingHighlight();
		for (const timerId of this.pendingTimers) {
			window.clearTimeout(timerId);
		}
		this.pendingTimers.clear();
		this.debouncedOutlineUpdate.cancel();
		this.debouncedOutlineReveal.cancel();
	}

	async safeOpenFile(file: TFile, options?: { line?: number }): Promise<void> {
		const refreshed = this.app.vault.getAbstractFileByPath(file.path);
		if (!refreshed || !(refreshed instanceof TFile)) {
			console.log('[CFN] Skipping openFile: file no longer exists', file.path);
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

	computeHeadingSignature(file: TFile, cache: CachedMetadata | null): string {
		const resolvedCache = cache ?? this.app.metadataCache.getFileCache(file);
		if (!resolvedCache || !resolvedCache.headings || resolvedCache.headings.length === 0) {
			return '';
		}
		return resolvedCache.headings.slice(0, MAX_HEADINGS).map(h => `${h.level}:${h.heading}:${h.position?.start?.line ?? -1}`).join('|');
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
			const headingLabel = '→ ' + headingText;
			const headingLevel = heading.level;
			const line = heading.position?.start?.line;

			const p: HTMLElement = container.createEl('p', { text: headingLabel });
			p.classList.add('basic-heading');
			p.classList.add(`heading-level-${headingLevel}`);

			if (line !== undefined) {
				p.dataset.line = String(line);
			}

			if (addExtraHeadingCSS) {
				p.classList.add('extra-heading-style');
			}

			p.addEventListener('click', (event) => {
				event.preventDefault();
				this.safeOpenFile(file, line !== undefined ? { line } : undefined);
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
				// Add a right arrow symbol to the heading text
				const headingLabel = '→ ' + headingText;
				const line = currentFileContent.substring(0, match.index).split('\n').length - 1;

				const p: HTMLElement = container.createEl('p', { text: headingLabel });
				p.classList.add('basic-heading');
				p.classList.add(`heading-level-${headingLevel}`);

				p.dataset.line = String(line);

				if (addExtraHeadingCSS) {
					p.classList.add('extra-heading-style');
				}

				p.addEventListener('click', (event) => {
					// Prevent default behavior
					event.preventDefault();

					this.safeOpenFile(file, { line });

					// Clear any text selection
					const selection = window.getSelection();
					if (selection) {
						selection.removeAllRanges();
					}
				});

				// Add hover effect
				p.onmouseover = () => {
					p.classList.add('hover-style-heading');
				}
				// Remove hover effect when not hovering
				p.onmouseout = () => {
					p.classList.remove('hover-style-heading');
				}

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

	private getShortNoteName(basename: string): string {
		// Try to find T numbers first (e.g., T1, T23)
		const tMatch = basename.match(/T(\d+)/);
		if (tMatch) return `T${tMatch[1]}`;

		// Try to find Y numbers next (e.g., Y1, Y2023)
		const yMatch = basename.match(/Y(\d+)/);
		if (yMatch) return `Y${yMatch[1]}`;

		// Try to find any numbers
		const numberMatch = basename.match(/\d+/);
		if (numberMatch) return numberMatch[0];

		// Try to find text after dash
		const dashMatch = basename.match(/-\s*(.+)$/);
		if (dashMatch) return dashMatch[1];

		// If nothing else matches, return the basename
		return basename;
	}

	async buildOutlineInto(section: HTMLElement, file: TFile, lazy: boolean): Promise<void> {
		this.outlineFilePath = file.path;
		section.dataset.outlineFile = file.path;
		this.lastOutlineSignature = this.computeHeadingSignature(file, null);

		section.empty();
		this.lastHighlightedLine = null;

		// Add current note title
		section.createEl('div', {
			cls: 'current-note-title',
			text: file.basename
		});

		section.createEl('div', {
			cls: 'folder-section-header',
			text: 'CURRENT NOTE OUTLINE'
		});

		if (lazy) {
			// Add a loading indicator
			const loadingEl = section.createEl('div', {
				cls: 'loading-indicator',
				text: 'Loading outline...'
			});

			const outlineTimerId = window.setTimeout(async () => {
				this.pendingTimers.delete(outlineTimerId);
				if (this.disposed || !this.contentEl.isConnected) {
					return;
				}
				loadingEl.remove();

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
				this.applyCurrentHeadingIndicator();
			}, 10);
			this.pendingTimers.add(outlineTimerId);
		} else {
			// Live update path: no loading indicator, no setTimeout
			const usedCache = this.createClickableHeadingsFromCache(section, file, true);

			if (!usedCache) {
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

			this.applyCurrentHeadingIndicator();
		}
	}

	updateCurrentNoteOutline(file: TFile, cache: CachedMetadata | null, force = false): void {
		if (!this.plugin.settings.includeCurrentFileOutline) return;
		if (this.disposed || !this.contentEl.isConnected) return;
		if (!this.outlineVisible) return;
		if (file.path !== this.outlineFilePath) return;
		const section = this.contentEl.querySelector('.outline-section') as HTMLElement | null;
		if (!section) return;
		if (!force && this.computeHeadingSignature(file, cache) === this.lastOutlineSignature) return;

		void this.buildOutlineInto(section, file, false);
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

	private clearCurrentHeadingHighlight(): void {
		for (const el of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.basic-heading.cf-current'))) {
			el.classList.remove('cf-current');
		}
		this.lastHighlightedLine = null;
	}

	applyCurrentHeadingIndicator(): void {
		if (!this.plugin.settings.highlightCurrentHeading) {
			this.clearCurrentHeadingHighlight();
			return;
		}

		const activeFile = this.app.workspace.getActiveFile();
		const sections = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.outline-section[data-outline-file]'));
		for (const section of sections) {
			const cursorLine: number | null = section.dataset.outlineFile === activeFile?.path ? this.getCurrentCursorLine() : null;
			const headingEls = Array.from(section.querySelectorAll<HTMLElement>('.basic-heading'));
			const lineMatches = Array.from(section.querySelectorAll<HTMLElement>('.basic-heading[data-line]'))
				.map(el => ({ line: Number(el.dataset.line), el }));

			for (const el of headingEls) {
				el.classList.remove('cf-current');
			}

			// Editor lines (Obsidian EditorPosition, 0-based) share the metadataCache scale of data-line, so no conversion.
			const currentLine = cursorLine === null ? null : findCurrentHeadingLine(lineMatches, cursorLine);
			if (currentLine !== null) {
				const match = lineMatches.find(m => m.line === currentLine);
				if (match) {
					match.el.classList.add('cf-current');
					if (currentLine !== this.lastHighlightedLine && this.outlineVisible && !this.disposed) {
						match.el.scrollIntoView({ block: 'nearest' });
					}
				}
				this.lastHighlightedLine = currentLine;
			} else {
				this.lastHighlightedLine = null;
			}
		}
	}

	async displayNotesInCurrentFolder(): Promise<void> {
		if (this.disposed || !this.contentEl.isConnected) {
			return;
		}

		// console.log("[CFN] Starting displayNotesInCurrentFolder");
		const container = this.contentEl;
		container.empty();

		// Get display settings
		// const displayMode = this.plugin.settings.displayMode; // Removed
		const styleMode = this.plugin.settings.styleMode;
		const showNavigation = this.plugin.settings.showNavigation;

		// Create header
		const headerContainer = container.createDiv({ cls: 'folder-view-header' });
		headerContainer.createEl("h6", { text: "Current Folder Notes" });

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
			return;
		}

		// Show current folder path
		const pathDisplay = headerContainer.createEl('div', {
			cls: 'folder-path-display',
			text: parentFolderPath
		});
		pathDisplay.style.fontSize = 'var(--font-smaller)';
		pathDisplay.style.color = 'var(--text-muted)';
		pathDisplay.style.marginBottom = '10px';
		pathDisplay.style.wordBreak = 'break-word';

		// Get and filter files
		const folder = this.app.vault.getAbstractFileByPath(parentFolderPath);
		// console.log("[CFN] Found folder:", folder?.path);
		let files: TFile[] = [];

		// Null check: folder may not exist if deleted or path is invalid
		if (!folder || !(folder instanceof TFolder)) {
			this.showEmptyState(container, activeFile, currentFilePath, []);
			return;
		}

		files = folder.children.filter((file: any) => file instanceof TFile) as TFile[];
		// console.log("[CFN] Initial files count:", files.length);

		files = this.applyFilters(files, parentFolderPath);
		// console.log("[CFN] Files after filtering:", files.length);
		// console.log("[CFN] Current filters - Include:", this.plugin.settings.includeTitleFilter, "Exclude:", this.plugin.settings.excludeTitlesFilter);

		// Check if include filter is set but has no matches
		const hasIncludeFilter = this.plugin.settings.includeTitleFilter && this.plugin.settings.includeTitleFilter.length > 0;
		if (files.length === 0 && hasIncludeFilter) {
			if (this.plugin.settings.filterMismatchBehavior === 'allFiles' && folder) {
				// Re-fetch files without the include filter to show all files
				files = this.applyFilters(folder.children.filter((file: any) => file instanceof TFile) as TFile[], parentFolderPath, true);
			} else if (activeFile) {
				this.showBacklinksState(container, activeFile, currentFilePath);
				return;
			}
		}

		if (files.length === 0) {
			this.showEmptyState(container, activeFile, currentFilePath, files);
			return;
		}

		// Sort files by name/sequence (with cached sort keys for performance)
		const sortKeyCache = new Map<string, number>();

		const getSortKey = (str: string): number => {
			if (sortKeyCache.has(str)) {
				return sortKeyCache.get(str)!;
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

			sortKeyCache.set(str, key);
			return key;
		};

		files.sort((a, b) => getSortKey(a.basename) - getSortKey(b.basename));
		const currentFileIndex = files.findIndex(file => file.path === currentFilePath);

		// Create main content container
		const mainContent = container.createDiv({ cls: 'main-content' });

		// Show navigation section if enabled and we have a current file
		if (showNavigation && currentFileIndex !== -1) {
			const navigationSection = mainContent.createDiv({ cls: 'navigation-section' });

			// Navigation header with prev/next
			const navHeader = navigationSection.createDiv({ cls: 'navigation-header' });

			// Previous note
			if (currentFileIndex > 0) {
				const prevNote = files[currentFileIndex - 1];
				const prevLink = navHeader.createDiv({ cls: 'nav-link prev-note' });
				const prevIcon = prevLink.createSpan({ cls: 'nav-icon' });
				prevIcon.innerHTML = `<svg viewBox="0 0 100 100" class="arrow-left" width="16" height="16"><path fill="currentColor" stroke="currentColor" d="M 60,20 L 30,50 L 60,80"></path></svg>`;
				prevLink.createSpan({ cls: 'nav-direction', text: 'Previous' });
				prevLink.createSpan({
					cls: 'nav-title',
					text: this.getShortNoteName(prevNote.basename)
				});
				prevLink.setAttribute('aria-label', `Previous: ${prevNote.basename}`);
				prevLink.addEventListener('click', () => {
					this.safeOpenFile(prevNote);
				});
			}

			// Next note
			if (currentFileIndex < files.length - 1) {
				const nextNote = files[currentFileIndex + 1];
				const nextLink = navHeader.createDiv({ cls: 'nav-link next-note' });
				nextLink.createSpan({ cls: 'nav-direction', text: 'Next' });
				const nextIcon = nextLink.createSpan({ cls: 'nav-icon' });
				nextIcon.innerHTML = `<svg viewBox="0 0 100 100" class="arrow-right" width="16" height="16"><path fill="currentColor" stroke="currentColor" d="M 40,20 L 70,50 L 40,80"></path></svg>`;
				nextLink.createSpan({
					cls: 'nav-title',
					text: this.getShortNoteName(nextNote.basename)
				});
				nextLink.setAttribute('aria-label', `Next: ${nextNote.basename}`);
				nextLink.addEventListener('click', () => {
					this.safeOpenFile(nextNote);
				});
			}

			// Current note outline - LAZY LOAD
			if (this.plugin.settings.includeCurrentFileOutline) {
				// Create the outline section first
				const outlineSection = navigationSection.createDiv({ cls: 'outline-section' });

				void this.buildOutlineInto(outlineSection, files[currentFileIndex], true);
			}

			// Add separator
			mainContent.createDiv({ cls: 'section-separator' });
		}

		// Always show flat list view
		const listContainer = mainContent.createDiv({ cls: 'notes-flat-list' });
		listContainer.createEl('div', {
			cls: 'folder-section-header',
			text: 'FOLDER NOTES'
		});

		// OPTIMIZE: Limit the number of files displayed at once to prevent memory issues
		const MAX_FILES_DISPLAY = this.plugin.settings.maxFilesDisplay; // Use the setting value
		const displayedFiles = files.slice(0, MAX_FILES_DISPLAY);
		const hasMoreFiles = files.length > MAX_FILES_DISPLAY;

		// Queue-based file reading with concurrency limit to prevent memory issues
		const MAX_CONCURRENT_READS = 5;
		let activeReads = 0;
		const readQueue: Array<() => Promise<void>> = [];
		let isProcessingQueue = false;

		const processQueue = async () => {
			if (isProcessingQueue) return;
			isProcessingQueue = true;

			while (readQueue.length > 0 && activeReads < MAX_CONCURRENT_READS) {
				const task = readQueue.shift();
				if (task) {
					activeReads++;
					task().finally(() => {
						activeReads--;
						processQueue();
					});
				}
			}

			isProcessingQueue = false;
		};

		const queueFileRead = (task: () => Promise<void>) => {
			readQueue.push(task);
			processQueue();
		};

		// Process files in batches to prevent UI freezing
		const BATCH_SIZE = 20;
		const processBatch = async (startIdx: number) => {
			const endIdx = Math.min(startIdx + BATCH_SIZE, displayedFiles.length);

			for (let i = startIdx; i < endIdx; i++) {
				const file = displayedFiles[i];
				const isCurrentFile = file.path === currentFilePath;
				const fileContainer = listContainer.createDiv({
					cls: isCurrentFile ? 'file-container current' : 'file-container'
				});

				this.createFileLink(fileContainer, file, currentFilePath, parentFolderPath);

				// Only load outlines if explicitly enabled
				if (this.plugin.settings.includeListFileOutlines) {
					// Add a placeholder initially
					const outlinePlaceholder = fileContainer.createEl('div', {
						cls: 'outline-placeholder',
						text: 'Loading outline...'
					});

					// Queue the file read instead of immediate async
					queueFileRead(async () => {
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
					processBatch(endIdx);
				}, 50);
				this.pendingTimers.add(batchTimerId);
			}

			// Show message if we're not displaying all files
			if (hasMoreFiles && endIdx === displayedFiles.length) {
				listContainer.createEl('div', {
					cls: 'more-files-message',
					text: `Showing ${MAX_FILES_DISPLAY} of ${files.length} notes. Use filters to narrow results.`
				});
			}
		};

		// Start processing the first batch
		processBatch(0);

		// Apply display classes
		container.classList.add('compact-mode'); // Always use compact mode
		// container.classList.toggle('expanded-mode', displayMode === 'expanded'); // Removed
		container.classList.toggle('minimal-style', styleMode === 'minimal');
		container.classList.toggle('fancy-style', styleMode === 'fancy');
		container.classList.toggle('neobrutalist-style', styleMode === 'neobrutalist');
		const shouldApplyBiggerText = this.plugin.settings.biggerText &&
			(!this.plugin.settings.biggerTextMobileOnly || Platform.isMobile);
		container.classList.toggle('bigger-text', shouldApplyBiggerText);

	}

	// Helper function to create file links with consistent styling
	createFileLink(container: HTMLElement, file: any, currentFilePath: string, parentFolderPath: string): void {
		const p = container.createEl('p');
		const a = p.createEl('a', { text: file.basename });

		if (this.plugin.settings.prettyTitleCase) {
			// Use cached title case to avoid repeated regex operations
			const cachedTitle = this.titleCaseCache.get(file.basename);
			if (cachedTitle) {
				a.innerText = cachedTitle;
			} else {
				const titleCased = file.basename.replace(/\w\S*/g, (txt: string) => {
					return txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase();
				});
				this.titleCaseCache.set(file.basename, titleCased);
				a.innerText = titleCased;
			}
		}

		// Apply styling
		a.className = 'folder-notes-style';

		// If current file, add special styling
		if (file.path === currentFilePath) {
			a.className += ' current-file';
			a.innerText = '\u2605 ' + a.innerText;
		}

		// Add hover effects
		a.onmouseover = () => a.classList.add('hover-style-file');
		a.onmouseout = () => a.classList.remove('hover-style-file');

		// Add click handler to open the file
		a.addEventListener('click', () => {
			this.safeOpenFile(file);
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

			const outlineSection = container.createEl('div', { cls: 'outline-section' });
			outlineSection.dataset.outlineFile = currentFilePath;
			this.lastHighlightedLine = null;

			// Add a loading indicator
			const loadingEl = emptyStateDiv.createEl('div', {
				cls: 'loading-indicator',
				text: 'Loading outline...'
			});

			// Load content asynchronously with timeout to prevent blocking UI
			const emptyStateTimerId = window.setTimeout(async () => {
				this.pendingTimers.delete(emptyStateTimerId);
				if (this.disposed || !this.contentEl.isConnected) {
					return;
				}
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
		listContainer.createEl('div', {
			cls: 'folder-section-header',
			text: headerText
		});

		const MAX_FILES_DISPLAY = this.plugin.settings.maxFilesDisplay; // Use the setting value
		const displayedFiles = files.slice(0, MAX_FILES_DISPLAY);

		for (const file of displayedFiles) {
			if (this.disposed || !this.contentEl.isConnected) {
				return false;
			}
			const isCurrentFile = file.path === currentFilePath;
			const fileContainer = listContainer.createDiv({
				cls: isCurrentFile ? 'file-container current' : 'file-container'
			});
			this.createFileLink(fileContainer, file, currentFilePath, '');
		}

		if (files.length > MAX_FILES_DISPLAY) {
			listContainer.createEl('div', {
				cls: 'more-files-message',
				text: `Showing ${MAX_FILES_DISPLAY} of ${files.length} notes.`
			});
		}

		return true;
	}

	private titleMatchesFilters(basename: string, skipIncludeFilter = false): boolean {
		const lowerBasename = basename.toLowerCase();

		// Check exclude filter
		const excludeFilter = this.plugin.settings.excludeTitlesFilter;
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
			const includesFilter = this.plugin.settings.includeTitleFilter;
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

	private applyFilters(files: TFile[], parentFolderPath: string, skipIncludeFilter = false): TFile[] {
		// Create a single-pass filter function to avoid multiple array iterations
		return files.filter(file => {
			// Skip files in subfolders if that setting is disabled
			if (!this.plugin.settings.includeSubfolderNotes &&
				file.path.substring(parentFolderPath.length + 1).includes('/')) {
				return false;
			}

			return this.titleMatchesFilters(file.basename, skipIncludeFilter);
		});
	}
}

class CurrentFolderNotesDisplaySettingTab extends PluginSettingTab {
	plugin: CurrentFolderNotesDisplay;
	private debouncedSave: ReturnType<typeof debounce>;

	constructor(app: App, plugin: CurrentFolderNotesDisplay) {
		super(app, plugin);
		this.plugin = plugin;
		// Create a debounced save function that waits 300ms before saving
		this.debouncedSave = debounce(async () => {
			await this.plugin.saveSettings();
			this.plugin.refreshView();
		}, 300, false);
	}

	display(): void {
		const {containerEl} = this;

		containerEl.empty();

		// Add some CSS for styling the settings
		containerEl.createEl('style', {
			text: `
				.settings-section {
					margin-bottom: 24px;
					border-bottom: 1px solid var(--background-modifier-border);
					padding-bottom: 16px;
				}
				.settings-section-header {
					margin-bottom: 12px;
					font-size: 16px;
					font-weight: 600;
					color: var(--text-normal);
				}
				.settings-section-description {
					margin-bottom: 12px;
					font-size: 13px;
					color: var(--text-muted);
				}
				.setting-item {
					border-top: none !important;
					padding-top: 12px !important;
				}
				.setting-item-description {
					font-size: 12px !important;
				}
			`
		});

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
					// No refresh needed for title case, only save
					await this.plugin.saveSettings();
				}));

		new Setting(displayEl)
			.setName('Style mode')
			.setDesc('Choose between minimal, fancy, and neobrutalist styles.')
			.addDropdown(dropdown => dropdown
				.addOption('minimal', 'Minimal')
				.addOption('fancy', 'Fancy')
				.addOption('neobrutalist', 'Neobrutalist')
				.setValue(this.plugin.settings.styleMode)
				.onChange(async (value) => {
					this.plugin.settings.styleMode = value as 'minimal' | 'fancy' | 'neobrutalist';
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
					this.plugin.refreshView();
					new Notice('Current Folder Notes panel refreshed');
				}));
	}
}

