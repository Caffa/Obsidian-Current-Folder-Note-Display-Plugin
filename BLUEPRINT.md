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
updated: 2026-12-05
discord_channel: https://discord.com/channels/1486966847810043924/1518184763599491112
---

## Where it stands

- Obsidian plugin ("Current Folder Notes Pane"): a sidebar pane listing the current folder's notes sorted by chapter number, with include/exclude filters, Title Case titles, subfolder support, backlinks fallback sections, and a note outline.
- New on branch feat/peer-shared-heading-core: the CURRENT NOTE OUTLINE marks the heading the editor cursor sits under (accent arrow ▸ + tint via `.cf-current`), toggleable with the `highlightCurrentHeading` setting (Display section, default on).
- The heading resolver is a pure module (`currentHeading.ts`) with its own node:test suite (`npm test`); outline heading lists are capped at MAX_HEADINGS=100.
- Deployed to the Novel-Writing vault (data.json untouched); runtime not yet smoke-tested in Obsidian. Known limits: cursor is tracked from the active leaf only (focus in the pane itself clears the marker), headings past 100 can't highlight, and the neobrutalist style mode loses its yellow/bold on the current heading in favor of the accent tint.

## Log

### 2026-12-05 — Highlight the current heading in the outline

The CURRENT NOTE OUTLINE pane now marks the heading the editor cursor is under (accent arrow ▸ + tint via `.cf-current`), driven by a CM6 `EditorView.updateListener` registered via `registerEditorExtension`; the resolver `currentHeading.ts` is pure and covered by its own node:test suite, and a `highlightCurrentHeading` setting (Display section, default on) turns it off. Two reviewer-found regressions were fixed before push: the outline file path resetting in empty/backlink states, and the marker surviving outline rebuilds. Deployed main.js/manifest.json/styles.css to the Novel-Writing vault; not yet smoke-tested at runtime in Obsidian.

Next: Smoke-test the highlight in Obsidian (including neobrutalist style mode), then merge feat/peer-shared-heading-core.

https://discord.com/channels/1486966847810043924/1578666857815351297
