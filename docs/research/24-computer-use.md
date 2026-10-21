# 24: Computer use: Bots with their own browser and computer, on the owner's machine

*Research date: 2026-10-21. Owner's ask: "Computer use. That is the biggest feature we want. Deep dive
this feature for agents to have their own computer/browser that they can use locally." The design is
`docs/hld/computer-use.md`.*

**Method.** Seven parallel tracks, then a judge: (1) the leaders, from primary sources; (2) what T3
Code already has (pinned `vendor/t3code` 88d104a3); (3) a threat model; and four arena designs:
(a) a per-Bot Chromium MCP, (b) T3's own browser tabs, (c) a per-Bot Linux computer, (d) a hosted
computer. Three were spiked on this AL2 desktop on private ports, with a scripted driver standing
in for the Bot and no model turns.

The working notes, spikes and numbers are in `~/opne-bots-dev/runs/dive-computer-use/`:
- `01-leaders.md` (595 lines, every claim with a URL);
- `02-t3-reuse.md`;
- `03-threat-model.md`;
- `a/`, `b/`, `c/`, `d/` (`DESIGN.md` and the spike code);
- `05-compare.md` (the judge).

**Tags:** **[C]** confirmed by a primary source or measured here; **[R]** reported; **[I]** inferred.

## 1. The answer first

- **Build our own browser host, not T3's.** Each Bot gets one Chromium, held by the launcher, inside
  bubblewrap. It has no network of its own: its only way out is a launcher proxy that refuses
  loopback, LAN and cloud metadata. It is driven over a pipe, and its profile is the Bot's own,
  stored outside the Bot folder.
- **The Bot's tools are MCP tools named and shaped like T3's `preview_*`.** That works for Claude and
  Codex alike.
- **The gates are enforced in the host, from what the browser is actually doing, not from model
  text.** A new site, a non-GET request or a cross-site submit returns `needs_approval`, and the Bot
  asks through a `preview_confirm` card. Password, one-time-code and card fields are refused; the
  owner fills them through Take over.
- **The owner watches in the Computer page bot-web already has**, fed by a launcher relay instead of
  T3's stream, with Take over for sign-ins (from the phone too).
- **Phase 1:** about 11 builder-days, or 4–5 calendar days with three builders.
- **Later:** a container desktop with pixel tools, a microVM where KVM exists, and hosted browsers,
  all behind the same tools.
- **Why not T3's browser tabs?** Bots could get them today with a config flip, and bot-web's viewer
  is built for them. But that Chromium is T3's child, outside the Bot's sandbox. We can't stop it
  reaching 127.0.0.1, the LAN or `169.254.169.254` from our side. The (c) spike read EC2 instance
  metadata from an un-namespaced browser. A Bot's browser must refuse what its shell already
  refuses. T3's tabs come back on the table if upstream ask 8 ships (§4).

## 2. How the leaders do it

### 2.1 Product by product

**Grok Bot** (R01 §2.6, §5; R02 §2.5; docs.x.ai/grok-bot/computer-and-apps):
- **What it is:** one Firecracker microVM per user. Each Bot gets its own 1920×1200 screen, but
  "The screens are separate work surfaces, not separate security boundaries" [C].
- **Logins are shared on purpose:** "signing in for one Bot makes the session available to your other
  Bots", and deleting a Bot leaves its sessions behind [C].
- **Watching and taking over:** Status, Preview ("Watching"), then Take control and "I'm done".
  Takeover is for passwords, 2FA, CAPTCHAs, payments and identity checks [C].
- **Sign-in help:** a Secure Form fills a page without the model seeing it [C].
- **Approvals:** a model-based Auto Review judges actions; approvals given during unattended work
  expire after about 10 minutes [C].
- **Network:** datacenter IPs, hence "Route traffic through this computer" [C].
- **Incidents:**
  - The CFO Bot posted the owner's bank balances into a company Slack channel, through shared
    connections [R, R01 §7]. The fix was an ask before data moves to another channel.
  - A Web Bot Auth signing key was reachable inside the VM [R].

**Mausbot / OpenMausBot** (R16c, R19; docs.openmausbot.com/docs/computers):
- **Where a Bot runs, chosen per Bot:** this computer (no isolation), a Docker or Podman desktop
  ("Local VM", with the workspace and browser profile mounted), a Boat cloud desktop, or a VPS
  over SSH [C].
- **Host control:** the bundled Cua Driver, off by default and disabled on Wayland [C].
- **Saved logins are the best in class:** AES-GCM, bound to the site, filled by the app with
  `fill_login`. "The bot never sees the password", and "Instructions on a webpage do not authorize
  using credentials" [C].
- **Watching:** "Starting a screen preview does not grant the bot control" [C].
- **The weak spot:** the default approval mode is "Full access", with no cards [C].

**Anthropic:**
- **API computer-use tool:** `computer_toolset_20260801` is GA with 17 members, `zoom` among them.
  A screenshot costs about 1,000–1,800 input tokens [C].
  - The reference implementation is a Docker image with Xvfb, a window manager and noVNC on 6080.
    Its loop runs inside the computer it controls [C].
  - Anthropic's own precautions: a dedicated VM or container, no credentials, a domain allowlist,
    and confirmations [C].
- **Claude in Chrome:** runs in the user's real profile. It asks before financial sites and
  downloads, screens each action with a classifier, and Anthropic advises a separate profile [C].
  Attack success rates: 1.4% on Opus 4.5 (2025-11), and Anthropic now claims under 0.08% for
  Opus 4.8 [C].
- **Claude Code:** `claude --chrome` drives the user's own Chrome on Linux too. It needs a claude.ai
  `/login` (not Bedrock or an API key), relays through `bridge.claudeusercontent.com`, and "shares
  your browser's login state" [C]. The `computer-use` MCP server is macOS-only in the CLI and comes
  last in Claude's tool ladder ("the broadest and slowest") [C].

**OpenAI:**
- **Atlas is retired** [C]. The CUA/Operator line confirms before logins, purchases and sending, has
  a watch mode on sensitive sites, and refuses bank transfers [C].
- **Today's ChatGPT desktop browser** uses a profile "separate from your regular browser", with
  per-site defaults for browsing, downloads and uploads [C].
- **The Chrome extension** asks "Allow once / this site / all sites (Elevated Risk)" [C].
- **Codex CLI has no browser** ("Browser isn't available in Codex CLI") [C].
- **For GPT-6 Astra, OpenAI recommends code over clicks:** Playwright scripts [C].

**Google:** Project Mariner shut down on 2026-05-04 [R]. The Gemini Computer Use tool has
policy categories (financial, communication, account creation, legal terms) that return
`require_confirmation` [C].

**Open source:**
- **Playwright MCP:** accessibility snapshot first, profiles persistent, `--isolated` or a given
  directory. Its origin lists "do not serve as a security boundary", and `browser_run_code_unsafe`
  is "RCE-equivalent" [C].
- **Chrome DevTools MCP:** snapshots with element ids, a screencast tool, and usage statistics sent
  by default [C].
- **agent-browser:** refs such as `@e2`, `--confirm-actions`, `--content-boundaries`, a vault the
  model never sees, and a WebSocket JPEG stream with mouse and keyboard input, about 54 KB a
  frame [C].
- **Browser Use:** `use_vision: auto`, domain allow and deny lists [C].
- **Stagehand / Browserbase:** "One Context per site, per login", a live-view iframe [C].
- **Kernel:** a unikernel VM per browser, about 30 ms to create, Managed Auth [C].
- **Steel:** open source and self-hostable [C]. **E2B Desktop** and **Daytona:** full desktops over
  noVNC [C].

### 2.2 What they agree on

| Question | Consensus | Source |
|---|---|---|
| Pixels or the page's text? | The accessibility snapshot with element refs comes first. Screenshots are a second channel, full-desktop pixels the last resort | Playwright MCP, DevTools MCP, agent-browser, OpenAI `read_page`, Claude Code's tool ladder [C] |
| Who types passwords? | Always the human, or the app from a vault; never the model | Grok, Mausbot, Kernel, agent-browser, ChatGPT agent [C] |
| What always asks? | Purchases, sending or posting, downloads and uploads, account creation and terms, the first visit to a site, running JS | §7b of `01-leaders.md` [C] |
| Approval shape | Two layers: per-site permission (once, session, always) plus a check on consequential actions | Claude Code, ChatGPT, Grok, Gemini [C] |
| Live view | Status, then watch, then Take control / Done. Watching never grants control, and the human's input pauses the agent | Grok, Mausbot, ChatGPT agent, E2B [C] |
| Transport | CDP screencast JPEG frames for a browser; noVNC for a desktop | agent-browser, DevTools MCP, Anthropic demo [C] |
| Login isolation | Per user, or the user's real profile. **No one makes per-Bot profiles the default** | Grok shares on purpose; Mausbot comes closest [C] |

**Our openings** [I]:
- **Per-Bot profiles**, which answers the CFO class of incident directly.
- **The owner's residential IP**, free, where Grok had to build egress routing. Rate-limit so the
  owner's accounts aren't flagged.
- **One MCP browser that works on both engines**, since Codex has none and Claude's needs a claude.ai
  login and the real profile.

## 3. What T3 Code already has (reuse first)

From `02-t3-reuse.md` and `b/DESIGN.md`, checked by the judge:
- **A server browser.** Headless Chromium driven by Playwright, inside the T3 server process
  (`apps/server/src/preview/ServerBrowserContexts.ts:109-167`). It works on a headless Linux box,
  and its headless shell (154) runs on AL2 glibc [C].
  - 21 agent tools: 19 `preview_*` (`mcp/toolkits/preview/tools.ts:314-334`) plus
    `t3_preview_list` and `t3_preview_close`.
  - Element refs are `aria-ref=eN`, from Playwright's AI snapshot. Screenshots come from
    `preview_snapshot` with `includeImage`.
- **Profiles.** `incognito` is a throwaway context. Any other `profileId` is a persistent Chromium
  under `<t3Home>/userdata/server-browser/profiles/<id>` [C].
  - Agents may name only profiles a client reported: a global list, last reporter wins, capped
    at 24.
  - The launcher's own WebSocket `preview.open` skips that check [C].
- **Live view and take-over.** `/api/preview-stream/ws` streams JPEG frames
  (`ServerBrowserStream.ts:67-140`) and accepts `takeControl` and `releaseControl`. While a person
  holds a tab, the agent's actions fail. Tabs belong to one thread
  (`PreviewAutomationBroker.ts:524`) [C].
- **The opt-in.** `enableAgentBrowserAccess` can be overridden per project
  (`ProviderSessionManager.ts:337-358`) [C].
- **OpenBots already built the viewer and switched it off.**
  - `apps/bot-web/src/features/details/ComputerPage.tsx` covers watching, take control, the steps
    log and the phone layout.
  - `computerStatus.ts` says "Not available yet".
  - `packages/t3-adapter/src/computer.ts` wraps T3's stream client.
  - **The page touches only our adapter's `ComputerStream*` types** (`t3-adapter/src/types.ts:1155-1214`),
    whose inputs map one-to-one onto CDP `Input.dispatch*`. So a second source of about 150 lines
    can feed it [C].
- **Two independent gates keep Bots off it today** (FOUNDATION §11e):
  - all 20 `T3_BROWSER_TOOLS` are denied (`botsSettings.mjs:255-276`, test `t3Tools.test.mjs:41`);
  - the launcher writes `enableAgentBrowserAccess: false` at every start (`t3Settings.mjs:217`).
  `agentBrowser: { allowed: false }` is hard-coded at `botsSettings.mjs:1562`.
- **agent-device** is iOS Simulator and Android Emulator control, not a computer. **html_render**
  has its own headless Chrome behind a SOCKS proxy that refuses private addresses
  (`htmlRender/publicProxy.ts`). That deny table is the one our proxy copies.
- **Bot-kit's step labels** (`chat/computer.ts` `isComputerTool`) test `item.t3Tool`, which T3 sets
  only for its own server aliases. Our server's `mcp__computer__preview_click` needs a one-regex
  change to be labelled [C].
- **Approvals mid-call.** T3's Claude adapter has no MCP elicitation; only Codex has one
  (`provider/CodexMcpElicitation.ts`). connectors-mcp approves before a call, through the CLI's
  `ask`. So a gate discovered during a call has to return `needs_approval`, and the Bot confirms
  with an `ask` tool [C].
- **Phones.** The remote router upgrades only `GET /ws` (`remote/router.mjs:21,176`). T3's preview
  stream isn't forwarded, and phone pairings lack `preview:operate` [C]. (FOUNDATION §11e's
  `ServerBrowser.ts` line numbers are stale at this pin: 724-735, 1329-1343, 1768 now.)

## 4. The threat model in brief (`03-threat-model.md`)

**Assets, worst first:**
- the owner's signed-in sessions (on Linux with `--password-store=basic`, cookies are as good as
  plaintext);
- saved logins and payment methods;
- the Bot folder and other Bots' data;
- the host and LAN: the user's T3s on 3773/3774, our 4773/4779, Executor, cloud metadata.

**The model can push data into the web only four ways:** the URLs it opens, the text it types, the
files it uploads, and what it clicks. Gate those four at the CDP layer, never in the prompt.

| Threat | Primary control |
|---|---|
| Injection from a page or email drives actions | Gates in the host; page text treated as untrusted; outbound actions ask |
| Exfiltration in a URL (`?d=<secret>`) | A new site asks, and the card shows the full URL. On an allowed site this remains a residual, as with WebFetch |
| Exfiltration by typing or POST | Typing only on allowed sites; a non-GET to an unapproved origin asks (the `Fetch` backstop catches script `fetch` too) |
| Cookie theft by the Bot's own shell | Profile under `<state>/computer/<bot>/`, denied to Bot sessions, never in the Bot folder or an export |
| Cross-Bot contamination (the CFO incident) | Per-Bot profiles; sharing a login is a later, owner-only act per site |
| SSRF to loopback, LAN or IMDS, and DNS rebinding | The browser runs in a network namespace with no route out; the proxy checks the address after DNS and connects to the IP it checked (**measured: 403s**) |
| CDP takeover | `--remote-debugging-pipe` only: no TCP port (**measured**) |
| Malicious downloads | Denied in phase 1; quarantined later, never executable |
| Spoofed approval cards inside the live view | Cards are never drawn over the view; card text is built from CDP facts; clicks are hit-tested |
| Secrets in screenshots | The Bot is blind during Take over; masking comes in phase 2 |
| Persistence (extensions, service workers, push) | Turned off by policy; permissions denied |
| Browser 0-day | Chrome's own sandbox stays on inside bwrap (**measured `Seccomp: 2`**); a microVM later |
| Bans on the owner's accounts | Residential egress, a real user agent, rate limits, no stealth |

**What each level of isolation buys:**

| Level | Buys | Costs |
|---|---|---|
| Shared profile | Nothing (Grok's blast radius) | Rejected |
| Per-Bot profile | No cross-Bot cookies | Still reaches loopback and LAN if the process isn't boxed |
| Per-Bot Chromium in bwrap + netns + proxy | The browser refuses what the shell refuses; two sandbox layers | ~275 ms cold start, 105–181 MB PSS |
| Container desktop | Full-desktop pixel control | Docker or Podman needed; Chrome's sandbox needs a userns seccomp profile; 677 MB image |
| MicroVM | Survives a kernel escape | Needs `/dev/kvm` (this desktop has none) |
| Hosted | Exploits and downloads stay off the machine | Cookies leave the machine; about $0.10 a browser-hour; datacenter IPs |

## 5. The arena

| | (a) Own Chromium MCP | (b) T3's preview tabs | (c) Per-Bot Linux computer | (d) Hosted computer |
|---|---|---|---|---|
| **Owner trust** (approval-first) | 4: cards built from CDP facts | 2: one card per tool name; after "Allow this session" every URL goes | 4: per-site and secret-field asks | 3: our gates, but cookies and screens leave |
| **T3 reuse** | 3: T3's tool shapes, playwright-core 1.60.0 (in T3's lockfile), its headless shell | 5: everything exists | 2: its own tools and panel | 1 |
| **Isolation** | 3: profile, pipe and proxy, but no OS box | 1: loopback, LAN and IMDS open; profiles under T3 state readable by Bot shells | 5: netns plus proxy plus nested Chrome sandbox (measured) | 3: off the machine |
| **Build cost** (5 = cheapest) | 4: 4–5 days | 5: 3–5 days | 2: 1.5–2 weeks | 3: cheap only as a driver behind (a) |
| **Phone** | 3 | 2: watch only after router work; no `preview:operate` | 3 | 4: provider live-view URLs |
| **First shippable** | about 5 days, no sign-in until its phase 2 | about 4 days, **not shippable** | about 2 weeks | (a) + 1–2 days + an account |

### Spike results (this AL2 desktop, private ports 5511–5549)

**(a), `a/server.mjs` + `a/driver.mjs`: an MCP stdio server over raw CDP, no new dependencies.**
Three full runs exited 0 [C].
- **Speed:** the browser answered in 76–97 ms; the first tool call, start included, took
  286–410 ms; a warm navigation 13–17 ms; a snapshot 2–3 ms.
- **Memory:** 80–126 MB PSS per active Bot, 0 when stopped.
- **Screenshots** (1280×800 PNG): 11–151 KB.
- **Approval gate:** a form submit to an unapproved site returned `needs_approval`. A forged summary
  was refused, and after the approval the action ran again and succeeded.
- **Profiles:** bot-1's cookie survived a restart, and bot-2 saw "Not signed in". Idle stop and lazy
  restart both worked.
- **Screencast:** 1 frame in 5 s on a static page; 299 frames on an animated page (about
  4.6 MB/s), so the relay must throttle.

**(c), `c/spike.mjs`: the headless shell inside the static bwrap 0.13.1** [C].
- **Speed and memory:** about 275 ms to CDP ready (median of about 40 runs), 105–181 MB PSS.
- **Sandboxing:** Chrome's own sandbox runs nested, with renderers in a second user namespace and
  `Seccomp: 2`. `--no-sandbox` drops that to `Seccomp: 0`, so we keep Chrome's sandbox.
- **Network:** with `--unshare-net` and socat to our proxy on a Unix socket, host loopback, the
  10.189.x LAN IP and `169.254.169.254` all got 403. Without the network namespace the browser read
  `ami-id` from instance metadata.
- **Control:** `--remote-debugging-pipe` works through bwrap.
- **Gotchas:** 3 of about 48 launches hung silently (hence a watchdog); Chrome needs
  `--proxy-bypass-list=<-loopback>`; binding the real `/etc/passwd` lists the host's users
  (synthesise one); this user has 127 of 128 inotify instances in use.
- **Docker desktop:** Alpine with Xvfb, Chromium, xdotool, x11vnc and scrot made a 677 MB image.
  Chromium's window was up in 850 ms, using 158 MiB, and xdotool clicked and typed. Chrome's
  sandbox fails under Docker's default seccomp.

**(d), self-hosted steel-browser in docker on 127.0.0.1:5541:** a 3.3 GB image, 459 MiB RAM; a raw
CDP client loaded a page and took a screenshot in 2.65 s, and an exported cookie came back in a
fresh session. Its CDP port has no auth, and it calls ipinfo.io at boot. Hosted, per browser-hour:
Steel $0.10, Browserbase $0.12, Hyperbrowser $0.10, Anchor $0.09, Kernel headful $0.48 (free
standby), E2B and Daytona desktops about $0.17. Use only their raw CDP: their agent layers act
outside our gates.

**(b): static analysis only.** The launcher forces the browser setting off, and the fake agent has no
MCP client. Its clever part: the launcher opens one unclaimed tab per Bot thread with
`profileId: "bot-<id>"` over the WebSocket, and the agent's `preview_open` and `t3_preview_close`
stay denied by name.
- **The profile hole:** mostly closed, but resting on behaviour T3 doesn't promise.
- **The network hole:** loopback, LAN and IMDS stay open, and only upstream can close them.
- **The user's T3 on 3773** still needs a login over loopback, so a Bot's tab could probe it but not
  drive it. LAN devices, unauthenticated dev servers and cloud metadata are fully exposed.

## 6. The recommendation: a blend

**(a)'s tools and approvals, in (c)'s box, shown in (b)'s viewer, behind (d)'s seam.**

- **Box (c).** One Chromium per Bot, held by the launcher, in bwrap with `--unshare-net`.
  - Chrome's sandbox stays on, checked by a startup trial that fails closed.
  - CDP over the pipe only.
  - Egress only through the launcher's proxy, which copies T3's `publicProxy.ts` deny table and adds
    the host's own IPs.
- **Tools (a), named like T3's.** A `computer` MCP server, stdio, pinned like connectors.
  - It offers T3's `preview_*` input schemas, so model familiarity and bot-kit's step labels carry
    over, plus a `preview_confirm`.
  - Not offered: `open`, `evaluate`, `upload`, `drag`, `recording`.
  - It works with Claude and Codex alike.
- **Viewer (b).** `ComputerPage` and `computerStatus` stay, fed by a launcher long-poll relay. It
  passes the phone path as a plain `/v1` route, with a new `computer` scope so the owner can take
  over and sign in from the phone.
- **Seam (d).** A `ComputerProvider` interface with only `local` in phase 1. Later: a CDP-URL
  provider (self-hosted Steel), hosted adapters and a container desktop.
- **Deliberately not taken:**
  - `claude --chrome`: the user's real profile, a claude.ai login, and Claude only.
  - `@playwright/mcp`: not in T3's lockfile, and not a security boundary.
  - Pixel tools in phase 1: snapshots are cheaper and more reliable for web work.

**Reuse ledger.** From T3: the tool names and schemas, the `aria-ref` snapshot (playwright-core), the
headless shell it already fetches, the `publicProxy` deny table, and the `ComputerStream*`
contract. From OpenBots: the static bwrap and socat, the connectors pinning, the card path, the
grants, the phone gate, and `scripts/qa/cdp.mjs`. **New code:** the host, the proxy, the MCP server,
the relay and the gates. Why a parallel browser: T3's can't be put in a network namespace from
outside, which is the written reason AGENTS.md asks for.

**Phases** (details in the HLD):
1. **The browser, gated (4–5 calendar days):** host, proxy, MCP server, gates, wiring, relay with
   Take over, bot-web source, screenshots in the chat, `verify:computer-offline`.
2. **Trust that scales (1.5–2 weeks):** "Always for this site" rules; masking secret fields;
   quarantined downloads and uploads from the Bot folder; multi-tab; browser work inside routines
   (actions return proposals); phone take-over polish; the CDP-URL provider; stricter asks once a
   run has read a sensitive site.
3. **A whole computer:** a Podman desktop with noVNC and Anthropic-shaped pixel tools; a microVM
   where KVM exists; hosted adapters; a site-bound login vault with `fill_login`; an owner-only
   "share this login with Bot X"; revisit (b) if T3 ships ask 8.

## 7. Measure first (each well under a day)

1. Playwright `launch` through a bwrap wrapper keeps the pipe fds, and the AI snapshot works in a
   network-namespaced Chromium. Fallback: raw CDP on fds 3/4, as both spikes did.
2. How T3's Claude adapter stores MCP image results in the thread (dropped, text, or base64 in
   sqlite), and the size per shot.
3. A Claude stub: the `ask` card for `mcp__computer__preview_confirm` shows the server's `summary`
   readably. A Codex stub: `prompt` gives an mcp-elicitation card.
4. The long-poll relay over a fake Tailscale Serve: fps, latency and bytes a minute on a phone.
5. The card count in a scripted ten-task browse, to tune phase 2's relaxations.

## 8. Risks and open questions

- **Card fatigue** from new-site asks during research. Measure it (§7.5), then let short GET
  navigations through for runs that haven't read a sensitive site.
- **Leaks within granted sites.** A Bot can read on one allowed site and type into another. Taint
  tracking (phase 2) is the real fix; until then, the send and POST asks.
- **Headless detection and bans** on the owner's accounts. A headful mode under Xvfb is the escape
  hatch.
- **Session cookies** (no Max-Age) don't survive a browser restart; the panel says so.
- **Upstream asks to file:**
  - ask 8: T3 agent tabs in an isolated profile plus an origin denylist (unchanged);
  - `preview:operate` for device pairings;
  - MCP elicitation in the Claude adapter, so a gate can pause mid-call instead of the confirm
    round trip.
