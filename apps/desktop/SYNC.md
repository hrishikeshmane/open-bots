# apps/desktop: what comes from T3 Code's desktop shell

T3 Code's desktop app (`vendor/t3code/apps/desktop`, at the pinned commit in `t3-pin.json`) is
Effect-based and imports `@t3tools/*`, which only `packages/t3-adapter` may import. So nothing is
imported from it. The pieces below are copied or ported by hand. After a T3 bump, diff the upstream
file and carry over what applies.

| Local file | Upstream (vendor/t3code/apps/desktop) | Mode | Note
| --- | --- | --- | ---
| `scripts/ensure-electron-runtime.mjs` | `scripts/ensure-electron-runtime.mjs` | copy | Electron 44 has no install script. This puts the runtime in place from the download cache (or curl).
| `scripts/devBundle.mjs` | `scripts/electron-launcher.mjs` (`buildMacLauncher`, `writeDevelopmentLauncherScript`, `registerMacLauncherBundle`) | adapted | The dev .app with its own name, bundle id, icon and `openbots-dev://` scheme. The env file for link launches is kept; T3's variables, Linux sandbox probe and prod mode are dropped.
| `scripts/dist.mjs` | `../../scripts/build-desktop-artifact.ts` | adapted | Shape only: stage the server, then run electron-builder. Our server is the launcher package from `npm run pack`.
| `src/main.mjs` | `src/window/DesktopWindow.ts` | adapted | Window options (`hiddenInset`, `trafficLightPosition` in a 52px top bar, sandboxed preload, `backgroundThrottling`), same-origin `will-navigate` and the deny-all `setWindowOpenHandler`, the dark/light first-paint colour.
| `src/main.mjs` | `src/main.ts`, `src/app/DesktopAppActivation.ts` | adapted | `requestSingleInstanceLock`, `open-url` before ready, `second-instance` argv links.
| `src/menu.mjs` | `src/window/DesktopApplicationMenu.ts` | adapted | The menu's roles and order, in OpenBots' words. Page shortcuts are shown but not registered.
| `src/windowState.mjs` | `src/window/DesktopWindow.ts` (`resolveInitialMainWindowBounds`) | adapted | Saved bounds come back only while they fit a display (1px of slack for a window snapped to its edge).
| `src/launcher.mjs` | `src/backend/DesktopBackendManager.ts` | replaced | T3 runs its server as a child. OpenBots' launcher already supervises the server, so the app runs its CLI (`setup`, `pair --json`, `start --quiet --from-service`, `stop`) instead.
| `src/shellEnv.mjs` | `src/shell/DesktopShellEnvironment.ts`, `../../packages/shared/src/shell.ts` (`buildEnvironmentCaptureCommand`, `listLoginShellCandidates`, `mergePathEntries`) | ported | The login shell's environment for an app opened from the Finder: `$SHELL -ilc` with markers (5 s; a profile's DEBUG trap cleared first, so it can't echo them), `launchctl getenv PATH` when no shell answered, the shell's PATH first, locale fallback. Plus the provider variables a shell profile exports; no credential is read (the launcher takes them from the owner's Claude Code settings). T3's cache file, PubSub updates, nushell branch, Windows probe and Linux D-Bus lookup are dropped.

Built here because T3's desktop has none of it: the tray (`src/tray.mjs`), native notices
(`src/notices.mjs`), the quick ask window (`src/quickAsk/`), the report from the web app
(`src/report.mjs`, `apps/bot-web/src/lib/desktop.ts`), pop-out chats, the app's own setup on first
open and on upgrade (`src/firstRun.mjs`, `src/pages.mjs`: T3 ships its server inside the app and
needs none) and "Sign in to Claude" (`src/signIn.mjs`).

Versions: `electron` 44.10.1 and `electron-builder` 26.16.1, the ones `vendor/t3code/pnpm-lock.yaml`
pins. Installed with npm in this directory (`openBots.overlay: false`): T3 tracks its own
`apps/desktop`, so the overlay can't mount this one at the same path.
