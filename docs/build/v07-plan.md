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
- [ ] The routine proposal shows once in the chat flow, never docked over replies.
- [ ] Approval card: Allow is primary, the target is always named, the composer never covers it.
- [ ] First-run "Connect Gmail" opens a list that has Gmail.
- [ ] One path to a first Bot (OpenBot); templates under New Bot, with a preview.
- [ ] One status line above the composer instead of stacked banners; hide unbuilt surfaces (Computer).
- [ ] Every error as one plain sentence; no bare single-letter shortcuts on New Bot.

### 1. Install like Grok / T3
- [ ] Desktop app on T3's `apps/desktop` (Electron, the server as a sidecar, electron-builder dmg,
      auto-update); pairing over IPC, no links, tokens or ports in view.
- [ ] The Mac as a host: Claude Code's own macOS sandbox instead of bwrap; the launcher suite green
      on macOS (today ~50 tests fail there: `/proc`, `/bin/true`, bwrap, dedicated HOME).
- [ ] First run = install → open → one Claude sign-in. Apps, the service, phone, Codex: off, offered in the app.
- [ ] Server/client: a host's clients pair with T3's pairing links (QR) from Settings › Devices.

### 2. Chat quality from T3's UI (copy, don't rewrite)
- [ ] Image lightbox (`ZoomableImage`, `ExpandedImageDialog`); photo downscale/HEIC (`imageCompression`).
- [ ] Slash-command menu, prompt history, list continuation in the composer.
- [ ] Markdown: tables with copy, details, alerts, math, Mermaid.
- [ ] Per-tool icons, live "working 0:42", selection toolbar, timeline minimap, swipe back.

### 3. T3 server features instead of our own
- [ ] `once` schedules; `freshContext` sends (most of `freshDelivery.mjs`); fresh-session routines.
- [ ] Server voice transcription; PDF/file attachments; auto-resume after limits; idle compaction.
- [ ] Decline with `feedback`; in-thread search; transcript export.

### 4. Grok's desktop surfaces (after 1)
- [ ] Global quick-ask/capture hotkey, menu-bar tray, pop-out chat, tiered notifications,
      `openbots://` deep links, Cmd+1–9 / Ctrl+Tab, shortcut sheet, friendly status words.

### 5. Scope and developer experience
- [ ] Freeze or flag channels, event triggers, rooms/handoffs, Codex Bots, Linux computer use.
- [ ] One launcher event stream instead of ~10 polling timers; split `ChatView`.
- [ ] `AGENTS.md` down to ~200 lines of rules; per-feature notes next to their code.
- [ ] `scripts/qa/browser.mjs` finds Chrome on macOS; `dev` stops Vite when it stops.
