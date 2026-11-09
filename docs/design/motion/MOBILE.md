# Mobile-native checklist: the phone layout

- **Skill**: `mobile-native` (with `apple-design` for the sheet).
- **Commit**: `d928f3d`. Read-only.
- **Honesty note**: headless Chrome at 390×844 (the break-ui pass) cannot reproduce sticky hover, the tap flash, the URL bar's effect on `vh`, input zoom, safe areas (`env()` is 0 there), rubber-banding or the software keyboard. Every row says whether it is verified from code or needs a phone. "Needs a phone" means: connect a real iPhone and an Android phone to the dev server by LAN IP (Safari Web Inspector / `chrome://inspect`), portrait and landscape, keyboard open.

Status: ✅ fine · 🔧 fix · 📱 needs a real device to confirm.

| # | Item | Status | Evidence (file:line) | Fix | Verified |
| --- | --- | --- | --- | --- | --- |
| 1 | Tap highlight flash | ✅ / 🔧 | `packages/bot-ui/src/styles/theme.css:424` sets `-webkit-tap-highlight-color: transparent` on `body` (inherited, so it covers the app; `mockup.html:70` sets it on `*`). The catch: removing the browser flash means every tappable needs its own `:active`. Missing on: phone pin tiles `apps/bot-web/src/features/roster/RosterSection.tsx:231`; Done pill `app/shell/Toolbar.tsx:76-88`; Send/Stop `features/chat/Composer.tsx:270-306` (phone `:344-345`); jump pill `features/chat/Feed.tsx:286`; Worked-for and pending toggles `packages/bot-ui/src/chat/FeedRows.tsx:184, 358`; the phone Bot pill `features/chat/ChatView.tsx:238-246`; the account avatar `features/account/AccountEntry.tsx:95`; the row sheet's back button `features/roster/RowSheet.tsx:77`. Already right: every T3 `Button` (`button.tsx:13`, `active:scale-[0.97]`), phone rows (`RosterSection.tsx:254`, `active:bg-row-hover`), sheet rows (`RowSheet.tsx:39`). | Move the declaration to `html` (one place, like the skill's baseline) and give the listed controls the `press` utility (PLANS/001). | code |
| 2 | Sticky hover after tap | ✅ / 🔧 | Tailwind 4 compiles `hover:` and `group-hover:` inside `@media (hover: hover)`, and `theme.css` has no raw `:hover`, so styles don't stick. What remains is hover-only *affordances*: the identity edit pencil is `opacity-0 … group-hover:opacity-100` with no coarse-pointer fallback (`features/details/IdentitySection.tsx:46`; on phones it isn't rendered, on a touch tablet it is invisible), and roster row actions (`RosterSection.tsx:153-158`, known QA-003). `bot-ui/src/chat/HtmlRenderFrame.tsx:91` shows the right pattern (`pointer-coarse:opacity-100`). | `pointer-coarse:opacity-100` on the pencil. | code, 📱 iPad |
| 3 | 100vh vs dvh | ✅ / 🔧 | Shell `h-dvh` (`app/shell/AppShell.tsx:117`), sheets `92dvh` (`AppShell.tsx:144`, `RowSheet.tsx:71`, `AccountEntry.tsx:100`, `Toolbar.tsx:56`), `html, body { height: 100% }` (`theme.css:413-416`): right. Still on `vh`: the palette `max-h-[min(34rem,85vh)]` and `max-h-[min(30rem,72vh)]` (`app/shell/CommandPalette.tsx:75, 83`); the memory editor `[&_textarea]:max-h-[70vh] [&_textarea]:min-h-[50vh]` (`features/details/MemoryPage.tsx:431`): with the keyboard up, a 50vh minimum pushes the caret under the keyboard. | `dvh` in both; the editor `min-h-[40dvh]`. | code, 📱 keyboard |
| 4 | Inputs that zoom the page (iOS < 16px) | 🔧 | Body is 16px on phones (`theme.css:427-431`) and the Input/Textarea copies are `text-base sm:text-sm` (16px below 640px). But a `className` font size passed to the Textarea wins on phones: `features/bots/ImportPage.tsx:151` (`font-mono text-[12px]`), `features/bots/BotForm.tsx:149` and `:162` (`font-mono text-[12.5px]`), `features/details/MemoryPage.tsx:431` (`max-md:text-[15px]`). Focusing any of these on an iPhone zooms the page and leaves it zoomed. The composer is right (`Composer.tsx:246`, 16px). | `max-md:text-base` (16px) on those four; keep the small mono size from `md` up. Never `maximum-scale=1`. | code, 📱 iPhone |
| 5 | Keyboards and return keys | 🔧 | Composer `enterKeyHint="send"` (`Composer.tsx:250`), section field `enterKeyHint="done"` (`RowSheet.tsx:165`), routine interval `inputMode="numeric"` (`RoutineDialog.tsx:388`): good. Missing: the pairing code and server URL (`features/connection/ConnectPage.tsx:88, 108`) have no `autoCapitalize="none" autoCorrect="off"`, and the URL field no `inputMode="url"`; memory search (`MemoryPage.tsx:509`) no `enterKeyHint="search"`. | Add those attributes. | code |
| 6 | Laggy taps | ✅ | `width=device-width` (`apps/bot-web/index.html:5`) removes the 300 ms delay in current browsers; pins and phone rows add `touch-manipulation` (`RosterSection.tsx:231, 254`). | Baseline `touch-action: manipulation` on `button, a, [role=button]` for the rest. | code, 📱 |
| 7 | Pull-to-refresh / page rubber-band | 🔧 | No `overscroll-behavior` on `html, body`. Inner scrollers: the feed has `overscroll-contain` (`Feed.tsx:245`) and T3's ScrollArea too; these chain to the page: the phone roster scroller (`app/shell/Sidebar.tsx:31`), the details pane inside the sheet (`app/shell/DetailsPane.tsx:14`), the account sheet body (`AccountEntry.tsx:108`), page bodies (`app/shell/PageHeader.tsx:67`). On Android, pulling down at the top of the roster reloads the app; on iOS the whole app rubber-bands under a sheet. | `html, body { overscroll-behavior-y: none }` (vertical only, so desktop trackpad back/forward swipes survive) + `overscroll-contain` on those four scrollers. | code, 📱 Android |
| 8 | Safe areas (notch, home indicator) | ✅ / 🔧 / 📱 | `viewport-fit=cover` (`index.html:5`) and `env()` padding on the phone home (`Sidebar.tsx:23`), chat header (`ChatView.tsx:234`), feed (`Feed.tsx:245`), composer (`ChatView.tsx:310`), sheets, the notice (`RosterOverlay.tsx:165`), the computer view (`details/ComputerPage.tsx:186, 257`) and sticky action bars (`features/bots/parts.tsx:134`). **Missing on every other phone page**: `PageHeader` is `max-md:h-16` with no top inset (`app/shell/PageHeader.tsx:28-31`), and the memory page header likewise (`MemoryPage.tsx:40`). In a home-screen web app (and anywhere iOS reports a top inset) the back button sits under the status bar on Settings, Edit Bot, New Bot, Import, Export, Connect apps, Memory, Account. No `safe-area-inset-left/right` anywhere (landscape notch): fixed in wave 3 on the shell frame (touch screens). | `max-md:pt-[env(safe-area-inset-top)]` + `max-md:h-[calc(4rem+env(safe-area-inset-top))]` on PageHeader and the memory header; `ps/pe-[max(1rem,env(safe-area-inset-left/right))]` on the phone shells. | code, 📱 iPhone standalone + landscape |
| 9 | Long-press selects control text | ✅ / 🔧 | Pins and phone rows: `select-none [-webkit-touch-callout:none]` (`RosterSection.tsx:231, 254`). Sheet rows (`RowSheet.tsx:39`), Done, the Bot pill and card buttons don't: a long press selects their label. Content (messages, memory) correctly stays selectable. | Baseline `user-select: none; -webkit-user-select: none` on `button, [role=button]` (never on `body`). | code, 📱 |
| 10 | Status bar / browser chrome colour | 🔧 | `index.html` has `color-scheme` but no `theme-color`. The theme is a class (`.dark` on `<html>`), so the OS scheme and the app can disagree. | Two metas (`media="(prefers-color-scheme: light)" content="#fcfcfc"`, dark `#000000`: the phone home's `--canvas`) and `useTheme` rewriting a single `theme-color` meta when the user picks light/dark explicitly. | code, 📱 |
| 11 | Font inflation in landscape | 🔧 | No `-webkit-text-size-adjust: 100%`. | Add to `html` in the baseline. | 📱 landscape |
| 12 | Bottom sheet momentum | 🔧 | The four phone sheets (`AppShell.tsx:139-164`, `RowSheet.tsx:70-72`, `AccountEntry.tsx:98-106`, `Toolbar.tsx:55-57`) are T3's Dialog-based `Sheet`: no drag, no flick, a grabber that does nothing, and they slide only 32 px (`bot-ui/src/components/sheet.tsx:94`). | Base UI Drawer (installed, 1.5.0): 1:1 tracking with the grab offset, velocity flick dismissal, damping past the top, scroll-then-drag inside content; `translateY(100%)` enter at 420 ms `--ease-drawer` (PLANS/006–007). | code; 📱 for the flick feel |
| 13 | The keyboard and the floating composer | ✅ / 📱 | Wave 3 (below): the feed kept its scroll position when its view got shorter, so a keyboard hid the latest 336 px of the chat (measured); iOS keeps the layout viewport, so the 100dvh shell sat behind the keyboard and Safari panned the header away. | Fixed: the feed re-anchors on its own resize; `features/pwa/PhoneViewport.tsx` sizes the shell to the visual viewport while an iOS keyboard is up. | headless (Android resize, iOS visual viewport emulated); 📱 iPhone for the keyboard's own animation |
| 14 | Hover-only actions on touch tablets | 🔧 | See #2 (pencil) and QA-003 (row actions). | `pointer-coarse:` variants. | 📱 iPad |
| 15 | Real hardware pass | 📱 | None of the above was run on a phone in this audit. | Before calling PLANS/006–007 and 011 done: one iPhone (Safari and home-screen mode) and one Android Chrome, portrait + landscape, keyboard open, a few years old. | — |

## The baseline to ship (PLANS/011)

```html
<!-- apps/bot-web/index.html (keep the existing viewport meta: it is already right) -->
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#fcfcfc" />
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000000" />
```

```css
/* packages/bot-ui/src/styles/theme.css, @layer base */
html {
  -webkit-tap-highlight-color: transparent;
  -webkit-text-size-adjust: 100%;
}
html, body { overscroll-behavior-y: none; } /* vertical only: keeps desktop trackpad swipe back/forward */
button, a, [role="button"] { touch-action: manipulation; }
button, [role="button"] { user-select: none; -webkit-user-select: none; }
```

`user-select: none` stays off `a` (people copy links) and off `body`.

## Wave 3: the phone pass (2026-11-08)

Measured at 390×844 (and 430×932, 844×390) with touch emulation, iPhone safe areas through
DevTools' `Emulation.setSafeAreaInsetsOverride` (59 top, 34 bottom; landscape 59 left and right), and
an iOS-like visual viewport (the layout viewport kept, the visual one 336 px shorter). Screenshots in
`/tmp/openbots-ux/shots/phone/` (`before-*`, `after-*`, `proto-vt-*`).

| Finding | Evidence | Fix |
| --- | --- | --- |
| A keyboard hid the newest 336 px of the chat | Android resize to 390×508: feed 336 px from its bottom (`before-03-keyboard.png`) | `chat/Feed.tsx`: the anchor also observes the scroller's border box and re-pins in the same frame, no glide. After: 0 px on the first painted frame |
| iOS keyboard: the shell stays 100dvh behind it, Safari pans the header off | iOS keeps `innerHeight`; nothing read `visualViewport.height` (T3's store only knows open/closed) | `pwa/PhoneViewport.tsx` writes `--app-height` (the visual viewport) and `data-keyboard` on `<html>` while a keyboard takes more than 150 px, and holds the page at the top when the focus is in the shell. After: shell 508, header at 0, composer on the keyboard |
| The last message touched the composer on an iPhone | the feed padded `composer + 40` while the composer frame sat `env(safe-area-inset-bottom) + 10` up: rows ended 4 px under the composer's top (`before-21-chat-safe.png`) | `--safe-bottom` (theme.css, phones; 0 under `data-keyboard`) in the composer frame, the feed's padding and the jump pill, chats and rooms |
| Landscape notch over the rail | rail at x = 8 under a 59 px inset (`before-24-landscape-chat.png`) | shell frame `pointer-coarse:ps/pe-[env(safe-area-inset-left/right)]` |
| Search needed a second tap on iPhone | the search page focuses its field after the route mounts, outside the tap; iOS opens a keyboard only for a focus inside the tap | `search/PhoneSearchEntry.tsx`: a 1 px stand-in field takes the focus in the tap and hands it to the page's field (measured: 3 ms, then 67 ms later; no stand-in left) |
| `⌘,` on the phone's account sheet | `before-10-account-sheet.png` | hidden below 768 px |
| Long-press on a room row opened iOS's link callout | `room-row` had no `select-none [-webkit-touch-callout:none]` (Bot rows did) | the same two classes |
| The manifest still said "approval-first"; a white splash for dark phones | `manifest.webmanifest` | "Your AI teammates, on your own computer."; background and theme `#121212` (the dark canvas) |

Phone motions, measured with the transition/WAAPI logger. Unchanged ones were correct.

| Motion | Before | After |
| --- | --- | --- |
| Bottom sheets (account, details, title menu, message actions) | in 420 ms / out 280 ms, `--ease-drawer`, dim tracks the drag; touch drag down dismisses | same (kept) |
| Press on buttons | `scale` 0.97, 140 ms `--ease-out` | same |
| Row tap | instant `bg-row-hover` on `:active` | same |
| Keyboard opens | composer jumps with the viewport; feed left 336 px short | composer and feed move together in the first painted frame; no animation |
| Home ↔ chat | instant | instant (prototype below) |

Tap targets (44 px rule): every phone control measured 44×44 or extends its hit area to 44 (`COARSE_HIT` on attach, dictate and stop, hit-tested at ±21 px). Still short: the question card's header toggle (262×28, `bot-ui/chat/PendingUserInput.tsx:153`) and the panel's "Hide" (45×28).

Traces (dev build, headless): touch scroll of a chat, keyboard open on both paths: no main-thread task over 50 ms.

### Home ↔ chat with View Transitions: prototyped, rejected again

A same-document View Transition (old page −30 % and dimmed, new page in from 100 %, 320 ms
`--ease-drawer`, `::view-transition { pointer-events: none }`) was run in the app:
- It delays the chat. Instant: the chat painted 439–446 ms after the tap. With the transition, the new view started moving at 464–673 ms and was at rest at 809–1074 ms.
- It freezes rendering during the update: a mount step that waits for a frame stalls it until the browser's 4 s timeout (measured on the first try, which polled with requestAnimationFrame).
- It is not interruptible. Back during the push left two copies of the home on screen (`proto-vt-c-after-back.png`); the only clean path is to skip the push, which jumps.
- A Home Screen app on iOS has no edge swipe back, so the slide promises a gesture that isn't there; Safari tabs have their own swipe animation.

Keep it instant (100+ a day). Revisit only with a real swipe-back that keeps both screens mounted.

### Still needs a phone

The keyboard's own animation on iOS (whether Safari fires `visualViewport` resize once or per frame, and whether the shell's change lands with the keyboard or after it), the status bar in standalone dark mode, and the flick feel of the sheets.
