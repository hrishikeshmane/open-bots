# 010 — Connect apps: the "Connected" moment survives and lands

- **Status**: DONE. Steps 1–2 (B3) were already in from the F5 QA batch (report first, then refresh; the flow per app id, 8 s, reset on Disconnect); step 3 as planned. Deviations: (a) no `rounded-lg` on the row: it is full-bleed in the section's card, which clips the corners, so a radius of its own would float a pill inside the dividers; (b) the moment plays only on the row that landed under Connected; until the refreshed list moves it (~150–200 ms with the fake Executor), the line shows in place without motion and without the Connect button (which used to flash there); (c) a completed flow waits until the page is visible before it shows, and its 8 s start then: a real connect completes while you are in Executor's tab, where the glow would otherwise play out unseen and the line could expire before you are back. Measured (fake Executor, headless Chrome, 1440×900 and 390×844, light and dark): one glow (`fresh-highlight` 1200 ms after 300 ms, on the landed row's `::after`), the line's opacity 200 ms `--ease-out`, the check's opacity 200 ms and scale 0.8 → 1 440 ms `--ease-spring`; none of them on the row before it moves. Reduced motion: glow and fades kept, the check doesn't scale, Refresh doesn't spin. No line after Disconnect, or on coming back after 8 s. Coming back within 8 s replays the moment (the row remounts).
- **Commit**: `d928f3d`
- **Severity**: LOW (rare), but it is the product's clearest success moment
- **Category**: Missed opportunities (delight budget: rare, high emotion); Accessibility (looping icon)
- **Estimated scope**: 3 files: `apps/bot-web/src/lib/connectors/index.ts` (1 line), `apps/bot-web/src/features/connectors/useConnectFlow.ts` (~25 lines), `apps/bot-web/src/features/connectors/ConnectAppsPage.tsx` (~10 lines)
- **Depends on**: 001 (`fresh-highlight`, `enter-fade`, `enter-pop`; spinners). Step 1 is bug B3 (BUGS-FROM-AUDIT.md); skip it if a QA fixer already fixed it.

## Problem

1. **The confirmation can never show (B3).** After you sign in through Executor, `pollConnection` refreshes the catalog *before* it returns:

   ```ts
   // apps/bot-web/src/lib/connectors/index.ts:241-247 — current
   export async function pollConnection(id: string): Promise<ActionResult<ConnectionState>> {
     const control = launcherControlClient();
     if (control === null) return missing;
     const result = await control.connection(id);
     if (result.ok && result.value.state !== "pending") await afterWrite();
     return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status };
   }
   ```

   The refreshed catalog marks the app `connected`, so `ConnectAppsBody` renders its row in the "Connected" section instead of "Not connected" (`ConnectAppsPage.tsx:112-126`, three separate lists). React unmounts the old `AppRow` and mounts a new one; the old row's `useConnectFlow` (`useConnectFlow.ts:22-50`, local `useState` + `alive` ref) sees `alive.current === false` and drops the `done` result. The "Connected as … Bots granted X get its tools in their next conversation." line (`ConnectAppsPage.tsx:217-221`) is unreachable, and the row just teleports between sections.

2. **The refresh icon spins without `motion-safe`** (`ConnectAppsPage.tsx:40`, `animate-spin`).

## Target

- The flow state of an app outlives its row (keyed by app id), so the moved row still shows the confirmation.
- The moment: in the new "Connected" row, a one-time `fresh-highlight` (Bot-tint glow fading over 1.2 s after 300 ms), and the confirmation line enters with `enter-fade`, led by a check icon that pops (`enter-pop`: scale 0.8 → 1 on `--ease-spring`, 440 ms). Reduced motion: the glow and fades stay, the pop doesn't scale.
- No glide between sections (a short list, a rare event; the glow says where it went). Disconnect stays instant.
- Refresh icon: `motion-safe:animate-spin`.

## Repo conventions to follow

- Small module-level stores with `useSyncExternalStore` are the app's pattern for shared UI state (e.g. `apps/bot-web/src/features/details/intents.ts:12-33`).
- Utilities from plan 001 are plain class names.

## Steps

1. **(B3) Report before refreshing.** In `lib/connectors/index.ts:245`, change `await afterWrite();` to `void afterWrite().catch(() => undefined);` so the caller gets the result first, the catalog refresh follows, and a failed refresh is not an unhandled rejection.

2. **(B3) Keep the flow per app, not per row.** In `useConnectFlow.ts`, move `flow` out of component state into a module-level map keyed by `app.id`, read with `useSyncExternalStore`:

   ```ts
   const flows = new Map<string, ConnectFlow>();
   const listeners = new Set<() => void>();
   const IDLE: ConnectFlow = { status: "idle" };
   function setAppFlow(id: string, next: ConnectFlow) {
     flows.set(id, next);
     for (const listener of listeners) listener();
   }
   const subscribe = (listener: () => void) => {
     listeners.add(listener);
     return () => listeners.delete(listener);
   };
   ```

   In the hook: `const key = app?.id ?? ""; const flow = useSyncExternalStore(subscribe, () => flows.get(key) ?? IDLE, () => IDLE);` and replace every `setFlow(x)` with `setAppFlow(key, x)`. Keep the polling effect keyed on the waiting connection id; drop the `alive` ref's guard on the result (a remounted row is the same flow now; this also removes the StrictMode trap of C-001, `~/opne-bots-dev/qa/full-qa-2-connectors/BUGS.md`), but keep `stopped` so an unmounted row stops polling and the remounted one resumes. `reset` sets the app's flow back to idle.

   A module-level `done` must not outlive the moment: when you set `done`, also schedule `window.setTimeout(() => { if (flows.get(key)?.status === "done") setAppFlow(key, IDLE); }, 8_000)`, and set the app's flow to idle when its account is disconnected (in the Disconnect dialog's success path, `ConnectAppsPage.tsx:238-290`). Leaving /apps and coming back after 8 s shows no replay; after Disconnect no stale "Connected as …" line remains.

3. **The moment.** In `ConnectAppsPage.tsx` `AppRow`:
   - On the row's root `<div … data-testid="app-row">` (line 156): add `fresh-highlight rounded-lg` when `flow.status === "done"`.
   - The done line (line 217-221): give the `<p>` `enter-fade` and put `<CircleCheckIcon aria-hidden="true" className="me-1 inline size-3.5 align-[-2px] enter-pop" />` (from `lucide-react`) before its text.
   - The refresh icon (line 40): `className={refreshing ? "motion-safe:animate-spin" : undefined}`.

## Boundaries

- Do NOT change the connect/poll/cancel protocol, the copy, the sections, or the Disconnect dialog.
- Do NOT add motion to Disconnect, to "Connecting…" (the spinner is enough), or to the Bot Apps editor.
- No new dependencies.

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-web`, `… test @open-bots/bot-web`, `nice -n 10 npm run check`; the F5 browser e2e (`scripts/qa/connectors-editor-e2e.ts` and `scripts/qa/connectors-e2e.ts`, see AGENTS.md "Connectors") still passes.
- **Feel check** (fake Executor, AGENTS.md "Connectors"):
  - Connect an app: while waiting, the spinner spins; when it completes, the row appears under "Connected", glows once in the Bot tint, and shows "✓ Connected as …" with the check popping in. Before this plan, that line never appeared.
  - Reload the page, or leave /apps and come back after 8 s: no glow, no line (it's a one-time moment). Disconnect the app: no "Connected as …" line under the not-connected row.
  - Reduced motion: glow and fade only.
- **Done when**: the confirmation is visible after every successful connect, the moment plays once, and the connectors e2e is green.
