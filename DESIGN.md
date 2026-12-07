# DESIGN.md — theme constitution for Current Folder Notes

*Status: v1 draft, from the Dec 2026 design-direction discussion. Items marked (P) are provisional pending confirmation.*

## 1. What this panel is

A side panel for navigating a novel-in-progress: the current folder's chapters, their heading outlines, and where you are right now. It is opened constantly and *glanced at more than read*. A theme succeeds when it makes that glance cheaper, or the panel more pleasant to keep open — nothing else.

## 2. Shape: hybrid

Two shelves. Both share the interaction skeleton (§4) and the budgets (§5).

- **Utility** — themes that do a job. Their one-sentence constraint comes from the job.
- **Mood** — themes kept for character. Their constraint comes from a design movement.

Global ethos (calm software, per Notion): the panel stays low-arousal; surfaces read as clearly defined blocks with explicit boundaries (border or tint — never ambiguous); tools appear at point of use (the footer control bar); hierarchy must create reading flow, not just decorate.

## 3. Roster (v1)

### Utility shelf

**1. Typographic** — *"Typography is the only chrome: if it isn't type or a hairline, it doesn't exist."*
Job: **Read**. The all-day default that blends with the vault.
Variants: `word-bars` (dark) / `leader-dots` (light) — same idea, type carries structure; both stay.
Device: the figure column / dotted leader. No boxes, no fills, no icons, no animation.

**2. Numeral Hero** — *"The chapter number is the hero: enumerate, don't decorate."*
Job: **Scan**. One theme built from the book-plates × flat-deck cross (P: exact mix — deck's tint + edge treatment, plates' structure; the full-card accent inversion is banned as the glare source; inversion may apply to the numeral only).
Variants: the single cross theme.
Device: the plate card. No icons, no bars, no animation.

**3. Status** — *"Only real gauges, honest indicators."*
Job: **Monitor**. Lineage: Teenage Engineering + diegetic UI — the panel pretends to be an instrument, and instruments must be truthful.
Variants: `departure-board` + `re-hud` (both stay).
Fixes owed: board outline headings less greyed; re-hud indicators and chapter numbers get separate columns (indicators stay — they are loved); READ/DUE/XP become real read-tracking data or are cut.
Device: board furniture / HUD indicator set, respectively.

**4. Position** — *"A map, not a list: every element encodes where you are."*
Job: **Navigate**. Lineage: diegetic map.
Variants: `scrub-reader` only (`reading-player` archived).
Device: the wave strip + needle.

### Mood shelf

**5. Tracklist** — editorial rhythm in an album-sleeve mood: reading flow carried by type and whitespace. Keeps the equalizer as its single flourish.
Device: EQ.

**6. Ink-vermilion** (P) — literati storybook (章回体): decorative serif with character, ceremony over density.
Device: seal stamp + colophon.

Archived in v1: `reading-player`, `book-plates` (merged into Numeral cross), `edge-tabs`, `swiss-index`.

**Mode rule:** mood themes are mode-independent by definition — same design in both vault modes, palette adapted, never a different concept per mode. Utility themes must also present one idea per mode; over time word-bars and leader-dots converge on one typographic language (figures and leaders are both type devices, not two concepts).

## 4. Skeleton contract

The skeleton (styles.css section 2) owns, and no theme may fight it: role-named tokens (`--cfn-border/-text/-muted/-faint/-accent/-accent-text` — roles, never hues), tap floors, hover affordance, panel padding, control bar, nav-pill base, fallback states.

A theme may redefine exactly these slots: row layout · heading treatment · number treatment · current-state treatment · section-header treatment · **one** decorative device. Anything outside these slots is skeleton territory.

## 5. Budgets (the laws)

1. **Palette**: per theme, max 1 accent role + 3 grays, all derived from vault variables. No hardcoded hexes; no new rgba literals (flat-deck's shadow is grandfathered until the cross rebuild).
2. **Device**: one decorative device per theme, single owner (registry in §3). A device wanted by two themes must be promoted into the skeleton or cut.
3. **Honesty**: every number and status shown is real data the panel knows. Unnumbered files ("About — X") get a symbol (`·` or `◆`), never a padded fake position number.
4. **One current treatment** per theme. The headingMarker setting renders everywhere except where the theme's own current treatment already covers that exact spot.
5. **Restraint test**: you can draw the theme from memory. If everything is highlighted, nothing is.

## 6. Movement cards (mood lineage)

| Mood | Movement | Espouses | Sacrifices |
|---|---|---|---|
| Tracklist | Editorial rhythm (album sleeve) | reading flow, hierarchy by type alone | novelty per page |
| Ink-vermilion | Literati storybook (章回体) | decorative character, ceremony | density |
| departure-board / re-hud | Teenage Engineering + diegetic UI | honest instruments, defined blocks | softness |
| scrub-reader | Diegetic map | spatial truth | prose |

Utility themes may borrow movement *discipline* (neubrutalism's "borders are structural, not decorative" governs every card surface, including the Numeral cross) but their sentence stays the job.

## 7. Classic

`classic` is a frozen compatibility snapshot of the pre-feature panel, exempt from budgets. **Known regression (fix owed):** the scoped replica drifted — heading spacing cramped, file font size too small vs the true pre-feature look (source of truth: git `1091293` base styles). Restore faithful metrics, then re-freeze.

## 8. Fix queue (v1 → v2)

1. **Classic regression** — restore pre-feature spacing + font sizes from `1091293`, then freeze. *(in progress)*
2. **Numeral cross** — merge plates + deck; ban full-card accent inversion.
3. **re-hud** — indicator column vs number column resolved; indicators stay.
4. **departure-board** — outline headings less greyed.
5. **Unnumbered files** — real symbol, never fake padded numbers.
6. **Status honesty** — real read-tracking, or cut READ/DUE/XP.
7. **Consolidation** — archive `reading-player`, `edge-tabs`, `swiss-index`; land the Numeral cross; enforce mood mode-independence; purge dead CSS (`--cfn-mono`, `.notes-sections`, `.expanded-mode`, `.cfn-control-group`, `.section-separator` DOM); fix settings copy (says 5 themes, 7 exist).
8. **(P) Ink-vermilion** — keep (leaning) or cut.

## 9. Review checklist

A change ships only if it passes all five:

1. Which theme-sentence does this rule serve?
2. Is every displayed number/status real?
3. Does the device belong to this theme alone?
4. Does it survive both vault modes as the same idea?
5. Can you draw it from memory?
