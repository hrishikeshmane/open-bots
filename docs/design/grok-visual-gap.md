# Grok visual gap: surface-by-surface specs for the next wave

Status: audit, 2026-11-07. Read-only comparison of OpenBots 0.6.0-alpha.13 (dev app, dark, 1440×900
and 390×844) against the owner's Grok Bot screenshots. It supersedes `calm-ui.md` §0.1 ("T3's feel with
Grok's restraint") where they conflict: the owner's direction is now Grok parity (memory: "OpenBots
direction: Grok-like"), built from T3 parts ("Reuse T3 first"). We copy the feel and patterns. We never
copy Grok's assets, brand, illustrations or wordmarks. App logos come from each vendor's catalog icon,
which we already load (`AppMark` own icons).

**Sources.**
- Grok: `~/.t3/userdata/attachments/d44485e1-…-*.png`, read only. The shots are `0c4b` Connect Apps, `7e1b` Connect Apps with descriptions, `8952` Manage plugins and skills, `7bff` onboarding with Gmail/Outlook cards, `3acf` account menu and trial usage, `40b0` Bot side panel, `9afa` Settings › General, `5be1` Settings › Computer, `15a0`/`b52a` command palette, `7136` group chat "Offsite crew". `987d` and `f4c3` are OpenBots itself (the older rail shell and the question card). Wording comes from `/tmp/grokbot-teardown/out/en_messages.txt`.
- OpenBots: `/tmp/openbots-swarm/shots/visual-audit/00…15-*.png` and the code under `apps/bot-web/src`.
- T3: `vendor/t3code/apps/web/src` (written `$W` below).

**Lens.** Emil (`emil-design-eng`): unseen details compound; no animation on keyboard-opened surfaces such as the palette; press feedback `scale(0.97)`; popovers grow from their trigger. Apple (`apple-design` §12, §15, §16): depth from material and tone, not hairlines; type tracking set per size; simplicity, not minimalism. `make-bot-ui`: Grok's own help text says "Click this agent's name in the chat header, or press Cmd+Shift+I" to open the panel, with "Routines under the computer preview". The header name is the panel's door.

Measurements: the Grok shots are about 2× (traffic lights about 26px), so values below are CSS px at 1×. Colours
were sampled from the PNGs (`/tmp/openbots-swarm/visual-audit-scripts/sample.py`).

---

## 0. The global gap (fix first; every surface inherits it)

| | Grok | OpenBots today | Spec |
| --- | --- | --- | --- |
| Elevation | 4 grey steps, **no borders**: sidebar `#0e0e0e`, canvas `#121212`, surfaces (bubbles, cards, menus, composer, header pill, palette, Connect Apps modal) `#1f1f1f`, controls (ghost buttons, keycaps, chips, "+") `#272727`/`#282828`; selected row `#202020` (sidebar) / `#303030` (palette) | True black everywhere (`--canvas`/`--sidebar` `#000`, `--surface` `#111`, `--control` `#161616`, `--row-active` `#1a1b1b`), separated by 6–8% white hairlines (`border-border-soft`) | New dark tokens in `packages/bot-ui/src/styles/theme.css` `.dark`: `--sidebar:#0e0e0e; --canvas:#121212; --surface:#1f1f1f; --control:#282828; --row-hover:#1a1a1a; --row-active:#232323; --user-bubble:var(--surface)`. Remove `border` from cards, bubbles, composer and dialogs in dark (keep the 1px ring only in `prefers-contrast: more`). Revisits T3 #25778's "true black", which is the single biggest reason we look like T3 and not Grok. |
| Shape | Pills and big radii: buttons, chips, search, composer, header are `rounded-full`; cards/bubbles/menus ~18–20px; modal ~20px; keycaps 6px | 8px control radius (`--radius:.5rem`), `rounded-xl`/`2xl` cards, `rounded-lg` buttons and search | Buttons in chat, cards and dialogs: `rounded-full`. Cards/bubbles/menus/popovers: `rounded-[20px]`. Dialogs: `rounded-[22px]`. Inputs inside settings rows stay 10px. |
| Type | SF Pro, larger: chat body ~15px / ~20px leading, sidebar names 15px, previews 14.5px, titles 18–20px regular weight (not semibold), section labels 14px muted regular | 14px body / 1.6 leading, 13px previews, 14.5px semibold headers, 16px semibold section headings | Body `text-[15px] leading-[1.38]`; sidebar name 15px `font-medium`, preview 14px; dialog titles `text-[19px] font-medium tracking-[-0.01em]`; section labels `text-[13.5px] text-muted-foreground font-normal`. Never bold section headings (Apple §15: hierarchy from size and tone). |
| Primary action | White pill `#f5f5f5` / near-black text ("Authorize", "See Unified Plans", "Get started"); secondary is `#282828` pill; destructive red pill ("Reset") | Mixed: `secondary` dark small buttons, outlined full-width buttons, white save | One `Button` rule: `primary` is a white pill, `secondary` a `bg-control` pill with no border, `destructive` a red pill. Height 32 in cards, 36 in dialogs. Add `:active scale(.97)` (`press` class) everywhere. |
| Accent | The Bot's colour drives the user bubble, the voice button and "Accent: Bot color"; system blue (`#106ed2`) is for toggles | Neutral; "Colored bubbles" is opt-in and off | Turn tinted bubbles on by default and make them **solid** (`--user-bubble: var(--bot)` with white text when contrast ≥ 4.5, else the current 22% mix). Use system blue for `Switch` checked. Settings › Appearance gets "Accent: Bot color / Neutral". |

T3 delivers: `bot-ui/components/button.tsx` (variants), `switch.tsx`, and `$W/components/settings/ThemeSettings.tsx` + `ProviderAccentColorPicker.tsx` (an accent picker pattern).

---

## 1. Sidebar, footer and account menu

**Grok** (`3acf`, `7bff`, `40b0`). The sidebar is ~295px wide on `#0e0e0e`, with no search field. At the top right, beside the traffic lights, sit two 34px round buttons (search and "+") on `#1f1f1f`. Each row is a 36px face, a 15px name and a 14.5px muted preview, with a ~54px pitch. Rows show no times (the newer shots) and no dividers. The selected row is `#202020` with a 12px radius. The footer is the avatar (36px circle, initials) and your full name ("Hrishikesh Mane", 15px), plus a 36px round "apps" button (a grid+ glyph) at the right. Before any app is connected, the name is replaced by a wide pill: "Connect apps" with three tiny app icons. The account menu (`3acf`) rises from the footer on `#1f1f1f` with a 16px radius. It has one-line 15px rows with a 16px icon each: "Trial usage · 100% used ›" (submenu: "Trial usage / Resets in 3 days", divider, "Manage usage"), "Get Grok Bot for mobile", "Support ›", "Settings", then a divider, "Add account", "Log out". Badges on faces: an orange star dot on the primary Bot.

**OpenBots** (`00`, `01`). A 263px sidebar on `#000` with a grain texture. A "Search" text field takes the top row, with a bare "+". Rows show a 36px face, a 14px name with a star icon and a **time** ("11:03 PM"), and a 13px preview, with a hairline between groups. The footer has "HR" and "Hrishi", and a bare plug icon. The account menu has two-line rows with descriptions: "Connect apps / Connect apps" (it repeats itself), "Providers / Claude: Off", "Appearance" with an inline 3-way segmented control, "Settings / Default model, notifications, sandbox, …" with ⌘, and a version footer. A header card shows "Hrishikesh's MacBook Air · connected". When the Bot panel opens at 1440, the whole sidebar **collapses to a 64px rail** (`03`). Grok keeps the full sidebar and narrows the chat instead.

**Gap.** The search field instead of a round button, the times, the hairlines, the plug instead of the apps button, the menu rows with descriptions and duplicated text, and the rail collapse.

**Spec.**
1. Desktop header: drop the `SearchField` from the `top` slot. Instead, right-align two `size-[34px] rounded-full bg-surface` buttons (Search → the command palette, + → New Bot), with the window drag region on the left (`Toolbar.tsx` `SidebarHeader`). Keep the field on phones (`15` already matches Grok's phone layout).
2. Rows (`roster/RowBody.tsx`): `ROW_GRID` becomes `py-[9px] rounded-xl`, the name `text-[15px]`, the preview `text-[14px] text-muted-foreground`. Remove `<time>` from desktop rows. It moves to the row tooltip; the hover Pin/More swap stays. Replace the `PrimaryStar` icon with Grok's corner badge on the face: a 12px warning-coloured dot with a 2.5px canvas ring and a star glyph inside. Remove group hairlines (`SidebarSectionHeading quiet`) and keep only a 10px gap.
3. Width: `--sidebar-width: 292px` (it is 264px today). Do not swap to the rail when the details pane opens. The rail only appears on ⌘B or under 1100px.
4. Footer (`account/AccountEntry.tsx`): show the avatar (36px) and the **full** owner name in 15px. When 0 apps are connected, the right side is a `rounded-full bg-surface h-11 flex-1` "Connect apps" pill with up to three 16px `AppMark` icons of the recommended apps. When ≥ 1 app is connected, it is a 36px round `bg-surface` button with the `LayoutGridIcon`+plus glyph (lucide `LayoutGrid`/`SquaresPlus`), opening Connect apps.
5. Account menu: single-line `MenuItem`s, 15px, 16px icons, `rounded-[16px] bg-surface p-1.5`, no descriptions. Order: "Usage · {n}% used ›" (a submenu holding `PlanCard`'s figure, "Resets in {n} days" and "Manage usage"), "Get OpenBots for your phone" (Settings › Phone pairing), "Help ›" (Keyboard shortcuts, Report a problem), "Settings ⌘,", a separator, then "Add a computer" (pair another server) and "Disconnect". Appearance moves to Settings and the palette. Connection health stays as the avatar's dot only.

T3 delivers: `$W/components/sidebar/SidebarChrome.tsx` (footer row metrics), `ui/menu.tsx` (`MenuSub*`), `$W/components/usage/UsageLimits.tsx` (the usage figure in the submenu).

---

## 2. Chat header

**Grok** (`3acf`, `40b0`, `15a0`). There is **no bar and no divider**. A centred floating pill (`#1f1f1f`, `rounded-full`, ~36px tall) holds the 20px face and the 15px name. Content scrolls under it with a top fade. At the top right is "Share" as a `#1f1f1f` pill, which becomes a round share icon when the panel is open. When the panel is open, its round ✕ sits at the far right. Clicking the name opens the Bot panel (`make-bot-ui`: "Click this agent's name in the chat header, or press Cmd+Shift+I").

**OpenBots** (`00`, `02`). A 52px bar with `border-b`. The name is left-aligned at 14.5px semibold with a ⌄ that opens a menu (Home chat, New chat, All chats…, Memory, Files, Computer). The panel toggle is a square icon at the right. Phones already have Grok's pill (`ChatHeader.tsx` lines 214–240).

**Gap.** The bar and divider, the left alignment, the name opening a menu instead of the panel, and no Share.

**Spec** (`features/chat/ChatHeader.tsx`).
- Desktop uses the phone's pill: `absolute inset-x-0 top-0 z-10` with a gradient fade `from-canvas` 18px. The pill is `h-9 rounded-full bg-surface ps-1.5 pe-3 gap-2 text-[15px] font-medium`, centred over the **chat column** (not the window). Remove `border-b`.
- Clicking the pill toggles the Bot panel. Bind `mod+shift+i` as well, keeping `mod+\`. The chats menu (New chat, All chats, Home chat) moves to a `⌄` *inside* the panel's header and to the palette. Memory, Files and Computer become panel rows (§6).
- Right side: a `rounded-full bg-surface h-9 px-4` "Share" button (Export this Bot / copy a chat link). It becomes a 36px round icon while the panel is open. Drop the square panel toggle; the pill is the toggle.
- Motion: none on open/close of the pill. The panel itself slides 200ms `--ease-out` (Emil: the panel is occasional; the pill is pressed many times a day).

T3 delivers: `$W/components/chat/ChatHeader.tsx` (floating header layout), `ChatGptSharingControl.tsx`/`GuestShareControls.tsx` (a share control shape), and `$W/components/chat/PanelLayoutControls.tsx`.

---

## 3. Messages

**Grok** (`3acf`, `40b0`, `7bff`, `7136`). **Every bot message is a bubble**: `#1f1f1f`, ~20px radius, 14px/12px padding, 15px text with ~1.38 leading, bold run-in labels ("**Send me everything now:**"), max ~75% of the column, column max ~680px. Consecutive bot bubbles stack with a 6px gap. The user bubble is a **solid Bot colour** pill (`rounded-full` while one line, 20px when it wraps) with white text, right-aligned. Hover shows three ghost icons (emoji, reply, ⋯) **beside** the bubble, vertically centred. A reaction is a small round emoji chip overlapping the bubble's bottom-left (`7136`). Date and time separators are centred, muted, 14px ("Thu, Oct 15 11:34 PM", "3:40 PM"), and show only after a gap. There is no avatar or name per message in a DM.

**OpenBots** (`00`, `13`). Bot replies are **plain text** on the canvas, with a 14px body. Only intro bubbles have a card, and that card has a hairline border. User bubbles are `#1e1e1e` `rounded-2xl` grey. Work lines read "Worked for 1.0s · Ran a command ›", and "Denied" shows with an icon. The hover toolbar floats above the row (React, Quote, Copy, Copy link, Read aloud, Send again: six actions). Separator: "Today".

**Gap.** No bot bubble, the grey user bubble, a smaller and looser type, too many hover actions, and the toolbar placement.

**Spec** (`packages/bot-ui/src/chat/FeedRows.tsx`, `AssistantBody`, `UserBubble`).
- `AssistantBody` wraps its text in `w-fit max-w-[min(100%,40rem)] rounded-[20px] bg-surface px-4 py-3 text-[15px] leading-[1.38]`. Code blocks, tables and file cards may run full width inside it. Work lines and "Denied" stay **outside** the bubble as quiet 13px lines above it (they are status, not speech).
- `UserBubble`: `rounded-[20px]` (full while it is one line: measure with `line-clamp` or a `data-single` ResizeObserver), `bg-(--user-bubble)` solid Bot colour, `text-white`, `px-4 py-2.5`, `max-w-[75%]`.
- Hover actions: three 28px ghost icon buttons (React, Reply/Quote, ⋯) in a flex row **beside** the bubble's end, vertically centred, appearing instantly (T3 #25251) under `(hover:hover)`. Copy, Copy link, Read aloud, Send again and Edit move into ⋯.
- Reactions: 24px round `bg-control` chip with a 2px canvas ring, at `-bottom-2 start-3` of the bubble.
- Separators: show a time only after a 15-minute gap, in the format "Thu, Oct 15 11:34 PM" (older than today) or "3:40 PM", `text-[13px] text-muted-foreground`.
- Stagger: none (repeated; Emil). A newly arriving bubble fades in with `opacity` and `translateY(4px)` at 180ms ease-out.

T3 delivers: `$W/components/chat/TimelineAssistantRows.tsx`, `TimelineUserMessageRow.tsx` (the `bg-message` bubble), `MessageCopyButton.tsx`, `TimelineSystemDivider.tsx` (separators), `ChatMarkdown.tsx`.

---

## 4. Composer

**Grok** (`3acf`, `40b0`, `7bff`, `7136`). A floating **pill**: `#1f1f1f`, `rounded-full`, ~44px tall, no visible border. At the left is a 30px round `#272727` "+" button. The placeholder reads "Message {Bot}" at 16px muted. At the right sit a 30px ghost mic (dictate) and a 30px **voice chat** circle filled with the Bot's colour (waveform glyph). There is no send arrow until there is text. Group chat: a white mic circle only. Above the composer, banners are a `#1f1f1f` 16px-radius card ("Your free usage is used up · See Usage · [See Unified Plans] ✕").

**OpenBots** (`00`). A `rounded-xl` box, 46px tall, with a hairline border. It has a bare "+", a 14px placeholder, a ghost mic, and a grey send circle that is always visible. There is no voice-chat button. The approval dock is an amber-bordered card above the composer (`10`).

**Gap.** Box versus pill, the always-visible send, and no voice mode.

**Spec** (`features/chat/Composer.tsx`, `bot-ui/chat/ComposerSurface`).
- The frame is `rounded-[24px]` (it acts as a pill while one line and grows as a 24px-radius box when multi-line), `bg-surface`, with no border in dark and `shadow-composer`. `min-h-11`, `ps-1.5 pe-1.5`.
- "+" is `size-[30px] rounded-full bg-control`. The text is `text-[15px]`. The placeholder stays "Message {Bot}".
- Right cluster: mic (ghost, 30px). Then **either** send (`size-[30px] rounded-full bg-primary text-primary-foreground`, shown only when there is a draft or attachments) **or** voice chat (`size-[30px] rounded-full bg-(--bot) text-white`, `AudioLinesIcon`) when it is empty. Swap them with a 120ms opacity/scale(.9→1) crossfade. The state change is the purpose (Emil).
- Banners above it: one component, `rounded-[16px] bg-surface px-4 py-3`, a leading 20px status icon, a 15px message, then a ghost secondary and a white primary pill, then ✕. Used for usage-limit, provider-off and update.

T3 delivers: `$W/components/chat/ComposerSurface.tsx`, `ComposerPrimaryActions.tsx`, `ComposerSpeechButton.tsx` + `VoiceInputPill.tsx` (dictation and voice), `ComposerBannerStack.tsx` / `ComposerBanner.tsx`, `UsageLimitRecoveryBanner.tsx`, `ComposerUsageLimits.tsx`.

---

## 5. Question and connect cards in chat (onboarding included)

**Grok question card** (`3acf` top, `7bff` top). An inline bubble (`#1f1f1f`, 20px radius) **in the transcript**. The question is the 16px title ("What would you like to call me? You can always change this later."). Options are rows led by a **lettered keycap** (A/B/C, 24px, `#282828`, 6px radius) and a 15px label. There are no radio circles and no "Required" badges. An answered option collapses to the chosen row.

**OpenBots question card** (`07`, `f4c3`). It is docked above the composer, not inline. It has a header ("Updates"), step dots, collapse ⌄ and ✕. Each option has a **radio circle at the left and a keycap at the right**. The footer reads "Waiting since 8:29 PM". The older version used amber "Required" labels and an amber border.

**Spec** (`features/chat/PendingUserInput*`, `DecisionDock.tsx`).
- Keep it docked (the composer must stay reachable), but restyle it as a Grok bubble: `rounded-[20px] bg-surface p-4`. The title is the question at 16px `text-strong`. The header word ("Updates") becomes a 13px muted eyebrow with "1 of 3" at the right, replacing the dots.
- Options: `grid-cols-[24px_1fr] gap-3 h-10 rounded-xl px-2 hover:bg-row-hover`, with the keycap **at the start** (`bg-control rounded-[6px] text-[13px] font-medium`) and the radio removed (the keycap *is* the selector: `aria-checked` on the row; selected = `bg-primary text-primary-foreground` keycap). The last row is "Something else…" (`allowCustomAnswer`).
- Footer: no "Required" text. Show "Waiting since …" only after 60s, as is done today. Skip is a ghost pill; there is no Answer button for single-select (pick = answer). Multi-step: Next.
- Answered questions stay in the transcript as the bubble with one chosen row and a ✓, like `FirstRun`'s answer row (`13` already does this for the name questions).

**Grok connect card** (`7bff`). A `#1f1f1f` card with a 20px radius and 16px padding. It shows a 44px real app logo on a white 12px tile, a 16px name with a blue verified check, and a subtitle "Connected · 2 Accounts" or "Let Grok Bot use Outlook". At the right is "Manage" (`#282828` pill) when connected or "Authorize" (white pill) when not. When connected, a second row holds **account chips**: a pill with a 1px border, the email and a green ✓, and "+ Add another account" as ghost text at the right. Under each card, outside it, a 13px muted caption: "Grok Bot always asks before making changes. Disconnect at any time."

**OpenBots connect card** (`13`, `FirstRun.tsx` `FirstRunApp`). A hairline-bordered `rounded-2xl bg-surface` card, a 40px **generic glyph tile** (a lucide mail icon on red) when the catalog has no own icon, 14px/12px text, and a "Connect" secondary small button. "Connected" is an outline badge. There are no account chips and no caption.

**Spec** (`FirstRun.tsx` `FirstRunApp`; reuse in `AppRequestRow.tsx` and `PrimaryOffer.tsx`).
- `grid-cols-[44px_1fr_auto] gap-x-3 rounded-[20px] bg-surface p-4`, with no border. `AppMark size={44}` on a white `rounded-[12px]` tile. Ship catalog logos for the first-run set (Gmail, Google Calendar, Outlook, Slack, Notion, Linear, GitHub) so the glyph fallback never shows on first run.
- Name `text-[16px] font-medium` + `BadgeCheckIcon size-4 text-info-foreground` for first-party catalog apps. Subtitle `text-[14px] text-muted-foreground`: "Let {Bot} use {App}" / "Connected · {n} account(s)".
- Action: "Connect" (white primary pill) or "Manage" (`bg-control` pill), 36px tall.
- Connected: the accounts row is `mt-3 flex flex-wrap gap-2` with chips `h-8 rounded-full border border-border px-3 text-[14px]` + `CheckIcon text-success`, and at the end a ghost "+ Add another account".
- Caption under the card: `mt-2 px-4 text-[13px] text-faint`, "{Bot} asks before it changes anything. Disconnect any time." Show it once under the last card of a group, not under each card.
- Intro bubbles (`FirstRun` `Bubble`): drop `border`, use `rounded-[20px] bg-surface text-[15px]`.

T3 delivers: `$W/components/chat/LinkRequestCard.tsx` and `SecretRequestCard.tsx` (in-chat request cards), `ComposerPendingUserInputPanel.tsx` (the option-key panel we already follow), `ui/kbd.tsx`.

---

## 6. Connect apps catalog and Manage (Your apps)

**Grok** (`0c4b`, `7e1b`, `8952`). The modal is ~760px wide on `#1f1f1f` with a 20px radius and no border. The title is "Connect Apps" at 20px regular. At the right of the title sits the stacked icon row and "7 connected ›", which opens Manage. Below are a **pill search** ("Search across apps and skills", `rounded-full`, `#1f1f1f` with a subtle border) and a "Bot templates ↗" pill. Category **pills** come next (`#282828`; selected white with dark text): All, Password Managers, Productivity, Communication, Design, Code, More ⌄. Sections are "Recommended for you", then one section **per category**, each with a muted "View all" at the right. The grid has 2 columns, and each row is a 40px logo tile (10px radius), a 15px name, a 14px one-line description and a `#282828` "Connect"/"Add" pill. Sections sit ~32px apart. **Manage** (`8952`): "‹ Connect Apps" back crumb, "Manage plugins and skills" 18px, "Installed" muted label, a 2-col grid of logo + name + "1 connector, 33 skills", with the right side reading "Connected" (green text) or "Authenticate" (pill), then "Show all 7 plugins", then "Private skills": "No private skills yet. Ask your Bot to create one for you."

**OpenBots** (`05`). The modal is 768px on **black** with a border, and the title is "Connect apps" at 20px **semibold**. The search is a `rounded-lg` bordered field with a white focus ring. Categories are flat text toggles. "Recommended" is followed by "All apps", which **repeats the same three apps**. The tiles are glyphs (Atlassian is a plug icon). There is an "Add from a URL" row, and the footnote mentions Claude/Codex. "N connected ›" exists but is hidden at 0. "Your apps" exists (`ConnectAppsPage.tsx` `yours`).

**Spec** (`features/connectors/ConnectAppsPage.tsx`, `AppCard.tsx`, `dialogStore.ts`).
- `DialogPopup` `max-w-[760px] rounded-[22px] bg-surface` (dark: `#1f1f1f`), no border. Title `text-[20px] font-medium`.
- Search row: `SearchField` variant `pill` (`rounded-full h-10 bg-canvas/40 border-border`), placeholder "Search apps and skills, or paste a URL". At the right, a "Bot templates ↗" pill linking to `/bots/new`.
- Categories: the `ToggleGroup variant="pill"` must *render* as pills (`h-8 rounded-full bg-control px-3.5 text-[14px]`; pressed `bg-primary text-primary-foreground`). Today it renders as text tabs, which points to a missing style.
- Sections: "Recommended for you", then each category that has apps, each section capped at 4 rows with "View all" (which sets the category pill). **Never render "All apps" when it would repeat Recommended**: with ≤ 8 apps total, show one "All apps" section only.
- Row (`AppCard`): `grid-cols-[40px_1fr_auto] gap-x-3 py-2`, logo tile `rounded-[10px]`, name 15px, description 14px truncate, action a `bg-control` pill (`Connect` / `Add` / green text "Connected" for connected ones, which then open Manage).
- "N connected ›" always shows once ≥ 1 is connected. The Your apps view is retitled "Manage apps and skills", with "Installed" (2-col, "1 connector, N skills", Connected/Sign in again) and "Your skills": an empty line "No skills yet. Ask a Bot to make one for you." (plain muted text, not a boxed empty state).
- The footnote moves into a `?` tooltip beside the title. "Add from a URL" becomes the last row of search results and a "More ⌄" entry.

T3 delivers: `bot-ui/components/toggle-group.tsx` (pill variant), `ui/discovery-list.tsx` (T3's catalog list), `$W/components/settings/IntegrationsSettings.tsx` (the installed list), `ui/dialog.tsx` `DialogPanel` (scroll fade).

---

## 7. Bot side panel

**Grok** (`40b0`, `0c4b` right). A ~300px column on canvas `#121212`, with a 36px round ✕ at the top right. The **hero** is a 72px Bot face centred, with the name at 20px below it. Then a **segmented tab** "Activity | Library" (`rounded-full`; selected `#2a2a2a`). Under Activity:
- "Suggested" label with "Hide" at the right, then a grouped card (`#1f1f1f`, 16px radius) with chevron rows: "Add to Slack ›", "Create a routine ›".
- "Computer" card: "Bot's computer / Asleep" with a live thumbnail of the screen at the right.
- "Voice chat" card: rows "Voice [Helix ⌄]", "Speed [1x ⌄]", "Language [Auto-detect ⌄]" as ghost selects.

Routines live under the computer preview (`make-bot-ui`).

**OpenBots** (`03`). A small gear and ✕ at the top. A large 16:9 "Computer is off" tile, then "OpenBot's screen · Off", then "Routines +" with "No routines yet.", then "Asks first · No apps". There is no hero, no tabs and no grouped cards, and the sidebar collapses to a rail.

**Spec** (`app/shell/DetailsPane.tsx`, `features/details/register.tsx`).
- Header: a 36px round `bg-surface` ✕ at the top right. The gear moves to a "Bot settings" row at the bottom of the panel and to the hero's ⋯.
- Hero (a new section, order 5): `BotAvatar size={72}`, name `text-[20px] font-medium` centred, `mt-6 mb-4`. A ⌄ beside the name opens the chats menu from §2.
- Tabs: `ToggleGroup` pill segmented "Activity" / "Files" (Grok's "Library": we name it for its content, Apple §16 "specific labels"). Files holds Memory, Files and Chats.
- Activity, top to bottom, each as `section label (13.5px muted) + optional "Hide"` over a `rounded-[16px] bg-surface` grouped card with 48px rows. First "Needs you" (only when there is something). Then "Suggested", up to 2 next steps from readiness: "Connect Gmail ›", "Create a routine ›", "Add to Telegram ›". Then "Computer", one row "{Bot}'s computer / Asleep·Working·Off" with a 96×60 `ScreenPreview` thumbnail at the right that expands to the Computer page, and the **Routines** rows directly below it inside the same card. Then "Voice chat" (Voice, Speed, Language selects, once voice ships). Last, the safety line folds into a "Permissions ›" row ("Asks first").
- Width: 300px. Opening the panel never rails the sidebar (§1.3).

T3 delivers: `$W/components/RightPanelTabs.tsx`, `chat/ChatRightPanel.tsx`, `ThreadDetailsPanel.tsx` / `ThreadDetailsSection.tsx` / `ThreadDetailsCard.tsx` (grouped cards), `ThreadAutomationsPanel.tsx` (routines list), `settings/VoiceSettingsPanel.tsx` + `SpeechLanguageSelect.tsx` (the voice rows), `RightPanelSheet.tsx` (tablet).

---

## 8. Settings modal

**Grok** (`9afa`, `5be1`). The modal is ~800×560 on `#121212` with a 20px radius. The left nav is ~180px with 15px rows (icon + label), the selected row `#242424` with a 10px radius: General, Computer, Permissions, Vault, Usage & Billing, Updates. The content title ("General") is 19px regular. **Section labels are 14px muted** ("Account", "Appearance", "Your computer", "Manage devices", "Bot's computer"). **Grouped cards** are `#1f1f1f` with a 16px radius, no border and ~56px rows, the label at 15px with an optional 14px muted description. Controls sit at the right: ghost selects ("Follow System ⌄", "Ask every time ⌄", "Bot color ⌄"), blue switches, pill buttons ("Add account", "Sign Out", "Update", red "Reset"). The Account card has a 44px avatar, name, email + copy, and the buttons. Manage devices: a device icon, the name, then "● Computer · Online now" (green dot) / "iOS · Last opened 8 hours ago", with a per-device select and ⋯.

**OpenBots** (`06`, `11`). The modal is **1280×820** on black (near full-screen), with a breadcrumb header "Settings / General" and a divider. Nav: General, Providers, Notifications, Channels, Phone, Safety, Advanced, About. The content column is centred with ~100px gutters. Section headings are 16px **semibold white** ("You", "New Bots", "Routines", "Appearance"). Cards are hairline-bordered `rounded-lg`, with bordered inputs, a "Save" button beside the time zone, white switches, and the theme as an icon segmented control. Devices live under **Phone**.

**Spec** (`features/settings/SettingsPage.tsx`, `rows.tsx`, `sections.ts`; Bot settings `features/bots/BotSettingsPage.tsx` the same).
- `AppRouteModal` `w-[min(820px,92vw)] h-[min(600px,88vh)] rounded-[22px] bg-canvas`. The nav column is `w-[188px] p-2` with no divider line (tone only). Drop the breadcrumb; the title `text-[19px] font-medium` sits at the top of the content, `px-8 pt-7`.
- Section label: `px-4 pb-2 pt-6 text-[13.5px] text-muted-foreground font-normal`. The card is `rounded-[16px] bg-surface` with no border, rows `min-h-14 px-4`, label 15px, description 13.5px muted. Separators between rows are a 1px `bg-white/5` inset by 16px (Apple grouped list).
- Controls: `Select` trigger as a ghost (`bg-transparent hover:bg-control rounded-lg h-8 px-2.5`, value + ⌄); `Switch` checked in system blue; autosave on blur (drop "Save").
- Nav regrouped as General (Account card at the top: owner name, this computer, "Add a computer", "Disconnect"), **Computer** (Execution on this computer: "Ask every time ⌄", Manage devices taken out of Phone and pairing a phone moved into it, Bot's computer: Update / Reset in red), Permissions (today's Safety), Apps & channels (Providers and Channels), Notifications, Usage, Updates & about. Advanced folds into About › Advanced.
- Account card: 44px initials avatar, name 15px, the computer name 14px muted with a copy button, then the pills.

T3 delivers: `bot-ui/components/SettingsGroup.tsx` + `settingsLayout.tsx` (already copied; restyle tokens), `$W/components/settings/SettingsSidebarNav.tsx`, `AuthorizedClientsSettings.tsx` (devices list), `AppearanceSettingsPanel.tsx`, `DeviceSourcesSettings.tsx`, `ui/select.tsx`, `ui/switch.tsx`.

---

## 9. Command palette

**Grok** (`15a0`, `b52a`). ~640px wide on `#1f1f1f` with a 20px radius. The input is **24px text** with no divider below it: "Search Bots, Chats, Settings...". At rest it shows three groups:
- **Bots**: a 28px face, a 16px name and a 15px muted preview line, with `⌘1`–`⌘5` keycaps at the right (`#282828`, 6px radius).
- **Actions**: a 28px round `#282828` icon, "New Bot ⌘6", "New group chat ⌘7", "Keyboard shortcuts / Help ⌘8", "Connect Apps / Search across apps and skills ⌘9", "Check for Updates / Updates".
- **Settings**: a round icon with "Settings › General", "Settings › Computer".

Rows are ~56px; the selected row is `#303030` with a 16px radius.

**OpenBots** (`04`). 576px wide with a 14px input placeholder ("Search Bots, messages and commands…"). "Jump to" shows an 18px face and the name (no preview), with a "● Needs you" chip. Then **~60 text-only commands** at rest: Find in chat, New Bot…, New blank Bot, Import Bot…, Hidden Bots, Edit/Export/Duplicate/Hide/Delete this Bot, … "Move OpenBot out of Daily", "Tag OpenBot…". A footer reads "↑ ↓ Navigate · Enter Run".

**Spec** (`app/shell/CommandPalette.tsx`, `paletteFilter.ts`, registry `group`s).
- `CommandDialogPopup` `max-w-[640px] rounded-[22px] bg-surface`. `CommandInput` `h-16 text-[22px] tracking-[-0.01em]` with no border-bottom, placeholder "Search Bots, chats and settings…".
- At rest (empty query) show only: **Bots** (every Bot: 28px face, name 15px, preview 14px muted single line, `⌘1…⌘9` for the first nine, with "Needs you" shown as the face badge, not a chip), **Actions** (New Bot ⌘N, New room, Connect apps, Keyboard shortcuts ?, Check for updates), **Settings** (one row per section, "Settings › General"…). Everything else (this-Bot verbs, move/tag, diagnostics) appears **only when typed**. Add a `rest: true` flag on `RegistryCommand` to opt in.
- Rows `min-h-14 rounded-[14px] px-3 gap-3`. A leading 28px round `bg-control` icon for actions, the face for Bots. `CommandShortcut` as `Kbd` (`bg-control rounded-[6px] px-1.5 h-6 text-[12.5px]`). Drop the footer.
- No open/close animation (Emil: used 100+ times a day). Register `mod+1…9` to jump to the nth Bot.

T3 delivers: `$W/components/CommandPaletteContent.tsx`, `CommandPaletteResults.tsx`, `CommandPaletteThreadItems.tsx` (title and subtitle rows), `ui/command.tsx`, `ui/kbd.tsx`.

---

## 10. Group chats (rooms)

**Grok** (`7136`). The sidebar row has a **cluster of 3 faces** (two overlapping, one above) at 36px and the name "Offsite crew". In the transcript, each Bot reply shows its **name as a 14px muted label above its bubble**, with no avatar. Bubbles are `#313130` on `#242423` (a lighter scheme in that shot; on our tokens, `bg-surface`). Mentions are inline chips: a 16px face + the Bot's name in its colour. Lists use ✓ glyphs. Your bubble is light (`#ececec`, dark text) in groups. The reaction is a chip on the bubble's corner, with time separators centred. The composer reads "Message Offsite crew" with only a mic. The palette has "New group chat ⌘7". Copy: "Group chats use more of your usage: every Bot reads each message".

**OpenBots** (`09`, `RoomMessages.tsx`, `RoomsSection.tsx`). Rooms are made on a form page: Name, What it's for, Bots (2 to 6) checkboxes, "Daily budget (thousands of tokens)" 1000, a "Make the room" grey button. Rows show 2 diagonal faces. Messages use Slack-style rows, a 28px avatar + 13.5px semibold name + plain text, with no bubble.

**Spec.**
- Transcript (`RoomMessages.tsx`): reuse §3's bubble. The first message of a run has a `text-[13.5px] text-muted-foreground ps-4 mb-1` name label (the Bot's name, coloured on hover). The avatar is removed on desktop (Grok); on phones too. Mentions render as `inline-flex items-center gap-1 text-(--bot)` + a 16px face (`PeerMarkdown` mention node).
- Faces: a 3-up cluster (`RoomsSection.tsx`): face A 20px at the top centre and B/C 20px at the bottom left/right, inside 36px.
- New room: a **dialog**, not a page (from the palette "New group chat", the sidebar "+" menu, or a Bot's ⋯). Fields: Name (placeholder "Offsite crew"), Bots as a face picker (tap faces; selected = ring in the Bot colour). The budget folds under "Usage ›" with a default, and the line "Group chats use more of your usage: every Bot reads each message." Primary: a white pill "Create group chat".
- Name the feature "Group chat" in UI copy (Grok's word, and plainer than "room").

T3 delivers: `ui/dialog.tsx`, `ui/checkbox.tsx` → our face picker, `$W/components/chat/TimelineAssistantRows.tsx` for bubble reuse.

---

## 11. Empty states

**Grok.** Empty states are **inline sentences** in the place the content would be, with no box and no illustration. They tell you who can fill them: "No private skills yet. Ask your Bot to create one for you." The panel's Suggested card replaces "nothing here" with next steps.

**OpenBots.** Mixed. "No apps connected yet" is a hairline-bordered card with a full-width outlined "Connect apps" button (`12`). "No routines yet." is a bare line (`03`). Home: "Pick a Bot to chat with / Or make one. It asks before it acts."

**Spec.**
- One rule: an empty list is a 14px muted sentence with an inline action link, inside the card it would fill. "No routines yet. Ask {Bot} to make one, or [create one]." "No apps yet. [Connect apps]". Remove bordered empty cards (`BotAppsPage`).
- Home with Bots and none selected: open the primary Bot's chat (Grok never shows a picker page). With 0 Bots: the onboarding chat (§12).
- Use `Empty` only for full-page errors (not connected, not found).

T3 delivers: `ui/empty.tsx` (full page only), `$W/components/NoActiveThreadState.tsx` (the pattern to replace).

---

## 12. Onboarding

**Grok** (`7bff`). It is entirely a chat with the primary Bot:
1. The name questions ("What would you like to call me? You can always change this later.") are lettered option bubbles.
2. "Grok Bot it is! Nice to meet you, Hrishikesh."
3. "A little about me:" with bullets.
4. "Connect your email and I'll find something I can take care of for you right away. Nothing gets sent without your approval. Or tell me what you need help with."
5. Gmail and Outlook connect cards, each with the caption below it.

The sidebar footer shows the "Connect apps" pill until something is connected, and the row preview reads "Connect Outlook".

**OpenBots** (`13`, `14`, `FirstRun.tsx`). The flow and copy are already the same. The visuals differ: the answered name questions are inputs with ✓ in a bordered card, the bubbles have hairlines, and the app cards use glyph tiles. `/welcome` redirects to the chat once set up (`10`).

**Spec.**
- Restyle only, per §3 and §5. Bubbles have no border at 15px. The name questions get a lettered suggestion row ("A  Hrishi" from the computer's account name, "B  Something else…") instead of a bare input. The chosen answer collapses to one keycap row with ✓.
- Gmail + Calendar (or Outlook on a Microsoft account) cards use real logos and the caption. Once connected, the card turns into the Connected · accounts chips form in place (no new message).
- While 0 apps are connected, the primary Bot's sidebar preview reads "Connect Gmail" (as Grok does) and the footer shows the Connect apps pill (§1.4).
- A first bubble appearing on first run may stagger 60ms per bubble (Emil: rare and first-time, delight allowed). Reduced motion: opacity only.

T3 delivers: `$W/components/onboarding/WelcomeWizard.tsx` / `FirstRunGate.tsx` (gate only; the chat stays ours), `$W/components/chat/LinkRequestCard.tsx`.

---

## 13. Ranked: the 12 highest-impact gaps

| # | Gap | Where | Effort |
| --- | --- | --- | --- |
| 1 | Grey elevation scale with no hairlines (`#0e/#12/#1f/#28`), instead of true black + borders | `theme.css` `.dark` | S, global |
| 2 | Bot replies as `#1f1f1f` 20px bubbles at 15px/1.38, user bubble solid Bot colour | `FeedRows.tsx` | M |
| 3 | Floating centred header pill that opens the Bot panel (⌘⇧I); no bar/divider; Share | `ChatHeader.tsx` | M |
| 4 | Pill composer with a Bot-coloured voice button; send only with a draft | `Composer.tsx`, `ComposerSurface` | M |
| 5 | Bot panel: hero face + name, Activity/Files tabs, grouped cards (Suggested, Computer + Routines, Voice) | `DetailsPane.tsx`, `details/*` | L |
| 6 | Command palette at rest: Bots with previews + ⌘1–9, 5 actions, Settings; 22px input; verbs only when typed | `CommandPalette.tsx` | M |
| 7 | Settings: 820px modal, muted section labels, borderless grouped cards, ghost selects, blue switches; a Computer section with Manage devices | `SettingsPage.tsx`, `rows.tsx` | M |
| 8 | Connect cards in chat: real logos, verified mark, Connect/Manage pill, account chips, the asks-first caption | `FirstRun.tsx` | S |
| 9 | Connect apps: pill search and chips, per-category sections with View all, no duplicate All apps, Manage view | `ConnectAppsPage.tsx` | M |
| 10 | Sidebar: round Search/+ buttons, no times, 15px rows, 292px, no rail on panel open | `RowBody.tsx`, `Toolbar.tsx`, layout | S |
| 11 | Footer + account menu: Connect apps pill / apps button; single-line menu with Usage › submenu | `AccountEntry.tsx` | S |
| 12 | Question card: lettered keycaps at the start, no radios or Required, bubble styling | `PendingUserInput`, `DecisionDock.tsx` | S |

Then group chats (§10) and empty states (§11). §12 falls out of 2, 8 and 12.

**Order.** Do 1 first: it is one file and changes every surface. Do 2, 3 and 4 together, because the chat reads as one surface. 10 and 11 are cheap and visible. Then 6 and 8, then 5, 7 and 9. Every change keeps the light theme working (each token gets a light value) and keeps `prefers-contrast: more` borders.
