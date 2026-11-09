# Grok parity audit: OpenBots (integration tree, :5180) against the owner's Grok Bot shots

Auditor `grokeye`, 2026-11-08. Read-only. Every OpenBots value below was read in the running app
(`getBoundingClientRect` / `getComputedStyle`, dark, `--fine-pointer`, DPR 2) at 1440×900, 1000×700 and
390×844. Every Grok value was measured from the owner's PNGs, and where the Grok app bundle states the
number outright (`/tmp/grokbot-teardown/asar`, StyleX atomic CSS), the bundle value is given and the
screenshot is the cross-check.

## 0. Read this first: the scale rule in the brief is wrong for these shots

The brief says "traffic-light spacing, 20 CSS px at 1×". These shots are macOS 26: the window controls
are 14pt discs on a **23pt** pitch. Measured red-disc diameter / pitch is 0.60 in every shot (14/23 = 0.61).
Proof against numbers the Grok bundle hard-codes:

| Bundle constant | px in shot | Scale by 23pt rule | Scale by 20pt rule | Result at 23pt |
| --- | --- | --- | --- | --- |
| Palette "shared-bots" row `height:56px` (`y8.sharedBotsRow`) | 112 (15a0) | 2.000 | 2.300 | 56.0 |
| Sidebar row `height:54px` (`IS.expanded`) | 101 (3acf) | 1.864 | 2.144 | 54.2 |
| One-line bubble `--sand-transcript-prose-one-line-height:36px` | 72 (15a0) | 2.000 | 2.300 | 36.0 |

Scales used here (pitch/23): 0c4b 1.502, 15a0 2.000, 3acf 1.864, 40b0 1.872, 5be1 1.502, 7136 1.739,
7bff 1.928, 7e1b 1.933, 8952 1.945, 9afa 1.867, b52a 2.000. The 2000px-wide shots are 2× captures
downscaled to 2000 (3acf: a 1072pt window, 2144px, × 2000/2144 = 1.866). Under the brief's rule every
Grok size reads 13% small. `docs/design/grok-visual-gap.md` assumed "about 2×" for all shots, so its
numbers are 0 to 7% low on most shots and 25% high on 0c4b and 5be1 (the Connect Apps and Computer
shots, really 1.50×). Text sizes were fitted by ink box (canvas `measureText` actual bounds, SF Pro,
11 to 26px, weights 400/500/600, tracking 0 and -0.15px); expect ±0.5px.

Levers (rerunnable, all under `/tmp/openbots-ux/grokeye/`): `scale.py` (traffic lights), `runs.py`,
`span.py`, `ink.py`, `gm.py` (pixel probes), `fit.mjs` + `fit-input.json` (font fit), `gcss.py`,
`gobj.py`, `gindex.py` (Grok StyleX resolver: `python3 -I gobj.py JX` prints the bubble styles),
`m.js` + `run.mjs` + `go.sh` + `s_*.json` (OpenBots measurement runs; raw output in `runs/`),
`pairs.py` (side-by-side pairs at 2 px per CSS px).

Screenshot pairs: `/tmp/openbots-ux/shots/grokeye/pair-{chat,chat-1440,palette,panel,settings-general,
settings-computer,connect-apps,account-menu,question,onboarding,hover-actions,room}.png`; the raw
OpenBots shots are `ob-*.png` and the Grok originals `grok-<id>.png` in the same folder.

Grok's own tokens worth knowing (dark): sidebar `#0e0e0e` (neutral/3), chat `#121212` (neutral/2),
surfaces `#1f1f1f` (neutral/0), `#161616` (neutral/1). Type scale (sand): 11/12/13/**14 base**/**15 lg**/
17/22/26 on line heights 16/16/18/**20**/**22**/24/28/32. Radii: 4/6/8/12(xl)/14(2xl)/16/18. Transcript:
15px on 22px, bubble radius 18, padding 7px × 12px.

---

## 1. Ranked deltas (most visible first)

| # | Surface | Value | Grok | OpenBots | Delta | Fix (file:line, exact change) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Shell | Sidebar at a 1000px window | Full sidebar (15a0 is a 961pt window with a 310px sidebar); rails only when the chat would drop under `--sand-chat-min-width:424px` | 63px rail of faces below 1100px (`ob-1000-chat.png`) | Whole sidebar missing at laptop-half widths | `apps/bot-web/src/app/shell/layout.ts:22` `SIDEBAR_ROOM_MIN_WIDTH = 1100` → `292 + 424` (716, i.e. derive from a `MAIN_MIN_CHAT = 424`); update `paneWidths.test.ts:28-31` |
| 2 | Chat | Bot bubble padding / leading / radius / max width | 7px × 12px, 15px on 22px, r18, `max-width:min(80%,560px,100% - 82px)` (`JX.message`) | 12px × 16px, 15px on 20.7px, r20, `min(100% - 192px, 640px)`; one-line 44.7px tall | +9px per one-line reply, wider and puffier | `apps/bot-web/src/features/chat/MessageRows.tsx:346` `rounded-[20px] px-4 py-3 max-w-[min(100%,40rem)]` → `rounded-[18px] px-3 py-[7px] max-w-[min(80%,560px,100%-82px)]`; `packages/bot-ui/src/chat/FeedRows.tsx:98` `leading-[1.38]` → `leading-[22px]` |
| 3 | Chat | User bubble | Same 7×12 / 22px / r18, one line = 36px, white text | `px-4 py-2.5`, 20.7 leading, r20, one line = 40.7px; black ink on Level Check pink | +5px; dark text reads as a different component | `packages/bot-ui/src/chat/FeedRows.tsx:273` `rounded-[20px] px-4 py-2.5 leading-[1.38] max-w-[75%]` → `rounded-[18px] px-3 py-[7px] leading-[22px] max-w-[min(80%,560px)]` (and :248). Ink: see §4 owner decision |
| 4 | Chat | Hover actions | 3 bare ghost icons (react, reply, ⋯) at the bubble's end, 6px away, vertically centred, gap 2px, no tray (`nQ.hoverActionTray`, `hoverActionTrayEnd`) | Bordered, shadowed tray 221×34 (`border-border-soft bg-popover shadow-float`, r8) with 5 to 6 buttons: React, Quote, Copy, Copy link, Read aloud or Send again, Edit | 2 to 3 extra buttons and a floating card on every hover | `packages/bot-ui/src/chat/MessageActions.tsx:130` drop `rounded-lg border border-border-soft bg-popover p-0.5 shadow-float`; keep React, Quote and a ⋯ that holds Copy, Copy link, Read aloud, Send again, Edit |
| 5 | Chat | Same-sender bubble run | 4px gap; joined corners 6px (`assistantContinuedPrev/Next`, `userContinuedPrev/Next`) | 12 to 13px gap, every corner 20px (first run: 73→85, 185→197) | Runs read as separate cards | `MessageRows.tsx` reply list and `FirstRun.tsx` bubble stack: `gap-1` within a run, `rounded-ss-[6px]`/`rounded-es-[6px]` on the joined side (bot), `rounded-se-[6px]`/`rounded-ee-[6px]` (user) |
| 6 | Bot panel | Width / row height / tabs / close | 318px; card rows ~36px (2 rows = 81px card); tabs pill 26px tall; ✕ 36px; name 18px/500 | 280px (`details-pane` 279); `PanelRow min-h-12` = 48px; tabs 32px; ✕ 32px; name 20px; extra gear | Panel 38px narrower but 33% taller rows | `layout.ts:61` details `fallback: 280` → `320`; `features/details/ui.tsx:111` `min-h-12 py-2` → `min-h-9 py-1.5`; `BotPanel.tsx:78` items `h-[26px] sm:h-[26px] px-3`; `AppShell.tsx:343` `size-9` → `size-9 sm:size-9` (the `icon` size in `bot-ui/components/button.tsx:22` is `size-9 sm:size-8`, so `size-9` alone loses at ≥640px); hero `h2` 20px → `text-[18px]`; remove the gear (move to a "Bot settings" row) |
| 7 | Settings | Modal size, nav, rows | 900×665, bg `#121212`, 1px hairline edge (`#262626`); nav 197px in the **same** tone with a 1px divider; nav row 32.7px tall on a 34px pitch; rows ~50px (label only) | 820×600, no edge; nav 188px on the darker `bg-sidebar`; nav row 36px on 38px; rows 68px (label + description each) | Smaller modal, darker nav slab, 35% taller rows | `features/settings/SettingsNav.tsx:108` `md:h-[min(600px,88vh)] md:w-[min(820px,92vw)] dark:md:border-transparent` → `md:h-[min(665px,88vh)] md:w-[min(900px,92vw)] dark:md:border-white/8`; `:115` `w-[188px] bg-sidebar` → `w-[197px] bg-transparent border-e border-white/6`; row descriptions only where Grok has them (Computer) |
| 8 | Connect apps | Modal, rows, buttons, logos | 900px wide (0c4b, 1.502×); row pitch 66px; tile 40px; "Connect" pill 97×26, 13px; chips 28.6px tall, 8px apart; real logos | 760×760 r22; pitch 59px; Connect pill 32px tall; letter tiles (A, L, N); a focus ring on the "?" the moment it opens | Narrow modal, tall buttons, placeholder logos, a ring nobody asked for | `features/connectors/ConnectAppsPage.tsx:91` `max-w-[760px] rounded-[22px]` → `max-w-[900px] rounded-[14px]`; Connect pill `h-[26px] px-4 text-[13px]` (`AppCard.tsx`); row `py-[13px]`; `:131` give the dialog an `initialFocus` on the search field so the `?` button is not focus-visible on open |
| 9 | Header | Bar and pill | 60px header (`CG.header`), pill `min-height:40px` at top 10, no chevron | 52px (`--topbar-height`), pill 36px at top 8, plus a separate ⌄ chats menu | Pill 4px short; an extra control | `packages/bot-ui/src/styles/theme.css:185` `--topbar-height: 52px` → `60px`; `features/chat/ChatHeader.tsx:206` pill `h-9` → `h-10`; delete the `TitleMenu` trigger at `ChatHeader.tsx:164-172` (its items live in the palette and the panel) |
| 10 | Palette | Action and Settings rows | 56px rows on a 58px pitch for every group (15a0: New Bot 1134→New group chat 1250 = 58) | Bots 55px, Actions and Settings **40px**: `min-h-14` is dead because `bot-ui/components/autocomplete.tsx:128` sets `sm:min-h-7`, which wins at ≥640px | Actions look like a different list | `app/shell/CommandPalette.tsx:152` `min-h-14` → `min-h-14 sm:min-h-14` and `gap-0.5` on the list (Grok `rowGapPx:2`) |
| 11 | Palette | Radius, keycap, scrim | r12 (`--sand-command-palette-radius: radius-xl`; corner fit 24px at 2×); keycap 26.5×19; scrim is a flat dim (`#121212` → `#050505`), no blur | r22; keycap 30×24; `backdrop-filter: blur(4px)` on a 64% scrim | Softer, blobbier frame; blurred room behind | `CommandPalette.tsx:98` `rounded-[22px]` → `rounded-[12px]`; `:179` keycap `h-6` → `h-5 px-1.5 text-[12px]`; theme.css:575 add `[data-slot="command-dialog-backdrop"]{backdrop-filter:none; background:rgb(0 0 0/.7)}` in the appended block |
| 12 | Chat | Work lines and labels | None in a DM transcript | "Worked for 9.0s · Ran a command ›" (28px row) before most replies; "Steered" over a user bubble; "Started fresh" hairline divider | Three kinds of chrome Grok does not draw | Owner call (§4). If kept, fold into a 13px line only when a tool ran; drop "Steered" (`FeedRows.tsx` `peer-caption`) and the divider hairlines (`FeedRows.tsx:458` `context-boundary`) |
| 13 | Sidebar | Row metrics, gaps, weight | Row 54px, gap 4px (pitch 58), r10 (`--sand-agent-item-radius`), one flat list; name 15px regular for read and unread (unread is a dot, `bodyInsetDot`) | Row 56.4px, gap 2px, r12; a 10px gap between invisible groups (pitch jumps 58.4 → 70.4); unread names `font-semibold`, read names 500 at 78% | The owner's "gap between chats is too much": the group breaks, plus bold rows | `features/roster/RosterSection.tsx:166` `mt-2.5` → `mt-0`; `features/roster/RowBody.tsx:16` `rounded-xl py-[9px]` → `rounded-[10px] h-[54px] py-0`, list gap 4px; `RowBody.tsx:26` unread `font-semibold text-strong` → `font-normal text-strong` |
| 14 | Composer | Voice button, bottom inset | Right end: 28px mic + 28px **Bot-coloured voice circle** (waveform); composer 46px; 12 to 14px above the window edge, 16px side insets | Mic only (no voice button); 46px ✓; 21px bottom gap (`pb-5`), 24px side padding | A missing hero control; composer floats 7px high | Voice: new (T3 `ComposerSpeechButton.tsx`/`VoiceInputPill.tsx`); inset: `features/chat/ChatView.tsx:908` `px-6 pt-7 pb-5` → `px-4 pt-7 pb-3.5` |
| 15 | Footer + menu | Connect apps pill, account menu | Pill 36px tall, 1px tertiary border, `bg-elevated` (`Jk.pill`); menu solid `#1f1f1f`, 243px wide, rows 32px on a 34px pitch, 15px | Pill 44px (`h-11`); menu 272px, 84% translucent with a 10% white border, rows 36px | Footer pill 8px tall; menu glassy | `features/account/AccountEntry.tsx:210` `h-11` → `h-9`; `features/account/AccountMenu.tsx:47` `w-[17rem]` → `w-[15.25rem]`, solid `bg-surface` without the popup's translucent mix and border; items `min-h-8` |

Smaller, still measurable:

| Surface | Value | Grok | OpenBots | Fix |
| --- | --- | --- | --- | --- |
| Sidebar | Top round buttons | 36px | 34px | `features/search/SidebarSearch.tsx:130` `size-[34px]` → `size-9` |
| Sidebar | Width | 280 to 317px (resizable; 3acf 317, 40b0 310, 15a0 310, 7bff 280) | 291px | none (in range) |
| Sidebar | Name / preview | 15px (fit 14.5 to 15, tracking -0.15px) / 14px, `text-secondary` 74% | 15/19.5 / 14/18.9 | none |
| Sidebar | First row top | 62.8px | 62px | none |
| Sidebar | Grain | Flat `#0e0e0e` | T3's `surface-grain` SVG noise on `[data-testid=sidebar]` (`theme.css:515-522`) | drop `surface-grain` from `app/shell/AppShell.tsx:271` and `Sidebar.tsx:33` (shell-wide in T3) |
| Chat | Turn gap (other sender) | 18 to 20px | 20px | none |
| Chat | Body | 15px on 22px (`JX.proseFontSize`, prose line height var) | 15px on 20.7px | in #2 |
| Composer | Height / + / mic | 46 / 28.5 / 28 | 46 / 30 / 32 | `+` and mic to `size-7` (optional) |
| Question card | Placement / size | Inline in the transcript, `max-width:min(80%,560px,100% - 82px)`, r24 (`aQ.questionCardWrap`) | Docked above the composer, 736px outer, 664px card inside 3 nested paddings; eyebrow icon, step dots, collapse ⌄ | spec choice (§3); at least drop the nested `p-2`/`p-1.5` wrappers in `DecisionDock.tsx` and the dots |
| Question card | Option row / keycap | 41px pitch, keycap 24px r6 | 42px pitch, keycap 24×24 r6 `#282828` | none |
| Palette | Width / input | 640 / 22 to 23px | 640 / 22px | none |
| Palette | Bot face / leading slot | 26 to 28px | 28px | none |
| Palette | Section label | ~12 to 13px, `text-tertiary` | 12px/500 `#a3a3a3` | weight 500 → 400 |
| Settings | Title / section label / row label | 18 to 19px / 12.5 to 13px / 13.5 to 14px | 19/500 / 13.5 / 15 | row label `text-[14px]` (`features/settings/rows.tsx`) |
| Settings | Time zone | Ghost select | Bordered text input (`America/Los_Angeles`) | a `Select` like the model row |
| Bot panel | Suggested / Hide | 13.5px / 12.5px | 14px label | none |
| Connect apps | Title / section / name / button | 18px/500 / 14.5px/500 / 13.5 to 14px / 12.5 to 13px | 20/500 / 15 / 15 / 15 | `text-[18px]`, names `text-[14px]`, button `text-[13px]` |
| First run | Intro bubble | Same bubble as replies (15/22, r18, 7×12) | Its own: 14.5px on 23.6px, r16, 12×16, max 544 | `FirstRun.tsx` `Bubble`: reuse the reply bubble class from #2 |
| Phone | Rows / bubbles | (no Grok phone shot) | Rows 66.8px pitch, name 16/500 at 78%, bubbles 16px | none measured |

---

## 2. Per surface (Grok / OpenBots / delta), with the shot pair

### Sidebar (pair-chat.png, pair-chat-1440.png; Grok 3acf, 15a0, 40b0, 7bff)
| Value | Grok | OpenBots 1440 | Delta |
| --- | --- | --- | --- |
| Width | 280 to 317 | 291 | 0 |
| Row height / gap / pitch | 54 / 4 / 58 | 56.4 / 2 / 58.4, 70.4 at group breaks | +2.4 row, +12 per group break |
| Row radius / inset | 10 / 10 each side | 12 / 8 | +2 / -2 |
| Face | 36 slot (`calc(8px + 36px + gap)`) | 36 | 0 |
| Face to text gap | 8 (`--sand-agent-item-avatar-gap`) | 10 | +2 |
| Name | 15 regular, ~-0.15px | 15 / 500 read at 78%, 600 unread | weight |
| Preview | 14, 74% white | 14, muted | 0 |
| Selected row | `#202020` | `#232323` (`--row-active`) | 3 levels |
| Top buttons | 36 round `#1f1f1f` | 34 round `#1f1f1f` | -2 |
| Footer avatar / pill | 36 / 36 | 36 / 44 | +8 pill |
| At 1000px | open | 63px rail | see #1 |

### Chat (pair-chat.png, pair-hover-actions.png; Grok 3acf, 40b0, 7bff)
| Value | Grok | OpenBots | Delta |
| --- | --- | --- | --- |
| Header height / pill | 60 / 40 at y10 | 52 / 36 at y8 | -8 / -4 |
| Pill extras | none | ⌄ chats menu | extra |
| Share | 73×34 pill, round when panel open | 69×36, round 36 when open | 0 |
| Bot bubble one line | 36 | 44.7 | +8.7 |
| Bot bubble padding | 7 × 12 | 12 × 16 | +5 / +4 |
| Bot bubble radius | 18 (6 joined) | 20 | +2 |
| Bot bubble max | min(80%, 560, 100%-82) | min(100%-192, 640) | +80 |
| User bubble one line | 36, white text | 40.7, black ink on pink | +4.7 |
| Body | 15 / 22 | 15 / 20.7 | -1.3 leading |
| Same-sender gap | 4 | 12 to 13 | +8 |
| Other-sender gap | 18 to 20 | 20 | 0 |
| Hover actions | 3 bare icons beside | 5 to 6 in a bordered tray | +3, +chrome |
| Composer | 46, r full, 28 controls, Bot-colour voice circle | 46, r24, 30/32 controls, no voice | voice missing |
| Composer bottom gap | 12 to 14 | 21 | +7 |

### Palette (pair-palette.png; Grok 15a0, b52a)
| Value | Grok | OpenBots | Delta |
| --- | --- | --- | --- |
| Width / top | 640 / 92.5 | 640 / 90 | 0 |
| Radius | 12 | 22 | +10 |
| Input | 22 to 23px | 22px | 0 |
| Bot row / pitch | 56 / 58 | 55 / 55 | -1 / -3 |
| Action row | 56 | 40 | -16 |
| Selected | `#303030`, inset 10 | white 9% (≈`#333`), inset 9 | 0 |
| Keycap | 26.5 × 19 | 30 × 24 | +5 h |
| Scrim | flat dim | blur(4px) + 64% | blur extra |

### Account menu (pair-account-menu.png; Grok 3acf)
| Value | Grok | OpenBots | Delta |
| --- | --- | --- | --- |
| Width | 243 | 272 | +29 |
| Surface | solid `#1f1f1f`, r16 | `#1f1f1f` at 84% + 10% white border, r16 | glass + edge |
| Row / pitch | 32 / 34 | 36 / 36 | +4 |
| Text / icon | 15 / ~14 | 15 / 16 | 0 |
| Items | Trial usage ›, Get Grok Bot for mobile, Support ›, Settings, ─, Add account, Log out | Usage ›, phone, Support ›, Settings ⌘,, ─, Disconnect | no "Add a computer" row |

### Bot panel (pair-panel.png; Grok 40b0)
| Value | Grok | OpenBots | Delta |
| --- | --- | --- | --- |
| Width | 318 | 279 | -39 |
| Header | one 36px round ✕ | gear + 32px ✕ | extra gear, -4 |
| Hero face / name | 72 slot / 18px 500 | 72 / 20px 500 | +2 |
| Tabs | 26 tall pill, Activity 64 wide | 32 tall, 77 wide | +6 |
| Card row | ~36 | 48 | +12 |
| Cards | Suggested, Computer (thumbnail), Voice chat (3 selects) | Suggested, Voice (Read aloud), Permissions | no Computer card for this Bot |
| Card inset | 16.5 | 12 | -4.5 |

### Settings › General / Computer / Permissions (pair-settings-general.png, pair-settings-computer.png; Grok 9afa, 5be1; no Grok shot of Permissions)
| Value | Grok | OpenBots | Delta |
| --- | --- | --- | --- |
| Modal | 900 × 665, `#121212`, 1px `#262626` edge | 820 × 600, no edge | -80 / -65 |
| Nav | 197 same tone + 1px divider | 188 on `#0e0e0e` | tone |
| Nav row | 32.7 tall, 34 pitch, 13.5 to 14px | 36 tall, 38 pitch, 15px | +3 / +4 |
| Title | 18 to 19 | 19 / 500 | 0 |
| Section label | 12.5 to 13, tertiary | 13.5 muted | +0.5 |
| Card | `#1f1f1f`, no edge | `#1f1f1f` r16, no edge | 0 |
| Row | ~50 label only; ~57 with description | 68 with description on every row | +18 |
| Controls | ghost selects, blue switch, pills (Update, red Reset) | ghost select ✓, blue switch ✓, bordered time-zone input | input |
| Computer | Your computer, Manage devices (status dots, per-device select, ⋯), Bot's computer | see `ob-1440-settings-computer.png` | |

### Connect apps (pair-connect-apps.png; Grok 0c4b, 7e1b, 8952)
| Value | Grok | OpenBots | Delta |
| --- | --- | --- | --- |
| Modal | 900 wide, `#1f1f1f` | 760 × 760, r22 | -140 |
| Search | 31px pill, 1px edge | 31px pill, 1px edge | 0 |
| Chips | 28.6 tall, 8 apart, selected white | none at 3 apps | n/a |
| Row pitch / tile | 66 / 40 real logo | 59 / 40 letter tile | -7, logo |
| Connect | 97 × 26, 13px | ~88 × 32, 15px | +6 |
| Extras | "8 connected ›" with logos; View all per section | "?" with a focus ring at open; Add from a URL row with "MCP, OpenAPI or GraphQL" | |

### Question card and approval (pair-question.png; `ob-1000-approval-cases.png`)
Grok places the question in the transcript as a 560px, r24 card with lettered 24px keycaps on a 41px pitch.
OpenBots docks it over the composer at 736px, nested inside three padding wrappers, with an eyebrow icon,
step dots (26×6) and a collapse ⌄; keycaps and pitch match. Approval cards (`/dev/chat-cases`): 638px,
r14, `#1f1f1f`; Grok has no approval shot to compare.

### First-run chat (pair-onboarding.png; Grok 7bff)
OpenBots intro bubbles are their own component (14.5px on 23.6px, r16, 12×16, 12px apart) while Grok uses
the reply bubble (15/22, r18, 4px apart in a run). Answered name questions are full-width field rows with a
✓ (`first-run-answer`, 40px, `#282828`, r12); Grok shows the lettered option row. The app card shows an
"N" tile and a Connect white pill; the verified mark is present (`app-verified`); the caption is present
(13px). "Jump to latest" floats over the card at the bottom of the run.

---

## 3. What we draw that Grok doesn't (subtract first)

1. The ⌄ chats menu beside the header pill (`ChatHeader.tsx:164-172`).
2. "Worked for … · Ran a command ›" before replies (`FeedRows.tsx` `worked-toggle`).
3. "Steered" over user bubbles (`peer-caption`).
4. "Started fresh" with two hairlines (`FeedRows.tsx:458` `context-boundary`).
5. Two to three extra hover actions and the tray card itself (`MessageActions.tsx:130`).
6. Invisible 10px group breaks in the sidebar (`RosterSection.tsx:166`).
7. Semibold unread names (`RowBody.tsx:26`).
8. The sidebar's grain texture (T3's `surface-grain`, `theme.css:515-522`).
9. Palette backdrop blur (`theme.css:575`, shared with every dialog).
10. The account menu's translucent fill and 10% white edge (`AccountMenu.tsx:47` via `MenuPopup`).
11. The Bot panel's gear beside ✕.
12. A description line under every Settings row; the bordered time-zone field.
13. The darker Settings nav slab (`SettingsNav.tsx:115` `bg-sidebar`).
14. The question card's eyebrow icon, step dots and collapse ⌄, and its nested padding.
15. Connect apps: the "Add from a URL" row and its "MCP, OpenAPI or GraphQL" caption in the main list; the `?` focus ring on open.
16. The 64px rail between 980 and 1100px.

## 4. What Grok does that we lack

1. The Bot-coloured voice chat circle in the composer (waveform glyph), beside the mic.
2. Real app logos on first-run and catalog cards (we draw letter tiles for Atlassian, Linear, Notion).
3. Account chips on a connected card ("ihrishi98@gmail.com ✓", "+ Add another account").
4. Bubble runs: 4px stacking with 6px joined corners.
5. The Bot panel's Computer card with a live thumbnail, and a Voice chat card (Voice, Speed, Language).
6. Inline question cards in the transcript.
7. Connect apps: category chips with per-category sections and View all; "N connected ›" with stacked logos at 0 too.
8. Settings › Computer: Manage devices with a status dot, last opened, per-device select and ⋯.
9. A settings modal edge (1px hairline) where dialogs sit on a dim scrim.

Owner decisions this audit does not settle: whether work lines stay (Grok hides tool work in a DM);
the user bubble ink (OpenBots picks black when white is under 4.5:1 on the Bot colour, `theme.css:313`
`--user-accent-fg: var(--bot-ink)`; Grok always draws white, which is 3.9:1 on Level Check's pink); docked
vs inline question cards.

---

## 5. `docs/design/grok-visual-gap.md`, spec by spec, as the running app shows it

| Spec | Status | Evidence |
| --- | --- | --- |
| §0 Elevation tokens `#0e/#12/#1f/#28` | DONE | sidebar `#0e0e0e`, canvas `#121212`, surface `#1f1f1f`, control `#282828` measured |
| §0 No borders in dark | PARTIAL | cards/bubbles/dialogs transparent; account menu keeps a 10% edge |
| §0 Shape: cards/bubbles/menus r20 | WRONG | Grok bubbles r18 (r6 joined), question card r24, palette r12, small dialogs r14 |
| §0 Dialogs r22 | WRONG | Grok `Dw.surface` r14; the big modals carry a hairline |
| §0 Type: body 15 on 1.38 | WRONG | Grok 15 on 22px (1.467); we ship 1.38 |
| §0 Sidebar 15/14, titles 19 medium, labels 13.5 | DONE | measured |
| §0 Primary white pill / secondary control pill | PARTIAL | Connect is a white pill on first run, control pill in the catalog |
| §0 Accent: solid Bot-colour user bubble | DONE | `#e2477a` fill |
| §0 White text on the Bot colour | PARTIAL | black ink chosen below 4.5:1 |
| §0 Blue switches | DONE | Settings toggles blue |
| §1.1 Round Search and + | DONE | 34px (Grok 36) |
| §1.2 Rows py-9 r-xl, 15/14, no time, corner badge | DONE | r12 vs Grok r10, 56.4 vs 54 |
| §1.2 Remove group hairlines, keep a 10px gap | DONE but WRONG | the 10px gap is the owner's "too much gap"; Grok has no groups |
| §1.3 Width 292 | DONE | 291 |
| §1.3 No rail when the panel opens | DONE | full sidebar beside the panel at 1440 |
| §1.3 Rail under 1100px | WRONG | Grok stays open at 961pt; rail only under a 424px chat |
| §1.4 Footer: avatar + Connect apps pill (h-11) | PARTIAL | 44px vs Grok 36 |
| §1.5 Single-line menu, order, Usage › | PARTIAL | done; width 272 vs 243; rows 36 vs 32; no "Add a computer" |
| §2 Floating centred pill, no border-b | DONE | |
| §2 Pill opens the panel; Share; round Share when panel open | DONE | |
| §2 Chats ⌄ moves into the panel | NOT DONE | ⌄ still beside the pill |
| §2 h-9 pill | WRONG | Grok 40px in a 60px header |
| §3 Bot replies as bubbles | DONE | |
| §3 Bubble `px-4 py-3`, `max-w 40rem` | WRONG | Grok 12 × 7, `min(80%,560px,100%-82px)` |
| §3 User bubble `px-4 py-2.5`, r20, 75% | WRONG | Grok 12 × 7, r18 |
| §3 Three hover actions beside the bubble | NOT DONE | 5 to 6 in a tray |
| §3 Reaction chip | DONE | `bot-reaction` 24px `ring-2 ring-canvas` |
| §3 Time separators after 15 min | not checked | no gap in the test chats |
| §4 Pill composer, 30px + on control, send only with a draft | DONE | |
| §4 Voice chat button in the Bot colour | NOT DONE | |
| §4 Banners | not checked | none showing |
| §5 Question card: keycaps at the start, no radios | DONE | |
| §5 Question card as a Grok bubble | PARTIAL | eyebrow, dots, ⌄ and nested wrappers remain |
| §5 Connect card: logos, verified, pill, caption | PARTIAL | verified ✓, caption ✓, pill ✓; letter tile; no account chips |
| §5 Intro bubbles r20 15px no border | PARTIAL | no border ✓; r16 14.5px on 23.6px |
| §6 Modal 760 r22 | WRONG | Grok 900 |
| §6 Pill search, Bot templates pill | DONE | |
| §6 No duplicate "All apps" | DONE | one "All apps" |
| §6 Row grid 40px tile, control pill | PARTIAL | tile ✓, pill 32 vs 26, pitch 59 vs 66 |
| §6 Footnote into a `?` | DONE | with a focus ring on open |
| §6 Add from URL as the last search row | NOT DONE | still in the main list |
| §7 36px round ✕, gear moved out | NOT DONE | 32px ✕ (button `sm:size-8` wins), gear present |
| §7 Hero 72 + 20px name | DONE but WRONG size | Grok name 18px |
| §7 Activity / Files tabs | PARTIAL | named "Library" (Grok's word); 32 vs 26 tall |
| §7 Grouped cards, 48px rows | WRONG | Grok ~36px rows |
| §7 Computer card with thumbnail, routines under it | NOT DONE for Level Check | |
| §7 Width 300 | WRONG | Grok 318; we ship 280 |
| §8 820 × 600 r22 | WRONG | Grok 900 × 665 with an edge |
| §8 Nav 188, no divider, tone only | WRONG | Grok 197, same tone, 1px divider |
| §8 Section labels, borderless cards, ghost selects, blue switch | DONE | |
| §8 Autosave, no Save | PARTIAL | time zone is still a bordered field |
| §8 Nav regrouped (General, Computer, Permissions, …) | DONE | |
| §8 Account card 44px avatar | DONE | |
| §9 640 wide, 22px input, no footer, no motion | DONE | |
| §9 r22 | WRONG | Grok r12 |
| §9 Rows min-h-14 | NOT DONE in effect | 40px: `sm:min-h-7` wins |
| §9 Bots / Actions / Settings at rest, ⌘1 to 9 | DONE | |
| §9 Kbd h-6 | WRONG | Grok ~19px |
| §10 Rooms | not checked | no room bubble sample measured |
| §11 Empty states | not checked | |
| §12 Onboarding restyle | PARTIAL | see §2 First-run |
