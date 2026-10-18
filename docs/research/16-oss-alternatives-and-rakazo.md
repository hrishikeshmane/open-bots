# 16 - Open-source Grok Bot alternatives and rakazo (synthesis)

- **Date:** 2026-10-14. GitHub snapshot 18:34Z; 7-day commit counts from GitHub commit search (committer date ≥ 2026-10-07), taken at about 18:45Z.
- **Scope:** the eight projects on opensourcealternatives.to's "Grok Bot alternatives" page (rakazo, OpenMausBot, CopilotKit OpenBot, openhuman, Hermes Agent, paperclip, Buzz, OpenClaw), with rakazo in depth. Each is compared with open-bots as built on `build/v1` and as designed in HLD v0.3.
- **Inputs:** this file synthesises six deep dives, which hold the file:line evidence:

  | File | Covers |
  |---|---|
  | [16a](./16a-rakazo-architecture.md) | rakazo architecture and code |
  | [16b](./16b-rakazo-product.md) | rakazo product, community and strategy |
  | [16c](./16c-openmausbot.md) | OpenMausBot |
  | [16d](./16d-openbot-buzz.md) | OpenBot and Buzz |
  | [16e](./16e-openhuman-hermes.md) | openhuman and Hermes |
  | [16f](./16f-paperclip-openclaw.md) | paperclip, plus an OpenClaw refresh |

  It also builds on research 07 (why people love Grok Bot), 08 (OpenClaw), 11 (landscape) and 15 (sharing and rooms), the HLD and `docs/build/PLAN.md`.
- **Legend:**
  - **[C]** confirmed from code, docs or an API (here or in the cited 16x file).
  - **[R]** reported by press or users.
  - **[I]** inferred.
  - **[dir]** a claim made only by the directory page.
- **Method:** I fetched the directory page with `curl` into a 0700 scratch dir. I read rakazo from a read-only shallow clone (`9cf5fdd`) and re-checked three load-bearing claims myself (§2.2). Stats came from the `gh` REST and search APIs, and name availability from the npm registry. Conflicts between sources are resolved in §4.
- **Safety:** nothing downloaded was installed, built or run.

---

## 0. TL;DR

1. **The open-source Grok Bot field has converged on our product shape, so the fight is now about defaults and posture, not features.** Every serious entrant has a roster, one persistent thread per Bot, file-like memory, routines and approval cards. Two are direct competitors: **rakazo** (the most complete and best distributed) and **OpenMausBot** (our exact pitch: it drives the local `claude`/`codex` CLIs). Both out-ship us on breadth: native phone apps and push, channels, voice, computers and rooms. We shouldn't race them on breadth. **[C]**
2. **Almost everyone ships unsafe defaults, and open-bots is the only one that enforces "ask first" in the harness.**
   - **OpenMausBot** switched every Bot (imports included) to Full access on 2026-10-14. Its loopback-equals-owner rule lets a Bot's own shell answer its approval cards (16c §7).
   - **rakazo** approvals are default-allow, with shell, browser and files exempt, and computer egress is open, including cloud metadata (§2.2).
   - **paperclip** and **Buzz** default to bypass-permissions. **openhuman**'s approval gate is off by default. OpenClaw ships sandboxing and exec approvals off by default (08).
   - **open-bots** runs approval-first under CLI-enforced rules with a required sandbox, and a Bot can't answer its own cards (PLAN plan-gate 3, 0.6a).

   **This is the headline differentiator.** **[C]**
3. **Subscription posture is the second differentiator, and it's getting sharper.**
   - **rakazo**'s harness signs in with Claude Code's public OAuth client ID. It renamed its `mcp_*` tools after Anthropic started rejecting OAuth requests that carried them, i.e. it worked around an Anthropic check (§2.2).
   - **paperclip** ships account pools and seat sharing (off by default).
   - **OpenMausBot** reads OAuth tokens to call undocumented usage endpoints and can send keep-warm pings.
   - **Users are asking rakazo for our architecture**: "choose the primary agent harness per bot" (issue #1379).
   - Our "unmodified CLI, owner's own login" contract is now rare and worth saying loudly. **[C]** for the facts, **[I]** for the policy reading.
4. **Per-Bot connector scoping is unique, and there's now a real incident that justifies it.**
   - Everyone else scopes connections per user or space, or relies on a broker (Composio, Pipedream, Treg).
   - rakazo even supports **Executor**, but space-wide by design ("connections belong to the user or space").
   - The Grok "CFO" incident: shared connections posted a CEO's bank balances into a same-named Slack channel **[R]**. That is exactly the failure per-Bot grants plus destination confirmation prevent.
   - We must make the scoping *visible* (16b §10.4, 16f §3.3). **[C]/[I]**
5. **Where we're behind, and it matters for launch:**
   - **No push at all.** The habit loop is "delegate tonight, approve from the phone" (07).
   - **Routines fail quietly:**
     - T3 skips missed fixed-time runs without notice;
     - there's no cron or time zone;
     - Claude reports plan-limit hits as successful replies.
   - **No caps on automatic work.** Nobody caps per-Bot usage on subscriptions, and paperclip's dollar caps read **$0** for subscription runs (16f §1.3).
   - **An unguarded Codex lane.** The launcher has no Codex isolation, and a Paperclip advisory shows Codex inheriting the user's ChatGPT Gmail app (16f §3.4).
6. **Rename before launch.**
   - "open-bots" collides with at least five same-category projects: CopilotKit **OpenBot** (6,477★), **nightly-labs/openbot** (559★, "persistent AI teammates… Codex, Claude, and Grok"), **r2hu1/openbots**, **LorenzoColombani/openbots** ("a team of named teammates on your own Claude Code login") and **ashhart/OpenBot** ("a reimplementation of GrokBot").
   - There's also a 2020-era "OpenBots" RPA vendor, and npm `openbot` is taken.
   - Renaming is cheap now and expensive later (§6.4). **[C]**
7. **Verdicts:**

   | Project | Verdict |
   |---|---|
   | rakazo | **Mindshare competitor and ecosystem partner.** It wins prosumers who want a turnkey stack; we win Claude Code/Codex power users. It is never a runtime dependency. |
   | OpenMausBot | **Highest threat for our buyer.** |
   | Hermes | Reference for the scheduler |
   | paperclip | Reference for budgets and teams |
   | OpenBot | Reference for audit-before-act |
   | Buzz | Reference for signed identity; a later bridge partner |
   | openhuman | Reference for the channel contract |
   | OpenClaw | Where switchers come from, and a channel reference |

   **[I]**
8. **Top moves (§6.1):** rename; launcher-sent push; honest routines (missed, silent, failed, limit-hit); visible per-Bot scoping plus destination confirmation; limits on automatic work. **[I]**

---

## 1. The field at a glance

### 1.1 Scorecard

● strong · ◐ partial · ○ weak or absent · — not applicable by design · n/c not covered by the deep dives.

The open-bots column describes **v1 as built**. The D3 codes are explained in §1.3.

| Dim | open-bots | rakazo | OpenMausBot | OpenBot | openhuman | Hermes | paperclip | Buzz | OpenClaw |
|---|---|---|---|---|---|---|---|---|---|
| D1 Bot model (named Bots, one thread each) | ● | ● | ● | ◐ | ◐ | ◐ Bot Mode | ◐ org chart | — | ◐ |
| D2 Runtime | stock T3 + official CLIs | own (Pi) | own harness + CLIs | any AG-UI agent | own (Rust) | own (Python) | orchestrates CLIs | ACP → CLIs | own + `claude-cli` |
| D3 Subscription posture | **CLI** ● | **OAUTH** ○ | **CLI+** ◐ | KEY ◐ | KEY/CLI ◐ | KEY/RELAY ◐ | **CLI+** ◐ | BYOA ◐ | CLI+ ◐ |
| D4 Computer and isolation | ◐ | ◐ strong option, weak default | ○ | ● (caveat) | ◐ off by default | ◐ | ○ | — | ◐ |
| D5 Connectors | ◐ best safety, thin catalog | ◐ broad, space-wide | ◐ Composio | ◐ | ◐ | ◐ | ◐ | — | ◐ |
| D6 Approvals and safety | ● | ◐ great mechanism, default-allow | ○ | ◐ great design, open defaults | ◐ | ◐ | ◐ | ○ | ○ |
| D7 Memory | ◐ | ◐ | ● | ○ [I] | ○ hosted | ● | — | — | ◐ |
| D8 Scheduling | ◐ | ● | ● | ◐ | ◐ | ● | ● | ◐ | ◐ |
| D9 Multi-agent / rooms | ○ types only | ● | ● | ● | ◐ | ◐ | ● | ◐ | ◐ |
| D10 Sharing | ◐ | ○ | ◐ | n/c | n/c | ◐ | ● | ◐ | ● |
| D11 Channels and surfaces | ○ | ● | ◐ | ○ | ● | ● | ◐ | ◐ | ● |
| D12 UI and power-user fit | ◐ | ◐ | ◐ | ◐ | n/c | ◐ | ◐ | ◐ | ◐ |
| D13 Cost visibility and limits | ◐ | ○ | ◐ | n/c | ◐ [dir] | ◐ | ● ($0 on subscriptions) | — | ○ |
| D14 Self-host and setup | ◐ | ◐ | ● | ○ | ◐ | ◐ | ◐ | ○ | ◐ |
| D15 License | MIT (proposed) | Apache-2.0 | Apache-2.0 + `enterprise/` | MIT | GPL-3.0 | MIT | MIT | Apache-2.0 | MIT |
| D16 Commits in 7 days | 294 in its first day; unreleased | 179 | 683 | 26 | 8,708 | 2,266 | 318 | 61 | 4,745 |
| D17 Relationship (relevance 1–5) | — | competitor / partner (5) | **threat** (5) | reference (3) | reference (2) | reference (4) | reference (3) | reference / bridge (3) | switcher source (4) |

### 1.2 The 17 dimensions

| # | Dimension | What ● means |
|---|---|---|
| D1 | **Bot model** | A roster of named Bots, each with one persistent thread, its own memory and its own routines. |
| D2 | **Runtime** | Descriptive: who owns the agent loop. |
| D3 | **Subscription posture** | Spawns the unmodified official CLI on the user's own login, with an API-key lane. |
| D4 | **Computer and isolation** | Per-Bot isolation of files, browser identity and credentials, chosen explicitly. |
| D5 | **Connectors** | Many apps, the agent never sees tokens, per-Bot scoping, no required broker. |
| D6 | **Approvals and safety** | Enforced outside the model, by side-effect class, with drafts, defined unattended behaviour and an audit trail. |
| D7 | **Memory** | Inspectable and editable, with hygiene, history and audience scoping. |
| D8 | **Scheduling** | Cron, interval, webhook and event triggers, catch-up, preflight, silent unless relevant. |
| D9 | **Multi-agent and rooms** | Bot-to-Bot messages, groups and subagents, with private memory kept out of rooms. |
| D10 | **Sharing** | An export without secrets or memory, consent at import, routines paused, interop formats. |
| D11 | **Channels and surfaces** | Web, desktop and mobile apps, push, and messaging channels. |
| D12 | **UI and power-user fit** | Calm by default, inspectable, keyboard-first. |
| D13 | **Cost visibility and limits** | Per-Bot and per-routine usage, subscription windows, hard stops. |
| D14 | **Self-host and setup** | Few moving parts, no required vendor, minutes to a first Bot. |
| D15 | **License** | OSI-approved. |
| D16 | **Activity** | Descriptive: commit velocity. |
| D17 | **Relationship** | Descriptive: what the project is to us, with relevance 1–5. |

### 1.3 D3 codes

| Code | Meaning |
|---|---|
| **CLI** | Spawns the unmodified official CLI, which owns the login. Allowed (research 11 §5). |
| **CLI+** | The CLI pattern plus gray extras: reading OAuth tokens, keep-warm pings, account pools. |
| **OAUTH** | Its own harness uses consumer OAuth tokens. Forbidden for Anthropic. |
| **RELAY** | The CLI used as a bare model client behind a base-URL proxy. Gray. |
| **KEY** | API keys only. Compliant, but no subscription reuse. |
| **BYOA** | Bring your own agent: it hosts whatever agent you connect. |

### 1.4 Detail: identity, runtime and trust boundary (D1–D4)

| Project | D1 Bot model | D2 Runtime | D3 Provider posture | D4 Computer and isolation |
|---|---|---|---|---|
| **open-bots** | A T3 project on a non-Git folder with a pinned home thread. Earlier threads are stitched into one timeline (`bot-kit/src/domain/botState.ts`). Roster with sections, pins, attention states and Hidden Bots (F1). **[C]** | Stock `t3` npm nightly, unmodified, run by our launcher. T3 drives `claude` (Agent SDK) and `codex app-server`. **[C]** | Unmodified CLIs on the owner's login, in a dedicated bots `CLAUDE_CONFIG_DIR`. Credentials are never touched. Codex is a second lane. **[C]** | One host and one bots config dir. The bwrap sandbox is required: no network for the shell, and persona and harness files are write-denied. No per-Bot browser profile or container. The computer row shows T3's preview or "not available". **[C]** |
| rakazo | A Postgres `Bot` row with exactly one `Thread`, inside Spaces (16a §1.2). **[C]** | Pi `agent-core` in-process, plus its own 8,940-line executor (16a §1.3). **[C]** | Claude Code's OAuth client ID and `user:sessions:claude_code` scope. ChatGPT, Copilot and SuperGrok via device code. Also keys, OpenRouter and Bedrock (§2.2). **[C]** | A "Team" computer by default (shared uid, profiles and CDP ports) or a Private container. `CapDrop ALL`, rootless, but runc only and Chromium `--no-sandbox`. **Egress is `open` by default, metadata included** (§2.2). **[C]** |
| OpenMausBot | Bots plus "Channels" (rooms) plus a Chief of Staff, each Bot with its own workspace (16c §2). **[C]** | Its own localhost harness with 22 drivers: `claude -p` stream-json, `codex app-server`, ACP and Pi (16c §2). **[C]** | Unmodified binaries. It reads the CLIs' OAuth tokens for undocumented usage endpoints, offers opt-in keep-warm pings, and runs a paid Cloud on consumer plans (16c §2). **[C]/[I]** | No OS sandbox for host Bots. **Full access by default since 10-14.** Loopback counts as the owner. Optional Boat cloud desktops and a Cua VM (16c §7). **[C]** |
| OpenBot | "Coworkers", each an AG-UI endpoint with its own computer (16d §1.2). **[C]** | Any AG-UI agent (LangGraph, Mastra…). Bun/Hono. **Requires CopilotKit Intelligence.** **[C]** | API keys only. **[C]** | A hardened container per Bot, optional gVisor, and egress closed until a policy is pushed. **But** one shared `COMPUTER_TOKEN`, processes run as root, and raw sockets bypass the proxy (16d §1.3). **[C]/[I]** |
| openhuman | A single Rust harness with sub-agent fleets, not a roster (16e §1.1). **[C]** | Its own. A `claude-code:<model>` provider spawns the installed `claude` per turn. **[C]** | Hosted TinyHumans inference by default; your own key for 26 providers; the `claude` CLI. **[C]** | A Landlock/Seatbelt jail or network-less Docker, **off by default** (16e §1.5). **[C]** |
| Hermes | One agent with profiles. Desktop Bot Mode = a profile + a forever-chat + `[bot:name]` routines (11 §3.1). **[C]** | Its own (Python). An opt-in Codex app-server runtime. **[C]** | Keys, Nous Portal, OpenRouter, and Codex on a ChatGPT login. Claude OAuth "only works on a Claude Max plan with purchased extra usage credits" (16e §2.1). **[C]** | `local` by default, with no isolation. Hardened Docker plus the `iron-proxy` token swap as options. Seven backends (16e §2.2). **[C]** |
| paperclip | Agents in an org chart; work moves through issues, not chat (16f §1.2). **[C]** | Orchestrates `claude_local`, `codex_local` and about 10 other adapters, plus hosted Dots and Grok Bots. **[C]** | Spawns the CLIs, but also takes `CLAUDE_CODE_OAUTH_TOKEN`, has account pools/rotation (off), seat sharing, and reads the OAuth token for quota (16f §1.7). **[C]** | Git worktrees. **Bypass is the default on both lanes.** The default `local_trusted` mode makes every request an admin (critical RCE advisory) (16f §1.7). **[C]** |
| Buzz | — It's a workspace; agents are members (16d §2). **[C]** | `buzz-acp` spawns Goose, Codex or Claude Code over ACP. **[C]** | Brings your own official agent. Risk: other humans in a channel can drive your agent (mitigated by the owner-only default). **[I]** | — It runs no computers. `buzz-acp` defaults to `bypass-permissions` (16d §2.6). **[C]** |
| OpenClaw | Several agents per Gateway, with an "agents home" roster (16f §2.4). **[C]** | Its own runtime plus `claude-cli`, `codex` and `acp` runtimes (08 §2.2). **[C]** | `claude-cli` "never reads… native tokens". Codex logins are handed off with OpenClaw holding the secret. Quota falls back to a claude.ai session cookie (16f §2.4). **[C]** | Runs on the host by default; Docker/Podman is opt-in. "A shared Gateway is for people who trust each other." **[C]** |

### 1.5 Detail: capabilities (D5–D10)

| Project | D5 Connectors | D6 Approvals and safety | D7 Memory | D8 Scheduling | D9 Multi-agent | D10 Sharing |
|---|---|---|---|---|---|---|
| **open-bots** | Executor holds the tokens. `connectors-mcp` exposes per-app tools in five classes with per-app ceilings, a per-Bot allowlist and no broker. Claude Bots only. Acting grants are refused without the sandbox (`CONNECTORS.md`). **[C]** | CLI-enforced asks on every class above read. Draft cards. Always Supervised, bypass off. `t3_pending_request_respond` and cross-thread tools are denied. MCP servers are pinned. JSONL audit written *after* the call (16d S1). **[C]** | `SOUL.md`/`USER.md`/`MEMORY.md`/`memory/`, with a Memory panel (edit, search, learned-today ledger, three-way merge). No budgets, expiry or redaction. **[C]** | T3 interval, fixed-time and webhook tasks; 15-minute form minimum (`bot-kit/src/routines/drafts.ts:41`). Missed fixed-time runs are skipped silently. No cron or time zone (16e §4.3). **[C]** | `room.ts` holds `RoomPolicy` (mention gating, round caps, a pair-loop guard, a human floor, a daily token budget) and `TeamSpec`. **No router or UI** (16f §3.1). **[C]** | `.openbot.json`: lint, plan digest, preview, routines paused, no secrets or memory (F2). **[C]** |
| rakazo | Composio, Pipedream, Treg, MCP, OpenAPI, and **Executor as one MCP source**. All space-wide; MCP `allowAllTools` is true. **Bots can `add_mcp_server` to themselves**, with no approval (16a §4, 16b §3). **[C]** | **Default-allow.** Shell, files, browser and spawn are exempt; webhooks and `create_space` force an ask. An opt-in LLM reviewer. A durable **effect ledger with approval replay** (16a §5). **[C]** | Postgres Markdown docs with revisions and run provenance. 32 KB injected each turn "as data". Substring search (16a §2). **[C]** | Cron with time zones, webhooks, GitHub and six other event triggers, a per-routine model, a `NO_RESPONSE` silent finish, and a job reconciler (16a §6, 16b §2). **[C]** | `spawn_bot`, `run_subagent`, `message_bot` (with a hop limit), group chats, cross-person `connect_agent`. **The model can accept a connection itself** (16a §7). **[C]** | **Export only**: a full backup including history. The share PR was merged, then reverted five minutes later. Templates live outside the app in Bot Directory (16b §4). **[C]** |
| OpenMausBot | Composio (a hosted broker), custom MCP and MCP OAuth. Per-Bot app read/write scope. A "Send on your behalf?" card for Composio in every mode, with a daily allowance (16c §3). **[C]** | A per-thread permission broker that denies after 15 minutes; exact-command grants; a redacted decision log. **But** Full access by default, loopback self-approval, Full skips the outbound check for user MCP servers, and an unanswered question becomes "use your best judgment" (16c §3, §7). **[C]** | **Best in field:** a 200-line/24 KB gauge, topic files, `· until DATE` expiry, redaction, an undo journal, nightly upkeep (16c §4). **[C]** | Once, weekdays, 5–1,440 min, cron with an IANA zone, webhooks on a separate port. The confirm card shows the next three dates (16c §4). **[C]** | A Chief of Staff (up to 40 teammates), 41 harness tools, a job runtime with depth and budget limits, rooms with a model-picked responder (16c §2). **[C]** | A team is one Markdown file; routines arrive paused, without credentials or memory. **But imports land at Full access** (16c §7). **[C]** |
| OpenBot | MCP through a plugin store behind the gateway (grant → policy → audit). Unknown tools count as writes (16d §1.4). **[C]** | **Decide → await the audit insert → act.** CEL rules, deny first, fail closed. A signed initiator, dry-run. **But it ships `allow: ["true"]` and network `allow_all`**, and audit integrity is only a DB trigger (16d §1.4–1.6). **[C]** | CopilotKit Intelligence plus pgvector, a vendor service. **[C]** Not inspectable as files. **[I]** | Routines: a 15-minute floor, a cap of 20, auto-disable after 10 failures. **[dir]** | Groups with per-Bot threads and an attributed transcript, our rooms "Option A". `message_bot` is typed and grant-gated: depth 1, 3 hops (16d §1.2). **[C]** | n/c (it's a template). |
| openhuman | 100+ OAuth integrations. **Tokens and memory leave the device by default** (16e §1.5). **[C]** | The gate is **off by default**. Scheduled turns are denied external effects in code; workflows are propose-only. **A bare `yes` approves; email turns skip prompts** (16e §1.3–1.4). **[C]** | Memory trees were deleted in v0.64. Now hosted CortexDB, off without a sign-in (16e §1.2). **[C]** | `cron`/`at`/`every`, no catch-up. Parked workflow steps resume later (16e §1.4). **[C]** | Sub-agent fleets. **[dir]** | n/c |
| Hermes | MCP with per-server include/exclude and OAuth. `iron-proxy` opaque tokens, Docker only (16e §2). **[C]** | A dangerous-pattern denylist, with a `smart` mode where an LLM auto-approves "low-risk" commands. `cron_mode: deny` by default. `/approve` is matched by session key (16e §2.6). **[C]** | Capped `§` entries (2,200/1,375 chars) as a frozen snapshot, scanned writes, **staged writes pinned to the entry they replace**, FTS5 (16e §2.5). **[C]** | **Best in field:** one catch-up within a grace window, a zero-token preflight, spend-neutral retries, quota holds, alert-once incidents, `[SILENT]`/`[CRON_FAILURE]` markers (16e §2.4). **[C]** | `delegate_task` up to 10 children, which can't widen tools or write memory. Bot Mode groups of 2–6. Rooms load private memory (15). **[C]** | Profiles, skills (agentskills.io), a curator, an OpenClaw migration guide. **[C]** |
| paperclip | A tool gateway (Allowed / Ask first / Off) bound to an argument hash. **Federates Executor accounts** (16f §1.1, §1.4). **[C]** | Task-level governance: board approvals, review → approval stages, consent gates, rollback. Tool-level bypass by default. **12 advisories, 5 of them critical.** "Immutable" logs can be deleted (16f §1.4, §1.7). **[C]** | — | Heartbeats; routines with concurrency and catch-up policies; skip when nothing changed; **status cards with a daily token cap on automatic work only** (16f §1.5). **[C]** | An org chart; issues with an atomic checkout; **"mentions are context, not wakes"**; hire approvals (16f §1.2). **[C]** | `agentcompanies/v1` (`TEAM.md` plus `AGENTS.md`), git-pinned, extends AgentSkills (16f §1.2). **[C]** |
| Buzz | — | Every event is BIP-340 signed, and NIP-OA owner attestations separate authorship from authorization. The audit hash chain is fire-and-forget and never verified. Approval gates aren't wired (16d §2.4–2.6). **[C]** | — | YAML workflows triggered by schedule, webhook, message, reaction or git events. **[C]** | Agents are channel members. Owner-only by default, plus siblings via NIP-OA. One prompt per channel, batched mentions; loop control is prompt-only (16d §2.6). **[C]** | NIP-AP persona and team definitions with instruction history (a spec) (16d §2.4). **[C]** |
| OpenClaw | Plugins, skills, ClawHub, MCP; 28 channel plugins (16f §2.3). **[C]** | Sandboxing and exec approvals off by default (08). Standing grants bound to agent, job and exact command; automation approvals denied without an approval UI. **722 repo / 760 global advisories** (16f §2.2, §2.4). **[C]** | Markdown plus hybrid vector and keyword search, and "dreaming" (08). **[C]** | Cron, webhooks, Gmail triggers, and a heartbeat (1 h on Claude subscription auth) (08). **[C]** | Broadcast groups (≤16 agents, `maxRounds` 1–4, `maxTurns` ≤32, `NO_REPLY`), **with budgets lost on restart**. `sessions_send` is on by default (16f §2.4). **[C]** | Claws `CLAW.md` with plan-integrity consent, the field's only real consent model (15 §0.1). **[C]** |

### 1.6 Detail: reach, operations and health (D11–D16)

| Project | D11 Channels and surfaces | D12 UI | D13 Cost | D14 Self-host | D16 Activity (2026-10-14) |
|---|---|---|---|---|---|
| **open-bots** | Responsive web only. **No push**: grep finds no `ntfy` in `apps/` or `packages/`. Telegram is M4. **[C]** | Chat-first, built on T3's components. ⌘K, ⌘N, ⌘1…9, a `?` sheet, "Open in T3". Not yet tested with users. **[C]/[I]** | A plan meter plus a per-Bot estimate (`bot-kit/src/usage`). **[C]** | Node 24 only, no Docker or database. Needs bwrap and socat for full connectors on Linux. **[C]** | 294 commits since 01:14Z; unreleased. |
| rakazo | Web, Electron, iOS (App Store) and Android APK with Expo push; iMessage/SMS, Slack, WhatsApp, Telegram, Lark; voice with your own key (16a §8). **[C]** | Calm and polished, 9 locales. Tool activity is hidden by default; no avatars (16b §2). **[C]** | Totals only (16b §0). **[C]** | A `curl` installer, then Docker Compose (about 7 containers, Postgres, two Docker-socket holders). The `:edge` tag tracks main. Open signups by default (16a §9). **[C]** | 3,983★, 83 contributors, 1,242 commits, 179 in the last 7 days, v0.2.0 (10-10). |
| OpenMausBot | Electron and native iOS/Android plus a PWA, **without push when the app is closed**. Channels only in the paid Cloud (16c §4). **[C]** | Telegram-like, ⌘K, 12 locales. Raw tool ids leak into the UI. **PostHog telemetry is on by default** (16c §5). **[C]** | Plan usage through undocumented endpoints; enterprise budgets (16c §2). **[C]** | DMG, `npx`, installers; about 17.9k downloads (16c §1). **[C]** | 4,861★, about 120 contributors, 683 commits in 7 days, v0.1.109 (66 releases in 64 days). |
| OpenBot | Web at `:3010` only. **[C]** | A "Nobody watching" audit filter. **[C]** | n/c | Bun, Docker, Helm, a CopilotKit key. "A template, not a product." **[C]** | 6,477★, 40 contributors, 26 commits in 7 days (slowing), v0.2.0 (10-12). |
| openhuman | Tauri desktop, TUI, CLI; 15 channel providers (14 shipped, 8 with setup UI) (16e §1.3). **[C]** | n/c | Run journals with cost. **[dir]** | Prebuilt packages; hosted defaults. **[C]** | 41,979★, **8,708 commits in 7 days**, v0.64.15; docs lag the code. |
| Hermes | Desktop with Bot Mode, a dashboard, TUI, CLI; about 30 messaging platforms (16e §2.1). **[C]** | TUI-first. **[C]** | Quota holds. **[C]** | A one-liner install; "90% of the time tinkering" (07). **[R]** | 253,731★, 2,266 commits in 7 days, v0.22.0, 48,751 open issues plus PRs. |
| paperclip | A web UI, mobile-ready; no chat channels. **[C]** | Supervision-first: an attention feed, a dashboard, costs (16f §1.6). **[C]** | The best ledger, with reservations and hard stops, but **subscription runs record $0** (16f §1.3). **[C]** | Node 24 plus embedded Postgres. **[C]** | 102,045★, about 223 contributors, 318 commits in 7 days, nightly builds. |
| Buzz | Tauri desktop and a CLI; Flutter mobile "being wired up". **[C]** | Slack-shaped, on bot-web's stack (React 19, TanStack, Tailwind 4) (16d §2.2). **[C]** | — | A Rust relay plus Postgres, Redis and S3. **[C]** | 35,958★, 61 commits in 7 days, desktop v0.5.28. |
| OpenClaw | 28 channel plugins plus WebChat. **[C]** | Lives in messaging apps, plus an agents home (16f §2.4). **[C]** | A plan ring; **no per-agent caps**. **[C]** | A one-liner plus `onboard`. **Updates, doctor and recovery are 28% of issue titles** (16f §2.3). **[C]** | 391,992★, 3,580 contributors, 4,745 commits in 7 days, no release since v2026.10.5-beta.3 (10-13). |

---

## 2. rakazo deep dive (summary of 16a and 16b)

### 2.1 What it is, who it's for, maturity

- **What.** "AI teammates you actually own… your keys, your model, your machine." It's a full-stack, multi-tenant product: about 200k lines of TypeScript source plus about 195k lines of tests. It positions itself explicitly against Grok Bot, Muse, Dots, Instinct, OpenClaw, Hermes and Hark Pro. **[C]** (16a §0, 16b §1)
- **Who.** Prosumers and small business operators: its eight job templates are inbox-heavy, which is Elie Steinbock's Inbox Zero audience. It also suits developers who will run Docker. **[C]/[I]**
- **Maturity:**
  - In beta since 2026-08-13; v0.2.0 on 2026-10-10.
  - 3,983★ and 680+ forks.
  - **938 merged PRs, 449 of them from people other than Elie or the Cursor agent.**
  - 83 contributors by the API (Elie claims 104).
  - About 50–70 new stars a day, not decaying.
  - **It's heavily agent-written:** `cursoragent` has 171 commits. Elie's launch post says "Built with Cursor and Grok 4.6".
  - There's no HN presence. Its reach is X, SEO "alternative" pages, Chinese tech press and the companion **Bot Directory** (735 prompts). **[C]** (16b §5)

### 2.2 Architecture

**Runtime.**
- Hono and oRPC API, a Graphile Worker, Postgres 16 (Prisma, 50 models, 103 migrations in two months), and a Docker "supervisor" that brokers desktop containers.
- **Each run is a Pi `Agent` in-process**, behind a narrow `AgentRuntime` seam.
- Runs take fenced leases, and every side effect is written to an **`ExternalEffect` ledger** with an idempotency key *before* it executes.
- An approval ends the turn. A new turn must then replay exactly the persisted calls. That survives worker restarts. **[C]** (16a §1)

**Models and subscriptions (re-checked in the clone).**
- `packages/adapters/src/pi-anthropic-oauth.ts:12-13`: "Public OAuth client identifier used by Claude Code", requesting the scope `user:sessions:claude_code` (`:9`).
- CHANGELOG ("Unreleased"): tools were renamed away from `mcp_*` because "Anthropic rejects Claude Code OAuth requests that carry a tool named `mcp_*`".
- ChatGPT, Copilot and SuperGrok use device-code sign-in (`pi-oauth.ts:30-68`).
- rakazo, not the `claude` binary, holds and refreshes the tokens.
- Elie, asked whether this is allowed: "I honestly always forget. It keeps changing" (16b §0.3).
- **That is research 11 §5.3's forbidden pattern, plus working around a server-side check.** **[C]** for the facts, **[I]** for the policy reading.
- Open issue **#1379** asks for Claude Code and Codex harnesses per Bot.

**Connectors.**
- Sources: Composio, Pipedream, Treg, HTTPS MCP (stdio off by default), OpenAPI, and **Executor as a "Server URL + Access token" MCP source**, added by a contributor on 2026-09-06.
- Connections are **per user or Space, never per Bot**, by design (VISION.md).
- `add_mcp_server` lets a Bot add servers to itself without approval.
- A good **credential-injection** primitive: the backend calls one pinned HTTPS origin on the Bot's behalf, so the Bot never sees the key. **[C]** (16a §4, 16b §3)

**Approvals and safety (re-checked).**
- `packages/core/src/action-approval.ts:194-195`: with no matching rule, the decision is `allow`.
- Shell, files, browser, computer, `spawn_bot` and schedules are exempt. Only webhooks and `create_space` force an ask.
- "Ask before email/purchase" presets are hidden under Settings, Advanced.
- An opt-in LLM reviewer fails toward asking.
- Audit is the effect ledger plus events. Nothing is signed, and there's no UI for it.
- **Egress** defaults to `open` (`infra/sandboxes/supervisor/src/computer-spec.ts:167`; `infra/compose/docker-compose.yml:36`). The code's own description: "full outbound access, including… link-local cloud metadata endpoints."

**[C]** (16a §3, §5)

**Memory.** Markdown documents in Postgres with revisions and run provenance. There are `bot` and `user` scopes. Up to 32 KB is injected each turn inside `<durable_memory>`, labelled as data rather than instructions. Search is a substring match. Supermemory and Serenity are optional. Users can edit and export memory. Open issue #904: Bots "refine their memory but never their own instructions". **[C]** (16a §2, 16b §2)

**Scheduling.** Cron with per-routine time zones, webhooks, GitHub, Slack, Teams, Linear, Sentry and PagerDuty triggers, a per-routine model and thinking level, a `NO_RESPONSE` silent finish, and a leader reconciler for missed jobs. **[C]** (16a §6)

**Sharing.** **Not shipped.** PR #302 was merged and then reverted in #326 five minutes later ("share should not land until Elie asks"). `export.bot` is a full backup that includes the whole history, and there's no import. Templates live outside the app in Bot Directory: Markdown with YAML front matter, 16 entries of which paste third-party MCP URLs. **[C]** (16b §4)

**UI, mobile and channels.**
- **UI:** "Calm Grok Bot". One thread per Bot, tool activity off by default, minimal copy, Team vs Private computers, live desktops with **Take control**, receipt cards, nine locales.
- **Apps:** Electron (it can install the stack locally), and Expo iOS and Android with push and an offline outbox.
- **Channels:** iMessage/SMS (Sendblue), Slack, WhatsApp, Telegram and Lark, plus voice.
- **Gaps:** the marketed "interview" Bot creation isn't built (#1094), and there are no avatars. **[C]** (16b §2)

**Deployment.** A `curl … install-images.sh` script generates secrets and runs `ghcr.io/…:edge`, which tracks main. Ports bind to loopback; public use goes behind Caddy. Signups are open by default (the first account becomes the owner). Stripe billing for a coming "Rakazo Cloud" is already in the repo. **[C]** (16a §9, 16b §6)

**License.** Apache-2.0 with no CLA. Relicensing would need about 100 contributors' consent. **[C]/[I]**

### 2.3 Code quality

- **Strengths:**
  - Boundary discipline: vendors appear only in adapters, behind provider-neutral contracts.
  - Candid security docs.
  - 772 test files that are deterministic and offline by default, using vendor emulators and a local model fixture.
  - 12 CI workflows plus CodeRabbit.
- **Weaknesses:**
  - Sprawl: `executor.ts` is 8,940 lines, with one closure of about 4,350 lines, and `router.ts` is 7,048 lines.
  - About 2,000 lines of shell parsing exist only to stop the model killing its own desktop.
  - 150–400 commits a month, much of it agent-written.

**[C]** (16a §11). Verdict: hard to change safely and costly to fork. **[I]**

### 2.4 Overlap with OpenBots

- **Same thesis.** VISION.md reads like our principles:
  - one continuous visible thread per Bot;
  - sharing transfers configuration, never credentials, files, private memory or history;
  - "uncertain automated review fails toward asking";
  - routines stay scheduled prompts.
- **Opposite bets:**

| Area | rakazo | open-bots |
|---|---|---|
| Agent loop | Its own Pi loop | The official CLIs through stock T3 |
| Subscription | Token reuse | The CLI owns auth |
| Connectors | Space-wide | Per Bot |
| Approvals | Default-allow | Approval-first |
| Infrastructure | A Postgres and Docker stack | No backend of our own |
| Computer | Live desktops | A host sandbox plus T3's preview |

- **Where it's far ahead:** computers, mobile, channels, voice, multi-Bot and routines.
- **Where we're ahead:** subscription safety, enforcement, connector least-privilege, inspectable files, the sharing pipeline, cost visibility (they show totals only) and the coding lane through T3.

**[C]/[I]** (16a §13, 16b §7)

### 2.5 What to steal (concrete)

| # | Idea | Where in rakazo | Where it lands for us | Effort |
|---|---|---|---|---|
| 1 | **An effect ledger with approval replay**: persist each effect with an idempotency key; approval replays exactly the persisted calls | [`approval-effect.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/approval-effect.ts), [`executor.ts#L8235`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/executor.ts#L8235) | The v1.1 unattended "proposal" mode in `connectors-mcp` | M |
| 2 | **A creation intro turn**: a new Bot restates its role and asks what it needs. Extend it into an interview that proposes `USER.md` and persona edits as a diff | `CHANGELOG.md` ("created" trigger); issue [#1094](https://github.com/elie222/rakazo/issues/1094) | F2 create flow | S |
| 3 | **Bot Directory import** (735 templates) through our F2 pipeline: lint flags remote MCP URLs, routines arrive paused, zero grants | [botdirectory.ai repo](https://github.com/elie222/botdirectory.ai) | `bot-kit/bots` importer | S–M |
| 4 | **Credential injection to a pinned origin**, so the Bot never sees the key | [`docs/bot-secrets.md`](https://github.com/elie222/rakazo/blob/9cf5fdd/docs/bot-secrets.md), [`bot-secrets.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/bot-secrets.ts) | One gated tool in `connectors-mcp` | M |
| 5 | **Lazy tool catalogs above 20 tools, with no `mcp_` prefix** | [`lazy-tool-catalog.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/lazy-tool-catalog.ts) | `connectors-mcp` once catalogs grow | S |
| 6 | **DNS-pinned SSRF checks** | [`network-address.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/network-address.ts), [`web-ssrf.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/adapters/src/web-ssrf.ts) | The launcher's import fetcher (15's resolved-IP backlog item) | S |
| 7 | **Silent finishes, per-routine model pins, named event-trigger presets** | `executor.ts:7902` (`NO_RESPONSE`), `schema.prisma:766` | F3 routines | S–M |
| 8 | **The Docker-socket broker, computer image and CDP page browser** (isolated-world snapshots, masked passwords, stale-ref rejection), the template if we add per-Bot computers | [`computer-spec.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/infra/sandboxes/supervisor/src/computer-spec.ts), [`rakazo-page-browser`](https://github.com/elie222/rakazo/blob/9cf5fdd/infra/sandboxes/computer/rakazo-page-browser), [`screen-capability.ts`](https://github.com/elie222/rakazo/blob/9cf5fdd/packages/core/src/node/screen-capability.ts) | Optional "Private computer" sidecar (v2) | L |
| 9 | **Agent-assisted install prompt**: never print secrets, never stop foreign processes, verify through the UI | [`SETUP_PROMPT.md`](https://github.com/elie222/rakazo/blob/9cf5fdd/SETUP_PROMPT.md) | Our README | S |
| 10 | **A contributor flywheel**: an AGENTS.md for contributors' agents, screenshots on every PR, a copy-cleanup bot | [`AGENTS.md`](https://github.com/elie222/rakazo/blob/9cf5fdd/AGENTS.md) | Repo, before going public | S |

### 2.6 What to avoid

- Consumer OAuth reuse, and working around detection signals.
- Default-allow approvals, and exempting shell and browser.
- Model-callable `add_mcp_server` and `respond_agent_connection`.
- Space-wide connections.
- Tool activity hidden by default, which is wrong for super users.
- A "share" that is actually a full history export.
- Open egress, including metadata.
- An `:edge` tag that tracks main.
- Open signups by default.
- A monolithic executor.
- Marketing ahead of the product: the interview, the audit log, per-Bot cost.

**[C]** (16a §14, §16; 16b §9)

### 2.7 Threat, partner or dependency?

- **Not a dependency.** It replaces T3 rather than sitting on it, its loop holds the subscription tokens, and its packages are unpublished source tied to its Prisma schema. The only reusable layer is the computer supervisor plus its image, as an optional sidecar pinned to a commit. **[I]** (16a §15)
- **A mindshare competitor, and a low threat to our wedge.** It owns the "open-source Grok Bot" brand for prosumers.
- **Three risks to watch:**
  1. It ships **#1379** (official CLI harnesses), which shrinks our harness edge to depth plus T3.
  2. **Rakazo Cloud** wins the "always on" crowd. A hosted service can't legally ride Claude consumer OAuth, so its Claude pitch weakens exactly where ours is strong.
  3. It becomes the default brand before we launch. **[I]**
- **A potential ecosystem partner:**
  - a minimal shared Bot format (Bot Directory front matter ∩ BotSpec ∩ its unshipped share format);
  - an open-bots target in Bot Directory;
  - Executor as the shared connector layer;
  - later, advising on a `ClaudeCodeRuntime` behind its `AgentRuntime` seam, which would move rakazo onto the sanctioned auth path.

  Outreach is the user's call: we draft, they send (AGENTS.md). **[I]** (16b §8)

---

## 3. The directory page

### 3.1 What the page is, and what it misses

- **What it is:** "8 Best Open Source Grok Bot Alternatives in 2026", by "Suraj", last reviewed September 2026. It's an editorial directory with Advertise and Submit links. It ranks rakazo first as the "closest architectural Grok Bot match". **[C]**
- **How it frames the market:**
  - Five reasons people leave Grok Bot: one shared computer, no free tier, closed code and a fixed model, audit only on Enterprise, and deleted Bots leaving residue behind.
  - Three decision questions: per-Bot isolation, subscription reuse, and an audit trail on day one. **[dir]**
- **What it misses** are the axes our research ranks highest: connectors without a broker, audience-scoped memory, cost limits, default safety posture, and subscription compliance. **Several of its claims are stale** (§3.3).
- **open-bots isn't listed.** We should submit at launch, and our listing should lead on the axes the page already scores: approvals, audit and subscription reuse. **[I]**

### 3.2 Every listed alternative

Stars and commits are from 2026-10-14. "Runtime / provider" uses the D3 codes from §1.3.

| Project | Link | One line (verified) | ★ / 7-day commits | License | Runtime / provider | Connectors | Self-host | Relevance |
|---|---|---|---|---|---|---|---|---|
| rakazo | [github](https://github.com/elie222/rakazo) · [site](https://rakazo.com) | The most complete Grok Bot clone: persistent Bots, live desktops, every client, channels, voice | 3,983 / 179 | Apache-2.0 | Pi; **OAUTH** (Claude, ChatGPT, Copilot, SuperGrok) + keys | Composio, Pipedream, Treg, MCP, OpenAPI, Executor; space-wide | Docker Compose + Postgres | **5** |
| OpenMausBot | [github](https://github.com/milind-soni/OpenMausBot) · [site](https://www.openmausbot.com/) | Our exact pitch: local `claude`/`codex`/`grok` CLIs, cards, memory, rooms, apps; **Full access by default** | 4,861 / 683 | Apache-2.0 (+ `enterprise/`) | Own harness, 22 drivers; **CLI+** | Composio + custom MCP | Desktop app, `npx`, Docker; paid Cloud | **5** |
| OpenBot (CopilotKit) | [github](https://github.com/CopilotKit/OpenBot) · [site](https://www.copilotkit.ai/openbot) | A template: per-Bot containers and a fail-closed CEL gateway with audit-before-act | 6,477 / 26 | MIT | Any AG-UI agent; KEY | MCP behind the gateway | Docker/Helm + CopilotKit Intelligence | 3 |
| openhuman | [github](https://github.com/tinyhumansai/openhuman) · [site](https://tinyhumans.ai/openhuman) | A Rust personal-agent harness with 15 channel providers; memory now hosted | 41,979 / 8,708 | GPL-3.0 | Own; hosted, KEY, `claude` CLI | 100+ OAuth (tokens leave the device) | Desktop packages; hosted defaults | 2 |
| Hermes Agent | [github](https://github.com/NousResearch/hermes-agent) · [site](https://hermes-agent.nousresearch.com) | The power-user agent with the best scheduler, Bot Mode and about 30 channels | 253,731 / 2,266 | MIT | Own; KEY, Codex sign-in, Claude extra-usage | MCP, `iron-proxy` | One-liner; 7 backends | 4 |
| paperclip | [github](https://github.com/paperclipai/paperclip) · [site](https://paperclip.ing) | The "company" control plane: org chart, issues, budgets, governance | 102,045 / 318 | MIT | Orchestrates CLIs; **CLI+**, bypass by default | Tool gateway; federates Executor | Node + embedded Postgres | 3 |
| Buzz (Block) | [github](https://github.com/block/buzz) · [site](https://buzz.xyz/) | A Slack-like workspace where every event is signed and agents are members | 35,958 / 61 | Apache-2.0 | ACP → official agents; BYOA | — | Rust relay + Postgres/Redis/S3 | 3 |
| OpenClaw | [github](https://github.com/openclaw/openclaw) · [site](https://openclaw.ai/) | The most-used personal assistant in messaging apps; where switchers come from | 391,992 / 4,745 | MIT | Own + `claude-cli`; **CLI+** | Plugins, skills, ClawHub, MCP | One-liner; host by default | 4 |

**Same-category projects that aren't on the page, found while checking the name (§6.4):**
- **nightly-labs/openbot** ([openbot.run](https://openbot.run/), 559★, created 2026-08-12, no SPDX license): "A local-first desktop workspace for persistent AI teammates. Run Codex, Claude, and Grok…"
- **LorenzoColombani/openbots** (3★, MIT): "OpenBots Next: a native macOS app that turns Claude into a team of named teammates… Runs on your own Claude Code login."

I didn't research either beyond the GitHub API. **[C]**

### 3.3 The directory's claims, checked

| Claim [dir] | Verdict | Evidence |
|---|---|---|
| rakazo "uses any provider via Pi or OpenRouter"; only OpenMausBot reuses subscriptions | **Misleading.** rakazo reuses Claude, ChatGPT, Copilot and SuperGrok subscriptions, by token reuse | §2.2 |
| rakazo's approvals and audit "are not described" | **Right in effect.** VISION.md promises approval policy, but the code is default-allow and the audit has no UI | §2.2 |
| OpenMausBot is "desktop only… no messaging" | **Half right.** It has native iOS/Android apps and a PWA (no push when closed); channels are only on the paid Cloud | 16c §4 |
| OpenMausBot's cloud desktop is "Box" | **Wrong:** it's Boat | 16c §4, 11 §3.2 |
| OpenMausBot: "a permission broker surfaces every shell command… before it runs" | **Stale since 10-14:** Full access is the default | 16c §0 |
| OpenBot needs CopilotKit Intelligence | **Confirmed:** the server refuses to start without the key | 16d §1.2 |
| openhuman has "scored Markdown trees + Obsidian Wiki" | **Stale:** deleted in v0.64 (2026-09-25); memory is now hosted CortexDB | 16e §1.2 |
| openhuman has 17 channels | **Inflated:** 15 providers, 14 shipped, 8 with setup UI | 16e §1.3 |
| Hermes "runs as one agent… a roster is not how it is built" | **Stale:** Desktop Bot Mode has per-Bot forever-chats and routines | 11 §3.1 |
| Hermes's browser goes through Nous Portal's cloud | **Not verified** | — |
| paperclip runs Claude Code and Codex "without modification" | **True of the binary**, but the defaults are bypass-permissions, plus token env vars and account pools | 16f §1.7 |
| Buzz's approval gates are "glue still drying" | **Confirmed unwired**, and `buzz-acp` defaults to `bypass-permissions` | 16d §2.6 |

### 3.4 Short deep dives (top five after rakazo)

#### OpenMausBot (threat 5/5), from 16c

- **What it is.** An Electron app plus a localhost harness that drives your own CLIs: `claude -p` stream-json, `codex app-server`, Grok ACP and 19 others. It has approval cards, the field's best memory UX, routines, rooms with a Chief of Staff, voice, phone apps, and a paid Cloud at $29–$599 a month.
- **Pace.** About 100 commits a day; 66 releases in 64 days.
- **Weak exactly where our buyer cares:**
  - Full access by default since 10-14, imports included;
  - loopback counts as the owner, so a Bot's shell can answer its own cards (the code comments admit it);
  - no OS sandbox;
  - Composio, Boat and an external decision model in core paths;
  - PostHog telemetry on by default.

  **[C]**
- **Steal:**
  - the decision log (monthly, redacted, mode 0600 NDJSON with kind, source, rule, `unattended` and actor);
  - an outbound daily allowance with a dispatch-time recheck;
  - exact saved-command grants, which beat the prefix rules that `env …` defeats;
  - "held" notes on cards;
  - routine confirm cards with the next three dates and Undo;
  - checking the effective permission mode against the requested one;
  - a `.openmaus.json` importer.
- **Avoid:** "use your best judgment" on timeouts, and verb-based outbound classification.
- **Verdict:** don't race them on features; win on "safe by default on stock T3". **[I]**

#### Hermes Agent (reference 4/5), from 16e

- **Why it matters.** It has the most careful scheduler in the field:
  - one catch-up within half the period (clamped to 120 s–2 h);
  - a zero-token preflight that marks broken jobs `blocked_config` and alerts once;
  - spend-neutral retries;
  - quota holds;
  - alert-once incident keys;
  - `[SILENT]`/`[CRON_FAILURE]` markers;
  - deliveries you can reply to.
- **Memory.** Capped files and **staged writes pinned to the entry they replace**. Subagents can't widen tools or write memory.
- **Weak points:**
  - `local` backend by default;
  - an LLM `smart` mode auto-approves "low-risk" commands;
  - approvals are keyed to shared sessions;
  - a 48.7k open issue and PR backlog;
  - Claude subscriptions now only through purchased extra usage.

  **[C]**
- **Steal:** the scheduler semantics wholesale, as launcher-side markers and preflight over T3 tasks (§6.1 #3).

#### OpenClaw (switcher source 4/5), refreshed in 16f §2

- **Activity.** 572 commits in the 15 hours since doc 08, no release, and no new advisory. VISION.md dropped "terminal-first": "hosted services and shared sign-in should simplify setup… but stay optional". **[C]**
- **What doc 08 missed:**
  - **No per-agent or per-automation caps.**
  - Broadcast groups lose their budget state on restart.
  - **Standing grants** bind "Always allow" to agent, job and exact command, and editing the job voids them.
  - Agent-to-agent `sessions_send` is on by default.
  - **Claude plan-limit hits arrive as `is_error:false` successes** and become the agent's reply (PR #172065). **[R]**
  - OpenAI's **Sign in with ChatGPT** for open-source local apps lists both OpenClaw and T3 as partners, with a per-app weekly cap. Our vendored T3 already implements it (`vendor/t3code/apps/server/src/provider/CodexChatGptAuth.ts`, file present). **[C]**
- **Pain.** Updates, doctor and recovery make up **28%** of recent issue titles, and there are 722 (repo) or 760 (global) advisories. **[C]**
- **Respond with:** "pinned and stable" upgrades, approval-first, persistent room budgets, standing grants bound to routine plus arguments, and limit-hit detection (§6.1).

#### paperclip (reference 3/5), from 16f §1

- **What it is.** The "company" layer: an org chart, issues with atomic checkout, "**mentions are context, not wakes**", hire approvals, review → approval stages, change-consent gates and an attention feed.
- **Budgets.** Its budget design is the best in the field, **and it proves dollar caps don't work on subscriptions**: a subscription run is recorded as 0 cents. What does bind are run caps per day and **daily token caps on automatic work only**. **[C]**
- **Avoid:**
  - bypass by default;
  - `local_trusted` admin without a token, which led to a critical DNS-rebinding RCE;
  - account pools and seat sharing;
  - "immutable" logs that get deleted with the agent.
- **Check now.** Its GHSA-gqqj (Codex inherited the user's ChatGPT Gmail app and sent real email) applies to any Codex Bot we ship (§6.2). **[C]/[I]**

#### OpenBot and Buzz (references 3/5), from 16d

- **OpenBot's ordering rule.** **Decide → write the audit row → act. No audit row, no action.** It has server-resolved targets, fail-closed CEL and a signed initiator ("Nobody watching" filter). But the defaults it ships are open, and all containers share one root token. **[C]**
- **Buzz's identity model.** **Per-agent keys plus an owner attestation (NIP-OA)**: "authorization does not erase authorship". Edits and deletes are events, membership events are signed only by the relay, and the rules are owner-only plus batching. But its "tamper-evident" chain is best-effort and never verified, and approvals aren't wired. **[C]**
- **For us:**
  - audit-before-act and a hash chain with launcher anchors on our connector JSONL (S + S);
  - boundary rules inside `connectors-mcp`, not a second gateway (M);
  - room messages chained by the router, with edits and deletes as events;
  - NIP-OA-format Bot keys held by the launcher (M3);
  - Buzz as a fourth bridged room host later. **[I]**

openhuman (2/5) is worth one port: its **`tinychannels` envelope**, deny by default, with typed conversation kinds and capability flags, as `bot-kit/channels` for M4. Avoid its two approval holes: a bare `yes` approves whatever is parked, and channels without an approval surface skip prompts. **[C]/[I]** (16e §1.3, §4.2)

---

## 4. Conflicts between sources, resolved

| Topic | What disagrees | Resolution |
|---|---|---|
| rakazo commits in 7 days | 148 (16a, git author date) vs 179 (GitHub search, committer date) | Both are right on their own clock. Say "about 150–180 a week". |
| rakazo contributors | 83 (API) vs 104 (Elie's claim) vs 39 authors active in 30 days (16a) | Use 83 (API), and note that 39 are active. |
| rakazo sharing | Draft 16 was silent; 16a "export only"; 16b "share merged and reverted" | **Not shipped.** Export is a backup that includes history. 16b's correction applied. |
| rakazo connectors | Research 11: "Composio, Pipedream, MCP"; draft 16 omitted Executor; 16b: Executor as a space-wide MCP source | **It does use Executor, space-wide.** 16b's correction applied; research 11 is incomplete. |
| rakazo approvals | Directory: "not described"; VISION: "respect explicit approval policy"; code: default-allow | **The code wins** (`action-approval.ts:194-195`, which I re-checked). |
| OpenMausBot approvals | Research 11: Allow/Deny cards; its README: "Bots ask before they act"; 16c: Full by default since 10-14 (`593fd1c`) | **The code wins.** Research 11 §3.2 is stale on this point. |
| OpenMausBot pricing | Its blog: "no paid tier"; its pricing page: $29–$599 | The pricing page wins. It is open-core plus a paid Cloud. |
| OpenMausBot computer | Directory "Box" vs research 11 and 16c "Boat" | Boat (16c, from the code). |
| openhuman memory | Directory "scored trees + Obsidian" vs 16e "deleted in v0.64; hosted CortexDB" | 16e (code and docs at `9a0a654`). |
| Hermes and Claude subscriptions | Research 11: the CLI as a pure model client behind a relay (gray); 16e: docs say Claude OAuth only uses purchased extra usage on Max | Both are current statements. The newer docs read as a retreat to the paid-extra lane. **[I]** |
| Hermes as a roster | Directory "one agent" vs research 11 Bot Mode | Bot Mode is real (Desktop); the core is one agent with profiles. |
| OpenClaw commits | 572 (16f, the 03:14Z–18:32Z window) vs 677 (search API, the whole UTC day so far) | The windows differ; both are right. |
| OpenClaw advisories | 647 (doc 08) vs 722 in the repo and 760 in the global DB (16f) | 16f is current. Quote "722–760". |
| Anthropic's API credits | Research 11 §5.5: Max owners can fund unattended routines from the new credits; 16f: signed-in `claude -p`/SDK runs "don't use your API credits" | Both hold: **the credits only help through a separate API-key provider instance**, never the signed-in lane. The HLD's API-key lane stands, but it must be its own instance. |
| open-bots rooms | Draft 16: "not built; only `BotRoomMembership` reserved"; 16f: `room.ts` has `RoomPolicy` and `TeamSpec` with caps | **Schemas and policy types exist in bot-kit; there's no router and no UI.** Scored ○ for "built". |
| Star counts | Directory (September) < research 11 < now | Use today's snapshot (§3.2). |
| OpenBot velocity | 16d "214 commits in 30 days" vs 26 in the last 7 days | Both are right; it's slowing. |

---

## 5. Gaps and opportunities

### 5.1 What none of them do that OpenBots does today

1. **Approval-first, enforced outside the model, with no self-approval path.** Every alternative either defaults open (rakazo, OpenMausBot, paperclip, Buzz, openhuman, OpenClaw) or ships open policy templates (OpenBot). Our CLI-enforced asks, required sandbox, denied `t3_pending_request_respond` and bearer-gated control API are unique together. **[C]** (§1.5 D6)
2. **The unmodified official CLI, with nothing gray around it.**
   - OpenClaw's `claude-cli` comes closest, but it falls back to a claude.ai session cookie for quota.
   - OpenMausBot and paperclip read OAuth tokens for undocumented usage endpoints.
   - A caveat: stock T3 does the Claude half of that too (`claudeResetCredits.ts`, 16c §2). We should acknowledge it rather than claim purity, and never extend it. **[C]**
3. **Per-Bot connector grants with class ceilings, where the vault holds the tokens.** rakazo connects Executor space-wide and paperclip federates it, but nobody scopes it per Bot with harness-enforced asks. **[C]**
4. **Riding an unmodified upstream server.** Everyone else owns a 100k–1.35M line stack. We inherit T3's Claude and Codex fidelity, checkpoints, diffs and coding lane. **[C]**
5. **A consent-first sharing pipeline**: lint, plan digest, preview, paused routines and zero grants. Only OpenClaw's Claws matches it. rakazo reverted its share feature, and OpenMausBot imports land at Full. **[C]**

### 5.2 What none of them do well that we could own

1. **Limits on automatic work, per Bot, on subscriptions.** Nobody has them. Paperclip's dollar caps read $0, OpenClaw has none, rakazo shows totals. Count runs per day and weighted tokens per day, both of which T3 reports exactly. Pause routines through `scheduledTasks.setEnabled`, and **never block the owner's own messages** (16f §3.2). This answers research 07's #1 churn reason. **[I]**
2. **Honest routines:**
   - mark missed and overdue runs;
   - fold silent runs into a quiet chip;
   - mark failures explicitly;
   - **treat a plan-limit notice as a limit, not as a successful answer**;
   - preflight connectors ("Blocked: reconnect Gmail").

   Hermes has most of this but runs on its own scheduler. Nobody has it over a stock server. **[I]** (16e §4.3, 16f §3.3)
3. **Audience-scoped memory and destination confirmation.** Still unenforced everywhere, and the Grok "CFO" incident is now evidence for it. Our `RoomReadableAudience` types (`room.ts:108`) are a head start. **[C]/[I]**
4. **Approvals that work on the phone without an app store.** OpenMausBot has no push once its app is closed. rakazo has push but needs an app. Launcher-sent push (ntfy now, Web Push to the PWA next) with short-code approvals bound to the owner identity would be unique among self-hosted options. **[I]** (16c §4, 16e C4)
5. **A switcher on-ramp that lands Bots safely.** Importers for rakazo `ExportManifest`, `.openmaus.json`, Hermes and OpenClaw workspace files, `agentcompanies/v1` and Bot Directory. Every import arrives approval-first, with routines paused and zero grants. **[I]**
6. **A verifiable audit trail.** Audit-before-act plus a hash chain with launcher anchors. OpenBot has the ordering but no chain; Buzz has a chain that's never verified. Either way, be honest that the same Unix user can rewrite both files. **[I]** (16d S1–S3)

### 5.3 Where they're ahead, and whether it matters for super users

| Gap | Who's ahead | Matters? | Response |
|---|---|---|---|
| Push and phone | rakazo, OpenMausBot, Hermes, OpenClaw | **Yes.** The habit loop depends on it | Launcher-sent ntfy in v1; Web Push next (§6.2) |
| Messaging channels | OpenClaw, Hermes, openhuman, rakazo | Medium. Super users live in Telegram and Slack | Keep M4 Telegram first on the `tinychannels`-style contract |
| Per-Bot computers and live desktop | rakazo, OpenBot | Medium. It's the "real browser" story | A per-Bot browser profile first (M); containers as a v1.1 spike (16d S6) |
| Rooms and Chief of Staff | OpenMausBot, rakazo, paperclip | Medium (M3) | Handoff-not-mention plus persisted budgets; Bots can only *propose* Bots |
| Voice | rakazo, OpenMausBot | Low for v1 | Defer |
| Routine breadth (cron, time zones, event triggers) | rakazo, OpenMausBot, Hermes | **Yes.** It's visible in day-one use | Named webhook presets now; cron and time zones as an upstream ask |
| Memory hygiene | OpenMausBot, Hermes | Yes, cheaply | An injection budget gauge and expiry markers (S) |
| Model breadth (Grok, Gemini, 22 engines) | OpenMausBot, rakazo | Low. We ride T3's provider list | Nothing |

### 5.4 One pattern across the field

**Defaults are drifting toward full access as projects chase "it just works":**
- OpenMausBot flipped to Full "like t3code";
- rakazo hides tool activity and allows by default;
- paperclip and Buzz bypass;
- OpenClaw and openhuman ship approvals off.

That's research 07's "relief" driver bought with safety. **The opening is relief *with* safety.** Make approval-first cheap with three things:
1. class-level "Always allow" for reads;
2. an outbound daily allowance;
3. drafts as the default.

Keep the CLI as the enforcer. **[I]**

---

## 6. Recommendations

### 6.1 Ranked changes to the roadmap and design

| # | Change | Effort | Why | Steal from / evidence |
|---|---|---|---|---|
| 1 | **Rename before the first public push.** Keep "open bots" as a descriptive tagline. | S now, M later | At least five same-category collisions plus an RPA vendor; we can't win search; `.openbot.json` collides too (§6.4) | §6.4 |
| 2 | **Launcher-sent push** for "needs you" and "routine finished/failed": ntfy now, then Web Push to the PWA from the launcher (our own origin; no T3 patch). Not Bot-sent: the sandboxed Bot has no network, and the launcher controls the content. | S (ntfy), M (Web Push) | The habit loop (07 §0.3); OpenMausBot has no push when closed; the HLD planned ntfy and it isn't built | 16c §4; HLD notifications |
| 3 | **Routine honesty pack:** (a) missed and overdue markers with Run now; (b) `[SILENT]`/`NO_REPLY` folds into a quiet chip with no push; (c) `[ROUTINE_FAILURE]` sets failed; (d) **plan-limit text marks "hit plan limit, resets …"**, never shown as the answer; (e) alert-once by error signature; (f) connector preflight pauses with "Blocked: reconnect Gmail" | S each; M with (f) | T3 skips missed runs silently and reports `succeeded` meaning "dispatched"; Claude returns limit hits as `is_error:false` | Hermes (16e §4.3 S1–S5); OpenClaw PR #172065 (16f §2.4) |
| 4 | **Make per-Bot scoping visible, and confirm destinations.** Each Bot shows "Can access: Gmail (read) · Slack (drafts) · asks before sending". Outbound drafts show the resolved destination and audience. Room-originated posts to non-room destinations need an owner tap. | S–M | Turns the moat into something users can see; it's the Grok "CFO" fix | 16b §10.4; 16f §3.3 |
| 5 | **Limits on automatic work:** runs per day plus weighted tokens per day per Bot; pause routines via `setEnabled(false)` tagged "paused by budget"; Keep paused / Raise and resume; default 48 automatic runs per Bot per day, and a warning at 80% of the plan window. | S counters, M enforcement | Nobody caps subscription usage per agent; cost is the #1 churn reason | paperclip status cards and run caps (16f §3.2) |
| 6 | **Audit-before-act plus a decision log.** Write a `started` line before any non-read connector call, and refuse if the write fails. Hash-chain the JSONL, with launcher anchors. A global Activity view over T3 approvals and connector calls (kind, rule, actor, `unattended`). | S + S + M | Today `connectors-mcp` audits *after* the call and swallows write errors (16d S1); this makes "every action recorded" true | OpenBot gateway; OpenMausBot `decision-log.ts` |
| 7 | **Harden the Codex lane before any Codex Bot ships:** its own `CODEX_HOME` for Bots, inherited ChatGPT apps off, the weekly per-app cap from Sign in with ChatGPT shown as shared across Bots, and an "experimental" label until checked. | S | The launcher has no Codex-specific isolation (grep finds no `CODEX_HOME` or `codex_apps` in `apps/openbots/src`) **[C]**; Paperclip's GHSA-gqqj sent real email through an inherited app | 16f §3.4 |
| 8 | **The creation intro turn, then an interview.** The Bot restates its role, asks 2–3 questions, and proposes `USER.md` and persona edits as a diff the user approves. | S | Catches misread personas before they cost a run; a guided first Bot; rakazo markets this but hasn't built it | rakazo CHANGELOG, #1094 (16b §9.1) |
| 9 | **Switcher importers**: Bot Directory, rakazo `ExportManifest`, `.openmaus.json`, Hermes and OpenClaw workspaces, `agentcompanies/v1`. All land approval-first, paused, with zero grants, and the lint flags remote MCP URLs. | S–M each | 735 templates on day one; a safe landing against competitors that import at Full | 16a §15, 16b §9.2, 16c §9.9, 16f T8 |
| 10 | **Memory hygiene:** a gauge for what's injected each session (`@` closure), lint above about 4k (MEMORY.md) and 2k (USER.md), a generated `memory/INDEX.md`, `· until DATE` expiry, credential redaction on save. Staged writes with pinned targets later. | S–M (v1.1 staged: M) | The best memory UX in the field is cheap to match; forever-chats bloat context | OpenMausBot (16c §4), Hermes (16e §4.1) |
| 11 | **Exact saved-command grants plus an outbound daily allowance** with a dispatch-time recheck, classified by Executor manifest class, not verbs. | M | Prefix rules are bypassable (`env …`, `bash -c`); an allowance makes approval-first livable | OpenMausBot (16c §9.2–9.3) |
| 12 | **A unified unattended proposal mode** (v1.1). Scheduled turns draft, never send. An effect ledger with exact replay on approval. Standing grants bound to Bot + routine digest + tool + argument hash, void on edit. | M | Every competitor either denies acting tools in cron (Hermes, openhuman) or allows them (rakazo, OpenMausBot); ours waits on a card, which stalls | rakazo ledger; OpenClaw standing grants; 16e S6 |
| 13 | **Rooms (M3) with handoff, not mention.** Bot→Bot mentions are context; handoffs are locked single-assignee items. Budgets persisted in `RoomState`. A router-chained log; Bots can only propose Bots. | M–L | Kills polite loops at the root; fixes OpenClaw's lost-on-restart budgets and rakazo's #1366 flooding | paperclip, Buzz, OpenClaw (16d §4, 16f §3.1) |
| 14 | **"Private Bot" isolation:** a per-Bot Chromium profile and grants first; a rootless container spike for v1.1. | M, then L | The directory's #1 axis; rakazo and OpenBot lead | 16a §3, 16d S6 |
| 15 | **Positioning assets:** a sourced comparison page with "updated" dates; "Why approval-first"; the compliance contract as a page; an agent-assisted install prompt; a contributor AGENTS.md. | S | Competitors win on distribution and SEO | rakazo pages and `SETUP_PROMPT.md` (16b §9) |
| 16 | **Partnership drafts** (the user sends them): a minimal shared Bot format and an open-bots target in Bot Directory with Elie; later, a Buzz bridge with Block. | S | Cheap reach; it shapes the format before rakazo ships its own | 16b §8, 16d §5 |

### 6.2 v1 scope: what to change before launch

**Add (all S unless noted):**
1. **The rename** (§6.4).
2. **Launcher-sent ntfy push** for "needs you", routine done and routine failed. It's off until the user configures a topic (#2).
3. **Routine honesty, items (a)–(d) of #3.** Cut-line for (e) and (f): v1.1.
4. **The "Can access" line on each Bot, plus the resolved destination on outbound draft cards** (#4, minimal form).
5. **The automatic-run safety cap** (48 per Bot per day) and the 80% plan-window warning (#5, counters only).
6. **Audit-before-act** in `connectors-mcp` (#6, S1 only).
7. **The Codex lane guard** (#7), *or* ship v1 with Claude Bots only and Codex marked "coming soon". The decision rule: if verifying `codex_apps` and a separate `CODEX_HOME` takes more than a day, cut Codex Bots from v1.
8. **The creation intro turn** (#8, without the interview diff).

**Change:**
- **README and launch copy lead with safety and posture**, not features (§6.3).
- **Don't claim** "isolated", "tamper-proof audit", "always on" (true only on a VM) or exact per-Bot cost (it's an estimate).

**Cut or keep out of v1 (validated by the field):**
- Voice, native apps, our own computers or containers, Chief of Staff and rooms (M3), and Telegram (M4). Racing rakazo and OpenMausBot on breadth is a losing trade.
- Composio or Pipedream as defaults. An Executor-first catalog is the moat.
- Session-wide or "Always allow" for connector tools (already the rule).
- Any telemetry, including opt-out telemetry.
- Reading CLI OAuth tokens beyond what stock T3 already does.

**Keep (now validated by competitors' failures):**
- Approval-first with the sandbox required.
- Per-Bot allowlists, despite rakazo's opposite stance.
- Files, not a database, for memory.
- Imports paused with zero grants.
- One owner per install.

### 6.3 Positioning and messaging

- **One line:** "*Your Claude Code and Codex, as a team of Bots that ask before they act. On your machine, on the official CLIs, with connectors only you can widen.*"
- **Pillars and their proof:**

  | Pillar | Proof we can show |
  |---|---|
  | **Asks before it acts.** The CLI enforces it, not the prompt, and a Bot can't approve itself. | `verify:bots-permissions`; denied `t3_pending_request_respond`; injection tests (HLD risks) |
  | **Your plan, the official way.** Unmodified binaries, your own login, no token tricks. | The compliance contract page; the Anthropic and OpenAI quotes (11 §5) |
  | **Per-Bot connectors; tokens never reach the agent.** No broker. | The "Can access" line; Executor; class ceilings |
  | **Bots are files you own.** Persona, memory and routines; "Open in T3". | The Bot folder; `.openbot.json` |
  | **Rides T3.** Pinned, stable upgrades with upstream velocity. | Lockstep `t3` pin; `t3:bump` |

- **Against each competitor:**

  | Competitor | What to say |
  |---|---|
  | rakazo | "rakazo is the turnkey stack. open-bots is for people who already run Claude Code or Codex and want them, safely, as teammates." Don't attack its OAuth use by name. Publish our contract and let readers compare. |
  | OpenMausBot | "Same idea; we keep approvals on, and a Bot can't answer its own cards." State facts, not adjectives. |
  | OpenClaw and Hermes | "Relief without the gateway to babysit. Upgrades are pinned and tested." This answers OpenClaw's 28% update pain. |
  | OpenBot, paperclip, Buzz | "Those are for organisations and templates. This is for one super user and their own machine." |

- **The directory.** Submit at launch with approvals, audit and subscription reuse up front, since those are the axes it already scores. **[I]**

### 6.4 The name collision

**Evidence (GitHub API and npm registry, 2026-10-14). [C]**

| Name | Who | Category overlap |
|---|---|---|
| **OpenBot** | CopilotKit/OpenBot: 6,477★, MIT, 2026-08-17; the directory writes it "openbot" | Identical ("AI coworkers") |
| **openbot** | nightly-labs/openbot: 559★, openbot.run, 2026-08-12 | Identical ("persistent AI teammates… Codex, Claude, and Grok") |
| **openbots** | r2hu1/openbots: 7★, 2026-09-30, pushed today | Identical ("a team of AI agents… use your apps") |
| **openbots** | LorenzoColombani/openbots: 3★, MIT, "OpenBots Next" | Identical (named teammates on your Claude Code login) |
| **OpenBot** | ashhart/OpenBot: 31★, "A reimplementation of GrokBot" | Identical |
| **OpenBots** | OpenBotsAI ([OpenBots.AI](https://OpenBots.AI)), an RPA platform (OpenBots Studio/Server, about 2020) | Adjacent: automation "bots". **Possible trademark risk** **[I]** |
| **openbot** | ob-f/OpenBot: 3,535★ (smartphone robots) | Unrelated, but takes search results |
| npm | `openbot` is taken (0.6.1); `openbots` and `open-bots` are free | — |

**Options:**

| Option | Pros | Cons |
|---|---|---|
| **A. Keep "open-bots"** | Already in code (`openbots` bin, `@open-bots/*`, `.openbot.json`); descriptive | Five identical-category collisions; an unwinnable search; weak as a trademark (generic); people will confuse us with CopilotKit in conversation; the RPA vendor risk |
| **B. A coined name, with "open bots" as the tagline** (recommended) | Distinctive, searchable, defensible | Mechanical rename of the bin, the `@open-bots/*` scope and the `.openbot.json` extension. **Cheap now (no users), expensive after launch** |
| **C. "T3 Bots" / "t3bots"** | Rides T3 recognition | Implies endorsement by T3 or Ping, trademark risk, and couples our brand to theirs. **Reject.** |

**Pre-screened candidates for B.** I only checked npm and GitHub. A trademark and domain check is still needed before choosing. **[C]** for the screen, **[I]** for fit.

| Candidate | npm | GitHub (name search) | Fit |
|---|---|---|---|
| **Homeroom** | free | 301 repos, 0 matching "agent" | "Where your teammates live." It fits the home thread now and rooms later. |
| **Bothouse** | free | 14 repos | A house for your Bots. Plain. |
| **Crewroom** | free | 12 repos | Crew plus rooms. |

**Verdict: B. Rename before the first public push. It also settles the HLD's open question about renaming the repo from "opne-bots".** The user decides the name. **[I]**

---

## 7. Sources (all accessed 2026-10-14)

### The directory and Grok Bot

- https://www.opensourcealternatives.to/alternative-to/grok-bot (editorial; "last reviewed September 2026")
- Linked from it:
  - https://x.ai/bot
  - https://docs.x.ai/grok-bot/overview
  - https://docs.x.ai/grok-bot/approvals-security-and-privacy
  - https://docs.x.ai/grok-bot/faq
  - https://cursor.com/pricing
- Grok "CFO" incident: Business Insider (2026-10-09), via https://news.ycombinator.com/item?id=50033517 (16f §2.2)

### rakazo

- **Repo:** https://github.com/elie222/rakazo at `9cf5fdd`. Re-checked here: `README.md`, `VISION.md`, `AGENTS.md`, `CHANGELOG.md`, `packages/core/src/action-approval.ts`, `packages/adapters/src/pi-anthropic-oauth.ts`, `infra/sandboxes/supervisor/src/computer-spec.ts`, `infra/compose/docker-compose.yml`. Everything else is cited in 16a.
- **Issues and PRs:**
  - https://github.com/elie222/rakazo/issues/1379
  - https://github.com/elie222/rakazo/issues/1094
  - https://github.com/elie222/rakazo/issues/904
  - https://github.com/elie222/rakazo/issues/1366
  - https://github.com/elie222/rakazo/issues/1373
  - https://github.com/elie222/rakazo/issues/1387
  - https://github.com/elie222/rakazo/pull/302
  - https://github.com/elie222/rakazo/pull/326
- **Web:**
  - https://rakazo.com
  - https://rakazo.com/grok-bot-alternative/
  - https://apps.apple.com/app/rakazo/id6801531099
  - https://github.com/elie222/botdirectory.ai
  - https://blog.mushroom.cv/blog/rakazo-persistent-ai-teammate-sandbox-computer-use-teardown/
  - Elie Steinbock's X posts as linked in 16b, e.g. https://x.com/elie2222/status/2108312478174343357 and https://x.com/elie2222/status/2087898602890744089

### Other projects

- **OpenMausBot:** https://github.com/milind-soni/OpenMausBot at `9cedd31`; https://www.openmausbot.com/ (mausbot.com home, /pricing, /blog/grok-bot-vs-openmausbot); https://news.ycombinator.com/item?id=49709051
- **OpenBot:** https://github.com/CopilotKit/OpenBot at `8c9ad4c`; https://www.copilotkit.ai/openbot; https://www.copilotkit.ai/blog/openbot-updates-v0.0.5
- **Buzz:** https://github.com/block/buzz at `e68977f`; https://buzz.xyz/; https://engineering.block.xyz/blog/buzz; https://engineering.block.xyz/blog/run-your-own-buzz-relay
- **openhuman:** https://github.com/tinyhumansai/openhuman at `9a0a654` (and v0.63.0); https://tinyhumans.ai/openhuman
- **Hermes Agent:** https://github.com/NousResearch/hermes-agent at `311155fa`; https://hermes-agent.nousresearch.com
- **paperclip:** https://github.com/paperclipai/paperclip at `8288444`; https://paperclip.ing; https://docs.paperclip.ing/guides/day-to-day/costs/
- **OpenClaw:** https://github.com/openclaw/openclaw at `75f1e1b1`; https://openclaw.ai/; PR #172065 (16f §2.4)

### Policy

- Anthropic support articles 15036540 and 17154008 (via 16f and research 11)
- https://code.claude.com/docs/en/legal-and-compliance (research 11 §5.2)
- https://developers.openai.com/siwc (16f §2.2)

### Name check

- **GitHub repo search** for `openbot` / `openbots` in names:
  - https://github.com/nightly-labs/openbot and https://openbot.run/
  - https://github.com/r2hu1/openbots
  - https://github.com/LorenzoColombani/openbots
  - https://github.com/ashhart/OpenBot
  - https://github.com/ob-f/OpenBot
  - https://github.com/OpenBotsAI and https://OpenBots.AI
- **npm registry:**
  - https://registry.npmjs.org/openbot
  - https://registry.npmjs.org/openbots
  - https://registry.npmjs.org/open-bots
  - and the candidate names in §6.4

### APIs

`gh api` REST (repos, contributors, releases, issues) and `search/commits` (7-day counts by committer date) for all eight repos.

### Internal

- Deep dives: [16a](./16a-rakazo-architecture.md), [16b](./16b-rakazo-product.md), [16c](./16c-openmausbot.md), [16d](./16d-openbot-buzz.md), [16e](./16e-openhuman-hermes.md), [16f](./16f-paperclip-openclaw.md).
- Prior research: 07, 08, 11, 15.
- Design and build docs: `docs/hld/open-bots-hld.html` (v0.3), `docs/build/PLAN.md`, `docs/build/CONNECTORS.md`.
- Code: `AGENTS.md`, `packages/bot-kit/src/{domain/botState.ts,domain/room.ts,memory,routines/drafts.ts,usage}`, `apps/openbots/src/control/mcpPolicy.mjs`, and `vendor/t3code/apps/server/src/provider/CodexChatGptAuth.ts` (file present).
