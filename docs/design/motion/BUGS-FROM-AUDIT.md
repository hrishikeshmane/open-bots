# Bugs found during the motion and break-ui audit

> **2026-11-09:** The `status: open` lines are from 2026-10-14 and were never updated. B3 and B14
> were fixed before their plans ran (`PLANS/010-connect-apps-moment.md`,
> `PLANS/011-mobile-native-baseline.md`). The rest were not re-checked here.

- **Commit**: `d928f3d` (build/v1 with F5). Found 2026-10-14 by the motion lead (code reading, compiled-CSS checks) and the break-ui runner (browser on :5179 against the isolated T3 :4773, fake provider). **Not fixed** (read-only phase); each has `status: open`.
- Screenshots: `~/opne-bots-dev/qa/motion-audit/<name>.png`.
- Deduplicated against `~/opne-bots-dev/qa/full-qa-1/BUGS.md` (QA-0xx) and `~/opne-bots-dev/qa/full-qa-2-connectors/BUGS.md` (C-0xx). Seen again but already filed, so not repeated here: QA-033 (huge bubbles), QA-038 (phone profile sheet clips), QA-040 (composer placeholder wraps and clips with long names: reproduces with a 31-char name at 390 px), QA-041 (details URL overflow; also in the tablet drawer), QA-004, QA-013.
- "How found": **browser** = reproduced in the app; **code** = verified at the cited lines (and in the compiled CSS where stated); **needs a device** = cannot reproduce headless.

## High

### B1: No spinner in the app spins
- status: open · severity: high (every loading state looks frozen; "a lying spinner") · how found: code + compiled CSS
- steps: open any loading state, e.g. reload a Bot chat with DevTools network at "Slow 3G" ("Loading the conversation"), /apps ("Loading apps"), a memory search, a running step in the Worked-for log.
- expected: the arc spins (T3: `spin 1s linear infinite`, paused off screen).
- actual: a static arc. `packages/bot-ui/src/components/spinner.tsx:9` (verbatim T3 copy) uses `motion-safe:visible-animate-spin`, but the `visible-animate-spin` utility exists only in T3's own stylesheet (`vendor/t3code/apps/web/src/index.css:550-554`); `curl http://127.0.0.1:<vite>/src/styles/index.css | grep -c visible-animate-spin` → 0.
- screenshot: n/a (a still can't show motion).
- suspected file: `packages/bot-ui/src/styles/theme.css` (missing `@utility visible-animate-spin`). Fix: PLANS/001 step 3.

### B5: Tag and New-section dialogs draw their footer outside the dialog; on a phone Save is off screen
- status: open · severity: high (phone: no visible way to save, only Enter) · how found: browser (also checked by eye)
- steps: right-click any roster row → Change tag… (or Move to section → New section…); on a phone, long-press a row → Tag.
- expected: Cancel / Save inside the dialog's bottom edge.
- actual: the footer floats ~165 px below the dialog box with a see-through gap (measured: popup 335–566 px, panel 440–669 px = 100 % of the form, footer 669–734 px); on 390×844 it is below the screen. When the dialog opens, the detached footer animates in as a separate slab.
- screenshot: `tag-dialog-short-name-desktop-light`, `tag-dialog-max-phone-light`, `section-dialog-max-desktop-light`, `tag-dialog-open-desktop-light-t90`.
- suspected file: `apps/bot-web/src/features/roster/RosterOverlay.tsx:122-150` (a `<form>` wraps `DialogHeader`, `DialogPanel` and `DialogFooter`; the panel is a ScrollArea with `size-full`, `packages/bot-ui/src/components/scroll-area.tsx:53`, so it takes the whole popup and pushes the footer out). Make the form `flex min-h-0 flex-col` (or `contents`), or render the popup as the form. Check the dialog form in `features/bots/EditBotPage.tsx` for the same pattern.

## Medium

### B2: iOS zooms into four text fields and stays zoomed
- status: open · severity: medium · how found: code; **needs a device** (iPhone Safari)
- steps: on an iPhone, focus the import paste box (/bots/import), the persona fields on New/Edit Bot, or the memory editor.
- expected: no zoom (fields ≥ 16 px on phones; body is 16 px there, `theme.css:427-431`).
- actual (from code): a `className` font size overrides the Textarea copy's `text-base`: `features/bots/ImportPage.tsx:151` (`text-[12px]`), `features/bots/BotForm.tsx:149, 162` (`text-[12.5px]`), `features/details/MemoryPage.tsx:431` (`max-md:text-[15px]`). iOS zooms into inputs under 16 px and does not zoom back.
- suspected file: those four lines. Fix: PLANS/011 step 2, PLANS/009 step 3 (`max-md:text-base`).

### B3: Connect apps never shows its "Connected as …" confirmation; the row just jumps sections
- status: open · severity: medium (the product's clearest success message is unreachable) · how found: code (reasoned; verify with the fake Executor once C-001 is fixed, since C-001 stops the flow earlier in dev)
- steps: fake Executor (`openbots --dev executor setup --fake`), /apps → a not-connected app → Connect; let it complete.
- expected: the row says "Connected as … Bots granted X get its tools in their next conversation." (`ConnectAppsPage.tsx:217-221`).
- actual (from code): `pollConnection` awaits the catalog refresh before returning (`apps/bot-web/src/lib/connectors/index.ts:245`); the refreshed catalog moves the app from the "Not connected" list to the "Connected" list (`ConnectAppsPage.tsx:112-131`, separate lists), so React unmounts that `AppRow`; its `useConnectFlow` state is local (`useConnectFlow.ts:22-50`) and the `alive` guard drops the `done` result. The new row starts idle: no confirmation, a teleport. Related to but distinct from C-001 (C-001's suggested fix, `alive.current = true` in the effect, does not fix this).
- suspected file: `lib/connectors/index.ts:245`, `features/connectors/useConnectFlow.ts:22-50`. Fix: PLANS/010 steps 1–2 (report before refreshing; keep the flow per app id).

### B4: Phone pages put their header under the status bar where iOS reports a top inset
- status: open · severity: medium · how found: code; **needs a device** (iPhone home-screen mode, landscape)
- steps: add the app to the iPhone home screen (or rotate to landscape on a notched phone), open Settings, Edit Bot, Connect apps, Memory or Account.
- expected: the 44 px back button below the status bar / notch, like the chat header (`ChatView.tsx:234`, `pt-[calc(env(safe-area-inset-top)+10px)]`).
- actual (from code): `app/shell/PageHeader.tsx:28-31` is `max-md:h-16` with no `env(safe-area-inset-top)`, and `features/details/MemoryPage.tsx:40` likewise, while `index.html:5` sets `viewport-fit=cover`.
- suspected file: those two headers. Fix: PLANS/011 step 3, PLANS/009 step 3.

### B6: Right-to-left previews truncate from the wrong end
- status: open · severity: medium · how found: browser
- steps: a Bot whose last reply is a long Arabic sentence; look at its desktop row and its 320 px phone row.
- expected: the sentence's start kept, the ellipsis at its (visual) end.
- actual: the end is kept and the ellipsis sits where the sentence begins. There is no `dir="auto"` anywhere in bot-web or bot-ui.
- screenshot: `zoom-rtl-preview-desktop-light`, `zoom-rtl-preview-phone320-light`.
- suspected file: `apps/bot-web/src/features/roster/RosterSection.tsx:141-147, 266, 273` (add `dir="auto"` to the name, status line and preview spans).

### B7: Right-to-left messages render left-to-right, with Arabic runs in the wrong reading order
- status: open · severity: medium · how found: browser
- steps: send `مرحبًا! هل يمكنك مراجعة العقد (v3) قبل يوم الخميس؟ Legal needs it.` to a Bot (the fake provider echoes it).
- expected: the bubble and the reply read right-to-left; mixed Latin runs stay in place.
- actual: left-aligned text inside a right-aligned bubble; the Arabic pieces split by "(v3)" and "Legal" come out in the wrong order; the echo does the same.
- screenshot: `chat-rtl-emoji-desktop-light`, `chat-table-phone-dark`.
- suspected file: `packages/bot-ui/src/chat/FeedRows.tsx:97-105` (`dir="auto"` on the bubble), `packages/bot-ui/src/markdown/BotMarkdown.tsx:256` (`unicode-bidi: plaintext` per block).

### B10: The phone row sheet's "Section" label collapses to "S.."
- status: open · severity: medium · how found: browser
- steps: give a Bot a 40-character section (the form maximum, e.g. `Paramètres de confidentialité et sécurité`); on a phone, long-press it.
- expected: "Section" readable, the value truncated (like the Tag row below it).
- actual: "S.."; with a 78-char section (see B11) the label disappears and the value wraps to three lines.
- screenshot: `row-sheet-pin-longname-phone-light`, `row-sheet-overlong-phone-light`.
- suspected file: `apps/bot-web/src/features/roster/RowSheet.tsx:104-108` (copy the Tag row's `max-w-[45vw]` + inner `truncate` + `shrink-0` chevron from `:117-121`).

### B11: Section length: the control API accepts 80 characters, the app 40, and Edit Bot then can't save
- status: open · severity: medium · how found: browser + code
- steps: `PUT /v1/bots/<slug>/state` with a 78-char `placement.section` (200 OK; 82 chars → 400), then open Edit Bot and save any change.
- expected: one limit everywhere (40), so an over-long value can't be stored.
- actual: stored; the sidebar shows a three-line section heading; B10; Edit Bot refuses every save with "A section is one line of at most 40 characters" over a value the user never typed.
- screenshot: `roster-desktop-light`, `edit-overlong-section-desktop-light`.
- suspected file: `apps/openbots/src/control/botState.mjs:170` (`section: nullOr(string(80, …))`) vs `packages/bot-kit/src/bots/plan.ts:488-494` (≤ 40) and `features/roster/RosterOverlay.tsx:140` (`maxLength` 40).

### B12: A Bot with an invalid bot.json is reported as missing
- status: open · severity: medium (wrong data shown) · how found: browser
- steps: write a `bot.json` whose `name` is 95 characters (schema max 80) into a Bot folder; open `/bots/<slug>`.
- expected: "bot.json can't be read" naming the field, with a way to Edit.
- actual: the roster shows the slug; the chat says "There is no Bot called “<slug>” on this server"; the details pane "This Bot isn't on this server"; only Edit says "bot.json is invalid: Expected a value with a length of at most 80", without naming the field.
- screenshot: `badjson-chat-desktop-light`, `badjson-edit-desktop-light`, `roster-desktop-light-end`.
- suspected file: `apps/bot-web/src/features/chat/BotChatPage.tsx:32`, `apps/bot-web/src/features/details/useSelectedBot.tsx:22`.

### B13: Requests interrupted by a server restart read as declines, or vanish
- status: open · severity: medium (honesty) · how found: browser (the shared T3 was restarted mid-run by another agent)
- steps: leave a draft card and an approval card open in two Bots; restart the isolated T3 (`npm run t3 -- restart`); reopen both chats.
- expected: "Interrupted (the server restarted)" on each, so the user knows nothing was decided.
- actual: the draft reads "Email not sent" (the same as a Discard); the approval card is gone and its run shows "Worked for <1s".
- screenshot: `chat-longname-demo-desktop-light`, `details-desktop-aleksandra-light`.
- suspected file: the cancelled-request mapping in `packages/bot-kit/src/chat/feed.ts` (outcomes, ~lines 598-656) and `packages/bot-ui/src/chat/FeedRows.tsx:369-394` (no "interrupted" outcome).

## Low

### B8: The chat title is cut mid-letter with no ellipsis on tablet
- status: open · severity: low · how found: browser
- steps: tablet 820 px (or desktop with a 20 px root font), open a Bot with an 80-char name.
- expected: "…" at the end, full name on hover.
- actual: cut mid-letter: the title is a `<button class="truncate">` inside the truncating heading and never shrinks.
- screenshot: `zoom-tablet-chat-header-light`, `chat-longname-desktop-light-font20`.
- suspected file: `apps/bot-web/src/features/chat/ChatView.tsx:255-259` (in `app/shell/PageHeader.tsx:42`): `block max-w-full truncate` + `title`.

### B9: The assistant row's time wraps to two lines
- status: open · severity: low · how found: browser
- steps: tablet 820 px, a Bot with an 80-char name, any reply.
- expected: "5:45 PM" on one line.
- actual: "5:45 / PM".
- screenshot: `zoom-tablet-assistant-header-light`.
- suspected file: `packages/bot-ui/src/chat/FeedRows.tsx:67-70` (`shrink-0 whitespace-nowrap tabular-nums` on `<time>`, `min-w-0 truncate` on the name).

### B14: The identity edit pencil is invisible on touch tablets
- status: open · severity: low · how found: code; **needs a device** (iPad)
- steps: on an iPad (tablet layout), open a Bot's details.
- expected: the Edit pencil visible (touch has no hover).
- actual (from code): `opacity-0 … group-hover/ident:opacity-100 focus-visible:opacity-100` with no coarse-pointer fallback (on phones it isn't rendered; on tablets it is, invisibly). Same family as QA-003.
- suspected file: `apps/bot-web/src/features/details/IdentitySection.tsx:46` (add `pointer-coarse:opacity-100`, as `bot-ui/src/chat/HtmlRenderFrame.tsx:91` does). Fix: PLANS/011 step 6.

### B15: "Open" on a waiting routine smooth-scrolls even with reduced motion, and flashes the card mid-scroll
- status: open · severity: low (accessibility) · how found: code
- steps: with the OS set to reduce motion, use the Routines digest's "Open" on a routine run that waits for you.
- expected: an instant jump (reduced motion), then the amber ring once the card is in place.
- actual (from code): `scrollIntoView({ behavior: "smooth" })` unconditionally, and the 1.6 s flash starts at the same moment as the scroll.
- suspected file: `apps/bot-web/src/features/details/intents.ts:46-55`. Fix: PLANS/009 step 1.

### B16: The Tag dialog's primary button says "Remove tag" when there is no tag
- status: open · severity: polish · how found: browser
- steps: Change tag… on a Bot with no tag.
- expected: a disabled "Save" until something is typed.
- actual: "Remove tag".
- screenshot: `tag-dialog-short-name-desktop-light`.
- suspected file: `apps/bot-web/src/features/roster/RosterOverlay.tsx:151`.
