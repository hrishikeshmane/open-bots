# Fable design review: F3, round 2 (2026-10-14)

**Verdict: FIX** — one must-fix left; everything else from round 1 is done and verified in code and shots.

**Must-fix**

1. Notifications "blocked" row still reads as a contradiction at the default details width. `RowBody` truncates the subtitle (`ui.tsx:37` `block truncate`), so in `r1-notifications-blocked-desktop-light.png` the user sees a checked switch plus "On here · off for all Bots — t…" — the "turn on in Settings" link (`OverviewSection.tsx:168-171`) is clipped and the 64% disabled opacity (`switch.tsx:23 data-disabled:opacity-64`) does not read as off. The link is the whole fix, so it has to be visible. Either let this row's subtitle wrap when `blocked` (pass a `whitespace-normal`/no-truncate variant from `RowStatic`), or shorten to "Off for all Bots · **Settings**" with the link on "Settings". Check the phone shot too (same component).

**Verified OK**

- Computer: `controlChip` returns "Watch only" on refusal (`ComputerPage.tsx:86`), "Pair again" → `/connect` (`:273-277`, route exists at `connection/register.ts:11`), "No steps yet" (`:254`); shot matches.
- Clock copy: tests pin "Times are UTC, the same clock…" and the assumed sentence (`routines.test.ts:119-122`); dialog shows "PDT (assumed)" and the live sentence (`RoutineDialog.tsx:329, 370`); heading shows a zone only once known (phone shot: UTC after save; desktop pre-save: none).
- Shift: `clockMismatch` only when basis ≠ server (`:161`), re-upserts the same draft so `enabled` survives (`drafts.ts:126`); `r1-shifted` shows "New", 4:00 PM UTC = 9:00 AM PDT, correct, with the DST caveat.
- "Active from the start / Off creates it paused" (`:413-414`).
- Merge: `merged` → `merge-loaded` keeps `premerge` and re-offers on Undo (`MemoryPage.tsx:147, 338-369`); `addedLines` tested (`memory.test.ts:232`); Save uses `loaded = theirs` so If-Match is right.
- Interval floor enforced in `checkDraft` (`drafts.ts:94`), not just the input `min`.
- Imports: verdicts tested (`memory.test.ts:176-211`); unsafe sites escaped on every write (`memorySave.ts:88`).

**Also noted**

- `escape.ts:96`: a newly typed `@knowledge/faq.md` is escaped on save although the panel lists it as safe ("a file in the Bot folder", muted). Either show it as "escaped on save" or don't escape in-folder adds — pick one message.
- `RoutineDialog.tsx:161` uses `Date.now()` where `props.nowMs` is available; harmless in bot-web, inconsistent.
- `r1-memory-merge-loaded`: the textarea opens scrolled one line (the "# Memory" heading is cut); cosmetic.
