<!--
Blueprint conventions:
- status is one of: active | paused | done | shelved
- Log entries are newest-first, one per work session.
- Agents edit this file; the gallery page is generated from it — never edit the HTML.

Optional icon frontmatter (the Blueprints gallery shows one generated icon per
project; without these keys the prompt is auto-built from title, one_liner, and
the bullets below):
- icon_prompt: full prompt override for the icon image (sanitized, capped at 700 chars)
- icon_seed:   integer; rerolls the icon without changing the prompt
Regenerate an icon with: ./scripts/generate-blueprint-icons.sh --slug <slug> --force
-->
---
title: Current Folder Notes
one_liner: An Obsidian plugin that turns the current folder into a sidebar pane — chapter-sorted notes, filters, and a live outline of headings.
status: active
updated: 2026-12-09
discord_channel: https://discord.com/channels/1486966847810043924/1518184763599491112
---

## Where it stands

- Obsidian plugin ("Current Folder Notes Pane"): a sidebar pane listing the current folder's notes sorted by chapter number, with include/exclude filters, Title Case titles, subfolder support, backlinks fallback sections, and a live outline of headings that tracks the editor cursor.
- The theme system now answers to a written constitution, `DESIGN.md`, which sits alongside the code as a source of truth: hybrid shape (a utility shelf doing a job + a mood shelf kept for character), one-sentence constraint per theme, a device registry, an interaction-skeleton contract, a movement lineage table, and a review checklist now grown to six gates (the newest is Touch). The v1 fix queue in it is fully landed, §3 declares a positional-inference state model (§5's law 3 amended to allow declared inferences), §4 gives the interaction skeleton ownership of the platform touch floors, and §7 rules that `classic` takes them on touch only — its desktop replica guarantee stands.
- Roster: 6 numbered themes — typographic (Read: word-bars/leader-dots), a single numeral cross on book plates (Scan; the book-plates × flat-deck merge), Status as a departure-board + re-hud pair (Monitor), scrub-reader (Navigate), mood themes tracklist and ink-vermilion — plus `classic`, a frozen pre-feature snapshot exempt from the budgets, verified pixel-true via a computed-style harness. Archived: reading-player, edge-tabs, swiss-index, flat-deck (−679 lines, dead CSS/TS purged).
- The honesty law carries, with read state inferred from position by declaration: every displayed number/status is real panel data — the re-hud shows real "CHAPTER n OF m" progress plus restored ✓/○ read/due glyphs (before the current chapter = read, the current = here, after = due), the departure board's READ/DUE/● HERE status column derives from the same position model, unnumbered files get a real ◆ (never a padded position), the chapter heuristic is date/timestamp-guarded, and TRACK/PART labels agree with row numbers. All of it computed in one pure helper, `readingState(index, currentIndex)`. Settings: `themeGroup` (default `typographic`), `themeVariantIndex`, `headingMarker`, `showWordCounts` (5 word-count variants; the board is not one of them).
- Latest: a mobile touch adaptation pass — styles.css section 7 scoped to Obsidian's `body.is-mobile`: 44px tap floors for file rows/nav pills/control pills (40px for heading rows), font ramps 14.5→15.5 / 13→14 / 12.5→13.5 / meta 10→11.5px, and every variant mirrored (typographic dark+light twins, book-plates decorated, departure-board, re-hud 32px diamonds with counter-rotated 44px invisible hit pads, scrub-reader wave pads capped at the 6px pitch ceiling, pos-btn 44px); the two skeleton hover-fill blocks are wrapped in `@media (hover: hover)` so taps leave no sticky fills, and `classic` gets the floors on touch only. Zero main.ts changes. Tests: 41/41 node --test with a new `mobileTouchScope.test.ts` guard (exactly 2 @media blocks, every section-7 selector `body.is-mobile`-prefixed); tsc and esbuild clean; styles.css deployed to the Novel-Writing vault (data.json untouched). styles.css remains a documented exception to the 500-line rule. Open v3 follow-ups named in DESIGN.md: word-bars/leader-dots typographic convergence and live visual QA of re-hud/board alignment on real novel content.

## Log

### 2026-12-09 — Scroll-first current-heading tracking

The outline's current-heading marker was cursor-based only, so it went stale on mobile after swiping/scrolling the editor and didn't refresh on reveal. In 5dce715 it now follows the viewport instead, mirroring the peer plugin obsidian-sticky-headings-no-flicker: pure helpers `findCurrentHeadingIndexByScroll` + `createScrollThrottle` in `currentHeading.ts`, a 50 ms leading-coalesced capture-phase scroll listener on the active MarkdownView's contentEl (re-resolved on active-leaf-change/layout-change, with a markdown leaf-scan fallback so it still works when the outline drawer holds focus on mobile), and per-mode pixel offsets — edit via `cm.lineBlockAt` + `.cm-contentContainer` offsetTop vs scrollDOM.scrollTop, preview via rendered heading rects; the cursor stays as fallback, also on preview count mismatches. The listener detaches on onunload. Tests grew 41→53 (12 new, all green); main.js/manifest.json/styles.css deployed to the Novel-Writing vault (backup existed; data.json untouched); pushed to origin.

Next: fix the stale "cursor is under" settings label, then a manual mobile smoke test.

https://discord.com/channels/1486966847810043924/1580214085730050048

### 2026-12-08 — Mobile touch floors across the theme system

New styles.css section 7, scoped to Obsidian's `body.is-mobile`, gives touch devices 44px tap floors for file rows, nav pills and control pills (40px for heading rows) and bigger fonts (body 14.5→15.5px), with every variant mirrored — book-plates, departure-board, re-hud 32px diamonds with counter-rotated 44px invisible hit pads, scrub-reader wave pads at the 6px pitch ceiling, pos-btn 44px — and the two skeleton hover-fill blocks wrapped in `@media (hover: hover)` so taps leave no sticky fills. `classic` takes the floors on touch only (DESIGN.md §7 mobile ruling, desktop replica guarantee unchanged), and DESIGN.md gained §4's touch-floor ownership for the skeleton plus a sixth Touch gate in the §9 checklist. A review pass fixed its findings in 382d1dc (nav-direction rule scoped, classic compact headings 40px/14px, tightened `mobileTouchScope` guard test); tests grew 40→41, all green, build clean, and styles.css deployed to the Novel-Writing vault (data.json untouched). Zero main.ts changes.

Next: live visual QA of the mobile floors in Obsidian, then the v3 follow-ups (typographic convergence, re-hud/board alignment).

https://discord.com/channels/1486966847810043924/1579399921264500881

### 2026-12-08 — Read/due dots return as a declared positional inference

DESIGN.md now declares a positional-inference state model (§3 status card, §5 law 3 amended to allow declared inferences): chapters are read in order, so position implies read state, and the read-tracking feature was declined. On that declared basis the ✓/○ read/due glyphs are back on the re-hud (rows and outline headings) and the departure board's READ/DUE/● HERE status column returned — word counts left the board again and WORD_COUNT_VARIANTS is back to 5 members — all computed in one pure helper, `readingState(index, currentIndex)` in themeVariants.ts. Tests grew 36→40, all green; deployed to the Novel-Writing vault (data.json untouched).

Next: v3 follow-ups — word-bars/leader-dots typographic convergence and visual QA of re-hud/board alignment in Obsidian.

https://discord.com/channels/1486966847810043924/1579399183905849467

### 2026-12-08 — DESIGN.md constitution; roster consolidated, dishonest indicators fixed

Drafted `DESIGN.md` v1 — the theme constitution: hybrid shape (utility shelf + mood shelf), the 6-theme roster, 5 budgets (palette, device registry, honesty, one current treatment, restraint test), the skeleton contract, a movement lineage table, and a review checklist. Consolidated the roster around it: the book-plates × flat-deck cross merged into one numeral variant, the re-hud's fake XP bar replaced with honest indicators and real "CHAPTER n OF m" progress, the departure board's READ/DUE swapped for real word counts, unnumbered files given a real ◆, and reading-player, edge-tabs, swiss-index and flat-deck archived (−679 lines; dead CSS/TS purged, --cfn-mono defined once, settings copy derived from WORD_COUNT_VARIANTS). An addendum pass fixed date-safe chapter numbers and TRACK/PART label agreement. Classic's pixel regression was caught and repaired first, verified with a computed-style harness. Tests grew 33→36, all green; build clean; deployed to the Novel-Writing vault (data.json untouched).

Next: v3 follow-ups — a real read-tracking feature behind the indicators, typographic-variant convergence, live visual QA in Obsidian.

https://discord.com/channels/1486966847810043924/1579399183905849467

### 2026-12-06 — Grouped theme system: 6 groups, 12 variants

Rebuilt the panel's look as a grouped theme system picked from a footer "Theme:" button and cycled with "⟳ Style n/m": classic (pre-feature look restored verbatim), typographic (auto dark word-bars / light leader-dots), numeral hero (book plates / flat deck), status (departure board / reading-log HUD), position first (reading-player scrubber / scrub reader with waveform), identity (tracklist / ink-vermilion / edge-tabs in dark vaults, swiss-index in light). New settings `themeGroup`, `themeVariantIndex`, `headingMarker` (underline/scribble), `showWordCounts`; word counts via the read queue + LRU cache; chapter numbers split into file-number/file-title spans with number-stripped titles; position indicators decoupled from `highlightCurrentHeading`. Every color is an Obsidian vault variable (zero hardcoded palette hexes, one rgba black shadow); styles.css exceeds the 500-line rule by documented exception — Obsidian requires a single styles.css. Review fixes: scrubber tick positions, theme-flip re-render, duplicate chapter numbers, indicator decoupling; then a live-usage feedback round (vault-var blend, interactability pass, footer control bar, classic group restored). 30/30 node --test tests in tests/themeVariants.test.ts plus the existing suite; tsc/esbuild clean. Deployed the trio to the Novel-Writing vault with checksum parity; main.js.bak-pre-feature backup exists; data.json untouched. Design source: 10 mockup rounds locked at index10.html + MOCKUPS.md in a tmp design dir (may vanish on reboot).

Next: Live visual verification of all 12 variants in Obsidian, then merge feat/peer-shared-heading-core.

https://discord.com/channels/1486966847810043924/1578663410135081074

### 2026-12-05 — Highlight the current heading in the outline

The CURRENT NOTE OUTLINE pane now marks the heading the editor cursor is under (accent arrow ▸ + tint via `.cf-current`), driven by a CM6 `EditorView.updateListener` registered via `registerEditorExtension`; the resolver `currentHeading.ts` is pure and covered by its own node:test suite, and a `highlightCurrentHeading` setting (Display section, default on) turns it off. Two reviewer-found regressions were fixed before push: the outline file path resetting in empty/backlink states, and the marker surviving outline rebuilds. Deployed main.js/manifest.json/styles.css to the Novel-Writing vault; not yet smoke-tested at runtime in Obsidian.

Next: Smoke-test the highlight in Obsidian (including neobrutalist style mode), then merge feat/peer-shared-heading-core.

https://discord.com/channels/1486966847810043924/1578666857815351297
