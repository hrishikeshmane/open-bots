# Fable design review: F1 roster & navigation, round 1 (2026-10-14)

Screenshots: `~/opne-bots-dev/qa/f1-afd9/shots/`.

**Verdict: FIX** (two items; the rest is close to the mockup and ships after them).

Fidelity is good: desktop/tablet row pitch (54px vs mockup 53px), 13.5/12.5 type, 26px avatars, `.section` 18px gaps, dot tones and the phone pin grid (`grid-cols-3`, 100px, 16px badge with canvas ring) all match `docs/hld/mockup.html:99-106, 289-294` and the theme tokens are the mockup's own values, dark included. Attention states scan fine: amber/green/red/strong dots in the right places. Tap targets pass (phone rows 66px, pins 100px, sheet rows 54px, 44px home-bar buttons). Tests exist (`packages/bot-kit/src/roster/view.test.ts`, `roster.test.ts`, `scripts/qa/roster-e2e.mjs` covers palette, Stop all, pins, keys).

## Must-fix

1. **Rows collapse when the status line is unknown — all breakpoints, both themes.** `statusLine` returns `""` while the preview is loading (`packages/bot-kit/src/roster/status.ts:146`) and the status `<span>` is a `block` with no min-height (`apps/bot-web/src/features/roster/RosterSection.tsx:139`, phone `:265`). `settings-shortcuts-desktop-light.png` shows it: Expense Manager and Travel Planner rows are 38px between 54px neighbours, breaking the rhythm and shifting every row below. Add `min-h-[1.5em]` (or render `\u00a0`) on both spans. Separately, the previews dropping to `undefined` on a route change (they were populated in `desktop-light.png`) suggests `previewsAtom` resubscribes and loses the last value; worth keeping the last known preview.

2. **The empty palette shows zero commands.** `CommandDialogPopup` is capped at `max-h-105` (420px, `packages/bot-ui/src/components/command.tsx:69`, a verbatim T3 copy), and the "top" jump source emits every Bot (`commands.tsx:123`, `:158`). With nine Bots the visible list is only Bots (`palette-desktop-light.png`); Stop all, Mark all read, New Bot…, Navigation and Settings are below the fold with no visible scrollbar. T3's palette leads with commands and shortcuts; Grok shows a short recents list. Cap the empty-query jumps (e.g. `triageOrder(...).slice(0, 5)` when `query === ""`, all when typing) and give the jump source its own group label ("Jump to") so the three "Bots" actions are not buried after nine jumps under the same heading.

## Should-fix

- Palette `detail` prints "Unread" on five rows (`commands.tsx:107-109`): show the word only for needs-you/error/working, keep just the dot for unread.
- Desktop `…` menu has no "Mark read/unread" for a working Bot (correct) but also no Tag… action anywhere in F1 (menu, sheet, palette) though AGENTS.md lists tag as a row action; one line to say where it lives.
- Phone chip truncates ("Meal preppi…") because `max-w-[46%]` competes with the time column (`RosterSection.tsx` PhoneRow); let the chip take `max-w-[55%]` and shrink the name first.
- `shortcuts-desktop-light.png`: grey block behind "New Bot… *" looks like a stray text selection from the QA click; confirm it isn't a focus style.

## Also noted
Phone "Hidden Bots" count and the account row's "No plan meter" copy are F2/F4, not F1.
