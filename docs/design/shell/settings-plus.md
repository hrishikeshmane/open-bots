# Settings additions: appearance, the quiet-hours day line, voice, usage

Status: design, 2026-12-11. An addendum to [README.md](README.md) §7 (Settings) and §9 (build
plan). Mockup: [settings-plus.html](settings-plus.html) (open it in a browser; the four pages in
Light, Warm, Dark and Black, desktop and phone, with live controls). Screenshots:
`sh docs/design/shell/settings-plus-shots.sh OUT`. Contrast of the new palettes:
`node docs/design/shell/settings-plus-contrast.mjs`.

**Goal.** The owner shared another assistant app's Settings as ideas we might use. This note
decides each idea: does OpenBots already have it, do we take it, how it looks in the calm shell,
and who builds it. We take ideas and behaviour only. Every label and drawing here is ours, and no
screenshot or wording from the reference enters the repo. The owner's earlier note still holds:
the app felt cluttered, so each addition has to earn its place. Most of what we take is a better
view of something OpenBots already does (quiet hours, the per-Bot voice, plan windows, the desktop
app's login item and Quick ask). Only a few are new behaviour.

What the morning brief and check-ins *do* belongs to the `proactive` unit
([docs/design/proactive.md](../proactive.md)). This note designs only their Settings rows.

## 0. Take, adapt or skip

Size: S is under a day, M a few days, L a week or more. "Today" is measured in the code at `main`.

| # | Idea | Today | Gap | Call | Size |
|---|---|---|---|---|---|
| 1 | Theme tiles that preview each look | `useTheme.ts:9` has light, dark and system. Settings shows them as a select (`SettingsPage.tsx:130-161`) | no preview, two palettes | **Take.** Five tiles drawn in each palette's own tokens, from T3's `ThemeWireframe.tsx` | S |
| 2 | A true-black theme | dark is Grok's four greys (`theme.css:257`) and moved off T3's black | no OLED option | **Take.** §2.1, every token, contrast checked | M with #3 |
| 3 | A warm paper theme | none | | **Take.** §2.2, every token, contrast checked | (with #2) |
| 4 | Chat width | one token, `--chat-max-width: 46rem` (`theme.css:187`), read by the feed and composer (`Feed.tsx:1088`, `ChatView.tsx:976`) | no choice | **Take.** Narrow, Medium, Wide set that one variable. T3's `chatWidth` overrides a different variable, so copy its idea, not its CSS | S |
| 5 | Motion: follow the system or reduced | only `prefers-reduced-motion`: 13 media queries in theme.css and about 9 direct `matchMedia` calls (`frameMotion.ts:55`, `Feed.tsx:80`, `Composer.tsx:189`…) | no in-app choice | **Take.** `html[data-motion="reduced"]` repeats the reduced block, and one helper replaces the JS checks | M |
| 6 | A search box over all Settings | the palette lists every titled row as "Settings › …" (`register.ts:17-32`, `paletteFilter.ts`); nothing inside Settings | | **Take.** The same rows (`sections.ts`) and the same `fuzzyScore`, in a field at the top of the nav | S |
| 7 | The side list grouped under plain headings | already README §7 (You / Your Bots / This app) | | **Have it** (in S5) | — |
| 8 | A status line under a nav item | `FramePage` is `{id,title,icon}` (`SettingsNav.tsx:29-33`) | | **Take.** One optional amber line and dot, only for a real problem (today: notifications not allowed here) | S |
| 9 | Open at login | the desktop app has it, macOS only, from the tray (`apps/desktop/src/main.mjs:452-459`) | not in Settings; no Linux | **Adapt.** A Settings row through the preload bridge, plus a Linux autostart entry | S |
| 10 | A global quick-entry shortcut | Quick ask exists, `Alt+Shift+Space` (`main.mjs:42`, `:405`) | can't be seen or changed in Settings | **Adapt.** Show the keys, with Change | S |
| 11 | Show the app in the menu bar | the tray is always there (`main.mjs:490`) | | **Skip.** One less row; the tray already carries needs-you counts | — |
| 12 | Show your status in the menu bar | none | it would have to sense calls and calendars | **Skip.** It is new sensing for little gain | — |
| 13 | Each page's subtitle states the page's state in one sentence (spotted) | pages have a title only | | **Take.** "Quiet from 22:30 to 07:00. Morning brief on." | S |
| 14 | Quiet hours as a day line with two handles you drag | quiet hours exist: one window per install, held then sent as one push (`notify/config.mjs:48`, `pipeline.mjs:661`); edited as a switch plus two time fields (`PushSettings.tsx:329-377`) | the look | **Take.** A new look on the same data. The two fields stay under it as the plain fallback | M |
| 15 | A morning brief when quiet hours end, only if there is something | the primary Bot's Look ahead routine, weekdays 08:30, answers `NO_REPLY` on a quiet day (`bot-kit/bots/primary.ts:19-74`) | not tied to quiet hours; the push says only "finished a routine" | **Adapt.** A Settings switch. The behaviour is `proactive`'s | S here |
| 16 | Daytime check-ins that message only when something can't wait | interval routines and `NO_REPLY` silence (`routines/outcome.ts:23`) exist | no urgency signal; a non-quiet run always pushes as "finished a routine"; runs during quiet hours | **Adapt.** A Settings switch plus a frequency. The behaviour is `proactive`'s | S here |
| 17 | A banner with one button when this device hasn't allowed notifications | the device row's subtitle only (`DevicePush.tsx:22-29`); state from `Notification.permission` (`lib/webpush.ts:105`) | no banner, no live update | **Take.** One sentence and Allow (or how to allow, when the browser blocks it) | S |
| 18 | A "needs permission" mark on the nav item | none | | **Take** (#8) | — |
| 19 | Notify when a session stops (spotted) | a stopped run pushes nothing (`notify/compose.ts:215`) | | **Skip.** "A Bot replied" and "A Bot couldn't reply" cover it; you stopped it yourself | — |
| 20 | Voices as tiles, each with a play button | each Bot has its own voice, picked from this browser's list with a Preview (`VoiceRow.tsx:27-73`) | no device default; a select, not tiles | **Adapt.** A device-wide default voice as four tiles, plus a row for every voice. The same tiles in the Bot panel's voice sub-page | M |
| 21 | Reading speed | none; only `voice` and `lang` are set (`readAloud.ts:116-119`) | | **Take.** Slower, Normal, Faster (rate 0.85, 1, 1.2) | S |
| 22 | Speech language | always `navigator.language` (`serverSpeech.ts:64-66`, `webSpeech.ts:66`) | | **Take.** Adapt T3's `SpeechLanguageSelect.tsx` | S |
| 23 | Microphone choice | hard-coded default (`serverSpeech.ts:152`) | | **Take.** Adapt T3's `MicrophoneTest.tsx` for the Test button | M |
| 24 | Hold-to-dictate key | ⌘D / Ctrl+D: a tap toggles, a hold over 300 ms talks (`useDictationShortcut.ts:16`, `:53`) | not shown anywhere | **Take, read-only.** Show the keys and how they work; no rebinding | S |
| 25 | Send when the key is released | dictation only writes the draft (`useDictation.ts:12`) | | **Take.** Off by default; only after a hold; nothing sends if you type or click first | S |
| 26 | Lower other sound while you dictate | | a browser can't turn other apps down | **Skip** | — |
| 27 | A spoken "send" phrase | | | **Skip.** A magic phrase, and our dictation isn't continuous | — |
| 28 | Mark voices that send text away (spotted) | voices list local first (`voices.ts:41`), with nothing said about the others | a browser's online voice sends the reply's text to the voice's maker | **Take.** "Online" in amber under the name, and one sentence when one is chosen | S |
| 29 | One sentence: does scheduled work still fit this week | the pieces exist: upcoming runs (`routines/week.ts:12-65`), each routine's average cost (`routines/costs.ts:32-45`), the weekly plan % and reset (`t3-adapter/src/types.ts:1124`) | nothing combines them | **Take.** An estimate, always worded "about" | M |
| 30 | One bar of the week's limit, split by what used it | Bots against everything else on the plan, by token share (`botsUsage`, `usage/index.ts:129`) | shown as a text line (`PlanCard.tsx:45-63`) | **Take.** Your Bots, everything else, and the planned share hatched | S |
| 31 | A ring per window with its reset time | a flat bar plus text lines (`PlanCard.tsx:104-123`) | | **Adapt.** Up to three rings (session, week, a model's week when reported); more windows become rows | S |
| 32 | Limit resets, credits, a link to the vendor's usage page | | account and billing | **Skip** (D15: no account, no upsell) | — |
| 33 | This week by Bot (spotted) | per Bot in its panel (`OverviewSection.tsx:60-93`) | | **Adapt.** The top Bots and their estimated share under the providers | S |

Data that leaves the machine, and who chooses it: an **online voice** (#28) sends each reply's text
to the voice's maker, and the owner chooses that by picking one; it is marked before and after. The
**brief and check-ins** (#15, #16) are model turns that read connected apps, like any routine, and
run on the owner's plan. Their rows say so, and both are off until the owner turns them on. Nothing
here adds a hosted service or an account.

## 1. Where each piece sits (README §7)

The dialog, nav, groups and rows are README §7's. This note adds a search field to the nav, a
status line to a nav item, a status sentence under each page title, and a **Voice** page in the
*You* group. Pages that apply only on some platforms keep §7's rule: shown only where they apply.

| Group | Page | Changes |
|---|---|---|
| You | General | Bring in stays the first card (D20). **Appearance**: Theme (five tiles), **Chat width** (Narrow / Medium / Wide), **Motion** (System / Reduced), then §7's Your messages and Check spelling (Sidebar order moved to Advanced › Sidebar, beside Show other chats: General had 11 rows against the 10 before a fold). **Desktop app** group, in the desktop app only: Open at login, Quick ask |
| | Notifications | The banner when needed, then one group: the **day line**, Quiet hours (two fields and the switch), **Morning brief**, **Check-ins**. Then today's groups: This device, What gets pushed, Per Bot, Your own ntfy server, Limits |
| | **Voice** (new) | Reading aloud: four voice tiles, Speed, Every voice on this browser ›. A note that a Bot can have its own voice. Dictation: Language, Microphone (with Test), Dictation key (read-only), Send when you let go. Shown when this browser can speak or record |
| Your Bots | Models and usage | **Usage** first: the sentence card with its bar, then **Limits** (rings). Then §7's providers, then This week by Bot |

**1.1 Nav.** A 34px search field on `--pill` sits above the groups: magnifier and placeholder in
`--muted-text`, never `--faint` (§4), 13px. Typing swaps the groups for results: 44px rows, the row
title with its page in faint under it. Arrows move, Return opens the page, scrolls the row into
view and runs the one-shot highlight (`--duration-highlight`). Escape clears the field first, then
closes the dialog. With no match, one muted line. The index is `SETTINGS_ROWS` plus the new rows,
ranked by bot-kit `fuzzyScore`, as the palette ranks them (`paletteFilter.ts`). T3's
`SettingsSidebarNav.tsx` search is the layout reference; its index and hooks are T3's own and don't
fit. A nav item may carry a **status**: an amber 8px dot at its end and one 12px line in
`--warning-foreground` under its label ("Not allowed here", "Blocked here"). Only a state the owner
can fix earns one. On a phone, the field sits above the chips and a chip shows only the dot.

**1.2 Theme tiles.** Five tiles in one row: Light, Warm, System, Dark, Black (light family, the
system tile between them, dark family). Each tile is a 3:2 drawing of the app (sidebar, two Bot
bubbles, yours, the composer) painted by putting that palette's class on the drawing, so a tile is
the real tokens and never a picture. System is Light with Dark clipped in on a diagonal. The chosen
tile has a 2px ring in `--strong` outside a 2px gap; the label under it turns strong and medium. No
radio circles: the ring is the selection. The row is a `radiogroup`: arrows move and choose, as
radios do. The pick applies at once to the whole app, through today's one-frame `.no-transitions`
switch. The chosen tile says what is showing. (The page's line said it too, "Light or Dark, as this computer is set. Now
Dark.", until 2026-12-15: General holds eight things, so its line now says what the page holds.)

**1.3 Chat width** is a segmented control. Narrow is 38rem, Medium 46rem (today's value), Wide
60rem. It sets `html[data-chat-width]`, which sets `--chat-max-width`, which the feed, find bar,
page header and composer already read. A phone has no row: the chat is always full width there.
It changes instantly (an occasional, deliberate setting; no width animation).

**1.4 Motion** is System / Reduced. Reduced sets `html[data-motion="reduced"]`, which applies the
same values as the media query. Under System, the subtitle says what this computer asks for now
("Follows this computer: full motion now."). Under Reduced it says "Fades only: nothing slides,
grows or bounces."

**1.5 The day line** (Notifications), the main new control.
- One rounded track, 92px tall (84 on a phone), full width of the group. It runs 24 hours from
  **noon to noon**, so a normal night is one band in the middle. When the quiet span holds noon,
  the line starts at midnight. When it holds both noon and midnight, the line starts at the hour in
  the middle of the day. Quiet is always one band. The start changes only when nothing is being
  dragged, so the line never moves under a finger.
- The quiet band is `--night` with a moon glyph and "Quiet" in `--night-fg`. The rest is `--day`
  with a sun in `--warning`. With check-ins on, "Check-ins" labels the day's larger piece. With the
  brief on, a "Brief" chip sits just after the band's end, inside the line.
- Two handles sit at the band's ends: a 14×40 pill in `--surface` with a hairline, on a 44px-wide
  hit area. Under the line, faint times every 3 hours (6 on a phone). The two quiet times are
  strong and medium under their handles, and the tick labels they would collide with are hidden.
  Times are in the app's own clock ("10:30 PM", or "22:30" where the locale has 24 hours; hour marks
  "6 PM"). Two handles too close for two labels (72px, or 56px on a 24-hour clock) share one,
  "11:30 AM–1:30 PM".
- **Pointer and touch.** Drag a handle to move one end. Drag the band to move both and keep its
  length. Steps are 15 minutes, and a window is at least 30 minutes. Pointer capture on the track,
  one pointer at a time, and `touch-action: none` on handles and band only, so the page still
  scrolls from the rest of the line.
- **Keyboard.** Each handle is a `slider` ("Quiet hours start", `aria-valuetext` "10:30 PM"). Arrows
  move 15 minutes, Page Up / Page Down an hour, Home / End the line's two ends.
- **The plain fallback** is always there, right under the line: today's two `type="time"` fields
  (5-minute precision, the browser's own 12- or 24-hour format), then the switch. They write the
  same `quietHours` patch as the handles. Screen readers and anyone who wants an exact time use them.
- **Off.** The whole line is day, with a sun in the middle and one muted line: "Quiet hours are
  off. Pushes arrive any time." There are no handles.
- **A phone that may only make things quieter** (today's rule, `PushSettings.tsx:331`): no handles
  and no fields. One faint line says to change the hours from the computer.
- **Motion.** While dragging, the band follows 1:1. When you let go, it settles onto the 15-minute
  step over `--duration-color` with `--ease-out`. Keyboard steps and Reduced are instant.

**1.6 The brief and check-in rows.** Each is a switch with one sentence that names the primary Bot
and says when it runs: "When quiet hours end, {Bot} sends what needs you today, if anything.
Weekdays." With quiet hours off, it says the fixed time instead. Check-ins add a frequency pill
(Every 1, 2 or 4 hours) once they are on, and their sentence adds "About N runs a day of its 48",
so the cap on automatic work is visible where the cost is chosen. With no primary Bot, the brief
row offers Choose (it opens the star picker) and the check-ins row is dimmed with "Needs a primary
Bot." What each switch turns on, and the exact words of its consent, come from `proactive`. These
rows only call its exports (§5, S5).

**1.7 The banner** is the first thing on Notifications whenever this browser can't get pushes, and
nothing else on the page changes. It is a `--warning-surface` card: an amber dot, one strong
sentence, one muted sentence, and one action.

| State (`pushSupport`) | Sentence | Action |
|---|---|---|
| `ok` with permission "default" | This browser hasn't been allowed to show notifications. Pushes go to your other devices until you allow it here. | **Allow** (the browser's prompt, then subscribe) |
| `denied` | Notifications are blocked for this site in this browser. Allow them in the browser's site settings, then come back. | "How to allow" (a short popover per browser); no button that can't work |
| `ios-install` | On iPhone, notifications need OpenBots on the Home Screen. | none; the steps are in the sentence |
| `unsupported`, `insecure`, `dev` | no banner; the device row says why, as today | |

The state is read live: `navigator.permissions.query({name: "notifications"})` and its `change`
event, so the banner and the nav mark go away the moment the owner allows it in the browser. Allow
collapses the banner (height and fade over `--duration-enter`, `--ease-shift`; a fade only under
Reduced) and turns on Push to this browser.

**1.8 Voice tiles.** Four tiles: the four best voices for the speech language, local first, then
the browser's default. Each is a 72px rounded square on `--control` holding five bars whose
heights come from the voice's name (a small, stable mark per voice, drawn by us). It also has a
30px play circle on its corner, the name, and one faint line (language, or **Online ·** language
in `--warning-foreground`). Tap the tile to choose it; the ring is the same as the theme tiles'.
Tap play to hear one line in that voice at the chosen speed ("Hi, I'm Ava. This is how I'll read
replies to you."). While it plays, the bars move (900ms, `--ease-in-out`, alternating) and play
becomes stop. Under Reduced the bars stay still and only the glyph changes. Tapping another play
stops the first. "Every voice on this browser ›" opens a sub-page: the full list, grouped by
language, with the same play button. Choosing an online voice adds one sentence under the group:
the browser sends each reply's text to the voice's maker, and voices marked Online do this. With no
voices, the tiles become one sentence and Speed is dimmed; dictation still works. The Bot panel's
voice sub-page (S3) uses the same component, with "Same as Settings" as its first choice.

**1.9 Usage.**
- **The sentence card** comes first. Its title answers the question, and one muted line gives the
  numbers:
  - "Scheduled work still fits." / "About 9% is planned before Sat 03:30, which leaves about 29%
    for you."
  - "Scheduled work may not fit this week." / "About 14% is planned and 9% is left. Routines pause
    when it runs out."
  - At the limit: "Routines wait until Sat 03:30."
- **The bar** is one 10px bar of the weekly window: your Bots in `--meter-fill`, everything else on
  the plan in `--meter-other`, and the planned share hatched after them, clipped at 100%. "(N% over)"
  goes in its legend when the plan doesn't fit. The legend has three items, each a dot, a strong
  number and a muted label.
- **Limits** shows up to three rings: This session, This week, and a model's own week when the
  provider reports one. Each ring is 88px (72 on a phone) with a 7px stroke on `--meter-track`, the
  percentage inside in tabular numerals, the window's name, and "Resets …" in faint. A ring at 90%
  turns `--meter-high`, and at 100% `--meter-full`. Nothing animates: these are numbers you read.
- **No plan data** (an API key or a cloud account): the card says "No plan limits to show." with
  the 7-day token line, and the rings group is gone.
- **The estimate.** The planned share is the routines due before the weekly reset × each one's
  7-day average weighted tokens × (the plan's weekly % ÷ the host's weighted tokens this week), the
  same host ratio the per-Bot share uses. It is always worded "about", and the note under This week
  by Bot says how it is split.

## 2. Tokens (`packages/bot-ui/src/styles/theme.css`)

Black is `.dark[data-palette="black"]` and Warm is `:root[data-palette="warm"]`, both set by
`useTheme` and the pre-paint script in `apps/bot-web/index.html`. Tailwind's `dark:` still keys on
`.dark`, so Black is dark everywhere and Warm is light everywhere. Every token not listed keeps the
base palette's value: the motion scale, the app tiles, the Bot colours, the computer view, and every
T3 semantic alias (they point at these). The values are in the mockup's `.pal-black` and
`.pal-warm` blocks, and `settings-plus-contrast.mjs` checks them against theme.css.

**2.1 Black** (over dark): true black canvas and sidebar for OLED, every grey step one notch down,
text tiers unchanged.

| Token | Dark | Black |
|---|---|---|
| `--canvas` | `#121212` | `#000000` |
| `--surface` (bubbles, cards, composer) | `#1f1f1f` | `#161616` |
| `--sidebar` | `#0e0e0e` | `#000000` (the sidebar's hairline is the edge) |
| `--row-hover` | `#1a1a1a` | `#111111` |
| `--row-active` | `#202020` | `#1a1a1a` |
| `--control` | `#282828` | `#202020` |
| `--border` / `--border-soft` | 8% / 6% white | 10% / 7% white |
| `--scrim` | 55% black | 65% black |
| `--group` / `--group-border` | `#1a1a1a` / 6% white | `#0d0d0d` / 8% white |
| `--pill` / `--pill-hover` | `#1f1f1f` / `#282828` | `#161616` / `#202020` |
| `--popover` | `#1c1c1c` | `#121212` |
| `--dialog` | `#161616` | `#0a0a0a` |
| `--night` | `#1c2436` | `#0e1526` |
| text, strong, muted, faint, status inks | | as dark |

**2.2 Warm** (over light): paper tones, with warm-grey text tiers and status inks re-tuned to
clear 4.5:1 on the warmer steps.

| Token | Light | Warm |
|---|---|---|
| `--canvas` | `#fcfcfc` | `#faf7f1` |
| `--surface` / `--row-active` / `--popover` | `#ffffff` | `#fffdf9` |
| `--sidebar` | `#fafafa` | `#f5f1e9` |
| `--row-hover` / `--control` | `#f4f4f5` | `#f0ebe2` |
| `--border` / `--border-soft` | `#e4e4e7` / `#efeff1` | `#e5ddcf` / `#ede6da` |
| `--text` / `--strong` | `#18181b` | `#1f1b16` |
| `--muted-text` | `#62626b` | `#5f584d` |
| `--faint` | `#686872` | `#6b6357` |
| `--primary` / `--primary-fg` | `#18181b` / `#ffffff` | `#2a241d` / `#fffdf9` |
| `--input` | `#d4d4d8` | `#d6ccbb` |
| `--user-bubble` / `--bot-bubble` | `#ebebed` / `#f2f2f4` | `#ebe4d8` / `#f3eee5` |
| `--group` | `#f4f4f5` | `#f3eee5` |
| `--pill` / `--pill-hover` | `#f0f0f2` / `#e8e8eb` | `#efe9df` / `#e7e0d4` |
| `--success-foreground` (and diff addition) | `#047857` | `#036b4b` |
| `--warning-foreground` | `#b45309` | `#a14a07` |
| `--error-foreground` (and diff deletion) | `#b91c1c` | `#b01b1b` |
| `--info-foreground` | `#1d4ed8` | `#1d4ed8` |
| `--night` / `--night-fg` | `#26304a` / `#e8ecf5` | `#2e3447` / `#f1ede4` |
| `--app-scrollbar-thumb` / hover | `rgb(217 217 217)` / `rgb(191 191 191)` | `rgb(214 204 187)` / `rgb(190 178 160)` |

**Contrast (measured, `settings-plus-contrast.mjs`).** These are the lowest ratios of each text
tier over canvas, surface, sidebar, row-hover, row-active, control, both bubbles, group, pill,
popover and dialog:

| | text | muted | faint | lowest status ink | night-fg on night |
|---|---|---|---|---|---|
| Black | 14.94 | 6.46 | 5.04 | 6.54 (error) | 14.41 |
| Warm | 13.55 | 5.56 | 4.90 | 5.18 (success) | 10.58 |

Warm keeps light's old never-drawn pairs (faint, and warning ink, in your bubble), and its faint
stays off a pill. Light's faint was 4.43:1 on the shell note's `--pill`; S1 moved it to `#686872`
(4.84:1 on `--pill`, 4.51:1 on `--pill-hover`), so light faint now passes on a pill and in your bubble. The
Settings search uses muted (a follow-up for S1's sidebar search, §6). The build adds Black and Warm
to `theme.contrast.test.ts` beside light and dark.

**2.3 New in every palette.**

| Token | Light | Dark | Use |
|---|---|---|---|
| `--dialog` | `var(--canvas)` | `#161616` | Settings' own surface (§7 used a literal in dark) |
| `--night`, `--night-fg` | above | `#1c2436`, `#dfe5f2` | the quiet band |
| `--day` | `color-mix(in srgb, var(--warning) 9%, var(--group))` | the same at 7% | the rest of the day line |
| `--meter-track` | `color-mix(in srgb, var(--strong) 10%, transparent)` | same | ring and bar tracks; `--control` vanishes on `--group` |
| `--meter-fill` | `var(--strong)` | same | your Bots; a ring's value |
| `--meter-other` | `color-mix(in srgb, var(--muted-text) 42%, var(--control))` | same | everything else on the plan |
| `--meter-high`, `--meter-full` | `var(--warning)`, `var(--error-foreground)` | same | a ring at 90% and at 100% |

And two attributes on `<html>`: `data-chat-width="narrow|wide"` (38rem / 60rem; Medium is the
default and sets nothing), and `data-motion="reduced"`, which repeats the reduced block (the
`--motion-*` distances to 0 and 1) and every `motion-reduce:` utility (Tailwind's variant gets a
custom variant that also matches the attribute).

## 3. Motion (`emil-design-eng`, `animate`)

| What | Frequency, purpose | Decision |
|---|---|---|
| Choosing a theme | occasional; state | instant, through today's one-frame no-transition switch. A crossfade over the whole app would only blur the result |
| A tile's ring, a voice's ring | tens; feedback | `box-shadow` over `--duration-color`, `--ease-out` |
| Chat width, Motion, segmented controls | occasional | instant |
| The day line while dragging | direct manipulation | none: it follows the pointer |
| The day line on release | feedback | `left` and `width` settle over `--duration-color`, `--ease-out` (the one layout transition here: three small boxes, never during a drag); none from keys or under Reduced |
| Banner leaving after Allow | occasional; preventing a jump | fade, 4px up, height to 0 over `--duration-enter`, `--ease-shift`; a fade only under Reduced |
| A voice auditioning | state | the bars' `scaleY` .45 to 1, 900ms, `--ease-in-out`, alternating, staggered 150ms; still under Reduced |
| Search results, page changes in the nav | 100+ a day, keyboard | none |
| Jumping to a row from search | state | the existing one-shot highlight, `--duration-highlight` |
| Rings and the bar | data you read | none |

Keyboard opens never animate (`<html data-modality>`), as in the rest of the shell.

## 4. Worst case (break-ui, run on the mockup)

The mockup's `?data=worst` (or the toggle at the bottom) swaps in a 45-character primary Bot name,
voice names like "Microsoft Aleksandra Online (Natural)", a Portuguese speech language, a
two-device microphone name, quiet hours from 11:30 to 13:30 (across noon), 97–100% usage and an
over-planned week. Other states from the query: `push=denied|ios`, `voices=none`, `usage=full|none`,
`quiet=off`, `primary=no`, `search=lunch menu`. Each of them was screenshotted at 1440 and 390.

| # | Severity | Field | Worst case | What happened | Fix (in the mockup; builders keep it) |
|---|---|---|---|---|---|
| 1 | Broken | quiet span | 11:30 to 13:30 | the noon-to-noon line drew it as two slivers at the two ends | the line's start moves off the quiet span (§1.5), picked only when nothing is dragged |
| 2 | Broken | quiet times | a 2-hour span on a phone | the two bold times overprinted ("11:3013:30") | under 56px apart, one "11:30–13:30" label |
| 3 | Ugly | day label | the span near the line's start | "Check-ins" clipped at the edge | labels sit in the day's larger piece, kept 44px from the ends |
| 4 | Broken | time fields | a 12-hour locale | "10:30 P" clipped in a 92px field | fields 128px; a phone gives them their own line |
| 5 | Ugly | quiet switch, check-ins row | a phone with a long Bot name | the switch fell to a line of its own; the sentence squeezed to three words a line | on a phone the switch keeps the title's line and the fields or the frequency pill wrap under it |
| 6 | Ugly | rings, bar | light | the track was `--control` on a `--control`-toned group: invisible | `--meter-track` (§2.3) |
| 7 | Ugly | pill buttons on a group | light | Sign in and Test were the group's own tone | on a group in light, a button takes `--surface` and a hairline, like `selpill` |
| 8 | Fragile | search placeholder | light | faint on `--pill` is 4.43:1 | muted on pills (§2) |

What held up:
- Long voice, language, microphone and Bot names truncate on one line, with the full text in
  `title`.
- A ring's long window name truncates, and 100% rings read in `--meter-full`.
- The over-planned week says "(14% over)" in its legend instead of overflowing the bar.
- "1 voice" is singular.
- No primary Bot dims check-ins and offers Choose.
- No voices dims Speed and keeps dictation.
- Denied hides the Allow button, because it can't work there.

## 5. Build briefs (extending README §9)

S5 takes the Settings pages and their rows. The rest are four new units, each owning files no other
unit owns. Every unit uses the fake provider, light and dark (plus Black and Warm once SP1 lands),
390 and 1440, and `npm run check` green (typecheck through the host wrapper, CI on the draft PR).
Each puts its screenshots beside the matching `settings-plus-shots.sh` shot, and keeps the README §8
list unchanged.

**S5 · account menu and Settings** (unchanged scope, plus this note's pages). Add to its files:
- `features/settings/SettingsNav.tsx`: the search field and results, and the nav item status.
- `sections.ts`: the new rows (`chat-width`, `motion`, `open-at-login`, `quick-ask`,
  `morning-brief`, `check-ins`, every Voice row) and a `voice` page in *You*.
- The page subtitle sentences.
- General's Appearance and Desktop app groups, mounting SP1's `ThemeTiles` and SP4's
  `DesktopSettings`.
- Notifications' order: the banner (SP2's `PushBanner`), SP2's `DayLine` above today's quiet-hours
  fields, and the brief and check-in rows from `proactive`'s exports.
- The Voice page, mounting SP3's pieces.
- Models and usage's Usage and Limits groups, mounting SP4's `UsageSummary` and `PlanRings`.

Accept against `general-*`, `notifications-*`, `voice-*`, `usage-*`, `search-*`, `nosearch-*`,
`denied-*`, `noprimary-*`:
- Every `SETTINGS_ROWS` entry is found by its title from the search.
- Escape clears the search, then closes the dialog.
- The nav mark appears and goes away with the permission.

Stub any export whose unit hasn't landed. It can start before SP1–SP4.

**SP1 · appearance** (M; after `shell-s1` lands, because S1 owns theme.css until then).
- Goal: Black and Warm, chat width and a motion choice, all through tokens.
- Owns:
  - `packages/bot-ui/src/styles/theme.css`: the §2 blocks, the two `<html>` attributes, and a
    `motion-reduce` custom variant that also matches `[data-motion=reduced]`.
  - `theme.contrast.test.ts` (Black and Warm).
  - `packages/bot-ui/src/hooks/useTheme.ts`: the five preferences, `data-palette`, and
    `meta theme-color`.
  - The pre-paint script in `apps/bot-web/index.html`.
  - bot-kit `prefs` (`chatWidth`, `motion`, in `openbots.prefs.v1`), and `apps/bot-web/src/lib/prefs.ts`
    (writes the attributes).
  - A new `packages/bot-ui/src/lib/reducedMotion.ts` (one `prefersReducedMotion()` that reads the
    attribute and the media query).
  - New `packages/bot-ui/src/components/ThemeTiles.tsx` on a `sync-ui` copy of T3
    `components/settings/ThemeWireframe.tsx`.
  - The palette command `mod+shift+l`, which keeps toggling light and dark of the current family.
- Accept:
  - `general-1440-black`, `general-1440-warm`, `chat-{narrow,medium,wide}-1440-light`.
  - Every surface in Black and Warm screenshotted (home, chat, panel, picker).
  - The contrast test passes all four palettes.
  - No flash of the wrong palette on load.
  - With Reduced on, the CSS distances read 0 and 1.
- Last step: once `chat-feel`, S1 and S2 have landed, replace the direct `matchMedia` reduced
  checks (`frameMotion.ts`, `Feed.tsx`, `Composer.tsx`, `AppShell.tsx`, `visibleAnimation.ts`,
  `Sidebar.motion.ts` and the rest) with the helper, file by file, since nobody owns them then.
- Must not regress: theme switching without transitions, the Bot accent tokens, and the always-dark
  computer view.

**SP2 · notification settings** (M; parallel).
- Goal: the day line and the permission banner. The data stays today's `quietHours`.
- Owns:
  - New `packages/bot-kit/src/notify/dayLine.ts`: pure. Minutes to positions, the line's start
    (§1.5), snapping, the 30-minute floor, label merging. Tests beside it.
  - New `packages/bot-ui/src/components/DayLine.tsx`: the track, handles, band, labels, pointer and
    keyboard.
  - `apps/bot-web/src/lib/webpush.ts`: a live `usePushPermission()` on `permissions.query`.
  - New `apps/bot-web/src/features/settings/PushBanner.tsx`, which S5 mounts. S5 hands this one
    file over by name.
- Reuse: bot-ui `switch`, `input`, `alert`, and today's `QuietHoursRow` fields as the fallback (S5
  keeps them in place).
- Accept:
  - `notifications-*`, `worst-notifications-*`, `quietoff-*`, `denied-*`, `ios-390-light`.
  - Drag a handle, drag the band, arrows, Page Up/Down, Home/End: each writes the same patch as the
    fields (test the pure module).
  - A phone credential sees no handles.
  - VoiceOver/NVDA reads "Quiet hours start, 22:30".
  - Allowing in the browser's own settings clears the banner without a reload.
- Must not regress: the phone-only-quieter rule, quiet hours holding pushes, the hourly limits.

**SP3 · voice settings** (M; parallel).
- Goal: a device default voice with audition tiles, speed, speech language, microphone choice and
  send on release.
- Owns:
  - `apps/bot-web/src/features/voice/*` (`readAloud.ts` takes rate and the default voice;
    `serverSpeech.ts` and `webSpeech.ts` take language and microphone; `useDictation.ts` takes an
    `onReleaseSend`).
  - A new `voicePrefs.ts` there (this device only, beside `openbots.voice.v1`).
  - New `packages/bot-ui/src/components/VoiceTiles.tsx`.
  - A copy of T3 `SpeechLanguageSelect.tsx`, and an adapted `MicrophoneTest.tsx` (props in place of
    T3's settings store).
- The send itself is the composer's: S2's `Composer.tsx` passes its submit to `onReleaseSend`.
  That is a one-line change agreed with S2, or made by SP3 after S2 lands.
- The Bot panel's voice sub-page (S3) mounts `VoiceTiles` with "Same as Settings".
- Accept:
  - `voice-*`, `worst-voice-*`, `novoices-*`, `playing-*`.
  - Audition plays at the chosen rate and stops when another starts.
  - Choosing an online voice shows its sentence.
  - A missing microphone falls back to the default with no error.
  - Release-send never fires after a tap, a keystroke or a click.
- Must not regress: the consent sheet, the server-first speech route, the per-Bot voice.

**SP4 · usage and the desktop rows** (M; parallel, desktop half after `release` lands).
- Goal: the "does it fit" sentence, the split bar and the rings, plus the two desktop-app rows.
- Owns:
  - New `packages/bot-kit/src/usage/forecast.ts`: pure. Planned share from `upcomingRuns`,
    `routineCosts` and the host ratio. It returns `{ planned, left, fits }` or null with no weekly
    window. Tests beside it.
  - `apps/bot-web/src/features/account/{PlanCard,usePlan,format}.ts(x)`: `UsageSummary` and
    `PlanRings`, with rings drawn like bot-ui's `ContextWindowMeter`.
  - The desktop half:
    - `apps/desktop/src/preload.cjs` and the matching IPC in `main.mjs`: get and set the login
      item, get and set the Quick ask shortcut, the window background following the app's palette.
    - A Linux `~/.config/autostart` entry.
    - New `apps/bot-web/src/lib/desktop.ts`, and new `features/settings/DesktopSettings.tsx`, which
      S5 mounts.
- Accept:
  - `usage-*`, `worst-usage-*`, `full-*`, `noplan-*`, `general-1440-*` (the Desktop app group).
  - The forecast is tested at fits, doesn't fit, at the limit and with no data.
  - In the desktop app, Open at login round-trips on macOS and Linux.
  - A changed shortcut survives a restart.
- Must not regress: the account menu's Usage submenu, the 80% plan notice, the tray.
- Coordinate `main.mjs` with `release` (update discovery lives there too): start the desktop half
  after `release` lands.

**proactive** (index 15, running) owns what the brief and check-ins do. Its design note is
[docs/design/proactive.md](../proactive.md). S5's rows need two things from it: whether each is
available, on and its frequency, with a setter; and the runs a day for the check-ins sentence. The
exact copy of each row's consent is its call.

Order: SP2, SP3 and S5 can start now. SP1 waits for `shell-s1`, and SP4's desktop half for `release`.
No file here is owned by S1–S6 or by a running unit (`avatars`, `install-ux`, `perf`, `import`,
`release`, `chat-feel`, `bot-load`, `shell-s1`, `t3-bump`, `proactive`), except theme.css
(SP1, after S1), `PushBanner.tsx` (inside S5's folder, handed over by name) and `main.mjs` (SP4,
after `release`).

## 6. Follow-ups outside these units

- S1: the sidebar's search field should draw muted, not faint, on `--pill` (light faint on pill is
  4.43:1).
- The held overnight batch lives in memory (`pipeline.mjs:193`). A restart overnight can lose the
  pushes the brief would follow. `proactive` should decide whether the brief absorbs the batch.
- The desktop window's background is hard-coded black or near-white from the OS (`main.mjs:107`).
  SP4 makes it follow the palette.
