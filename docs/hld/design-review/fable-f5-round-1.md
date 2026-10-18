# Fable design review: F5 connectors, round 1 (2026-10-14)

Screenshots: `~/opne-bots-dev/qa/f5-screens/`.

**Verdict: FIX** (small, concrete items; the approach is right).

**Must-fix, by impact**

1. **"Read · always on" is a disabled switch and reads as *off* in dark mode.** `BotAppsPage.tsx:331-338`: `disabled` switch at `opacity-64` on `bg-primary` is near the unchecked `bg-input` track (editor-phone-dark, editor-desktop-dark). The one row that runs *without asking* is the least legible. Replace the Switch for `always` with a static `<CheckIcon className="size-4 text-strong"/>` plus the existing "always on" caption; keep `data-testid="grant-read"` on it.

2. **Outbound/destructive carry no weight when on.** Same `bg-primary` thumb as Write (`BotAppsPage.tsx:331`), while the details pane shows them as amber chips (`parts.tsx:30`). Tie them together: on the `<label>` at `:316`, add `on && (cls==="outbound"||cls==="destructive") && "bg-warning-surface/40"` and render `<ClassChips classes={[cls]}/>` after the label text instead of the plain count. Not scary, just consistent with the audit and draft cards.

3. **Suggested-app "Add" silently turns on non-read classes.** `BotAppsPage.tsx:206-208` applies `suggestion.classes` (Slack → outbound) with one tap; the row shows only prose. Add `<ClassChips classes={suggestion.classes} className="mt-1"/>` under `suggestion.reason` (`:189`) so the grant is visible before Add, all breakpoints.

4. **Details pane at 1440 truncates the app name ("Google Calen…") to make room for the account.** `AppsDetails.tsx:94`: the account `<span>` has no width cap. Add `max-w-[42%] truncate` to it (or drop the account from the row: it's in the editor).

5. **Pre-save footer understates the effect on a running conversation.** `BotAppsPage.tsx:281-283` says "Changes apply to new conversations." but saving regenerates the manifest, and the running adapter refuses *every* call, reads included (`CONNECTORS.md:74,322`). Change the dirty-state text to "Saving applies to new conversations; one already running loses its apps until its session restarts (30 idle min or a server restart)." The post-save copy at `:271-274` is accurate ("one process per Bot thread", `CONNECTORS.md:26`), keep it.

**Should-fix**

- Account select default: `"any"` renders as `pat@example.com` (`:290`), indistinguishable from pinned. Label it `pat@example.com · signed-in` so a future re-sign-in with another account isn't a silent switch.
- "Move money" still shows a disabled off-switch beside "off in v1" (`:331`); drop the switch for `denied`, keep the lock.
- Connect apps: three red "Disconnect" buttons per screen (`ConnectAppsPage.tsx:174`) read as alarms, not a "connected" moment. Make them `variant="ghost"` and add a green "Connected" word/check in the subtitle; red belongs to the dialog's confirm only.
- Audit: "Approved" (`bot-kit connectors/index.ts:267`) doesn't say it ran; "Approved · ran" matches the comment at `:244`.
- Phone Connect apps truncates "10 …" tools; hide the tool count under `max-sm`.
- Financial: clear. Tap targets: fine (Button's `pointer-coarse:after:min-h-11`, label rows `max-md:min-h-14`).

**Also noted**
- `connectors-e2e.ts` exercises the control API and adapter only; no browser test drives the editor's toggle→Save→`grant-saved` path or Remove-one-app. `connectors-screens.ts` only screenshots.
