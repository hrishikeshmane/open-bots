# Navigation and app shell (sidebar, palette, shortcuts, toasts, sheets, phone)

Pin 88d104a35f to HEAD 29f33af7d7: about 130 commits touch the sidebar, command palette,
keybindings, toasts, sheet/command/kbd primitives and routes; roughly 35 are user-visible.
Themes: (1) the sidebar redesign (#24865 / #25251 / #25778: quieter rows, "Snoozed 1 ›" shelf headers,
then "boring sidebar" project folders #21039 and follow-ups); (2) Cmd+K search quality (#24032,
#24343, #24709: whole-word scoring, recency, a separate "In messages" section, submenu options);
(3) keyboard and screen-reader work (#25877 F6 regions + sidebar treeview, #23752 / #23839 / #23676
live regions, #18849, #18814 reduced motion); (4) calmer toasts and notices (#23233, #25270,
#24760, buffered toast manager in #25233). PWA / service worker: nothing upstream (T3 web has
no service worker; `apps/web/public` unchanged since the pin). `RightPanelSheet.tsx` is unchanged.
Most of the big refactors (#25733 palette store, #25016 command dispatcher, #25234, #25464) are
internal and not listed.

## Changes since the pin (newest first)

| Date | PR | What the user sees now | Why (from PR) | Main upstream files | Verdict for OpenBots |
| --- | --- | --- | --- | --- | --- |
| 10-28 | #26463 | Labs option: folder rows on two lines (title+status, then branch/PR/agent) | one-line folder rows lost branch/PR info | `sidebar/SidebarThreadRow.tsx`, `Sidebar.tsx` | SKIP: the second line is branch/PR/terminal metadata |
| 10-28 | #26391 | In a project folder, the thread you last *sent to* sits on top; agent/wake messages don't reorder | newest conversation could sit at the bottom | `Sidebar.tsx` (`sortWorkingThreadsBySend`) | PORT (idea): check our roster order uses the person's last send, not any activity, so a Bot's routine reply doesn't jump it. `features/roster/model.ts` / bot-kit roster |
| 10-28 | #26387 | Boring sidebar hides projects with no active threads | idle folders cluttered | `Sidebar.logic.ts` | SKIP (our sections are Bots, not projects); principle "hide empty groups" already ours |
| 10-28 | #21039 | **Settings → Labs → Boring sidebar**: pinned on top, one folder per project with count "3 ›" and a needs-you dot when closed, per-folder new-thread button and right-click menu; Left/Right open/close folders | users missed "group by project"; deleted 3.7k-line legacy sidebar | `Sidebar.tsx`, `sidebar/SidebarProjectFolderHeader.tsx`, `ThreadStatusIndicators.tsx` | PORT (pattern only): the *closed-group header shows count + attention dot* is a good fit for roster sections (`features/roster/RosterSection.tsx`). Folders themselves: SKIP |
| 10-28 | #22287 | Small/large sidebar buttons use the shared row inset and `--control-radius` | inconsistent geometry | `ui/sidebar.tsx` | SKIP (we don't copy `ui/sidebar.tsx`); our Sidebar uses its own tokens |
| 10-27 | #26208, #26427 (10-28) | Settings → Threads → Snooze options: user-defined presets ("In [3] [hours]", "[Monday] at [6 PM]"), menus sort soonest first, Custom snooze links to the editor | fixed presets too close together | `Sidebar.snooze.ts`, `settings/SnoozePresetsSettings*.tsx`; server setting `snoozePresets` | SKIP for now: we have no snooze on Bots. If we add "remind me later" it is NEEDS-BUMP (server setting + contracts) |
| 10-27 | #25877 | **F6 / Shift+F6** (and mod+F6) cycle sidebar → conversation → composer → details → right panel, restoring last focus; the sidebar is a WAI-ARIA tree with one Tab stop (Up/Down/Home/End/Left/Right); thread menus return focus to the row | keyboard/SR users had to Tab through everything | `lib/workspaceFocus.ts` (386 lines, imports router + stores), `lib/sidebarTree.ts` (264 lines, **no imports**), `Sidebar.tsx`, `docs/user/keyboard-focus.md` | ADD `lib/sidebarTree.ts` (pure DOM, `sync-ui add`) for the roster list; PORT F6 cycling into `app/shell/useGlobalShortcuts.ts` + `shortcuts.ts` (our regions: roster, chat, composer, details pane). We already have row-level ←/→ (`roster/model.ts rowKey`), so this replaces hand-rolled code |
| 10-27 | #26202 | "Copy thread" (Cmd+Shift+C / palette) copies a chip that pastes on linked machines | bare ids were useless elsewhere | `CommandPalette*`, `keybindings.ts` | SKIP (multi-machine coding feature) |
| 10-27 | #22753 | Triage a GitHub issue from the palette | coding | `CommandPalette*` | SKIP |
| 10-27 | #25778 | New design is the only design (no toggle); `kbd` resting fill `bg-foreground/[0.07]`, command footer gets a top hairline `border-foreground/[0.07]` | finish #24865 | `ui/kbd.tsx`, `ui/command.tsx` | COPY (both in manifest; class-only changes) |
| 10-26 | #25636 | Thread jump hints (hold modifier → 1-9 badges) wait 200 ms on every hold, not just the first | React Compiler memoised the clock | `Sidebar.logic.ts` | SKIP unless we add number-jump hints (we don't today) |
| 10-26 | #25270 | Settle/snooze undo notice is muted text that floats just above the first bottom shelf and fades after 5 s; the list never moves | old bordered alert shoved rows ~38px while you clicked | `sidebar/SidebarThreadUndoNotice.tsx`, `SidebarChrome.tsx` | PORT (pattern): our Hide/Stop use toasts with Undo (`roster/actions.ts`); rule to keep: undo affordances must not shift the list. No change needed unless we move undo inline |
| 10-25 | #25315 | Cmd+N/new-thread opens the palette with focus in search, not on the submenu's Back button | first tabbable was the Back addon | `ui/command.tsx` (`initialFocus` → first `input`) | COPY (arrives with `command.tsx` update; fixes our palette too if any submenu adds a leading button) |
| 10-25 | #25345, #25317 | "Failed to start" / "could not load" boot screens: Reload first, then "More options" with copyable error report and a triage command | broken nightly left users with one button | `apps/web/index.html`, `lib/bootError.ts` | PORT (light): our boot failure screen could show "Copy error details" under a disclosure. Lands in `apps/bot-web/index.html` / `app/` boot. Drop the `t3 triage` parts |
| 10-25 | #25233 (+ #25461) | Toasts raised before the app finished mounting (or while the root error view shows) are no longer lost | base-ui's manager drops events with no subscribed provider | `ui/toast.tsx` (`createBufferedToastManager`) | PORT into our adapted `packages/bot-ui/src/components/toast.tsx` (30 lines, self-contained). Real value for boot-time toasts (pairing, version skew) |
| 10-25 | #24865 → #25251 | Sidebar rows: title leads, read titles at 75% brightening on hover, open/unread at full; metadata one step down; shelf headers "Snoozed 1 ›"; hover actions swap instantly; project/agent icons in real colour, state in blue | designer: "noisy sidebar" | `Sidebar.tsx`, `sidebar/*`, `index.css` | PORT (taste): the read-at-75% / unread-full title rule and "Label N ›" collapsed headers are cheap, calm wins for `features/roster/parts.tsx` + `RosterSection.tsx`. (Design tokens: see the design-system area) |
| 10-25 | #24847 | Settings and Usage open as large modals over the current chat; Esc/X/backdrop closes; on phones the modal is full screen with an icon-rail nav and expanding search | full pages lost your place | `AppRouteModal.tsx`, `routes/_chat.settings*.tsx` | PORT candidate, owned by the Settings area; shell impact is a route-modal wrapper in `app/shell/AppShell.tsx` |
| 10-25 | #24709 | Cmd+K matches options inside submenus ("New thread in X", "Change theme: Dracula"), max 3 under Suggestions; result titles no longer bold matches | search missed nested options | `CommandPalette.logic.ts`, `CommandPaletteResults.tsx` | PORT: flatten registry sub-choices (e.g. "Theme: Dark", "Open Bot: Ana") into `app/shell/paletteFilter.ts` suggestions |
| 10-24 | #24343 | Cmd+K: one scorer (whole word > prefix > run-together > 1-typo > mid-word) × recency of use; sections "Threads" (instant) and "In messages" (server, always below, rows never jump); "Searching messages…" in the footer keeps height; rows say why they matched | wrong thread came first; late hits shuffled rows | `packages/shared/src/paletteSearch.ts` (1,205 lines, imports a contracts type + `git.ts`), `CommandPalette*`, server FTS5 migration 069, `thread.visit {opened, query}` | NEEDS-BUMP for the server half (FTS5 message index makes our `t3-adapter/src/search.ts` `messagesAtom` faster with no client change; `opens` memory needs newer contracts). PORT the UI rules now: messages section strictly below, footer "Searching…" instead of growing, stable rows on late answers, in `app/shell/CommandPalette.tsx` + `features/search/paletteMessages.tsx`. Scorer: PORT word-tier ideas into bot-kit `fuzzyScore` rather than importing the 1.2k-line file |
| 10-24 | #23839 | One polite live region beside the sidebar says "Needs approval: <title>" / "Done: <title>" for background threads, even when the sidebar is collapsed (inert) | SR users never heard background finishes | `BackgroundThreadAnnouncer.tsx`, `backgroundThreadAnnouncement.ts` | PORT: an announcer next to the roster in `app/shell/AppShell.tsx`, fed from roster status changes ("Ana needs you", "Ana replied"). Logic file imports contracts types, so port, not copy |
| 10-23 | #23752, #23676 | Open thread announces Working / Needs your input / Done; composer label is "Message <title>" so shortcut switches are spoken | silent turn status | `chat/ThreadActivityAnnouncer.tsx` | PORT (chat area): composer aria-label "Message <Bot name>" is a one-liner in `features/chat/Composer.tsx` |
| 10-24 | #24032 | Cmd+K hides subagent threads; whole-word beats mid-word ("auth" no longer ranks "oauth" equal) | weak matches crowded out | `CommandPalette.logic.ts`, `Sidebar.logic.ts` | PORT: word-start tier in bot-kit `search` `fuzzyScore` (used by `paletteFilter.ts`) |
| 10-24 | #24760 | A thread that stops working stays put for 2 s; "completed" notification fires once, only if still done | inbox flicker and duplicate notifications | clients + server | PORT (pattern): debounce roster "Working → idle/unread" moves and push "replied" by ~2 s (`features/roster/useRoster.ts`, launcher notifier). Server half NEEDS-BUMP |
| 10-23 | #24063 | Cmd+B toggles the sidebar unless text is selected (then it bolds) | composer stole the chord | `keybindings.ts`, composer | SKIP: our composer has no bold; `mod+b` already toggles the roster (`features/navigation/register.ts`) |
| 10-22 | #23519 | Back/forward reveals and scrolls the active row in the sidebar, widening a filter if needed | sidebar lost the active thread | `sidebar/routeReveal.ts` | PORT (S): on route change, `scrollIntoView({block:"nearest"})` the active roster row in `app/shell/Sidebar.tsx` |
| 10-22 | #23777 | Toast accordion content uses the full width | uneven right gap | `ui/toast.tsx` | PORT into adapted `toast.tsx` (padding classes `pr-3.5`/`pr-6`) |
| 10-22 | #23233 | No "Update available" toast on launch; the sidebar update button is enough | toast repeated the button | `ui/toast.tsx`, `toastHelpers.ts` (removes `hiddenToastActionProps`) | COPY `toastHelpers.ts` (we don't use `hiddenToastActionProps` outside bot-ui; drop the re-export from our adapted `toast.tsx`). Principle matches ours: no launch toasts |
| 10-21 | #22730 | A streaming thread re-renders only its own sidebar row | whole sidebar re-rendered per token | client-runtime `quietThreadShellsAtom` | NEEDS-BUMP (`@t3tools/client-runtime`); then expose a quiet shell atom from `t3-adapter/src/shell.ts` for `useRoster.ts` |
| 10-20 | #22303 | Pinned thread's pin icon sits after the project icon so hover controls can't move it | pin jumped 50px on hover | `sidebar/SidebarThreadRow.tsx` | PORT (check): roster row Pin control in `features/roster/parts.tsx` must not move when hover buttons appear |
| 10-20 | #21960 | Dialogs and sheets keep their content while they fade out (no mid-fade snap to empty/default) | content cleared in the same update as close | `ui/dialog.tsx` (`ControlledOpenContext`, `renderRetainedPopup`), `ui/sheet.tsx` | COPY **together**: new `sheet.tsx` imports both names from `dialog.tsx`; updating sheet alone breaks the build. Fixes our roster `RowSheet`, `ShortcutSheet`, channel sheets |
| 10-20 | #18849 | Collapsed sidebar is `inert`; focus moves to the toggle before hiding | Tab reached invisible controls | `ui/sidebar.tsx` | PORT (S): set `inert` on our collapsed sidebar in `app/shell/Sidebar.tsx` / `AppShell.tsx` |
| 10-20 | #18814 | Working/waiting dots stop pulsing under Reduce Motion | some pulses ignored the setting | `ThreadStatusIndicators.tsx` and 4 others | Already done on our side (`motion-safe:animate-status-pulse` in `connection/ui.tsx`, `DictateControl.tsx`); re-check roster status dots |
| 10-20 | #19055, #15940 | New-thread shortcuts work while the palette lists them; Back in a palette submenu restores the search that led there | | `CommandPalette*` | PORT only if we add palette submenus (we have none) |
| 10-20..25 | #21514, #22587 | Comment trims and `"use client"` removal in `Sidebar.motion.ts`, `windowControlsOverlay.ts`, `toast.logic.ts` | | | COPY (no behaviour change; take with the next sync) |

Upstream files unchanged since the pin that we copy in this area: `RightPanelSheet.tsx`,
`ui/empty.tsx`, `ui/skeleton.tsx`, `anchoredCopyToast.ts`. No new npm dependency appears in any
item above; everything uses base-ui, zustand-free code or plain DOM.

## Top picks for OpenBots

1. **Dialog/sheet content retained while closing (#21960)**: S. `npm run sync-ui -- update` for
   `components/ui/dialog.tsx` + `components/ui/sheet.tsx` together. Every phone sheet (roster
   `RowSheet`, `ShortcutSheet`, channels) stops snapping mid-fade.
2. **Calmer roster rows (#24865/#25251/#21039)**: S-M. Read titles at ~75% brightening on hover,
   unread/open full; collapsed section header "Label N ›" plus a needs-you dot when collapsed;
   pin never moves on hover (#22303). `features/roster/parts.tsx`, `RosterSection.tsx`.
3. **Cmd+K stability rules (#24343/#24709/#24032)**: M. Messages section always below and
   rows never move on late answers, "Searching messages…" in the footer, whole-word tier in
   bot-kit `fuzzyScore`, sub-choice suggestions. `app/shell/CommandPalette.tsx`,
   `paletteFilter.ts`, `features/search/paletteMessages.tsx`, bot-kit `search`.
4. **Buffered toast manager + toast width fix (#25233, #23777, #23233)**: S. Hand-port into
   adapted `packages/bot-ui/src/components/toast.tsx`; copy `toastHelpers.ts`. Boot-time toasts
   (pairing, version skew) stop disappearing.
5. **Background announcer + composer label (#23839, #23676)**: S-M. One `aria-live="polite"`
   div in `app/shell/AppShell.tsx` outside any inert region ("Ana needs you"); composer label
   "Message Ana". Cheap accessibility with zero visual clutter.
6. **Keyboard regions (#25877)**: M. `sync-ui add lib/sidebarTree.ts` for the roster
   list; F6/Shift+F6 region cycling in `app/shell/useGlobalShortcuts.ts`; `inert` collapsed
   sidebar (#18849). Desktop-only value.
7. **2 s grace before a Bot leaves "Working" (#24760)**: S. In `features/roster/useRoster.ts`
   (and the launcher push notifier) so rows and "replied" pushes don't flicker on chained runs.
8. **Reveal active row on navigation (#23519)**: S. `app/shell/Sidebar.tsx`.

## Notes

- `sheet.tsx` HEAD depends on new exports in `dialog.tsx`; `sync-ui update` must take both in the
  same run (the dialog primitive may be covered by the design-system / primitives area).
- `toastHelpers.ts` HEAD drops `hiddenToastActionProps`; our adapted `toast.tsx` re-exports it
  (line 757), so drop the re-export when copying. Nothing in bot-web imports it.
- Manifest check: every upstream path in `sync-manifest.json` exists at HEAD except
  `components/chat/ComposerPendingApprovalPanel.tsx` (gone upstream; chat/composer area).
- `paletteSearch.ts` (#24343) lives in `@t3tools/shared` and imports a contracts type
  (`OrchestrationV2ThreadOpens`); it only becomes available through `t3-adapter/shared` after a
  T3 bump, and at 1.2k lines it would be a heavy copy for our small registry palette.
- Message search gets faster (FTS5 trigram index, migration 069) purely by bumping the server;
  `t3-adapter/src/search.ts` bounds (2-200 chars, 50 matches) should be re-checked at bump time.
- Upstream Settings/Usage-as-modal (#24847) includes a phone layout (full screen, icon rail);
  the Settings area should own that decision.
- RTL text (#22777) touched `ui/sidebar.tsx` and chat; worth a look by the chat area for
  Arabic/Hebrew Bot names in the roster.
- Many sidebar items are "thread inbox" features (Settled/Snoozed shelves, snooze presets,
  project filter #25284, jump hints). Our roster is Bots, not threads, so they are SKIP unless
  we add snooze; I list them so nobody re-researches them.
