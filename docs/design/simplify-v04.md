# Simplify v0.4: fewer things on screen, the same safety

> **2026-11-09:** Built in v0.4 (`docs/build/v04-plan.md`). Two of its premises no longer hold.
> Bots don't all ask before they act: each Bot has a permission level, and the default runs edits
> in the Bot's folder without a card (`permissions-v07.md`, `docs/build/v07-plan.md`). The Bots
> have no sign-in of their own: they use the owner's Claude Code login (`docs/guide/install.md`).

Status: proposal, not built. Date: 2026-10-17. Scope: `apps/bot-web` and `packages/bot-ui` (plus two
launcher touches in §4).

**The brief.** The owner says "the product feels too cluttered" and asks us to "draw inspiration
from the T3 Code web UI". The owner's rule for this work: *the first question for every change is
what we can reuse from T3 Code.* Every change below names the T3 `apps/web` piece to copy (with
`npm run sync-ui`), port, or follow as a pattern. §2.3 lists the OpenBots UI that duplicates
something T3 already has.

**Inputs.**
- The design skills in `.claude/skills`: `emil-design-eng`, `apple-design`, `mobile-native`, `break-ui`.
- Screenshots: `docs/showcase/*.png`, `~/opne-bots-dev/qa/v0.2-final/shots/` (128 shots) and
  `/tmp/v03-polish-shots/` (handoffs, hold-tap, side chats).
- The original mockup, `docs/hld/mockup*.png`.
- Our source, and T3's source in `vendor/t3code/apps/web/src` (written as `$W` below).
- Context from docs/research 19–21 and `docs/design/install-v04.md`:
  - The install target is `npx openbots`, ending on a URL and a QR code.
  - Claude replies don't stream (upstream T3 #17270); Codex streams a paragraph at a time.
  - Mausbot's demo is clean, but its real app is crowded.

---

## 0. TL;DR

1. **The phone is already close to right. Desktop, setup and settings are where the clutter is.**
   - The phone home has 15 elements. The desktop chat with an approval card has about 70.
   - Desktop shows three columns on every page, even on Get ready, New Bot, Settings and Home, where
     the right column only repeats the server's address and version.
2. **Five sources of clutter**, in order of weight:
   - **Plumbing in the UI:** "Bots provider instance", "Launcher control API", "Server version
     0.0.46-nightly…", "Built-in providers", "MCP servers", "N projects · M chats", the server card.
   - **Features that aren't there yet:** Computer ("Not available yet") in the header, the details
     pane and its own page; the mic ("Voice coming soon"); "tokens not reported".
   - **Explainer text in place of design:** "Start another chat for a separate topic…",
     "On · push isn't set up yet, set up push in Settings", "0 of 48 automatic runs today",
     "The server doesn't send the file's new content…", "Asked because this Bot runs Supervised".
   - **Duplicate entry points:**
     - theme: 4 places
     - readiness: 5 places
     - "Supervised": 3 places
     - per-Bot push: 2 places
     - rules: 2 places
     - shortcuts: 2 places
     - search: 2 places on the phone home
   - **Controls that can't change anything:** the composer's "Ask first" menu (3 of its 4 modes are
     disabled for Bots), and a mic button that does nothing.
3. **T3's answer is "two regions at rest, everything else one icon away".** Concretely:
   - A list and a chat. The side panel opens on demand.
   - One decision at a time, docked above the composer, with two visible buttons and a "⋯" menu.
   - Each finished turn folds into one "Worked for" line.
   - Status shown as a word, not a dot.
   - Settings in folded groups.
4. **Target: three primary surfaces.** Roster, Chat, and the Bot panel (closed by default). Settings
   and Setup are secondary.
   - First run goes from about 17 steps with three terminal round trips to **6 steps**. The
     terminal part follows `install-v04.md`.
5. **Ten changes, ranked by impact over effort (§5).** The first four are small and remove about
   half of the desktop chat's chrome.
6. **Safety cues stay, and two get stronger (§6).** A pending decision can no longer scroll away.
   "Always allow" names its exact scope in its own label.

### Element counts, before and after

Counted by hand on the named screenshot. I counted each visible control, label, badge, dot,
heading and helper line, but not message or form content. Expect ±10%.

| Screen | Screenshot | Before | After |
| --- | --- | ---: | ---: |
| Home + roster, desktop, nothing selected | `v03/handoffs/20-roster-handoff-waits-1440-dark` | 31 | 12 |
| Phone home | `showcase/phone-home-390-dark` | 15 | 14 |
| Chat, desktop, approval pending | `showcase/web-chat-approval-1440-dark` | ~70 | ~33 |
| Chat, phone, approval pending | `showcase/phone-chat-approval-390-dark` | 19 | 12 |
| Details pane (Bot panel), full scroll | `showcase/details-routines`, `qa/045` | ~49 | ~19 |
| Create a Bot from a template | `qa/004`, `qa/144` | ~60 | ~10 (one tap if not customising) |
| Settings | `qa/037`, `063`, `114` | ~75 on one page, 13 sections | ≤10 per section, 6 sections |
| Get ready | `qa/140` | ~55 | ~8 (and only when something is wrong) |
| Approval card | `showcase/approval-card` | 11 | 6 |
| Handoff card | `showcase/handoff-01-card` | 12 | 9 |
| Routine proposal card | `qa/049` | 11 | 7 |
| Connect-app card | `showcase/connect-01b` | 10 | 6 |
| Phone Bot sheet | `qa/029`, `v03/side-chats/09` | ~40 | ~19 |
| Phone message sheet (your message) | `qa/026` | 13 | 7 |
| Phone account sheet | `qa/069` | 10 | 6 |

---

## 1. Clutter inventory, screen by screen

Verdicts:
- **Keep**: leave it.
- **Hide**: progressive disclosure. It shows when it's relevant, on hover or focus, or one level
  deeper.
- **Merge**: fold it into another element.
- **Cut**: remove it from the UI. The capability stays reachable from the palette or Settings
  where noted.

Paths: `W` = `apps/bot-web/src`, `UI` = `packages/bot-ui/src`, `KIT` = `packages/bot-kit/src`.

### 1.1 Home and roster

**Desktop sidebar and the Home page (`W/app/shell/Sidebar.tsx`, `W/features/roster/RosterSection.tsx`,
`W/features/home/HomePage.tsx`)**

| Item | Verdict | Why |
| --- | --- | --- |
| OpenBots brand link | Keep | It's the way home. |
| New Bot icon (`W/features/bots/register.tsx:53-61`) | Keep | The main way to create. |
| Search icon (`W/app/shell/Toolbar.tsx:98-102`) | Keep | Opens the palette. Its tooltip names ⌘K. |
| Default section heading "Bots" | Hide | Show section headings only once the user has made sections. T3 shows its "Pinned"/"Active" labels only while you drag (`$W/components/Sidebar.tsx:755-792`). |
| User sections (Daily, Personal, Work) | Keep | Organisation the user chose. |
| Row: avatar, name, one-line status | Keep | The core of the roster. |
| Row status dot, 7px, colour only (`W/features/roster/parts.tsx:33`) | Merge → status word | Colour alone isn't accessible. The phone already uses words ("Approval", "Working"; `KIT/roster/status.ts:149-160`), and so does T3 (`$W/components/Sidebar.tsx:1296-1352`). Keep the small dot only for "unread". |
| Tag chip ("Priority", "Offsite") | Keep | The user sets it; it's opt-in. |
| Hover Pin and "⋯" (`RosterSection.tsx:299-332`) | Keep (hover) | Already progressive. With the word in place they share its slot, as T3 does (`$W/components/Sidebar.tsx:2013-2148`). |
| "Hidden Bots N ›" footer row (`W/features/bots/HiddenBots.tsx:13-31`) | Hide | Show it only when N > 0. It's also in the palette and the account menu. |
| "Connect apps" footer row (`W/features/account/AccountPanel.tsx:271-308`) | Hide | A footer row only while an app needs attention (it has the amber count). Otherwise reach it from the Bot panel and the account menu. |
| Account row: host avatar, health dot, host name, plan line ("No plan meter") | Merge | One row: avatar and name. Show the dot only when unhealthy and the plan line only when a plan is reported. |
| Sun/moon theme button | Cut here | The theme is in 3 other places (Settings, account menu, ⌘⇧L). Use the slot for a Settings gear, as T3's footer does (`$W/components/sidebar/SidebarChrome.tsx:171-250`). |
| Home: "Home" title plus details toggle | Merge | No details toggle on routes that aren't a Bot's. |
| Home: "Connected to host" card and "N projects · M chats" | Cut | Plumbing. "Projects" is the server's word, not ours. The account dot already shows health. |
| Home: "Finish setting up · 6 of 10 ready · 4 need you" card | Merge → one banner | Shown only while something blocks Bots from running. |
| Home: plan usage line | Hide | It's in the account menu, which already warns at 80%. |
| Home: "Press Ctrl+K for commands." | Hide | Put it in the search tooltip and the `?` sheet. |
| Right column "Server" card: Connected, Server, URL, Server version, Built for (`W/features/connection/register.ts:23`) | Cut | It shows on every page that isn't a Bot's. Those facts belong in Settings › Advanced › Servers. |

Before 31, after 12.

**Phone home (`RosterSection.tsx:351-543`, `Toolbar.tsx:103-117`)**

| Item | Verdict | Why |
| --- | --- | --- |
| Account avatar with health dot | Keep | |
| Search icon button | Cut | It duplicates the "Search Bots and messages" field below it (`W/features/search/PhoneSearchEntry.tsx:43-61`). |
| "+" New Bot | Keep | |
| Search field | Keep | |
| Pinned grid: big avatars and names | Keep | The best surface in the app. Desktop should learn from it. |
| Badge plus status word under a pin ("Approval") | Keep | A safety cue that doesn't rely on colour. |
| Recent rows: avatar, name, tag, status word or time, unread dot | Keep | |
| Handoffs paused note | Keep (conditional) | Safety (§6). |

Before 15, after 14.

### 1.2 Chat

**Header (`W/features/chat/ChatView.tsx:726-781`; phone `:642-724`)**

| Item | Verdict | Why |
| --- | --- | --- |
| Avatar and name (toggles the details pane) | Keep | |
| "Can access" line ("No apps") | Merge → "Asks first · No apps" | One line that says what this Bot can do, in every chat. A tap opens the Bot panel at "What it can do". |
| Monitor icon, dot and Idle/Working/Needs you, linking to the Computer page (`ChatView.tsx:129-166`) | Cut the icon and the link; keep the word only for Working and Needs you | Computer is "Not available yet". "Idle" is noise: at rest T3 shows nothing. |
| Details toggle | Keep | It's the Bot panel toggle. |

**Feed (`W/features/chat/Feed.tsx`, `UI/chat/FeedRows.tsx`, rows derived in `KIT/chat/feed.ts`)**

| Item | Verdict | Why |
| --- | --- | --- |
| Day caption ("Today") | Keep | |
| Bot name and time above each reply | Keep | With several Bots, who said it matters. This is where we differ from T3 on purpose (§2.2). |
| "Worked for Xs ›" | Keep, and it absorbs the next rows | T3's turn fold (`$W/components/chat/MessagesTimeline.logic.ts:1006-1199`). |
| "Allowed once · Edit USER.md", "Memory updated USER.md", "You answered · …", "The server restarted and picked this up again" | Merge into the turn's fold | These are steps of a turn you already saw. |
| "Getting to know you" chip | Cut | The intro message says it. |
| "Created routine X" chip | Keep | Something now exists that will run later. |
| "Allowed by rule …", "Sent by your rule (A → B)", "Denied", "Answered elsewhere first · …" (another tab or device answered the card first; the answer used), failures | Keep, never folded | These happened without you, or against you (§6). |
| "Steered", "Sent by another agent", "Sent by the server" labels | Keep | Provenance is a safety cue. |
| Routine-run link line ("Morning brief ran 3 times… Open latest") | Keep | One line. |
| Working row: bobbing avatar, label, timer (`FeedRows.tsx:508-560`) | Keep | Claude replies don't stream (upstream #17270), so this row is the only sign of life. Keep it to one line with the live step label (T3's "Working for 12s", `$W/components/chat/MessagesTimeline.tsx:3791-3829`). |
| Message hover toolbar: time, react, quote, copy, send again, edit (`UI/chat/MessageActions.tsx:83-192`) | Keep on hover; cut "react" on your own messages | Reacting to yourself is noise. |
| "Jump to latest" pill | Keep | |
| Pending decision cards inline in the feed | Move to the dock (change 4) | They scroll away. T3 docks them above the composer. |

**Above the composer (`ChatView.tsx:566-639`)**

Up to ten conditional banners and chips stack here: provider not allowed, model unavailable, Codex
blocked, archived, closed card, restart intro, queue tray, "Edits allowed this session · Revoke",
"rule paused", and "editing". **Merge** them into one banner stack with one banner visible and the
rest peeking behind it (T3's `ComposerBannerStack`). The queue tray stays its own row.

**Composer (`W/features/chat/Composer.tsx`)**

| Item | Verdict | Why |
| --- | --- | --- |
| "+" attach | Keep | |
| Model chip | Keep, restyled as a ghost control | T3's `ComposerControl` (`$W/components/chat/ComposerControl.tsx`). |
| "Ask first" chip, a menu of 4 modes with 3 disabled for Bots (`Composer.tsx:40-45, 595-616`) | Cut (moved to the header line) | A control that can't change anything. The safety cue moves to a place where it can't be mistaken for a setting. |
| "↵ steer · ⌘↵ queue" hint | Keep | It shows only while you type during a run, on wide screens. |
| Mic, "Voice coming soon" (`Composer.tsx:520-531, 617-627`) | Cut | Not built. |
| Send / Stop | Keep | One round button that changes role (T3's `ComposerPrimaryActions`). |
| Placeholder "Steer Chief of Staff…" while running | Merge | The placeholder stays "Message Chief of Staff". The button and the hint say "steer". |
| Find bar (⌘F) | Keep | It appears only on ⌘F. |

Desktop with an approval pending: before ~70, after ~33 (Bot panel closed). Phone: before 19,
after 12.

### 1.3 Details pane, which becomes the Bot panel

Registered sections (`W/features/details/register.tsx:83-88`, plus connectors, files and connection):
Profile 20, Chats 25, Computer and usage 30, Routines 40, Memory 50, Apps 60, Files 60, Rules 70,
and Server 90 when no Bot is selected. Today it opens by default on every desktop page
(`W/app/shell/AppShell.tsx:20-26`, where `readFlag` returns true when unset; `:127-128`).

| Item | Verdict | Why |
| --- | --- | --- |
| Profile: avatar, name, "role · model", description | Keep | |
| Profile: access line (button → Apps) | Merge into "What it can do" | |
| Profile: Edit pencil, hover only (`IdentitySection.tsx:46`) | Keep, always visible | Hover-only Edit is invisible on touch tablets (`docs/design/motion/MOBILE.md` #2). |
| Chats: heading, "+", Home chat, side chats, routine-run groups, hint text, Archived fold (`ChatsSection.tsx:302-491`) | Move to the sidebar (desktop) and the top of the sheet (phone); cut the hint text | Chats are navigation. T3 lists threads in the sidebar, not in a details card. |
| Computer row ("Not available yet") | Cut | Not built. |
| Usage this week row, with an 8-metric popover | Merge → one quiet line at the panel's foot ("This week: 6.1k tokens · 3 runs ›") | You need it weekly, not at every glance. The README promises per-Bot counts; one line keeps that promise. |
| Notifications row, switch and "set up push in Settings" link | Cut here | It duplicates Settings' per-Bot push switch. Settings › Notifications, plus "Mute pushes" in the panel's "⋯", replaces it. |
| Routines: rows, markers, digest, limit card, missed card | Keep | Attention items. |
| Routines: "0 of 48 automatic runs today" | Hide | Show it from 75% of the cap. The limit card already handles 100%. |
| Routines: time-zone label | Hide | Show it only when it differs from the browser's zone. |
| Memory: "View all" and featured entries | Keep 2 entries | |
| Apps: grants, Connect apps, "Recent activity" (5 calls), Full log, Manage apps (`W/features/connectors/AppsDetails.tsx:36-190`) | Merge into "What it can do"; hide recent activity | The activity list lives on the Apps page. |
| Files: "From Bot" (3), "You sent" (3), "View all" | Merge → one "Files · N ›" row | |
| Rules: rows of monospace text, Revoke and Resume (`RulesSection.tsx:93-181`) | Merge → "Always-allow rules: N ›" in "What it can do" | The list it opens keeps Revoke one click away. |
| Server section on pages without a Bot | Cut | See §1.1. |

Before ~49, after ~19.

### 1.4 Bot settings: create and edit (`W/features/bots/NewBotPage.tsx`, `BotForm.tsx`, `EditBotPage.tsx`)

| Item | Verdict | Why |
| --- | --- | --- |
| Template gallery: 4 tiles and Start blank | Keep | Outcome-framed, as doc 19 §6.3 #5 asks. |
| Key hints 1–4 and B on the tiles | Hide | Show them in the tooltip and the `?` sheet. |
| "Have a file? I imports an .openbots.json" | Cut | It duplicates the header's Import. |
| Name, What it does | Keep | |
| Role field with its helper | Hide (under "More options") | |
| Avatar: 9 shapes and 10 colours always shown (19 controls) | Merge → one avatar button that opens the picker | |
| Persona: Operating rules (AGENTS.md), Soul (SOUL.md), "Read-only to the Bot" | Hide (under "More options") | Power users. The note stays with the fields. |
| Provider select | Hide | Show it only when more than one provider is ready. |
| Model select with cost hints | Keep | |
| Model note and "Its routines run on this model too…" | Merge → one line | |
| Locked "Supervised" box | Merge → one line: "Asks before it acts" | §6, one vocabulary. |
| Roster: Section, Tag, Pinned | Hide | The row menu already does all three. |
| "Starts with" and "Works best with" | Keep, as one line | This is what you're getting. |
| First chat: Skip intro | Hide (under "More options") | |
| Edit page: Hide/Show, Duplicate, Export, Delete section | Merge → the header's "⋯" | The row menu has them too. Delete keeps its type-the-name confirm. |

From a template: one tap creates the Bot (change 10). If you choose Customize: before ~60, after ~10.

### 1.5 Settings (`W/features/settings/SettingsPage.tsx:37-51, 146-295`)

Today: 13 anchor chips, then one long page with 32 distinct settings, the shortcut list and a helper
line per section.

| Today | Verdict | Goes to |
| --- | --- | --- |
| New Bots: Default model, Intro chat | Keep | General |
| New Bots: Runtime mode (locked "Supervised", display only) | Cut | A sentence at the top of Safety: "Bots always ask before they act." |
| Routines: time zone | Keep | General |
| Appearance: theme, coloured bubbles | Keep | General |
| Push (ntfy): switch, 4 connection fields, 7 event switches, quiet hours, rate, links, per-Bot list (`PushSettings.tsx:380-517`) | Keep the events and the per-Bot list; hide the ntfy connection under "Use your own ntfy server" | Notifications |
| This device: push switch, "Also when a Bot replies?", Test, device list (`DevicePush.tsx`) | Merge with Push | Notifications |
| Devices: remote access, add a phone, lost a phone, revoke | Keep | Phone |
| Bots runtime: Readiness, sandbox switch, MCP servers, settings.json, Codex (`W/features/onboarding/BotsRuntime.tsx`) | Hide | Advanced. If the sandbox is off, the warning shows in Safety (§6). |
| Rules (`RulesSettings.tsx`) | Keep | Safety |
| Handoffs: Pause, plus 3 daily caps (`HandoffSettings.tsx:108-180`) | Keep Pause; fold the caps under "Limits" | Safety |
| Shortcuts list | Cut | It duplicates the `?` sheet (`W/features/roster/ShortcutSheet.tsx`). |
| Servers (`ServerList.tsx`) | Hide | Advanced |
| Advanced: "Show other chats" | Keep | Advanced |
| About: versions | Keep | About (the footer of Advanced) |

Six sections: **General · Notifications · Phone · Safety · Advanced · About**. Each shows at most
about 10 rows before a fold.

### 1.6 Get ready (`W/features/onboarding/ReadinessPage.tsx:254-376`; checks in `KIT/readiness/index.ts:245-711`)

| Item | Verdict | Why |
| --- | --- | --- |
| Header: "Get ready", "N of M ready · K need you", Re-check, Skip/Done with Esc | Keep the title and Skip; cut Re-check | Re-check becomes automatic: poll while the page is open. |
| Verdict sentence and segmented bar (9–14 segments) | Merge → a 3-step indicator | |
| Server, Server version | Hide | Into "N checks passed ›" and Settings › Advanced › Diagnostics. |
| Built-in providers: Claude and Codex "Off, so nothing here runs on your own ~/.claude" | Cut from first run | Reassurance, not a task. It stays in Diagnostics and the safety guide. |
| Launcher control API | Hide | Diagnostics. |
| Bots provider instance, with "Set up" | Cut as a step | `openbots setup` does it (`install-v04.md` §3.4). |
| Bots login | Keep | The one real step, if setup skipped it. |
| Bash sandbox | Hide when green; keep as a blocking step when red | |
| MCP servers | Hide | Diagnostics. |
| Executor (apps) | Hide | Offered in the chat when a Bot asks for an app (the connect-app card). |
| Codex instance, login, sandbox and approvals | Hide | Settings › Advanced › Codex Bots. |
| Create your first Bot | Keep | Step 3. |
| Push to your phone | Hide | Offered just in time, after the first approval card ("Get a push next time?"). |
| Right column Server card | Cut | |
| Keyboard legend | Cut | |

Before ~55, after ~8. After `npx openbots` it usually never shows.

### 1.7 Approvals and cards

**Approval card (`UI/chat/Cards.tsx:356-491`; buttons `KIT/chat/approvals.ts:24-77`; subtitle `KIT/chat/feed.ts:880-905`)**

| Item | Verdict | Why |
| --- | --- | --- |
| Icon and title ("Change files?") | Keep | As a plain verb label, "Change a file". |
| Subtitle "Asked because this Bot runs Supervised" | Cut when it's the default reason | Bots always ask, and the header says so. Keep the subtitle when it says something: "Asked during a handoff from X", or an app or host. |
| Target: path, command or recipient | Keep, prominent | Middle-truncated, with the full text on tap. |
| "The server doesn't send the file's new content…" | Hide | Under "View full request". |
| Allow once | Keep (primary) | |
| Deny | Keep, visible, outline | §6: never hidden. |
| Allow (edits) this session | Hide (in "⋯") | T3's split (`$W/components/chat/ComposerPendingApprovalActions.tsx:40-116`). |
| Always allow | Hide (in "⋯"), and the label names the scope | "Always allow edits to notes/today.md". |
| Footnote "Always allow saves a rule for exactly …, and nothing else" | Merge | Into the menu item's description, shown with a warning icon as T3 does (`option.warning`). |
| "View full request" | Keep | |
| "Waiting since 9:14 AM" | Hide | Show it after 10 minutes. |
| "Rule saved…", "Allow next time" | Keep | In the one-line outcome after you answer. |

Before 11, after 6.

**Draft card** (an email or a post): keep the destination, subject and body preview. The buttons
become **Send**, **Edit** and "⋯" (Always allow, Discard). The note "No Always allow here…" moves
into the menu.

**Question card (`Cards.tsx:509-680`)**: keep the lettered options. "Something else…" moves into the
main composer, as T3 does ("Type your own answer…",
`$W/components/chat/ComposerPendingUserInputPanel.tsx:186-307`). A single-choice question
advances on tap. The Answer button stays only for multi-select.

**Handoff card (`UI/chat/HandoffCard.tsx:163-294`)**:
- The icon merges into the title.
- Cut the "With this context:" label; a quote block explains itself.
- Merge "Its answer comes back here once you let it." and the trust paragraph into one line:
  "Its answer waits for you here. Inbox Concierge still asks before it acts."
- The buttons become **Send once**, **Don't send**, and "⋯" (Always allow A → B).
- Keep the injection warning ("marker-like text, removed") visible.

Before 12, after 9.

**Routine proposal (`UI/chat/ProposalCard.tsx:49-140`)**:
- Keep the title, then "Weekdays 7:30 AM · asks before it acts", then the prompt.
- Buttons: **Create routine** and **Edit first**.
- Next, Where and Runs go under "Details ›".

Before 11, after 7.

**Connect-app card (`UI/chat/AppRequestCard.tsx:42-100`)**:
- Title: "Scout asks for Gmail · read".
- The quoted reason.
- "Nothing is given until you save."
- **Give Scout Gmail…** and **Open its apps**.
- Cut "Scout has no access to Gmail.", which repeats the title.

Before 10, after 6.

### 1.8 Phone sheets

| Sheet | Verdict |
| --- | --- |
| Bot sheet (`AppShell.tsx:162-185`, same sections as the desktop pane) | The same diet as §1.3. Chats sit at the top, because on a phone the sidebar isn't visible from a chat. ~40 → ~19. |
| Row long-press sheet (`W/features/roster/RowSheet.tsx`): pin, mark read, section, tag, stop, edit, hide | Keep. It's already lean (8). |
| Message long-press sheet (`W/features/chat/MessageRows.tsx:302-372`) | Cut the 6-emoji reaction row on your own messages. **Bug:** in `qa/026` the emoji render as missing-glyph boxes, so ship an emoji font fallback or SVGs. 13 → 7. |
| Account sheet (`W/features/account/AccountEntry.tsx:108-143`) | Show the plan card only when a plan is reported (today it explains "This server reports no plan windows…"), Readiness only while incomplete, and Hidden Bots only when > 0. 10 → 6. |

---

## 2. What T3 Code's web UI does well, and what we reuse

### 2.1 Patterns to adopt

`$W` = `vendor/t3code/apps/web/src`.

| # | Pattern | Where in T3 | Why it's quieter |
| --- | --- | --- | --- |
| P1 | **Two regions at rest.** Sidebar and main. Secondary tools open on demand in one right panel with tabs. On `/settings` the same sidebar slot becomes the settings nav. | `$W/components/AppSidebarLayout.tsx:230-361` (swap at `:342-351`); `$W/rightPanelStore.ts:43-88`; toggles in `$W/components/chat/PanelLayoutControls.tsx:31-132` | At rest: a list, one header line and a composer. |
| P2 | **A one-line header.** A breadcrumb (`Project / Thread`); the title's menu chevron shows on hover. | `$W/components/chat/ChatHeader.tsx:300-441`; `$W/components/WorkspaceBreadcrumb.tsx` | No chips and no status clusters. |
| P3 | **Status is a coloured word in a fixed slot** (Working, Approval, Input, Failed, Done), else a relative time. Hover actions cross-fade into the same slot. Working rows fade to 70%. "No shimmer: a label that animates forever is noise." | `$W/components/Sidebar.tsx:1296-1352, 1600-1604, 2013-2148` | One slot for three jobs, and it doesn't rely on colour. |
| P4 | **Details in a hover card, not in the row.** | `SidebarThreadTooltip`, `$W/components/Sidebar.tsx:434-572` | The row stays two lines. |
| P5 | **Turn folding.** A finished turn hides its tool activity behind "Worked for 2m 13s". Failures and live work stay out. Consecutive tools collapse into one summary ("Ran 2 commands…"). | `$W/components/chat/MessagesTimeline.logic.ts:1006-1199`; `summarizeToolGroup` in `client-runtime/src/work-log/presentation.ts:646`; rows in `$W/components/chat/WorkLog.tsx:84-141` | The feed reads as a conversation, not a log. |
| P6 | **One decision at a time, docked above the composer**, with a warning tint and a `1/N` counter. **Two visible buttons** (Decline, Approve); everything else is behind "⋯", with warnings as icon plus tooltip. | `$W/components/chat/ChatComposer.tsx:6782-6815`; `ComposerPendingApprovalPanel.tsx:11-68`; `ComposerPendingApprovalActions.tsx:40-116` | A fixed place, and it can't scroll away. |
| P7 | **A banner stack.** One banner visible, the others peek 12px behind it, with a priority order. | `$W/components/chat/ComposerBanner.tsx`, `ComposerBannerStack.tsx:32-41` | Ten conditional notices take the space of one. |
| P8 | **The composer is one surface.** Ghost controls, not filled chips. Labels drop to icons, then into "⋯", as width shrinks. One primary button changes role (Send → Stop → Steer/Queue). The placeholder changes with state. | `ComposerSurface.tsx:100-196`; `ComposerControl.tsx`; `CompactComposerControlsMenu.tsx`; `ComposerPrimaryActions.tsx:134-330`; `$W/composerPlaceholder.ts` | Fewer simultaneous controls. |
| P9 | **Folded settings.** Card groups with hairline dividers. A row is a title, one muted line and a control. Folds open with a one-line summary. There's an "Advanced" switch and a "Legacy features" fold. Search opens the right fold. | `$W/components/settings/SettingsGroup.tsx`; `settingsLayout.tsx:463-499`; `FoldedSettingsSection.tsx:39-98`; `SettingsPanels.tsx:2097-2167`; `SettingsSidebarNav.tsx:77-120` | The long tail is one tap deeper, not deleted. |
| P10 | **A three-step, skippable first run.** Connect, Agents, Projects; existing installs skip it. | `$W/components/onboarding/WelcomeWizard.tsx:103-260`; `$W/components/ui/wizard.tsx`; `$W/onboarding/firstRun.logic.ts` | A wizard asks one thing at a time; a checklist asks everything at once. |
| P11 | **Quiet empty states**: one sentence and one action ("Pick a thread to continue"). | `$W/components/NoActiveThreadState.tsx:25`; `NoProjectsHero.tsx:27-45`; `$W/components/ui/empty.tsx` | No dashboards of plumbing. |
| P12 | **Create at once when the choice is obvious**; ask only when there's a real choice. | `$W/components/Sidebar.tsx:5018-5048`; `DraftHeroHeadline.tsx:360-430` | One tap, not a form. |
| P13 | **Visual restraint.** Hierarchy from weight and opacity, not size. Borders over shadows (shadows only on the composer, drags and toasts). Dots only for connection state. | `$W/index.css:167-193, 1087-1190`; `$W/components/ConnectionStatusDot.tsx` | We use 17 distinct font sizes today (13px ×239, 12.5 ×102, 15 ×100, 11.5 ×76…). Go to the 5-step scale in `theme.css`. |

### 2.2 What not to copy

1. **Keyboard-only entry points.** T3 hides multi-project "New thread" behind the palette. Every
   action we offer needs a visible, labelled path; ⌘K is the fast path, never the only one.
2. **The faceless assistant.** T3 drops the author on assistant messages. With several Bots and
   handoffs, the name and avatar above each reply are a safety cue.
3. **Raw developer detail in decisions.** T3's approval shows "Command approval" and a monospace
   command. Keep our plain verbs ("Change a file", "Send an email") with the exact target under
   them.
4. **Text at 7–10px and 30% opacity.** Our phone body is 16px, and the faint tokens stay at AA.
5. **Inbox verbs** (Settle, Snooze, Woke) and drag between sections. Our row menu's Pin, Hide and
   Mark read is enough.
6. **Approvals that block the composer.** T3 disables the field while an approval is open. Ours
   lets you steer while a card waits ("no, do X instead"), and that should stay.

### 2.3 Reuse map, and our duplicates of T3

`npm run sync-ui` has two modes (`scripts/sync-ui.mjs`, `packages/bot-ui/SYNC.md`):
- **copy** works only when every import resolves to a file already in the manifest, or to
  `@t3tools/shared` through the adapter.
- Anything that imports `@t3tools/contracts`, `client-runtime` or app stores has to be
  **adapted** (a hand port, checked by `sync-ui -- accept`).
- `sync-ui add` places files automatically only from `components/ui/`, `lib/`, `hooks/` and
  `components/chat/`. Anything else (`components/settings/`, `components/*.tsx`) needs a manifest
  entry by hand.

I checked the imports of each candidate below.

| Ours today | T3 piece | Mode | Action |
| --- | --- | --- | --- |
| "Worked for" toggle and step list, `UI/chat/FeedRows.tsx:342-470` | `components/chat/WorkLog.tsx`: **already copied to `UI/chat/WorkLog.tsx` and used nowhere** | copy (done) | **Duplicate.** Render the fold with the copy. Take `summarizeToolGroup` from `client-runtime/work-log/presentation.ts` through `packages/t3-adapter`. |
| Approval card, `UI/chat/Cards.tsx:356-491` | `components/chat/ComposerPendingApprovalPanel.tsx`, `ComposerPendingApprovalActions.tsx` | adapted (`@t3tools/contracts` types, `session-logic`) | **Duplicate.** Port as `UI/chat/PendingApproval.tsx` with our labels (`KIT/chat/approvals.ts`). |
| Question card, `Cards.tsx:509-680` | `components/chat/ComposerPendingUserInputPanel.tsx`, `pendingUserInput.ts` | adapted (contracts types) | **Duplicate.** Port it, keeping letters A–C as the keys. |
| Above-composer notices, `ChatView.tsx:566-639` | `components/chat/ComposerBanner.tsx`, `ComposerBannerStack.tsx` | **copy**: `npm run sync-ui -- add components/chat/ComposerBanner.tsx components/chat/ComposerBannerStack.tsx` (imports: utils, button, scroll-area, popover, observeResize, all in the manifest) | **Duplicate** of the stacking idea. Replace. |
| Composer box, `PillButton`, `IconButton`, Send/Stop, `W/features/chat/Composer.tsx:63-100, 478-636` | `ComposerSurface.tsx`, `ComposerControl.tsx` | **copy**: `npm run sync-ui -- add components/chat/ComposerSurface.tsx components/chat/ComposerControl.tsx` | **Duplicate.** Replace the pills. |
| Send/Stop/Steer button | `ComposerPrimaryActions.tsx` | adapted (client-runtime composer-dispatch, settings hooks, morphicons) | Port the role-changing button. |
| Runtime-mode labels, `Composer.tsx:40-45` | `components/chat/runtimeModeConfig.ts` | adapted (one type import) | Bots are locked to the first mode. Take its description ("Ask before commands and file changes.") for the header tooltip; drop the menu. |
| Archived note in a side chat | `components/chat/ThreadStatusLine.tsx` ("one quiet line after the last message") | **copy**: `sync-ui -- add components/chat/ThreadStatusLine.tsx` | Replace the archived banner. |
| Find bar, `W/features/chat/find/*` (824 lines) | `components/chat/ThreadFindBar.tsx`, `threadFind*.ts`, `ThreadFindProvider.tsx` | adapted (contracts types, layout helpers) | **Duplicate.** Low priority: ours works. Swap at the next T3 bump. |
| Details column and tablet drawer, `W/app/shell/AppShell.tsx`, `DetailsPane.tsx` | `components/RightPanelSheet.tsx` (imports `ui/sheet` only), `DiffPanelShell.tsx` (env, utils, skeleton), `PanelLayoutControls.tsx`, `panelAnimations.ts` | **copy** for the first two (manifest entries by hand); adapted for the last two | Take the panel geometry (`w-[42vw] min-w-[360px] max-w-[560px]`) and the presence/exit logic. Keep our `UI/components/drawer.tsx` for the phone sheet: T3 has no drawer. |
| Sidebar frame, `W/app/shell/Sidebar.tsx` | `components/ui/sidebar.tsx` with `sidebarState.ts`, `hooks/useLocalStorage.ts`, `useMediaQuery.ts`, `useResizeDrag.ts`, `components/MorphIcon.tsx` | **copy** as a chain (needs `morphicons`, which is in T3's lockfile; get the orchestrator's OK) | Optional. It brings off-canvas collapse, a resizable rail and a remembered width, for desktop and tablet. The phone keeps our stacked home. |
| Row status dot, `W/features/roster/parts.tsx:33` | Status-slot pattern, `Sidebar.tsx:1296-1352, 2013-2148` | pattern | Replace with words from `KIT/roster/status.ts`. |
| Header breadcrumb in side chats, `ChatView.tsx:726-781` | `components/WorkspaceBreadcrumb.tsx` (imports utils only) | **copy** (manifest entry by hand) | Use it for "Chief of Staff / Lisbon offsite". |
| Settings rows and sections, `W/features/settings/rows.tsx`, `SettingsPage.tsx` | `components/settings/SettingsGroup.tsx`, `components/WorkspacePageContainer.tsx` (copy; manifest entries by hand); `settingsLayout.tsx` row, `FoldedSettingsSection.tsx`, `SettingsSidebarNav.tsx` (adapted) | copy plus adapted | **Duplicate.** Replace. |
| Get ready checklist, `ReadinessPage.tsx` | `components/ui/wizard.tsx` and `components/AnimatedHeight.tsx` | **copy**: `sync-ui -- add components/ui/wizard.tsx`, plus a hand entry for `AnimatedHeight.tsx` (imports `lib/observeResize`, in the manifest) | Rebuild as a 3-step wizard. `WelcomeWizard.tsx` itself is 1,808 lines with Clerk and cloud code: pattern only. |
| Home dashboard, `W/features/home/HomePage.tsx:236-290` | `NoActiveThreadState.tsx` pattern over `components/ui/empty.tsx` (**already copied**, used in 2 places) | pattern plus our copy | Replace it with an empty state. |
| Account health dot, `AccountEntry.tsx` | `components/ConnectionStatusDot.tsx` | adapted (`client-runtime/connection`) | Port at the next touch. |
| `UI/components/collapsible-section-header.tsx` | the same file | copy (done), **used nowhere** | Use it for the Bot panel headings and the Settings folds, or drop it from the manifest. |
| Toasts, `UI/components/toast.tsx` | `components/ui/toast.tsx` imports app stores | adapted (2026-10-20: the thread filter dropped) | **Replaced** with T3's: top-right under the pill. |
| Shortcut list in Settings and the `?` sheet | T3 shows keys in tooltips and a keybindings panel | | **Our own duplicate.** Keep the `?` sheet only. |

---

## 3. Target information architecture

### 3.1 Three primary surfaces

```
  1. ROSTER                 2. CHAT                         3. BOT PANEL (closed by default)
  who needs you             one conversation with one Bot   one Bot: what it can do, routines,
  sidebar | phone home      decisions dock above composer   memory, files, edit   (Ctrl+\, or
  + that Bot's chats        timeline folds by turn          tap the name)         phone: sheet
```

| | Today | Target |
| --- | --- | --- |
| Primary | Sidebar, Home dashboard, Chat, Details pane, and a right column on every page | Roster, Chat, Bot panel |
| Secondary | Settings (13 sections), Get ready, Connect apps, Hidden Bots, Computer | Settings (6 sections, from the account row); Setup (first run or repair only) |
| One level deeper | Memory, Files, Apps, Edit, Import, Export, Duplicate, Delete | The same pages, reached from the Bot panel and the palette, and never from three places at once |
| Cut | | Computer page link (until it ships), Home dashboard, right-column server card, Shortcuts in Settings |

All 27 routes stay. What changes is which ones are on screen at rest.

### 3.2 First-time user and power user

| | A first-time user sees | A power user also gets |
| --- | --- | --- |
| Roster | Their one or two Bots, a status word when one needs them, New Bot, Search | Sections and tags (shown once made), pins, ⌘1–9, ⌥↑/⌥↓, hover actions, Hidden Bots |
| Chat | Messages, "Worked for" lines, one docked decision, "Asks first · No apps", the composer with + / model / Send | Steer/queue hint, ⌘F find, quote, send again, edit, the "⋯" approval options (this session, always allow) |
| Bot panel | Closed. The name opens it. | ⌘\ pins it open (remembered per browser), rules list, usage line, persona files via Edit |
| Settings | General, Notifications, Phone, Safety | Advanced: Bots runtime, MCP opt-in, Servers, Diagnostics, Codex Bots, Show other chats, own ntfy server, handoff limits |
| Setup | Only if something blocks Bots from running | Settings › Advanced › Diagnostics: every check, as today |

The rule behind both columns: **show a thing when it has a value, when it needs the user, or when
the user made it.**
- A section heading appears once you've made a section.
- Hidden Bots appears once you've hidden one.
- The cap line appears at 75%.
- The plan meter appears once a plan reports.

---

## 4. First run: install to the first useful reply

**Today:** about 17 steps, with three trips between terminal and browser (README §Install,
`install-v04.md` §2):

1. clone
2. `npm run setup`
3. `npm run build`
4. `npm run install-cli`
5. `openbots start`
6. open the pairing link
7. Get ready: click Set up
8. in a terminal, run `CLAUDE_CONFIG_DIR=~/.openbots/claude-bots claude`
9. type `/login`, finish, quit
10. click Re-check
11. click Done
12. click Create a Bot
13. pick a template
14. review the long form, then Create Bot
15. on the Apps page, Skip for now
16. answer 3 intro questions
17. type a message and get the reply

**Target: 6 steps.** The terminal part follows `install-v04.md` §3.

| # | The user does | What makes it one step | Reuse |
| --- | --- | --- | --- |
| 1 | `npx openbots` | Setup checks the sandbox (asks before `sudo`), sets the Bots up, runs Claude's sign-in in place, offers always-on and the phone URL, and offers a first Bot, Chief of Staff. Steps 2–9 and 12–14 of today's path fold in here. | T3's provider probes, login commands and QR encoder (`install-v04.md` §1) |
| 2 | Open the printed URL, or scan the QR code | The link pairs this browser once, as today. | Our pairing |
| 3 | (nothing) | The web app opens **straight into Chief of Staff's chat**, not on Get ready. Setup only appears if a check fails, as a 3-step wizard (Connect → Sign Bots in → First Bot) that polls, so there's no Re-check. | `$W/components/ui/wizard.tsx`, `firstRun.logic.ts` pattern |
| 4 | Read the intro | One intro message, with at most two tap-to-answer questions docked above the composer. They're optional, and the composer works at once. | `ComposerPendingUserInputPanel` (adapted) |
| 5 | Type "What does my day look like?" | No Apps detour after creating. A Bot that needs Gmail asks in the chat (connect-app card). | |
| 6 | Read the reply; answer the first approval card if one comes | The first approval offers "Get a push next time?" once, after you answer it. | |

**Deferred, and offered just in time:**

| Item | When it's offered |
| --- | --- |
| Apps | When a Bot asks for one |
| Pushes | After the first decision |
| Phone | In setup's URL and QR step, or later in Settings › Phone |
| Codex Bots | In Settings › Advanced |
| Sections and tags | From the row menu |
| A second Bot | From New Bot, where a template tile creates it in one tap |

If you skipped the first Bot in setup, the web app's empty roster offers the four templates
straight away (change 10).

---

## 5. Ten changes, ranked by impact over effort

Impact is H, M or L. Effort, for one builder: S ≤ 1 day, M 2–4 days, L > 1 week.

| Rank | Change | Impact | Effort | T3 reuse |
| --- | --- | :---: | :---: | --- |
| 1 | The Bot panel is closed by default and appears only on Bot routes | H | S | P1 pattern; `RightPanelSheet.tsx`, `DiffPanelShell.tsx` (copy) |
| 2 | Cut what isn't built or can't act | H | S | P3/P11 ("nothing at rest") |
| 3 | One safety line in the header; the composer is only for writing | H | S | `ComposerControl.tsx` (copy); `runtimeModeConfig.ts` wording |
| 4 | Roster: status words, one-row footer, empty Home | M | S | P3 pattern; `ui/empty.tsx` (have it) |
| 5 | Decisions dock above the composer: two buttons and "⋯" | H | M | `ComposerBanner(Stack).tsx` (copy); `ComposerPendingApproval*.tsx`, `ComposerPendingUserInputPanel.tsx` (adapted) |
| 6 | Fold each finished turn into one "Worked for" line | H | M | `WorkLog.tsx` (already copied, unused); `summarizeToolGroup` via the adapter |
| 7 | Setup becomes a 3-step wizard that appears only when needed | H | M | `ui/wizard.tsx`, `AnimatedHeight.tsx` (copy); `WelcomeWizard` pattern |
| 8 | New Bot in one tap; the form folds | M | M | P12 pattern; `collapsible.tsx` (have it) |
| 9 | Settings: 6 sections, left nav, folds | M | M | `SettingsGroup.tsx`, `WorkspacePageContainer.tsx` (copy); `settingsLayout`, `FoldedSettingsSection`, `SettingsSidebarNav` (adapted) |
| 10 | Chats move into navigation | M | M | P2 pattern; `WorkspaceBreadcrumb.tsx` (copy); slim-row pattern |

Suggested batches:
- **A:** changes 1–4, about a week. This is most of the "cluttered" feeling.
- **B:** changes 5–6.
- **C:** changes 7–8, landing with `npx openbots`.
- **D:** changes 9–10.

### 1. The Bot panel is closed by default and appears only on Bot routes

- **What:**
  - On desktop the right column renders only when `selection.kind === "bot"` and the user opened
    it. The default is closed for anyone who never touched it; a stored "true" stays open.
  - Pages without a Bot (Home, New Bot, Get ready, Settings) lose the column and its toggle.
  - The name in the chat header opens it, as today, and so does ⌘\.
- **Files:**
  - `W/app/shell/AppShell.tsx:20-26` (default `false` for `DETAILS_KEY`) and `:127-133`
    (`showDetailsColumn` checks the selection)
  - `W/features/connection/register.ts:23` (remove the `connection.server` details section)
  - `W/app/shell/PageHeader.tsx` (no toggle off Bot routes)
  - `W/app/shell/DetailsPane.tsx`
- **T3:** P1. For tablet, copy `components/RightPanelSheet.tsx` and the `DiffPanelShell.tsx`
  geometry (manifest entries by hand). Port `panelAnimations.ts` `usePanelPresence` for the exit,
  within the motion tokens in `docs/design/motion/PLANS/006`.
- **Safety check:** "What it can do" stays one tap away through the header line (change 3).

### 2. Cut what isn't built or can't act

- **What:**
  - Remove the Computer status button and its dot from the header, both layouts. The phone keeps
    a status word.
  - Remove the Computer row and the mic (both layouts).
  - Remove "tokens not reported", "No plan meter" and "Idle".
  - Remove the Chats hint text and "Getting to know you".
  - Show the "0 of 48 automatic runs" line only from 75%.
  - The Computer route stays for the palette in dev builds until the feature ships.
- **Files:**
  - `W/features/chat/ChatView.tsx:129-166, 642-724`
  - `W/features/details/OverviewSection.tsx`, `ChatsSection.tsx`, `RoutinesSection.tsx`,
    `register.tsx`
  - `W/features/chat/Composer.tsx:520-531, 617-627`
  - `W/features/account/AccountEntry.tsx`
  - `KIT/chat/feed.ts` (the intro chip)
- **T3:** "decide what not to build" (apple-design §16.1). T3 parks unfinished modes under
  "Legacy features" (`SettingsPanels.tsx:2097-2135`) rather than showing them disabled.

### 3. One safety line in the header; the composer is only for writing

- **What:**
  - The header subtitle becomes "Asks first · No apps" (or "Asks first · Gmail, Calendar"). A tap
    opens the Bot panel at "What it can do".
  - Remove the locked "Ask first" menu from the composer.
  - Restyle the model chip as a ghost control.
  - Retire "Supervised" from user-facing text. Use one vocabulary: **"Asks first"** for the short
    label, **"asks before it acts"** in sentences.
  - Drop the approval subtitle "Asked because this Bot runs Supervised"; keep only reasons that add
    something.
- **Files:**
  - `W/features/chat/Composer.tsx:40-45, 561-616`
  - `W/features/chat/ChatView.tsx:642-781`
  - `KIT/chat/feed.ts:880-905`
  - `W/features/bots/BotForm.tsx` (the Supervised box becomes one line)
  - `W/features/settings/SettingsPage.tsx` (the runtime-mode row)
  - `W/features/bots/ImportPage.tsx:493`
- **T3:** `npm run sync-ui -- add components/chat/ComposerControl.tsx`. Use
  `runtimeModeConfig.ts`'s description as the tooltip.
- **Safety check:** see §6, row 3.

### 4. Roster: status words, one-row footer, empty Home

- **What:**
  - Replace the colour dot with the status word in the row's right slot (Approval, Question,
    Sign-in, Working, Failed); otherwise show the time. Hover Pin and "⋯" cross-fade into the
    same slot.
  - Keep the dot for unread only.
  - Show a section heading only when the user made sections.
  - The footer becomes one account row: avatar, name, and a Settings gear in place of sun/moon.
    "Hidden Bots" appears when N > 0; "Connect apps" only while an app needs attention.
  - The desktop Home becomes an empty state: "Pick a Bot to chat with", New Bot, and the setup
    banner only while something blocks.
  - The phone home drops its search icon.
- **Files:**
  - `W/features/roster/RosterSection.tsx:119-337, 351-543` and `parts.tsx:33`
  - `KIT/roster/status.ts:149-160` and `roster.ts:61-87`
  - `W/features/bots/HiddenBots.tsx`
  - `W/features/account/AccountEntry.tsx:42-101` and `AccountPanel.tsx:271-361`
  - `W/features/home/HomePage.tsx:236-290`
  - `W/app/shell/Toolbar.tsx:103-117`
- **T3:** P3 and P11. Use `UI/components/empty.tsx` (already copied). Optionally copy
  `ConnectionStatusDot` (adapted).

### 5. Decisions dock above the composer: two buttons and "⋯"

- **What:**
  - A card that waits on you renders in one docked banner above the composer, with a warning tint
    and `1/N` when several wait: approval, question, draft, and a handoff request.
  - Once answered, it collapses to the one-line outcome the feed already writes ("Allowed once ·
    Edit notes/today.md").
  - Offers that don't block a run stay inline: routine proposals, connect-app cards and file cards.
  - **Approval buttons:** Deny and Allow once are visible; "⋯" holds "Allow edits this session"
    and "Always allow edits to notes/today.md", with the rule's exact scope as the item's warning
    description. "View full request" stays.
  - **Phone:** Allow once full width, then Deny and Options in a row (§7), within 50dvh with
    scroll for tall drafts.
  - Other notices (model unavailable, archived, rule paused, and so on) share the same stack: one
    visible, the rest peeking.
  - The composer stays usable while a decision waits, so you can type "no, do X instead". T3 locks
    it; we don't (§2.2).
- **Files:**
  - `UI/chat/Cards.tsx:107-271, 356-491, 509-680`
  - `UI/chat/HandoffCard.tsx:163-294`
  - `KIT/chat/approvals.ts:24-77` (the visible and overflow sets)
  - `KIT/chat/feed.ts` (pending rows and resolved rows)
  - `W/features/chat/ChatView.tsx:566-639` and `Feed.tsx`
- **T3:**
  - `npm run sync-ui -- add components/chat/ComposerBanner.tsx components/chat/ComposerBannerStack.tsx`
    (copy).
  - Port `ComposerPendingApprovalPanel.tsx`, `ComposerPendingApprovalActions.tsx`,
    `ComposerPendingUserInputPanel.tsx` and `pendingUserInput.ts` as adapted entries.
- **Safety check:** §6, rows 1–2. A pending decision can no longer scroll away; Deny is always
  visible.

### 6. Fold each finished turn into one "Worked for" line

- **What:** when a turn ends, these fold behind "Worked for Xs ›":
  - its tool steps and reasoning
  - "Allowed once …" rows
  - "Memory updated"
  - "You answered"
  - the server-restart note

  These **never fold**:
  - failures
  - "Denied"
  - "Allowed by rule" and "Sent by your rule"
  - injection warnings
  - "Created routine"

  Consecutive tools get one summary line, such as "Read 3 files and ran 2 commands". The live
  turn keeps its one working line.
- **Files:**
  - `KIT/chat/feed.ts` (grouping)
  - `UI/chat/FeedRows.tsx:259-470` (render with `UI/chat/WorkLog.tsx`)
  - `W/features/chat/Feed.tsx`
  - `packages/t3-adapter/src/chatView.ts` (re-export `summarizeToolGroup`)
- **T3:** `MessagesTimeline.logic.ts:1006-1199` (pattern); `WorkLog.tsx` (copied in v0.1, never
  wired up: **duplicate**).

### 7. Setup becomes a 3-step wizard that appears only when needed

- **What:**
  - `/welcome` becomes a modal wizard: Connect → Sign Bots in → First Bot.
  - It shows only failing or required steps, and folds passing ones into "N checks passed ›".
  - It polls while open, so Re-check goes.
  - The full checklist moves, unchanged, to Settings › Advanced › Diagnostics.
  - The launcher (or `openbots setup`) performs today's "Set up" itself. It writes only inside
    `~/.openbots/claude-bots/` and prints what it created.
  - The web Setup offers the same Claude sign-in for anyone who skipped it in the terminal (doc 19
    §6.3 #1).
- **Files:**
  - `W/features/onboarding/ReadinessPage.tsx`, `useReadiness.ts`, `readinessText.ts`,
    `BotsRuntime.tsx`
  - `KIT/readiness/index.ts:245-711` (groups and copy)
  - `W/features/home/HomePage.tsx`
  - `apps/openbots` (setup, per `install-v04.md` §3.4, §3.8)
- **T3:** `npm run sync-ui -- add components/ui/wizard.tsx`, plus a hand manifest entry for
  `components/AnimatedHeight.tsx`. Follow the `firstRun.logic.ts` and `WelcomeWizard.tsx` stage
  pattern.

### 8. New Bot in one tap; the form folds

- **What:**
  - A template tile creates the Bot with the template's defaults (routines paused, no apps, intro
    on) and opens its chat. "Customize first" is a link on the tile.
  - The form shows Name, What it does, one avatar button and Model.
  - Persona files, Role, Provider (only when more than one is ready), Roster and First chat go
    under "More options".
  - No redirect to the Apps page after creating.
  - Edit puts Hide, Duplicate, Export and Delete in the header's "⋯".
- **Files:**
  - `W/features/bots/NewBotPage.tsx:44-310`, `BotForm.tsx:65-320`, `EditBotPage.tsx:77-480`
  - `UI/avatar/Avatar.tsx:41-75` (picker popover)
  - `KIT/bots/templates.ts`
  - the post-create navigation to `/bots/$slug/apps`
- **T3:** P12 (`Sidebar.tsx:5018-5048`); `UI/components/collapsible.tsx` (have it).

### 9. Settings: 6 sections, left nav, folds

- **What:**
  - On `/settings` the sidebar shows the six sections (General · Notifications · Phone · Safety ·
    Advanced · About) in place of the roster.
  - Each section is card groups with title, one-line description and control rows.
  - Fold the ntfy connection, handoff limits, MCP, settings.json, Servers and Codex.
  - Remove the Shortcuts list and the runtime-mode row.
  - Settings search opens the right fold.
- **Files:**
  - `W/features/settings/SettingsPage.tsx`, `rows.tsx`, `PushSettings.tsx`, `DevicePush.tsx`,
    `HandoffSettings.tsx`, `RulesSettings.tsx`, `register.ts`
  - `W/app/shell/Sidebar.tsx` (a settings nav slot)
  - `W/features/onboarding/BotsRuntime.tsx`
- **T3:** copy `components/settings/SettingsGroup.tsx` and `components/WorkspacePageContainer.tsx`
  (manifest entries by hand). Adapt `settingsLayout.tsx` (row), `FoldedSettingsSection.tsx` and
  `SettingsSidebarNav.tsx`. Follow the sidebar swap in `AppSidebarLayout.tsx:342-351`.

### 10. Chats move into navigation

- **What:**
  - On desktop, the selected Bot's chats nest under its row as slim rows: Home chat, up to 5 side
    chats, "All chats". A routine that runs in its own chats shows as one row with a count. They
    show only when the Bot has more than one chat.
  - The header becomes a breadcrumb, "Chief of Staff / Lisbon offsite", whose menu has Rename,
    Archive and Delete.
  - On phone, the Bot sheet opens with Chats at the top.
  - The details pane loses its Chats section.
- **Files:**
  - `W/features/details/ChatsSection.tsx` (the logic moves) and `register.tsx:84`
  - `W/features/roster/RosterSection.tsx`
  - `W/features/chat/ChatView.tsx` header
  - `W/app/shell/AppShell.tsx` (the phone sheet order)
- **T3:** the slim row (`Sidebar.tsx:1797-1958`), `ChatHeader.tsx:300-441` (pattern), and
  `components/WorkspaceBreadcrumb.tsx` (copy). Menu items follow `threadActionMenu.logic.ts:49-247`.

**Smaller fixes that ride along:**
- An emoji font fallback in the message sheet (`qa/026`).
- No reactions on your own messages.
- One font-size scale (P13).
- The phone's `PageHeader` safe-area top (`docs/design/motion/MOBILE.md` #8).

---

## 6. What must not be lost

Each of these cues is a promise from the README ("ask before they act"). Simplifying may move a cue
or make it shorter. It may not make the cue rarer, put it behind hover, make it colour-only, or
fold it away.

| # | Safety cue | Today | After | Rule |
| --- | --- | --- | --- | --- |
| 1 | **A decision is visible until it's answered** | An inline card that can scroll out of view | Docked above the composer, `1/N`, plus the roster's "Approval" word and the push | Never folded and never auto-dismissed. "Waiting since" appears after 10 minutes. |
| 2 | **Deny is as easy as Allow** | One of four buttons | One of two visible buttons, outline, same height; full width on phone | Deny is never in the "⋯". |
| 3 | **What exactly is asked** (path, command, recipient, URL host) | In the card, mono | In the dock, prominent, middle-truncated with the full text on tap; "View full request" one tap away | Never truncated without a way to see all of it. |
| 4 | **The scope of "Always allow"** | A footnote under the buttons | In the label itself ("Always allow edits to notes/today.md") with the warning description; the rule is listed in the Bot panel and Settings › Safety, Revoke one click | Moving it into "⋯" makes a permanent rule a deliberate act. |
| 5 | **"Asks first"** (the Bot asks before it acts) | Composer chip, card subtitle, form box, Settings row, under three names | The header line in every chat, the empty-chat line ("It asks before anything leaves."), the top of the Bot panel, the template cards, the form's one line | One vocabulary everywhere. |
| 6 | **What a Bot can do** | Spread across the access line, Apps, Rules and the composer chip | One "What it can do" block at the top of the Bot panel: asks first, apps with their read/write scope, always-allow rules, the handoffs it may send | The header line links to it. |
| 7 | **Things that happened without asking** | "Allowed by rule", "Sent by your rule (A → B)" | Unchanged, and never inside a fold | |
| 8 | **Provenance** | "Sent by another agent", "handed this over", "marker-like text, removed", Bot name above each reply | Unchanged | We keep authors where T3 drops them. |
| 9 | **Handoff trust** | A paragraph plus "Its answer comes back…" | One line: "Its answer waits for you here. <Bot> still asks before it acts." | Shorter, but kept on every handoff card. |
| 10 | **Stop** | The composer's Stop (⌘.), Stop in the row menu, Stop all (palette, with confirm) | Unchanged; Stop is the composer's primary button while running | |
| 11 | **Paused states** | Handoffs paused note, paused routines, "Paused automatic work" | Unchanged | Shown where they block, not in Settings only. |
| 12 | **The sandbox requirement** | Get ready, Bots runtime | Green: Diagnostics. Off or broken: a persistent warning in Safety and the Setup wizard, and the existing refusal to start Bots | Never only in Advanced when it isn't green. |
| 13 | **Connect-app consent** | "Nothing is given until you choose it and save." | "Nothing is given until you save." | |
| 14 | **Offline honesty** | "Nothing you can answer is shown until then." | Unchanged | |

**Tests to add with change 5:**
- At 390×844 and 1440×900, every pending approval shows its target, Deny and Allow once without
  scrolling.
- "Always allow" is never the default focus.
- Keyboard: Enter on the dock never means "Always allow".

---

## 7. Wireframes

These are rough. `(oo)` is a Bot avatar, `[x]` a button, `..` the "⋯" menu, `[|]` the Bot panel
toggle, `[*]` Settings.

### Desktop: a chat with a decision waiting (Bot panel closed)

```
+-------------------------------+------------------------------------------------------------------------+
| OpenBots          [+]  [/]    | (oo) Chief of Staff                                 Needs you   [|]    |
|                               |      Asks first . No apps                                              |
| Daily                         |------------------------------------------------------------------------|
| (oo) Chief of Staff  Approval |                                                                        |
|      Wants to edit files      |   (oo) Chief of Staff  1:14 AM                                         |
|      . Home chat              |        Here's today:   [ table, 4 rows ]                               |
|      . Lisbon offsite         |        Two things need you: Dana's budget sheet before 11, ...         |
| (oo) Inbox Triage    Approval |                                                                        |
|      Wants to run a command   |                                 ( Yes, save it as today's plan. )      |
| Personal                      |                                                                        |
| (oo) Expense Manager    1:14  |   (oo) Chief of Staff  1:14 AM                                         |
|      September travel came..  |        Saving it to notes/today.md.                                    |
| Work                          |        Worked for 3s >                                                 |
| (oo) Research Analyst   1:02  |                                                                        |
|      Lisbon works best: thr.. |   +-------------------------------------------------------------+      |
|                               |   | Change a file                                               |      |
|                               |   | ~/.openbots/projects/chief-of-staff/notes/today.md          |      |
|                               |   | View full request >             [ Deny ]  [ Allow once ] .. |      |
|                               |   +-------------------------------------------------------------+      |
|                               |   +-------------------------------------------------------------+      |
|                               |   | Message Chief of Staff                                      |      |
| (ML) my-laptop          [*]   |   | [+]  Claude Sonnet 5.5 v                             [stop] |      |
|                               |   +-------------------------------------------------------------+      |
+-------------------------------+------------------------------------------------------------------------+
```

The ".." menu holds "Allow edits this session" and "Always allow edits to notes/today.md", the
latter with "Saves a rule for exactly this file" as its description.

### Desktop: Home, nothing selected

```
+-------------------------------+------------------------------------------------------------------------+
| OpenBots          [+]  [/]    | Home                                                                   |
|                               |------------------------------------------------------------------------|
| (oo) Chief of Staff  Approval |   +-------------------------------------------------------------+      |
|      Wants to edit files      |   | Finish setting up: sign your Bots in once.           Open > |      |
| (oo) Inbox Triage       1:08  |   +-------------------------------------------------------------+      |
|      Sorted 14 newsletters    |                                                                        |
|                               |                                                                        |
|                               |                         Pick a Bot to chat with                        |
|                               |              or make one: it asks before it does anything.             |
|                               |                                                                        |
|                               |                            [ New Bot ]                                 |
|                               |                                                                        |
|                               |                                                                        |
| (ML) my-laptop          [*]   |                                                                        |
+-------------------------------+------------------------------------------------------------------------+
```

The banner shows only while something blocks Bots from running. Without it, this is two lines and
a button.

### The Bot panel (opened with the name or Ctrl+\)

```
+------------------------------------+
|  (oo)  Chief of Staff     Edit     |
|        Plans your day . Sonnet 5.5 |
|  Keeps your day on track: a        |
|  morning brief, drafted replies..  |
|------------------------------------|
|  What it can do                    |
|  Asks before it acts               |
|  Apps: none yet          Add >     |
|  Always-allow rules: 1      >      |
|------------------------------------|
|  Routines                    +     |
|  Morning brief   Wkdays 7:30       |
|  End-of-day wrap      Paused       |
|  Weekly review     Failed  !       |
|------------------------------------|
|  Memory                View all    |
|  Keeps replies under 5 lines       |
|------------------------------------|
|  Files . 6                   >     |
+------------------------------------+
```

### Phone: home, a chat with a decision waiting, the Bot sheet

```
+------------------------------------+  +------------------------------------+  +------------------------------------+
| (ML)                       [+]     |  | [<] ( (oo) Chief of Staff )        |  |             ----                   |
| [ Search Bots and messages   ]     |  |      Asks first . No apps          |  |                        Done        |
|                                    |  |------------------------------------|  |            (OO)                    |
|   (OO)       (OO)       (OO)       |  | Two things need you: Dana's        |  |        Chief of Staff              |
|  Chief of    Inbox     Research    |  | budget sheet before 11 ...         |  |   Plans your day . Sonnet 5.5      |
|   Staff      Triage    Analyst     |  |        ( Yes, save it as today's   |  |                                    |
|  Approval   Approval               |  |          plan. )                   |  | Chats                       +      |
|                                    |  | Saving it to notes/today.md.       |  | Home chat              1:14 AM     |
| (oo) Expense Manager    1:14 AM    |  | +------------------------------+   |  | Lisbon offsite        Tuesday      |
|      September travel came..  *    |  | | Change a file                |   |  |------------------------------------|
|                                    |  | | ~/.openbots/projects/chief-  |   |  | What it can do                     |
|                                    |  | | of-staff/notes/today.md      |   |  | Asks before it acts                |
+------------------------------------+  | | [        Allow once        ] |   |  | Apps: none yet          Add >      |
                                        | | [   Deny    ] [ Options v  ] |   |  |------------------------------------|
                                        | | View full request >          |   |  | Routines                    +      |
                                        | +------------------------------+   |  | Morning brief    Wkdays 7:30       |
                                        | ( [+]  Message Chief of...  [] )   |  | Memory . Files . Edit       >      |
                                        +------------------------------------+  +------------------------------------+
```

On the phone:
- The home loses only its duplicate search icon.
- The chat header loses the monitor button and gains the safety line.
- The decision sits in the thumb zone above the composer.
- The sheet opens with Chats, then "What it can do".

---

## 8. Risks, open questions and how to check

- **Mausbot's lesson (doc 19):** the demo is clean, the real app is crowded. Our screenshots in
  `docs/showcase` must be the real app at rest, not curated states. After batch A, retake
  `showcase/*` and QA shots 006, 008, 045, 049, 115, 140, 146 and the v0.3 side-chats and handoffs
  sets, and recount §0.
- **A docked decision on a short phone with the keyboard up.** Tall drafts need the 50dvh cap and
  inner scroll. Check on a real iPhone and an Android phone (`mobile-native` §11; MOBILE.md #13).
- **Several decisions at once** across a handoff (A waits on B's approval). `1/N` in the dock, plus
  the roster's words, should carry it. Test with the handoff QA script (`qa/100`–`136`).
- **Folding "Allowed once" rows.** Owner call: if any reviewer wants every approval visible, keep
  "Allowed once" visible and fold the rest. Rule-based allows never fold either way.
- **Moving chats into the sidebar** changes a v0.3 surface that just shipped. Batch D can wait for
  usage data. Changes 1–9 stand without it.
- **New dependency:** the T3 `ui/sidebar.tsx` chain needs `morphicons` (in T3's lockfile). It's
  optional and needs the orchestrator's OK.
- **Streaming (doc 21):** nothing here fakes streaming. The working row stays the honest sign of
  life until upstream #17270 lands. Codex's paragraph streaming needs no new UI.
- **Not in scope:** motion values (`docs/design/motion/PLANS`), the phone URL and install
  (`install-v04.md`), and new features. Every change here removes, moves or folds UI.
