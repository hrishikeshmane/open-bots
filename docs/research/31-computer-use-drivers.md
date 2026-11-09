# Computer-use drivers for OpenBots: vercel-labs/agent-desktop vs Cua Driver

*Research date: 2026-11-08. Read-only research. Both repos were shallow-cloned into
`/tmp/cu-research/{agent-desktop,cua}/repo` and only read and grepped. Nothing was installed,
built or run. Pins: agent-desktop `b43ac4f`, trycua/cua `609e5f7`.*
*Tags: **[C]** confirmed in source, docs or GitHub API; **[I]** inferred.*

## 0. The answer first

| | agent-desktop (Vercel Labs) | Cua Driver (trycua) |
|---|---|---|
| **Verdict** | **Skip for now** (watch). It has no policy layer: any app, raw xy input and the clipboard are open, and the TCC grant goes to the launching app, so Bot shells could inherit it | **Spike** (S, about 3 days) for "computer use on your own Mac". Its `bounded` mode is an allowlist by bundle id, set at launch. The grants belong to its own signed app. Per-Bot daemons fit our launcher model |
| E1 browser on the Mac | No (it has no browser route) | No. Its isolated Chromium has no network confinement, so it still reaches loopback, LAN and IMDS. Keep our Seatbelt-boxed Chromium (option a) |
| E2 chat forms | No | No (this belongs on E1's gates) |
| Computer use on your own Mac | Possible only if we write the whole gate layer ourselves | **Best fit**: a per-Bot bounded daemon, owner-approved apps, and `desktop.display: false` |
| Mac apps as tools (Messages, Mail, Notes, Reminders, Calendar) | Fallback only | Fallback only. Primary: structured MCP servers (AppleScript/JXA, EventKit, `chat.db`) through Executor's MCP import |

Claude Code's own `computer-use` MCP is **not usable by Bots**. It needs an interactive session,
not `-p` or the SDK, and a claude.ai Pro, Max or Ultra login
([code.claude.com/docs/en/computer-use](https://code.claude.com/docs/en/computer-use)) [C].
Codex Bots wouldn't have it either.

## 1. What each tool is

| | agent-desktop | Cua Driver |
|---|---|---|
| Repo | github.com/vercel-labs/agent-desktop | github.com/trycua/cua, `libs/cua-driver` |
| License | Apache-2.0 (GitHub API) [C] | MIT. The optional `cua-perception` extension is **AGPL-3.0** (OmniParser), so don't install it (`libs/cua-driver/README.md`, "Optional visual perception") [C] |
| Language | Rust. npm and brew wrappers ship native binaries (README "Install") [C] | Rust daemon and crates (`libs/cua-driver/rust/crates/*`). Python and TS SDKs over UniFFI. On macOS it runs as a signed `CuaDriver.app` [C] |
| Maturity | Created 2026-02-19; 19.6k stars, 1.46k forks, 204 open issues. v1.0.0 on 2026-10-28, v1.2.0 on 2026-11-05 (about weekly). Mostly one maintainer: `lahfir` 230 commits, `ctate` 15 (GitHub API) [C] | Monorepo created 2025-01-31; 32k stars, 1,408 open issues. `cua-driver-rs` ships several releases a day (v0.40.1 to **v0.44.0** between Nov 6 and Nov 8), still pre-1.0. Company-backed (Cua AI, Inc.); top contributors `f-trycua` 2,149 and `ddupont808` 1,175 (GitHub API) [C] |
| Platforms | macOS 13+, Windows 10 1809+, Linux **Ubuntu 24.04+** X11/Wayland (README "Platform support") [C] | macOS 14+, Windows, Linux x86_64 X11 and some Wayland compositors (`docs/.../concepts/platform-support.mdx`) [C] |
| How an agent drives it | CLI (one JSON envelope per command), a C FFI, and since v1.2.0 `agent-desktop mcp`: stdio MCP with every CLI command as a `desktop_*` tool (README L118, CHANGELOG 1.2.0) [C] | Stdio MCP via `cua-driver mcp`, or `cua-driver call` for the CLI, or the SDK. On macOS, `mcp` proxies to the CuaDriver.app daemon over a Unix socket (`how-cua-driver-works.mdx`, "Processes and sessions") [C] |
| How it sees | **Accessibility tree only** by default: AX on macOS, UIA on Windows, AT-SPI on Linux. Every element gets a ref scoped to its snapshot. `screenshot` is opt-in (README "How it works") [C] | **Tree plus a screenshot in one call** (`get_window_state`). There are also CDP `browser_*` tools for Chromium and Electron. Its action ladder runs element, then pixel, then page, then foreground [C] |
| Whose desktop | The **real logged-in session**. It is headless by default: AX actions don't move the pointer or take focus (README L70). `--headed` allows physical input [C] | The **real logged-in session**, background-first, with its own agent cursor overlay. To reach a VM, you run the driver *inside* the VM (Lume) and carry MCP over SSH (`guides/vms-and-remote.mdx`) [C] |
| Telemetry | Nothing found in the CLI or crates. The only hits are a docs site and an internal AX "child_read_telemetry" (no network) [I] | **On by default**: PostHog EU, content-free. Turn it off with `CUA_DRIVER_RS_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1`. An update check runs separately, controlled by `CUA_DRIVER_RS_UPDATE_CHECK=false` (`guides/operate.mdx` L569-590). Lume telemetry is on by default too (`libs/lume/README.md`) [C] |

## 2. Security fit

| Question | agent-desktop | Cua Driver |
|---|---|---|
| Confine to one app or window | **No built-in allowlist.** `--app` and `--window-id` are targeting arguments, not policy. Raw `mouse-click --xy`, `press` and `clipboard-*` take no app (`src/command_policy/mod.rs` only maps commands to TCC needs). We'd have to put a filtering MCP proxy in front of it [C] | **Yes.** `--permission-mode bounded` with a capability manifest is deny-by-default. `resources.apps[].bundle_id`, `windows`, `launch` and `terminate: driver_launched` restrict apps. `desktop.display: false` blocks full-screen capture and screen-coordinate input. `expires_after` and `idle_timeout` are required. The mode is fixed at launch, and "an agent cannot widen them" (`guides/permissions.mdx` L1-130). YAML or Rego policies can add argument constraints such as `type_text.max_length` and a `launch_app` bundle allowlist [C] |
| Which process gets the TCC grant | "Accessibility permission for **the app that launches agent-desktop** (Terminal, iTerm2, … Codex)" (`skills/agent-desktop-macos/SKILL.md` L23). "The grant belongs to the launching app" (`references/troubleshooting.md` L9). Screen Recording is needed only for screenshots [C]. For us that would be OpenBots.app, T3 or Terminal, so every child, including Bot sessions and their shells, would run under an Accessibility-granted responsible process [I] | Accessibility and Screen Recording belong to **`CuaDriver.app` (`com.trycua.driver`)**, "not to whatever terminal spawned" it (`how-cua-driver-works.mdx` L118). Tahoe also asks for Automation (System Events) and a direct-capture grant (`vms-and-remote.mdx`) [C]. Bot shells don't inherit them [I] |
| Who can call it | Anyone who can exec the binary: each call is its own process [C] | The daemon socket is `~/Library/Caches/cua-driver/cua-driver.sock` (`cua-driver/src/serve.rs` L20). The only check is that the peer has the same uid (`serve.rs` L801-810). "Same-user code and malware on the same desktop are outside this boundary" (`permissions.mdx` L281) [C]. So we need a per-Bot socket under `<state>/computer/<bot>/` that Bot sessions can't read. Claude's macOS Seatbelt blocks non-proxy connections by default, so a Bot's Bash probably can't connect anyway; the spike must measure this [I] |
| Reach the signed-in browser | No browser route. Through AX it can read and click in the user's Safari or Chrome windows if those apps are targeted [I] | It attaches to a logged-in Chrome or Edge profile only with `--grant existing-profile` or a manifest `kind: existing_profile`. "A tool argument or MCP approval cannot grant it" (`guides/browsers.mdx`). Its own warning: "loopback is not authentication: other processes running as the same user can reach an open endpoint" (L112). It leaves Chrome's remote-debugging switch on after the session ends [C] |
| Reach files, keychain or passwords | Through any app it can drive: Finder, Keychain Access, Passwords, 1Password [I]. It hides secure fields from observation (`CONCEPTS.md` "Secure Field"; `crates/core/src/tree/state.rs`) [C] | The same apps, if the manifest lists them. Its file tools are limited to manifest `files.read` and `files.write` roots. Its `run_script` is QuickJS with no fs, network or process access (`reference/mcp-tools/batch-recording-and-settings.mdx` L43) [C]. Screenshots go to the model unredacted [C] |
| Reach loopback (T3 3773/3774, launcher 4773/4779, Executor 4312) | Not directly. Indirectly yes: by driving any browser or terminal app on the desktop [I] | Its driver-owned "isolated" Chromium has **no proxy or netns option** (`browser_prepare` takes only a profile mode; `reference/mcp-tools/pointer-cursor-and-browser.mdx` L539-556), so pages can fetch `127.0.0.1:4312`. An origin allowlist "cannot stop a page from redirecting after a click" (`permissions.mdx` L272) [C]. That is the same flaw that got T3's tabs denied (`botsSettings.mjs` T3_DENIED_TOOLS comment) |
| Separate macOS user | Possible in principle, since TCC is per user. But the driven apps need a live GUI session for that user (fast user switching), and capturing a background session is unproven [I] | Same, and the daemon has to run in that user's session [I] |
| VM | It would have to be installed inside a guest. There is no remote story [I] | **Documented**: Lume on Apple Silicon (macOS 13+, 50 GB disk and 8 GB RAM per guest, at most **two macOS guests** by Apple's limit; `docs/.../lume/index.mdx` L23-28, `quickstart.mdx` L11-12). Run `cua-driver` in the guest and reach it as `ssh … cua-driver mcp` (`vms-and-remote.mdx`). Networking is NAT by default, or bridged (`lume/reference/cli.mdx` L108) [C]. Host services bound only to 127.0.0.1 shouldn't be reachable from NAT, but LAN services would be [I] |
| Virtual display (Linux) | Needs a real X11 or Wayland session with AT-SPI (README) [C] | Cua's own sandbox images (Xvfb, XFCE, AT-SPI; `libs/xfce`, `libs/kasm`) bundle the tools. That matches research 24's later "container desktop" step [C] |

**A safe default, if we adopt Cua.**
- Computer use is off per Bot.
- When it's on, the launcher starts **one bounded daemon per Bot**: `open -n -g /Applications/CuaDriver.app --args serve --socket <state>/computer/<bot>/cua.sock --permission-mode bounded --capability-manifest <generated> --approve-capability-manifest` (`permissions.mdx`, `operate.mdx`) [C].
- The manifest lists only apps the owner approved for that Bot.
- `desktop.display: false`.
- No `clipboard_read` or `clipboard_write`, no `browser_*` tools, no `existing_profile`.
- `terminate: driver_launched`.
- 30-minute idle timeout.
- Telemetry and update checks are off in the environment.
- Some apps can never be listed, enforced by us when we generate the manifest:
  - terminals and IDEs;
  - T3, OpenBots and Executor;
  - all browsers (E1 is the browser);
  - Finder, System Settings, Keychain Access, Passwords, password managers;
  - CuaDriver itself.

  These mirror the warning tiers in Claude's own computer-use docs.
- Bot sessions are read-denied the socket's directory.
- A new app means `needs_approval`, then an owner card, then a daemon restart with a wider manifest (the mode can't change at runtime).

## 3. Fit per row

| Row | agent-desktop | Cua Driver | Alternatives already on the table | Pick |
|---|---|---|---|---|
| **E1** browser on the Mac | No browser tools | The browser tools are good (CDP refs, trusted background input). But the driver-owned Chromium isn't network-boxed, so loopback, LAN and IMDS stay open | (a) a **Seatbelt-boxed Chromium with our proxy denylist** reuses `computer/proxy.mjs`, `box.mjs` and `gates.mjs`; (b) T3's incognito server browser behind the proxy still has the loopback problem (research 24 §1, §4) | **Neither.** Build (a) |
| **E2** chat forms that fill the page | n/a | n/a | It's ours, on E1's host gates (secret fields refused, cards built from CDP facts) | **Neither** |
| **E3** signed-in browsing (for reference) | n/a | `existing_profile` exposes the whole profile and leaves Chrome's debugging switch on | T3 `browserImport` copies cookies for one site into the Bot's own profile, which is tighter | **Neither** |
| **Computer use on your own Mac** | Works technically, and the AX-only design is token-cheap. With no policy, we'd write the app gate, raw-input gate and clipboard gate ourselves, and the TCC grant leaks to the launching tree | Bounded manifest, its own TCC identity, per-call window targets, background delivery (the user keeps their mouse), an agent cursor, recordings for the Computer page | Claude's built-in `computer-use` is interactive-only (above) | **Cua (spike)** |
| **Mac apps as tools** | AX can read Notes or Mail UI, but it's brittle and slow | Same, via bounded AX; Notes and Mail have usable trees [I] | Structured MCP servers (AppleScript/JXA for Mail drafts, Notes, Messages send; EventKit for Calendar and Reminders; `chat.db` for reading Messages, which needs Full Disk Access), added through Executor's MCP import (research 30 §8) | **Neither as primary.** Cua is the fallback for apps with no scripting interface |

## 4. Integration sketch (Cua)

| Piece | How | Reuse |
|---|---|---|
| Daemon | A launcher-managed sidecar, one per Bot with Computer on. Spawned and killed like the per-Bot Chromium host. Gets an env with telemetry and updates off | `computer/host.mjs` lifecycle, `computer/enable.mjs` |
| Bot tools | `.mcp.json` entry `cua-driver mcp --socket <state>/computer/<bot>/cua.sock` (Claude), or the Codex config.toml equivalent. Allow a tool subset: `list_apps`, `list_windows`, `launch_app`, `get_window_state`, `click`, `type_text`, `press_key`, `hotkey`, `scroll`, `set_value`, `verify_state`, `invoke_menu`, `start_session`/`end_session`. Deny the clipboard, `browser_*`, `run_script` (at first), `set_config`, `install_*`, `check_for_update` | `computer/mcp.mjs` pattern, `botsSettings.mjs` allow/deny lists, `codexBotsConfig.mjs` |
| Approval | Bounded denial (`bounded_resource_outside_manifest`) becomes our `needs_approval` card ("Let Researcher use Notes?"). On approval the launcher regenerates the manifest and restarts the daemon | `preview_confirm`-style card from research 24 |
| Viewer | Screenshots from `get_window_state` plus `start_recording`, fed into the existing `ComputerPage.tsx` through a launcher relay. Take over works naturally, because it's the owner's own Mac | `t3-adapter` `ComputerStream*` types |
| Install | The owner installs CuaDriver.app (signed) and grants TCC once in its own UI; we never script the prompt. The driver refuses to launch its own permission host from tools (`platform-macos/src/tools/launch_app.rs` L526) [C] | Setup checklist (`setup.mjs`, `statusBlockers.mjs`) |
| Linux host | Not phase 1. Later, the Cua XFCE container image is a candidate for research 24's "container desktop" | — |

**Effort.**
- Spike: **S** (about 3 days). It must measure:
  1. a per-Bot `open -n` daemon with a custom socket;
  2. whether a bounded manifest really refuses other apps, xy input and a display capture;
  3. whether a Seatbelt-boxed Bot shell can connect to the socket;
  4. whether TCC attribution stays with `com.trycua.driver` when the launcher spawns it.
- Phase 1 after the spike: **M** (2-3 weeks): the sidecar, manifest generation and denylist, cards, the viewer relay, the setup checklist and tests.
- agent-desktop at the same bar: **M-L**. We'd write the whole policy proxy, map snapshots to apps for every ref, and solve the TCC attribution with our own signed helper app.

## 5. Recommendation

- **Cua Driver: spike, then likely adopt for "computer use on your own Mac" only**, behind a per-Bot bounded daemon. Don't use it for E1, E2 or E3, and never enable `existing_profile`. Risks:
  - pre-1.0, with several releases a day, so pin a version;
  - telemetry on by default;
  - same-uid socket auth;
  - screenshots reach the model unredacted.

  Lume is the "Bot's own Mac" upgrade path for owners on Apple Silicon with disk to spare (at most two VMs).
- **agent-desktop: skip for now; revisit if it ships an app allowlist or policy mode.** Its AX-only snapshots and its Apache-2.0 license are attractive, but its security boundary is just "whatever the launching app is allowed to do."
- **E1 and E2: build our own Seatbelt-boxed Chromium (option a).** Neither tool confines browser egress.
- **Mac apps as tools: structured MCP through Executor first.** Cua is the fallback for apps with no scripting interface.
