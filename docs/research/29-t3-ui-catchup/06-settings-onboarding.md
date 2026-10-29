# Settings, onboarding, pairing, usage and appearance

Upstream range 88d104a35f..29f33af7d7. About 130 commits touch `components/settings`, `onboarding`,
`usage`, `auth`/`cloud`/`clerk`, `hostedPairing.ts` and the appearance files. Roughly 45 change what a user
sees. The rest are refactors (effects removed, comments halved, dead code deleted in #26238), tests, or
coding-only pages. Four big themes:
1. Settings and Usage now open as a large modal over the chat instead of replacing the page (#24847).
2. Settings is regrouped by concern, with power-user rows in one `› Advanced` fold per section (#25651).
3. The "new design" is now the only design (#24865 → #25251 → #25778). In settings this means bolder section titles, softer row descriptions and colour that carries meaning.
4. Pages outside the app shell (pair, connect, error) now share one `dialog-glass` card (#25281).

Onboarding (WelcomeWizard) and pairing logic barely moved. `qr-code.tsx`, `FoldedSettingsSection.tsx`,
`appearanceContrast.ts` and `NotificationSettings.tsx` have no changes since the pin.

## Changes since the pin (newest first)

Verdicts: COPY, ADD, PORT, NEEDS-BUMP, SKIP. "dep" marks a new npm dependency.

| Date | PR | What the user sees now | Why (from PR) | Upstream files | Verdict for OpenBots |
|---|---|---|---|---|---|
| 10-28 | #26427 | Snooze-options editor fits 2-3 digits, sorts soonest first, and the custom snooze UI links to it | Rough edges in #26208 | `SnoozePresetsSettings.tsx` | SKIP. We have no chat snooze |
| 10-28 | #26369 | "N of M tunnels in use" meter, plus a T3 Chat push | Nobody could see their tunnel cap | `cloud/TunnelUsage.tsx` | SKIP. T3 Connect / T3 Chat only |
| 10-28 | #22778 | Inactive source-control providers get neutral dots | Grey should mean inactive | `SourceControl*` | SKIP. Coding only |
| 10-28 | #22348 | Theme colour pickers use popover glass | Consistency | `ThemeColorPicker.tsx` | SKIP. We have no theme editor |
| 10-27 | #26245 / #26238 | GitHub app sign-in. 18k lines of dead code deleted (`hostedPairing.ts`, `pairingUrls.ts`, `branding.ts` lose exports) | Cleanup | many | SKIP. Re-check imports if we ever copy `pairingUrls.ts` |
| 10-27 | #26208 | Settings → Threads → Snooze options: sentence-style rows, live preview, "Menu now" line | Fixed choices did not suit anyone | `SnoozePresetsSettings.tsx`, `.logic.ts` | SKIP for now. The "row reads like a sentence + live preview" pattern could suit Routine timing in `features/details/RoutineDialog.tsx` later |
| 10-27 | #26180 | The settings avatar no longer hugs the modal corner | Clerk's unlayered CSS beat Tailwind | `T3ConnectSidebarSignIn.tsx` | SKIP. Clerk only |
| 10-27 | #25281 | Pair, connect, connect-agent and error pages use one calm `dialog-glass` card (max-w-xl, rounded-2xl, p-6) with a brand row, a muted context label on the right, a text-xl title and a muted description. The glow gradients, stage art and ALL-CAPS eyebrows are gone | Those pages still used an old standalone card | `ui/standalone-page.tsx`, `auth/PairingRouteSurface.tsx`, `cloud/ConnectCliAuthSurface.tsx`, `index.css` | ADD `ui/standalone-page.tsx` (62 lines), swapping `T3Wordmark` for our mark. Use it in `features/connection/PairRoute.tsx`, `ConnectPage.tsx` and `LocalOnly.tsx`. `dialog-glass` is already in `bot-ui/styles/theme.css` |
| 10-27 | #17130 / #16698 / #17129 | Linked environments in Connections (Labs), @-mention a machine | Multi-machine agents | `LinkedEnvironmentsSettings.tsx`, `LinkMachineSelect.tsx` | SKIP. Labs, multi-machine coding |
| 10-27 | #25868 | The Add ChatGPT account dialog animates closed once the account connects | Polish | `AddCodexAccountDialog.tsx` | SKIP. Our Codex sign-in is our own flow |
| 10-27 | #25805 | The welcome-wizard import finishes after 10s instead of hanging on "Importing…" | Effect waited forever | `onboarding/WelcomeWizard.tsx` | SKIP. Our SetupWizard has no import. The lesson (await with a timeout, not an effect) already matches our polling |
| 10-27 | #25778 | The "New design" toggle is gone, the new look is the only one, and dark canvas is true `#000` (splash, theme-color too) | Two styles were a burden | `index.css`, `AppearanceSettingsPanel.tsx`, `button.tsx`, `kbd.tsx`… | COPY for the copied primitives. The theme area owns the `#000` canvas decision |
| 10-26 | #25753 | Add provider leads with first-class providers. fx and the ACP Registry sit in a closed **Show more** fold | Long tail had equal weight | `AddProviderInstanceDialog.tsx`, `AcpRegistrySearchStep.tsx` | PORT the idea (common first, rest folded) for `features/settings/ProvidersSettings.tsx` if we ever offer more providers. No code to copy |
| 10-26 | #25651 | Settings regrouped by concern, with group headings in the nav. General split into focused pages. One `› Advanced` fold at the end of a section (`AdvancedSettings.tsx`, 42 lines, a Collapsible with a chevron and text-xs muted trigger). Old anchors redirect | General had ~45 unrelated rows | `AdvancedSettings.tsx`, `SettingsSidebarNav.tsx`, `SettingsPanels.tsx` | ADD `AdvancedSettings.tsx` (drop the search-target hook and open on our `#hash`, as our FoldedSettingsSection does). PORT "Advanced at the end of the section" in `SettingsPage.tsx`: today our power rows have a whole Advanced *page* |
| 10-26 | #25475 | Info note "We do not recommend managing multiple Claude accounts…" when adding a second account | People pooled accounts | `MultipleAccountsNote.tsx` | SKIP. Bots use one sign-in we manage |
| 10-26 | #25524 | Codex setup install → sign in runs as explicit flows. No more stray browser tabs from another client's sign-in | Effects raced | `CodexSetupSection*.ts`, `ProviderSettingsPanel.tsx` | SKIP for UI. Read it if our Codex sign-in (onboarding `codexReadiness`) shows the same race |
| 10-25 | #25336 / #24123 | Usage header: the period picker comes first so tabs don't jump, and controls size to the header's own width | Tabs moved under the cursor | `usage/UsagePage.tsx` | SKIP. We have no Usage page |
| 10-25 | #25251 | Colour comes back where it means something: icons in their real colours, blue for action/state (switches, focus), semantic diff colours | All-grey was flat and hard to read | `index.css`, `switch`/`checkbox` styles | COPY via primitives. Theme area to confirm the blue-switch tokens |
| 10-25 | #25005 | Usage-limit Snooze disables at reset even weeks away, via a shared clock | `setTimeout` overflow | `@t3tools/client-runtime/clock` (new) | NEEDS-BUMP (client-runtime `clock`). Our `PlanCard` reset label ticks on its own `now` |
| 10-25 | #22915 | The usage-limit banner reset time follows the Time format setting | It printed `toLocaleString()` | `chat/UsageLimitRecoveryBanner.tsx` | PORT a check that `account/format.ts formatReset` respects 12/24h (it formats itself) |
| 10-25 | #24865 | UI overhaul. In settings: section titles go from text-sm muted to **text-base font-semibold text-foreground**; row descriptions use `max-w-2xl text-balance text-muted-foreground`; the default UI font stack adds "Inter Variable" | Designer: "fonts, radius, icons, hierarchy" | `settingsLayout.tsx`, `appearanceFonts.ts`, `index.css` | COPY (`settingsLayout.tsx` is adapted: re-port the h2 and description classes by hand). The Inter font is a **dep**: `@fontsource-variable/inter` is new in `apps/web/package.json`. Theme area decides |
| 10-25 | #24847 | **Settings and Usage open as a large modal over your chat** (max 80rem × 60rem, rounded-2xl, backdrop). Esc, X or a backdrop click closes it back to where you were. The nav sits in the modal's left column. Phones: full screen, the nav becomes an icon rail, search expands over it. URLs unchanged | The full page replaced your chat and swapped the sidebar, and "Back" was hard to find | `AppRouteModal.tsx` (81 lines, new), `routes/_chat.settings.tsx`, `SettingsSidebarNav.tsx` | ADD `AppRouteModal.tsx` (replace `useCloseAppModal` with our router's "back to opener"). PORT in `features/settings/register.ts` + `SettingsPage.tsx` + `SettingsNav.tsx`: today `/settings` swaps the sidebar with a "Back" link (exactly the old T3 behaviour). Keep the chat mounted behind it |
| 10-25 | #25070 | Settings panels derive state, with no effect syncing (provider env rows, etc.) | Bugs from effects | `ProviderInstanceCard.tsx`, `settingsLayout.tsx` | COPY-irrelevant. The parts we took have no effects |
| 10-25 | #22520 / #12567 / #12289 | Windows/desktop notification click fixes | Electron | `ThreadNotificationCoordinator*` | SKIP. Desktop only |
| 10-24 | #24636 | Signed-out T3 Connect shows a **Sign in** button instead of a disabled switch | A disabled switch with only a tooltip was a dead end | `ConnectionsSettings.tsx` | PORT the rule: never a disabled control with only a tooltip, show the action instead. Check `PushSettings.tsx` and `DevicesSettings.tsx` |
| 10-24 | #22443 | Usage includes Muse Code history | New provider | `usage/*` | SKIP |
| 10-23 | #23803 | The usage-limit banner keeps **Wake now** visible while snoozed | Hidden action | `UsageLimitRecoveryBanner.tsx` | SKIP. No snooze |
| 10-22 | #21882 | Thread-title instructions setting | Feature | `ThreadTitleInstructionsSettings.tsx` | SKIP. Bot chats are named by us |
| 10-22 | #23799 | No more em dashes in product copy (aria-labels "Title, view details") | Style rule | across settings | PORT the copy rule. It matches our plain-words taste. Grep bot-web for " — " in user strings |
| 10-22 | #23233 | Provider updates no longer pop toasts on launch | Noise | `ProviderUpdateLaunchNotification.logic.ts` | SKIP. Calm already. We don't toast provider updates |
| 10-21 | #22936 | Usage limits skip switched-off connections | Stale windows | client-runtime `presentationsWithProvidersAtom` | NEEDS-BUMP (client-runtime). Our `t3-adapter/src/usage.ts` already filters `enabled && installed` |
| 10-20 | #22194 / #22234 | Webhook routines: **event filters** ("Run only when every filter matches… logged as filtered") and replay **dedupe/coalesce** (key + window). Deliveries list new outcomes `duplicate`, `coalesced`, `filtered` | Noisy webhooks | `ScheduledTasksSettings.tsx`, `scheduledTasksSettings.logic.ts`, contracts | NEEDS-BUMP (contracts `ScheduledTaskWebhookDelivery*` + server). Then COPY `deliveryOutcomeVariant`/`webhookDeliveryLabel` into `bot-ui/src/components/WebhookDeliveriesDialog.tsx`. PORT the filters into `features/details/RoutineEventFields.tsx` |
| 10-20 | #22408 / #14477 | Limits bars show an **even-pace tick**: a 6px gap cut through track and fill with a 2px tick, clamped 3px inside. Hidden under 6px width or when timing is unknown. Tooltip: "The line is where even spending would be." | People couldn't tell whether they would run out before the reset | `usage/UsageLimits.tsx` (`paceMarkStyles`, `usePaceMark`, `PaceIcon`), `shared/usageLimits.ts` | PORT into `features/account/PlanCard.tsx` (and `MiniMeter`). The maths is `elapsedShare`, which exists at our pin (`paceRemainingPercent` is a 2-line wrapper). No bump, no dep |
| 10-20 | #22171 / #22172 | A failed remote connection names the failing hop (this device → relay → tunnel → server), with 1-3 fix steps and facts (`ConnectionDiagnosisDetails.tsx`) | One cut-off red line made people file bugs | `ConnectionDiagnosisDetails.tsx`, client-runtime `presentConnectionDiagnosis` | NEEDS-BUMP (client-runtime + relay). The pattern (headline names the part, ordered hops, "Not checked" for later hops) is worth PORTing to `features/connection/ConnectionNotice.tsx` / `health.ts` for our own phone↔computer path |
| 10-20 | #21846 / #25259 | EAS / Simlock device hosts | Mobile dev | `EasDeviceHostEditor.tsx` etc. | SKIP. Coding only |
| 10-20 | #18623 | Antigravity "Installed · Sign-in not checked" with a **neutral** grey dot. New `neutral` status style + `getProviderStatusKey()` | "Needs attention" was wrong for an unchecked state | `providerStatus.ts`, `ProviderInstanceCard.tsx` | COPY `neutral: { dot: "bg-muted-foreground" }` into `bot-ui/src/components/ProviderRow.tsx` (adapted). Use it for our "not checked yet" readiness rows instead of warning |
| 10-20 | #20372 / #18692 / #20231 | Project icon picker previews, project settings fixes | Projects | `Project*` | SKIP |
| 10-19 | #19680 | Hosted/fresh clients enter the app after settings hydrate. Direct links (e.g. Settings) are never hijacked by setup. Only an explicit **Close** finishes setup (Esc and outside clicks don't). The empty home recommends signing in | Users got stuck in setup with no way out | `onboarding/FirstRunGate.tsx`, `WelcomeWizard.tsx`, `firstRun.logic.ts`, `HostedEmptyState.tsx` | PORT one detail: our `SetupWizard.tsx` treats Esc as Skip. Consider T3's "Esc leaves setup open". Check that `/settings` deep links bypass `firstRun.ts` |
| 10-19 | #18903 + settingsLayout scroll fix | Settings search reaches rows in folded sections. The scroll waits for the fold's height animation before centring | Jumps landed short | `settingsLayout.tsx` (`scrollAndFocusSettingsTarget`) | PORT only if our `#hash` into a FoldedSettingsSection lands short. Same AbortController + `getAnimations()` approach |
| 10-19 | #16522 / #13479 | Model names keep width over slugs. Settings shows the fallback model of a hidden default | Truncation/wrong label | `ProviderModelsSection.tsx` | SKIP. We show no model lists |
| 10-19 | #15575 / #20349 / #21247 / #14318 / #18076 / #21879 | Usage page polish (time format, empty sessions, centring, one popover at a time) | Bugs | `usage/*` | SKIP. No Usage page |
| various | #24847 + #24865 | `SettingsGroup` gets `data-slot="settings-group"`. `SETTINGS_PICKER_TRIGGER_CLASSNAME` matches bordered selects. Provider list row selected = `bg-foreground/[0.06]`. Inheritance marker shows on hover only | Polish | `SettingsGroup.tsx`, `settingsLayout.tsx`, `ProviderInstanceCard.tsx` | COPY `SettingsGroup.tsx` (`sync-ui update`). Hand-apply the others to the adapted `settingsLayout.tsx`/`ProviderRow.tsx` |

No new npm deps are needed for anything except the Inter font (#24865, `@fontsource-variable/inter`).
`AppRouteModal`, `standalone-page`, `AdvancedSettings` and the pace tick all use only primitives we already
copy (`@base-ui/react` dialog/collapsible, `button`, `tooltip`, `observeResize`).

## Top picks for OpenBots

1. **Settings as a large modal over the chat** (#24847). Biggest calm win: opening Settings no longer
   throws you out of the Bot chat or swaps the roster for a nav with a "Back" link. Desktop gets an 80rem
   modal with the nav in its left column. On a 390px phone it goes full screen with an icon rail (our
   chips could stay). Effort **M**. Lands in: new `packages/bot-ui/src/components/AppRouteModal.tsx`
   (ADD, adapted close hook); `apps/bot-web/src/features/settings/register.ts` (route under the chat
   layout, chat kept mounted), `SettingsPage.tsx`, `SettingsNav.tsx` (move the nav into the modal and drop "Back").
2. **Even-pace tick on the plan meter** (#14477, #22408). One glance answers "will my Bots run out
   before the reset?". The `elapsedShare` maths is already at our pin and there are no deps. Effort **S**. Lands in
   `apps/bot-web/src/features/account/PlanCard.tsx` (bar + tooltip line "The line is where even
   spending would be"), maybe `MiniMeter`. Our bar fills *used*, so the tick sits at elapsed%, not remaining%.
3. **Settings typography from the new design** (#24865). Section titles become text-base semibold
   foreground, row descriptions get text-balance, `SettingsGroup` gets its data-slot. Effort **S**. Lands in
   `packages/bot-ui/src/components/settingsLayout.tsx` (hand re-port) and `SettingsGroup.tsx` (`sync-ui update`).
4. **One calm card for pair/connect pages** (#25281). Lands in `bot-ui/src/components/standalone-page.tsx`
   (ADD, our brand mark); `features/connection/PairRoute.tsx`, `ConnectPage.tsx`, `LocalOnly.tsx`.
   Effort **S**. Every page before you're in the app then reads like the setup wizard.
5. **`› Advanced` fold per section** (#25651). Fewer top-level pages, power rows tucked at the end of the
   section they belong to (progressive disclosure). Effort **M** (mostly moving rows). Lands in
   `bot-ui/src/components/AdvancedSettings.tsx` (ADD, hash-opened); `features/settings/sections.ts`,
   `SettingsPage.tsx`. Could retire our standalone "Advanced" section over time.
6. **Neutral "not checked yet" provider status** (#18623). Grey instead of amber for states that aren't
   problems. Effort **S**. Lands in `bot-ui/src/components/ProviderRow.tsx` (`neutral` style) and
   `features/onboarding/readinessText.ts` / `ReadinessChecklist.tsx` where "unverified" shows amber today
   (`connection/ui.tsx StatusGlyph` "Unverified" uses `text-warning`).
7. **Action instead of a disabled control** (#24636), plus the no-em-dash copy rule (#23799). Effort **S**.
   Audit `features/settings/PushSettings.tsx`, `DevicesSettings.tsx` and `HandoffSettings.tsx`.
8. **Webhook routine filters + dedupe** (#22194, #22234) once the server is bumped. Effort **M**,
   NEEDS-BUMP (contracts + server). Lands in `features/details/RoutineEventFields.tsx` and
   `bot-ui/src/components/WebhookDeliveriesDialog.tsx` (new outcome labels).

## Notes

- `settingsLayout.tsx` and `ProviderRow.tsx` are *adapted*, so `sync-ui update` won't bring #24865's class
  changes. Diff `88d104a35f..HEAD -- apps/web/src/components/settings/settingsLayout.tsx` and re-apply the
  h2/description/row-group lines by hand. The new upstream `scrollAndFocusSettingsTarget` uses
  `CSSTransition`/`getAnimations()`. That's fine in our browsers but untested in jsdom.
- `ScheduledTasksSettings.tsx` now types the delivery outcome as `string` and adds `acceptAnyOutcome` to the
  delivery queries. Copying `WebhookDeliveriesDialog` changes before the contracts/server bump would break
  type-checks against the pinned contracts.
- #26238 removed exports from `hostedPairing.ts`, `pairingUrls.ts` and `branding.ts`. Nobody in bot-web imports them
  (grep of bot-web, bot-ui and t3-adapter finds no import; pairing is our own `pairingInput.ts`/`pairPhone.ts`), so no
  impact.
- The modal pick (#24847) touches navigation and the shell. The navigation/shell area should agree on how
  `/settings` mounts over `/b/<bot>` so the chat stays mounted (T3 keeps the last `ChatView` inert behind it and
  turns off its global shortcuts via a `BackgroundThreadContext`). Our voice and composer shortcuts would need the same guard.
- Theme/primitives area: #24865/#25251/#25778 change `button`, `kbd`, `select`, `menu`, `collapsible-section-header`,
  `dialog` (retained content while closing, #21960) and `index.css` (true-black canvas, Inter). Those COPY items
  belong there. The Inter font is the only new npm dep found in this area.
- Not in our pinned client-runtime: `@t3tools/client-runtime/clock` (#25005) and `presentConnectionDiagnosis`
  (#22171). Port the patterns, not the imports, until the bump.
