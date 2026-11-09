# Grok parity audit, round 2: OpenBots (integration tree, :5180) against the owner's Grok Bot shots

Auditor `grokeye2`, 2026-11-08. Read-only. This re-measures every row of `GROK-PARITY.md` §1 and §2
after two rounds of fixes, on the running app (`getBoundingClientRect` / `getComputedStyle`, DPR 2,
`--fine-pointer`; dark at 1440×900, 1000×700 and 390×844 with touch; light at 1440×900). Grok values
are the round-1 numbers (23 px traffic-light scale, settled). Where a round-2 value disagreed with a
round-1 Grok value, the Grok shot was re-measured and the method is given in the row.

**Verdict.** Close. Of the 62 per-surface rows in §2 (60 table rows plus the question card and the
first run), 51 now measure within 2 px or one type step of Grok (39 fixed since round 1, 12 that
already held), 6 are partial, 3 are not fixed, 1 regressed, 1 is n/a. Of the 50 rows that had a delta
in round 1, 39 (78%) are closed. Of the 15 ranked deltas in round 1, 10 are fixed and 5 are partial. What still reads as "not
Grok" at a glance is six things: the sidebar names (a type step small and a weight heavy), the Settings
frame corner (r22, Grok r14), the hover tray card, the docked question card's indent and chrome, the
first-run bubbles, and the sidebar grain. Four of the six are one-line class changes (§4).

Verdict key: FIXED (had a delta in round 1, now within 2 px / one type step), PARTIAL (some of the
delta closed), NOT FIXED, REGRESSED (moved away from Grok), NEW (not in round 1), HOLDS (matched in
round 1 and still does).

## Levers (rerunnable)

All under `/tmp/openbots-ux/grokeye2/`. `all.sh` reruns every pass and the pairs. `run.mjs` mints a pair
link per run and drives `browser.mjs` at DPR 2 (`THEME=light` drops `--dark`, `TOUCH=1` adds touch).
`m.js` is round 1's helper plus `__bubbles()` (every bubble's top, bottom, gap to the previous and its
four corner radii), `__vis()` and `__ids()`. Step files `s_chat` (1440 chat + hover), `s_t` (active
row, labels, bubble run, Connect apps rows), `s_more` (palette, account menu, Bot panel), `s_set`
(Settings, Bot settings, Connect apps, New Bot), `s_q` (question dock), `s_room2` (room, room panel, room
settings), `s_look` (dev chat-look/chat-cases), `s_1000`, `s_phone`, `s_phone2`, `s_light`. Raw output:
`runs/*.out`. Font fits: `fit.mjs` + `fit-input.json` (canvas ink box against SF Pro), Grok ink boxes
from round 1's `/tmp/openbots-ux/grokeye/ink.py`. Pairs: `pairs.py`.

Side-by-side pairs (Grok scaled to 2 px per CSS px | OpenBots DPR 2), in `/tmp/openbots-ux/shots/grokeye2/`:
`pair-chat-1440`, `pair-chat-1000`, `pair-palette`, `pair-panel`, `pair-hover-actions`, `pair-question`,
`pair-account-menu`, `pair-settings-general`, `pair-settings-computer`, `pair-bot-settings`,
`pair-connect-apps`, `pair-connect-apps-7e1b`, `pair-onboarding`, `pair-room`, `pair-room-panel`.
Raw OpenBots shots `ob-*.png` (light: `ob-light-1440-*.png`, phone: `ob-phone-*.png`) in the same folder.

State notes. Other workers changed the shared server during the audit. The Level Check question was
answered between the dark and the light passes (so the dock is measured dark only), and ~60 test Bots
(`adv-fable-*`, `adv-opus-a-1`) appeared in the sidebar. The chat, palette, panel, menu and Settings
shots were taken before the 60 Bots arrived; `ob-1440-connect-apps.png` was taken after (the modal
covers them).

---

## 1. Round 1's ranked deltas, re-measured

| # | Surface | Grok | Round 1 | Now | Verdict |
| --- | --- | --- | --- | --- | --- |
| 1 | Sidebar at a 1000 px window | Full sidebar; rail only when the chat drops under 424 px | 63 px rail below 1100 | Full 291 px sidebar at 1000×700; it rails to 63 only when the Bot panel opens (1000 − 291 − 317 = 392 < 424, Grok's own rule) | FIXED |
| 2 | Bot bubble | 7×12, 15/22, r18, min(80%, 560, 100% − 82) | 12×16, 15/20.7, r20, 640 max; one line 44.7 | 7×12, 15/22, r18, `min(80%,35rem)`; one line 36.0 | FIXED |
| 3 | User bubble | 7×12, 22 leading, r18, one line 36, white text | 10×16, r20, one line 40.7, black ink | 7×14, 15/22, r18, one line 36.0, white on the darkened Bot colour | FIXED (2 px wider padding, at the threshold) |
| 4 | Hover actions | 3 bare icons 6 px beside the bubble, centred, no tray | 221×34 bordered tray, 5 to 6 buttons | React, Reply, More (28 px each), 6 px beside, centred; still a 94×34 pill with `#1f1f1f` fill and a 6% white edge | PARTIAL |
| 5 | Same-sender run | 4 px gap, 6 px joined corners | 12 to 13 px, all corners 20 | 4 px gap, corners `[18,18,18,6]` then `[6,18,18,18]` (theme.css:1317-1361) | FIXED |
| 6 | Bot panel | 318 wide, ~36 rows, 26 tabs, 36 ✕, 18 px name, no gear | 279, 48 rows, 32 tabs, 32 ✕, 20 px name, gear | 317, 36 rows, 26 tabs, 36 ✕, 18/500 name, gear moved to a "Level Check settings" row | FIXED |
| 7 | Settings modal | 900×665, `#121212`, 1 px edge, nav 197 same tone + divider, nav row 32.7 on 34, rows ~50 | 820×600, no edge, nav 188 on `bg-sidebar`, 36 on 38, rows 68 | 900×665, `#121212`, 1 px white/6% edge, nav 197 same tone with `border-e`, 32 on 34, rows 50 (60 with a line); corner r22 | PARTIAL (corner, see §4 #3) |
| 8 | Connect apps | 900 wide, pitch 66, tile 40 logo, Connect 97×26 13 px | 760×760 r22, pitch 59, letter tiles, 32 px pill, focus ring on "?" | 900 wide r14, auto height (350 with 3 apps), pitch 66, 40 px tiles with real logos (Atlassian, Linear, Notion), Connect 97×26 13 px, focus starts on the search field | FIXED |
| 9 | Header | 60 bar, 40 pill at y10, no ⌄ | 52 / 36 at y8 + ⌄ | 60 / 40 at y10, no ⌄ | FIXED |
| 10 | Palette action rows | 56 on a 58 pitch, every group | Actions 40 | 56 on 58 in Bots, Actions and Settings | FIXED |
| 11 | Palette frame | r12, keycap 26.5×19, flat dim scrim | r22, keycap 30×24, blur(4px) | r12, keycap 28×18, backdrop `rgba(0,0,0,.7)` with `backdrop-filter: none` | FIXED |
| 12 | Work lines and labels | None in a DM | "Worked for…", "Steered", "Started fresh" with hairlines | "Steered" gone (0 `peer-caption`); "Started fresh" is a centred caption with no hairlines; "Worked for 1.2s ›" (28 px row, 12.5 px summary) still leads 6 replies in Level Check | PARTIAL (owner decision) |
| 13 | Sidebar rows | 54 row, 4 gap, 58 pitch, r10, flat list, name 15/400, unread a dot | 56.4, 2, 58.4 / 70.4 at breaks, r12, bold unread | 54, 4, 58, r10, unread a dot, names one weight; labelled sections add 28 px per break (86 pitch); **name 14/500** | PARTIAL; name REGRESSED |
| 14 | Composer | 46, 12 to 14 bottom inset, mic + Bot-colour voice circle | 46, 21 bottom, mic only | 46, 15 bottom, `+` 28 and a 28 px Bot-colour dictate circle (the owner chose "the circle dictates") | PARTIAL (voice by decision) |
| 15 | Footer pill, account menu | Pill 36; menu solid `#1f1f1f`, 243 wide, 32 on 34 | Pill 44; menu 272, translucent, 36 rows | Pill 36; menu 244, solid `#1f1f1f`, r16, 32 on 34, a 0.5 px ring that renders the same hairline Grok draws (edge pixel 52 vs Grok 51) | FIXED |

### Smaller rows

| Surface | Value | Grok | Round 1 | Now | Verdict |
| --- | --- | --- | --- | --- | --- |
| Sidebar | Top round buttons | 36 | 34 | 36 (search and +, `#1f1f1f`) | FIXED |
| Sidebar | Width | 280 to 317 | 291 | 291 | HOLDS |
| Sidebar | Name | 15/400, -0.15 tracking (ink: "Trading Bot" 75.6×13.9, "Finance Advisor" 105.7×11.3; 15/400 gives 76.3×14.0 and 105.3×11.3, 14/500 gives 75.1×13.2 and 103.7×10.7: the ink height rules out 14) | 15/500 | 14/20, 500 | REGRESSED |
| Sidebar | Preview | 13.5/400 (ink "Robinhood" 65.5×10.2, re-fitted; round 1 said 14) | 14 | 13/18 | HOLDS |
| Sidebar | First row top | 62.8 | 62 | 87 (the "Daily" label sits at 65) | PARTIAL (labels, owner decision) |
| Sidebar | Grain | flat `#0e0e0e` (14) | T3 `surface-grain` | still on; sidebar mean 17.3, range 15 to 20 vs Grok flat 14 | NOT FIXED |
| Chat | Turn gap, other sender | 18 to 20 | 20 | 20 | HOLDS |
| Chat | Body | 15/22 | 15/20.7 | 15/22 | FIXED |
| Composer | `+` / mic | 28.5 / 28 | 30 / 32 | 28 / 28 | FIXED |
| Question card | Placement, chrome | inline, 560 max, r24, keycap 14.5 px in from the card edge | docked 736, nested pads, eyebrow, dots, ⌄ | docked at the composer's width (736 vs composer 734); eyebrow icon, dots (18×6), ⌄, 8 + 6 px nested pads remain; keycaps 42 px in from the dock edge | NOT FIXED (placement is an owner decision; the indent is not) |
| Question card | Option pitch / keycap | 41 / 24 r6 | 42 / 24 r6 | 42 / 24 r6 `#282828` | HOLDS |
| Question card | Option text | 14.5/400 (ink "Set up the nightly sync" 150.2×13.4) | not measured | 13.5 | NEW (1 px) |
| Palette | Width / input | 640 / 22 to 23 | 640 / 22 | 640 / 22 | HOLDS |
| Palette | Bot face | 26 to 28 | 28 | 28 | HOLDS |
| Palette | Section label | 12 to 13, tertiary | 12/500 | 12/400 `#a3a3a3` | FIXED |
| Settings | Title / label / row | 18 to 19 / 12.5 to 13 / 13.5 to 14 | 19 / 13.5 / 15 | 19/500 / 13/400 / 14/400 | FIXED |
| Settings | Time zone | ghost select | bordered input | a Combobox trigger (`RoutineZone.tsx:64`) | FIXED |
| Bot panel | Suggested / Hide | 13.5 / 12.5 | 14 | 13.5 / 13.5 | HOLDS |
| Connect apps | Title / section / name / button | 18/500 / 14.5/500 / 13.5 to 14 / 12.5 to 13 | 20 / 15 / 15 / 15 | 18/500 / 14.5/500 / 14 / 13 | FIXED |
| First run | Intro bubble | the reply bubble (15/22, r18, 7×12, 4 apart) | 14.5/23.6, r16, 12×16 | 15/20.7, r20, 12×16, 12 apart, max 640; one line 65.4 | NOT FIXED |
| Phone | Rows | (no Grok phone shot) | 66.8 pitch, 16/500 at 78% | 66.8 pitch (100.8 at a label), names 16/500 at 78% when read, semibold when unread | NEW (desktop dropped this rule, phone kept it) |

---

## 2. Per surface (Grok / round 1 / now / verdict)

### Sidebar (`pair-chat-1440.png`, `pair-chat-1000.png`; Grok 3acf, 15a0, 40b0, 7bff)
| Value | Grok | Round 1 | Now | Verdict |
| --- | --- | --- | --- | --- |
| Width | 280 to 317 | 291 | 291 | HOLDS |
| Row / gap / pitch | 54 / 4 / 58 | 56.4 / 2 / 58.4, 70.4 at breaks | 54 / 4 / 58; 86 across a labelled break | FIXED (labels by decision) |
| Row radius / inset | 10 / 10 | 12 / 8 | 10 / 12 | FIXED (inset 2 px) |
| Face | 36 | 36 | 36 | HOLDS |
| Face to text | 8 | 10 | 8 | FIXED |
| Name | 15/400 | 15/500, 600 unread | 14/500 both | REGRESSED |
| Preview | 13.5, secondary | 14 | 13/18, muted; full colour when unread | HOLDS |
| Selected row | `#202020` | `#232323` | `#202020` | FIXED |
| Top buttons | 36 round `#1f1f1f` | 34 | 36 | FIXED |
| Footer avatar / pill | 36 / 36 | 36 / 44 | 36 / 36 (213 wide, logos inside) | FIXED |
| At 1000 px | open | 63 rail | open (291) | FIXED |

### Chat (`pair-chat-1440.png`, `pair-hover-actions.png`; Grok 3acf, 40b0, 7bff)
| Value | Grok | Round 1 | Now | Verdict |
| --- | --- | --- | --- | --- |
| Header / pill | 60 / 40 at y10 | 52 / 36 at y8 | 60 / 40 at y10 (pill 138.7 wide) | FIXED |
| Pill extras | none | ⌄ menu | none (desktop); the phone pill keeps its ⌄ sheet | FIXED |
| Share | 73×34, round when panel open | 69×36 | 69.3×36; 36 round with the panel open | HOLDS |
| Bot bubble one line | 36 | 44.7 | 36.0 | FIXED |
| Bot bubble padding | 7×12 | 12×16 | 7×12 | FIXED |
| Bot bubble radius | 18 (6 joined) | 20 | 18, 6 joined | FIXED |
| Bot bubble max | min(80%, 560, 100% − 82) | min(100% − 192, 640) | min(80%, 560); `@2xl` min(100% − 112, 560) | FIXED |
| User bubble one line | 36, white text | 40.7, black ink | 36.0, white | FIXED |
| Body | 15/22 | 15/20.7 | 15/22 | FIXED |
| Same-sender gap | 4 | 12 to 13 | 4 (bot: 754 after 750; user: `mt-1`) | FIXED |
| Other-sender gap | 18 to 20 | 20 | 20 | HOLDS |
| Hover actions | 3 bare icons | 5 to 6 in a tray | 3 icons in a pill tray | PARTIAL |
| Composer | 46, mic + voice circle | 46, no voice | 46, Bot-colour dictate circle | PARTIAL (decision) |
| Composer bottom gap | 12 to 14 | 21 | 15 | FIXED |

### Palette (`pair-palette.png`; Grok 15a0, b52a)
| Value | Grok | Round 1 | Now | Verdict |
| --- | --- | --- | --- | --- |
| Width / top | 640 / 92.5 | 640 / 90 | 640 / 90 | HOLDS |
| Radius | 12 | 22 | 12 | FIXED |
| Input | 22 to 23 | 22 | 22/34 | HOLDS |
| Bot row / pitch | 56 / 58 | 55 / 55 | 56 / 58 | FIXED |
| Action row | 56 | 40 | 56 | FIXED |
| Selected | `#303030`, inset 10 | white 9%, inset 9 | white 9%, inset 10, r16 | HOLDS |
| Keycap | 26.5×19 | 30×24 | 28×18, 11 px | FIXED |
| Scrim | flat dim | blur 4 + 64% | flat 70%, no blur | FIXED |

### Account menu (`pair-account-menu.png`; Grok 3acf)
| Value | Grok | Round 1 | Now | Verdict |
| --- | --- | --- | --- | --- |
| Width | 243 | 272 | 244 | FIXED |
| Surface | solid `#1f1f1f`, r16, hairline | 84% + 10% border | solid `#1f1f1f`, r16, 0.5 px ring (same edge pixel) | FIXED |
| Row / pitch | 32 / 34 | 36 / 36 | 32 / 34 | FIXED |
| Text / icon | 14.5 / ~14 (ink "Settings" 54.2×13.4, "Log out" 48.3×12.9) | 15 / 16 | 14 / 16 | HOLDS (0.5 px) |
| Items | Trial usage ›, mobile, Support ›, Settings, ─, Add account, Log out | Usage ›, phone, Support ›, Settings, ─, Disconnect | Usage ›, Get OpenBots for mobile, Support ›, Settings ⌘,, ─, Disconnect this browser | PARTIAL (no second-account row; product call) |

### Bot panel (`pair-panel.png`; Grok 40b0)
| Value | Grok | Round 1 | Now | Verdict |
| --- | --- | --- | --- | --- |
| Width | 318 | 279 | 317 | FIXED |
| Header | one 36 ✕ | gear + 32 ✕ | one 36 ✕ `#282828` | FIXED |
| Hero face / name | 72 / 18/500 | 72 / 20 | 72 (new bear avatar) / 18/500, plus a 28 px ⌄ chats button beside the name | FIXED (the ⌄ is NEW, see §4) |
| Tabs | 26 tall, Activity 64 wide | 32, 77 | 26 tall, two equal 72 segments | PARTIAL (+8 per tab) |
| Card row | ~36 | 48 | 36 (15 px label) | FIXED |
| Cards | Suggested, Computer (thumbnail), Voice chat (3 selects) | Suggested, Voice, Permissions | Suggested, Voice (Read aloud), Permissions, "Level Check settings" | NOT FIXED (no Computer card, no voice-chat selects) |
| Card inset | 16.5 | 12 | 16 (pane 12 + panel 4) | FIXED |

### Settings › General / Computer (`pair-settings-general.png`, `pair-settings-computer.png`; Grok 9afa, 5be1)
| Value | Grok | Round 1 | Now | Verdict |
| --- | --- | --- | --- | --- |
| Modal | 900×665, `#121212`, 1 px edge, **r14** (corner arc traced in 9afa: 24 to 26 device px at 1.867 = 13 to 14 CSS) | 820×600, no edge | 900×665, `#121212`, 1 px white/6%, r22 | PARTIAL |
| Nav | 197, same tone, 1 px divider | 188 on `#0e0e0e` | 197, same tone, `border-e` | FIXED |
| Nav row | 32.7 on 34, 13.5 to 14 | 36 on 38, 15 | 32 on 34, 14 | FIXED |
| Title | 18 to 19 | 19/500 | 19/500 | HOLDS |
| Section label | 12.5 to 13, tertiary | 13.5 | 13/400 `#a3a3a3` | FIXED |
| Card | `#1f1f1f`, no edge | `#1f1f1f` r16 | `#1f1f1f` r16, no edge | HOLDS |
| Row | ~50 label only, ~57 with a line | 68 everywhere | 50 label only, 60 with a line, lines only where needed | FIXED (+3 on lined rows) |
| Controls | ghost selects, blue switch, pills | bordered time-zone input | ghost selects, blue switch, 32 px pills (13.5/500), time zone a Combobox | FIXED |
| Computer | Your computer, Manage devices (dot, last opened, per-device select, ⋯), Bot's computer | see shot | Your computer (Remote access switch), Manage devices (green dot, "This device" chip, "Browser · Online now", Sign out pills), Sandbox and tools folds | PARTIAL (no per-device select or ⋯, no Bot's computer card) |

### Connect apps (`pair-connect-apps.png`, `pair-connect-apps-7e1b.png`; Grok 0c4b, 7e1b, 8952)
| Value | Grok | Round 1 | Now | Verdict |
| --- | --- | --- | --- | --- |
| Modal | 900, `#1f1f1f`, r14 | 760×760 r22 | 900, `#1f1f1f`, r14, 8% white edge, auto height | FIXED |
| Search | 31 pill, 1 px edge | 31 | 32 pill | HOLDS |
| Chips | 28.6 tall, 8 apart | none at 3 apps | none at 3 apps (`apps-chip` absent) | n/a |
| Row pitch / tile | 66 / 40 logo | 59 / letter tile | 66 / 40 r10 with real logos | FIXED |
| Connect | 97×26, 13 px | ~88×32, 15 px | 97×26, 13/400, `#282828` | FIXED |
| Extras | "8 connected ›", View all | "?" ring on open, Add from URL row with caption | focus on search (no ring), "Add your own app" as the last grid card, no caption | FIXED |

### Question card and approval (`pair-question.png`)
Still docked over the composer (owner decision). Dock 736×240 at the composer's width (A10 done).
Inside it: an 8 px surface pad, a 4/6 px item pad, a 13 px eyebrow with a question icon, step dots
(18×6), a collapse ⌄, and option rows indented by ComposerBanner's `ps-7` body. The result is a keycap
42 px in from the dock edge where Grok's sits 14.5 px in (3acf: card edge x 625, keycap x 652 at
1.864). Option pitch 42 and keycaps 24 r6 hold. Option text 13.5 against Grok 14.5. Approval cards
(`/dev/chat-cases`): 638, r14, `#1f1f1f`, unchanged; no Grok shot to compare. Verdict: NOT FIXED.

### First-run chat (`pair-onboarding.png`; Grok 7bff)
Intro bubbles are still their own component: 15/20.7, r20, 12×16, 12 px apart, max 640, a one-line
bubble 65.4 tall (Grok uses the reply bubble: 36 for one line, 4 px apart). Answered name questions
keep the ✓ rows (40 px). App cards now show real logos with the verified mark and a white Connect
pill. Verdict: NOT FIXED (bubble geometry).

---

## 3. New surfaces since round 1

### Light mode (1440×900; `ob-light-1440-*.png`; no Grok light shot, so these are measured facts, not parity verdicts)
| Value | Now |
| --- | --- |
| Canvas / sidebar | `#fcfcfc` / `#fafafa` plus grain; the two differ by 2 levels, so the 1 px edge carries the split |
| Active row | white raised row (`ROW_ACTIVE` keeps `shadow-row` in light) |
| Controls | `+`, Share, pill, Connect apps pill on white `#ffffff`; attach `#f4f4f5` |
| Bubbles | bot `#f2f2f4` with `#18181b`; user the darkened Bot colour with white; room user `#18181b` with white (dark mode inverts to `#f5f5f5` with `#0a0a0a`) |
| Palette | white r12, 10% ink edge, `0 24px 64px -24px rgb(0 0 0/.65)`, backdrop a 60% white wash, selected row ink 9% |
| Account menu | white r16, 10% ink edge, Usage row `#f4f4f5` |
| Settings | `#fcfcfc` frame, `#efeff1` edge, nav active `#f4f4f5`, 36 ✕ `#f4f4f5` |
| Connect apps | white r14, same 65% drop shadow as the palette |
Verdict: NEW, internally consistent. The one thing to check by eye is the 65% shadow alpha on white
dialogs; it reads fine at its -24 px spread in the shots.

### Bot panel with the new avatars (`pair-panel.png`, `ob-phone-panel.png`)
Hero face 72 (Level Check's bear, `#e2477a`), name 18/500, then a 28 px ⌄ chats button that Grok does
not draw. Room panel hero: two 46 px faces overlapped in a 72 slot with an 8 px status dot. Phone
panel: a bottom sheet with "Done" (desktop uses the 36 ✕), rows 44 for touch, but the Activity /
Library tabs stay 26 px tall (under the 44 px touch target). Verdict: NEW (the ⌄; the phone tabs).

### Rooms (`pair-room.png`, `pair-room-panel.png`; Grok 7136)
| Value | Grok 7136 | Now | Verdict |
| --- | --- | --- | --- |
| Header | (older Grok build: title left, hairline) | the DM header: 60 bar, 40 pill with a 28 px face cluster, Share 69×36 | NEW, matches the current DM header |
| Bubbles | reply bubble, sender name above | r18, 7×12, 15/22, max min(100% − 192, 560) | NEW, matches |
| Sender label | ~13 muted, just above | 13.5/400 `#a3a3a3`, 4 px inset, 4 px above the bubble | NEW, matches |
| User bubble | light grey, dark ink | `#f5f5f5`, `#0a0a0a` | NEW, matches |
| Event lines | centred time captions | centred 13 px lines with an icon ("The room is going again.") | NEW |
| Room panel | n/a | 317 pane, hero 72 cluster, 18/500 name, Members card (36 rows, "Lead" tag), settings row | NEW, the Bot panel's shape |
| Room settings | n/a | SettingsModalFrame 900×665, r22 | NEW (r22, see §4 #3) |

### Settings on the new frame (Bot settings `pair-bot-settings.png`, Room settings)
Both render through `SettingsModalFrame` (900×665, nav 197 with a 13 px owner line, title 19/500).
T3's `SettingsSection` inside them is restyled by `settings.css` (`[data-settings-scroll]`): 13 px muted
labels, `#1f1f1f` r16 borderless cards, 14 px row titles. Verdict: NEW, consistent with Settings except
the shared r22 corner.

### New Bot modal (`ob-1440-new-bot.png`)
| Value | Settings frame | New Bot now | Verdict |
| --- | --- | --- | --- |
| Frame | 900×665 r22 | 704×665 r22, `#121212`, 6% edge | NEW (r22) |
| Section heading | 13/400 muted | 16/600 white ("Start from a template", "Or start your own") | NEW |
| Card | `#1f1f1f` r16, no edge, no row lines | translucent `bg-card/40` r12, 1 px edge, hairlines between rows | NEW |
| Row tile | Connect apps 40 r10 | 32 r8 `#282828` icon tile, 36 px face | NEW |
| Chips | Connect apps chips 28 | 28 tall, 13.5/400, white selected | matches |
Cause: New Bot uses T3's `SettingsSection`/`SettingsGroup` outside `[data-settings-scroll]`, so
`settings.css` never restyles it.

### Account menu and the phone account sheet (`ob-phone-account-sheet.png`)
Desktop menu: see §2. Phone sheet: 390×384, r22 top, `#1f1f1f`, 38×5 grabber, a 52 px avatar with a
17/500 name and a 13.5 px "On Hrishikesh's MacBook Air" line, a 44 px ✕, then AccountMenu's rows at
48 px (Usage 60 with its line), 16 px text, 20 px icons: Usage, Get OpenBots for mobile, About OpenBots
(0.6.0-alpha.13), Settings, Disconnect this browser. Verdict: NEW, consistent with the desktop menu
(A13 done).

### Phone (390×844, touch)
List rows 66.8 pitch (100.8 across a section label), names 16/500 at 78% when read and semibold when
unread (`RosterSection.tsx:544`), previews 14.5, times shown. Chat: 72 header (44 back, 44 title pill
15/600 with ⌄, 44 panel toggle), composer 364×50, bubbles r18 7×12 at 16 px (user 16/22, bot 16 on
1.45). Verdict: NEW for the name rule (desktop dropped it).

---

## 4. Still off by more than 2 px or one type step, ranked (file:line, exact change)

Paths are relative to `apps/bot-web/src/` unless they start with `packages/`.

1. **Sidebar names 14/500, Grok 15/400.** Every row, always on screen; regressed from round 1's 15.
   `features/roster/RowBody.tsx:30` `ROW_NAME = "text-[14px] leading-5"` → `"text-[15px] leading-5 tracking-[-0.15px]"`;
   `:46` `font-medium text-strong` → `font-normal text-strong`. Fix the comments at `:29` and `:34`
   ("Grok: 14/20 medium") to 15/400: the ink height of "Trading Bot" (13.9 CSS px) is 15 px, 14 px
   draws 13.2.
2. **Question card indent and chrome.** Keycaps 42 px in from the dock edge, Grok 14.5 (+27.5).
   `packages/bot-ui/src/chat/PendingUserInput.tsx:196-198` delete the `MessageCircleQuestionIcon`
   eyebrow icon; `:243` add `ps-0 sm:ps-0` to the Body (ComposerBanner's `ps-8 sm:ps-7` at
   `packages/bot-ui/src/chat/ComposerBanner.tsx:266` is the indent; the caller's unprefixed + `sm:`
   wins); `:264` `ps-8` → `ps-0`; `:79` StepDots → the `1/2` text form already at `:76`, only when
   count > 1; `features/chat/DecisionDock.tsx:310` `px-1.5 pt-1 pb-1.5` → `p-0`. Keep docked or move
   inline per the owner.
3. **Settings-family frame corner r22, Grok r14** (+8 px of curve on every corner of a 900 px modal).
   `features/settings/SettingsNav.tsx:181` `md:rounded-[22px]` → `md:rounded-[14px]` (Settings, Bot
   settings, Room settings); `features/bots/NewBotPage.tsx:97` the same. Connect apps already uses
   r14 (`features/connectors/ConnectAppsPage.tsx:117`).
4. **Hover tray card.** Grok's three icons sit bare on the canvas (pixel probe of 40b0: no fill behind
   them). `packages/bot-ui/src/chat/MessageActions.tsx:162` drop `rounded-full border border-border-soft bg-popover p-0.5 shadow-float`
   (keep `pointer-events-none flex items-center gap-0.5 opacity-0`); the 28 px `TOOL` buttons at `:25`
   already carry their own hover fill.
5. **First-run bubbles.** One-line intro 65.4 tall, Grok 36; 12 px apart, Grok 4.
   `features/chat/FirstRun.tsx:190` `max-w-[min(100%,40rem)] rounded-[20px] px-4 py-3 text-[15px] leading-[1.38]`
   → `max-w-[min(80%,35rem)] rounded-[18px] px-3 py-[7px] text-[15px] leading-[22px]` (the reply bubble,
   `features/chat/MessageRows.tsx:363`); `:207` wrapper `max-w-[min(100%,40rem)]` → `max-w-[min(80%,35rem)]`
   for text bubbles (fields keep `w-full`); `features/chat/spacing.ts:29` before `default:` add
   `case "first-run": return previous.kind === "first-run" ? "mt-1" : "mt-3";`. For Grok's 6 px joined
   corners, extend `packages/bot-ui/src/styles/theme.css:1316` and `:1319` (`[data-row="assistant"][data-joined]`)
   to `[data-row="first-run"]` and mark the bubble `data-message-target`.
6. **New Bot looks like a different app.** 16/600 headings and a bordered translucent card where
   Settings has 13 px muted labels and borderless `#1f1f1f` cards. `features/bots/NewBotPage.tsx:122`
   add `data-settings-scroll=""` to the scroller (settings.css then applies: labels, cards, pills);
   `:222` icon tile `size-8 rounded-lg` → `size-10 rounded-[10px]` (Connect apps' tile).
7. **Sidebar grain.** Sidebar mean 17.3 with ±3 noise, Grok flat 14. `app/shell/Sidebar.tsx:36`
   `bg-sidebar surface-grain` → `bg-sidebar`; `app/shell/AppShell.tsx:323` drop `surface-grain`.
8. **Labelled section breaks add 28 px.** Pitch 86 across "Daily / Projects / Bots", Grok 58 with no
   sections. This is A19 as specified (13 px label, 10 px top, only with named sections), so it is an
   owner call. If the owner wants it tighter: `app/shell/Sidebar.tsx:111` `pt-2.5 pb-1` → `pt-2 pb-0.5`
   (−6 px per break).
9. **Bot panel tabs 72 + 72, Grok Activity 64.** `features/details/BotPanel.tsx:236` `px-3` → `px-2`
   (the grid keeps both segments equal, 64 each, and the indicator follows).
10. **Bot panel ⌄ beside the name.** A 28 px chats button Grok does not draw
    (`features/details/BotPanel.tsx:136-146`). It is where round 2 moved the header ⌄; Grok opens chats
    from the pill. Owner call: drop it and keep "Chats" as a panel row, or keep it.
11. **"Worked for …" before replies.** 28 px row plus 8 px before 6 of Level Check's replies; Grok draws
    none in a DM. Owner decision (`packages/bot-ui/src/chat/FeedRows.tsx:571`).
12. **Question option text 13.5, Grok 14.5.** `packages/bot-ui/src/chat/PendingUserInput.tsx:243`
    `text-[13.5px]` → `text-[14px]`.
13. **Phone row names.** Read names 500 at 78%, unread semibold (`features/roster/RosterSection.tsx:544`)
    while desktop draws one weight and colour. `cn("min-w-0 truncate", row.unread ? "font-semibold text-strong" : "font-medium text-strong/78")`
    → `"min-w-0 truncate font-normal text-strong"` (unread keeps its dot and full-colour line).
14. **Phone panel tabs 26 px tall.** Under the 44 px touch target. `features/details/BotPanel.tsx:236`
    `h-[26px]` → `h-[26px] max-md:h-11`.
15. **Settings rows with a line 60, Grok ~57.** `features/settings/rows.tsx:70` `py-2.5` → `py-[9px]`
    on rows with a description (`props.description ? "py-[9px]" : "py-2.5"`).

At or under the threshold, listed so nobody re-measures them: user bubble padding 7×14 vs 7×12
(`packages/bot-ui/src/chat/FeedRows.tsx:292` `px-3.5` → `px-3`); the folded user bubble keeps r20
(`FeedRows.tsx:266` → `rounded-[18px]`); sidebar row inset 12 vs 10; account menu text 14 vs 14.5;
palette keycap 28×18 vs 26.5×19; composer bottom gap 15 vs 12 to 14; the sidebar edge hairline is
white 8% (`app/shell/AppShell.tsx:332` `border-border-soft`, pixel 36) where Grok's is about 4% (pixel
25), a tone, not a size.

Features Grok has that we still lack (not geometry): the Bot panel's Computer card with a thumbnail
and its Voice chat selects; a voice-chat circle beside the mic (the owner chose dictation instead);
Connect apps' category chips, sections and "N connected ›" (meaningless at 3 apps); Settings ›
Computer's per-device select and ⋯; a second-account row in the account menu.

## 5. Owner decisions still open

Work lines in a DM (§4 #11). Docked vs inline question card (§4 #2 applies either way). Section
labels in the sidebar (§4 #8). The ⌄ beside the panel name (§4 #10). Voice chat vs dictation.
