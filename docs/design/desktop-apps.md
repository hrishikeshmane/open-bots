# Apps on this computer: Bots that use desktop apps

Status: designed 2026-12-11, first slice built (no screen, no route). Unit `desktop-apps`.
Evidence: the driver's source at `github.com/trycua/cua` commit `c2682cdc` (driver version 0.75.4;
its installer pins 0.73.7), read only and never run; this repo at `8d97feca`. Paths below that start
`libs/cua-driver/` or `docs/content/docs/cua-driver/` are in that source; `core/` means
`libs/cua-driver/rust/crates/cua-driver-core/src/` and `bin/` means `libs/cua-driver/rust/crates/cua-driver/src/`.

**Recommendation: build part of it, after a one-day Mac spike.** Build apps on this computer for
macOS 14+ and Linux on X11 in the order of §8, always in the driver's `bounded` mode with a manifest
OpenBots writes per Bot, behind a wrapper OpenBots owns, with no browsers, terminals or password
managers ever offered. Do not offer it on Wayland yet. On a Mac, build the Bot's own browser first
(the existing browser host in a macOS sandbox, §1.4): it is the safer half of computer use and Mac
people have neither today. The spike settles the three things this host could not (§6.4); if any of
them fails, the answer becomes "not yet" for the Mac.

## 0. What people read

- The feature is **Apps on this computer**. The switch reads "**<Bot> can use apps on this computer**".
  Steps in the chat read like the browser's: "Looked at Notes", "Clicked Save in Notes", "Typed in
  Notes", "Opened Numbers".
- Never "driver", "MCP", "accessibility tree", "manifest", "bounded", "Cua" or "T3" in the app.
- **"CuaDriver" appears once, where the OS shows it.** macOS lists the app that holds the
  Accessibility and Screen Recording grants by its own name (`CuaDriver.app`, bundle id
  `com.trycua.driver`: `bin/bundle.rs:23`), and a signed bundle cannot be renamed. So the grant
  screen (§4.4) says: "switch on **CuaDriver**, the open-source helper OpenBots uses to work your
  apps". Everywhere else the credit lives in the guide's Credits line and, if we ever bundle it,
  `NOTICES.md`. Its trademark policy asks forks to rename (`legal/TRADEMARKS.md:3-7`); we don't fork,
  we download its release unchanged, so the name stays as the vendor ships it.

## 1. Fit

### 1.1 What exists, what this adds
Today a Bot's computer use is one thing: its own headless browser, in a bwrap box, on Linux only
(`apps/openbots/src/computer/box.mjs` `computerRunsHere`; `docs/guide/computer.md:4`), shown live in
the Computer tab with Take over and Give back, site rules, a downloads quarantine and an audit
(`docs/hld/computer-use.md`). This adds a second kind: the owner's real apps, driven in the
background through the OS's accessibility interface, without moving the owner's mouse or taking
focus (`docs/content/docs/cua-driver/concepts/how-cua-driver-works.mdx`; `delivery_mode`
"background" is the default, `reference/mcp-tools/index.mdx:24`). It sits beside the browser and
never replaces it: websites stay in the Bot's own browser (§2.3, "no browsers").

### 1.2 Reuse first
- **The pinned server has no desktop control to reuse.** Searched `vendor/t3code` for xdotool,
  AT-SPI, AXUIElement, cua, computer use, ScreenCaptureKit, robotjs, nut-js, ydotool and portals:
  input to other apps appears nowhere. T3's desktop app has a read-only capture of the active
  window's pixels and accessibility text for the person's own message
  (`vendor/t3code/apps/desktop/src/snapShot/SnapShotAccessibility.ts:1-40`, with `@crowecawcaw/xa11y`);
  it runs in T3's Electron app, not the server, and drives nothing. Codex's own "Computer Use" is
  only a display label in T3 (`vendor/t3code/packages/shared/src/toolActivity.ts:36-50`), and
  codex-bots turns that Codex feature off (`apps/openbots/src/control/codexBotsConfig.mjs:106`).
  `research-t3.md` lists nothing for desktop control.
- **T3's per-project MCP registry was considered and not used.** T3 can give a project's agents a
  server (`t3_mcp_server_update`, `vendor/t3code/apps/server/src/mcp/toolkits/environment/tools.ts:125-151`,
  resolved per thread in `apps/server/src/mcp/resolveAgentTools.ts:17-30`). OpenBots denies that
  tool to Bots (`botsSettings.mjs:352-356`) and pins every stdio server by its exact command line
  (`botsSettings.mjs:917`). A per-Bot server written through T3's settings would bypass the pins and
  the per-tool allow and deny rules; the Bot folder's `.mcp.json` path that `computer` and
  `connectors` use keeps them. The written reason AGENTS.md asks for: the T3 route cannot pin a
  command line or deny a tool by name.
- **Reused as is:** the Computer tab and its states (`apps/bot-web/src/features/details/ComputerTab.tsx`),
  the frame long poll (`GET …/computer/frame`, `apps/openbots/src/control/computerApi.mjs:13-14`),
  Take over and Give back (renamed Pause and Resume here, §1.3), the confirm round trip
  (`preview_confirm`, `docs/hld/computer-use.md` "The gate round trip"), site rules as the pattern
  for app rules, the one `.mcp.json` writer (`bots.mjs writeBotMcpEntry`), the session restarter
  (`sessionRestarts.mjs`), the phone scopes (`scopes.mjs:32`, `devices.mjs:39`), and the
  browser-install shape for the download (§4).

### 1.3 The product, in words
**Bot settings › Computer** gains a second card under the browser's:

> **Apps on this computer** · Off
> <Bot> can use apps on this computer
> It works the apps you pick, in the background, while you keep using the computer.

Turning it on (only on this computer, never from a phone) opens the picker:

> **Which apps can <Bot> use?**
> [search] — a list of this computer's apps, each with its icon and a checkbox.
> Browsers, terminals, password managers, Finder and Settings are listed greyed with one line:
> "Not available to Bots: your browser holds your signed-in sites. <Bot> has its own browser."
> **Done**

The card then shows "Apps <Bot> may use" (each with **Remove**, the way "Sites this Bot may use"
lists sites) and two quiet switches, both off:

> See the whole screen — "Off: <Bot> sees only its apps' windows."
> Use the clipboard — "Text only."

and one line: "<Bot> asks before it sends, deletes or pays in an app. It works only while you chat
with it, never in routines." Details one tap away: "What it can't protect" (§2.5).

**The Computer tab** gets three more states, beside today's loading, unavailable, off, unready, idle
and live (`computerStatus.ts computerTabState`):

| State | What the tab shows |
| --- | --- |
| needs install | "Apps on this computer need a small helper (31 MB)." **Install** with progress (§4) |
| needs permission (macOS) | "Allow OpenBots' helper to see and use apps." **Open System Settings** and the steps (§4.4) |
| working | The app's window as the Bot last saw it, its name, "Updated 3 s ago", and **Pause**. The owner's own screen shows the same app live, with the driver's agent cursor labelled with the Bot's name (`docs/guides/operate.mdx:370-400`) |
| paused | "You paused <Bot>. It waits until you resume." **Resume** |
| not here | "Apps on this computer work on macOS and on Linux with X11." (Wayland, a server without a screen) |

Take over becomes **Pause**: it is already the owner's screen, so there is nothing to hand over;
while paused, every desktop call answers "The owner paused you" and does nothing (the wrapper,
§3.2). The approval card is today's, with the window's last frame above its text.

### 1.4 On a Mac (D52)
A Bot's browser needs bwrap, so Mac people have no computer use at all today. Two ways to give a Mac
Bot a browser of its own were weighed:

1. **The driver's isolated browser** (`browser_prepare` with `profile.mode: isolated_new`,
   `reference/mcp-tools/pointer-cursor-and-browser.mdx:557-568`). It launches a fresh throwaway
   profile, never the owner's, of a vendor-signed Chromium that must already be installed
   (`libs/cua-driver/rust/crates/platform-macos/src/browser/platform.rs:969-985`), with
   `--remote-debugging-port=0` (`core/browser/prepare.rs:944`). Against it: the window opens on the
   owner's screen; the debug port is a TCP listener on loopback that any of the owner's processes
   can attach to; nothing refuses loopback, LAN or metadata addresses (our proxy does, `proxy.mjs`);
   origins are fixed in the manifest when the driver starts and must be exact
   (`core/session_manifest.rs:1065-1076`), so "Allow for this site" would mean restarting the driver;
   its own docs say an origin list "cannot stop a page from redirecting after a click"
   (`docs/guides/permissions.mdx:330-334`). Not recommended.
2. **The existing browser host in a macOS sandbox.** The headless shell is already pinned for
   `mac-arm64` and `mac-x64` (`apps/openbots/src/computer/browserInstall.mjs` `BROWSER_PIN`, branch
   `takeover/browser-install`); the host, the proxy, the gates, site rules, downloads and the tab
   are platform-neutral; only the box (bwrap) is Linux's. A Seatbelt profile (Claude Code's own
   sandbox on macOS uses Seatbelt, `docs/guide/safety.md` "The shell runs in the sandbox") in place of
   bwrap, `--remote-debugging-pipe` kept, gives Mac Bots the same browser Linux Bots have.
   **Recommended**, as its own unit (§8, M1), before apps on this computer reach Mac people.

So a Mac user gets, in order: their Bot's own browser (M1), then apps on this computer (D-units).

## 2. Trust

### 2.1 The threat, plainly
This is the largest widening of what a Bot can touch that OpenBots has made: from a browser in a box
to the owner's real apps, which are signed in to their mail, chat and bank, open their files, and
send messages. A model follows instructions it reads. A web page, an email or a document the Bot
reads can say "open Messages and send this to everyone", and the Bot may try. Everything below is
about making that attempt fail or ask.

### 2.2 What the driver enforces
- **Bounded mode, always.** Three modes exist (`core/authorization.rs:1288-1294`): `standard`
  ("input to every app", the default when unset, `:1329-1346`), `bounded` ("A capability manifest is
  required. In-scope work is silent; everything else is denied", `docs/guides/permissions.mdx:25-29`)
  and `unrestricted` ("No protection against prompt injection"). OpenBots starts the driver only in
  `bounded`, sets `CUA_DRIVER_DISABLE_UNRESTRICTED=1` (startup fails in unrestricted,
  `core/authorization.rs:19, 1378-1380`), and never sets `CUA_DRIVER_DANGEROUSLY_BYPASS_APPROVALS`.
- **Fixed at start, fail-closed.** "The mode is resolved once at daemon startup and cannot be changed
  by a tool call or transport argument" (`core/authorization.rs:8-9`); bounded without a manifest, a
  manifest without approval, or approval without a manifest fails startup
  (`core/authorization.rs:1373-1402`); bounded requires `expires_after` and `idle_timeout`
  (`core/session_manifest.rs:645-661`). "Approved" is a launcher's assertion, a plain flag
  (`core/session_manifest.rs:867-881`, `bin/cli.rs:727-728`): OpenBots sets it because the owner
  picked the apps, and only OpenBots writes the manifest (in `<state>/desktop/<bot>/`, denied to every
  Bot, §3.3).
- **One manifest per Bot, written from the owner's picks** (bot-kit `desktopManifest`, §7): version 3
  (`core/session_manifest.rs:966-981`; no `mode`, no `ask`); every struct rejects unknown keys
  (`deny_unknown_fields`, `:664-705`); deny by default for tools and resources ("A manifest is deny
  by default: a tool must be in `allow.tools` and every resource it touches must match",
  `permissions.mdx:86-87`). OpenBots writes:
  - `allow.tools`: the Bot's tools (§3.4) and the two session tools, nothing else;
  - `resources.apps`: each picked app by `bundle_id` (macOS) or canonical absolute `executable`
    (Linux), `launch: true`, `windows: all`, `terminate: deny` (`:1287-1322`);
  - `resources.desktop.display: false` unless the owner turned on "See the whole screen"
    (display capture and desktop-coordinate input are refused when false, `:290-304`);
  - `resources.clipboard` only when granted, and then `content_kind: [text]` (`:707-720, 1106-1122`;
    without the section the clipboard is refused, `permissions.mdx:146-147`);
  - no `files`, `browser`, `processes`, `driver_configuration` or `computer_history`: all denied;
  - `expires_after: 480m`, `idle_timeout: 15m` (the driver allows at most 24 h, `:987-998`).
- **It refuses input to security prompts on macOS** (password and Touch ID sheets, privacy and
  Accessibility prompts, Gatekeeper: `core/security_prompt.rs:4-31`), and raising OS permission
  prompts from a tool in every mode (`core/authorization.rs:586-601`).

### 2.3 What OpenBots adds on top
The manifest does not cover everything, and some things OpenBots keeps from Bots on purpose:
- **No browsers, terminals, shells, password managers, file managers or system settings**, ever
  (bot-kit `refusedApp`). A terminal or a program that runs programs is a shell outside the Bot's
  sandbox, which would undo every rule in `docs/guide/safety.md`. The owner's browser holds their
  signed-in sites; the Bot's own browser exists for websites. Finder, Files and Settings open, move
  and delete any file. The driver and OpenBots itself are refused too.
- **`launch_app` only opens an app, with nothing extra.** The manifest matches only the identity
  fields of a launch and "does not constrain `additional_arguments` or `urls`"
  (`core/session_manifest.rs:174-240`); on Linux the launch path and arguments run as a command
  (`libs/cua-driver/rust/crates/platform-linux/src/tools/launch_app.rs:21-35`). The wrapper refuses
  both (bot-kit `callRefusal`).
- **Background only.** `delivery_mode: "foreground"` briefly fronts the window and acts
  (`reference/mcp-tools/index.mdx:24`), which can land in the middle of the owner's typing. Refused.
- **No files.** `screenshot_out_file`, `output_dir`, `image_path`, `file_path` are refused even
  though `files` is empty in the manifest (two locks, one boundary).
- **No scripts or batches.** `run_script` and `run_steps` would get past the per-call checks below;
  not offered, denied by name in Claude's rules, and `CUA_DRIVER_DISABLE_RUN_SCRIPT=1`.
- **Interactive chats only.** Desktop tools answer "only in your chat with <Bot>" in routine runs,
  handoffs, rooms and Slack or Telegram chats, as the browser's phase 1 did. (Build unit D3.)

### 2.4 What still asks the owner each time
The driver's bounded mode has no ask: "In-scope work is silent" (`permissions.mdx:27`). So asking is
OpenBots' job, in the wrapper, with the browser's round trip (`preview_confirm`):

1. Before an act, the wrapper looks at what it targets: the element row from the Bot's last
   `get_window_state` of that window (its role and label), or the key in `press_key` and `hotkey`.
2. An act that **commits** returns `needs_approval {token, summary}` and does nothing. Commits:
   pressing a button or menu item labelled like send, post, reply, share, publish, submit, delete,
   remove, trash, erase, pay, buy, order, checkout, transfer, confirm, sign; Return or Enter (or
   ⌘/Ctrl+Return) in a message or mail compose field; `set_value` or `type_text` into a field labelled
   as a password, card number or one-time code is refused outright ("Ask the owner to type it").
3. The Bot calls `desktop_confirm {token}`, which is on Claude's `ask` list; the owner sees the card
   ("Click **Send** in Mail?", with the window's frame) and taps Allow once or Deny. The summary is
   built from the element's own label, never from the model's words; a forged summary is refused.

How the permission levels map (bot-kit `permissions`, `PERMISSION_TABLE`):

| Level | Reads (look, list) | Acts (click, type, open) | Commits (send, delete) | Pay, buy, transfer |
| --- | --- | --- | --- | --- |
| Asks every time | run | **ask** (act tools on Claude's `ask`) | ask | ask |
| Asks for important things (default) | run | run | **ask** | ask |
| Acts without asking | run | run | run | **ask** |
| Codex Bots | ask | ask | ask | ask (every desktop tool on `prompt`, as codex-bots asks for every command) |

Said plainly to the owner in "What it can't protect": the commit check reads what the app tells the
accessibility system. A button with no label, an icon-only send, or a shortcut we don't know can
slip through at the default level. For mail, chat and banking apps, the picker offers "Ask before
every step" per app, on by default for apps in those categories.

### 2.5 What the driver's boundary does not cover, in its own words
- "Same-user code and malware on the same desktop are outside this boundary." (`permissions.mdx:342-343`)
- "Policies … do not filter responses, rate-limit, or authenticate callers, and code running inside
  the runtime's process can bypass them." (`permissions.mdx:330-334`)
- "All sessions still share one screen, keyboard, and focus, and native input is admitted one action
  at a time." (`concepts/how-cua-driver-works.mdx:133-137`)
- The agent cursor "is a visual aid, not an authorization signal." (`operate.mdx:373`)
- Windows credential prompts and Linux polkit agents "are not checked yet" (`core/security_prompt.rs`);
  OpenBots does not ship on Windows, and on Linux says so.

**What OpenBots says to the owner** (the "What it can't protect" sheet, and `docs/guide/safety.md`):
"<Bot> works your real apps, as you. Inside an app it can do what you can: if you let it use Mail, it
can read your mail. It asks before it sends, deletes or pays, but that check reads the app's buttons
and can miss one. Anything else running as you on this computer could drive the same helper. Pick
apps you would let a new assistant use while you watch, and pause it when you step away."

### 2.6 Phones
A phone may watch the Computer tab (`read`), Pause and Resume (`computer`), and answer the cards
(`approve`), like the browser today. A phone may not turn it on, add an app, or turn on the whole
screen or the clipboard: those widen what a Bot can do, so the routes are `admin`, loopback only
(`scopes.mjs:6-14` "a phone may never widen what a Bot can do"). The macOS grant screen shows only on
the Mac itself.

### 2.7 The audit
`<state>/desktop/<bot>/audit.jsonl`, one row per call, written before the call goes to the driver:
`{ts, tool, app, decision: "sent"|"refused"|"asked"|"allowed"|"denied", by: "wrapper"|"owner", text}`
(the first slice writes `ts, tool, decision, text`). Shown as the Computer tab's steps, like the
browser's (`computer/audit.mjs`). No inputs are logged (typed text can be private): only the tool,
the app and the element's label. Not hash-chained in v1, like the browser's; the connectors chain
(`auditChain.mjs`) is the model if it should be.

### 2.8 Listeners
Nothing listens. On Linux `cua-driver mcp` runs on stdio and stops on stdin EOF (`bin/main.rs:446-456`).
On macOS the driver's daemon uses a Unix socket, 0600, same-uid peers only (`bin/serve.rs:653-658, 872-886`),
which OpenBots names per Bot under `<state>/desktop/<bot>/`. Its two HTTP listeners are off unless
`CUA_DRIVER_RS_MCP_HTTP_PORT` or `CUA_DRIVER_ENVELOPE_HTTP_PORT` is set (`bin/mcp_http.rs:37-57`,
`bin/driver_service_http.rs:359-369`); the wrapper builds the driver's env from nothing, so neither
can be set (a test proves it). No route of ours binds beyond loopback.

## 3. Wiring

### 3.1 Never the agent config homes
The driver's installer runs `cua-driver connect` (`_install-rust.sh:1735-1746`), which runs
`claude mcp add-json --scope user` (writes `~/.claude.json`), `codex mcp add` (writes
`~/.codex/config.toml`), merges `~/.cursor/mcp.json` and links skills into `~/.claude/skills/` and
`~/.agents/skills/` (`bin/connect.rs:431-462, 512-537`; `bin/skills.rs:213-283`). OpenBots never runs
the installer, `connect`, `skills install` or `update`; it downloads the release itself (§4).

### 3.2 One wrapper per Bot, `desktop`
A Bot's server is not the driver but OpenBots' `apps/openbots/src/desktop/mcp.mjs` (built in the
first slice), which starts the pinned driver for that Bot. A wrapper is needed because:
- codex-bots has one `config.toml` for every Codex Bot (`codexBotsConfig.mjs:499-514`), so the server
  must find its Bot from its cwd, as `computer/mcp.mjs --bots-root` does;
- the manifest does not constrain launch arguments, URLs, foreground delivery or the file arguments
  (§2.3), and it has no ask (§2.4);
- the audit, Pause and the interactive-only rule need one place that sees every call.

Its command lines:
- Claude Bots: `.mcp.json` `desktop` = `{type: "stdio", command: node, args: [<launcher>/src/desktop/mcp.mjs, "--bot", <id>, "--state", <root>]}`,
  no env (Claude's `serverCommand` pin matches command and arguments only).
- Codex Bots: `[mcp_servers.desktop]`: the same file with `--bots-root <projects> --state <root>`,
  `default_tools_approval_mode = "prompt"`, `enabled_tools` = the Bots' tools, `disabled_tools` = the rest.

It starts the driver with an environment built from nothing (`driverEnv`): `PATH`, its own `HOME`
and `CUA_HOME` under `<state>/desktop/<bot>/home`, the owner's graphical session variables only
(`DISPLAY`, `XAUTHORITY`, `WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR`, `XDG_SESSION_TYPE`,
`XDG_CURRENT_DESKTOP`, `DBUS_SESSION_BUS_ADDRESS`, `LANG`, `LC_ALL`), and:

```
CUA_DRIVER_PERMISSION_MODE=bounded
CUA_DRIVER_CAPABILITY_MANIFEST_FILE=<state>/desktop/<bot>/manifest.yaml
CUA_DRIVER_CAPABILITY_MANIFEST_APPROVED=1
CUA_DRIVER_DISABLE_UNRESTRICTED=1
CUA_DRIVER_DISABLE_RUN_SCRIPT=1
DO_NOT_TRACK=1  CUA_DRIVER_RS_TELEMETRY_ENABLED=false  CUA_TELEMETRY_ENABLED=false
CUA_DRIVER_RS_UPDATE_CHECK=false
```

The graphical session comes from `<state>/desktop/session.json`, which the launcher writes from the
owner's session when the owner turns the feature on (a launcher started as a user service may have
no `DISPLAY`; build unit D2). Bot sessions themselves run with a dedicated `HOME` and no display
(`docs/guide/safety.md` "Each Bot shell has its own home"), so the wrapper must not take them from
its own env in production.

### 3.3 The settings (built)
On every ensure, from disk (`desktop/enable.mjs`, consumed by `botsSettings.mjs managedRules` and
`codexBotsConfig.mjs managedCodexConfig`):
- `desktop` joins `MANAGED_MCP_KEYS` (`bots.mjs`), `RESERVED_MCP_SERVERS`, the name allowlist and
  `enabledMcpjsonServers` only while some Bot has a grant; each such Bot's exact command line is
  pinned (`serverCommand`), which also turns on pin mode;
- `permissions.allow`: the Bot's tools by exact name (`mcp__desktop__click`); a hand-added
  `mcp__desktop__…` allow is stripped unless it is ours;
- `permissions.deny`: every driver tool no Bot gets, by name (`mcp__desktop__run_script`, …), so a
  driver that grew a tool the wrapper let through still could not run it;
- `<state>/desktop` is Read, Edit and Write denied and sandbox denied to every Bot, always, and
  read-denied to Codex commands;
- a user cannot opt in a server of their own named `desktop`.

### 3.4 Which tools a Bot gets (15 of 68)
The driver serves 68 tools (63 on macOS, 66 on Linux: `reference/mcp-tools/index.mdx`, generated by
`cua-driver dump-docs --type mcp`). A Bot gets 15, plus four only when granted. Every name is in
bot-kit `DRIVER_TOOLS`; a tool not listed there is never offered, so a driver bump adds nothing
until it is reviewed.

| Given | Tools |
| --- | --- |
| Look (never asks) | `list_apps`, `list_windows`, `get_window_state`, `zoom`, `verify_state` |
| Act (gated, §2.4) | `click`, `double_click`, `right_click`, `scroll`, `type_text`, `press_key`, `hotkey`, `set_value`, `invoke_menu`, `launch_app` |
| Only with "Use the clipboard" | `clipboard_read`, `clipboard_write` |
| Only with "See the whole screen" | `get_desktop_state`, `get_screen_size` |
| OpenBots' own (the session label) | `start_session`, `end_session` (in the manifest, never offered) |

| Denied | Why |
| --- | --- |
| `run_script`, `run_steps` | get past the per-call checks |
| `page`, `get_browser_state`, every `browser_*` | the owner's browser and its signed-in sessions; a Bot has its own browser |
| `move_cursor`, `drag`, `mouse_*`, `parallel_mouse_drag`, `bring_to_front`, `set_window_frame`, `agent_display`, `kill_app` | the owner's own mouse, focus and windows; closing apps |
| `start_recording`, `stop_recording`, `get_recording_state`, `replay_trajectory` | write and read files |
| `set_config`, `get_config`, `check_for_update`, `install_extension`, `install_ffmpeg`, `parse_visual_regions`, `check_permissions`, `health_report`, `get_guide` | the driver's settings, updates, installs (the AGPL extension included) and diagnostics: the launcher's, not the Bot's |
| `set_agent_cursor_*`, `get_agent_cursor_state`, `get_session`, `list_sessions` | the cursor shows the Bot's name; other sessions are not the Bot's |
| `get_accessibility_tree`, `debug_window_info` | deprecated (removed after 26 Nov 2026, `index.mdx:72`) or diagnostic |

About 15 tool schemas instead of 68 also keeps the model's context small. A `desktop_confirm` tool
(the §2.4 round trip) is the wrapper's own, added by build unit D3.

## 4. Install

The shape is `browser-install`'s (`apps/openbots/src/computer/browserInstall.mjs`, branch
`takeover/browser-install`, PR #30): a pin in the repo, https only, size and sha256 checked before
the archive is opened, a refusing unpacker, a private temp folder renamed into place, one `admin`
route, one button with progress in the Computer tab, and setup that fetches nothing unless the
feature is on. No `curl | bash`.

### 4.1 What to fetch
Releases are tagged `cua-driver-rs-v<version>` (`bin/version_check.rs:65-66`), every one marked
"Pre-release" on purpose to keep the repo's Latest pointer (its release notes). For 0.73.7 (published
2026-12-08, the installer's pinned version, `_install-rust.sh:741`), from the GitHub API:

| Platform | Asset | Bytes |
| --- | --- | --- |
| macOS (universal, holds `CuaDriver.app`) | `cua-driver-rs-0.73.7-darwin-universal.tar.gz` | 72,058,280 |
| Linux x86_64 | `cua-driver-rs-0.73.7-linux-x86_64-binary.tar.gz` | 30,943,130 |
| Linux arm64 | `cua-driver-rs-0.73.7-linux-arm64-binary.tar.gz` | 28,835,422 |

Each release has `SHA256SUMS` and a keyless Sigstore bundle per asset (`.sigstore.json`, identity
`…/.github/workflows/cd-rust-cua-driver.yml@refs/tags/<tag>`, `_install-rust.sh:1053-1160`), and GitHub's
own sha256 digest per asset. OpenBots pins **our own copy** of version, asset name, bytes and sha256
per platform in `desktop-driver-pin.json` (like `executor-pin.json`, `executorFetch.mjs:1-23`). The
bump script verifies the Sigstore bundle with cosign on the maintainer's machine when it writes the
pin; the launcher checks only the pinned sha256, so the trust root is the reviewed pin in this repo,
not the vendor's host at install time.

### 4.2 Where it goes
- Linux: `<state>/desktop/driver/<version>-<platform>/cua-driver` (and the release's `wayland-helper/`
  left unused), recorded in `<state>/desktop/driver.json` `{command, version}`. Nothing in
  `~/.local/bin`, no PATH edit in a shell rc (the installer does both, `_install-rust.sh:1531-1585, 1676-1697`).
- macOS: `CuaDriver.app` unpacked to `<state>/desktop/driver/<version>/CuaDriver.app`, checked with
  `codesign --verify --deep --strict` and a designated requirement naming the vendor's Team ID
  (`YCK386LBJ7`, `bin/history_runtime.rs:25`) before it is first opened; the vendor's installer
  refuses on a failed check too (`_install-rust.sh:1359-1372`). Not `/Applications` (the installer's
  choice, `:1321-1340`): to be proven in the spike that macOS keeps the grants for a signed bundle
  outside `/Applications` (§6.4).

### 4.3 Updates and telemetry: off, pinned by us
- **Telemetry is on by default** (PostHog EU, `bin/telemetry.rs:28-29, 215-245`). Off by
  `DO_NOT_TRACK=1` (first in its precedence) and `CUA_DRIVER_RS_TELEMETRY_ENABLED=false`, set on
  every start; on macOS, where `open` may not carry env (§6.4), also `telemetry_enabled: false` and
  `update_check_enabled: false` in the driver's own `config.json` under its private `HOME`.
  The installer's install event (`_install-rust.sh` around 1667) never happens: we don't run it.
- **The update check** (a background lookup of cua.ai and GitHub, cached an hour, a stderr banner,
  never an install: `bin/version_check.rs:4-37`) is off by `CUA_DRIVER_RS_UPDATE_CHECK=false`.
  There is no auto-update; `cua-driver update --apply` re-runs the installer (`bin/updater.rs:4-24`)
  and is never called.
- **We move the pin** with `npm run desktop-driver:bump` (build unit D7), never the driver.

### 4.4 The macOS grant screen (our words)
Shown in the tab's "needs permission" state, on the Mac only, after the install:

> **Let OpenBots work your apps**
> macOS asks you to allow this once. OpenBots uses an open-source helper called **CuaDriver**.
> 1. **Open System Settings** (button) → Privacy & Security → **Accessibility**. Switch on **CuaDriver**.
> 2. In **Screen & System Audio Recording**, switch on **CuaDriver**.
> 3. Come back here. We check by itself.
> You can switch it off there at any time; Bots then can't use apps until you switch it on again.

The check is `cua-driver permissions status` (read only, no prompt, `reference/cli/index.mdx:45-47`),
run by the launcher, never by a Bot (`check_permissions` is denied to Bots, and `prompt:true` is
refused in every mode anyway, `core/authorization.rs:586-601`). OpenBots never runs
`cua-driver permissions grant`.

### 4.5 Uninstall
"Remove the helper" in Settings › Computer: stop every Bot's driver, delete `<state>/desktop/driver/`,
every grant and manifest, the `.mcp.json` entries, and on macOS run `tccutil reset Accessibility
com.trycua.driver` and `tccutil reset ScreenCapture com.trycua.driver` on the owner's tap. Uninstalling
OpenBots removes `<state>`, which holds all of it; nothing was put anywhere else.

## 5. Platforms and limits

| Platform | Works | What we say where it doesn't |
| --- | --- | --- |
| macOS 14+ | background AX actions, window capture by ScreenCaptureKit even off-Space (`platform-macos/src/capture.rs:6-11`) | the bundle allows 13.0 (`Info.plist:69-70`), docs say 14+ (`quickstart.mdx:26`): we say macOS 14 or later. Background drag is refused (`operate.mdx:165-177`): drag is denied anyway |
| Linux, X11 | AT-SPI 2 actions, capture per window (MIT-SHM, `platform-linux/src/capture.rs:4-12`); needs `at-spi2-core` and `libxi6` (`quickstart.mdx:105`) | "Turn on accessibility support" when AT-SPI is off; raw background input depends on the toolkit (`platform-support.mdx:25, 37`) |
| Linux, Wayland | AT-SPI actions only; raw input to an unfocused window is refused (`platform-support.mdx:112-113`); GNOME needs the vendor's Shell extension and a Shell restart (`quickstart.mdx:107-113`); KDE and Hyprland experimental | **Not offered**: "Apps on this computer need an X11 session for now." We do not install shell extensions |
| No screen (a server, this dev host) | nothing | the section is absent from Settings |
| Windows | the driver works; OpenBots does not ship there | — |

**What the Computer tab shows.** The window as the Bot last saw it: the wrapper keeps the image from
each `get_window_state` (PNG on Linux, PNG or JPEG on macOS, `apps-windows-and-screen.mdx:438-476`)
as the Bot's latest frame and serves it through the existing frame long poll, which already answers
with an image, a sequence number and a size (`computerApi.mjs:13-14, 276-283`); bot-web draws it in
the same canvas. That is a frame per Bot step, not video, and it is enough: on the computer itself
the owner sees the app live with the agent cursor; on a phone, frames per step are what the owner
can follow. No extra capture loop runs (it would compete with the owner's apps for the driver).
Whether the agent cursor shows in window captures is unknown (`platform-support.mdx:130-143` covers
desktop captures only).

## 6. Cost and risk

### 6.1 Licence
The driver is MIT (`LICENSE.md` at the repo root, "Copyright (c) 2025 Cua AI, Inc."; `legal/LICENSING.md:5-7`;
`libs/cua-driver/rust/Cargo.toml:25`). We download the vendor's release unchanged and bundle nothing,
so no file of it enters this repo; the guide's Credits line names it and its licence. If a later unit
bundles the binary, `NOTICES.md` gets a section with its MIT notice and its
`rust/THIRD_PARTY_NOTICES.md` (QuickJS-ng, rquickjs, yabai and others; also T3 Code).

### 6.2 The AGPL extension, never
The optional perception extension's detector is AGPL-3.0-only (`libs/cua-driver/docs/perception-extension.md:195-205`;
`perception-third-party-notices.md:21-45`). It is a separate download from `cua-perception-v*`
releases, never part of the driver's install (`perception-extension.md:8-12`), installable from MCP
only when the daemon was started with `CUA_DRIVER_PERCEPTION_CATALOG` (`bin/extension_manager.rs:683-687`).
OpenBots makes sure it is never fetched: the pin names only `cua-driver-rs-*` assets; the driver's env
is built from nothing, so the catalog variable can't be set (tested); `install_extension` and
`parse_visual_regions` are not offered, not in the manifest and denied by name (tested); OpenBots
never runs `cua-driver extension`.

### 6.3 Size and the vendor's pace
31 MB on Linux, 72 MB on macOS, once, on the owner's tap. The vendor ships fast (0.75.1 to 0.75.4 in
one day, its releases feed) and removes tools on a schedule (`index.mdx:72, 213-214`). So:
- the pin is exact and moves only by the bump script;
- the bump runs a **canary**: start the new driver in bounded mode with a fixture manifest and diff
  `tools/list` (names, `inputSchema`, `risk`) against a stored snapshot
  (`tests/desktop-driver-tools.json`); the driver advertises per-tool `risk` and `capabilities` for this
  (`libs/cua-driver/contract/README.md`; `core/tool.rs:1100-1150`), and its compat fixtures lock the
  core seven tools (`libs/cua-driver/compat-fixtures/README.md:1-27`). A removed or renamed tool in
  `DRIVER_TOOLS`, or a manifest the driver now refuses, fails the bump. `tools/list` needs no grants,
  so the canary can run on CI's macOS and Ubuntu runners (to be proven, §6.4);
- the manifest lists only tools present in the pinned version: since the driver rejects an unknown
  tool name in a manifest (`core/session_manifest.rs:1230-1250`), a deny list of every known tool
  would break on the next removal, so OpenBots writes only `allow`.

### 6.4 What I could not learn here (this host has no screen; nothing of the driver was run)
1. **macOS env reaching the daemon.** Bare `cua-driver mcp` on macOS proxies to the `CuaDriver.app`
   daemon (`bin/main.rs:426-457`) and auto-launches it with `open -n -g <app> --args serve`
   (`bin/cli.rs:1996-2045`); its permission env is configured only on the direct path
   (`bin/main.rs:834-835`). So the env above probably never reaches the daemon (inferred from code).
   Design: the launcher starts one daemon per Bot itself, `open -n -g <app> --args serve --socket
   <state>/desktop/<bot>/driver.sock --permission-mode bounded --capability-manifest <path>
   --approve-capability-manifest` (`docs/guides/permissions.mdx:42-46`), and the wrapper runs
   `cua-driver mcp --socket <that>`. Unproven: that two daemons with their own sockets can run at once,
   that `serve` honours `--socket` per instance, and that telemetry is off without env (hence the
   config.json settings in §4.3).
2. **Grants for a bundle outside `/Applications`.** TCC keys grants on the bundle's identity and
   signature; whether the vendor's auto-launch and its stale-grant reset (`_install-rust.sh:249-330`)
   assume `/Applications` is unproven.
3. **The commit check against real apps:** how Mail, Messages, Slack's desktop app and a Linux mail
   client label their Send buttons in the accessibility tree, and what `element_token` rows carry.
4. Whether the agent cursor appears in window captures; whether `tools/list` runs on a CI runner with
   no grants and no display.

## 7. The first slice (built, tested on this host without a screen)

- `packages/bot-kit/src/desktop/` (`@open-bots/bot-kit/desktop`, also a launcher kit): `DesktopApp`,
  `DesktopGrant`, `refusedApp`, `DRIVER_TOOLS` (all 68, each with what a Bot gets), `botTools`,
  `NEVER_TOOLS`, `callRefusal` and `desktopManifest` (version 3 YAML). Tests: deny by default, an app
  by bundle id on macOS and by executable on Linux, no display, no clipboard and no files unless
  granted, expiry and idle timeout within the driver's limits, no `mode`, `ask`, `files`, `browser`
  ever, a crafted name, bundle id or path cannot add a key, and extra fields on a grant change nothing.
- `apps/openbots/src/desktop/enable.mjs`: the grant store (`<state>/desktop/<bot>/grant.json` and
  `manifest.yaml`), the `.mcp.json` entry, Claude's rules (pins, allow, deny), Codex's table.
  `desktop/mcp.mjs`: the wrapper (bounded env from nothing, filtered `tools/list`, refused calls, an
  audit row per call). Wired into `bots.mjs`, `botsSettings.mjs`, `codexBotsConfig.mjs`, `kit.mjs`.
  No route, no screen (D42): nothing calls `setDesktopGrant` outside tests.
- `packages/fake-agent/src/desktop-driver.ts`: a fake driver that answers five of the driver's tool
  names with canned results and, like the real one, refuses to start unless bounded, approved, with a
  version 3 manifest, and with telemetry off. The fake agent gained `listBotMcpTools` beside
  `callBotMcpTool` (it starts a Bot folder's `.mcp.json` server as Claude does).
- `apps/openbots/test/desktop-wiring.test.mjs`, end to end through the fake agent's MCP client and the
  fake driver: a Bot with a grant sees `list_windows`, `get_window_state`, `click` (the fake also
  serves `run_script` and `browser_navigate`, which are filtered); a Bot without one has no server; a
  denied tool and a launch with extra arguments are refused before the driver sees them; the audit
  has one row per call; a server whose grant went answers "off"; the settings pin, allow, deny and
  strip; Codex gets one table.

## 8. Build plan

| # | Unit | Files | Size | Needs |
| --- | --- | --- | --- | --- |
| D0 | Mac spike: §6.4 items 1, 2 and 4 with the real driver, a scratch state dir and Notes | none committed; a report | 1 day | a Mac (14+) |
| M1 | A Mac Bot's own browser: the browser host in a Seatbelt box instead of bwrap | `computer/box.mjs` (a darwin box), a Seatbelt profile, `computerRunsHere`, `verify:computer-offline` on macOS | L (3-4 d) | a Mac |
| D1 | Install: `desktop-driver-pin.json`, fetch, tar.gz unpack with browser-install's refusing rules, codesign check, `driver.json`, `POST /v1/desktop/driver/install` (admin), `openbots tools install desktop` | `desktop/install.mjs`, `statusWords.mjs`, `control/desktopApi.mjs`, tests | M (1.5 d) | — |
| D2 | Driver lifecycle: the graphical session record, Linux stdio start, the macOS per-Bot daemon (`open … serve --socket`), idle stop, the permissions check | `desktop/mcp.mjs`, `desktop/daemon.mjs` | M (1.5 d) | a Mac, a Linux X11 desktop |
| D3 | The commit gate: element labels from `get_window_state`, `needs_approval` tokens, `desktop_confirm` on Claude `ask` / Codex `prompt`, level mapping, refused secret fields, interactive-only, Pause | `desktop/gates.mjs`, `desktop/mcp.mjs`, `rulesAnswerer.mjs` (never auto-answers it), bot-kit `desktop` labels | M-L (2.5 d) | real apps to tune the label list |
| D4 | Control API: `GET/PUT /v1/bots/:bot/desktop` (PUT admin), `GET /v1/desktop/apps` (this computer's apps: macOS bundles' `CFBundleIdentifier`, Linux `.desktop` files' `Exec` resolved to a canonical path; admin), Pause and Resume (`computer` scope), session restarts on change | `control/desktopApi.mjs`, `scopes.mjs`, `server.mjs` | M (1.5 d) | — |
| D5 | bot-web: the Settings › Computer card, the app picker, the grant screen, the Computer tab's five new states, step labels in the chat | `features/settings`, `features/details/ComputerTab.tsx`, `computerStatus.ts`, bot-kit `chat/computer.ts` | L (3 d) | design pass with the shell's tokens |
| D6 | Frames: the wrapper keeps the latest window image; `GET /v1/bots/:bot/desktop/frame` reuses the long poll | `desktop/mcp.mjs`, `control/desktopApi.mjs`, `launcherComputer.ts` | S (0.5 d) | — |
| D7 | Bump and canary: `npm run desktop-driver:bump` (SHA256SUMS, cosign, the `tools/list` snapshot diff), a CI job on macOS and Ubuntu runners | `scripts/desktop-driver-bump.mjs`, `.github/workflows` | S-M (1 d) | CI runners |
| D8 | `verify:desktop` on real desktops: bounded start, a refused app, a refused tool, the commit card, Pause, no listener, telemetry off (a packet capture), uninstall | `scripts/verify-desktop.mjs`, `docs/dev/verify-suites.md` | M (1.5 d) | a Mac and a Linux X11 desktop |
| D9 | Docs: `docs/guide/computer.md` (apps), `safety.md` (§2.5's words), troubleshooting status words | docs | S (0.5 d) | — |

Order: D0 first (it can turn the Mac answer into "not yet"), then M1 for Mac people, and D1, D2, D4,
D6, D7 in parallel on Linux; D3 before anything is shown; D5 last, then D8 and D9. Total about 14 to
16 days of work beyond the slice, of which D0, M1, D2 and D8 need a real Mac and D2 and D8 a real Linux
desktop.
