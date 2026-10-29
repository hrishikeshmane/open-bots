# Judge: B. Settings as a route modal over a mounted Bot chat (T3 #24847)

## Scores (1-5)
| Criterion | C1 | C2 |
| --- | --- | --- |
| 1. Calm UX, desktop + 390px | 4 | 5 |
| 2. T3 reuse / sync-ui correctness | 3 | 5 |
| 3. File/line accuracy, routing feasibility | 4 | 5 |
| 4. Test plan | 4 | 5 |
| 5. Risk (remounts, shortcuts, voice, deep links) | 4 | 4 |
| **Total** | **19** | **24** |

## Base pick: candidate 2
The two proposals agree on the shape: port AppRouteModal by hand with an `onClose` prop and env() safe areas,
keep the background path in the shell, make the grid inert, use the chips on phone, and remove the Back link
and the sidebar swap. C2 is closer to upstream and covers more edge cases:
- Upstream `_chat.$environmentId.$threadId.tsx` really has `component: () => null`, and `_chat.tsx:18-46`
  renders the chat view from the layout. C2's "routes keep params/404/preload, component null, a
  shell-rendered host" is the same thing. C1 looks up the route component through `router.routesById`.
  Upstream doesn't do that, and with `lazyRouteComponent` it loses the route's pending and error handling.
- C2 is right about sync-ui. `check()` (`scripts/sync-ui.mjs:177-180`) logs "REMOVED upstream" for a
  file missing at the vendor pin and counts it as changed, not failed. Only hand-edited copies set
  exitCode (`:286-287`). C1's "may print a reverse diff" is wrong.
- C2 catches phone `isHome`/`showMain` (AppShell `:145-147`) having to follow the shown path, closing the
  tablet sheet and phone drawer when the modal opens, unregistering find, the MessageLink hash case, and
  `/welcome` hijacking a deep link.
- C2's tests are stronger: a ChatView mount counter, Esc order with a nested Select, a cold deep link, and
  no "Back" text or em dashes in the DOM.

## Grafts from candidate 1
1. **Background redirect guard.** While in the background, skip the `<Navigate>` redirects at
   `BotChatPage.tsx:135-136` and `:239-240`, as upstream does with `background ? null : redirect`. C2 misses
   this. A seat-room or home-thread redirect firing behind the modal would navigate away from `/settings`.
2. **Simpler shortcut gate and slot boundary.** C1's `inModal: true` allowlist, checked against
   `[data-app-modal]` in `useGlobalShortcuts.ts:22`, is one central rule. C2's per-command `when` needs a new
   flag on `ShellControls`. Either works, but the allowlist fails safe for commands added later. Also take
   C1's risk note: wrap the shell-hosted chat in the same Suspense and error boundary the Outlet had.

## Factual errors and gaps
**C1:**
- "This is upstream `_chat.tsx:18-46`" is wrong. Upstream renders `ThreadRouteView`, not the route's own
  component, and the route's component is `() => null`.
- sync-ui will report "REMOVED upstream", not a reverse diff.
- "One fixed slot means the chat never remounts" is too strong. A component change (BotChatPage to
  BotSideChatPage) still remounts. That is fine, but C1 states it as absolute.
- It does not cover phone `showMain`/`isHome` under `/settings` or the tablet sheet left open.
- "Links in 12 files" is unverified.

**C2:**
- Desktop is described as ">=768px", but the upstream card switches at `sm` (640). With
  `max-md:hidden` nav and `max-md:` chips, 640-767px is a rounded card with chips. That works, but the
  stated breakpoint is inconsistent.
- `mainHost` is a new registry API. It is justified, but it adds surface.
- It misses the background `<Navigate>` redirects (graft 1).
- Minor: the safety Link is at about `SettingsPage.tsx:214`, not `:217`.

**Verified correct in both:**
- AppRouteModal is 81 lines and absent at pin 88d104a35f.
- `pt-safe` is at upstream index.css:1082.
- `DialogBackdrop` is at bot-ui dialog.tsx:30 (export list :184). `@base-ui/react ^1.4.1`.
- settings register.ts:10/:12, SettingsNav Back at :30-33, Sidebar.tsx:20-21 swap.
- types.ts:35 `SidebarSlot`, :146 `whileTyping`, collect.ts:98.
- `useParams` at BotChatPage:44,123, RoomChatPage:354, ThreadPage:9.
- ChatView ⌘. listener at 241-252, find/intent.ts:59-66, VoiceStopper stops voice on path change.
- quiet-e2e.ts:159 `sidebarNav` selector, sw/routes.ts:71 `/settings` push target.
- No other window keydown listener breaks the modal (AppShell:75 only sets a flag).

Both miss: other `useParams` pages (FilesPage, MemoryPage, ComputerPage) are not chat routes, so they
unmount normally. That is acceptable, but an explicit note would help.
