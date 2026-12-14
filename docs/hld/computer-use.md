# Computer use: each Bot gets its own browser (research 24)

Status: designed 2026-10-21; built 2026-10-21, phase 1 (branch feat/computer-use; `npm run verify:computer-offline`, `scripts/qa/computer-e2e.ts`); phase 2 built 2026-10-21 (branch feat/computer-use-2: Take over first, "Allow for this site" rules, downloads into a quarantine, a second tab, the public suffix list, cross-site frames gated; see "Phase 2 as built"). Research and spikes: `docs/research/24-computer-use.md`,
`~/opne-bots-dev/runs/dive-computer-use/`. One page; phase 1 is shippable in 4–5 days with three
builders.

## What the owner gets
- **The Computer page** (Details › Computer, a sheet on phones). This is the existing
  `ComputerPage`, fed by the launcher instead of T3. It is quiet until the Bot first opens a page.
  - It shows the live page, the site's address (taken from the browser, not the page title), the
    Bot's steps and a **Take over** button.
  - While the owner holds it, the Bot waits ("You're using the computer"), sees nothing and gets no
    frames. **Give back** hands it over again.
  - This is how the owner signs in, solves a CAPTCHA or pays. The Bot never sees a password.
- **In the chat**, each browser step is a calm tool row ("Opened example.com", "Clicked Search")
  with a thumbnail when the Bot took a screenshot. An approval is an ordinary card.
- **In Details › Computer:**
  - an **On/Off** switch per Bot, off by default;
  - "Signed in to" (the sites with cookies);
  - **Sign out of every site**, which wipes the profile;
  - a short line: "Runs on this computer, apart from your own browser and your other Bots."
- **No new jargon.** The words are "computer", "browser" and "Take over". Never "CDP", "sandbox",
  "profile" or "T3".

## What the Bot gets: the `computer` MCP server
A stdio server launched from the Bot folder's `.mcp.json` and pinned exactly like `connectors`. It
is a thin client of the launcher's browser host, which it reaches over a per-Bot Unix socket in
the denied `<state>/computer/<bot>/`.

The tools take T3's `preview_*` names and input schemas: the same descriptions, and locators of the
form `aria-ref=eN` from Playwright's AI snapshot. So models already know them, and bot-kit's step
labels apply.

| Tool | Kind | Claude rule | Codex |
|---|---|---|---|
| `preview_status`, `preview_snapshot` (`includeImage`), `preview_wait_for`, `preview_scroll`, `preview_hover` | read | allow | enabled |
| `preview_navigate`, `preview_click`, `preview_type`, `preview_press`, `preview_select` | act, gated in the host | allow | enabled |
| `preview_confirm {token, summary}` | the owner's decision | **ask** (Allow once / Deny; `sessionAllowRefusal` already applies) | `prompt` (an mcp-elicitation card) |

- **Not offered:** `preview_open` (one tab per Bot), `preview_evaluate`, `preview_upload`,
  `preview_drag`, `preview_recording_*`.
- **Unchanged:** T3's own `T3_BROWSER_TOOLS` stay denied, `enableAgentBrowserAccess` stays `false`,
  and `t3Tools.test.mjs` stays green.
- **The gate round trip.** A gated act returns
  `{needs_approval: {token, summary, site, method}}` and does nothing.
  - The Bot then calls `preview_confirm` with that token and summary, and the owner sees an
    ordinary card.
  - The host refuses a token it didn't issue, one that's expired (10 min) or used, and any summary
    other than its own. So the card's text is built from browser facts, not by the model.
  - After Allow, the host records the grant and replays the act.
  - Why a round trip: T3's Claude adapter has no MCP elicitation, so a call can't pause for a card.
- **Instructions** gain three lines: prefer a connector when one exists; prefer the snapshot to
  screenshots; ask the owner to Take over for sign-ins and payments.

## The box: the browser host (`apps/openbots/src/computer/`)
- **`host.mjs`**: one Chromium per Bot, started lazily on the first tool call and stopped after
  10 idle minutes (`Browser.close`).
  - At most one browser per profile, enforced by a `run.json` lock.
  - A 5 s launch watchdog with one retry: the spike saw 3 silent hangs in 48 launches.
  - Each process group is killed by the PID the host captured.
- **The browser is T3's pinned headless shell** (Chrome for Testing, `browserInstall.mjs`
  `BROWSER_PIN`, equal to T3's `PreviewBrowser.ts` pin: version, size and sha256 per platform; a test
  keeps them equal and ties the pin to `PLAYWRIGHT_VERSION`). The launcher installs it on the owner's
  tap (Computer tab, `POST /v1/computer/browser/install`), `openbots tools install`, or `openbots
  setup` when a Bot's computer is on, into T3's own layout in this install's T3 home
  (`<t3Home>/tools/chrome-headless-shell/<platform>/<version>/`), where `findHeadlessShell` looks
  first and T3's preview browser finds it too. Size and sha256 are checked before the archive is
  read; the unpacker refuses anything outside its one top folder, links, devices and bad CRCs, and
  renames the result into place only when whole. Playwright's cache is the fallback. 158 runs on AL2
  glibc 2.26.
- **The bwrap command**, using the static bwrap and socat from `sandbox-tools/linux-x64`, flags as
  measured in spike (c):
  - `--unshare-user --unshare-pid --unshare-ipc --unshare-uts --unshare-cgroup-try --unshare-net`
    and `--die-with-parent --new-session`;
  - `/usr` and a few `/etc` files read-only, with a synthesised `/etc/passwd`;
  - only `<state>/computer/<bot>/{profile,home,tmp}` writable;
  - `--clearenv`, with `DBUS_SESSION_BUS_ADDRESS=disabled:`.
- **The Chrome command line:**
  - `--headless --remote-debugging-pipe`, so no TCP port exists;
  - `--user-data-dir=/bot/profile --password-store=basic`;
  - `--proxy-server=http://127.0.0.1:3128 --proxy-bypass-list=<-loopback>`;
  - QUIC off; extensions, the password manager, autofill, notifications and background sync off by
    policy; every permission denied (`Browser.setPermission`).
- **Never `--no-sandbox`.** A startup trial requires renderer `Seccomp: 2`, like `bwrapTrial`, and
  fails closed.
- **The proxy (`proxy.mjs`).** It listens on a Unix socket bound into the box, where socat bridges
  `127.0.0.1:3128` to it.
  - It speaks CONNECT and absolute-URI GET.
  - It resolves DNS itself, refuses loopback, RFC1918, CGNAT, link-local/IMDS, 240/4, ULA and the
    host's own addresses (the table copied from T3's `htmlRender/publicProxy.ts`), then connects to
    the IP it checked, so DNS rebinding can't slip through.
  - It logs each host and the bytes per Bot.
- **Driving the browser.** playwright-core (the version in T3's lockfile, `PLAYWRIGHT_VERSION` in `box.mjs`; a test keeps them equal) is used over the pipe
  for snapshots and actions. If it can't keep the pipe through the bwrap wrapper (measure first),
  the host uses raw CDP on fds 3/4, as both spikes did, and Playwright only for snapshots.
- **The `ComputerProvider` seam:** `{ kind: "local", open(botId), close(botId) }`. Phase 2 adds
  `cdp-url` (for example self-hosted Steel on loopback); phase 3 adds Podman, microVM and hosted
  providers.

## Gates (in the host, from CDP facts, never from model text)
| Event | Phase 1 | Detected by |
|---|---|---|
| Read, scroll, hover, snapshot, screenshot on the current page | free | the tool itself |
| A document request to a registrable domain not granted in this session (typed URL, link, redirect, popup) | `needs_approval` ("Open shop.example?" with the full URL) | `Fetch.requestPaused` on `Document` |
| Any non-GET to an origin not granted (form POST, script `fetch`) | `needs_approval` (origin, method, field names) | `Fetch.requestPaused`, matched to the Bot's last act |
| A submit to a site other than the page's own | `needs_approval`, even when both sites are granted | request URL vs `documentURL` |
| Typing into a password, one-time-code or `cc-*` field; checkout and Payment Request | refused: "Ask the owner to take over" | DOM and accessibility checks on the target; a Payment Request stub |
| Downloads | phase 2: into a quarantine the Bot can't read (0600, no exec bit); the owner saves or deletes each | `Browser.setDownloadBehavior: allowAndName` into `<state>/computer/<bot>/downloads/` |
| File choosers, permission prompts | denied | `Page.setInterceptFileChooserDialog`, `Browser.setPermission` |
| Schemes other than http, https and `about:blank`; loopback, LAN, metadata | refused, no card | a URL check, then the proxy |
| JS dialogs | dismissed; a `prompt()` answer counts as typing | `Page.javascriptDialogOpening` |

- **The grant.** It lives in memory, per thread and provider session, like the edit grant, and is
  never written into Claude's rules:
  `{kind: "browser-site", botId, threadId, providerSessionId, site, scope: "session"|"once", fromToken, grantedAt}`.
  It ends with the session, with Sign out, or when the Bot is turned off.
- **Clicks are hit-tested when they're sent.** If the element under the point isn't the one the Bot
  targeted, is invisible, or is a cross-origin frame, the click asks.

## Data model and storage
- **`<state>/computer/<botId>/`** (0700): `profile/`, `home/`, `tmp/`, `shots/<ts>.jpg`,
  `host.sock`, `run.json`, `audit.jsonl`.
  - It is never inside the Bot folder. Cookies there would be plaintext to the Bot's own shell;
    `Preferences` could be planted; the folder is exported.
  - It is denied to Bot sessions under every spelling (sandbox read and write, Read and Edit), and
    to Codex too.
  - It is never exported and is deleted with the Bot.
- **BotState** gains `computer: { enabled: boolean }`, set by the owner through the control API.
  Turning it on writes the `.mcp.json` entry and the pins through the existing grants path, and
  turning it off removes them.
- **The audit.** One row per act and decision: `{ts, tool, site, decision: "free"|"granted"|"denied"|"refused", by: "host"|"owner"}`,
  shown as the page's steps log.

## Control API (launcher, `/v1/bots/:bot/computer…`)
| Route | Does | Scope |
|---|---|---|
| `GET …/computer` | status: on, running, the site, who holds control, signed-in sites | `read` |
| `GET …/computer/frame?after=<seq>` | a long-poll of the latest screencast JPEG (ack-paced; `maxWidth` 1280; capped near 5 fps) | `read` |
| `POST …/computer/input` | `ComputerStreamInput` → `Input.dispatch*`; `takeControl` / `releaseControl` | **`computer`** (new) |
| `GET …/computer/shots/:name` | a screenshot from the chat | `read` |
| `PUT …/computer` `{enabled}` · `DELETE …/computer/profile` | On/Off · Sign out of every site | `admin` · `computer` |

- **No WebSocket**, so these routes go through the phone gate as ordinary `/v1` paths.
- The new `computer` scope joins `ALL_SCOPES` and `DEVICE_SCOPES` (`scopes.mjs`, `devices.mjs`), so
  the owner can sign in from the phone. Revoking the phone revokes it.

## bot-web
- **`connection/launcherComputer.ts`** implements the adapter's `connectStream`/`computerAtom`
  shapes (`ComputerStream*`) over the routes above. `ComputerPage` and `computerStatus` take it
  when `GET …/computer` says the Bot's Computer is on; otherwise they show the "Off" state with the
  switch.
- **Bot-kit:** `isComputerTool` also matches `mcp__computer__preview_*`, with a test, so
  `computerStepText` labels our steps.
- **Thumbnails** in tool rows come from `shots/`. We don't rely on T3 rendering image tool results.

## Phase 1 scope (builders in parallel: host+proxy | MCP+gates+wiring | relay+web+shots; verify last)
1. **Host** (1.5 d). bwrap and Chrome flags as above, the seccomp trial, the watchdog, lazy start
   and idle stop.
2. **Proxy** (1 d). The deny table, check after DNS then connect, the per-Bot log.
3. **`computer` MCP server** (2 d). The tools in the table, built on playwright-core.
4. **Gates** (1.5 d). The table above, with the token and summary round trip and in-memory grants.
5. **Wiring** (1 d).
   - botsSettings: `allowedMcpServers`, the command pin, `enabledMcpjsonServers`, the rules, and
     denies on `<state>/computer/`.
   - `codexBotsConfig` parity (`enabled_tools`, confirm on `prompt`).
   - The BotState flag.
6. **Relay and Take over** (1.5 d). The routes and the `computer` scope; tools pause while the
   owner holds control.
7. **bot-web** (1 d). The launcher source, the switch, Sign out, the label regex.
8. **Screenshots** (0.5 d). `includeImage` returns MCP image content to the model, plus a file the
   chat shows.
9. **`npm run verify:computer-offline`** (1 d), driven by a script, no model. Each check has a
   control:
   - loopback, LAN, IMDS and every reserved port refused;
   - no TCP debug port listening;
   - renderer seccomp on;
   - a cookie in `bot-1` absent from `bot-2`;
   - a `<state>/computer` read refused to a Bot shell;
   - the confirm round trip works and a forged summary is refused;
   - T3's browser tools still denied;
   - a Codex stub run.

**Measure first** (half a day, before building 1–3):
- Playwright through the bwrap pipe;
- how T3 stores image tool results in the thread;
- Claude's `ask` card for `preview_confirm`, and Codex's `prompt` card, readable in bot-web.

**Not in phase 1:** uploads, downloads, multi-tab; "Always for this site" rules; masking secret
fields (instead the Bot is blind during Take over, and secret fields are refused); routines and
unattended runs (interactive turns only); the login vault and login sharing; a full desktop, pixel
tools, hosted providers; a phone-tuned keyboard.

## Phase 2 as built (2026-10-21)
- **Take over first.** Take over shows whenever the Computer is on; it starts the browser on about:blank. While the owner holds it, an address field (`{type:"navigate"}`, also `back`, `reload`) opens pages with no gate (their own browsing; local addresses still refused). The Bot gets `owner_has_control` meanwhile.
- **"Allow for this site".** A `browser-site` saved rule (`match: {site}`, docs/hld/saved-rules.md's store and audit). It is offered only on a `preview_confirm` card for opening a site: the answerer asks the host's `tokenInfo` (never spending the token) and requires `kind: "navigate"` with the card's exact summary. Saving answers Allow once. The host consults the rules (`siteAllowed`, cached on the store and audit files) where it consults a session grant: opening the site and same-site sends. A cross-site submit still asks. Listed under "Sites this Bot may use" with Remove; Sign out can forget them (`?sites=forget`). Claude Bots only; the answerer never auto-answers this kind.
- **Secret fields** are refused by type and by every password, `one-time-code` and `cc-*` autocomplete token (section and shipping/billing prefixes included).
- **Downloads** land in `<state>/computer/<bot>/downloads/` (0600, size caps 200 MB a file, 1 GB in all), are listed on the Computer page, and are copied into the Bot folder's `downloads/` only when the owner taps "Save to the Bot's folder". The Bot gets a note, never the file. Uploads stay denied.
- **A second tab.** Requests are paused browser-wide (`Fetch.enable` on the browser session), so a new tab and an out-of-process frame are gated like the Bot's tab. A tab from a Bot click opens for the owner to see (at most 4); to a new site it asks first ("Open site? url") and opens after Allow. The host is the popup blocker: a tab a page opens on its own closes. The Bot's tools act on its own tab only; `preview_open` stays out. The owner views and closes tabs from a tab strip.
- **Sites by the public suffix list** (`computer/psl.mjs`, a trimmed vendored copy dated 2026-10-21: ICANN plus hosting platforms).
- **Cross-site frames** run in their own process (`--site-per-process`); their sends and a frame's top navigation are decided like the page's.
- **The switch restarts the Bot's quiet sessions** (CP-01). A running session keeps the MCP servers it started with: Claude reads `.mcp.json` at start, and T3 keeps one Codex app-server per instance whose loaded threads keep theirs. So `PUT …/computer` ensures both providers' config (the bots settings and codex-bots' `config.toml` `[mcp_servers.computer]`), then, after the host listens, asks the launcher's session restarter (the persona refresh's) to restart the Bot's quiet threads; a busy one is asked again later. T3's restart path (unsubscribe, then resume) reads `config.toml` again, and a new chat does too (verify:computer-offline h-late).
- **Off** keeps a running session's read and act tools (they answer "The computer is off for this Bot."); only `preview_confirm` is denied in the folder; a new session gets no tools. Some Claude versions (2.1.282; 2.1.312, MCP tools deferred behind ToolSearch) disconnect the server from a running session instead, and a call answers "No such tool available": it fails closed either way. T3 keeps neither text, so the chat reads such a failed call as "Tried to use its computer, which is off" when it started after the launcher's `offSince` (BotState `computer.changedAt`, in `GET …/computer` while it is off).
- **The chat** labels a gated navigate "Asked to open example.com", then "Went to example.com" once allowed.

## Later
- **Apps on this computer** (the owner's real desktop apps, through a pinned desktop driver in bounded mode, beside this browser): designed in `docs/design/desktop-apps.md`, first slice built.
- **Phase 2 (built, above).** Still later: masking while the Bot watches (today it is blind during Take over); uploads from the Bot folder; routines (acts return proposals, like connectors); phone Take
  over polish; the `cdp-url` provider; stricter asks once a run has read a sensitive site.
- **Phase 3:** a Podman desktop (Xvfb, xdotool, noVNC, a userns seccomp profile) with pixel tools
  shaped like Anthropic's `computer_toolset`; a microVM where `/dev/kvm` exists; Steel, Browserbase
  and Kernel adapters (opt-in, metered); a site-bound `fill_login` vault; an owner-only "share this
  site's login with Bot X".
- **Upstream asks:** ask 8 (agent tabs isolated, plus an origin denylist), which would let T3's
  tabs replace the host; `preview:operate` for device pairings; MCP elicitation in the Claude
  adapter, so a gate can pause mid-call.

## Residual risks (said plainly in the page's help line)
A Bot can read on one granted site and type into another, and a GET to a granted site can carry
data in its URL. A Chrome bug plus a kernel bug gets past bwrap (only a VM stops that). Sites may
flag an account despite residential egress. Session cookies don't survive the browser's idle stop.
Phase 2 adds: a saved site rule lets the Bot open any page of that site and send to it from its own
pages without asking (a cross-site submit still asks); a downloaded file is the owner's to judge
before Save puts it in the Bot folder; a Bot's click can open a second tab the owner sees (gated
like a navigation); the suffix list is a dated copy, so a platform added upstream later reads as
one site until it is refreshed.
