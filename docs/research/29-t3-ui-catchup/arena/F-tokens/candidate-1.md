# F. Design tokens: T3's overhaul in OpenBots' theme.css (candidate 1)

## 1. Recommendation
Port about 14 T3 token values into `packages/bot-ui/src/styles/theme.css` in a single PR: radius 0.5rem, lucide 1.75 base rule, light text zinc-900, darker light status/diff tokens, dark alpha borders and input, neutral-400 muted, light composer shadow.
**Go true black in dark** (`--canvas #000`, bubble `#1e1e1e`): our sidebar and computer view are already `#000`, so this removes the one-step seam and matches the phone status bar. The neutral primary, Bot colours, app tiles and the mockup's text tiers stay ours.
Pure CSS plus two meta values. It runs on the pinned server, needs no adapter work, and is S effort.

## 2. What the user sees
No copy changes, so there are no new strings. Visually:
- **Dark, desktop 1440:** canvas, sidebar and the area under the chat pill are one black (`#000`). Cards and the composer (`#111`) still lift. Your bubble is a solid `#1e1e1e`. Hairlines are a little finer on black and a little clearer on cards (8% white instead of a flat `#1f1f1f`). Muted text gets one step brighter (`#a3a3a3`).
- **Dark, 390px phone:** status bar, home roster and chat are all black, with no grey band at the top on OLED. The Decisions dock and sheets keep `#111`, so they read as raised.
- **Light, both widths:** body text is darker (`#18181b`). Your bubble is one step greyer (`#ebebed`), so it stands off the near-white canvas. The composer loses its heavy drop and gets a 1px, 5% shadow. Green "done" marks and edited-draft add/remove words get darker and pass AA.
- **Both themes:** icons are slightly lighter (1.75 stroke). Corners are a touch tighter: rows and controls 10px to 8px, cards 14px to 12px, the bubble 18px to 16px, the composer 22px to 20px. Avatars keep their own `rounded-[10px]` squircle.

## 3. Copy / adapt / write, with anchors (all verified)
Nothing is copied whole. theme.css is hand-kept and has no sync-manifest entry (`packages/bot-ui/sync-manifest.json` has none), so every change below is a PORT.

**Take (theme.css):**
| Token | Line | Now | New (T3 HEAD index.css) |
|---|---|---|---|
| `--radius` | 149 | 0.625rem | 0.5rem (gives sm/md/lg/xl/2xl = 4/6/8/12/16 through lines 423-428) |
| lucide base rule | new, in `@layer base` at 581 | none | `:where(svg.lucide[stroke-width="2"]) { stroke-width: 1.75 }` |
| light `--text` | 43 | #27272a | #18181b (zinc-900; `--strong` stays #18181b, so hierarchy comes from weight, as in T3) |
| light `--shadow-composer` | 62 | 0 12px 28px -18px /40% | `0 1px 2px rgb(0 0 0 / 5%)` (dark line 244 unchanged, same as T3) |
| light `--user-bubble` | 69 | strong 7% over surface (#efefef) | `color-mix(in srgb, var(--color-zinc-200) 55%, var(--color-zinc-100))` (#ebebed) |
| light `--success-foreground` | 124 | #15803d | #047857 (emerald-700) |
| light `--diff-addition/deletion-foreground` | 128-129 | #059669 / #dc2626 | #047857 / #b91c1c (old add was 3.67:1, an AA fail) |
| dark `--canvas` | 223 | #0a0a0a | #000000 |
| dark `--border` / `--border-soft` | 228-229 | #1f1f1f / #1a1a1a | `rgb(255 255 255 / 8%)` / `rgb(255 255 255 / 6%)`, plus `--sidebar-border: var(--border)` in `.dark` (T3's sidebar divider) |
| dark `--muted-text` | 233 | #959595 | #a3a3a3 (neutral-400) |
| dark `--input` | 248 | 10% white | 11% white |
| dark `--user-bubble` | new in `.dark` | strong 7% over #111 (#212121) | `color-mix(in srgb, #0a0a0a 92%, white)` = #1e1e1e (#25323) |

**Keep as ours:** neutral `--primary` (T3's is blue). In #25251's terms, our Bot colour is the identity colour and neutral is the action colour, as in the mockup and Grok. Also kept: `--bot`/`--bot-tint` and the tinted-bubble block (267-273), the 8 Bot hexes (`packages/bot-kit/src/bots/avatar.ts:16-23`), app tiles (77-90), `--computer-*` (93-98), the `--faint` tier (52, 234), row hover and active (39-40, 226-227), `--surface #111` (it already equals T3's dark `--card`), and the motion tokens. Already in parity, no change needed: Inter is in `--font-sans` at 276 (self-hosted), and light warning/info/error and `--input #d4d4d8` match T3. Skip: diff-modified icons, guest, pele, stash and katex, which are coding-only.

**Write (small):**
- `apps/bot-web/index.html:9`: dark `theme-color` `#0a0a0a` → `#000000`. Line 7's comment still holds. `useTheme.ts:65-69` already copies `--canvas` into every theme-color meta, so an explicit theme choice follows on its own.
- `apps/bot-web/public/manifest.webmanifest:9-10`: keep `#fcfcfc`. The manifest takes only one colour, and `system` is our default. Chromium's `user_preferences.color_scheme_dark` is non-standard, so I skip it. Revisit this if telemetry shows most installs are dark.
- `apps/bot-web/src/features/channels/HeldMessages.tsx:35`: the timestamp `text-faint` on `bg-user-bubble` is 4.05:1 on the new light bubble and on `#1e1e1e` (it is already under 4.5 today). Change it to `text-muted-foreground`.
- A header line in theme.css: "T3 tokens synced to 29f33af7d7 (#24865 #25251 #25323 #25778)". The next bump can then diff index.css from that SHA.
- Docs: `docs/design/motion/MOBILE.md:20,32` should say `#000`.

bot-kit, t3-adapter and sync-manifest.json need no changes.

## 4. Pinned server or bump?
It works on the pinned server. Every change is client CSS or HTML, and no adapter work is needed. It is independent of `sync-ui update`, but the two interact. Copied primitives updated by Task 07 (for example ComposerSurface `rounded-3xl` → `rounded-2xl`, combobox fills `foreground/9%`) are tuned to these values. Land the tokens first or in the same PR, and the copies then look right on arrival.

## 5. Contrast (WCAG AA, computed; text needs 4.5:1)
| Fg | on #000 canvas | #111 surface | #1e1e1e bubble |
|---|---|---|---|
| text #f5f5f5 | 19.3 | 17.3 | 15.3 |
| muted #a3a3a3 (was #959595) | 8.3 (7.0) | 7.5 | 6.6 |
| faint #7d7d7d | 5.1 | 4.6 | **4.05** (bubble: do not use faint there, see HeldMessages) |
| success/warn/err/info fg | 12.1 / 12.6 / 7.6 / 8.3 | ≥6.8 | ≥6.0 |

| Fg | on #fcfcfc canvas | #fafafa sidebar | #ebebed bubble |
|---|---|---|---|
| text #18181b | 17.3 | 17.0 | 14.9 |
| muted #62626b | 5.9 | 5.8 | 5.1 |
| faint #71717b | 4.7 | 4.6 | **4.05** (same rule) |
| success #047857 (was 4.9) | 5.35 | 5.25 | 4.6 |
| diff add #047857 / del #b91c1c | 5.35 / 6.3 (were 3.67 / 4.71) | ≥5.2 | ≥4.6 |

Non-text: Bot colours on #000 range from 5.3 (violet) to 10.3 (amber), all at least 3:1, so they get better on black. On light, amber, green, coral and blue are under 3:1 on #fcfcfc. That is pre-existing and unchanged here: avatars carry a glyph and a name. Track it separately. Surfaces step `#000`→`#111`→`#1e1e1e` (1.11, then 1.13 more). That is the same depth as T3, and the dark shadow-float ring (241-245) gives edges.

## 6. Tests
- **Unit (bot-ui, vitest):** update `packages/bot-ui/src/hooks/useTheme.test.ts:22,52,91-99` to dark `#000000`. Add `packages/bot-ui/src/styles/theme.contrast.test.ts`, which reads theme.css, resolves the hex tokens of `:root` and `.dark`, and asserts at least 4.5 for text/muted/faint on canvas, surface and sidebar, plus muted and status fg on user-bubble. It needs no new dependency (about 20 lines of luminance math). This locks the AA tiers that theme.css:45-50 documents today only in prose.
- **Lint:** `rg 'strokeWidth=\{?"?2\b'` lists 8 explicit 2s (Cards.tsx:935, FeedRows.tsx:329/401/465/582/635, menu.tsx:162, Icons.tsx:722). The rule thins lucide ones the same way T3's are thinned. Icons.tsx:722 has no `.lucide` class, so it is untouched. No change unless QA flags the size-3 chevrons.
- **Visual QA:** use `scripts/qa/calm-shots.ts` (private ports, fake agent; 1440x900 and 390x844, dark and light). Take before and after shots of home/roster, chat, chat-approval (the dock), handoff, composer-focus, settings, bot-panel and room. Add a `channels` shot (`/settings#channels` with a held message, ready on `[data-testid=channels-held-message]`). It is missing today. Checks to make:
  1. Dark: sidebar/canvas divider visible at 1440, and no grey band under the phone status bar.
  2. Bubble, dock and sheets lift off black.
  3. The light composer still reads as a field.
  4. 8px corners don't clip T3 primitives (`rounded-[calc(var(--radius-lg)-1px)]`, 8 sites).
  5. Avatars unchanged.
  6. Toggle the theme from Settings, then confirm `meta[name=theme-color]` becomes #000000 or #fcfcfc.

  Compare against `docs/hld/mockup-*.png`. Expected deltas: darker canvas, tighter corners, lighter icons. Layout must stay the same. Do a real-phone check (iOS PWA and Android Chrome) for the status bar.

## 7. Effort and risks
Effort S: about 25 changed lines of CSS, 2 lines of HTML, 1 class, 1 test edit and 1 new test, and a shots run.
- Alpha borders read dimmer on pure black (#141414 vs #1f1f1f today). Mitigation: QA check 1. If the sidebar divider fades, set dark `--border-soft` to 8% (T3 value), not higher.
- `--text` = `--strong` in light flattens text tiers. T3 accepts this. Headings already use font weight, but check the roster preview lines.
- The radius change touches about 160 `rounded-*` uses at once. That is intended, and Task 07's copies expect it. Any mockup-specific corner that must stay should become a literal like Avatar's.
- On OLED, true black makes text smear slightly when scrolling. T3 shipped it anyway, and our sidebar is already black.

## 8. Alternatives rejected
1. **Keep `#0a0a0a` dark (mockup value) and take only the other tokens.** Then T3's #1e1e1e bubble and the 8% alpha borders are tuned for a canvas we don't use. The sidebar and canvas seam also stays, and the PWA status bar stays slightly grey on black OLED. T3 moved because "dark mode flashed gray before true black", and we would keep that flash.
2. **Copy T3's whole `:root`/dark block over ours.** This brings T3's blue primary, so action would compete with Bot colour as an accent. It also drops our mockup names and the faint tier, which have AA reasoning at theme.css:45-50, and pulls in coding tokens (diff icons, guest, terminal). It breaks the "theme.css is ours" rule.
3. **Ship it as an Appearance toggle ("True black").** That adds a setting for a one-step difference, which is clutter. T3 deleted its two-style switch because it was hard to maintain (#25778).
4. **Use a scheme-aware manifest or a dark splash.** The manifest takes only one colour, and the non-standard Chromium override is not worth it.
