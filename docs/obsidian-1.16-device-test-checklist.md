# Obsidian 1.16 device-test checklist — Current Folder Notes

Static compat pass (2026-12-24) pinned `obsidian` types to 1.16.0 and verified against the 1.16 d.ts:
no removed-API usage (`.contains` beyond legit `classList.contains`, `activeWindow`, `Node#instanceOf`,
`CloseableComponent`, `showTooltip`, `setWarning`, `setTooltip` — all unused), the settings tab builds UI
only via `containerEl`/`Setting` (renders fine in 1.16's separate settings document), `themeObserver` +
`visibilitychange` already use `activeDocument`, no `Menu` usage, no DOM injected into notices,
and `styles.css` has zero native-UI selectors (`.mobile-navbar`, `.menu`, `.notice`,
`.modal.mod-community-modal`, `--hidden-nav-navbar-transform` all absent). The plugin renders only
inside its own `ItemView` (`data-cfn-group` is stamped on its own `contentEl`), so 1.16's move of
Files/Search/Tags lists into `ItemView` `.view-content` should not collide with these selectors.

None of the following can be verified statically — test on a real phone (Obsidian ≥ 1.16) with
**native interface ON** first, then **OFF**.

## Native interface ON (mobile 1.16)
1. Settings → Current Folder Notes: tab opens in the separate 1.16 settings document; both sliders
   ("Auto-refresh interval", "Maximum files to display") render with their value inline (`setDynamicTooltip`
   is deprecated but retained — value now shows inline next to the slider); toggle/dropdown changes save
   and survive an app restart.
2. Plugin panel opens (ribbon icon or "Open Pane" command); file list renders and scrolls; header and the
   footer theme-cycle bar ("Theme: …", "⟳ Style n/m") are visible above the new mobile chrome.
3. Panel rows / nav links / outline headings: tap targets work; the cursor-under-heading highlight tracks
   scroll while a note is open.
4. "Refresh Now" in settings shows a native-Notice; nothing missing/no stray DOM from the plugin.
5. Keyboard safe-areas: panel bottom content is not overlapped when the keyboard opens/closes.

## Native interface OFF (mobile 1.16)
Repeat items 1–5 — CSS was untouched this pass, so this primarily proves no visual regression versus
1.15-era styling.

## Desktop sanity
- Desktop 1.16: toggle theme dark↔light and confirm the panel variant recomputes (theme observers watch
  `activeDocument.body`, synced to every window incl. popouts).
- Desktop 1.13–1.15: plugin loads with `minAppVersion` still 1.7.7 (no 1.16-only JS APIs are used, so no
  `requireApiVersion` guards were added; `manifest.json`/`versions.json` unchanged).

## Pairing note
`headingCore.ts` and the `HEADING_CORE_UPDATED` listener in `main.ts` are intentionally untouched — they
pair with her sticky-headings fork; after installing this build, scroll a note and confirm the shared
heading tracking still syncs with the panel outline.
