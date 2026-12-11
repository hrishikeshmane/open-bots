# v0.7: an open-source Grok Bot on T3

Owner decisions, 2026-11-08. These supersede `docs/research/27-differentiator.md` (approval-first,
local custody, "no one-for-one Grok matching") and `v06-plan.md` wherever they conflict.

## Direction

1. **Grok Bot's experience, open source.** The bar is Grok Bot's seamlessness (one install, one path
   to a first Bot, desktop-native surfaces). "Approval-first, local custody" is no longer the pitch.
2. **Loosen the safety rules where they cost seamlessness.** Move to Grok's model: per-Bot
   permission rules ("always ask" / "allow without asking"), "Allow always" on a card, fewer cards.
   Keep only what protects the owner from a real loss (no telemetry, Bots don't see the owner's own
   credentials).
3. **Deploy like T3 Code.** Install on your Mac and it works standalone. Or install on an always-on
   host (Mac mini, Linux/AWS server) and connect clients to it: the desktop app, a phone, a browser.
   The Mac is a first-class host, not "Linux only".
4. **Reuse T3 first.** Use T3's server features, client runtime and web UI components (copied from
   `vendor/t3code` with `sync-ui`). Build our own only when a feature absolutely needs it, and say
   why in the change.

## The list

### 0. Fix what's broken today
- [x] Settings › Devices lists every signed-in device from T3's own access stream (client-runtime
      `createAuthEnvironmentAtoms` → t3-adapter `access.ts`), named by device, with Sign out and
      "Sign out all other devices" (the launcher's own sessions are never touched).
- [x] A newly paired browser goes straight to its Bot; setup shows only for a fresh install that
      needs it (no per-browser "seen setup"). Finishing setup says so ("You're all set").
- [x] The dev stack (fake agent) no longer reports "Your Bots aren't set up yet".
- [x] The routine proposal shows once in the chat flow, never docked over replies (`features/chat/offerPlace.ts`).
- [x] Approval card: Allow is primary, the target is always named, the composer never covers it
      (`DecisionDock.tsx` `DockFrame`; `scripts/qa/dock-e2e.ts`).
- [x] First-run "Connect Gmail" opens a list that has Gmail: the first run offers only apps this
      install can connect (bot-kit `bots/firstRun.ts`).
- [x] One path to a first Bot (OpenBot); templates under New Bot, with a preview (`TemplateTiles.tsx`).
- [x] One status line above the composer instead of stacked banners (`StatusSlot.tsx`); hide unbuilt
      surfaces (Computer: `ChatHeader.tsx` `titleMenuPlaces`).
- [x] Every error as one plain sentence (`lib/errorSentence.ts`); no bare single-letter shortcuts on
      New Bot (`NewBotPage.tsx`).

### 1. Install like Grok / T3
- [ ] Desktop app on T3's `apps/desktop` (Electron, the server as a sidecar, electron-builder dmg,
      auto-update); pairing over IPC, no links, tokens or ports in view.
      Built so far (docs/design/desktop-app.md): an unsigned arm64 .dmg whose window pairs through
      the launcher's CLI with no link in view. The launcher, not the app, runs the server. Auto-update
      is not built.
- [ ] The Mac as a host: Claude Code's own macOS sandbox instead of bwrap; the launcher suite green
      on macOS (today ~50 tests fail there: `/proc`, `/bin/true`, bwrap, dedicated HOME).
      Built so far: Bots use Claude Code's Seatbelt sandbox on macOS (`seatbeltTrial` in
      `control/sandbox.mjs`), and `openbots service` installs a launchd agent (`serviceCli.mjs`).
- [ ] First run = install → open → one Claude sign-in. Apps, the service, phone, Codex: off, offered in the app.
      > **2026-11-09 (owner):** apps are on by default (CONNECTORS.md, "On by default"). Claude Bots
      > use the owner's own Claude Code login, so there is no Claude sign-in step
      > (docs/dev/provider-instances.md).
      > **2026-12-11:** an owner with no Claude Code gets one "Connect Claude" card on the one setup
      > screen: OpenBots installs Claude Code into its own folder and runs Claude Code's own sign-in,
      > kept for the Bots only while the owner has none (docs/dev/control-api.md).
- [ ] Server/client: a host's clients pair with T3's pairing links (QR) from Settings › Devices.

### 2. Chat quality from T3's UI (copy, don't rewrite)
- [x] Image lightbox (`ZoomableImage`, `ExpandedImageDialog`); photo downscale/HEIC (`imageCompression`).
- [x] Slash-command menu, prompt history, list continuation in the composer (bot-ui
      `composer/composerPromptHistory.ts`, `composer/composerListContinuation.ts`).
- [x] Markdown: tables with copy, details, alerts, math, Mermaid (bot-ui `src/markdown/`).
- [ ] Per-tool icons, live "working 0:42", selection toolbar, timeline minimap, swipe back.

### 3. T3 server features instead of our own
- [ ] `once` schedules; `freshContext` sends (most of `freshDelivery.mjs`); fresh-session routines.
      Built so far: `once` routines (`RoutineDialog.tsx`) and `freshContext` sends in the adapter
      (`delivery.ts`, `thread.ts`). `freshDelivery.mjs` is still in use.
- [ ] Server voice transcription; PDF/file attachments; auto-resume after limits; idle compaction.
      Built so far: server dictation (`features/voice`) and file attachments (`Composer.tsx`).
- [ ] Decline with `feedback`; in-thread search; transcript export.
      Built so far: find in chat and Export chat (`lib/chatFind.ts`, `ChatHeader.tsx`). Only the
      launcher's away decline sends `feedback` (`awayDecline.mjs`).

### 4. Grok's desktop surfaces (after 1)
- [x] Global quick-ask/capture hotkey, menu-bar tray, pop-out chat, tiered notifications,
      `openbots://` deep links (`apps/desktop`, docs/design/desktop-app.md "Features"), Cmd+1–9 /
      Ctrl+Tab (`features/roster/commands.tsx`), shortcut sheet (`ShortcutSheet.tsx`), friendly
      status words.

### 5. Scope and developer experience
- [ ] Freeze or flag channels, event triggers, rooms/handoffs, Codex Bots, Linux computer use.
- [ ] One launcher event stream instead of ~10 polling timers; split `ChatView`.
      The event stream is built (docs/design/launcher-events.md). `ChatView` is not split.
- [x] `AGENTS.md` down to ~200 lines of rules; per-feature notes next to their code. The per-area
      notes went to docs/dev/ guides instead.
- [x] `scripts/qa/browser.mjs` finds Chrome on macOS; `dev` stops Vite when it stops.
