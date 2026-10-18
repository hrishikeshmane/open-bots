# Fable design review: F1, round 2 (2026-10-14)

**Verdict: SHIP.**

Both round-1 must-fixes are fixed in code and visible in the shots:

1. **Row collapse.** `min-h-[1.5em]` is on both status spans (`apps/bot-web/src/features/roster/RosterSection.tsx:139`, phone `:270`). `settings-shortcuts-desktop-light.png` now has six rows with empty lines at a steady 54px pitch. The preview store is module-level and keeps the last value across remounts (`previews.ts:60-66`, `cachedPreview` at `:77`); only queued, not cached, work is dropped when the last list unmounts (`:96-105`).

2. **Empty palette.** `emptyLimit: 5` + `group: "Jump to"` + `placement: "top"` (`commands.tsx:163`), applied only while the query is empty (`app/shell/CommandPalette.tsx:38`); popup raised to `max-h-[min(34rem,85vh)]` via our wrapper, not the T3 copy (`CommandPalette.tsx:75`). `palette-desktop-light.png`: Jump to (5, needs-you first) → Actions → Bots incl. New Bot…, all above the fold. Tests: group order in `app/shell/shell.test.ts:212`; cap, order and above-fold visibility of Stop all / New Bot in `scripts/qa/roster-e2e.mjs:107`.

Should-fixes verified: detail word only for non-unread/non-idle (`commands.tsx:107-116`; shot shows dot-only on four rows); Tag… in menu (`RowMenu.tsx:71-74`), palette (`commands.tsx:155`) and sheet (`row-sheet-phone-dark.png`, "Tag › Kyoto, Nov"); phone chip `max-w-[55%] shrink-0` with the name `truncate` first (`RosterSection.tsx:264-266`; "Kyoto, Nov" and "SF infra role" render whole). The grey block in the shortcut sheet lines up with the chat's dark "Allow once" button under the translucent dialog, so the explanation holds.

Not verifiable from what was handed over: no `roster-e2e` output is in `~/opne-bots-dev/qa/f1-afd9/` (only `shots/report.json`, which is the screenshot run). I'm treating the e2e assertion at `roster-e2e.mjs:107` as written, not as proven green; a pasted pass line would close that.

**Also noted**
- `settings-shortcuts-desktop-light.png` shows empty status lines because `roster-screens.mjs:91` does a full-page `goto` (resets the in-memory cache) with no `sleep` before the shot (`:95`), unlike the layout shots (`:57`). Add the same 1500 ms so the shot stops looking like the round-1 bug.
- The shot's palette rows are ~32px, denser than the roster; fine for a palette, just a deliberate difference from the mockup's row rhythm.
