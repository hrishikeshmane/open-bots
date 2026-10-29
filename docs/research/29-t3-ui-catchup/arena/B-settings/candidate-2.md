# B. Settings as a large modal over the Bot chat (T3 #24847), candidate 2

## 1. Recommendation
Port T3's `AppRouteModal` into bot-ui by hand as an `adapted` entry with an `onClose` prop. Make `/settings` an "app modal path": the shell keeps the last chat mounted, inert and frozen behind it, the same way T3's `_chat` layout does.
The Settings nav moves into the modal's left column, so the roster never swaps out and "Back" is gone. Phones get a full-screen modal with our existing section chips. Same URLs, `#hash` sections, client only, works on the pinned server. Effort M.

## 2. What the user sees
**Desktop/tablet (>=768px).** ⌘, or the footer gear opens a centred card over the dimmed app: max 80rem × 60rem, rounded-2xl, border, `shadow-2xl/40`, 24px inset (40px at lg). It fades and scales in from 0.985 over 150ms, with `motion-reduce:transition-none`. Behind it the roster, the Bot chat and its details column stay exactly as they were. The frame does not shift because the shell keeps the *background* selection.
- Left column (w-60, `bg-sidebar`, border-e): the 8 section rows we already have (icon + label, current one filled), from General to About. No "Back" row.
- Right column: a 48px header with the crumb **"Settings › General"** (the section title changes) and a ghost X button (`aria-label="Close"`, tooltip **"Close (Esc)"**). Below it the scrolling section content (`WorkspacePageContainer`, unchanged).
- Esc, the X, or a press that starts *and* ends on the backdrop closes it. A text selection that ends on the backdrop does not. You land on the same chat, with the same scroll and the same draft, and nothing remounts.
**Phone (390px).** Full screen with no rounding or border, padded by `env(safe-area-inset-top/bottom)`. Header (64px + inset): the section title (**"General"**) on the left, and on the right a 44px round X (`bg-surface shadow-float`, the same style as PageHeader's phone buttons). Below it is the current chip row (`SectionChips`, 44px chips, current one centred) and then the content. Android back / the iOS back swipe closes it (see deep links). Dark and light both use `bg-background` and the copied `DIALOG_BACKDROP_CLASS`.
Copy: modal `aria-label="Settings"`, nav `aria-label="Settings sections"`, "Close", "Close (Esc)". Section titles are unchanged. Nothing mentions "T3" or "thread", and there are no em dashes.

## 3. Copy / adapt / write, with verified anchors
**Adapt (bot-ui).** `packages/bot-ui/src/components/AppRouteModal.tsx` comes from upstream `apps/web/src/components/AppRouteModal.tsx` @29f33af7d7 (81 lines). `sync-ui add` cannot copy it: the file is **not at our pin 88d104a35f** (checked with `git cat-file`), and `sync-ui` reads the vendor pin. Its `./sidebar/mainAppLocation` import is not in the manifest either. Port it nearly verbatim, with three changes:
(1) `useCloseAppModal()` becomes a prop `onClose: () => void`, called from `onOpenChangeComplete`.
(2) `max-sm:pt-safe max-sm:pb-safe` becomes `max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)]`, because we have no `@utility pt-safe` (upstream index.css:1082).
(3) Add `motion-reduce:transition-none`.
Everything it imports is already copied at our pin: `@base-ui/react/dialog`, `DialogBackdrop` (bot-ui `dialog.tsx:30`), `button`, `tooltip`. No new deps. Keep `data-app-modal`, `initialFocus={popupRef}`, `finalFocus={false}` and `disablePointerDismissal` plus the manual backdrop press as they are.
Manifest: add an `adapted` entry to `packages/bot-ui/sync-manifest.json` with a note that it is post-pin. Until the bump, `sync-ui check` will log it as "REMOVED upstream". That is only noise: only hand-edited copies fail (`scripts/sync-ui.mjs:286`).
**Write (bot-web).**
- `app/shell/appModal.ts` (new, pure + hook):
  - `isAppModalPath(pathname)` covers `/settings` for now (`/account` later).
  - `startModalReturnTracking(router)` records the last non-modal href and history index on `onResolved`, like upstream `mainAppLocation.ts`.
  - `closeAppModal()` calls `router.history.back()` when the modal was opened in-app. Otherwise it calls `navigate({ to: "/", replace: true })`.
- `app/shell/BackgroundChat.ts` (new): `BackgroundChatContext = createContext(false)`, T3's 4-line `backgroundThread.ts`.
- `app/shell/AppShell.tsx`:
  - `modalOpen = isAppModalPath(pathname)`.
  - Keep `backgroundPath` with a render-time update when not modal (the same pattern as T3 `_chat.tsx:26-30`).
  - Derive `selection` from `backgroundPath` (today `:54-55` uses pathname), so the frame behind the modal does not change.
  - Wrap the grid `div` (`:158-197`) in `inert={modalOpen}`, and close the tablet sheet / phone drawer on open.
  - In `<main>` (`:170-175`): if a chat host matches the shown path, render `<BackgroundChatContext value={modalOpen}><host.component path={shownPath}/></…>`. Otherwise render `<Outlet/>`, or an empty canvas when modal and the background is not a chat.
  - Render `{modalOpen ? <Outlet/> : null}` after the grid, so the settings route renders the modal.
  - On phone, `isHome`/`showMain` (`:145-147`) should use `shownPath`.
- `app/registry/types.ts`:
  - `FeatureDefinition` (`:172-182`) gets `mainHost?: { matches(path): boolean; component }`. That is the one way an element survives a route swap: the same parent renders it, as T3's comment says (`ThreadRouteView.tsx:20-25`).
  - Drop the `"settings"` slot from `SidebarSlot` (`:35`).
- `features/chat/register.ts:28-32`: the chat routes stay registered (params, 404, preload) but get `component: () => null`. The feature adds `mainHost: ChatHost`, which parses `/bots/:slug`, `/bots/:slug/chats/:id`, `/rooms/:slug` and `/threads/:env/:id`, and lazy-loads the same pages. `features/threads/register.ts:12` gets the same treatment.
- `BotChatPage.tsx:44,123`, `RoomChatPage.tsx:354`, `threads/ThreadPage.tsx:9`: take `slug`/`threadId` as props. Today they read `useParams({ strict: false })`, which would be empty under `/settings`.
- Guards (`use(BackgroundChatContext)`):
  - ChatView's window ⌘. Stop (`ChatView.tsx:241-252`) returns early.
  - `registerChatForFind` (`find/intent.ts:59-66`) unregisters while in the background, so ⌘F inside Settings falls through to the browser.
  - `MessageLink` ignores hash changes in the background. It is already safe for owned chats (`isChatPath` fails on /settings) but not when `own` is null.
  - The composer's own keys (`Composer.tsx:404`) need nothing: inert gives it no focus.
  - Shell commands: `settings.open` (`register.ts:14`), `navigation` ⌘\ / ⌘B and `bots.new` ⌘N get `when: ({ shell }) => !shell.modalOpen` (a new ShellState flag). ⌘K and ⌘⇧L keep working.
  - Voice: `VoiceStopper.tsx:11-16` already stops dictation and read-aloud on the path change to /settings, which is the right default.
- `features/settings/register.ts`:
  - The route (`:10`) wraps its component in `<AppRouteModal label="Settings" onClose={closeAppModal}>`.
  - Delete the `sidebar` slot entry (`:12`).
- `SettingsNav.tsx`:
  - Delete the Back link (`:30-33`, `ArrowLeftIcon`).
  - `SettingsSidebarNav` becomes `SettingsModalNav`: the same rows, `max-md:hidden`, a `<nav aria-label="Settings sections">`.
  - Section links (`:38-53`, `:74-90`) get `replace`, so one history entry is the whole visit and back closes it.
- `SettingsPage.tsx`:
  - Replace `PageHeader` (`:160`) with the modal header (crumb + `AppRouteModalClose`, a 44px round X on phones).
  - Lay the nav and content out side by side.
  - Chips stay at `:165`, gated `max-md:` instead of `mode === "phone"`.
  - The in-page safety Link (`:217`) gets `replace`.
- `app/shell/Sidebar.tsx:20-21,38`: remove the swap.
- bot-kit and t3-adapter: no changes.

## 4. Server
Works on the **pinned** server: routing, focus and markup only. No contracts, no adapter work, and no `@t3tools/*` imports. At the bump, `sync-ui check` diffs AppRouteModal against the real upstream and we `accept` it. `dialog.tsx` changes upstream after the pin (retained popup content, #21960); the modal doesn't need that.

## 5. Tests
- **bot-ui** `AppRouteModal.render.test.tsx`:
  - `role=dialog` has `aria-label` and `data-app-modal`, and initial focus is on the popup (no ring).
  - Esc calls `onClose` once after close completes.
  - A backdrop pointerdown+click closes it. A pointerdown inside and a click on the backdrop does not.
  - A nested Select popup's Esc closes only the popup.
- **bot-web unit** (`app/shell/shell.test.ts`): `isAppModalPath`, background-path retention (it does not follow into /settings, it does follow chat-to-chat), and `closeAppModal` choosing back vs `/` with `replace`.
- **bot-web render** (AppShell):
  - Mount at `/bots/ana`, open `/settings`. A ChatView mount counter stays at 1, `main` is inert, and the details column and the active roster row stay.
  - ⌘. does not call stop, ⌘F is not prevented, and ⌘\ is a no-op.
  - Close lands on `/bots/ana` and the counter is still 1.
  - A cold `/settings#diagnostics` renders the modal over an empty canvas. Close goes to `/`.
- **QA** (`scripts/qa/quiet-e2e.ts:158-159` today asserts `settings-nav` *inside* the sidebar; it moves to `[data-app-modal]`):
  - Run at 1440, 1024 and **390** in **light and dark**.
  - Screenshots: modal over a chat with a draft, every section, and the chips scrolled to About.
  - Checks:
    - no horizontal overflow at 390;
    - the X is ≥44px and clears the notch (safe-area inset);
    - Esc, X, backdrop and browser back each close the modal back to the chat with its draft and scroll;
    - the deep link `/settings#sandbox` opens a folded section;
    - `/welcome` setup never hijacks a `/settings` deep link;
    - no "Back" text and no em dashes in the DOM.

## 6. Effort and risks
**M** (about 1.5 days). Risks:
- (a) Moving chat pages from `Outlet` to a shell-rendered host changes how chat routes mount. The draft, scroll and find flows need the render test above. Rooms and side chats share the host.
- (b) Base UI `modal` adds a focus trap and scroll lock. Portaled toasts and dialogs opened from inside Settings (alert-dialog, `WebhookDeliveriesDialog`, `ConsentSheet`) must stay usable. Upstream's `disablePointerDismissal` covers outside presses. Verify the Esc order in QA.
- (c) History: `back()` assumes the modal opened in-app. A deep link or reload falls back to `/`.
- (d) The adapted file is ahead of the pin, so expect "REMOVED upstream" noise in `sync-ui check` until the bump.

## 7. Alternatives rejected
1. **Search-param overlay** (`/bots/ana?settings=general`, with TanStack route masking to show `/settings`). The chat stays mounted for free. But it doubles the URL model: deep links need a second real `/settings` route anyway. It also breaks our `#hash` section addressing and drifts from T3, so every later upstream settings change would need translating.
2. **T3's phone icon rail** (`SettingsSidebarNav` `max-md:w-14`). Upstream's rail exists to make room for settings search, which we don't have. Eight unlabeled icons in 56px are harder to read than our labelled, QA'd 44px chips, and the rail costs 56px of a 390px width.
3. **Keep the page, just restore the roster** (drop the sidebar swap, keep Back). Smallest diff, but the chat still unmounts, you still lose your place, and it ignores the upstream fix the owner wants copied.
4. **`sync-ui add` plus a shim `bot-ui/src/components/sidebar/mainAppLocation.ts`**, to keep the file verbatim. Not possible before the bump (the file is absent at the pin). After the bump it is an option, but a fake upstream path in bot-ui is more surprising than one `onClose` prop.
