# Fable design review: F2 Bot lifecycle & sharing (round 1, 2026-10-14)

Screenshots: `~/opne-bots-dev/qa/f2-bots/`. Worktree: `agent-ac826094f0c4bf05c`.

**Verdict: FIX** (5 items; none structural — the approach is right, and the e2e report backs the behavioural claims, including "delete stays disabled until the slug is typed").

**Must-fix, by impact**

1. **Export page overflows horizontally on phone** (`export-phone-390x844-light.png`: description clipped without ellipsis, "Never included" card past the viewport, Download/Copy cut off). The `grid gap-6` root at `ExportPage.tsx:88` is max-content sized through the shell; the one-line sha256 `<code>` (`:181`) is the widest item despite `break-all`. Add `min-w-0 overflow-x-hidden` to that root (and `min-w-0` to the FormSection children) and re-shoot phone.

2. **Import: the primary button goes dead with no reason next to it.** `ImportPage.tsx:363` disables Install Bot when `summary.danger>0 && !acknowledged`, but the checkbox lives in the Review card, off-screen on phone/tablet (`import-preview-phone…png`). Pass `start={…}` to `ActionBar` (`:455`): "Tick 'I've read these' in Review to install" in `text-warning-foreground` while blocked. Also render dangers first: `[...parsed.lint].sort(danger→warning)` at `:321` — right now 3 dangers are interleaved with 5 warnings, so "3 dangerous" is not scannable.

3. **The evidence is the least legible text on the security page.** Finding excerpts (`ImportPage.tsx:259`) are 11.5px mono `text-faint` and `truncate`: #555 on #0a0a0a is 2.7:1 dark, #a1a1aa on white 2.6:1 light. Use `text-muted-foreground` and `line-clamp-2` (no truncate) for `severity="danger"`. Same token problem for `"unpinned (no digest)"` (`:303`), a trust signal — `text-muted-foreground`.

4. **Delete dialog: `placeholder={record.slug}` (`EditBotPage.tsx:365`) pre-renders the exact string to type.** At a glance the field looks filled (I misread the desktop screenshot that way). Remove the placeholder; the label already names it. Drop the "• No routines" bullet when `routineCount===0` (`:343`) — a "will be deleted" list should not contain a non-item.

5. **Copy mismatch on hidden characters.** The lint message promises "shows them as ⟦U+…⟧" (`lint.ts:200`), but `Revealed` chips read `U+200B` with no brackets (`ImportPage.tsx:241`). Pick one: render `⟦{name}⟧` in the chip, or change the message to "highlighted in the persona below".

**Should-fix**

- Gallery (`NewBotPage.tsx:126-150`): correct and dense, but it reads as a settings list rather than a hire moment. Give the 44px avatar a `bg-bot-tint` tile (`--color-bot-tint` exists, `theme.css:198`), bump it to 52, and move the "3 routines · Gmail, Google Calendar, Slack" line from `text-faint` to `text-muted-foreground` — that line is the pitch.
- `ActionBar` (`parts.tsx:134`) is `-mx-4 sm:-mx-6` inside `max-w-3xl`, so its top border stops ~65px short of the column edges on desktop (`create-form-desktop…png` y≈845). Either span the main column or drop the border and keep the blur.
- Create form hierarchy, avatar picker (roving radios, 44px on phone), and the locked Supervised row (`BotForm.tsx:201-210`, fact not control) are good; no change.

**Also noted**
- Import shows the file's `spec.label` chip ("Mail", `ImportPage.tsx:287`) but `planImport` installs `label: ""` — either install it or don't show it.
- `--faint` fails contrast everywhere; a theme-level fix belongs to bot-ui, not F2.
