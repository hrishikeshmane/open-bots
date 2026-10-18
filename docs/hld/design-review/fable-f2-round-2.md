# Fable design review: F2, round 2 (2026-10-14)

Screenshots: `~/opne-bots-dev/qa/f2-bots/round-2/`.

**Verdict: SHIP.**

All five round-1 must-fixes are real in the code and visible in the round-2 shots (taken 13:04:55, same second as HEAD 454a4eb; `e2e-report.txt` is 82 passed / 0 failed across 4 browser sessions, including rollback and by-id deletion checks):

1. Export phone: `ExportPage.tsx:91` root is `grid min-w-0 grid-cols-1 gap-6 overflow-x-hidden`, child `min-w-0` at `:94`; `export-phone-390x844-light.png` shows the sha256 wrapping inside the card, Never-included card in view, no horizontal cut.
2. Import blocked reason: `ImportPage.tsx:455-461` passes `start` to `ActionBar` with "Tick 'I've read these' in Review to install." in `text-warning-foreground` while `summary.danger>0 && !acknowledged`; shown at the foot of `import-preview-phone-390x844-dark.png`. Dangers first via `byRisk` (`lint.ts:326-328`, called at `ImportPage.tsx:338`): the shot shows three octagons then two triangles.
3. Evidence legibility: `ImportPage.tsx:233` excerpt is `text-muted-foreground`, `line-clamp-2 break-all` for danger, `truncate` for warning; "unpinned (no digest)" is `text-muted-foreground` at `:299`.
4. Delete dialog: `EditBotPage.tsx:409-415` has no `placeholder`; the "routines" bullet renders only when `routineCount > 0` (`:386`); nested checkouts gate `confirmed` (`:360`) and are listed in an Alert (`:393-399`).
5. Hidden chips: `hidden.ts:136-138` yields `⟦U+200B ×2⟧` / `⟦TAG ×N "…"⟧`, rendered as `<mark>` in `Revealed` (`ImportPage.tsx:214-216`); lint message at `lint.ts:246` matches ("shows them as ⟦U+…⟧").

Should-fixes also landed: gallery tiles are `size-13 rounded-2xl bg-bot-tint` with `--bot` set per template (`NewBotPage.tsx:124`) and the pitch line is `text-muted-foreground` (`:133`); `ActionBar` (`parts.tsx:134`) has no border, blur kept. The "Also noted" label mismatch is resolved: `installedSpec` spreads `...spec` (`bundle.ts:197`) so `spec.label` is installed as the Role, and the chip's title says so (`ImportPage.tsx:287`).

Nothing extra slipped in beyond the merges the briefing names; the `~/lib/bots` extraction (696507c) is a refactor the e2e covers (bbccc68 imports the lifecycle from it).

**Also noted**
- Warning excerpts still use single-line `truncate` (`ImportPage.tsx:233`); acceptable since dangers get the two-line treatment, but a long warning excerpt loses its tail.
- Import meta row (`spec.id@version`, author, createdWith) remains `text-faint` (`:291`); the theme-level `--faint` contrast fix I flagged is still bot-ui's, not F2's.
