# 18 - Grok Bot's changelog against OpenBots: inventory and gap analysis

*Research date: 2026-10-16. OpenBots at `build/v1` 03ea10d, T3 pinned at v0.0.46-nightly.20261012.3021.
Earlier Grok Bot research: 01 (capabilities), 02 (experience), 07 (why people love it), 12 (mobile).
This report adds a dated, item-by-item reading of the changelog and checks every item against our code.*

> **2026-11-09:** The OpenBots statuses here are from 2026-10-16. Research 25 re-scored them, and research 30 §2 is the newer inventory. The owner's v0.7 direction (`docs/build/v07-plan.md`) reopened §4.2's blocks (research 30 §3). Claude Bots now save routines, start helpers and show Pages through the T3 guard; see `docs/design/t3-tools-for-bots.md` §6.

**Status legend:**
- **Have**: built, and the cited code does it.
- **Partial**: some of it is built, or it works with a limit that users will notice.
- **Missing**: nothing in the code does it.
- **Different**: OpenBots does it another way on purpose (approval-first, one owner, self-hosted).
- **N/A**: doesn't apply to a self-hosted web app (desktop-app chrome, vendor accounts).

**Versions** drop a trailing `.0` (0.45 is v0.45.0). The release dates are in Appendix A. **T** marks
an item xAI tags Teams, **E** an item it tags Enterprise. Paths are relative to the repo root.

---

## 0. Summary

- **The changelog** covers v0.17.0 (Aug 12) to v0.70.2 (Oct 11). That is 50 releases in 61 days
  and 464 items: 124 new, 137 improved, 203 fixed. 56 items (12%) are Teams or Enterprise only.
  Nothing has shipped since Oct 11. Every new and improved item is mapped in §3. Fixes are
  grouped by theme at the end of each table.
- **xAI's direction since September:** Team Bots and Slack (Sep 26 to Oct 7). Then a Bot as a
  staff member with its own identity: a proactive starred Primary Bot (Oct 2), its own email
  address, payments through X Money or Stripe Link, in-chat app cards and shareable pages
  (all Oct 11).
- **Reliability is their visible pain.** Fixes for Bots that go silent or claim a false "done"
  ship in eight releases (0.45, 0.57, 0.59, 0.60, 0.61, 0.63, 0.66, 0.68.1).
- **Memory gets almost nothing.** Outside Team Bots, one item in 464 touches it (a 0.59 fix),
  and there is still no memory viewer.
- **Approvals keep getting cheaper to say yes to.** The card was reworded in 0.56, 0.67, 0.68.0
  and 0.70.2. "Disable drafts for this Bot" (0.64) lets a Bot send directly. A model-judged
  "checks your own messages for approval" arrived in 0.70.2.
- **Where OpenBots stands:** §3 has 125 feature rows, of which:
  - 16 are **Have**;
  - 33 are **Partial**;
  - 32 are **Missing**;
  - 31 are **Different**, 6 of them better than Grok's;
  - 11 are **N/A**;
  - 2 depend on Executor's catalog.

  Most of the missing ones were left out of v1 on purpose (`docs/build/PLAN.md` "Kept out of
  v1").
- **The three biggest gaps:**
  1. **No browser or computer use.** Grok's core promise is "their own computer, signs into
     your tools". Ours is off because T3's agent tabs share the user's own profile and reach
     loopback (upstream ask 8).
  2. **The away-from-desk loop.** Grok has native apps and a push for every reply. Ours is a
     loopback-only web app reached through an SSH tunnel. ntfy pushes only needs-you and
     routines. Settings has in-browser notification switches that never fire.
  3. **Teamwork.** Grok has group chats, Bot-to-Bot handoffs, Bots that create Bots, Projects and
     Team Bots. We have the Room types and nothing else.
- **For super users, the costliest day-to-day gaps are elsewhere:**
  - There are no saved approval rules.
  - Attachments are images only, and a Bot can't hand a file back.
  - A Bot can't propose a routine.
  - There are no one-time reminders and no time zones.
  - There is no search across chats.
- **Blocked by T3, so draft upstream asks:**
  - per-Bot browser isolation (ask 8);
  - streaming reply text (ask 3);
  - native one-shot, cron and time-zone schedules (new ask 10);
  - MCP App cards for Claude sessions (new ask 11).

  Everything in the top-10 plan except the browser builds without editing T3.
- **Blocked by our own design, and staying that way:**
  - Team Bots, enterprise admin and Slack apps (one owner per install);
  - payments (the financial class is off);
  - Bots that schedule themselves, rename themselves or create Bots;
  - Claude skills (the Skill tool is denied);
  - "send without a draft".
- **The plan (§5):**
  1. the phone loop;
  2. narrow saved approval rules;
  3. files in and out;
  4. routines you can ask for;
  5. search;
  6. connect apps from the chat;
  7. side chats;
  8. handoffs, then Rooms;
  9. a browser per Bot (needs T3);
  10. chat polish.
- **Where we beat Grok, for the launch (§6):**
  - approvals enforced by the CLI, not a review model;
  - connectors scoped per Bot, where Grok's are account-wide;
  - draft destinations that fail closed;
  - memory you can read and edit;
  - a free, hash-chained audit log, which Grok sells as an Enterprise feature;
  - honest routines and a per-Bot cap on automatic work;
  - your plan and your choice of model;
  - Bots are folders you own;
  - your data stays on your machine; what leaves it is listed (model calls, web fetches, app
    calls, the pushes you set up), and there is no telemetry.
- **Found along the way (not fixed here, no code changes):**
  1. Settings › In this browser saves notification switches and asks for permission, but nothing
     ever shows a notification.
  2. The import notice says to add webhook routines "from the Bot's routines", but that dialog
     can't create one (`packages/bot-kit/src/bots/routines.ts:61`).
  3. A Bot may run `request_secret`, but the only tool that takes its result is denied, so the
     secret can't be used (`apps/openbots/src/control/botsSettings.mjs:308-315`).

---

## 1. Sources and method

**Grok Bot**
- **The changelog** (`https://x.ai/changelog/bot`): WebFetch returned 403, as it did for
  research 01 and 02. `curl` with a browser User-Agent returned the full page (200, 708 KB).
  - The RSS feed (`/changelog/bot/rss.xml`) has the same 50 items.
  - 0.70.2 "also includes 0.69.0, 0.69.1, 0.70.0 and 0.70.1".
  - 0.23, 0.42, 0.43 and 0.47 are not listed.
  - The beta launched on Aug 11, before the first entry.
- **Links followed:**
  - the one in-entry link, `docs.x.ai/grok-bot/team-bots`;
  - all 25 Help Center pages, as `.md` through `docs.x.ai/llms.txt`. Research 02 read 17 of
    them; the other eight are deployment, identity-and-access, private-networks, proxies,
    computers, security-faq, and two X Subscription pages;
  - 13 x.ai news posts: introducing-grok-bot, designing-grok-bot, grok-bot-more-plans,
    grok-bot-and-x, grok-bot-for-enterprise, team-bots, x-subscription, grok-bot-customer-support,
    grok-bot-procurement, grok-connectors, grok-plugin-marketplace, grok-skills and
    agent-dashboard. The support and procurement case studies weren't used in earlier research.

**OpenBots**
- **Code:** three read-only sweeps over `apps/bot-web/src/features/`, `packages/bot-kit`,
  `packages/bot-ui`, `packages/t3-adapter`, `packages/connectors-mcp` and `apps/openbots`. I
  then re-checked by hand the findings the ranking depends on:
  - the notification gap;
  - the disabled mic;
  - the image-only attachments;
  - webhook creation;
  - the secret consumer;
  - no push for a plain reply.
- **T3 facts** were read in `vendor/t3code` at the pin:
  - schedule kinds (`packages/contracts/src/scheduledTask.ts:25-100`);
  - client message search (`packages/contracts/src/threadSearch.ts`);
  - MCP Apps (`apps/server/src/mcpApps/`, used only by `CodexAdapterV2.ts`);
  - voice input, which is iOS-only (`docs/internals/voice-input.md`);
  - no service worker or Web Push in `apps/web` or `apps/server`.
- **Not done:** no real model calls and no app run. Statuses come from code, not from a live
  session.

---

## 2. What the changelog says about direction

| Period | Releases | What shipped |
|---|---|---|
| Aug 12-28 | 0.17-0.30 | Basics: billing and trials, dictation, emoji, more than 20 app languages, webhook routines with the request body, event triggers (Teams, Linear, Sentry, PagerDuty), multi-select questions, template sharing by link, Link purchases, per-computer local execution policy; for Enterprise, a network policy, setup scripts and Action Recording |
| Sep 1-11 | 0.31-0.50 | Onboarding that suggests Bots, Enterprise GA (group access, trials, audit logs, required Auto-review), the Marketplace with Bots, chat forms that fill pages, email and Slack drafts, multiple accounts, repository access cards, routing egress through your desktop |
| Sep 14-25 | 0.51-0.59 | First Bot created for you, routine pause and delete, Bots edit their own avatar, 1Password, Drive/OneDrive upload, the search palette, GitHub depth, Projects (Cloud Agents that run agents), Team Secrets, expired approvals offering "Always allow" |
| Sep 26-30 | 0.60-0.65 | **Team Bots** (publish, managers, Slack app, per-person notes, voice chat), Outlook drafts, quotes and composer lists, the Library tab, Slack approvals, "Disable drafts for this Bot", Secure Form windows, automatic updates |
| Oct 2-11 | 0.66-0.70.2 | **Primary Bot proactivity**, Connect Apps, new working phrases, Custom Rules, slide decks, Bot-coloured chats, formatted email, **Bot email addresses, keyless X search, in-chat app cards, X Money and Stripe Link**, pages you can share, Find in page |

What to read into it:
- **One release every 1.2 days.** They ship small, user-visible changes with exact wording, the
  same "honest copy" culture our README follows.
- **Fixes are 44% of all items.** The recurring fixes are:
  - silent or false-done Bots (0.45, 0.57, 0.59, 0.60, 0.61, 0.63, 0.66, 0.68.1);
  - connector retries and rate limits (0.68.1, 0.70.2);
  - the cloud computer being asleep or unreachable (0.21, 0.44, 0.59, 0.70.2).

  OpenBots answers the first class with honest routines and the second with Executor's single
  token holder, and doesn't have the third.
- **The approval surface is being tuned down:**
  - plain-word summaries (0.56, 0.70.2);
  - "Edit rule" (0.67);
  - "Custom Rules" (0.68.0);
  - expired cards offering "Always allow" (0.59);
  - drafts that can be turned off (0.64);
  - a model-judged self-check before irreversible actions (0.70.2).

  This is the "relief" driver from research 07 D7. They buy it with model judgment; our
  opening is to buy it with exact, visible rules (§5 item 2).
- **Things they reversed:**
  - The `/` skills menu left the composer (0.68.1) and the `#` PR picker went (0.70.2).
  - The Marketplace stopped listing Bots (0.63), then Bot templates came back on the web
    (0.67).
  - Sidebar rows lost their timestamps (0.52).
  - The Bot menu dropped Edit, Duplicate and template items (0.57).

  Lesson: fewer composer modes and fewer row actions.
- **What they don't ship:**
  - a memory viewer;
  - per-Bot connector scope (connectors are "account-wide", computer-and-apps doc);
  - per-Bot computers (Bots "share the computer", bots doc);
  - a free audit log;
  - a model picker ("Cursor manages model selection", settings doc).

---

## 3. Feature inventory and OpenBots status

### 3.1 Chat and teammates

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Message a Bot like a teammate; send while it works; Stop | launch | **Have** | Steer, queue, Stop, resume queue, steer now: `packages/bot-kit/src/chat/composer.ts`, `apps/bot-web/src/features/chat/QueueTray.tsx`, `packages/t3-adapter/src/thread.ts:505-541` |
| A busy Bot answers you before queued updates from other Bots, Cloud Agents and background tasks | 0.59 | **N/A today** | No other Bot or background traffic exists to queue behind (background tasks are off: `MANAGED_ENV`) |
| Your messages take the Bot's colour; Accent → Black turns it off | 0.68.1 | **Partial** | Tinted bubbles: `packages/bot-ui/src/styles/theme.css:63-67`; there's no off switch in prefs (`packages/bot-kit/src/prefs/index.ts:58-73`) |
| Reactions on bubbles, a recent-emoji row, each person's latest reaction, a pop animation | 0.60, 0.70.2 | **Missing** | No reaction code at all |
| Reply to a message; reply quotes show the text and jump to it; select text → "Add to chat" / ⌘L "Add to prompt" | 0.62, 0.70.2 | **Missing** | ⌘⇧L is the theme toggle (`apps/bot-web/src/features/settings/register.ts:16`) |
| Composer: `-`/`1.` lists with Tab nesting, spell check with suggestions, `:` emoji picker, paste without formatting; `/` skills menu and `#` PR picker removed | 0.21, 0.30, 0.62, 0.68.1, 0.70.2 | **Partial** | A plain `<textarea>` (`apps/bot-web/src/features/chat/Composer.tsx:267-294`): browser spell check and plain paste come for free; no lists, emoji picker, `@` mentions or `/` |
| Timestamp on hover over a Bot message | 0.44 | **Different** | Time beside the Bot's name on each turn's first row, desktop only (`packages/bot-ui/src/chat/FeedRows.tsx:72-79`); user bubbles show none |
| Right-click a chat to rename it | 0.46 | **Missing** | One pinned home thread per Bot, named after the Bot (`packages/t3-adapter/src/bots.ts`) |
| Working phrases ("Thinking it through", "Working on your computer", "Digging around"), no name prefix; just the animated avatar when nothing to report | 0.67, 0.70.2 | **Have** | `packages/bot-kit/src/chat/steps.ts:277-334` (Writing, Working, Reading x, Retrying n/m, Queued, Compacting context); bobbing avatar (`FeedRows.tsx:453-455`), always with a label. Claude's reply text arrives whole, not streamed (upstream ask 3) |
| Bots acknowledge your message before longer work (and never twice, 0.52 fix; and then deliver, 0.63 fix) | 0.70.2 | **Missing** | No such working rule in `OPEN_BOTS_RULES` (`packages/bot-kit/src/bots/persona.ts:35-50`); one line would do it |
| Sent state: shown sent at once, a bar after 2 s; "Sending…" bar while files upload; Failed to send with Resend and Delete (0.62 fix) | 0.57, 0.70.2 | **Partial** | "Not sent" plus Retry with the same message id (`FeedRows.tsx:135-144`, `apps/bot-web/src/features/chat/useChat.ts:326-357`); no Delete; images go inline, so there's no upload bar |
| Layout: Scroll to bottom, composer pinned to the bottom, a centred column, wide tables scroll sideways, Show more on long messages, drag the details pane wider | 0.19, 0.29, 0.59, 0.60, 0.70.2 | **Partial** | "Jump to latest" / "New messages" (`apps/bot-web/src/features/chat/Feed.tsx:471-488`), a 46rem column, scrolling tables (`packages/bot-ui/src/markdown/BotMarkdown.tsx:222-226`); Show more only on user bubbles; the details pane has a fixed width |
| Links: site favicons, PR cards (number, title, state) and hover previews, real titles for private Notion/GitHub/Slack links, copy a PR link, open PRs where you chose | 0.17, 0.34, 0.36, 0.57, 0.64, 0.68.0 | **Missing** | Plain anchors (`BotMarkdown.tsx:109-123`); remote images load only on click, a privacy choice (`BotMarkdown.tsx:23-49`) |
| Message actions (copy, link, download) on hover | docs, research 02 | **Missing** | Only code blocks have Copy (`packages/bot-ui/src/markdown/CodeBlock.tsx:179-201`) |
| Question cards; several answers with Submit | 0.25 | **Have** | Lettered options picked by keyboard, checkboxes for multi-select, "Something else…" free text, Skip when allowed (`packages/bot-ui/src/chat/Cards.tsx:391-563`) |
| Lifecycle: edit the profile, duplicate (no memory, chats or attachments), hide, delete; a deleted Bot leaves the sidebar at once, and a failure says so | 0.25, docs | **Have, more** | Edit, duplicate, hide with Undo, delete (`apps/bot-web/src/lib/bots/lifecycleCore.ts:426-471`); delete also removes the Bot's transcripts outside its folder, its connector state and caps, and says what stays (`apps/bot-web/src/features/bots/deleteCopy.ts:44-64`) |
| Faster reconnects after sleep or a network change, with no banner for brief ones | 0.58 | **Have (not measured)** | T3's client runtime reconnects; `connection-status`, and server-restart recovery is in the QA matrix (PLAN "QA matrix") |
| Plain-language failures; a card that says why a Bot can't reply (usage limit, rate limit, timeout); usage-limit notice instead of "failed to respond"; region-blocked model stops, explains and falls back to Grok | 0.20, 0.58, 0.63, 0.70.2 | **Have, differently** | Error cards with Details and Try again; "Hit plan limit · resets …" never shown as the answer (`packages/bot-kit/src/routines/outcome.ts`); "model not available" asks, with a one-click switch, instead of silently falling back (bot-kit chat `modelUnavailable`) |
| A hung Bot stops itself with a note; Stop or a new message ends a stuck step within ~30 s | 0.66, 0.68.1 | **Partial** | Stop (⌘.) interrupts and cancels the run's open cards (adapter `interrupt`); no hang watchdog of our own |
| Avatars: refreshed look, 7 new shapes; click a mentioned Bot to open it | 0.25, 0.64 | **Have** | 9 shapes × 8 colours (`packages/bot-kit/src/bots/avatar.ts:12-33`, `apps/bot-web/src/features/bots/Avatar.tsx`); there are no in-text Bot mentions to click |
| A Bot changes its own title and avatar | 0.51 | **Different** | Persona and identity files are write-denied to Bots (`apps/openbots/src/control/botsSettings.mjs:326-344`) |
| First Bot: setup creates it; onboarding asks what you'll work on and which tools you use, and suggests Bots; a new Bot introduces itself and greets in your language; "Creating…" on its row; more than 50 Bots | 0.31, 0.37, 0.39, 0.40, 0.45, 0.51, 0.54 | **Partial** | Readiness checklist, 4 templates (keys 1-4, B, I), and a creation intro turn that restates the role and asks 2-3 questions (`packages/bot-kit/src/bots/intro.ts`, `apps/bot-web/src/features/onboarding/ReadinessPage.tsx`); nothing suggests a Bot from what you do; English only; no Bot cap |
| **Primary Bot** (starred) spots work it can take off your plate and offers to handle it | 0.66 | **Missing** | A `primary` field in BotState, never set and with no UI (`packages/bot-kit/src/domain/botState.ts:212-213`, `packages/bot-kit/src/bots/plan.ts:511`) |
| Sidebar: pin; Hidden Bots as a collapsible section with "Show in sidebar"; drag sections (Unassigned too) or Move up/down; no time on rows; round Search/New chat buttons; name in header opens details; slimmer Bot menu; pins sync desktop ↔ phone; order kept; previews show forms and approvals | 0.36, 0.52, 0.57, 0.58, 0.68.0, 0.70.2 | **Partial** | Pins and sections are server-side BotState, so they sync across browsers; "Move to section" and section up/down (`apps/bot-web/src/features/roster/RowMenu.tsx:51-75`, `RosterSection.tsx:174-198`); status lines like "Wants to send an email to …" (`packages/bot-kit/src/roster/status.ts:91-226`). No drag, no multi-select; pin and section order are per browser (`packages/bot-kit/src/prefs/index.ts:48-56`); Hidden Bots is a footer link to a page (`apps/bot-web/src/features/bots/HiddenBots.tsx`) |
| View → View Unread (Mac) | 0.70.2 | **Missing** | Unread rows feed only "Mark all read" (`apps/bot-web/src/features/roster/model.ts:55`) |
| Keyboard: ⌘K, ⌘N, ⌘B, ⌘1-9, ⌥↑/↓, ⌘, and more (chat-and-collaboration doc) | docs | **Have** | `apps/bot-web/src/app/shell/shortcutSheet.ts`, the `?` sheet; a browser tab swallows ⌘N and ⌘1-9 (the sheet says so) |
| Search palette: Bots, settings, actions and routines before messages, quotes for messages only; files and links; unread first; plugins; substring Bot names; messages and attachment names across all chats; ⌘F Find in page | 0.26, 0.30, 0.49, 0.54, 0.60, 0.68.0, 0.70.2 | **Partial** | ⌘K finds Bots (needs-you first), commands, Settings sections and the open Bot's routines (`apps/bot-web/src/features/roster/commands.tsx`, `packages/bot-kit/src/search/index.ts`); no message, file or app results, no ⌘F. T3 already serves cross-chat message search to clients (`orchestration.searchThreads`, `vendor/t3code/packages/contracts/src/threadSearch.ts`) |
| Send feedback to the vendor, with an optional reply | 0.30, 0.44 | **N/A** | Open source: issues |

Fixes in this area (about 45):
- **Replies:** Bots reply instead of ending silently (0.57, 0.59, 0.60, 0.63), and several quick
  messages all get answers (0.59).
- **Display:** replies don't flicker or vanish (0.59), switching chats doesn't flash an empty
  transcript (0.68.0), the activity stays visible on a follow-up (0.37), and read state survives
  updates and relaunches (0.37, 0.70.2).
- **Formatting:** line breaks, quotes and lists render correctly (0.33, 0.49, 0.60), and copied
  replies keep their formatting (0.68.0).
- **Links:** links into the app open the right page (0.24, 0.31).
- **Sidebar:** previews and unread dots appear at once (0.57, 0.63).

The two risks for OpenBots here are T3's: whole-block Claude replies (upstream ask 3) and
approvals a Stop leaves open (ask 4, worked around in the adapter).

### 3.2 Memory

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| A Bot keeps stable preferences, facts and summaries; you edit it by telling the Bot; no memory viewer | docs (bots), research 01 §2.4 | **Have, more** | Plain files `USER.md`, `MEMORY.md`, `memory/`; a Memory page to list, read, edit and search, with "learned today" (`apps/bot-web/src/features/details/MemoryPage.tsx`, launcher route `apps/openbots/src/control/memory.mjs`); an edit restarts the Bot's sessions (FOUNDATION.md §15) |
| Bots with a lot of memory reply without a pause, and save and forget reliably | 0.59 (fix) | **Partial** | No gauge of what each session loads, and no size lint (research 16 §6.1 #10, backlog) |
| Memory writes aren't reviewed by Auto-review (security doc) | docs | **Different, better** | A memory write is a file edit, so it asks (or rides an "Allow this session" edit grant); the chat shows a "Memory updated" chip (`packages/bot-kit/src/chat/feed.ts:1014-1027`) |
| Team memory plus private notes per person | 0.61 T | **Different** | One owner per install; per-memory-file audiences are reserved in BotState (`packages/bot-kit/src/domain/botState.ts:145`) |
| Publishing or templating carries chat and chosen memories, or starts fresh | 0.61 T, docs | **Different** | Exports never carry memory or chats (`packages/bot-kit/src/bots/bundle.ts:1-19`) |

### 3.3 Scheduling and routines

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Ask the Bot for a routine in plain words; it creates it, shows the next run, and after saving sums up what it does and who gets the result | docs, 0.70.2 | **Different** | Only the UI creates routines: T3's `schedule_task` is denied (`apps/openbots/src/control/botsSettings.mjs:215`), and the persona tells the Bot to point you to Routines (`packages/bot-kit/src/bots/persona.ts`, "You can't schedule anything") |
| Schedules: hourly, interval, daily, weekly, monthly, **one-time reminders**, in a chosen **time zone**; 5 minutes apart at least; counted from creation; "Once" label | docs, 0.31, 0.56 | **Partial** | "At a time" with weekdays and "Repeating" every N minutes (form floor 15), on the server's clock with a "runs at X your time" helper (`apps/bot-web/src/features/details/RoutineDialog.tsx:100-195`). No one-time, monthly or cron schedule and no per-routine time zone: T3 has `interval` (60 s floor), `fixed_time` (server-local) and `webhook` only (`vendor/t3code/packages/contracts/src/scheduledTask.ts:25-100`) |
| Pause and resume, delete (stops future runs), Test, Edit; right-click a routine for all of them; pausing cancels waiting runs | 0.39, 0.51, 0.52, 0.68.0 | **Have** (no right-click) | `RoutineDialog.tsx:466-494`; the palette has Run, Edit and Pause per routine (`apps/bot-web/src/features/details/register.tsx:30-66`) |
| A routine's runs open in their own chat ("Close Chat") | 0.36 | **Different** | Runs land in the home chat with a "Routine ran" chip (`packages/bot-kit/src/chat/feed.ts:753-760`); an `isolated` delivery is reserved but not built (`packages/bot-kit/src/domain/routines.ts:70-79`) |
| Webhook routines with their own URL and key; the request body reaches the run | 0.21, 0.27 | **Partial** | T3 does it (HMAC, `{{body}}`, `{{headers.x}}`). OpenBots shows, runs, pauses and deletes one made in T3 but can't create one (`packages/t3-adapter/src/routineMapping.ts:53-70`). A public URL needs T3 Connect or a tunnel |
| Event triggers: Slack, GitHub (a single-PR watch that removes itself on merge), Microsoft Teams, Linear, Sentry, PagerDuty, mail to the Bot's address | 0.17, 0.25, 0.56, docs | **Missing** | T3's `watch_pull_request` is denied to Bots (`botsSettings.mjs:269`) |
| A notice when routines were paused while you were away; auto-pause after a long absence | 0.33 (fix), docs | **Different, better** | Missed and Overdue markers with Run now, quiet `NO_REPLY`, `[ROUTINE_FAILURE]`, Plan limit (`packages/bot-kit/src/routines/markers.ts`, `outcome.ts`); a cap of 48 automatic runs per Bot per day pauses with Keep paused / Raise and resume (`apps/openbots/src/limits/`) |
| Up to 50 routines per Bot, the last 20 run records kept | docs | **Partial** | Routine rows show the latest outcome and markers; the runs themselves live in the home chat |
| Ask a Team Bot in Slack to set up, change, pause or delete your routines | 0.61 T | **Different** | One owner, no Slack |
| The Bot's computer uses your time zone | 0.53 | **N/A** | It's your machine |

Fixes:
- **Schedules:** a routine no longer claims an interval that doesn't repeat (0.67).
- **Deleted routines:** their chips say "(deleted)" (0.67). We have no such chip.
- **Messages during a run:** a routine runs again after a message that interrupted it (0.24).
- **Single-PR watches:** they fire only for that PR (0.56).

### 3.4 Connectors and apps

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Catalog: Marketplace → Connect Apps with categories, Recommended, most-installed first, description search, "no results"; team plugins; popular with your team; found from the palette | 0.21, 0.48, 0.60, 0.63, 0.67, 0.68.0, 0.70.2 | **Partial** | Connect apps over Executor's catalog (`apps/bot-web/src/features/connectors/ConnectAppsPage.tsx`); adding a catalog app goes through a one-use link into Executor's dashboard (`POST /v1/executor/dashboard-link`); no ranking and no palette entries |
| Adding an app that needs sign-in starts sign-in at once; failures say why, with Reopen or Retry; the built-in GitHub shows whether it's connected | 0.52, 0.63, 0.65, 0.67 | **Have** | Executor's own one-use connect page and polling (`POST /v1/executor/connections`), Reconnect on `/apps` |
| **Connect from the chat:** a repository-access card that resumes the task; connect an app mid-task and the Bot carries on; an Authorize card for more permission; reconnect cards (X, Vercel); suggestions when GitHub refuses a repo | 0.49, 0.62, 0.68.1, 0.70.2 | **Missing** | No connect or reconnect card in the chat; a template's apps step runs before the intro (`apps/bot-web/src/features/bots/NewBotPage.tsx:235`); a push says an app needs reconnecting (`packages/bot-kit/src/notify/compose.ts:116`) |
| Accounts: Google accounts show their address; rename a default account; labelled accounts work | 0.20, 0.58, 0.67 | **Partial** | A grant can pin one account (`slug@account`); `/apps` shows only the first account and has no "add another"; labels come from Executor |
| Installed connectors are account-wide: every Bot can use them (computer-and-apps doc) | docs | **Different, better** | Per-Bot grants with read, write, outbound and destructive classes, and a "Can access" line on every Bot (`apps/openbots/src/control/grants.mjs`, `packages/bot-kit/src/connectors/access.ts`) |
| Turn individual tools of a plugin off | 0.54 (fix) | **Partial** | Grants are per class, not per tool |
| Bring your own MCP: Glean asks for its MCP URL; an MCP on a private Tailscale network can't be reached | 0.70.2 | **Partial, better reach** | `userMcpServers` opts servers in by name for all Bots after a confirm (`apps/bot-web/src/features/onboarding/BotsRuntime.tsx:191-291`); no URL form, nothing per Bot. Local and tailnet servers are reachable, because it's your machine |
| Give a Bot a connector link and it installs the matching plugin | 0.70.2 | **Different** | Bots never install anything (persona rule); links to Bots or skills go to Import for review |
| New apps and app depth: Outlook drafts, Drive and OneDrive upload, Gmail attachments, GitHub releases/labels/sub-issues/branches/one review over several files, Gmail spam, QuickBooks Online, Glean, 1Password, Bitbucket | 0.53, 0.54, 0.56, 0.60, 0.68.1, 0.70.2 | **Depends on Executor** | What Executor's catalog offers (research 03); not checked per app |
| Drafts: email and Slack drafts with Send or Discard; Outlook; formatted (HTML) email; a From picker for send-as addresses; ask which address and say which was used | 0.45, 0.60, 0.68.0, 0.68.1, 0.70.2 | **Partial** | Outbound tools render as draft cards with the resolved destination and a confirm step for risky ones (`packages/bot-ui/src/chat/Cards.tsx:105-246`, `packages/bot-ui/src/chat/Destination.tsx`); Edit sends a note back instead of editing in place; HTML email shows as plain text; no From picker |
| "Disable drafts for this Bot": that Bot sends directly | 0.64 | **Different** | Drafts always ask (`docs/build/CONNECTORS.md:215`) |
| **In-chat interactive app cards** (Figma, Notion, Canva) | 0.70.2 | **Missing, blocked** | T3 renders MCP Apps only through its Codex adapter (`vendor/t3code/apps/server/src/mcpApps/`, used by `CodexAdapterV2.ts`), and Codex Bots get no connectors. New upstream ask 11 |
| Sign-in codes read from your Gmail or Outlook, or the Bot's own inbox | 0.70.2 | **Missing** | No browser sign-ins that would need them |
| After a bank or brokerage connector returns data, the Bot asks before sharing it anywhere | 0.70.2 | **Partial, by other means** | Financial tools are off; every outbound draft must account for every destination (`packages/bot-kit/src/chat/destination.ts`); read data isn't tagged by source (research 07 M6) |
| **A Bot's own email address**: claim one, receive mail, send from it on a draft card | 0.70.2 | **Missing** | Mail goes only through a connected account |
| Keyless X search; the X connector with a developer account and free credits | 0.70.2, news Sep 1 | **N/A** | Vendor-specific. Bots have WebFetch and WebSearch, one card per site |
| **Payments**: Link purchase cards, Pay with Link wallet, "Approve" and "no charge was made", X Money and Stripe Link, Secure Form for card fields | 0.30, 0.33, 0.40, 0.68.1, 0.70.2 | **Different** | The financial class is off in v1 (`apps/openbots/src/control/grants.mjs:57-58`, `packages/connectors-mcp/src/classify.ts:249-256`) |

Fixes (about 30):
- **Calls:** connector calls repair wrong argument shapes, wait out rate limits and retry
  (0.68.1, 0.70.2); a connector that stops answering times out after 3 minutes (0.17).
- **Gmail and Outlook:** signatures and send-as are honoured, and a failed send says so
  (0.62, 0.67, 0.68.0, 0.68.1, 0.70.2).
- **Sign-in:** OAuth survives a busy port (0.67), and a signed-out account stays signed out
  (0.70.2).

OpenBots has its own versions of these: delivery outcomes on draft rows (`delivery`) and
Executor's single token holder.

### 3.5 Computer and browser use

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| One persistent cloud computer per user (browser, terminal, `/workspace`); work goes on with your laptop closed | docs | **Different** | Bots run on your machine in Claude Code's or Codex's sandbox (bubblewrap on Linux), each in its own folder with its own shell `$HOME` and `$TMPDIR` (AGENTS.md "Bot sessions keep their temp files…"); "on" only while your machine runs (README "What it isn't") |
| Watch the computer; open in Watching until Take control; Wake; live view at once; Connecting until ready; keep the last screen; 1920×1200; faster actions | 0.39, 0.41, 0.63, 0.68.0, 0.68.1, 0.70.2 | **Partial (built, off)** | `/bots/:slug/computer` with Watching, Take control and Give back control (`apps/bot-web/src/features/details/ComputerPage.tsx`), unused: every `preview_*` tool is denied and the Computer row says "Not available yet" (`apps/bot-web/src/features/details/computerStatus.ts:29-30`) |
| **A browser for Bots:** sign in once and stay signed in; site guides for travel, food and shopping; save a page as PDF; long page-by-page jobs; modifier keys; your input method; plain-word browser approvals | 0.20, 0.32, 0.35, 0.49, 0.59, 0.62, 0.70.2 | **Missing (blocked)** | No browser in the MVP (PLAN "Decision: no browser for Bots in the MVP"): T3's agent tabs open in the user's persistent profile and can reach loopback (upstream ask 8). WebFetch, one card per site, is the only web access |
| Forms and hand-offs: chat forms that fill the page, Secure Form windows with the site's name, 1Password sign-in and autofill, a login form when 1Password isn't there, Mac AutoFill, hardware security keys | 0.44, 0.45, 0.53, 0.54, 0.62, 0.64, docs | **Missing** | No browser. T3's secret card is allowed (`packages/bot-ui/src/chat/Cards.tsx:568-623`), but nothing a Bot runs can use its value yet (`botsSettings.mjs:308-315`) |
| Your local computer: Ask every time, Always allow or Never allow, per computer; requests in the chat with the command hidden until Show; Remove other computers; "Your computer" vs "Bot's computer" | 0.19, 0.29, 0.44, 0.68.0, 0.70.2 | **Different** | The Bot's computer *is* your computer, sandboxed: commands that write ask, one card each; read-only ones run in the sandbox and show in the work log (README "The safety model") |
| Route the computer's web traffic through your desktop | 0.50 | **Different, better** | Traffic already leaves from your machine and network (a residential IP). Note that a sandboxed Bot shell has no outbound network on Linux with Claude Code 2.1.296 (README) |
| A Bot waits for a background command ("Waiting on results") | 0.70.2 | **Different** | Background Bash is off (`MANAGED_ENV`, RC-01: it gave a Bot a turn of its own); commands run in the foreground |
| Update, reset or recover the Bot's computer; say when a firewall or VPN blocks it, with Retry | 0.19, 0.21, 0.26, 0.31, 0.70.2 | **N/A** | Your machine; `openbots reset` resets T3's home |
| Click a file path in a message to open it; search files on the computer | 0.21 (fix), 0.49 | **Missing (on purpose for now)** | `file:` links are emptied (`BotMarkdown.tsx:110-111`); "Open in T3" opens the Bot folder |

### 3.6 Sharing and group chats

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Share a Bot as a template link for your team or anyone; the share menu with Update template and View details; opening a shared Bot shows its latest version; shared routines describe themselves; greets in your language | 0.30, 0.34, 0.35, 0.37, 0.54 | **Partial** | `.openbots.json` export and import with a lint, a preview, an integrity digest, paused routines and zero grants (`packages/bot-kit/src/bots/bundle.ts`, `apps/bot-web/src/features/bots/ImportPage.tsx`); no link: the `url` and `registry` sources are reserved (`packages/bot-kit/src/domain/share.ts:78`) |
| Marketplace lists Bots, a Verified badge, add from a row, one homepage, Bot templates on the web (and Bots taken out of the Marketplace in 0.63); a Bot finds a template that fits and links it | 0.41, 0.48, 0.63, 0.67, 0.70.2 | **Missing** | 4 built-in templates (`packages/bot-kit/src/bots/templates.ts`); signatures are not verified |
| Shared pages with a title bar: Download (PDF), Try Grok Bot, Share | 0.70.2 | **Missing** | No pages |
| **Team Bots**: publish one Bot to the team, set up card by card, managers, its own Slack app, private notes and allowance per person, connector asks, admin add and delete, Copy link, approvals in your DM, voice chat, Slack approvals, user-group mentions, quiet on untagged replies, status line in Slack, messaging your own Bots from Slack | 0.61-0.70.2 T (24 items) | **Different** | One owner per install (README "Can my team share one install?") |
| **Group chats** of 2-6 Bots with `@` mentions, Reply and `@everyone`; Bots read every message from the others | docs, 0.45 (fix) | **Missing** | Room types only (`packages/bot-kit/src/domain/room.ts`), `/rooms/:slug` reserved (`apps/bot-web/src/app/shell/selection.ts:38`); README: "Rooms come later" |
| Copy a link to a setting or plugin; links your Bot writes show the real names | 0.24, 0.28 | **Partial** | Settings sections have anchors (`#notifications`); no Copy link |

### 3.7 Mobile

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Native iPhone, iPad and Android apps on the same Bots, chats, routines and computer (mobile doc, research 12) | docs | **Different** | A responsive web app with a phone layout: a home grid of 6 pins plus a recent list, bottom sheets, 44 px targets (`apps/bot-web/src/features/roster/RosterSection.tsx:340-403`, `apps/bot-web/src/features/roster/RowSheet.tsx`); no native app (README FAQ) |
| Reach your Bots from anywhere | implicit | **Missing** | The launcher, T3 and the control API bind to 127.0.0.1; a phone needs an SSH tunnel, and bot-web refuses a non-loopback launcher URL (`apps/bot-web/src/connection/control.ts:95-105`) |
| Phone notifications show the reply and the Bot's picture, once per reply, never for deleted chats, skipped while you view that Bot on your computer | 0.29, 0.53, 0.65, 0.66 | **Partial** | ntfy pushes for needs-you, routine done, failed and limits, with a title-only option (`apps/openbots/src/notify/`); none for an ordinary reply (`packages/bot-kit/src/notify/compose.ts:184`); no presence check (`packages/bot-kit/src/notify/events.ts:110-122`) |
| Approve from another device, with the same controls on iPhone | 0.30, docs | **Partial** | Any paired browser can answer a card, once the phone can reach the server |
| The share sheet into a chat; take or attach a photo | docs | **Partial** | Images through the browser's picker; no share target (it needs a PWA) |
| Install the app | docs | **Missing** | No manifest or service worker (`apps/bot-web/public/` holds only `favicon.svg`) |
| Routines on the phone: view, pause, delete (editing is desktop-only) | docs | **Have, more** | The same web app: create and edit too |
| "Get Grok Bot for mobile" in the menu | 0.40 | **N/A** | |

### 3.8 Notifications

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| An OS or phone notification when a Bot finishes or needs input, a per-Bot switch, worded "waiting for you"; arrives when the Bot sends a message, not only when it finishes | docs, 0.62 (fix), 0.68.0 | **Partial** | Launcher-sent ntfy with per-Bot mute (`mutedBots`), quiet hours, a per-hour limit and title-only privacy (`packages/bot-kit/src/notify/config.ts`). No push for a plain reply. Settings › In this browser saves switches and asks permission, but nothing ever shows one (no `new Notification(` or `showNotification` anywhere) |
| Suppressed while the app is focused; the phone skips a Bot you're viewing on the computer | docs, 0.65 | **Partial** | A push is dropped only if you open the chat within the 4 s batch window |
| A dock badge for unread activity (muted and deleted Bots don't count) | 0.49, 0.67 (fixes) | **Missing** | The tab title is always "OpenBots" (`apps/bot-web/index.html:11`); no favicon badge |
| In-app error notices with Copy request ID | docs | **Different** | Toasts and inline error cards |

### 3.9 Voice

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Dictation: ⌘D, and Send sends the transcript; follows the system language; detects the spoken one; Enter stops; pick a microphone | 0.20, 0.21, 0.24, 0.58 (fix) | **Missing** | The mic is a disabled "Voice coming soon" button (`apps/bot-web/src/features/chat/Composer.tsx:372-377`); OS dictation still works in the textarea. T3's voice controller transcribes only on iOS (`vendor/t3code/docs/internals/voice-input.md`) |
| Voice memos from the Bot, with a transcript that highlights each word | 0.57, 0.58 (fix) | **Missing** | |
| Live voice chat (Team Bots too), 0.5× speed, finishing work after you hang up, per-Bot voice settings | 0.58, 0.63, 0.65 T, 0.70.2 | **Missing** | README: not a voice app |

### 3.10 Files and attachments

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Attach images, audio, video, PDF, Office, CSV/JSON/YAML, code, HTML, email and notebooks: 6 at a time, 25 MB (video 200 MB); pasted images attach; thumbnails; attachments stay with their Bot | docs, 0.30, 0.31 (fixes) | **Partial** | Images only, up to 10 × 10 MB, inline as data URLs, and only if the model takes images (`apps/bot-web/src/features/chat/Composer.tsx:44,219-230`, `packages/t3-adapter/src/thread.ts:472-483`) |
| Files the Bot sends arrive in the chat, ahead of any question card; it sends audio (MP3, M4A, WAV); file cards with previews | 0.61 (fix), 0.70.2, docs | **Missing** | `t3_thread_send_attachments` is denied, and the feed ignores attachments on Bot replies (`packages/bot-kit/src/chat/feed.ts:94`) |
| A **Library** tab: the pages, files and links a Bot shared, by Today, This week and Older | 0.62 | **Missing** | |
| Previews: HTML with Source, diagrams as PNG, full-screen pictures and video, image zoom, HEIC, spreadsheets with selection and 10,000 rows, video speed, Save video, Download and Download all; large files don't freeze | 0.21, 0.24, 0.25, 0.31, 0.49, 0.53, 0.54, 0.56, 0.68.0, 0.70.2 | **Partial** | Images open in a new tab (`apps/bot-web/src/features/chat/Attachments.tsx:29-32`); the inline HTML frame exists (`packages/bot-ui/src/chat/HtmlRenderFrame.tsx`), but `html_render` is denied to Bots because T3 reads its path outside the sandbox |
| **Pages** (canvases and documents): rename, Find in page, share with a PDF download | 0.70.2 | **Missing** | |
| Slide decks with sample slides, as PowerPoint or Google Slides; Office documents (Grok skills post) | 0.68.1 | **Missing** | A Bot can write files in its folder; there's no viewer beyond "Open in T3" |
| Upload files to Drive or OneDrive, attach them to a Gmail draft | 0.53 | **Depends on Executor** | Bot-folder files can't be attached to connector calls yet |
| Knowledge files on a Bot | Team Bots doc | **Partial** | `knowledge/` is a spec field that isn't installed (`packages/bot-kit/src/domain/botSpec.ts:327-333`) |

### 3.11 Multi-agent

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Bots message each other and hand work off, visibly; an admin switch turns it off | docs | **Missing (on purpose in v1)** | `t3_thread_send`, `create_threads`, `delegate_task`, SendMessage and ListAgents are denied (`apps/openbots/src/control/botsSettings.mjs:89-105,212-220`) |
| A Bot creates a new Bot, also inside a sidebar section; it shows up in the sidebar | 0.34, 0.53 (fix) | **Different** | `t3_project_create` is denied; Bots can only suggest |
| **Projects**: a Cloud Agent that plans the work and runs its own agents; open in Web or Cursor; cancel and archive; never launched twice; a Tasks tab; result files copied into the chat | 0.20, 0.31, 0.57, 0.63 (fix), docs | **Missing** | T3's worktree delegation is denied to Bots; Claude's foreground Agent tool (subagents) is allowed (`botsSettings.mjs:122-130`); coding happens in T3's own UI ("Open in T3") |
| Stop also stops the Bots it handed work to and its Cloud Agents | 0.56 | **N/A today** | "Stop all" is in the palette |
| From Slack, ask a Team Bot to message one of your own Bots | 0.63 T | **Different** | |

### 3.12 Admin and safety

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Approval cards: Allow once, Always allow, Deny; one sentence plus View the full request; "allow <Bot>?" quoting its instruction; "your Ask first rule paused this" / "Always allow added a rule" with Edit rule; plain-word browser cards; a saved Allow applies on every tool | 0.56, 0.67, 0.68.0, 0.70.2 | **Partial** | Allow once, Allow this session, Deny, with a title, "Asked because…", the main field and View full request (`packages/bot-ui/src/chat/Cards.tsx:299-368`, `packages/bot-kit/src/chat/approvals.ts`); no Always allow (T3's `acceptAlways` means deny on Claude: `approvals.ts:10`); no instruction quote |
| **Auto-review**: a review model screens shell, plugin, computer, routine and delegation actions; Ask first and Allow automatically rules ("Custom Rules"); asks before a task you didn't ask for; rules added mid-work stay | 0.17, 0.58 (fix), 0.68.0, docs | **Different** | No model reviewer: Claude Code's permission rules decide, and everything that writes asks. **No saved-rules page** (v1.1 in PLAN: "exact saved-command grants") |
| Unattended approvals expire after about 10 minutes; expired cards offer "Always allow this in the future"; cards close when time runs out | 0.52 (fix), 0.59, docs | **Different** | Cards wait (a routine's card waits in the home chat); a request T3 closed shows as Expired; nothing offers "allow next time" |
| Before an action it can't undo, the Bot checks your own messages for approval | 0.70.2 | **Different, better** | Every send, post and delete is a card the CLI enforces, and drafts must account for every destination |
| Secure secret requests: masked and kept out of the transcript; a failed save says why | 0.41, 0.54 (fixes), docs | **Partial** | T3's secret card is allowed (`botsSettings.mjs:315`); nothing a Bot runs can use the value yet |
| Audit Logs and Action Recording (with redaction) | 0.30, 0.40, 0.57, 0.58 E | **Different, better** | Free: one line per connector call, inputs as hashes only, an intent line before acting calls, a hash chain checked against launcher heads (`packages/connectors-mcp/src/audit.ts`, `apps/openbots/src/control/auditChain.mjs`, `apps/bot-web/src/features/connectors/ActivityPage.tsx`); per Bot, and connector calls only |
| Network access policy and Network Controls | 0.21 E, 0.56 E, docs | **Different** | The sandbox proxy refuses this machine and asks before each new host (README); no per-Bot egress allowlist |
| Admin: group access, trials, required Auto-review and team rules, setup scripts, Team Secrets, Conversation Insights, Delete VMs and Data, Terminate Inactive Computers, invites, setup checklist | 0.21-0.59 E/T (about 20 items) | **N/A** | One owner per install |
| One computer per user: "do not use separate Bots as a security boundary"; a Firecracker microVM per user (security FAQ) | docs | **Different** | Better between Bots, weaker against the host. Each Bot has its own folder, its own shell `$HOME` and `$TMPDIR`, other Bots' transcripts denied (FOUNDATION.md §11f) and its own grants; but every Bot runs as your Unix user, not in a VM (README "What this doesn't do") |
| Privacy Mode; data storage required | 0.25 (fix), docs | **Different** | Everything stays on your machine, and there is no telemetry (README) |

Fixes:
- **Local execution:** Allow once works under Never allow (0.37), and stuck requests clear
  (0.19).
- **Auto-review:** it now asks for Mac automation commands (0.37).
- **TLS-inspecting proxies** work (0.63).

### 3.13 Pricing and limits

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| Plans: included with SuperGrok, Cursor Pro, Pro+, Ultra and Teams (0.27, news Aug 25/26). The X Subscription (Oct 12/13): Premium $30, Super $100, Ultra $200; Plus ($8) excludes Grok Bot; one weekly pool shared with Grok and Cursor | 0.17, 0.27, news, docs | **Different** | Free software on your Claude or Codex plan, an API key or Bedrock (README "What does it cost?") |
| Usage & Billing: weekly usage and plan, a near-limit warning, monthly on-demand limits, Manage Plan and upgrades, Cancel Trial, a full limit banner, the plan name and "% used" | 0.18, 0.19, 0.25, 0.46, 0.59, 0.63, 0.70.2 | **Have (no billing)** | T3's plan meter (weekly window first), an 80% warning on Home, per-Bot "Usage this week" with real tokens and an estimated share (`packages/bot-kit/src/usage/index.ts`, `apps/bot-web/src/features/account/PlanCard.tsx`, `apps/bot-web/src/features/details/OverviewSection.tsx`) |
| A usage-limit notice instead of a failure | 0.58, 0.63 (fixes) | **Have** | "Hit plan limit · resets …" in chat and roster |
| Usage per Bot and a cap on automatic work | none (research 07 P1: the #1 complaint) | **Have, better** | Per-Bot runs and tokens; 48 automatic runs per Bot per day by default (`packages/bot-kit/src/limits/index.ts`) |
| Team allowance per teammate; a Personal Usage chart | 0.30 E, 0.61 T | **N/A** | |

### 3.14 Everything else

| Grok Bot feature or change | Version | OpenBots | Where / note |
|---|---|---|---|
| More than 20 app languages, added in 0.21, 0.28, 0.30, 0.39, 0.40, 0.58 and 0.68.0; names shown in both languages; translated plugin categories | 0.21-0.68.0 | **Missing** | English strings inline (`apps/bot-web/index.html:2` is `lang="en"`) |
| Right-to-left typing and layout (Arabic, Hebrew); your input method on the computer | 0.26, 0.30, 0.32 | **Partial** | `dir="auto"` on user text and logical CSS properties; shortcuts assume a US layout |
| Screen readers announce suggestions, questions and authors; visible focus that stays inside viewers | 0.58 | **Partial** | The open chat announces needs you, working and idle (`apps/bot-web/src/features/chat/ChatView.tsx:243-244`); the roster has arrow keys and Shift+F10; reduced motion is honoured; other Bots' changes aren't announced |
| The desktop app: app menu with Check for Updates, automatic updates on by default, hardware acceleration, About with the build date, a Support menu, Linux packages, crash recovery, Logitech buttons, each Bot reopening on its last tab | 0.19-0.70.2 | **N/A or Partial** | A web app. About shows versions, and there's a version-skew banner (`apps/bot-web/src/app/shell/VersionSkewBanner.tsx`); no `openbots update` and no "update available" notice |
| Several accounts with Switch account; pick a team at sign-in; sign-out explains what it removes | 0.24, 0.48 | **Different** | Several servers in Settings › Servers, with Use and Forget, one active at a time (`apps/bot-web/src/features/connection/ServerList.tsx`); pairing, not accounts |
| Copy says "Bot", not "Agent", in settings, search and confirmations | 0.19 | **Have** | Every string a person reads says Bot and OpenBots (AGENTS.md "The name") |
| Tag @bot on X to hand a post to your main Bot | launch, docs | **N/A** | X-specific; OpenBots has no channels (README) |

---

## 4. Gap ranking

### 4.1 Ranked

"Super users" means our users: people who already run Claude Code or Codex, keyboard first, on
their own machine. "Parity" means how much the gap makes us feel unlike Grok Bot. "Blocked by"
names an architecture or safety reason; "-" means nothing blocks it. Effort is S (≤1 week),
M (1-3 weeks), L (more), for one builder who knows the repo.

| # | Gap | Super users | Parity | Blocked by | Effort |
|---|---|---|---|---|---|
| 1 | **The away loop**: no reach from the phone (loopback only), no push for a plain reply, no PWA, browser notifications that never fire, no badge | High: approval-first stalls if you can't answer from your phone | High | Our loopback-only control API (by design, and must stay safe); Web Push isn't in T3, so it's ours | M |
| 2 | **No saved approval rules**: every repeat costs a tap; no "Always allow" | High | High | Safety: rules must be exact and narrow; T3's `acceptAlways` means deny on Claude; FOUNDATION.md §11c warns against bare allow rules, so this needs a fresh check | M |
| 3 | **Files in and out**: images only; Bots can't hand a file back; no Library or previews | High | High | `html_render` and `t3_thread_send_attachments` are denied for good reasons; needs our own guarded reader | M |
| 4 | **Routines**: a Bot can't propose one; no one-time reminders, time zones or cron; no event triggers; webhooks can't be created | High | High | T3 schedule kinds (upstream for native ones); public ingress for webhooks | M (L with triggers) |
| 5 | **No browser or computer use** | Medium (they have their own browser, but "work lands in the real tool") | High (Grok's core promise) | **T3 upstream ask 8**; safety (shared profile, loopback) | L |
| 6 | **No Bot-to-Bot work or group chats** | Medium | High | Safety design (cross-thread tools denied); needs our own mediated path | L |
| 7 | **No search across chats, no ⌘F** | High | Medium | - (T3 already serves the RPC) | S |
| 8 | **No connect or reconnect from the chat** | Medium | High | Grants load when a session starts | M |
| 9 | **One chat per Bot**: no side chats, no rename, routine runs bloat the home thread | High (long-context cost, research 07 P13) | Medium | - | M |
| 10 | **Chat polish**: reactions, reply quotes, message actions, link cards, hover times, Show more on replies | Medium | Medium | Private link titles need connectors; favicons from third parties leak browsing | S |
| 11 | No Primary Bot that offers work | Medium | Medium | Cost: the automatic-work cap | S-M |
| 12 | No voice (dictation, read-aloud) | Low (OS dictation works) | Medium | T3 voice is iOS-only; Chrome's speech API sends audio to Google | S-M |
| 13 | Sharing is a file; no links or directory | Medium | Medium | - | S-M |
| 14 | No skills library | Medium | Medium | Safety: the Skill tool is denied (hooks, `allowed-tools`), so it needs another form | S-M |
| 15 | No Bot mailbox or identity | Medium | Medium | Needs a mailbox the user owns, through Executor | M |
| 16 | No in-chat app cards (MCP Apps) | Low | Medium | **T3** (Codex-only rendering) plus our Codex no-connectors rule | M plus upstream |
| 17 | No `openbots update` | Medium | Low | - | S |
| 18 | Whole-block Claude replies (no streaming) | Medium | Medium | **T3 upstream ask 3** | upstream |
| 19 | English only | Low | Medium | Strings are inline | L |
| 20 | Not always on | Medium | High | Architecture: self-hosted (docs: run it on an always-on box) | - |
| 21 | Payments | Low | Medium | Safety: the financial class is off | - |
| 22 | Team Bots, Slack apps, enterprise admin | Low (one owner) | Medium | Design: one owner per install | - |

### 4.2 What stays blocked, and why

- **Architecture: T3 Code.**
  - **The browser:** T3's agent tabs use the user's persistent profile and have no origin
    filter (ask 8).
  - **Streaming text:** the Claude adapter drops `text_delta` (ask 3).
  - **File-change cards don't show the content** (ask 5).
  - **Native schedule kinds** (new ask 10).
  - **MCP Apps for Claude** (new ask 11).

  We don't patch T3 (PLAN principles); we draft asks and build around them.
- **Architecture: local and self-hosted.**
  - **No always-on cloud computer.** Bots work while your machine runs.
  - **No vendor OAuth broker.** Executor needs your own OAuth clients for some apps
    (research 03).
  - **Webhooks need ingress:** T3 Connect or a tunnel.
- **Architecture: subscriptions.**
  - **Proactivity and event triggers spend your Claude window.** That is why the 48-run cap
    exists and why proactive features must be opt-in and quiet by default.
  - **Codex Bots have no connectors** until a key broker or a verified deny-read exists.
- **Safety, and staying that way in v1.x:**
  - **"Disable drafts" and "send directly".** Drafts always ask.
  - **Bots that schedule, rename or recreate themselves.** Bots may propose; the owner taps.
  - **Claude skills.** Hooks run outside the sandbox and `allowed-tools` pre-approve calls.
  - **Payments.** The financial class is off.
  - **A model reviewer in place of cards.** The CLI enforces; a reviewer may only ever add
    asks.
  - **A shared browser or shared sign-ins across Bots.**
- **Design: one owner per install.** Team Bots, Slack apps per Bot, admin dashboards, Group
  Access and multi-account switching are not our product.

---

## 5. Plan: the top 10 after the MVP

Order: what unblocks the core loop first (ask → work → approve → result), then findability,
then breadth. Items 5 and 10 are small enough to run beside 1-4. Every item builds on T3 without
editing it, except where marked **T3 upstream**; connectors stay in Executor; nothing acts
without a card; the sandbox stays required.

| # | Build | Approach (one line) | Closes (Grok versions) | Effort | T3 change? |
|---|---|---|---|---|---|
| 1 | **The phone loop** | An installable PWA (manifest and service worker on bot-web's origin) with Web Push sent by the launcher (VAPID keys in `<state>/notifications/`, ntfy's privacy rules); an opt-in "reply ready" event; skip a push while a paired tab is visible; wire the in-browser notifications Settings already promises plus a tab badge; one supported private remote path (Tailscale Serve to the loopback ports, with the control API accepting exactly that configured origin and Host), documented in the README | 0.29, 0.53, 0.62, 0.65, 0.66; native apps; dock badge | M | No |
| 2 | **Narrow saved rules** | "Always allow" writes *our* rule through the launcher, never T3's `acceptAlways`. Allowed rule types: an exact sandboxed command, file edits under one Bot-folder subpath (never persona or protected files), WebFetch for one host, and for drafts only "this known destination" as a one-tap card. A Rules page (Settings and per Bot) lists each rule with the card it came from and Revoke; expired cards offer "Allow next time". Re-check FOUNDATION.md §11c and prove it with `verify:bots-offline` before shipping. Codex stays Allow once | 0.59, 0.67, 0.68.0, 0.70.2 | M | No |
| 3 | **Files in and out** | Any file up to 25 MB lands in the Bot folder's `inbox/` through a launcher upload route with the memory route's guards (no symlinks, single link, atomic, 0600), and the message names the path; Bots deliver into `out/` and link relative paths, which the chat renders as file cards; a Files tab (Today, This week, Older) previews Markdown, CSV as a table, images with zoom, PDF in the browser's viewer, and HTML in a sandboxed iframe with no network | 0.21, 0.25, 0.31, 0.49, 0.53, 0.56, 0.61, 0.62, 0.70.2 | M | No (`html_render` stays denied) |
| 4 | **Routines you can ask for** | The persona's "you can't schedule" rule becomes "propose": the Bot replies with a structured routine proposal (a fenced block bot-kit parses; no new tool, no new power); the chat shows a card with the schedule in words, the next three runs, runs per day against the cap, and where results land; Create runs `t3.routines.upsert` from bot-web. Add one-time reminders and per-routine time zones in the launcher (a `fixed_time` task the limits worker disables after it fires, re-timed across DST), webhook routines in the dialog (T3 takes HMAC and `{{body}}` already), and GitHub, Linear and Sentry presets as signed webhooks, with the ingress caveat stated | 0.17, 0.21, 0.25, 0.27, 0.31, 0.36, 0.56, 0.70.2 | M | Optional: **upstream ask 10** for native `at`, cron and `timeZone` |
| 5 | **Search** | An adapter slice over T3's `orchestration.searchThreads` (2-200 characters, up to 50 matches with snippets), mapped to Bots by project; ⌘K gets a Messages group (a quoted query means messages only) plus memory-file and routine hits; ⌘F in a chat searches the loaded window and pages back with `loadEarlier` | 0.26, 0.30, 0.49, 0.54, 0.68.0, 0.70.2 | S | No |
| 6 | **Connect from the chat** | When a Bot needs an app it lacks, it emits an app-request block (app, classes, why); the card asks "Give Expense Manager read access to Gmail?", opens the grant editor inline (Executor's own sign-in page when there's no account), saves through the launcher, restarts the quiet session (grants load at session start) and queues "continue"; a reconnect card when connectors-mcp sees an auth failure. Read-only by default; acting classes still need the sandbox | 0.49, 0.62, 0.68.1, 0.70.2 | M | No |
| 7 | **Side chats** | "New chat with <Bot>" starts another Supervised T3 thread in the Bot's project (the same persona, memory and grants, all per folder), listed under the Bot with rename and archive; a routine may run in a fresh `isolated` thread (the delivery type is reserved) and drop a result chip into the home chat, which cuts long-context cost (research 07 M4, M17) | 0.36, 0.46 | M | No |
| 8 | **Handoffs, then Rooms** | A Bot asks to hand work to another Bot with a handoff block; the launcher delivers it through its own T3 session as a labelled message in the target's home thread (T3's `t3_thread_send` stays denied), with a hop limit and a daily cap counted against both Bots; the first handoff between a pair needs the owner's tap ("Always allow A → B" is a rule from item 2); the reply comes back the same way. Then Rooms on research 15's `RoomSpec`/`RoomState`: handoff not mention, silence unless there's something new, `roomSendNeedsOwnerTap` | 0.34, 0.45, 0.56; group chats and handoffs (docs) | L | No |
| 9 | **A browser per Bot** | Preferred: once T3 can force agent tabs into an ephemeral per-thread context with a loopback and origin denylist, move `preview_*` from deny to ask and switch on the Computer page that's already built (Watching, Take control); the user signs in on their own screen. Fallback: a launcher-run Chromium per Bot (its own profile under the state dir, private and loopback addresses refused) behind a pinned MCP server where each new origin and each form submit asks; it needs a dependency OK | 0.20-0.70.2 computer items | L | **Yes: upstream ask 8** (or the fallback) |
| 10 | **Chat polish** | Message actions (copy, link, download); reply to a message (a quote in the next prompt); reactions as local acknowledgements, never sent as instructions; hover times on both sides; Show more on long replies; Delete on a failed send; a bubble-tint switch; one working rule to acknowledge before long work; no third-party favicon fetches; PR and issue titles only through granted connectors | 0.44, 0.57, 0.60, 0.62, 0.64, 0.68.1, 0.70.2 | S | No |

**Next, after the ten:**
- **A Primary Bot that offers work.** A star in BotState, plus an opt-in, read-only daily
  "what can I take off your plate" run over granted reads. Its proposals arrive as question
  cards, and it ends with `NO_REPLY` when there's nothing. Within the cap.
- **Voice.** Browser dictation where it runs on the device, read-aloud through
  `speechSynthesis`, and the placeholder replaced. Chrome's speech recognition is labelled,
  because it sends audio to Google.
- **Share by link and a community directory.** The reserved `url` import source, with
  signatures verified.
- **Playbooks instead of skills.** Plain Markdown how-tos in the Bot folder, saved from a chat
  through a file-change card, with `/` inserting a reference. Never Claude skills.
- **A Bot mailbox.** An address the user creates, connected through Executor and granted to one
  Bot. Inbound mail through a routine with a zero-token precheck.
- **`openbots update`** and an "update available" notice.
- **In-chat app cards** once T3 renders MCP Apps for Claude.

**Upstream asks to draft** (FOUNDATION.md "Upstream asks"; not filed until the user agrees):
- the existing ones: 3 (streaming), 5 (file-change content) and 8 (isolated agent tabs);
- **new, 10: schedule kinds.** An `at` (one-shot) schedule, cron or RRULE, and a per-task IANA
  `timeZone` (today `fixed_time` is server-local: `packages/contracts/src/scheduledTask.ts:42-56`);
- **new, 11: MCP Apps in Claude sessions.** Today only `CodexAdapterV2.ts` uses
  `apps/server/src/mcpApps/`.

---

## 6. Where OpenBots already beats Grok Bot

Worth leading with at launch, each with the evidence on both sides. Keep the README's "don't
claim" list: not "isolated", not "tamper-proof", not "always on", and no exact per-Bot cost.

1. **Approvals the CLI enforces, not a model's judgment.**
   - **Grok:** "Auto Review is model-based and should complement, not replace, least privilege"
     (approvals doc). It "does not review every side effect, such as memory writes and most
     settings changes" (security doc). Drafts can be switched off (0.64).
   - **OpenBots:** every write, send and delete is a card from Claude Code's permission rules.
     A Bot can't answer its own cards (`t3_pending_request_respond` is denied), and drafts
     always ask.
2. **Connectors scoped per Bot.**
   - **Grok:** "Installed connectors are account-wide", one shared computer, and "do not use
     separate Bots as a security boundary" (computer-and-apps and approvals docs).
   - **OpenBots:** per-Bot grants by class, a "Can access" line on every Bot, tokens only in
     Executor, and acting grants refused without the sandbox.
3. **Draft destinations that fail closed.**
   - **Grok:** "asks which address" (0.70.2) and "asks before sharing bank data" (0.70.2),
     both judged by the model, after the widely reported CFO-in-Slack incident (research 01
     §6.6).
   - **OpenBots:** the card resolves every destination-bearing value, flags new, external and
     look-alike ones, and keeps Send disabled until the user has read anything it can't account
     for.
4. **Memory you can see.**
   - **Grok:** outside Team Bots, one changelog item in 464, and no viewer.
   - **OpenBots:** plain files, a Memory page with edit, search and "learned today", and a
     "Memory updated" chip on each write.
5. **An audit log for individuals, free.**
   - **Grok:** Audit Logs and Action Recording are Enterprise features (0.30, 0.40, 0.57, 0.58).
   - **OpenBots:** a per-Bot, hash-chained connector log, written before each acting call and
     verified against launcher heads. Be honest: the same Unix user can rewrite it.
6. **Honest routines and a cap on automatic work.**
   - **Grok:** eight releases of "silent Bot" fixes, and usage is its #1 complaint
     (research 07 P1, P3).
   - **OpenBots:**
     - Missed, Overdue, quiet, Failed and Plan limit markers;
     - a plan-limit notice that is never shown as the answer;
     - 48 automatic runs per Bot per day, with Keep paused / Raise and resume;
     - the owner's messages are never blocked.
7. **Your plan, your model.**
   - **Grok:** "there is no model picker" (settings doc). It needs a paid Cursor or SuperGrok
     plan, or Premium ($30) and above on The X Subscription, whose $8 Plus tier excludes it (X
     Subscription doc). Bot usage comes from a pool shared with Grok and Cursor.
   - **OpenBots:** Claude or Codex per Bot, on a login you already have.
8. **Bots are folders you own, and sharing is safe by default.**
   - **Grok:** "Remove API keys, internal URLs, customer data… before you share" is the user's
     job (bots doc).
   - **OpenBots:** export strips memory and refuses secrets. Import lints the bundle, previews
     it, checks its integrity, pauses its routines and grants nothing.
9. **Your machine, your network.**
   - **Grok:** computers run in the US on shared datacenter IPs, data storage is required, and
     egress through your desktop is a setting (0.50; security FAQ).
   - **OpenBots:** a residential IP, your local and tailnet services, no vendor account to
     suspend, and no telemetry.
10. **Pushes that say little.**
    - **OpenBots:** the launcher sends them, not the Bot. A push carries a summary or only a
      title, never message text, arguments or file names. Quiet hours and a per-hour limit are
      built in.

---

## Appendix A. Release index

Every release on the changelog page, with xAI's title and how many items each section lists.

| Version | Date | Title (xAI's) | New | Improved | Fixed | Teams / Enterprise items |
|---|---|---|---|---|---|---|
| 0.70.2 | Oct 11 | Bot email addresses, X search, and in-chat apps | 14 | 22 | 31 | 1 Teams |
| 0.68.1 | Oct 7 | Slide decks and Bot-colored chats | 5 | 4 | 7 | 2 Teams |
| 0.68.0 | Oct 5 | New languages and computer removal | 4 | 6 | 5 | 1 Teams |
| 0.67.0 | Oct 2 | Connect Apps and new working status | 0 | 6 | 9 | 2 Teams |
| 0.66.0 | Oct 2 | Proactivity, primary Bot and more reliable updates | 1 | 1 | 3 | 1 Teams |
| 0.65.0 | Sep 30 | Team Bot voice chat and automatic updates | 1 | 3 | 1 | 2 Teams |
| 0.64.0 | Sep 30 | Team Bot managers and refreshed avatars | 2 | 3 | 0 | 1 Teams |
| 0.63.0 | Sep 29 | Slack approvals and faster browsing | 2 | 4 | 8 | 4 Teams |
| 0.62.0 | Sep 28 | Quotes, lists, and spell check | 4 | 4 | 7 | 3 Teams |
| 0.61.0 | Sep 26 | Team Bots | 10 | 0 | 1 | 10 Teams |
| 0.60.0 | Sep 26 | Outlook drafts and more reliable replies | 1 | 3 | 6 | - |
| 0.59.0 | Sep 25 | Team Secrets and a centered layout | 2 | 4 | 5 | 1 Enterprise |
| 0.58.0 | Sep 22 | New languages, sidebar, and accessibility | 2 | 4 | 8 | 2 Enterprise |
| 0.57.0 | Sep 18 | Projects and richer link previews | 1 | 6 | 4 | 1 Enterprise |
| 0.56.0 | Sep 17 | GitHub, spreadsheets, and clearer approvals | 0 | 4 | 5 | 1 Enterprise |
| 0.55.0 | Sep 16 | Setup Checklist and form filling | 0 | 2 | 3 | 1 Teams |
| 0.54.0 | Sep 16 | Search, HEIC photos, and 1Password | 1 | 2 | 4 | 1 Enterprise |
| 0.53.0 | Sep 15 | 1Password, file uploads, and time zones | 2 | 2 | 5 | - |
| 0.52.0 | Sep 15 | GitHub connection and routine pausing | 1 | 2 | 6 | - |
| 0.51.0 | Sep 14 | First Bot setup, routines, and scrolling | 3 | 1 | 3 | - |
| 0.50.0 | Sep 11 | Route web traffic through your computer | 1 | 0 | 1 | - |
| 0.49.0 | Sep 11 | Repository access, search, and file links | 2 | 4 | 3 | 1 Teams |
| 0.48.0 | Sep 9 | Multiple accounts and a new Marketplace | 3 | 2 | 2 | 1 Enterprise |
| 0.46.0 | Sep 9 | Usage & Billing and chat renaming | 1 | 1 | 5 | - |
| 0.45.0 | Sep 8 | Email and Slack drafts, and admin Auto-review | 2 | 1 | 4 | 1 Enterprise |
| 0.44.0 | Sep 6 | Chat forms, timestamps, and AutoFill | 3 | 2 | 4 | - |
| 0.41.0 | Sep 4 | Bots in the Marketplace and plugin setup | 2 | 2 | 3 | 1 Enterprise |
| 0.40.0 | Sep 3 | Enterprise access, languages, and Support menu | 3 | 3 | 0 | 2 Enterprise |
| 0.39.0 | Sep 3 | Vietnamese, Indonesian, and greetings | 1 | 4 | 4 | - |
| 0.38.0 | Sep 3 | Group Access and sidebar names | 0 | 1 | 1 | 1 Enterprise |
| 0.37.0 | Sep 3 | Setup choices, sharing menu, and follow-ups | 2 | 1 | 7 | 1 Enterprise |
| 0.36.0 | Sep 2 | Copy links, routine chats, and Always allow | 1 | 1 | 2 | - |
| 0.35.0 | Sep 2 | Longer tasks, purchases, and shared Bots | 0 | 2 | 3 | 1 Teams |
| 0.34.0 | Sep 1 | Pull request previews and Bots in sections | 2 | 1 | 3 | - |
| 0.33.0 | Sep 1 | Group Access, team trials, and Link cards | 3 | 0 | 5 | 2 Enterprise |
| 0.32.0 | Sep 1 | International typing and team setup | 0 | 1 | 1 | 1 Teams |
| 0.31.0 | Sep 1 | Onboarding, team invites, and HTML previews | 6 | 2 | 4 | 2 Teams |
| 0.30.0 | Aug 28 | Template sharing, Link purchases, and languages | 8 | 2 | 2 | 1 Teams, 2 Enterprise |
| 0.29.0 | Aug 27 | Computers in Settings and phone replies | 2 | 1 | 1 | - |
| 0.28.0 | Aug 26 | Russian, Turkish, Italian, and Swedish | 1 | 1 | 1 | - |
| 0.27.0 | Aug 25 | Pro and SuperGrok access, and webhook data | 1 | 2 | 1 | 1 Teams |
| 0.26.0 | Aug 25 | App menu, right-to-left typing, and updates | 1 | 3 | 3 | - |
| 0.25.0 | Aug 25 | Multi-select questions and on-demand limits | 5 | 2 | 5 | - |
| 0.24.0 | Aug 21 | Setting links, team sign-in, and voice input | 4 | 2 | 3 | - |
| 0.22.0 | Aug 20 | Team setup and translation fixes | 0 | 0 | 2 | 1 Teams |
| 0.21.0 | Aug 19 | App languages, emoji, and webhook routines | 6 | 3 | 3 | 2 Enterprise |
| 0.20.0 | Aug 14 | Dictation, formatting, and clearer errors | 2 | 3 | 1 | - |
| 0.19.0 | Aug 14 | Manage Plan, scrolling, and Bot naming | 4 | 4 | 3 | - |
| 0.18.0 | Aug 12 | Cancel Trial in Usage & Billing | 1 | 0 | 0 | - |
| 0.17.0 | Aug 12 | More routine triggers and pull request links | 1 | 3 | 5 | 1 Teams |

## Appendix B. Sources

All accessed 2026-10-16.

- **Changelog:** https://x.ai/changelog/bot (curl; WebFetch 403) and
  https://x.ai/changelog/bot/rss.xml.
- **Help Center** (`.md` through https://docs.x.ai/llms.txt): `docs.x.ai/grok-bot/` overview,
  get-started, use-cases, mobile, bots, team-bots, chat-and-collaboration, tag-on-x,
  files-and-results, computer-and-apps, skills-routines-and-automations,
  settings-and-notifications, approvals-security-and-privacy, teams-and-enterprises,
  deployment, identity-and-access, private-networks, proxies, computers, security, security-faq,
  troubleshooting, faq; `docs.x.ai/x-subscription/` grok-bot, grok-bot-sign-in.
- **News** (`https://x.ai/news/<slug>`): introducing-grok-bot, designing-grok-bot,
  grok-bot-more-plans, grok-bot-and-x, grok-bot-for-enterprise, team-bots, x-subscription,
  grok-bot-customer-support, grok-bot-procurement, grok-connectors, grok-plugin-marketplace,
  grok-skills, agent-dashboard.
- **Earlier research:** 01, 02, 05 (§11 gap matrix), 07 (§6 moves), 12, 15, 16 (§5-6);
  `docs/launch/comparison.md`; `docs/build/PLAN.md`; `docs/build/FOUNDATION.md` "Upstream
  asks".
- **T3 at the pin:** `vendor/t3code/packages/contracts/src/scheduledTask.ts`,
  `packages/contracts/src/threadSearch.ts`, `apps/server/src/mcpApps/`,
  `docs/internals/voice-input.md`.
