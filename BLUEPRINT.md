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
updated: 2026-12-06
discord_channel: https://discord.com/channels/1486966847810043924/1518184763599491112
---

## Where it stands

- Obsidian plugin ("Current Folder Notes Pane"): a sidebar pane listing the current folder's notes sorted by chapter number, with include/exclude filters, Title Case titles, subfolder support, backlinks fallback sections, and a note outline.
- Grouped theme system: 6 groups chosen from a footer "Theme:" button and cycled with "⟳ Style n/m" — classic (pre-feature look restored verbatim), typographic (auto dark word-bars / light leader-dots, follows vault theme), numeral hero (book plates / flat deck), status (departure board / reading-log HUD), position first (reading-player scrubber / scrub reader with waveform), identity (tracklist / ink-vermilion / edge-tabs in dark vaults, swiss-index in light).
- Settings: `themeGroup`, `themeVariantIndex`, `headingMarker` (underline/scribble), `showWordCounts`. Word counts run through the read queue + LRU cache; chapter numbers split into file-number/file-title spans (number-stripped titles); position indicators are independent of `highlightCurrentHeading` (the outline cursor marker, with its resolver in the pure `currentHeading.ts` module, its own node:test suite, and MAX_HEADINGS=100).
- All colors are Obsidian vault variables — zero hardcoded palette hexes, one rgba black shadow. styles.css exceeds the 500-line rule by documented exception (Obsidian requires a single styles.css).
- Tests: 30/30 node --test in `tests/themeVariants.test.ts` plus the existing suite; tsc and esbuild clean. Deployed (main.js/manifest.json/styles.css trio, checksum parity verified) to the Novel-Writing vault; `main.js.bak-pre-feature` backup exists; `data.json` untouched. Known gaps: no live-Obsidian visual verification beyond the user's first feedback round; waveform heights approximate section lengths; departure-board/tracklist tags derive from list position.

## Log

### 2026-12-06 — Grouped theme system: 6 groups, 12 variants

Rebuilt the panel's look as a grouped theme system picked from a footer "Theme:" button and cycled with "⟳ Style n/m": classic (pre-feature look restored verbatim), typographic (auto dark word-bars / light leader-dots), numeral hero (book plates / flat deck), status (departure board / reading-log HUD), position first (reading-player scrubber / scrub reader with waveform), identity (tracklist / ink-vermilion / edge-tabs in dark vaults, swiss-index in light). New settings `themeGroup`, `themeVariantIndex`, `headingMarker` (underline/scribble), `showWordCounts`; word counts via the read queue + LRU cache; chapter numbers split into file-number/file-title spans with number-stripped titles; position indicators decoupled from `highlightCurrentHeading`. Every color is an Obsidian vault variable (zero hardcoded palette hexes, one rgba black shadow); styles.css exceeds the 500-line rule by documented exception — Obsidian requires a single styles.css. Review fixes: scrubber tick positions, theme-flip re-render, duplicate chapter numbers, indicator decoupling; then a live-usage feedback round (vault-var blend, interactability pass, footer control bar, classic group restored). 30/30 node --test tests in tests/themeVariants.test.ts plus the existing suite; tsc/esbuild clean. Deployed the trio to the Novel-Writing vault with checksum parity; main.js.bak-pre-feature backup exists; data.json untouched. Design source: 10 mockup rounds locked at index10.html + MOCKUPS.md in a tmp design dir (may vanish on reboot).

Next: Live visual verification of all 12 variants in Obsidian, then merge feat/peer-shared-heading-core.

https://discord.com/channels/1486966847810043924/1578663410135081074

### 2026-12-05 — Highlight the current heading in the outline

The CURRENT NOTE OUTLINE pane now marks the heading the editor cursor is under (accent arrow ▸ + tint via `.cf-current`), driven by a CM6 `EditorView.updateListener` registered via `registerEditorExtension`; the resolver `currentHeading.ts` is pure and covered by its own node:test suite, and a `highlightCurrentHeading` setting (Display section, default on) turns it off. Two reviewer-found regressions were fixed before push: the outline file path resetting in empty/backlink states, and the marker surviving outline rebuilds. Deployed main.js/manifest.json/styles.css to the Novel-Writing vault; not yet smoke-tested at runtime in Obsidian.

Next: Smoke-test the highlight in Obsidian (including neobrutalist style mode), then merge feat/peer-shared-heading-core.

https://discord.com/channels/1486966847810043924/1578666857815351297
