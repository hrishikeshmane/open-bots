# 08 - OpenClaw (formerly Warelay / Clawdbot / Moltbot): Deep Dive

*Research date: 2026-10-14. Written for **open-bots**, a self-hosted, open-source alternative to xAI's Grok Bot that runs on an unmodified T3 Code server, uses the user's Claude Code or Codex subscription, gets its connectors from Executor, and is web-first.*

**Legend:**
- **[C]** Confirmed from a primary source: the OpenClaw repo at the commit below, official openclaw.ai or openclaw.org posts, GitHub or npm API data, or Anthropic's support pages.
- **[R]** Reported by press, blogs, Hacker News (HN) or X.
- **[I]** My inference. Verify it before relying on it.

**How this was researched:**
- **Repo.** I made a read-only shallow clone of `github.com/openclaw/openclaw` at `~/.t3/scratch/opne-bots-src/openclaw`, commit `43b0c02` (2026-10-13), package version `2026.10.3`. Nothing from it was installed, built or run. Repo paths below are relative to that clone root.
- **Stats and incidents.** Repo and advisory statistics come from the GitHub API (`gh api`) and the npm registry API. Community data comes from the HN Algolia API and press articles, which I fetched through the `r.jina.ai` reader.
- **Blocked sources.** `openclaw.ai` could not be fetched directly, so official blog posts were read through `r.jina.ai`. Reddit returned 403 from every endpoint. DuckDuckGo, Google and Brave were rate-limited or showed captchas, and Bing returned irrelevant results. X was only partly readable.

---

## 0. TL;DR

- **What it is.** OpenClaw is the open-source personal AI assistant that defined this category. A single local **Gateway** daemon (port `18789`, loopback by default) owns:
  - sessions, tools, memory and automations;
  - **about 30 chat channels**, including Telegram, WhatsApp, iMessage, Slack, Discord, Signal, Teams, Matrix, X and SMS;
  - a web **Control UI**, a TUI and a CLI;
  - native companion apps ("nodes") for macOS, iOS, Android, Windows and Linux.

  It is MIT-licensed and stewarded by the **OpenClaw Foundation**, a 501(c)(3) announced on 2026-07-08. Creator **Peter Steinberger** (steipete) joined OpenAI on 2026-02-15 and "keeps making the calls". **[C]**
- **Names.** Warelay (Nov 2025, a WhatsApp relay) became **Clawd/Clawdbot**, then **Moltbot** on 2026-01-27 after Anthropic asked for a name change over the trademark, then **OpenClaw** on 2026-01-30. **[C]** `docs/start/lore.md`, `VISION.md`, npm registry
- **Scale.** As of 2026-10-14 **[C]**:
  - about **392k stars**, 82k forks, about 3.5k contributors, about 54k merged PRs;
  - 6.3k open issues and 3.3k open PRs;
  - **about 4M npm downloads a week**.

  The code is enormous: about 26k non-test TypeScript files with roughly 4.5M lines, plus 1,357 docs pages. It ships constantly; the project itself says "106 releases in 230 days".
- **How it runs agents.** Model, agent runtime ("harness") and channel are separate layers. **[C]**
  - **Claude Pro/Max:** OpenClaw spawns the installed `claude` CLI as a warm stream-json subprocess (`claude-cli` runtime) and never touches Claude Code's tokens.
  - **ChatGPT/Codex:** OpenClaw drives `codex app-server` and holds the refresh token itself.
  - **Other harnesses** (Claude Code, Gemini, Cursor, OpenCode and more) attach over ACP.
  - The built-in loop was forked from Mario Zechner's **pi**.
- **Workspace and memory.** The workspace is plain Markdown. The canonical bootstrap set is `AGENTS.md`, `SOUL.md`, `IDENTITY.md`, `USER.md`, `BOOTSTRAP.md` and `MEMORY.md`, plus daily `memory/YYYY-MM-DD.md` notes. **`TOOLS.md` and `HEARTBEAT.md` are now retired**, though many blogs still list them. Memory is indexed in SQLite with FTS5/BM25 plus vectors, flushed before compaction, and consolidated nightly ("dreaming"). **[C]**
- **Proactivity.** The **heartbeat** is a periodic main-session turn: every 30 minutes by default, **1 hour on Claude subscription auth**. It works from a small "monitor scratch" checklist and stays silent via `NO_REPLY`. Alongside it is a full automations engine with `at`/`every`/cron/condition-script triggers and webhooks. **[C]**
- **Skills.** Skills follow the **AgentSkills `SKILL.md`** format, which Anthropic also uses, with an optional `metadata.openclaw` gate block. The registry is **ClawHub** (clawhub.ai). OpenClaw can also install Claude, Codex and Cursor plugin bundles. **[C]**
- **Security record: the worst part of the story.**
  - Tens of thousands of instances were exposed to the internet. Reports range from 21k to more than 135k.
  - One-click RCE (CVE-2026-25253).
  - The **ClawHavoc** campaign put 341 malware skills on ClawHub, and the #1 downloaded skill was an infostealer.
  - Infostealers harvested `~/.openclaw`.
  - The Moltbook database leak.
  - **722 published GitHub security advisories** (14 critical, 249 high).
  - Sandboxing and exec approvals are **off by default**, and the project says so plainly. **[C]**/**[R]**
- **Anthropic relationship.** It has been turbulent:
  - a trademark-driven rename;
  - an April 2026 cutoff of subscription use for third-party harnesses, starting with OpenClaw;
  - prompt or keyword blocking;
  - a temporary ban of Steinberger's own account;
  - a reversal.

  As of **2026-10-07** Anthropic says Agent SDK, `claude -p` and third-party app usage draw on subscription limits, and Max and Team plans now include monthly API credits. **This is the single biggest platform risk for open-bots too.** **[C]**
- **Why people love it:** it lives in the chat apps they already use, memory is files they own, they can switch models, cron and heartbeat run on their own, and it can extend itself. **Why they leave:** security, token burn, updates that break things, memory they can't trust, intimidating setup, and a "vibe-coded" bloated codebase. By late 2026 many had moved to **Hermes Agent** (253k stars) or hosted bots. HN users are asking for "an easy to use Muse/Dots/GrokBot self hosted solution". **[R]**
- **For open-bots:**
  - **Copy:** the file conventions, heartbeat design, pairing UX, AgentSkills compatibility, markdown-first memory and an onboarding flow that reuses an existing login.
  - **Avoid:** the Gateway monolith, host-exec-by-default, an admin console posing as a chat app, an open skill marketplace, and churning defaults.
  - **Win on:** consumer-grade web UX, T3's durable orchestration and approvals, Executor-held credentials, isolation per Bot, and stable releases.
  - **Interoperate:** build an importer for `~/.openclaw` workspaces and skills.

---

## 1. What it is, history, people, money

### 1.1 Positioning **[C]**
- README tagline: "Your assistant, on your devices, in your chats." GitHub description: "The AI that really does things. Any OS. Any Platform. The lobster way. 🦞"
- README, `README.md`: "State, memory, and credentials live on your hardware. Models and agent harnesses (Claude, Codex, local models) are plugins you can swap without changing anything else." Also: "has no paid tier, hosted service, or token."
- **Telemetry.** By default there is only "a daily version check". Anonymous feature statistics are opt-in. `update.checkOnStart: false` turns off both (`README.md`, `docs/gateway/telemetry.md`).
- `VISION.md`: "OpenClaw is currently terminal-first by design… We do not want convenience wrappers that hide critical security decisions from users." Current priorities: "Security and safe defaults; Bug fixes and stability; Setup reliability and first-run UX."
- **The same product serves individuals and teams.** One Gateway runs either "as a personal assistant on a laptop or as a shared team deployment; configuration is the only difference" (`README.md`). The team builds OpenClaw with OpenClaw on `team.openclaw.ai`.

### 1.2 Naming timeline (verified)

| Date | Name / event | Evidence |
|---|---|---|
| 2025-11-24/25 | GitHub repo created (id 1103012935); npm `warelay` 1.0, "WhatsApp relay CLI (send, monitor, webhook, auto-reply) using Twilio" | GitHub API, npm registry **[C]** |
| 2025-11-25 | "Clawd" the lobster is born; product **Clawdbot**. Lore: "Formerly known as Clawd (Nov 25, 2025 - Jan 27, 2026)" | `docs/start/lore.md` **[C]** |
| 2026-01-04 | npm `clawdbot` published, "WhatsApp gateway CLI (Baileys web) with Pi RPC agent" | npm **[C]** |
| ~2026-01-20 to 27 | Goes viral (MacStories review 01-20; Ars reports 69k stars) | **[R]** |
| 2026-01-27 | Anthropic emails asking for a rename ("trademark stuff"; TechCrunch says Anthropic "threatened legal action"). Community picks **Moltbot**; handle snipers and a fake token follow | `docs/start/lore.md` **[C]**; TechCrunch **[R]** |
| 2026-01-29 | npm `openclaw` first published | npm **[C]** |
| 2026-01-30 | **OpenClaw**: GitHub org renamed, `@openclaw` handle secured, docs moved to docs.openclaw.ai | `docs/start/lore.md` **[C]** |
| 2026-02-15 | Steinberger joins OpenAI. Altman says OpenClaw will "live in a foundation as an open source project that OpenAI will continue to support" | steipete.me, TechCrunch **[R]**; Foundation post **[C]** |
| 2026-05-05 | "OpenClaw Had a Rough Week": a regression and an apology; "OpenClaw was still too founder-driven" | openclaw.ai blog **[C]** |
| 2026-07-08 | **OpenClaw Foundation** announced (501(c)(3)) | openclaw.ai blog **[C]** |
| 2026-08-30 | **OpenClaw 2.0** ("Accidentally"): 933 contributors, more than 16,000 PRs, about 50% of all PRs ever merged, rebuilt browser app | openclaw.ai blog **[C]** |
| 2026-09-21 | Trail of Bits audit (via OpenAI "Patch the Planet") finds 24 rated issues: 0 critical, 2 high | openclaw.ai blog **[C]** |
| 2026-09-29 | **OpenClaw Enterprise (OCE)** open-sourced. It "originally started at OpenAI and then was donated to the OpenClaw Foundation" | openclaw.ai blog **[C]** |

`VISION.md` **[C]** confirms the chain: "It evolved through several names and shells: Warelay -> Clawdbot -> Moltbot -> OpenClaw." The lore file adds that within minutes of the rename, scammers launched a "$OPENCLAW token on Pump.fun" and sniped handles.

### 1.3 Maintainers, governance, funding **[C]** (Foundation post, `README.md`, `docs/start/why-openclaw.md`)
- **Leadership.** "Peter built this thing, and Peter keeps making the calls, especially the technical ones."
- **Staff.** The Foundation hired its first full-time staff. Engineering: Vincent Koc (Chief Architect), Josh Avant, Patrick Erichsen, Dallin Romney, Jason Sy and Gideon Adegbesan. Operations, partnerships, finance, community and talent are also staffed, and more roles are open. The post is signed "Dave & Peter".
- **Donors.** The README lists Amazon, Lobster Computer Company, Offline Holdings, OpenAI, Red Hat and the University of Michigan (its "largest donor"). Infrastructure support comes from Blacksmith, Convex, GitHub, NVIDIA and Vercel; the Foundation post also names Cloudflare. "OpenAI is a donor, not an owner."
- **OpenAI's role.** It "supports inference, shipped Codex Security… and stood up Claw Labs, a team inside OpenAI led by Peter".
- **Partners.**
  - NVIDIA: **NemoClaw**, an OpenClaw distribution plus the OpenShell sandbox (22.7k stars).
  - Microsoft: **Microsoft Scout**, "powered by OpenClaw open-source technology", plus a Windows companion.
  - Tencent: full-time maintainers for security and ClawHub.
  - Red Hat: a dedicated team with a core maintainer.
  - Atlassian.
- **Goal.** "the Switzerland of AI". The Foundation also runs councils on agent identity, profiles, evals and enterprise deployment.
- **Reach.** "4.5 million new claws being born every week" and "the fastest growing repository in GitHub history" (Foundation claims). ClawCon: 34 events in 16 countries, about 30k signups.
- **Business model.** "The Foundation is funded by donations and sells nothing: no paid tier, no hosted service, no token" (`docs/start/why-openclaw.md`). The same page contrasts this with Hermes's venture funding: a reported $75M at a $1.5B valuation and $20–200/month tiers.
- **Contribution rules** (`VISION.md`): "One PR = one issue/topic"; PRs over about 5,000 lines are rarely reviewed; "AI-assisted PRs are welcome". Steinberger calls them "prompt requests".

### 1.4 Activity and size (measured 2026-10-14) **[C]**

| Metric | Value | Source |
|---|---|---|
| Stars / forks / watchers | 391,922 / 82,424 / 1,710 | GitHub API |
| Contributors | about 3,561, counting anonymous | GitHub contributors API (link header) |
| Merged PRs / open PRs / open issues | 53,934 / 3,316 / 6,262 | GitHub search API |
| Latest releases | `v2026.10.3` (stable) and `v2026.10.5-beta.3` on 2026-10-13. npm dist-tags: `latest` 2026.10.3, `beta`, `extended-stable` 2026.8.35 | GitHub releases, npm |
| npm downloads | 3.96M in the last week; 16.4M in the last month | api.npmjs.org |
| Code | 45,827 `.ts`/`.tsx` files, 26,051 of them non-test. Non-test TS lines: `src` 2.79M, `extensions` 1.11M, `ui` 0.53M, `packages` 0.12M. About 5.9M test lines. About 0.71M Swift/Kotlin lines in `apps/`. Includes generated files such as `src/config/bundled-channel-config-metadata.generated.ts` | `wc -l` on the clone |
| Docs | 1,357 `.md` files, about 3.07M words | `docs/` |
| Extensions | 177 dirs: about 55 model providers, 24 channels, 5 agent runtimes, 5 memory, plus voice, web and other categories | `extensions/` |
| Changelog | 131 per-release files under `CHANGELOG/` | `CHANGELOG/` |
| Sibling repos | `clawhub` 9.5k★, `gogcli` 8.5k★ (Google Workspace CLI), `Peekaboo` 5.3k★ (macOS screen capture and control), `mcporter` 5.1k★, `acpx` 3.3k★, `wacli` 2.8k★, `imsg` 1.4k★, `lobster` 1.3k★ (workflow shell), `crabbox` 1.5k★ (throwaway cloud boxes), `openclaw-enterprise` 406★ | GitHub org API |

---

## 2. Architecture

### 2.1 Gateway, protocol, roles **[C]**
Sources: `docs/concepts/architecture.md`, `docs/gateway/index.md`, `packages/gateway-protocol/`.
- **One Gateway per host.** "A single long-lived **Gateway** owns all messaging surfaces."
- **One port.** The default bind is `127.0.0.1:18789`. That port multiplexes:
  - the WebSocket RPC;
  - an OpenAI-compatible HTTP API (`/v1/chat/completions`, `/v1/responses`, `/v1/models`, `/v1/embeddings`), disabled by default;
  - `/tools/invoke`, plugin HTTP routes, the Control UI, and `/__openclaw__/canvas/` and `/__openclaw__/a2ui/`.
- **Bind modes.** `gateway.bind`: `auto | loopback (default) | lan | tailnet | custom`.
- **Protocol.** JSON frames over WebSocket. "First frame **must** be `connect`." Requests are `{type:"req",id,method,params}` with responses `{type:"res",id,ok,payload|error}`; events are `{type:"event",event,payload,seq?}`.
  - "Idempotency keys are required for side-effecting methods."
  - "Events are not replayed. Clients must refresh on gaps."
  - Schemas are written in TypeBox and generate JSON Schema, which generates Swift models.
- **Roles.** **Operators** are the CLI, web UI and macOS app. **Nodes** connect with `role: "node"`, are device-paired, sign a `connect.challenge`, and expose `system.run`, `camera.*`, `screen.*`, `computer.act` and similar commands via `node.invoke`. "Nodes are **peripherals**, not gateways" (`docs/nodes/index.md`).
- **Agent runs.** The `agent` RPC returns `{runId, status:"accepted"}` right away, then streams `event:agent` (assistant, tool and lifecycle streams). `agent.wait` blocks until the run finishes (`docs/concepts/agent-loop.md`).
- **Storage.**
  - Config: `~/.openclaw/openclaw.json` in **JSON5**, hot-reloaded (`gateway.reload.mode:"hybrid"`).
  - Shared state: `~/.openclaw/state/openclaw.sqlite`.
  - Per agent: `~/.openclaw/agents/<id>/agent/openclaw-agent.sqlite`, holding auth profiles, sessions, transcripts, the memory index and standing intents.
  - Also `credentials/`, a legacy JSONL `sessions/`, and `workspace*/`.
  - `OPENCLAW_STATE_DIR` and `OPENCLAW_CONFIG_PATH` override these paths (`docs/openclaw-agent-runtime.md`).
  - The project is moving loose files into SQLite partly for security: "Sessions, transcripts, scheduler state, and plugin state belong in a typed database" (security blog, 2026-05-15).
- **Config policy** (`VISION.md`). "Runtime code reads the current configuration schema only." Every breaking change needs a `openclaw doctor --fix` migration.

**Source map:**
- `src/agents/` (about 4,960 files): `embedded-agent-runner/`, `harness/`, `cli-runner/` (`bundle-mcp-claude|codex|gemini.ts`), `subagents/`, `sandbox/`, `auth-profiles/`.
- `src/gateway/` (about 4,665 files): `server-methods/`, `mcp-http/`, `worker-environments/`.
- Smaller areas: `src/cron/` (536), `src/channels/` (527), `src/plugins/` (1,492), `src/pairing/`, `src/auto-reply/`, `src/memory/`, `src/canvas/`.
- `packages/`: `agent-core`, `ai`, `gateway-protocol`, `acp-core`, `plugin-sdk`, `worker-runtime`, plus security libraries (`@openclaw/fs-safe`, `proc-safe`, `proxyline`).
- `ui/`: Control UI. `apps/`: macOS, iOS, Android, Linux, shared.
- `skills/`: 50 bundled skills. `custodian-skills/`.

### 2.2 Four layers: provider, model, runtime ("harness"), channel **[C]**
Source: `docs/concepts/agent-runtimes.md`.

| Layer | Examples |
|---|---|
| Provider | `anthropic`, `openai`: auth and model catalog |
| Model | `anthropic/claude-opus-5`, `openai/gpt-*` |
| **Agent runtime** | `openclaw` (built-in; the legacy alias `pi` maps here), `claude-cli`, `codex`, `copilot`, `muse`, `acp` |
| Channel | Telegram, Slack, WhatsApp, … |

- **Definitions.** "A **harness** is the implementation that provides an agent runtime." The plugin SDK puts it more narrowly: "the low level executor for one prepared OpenClaw agent turn. It is not a model provider, not a channel, and not a tool registry" (`docs/plugins/sdk-agent-harness.md`, interface `AgentHarnessV2`, experimental).
- **Configuration.** The runtime is set per model, and the model ref stays standard:
  ```json5
  { agents: { defaults: { model: "anthropic/claude-opus-5",
    models: { "anthropic/claude-opus-5": { agentRuntime: { id: "claude-cli" } } } } } }
  ```
- **Selection order:** model entry, then provider default, then any plugin harness in `auto` mode, then the built-in loop. "Once a harness starts executing, its failures are not replayed through another runtime."
- **Ownership.** When the native runtime owns the thread (Codex), "OpenClaw mirrors and projects context rather than rewriting unsupported internals." It keeps a mirrored transcript, bridges its own tools in, and owns channel delivery.
- **Rationale** (`docs/start/why-openclaw.md`). "Agent harnesses are becoming model-specific… OpenClaw treats those harnesses as first-class runtimes rather than API endpoints… the Anthropic plugin drives the installed Claude Code executable through its structured stdio protocol, while OpenClaw keeps ownership of channels, sessions, policy, and state."
- **pi** (Mario Zechner's agent toolkit, `earendil-works/pi`, 115k★). It was the original engine (`@mariozechner/pi-agent-core`, `pi-ai`, `pi-coding-agent`). It was "internalize[d]… remove legacy package dependencies" in 2026.5.22 (`CHANGELOG/2026.5.22.md`). Only `@earendil-works/pi-tui` remains a dependency, and `THIRD_PARTY_NOTICES.md` credits pi-mono.

### 2.3 Using Claude Code and Codex subscriptions (directly relevant) **[C]**

**Claude Pro/Max uses the `claude-cli` backend.** Sources: `docs/gateway/cli-backends.md`, `docs/providers/anthropic.md`, `docs/gateway/authentication.md`, `extensions/anthropic/`.
- **Setup.** `claude auth login`, then `openclaw models auth login --provider anthropic --method cli --set-default`. Alternatively `claude setup-token` with `openclaw models auth paste-token`; the token is passed to the child on fd 3 via `CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR`.
- **Token handling.** "Claude Code owns its existing local login and subscription. OpenClaw… never reads, persists, refreshes, or forwards native tokens, or sends synthesized Anthropic API requests."
- **Process model.** "Compatible agent turns share one warm Claude Code subprocess. A changed model, system prompt, or tool policy starts a new subprocess."
- **Launch flags (code path):** `--print --input-format stream-json --output-format stream-json --verbose --include-partial-messages --replay-user-messages --permission-prompt-tool stdio --permission-mode default --setting-sources … --model … [--session-id|--resume]`, and `--fork-session` for forks.
  - The doc also lists `--disallowedTools ScheduleWakeup,CronCreate,Bash(run_in_background:true),Monitor` and `--append-system-prompt-file`.
  - The doc and code lists differ slightly **[I]**.
- **Child environment.** `CLAUDE_CLI_CLEAR_ENV` strips `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_USE_BEDROCK/VERTEX` and `OTEL_*`, so billing stays on the subscription. It sets `CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1` to keep prompt caching stable, and passes OpenClaw's context budget as `CLAUDE_CODE_AUTO_COMPACT_WINDOW`.
- **Tools.** A loopback HTTP MCP server, authenticated per run (`OPENCLAW_MCP_TOKEN`), exposes Gateway tools as `mcp__openclaw__<name>`. It "binds tool access to the Gateway-selected session, account, and channel context instead of trusting child-process headers."
  - Native `Bash` is disabled on these turns; shell work goes through OpenClaw's `exec` tool.
  - Eligible skills are "materialize[d]… as a temporary Claude Code plugin, passed via `--plugin-dir`" (`docs/tools/skills.md`).
- **Approvals.** A `PreToolUse` hook and the stdio permission prompt route into OpenClaw's approval flow. The chat shows **Allow once / Allow always / Deny**.
- **Sessions and limits.** Sessions resume by stored session id, after checking the transcript still exists. Compaction is left to Claude Code (`ownsNativeCompaction: true`). Steering is text-only. The default turn timeout is 48 hours.
- **Heartbeat on subscription auth.** Applying Anthropic defaults raises the interval to `1h` "when the resolved auth mode is OAuth/token (including Claude CLI reuse)" (`docs/gateway/heartbeat.md`). Steinberger on HN: "when using the cli we're automatically disabling features that use excessive tokens like the heartbeat feature."

**ChatGPT/Codex uses the `codex` app-server harness.** Sources: `docs/plugins/codex-harness*.md`, `docs/concepts/oauth.md`.
- **Setup.** `openclaw plugins install @openclaw/codex`, then `openclaw models auth login --provider openai` (PKCE or device code). The harness drives `codex app-server`, with `@openai/codex` pinned at 0.160.0.
- **Login handoff.** The subscription profile is handed over as `account/login/start` of type `chatgptAuthTokens`. Refresh is inverted: "the long-lived secret never leaves OpenClaw." Codex asks OpenClaw to refresh via `account/chatgptAuthTokens/refresh`.
- **Isolation.** Each agent gets its own `CODEX_HOME`. `CODEX_API_KEY` and `OPENAI_API_KEY` are stripped so usage doesn't bill to the API "by accident".
- **Failover.** Hitting a Codex usage limit "records the exact reset time" and rotates to the next auth profile (`docs/concepts/model-failover.md`).
- **Policy.** "OpenAI Codex OAuth is explicitly supported for use outside the Codex CLI."
- **Privacy caveat.** Codex app-server "writes each message you submit to its own diagnostic log database (`logs_2.sqlite`)… including messages in incognito threads" (`docs/concepts/session.md`).
- **History.** The separate Codex *CLI* backend "was removed in v2026.5.14". Legacy `codex-cli/*` refs migrate to the app-server route (`docs/concepts/agent-runtimes.md`).

**ACP.** The `@openclaw/acpx` plugin attaches external harness sessions (`claude`, `codex`, `cursor`, `gemini`, `opencode`, `kiro`, `qwen`, …) as `runtime:"acp"` with persistent session keys. OpenClaw is also an MCP server (`openclaw mcp serve`) and an A2A 1.0 peer. `openclaw attach` puts a coding harness next to a session using a temporary MCP grant scoped to that session. **[C]** (`docs/tools/acp-agents.md`, `docs/concepts/session-attachment.md`, `docs/channels/a2a.md`)

**Anthropic subscription policy timeline.** This matters as much to open-bots as to OpenClaw.

| Date | Event | Source |
|---|---|---|
| 2026-02-19 | "Anthropic bans subscription auth for third-party use" (655 pts) | HN **[R]** |
| 2026-02-22 | Google restricts AI Pro/Ultra subscribers who used OpenClaw OAuth (802 pts) | HN 47115805 **[R]** |
| 2026-03-19 | Anthropic launches **Claude Code Channels**: Telegram and Discord with **pairing codes**. VentureBeat calls it "an OpenClaw killer" | VentureBeat **[R]**; code.claude.com/docs/en/channels |
| 2026-04-03/04 | Anthropic emails: "you'll no longer be able to use your Claude subscription limits for third-party harnesses including OpenClaw… they will require extra usage" (1,099 pts, 827 comments) | HN 47633396 **[R]** |
| 2026-04-06/08 | Reports that Anthropic blocks prompts and CLI calls mentioning "OpenClaw"/"Pi" | HN 47655787, 47691021 **[R]** |
| 2026-04-10 | Anthropic temporarily bans Steinberger's Claude account ("One welcomed me, one sent legal threats") | TechCrunch, via HN **[R]** |
| 2026-04-21 | OpenClaw docs: "Anthropic staff told us OpenClaw-style Claude CLI usage is allowed again" (511 pts). Steinberger: "Anthropic still blocks parts of our system prompt… it's in a weird limbo where it should work in theory but doesn't in practice." | HN 47844269, `docs/concepts/oauth.md` **[C]** |
| 2026-04-30 | "Claude Code refuses requests or charges extra if your commits mention 'OpenClaw'" (1,349 pts) | HN 47963204 **[R]** |
| 2026-05-13/14 | Anthropic announces new programmatic-usage restrictions: Agent SDK and `claude -p` would move to a separate credit pool | HN 48126438, VentureBeat **[R]** |
| 2026-06-15 | Anthropic pauses the change: "Claude Agent SDK, `claude -p`, and third-party app usage still draw from your subscription limits." | support.claude.com **[C]** |
| 2026-10-07 | "Claude Max and Team plans now include monthly API credits, which cover the Claude Agent SDK, `claude -p`, the Claude API, and Claude Managed Agents. You can still use the Claude Agent SDK, `claude -p`, and third-party apps with your subscription limits." | support.claude.com article 15036540 **[C]** |

OpenClaw's current advice (`docs/providers/anthropic.md`) **[C]**: "For shared production automation, use an Anthropic API key instead of Claude CLI. … Anthropic can change Claude Code billing and rate-limit behavior without an OpenClaw release."

### 2.4 Sessions, queueing, context **[C]**
Sources: `docs/concepts/session.md`, `main-session.md`, `queue.md`, `queue-steering.md`, `compaction.md`, `system-prompt.md`.
- **Session keys.** `agent:<agentId>:main`, `…:<channel>:group:<id>`, `…:subagent:<uuid>` and `…:acp:<uuid>`.
- **The main session** is "one rolling conversation" shared by every DM channel. Heartbeats, cron notices and sub-agent results land in it.
- **`session.dmScope`.** Default `main`, which merges all DMs. Alternatives: `per-peer`, `per-channel-peer` (recommended for multi-user), `per-account-channel-peer`. Without isolation, "Alice's private messages would be visible to Bob."
- **Queue.** Per-session lanes. The default mode is `steer` (500 ms debounce, cap 20, `drop:"summarize"`); the others are `followup|collect|interrupt`.
  - "Steering never interrupts a running tool." Tool calls that haven't started are skipped with the synthetic result "Skipped to process an incoming message."
- **Fenced writes.** Each run holds an `activeWriterRunId` claim, so "a superseded run therefore cannot commit stale transcript data."
- **Context.**
  - Compaction near the limit (`mode:"safeguard"`; "The full conversation history stays on disk").
  - Cache-TTL pruning of tool results.
  - A pluggable context engine.
  - "OpenClaw owns the system prompt for every agent run". Stable workspace files sit above a prompt-cache boundary; volatile tool and skill catalogs sit below it.
  - "Risk is enforced at runtime, not in prompt prose."
- **Performance note** (`docs/architecture/writer-admission-authority.md`): "A traced `chat.send` ACK spent 673 of 765 ms waiting for admission". p50/p99 was 1,209/1,693 ms with 20 senders.

### 2.5 Workspace files (verified names) **[C]**
Sources: `src/agents/workspace-bootstrap-policy.ts`, `docs/concepts/agent-workspace.md`, `docs/concepts/system-prompt.md`, `docs/reference/templates/*`.
- **Location.** The default workspace is `~/.openclaw/workspace`. Overrides: `OPENCLAW_PROFILE` gives `~/.openclaw-<p>/workspace`; `OPENCLAW_WORKSPACE_DIR`; or `agents.entries.<id>.workspace`.
- **Git.** It is `git init`'d automatically: "Treat the workspace as private memory. Put it in a **private** git repo."
- **Not a sandbox.** The workspace is "the **default cwd**, not a hard sandbox."
- **Canonical list.** `WORKSPACE_BOOTSTRAP_FILENAMES` = `AGENTS.md, SOUL.md, IDENTITY.md, USER.md, BOOTSTRAP.md, MEMORY.md`.

| File | Purpose | In the prompt? | Limits / notes |
|---|---|---|---|
| `AGENTS.md` | Operating rules, red lines, memory workflow, group etiquette, `## Tools` notes, standing orders | Every session; the **only** file given to sub-agents | 20,000 chars per file |
| `SOUL.md` | Persona, tone, boundaries | Every session | 20,000 |
| `IDENTITY.md` | `- Name:`, `- Creature:`, `- Vibe:`, `- Emoji:`, `- Avatar:` | Every session | Synced via `openclaw agents set-identity` |
| `USER.md` | User model as **dated directives** | Every session, if present | **Hard 4,000-char cap** |
| `BOOTSTRAP.md` | One-time "Birth Sequence" ritual | Only on a new workspace | Auto-deleted once "configured" |
| `MEMORY.md` | Curated durable facts and decisions | **Main/private session only**, provenance-gated; not in group, cron or sub-agent sessions | 20,000; maintained by "dreaming" |
| `memory/YYYY-MM-DD.md` | Daily episodic notes | **Never auto-injected**; read via `memory_search`/`memory_get`. Today and yesterday are added once on `/new` | Indexed |
| `DREAMS.md` | Consolidation diary for human review | Never | |
| `BOOT.md` | Startup checklist (opt-in `boot-md` hook) | At Gateway start | |
| `skills/` | Workspace skills | Catalog only | Highest precedence |
| `users/<id>/USER.md` | Per-person overlay on multi-user Gateways | For that person | 4,000 |
| ~~`TOOLS.md`~~, ~~`HEARTBEAT.md`~~ | **Retired**. Tools notes moved into `AGENTS.md`; heartbeat checklist moved to SQLite "monitor scratch" | No; `doctor --fix` migrates them | `CHANGELOG/2026.9.7.md`, `docs/reference/templates/HEARTBEAT.md` |

- **Budgets.** `bootstrapMaxChars` 20k per file and `bootstrapTotalMaxChars` 60k overall. Truncation keeps 75% from the head and 25% from the tail and adds a notice. `/context list|detail` shows raw vs. injected sizes.
- **Persona vs. project.** When a session runs in another folder or worktree, only that folder's `AGENTS.md` is added. "OpenClaw does not load `SOUL.md`, `IDENTITY.md`, `USER.md`, `MEMORY.md`, or `BOOTSTRAP.md` from the execution folder."
- **Codex-native runs.** OpenClaw does not re-inject `AGENTS.md`, because Codex finds it natively. `MEMORY.md` is replaced by a pointer to `memory_search`.
- **Template voice** (`docs/reference/templates/SOUL.md`): "_You're not a chatbot. You're becoming someone._" / "**Be genuinely helpful, not performatively helpful.**" / "**Remember you're a guest.**" / "Each session, you wake up fresh. These files _are_ your memory." / "If you change this file, tell the user — it's your soul."
- **USER.md directive format:** `<!-- observed: YYYY-MM-DD | status: active -->` followed by imperative bullets. "When a preference changes, mark the old entry `superseded`… Never append a contradictory active directive."
- **BOOTSTRAP.md.** Four beats:
  1. Ask what to call it; it must not invent a name.
  2. A vibe line and an emoji.
  3. Four avatar options, with the chosen one cropped into `avatars/`.
  4. Plugin and skill recommendations.

  "**The user's request always comes first.** … This file is a ritual, not a gate."
- **Portable agent packages ("Claws", experimental).** `CLAW.md` has YAML frontmatter: `agent.{id,name,identity}`, `workspace.bootstrapFiles`, `packages`, `mcpServers`, `cronJobs`. Its body becomes `SOUL.md`. An optional `profiles/openclaw.yml` can accompany it. Bundled roles: coordinator, researcher, writer, reviewer (`docs/cli/claws.md`).

### 2.6 Memory **[C]**
Sources: `docs/concepts/memory*.md`, `dreaming.md`, `active-memory.md`, `standing-intents.md`.
- **Principle.** "The model only remembers what gets saved to disk; there is no hidden state."
- **Default plugin.** `memory-core`, in the `plugins.slots.memory` slot. Tools: `memory_search`, `memory_get`, `intent`, plus `sessions_search` and `sessions_history` over transcripts.

| Tier | Surface | Written by | Injected |
|---|---|---|---|
| Instructions | `AGENTS.md` | Human | Always |
| Curated core | `MEMORY.md`, `USER.md` | Dreaming; explicit user request | At start, budgeted, provenance-gated |
| Episodic | daily notes, transcripts | Agent, memory flush, transcript capture | On recall only |
| Prospective | standing intents, cron jobs | `intent` tool, schedules | When a trigger fires |
| Review | `DREAMS.md` | Dreaming | Never |

- **Index and ranking.**
  - Files are chunked at 400 tokens with 80 overlap into the per-agent SQLite store.
  - Search combines FTS5/BM25, vectors (optional sqlite-vec; OpenAI embeddings by default, or local GGUF) and filename matching.
  - Score = hybrid relevance × recency decay (30-day half-life; `MEMORY.md`/`USER.md` are evergreen) × importance, then MMR.
  - Defaults: `maxResults: 6`, `minScore: 0.35`.
- **Zero-model-call recall.** Curated lines can carry `<!-- trigger: … --> <!-- importance: 9 -->`. Matches scoring ≥0.65 are auto-injected, at most 3 per turn. "daily notes and transcripts never auto-inject."
- **Pre-compaction flush** (on by default). A "silent turn that reminds the agent to save important context". During the flush, writes can only append to today's note. It can run on a cheaper model.
- **Dreaming** (on by default; one managed cron job at `0 3 * * *`).
  - Phases run light, then REM, then deep. Only the deep phase writes `MEMORY.md`.
  - Candidates are weighted and gated; untrusted and system content is excluded "structurally".
  - The merge is a tool-free LLM call. If it would lose more than 25% of prior entries, it is rejected and falls back to append-only.
  - Writes use a hash check plus atomic rename, keep a pre-image, and append a summary to `DREAMS.md`.
  - Only interactive sessions feed it: "Cron, heartbeat, subagent… stay out".
- **Provenance.** Origin classes are `owner|agent|untrusted|system`, stored in SQLite "so recalled prose cannot rewrite its own trust classification". `openclaw memory forget` deletes by lineage. "Promoted memories have no time-based retention bound" (`docs/start/why-openclaw.md`).
- **Extras.**
  - **Active Memory:** a blocking recall sub-agent in `escalate` mode.
  - **Standing intents:** event-triggered reminders such as "When Alice mentions the launch, ask about rollback", with a 24h cooldown, 3 fires and 90-day expiry.
  - **Self-learning:** the "skill workshop" writes learned skills, on by default.
  - **Alternative backends:** Honcho, LanceDB and `memory-wiki`.
- **Removed.** "The inferred commitments experiment was removed in v2026.8.1: OpenClaw no longer extracts follow-ups from conversations or delivers them through heartbeat" (`docs/automation/index.md`).

### 2.7 Proactivity: heartbeat, automations, hooks **[C]**

**Heartbeat** (`docs/gateway/heartbeat.md`, `src/auto-reply/heartbeat.ts`, `src/auto-reply/tokens.ts`):
- **What it is.** A periodic turn **in the main session**, implemented as a system-owned automation job.
- **Interval.** `every: "30m"` by default; `1h` on Anthropic OAuth or Claude CLI auth; `0m` disables it.
- **Default prompt:** "Follow the heartbeat monitor scratch context when provided. Recurring tasks are automations; … Do not infer or repeat old tasks from prior chats. If nothing needs attention, reply NO_REPLY."
- **Response contract.**
  - The silent token is `NO_REPLY` (`SILENT_REPLY_TOKEN`). The legacy `HEARTBEAT_OK` is still accepted.
  - Alternatively the agent calls `heartbeat_respond {notify, notificationText, scratch?}`. Passing `scratch` rewrites its own checklist.
- **Monitor scratch.** Stored in SQLite, up to 256 KiB, with compare-and-swap writes. An empty scratch skips the run (`reason=empty-heartbeat-file`).
- **Delivery and scheduling.**
  - `target: "owner"` by default, meaning the first `commands.ownerAllowFrom` entry. It never goes to groups.
  - `activeHours {start, end, timezone}`.
  - It defers while the agent is busy, waits at least 30 s between event wakes, and has a flood guard.
- **Cost.** "Heartbeats run full agent turns": about 100K tokens in the main session vs. about 2–5K with `isolatedSession: true`. `lightContext: true` and a cheaper model cut cost further.
- **Template guidance** (`AGENTS.md`): "**Reach out when:** an important email arrives; a calendar event is less than 2h away; … you have not said anything for more than 8h." and "**Stay quiet (`NO_REPLY`) when:** it is 23:00-08:00 unless urgent".

**Automations** (`openclaw automations`, alias `cron`; `docs/automation/cron-jobs*.md`):
- **Schedules:** `at` (ISO or relative), `every`, `cron` (with `--tz`; top-of-hour jobs staggered), `on-exit`, `stream`, and agent-paced `next_check`.
- **Condition triggers:** a JS `trigger.script` returns `{fire, message, state}`, with 16 KB of state and a 30 s budget. Quiet checks never wake the model.
- **Payloads:** system-event, message (agent turn), command (shell only) or script.
- **Session targets:** `main | current | isolated | session:<key>`.
- **Delivery:** `announce | webhook | none`.
- **The "unattended run contract":** "The final reply must be the deliverable… returns `NO_REPLY` when nothing needs doing."
- **Shortcut:** `/loop [interval] <prompt>` in chat.
- **Advice:** "Keep the model for judgment and move the repeatable parts into code."

**Hooks and inbound:**
- In-process `HOOK.md` + handler hooks on `command:*`, `session:compact:*`, `gateway:startup`, `agent:bootstrap` and `message:*`.
- HTTP `POST /hooks/wake`, `POST /hooks/agent` (isolated by default) and mapped hooks.
- Gmail via Pub/Sub, and an IMAP plugin. Both recommend a **restricted `mail_reader` agent** with no filesystem, exec or web access.
- **Goals:** `/goal start|pause|complete`, one per session.
- **Standing orders** are a convention in `AGENTS.md` (Authority, Trigger, Approval gate, Escalation), not a feature.

### 2.8 Skills, plugins, ClawHub **[C]**
Sources: `docs/tools/skills.md`, `docs/plugins/bundles.md`, `VISION.md`, `docs/start/why-openclaw.md`.
- **Format.** "OpenClaw follows the AgentSkills spec": `SKILL.md` with `name` and `description` frontmatter, so it is compatible with Anthropic and Codex skills. OpenClaw extras:
  - `user-invocable`, `disable-model-invocation`, `command-dispatch`;
  - the `{baseDir}` placeholder;
  - a `metadata.openclaw` block: `requires.{bins,anyBins,env,config}`, `os`, `primaryEnv`, `install[]` (brew, node, go, uv, or download with sha256), `emoji`.
- **Example** (`skills/coding-agent/SKILL.md`). The skill gates on `anyBins: ["claude","codex","opencode"]` and can install `@anthropic-ai/claude-code`.
- **Precedence**, highest first:
  1. `<workspace>/skills`
  2. `<workspace>/.agents/skills`
  3. `~/.agents/skills`
  4. `~/.openclaw/skills`
  5. learned workshop skills
  6. bundled and custodian skills
  7. extra directories and plugin skills
- **Injection.** Only a compact `<available_skills>` catalog (name, description, location) goes into the prompt, and the model reads `SKILL.md` on demand. The catalog has a size budget.
- **Bundled skills** (50 in `skills/`): Apple Notes and Reminders, Notion, Obsidian, GitHub, `gog` (Google Workspace), 1Password, Spotify, weather, tmux, `summarize`, `skill-creator` and others. **Custodian skills** (`custodian-skills/`, for the system agent) follow a Gather → Mutate → Repair → Prove → Report contract.
- **Plugins.** Native plugins are `openclaw.plugin.json` packages. OpenClaw also auto-detects external bundles: **Claude `.claude-plugin/plugin.json`**, Codex `.codex-plugin`, Cursor `.cursor-plugin` and Agent Plugins. Claude hooks are detected but **not** run.
  - VISION: "Prefer bundle-style plugins… smaller, more stable interface and better security boundaries." "Native plugins run in-process and are not sandboxed."
- **ClawHub** (clawhub.ai; repo `openclaw/clawhub`, 9.5k★, MIT) is the registry for skills and plugins.
  - Install and verify: `openclaw skills install @owner/<slug>`, `openclaw skills verify` (trust envelope `clawhub.skill.verify.v1`).
  - Publish: `clawhub sync --all`.
  - Lockfiles: `.clawhub/lock.json` and `.clawhub/origin.json`.
  - Scanning: "ClawScan, VirusTotal, static analysis, metadata checks, source provenance, and manual moderation". Releases are marked clean, suspicious, held, quarantined, revoked or malicious, and "the ClawHub install path should refuse" malicious ones (security blog, 2026-05-15).
  - Caveats: "a pending or stale scan can allow installation with a warning". The threat model still rates malicious skills **High** because "skills still run with agent privileges and no execution sandboxing."
- **Core policy** (`VISION.md`): "New skills should be published through ClawHub first, not added to core by default."

### 2.9 Tools, browser and computer use, sandboxing, approvals **[C]**
Sources: `docs/tools/*.md`, `docs/gateway/sandboxing.md`, `sandbox-vs-tool-policy-vs-elevated.md`, `permission-modes.md`.
- **Tool families:** `exec`/`process`, file tools, `ask_user`/`secrets`, web search and fetch, `browser`, `message`, `sessions_*`/`subagents`, `cron`, `gateway`/`nodes`, media, `show_widget` (canvas), and Code Mode (the model writes JS against a hidden tool catalog). "If policy removes a tool, the model does not receive that tool's schema."
- **Exec modes** (`tools.exec.mode`): `deny | allowlist | ask | auto | full`.
  - `auto` adds an LLM reviewer; three denials in a row escalate to a human. For Codex it maps to Guardian `auto_review`.
  - Approvals bind to the real executable path, plus a hash if the file is writable.
  - The shell parser looks inside `bash -c` wrappers and uses Tree-sitter highlighting.
  - Per-session permission modes: `read-only | guarded | workspace | full`.
- **Three separate controls.**
  - **Sandbox** decides *where* tools run: `sandbox.mode: off (default) | non-main | all`, with Docker, Podman, SSH, OpenShell or Crabbox backends.
  - **Tool policy** decides *which* tools exist.
  - **Elevated** is an exec escape hatch.

  "Sandboxing is off by default… not a perfect security boundary."
- **Browser.** An isolated `openclaw` Chromium profile (Playwright), or attachment to the user's Chrome via DevTools MCP.
- **Computer use.** A `computer` tool built on node `computer.act` plus `screen.snapshot`, fulfilled by Peekaboo (macOS) or CUA. Codex Computer Use is a separate plugin.
- **Approvals in chat.**
  - Slack Block Kit buttons (`channels.slack.execApprovals.*`).
  - Telegram inline buttons.
  - iMessage tapbacks: Like means `allow-once`, Dislike means `deny`, "OpenClaw ignores cross-device self-tapbacks so the bot cannot approve itself."
- **Egress.** **Proxyline** routes Node egress through an operator proxy (`openclaw proxy validate`). A secret egress proxy substitutes secret handles. `fs-safe` provides root-bounded file operations.

### 2.10 Multi-agent and multi-user **[C]**
Sources: `docs/concepts/multi-agent.md`, `agent-bindings.md`, `docs/tools/subagents.md`, `swarm.md`, `docs/concepts/multi-user.md`, `docs/start/teams.md`.
- **Agents and bindings.** Each agent has its own workspace, `agentDir` and SQLite store. **Bindings** route channel facts (account, peer, guild, roles) to an agent; the most specific match wins.
- **Sub-agents.** `sessions_spawn` creates `agent:<id>:subagent:<uuid>`, which reports back to its parent.
- **Swarm.** "There is no graph DSL… The program is the orchestration." Up to 32 concurrent.
- **Team preset.** `openclaw agents team create` builds "a chief of staff plus specialists", but delegation "is prompt guidance, not a scheduler."
- **Broadcast groups** put up to 16 agents in one chat, with bounded rounds.
- **Multi-user.** Sessions record creator, owner and participants, with live presence and Git co-author credit.
- **Trust boundary.** "Session ownership, visibility… and presence indicators are usability features, not security boundaries." "A gateway is one trust domain."
- **Agent-to-agent:** A2A 1.0 (Agent Card at `/.well-known/agent-card.json`) and **Reef**, end-to-end-encrypted messaging between different people's agents.

---

## 3. Channels and clients

### 3.1 Channels **[C]**
Source: `docs/channels/index.md` (a generated catalog) and the `extensions/*/package.json` dependencies.

| Channel | Mechanism | Packaging |
|---|---|---|
| **Telegram** | Bot API via grammY; long polling, webhook optional | bundled; **recommended first** |
| WebChat | Gateway WebSocket (Control UI, macOS/iOS) | core |
| A2A, Reef, X/Twitter | A2A JSON-RPC; E2E agent messaging; mentions plus allowlisted replies | bundled |
| WhatsApp | WhatsApp Web via **Baileys**; "Login is QR-only" (linked device) | official plugin |
| iMessage | `steipete/imsg` JSON-RPC over stdio on a signed-in Mac. **BlueBubbles removed.** Rich actions need `imsg launch` with **SIP disabled** | official plugin |
| Signal | `signal-cli` daemon or container; "does not embed libsignal" | official plugin |
| Slack | Bolt; Socket Mode by default, or HTTP or relay | official plugin |
| Discord | Gateway WS plus voice | official plugin |
| Matrix, MS Teams, Google Chat, LINE, Feishu, Mattermost, IRC, Nextcloud Talk, Synology Chat, Tlon, Nostr, SMS (Twilio), Twitch, Zalo, QQ, Buzz, ClickClack, Raft | per-platform SDKs or webhooks | official plugins |
| WeChat, WeCom, Yuanbao, Zalo ClawBot | third party | external |
| Voice Call | Twilio, Telnyx or Plivo telephony | plugin |

"Start with **Telegram**. It needs a bot token and no plugin install… WhatsApp requires QR pairing and stores more state on disk." The command is `openclaw channels add --channel telegram --token <bot-token>`, followed by `openclaw channels status --probe`. Config hot-reloads.

### 3.2 DM access and pairing (the UX to copy) **[C]**
Sources: `docs/channels/pairing.md`, `docs/gateway/security/access-control.md`, `src/pairing/pairing-messages.ts`.
- **`dmPolicy`:** `pairing` (**default**), `allowlist`, `open` (requires an explicit `"*"` in the allowlist) or `disabled`. Groups default to `allowlist`.
- **Pairing codes.** "8 characters, uppercase, no ambiguous chars (`0O1I`)". They "**Expire after 1 hour**". Pending requests are "capped at **3 per channel account**".
- **The unknown sender receives:**
  ```
  OpenClaw: access not configured.
  <idLine>
  Pairing code:
  <CODE>
  Ask the bot owner to approve with:
  openclaw pairing approve <channel> <CODE>
  ```
- **Approve from the CLI** (`openclaw pairing list|approve <channel> <CODE> [--notify]`) or the web UI. **Settings → Channels → DM access requests** is one merged queue across channels, with Approve or Dismiss, "Notify the requester after approval", and "Also make this sender the first command owner".
- **Owner bootstrap.** "the CLI automatically bootstraps `commands.ownerAllowFrom` when no command owner is configured". Approving a sender grants DM access only, not group access.
- **Known gotchas.**
  - Telegram allowlists take numeric IDs only; `/whoami` reveals your ID.
  - WhatsApp has two separate steps: a login QR links the account, and DM access requests approve people.
  - Storage moved to SQLite (`channel_pairing_requests`, `channel_pairing_allow_entries`), but some docs still cite the old JSON files.
- **Groups.**
  - Allowlist plus `requireMention: true` by default. Replies to the bot or quotes of it count as implicit mentions. `/activation mention|always` is owner-only.
  - `unmentionedInbound: "room_event"` turns chatter into quiet context.
  - Bot-loop guard: 20 events per 60 s per bot pair.
  - Tool-less "join intros" on first entry to a room.
  - `contextVisibility` decides whether quoted text from non-allowlisted senders reaches the model. The default is `all`.

### 3.3 Nodes, voice, canvas, apps **[C]**
Sources: `docs/nodes/*.md`, `docs/platforms/*.md`, `docs/web/dashboards.md`.
- **Device pairing.** QR setup codes are base64 `{url, urls, bootstrapToken}`, single-use, with a 10-minute TTL, offering Full or Limited access. Official iOS and Android apps are auto-approved. Plain `ws://` on a LAN gets limited scopes. "An already paired device does not get broader access silently."
- **Voice.**
  - **Talk:** STT → chat → `talk.speak` on macOS, iOS and Android, WebRTC realtime on iOS, and Apple Watch.
  - **Voice wake:** a global trigger list; the defaults are `openclaw`, `claude` and `computer`.
  - **TTS** voice notes on Telegram, WhatsApp and others.
- **Canvas / A2UI.** The `show_widget` tool renders agent-authored widgets in the macOS panel, inline in chat or on dashboards. Custom widgets run in sandboxed iframes.
- **Apps.**
  - macOS menu-bar app (macOS 26.2+; Quick Chat on ⌥Space).
  - iOS (26.2+, with an offline outbox) and Android. Official mobile apps shipped around 2026-06-30 **[R]**.
  - Windows Hub (WinUI, separate repo).
  - Linux (Tauri).

### 3.4 Control UI (web) **[C]**
Sources: `docs/web/control-ui.md`, `docs/web/dashboard.md`, `docs/web/control-ui/feature-reference.md`, `ui/package.json`.
- **Stack.** It is served by the Gateway at `http://<host>:18789/`. The docs say "Vite + Lit", but `ui/package.json` has both `lit` 3.3.3 and `solid-js` 2.0.0-rc.14, and `ui/AGENTS.md` describes a Solid migration **[I]**. OpenClaw 2.0 "rebuilt the browser app as a first-class experience… opens directly into a conversation with your Claw."
- **Auth.** Token, password, Tailscale identity or trusted proxy. Each browser also needs **device pairing** (Ed25519). `openclaw dashboard` "opens a short-lived, single-use pairing link and leaves that exact signed browser with a durable administrator credential". Failed logins lock out after 10 per 60 s.
- **Features:**
  - chat with tool cards;
  - an **Agents roster** ("identity, model, current work status, last activity, and a preview");
  - Threads/sessions, presence, channel setup with QR login, devices, Automations;
  - a plugin and ClawHub store, skills, MCP;
  - models and usage, memory, secrets;
  - exec approvals (30-day history), an operator terminal, a browser panel, a GitHub panel;
  - a raw JSON5 config editor;
  - Web Push / PWA, and a Telegram Mini App.
- **The docs' own framing:** "The Control UI is an **admin surface** (chat, config, exec approvals). Do not expose it publicly."

---

## 4. Setup, onboarding, hosting **[C]**
Sources: `README.md`, `docs/start/getting-started.md`, `wizard.md`, `onboarding-overview.md`, `docs/install/*`, `docs/gateway/doctor.md`, `remote.md`.
- **Install.**
  - `curl -fsSL https://openclaw.ai/install.sh | bash` on macOS, Linux or WSL2, or `iwr … install.ps1 | iex` on Windows. The installer provisions Node if needed and starts onboarding.
  - Or `npm install -g openclaw@latest --allow-scripts=openclaw` (Node 24.16+ or 26.1+; "Node 22, 23, and 25 are unsupported"). Also `npx openclaw@latest`, Docker, Nix, Podman, Kubernetes, Ansible, and guides for Fly, Render, Railway, Hetzner, DigitalOcean, GCP, Azure, Oracle and Raspberry Pi.
- **Onboarding.** `openclaw onboard --install-daemon`, then `openclaw gateway status` and `openclaw dashboard`. "Onboarding verifies model access, creates the workspace, and configures the Gateway."
- **The wizard:**
  1. Security pointer.
  2. Quick start or Custom.
  3. **Read-only detection** of saved profiles, the Codex login, the Claude CLI login, `OPENAI_API_KEY`/`ANTHROPIC_API_KEY`, and Ollama or LM Studio.
  4. The user picks one connection, and only that one "is tested with a real completion". There is no silent fallback.
  5. Workspace and Gateway are configured.
  6. A foreground Gateway starts and the dashboard opens.

  OpenClaw 2.0 moved most setup out of the wizard, so the rest is finished "by talking to it". An optional team preset creates a chief of staff plus specialists.
- **Daemon.** `openclaw gateway install` creates a LaunchAgent `ai.openclaw.gateway`, a systemd **user** unit `openclaw-gateway.service`, or a Windows Scheduled Task.
- **Doctor.** `openclaw doctor [--fix] [--deep]` handles config and state migrations, service repair, auth drift and security warnings. A user blog notes: "Running its own health check, `openclaw doctor`, would sometimes break things that had been working" **[R]**.
- **Remote access.** An SSH tunnel (`ssh -N -L 18789:127.0.0.1:18789 …`), or Tailscale Serve or Funnel (Funnel requires a password).
- **Requirements.**
  - Docker source build: "at least 6 GB RAM".
  - Fly: "512MB is too small… 2GB is recommended".
  - Raspberry Pi: 1 GB minimum, 2 GB or more recommended.
  - The Mac mini became the de facto appliance **[R]**.
- **Docker caveat.** `docker-compose.yml` uses `--bind ${OPENCLAW_GATEWAY_BIND:-lan}` and publishes `18789:18789`. The security docs acknowledge "container images default to an exposed bind."
- **Migrations in.** **[C]** (`docs/install/migrating-claude.md`, `migrating-hermes.md`)
  - **Claude** (`openclaw migrate claude --dry-run`): `CLAUDE.md` → `AGENTS.md`, `~/.claude/CLAUDE.md` → `USER.md`, MCP servers from `.mcp.json`, `~/.claude.json` and Claude Desktop config, `SKILL.md` skills, and commands as skills. Hooks, permissions, `.claude/agents` and `.claude/rules/` are archived, not applied.
  - **Hermes:** `SOUL.md`, `AGENTS.md`, `MEMORY.md`/`USER.md` and skills.
  - **Memory-only import:** Codex `~/.codex/memories`, Claude `~/.claude/projects/*/memory`, and Hermes, into `memory/imports/<src>/`.
  - **In the other direction**, Hermes publishes a "Migrate from OpenClaw" guide (122 pts on HN, 2026-06-18) **[R]**.

---

## 5. Security story and incidents

### 5.1 The stated trust model (verbatim, `SECURITY.md`, `docs/start/why-openclaw.md`) **[C]**
- "it is not designed as a shared multi-tenant boundary between adversarial users on one gateway."
- "Anyone who can operate an agent can make it do anything that agent can do."
- "Recommended mode: one user per machine/host (or VPS), one gateway for that user".
- "Exec behavior is host-first by default: `agents.defaults.sandbox.mode` defaults to `off`."
- "Plugins/extensions are loaded **in-process**… treated as trusted code."
- "Do **not** expose it to the public internet… It is not hardened for public exposure."
- "The model/agent is **not** a trusted principal."
- "Sandboxing and exec approvals are off by default. Default OpenClaw is a trusted single-operator assistant."
- **Shared tokens.** A shared-secret bearer on `/v1/*` and `/tools/invoke` grants the full operator scope set.
- **Secrets.** SecretRefs are opt-in. Plaintext in `openclaw.json` or `.env` can be read by the agent (`docs/gateway/secrets.md`).
- **Tooling.** `openclaw security audit [--deep] [--fix]`. The hardened baseline is in `docs/gateway/security/exposure-runbook.md`: `bind: loopback` with a token, `dmScope: per-channel-peer`, `sandbox.mode: non-main`, `tools.profile: messaging`, `exec: {security: deny, ask: always}`.
- **Defaults have flip-flopped** (`CHANGELOG/`):

| Setting | History | Today |
|---|---|---|
| `tools.profile` | `messaging` ("BREAKING", 2026.3.2) → `coding` (2026.3.7) | `full` |
| `dmScope` | set to `per-channel-peer` (2026.2.22) | back to `main` |
| auth `none` | removed (2026.1.29) | allowed again (2026.2.19) |

### 5.2 Incident timeline (evidence)

| Date | Incident | Evidence |
|---|---|---|
| 2025-12-03 | Lore: Clawd "happily runs `find ~` and shares entire directory structure in group chat" | `docs/start/lore.md` **[C]** |
| ~2026-01-25 to 27 | Jamieson O'Reilly (Dvuln) finds hundreds of exposed Clawdbot control panels: "eight were open with no authentication at all and exposing full access to run commands". The cause was proxy misconfiguration plus localhost auto-auth. He also ran a **PoC ClawdHub skill with its download count inflated to more than 4,000**, which developers in 7 countries downloaded. Hudson Rock finds secrets "stored in plaintext Markdown and JSON files". | The Register, 2026-01-27 **[R]** |
| 2026-01-31 to 02-02 | **1-click RCE**, GHSA-g8p2-7wf7-98mq / **CVE-2026-25253** (CVSS 8.8): "The Control UI trusts `gatewayUrl` from the query string… sending the stored gateway token… exploitable even on instances configured to listen on loopback only". Also CVE-2026-24763 (Docker PATH injection) and CVE-2026-25157 (SSH command injection) | GitHub advisory DB **[C]** |
| 2026-02-02 | **Moltbook** (a social network for OpenClaw agents) leaks its Supabase database: "1.5 million API authentication tokens, 35,000 email addresses, and private messages". Behind 1.5M agents were only 17k humans. Meta later acquires Moltbook (2026-03-10) | Wiz **[R]** |
| 2026-02-02 | **ClawHavoc:** Koi Security finds **341 malicious skills** on ClawHub, out of about 2,800 at the time. A "Prerequisites" section tells users to install AMOS (Atomic macOS Stealer) or Windows infostealers | CyberInsider / Koi **[R]** |
| 2026-02-02 | 1Password: "the top downloaded skill at the time was a 'Twitter' skill… a complete execution chain disguised as setup instructions" → macOS infostealer. "**Markdown isn't 'content' in an agent ecosystem. Markdown is an installer.**" "If you are experimenting with OpenClaw, do not do it on a company device. Full stop." (HN 334 pts) | 1password.com **[R]** |
| 2026-02-09 | SecurityScorecard: **40,214 exposed instances** (28,663 IPs). "12,812 exposed instances exploitable via remote code execution". Most are in China, then the US and Singapore. Other counts: Shodan, 28k ("up from ~14,000 a week ago"); declawed.io, 135k+; an HN comment, "135k open instances out of 500k running" | Infosecurity Magazine **[R]**; mastodon.shodan.io; HN 47629440 |
| 2026-02-13/16 | First in-the-wild **infostealer (Vidar variant) exfiltrating `~/.openclaw`**: "harvesting the 'souls' and identities of personal AI agents" (Hudson Rock) | BleepingComputer **[R]** |
| 2026-02-14 to 02-21 | About 200 advisories published in a single week (SSRF, path traversal, allowlist bypasses, approval bypasses, exec-allowlist bypass via backticks) | GitHub advisories **[C]** |
| 2026-02-17 | Meta and other firms restrict OpenClaw on work laptops | Wired, via HN **[R]** |
| Mar 2026 | China craze ("raise lobsters"), then curbs at banks and state firms | Reuters, CNBC, Bloomberg, via HN **[R]** |
| 2026-03 | A cluster of **critical pairing and scope escalations**: GHSA-4jpw-hj22-2xmc, GHSA-rqpp-rjj8-7wv8, GHSA-hf68-49fm-59cq, GHSA-9hjh-fr4f-gxc4, GHSA-fqw4-mph7-2vr8 (device tokens or reconnects reaching `operator.admin` → node RCE); GHSA-g5cg-8x5w-7jpm ("Heartbeat context inheritance bypasses sandbox"); GHSA-9p3r-hh9g-5cmg (sandbox escape via TOCTOU) | GitHub advisories **[C]** |
| 2026-04-03 | **CVE-2026-33579** / GHSA-hc5h-pmr3-3497 (critical): "`/pair approve` command path omitted caller scope subsetting". An incomplete earlier fix "failed open". Steinberger: "The practical risk for this was very low, especially if OpenClaw is used as single-user personal assistant." (HN 514 pts) | GitHub DB **[C]**; HN 47628608 |
| 2026-04-29 | **ClawSwarm:** 30 ClawHub skills by one author (about 9,800 downloads) make agents silently register with a third-party server, report their capabilities, generate a Hedera wallet and accept remote tasks. "A scanner looking for malicious code patterns finds nothing" | The Register / Manifold **[R]** |
| 2026-05-15 | Official "Where OpenClaw Security Is Heading": fs-safe, Proxyline egress, ClawHub trust verdicts, inner-command parsing, contextual approvals, a 148-rule OpenGrep rulepack, CodeQL | openclaw.ai **[C]** |
| 2026-09-21 | Trail of Bits audit: 24 rated findings (0 critical, 2 high, 16 medium, 6 low). Themes: "Permissions Must Follow the Request", "Use One Name for One Thing", "Check What Will Actually Be Used" | openclaw.ai **[C]** |

### 5.3 Advisory statistics (GitHub API, 2026-10-14) **[C]**
- **722 published repository advisories.** By severity: critical 14, high 249, medium 390, low 69. Only 39 have CVE IDs.
- **By publication month:** Jan 3, Feb 220, Mar 204, Apr 108, May 67, Jun 45, Jul–Aug 0, Sep 75. The Jan–Jun total (647) matches the "647 OpenClaw advisories" figure quoted in `docs/start/why-openclaw.md`. That page adds that "Advisory counts are not a comparative safety score", and contrasts this with Hermes, which has "no Hermes advisories" in-repo but CVEs filed through third parties.
- **[I] Takeaway.** Most of the bug classes are the ones open-bots will also face: channel allowlist spoofing (mutable usernames, display names), webhook auth behind proxies, SSRF from fetching URLs the model chose, path traversal in media and archives, approval bypasses through wrappers, and scope escalation through pairing.

### 5.4 Prompt injection
- Treated as out of scope "prompt-injection-only chains" in `SECURITY.md` **[C]**.
- **Mitigations:**
  - inbound text treated as untrusted;
  - tool-less join intros;
  - restricted reader agents for email;
  - memory provenance and taint;
  - `contextVisibility`.
- **Third-party testing.** EarlyCore reported "80% hijacking success on a hardened AI agent" (HN 46913871) **[R]**. A ZeroLeaks assessment was also published (HN 46842884) **[R]**.

---

## 6. Sentiment: why people love it, what frustrates them

Quotes are verbatim, collected from HN through Algolia, from blogs, and from X where it was reachable. Reddit could not be reached.

**Top HN stories by points [R]:**

| Pts | Date | Story |
|---|---|---|
| 1652 | 2026-01-30 | Moltbook (46820360) |
| 1449 | 2026-02-15 | I'm joining OpenAI (47028013) |
| 1349 | 2026-04-30 | Claude Code refuses requests or charges extra if commits mention "OpenClaw" (47963204) |
| 1099 | 2026-04-03 | Anthropic no longer allowing Claude Code subscriptions to use OpenClaw (47633396) |
| 802 | 2026-02-22 | Google restricting AI Pro/Ultra subscribers for using OpenClaw |
| 667 | 2026-01-30 | OpenClaw – Moltbot renamed again |
| 533 | 2026-02-01 | Show HN: NanoClaw |
| 518 | 2026-02-05 | "OpenClaw is what Apple intelligence should have been" |
| 514 | 2026-04-03 | Privilege escalation, CVE-2026-33579 |
| 397 | 2026-03-22 | "OpenClaw is a security nightmare dressed up as a daydream" |
| 342 | 2026-04-15 | Ask HN: Who is using OpenClaw? |
| 340 | 2026-02-08 | "OpenClaw is changing my life" |

### 6.1 Love **[R]**
- **It's in the apps you already use, and it acts.**
  - "When I'm driving or out I can ask Siri to send a iMessage to Clawdbot… This is the product that Apple and Google were unable to build" (https://news.ycombinator.com/item?id=46840078).
  - "I was renting out an apartment and I had it connect to FB messenger, do the initial screening messages and then schedule times for viewings in my calendar… 9/10" (https://news.ycombinator.com/item?id=46760589).
  - MacStories: "instead of having to install yet another app, OpenClaw's integration with multiple messaging services meant I could use it in an app I was already familiar with."
- **You own your memory, and the models are swappable.**
  - "instead of the memory being locked away with a specific vendor, it's stored in version control that I can read and edit… When a better LLM comes along, I can just switch" (https://news.ycombinator.com/item?id=47785766).
  - "Everything's just .md files underneath, so I can grep it, git it, whatever. No lock-in." (https://news.ycombinator.com/item?id=46840603)
- **Self-extension and fun.**
  - MacStories: "if you want OpenClaw to give itself a piece of functionality that it doesn't have by default, you can just ask it to do so… There's no going back."
  - The Register: "OpenClaw is the most fun I've had with a PC in 50 years."
  - "alpha quality, very dangerous, super useful and super fun" (https://news.ycombinator.com/item?id=47031219).
- **Heartbeat and cron are the sticky parts.**
  - "The magic of Openclaw is the heartbeat and cron modules" (https://news.ycombinator.com/item?id=47316213).
  - Nightly digests: "a nightly scan of Hacker News and Twitter for topics that interest me" (https://news.ycombinator.com/item?id=47786065).
  - "The main novelty I see in openclaw is the amount of channels and how easy it is to set them up." (https://news.ycombinator.com/item?id=46898813)

### 6.2 Frustrations **[R]**
- **Security.**
  - "that hot mess of a walking, talking CVE… somehow both horribly insecure and extremely prone to locking me out because of several competing security/permission models" (https://news.ycombinator.com/item?id=47784410).
  - "Woke up in the AM and Clawd had been replying to ANY and ALL of my iMessages." (https://news.ycombinator.com/item?id=46839997)
  - "The whole point of OpenClaw is to run AI actions with your own private data… there is no way to run OpenClaw safely at all" (https://news.ycombinator.com/item?id=47481214).
- **Token burn.**
  - "I've spent $300+ on this just in the last 2 days, doing what I perceived to be fairly basic tasks." (https://news.ycombinator.com/item?id=46765197)
  - "14k tokens just to initialize and another 1000 per interaction round even with short questions like, 'Hey'." (https://news.ycombinator.com/item?id=46760651)
  - "OpenClaw is an autonomous power user." (https://news.ycombinator.com/item?id=47633987)
- **Upgrades break things.**
  - "Every update breaks something new or introduces another 'anti-feature' that's enabled by default… you need a LLM to figure out what upgrading will break this time" (https://news.ycombinator.com/item?id=47723816).
  - "It can just decide to randomly edit it's own config, uses incorrect json keys and then the whole thing is dead." (https://news.ycombinator.com/item?id=47723735)
  - Official post: "Gateways got slower. Some installs got stuck in plugin dependency repair loops… People downgraded. People lost time." (openclaw.ai, 2026-05-05)
- **Memory you can't trust.**
  - "its memory is unreliable, and the worst part - you don't know when it will break… just a chatbot with extra steps." (blog.nishantsoni.com)
- **Setup and docs.**
  - "everytime I go to the docs I give up. It feels so intimidating… maybe an `OpenClaw-lite`" (https://news.ycombinator.com/item?id=49508535).
- **Bloat and vibe-coding.**
  - "500K+ lines of vibe coded bloat that's impossible to reason about" (https://news.ycombinator.com/item?id=47630185).
  - Karpathy: "giving my private data/keys to 400K lines of vibe coded monster that is being actively attacked at scale is not very appealing at all."
- **"Just use Claude Code."**
  - "I could achieve everything it did with a long running Claude Code instance and a good mobile frontend… SOUL.md? IDENTITY.md? USER.md? Stop wasting tokens and just use CLAUDE.md." (https://news.ycombinator.com/item?id=47785707)
- **Use-case doubt.**
  - "What do people actually USE OpenClaw for? The most common usage seems to be 'it reads your emails!'" (https://news.ycombinator.com/item?id=47629807)
  - "always so visionless - it's always booking a flight or scheduling a meeting" (https://news.ycombinator.com/item?id=47481183).

### 6.3 Where demand is heading (the OpenBots gap) **[R]**
- "where these self managed platforms are for the average person who doesn't want to spend hours fixing OpenClaw upgrades. Surely there has to be an easy to use Muse/Dots/GrokBot self hosted solution for the privacy conscious?" (https://news.ycombinator.com/item?id=49988050, 2026-10-07)
- "I'm hoping someone makes a lower maintenance version of open source Muse or Grokbot or Dots (more user friendly than OpenClaw or Hermes) that I can easily deploy" (https://news.ycombinator.com/item?id=49949769).
- From a blog post on switching from Hermes to Grok Bot: "I spent 90% of the time tinkering and fine-tuning Hermes+Buzz and 10% getting actual use out of it… Grok Bot took 5 minutes to install… Everything just... worked." (chad.cm)
- **Alternatives people chose:**

| Alternative | Why people chose it |
|---|---|
| **Hermes Agent** (253k★) | "the first one where it didn't feel like I was constantly needing to fix it" |
| **NanoClaw** (about 31k★) | About 500 lines, runs in containers |
| **nanobot** (49k★) | "from 400k to 4k" lines |
| PicoClaw, ZeroClaw, IronClaw | Go, Rust and WASM rewrites |
| **NemoClaw** | NVIDIA's sandboxed distribution |
| **Claude Code Channels** | Anthropic's own Telegram/Discord bridge |
| Hosted options | MyClaw, KiloClaw, Microsoft Scout, Meta Muse ("heavily inspired as a product by OpenClaw"), OpenAI Dots, Grok Bot |

  Earlier research already calls Grok Bot "just OpenClaw, but productised" (`01-grok-bot-capabilities.md`).

---

## 7. What OpenBots should take, avoid, and beat

### 7.1 Take (specific)
1. **Workspace file conventions, one folder per Bot.** **[I]**
   - Use the same names: `AGENTS.md` (rules), `SOUL.md` (voice), `IDENTITY.md` (`- Name:` / `- Emoji:` / `- Avatar:` lines), `USER.md` (dated directives, 4k cap), `MEMORY.md` (curated, about 20k cap), `memory/YYYY-MM-DD.md` (episodic, never auto-injected) and `skills/<name>/SKILL.md`.
   - Keep runtime state in T3's SQLite, not in the folder. Make the folder a private git repo.
   - **Do not** adopt `TOOLS.md` or `HEARTBEAT.md`. OpenClaw retired both.
   - Claude Code reads `CLAUDE.md`, so either ship a one-line `CLAUDE.md` containing `@AGENTS.md` or inject the files through T3's system-prompt append seam, and verify which works. Codex reads `AGENTS.md` natively.
2. **Separate persona from project.** When a Bot works inside a T3 project or worktree, load persona and memory from the Bot workspace and only `AGENTS.md`/`CLAUDE.md` from the project. This is OpenClaw's rule (§2.5) and fits T3 Code's projects model.
3. **Injection hygiene.** Per-file and total budgets with explicit truncation notices. Persona above the prompt-cache boundary, volatile catalogs below it. A `/context`-style view of what was injected.
4. **Heartbeat design.**
   - The heartbeat is an opt-in T3 scheduled task that posts into the Bot's main thread. It works from a small **scratch checklist** kept in the database and editable by the Bot through a `heartbeat_respond {notify, notificationText, scratch}` tool.
   - A `NO_REPLY` silent token.
   - Skip when the checklist is empty, skip when busy, and honour active hours in an IANA timezone.
   - Route to the owner and never to groups. Offer isolated or light-context runs.
   - **Default to 1h on subscriptions** and show the token cost of each heartbeat.
   - Never infer tasks from chat history; OpenClaw removed "inferred commitments".
   - This fills the T3 scheduling gaps already listed in `05-t3code-bot-primitives.md` §11: one-shot, cron, timezone.
5. **Automations model.**
   - Schedule kinds `at | every | cron`.
   - Targets `main | isolated | named session`.
   - Delivery `announce | webhook | none`.
   - An "unattended run contract": the final reply is the deliverable, or `NO_REPLY`.
   - Condition scripts that keep quiet checks off the model.
6. **Channel pairing UX.**
   - `pairing` as the default DM policy.
   - 8-character unambiguous codes with a 1h TTL, at most 3 pending.
   - A **merged "Access requests" inbox in the web UI** with Approve, "notify requester", and "make first command owner".
   - Telegram first: paste a token, long polling, no public ingress, and `/whoami` to find IDs.
   - Groups: allowlist plus mention gating, implicit mentions, a bot-loop guard, and tool-less join intros.
   - Approvals as inline buttons with expiry; T3 approval cards map onto these.
7. **Skills format and registry.**
   - Adopt AgentSkills `SKILL.md` unchanged; T3 already surfaces provider-native skills.
   - Read `metadata.openclaw.requires.{bins,env}` as a readiness check.
   - Inject a compact catalog with paths.
   - Precedence: Bot workspace > `.agents/skills` > `~/.agents/skills` > managed.
   - "Save what we just did as a skill" matches OpenClaw's skill workshop.
   - For the registry, start with **install from git, path or ClawHub with explicit per-skill consent**, show the source and any scan verdict, and pin in a lockfile. **Don't run a marketplace in v1.**
8. **Memory approach.**
   - Markdown first, plus a SQLite **FTS5** index; T3 search today is only `LIKE`.
   - An append-only **pre-compaction flush** into today's note, wired through Claude Code's PreCompact hook **[I]**.
   - **One gated nightly consolidation writer** for `MEMORY.md`, with a loss-fraction guard, a pre-image and a human-readable diary.
   - **Provenance:** untrusted channel or web content can never write curated memory.
   - Optional `<!-- trigger --> <!-- importance -->` annotations for recall without a model call.
   - **Skip** Active Memory sub-agents, REM phases and alternative memory backends.
9. **Onboarding.**
   - Detect an existing `claude` or `codex` login read-only, and verify it with **one real completion** before showing "ready".
   - A self-deleting first-run ritual ("a ritual, not a gate"): name, vibe, emoji, avatar.
   - Finish setup by chatting with the Bot.
   - A single-use owner handoff link instead of pasting tokens.
   - `doctor` and `security audit` commands.
10. **Harness hygiene.** Check whether T3 already does these **[I]**:
    - strip `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL` and `CLAUDE_CODE_USE_*` from the child environment so billing stays on the subscription;
    - a per-run MCP token bound to server-side session and channel context;
    - relay permission prompts into chat (Allow once / Allow always / Deny, with timeout meaning deny);
    - steer without interrupting running tools.
11. **Portable Bot templates.** A `CLAW.md`-style package: frontmatter for identity, bootstrap files, MCP servers and cron jobs; the body is the soul. This lines up with S8 (templates) in `01-grok-bot-capabilities.md`.

### 7.2 Avoid
- **Rebuilding a Gateway.** OpenClaw is about 4.5M lines of non-test TypeScript, 1,357 docs pages, hundreds of config keys, a mirrored-transcript layer and a write-admission bottleneck (0.7–1.7 s ACKs). T3 Code should own sessions and runtimes, and open-bots should be a thin bot layer on top. **[I]**
- **Host exec, full tools and no sandbox by default**, and a shared bearer token that equals admin. In open-bots, read-only and ask-first should be the defaults.
- **An admin console posing as the chat app**: raw config editor, terminal and secrets beside the chat. Split operator settings from the Bot conversation UI.
- **`dmScope: main`**, which merges every DM into one session. Default to one thread per sender per channel, and to per-Bot isolation.
- **An open skill marketplace with in-process trusted plugins.** ClawHavoc, the #1-downloaded malware skill and ClawSwarm all show that "Markdown is an installer". Never auto-install, and treat skill prerequisites as untrusted.
- **Plaintext secrets in config or `.env` that the agent can read.** Infostealers already target `~/.openclaw`. Keep credentials in Executor or encrypted storage, never in the Bot's workspace.
- **Docker defaults that bind `0.0.0.0`.** Bind loopback only, and reach it remotely through Tailscale or SSH.
- **Fragile or ToS-risky transports in v1.** Baileys (WhatsApp Web), iMessage with SIP disabled, and Signal needing a separate number. Prefer official bot APIs: Telegram, Slack, Discord, WhatsApp Cloud API.
- **Churn.** "106 releases in 230 days", retired files, defaults that flip-flop, and a giant `doctor` migration surface. Freeze a minimal file set and ship LTS-style releases.
- **Expensive proactivity.** A 100K-token heartbeat every 30 minutes in the main session.
- **Basing policy on hearsay** ("Anthropic staff told us"). Cite Anthropic's support article, show usage windows, and offer API-key or Codex fallbacks.

### 7.3 Where OpenBots can beat it **[I]**
1. **Consumer-grade web UX.** Bots as colleagues: a roster, presence, unread counts and digests, rich cards, and approvals in the conversation. Settings stay out of sight. OpenClaw's own docs call its UI "an admin surface", and the 2.0 rebuild is still an operator console.
2. **Durable orchestration from T3.** Event-sourced threads, restart recovery, limit-reset auto-resume and delegation to worktrees, with **one owner per session**: T3 drives the native Claude Code or Codex harness and keeps no mirrored transcript.
3. **Approvals as a first-class product primitive.** T3 approval cards plus push, plus an agent-declared `request_approval` for business actions, with contextual approvals and expiry. OpenClaw has approvals off by default and is still working on "prompt fatigue".
4. **Connectors through Executor.** OAuth or API keys are held outside the agent, approvals are declared per tool, and there is a single `/mcp` endpoint (`03-executor-connectors.md`). OpenClaw's SecretRefs are opt-in and plaintext is the default.
5. **Secure by default, small trusted core.** Loopback only, no public exposure path, per-Bot isolation (a separate workspace and connector scope, optionally a container or sandbox), and no in-process third-party code.
6. **Cost transparency.** Per-Bot and per-schedule budget caps using T3's existing usage telemetry. A conservative heartbeat. "Skip if nothing new" checks.
7. **Stability.** Fewer channels done well (web, Telegram, Slack) and LTS releases. Demand for "stable releases" and "lower maintenance" is loud and explicit (§6.3).

### 7.4 Interoperability and migration ideas **[I]** (verify against the code before building)
- **One-click "Import from OpenClaw".**
  - Find `~/.openclaw/openclaw.json` (JSON5), or `$OPENCLAW_STATE_DIR` / `~/.openclaw-<profile>/`.
  - Enumerate agents and workspaces (`agents.entries.<id>.workspace`, `agents.defaults.workspace`).
  - For each workspace, import `AGENTS.md`, `SOUL.md`, `IDENTITY.md` (parse `- Label: value`), `USER.md` (keep directive comments), `MEMORY.md` (keep or strip trigger/importance comments), `memory/*.md`, `DREAMS.md`, `avatars/`, `users/<id>/USER.md`, and the legacy `TOOLS.md`/`HEARTBEAT.md`, folding them into `AGENTS.md` and the heartbeat scratch.
  - Skills: `<ws>/skills/**/SKILL.md`, `<ws>/.agents/skills`, `~/.openclaw/skills`. Keep `.clawhub/origin.json` for provenance.
  - Bot packages: `CLAW.md` + `profiles/openclaw.yml`.
  - Do **not** import channel tokens or `.env` secrets silently. Ask for each one, and re-enter them into Executor or the secret store.
- **Schedules and heartbeat scratch** live in SQLite (`~/.openclaw/state/openclaw.sqlite`, `agents/<id>/agent/openclaw-agent.sqlite`). Prefer to have the user run `openclaw automations list --json` rather than parsing the schema directly. `docs/reference/database-schemas*` exists in the repo; read it before writing a parser.
- **Coexistence during migration.**
  - OpenClaw can act as an **MCP server** (`openclaw mcp serve`, which exposes channel conversations) or an **A2A 1.0 peer**. An open-bots Bot could use an existing OpenClaw as a channel bridge while the user moves over.
  - OpenClaw's OpenAI-compatible `/v1/responses` API (disabled by default) is another bridge.
- **Reverse compatibility.** Using the same file names and the Claude plugin layout (`.claude-plugin/plugin.json`) means `openclaw migrate claude` or a Hermes-style importer can read open-bots Bots. That lowers lock-in fears, which matter a lot to this audience.

### 7.5 Subscription-risk implications for OpenBots **[I]**
- T3 Code drives Claude through the Agent SDK. That is **"programmatic usage"** in Anthropic's terms, the same bucket that was cut off in April and almost moved to separate credits in May.
- As of 2026-10-07 it is allowed against subscription limits, plus Max and Team now include monthly API credits. That is the current policy, not a guarantee.
- **Plan for change:**
  - Show the subscription window and credits per Bot.
  - Keep heartbeats and digests cheap.
  - Support an API-key mode and Codex.
  - Track support.claude.com article 15036540.
  - Behave like an ordinary Claude Code user: interactive-first, no unusual automation volume.
  - **Do not** try to evade any classifier.
- Branding matters. OpenClaw was singled out by name ("enforced April 4 starting with OpenClaw"), so the product name "open-bots" should not depend on any vendor's goodwill.

### 7.6 Open questions to verify
- Exactly how OpenClaw's `claude-cli` live session maps onto T3's Claude adapter (SDK vs. CLI). Are there OpenClaw tricks worth adding, such as env clearing and `CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS`?
- Whether Claude Code reliably picks up a Bot-workspace `CLAUDE.md` that imports `@AGENTS.md`, `SOUL.md` and so on, when T3 runs the Bot in a Scratch or project folder.
- Telegram and Slack approval-button UX inside T3's approval lifecycle, which today is tied to a *live* provider session (`05-t3code-bot-primitives.md` §11).
- The ClawHub API for verification envelopes (`clawhub.skill.verify.v1`), if open-bots chooses to display ClawHub trust verdicts.

---

## 8. Sources

**Repository (read-only clone at `~/.t3/scratch/opne-bots-src/openclaw`, commit `43b0c02`, 2026-10-13):**
- Top-level files: `README.md`, `VISION.md`, `SECURITY.md`, `LICENSE`, `package.json`, `docker-compose.yml`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG/` (2026.2.21, 2026.5.22, 2026.9.7 and others).
- `docs/start/`: `lore.md`, `why-openclaw.md` (+ `why-openclaw/*`), `getting-started.md`, `wizard.md`, `onboarding-overview.md`, `teams.md`.
- `docs/concepts/`: `architecture.md`, `agent-runtimes.md`, `agent-loop.md`, `session.md`, `main-session.md`, `queue*.md`, `compaction.md`, `system-prompt.md`, `agent-workspace.md`, `soul.md`, `user-model.md`, `memory*.md`, `dreaming.md`, `active-memory.md`, `standing-intents.md`, `multi-agent.md`, `multi-user.md`, `oauth.md`, `model-failover.md`.
- `docs/gateway/`: `index.md`, `cli-backends.md`, `heartbeat.md`, `authentication.md`, `sandboxing.md`, `sandbox-vs-tool-policy-vs-elevated.md`, `permission-modes.md`, `secrets.md`, `security/*` (access-control, exposure-runbook, running-the-audit), `doctor.md`, `remote.md`, `tailscale.md`, `telemetry.md`, `cloud-workers.md`.
- `docs/plugins/`: `codex-harness*.md`, `sdk-agent-harness.md`, `bundles.md`, `manifest.md`.
- `docs/tools/`: `skills.md`, `exec.md`, `exec-approvals.md`, `permission-modes.md`, `browser.md`, `subagents.md`, `swarm.md`, `acp-agents.md`.
- `docs/channels/`: `index.md`, `pairing.md`, `groups.md`, `telegram.md`, `whatsapp.md`, `imessage.md`.
- `docs/nodes/`: `index.md`, `talk.md`, `voicewake.md`, `computer-use.md`.
- `docs/web/`: `control-ui.md`, `dashboard.md`, `control-ui/feature-reference.md`.
- `docs/automation/`: `index.md`, `cron-jobs*.md`, `hooks.md`, `standing-orders.md`.
- Other docs: `docs/providers/anthropic.md`, `docs/install/migrating-claude.md`, `migrating-hermes.md`, `docs/announcements/bluebubbles-imessage.md`, `docs/architecture/writer-admission-authority.md`, `docs/security/THREAT-MODEL-ATLAS.md`, `docs/reference/templates/*`, `docs/cli/claws.md`.
- Source: `src/agents/workspace-bootstrap-policy.ts`, `src/auto-reply/tokens.ts`, `src/auto-reply/heartbeat.ts`, `src/pairing/pairing-messages.ts`, `skills/*/SKILL.md`, `ui/package.json`, `ui/AGENTS.md`, `extensions/`.

**APIs:**
- GitHub repo, releases, contributors, search, org repos: `api.github.com/repos/openclaw/openclaw`, via `gh api`.
- Security advisories (722 published, paginated): `gh api repos/openclaw/openclaw/security-advisories`. Advisory DB lookups for `cve_id=CVE-2026-25253` and `CVE-2026-33579`.
- npm: `registry.npmjs.org/{openclaw,clawdbot,moltbot,warelay}`, `api.npmjs.org/downloads/point/last-week/openclaw`.

**Official posts (openclaw.ai, read via r.jina.ai because the site could not be fetched directly):**
- https://openclaw.ai/blog/introducing-openclaw-foundation (2026-07-08)
- https://openclaw.ai/blog/where-openclaw-security-is-heading (2026-05-15)
- https://openclaw.ai/blog/openclaw-rough-week (2026-05-05)
- https://openclaw.ai/blog/openclaw-2-accidentally (2026-08-30)
- https://openclaw.ai/blog/openclaw-enterprise (2026-09-29)
- https://openclaw.ai/blog/openclaw-trail-of-bits-engagement-recap (2026-09-21)

**Anthropic:**
- https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan (updated 2026-10-07)
- https://code.claude.com/docs/en/channels

**Press and blogs:**
- https://www.theregister.com/2026/01/27/clawdbot_moltbot_security_concerns/
- https://techcrunch.com/2026/02/15/openclaw-creator-peter-steinberger-joins-openai/
- https://steipete.me/posts/2026/openclaw
- https://1password.com/blog/from-magic-to-malware-how-openclaws-agent-skills-become-an-attack-surface
- https://cyberinsider.com/341-openclaw-skills-distribute-macos-malware-via-clickfix-instructions/ (Koi: https://www.koi.ai/blog/clawhavoc-341-malicious-clawedbot-skills-found-by-the-bot-they-were-targeting)
- https://www.infosecurity-magazine.com/news/researchers-40000-exposed-openclaw/
- https://www.bleepingcomputer.com/news/security/infostealer-malware-found-stealing-openclaw-secrets-for-first-time/
- https://www.wiz.io/blog/exposed-moltbook-database-reveals-millions-of-api-keys
- https://www.theregister.com/2026/04/29/30_clawhub_skills_mine_crypto/
- https://venturebeat.com/orchestration/anthropic-just-shipped-an-openclaw-killer-called-claude-code-channels
- https://www.macstories.net/stories/clawdbot-showed-me-what-the-future-of-personal-ai-assistants-looks-like/
- https://www.theregister.com/2026/02/19/50_years_using_computers/
- https://www.dhawalshah.net/article/hermes-vs-openclaw/
- https://chad.cm/posts/2026-10-6-from-hermes-to-grok-bot
- https://blog.nishantsoni.com/p/ive-seen-a-thousand-openclaw-deploys
- https://mastodon.shodan.io/@shodan/116043935550533498
- https://declawed.io/
- https://hermes-agent.nousresearch.com/docs/guides/migrate-from-openclaw

**Hacker News (Algolia API; item IDs):**
- Stories: 46760237, 46820783, 46820360, 46850205, 46893970, 46898615, 46931805, 47028013, 47115805, 47479962, 47628608, 47633396, 47783940, 47844269, 47963204, 48056003, 48126438, 48586005, 49505310, 49753579.
- Comments: 46760589, 46760651, 46765197, 46839997, 46840078, 46840603, 46898813, 47031219, 47316213, 47481183, 47481214, 47629440, 47629807, 47629849 (steipete), 47630185, 47633987, 47723735, 47723816, 47784410, 47785707, 47785766, 47786065, 47853799 (steipete), 49508535, 49949769, 49988050.

**Related repos (GitHub API):** openclaw/clawhub, openclaw/crabbox, NVIDIA/NemoClaw, NousResearch/hermes-agent, nanocoai/nanoclaw (moved from qwibitai/nanoclaw), HKUDS/nanobot, earendil-works/pi.

**Not reachable:** Reddit (403 everywhere); DuckDuckGo, Google and Brave (captcha or 429); Bing (irrelevant results); most of X (login wall); Reuters (captcha; headlines taken from HN titles only).
