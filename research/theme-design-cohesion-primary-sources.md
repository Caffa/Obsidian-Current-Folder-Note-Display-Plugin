# Cohesive design direction in editor/writing themes — primary sources

Researched 2026-12-07 for the 12-variant CFN panel theming work. Goal: extract *enforceable* rules, not vibe words.
Method: primary docs/specs/READMEs fetched directly; quotes below are verbatim from those pages.

---

## 1. iA Writer — "distraction-free" = typography as the only interface

**(a) Concept, in their words**
- "We compete on focus and seamlessness. iA Writer is full of original features, but we don't try to have the most. We make sure they work together and don't slow you down." — https://ia.net/writer
- The launch spec was a subtraction: "When it launched, iA Writer had no settings, no font choice, no title bar. Instead, it introduced *Reading Time*, *Keyboard Extension*, *Focus Mode*, *Auto Markdown*, and a colored caret." — https://ia.net/topics/ia-winterfest-2025
- The underlying doctrine: "Web design is not about picking great typefaces, it is how we use them." and "treats text as a user interface" — https://ia.net/topics/the-web-is-all-about-typography-period (the 2006 "Web Design is 95% Typography" essay).

**(b) Rules that follow**
- **One type family, three widths.** Mono → Duo → Quattro were "unified … under a common look"; Duo "keeps the discipline of mono, but corrects its most obvious flaw" (1.5-unit wide W/M). — https://ia.net/topics/a-typographic-christmas , https://ia.net/topics/ia-winterfest-2025
- **No chrome, no choices.** If a control does not serve reading, it is removed; settings are the exception, not the design.
- **Structure comes from type, not boxes**: measure (character-count line width), leading, and grays do the work that borders/tints would do elsewhere.
- **Focus is a mode, not a theme**: dimming is a state change, not a second palette.

**(c) Vocabulary**: focus, seamlessness, "the text is the interface", Duo/Quattro "space", reading time.

---

## 2. Dracula — "one palette, many editors", enforced by spec

**(a) Concept**: "a comprehensive dark/light color scheme … across multiple platforms. The project delivers a unified visual experience that minimizes context switching and enhances productivity." — https://draculatheme.com/spec

**(b) Rules (the most explicit of any project here)**
- Fixed token set: Background/Current Line/Selection/Foreground/Comment + 8 accents (red, orange, yellow, green, cyan, purple, pink) + ANSI 16. Light counterpart (Alucard) is a **separate, hand-picked palette**, not an inversion.
- **Semantic Consistency: "Same meaning = same color across languages."** Fallback: unrecognized token → foreground.
- Style budget: italic *only* for comments, type parameters, docs, instance words (`this/self/super`); bold "use sparingly"; underline for links/misspellings.
- Contrast floor: **4.5:1 (WCAG 2.1 AA)**; never color-only signalling; test CVD.
- **Closed palette**: UI colors are declared "Do not use in editor or terminal applications"; line-highlight fallbacks "do not add new syntax tokens to the official palette."
- Ports: fork template → use exact hexes → "Maintain consistency with other official implementations."

**(c) Vocabulary**: token, fallback, "implementation", "classic", "reference implementation".

---

## 3. Nord — "arctic, north-bluish", flat and uncluttered

**(a) Concept**: "A total of sixteen, carefully selected, dimmed pastel colors for a eye-comfortable, but yet colorful ambiance. Created for **clear, uncluttered and elegant designs** following a **minimal and flat** style pattern … **undisturbed focus on important parts of the code**, a **good readability** and a **quick visual distinction** between the different syntax elements." — https://github.com/nordtheme/nord

**(b) Rules**
- 16 slots in 4 named families: Polar Night (nord0–3, dark bases), Snow Storm (nord4–6, light bases), Frost (nord7–10, the accent), Aurora (nord11–15, status hues).
- **Every slot has an assigned job per mode** — e.g. nord0 is background in dark but plain text in light; "it's not used for syntax highlighting at all because otherwise it would collide with the same background color" (https://www.nordtheme.com/docs/colors-and-palettes).
- **Flat**: elevation is a one-step shade change, not shadow/gradient; shadows "harmonize with background".
- Contrast is qualitative ("dimmed", "eye-comfortable"), no numeric floor — the deliberate contrast *ceiling* is the identity.
- Naming `nord0…nord15` preserves terminal compatibility; ports share one index.

**(c) Vocabulary**: Polar Night / Snow Storm / Frost / Aurora, "ambiance" (dark/bright), "flat", "nordify".

---

## 4. Gruvbox — "retro groove", one palette × three intensities

**(a) Concept**: "Designed as a bright theme with pastel 'retro groove' colors and light/dark mode switching in the way of solarized. The main focus when developing gruvbox is to keep colors easily distinguishable, contrast enough and still pleasant for the eyes." — https://github.com/morhetz/gruvbox

**(b) Rules**
- **Two dials, nothing else.** Background: `dark0_hard / dark0 / dark0_soft` (and `light0_hard / light0 / light0_soft`). Accents: 7 hues × 3 intensities `bright_ / neutral_ / faded_`. (source: `colors/gruvbox.vim`)
- Same 7 hue names in both modes — light mode is a re-mapping of roles, not a new palette.
- Warm-neutral ramp (`#282828 → #7c6f64`) never competes with accents; hue count is capped at 7 + 1 gray.
- Emphasis (bold/italic/underline) is user-togglable — style is not baked into identity.

**(c) Vocabulary**: retro groove, hard/medium/soft contrast, bright/neutral/faded, "color inversion".

---

## 5. Solarized — the reference design rationale

**(a) Concept**: "Precision colors for machines and people." "I designed this colorscheme with both precise CIELAB lightness relationships and a refined set of hues based on fixed color wheel relationships." — https://ethanschoonover.com/solarized/

**(b) Rules — the extractable core**
- **Selective contrast**: "Solarized reduces *brightness contrast* but, unlike many low contrast colorschemes, retains *contrasting hues* … for syntax highlighting readability." (The book-in-shade metaphor: black-on-white is "reading a book in direct sunlight".)
- **16 = 8 monotones + 8 accents.** Monotones sit on 5-point L\* steps in symmetric pairs: 15/20, 45/50, 60/65, 92/97. Accents pinned to L\* 50, 55 or 60 so no hue shouts.
- **Roles, not favorites**: dark mode body text is `base0` on `base03`, explicitly "**not** base00" — you may not use your highest-contrast pair for body text.
- **Identical perceived contrast in both modes**: "The L\*a\*b lightness difference between `base03:base0` and `base02:base1` is identical by design" → inversion is trivial (they ship an SCSS mixin to prove it).
- **Scales down**: the same system works as 16 colors or as 4 monotones + 1 accent.

**(c) Vocabulary**: selective contrast, mono tones, accents, "ambiance", L\*a\*b, inversion.

---

## 6. Rosé Pine — "passionately subtle"

**(a) Concept**: "All natural pine, faux fur and a bit of soho vibes for the classy minimalist." … "our curated colours are built to inspire, not to overwhelm." — https://rosepinetheme.com/

**(b) Rules**
- Hard budget: **3 variants × 15 colors** (main / moon / dawn) — https://rosepinetheme.com/palette
- **Role names, never hue names**: Base, Surface, Overlay, Muted, Subtle, Text, Love, Gold, Rose, Pine, Foam, Iris, Highlight Low/Med/High. Swapping variant changes values only; the vocabulary is invariant.
- Three "highlight" tints exist as a dedicated, named layer instead of ad-hoc opacity.
- Positioning is explicitly anti-maximalist: subtlety is the product, so saturation and count are both capped.

**(c) Vocabulary**: main/moon/dawn, "subtle", "highlight low/med/high", role-first naming.

---

## 7. Catppuccin — "soothing pastel", consistency by tooling

**(a) Concept**: "a community-driven pastel theme that aims to be the middle ground between low and high-contrast themes … 4 soothing warm flavors with 26 eye-candy colors each." Philosophy: (1) *Colorful is better than colorless* — color aids structure; (2) *There should be balance* — "not too dull, not too bright … suitability under various light conditions"; (3) *Harmony is superior to dissonance*. — https://github.com/catppuccin/catppuccin

**(b) Rules**
- **Two sub-palettes per flavor**: a monochromatic purple-gray ramp (base/mantle/crust/surface/overlay/text) for UI, and an analogous rainbow set for syntax — https://github.com/catppuccin/catppuccin/blob/main/docs/specs.md
- **Fixed role → color table** applied identically in all 4 flavors (Body copy = Text, links = Blue, success = Green, selection = Overlay2 at 20–30% opacity, cursor = Rosewater …) — docs/style-guide.md
- **Enforced by infrastructure, not taste**: shared template repo, `catwalk` preview generator, required naming/README/badge conventions, "maintain consistent quality … across all ports" — docs/port-creation.md
- Latte (light) is a designed flavor, not an inversion.

**(c) Vocabulary**: flavor, whiskers/catwalk, port, "soothing pastel".

---

## 8. Obsidian's own guidance + Minimal (kepano)

**Official (docs.obsidian.md/Themes/App+themes/Theme+guidelines)** — four rules, all about *survivability*:
1. **Use CSS variables**, not selectors: override general vars under `body`, colors under `.theme-light` / `.theme-dark`. "Using CSS variables also ensures your theme works with the mobile Native interface."
2. **Low-specificity selectors** — brittle class-name selectors are "the most common issues when maintaining a theme".
3. **Assets local** — no remote fonts/images (privacy + offline).
4. **No `!important`** — it blocks user snippets.
Plus, from *Build a theme*: light/dark parity is table stakes ("Themes can support both light and dark color schemes. Define your CSS variables under `.theme-dark` or `.theme-light`").
Color system (docs.obsidian.md/Reference/CSS+variables/Foundations/Colors): a 12-step `--color-base-00…100` neutral ramp; **accent is HSL triplets** `--accent-h/s/l` that "can be overridden by the user under Settings → Appearance" → derive `--color-accent`, `-1`, `-2` rather than hardcoding; `--color-red…pink` + `-rgb` twins for alpha; as of 1.13 mixing moved to OKLCH.

**Minimal (kepano)** — https://minimal.guide/ , https://github.com/kepano/obsidian-minimal
- Concept: "an open source **distraction-free** theme … Minimal makes it easy to customize the appearance of Obsidian, to create your ideal writing interface." Repo line: "A distraction-free and highly customizable theme."
- The rule that makes it a *system*: the skeleton is fixed (spacing, borders, focus mode, line width), while **palette is a swappable layer** — it ships Dracula, Nord, Gruvbox, Solarized, Catppuccin, Everforest, macOS, Things as schemes selectable *separately for light and dark*.
- **Contrast is a dial, not a variant**: low / high / true-black (OLED), same layout.
- Design principles live in a *companion plugin* (Minimal Theme Settings) so the CSS stays one skeleton.

**kepano's own palette, Flexoki** — https://stephango.com/flexoki — is the best small-project precedent:
- 8 base values only: **3 text** (normal/muted/faint), **3 UI** (normal/hover/active), **2 background**.
- 8 accents; **light themes use the 600 step, dark themes use 400** ("Light themes should use **600** for syntax highlighted text, dark themes should use **400**").
- Extra shades are *derived by opacity*, except accents ("opacity desaturates the pigment effect").
- Uses Oklab after learning from Solarized's CIELAB, and warns that "perfect perceptual consistency can be at odds with … distinctiveness … you can end up with a palette that looks washed out."

---

## 9. VS Code — semantic naming as the consistency mechanism

https://code.visualstudio.com/api/extension-guides/color-theme , https://code.visualstudio.com/api/language-extensions/semantic-highlight-guide , https://code.visualstudio.com/docs/editor/accessibility

- Two separate namespaces: **workbench colors are role IDs** (`editor.background`, `list.activeSelectionBackground`, `titleBar.activeBackground`) — you never name a hue; new needs are contributed as a *new semantic ID*, not a new color.
- Themes declare `"type": "dark" | "light" | "hc"`, and light/dark/high-contrast are separate artifacts shipped as a set.
- **Syntax is layered**: TextMate scopes are lexical guesses; semantic tokens exist because a grammar "work[s] on a single file" while a language server knows intent. Theme authors opt in and style *meaning* on top of *shape*.
- Accessibility is a first-class product surface: High Contrast theme, plus a user setting for a **minimum contrast ratio** (1–21); marketplace themes are cited for WCAG 2.1/2.2 contrast compliance.
- Takeaway: naming that encodes *role* is what lets dozens of independent authors converge without a style police.

---

## 10. Restraint as identity (the "one idea" essays)

**Nikita Prokopov (tonsky), "Syntax highlighting is a waste of an information channel"** — https://tonsky.me/blog/syntax-highlighting/
- "Most color themes have a unique bright color for literally everything … **If everything is highlighted, nothing is highlighted.**"
- "Highlighting everything is like assigning 'top priority' to every task in Linear. It only works if most of the tasks have lesser priorities."
- The test of a real system: "Close your eyes … try to remember what color your color theme uses for class names? … If the answer … is 'no', then your color theme is *not functional*."
- Rule: "**Limit the number of different colors to what you can remember.**" His Alabaster uses four (green strings, purple constants, yellow comments, blue top-level definitions).
- Rule: "**What should you highlight? Something there isn't a lot of.**" (Constants yes; variables/calls no — they're everywhere.)
This is the cleanest statement of "restraint is the identity": the constraint *is* the brand, and it is testable by recall.

**Solarized's own framing** does the same job for palettes: "In every case it retains a strong personality but doesn't overwhelm."

---

## Synthesis table

| Theme | Concept words | Consistency rules that define it |
|---|---|---|
| iA Writer | distraction-free, typography-as-UI | one family/three widths; no chrome, no settings; structure from measure & gray, not boxes |
| Dracula | unified across platforms, vivid | closed token set; same meaning = same color; 4.5:1 floor; italic/bold budget |
| Nord | arctic, flat, uncluttered | 16 slots, 4 families; every slot has a per-mode job; one-step elevation, no shadows |
| Gruvbox | retro groove, warm pastel | 7 hues + neutral ramp; 3 bg contrast levels × 3 accent intensities; identical hue names in both modes |
| Solarized | precision, selective contrast | 8 monotones on symmetric 5-pt L\* steps + 8 accents at L\* 50–60; body text never the max-contrast pair; identical contrast in both modes |
| Rosé Pine | passionately subtle | 15 role-named colors × 3 variants; role vocabulary invariant, values swap; dedicated highlight tints |
| Catppuccin | soothing pastel, balanced | mono ramp for UI + analogous ramp for syntax; one role→color table for all flavors; consistency via template/generator |
| Obsidian/Minimal | distraction-free, one skeleton | variables only, low specificity, no `!important`, local assets; palette as swappable layer; contrast as a dial; derive from `--accent-h/s/l` |
| VS Code | semantic, not decorative | role IDs not hues; `type` declared; semantic tokens over grammar scopes; contrast floor + HC theme |
| Tonsky/Alabaster | restraint as identity | ≤4 syntax colors; highlight what is rare; must pass the recall test |

---

## What this means for 12 plugin variants (extractable, concrete)

1. **Write the one sentence first, per variant.** Every theme above can state its idea in ≤12 words, and the idea is a *constraint* ("subtle", "flat", "dimmed", "distraction-free"), not an adjective pile. If a variant can't, it's a skin, not a variant.
2. **Separate the invariant from the variable.** Minimal/Flexoki: fixed skeleton + swappable palette. Here: one row grid, one type scale, one spacing scale + 12 "concept" layers. Variants should differ in *one* dimension each (numeral treatment, status color, position indicator, identity mark) — never in grid, spacing and type all at once.
3. **Fixed role vocabulary across all 12.** Name things `--cfn-*` by job (row, meta, active, accent), never by hue or by variant name. Rosé Pine/Dracula/VS Code all converge on this.
4. **Cap the count.** 7 hues max (Gruvbox), 4 syntax colors if you want recall testability (Tonsky), 8 base values (Flexoki). For a note-list panel: 1 accent + 3 grays is already a full system.
5. **Light/dark are two designed modes, not an inversion** — Solarized's symmetry means you tune the *same* L\* deltas in both; Dracula/Catppuccin hand-pick the light palette. Declare parity explicitly (`[data-mode="light"]`), the way Obsidian requires `.theme-light`/`.theme-dark`.
6. **Contrast is a dial inside a variant**, not a separate variant (Gruvbox hard/medium/soft, Minimal low/high/true-black). That stops 12 variants becoming 36.
7. **Ship the rules as a spec file** (`DESIGN.md`) with the token table, the contrast floor, and the "don't" list — Dracula and Catppuccin both enforce cohesion through a written spec + template, and Nord through per-slot job descriptions. That's the cheapest way to keep 12 variants from drifting.

---

## Sources (all fetched 2026-12-07)
- https://ia.net/writer · https://ia.net/topics/the-web-is-all-about-typography-period · https://ia.net/topics/a-typographic-christmas · https://ia.net/topics/ia-winterfest-2025 · https://ia.net/presenter/support/basics/settings
- https://draculatheme.com/spec
- https://github.com/nordtheme/nord · https://www.nordtheme.com/docs/colors-and-palettes
- https://github.com/morhetz/gruvbox · https://github.com/morhetz/gruvbox/blob/master/colors/gruvbox.vim
- https://ethanschoonover.com/solarized/
- https://rosepinetheme.com/ · https://rosepinetheme.com/palette
- https://github.com/catppuccin/catppuccin · .../docs/specs.md · .../docs/style-guide.md · .../docs/port-creation.md
- https://docs.obsidian.md/Themes/App+themes/Theme+guidelines · .../Build+a+theme · https://docs.obsidian.md/Reference/CSS+variables/Foundations/Colors
- https://minimal.guide/ · https://github.com/kepano/obsidian-minimal · https://stephango.com/flexoki
- https://code.visualstudio.com/api/extension-guides/color-theme · .../semantic-highlight-guide · https://code.visualstudio.com/docs/editor/accessibility
- https://tonsky.me/blog/syntax-highlighting/

### Confidence notes
- Solarized, Dracula, Catppuccin, Obsidian docs, Tonsky, Flexoki: quoted verbatim from primary pages — high confidence.
- Nord: README + docs quote is solid; the "no numeric contrast target" observation is my reading of the docs (they use qualitative language only) — medium-high.
- Rosé Pine: tagline and palette structure from the official site; I did not verify individual hexes (page renders swatches client-side) — role naming is what matters and is confirmed.
- Minimal: quotes from minimal.guide + repo README; kepano has no separate published "design principles" essay that I could find, so the principles here are inferred from the documented feature set (contrast dial, per-mode color schemes, focus mode) plus Flexoki's explicit palette rules — flag if you need a direct quote.
