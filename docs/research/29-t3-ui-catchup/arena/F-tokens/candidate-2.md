# F. Design tokens: take T3's overhaul values into theme.css (candidate 2)

## 1. Recommendation
Port about 14 token values from T3's overhaul into `packages/bot-ui/src/styles/theme.css`, plus one lucide-stroke base rule. Keep our mockup names, Bot identity colours, neutral (non-blue) primary and app tiles.
Make dark mode **true black** (`--canvas: #000`, user bubble `#1e1e1e`). Our phone mockup already reads as black, our sidebar is already `#000`, and the copied primitives were tuned against black. Move `--faint` up one step so it passes AA on the new bubble.
One CSS-only PR, size S. It works on the pinned server. Gate it on `calm-shots.ts` before/after shots at 1440 and 390, both themes, plus a Channels shot added to that script.

## 2. What the user sees
No new copy strings, layout or controls. The changes are perceptual:
- **Dark, desktop:** the chat canvas goes from #0a0a0a to black, the same as the roster, so the seam between roster and chat disappears and only the 1px `--border` separates them. Cards, Settings groups, popovers and the composer (`--surface` #111) still lift off the canvas. Your bubble is a solid #1e1e1e (now #212121), still visible on black (1.26:1, same as upstream). Secondary text is a little brighter (#959595 to #a3a3a3).
- **Dark, 390px phone:** the status bar, the canvas and the PWA splash are one black. The black `theme-color` means no grey band at the top on Android or in iOS standalone mode.
- **Light:** body text goes one step darker (zinc-800 to zinc-900). Your bubble is a touch darker (#efefef to #ebebed, T3's mix). The composer loses its long soft drop shadow and gets a 1px hairline (`0 1px 2px / 5%`). The diff colours in edited drafts darken to emerald-700 and red-700.
- **Both themes:** corners tighten by 2px (lg 10 to 8, xl 14 to 12, 2xl 18 to 16, sm 6 to 4, md 8 to 6). Lucide icons draw at 1.75 instead of 2, which is calmer and closer to Grok's thin glyphs. Bot avatars, the status dot colours and the Colored bubbles setting are unchanged.

## 3. Token-by-token: take, keep, write
All edits are in `packages/bot-ui/src/styles/theme.css` (hand-kept, not a manifest entry, so this is PORT and never `sync-ui`). I checked the anchors in this worktree.

| Token (line) | Now | Proposed | Source / why |
|---|---|---|---|
| `--radius` :149 | 0.625rem | **0.5rem** | #24865. The scale at :423-428 is the same calc as T3's, so this gives 4/6/8/12/16/20 |
| `--text` :43 (light) | #27272a | **#18181b** | zinc-900 (#24865). 14.5:1 becomes 17.3:1 |
| `--strong` :44 (light) | #18181b | **#09090b** | WRITE (ours). Keeps the title/text step that T3 dropped. Leave `--primary` :54 at #18181b |
| `--shadow-composer` :62 (light) | 0 12px 28px -18px /40% | **0 1px 2px rgb(0 0 0 / 5%)** | #24865. Dark :244 stays (T3 kept `--shadow-composer-dark` the same) |
| `--user-bubble` :69 (light) | strong 7% over surface | **color-mix(in srgb, var(--border) 55%, var(--row-hover))** = #ebebed | T3's `--message-surface` (zinc-200 55% over zinc-100, which are our --border and --row-hover) |
| `--diff-addition-foreground` :128 | #059669 | **#047857** | emerald-700. The old value **fails AA** (3.77:1); the new one passes (5.48) |
| `--diff-deletion-foreground` :129 | #dc2626 | **#b91c1c** | red-700 (4.83 to 6.47) |
| `--canvas` :223 (dark) | #0a0a0a | **#000000** | #25323/#25778 |
| `--user-bubble` (dark, new line in `.dark` :221-262) | #212121 (derived) | **#1e1e1e** | `neutral-950 92% + white`, #25323. Literal, so it no longer drifts with `--strong` |
| `--muted-text` :233 (dark) | #959595 | **#a3a3a3** | neutral-400 (#24865). 8.3:1 on black, 6.6:1 on the bubble |
| `--faint` :234 (dark) | #7d7d7d | **#868686** | WRITE. #7d7d7d is 4.05:1 on #1e1e1e and 4.19:1 on `--row-active` #1a1b1b (fails). #868686 is 4.58 / 4.74 / 5.19 on #111. Keeps the gap below muted |
| `--input` :248 (dark) | white/10% | **white/11%** | #24865 |
| `--app-scrollbar-thumb` :260 | white/8% | keep | still visible on black |
| new `@layer base` rule (in the block at :581) | n/a | `:where(svg.lucide[stroke-width="2"]) { stroke-width: 1.75; }` | #24865, verbatim. `:where` has zero specificity, so `stroke-*` utilities still win |

**Keep as ours (no change):**
- dark `--border` #1f1f1f (:228). It is solid, not alpha. On black it is already 1.27:1, brighter than T3's 8% (#141414), and our separations were drawn on it in the mockup.
- `--surface` #111, `--sidebar` #000, `--row-hover` #131313, `--row-active` #1a1b1b, `--control` #161616. These match T3's `--card` (neutral-950 97% + white is about #111) and the mockup.
- `--primary` stays neutral (black/white), not T3's blue. #25251's principle ("colour means identity or state") is already ours. The Bot's colour is the only accent, and switches and focus stay neutral (calm-ui).
- `--bot`, `--bot-tint`, the `[data-bubbles="tinted"]` block :267-273, the `--app-*` tiles :77-90, and the `--computer-*` view :93-98.
- Light status tokens (`--success-foreground` #15803d, `--warning-foreground` #b45309, `--error-foreground` #b91c1c): these are already the -700 shades T3 uses. Fonts: our stack :276 already puts self-hosted Inter before Segoe UI, so Win/Linux already get Inter. No new dep.
- Skip `--sidebar-icon-color` (we have no such token), `--guest*`, the diff-modified icon, Pele and Clerk.

**Other files:**
- `apps/bot-web/index.html:9`: dark `theme-color` #0a0a0a becomes **#000000**. Light :8 stays #fcfcfc. The comment at :7 stays true.
- `apps/bot-web/public/manifest.webmanifest:9-10`: keep #fcfcfc. The manifest takes one colour only, and light is the system default for most users. useTheme repaints the status bar at once. T3's own manifest was not changed (#161616).
- `packages/bot-ui/src/hooks/useTheme.ts:64-69`: no change, because `syncThemeColor` reads `--canvas`. Its test `useTheme.test.ts:22,52,91,99` hard-codes "#0a0a0a" and becomes "#000000".
- The explicit `strokeWidth={2}` icons (6 of them: `Cards.tsx:935`, `FeedRows.tsx:329,401,465,582,635`) render `stroke-width="2"`, so the base rule would also thin them. These are size-3 chevrons and outcome icons that someone meant to keep bold. Change them to `2.25`, as 7 icons already use, or use `className="stroke-2"`. That is a 6-line bot-ui edit. Icons with 1.75/2.25/2.4/2.5/3 are not affected.
- No changes to bot-kit, t3-adapter or sync-manifest.json.

## 4. Pinned server or bump?
This works on the **pinned** server. It is CSS tokens plus one attribute on one meta tag, with no protocol, adapter or `@t3tools/*` change. It doesn't depend on `sync-ui update`, but it should land **before** that update: about 45 copy entries come back tuned to radius 0.5rem and a 1.75 stroke (for example `menu.tsx`'s 1.75 check, `select.tsx`'s size-3.5 chevron, `kbd.tsx`'s `bg-foreground/[0.07]`), and they look right only on these values.

## 5. Contrast (WCAG AA, computed in sRGB)
| Pair | Before | After |
|---|---|---|
| dark text #f5f5f5 / canvas | 18.1 | 19.3 |
| dark muted / canvas, surface, bubble | 6.7 / 6.3 / 5.4 | 8.3 / 7.5 / 6.6 |
| dark faint / canvas, surface, bubble, row-active | 4.8 / 4.59 / 3.9 (today #212121) / 4.19 | 5.8 / 5.19 / 4.58 / 4.74 |
| light text / canvas | 14.5 | 17.3 |
| light faint #71717b / sidebar; / new bubble #ebebed | 4.62; – | 4.62; **4.05**: keep faint text out of light bubbles (QA grep: none today) |
| light muted #62626b / new bubble | – | 5.07 |
| light diff + / − on white | **3.77** / 4.83 | 5.48 / 6.47 |
| status on black: warning/error/success-fg | 12.6 / 7.6 / 12.1 | same |
| Bot #7c6cf2 avatar on light / black (non-text, 3:1) | 3.87 / 5.28 | same, never used as text (grep `text-bot`: 0) |

## 6. Tests and visual QA
- **Unit (bot-ui):** update `useTheme.test.ts` for the black canvas. Add a small `theme.test.ts` that reads theme.css as text and asserts the AA pairs above (parse the hex values in `:root` and `.dark`, compute contrast, and require at least 4.5 for text/muted/faint on canvas, surface, bubble and row-active in each theme). That stops a later token tweak from silently failing contrast again. No bot-kit tests.
- **Shots:** run `scripts/qa/calm-shots.ts --out` on the old build and the new one (its own ports, never 3773/3774/4773/4779/5174). It already shoots home, chat, chat-approval (the dock), handoff, composer-focus, connect-apps, bot-panel, bot-edit, settings, room and new-bot at **1440x900 and 390x844, dark and light**. **Add a `channels` shot** (Settings › Channels with one held message, using the seeding in `channels-e2e.ts`).
- **What a reviewer checks:**
  - Dark canvas and roster are one black, and the roster/chat border is still visible.
  - The bubble reads on black at 390px.
  - The composer still floats in light mode with only the hairline (look at the 390 composer-focus shot).
  - Settings groups and the dock card lift off black.
  - Corners look intentional: no nested radius mismatch where a `rounded-2xl` composer holds a `rounded-xl` dock.
  - Chevrons in FeedRows are not too thin.
  - The Computer view (`ComputerPage.tsx:271`, always black) now sits on a black canvas, so check its tab chips (`ComputerTabs.tsx:35`) still separate.
  - Surface grain on #000 adds no visible banding (grain at 3.5% on Sidebar/AppShell).
- **Phone hardware:** one check on a real iPhone in standalone PWA mode (status bar black, no flash on launch), and an Android Chrome install (light splash, then dark if the system is dark).

## 7. Effort and risks
**S** (about 20 token lines, 6 strokeWidth edits, 1 meta tag, 1 test fix and a new test, 1 QA shot).
- **Risks:**
  - Some hand-written bot-web components may have been tuned to 10px corners. They get 8px now; review in the shots, no blanket overrides.
  - Without a raised canvas, any dark component that used `bg-canvas` to "cut out" from `bg-surface` still works. Anything that used `bg-sidebar` versus `bg-canvas` as a contrast now merges. A grep finds two grain users (Sidebar.tsx, AppShell.tsx); check them in the shots.
  - `--strong` #09090b is our own choice. If the reviewer prefers T3's flat hierarchy, set it equal to `--text`.

## 8. Alternatives rejected
1. **Copy T3's `index.css` token block wholesale** (contrast-* names, blue `--primary`, alpha borders). Rejected: it breaks the mockup names that 180+ `text-strong`/`bg-canvas` uses rely on. It brings blue action colour, which competes with the Bot's identity colour (the owner's "only accent" rule), and pulls in theming machinery we don't ship.
2. **Keep dark at #0a0a0a** and take only the radius/stroke/text tokens. Rejected: T3 moved because the 0a canvas flashed grey and the bubble vanished. Our roster is already #000, so today there is a visible two-black seam. The copied primitives now assume black.
3. **Dark manifest/splash #000** (T3's "splash #000"). Rejected for the manifest: there is one colour for both themes, and light is our default. A black splash in front of a light app flashes more than T3's desktop-first users would see. The index.html dark meta and useTheme already give dark users black.
4. **Drop `--faint` and merge it into muted** (T3 has no faint tier). Rejected: the mockup's three-tier hierarchy is part of the calm look. One step up keeps it and passes AA.
