# 16a - rakazo: architecture and code deep dive

*Research date: 2026-10-14. Written for **open-bots**. This file covers rakazo's architecture and code only. Product, UX, community and strategy are in `16b-rakazo-product.md`.*

**Legend:** **[C]** confirmed in the code or docs at the commit below. **[I]** my inference; verify it before relying on it.

**Method:** I made a read-only clone of `github.com/elie222/rakazo` at commit `9cf5fdd` (2026-10-14 21:12 +0300). I then fetched blob-less history for velocity, read the GitHub page and issue #1379 with WebFetch, and installed, built and ran nothing. Paths are relative to the repo root, and `file:N` means line N at that commit. Links use `https://github.com/elie222/rakazo/blob/9cf5fdd/<path>`.

---

## 0. TL;DR

- **What it is.** rakazo is a full-stack, multi-tenant "AI teammates" product: about 200k lines of TypeScript source plus about 195k lines of tests. It has its own backend:
  - Hono and oRPC API, a Graphile Worker process and Postgres (Prisma, 50 models);
  - a Docker "supervisor" that brokers desktop containers;
  - web, Electron and Expo clients, plus chat channels.

  It doesn't sit on a coding-agent server the way open-bots sits on T3. **[C]**
- **The agent loop is Pi, in-process.** Each run is a `@earendil-works/pi-agent-core` `Agent` inside the API/worker Node process (`packages/adapters/src/pi-runtime.ts:393`). It calls models directly through `pi-ai`, and rakazo's own 8,940-line `executor.ts` runs the tools. It **doesn't drive Claude Code or Codex**. **[C]**
- **"Swappable providers" includes subscription token reuse.**
  - Claude Pro/Max sign-in uses **Claude Code's public OAuth client ID** (`pi-anthropic-oauth.ts:5-13`). ChatGPT, Copilot and SuperGrok sign-ins work the same way (`pi-oauth.ts:30-68`).
  - It renamed tools away from `mcp_*` because "Anthropic rejects Claude Code OAuth requests that carry a tool named `mcp_*`" (`CHANGELOG.md:20`, `lazy-tool-catalog.ts:39-44`).

  This is the pattern research 11 §5.3 marks **Forbidden**. **[C]**
- **Approvals are default-allow.**
  - With no matching user rule, the decision is `allow` (`packages/core/src/action-approval.ts:195`).
  - `shell`, `write_file`, `computer_act`, `browser_act` and `spawn_bot` are always exempt (`:3-25`).
  - Only webhook runs and `create_space` force a prompt.
  - The e2e test is named "actions run by default while optional confirmations live in advanced user settings" (`apps/web/e2e/consequential-approval.spec.ts:11`).

  The machinery underneath, a durable effect ledger with approval replay, is excellent. **[C]**
- **The computers are the strongest part.**
  - A rootless Docker container per Space (or per bot), with `CapDrop: ALL`, `no-new-privileges`, uid 1000, resource limits and a per-bot bridge (`infra/sandboxes/supervisor/src/computer-spec.ts:326-373`).
  - Each bot gets Xvfb, Chromium, noVNC and a CDP page-browser helper.
  - E2B, Daytona, Box and CreateOS sit behind the same contract.
  - **Egress is open by default, including cloud metadata** (`infra/compose/docker-compose.yml:36`), and Chromium runs `--no-sandbox`. **[C]**
- **Memory is simple.** Markdown docs in Postgres with revisions, substring search (`packages/memory/src/index.ts:64`), and 32 KB injected per turn as "data rather than instructions" (`memory-context.ts:3,34`). Supermemory or Serenity is optional. Users can edit and export it. **[C]**
- **Velocity is extreme.**
  - 1,242 commits since 2026-08-13: 148 in the last 7 days and 410 in the last 30.
  - About 4.0k stars and 680 forks; Apache-2.0.
  - It's heavily agent-written: "Cursor Agent" has 171 commits. **[C]**
- **Verdict.** It isn't a runtime for us: its loop and auth model contradict our bet on official CLIs via T3.
  - **Steal:** the effect ledger, `secret_request` injection, lazy tool catalogs, the Docker-socket broker, DNS-pinned SSRF checks and sealed screen capabilities.
  - **Interoperate:** import its `ExportManifest` v1. Its `SKILL.md` skills already work in Claude Code.
  - **Watch:** issue #1379, which asks for a Claude Code/Codex harness per bot. **[I]**

---

## 1. Runtime

### 1.1 Process model and layout [C]

pnpm 9 + Turbo, TypeScript 7.0.2, Biome, Vitest 4. Compose services (`infra/compose/docker-compose.yml`):

| Process | What it is | Notes |
|---|---|---|
| `postgres` | Postgres 16 | The only durable store; network-internal |
| `api` | `apps/api`: Hono 4 + oRPC 1.15 | Runs migrations, serves `127.0.0.1:3100`, and also runs Pi turns |
| `worker` | `apps/worker`: Graphile Worker 0.17 | Nine job types (`packages/adapter-kit/src/types.ts:627-638`): `run.continue`, routines, compaction, computer sleep and update, messaging, cloud-agent polls |
| `supervisor` | Hono + dockerode | **Holds `/var/run/docker.sock`** (`docker-compose.yml:44`); bearer-token API on :7091 |
| `web` | Vite preview of `apps/web` | Proxies `/api` and screen websockets on `127.0.0.1:5173` |
| `updater` | `infra/updater`, prod overlay | Also holds the Docker socket, for self-update |

- **Packages:**
  - `contracts`: zod and the oRPC contract.
  - `adapter-kit`: provider-neutral interfaces.
  - `adapters`: about 58k lines of source covering every vendor plus the executor.
  - `core`, `db`, `memory`, `auth` (Better Auth), the UI packages and `testkit`.

  They export raw `src/*.ts` (run via `tsx`) and aren't on npm.
- **Realtime.** Postgres `LISTEN/NOTIFY` on `rakazo_events` (`packages/adapters/src/realtime.ts:4`) fans out to oRPC `eventIterator` streams (`packages/contracts/src/rpc.ts:358`). Thread events carry a `seq` for replay.

### 1.2 Bots, runs and persistence [C]

- **A bot is a Postgres row** (`packages/db/prisma/schema.prisma:392`): name, title, description, `instructions`, a model pin, `disabledBuiltinTools[]`, `computerId`, `memoryScope`, `parentBotId`/`spawnKey`, voice, and team-chat rules. It has **exactly one `Thread`** (`Thread.botId @unique`, `:521`), matching VISION.md's "one continuous visible thread".
- **Runs:**
  1. Any trigger creates a `Task`, a `Run` (with `trigger`) and a Graphile `run.continue` job.
  2. A worker takes a **fenced lease**: `leaseOwner`/`leaseFence` with a 5-minute expiry (`executor.ts:3251-3269`), plus an `Attempt` row.
  3. Every side effect is recorded in `ExternalEffect` with an idempotency key *before* it executes (`executor.ts:8235`, `schema.prisma:744`).
- **Persistence:**
  - Postgres holds messages (`blocks` JSON), events, effects, usage and memory.
  - Pi JSONL transcripts are optional, on `DATA_DIR` (`pi-runtime.ts:286-310`).
  - Computer workspaces live in `DATA_DIR/homes/<key>`. They're checkpointed at run end, at stop and at idle (`docs/computer-runtime.md`, "Persistence").

### 1.3 The agent loop [C]

- **The seam is narrow:**
  - `AgentRuntime.run(request): AsyncIterable<AgentRuntimeEvent>` plus `abort` (`packages/adapter-kit/src/interfaces.ts:247`).
  - Events are `text`, `progress`, `tool`, `ask`, `takeover`, `usage`, `checkpoint`, `subagent` and `done` (`types.ts:538`).
  - There are two implementations: `PiAgentRuntime` and `ScriptedAgentRuntime`, the latter for tests.
- **`PiAgentRuntime`** (`pi-runtime.ts:152`) adds:
  - `steeringMode: "all"`, so user messages arrive at turn boundaries;
  - fallback across backup models (`:2429`) and stream retries (`:2872`);
  - screenshot and stale-page context pruning (`:1754-1830`);
  - "continue" nudges for models that stop after a tool call (`:96-104`);
  - up to 4 parallel nested subagents (`:94`, `:1297`).
- **Tools never run in the API process's shell.** `executeTool` goes to the executor, then the `SandboxProvider`, then (for Docker) the supervisor's `docker exec`. Pi isn't installed in the computer.
- **Approval pauses end the turn.** The run is paused (`pauseRunForInput`) and the worker exits. After approval, a **new turn** starts with a prompt listing the exact approved calls (`executor.ts:2873-2900`). A FIFO replay queue rejects anything that differs from the persisted request (`approval-effect.ts:17-41`). The design survives worker restarts; T3/Claude CLI pauses in-process instead.

### 1.4 Providers [C]

- Everything goes through `pi-ai`'s catalog, plus local providers, a generic OpenAI-compatible connection and Cloudflare AI Gateway.
- Featured providers: OpenRouter, `openai-codex`, Anthropic, OpenAI, Google and Vercel AI Gateway (`packages/core/src/model-providers.ts`).
- Credentials are encrypted `UserModelCredential` → `Secret` rows. Each Space member sets a default and ordered backups (`SpaceModelPreference`, `SpaceBackupModel`), and a bot or routine can pin a model.
- **Subscription logins** (`pi-oauth.ts:30-68`):
  - ChatGPT and Copilot use device code.
  - SuperGrok uses device code or a key.
  - Claude Pro/Max uses a hand-rolled PKCE flow with Claude Code's client ID `9d1c250a-…` and scopes including `user:sessions:claude_code` (`pi-anthropic-oauth.ts:5-13`).
  - Tokens are refreshed in-process and re-encrypted (`pi-credentials.ts`).
- **rakazo itself owns the tokens, not the `claude`/`codex` binary.** Open issue **#1379** (2026-10-14, no maintainer reply yet) asks to "choose the primary agent harness per bot (keep Pi as default)", with Claude Code first.

---

## 2. Memory [C]

- **Store.** `MarkdownMemoryStore` (`packages/memory/src/index.ts:16`) keeps `MemoryDocument` rows (`scope`, `botId`, `path`, `content`, `revision`), with an append-only `MemoryRevision` that records `sourceRunId`/`sourceThreadId` (`schema.prisma:899-931`). Commits are serializable, with optimistic `expectedRevision` (`index.ts:72-118`).
- **Scopes:**
  - `bot`, written by `remember` (`builtin-tools.ts:502`);
  - `user`, readable by every bot in the Space (`save_shared_memory`, `:514`).
- **Retrieval:**
  - Every turn gets bot memory plus user memory, newest first, capped at 32 KB, inside `<durable_memory>` (`packages/adapters/src/memory-context.ts:3-60`).
  - Search is a case-insensitive substring match (`index.ts:64`). There's no embedding index.
- **Semantic memory** is optional: Supermemory or Serenity per Space (`SpaceMemoryConfig`). It swaps `remember` for `save_memory`, `recall_memory` and `forget_memory` (`memory-tools.ts`).
- **Editing:** `memory.list/update/exportMarkdown` RPCs back a UI editor. Deleting a bot can keep its memories (`BotDeletion.memoriesPreserved`).
- **Context beyond memory:**
  - compaction (`history-compaction.ts`);
  - a "retrieval" context strategy with `search_history`/`read_history` (`runtime-context.ts`);
  - a durable per-bot scratchpad (`ScratchpadItem`).

---

## 3. Browser, terminal and isolation [C]

- **Contract.** `SandboxProvider` (`packages/adapter-kit/src/interfaces.ts:89-174`) covers:
  - lifecycle;
  - observe, act and sendInput;
  - streaming `execute`;
  - files and whole-workspace import/export;
  - optional `pageBrowser` and `connectTerminal`.

  Backends: Docker, E2B (`@e2b/desktop`), Daytona, Box, CreateOS, a trusted-host "desktop" provider and a fake one.
- **Team vs Private.** `Computer.scope` defaults to `"team"` (`schema.prisma:983`): one container shared by every bot in a Space.
  - The docs are explicit: "Team bots share the OS user, workspace, browser profiles, and shell/X11 access… Use separate computers when workloads require isolation" (`docs/computer-runtime.md:34`).
  - A Private computer gives a bot its own container.
- **Desktop image** (`infra/sandboxes/computer/Dockerfile`): Debian bookworm with Xvfb, fluxbox, x11vnc, noVNC and Chromium, an XDamage screenshot library (`xcapture.c`), and SHA-pinned `uv` and `gh`.
  - Each active bot gets its own X display and Chrome profile (`rakazo-browser:22-27`).
  - Desktops start lazily and are released at run end.
- **Browser automation is CDP, not Playwright.** `rakazo-page-browser` is a stdlib-Python CDP client that attaches to the visible Chromium on loopback and evaluates in `Page.createIsolatedWorld` (`:337`).
  - It returns page text plus up to 80 element refs, masks passwords and rejects stale refs.
  - Screenshots plus xdotool (`computer_observe`/`computer_act`) are the fallback.
- **The human's view.** noVNC travels through a **sealed screen capability**: AES-GCM, bound to bot, computer, generation and control lease, with a 60-minute TTL (`packages/core/src/node/screen-capability.ts:48`).
  - "Take control" is an exclusive, fenced lease.
  - A PTY terminal (`connectTerminal`) is offered only to the lease holder.
- **Hardening:**
  - `CapDrop: ["ALL"]`, `no-new-privileges` and uid 1000;
  - memory, CPU and pids limits, plus `ReadonlyPaths`;
  - a per-bot bridge;
  - ports published only on `127.0.0.1` (`computer-spec.ts:239-373`).

  But it's runc (no gVisor), and **Chromium runs `--no-sandbox`** (`rakazo-browser:399`).
- **Network.** `SANDBOX_COMPUTER_EGRESS` defaults to `open`, which the code describes as "full outbound access, including the host's bridge addresses, the LAN, and link-local cloud metadata endpoints" (`computer-spec.ts:152-160`). `restricted` needs a root iptables script (`infra/compose/restrict-computer-egress.sh`). The docs warn that open mode on a cloud VM is "instance-credential theft for anything a bot runs" (`docs/self-host.md:90-95`).
- **The Docker-socket broker.** Only the supervisor touches the socket, through fixed routes (`/computers`, `/exec`, `/browser`, `/observe`, `/actions`, `/files`, `/screen`, `/terminal`, `/input`, `/stop`; `supervisor/src/index.ts:153-969`) behind a bearer token (`:156`).
  - Callers can't choose images or mounts.
  - `homePath` is validated per bot, and bot and Space headers are checked against container labels.
- **Docs drift.** VISION.md promises Team bots "a canonical browser identity". `docs/computer-runtime.md` says "Profiles are never cloned". The code follows the second, with per-display profiles. **[I]**

---

## 4. Tools, connectors, MCP and secrets [C]

- **About 65 built-ins** (`builtin-tools.ts`):
  - computer, browser, files and shell;
  - asks and takeover, secrets, web search and fetch;
  - memory, scratchpad, tickets and schedules;
  - skills, subagents and bot spawning;
  - bot and agent messaging;
  - Cursor cloud agents, `add_mcp_server`, plots and voice `end_call`.
- **Connectors** (`apps/worker/src/index.ts`): user-installed OpenAPI and Treg sources (`InstalledConnectorProvider`), optional Composio and Pipedream Connect, and MCP through the official SDK. Above 20 tools, a connector collapses into three lazy wrappers, `<prefix>_search_tools`/`_load_tool`/`_execute_tool` (`lazy-tool-catalog.ts:45-60`).
- **MCP:**
  - Servers are per user and Space (`McpServer`, `schema.prisma:1151`), assigned per bot with `allowAllTools` defaulting to `true` (`BotMcpServer`).
  - Remote servers use HTTP or SSE, with an OAuth broker (`mcp-oauth.ts`).
  - stdio is **off by default** and command-allowlisted (`mcp-transport.ts:230-246`). It runs in the API/worker container.
  - **Bots can add MCP servers to themselves** (`add_mcp_server`, `builtin-tools.ts:452`). It's in no approval set.
- **Connections are per user and Space, not per bot** (`Connection` has no `botId`). This is deliberate (VISION.md).
- **Secret storage.** AES-256-GCM, with a scrypt key and salt per record and **the record ID as AAD** (`secrets.ts:59-63,98`). One deployment `ENCRYPTION_KEY`; Infisical is optional.
- **Injecting a credential without exposing it** (`docs/bot-secrets.md`):
  - `request_secret` shows a protected card bound to a name, an exact HTTPS origin and an auth shape (bearer, header, basic or login).
  - `secret_request` then has the **backend** decrypt the value and call only that origin. There are no redirects, a 30-second deadline, a 1 MB cap, and echo redaction including encoded forms.
  - Logins are filled through `browser_act` `fill_secret`.
  - "Command variables" deliberately expose a value to the shell, and the docs say so plainly.
- **SSRF.** DNS-pinned lookups (`network-address.ts:69,130`) block private, link-local and metadata addresses (`web-ssrf.ts:48-95`).

---

## 5. Approvals and audit [C]

- **Policy** (`packages/core/src/action-approval.ts`):
  - **Exempt:** the computer, browser, file, `shell`, `remember`, `run_subagent`, `spawn_bot` and schedule tools (`:3-25`).
  - **Consequential:** `destination.write`, `delete_bot`, `archive_bot`, `secret_request`, `forget_*` and the cloud-agent tools (`:27-37`). So is any connector tool with a mutating verb, or not clearly read-only (`:59-92`).
  - **Consequential only means reviewable.** With no rule the decision is `allow` (`:195`). `planActionGate` (`:222`) asks only on a `require_approval` rule, or when the opt-in **Auto Review** LLM judge says `ask`. Judge errors fail closed on consequential tools (`:242-249`).
  - **Forced asks** happen only for `create_space` and `trigger === "webhook"` (`:112-122`). Routines, inbound chat, Slack channel messages and bot-to-bot wakes all use the default.
- **UI.** The card offers "Allow once", "Always allow this tool" and "Deny". "Always" upserts a per-user tool rule (`packages/db/src/events.ts:738`). "Ask before email/purchase" presets hide under Settings, Advanced (`apps/web/src/components/ApprovalRulesSettings.tsx`).
- **Audit:**
  - `ExternalEffect` holds the request, result, status and review decision, reason and model.
  - `Event` rows record tool completions (`executor.ts:2780`).
  - `computer.command` events record redacted shell commands (`executor.ts:4649`).
  - `UsageRecord` survives bot deletion.
  - Nothing is signed or tamper-evident.

---

## 6. Scheduling and background work [C]

- **Routines** (`schema.prisma:766`): a prompt plus `crons[]` and a timezone (croner), or a per-bot **webhook** (`apps/api/src/webhook-inbound.ts`), or **GitHub** events (`github-webhook.ts`). Silent finishes use a `NO_RESPONSE` sentinel (`executor.ts:7902`). VISION.md: "Routines remain scheduled prompts rather than becoming a visual workflow language."
- **Triggers:** `user`, `follow_up`, `routine`, `webhook`, `messaging`, `bot_message`, `spawn`, `created` (a self-introduction turn), `tickets`, `cloud_agent`, `skill`, `reaction` and `call_end`.
- **Jobs:** Graphile with `replaceKey` dedupe (`wakeup.ts:17-60`). An advisory-lock leader reconciler republishes missed jobs and handles stuck work (`job-reconciler.ts`, `stuck-work.ts`). There are idle `computer.sleep` jobs and an optional ticket board that wakes assigned bots.

## 7. Multi-bot [C]

- **Peers:**
  - `spawn_bot` (`builtin-tools.ts:1030`) creates a full peer bot.
  - `run_subagent` (`:985`) runs a nested in-turn agent.
  - `message_bot` (`:1112`) wakes another bot asynchronously, with a hop limit.
  - Group chats share one thread, with @-mentions and `handoff_to_bot` (`:1134`).
- **Bots of different people:** `connect_agent`, `respond_agent_connection` and `message_agent` (`:1155-1200`) work only for chat-linked bots. **The model itself can accept a pending connection** (`executor.ts:6207`); the only guard is the description "Use only on your owner's explicit instruction."
- **Skills:**
  - `AgentSkill` stores Claude Agent Skills `SKILL.md`, round-tripping frontmatter (`packages/core/src/agent-skill.ts:1-30`).
  - `TaughtSkill` turns a recorded desktop demonstration into a playbook (`teaching-session.ts`).
- **Sharing.** Export only: `ExportManifest` v1 holds bot name/title/description/instructions, memory, routines (prompt, crons, timezone), files and history (`packages/contracts/src/domain.ts:1403-1413`). There's no import and no templates (issue #1094).

## 8. Clients and channels [C]

- **Web:** React 19, Vite 8, react-router 7, Tailwind 4, shadcn on Base UI, oRPC, xterm.js, nine locales.
- **Electron 44:** `contextIsolation`, `sandbox: true` (`apps/desktop/src/main.ts:218-220`). It can install the Compose stack locally or connect to a server.
- **Expo 57:** push, an offline outbox and dictation, on the App Store and as an Android APK.
- **Channels:** Vercel `chat` SDK adapters for Sendblue (iMessage/SMS), Slack, WhatsApp, Telegram and Lark (`messaging-platforms.ts:109-181`).
  - Unknown senders are ignored unless `MESSAGING_OPEN_SIGNUP=true`.
  - Slack/Lark ambient channel messages are filtered by an LLM engagement judge (`apps/api/src/team-chat-judge.ts`).
- **Voice:** BYO ElevenLabs, OpenAI, Cartesia or Fish.

## 9. Deployment [C]

- **Install:** `curl … install-images.sh && bash install-images.sh` writes `.env` with random secrets and runs `ghcr.io/elie222/rakazo/{app,computer}:edge`. **`edge` tracks main.**
- **Requirements:** Docker Engine with Compose. Computers default to 2 GB and 2 CPUs.
- **Exposure:** ports bind to `127.0.0.1`. Public use goes behind Caddy, with `harden-host.sh`, backups and an updater.
- **Signups:** open by default (`.env.example:28`), and the first account becomes the owner. OIDC is optional.

## 10. Data model [C]

| `schema.prisma` | Role |
|---|---|
| `Organization` → `Space` → `SpaceMember` (`:114-271`) | Tenancy. **Spaces are the authorization boundary** |
| `Bot` (`:392`), `Thread`, `Message` (`blocks` JSON, `seq`), `Event` | Identity and the log |
| `Task`, `Run` (`:614`: trigger, lease, model pin, checkpoint), `Attempt`, `SteeringMessage` | Execution |
| `ExternalEffect` (`:744`) | Idempotent effect, approval and review ledger |
| `Routine`, `MemoryDocument`/`MemoryRevision`, `ScratchpadItem`, `AgentSkill`, `TaughtSkill` | Bot state |
| `Computer` (`:977`: scope, control and execution leases), `ComputerExecutionLease`, `AgentHome`, `BrowserProfile` | Computers |
| `Secret`, `BotSecret` (origin + auth), `Connection`, `McpServer`, `BotMcpServer`, `ActionApprovalRule` | Integrations and policy |
| `ChatGroup`, `AgentConnection`, `Messaging*`, `ExternalConversation`/`ExternalMessage`, `UsageRecord`, `Artifact` | Multi-bot, channels, accounting |

There are 103 migrations in two months.

## 11. Tests, CI and code quality [C]

- **Tests:** 772 test files, about 195k lines.
  - Default runs are deterministic and offline: a scripted runtime, a fake sandbox, vendor emulators (E2B, Box, Composio, Sendblue, Cursor, MCP), Testcontainers Postgres and Playwright against an emulated API.
  - Opt-in suites run real Pi against a local model HTTP fixture (`test:pi`), real Docker Chromium (`test:computer-replay`), live canaries and evals.
- **CI:** 12 workflows (lint, typecheck, build, test, Playwright, computer replay, screenshots, nightly, image publish), plus CodeRabbit.
- **Quality:**
  - **Strong:** boundary discipline (vendors only in adapters) and candid security docs.
  - **Weak:** sprawl.
    - `executor.ts` is 8,940 lines, and `createRunExecutor` is one closure of about 4,350 lines (`:2950-7300`).
    - `router.ts` is 7,048 lines.
    - About 2,000 lines of shell and heredoc parsing exist only to stop the model killing its own desktop processes (`executor.ts:527-2630`).
  - **[I]** It's hard to change safely, and costly to fork.

## 12. License and activity [C]

- **License:** Apache-2.0.
- **Releases:** v0.1.0-beta (2026-08-13) through v0.1.6 (2026-09-08), then v0.2.0 (tagged 2026-10-11 +0300) and an `android` tag. The first commit is "Initial commit of the Rakazo core product", so the repo appeared fully formed.
- **Commits per ISO week:**

| Week | W33 | W34 | W35 | W36 | W37 | W38 | W39 | W40 | W41 | W42 (part) |
|---|---|---|---|---|---|---|---|---|---|---|
| Commits | 96 | 50 | 363 | 245 | 76 | 48 | 74 | 80 | 182 | 28 |

- **Contributors:** Elie's three identities have about 606 commits, "Cursor Agent" 171 and Zhang Ning 84. 39 authors made non-merge commits in 30 days.
- **GitHub stats:** "4.0k" stars, 680 forks, 22 open issues and 29 open PRs.

---

## 13. Compared with OpenBots

| Dimension | rakazo | open-bots | Edge |
|---|---|---|---|
| Agent loop | Pi in-process, its own executor | Unmodified Claude Code / Codex via T3 | **Us** on fidelity and policy; **rakazo** on loop control (fallbacks, steering, pruning) |
| Subscription auth | Direct OAuth reuse with Claude Code's client ID; tool renames to pass checks | The CLI owns auth | **Us**, decisively |
| Approvals | Default-allow; rules and judge are opt-in; restart-safe ledger | Approval-first; Allow once or Deny; routines stall or propose | **Us** on defaults; **rakazo** on mechanism |
| Connector scope | Per user and Space; MCP `allowAllTools` | Per-Bot allowlists and manifests in Executor | **Us** on least privilege; **rakazo** on friction |
| Secrets | Backend injects to pinned origins | Executor vault, key read-denied | Comparable |
| Computer | Container desktops, VNC, CDP, takeover, five clouds | Host shell sandbox, T3 preview browser | **rakazo**, by far |
| Multi-bot, clients | Spawn, groups, cross-person links, tickets; web, desktop, mobile, five channels, voice | Roster and home threads; web | **rakazo** |
| Ops footprint | About 7 containers, two Docker-socket holders | T3 + launcher + Executor | **Us** |
| Portability | `ExportManifest` v1 (export only), `SKILL.md` | `.openbot.json` import/export | Even |

## 14. What to steal

1. **An effect ledger with approval replay.** Persist each side effect with an idempotency key before running it. Approval starts a fresh turn that must replay the persisted calls exactly, so retries and crashed workers can't double-send. Fits our routine "proposal" path. [`approval-effect.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/approval-effect.ts), [`executor.ts#L8235`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/executor.ts#L8235)
2. **Credential injection to a pinned origin.** A Bot uses an API key it never sees, with no connector needed. We could make it one gated tool in `connectors-mcp`. [`docs/bot-secrets.md`](https://github.com/elie222/rakazo/blob/9cf5fdd/docs/bot-secrets.md), [`bot-secrets.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/bot-secrets.ts)
3. **Lazy tool catalogs** above 20 tools, with no `mcp_` prefixes. [`lazy-tool-catalog.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/lazy-tool-catalog.ts)
4. **A Docker-socket broker** with fixed purposes, no caller-chosen images or mounts, and label ownership checks. It's the template if we add container computers. [`computer-spec.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/infra/sandboxes/supervisor/src/computer-spec.ts)
5. **The computer image and the CDP page browser:** isolated-world snapshots with refs, masked passwords and stale-ref rejection. Apache-2.0, nearly reusable as-is. [`rakazo-page-browser`](https://github.com/elie222/rakazo/blob/9cf5fdd/infra/sandboxes/computer/rakazo-page-browser)
6. **Sealed, lease-bound screen capabilities.** [`screen-capability.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/core/src/node/screen-capability.ts)
7. **DNS-pinned SSRF checks**, which also defeat DNS rebinding. [`network-address.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/network-address.ts), [`web-ssrf.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/web-ssrf.ts)
8. **Memory revisions with run provenance**, behind a "data, not instructions" fence. We could add history to `MEMORY.md`. [`memory/src/index.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/memory/src/index.ts), [`memory-context.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/memory-context.ts)
9. **Small mechanics:**
   - a `created` turn where a new Bot restates its role;
   - silent routines via `NO_RESPONSE`;
   - steering at turn boundaries;
   - per-run model pins with ordered backups.
10. **Offline real-loop tests** using vendor emulators and a local model HTTP fixture. [`packages/testkit`](https://github.com/elie222/rakazo/tree/9cf5fdd/packages/testkit)

**Avoid:** the default-allow policy, model-callable `respond_agent_connection` and `add_mcp_server`, the monolithic executor, and direct OAuth reuse.

## 15. Building on it or interoperating

- **rakazo as our runtime: no.** **[I]**
  - It replaces T3 rather than sitting on it.
  - Its loop holds the subscription tokens itself.
  - The packages are unpublished TS source, tied to its Prisma schema through `createRunExecutor`.
- **Its bot format: yes, as an import source.** The mapping is S–M effort, and `SKILL.md` content works in Claude Code unchanged.

| ExportManifest field | open-bots target |
|---|---|
| `bot.*` | Persona files |
| `memory[]` | `MEMORY.md` and companion files |
| `routines[]` | T3 scheduled tasks |
| `files[]` | The Bot folder |
| `history[]` | An archive, never replayed |

- **rakazo Bots on T3: not as-is.** Their tools (`computer_*`, `browser_*`, `secret_request`, `message_bot`) are rakazo-native, not MCP. An import keeps the persona and memory but loses the computer unless we supply one. **[I]**
- **T3 or Claude Code inside rakazo: plausible, and wanted (#1379).** A `ClaudeCodeRuntime` behind the narrow `AgentRuntime` seam would run the official CLI per turn and expose rakazo's `executeTool` as an MCP server. Advising on or contributing that adapter is the natural partnership, and it would move rakazo onto the sanctioned auth path. **[I]**
- **As a dependency: only the computer layer.** The supervisor needs Hono, dockerode and `@rakazo/core`/`logging`, but not Prisma. With the `computer` image it's a self-contained "agent desktop" service. We could run it as an optional sidecar behind a small MCP shim, so Claude Code Bots get a real desktop with takeover. Fork it at a pinned commit; don't track `edge`. **[I]**

## 16. Risks visible in the design

1. **Default-allow with the owner's credentials, fed by untrusted inputs.** Inbound chat, ambient Slack/Lark messages from other participants, routines, bot messages and web pages all reach a loop where shell, browser, connectors and `secret_request` don't ask.
   - Channel runs drop only memory, scratchpad and ticket tools (`executor.ts:7499-7511`).
   - The privacy rules are prompt text (`messaging-prompts.ts:13-21`).

   This is a confused-deputy and exfiltration path. **[C]** for the policy; exploitability is **[I]**.
2. **Subscription token reuse and detection evasion** (§1.4). Users risk ToS violations and account bans, and the app breaks whenever Anthropic adjusts its checks. **[C]** for the mechanism; the policy reading is **[I]**.
3. **Open egress, including metadata, by default.** On a cloud VM, any bot command can reach `169.254.169.254` unless the operator runs a root script. **[C]**
4. **Weak isolation in the default Team computer.** One uid, every Chrome profile and loopback CDP ports are shared by all bots, so one injected bot can drive another's logged-in browser. Chromium runs `--no-sandbox` on runc. **[C]**/**[I]**
5. **Two root-equivalent Docker-socket holders** (supervisor, updater). A supervisor-token leak from the API container is a host-level problem. **[I]**
6. **A single key for every secret.** The API and worker both hold `ENCRYPTION_KEY` and decrypt in-process. `.env` plus a DB dump yields every model token and credential. **[C]**/**[I]**
7. **Self-escalation tools are reachable by injection:** `add_mcp_server`, `respond_agent_connection` and `spawn_bot`. **[C]**
8. **Churn and supply chain:** `:edge` images from main, 150–400 commits a month, much of it agent-written. **[C]**/**[I]**
9. **Open signups by default** on a public install. **[C]**

---

## Sources

- **The repo** (`github.com/elie222/rakazo` at `9cf5fdd`):
  - Docs: `README.md`, `VISION.md`, `AGENTS.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, and `docs/{computer-runtime,bot-secrets,self-host}.md`.
  - Data and contracts: `packages/db/prisma/schema.prisma` and `packages/adapter-kit/src/{interfaces,types}.ts`.
  - Runtime: `packages/adapters/src/{pi-runtime,pi-oauth,pi-anthropic-oauth,executor,approval-effect,builtin-tools,lazy-tool-catalog,mcp-transport,agent-connections,memory-context,secrets,realtime,wakeup}.ts`, `packages/core/src/{action-approval,signup-policy,messaging-prompts,agent-skill}.ts` and `packages/memory/src/index.ts`.
  - Infra: `infra/compose/docker-compose.yml`, `infra/sandboxes/supervisor/src/{index,computer-spec}.ts` and `infra/sandboxes/computer/*`.
  - Apps and CI: `apps/web/e2e/consequential-approval.spec.ts`, `apps/desktop/src/main.ts` and `.github/workflows/*`.
- **Git history:** blob-less unshallow, 1,242 commits.
- **GitHub pages:** https://github.com/elie222/rakazo (2026-10-14) and https://github.com/elie222/rakazo/issues/1379.
- **open-bots context:** `docs/build/CONNECTORS.md` §4–5, research 11 §5.3 and research 16 §8.
