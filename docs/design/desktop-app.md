# The OpenBots desktop app

Goal: install, open, and it just works, as Grok Bot and T3 Code's desktop app do. The window opens
straight into a Bot's chat. There is no pairing link, code or port in view.

`apps/desktop` is an Electron shell around the web app (`apps/bot-web`). It is modelled on T3
Code's desktop shell (`vendor/t3code/apps/desktop`). `apps/desktop/SYNC.md` lists what was copied
and what was ported.

## How it signs in

The app does not hold any secret of its own. It runs the launcher's CLI, the same commands a
person types.

1. On first open it runs `openbots pair --json`. The launcher mints a one-time pairing link: the
   server's pairing code, plus a 60-second ticket for the launcher API. If nothing is running
   (`SERVER_NOT_RUNNING`), it runs `openbots start --quiet` first, then pairs.
2. The window opens the link. bot-web's `/pair` redeems it, and `/welcome` opens the Bot.
3. The session lives in the window's persistent partition (`persist:openbots`). The next open loads
   the last Bot's chat directly (`desktop.json` keeps the web app's origin and the last Bot).
4. If the web app reports no server or no launcher token, or the saved origin no longer answers,
   the app pairs again once per launch. After that, the page's own notice shows.

A dev build (`npm run dev` in `apps/desktop`) runs this checkout's launcher with `--dev`, and
`--web-port $OPEN_BOTS_DESKTOP_WEB_PORT` for a Vite dev server. A packaged app runs the launcher
package it carries (`Resources/openbots`, from `npm run pack`) on Electron's own Node (24.22,
above the launcher's 24.13.1 floor), with state in `~/.openbots`, as an `openbots` CLI install.

Why not T3's `DesktopBackendManager` (the server as a child of the app)? The OpenBots launcher
already supervises the server, Executor and the control API. Bots and routines must keep running
when the window is closed. So the app asks the launcher and leaves it running when it quits.

## The bridge

The sandboxed preload (`src/preload.cjs`) exposes `window.openbotsDesktop`. bot-web reads it in
`src/lib/desktop.ts`. It is `null` in a browser, and the `desktop` feature then registers nothing.

- bot-web to the app. `report` sends the connection state, the open Bot, whether the window is
  watched, and each Bot's roster row (`slug`, `name`, `status`, `unread`, `primary`). `notify`
  sends a notice. `popOut` opens a chat in its own window.
- The app to bot-web. `onNavigate` takes a path (links, tray, notice clicks). `onSend` takes a
  quick ask or a notice's reply.

The main process accepts reports and notices only from the main window, and only from the web
app's origin (`report.mjs` checks every field).

## Features

| Feature | Where | Notes |
| --- | --- | --- |
| Hidden inset title bar | `main.mjs`, `bot-web/src/features/desktop/desktop.css` | Traffic lights at (18, 19) in the 52px top bar. The sidebar's search row, the rail and a narrow window's header move clear of them and drag the window. The rules come from T3's `.drag-region`, because Electron 44 inherits app-region. |
| Single instance | `main.mjs` | A second launch focuses the window and passes its link. |
| `openbots://` links | `deepLink.mjs` | `bot/<slug>`, `chat/<slug>/<thread>`, `settings[/<row>]`, home. Dev builds use `openbots-dev://`. They open in place, with no reload. A Bot folder named like a page (`new`, `settings`, made by hand) opens at `/bots/~<name>`, as the tray and the last-open Bot do (`botPath.mjs`, a copy of bot-kit's list kept equal by a test). |
| Window state | `windowState.mjs` | Bounds and maximized state. Saved bounds come back only while they fit a display. |
| Menus | `menu.mjs` | The standard roles. ⌘N, ⌘K and ⌘, are shown but not registered, so the page keeps its shortcuts, and choosing the item presses the keys in the page. Also ⌘⇧O (Pop Out Chat) and ⌘[ / ⌘] (Back, Forward). |
| Notices | `notices.mjs`, `lib/desktop.ts` | They use the roster announcer's rule (`nextRosterAnnouncement`) one row at a time. "Ana is done" is silent. "Ana needs you" plays a sound and bounces the Dock once. "Ana failed" is silent. There is none for the chat you are watching, and none on first look. Each Bot's notices share a group, and the group clears when you watch the chat, or when it was waiting and was read somewhere else. A notice's inline reply goes to that Bot. |
| Menu bar item | `tray.mjs` | Each Bot with its state (● for unread), then Open, Quick Ask and Quit. Its title and the Dock badge show how many Bots need you. |
| Quick ask | `src/quickAsk/` | ⌥⇧Space anywhere (`OPEN_BOTS_DESKTOP_QUICK_ASK` changes it). A small panel. Enter sends to the last Bot you chatted with (else the primary Bot), into its home chat, queued after a running turn. Esc or a click away closes it. The motion is the app's ease-out, 160 ms, and fade only with reduced motion. |
| Pop out chat | `main.mjs` | ⌘⇧O, or "Pop out chat" in ⌘K. A 520×760 window on the same session. Pop-outs never report or notify. |
| Close to hide | `main.mjs` | On macOS, closing hides the window and ⌘Q quits. The page keeps running (`backgroundThrottling: false`), so notices and the tray stay current. |

## Commands

```sh
cd apps/desktop && npm install                 # electron 44.10.1, electron-builder 26.16.1 (T3's pins)
OPEN_BOTS_DESKTOP_WEB_PORT=5174 npm run dev     # needs `npm run dev` (launcher + Vite) running
npm test                                        # node --test, the pure modules
npm run dist                                    # npm run pack --build, then OpenBots-<v>-arm64.dmg in release/dist
npm run dist -- --release                       # the same, with the launcher under the exact version
```

The app replaces an installed OpenBots only when it carries a newer version. So a plain
`npm run dist` packs the launcher as `<version>.<minute>` (`scripts/buildVersion.mjs`): each build
replaces the copy an earlier build installed, and the next release replaces them all. `--release`
keeps the version in `apps/openbots/package.json`. A change to `t3-pin.json` or `executor-pin.json`
reaches an installed copy the same way, with a new version.

`npm run dist` runs the private-word scan through `npm run pack`. It needs the list in the dev root,
as every pack does. The first build, on 2026-11-08, made an unsigned 141 MB arm64 .dmg. Its
`Resources/openbots` is the launcher package, and it answers `--version` on the app's own Node. It
was not opened, because it would use `~/.openbots` and the default ports.

QA. `OPEN_BOTS_DESKTOP_QA=1 npm run dev -- --inspect=9339` exposes `globalThis.openbotsQa` in a
dev main process only. `node scripts/qa.mjs 9339 <call>` drives it: state, tray, capture, quickAsk,
popOut, press, run. `OPEN_BOTS_DESKTOP_USER_DATA` gives a throwaway profile, so you can watch a
first open pair.

## Decisions to revisit

- Quitting the app leaves OpenBots running. That is right for routines and phones, but a person
  may expect ⌘Q to stop everything. A "Stop OpenBots when I quit" setting is the likely answer.
- A packaged app always uses its own bundled launcher, even when an `openbots` CLI install exists.
  Both share `~/.openbots`, so they find the same running supervisor. If their versions differ,
  the app pairs with the older running one.
- The packaged launcher runs on the app's own Electron binary (`ELECTRON_RUN_AS_NODE`). A service
  installed from it would point at a path inside the app, which moves when the app moves. Setup
  from the app should hand off to an installed copy (`openbots setup` does this for npx).
- Signing and notarization are not set up. The .dmg is unsigned (`"identity": null`).
- Windows and Linux are untried. The code has their paths: a framed window, links in a second
  instance's argv, and `app.setAsDefaultProtocolClient`. Before they ship, they need the T3
  `titleBarOverlay` look and a test run.
