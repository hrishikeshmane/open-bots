# B. Settings as a large modal over the Bot chat (upstream #24847), candidate 1

## 1. Recommendation
Port T3's `AppRouteModal` (81 lines) into bot-ui as an `adapted` file and render `/settings` inside it, with the section nav in the modal's left column. Drop the sidebar swap and the "Back" link.
Copy upstream's `_chat.tsx` trick: on chat routes AppShell renders the chat page itself, in one fixed slot, so `/bots/:slug` stays mounted, inert and with its shortcuts off behind the modal. A `BackgroundContext` (T3's `BackgroundThreadContext`) does the switching off.
URLs don't change (`/settings#providers`). On a 390px phone the modal goes full screen and keeps our chip row, not T3's icon rail. Client only, works on the pinned server. Effort M.

## 2. What the user sees
**Desktop and tablet (>=640px wide):** pressing ⌘, or the footer gear, or opening a deep link, dims the app behind a backdrop. A centred card opens on top: up to 80rem x 60rem, `rounded-2xl`, border and shadow, a 150ms fade with scale 0.985 (upstream classes).
- Left column, 240px, `bg-sidebar`: the eight sections (General · Providers · Notifications · Channels · Phone · Safety · Advanced · About), each with its icon, as today's `SettingsSidebarNav` rows. There is no "Back" row and no search.
- Right column: a 48px header with the breadcrumb `Settings / General`, then a ghost X button at the end (aria-label `Close`, tooltip `Close (Esc)`). The section content scrolls below the header, unchanged.
- Behind the card, the roster, the Bot chat and the details column stay as they were: same Bot highlighted, same scroll position, a reply still streaming. None of it can be clicked or focused.
- Esc, X or a press on the backdrop closes the card, and you are back in the chat exactly where you left it. A text selection that ends on the backdrop does not close it (upstream `backdropPressRef`).

**390px phone:** the card fills the screen and pads for the safe areas. Top row: the section title (`Providers`) on the left and the X (`Close`, 44px target) on the right. Under it is today's horizontal chip row (nav aria-label `Settings sections`), then the content. There is no back arrow. The OS back gesture, the X and Esc on a keyboard all close it. The Bot chat underneath stays mounted, so closing doesn't reload or refetch anything and keeps the scroll.
Dark and light both use the existing `bg-background`, `border` and `DialogBackdrop` tokens, so nothing new needs theming.

**Deep link `/settings#sandbox` with no chat open before it** (push tap via `sw/routes.ts:71`, a pasted URL, a reload): behind the card is the roster with an empty canvas (upstream shows an empty `SidebarInset`). Close replaces the entry with `/`.

## 3. Copy whole vs adapt vs write
**Copy whole (already in bot-ui at the pin):** `dialog.tsx` (`DialogBackdrop`, `DialogViewport`, export list at `packages/bot-ui/src/components/dialog.tsx:184`), `button.tsx`, `tooltip.tsx`. `@base-ui/react ^1.4.1` is the same range at the pin and at HEAD, so `disablePointerDismissal`, `onOpenChangeComplete`, `initialFocus` and `finalFocus` are all available.

**Adapt (one new bot-ui file):** `packages/bot-ui/src/components/AppRouteModal.tsx`, ported from upstream HEAD `apps/web/src/components/AppRouteModal.tsx`. It can't be a `sync-ui add`: the file doesn't exist at our pin (88d104a35f) and it imports `useCloseAppModal`. Changes from upstream:
(a) `onClose: () => void` becomes a prop instead of the hook;
(b) `max-sm:pt-safe max-sm:pb-safe` become `max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)]`, because bot-ui has no `*-safe` utilities;
(c) everything else is verbatim, including `data-app-modal` and `AppRouteModalClose`.
Manifest: add an `adapted` entry with `commit: 29f33af7d7` and the note "post-pin port of #24847; onClose prop, env() safe areas" in `packages/bot-ui/sync-manifest.json`. SYNC.md is regenerated.

**Write in bot-web:**
- `app/shell/appModal.ts` (new, pure, about 40 lines):
  - `isAppModalPath(pathname)`, true for `/settings` (later `/account`);
  - a tracker on `router.subscribe("onResolved")` that records the last non-modal href and whether the modal was opened in-app (upstream `mainAppLocation.ts`);
  - `closeTarget()`, which returns `{kind:"back"}` when the modal was opened in-app and `{kind:"replace", href:"/"}` after a deep link. Using `history.back()` instead of a push keeps the phone back stack clean.
  - `BackgroundContext = createContext(false)`.
- `app/shell/AppShell.tsx`:
  - `:55`: `selection` comes from the background pathname while the modal is open, so the roster highlight and the details column (`:148`) stay put.
  - `:158`: the grid gets `inert` while the modal is open.
  - `:170-175`: `<main>` renders a `ChatSlot` (the route's own `component`, looked up through `router.routesById`, inside `BackgroundContext`) whenever the leaf route, or the background while the modal is open, is a chat route. Otherwise it renders `<Outlet/>` as before. The modal's `<Outlet/>` renders only while the modal is open. This is upstream `_chat.tsx:18-46`. One fixed slot means the chat never remounts.
- `BotChatPage.tsx:44,123`, `RoomChatPage.tsx:354`, `ThreadPage.tsx:9`: read params through `useShellParams()`, which returns the slot's saved params and falls back to `useParams({strict:false})`. In the background, skip the `<Navigate>` redirects at `BotChatPage.tsx:135-136,239-240`, as upstream does with `background ? null : redirect`.
- `features/settings/register.ts:10`: the route component becomes `SettingsModalRoute` (an `AppRouteModal label="Settings"` around the two columns). Delete the `settings.nav` sidebar entry at `:12`. `SidebarSlot` loses `"settings"` (`app/registry/types.ts:35`, `collect.ts:98`), and `Sidebar.tsx:20-21,34-40` loses the swap.
- `SettingsNav.tsx`:
  - delete the Back link (`:30-33`); the nav becomes the modal's left column (`w-60 border-e bg-sidebar`, as upstream `SettingsSidebarNav`);
  - nav and chip links (`:38-50`, `:74-88`) get `replace` so section changes don't stack history and one back closes the modal;
  - `SectionChips` stays for phone mode.
- `SettingsPage.tsx:160`: `PageHeader` becomes the modal header (breadcrumb plus `AppRouteModalClose`); `:165` keeps the chips for phone. The hash-scroll effect (`:152-156`) and `useTargeted` stay as they are.

**Shortcut and voice guards:**
- `useGlobalShortcuts.ts:22`: while `document.querySelector("[data-app-modal]")` matches, only commands with a new `inModal: true` flag (`app/registry/types.ts`, beside `whileTyping` at `:146`) run. The flag goes on palette ⌘K, ⌘⇧L theme, `?` sheet and ⌘,. Everything else stands down: ⌘B, ⌘\, ⌘F (`chatFindAvailable` at `find/intent.ts:66` would still be true), Alt+↑/↓, ⌘N, `g h`.
- `ChatView.tsx:242-252`: ⌘. Stop checks `use(BackgroundContext)`. The `NewBotPage`, `TemplateTiles` and `ComputerPage` listeners never run in the background, because only chat routes get the slot.
- Composer `takeComposerFocus` and `FindBar` focus calls hit inert nodes and do nothing, so no guard is needed there.
- Voice: `VoiceStopper.tsx:11-17` already calls `stopAllVoice()` on any pathname change, so opening Settings stops dictation (the mic never listens behind a modal) and read-aloud. Keep that, it is predictable.
- Focus (upstream): `initialFocus` is the popup surface, so there's no focus ring and no phone keyboard. `finalFocus={false}`. Base UI handles Esc layering, so an open Select or AlertDialog inside Settings closes first.

No bot-kit or t3-adapter change.

## 4. Pinned server or bump
It works on the pinned server: there is no contract, server or `@t3tools/*` import, so no adapter work. The only post-pin artefact is the hand-ported 81-line file.

## 5. Tests
- **Unit (bot-web vitest, next to `shell.test.ts` and `panel.test.ts`):** `appModal.test.ts` covers `isAppModalPath`, the tracker (records non-modal hrefs, ignores `/settings` and `/pair`), and `closeTarget` (in-app gives back, deep link gives replace `/`). Add the background-selection case to `shell.test.ts`.
- **Render (bot-ui, `.render.test.tsx` style):** `AppRouteModal.render.test.tsx` checks that Esc calls `onClose` after close completes, a backdrop click closes, a drag ending on the backdrop doesn't, `aria-label` is set, and `data-app-modal` is present.
- **useGlobalShortcuts:** ⌘\ and ⌘F are ignored while a `[data-app-modal]` node exists, and ⌘K still opens the palette.
- **e2e/QA (fake provider) at 1440 and 390, light and dark:**
  1. Open a Bot and type a draft, then ⌘, and Esc. The draft, the scroll and the same DOM node are still there (check a `data-mount-id`).
  2. Start a run, then ⌘, and ⌘.: the run keeps going.
  3. Deep link `/settings#sandbox` opens Advanced with Sandbox unfolded. Close lands on `/`.
  4. At 390: no horizontal overflow, the X is 44px, safe-area padding is present, and one back gesture returns to the chat.
  5. Section switching doesn't grow `history.length`.
- Update `scripts/qa/quiet-e2e.ts:159` (`sidebarNav` now lives in `[data-app-modal]`) and the settings shots in `providers-shots.ts`.

## 6. Effort and risks
**M**, about 1.5 days. Risks:
- **Rendering outside Outlet:** the chat slot loses TanStack's per-route error and pending boundaries. Wrap it in the same Suspense and error boundary the shell uses.
- **Missed `useParams`:** any chat-tree hook that reads `useParams` directly sees `{}` under `/settings`. Grep `useParams` under `features/chat`, `details` and `files`.
- **`sync-ui` status:** an `adapted` entry whose commit is newer than the pin may print a reverse diff. Check it once. If it's noisy, keep the provenance in the file header until the bump.
- **Focus after Esc:** keyboard users land on `<body>` (upstream accepts this). A later follow-up could focus the composer with `preventScroll`.

## 7. Alternatives rejected
1. **Full T3 nav, with the icon rail below md and settings search.** `SettingsSidebarNav` imports T3's search and scope stores, so it can't be copied whole. A 56px icon-only rail costs 14% of a 390px screen and hides the labels. Our chips are already QA'd at 390.
2. **A search-param modal (`?settings=providers`) or TanStack route masking.** This breaks every `/settings#x` link in 12 files, plus push targets (`sw/routes.ts:71`). Upstream kept the URLs on purpose.
3. **A bottom sheet on phones (like the details drawer).** Long scrolling forms with nested Selects fight swipe-to-dismiss, and T3 itself goes full screen.
4. **Keep the page and swap Back for an X.** The chat still unmounts and the roster still swaps, which is the exact complaint #24847 fixed.
