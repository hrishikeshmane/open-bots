# The calm shell: sidebar, chat, Bot panel, model picker, account menu, Settings

Status: design, 2026-12-11. Mockup: [mockup.html](mockup.html) (open it in a browser; every screen
in dark and light, desktop and phone). Screenshots of the mockup: `sh docs/design/shell/shots.sh OUT`.
Addendum for Settings (themes, chat width, motion, search, the quiet-hours day line, voice, usage):
[settings-plus.md](settings-plus.md), with its own mockup [settings-plus.html](settings-plus.html).

**Goal.** The owner asked for an app that feels tasteful and delightful, and sent a reference
desktop app as the bar. This note turns that bar into one shell for OpenBots, built from T3 Code's
components, that a builder can execute without seeing the reference. It reuses the reference's
ideas and layout only: no code, asset, icon or wording from it. Every label here is our own; where a first draft matched
the reference's words it was rewritten, so builders should use these labels as written.

Earlier notes still hold where this one is silent: [calm-ui.md](../calm-ui.md) (the restraint
rules) and [grok-visual-gap.md](../grok-visual-gap.md). Chat motion (paced streaming, arrival,
failed-reply cards) belongs to the `chat-feel` unit; this note fixes the chat's layout only. The
avatar family and its picker belong to the `avatars` unit; this note fixes where the picker sits.

## 0. The rule

One shell, five habits, every surface:

1. **One thing per row.** A row shows a label, its current value and a chevron. The editor is one
   tap deeper, never inline. A screen that needs a sentence of explanation gets one, centred, muted.
2. **Round, soft, quiet.** Controls are pills or circles. Containers are rounded groups on a tint,
   never a bordered box on a bordered box. Nothing shows a border and a fill at once in dark.
3. **Three levels of text, no more.** Strong (names, titles), body, muted (values, previews,
   section labels). Section labels are 12px medium muted, above the group, never inside it.
4. **The panel is the settings.** Everything about one Bot lives in its panel: Details, Computer,
   Advanced. The separate "{Name} settings" modal goes away.
5. **Honest states stay.** Needs-you, working, failed, waiting badges and the approval card's exact
   claim are OpenBots' strengths. The calm comes from removing chrome, not from hiding state.

## 1. Token changes (`packages/bot-ui/src/styles/theme.css`)

Add, in both `:root` and `.dark`, and map each into `@theme inline` as `--color-*` / `--radius-*`:

| Token | Light | Dark | Use |
|---|---|---|---|
| `--group` | `#f4f4f5` | `#1a1a1a` | a rounded group of rows (panel, Settings) |
| `--group-border` | `transparent` | `rgb(255 255 255 / 6%)` | its hairline in dark only |
| `--pill` | `#f0f0f2` | `#1f1f1f` | round top controls, the header pill, Connect apps |
| `--pill-hover` | `#e8e8eb` | `#282828` | their hover |
| `--popover` | `#ffffff` | `#1c1c1c` | menus, the model picker |
| `--shadow-popover` | `0 0 0 1px rgb(0 0 0 / 6%), 0 12px 32px -12px rgb(0 0 0 / 22%)` | `0 0 0 1px rgb(255 255 255 / 7%), 0 16px 40px -12px rgb(0 0 0 / 70%)` | popovers |
| `--shadow-dialog` | `0 0 0 1px rgb(0 0 0 / 6%), 0 24px 64px -24px rgb(0 0 0 / 30%)` | `0 0 0 1px rgb(255 255 255 / 7%), 0 32px 80px -24px rgb(0 0 0 / 80%)` | Settings |
| `--radius-row` | 12px | | sidebar rows, option rows |
| `--radius-group` | 14px | | groups |
| `--radius-bubble` | 18px | | message bubbles (today's value, now a token) |
| `--radius-card` | 20px | | question and approval cards, the browser view |
| `--radius-popover` | 14px | | popovers |
| `--radius-dialog` | 20px | | Settings, sheets' top corners |

Nothing else changes: canvas, surface, sidebar, text and the whole motion scale stay as they are.
The motion this note uses is all existing tokens (`--duration-popover` 180, `--duration-enter`
200, `--duration-exit` 150, `--duration-sheet` 420/280, `--duration-press` 140,
`--duration-color` 150; `--ease-out`, `--ease-in-out`, `--ease-drawer`; `--motion-popup-from`
.98, `--motion-dialog-from` .985, `--motion-press` .97). Keyboard opens never animate
(`<html data-modality>`); reduced motion keeps fades and drops travel and scale (already in theme.css).

## 2. Sidebar · bot-ui `sidebar` (copy more of T3 `ui/sidebar.tsx`), `SidebarSearchHeader`

| | Today (measured, `reports/design-gap/today`) | Target |
|---|---|---|
| Top | two 32px round buttons, Search and New Bot | **three 36px circles** on `--pill`, right-aligned, 8px apart: **This computer** (a laptop mark; a menu of the computers this browser knows, from today's `features/connection/ServerList.tsx`, with a dot when one is offline, and "Add a computer"), Search (⌘K), New Bot (⌘N). Search still expands into `SidebarSearchHeader`. Home stays where it is today (Escape, or the selected row again) |
| Sections | headings only once the owner names one; rooms sit in the Bot list | a 12px medium muted heading per section, 22px above, 8px below; **Rooms** gets its own heading once a room exists |
| Row | 54px, 36px face, name 14/20, preview 13/18, 10px radius | 56px, 36px face, name 14/18 medium, **one** preview line 13/18 muted, `--radius-row` 12px, 12px inset. Unread: preview in body colour plus the 8px dot. Time only when unread, 11px faint at the name's end |
| Preview text | shows slugs ("Handoff to inbox-triage", a room's "chief-of-staff, inbox-triage, …") | names, never slugs (a defect today) |
| Bottom | host initials + "my-laptop" + an apps-grid button once any app is connected | **your face (36px circle) + one "Connect apps" pill** that fills the row and always stays a pill: the label and the first three featured apps **not yet connected** (16px marks, 5px apart), refreshed when Connect apps closes; with every featured app connected, no marks. The face opens the account menu. The amber "an app needs you" line stays above when it applies |
| Badges | needs-you, error, working, waiting ring, primary star | keep; the primary star shows only on a row with no activity mark, so badges never stack |
| Phone | home bar: face, search field, New Bot | unchanged; it is already right. Rows 64px |

Motion: none on rows (seen hundreds of times a day). Press `--motion-press` on buttons only.

## 3. Chat · `ChatHeader`, `FeedRows`, `MessageRows`, `U/chat/Cards.tsx` `QuestionCard`, `Composer`

| | Today | Target |
|---|---|---|
| Header | centred 40px pill (face + name) opens the panel; a Share icon or "Share" text at the end | keep the pill (it is right), `--pill` fill. At the end only a 36px circle that toggles the panel. **Share moves into the panel's top bar** |
| Time | day captions; times only on hover | a centred 12px faint stamp ("Today 3:38 PM") at the top of each run of messages more than an hour apart, tabular numerals, 12px above, 16px below |
| Bot messages | soft bubbles, 18px radius, `max-w-[min(80%,35rem)]` | keep; radius from `--radius-bubble`, 15/22 text, padding 10/14, 4px between bubbles of one turn, 16px between turns |
| Question card | already lettered (A, B, C) at the foot of the feed, with a small header ("Offsite venue", "1/2", "Waiting since 7:15 PM"), `PendingUserInput` | keep its place and its letters. Change the look: full column width, `--radius-card`, `--surface` (dark) / `--bot-bubble` (light), title 15/22 semibold, the small header folded into one faint line under the title, options as 44px rows with a 26px chip (8px radius, `--control`), and a last faint row "Something else" that opens a field. Keys A–D pick; hover and keyboard focus fill the row with `--row-hover`. The dock keeps "Also waiting" |
| Approval card | the exact claim, Not now / Always allow / Allow once | **keep it**, radius `--radius-card`, buttons as 32px pills. It is better than the reference's |
| Composer | already a pill: "+", "Message {Bot}", a mic in the Bot's colour | 52px pill, 26px radius, hairline border, `--shadow-composer`: a 32px "+" circle on `--control`, the placeholder, and one 32px circle at the end: the mic on `--control` while the field is empty, send on `--primary` once there is text (the swap is a 150ms cross-fade, `--duration-color`) |

## 4. The Bot panel · bot-ui `toggle-group` (segmented), `SettingsGroup`, `settingsLayout`, `RightPanelSheet`

Today: a 72px face, the name and a ⌄ menu; tabs Activity / Library; Activity stacks Needs you,
Suggested, Computer thumbnail, Routines, app receipts, Voice and Permissions; a "{Name} settings"
row opens a second modal with nine pages (Profile, Permissions, Apps, Computer, Routines, Helpers,
Pages, Skills, Notifications).

Target (desktop 380px beside the chat, hairline left border, same surface as the chat; phone a
full screen reached from the header pill):

- **Top bar**: Share (export or a link) and Close, 36px circles, top right, 14px in.
- **Head**: 80px face centred, 40px from the top; hover shows a pencil mark in a 30px dark circle;
  a click opens the avatar picker **inline under the name** (a `--group` card: the grid of
  characters, then one row of colour dots). Name 18/24 semibold, role 13 muted one line, 12px gaps.
- **Tabs**: Details · Computer · Advanced, always opening on **Details** (a deep link or "show its
  computer" may land elsewhere). 32px, 14px medium, the active one on `--control` with a
  10px radius. The active fill is a clipped copy of the row that slides (`clip-path`,
  `--duration-enter`, `--ease-in-out`); the page under it fades up `--motion-rise` over
  `--duration-enter`. No motion from the keyboard.
- **Rows** in groups (§0): 40px desktop / 44px phone, label 14, value 13 muted, chevron 14 faint.
  A row opens its editor as a **sub-page in the panel**: Back, a centred title, the editor; it
  enters from 24px right with a fade (`--duration-enter`, `--ease-out`), fade only under reduced motion.
  Escape pops one page, then closes the panel. On a phone each page is a pushed full screen with a Back.
- **Share** (top bar) holds today's chat-header Share menu: Copy link to this chat, Export chat,
  Export {Name}…, plus Duplicate.

Every setting a Bot has today, and its new home:

| Today | New home |
|---|---|
| Needs you (Activity) | Details, first: one amber row "Waiting for you · {what}", only when true; taps to the card |
| Routines (Activity; settings › Routines) | Details › Routines group; empty: one muted sentence |
| Provider + Model selects (Profile) | Details › Works with › **Model** row opening the model picker (§5) |
| (new) fallback model | Details › Works with › **Fallback** (this chat; "Same as {Bot}" or "Automatic"), and Advanced › Access › Fallback models (the Bot's ordered list). New behaviour, §5.1 |
| (new) working folder value | Advanced › Access › Its folder, "Its own folder" (read-only today; a folder picker is a follow-up) |
| Apps (settings › Apps; Activity receipts) | Details › Works with › Apps (connected icons); receipts move into its sub-page |
| Library tab: Chats, Files | Details › Library: Chats (hidden under two chats), Files |
| Computer thumbnail; settings › Computer; `/bots/$slug/computer` | **Computer tab** (§4.1) |
| Name, Role, What it does (Profile) | Advanced › This Bot › Profile |
| Rules, Personality (Profile › Instructions) | Advanced › This Bot › Instructions |
| Memory (Library) | Advanced › This Bot › Memory |
| Skills, Helpers, Pages (settings) | Advanced › This Bot › Skills, Helpers, Pages |
| Permissions level; saved rules (settings › Permissions) | Advanced › Access › Permissions (the three levels as radio rows, words unchanged), Saved rules |
| Computer on/off | Advanced › Access › Computer |
| Slack, Telegram (Suggested; Settings › Notifications › Channels) | Advanced › Reach it from › Slack, Telegram |
| Push per Bot (settings › Notifications) | Advanced › Reach it from › Notifications |
| Voice "Read aloud" (Activity; Profile › Voice) | Advanced › Reach it from › Read replies aloud |
| Section, Tag, Pinned (Profile › Sidebar; row menu) | Advanced › In the sidebar (the row menu keeps them too) |
| Hide, Duplicate, Export, Delete ("…" menu) | Advanced › Actions; Delete in `--error-foreground`, with today's typed confirmation |
| Avatar (Profile › `AvatarButton`) | the face in the head (inline picker) |

**Removed**: the "{Name} settings" modal and its nav (`/bots/$slug/edit?section=` redirects to
the panel sub-page), the Activity / Library tabs, the "Suggested" block (its Connect apps / Create
routine / Slack / Telegram prompts become the Bot's own chat cards, or nothing), the title menu's
duplicate Memory / Files / Computer entries, the ⌄ beside the name.

### 4.1 Computer tab · `ScreenPreview`, `ComputerPage` pieces (`ComputerAddress`, `ComputerTabs`, `ComputerSites`, `ComputerDownloads`)

- Off: one 40px pill "Open a browser" with a globe, and a muted sentence under it. Pressed, the
  pill grows into the frame (`--duration-enter`, `--ease-out`; a fade under reduced motion), and the
  last frame shows at once when the tab is reopened.
- On: a status line (a green 8px dot and "Browsing", whole, wrapping if it must), the controls on
  the line under it ("Take over" or "Give back" first, Full screen and Close at its end: one layout in
  every state, so the button pressed stays put; walk-F5 found the words cut beside the pills at 1440), then the live view in a `--group` card with `--radius-card`: back, forward, reload and the
  address in a 30px pill with a lock, then the 16:10 view at 12px radius. Full screen widens the panel over the chat (Escape undoes);
  today's `/bots/$slug/computer` stays the deep page.
- Under it: Its browser › Sites it signed in to, Downloads (today's sections, as rows).
- Last, a muted card: "It works while this computer is awake" with one line on running OpenBots on an
  always-on computer and reaching it from a phone (`docs/guide/remote-access.md`). No upsell.
- Where `useComputerAvailable` is false, the tab says so in one sentence with the reason.

## 5. The model picker · copy T3 `chat/ModelListRow.tsx`, `chat/ProviderInstanceIcon.tsx`; shell from bot-ui `popover` + `menu` (`MenuSearchInput`, `MenuGroupLabel`)

The value pill names the model as T3's own trigger does: without the provider's word when the rest
still names a model ("Sonnet 5.5 · Medium"; `features/bots/pillModelName.ts`), the provider in its
accessible name and the whole name in its title (qa-5 F1: "Claude Sonnet 5.5" was cut in the 1440 panel).
Anchored under the Model row's value pill, 340px, `--popover`, `--radius-popover`,
`--shadow-popover`, max 560px tall; on a phone a bottom sheet.

1. **Search** (44px, a hairline under it), focused on open. Ranking: T3's
   `rankModelPickerSearch`, re-exported by `packages/t3-adapter` (the only `@t3tools/*` importer).
2. **Current**: a filled row with the provider mark, the model, "{Bot}'s model", and at its end the
   **effort** pill ("Default effort ⌄": Default first, then the levels that model supports), shown
   only for models with reasoning levels. New behaviour, §5.1.
3. **Providers found on this computer**, one group each: a 12px muted header with the mark and a
   state ("· signed in", "· found on this computer"), the three most-used models as 34px rows
   (check on the chosen one), then ""N more models ⌄"". A provider found but not signed in shows
   one row "Sign in to use its models" with a Sign in pill (today's sign-in flow).
4. **Not set up**: the providers the server has drivers for but this computer lacks, one 44px row
   each with a state line and one "Set up" pill.
5. **Footer**, sticky: "Apply to" and a segmented This Bot / Every Bot. Every Bot sets
   Settings › General › Starting model and moves every Bot that follows the default.

Only providers `useBotProviderChoices` returns are pickable (Claude and Codex today, plus the fake
in dev). A provider found on this computer but never chosen is listed and never auto-picked or used
as a fallback. The scope resets to This Bot each time the picker opens. Precedence: this chat's own
pick, then the Bot's, then the starting model; a saved choice whose provider is gone sends the
owner to set it up, never a silent switch.
Motion: opens from `--motion-popup-from` at the trigger's corner over `--duration-popover`,
`--ease-out`; closes over `--duration-exit`; none from the keyboard.

### 5.1 New behaviour the picker needs (not only layout)

| Behaviour | Size | Where | Note |
|---|---|---|---|
| Effort per Bot | M | bot-kit Bot record + the adapter's turn start; T3's `ComposerModelEffort.tsx` / `TraitsPicker.tsx` for the levels | "Default" sends none |
| Fallback models | L | the Bot record (Automatic / None / an ordered list of up to five), a per-chat override, the switch in the launcher or adapter where a turn fails | switches only on a usage limit, a sign-out, or a provider failure before the turn did anything; never to a second sign-in of the same plan; one chat line when it switches and one when it comes back. Start from T3's fallback setting (`packages/contracts/src/settings.ts`) |
| This Bot / Every Bot | S | bot-kit prefs (`starting model`) and every Bot that follows it | |
| Connect from the picker | M | today's sign-in flow (`/welcome`, `ProvidersSettings.tsx`); the `install-ux` unit owns installing a provider | the picker only starts it |

## 6. Account menu · bot-ui `menu`

Opens above your face, 260px, `--popover`; on a phone a bottom sheet with a scrim.

- Head: your face (32px), the name you gave in Settings, and "OpenBots on {computer}" muted.
  Today it shows the host's initials and name: you are the person, the computer is the subtitle.
- Usage › with "{n}% used" (today's submenu, unchanged)
- Finish setting up / Check permissions (only when needed, today's rule)
- Hidden Bots (only when there are some)
- Pair a phone: opens the pairing QR and code **in a dialog right here** (today it routes to
  Settings › Devices), renewing the code a minute before it expires
- Help › Keyboard shortcuts (?), About OpenBots and the version
- Settings ⌘,
- a separator, then Disconnect this browser

## 7. Settings · bot-ui `AppRouteModal`, `settingsLayout`, `SettingsGroup`; nav from T3 `settings/SettingsSidebarNav.tsx` (copy)

Three groups, You / Your Bots / This app; a page shows only where it applies (platform, flag), so no
page is ever empty. A dialog over the open chat (today's route modal), 920 × 640 max, `--radius-dialog`,
`--shadow-dialog`, a 220px nav with **group labels** and 16px icons; the page title 18 semibold;
rows in groups with an optional 32px icon tile, title 14 medium, one muted line, the control at the
end (a segmented control for two or three choices, a switch for on/off, a pill select otherwise).
Phone: full screen, the nav becomes chips. Opens from `--motion-dialog-from` over
`--duration-enter`; instant from ⌘,.

| Group | Page | Holds (today's rows, `settings/sections.ts`) |
|---|---|---|
| You | General | Import from Claude Code (the `import` unit's entry; first while the install is new, near the end after), your name, Theme (Light/Dark/System segmented), Your messages (Bot colour / Gray, today's Accent), **Sidebar order** (Recent / Yours; new behaviour, S: `packages/bot-kit/src/roster/view.ts` sorts by it, pinned first, per device), Check spelling, Starting model (today's Default model), Intro chat, Time zone |
| | Notifications | push on this device, what gets pushed, per Bot, your own ntfy server, limits (settings-plus §1 adds the day line, brief, check-ins and the banner) |
| | Voice | reading voice, speed, dictation language, microphone, dictation key (new page, settings-plus §1.8) |
| Your Bots | Models and usage | providers (Claude, Codex, built-in), plan usage |
| | Permissions | default level, each Bot's level, Allow without asking, handoffs and their limits |
| | Channels | Slack, Telegram (moved out of Notifications) |
| | Computer | this computer, remote access, devices, sandbox and tools |
| This app | | |
| | Updates | check for updates, versions |
| | Advanced | Sidebar (Sidebar order, then show other chats; Sidebar order moved here from General, which had 11 rows against the 10 before a fold), diagnostics, apps runtime, sign-in keys, servers |

Merged: Usage & providers becomes Models and usage. Moved: Channels out of Notifications, Keyboard
shortcuts to the account menu's Help. Old anchors (`#usage`, `#safety`, `#channels`) keep working.

## 8. What OpenBots already does better (must not regress)

- The approval card states exactly what will happen and offers Always allow for that one claim.
- Honest roster badges (needs you, working, failed, waiting) and the pending row.
- The phone layout: the home bar, 44px targets, sheets with safe areas.
- Keyboard opens never animate; reduced motion keeps fades.
- No account, no cloud upsell, no analytics.

## 8a. Worst case (break-ui, run on the mockup)

`mockup.html?data=worst` (or the toggle at the bottom) swaps in long names, a long role, a
long model name, a long address, an unbreakable link and an email in an option. What broke, and
the rule each build unit must keep:

| Broke | Rule |
|---|---|
| a long Bot name wrapped to two lines in its sidebar row | names and previews are one line, ellipsis, with the full text in `title` |
| a long option overflowed its 44px row | option rows have a 44px minimum, wrap, and top-align the letter |
| the composer's "Message {Bot}" wrapped on a phone | the placeholder is one line, ellipsis |
| the account menu's computer name and the picker's "{Bot}'s model" clipped with no ellipsis | every subtitle is a block with ellipsis |
| a long value pushed a row's label out | the value yields first (`min-width: 0`), the label keeps its width, the chevron never shrinks |

Links and emails in bubbles and cards break anywhere (`overflow-wrap: anywhere`).

## 9. Build plan

Six units, each owning files no other owns. Units already running (`avatars`, `install-ux`,
`perf`, `import`, `release`, `chat-feel`) are not re-planned. Every unit: fake provider, light and
dark, 390 and 1440, `npm run check` green, screenshots beside the matching mockup screenshot
(`sh docs/design/shell/shots.sh`), and the §8 list unchanged.

**S1 · tokens and sidebar** (first; the rest build on its tokens). Owns `packages/bot-ui/src/styles/theme.css`, `packages/bot-kit/src/roster/view.ts` (Sidebar order),
`apps/bot-web/src/app/shell/Sidebar.tsx`, `features/search/SidebarSearch.tsx`,
`features/roster/{RowBody,RosterSection,parts}.tsx`, `features/rooms/RoomsSection.tsx`,
`features/account/AccountEntry.tsx`. Reuse: T3 `ui/sidebar.tsx` (Header, Group, Footer; copy with
`npm run sync-ui -- add components/ui/sidebar.tsx`). Do: §1 tokens, §2. Accept: the sidebar at 1440
matches `home-1440-*.png` and `details-1440-*.png` left column (three circles, Rooms heading, one
preview line, face + Connect apps pill); no slug in any preview; the phone home unchanged.

**S2 · chat surface** (after S1). Owns `features/chat/ChatHeader.tsx`, `features/chat/Composer.tsx`
(layout classes only), `packages/bot-ui/src/chat/FeedRows.tsx` (`DayCaption` → the stamp),
`packages/bot-ui/src/chat/Cards.tsx` (`QuestionCard`, `ApprovalCard` radii only),
`packages/bot-ui/src/chat/PendingUserInput.tsx`, `features/chat/DecisionDock.tsx`. Not
`rowMotion.ts`, `Feed.tsx` or `MessageRows.tsx` `AssistantBody`: `chat-feel` owns those; agree the
bubble class change with it. Reuse: T3 `ComposerPendingUserInputPanel` (already the source of
`PendingUserInput`). Accept: `chat-1440-*.png`, `chat-390-*.png`; A–D pick an option; the question
answered from the feed sends the same reply the dock sent; approval behaviour unchanged.

**S3 · the Bot panel** (after S1; parallel with S2, S4, S5, S6). Owns `features/details/*` except
the Computer files S6 owns, `features/bots/{BotSettingsPage,EditBotPage,BotForm,IdentitySection,register}.tsx`,
`app/shell/DetailsPane.tsx`. Reuse: bot-ui `toggle-group` (segmented), `SettingsGroup`,
`settingsLayout`, `RightPanelSheet` (phone). Do: §4 and its table; mount S4's picker and S6's tab
through their exports (stub until they land). Accept: `details-*`, `advanced-*`, `subpage-*`,
`avatar-*` at 1440 and 390; every row in §4's table reachable in two taps; `/bots/$slug/edit?section=x`
lands on the same editor in the panel; no setting lost (diff the old page list against the new rows).

**S4 · model picker, effort and fallback** (parallel; M for the picker and effort, L with the fallback, which may be split off as its own unit). Owns new `packages/bot-ui/src/chat/ModelPicker.tsx`, the copies of
T3 `chat/ModelListRow.tsx` and `chat/ProviderInstanceIcon.tsx` (via `sync-ui`), a search-ranking
re-export in `packages/t3-adapter`, `features/bots/providers.ts`, new `features/bots/BotModelPicker.tsx`.
Do: §5 and §5.1 (the fallback switch also owns its code in `packages/t3-adapter` or the launcher, whichever starts turns). Accept: `picker-*.png`; typing filters across providers; a signed-out provider's Sign in
starts today's flow; This Bot / Every Bot each write the right setting (test it).

**S5 · account menu and Settings** (parallel). Owns `features/account/AccountMenu.tsx`, the pairing dialog it opens (reusing `features/settings/DevicesSettings.tsx`'s QR),
`features/settings/*` (`sections.ts`, `SettingsNav.tsx`, `SettingsPage.tsx`, the pages), and the T3
copy of `settings/SettingsSidebarNav.tsx`. Do: §6, §7. Accept: `account-*`, `settings-*` at 1440 and
390; every row id in `sections.ts` still reachable; old anchors redirect; ⌘, opens with no motion.

**S6 · Computer tab** (parallel). Owns `features/details/{ScreenPreview,ComputerPage,ComputerAddress,ComputerTabs,ComputerSites,ComputerDownloads}.tsx`
and exports `ComputerTab` for S3. Do: §4.1 on today's frames (the long poll). Sized follow-up, L:
port T3's preview-stream WebSocket with a two-frame acknowledgement window, and let the owner's
input go in beside the Bot's ("together"), next to today's Take over. Accept: `computer-*`, `browser-*`; Take over and give
back work as on today's page; the unavailable state names its reason.

Order: S1, then S2–S6 together; S3 merges last because it mounts S4 and S6.

Settings additions: S5 also builds the pages in [settings-plus.md](settings-plus.md) §1, mounting four
more units' exports (SP1 appearance, SP2 notification settings, SP3 voice settings, SP4 usage and the
desktop rows); their briefs and file ownership are in its §5.

Not in these six, sized for later (from the screens research, D15): a Talking style setting (M, our
own three guides as one system-prompt section the owner's instructions override), a Sessions page
(M), a sending cap and "ask before contacting other Bots" on the Permissions page (M), Delete all
conversations (S), managed sections with collapse and drag (M), a Give feedback slot that doubles as
the update notice (S, with `release`). Not taken (D15): full access by default, Bots changing app
settings from chat without a tap, accounts and upsell.
