# 16e - OpenHuman and Hermes Agent: memory, channels, scheduling, subagents

*2026-10-14, read-only. Compares with `08-openclaw.md` and `11-alternatives-landscape.md` §3.1 (Hermes basics) rather than repeating them.*

**Legend:** **[C]** confirmed in the code or the in-repo doc sources (spot-checked against the live sites); **[I]** my inference.

**Method.** Read-only shallow clones (since deleted), nothing run: **openhuman** `9a0a654` with `tinychannels` `a208a2c` and `tinymemory` `9fcf47e`; tag **v0.63.0** (`dfef12c`) and `tinycortex` `4fc67fd` for the old tree; **hermes-agent** `311155fa`. Stats from `gh api`.

---

## 0. TL;DR

- **The brief's openhuman description is out of date.**
  - The "scored Markdown memory trees" were memory **v1**, an ingestion pipeline for email, chats and documents. It **was deleted between v0.63.20 (2026-09-03) and v0.64.0 (2026-09-25)**.
  - Memory now lives in **CortexDB, hosted by TinyHumans by default**, and is off without a sign-in or key.
  - The docs now say: "no memory tree … `MEMORY.md` or `PROFILE.md` files, or Obsidian vault" (`docs/gitbooks/en/features/memory.md:109`). **[C]**
- **openhuman's best artifact is its channel contract (`tinychannels`):** **[C]**
  - a small adapter trait plus optional capability traits;
  - a **deny-by-default** access verdict on every inbound envelope;
  - typed conversation kinds (DM, group, channel, thread);
  - per-provider capability flags;
  - Hermes's session-key toggles.

  Its weak spots: a bare `yes` approves whatever is parked on a thread, and channels without an approval surface (email) **skip** prompts entirely.
- **openhuman's approval gate is off by default.** Its good ideas: **[C]**
  - scheduled turns are **denied** external effects in code;
  - agent-built workflows are propose-only (the app saves and enables them);
  - "always allow" can be scoped to one flow and one tool.
- **Hermes (253.7k★, MIT, v0.22.0) has the most careful scheduler in the field:** **[C]**
  - one catch-up after downtime, within a grace window of half the period clamped to 120 s–2 h;
  - zero-token preflight;
  - spend-neutral retries when the network was down;
  - holding jobs while a quota window is closed;
  - failure alerts once per error signature;
  - `[SILENT]` and `[CRON_FAILURE]` markers;
  - delivery failures tracked as their own status;
  - deliveries you can reply to.
- **Hermes subagents** inherit the parent's tools without being able to widen them. They can never write memory, message anyone, schedule work or ask the user, and delegation is flat by default. **[C]**
- **For open-bots:**
  - **Memory:** keep small injected files plus on-demand retrieval, **not trees**. Add a budget over the `@`-import closure, a generated note index, and staged writes with pinned targets.
  - **Channels:** port the `tinychannels` envelope into `bot-kit/channels`, and bind channel approvals to a request code *and* the owner identity.
  - **Scheduling:** surface missed runs (T3 skips them silently), add one launcher-driven catch-up, silent and failure markers, alert-once incidents and a connector preflight.

---

## 1. OpenHuman (tinyhumansai/openhuman)

### 1.1 What it is **[C]**
- **The product.** A single-process Rust harness, library first ("500 agents on a $10 VPS").
  - A Tauri v2 desktop app (React 19, Zustand, Tailwind 4), a TUI, a CLI, a headless server and an embeddable crate.
- **Activity.** GPL-3.0, created 2026-02-18, 42.0k★, v0.64.15 (2026-10-09), about 8.7k commits in 7 days, "early beta", 12 advisories.
- **Models.** Managed TinyHumans inference (the OpenRouter catalogue) by default, plus:
  - bring-your-own-key for 26 providers;
  - local runtimes;
  - a `claude-code:<model>` provider that runs the installed `claude` per turn, with `ANTHROPIC_API_KEY` or the `claude login` credentials, and exposes OpenHuman tools over loopback MCP (`docs/gitbooks/en/developing/engines.md:14-26`, `developing/providers/claude-code.md:10-17`).

### 1.2 Memory: what the trees were, and why they went

**v1, the memory tree (up to v0.63.20)** **[C]**
- **Pipeline:** canonical Markdown → ≤3k-token chunks with content-addressed IDs → atomic `.md` files → SQLite `memory_tree/chunks.db` → score → per-source summary trees (v0.63 `gitbooks/features/obsidian-wiki/memory-tree.md:18-41`).
- **Admission scoring:**
  - **Signals and weights:** token plateau ×1, word diversity ×1, source kind ×1.5 (email > document > chat), provider ×1.5, **interaction ×3** (sent, reply, DM, mention) and entity density ×1.
  - **LLM importance ×2** is consulted only when the cheap score falls between 0.15 and 0.85.
  - **Thresholds:** drop below **0.3**; `priority_high` adds 0.25 (`tinycortex src/memory/score/mod.rs:67-86,186-262`, `score/signals/types.rs:63-72`).
- **Trees:**
  - leaf buffers seal into summaries at 50k input tokens (5k out, fan-out 10), and stale buffers are force-sealed (`src/memory/config.rs:17-23`);
  - Topic trees (per entity, by "hotness") and a Global daily tree were removed even earlier, as "derived projections" (v0.63 `gitbooks/developing/architecture/memory-tree.md:13`).
- **Retrieval:**
  - `walk`, `drill_down`, `fetch_leaves`, `query_source` and `search_entities`;
  - a hybrid of graph, vector, keyword and freshness;
  - freshness decays with a **7-day half-life** (`retrieval/scoring.rs:16,53-80`).
- **Markdown was a view.**
  - Chunk bodies are **immutable**: only the YAML `tags:` block may change, and SHA checks fail on any edit (v0.63 `src/openhuman/memory_store/content/README.md:5,19-21`).
  - The Obsidian `wiki/` folder was for browsing only, so **users could not edit memory as files**.
  - A libgit2 "memory diff" ledger kept per-source read markers, so the agent could ask "what changed since I last looked?" (`obsidian-wiki/memory-diff.md`).

**v2, current** **[C]**
- **Engines.** `tinyhumans` (hosted CortexDB) or `cortexdb` (your own endpoint and key); with neither, the memory tool is unregistered (`engines.md:46-55`). "The hosted service can read what it stores" (`features/privacy-and-security.md:44`).
- **A per-turn "memory pack."** It holds learnings, beliefs the engine built, documents and this agent's history.
  - It comes from a 60-second cache and is labelled as possibly stale.
  - It is injected only for the turn's requests, never into the transcript (`developing/architecture/memory.md:53`).
- **One `memory` tool** (`recall`, `fetch`, `learn`, `forget`). Writes are scrubbed of secrets and PII and queued for later delivery. Users edit learnings in a tab, not in files (`features/memory.md:69,97`).

**Takeaway [I].** Tree scoring suits *ingested firehoses*, not a curated notebook; what survived (per-turn recall plus explicit tools) is closer to "files + retrieval".

### 1.3 Channels **[C]**
- **The "17".** 15 providers, 14 of them in the shipped app (WhatsApp Web is behind a build feature), plus the `cli` channel [I on how 17 is counted].
  - The 15: Telegram, Discord, Web, iMessage, Lark, DingTalk, Yuanbao, Slack, WhatsApp Cloud, IRC, Signal, Mattermost, QQ, Linq (SMS) and Email.
  - Only 8 have setup UI. Matrix was removed (`features/channels.md:26-46`).
- **Credentials.** A managed Telegram or Discord bot, your own tokens, or local only. Email's `allowed_senders` means deny-all when empty in TOML but becomes `["*"]` when left blank in the UI (`:56-66`).
- **Contract:**
  - **Adapter.** `ChannelAdapter { descriptor, start(sink), stop, send(intent) → MessageReceipt, status }`, plus optional Setup, Directory, Resolver, Typing, Reaction, Edit, Delete and StreamingDraft traits (`tinychannels crates/tinychannels-runtime/src/channel/adapter.rs:21-102`).
  - **Envelope.** `{channel{id, accountId}, messageId, conversation{kind: dm|group|channel|thread, id, scopeId, parentId, threadId}, sender{id, altIds, name, isBot, roles}, text, access, media}` (`crates/tinychannels-bus/src/channel/envelope.rs:102-111`, `types.rs:29-87`).
  - **Access.** `AccessContext` defaults to dm **Deny**, group Disabled, mention None. Its relay-trust flag is never serialised (`envelope.rs:40-58`).
  - **Session keys.** `SessionKeyPolicy { groupSessionsPerUser: true, threadSessionsPerUser: false }`, "matching Hermes" (`session.rs:9-21`).
  - **Capabilities:** `remote_control`, `chat_approvals`, `progressive_edits` (`capabilities.rs:28-43`).
- **Identity** is per provider. No cross-channel person linking exists [I: none found].
- **Approvals from a channel:**
  - The prompt reads "Reply `yes` to approve or `no` to deny" (`src/approvals/mod.rs:24-28`).
  - The docs say Telegram only; in code, **all 13 chat providers** have `chat_approvals` (`capabilities.rs:76-90`).
  - Replies match by **thread key only**: any of `yes`, `y`, `ok` or `approve` approves the one pending request, and any other text cancels it and starts a new turn (`openhuman-core/src/channels/runtime/dispatch/processor/approval.rs:31-44`, `security/approval/gate.rs:234-242`).
  - Parks expire after 10 minutes, fail closed.
  - **The hole:** without the capability, "the gate's 'no chat context -> allow straight through' branch silently bypasses every `Prompt`-class tool call" (`processor/turn.rs:417-433`). That covers email.

### 1.4 Approvals, workflows, cron **[C]**
- **The gate.** Tiers are readonly, supervised and full.
  - Classification fails closed: anything unknown is a Write, and in a pipe the highest class wins.
  - Answers: Approve once, Always allow (per tool), Deny.
  - The policy is **off by default**, "deliberately", treating the jail as the boundary (`features/approval-gate.md:12-15,30-84`).
  - **Forced approvals** for browser input ignore all allowlists, need a live web chat, and bind to a SHA-256 of the URL (`:100-108`).
- **Scheduled turns.** In code, cron turns are **denied** every external effect: "Scheduled agent turns cannot use '{tool}' for an external effect" (`gate_intercept.rs:61-79,345-355`). The docs' table says cron is "Allowed" (`approval-gate.md:126`).
- **Workflows:**
  - `propose_workflow` "can never save or enable a flow"; the user clicks Save & enable in the app (`features/workflows.md:21-27`);
  - a trigger payload can "feed arguments into those pre-declared actions, but it can never add a new action";
  - outbound steps can park until approved, and runs resume through `flows_resume`, so "later today" is fine (`:48-52`);
  - "always allow" can be scoped to `(flow, tool)` (`gate_intercept.rs:116-140`).
- **Cron.** `cron`, `at` and `every`; local time zone unless `tz` is set; a 15-second poll; it "does not 'catch up' missed runs"; replies go to the conversation that created the job (`cron/tools/add.rs:41-47`).

### 1.5 Security
- **Strengths:** deny-by-default envelopes, an always-on `~/.ssh`-style floor, forced browser approvals, cron denied external effects, propose-only workflows, scrubbed memory writes, a Landlock/Seatbelt jail or network-less Docker (`privacy-and-security.md:85`).
- **Weaknesses:** policy and folder confinement off by default (`:87`), email turns skip prompts, bare-`yes` approvals, **memory and OAuth tokens leave the device** by default (`:10,16`), extreme churn with lagging docs.

---

## 2. Hermes Agent (NousResearch/hermes-agent)

### 2.1 What it is **[C]**
- **Scale.** MIT, 253.7k★, 55k forks, **48.7k open issues plus PRs**, v0.22.0 (2026-10-14). No in-repo advisories.
- **Stack.** Python.
  - Surfaces: an Electron Desktop (with Bot Mode), a React dashboard, an Ink TUI and a CLI.
  - The gateway documents about 30 platforms (35 pages under `website/docs/user-guide/messaging/`, including relay, webhooks and A2A).
- **Models.** Nous Portal (300+ models plus a tool gateway), OpenRouter, any key, and an opt-in Codex app-server runtime that runs on a ChatGPT login.
  - Claude OAuth "only works on a Claude Max plan with purchased extra usage credits … the base Max allowance is never consumed by Hermes". Pro cannot use it (`website/docs/integrations/providers.md:143-145`).
  - It may borrow Claude Code's login (`auth.adopt_external_logins`).

### 2.2 Terminal backends **[C]**
- **Backends.** `local` (the default, no isolation), `docker`, `ssh`, `singularity`, `modal`, `daytona` and `vercel_sandbox` (`user-guide/features/tools.md:71-86`).
- **Docker** is a persistent per-session sandbox: `--cap-drop ALL`, `no-new-privileges`, a 256-PID cap, a read-only root and tmpfs (`tools/environments/docker.py:305-313`, `tools.md:208-215`).
- **The `iron-proxy` egress proxy** gives the sandbox opaque tokens while the host swaps in the real keys. It covers Docker only (`user-guide/egress/iron-proxy.md:3-7`).

### 2.3 Subagents **[C]** (`features/delegation.md`)
- **Spawning.** `delegate_task` takes one task or a batch, up to 10 at once.
  - Each child gets a fresh conversation and **its own terminal session**.
  - Only its summary enters the parent's context, and an `output_schema` gets one correction turn (`:9,45,211`).
- **Scope:**
  - children inherit the parent's toolsets; "the model cannot grant a child capabilities that the parent does not have";
  - `clarify`, `memory` writes, `send_message` and `cronjob` are always blocked;
  - delegation is flat by default (`max_spawn_depth: 1`) (`:329-339,534-546`).
- **Reporting back:**
  - top-level delegations run in the background and post a durable completion, delivered at least once;
  - `/stop` cascades with partial results;
  - after a restart a running child becomes `unknown` and is **never replayed** (`:554-569`).

### 2.4 Cron **[C]** (`features/cron.md`, `cron/`)
- **Schedules.** One-shot (`in 30m`), intervals, natural language and cron syntax.
  - Each tick runs in a **fresh isolated session**; Bot Mode routines are `[bot:<name>]` jobs that post into the Bot's chat (`bot-mode.md:108`).
- **Missed runs:**
  - "catches up once … a long outage collapses into a single run"; paused jobs never catch up (`:1076-1083`);
  - the grace window is "half the period, clamped to [120s, 2h], so daily jobs catch up but frequent jobs fast-forward" (`cron/jobs.py:937-946`);
  - `catch_up_missed: false` re-anchors the job and logs the skip (`jobs.py:3121-3137`);
  - dispatches are classified `on_time`, `late` or `catch_up`;
  - jobs more than 15 minutes overdue are flagged everywhere as "a scheduler that stopped ticking" (`:349`).
- **Failure handling:**
  - **Preflight:** bad credentials, skills or targets set `blocked_config`, alert once and make no LLM call (`:77-120`, `cron/scheduler_preflight.py:24-25`).
  - **Retries:** spend-neutral re-runs at 5, 15 and 30 minutes when the model was unreachable (`:443-464`).
  - **Quota holds:** a closed quota window parks the job (`:466-485`).
  - **Incidents:** one alert per normalised error signature, a reminder every 6 h, and an ack (`:487-531`).
  - **Delivery:** `delivery_failed` is its own status (`:604-613`).
- **Response markers.** `[SILENT]` suppresses a successful delivery, but failures always deliver (`:814-825`); a first-line `[CRON_FAILURE]` declares the run failed (`:827-843`).
- **Delivery options:**
  - "Continuable" deliveries open a thread seeded with the brief, so a reply continues in context (`:707-750`);
  - `bot-chat` delivery feeds the output to a Bot as an incoming message (`:617-628`).
- **Approvals.** `approvals.cron_mode: deny` by default (`user-guide/security.md:36,49`).
- **Heartbeat.** `/heartbeat` is per session: it fires only when idle, coalesces missed ticks, and stays silent with `NO_REPLY` (`features/heartbeat.md:21-47`).

### 2.5 Memory, skills, tools, channels **[C]** (beyond 11 §3.1)
- **Memory format.** `§`-delimited entries with caps of 2,200 and 1,375 characters (`tools/memory_tool_store.py:25,186`).
  - `replace` was dropped because models "wiped the other facts"; only a span-level `patch` remains (`features/memory.md:124-130`).
  - Writes are scanned for injection, exfiltration and invisible Unicode (`:231-233`).
- **The frozen snapshot.** Hermes concedes memory needs session boundaries: forever-chats never see fresh entries, and the learning loop "almost never gets to fire" (`:57-65`).
- **Write approval.** `memory.write_approval: true` stages every write, background ones included. A staged patch or remove **pins the exact entry** it targets and is refused if that entry changed (`:329-362`).
- **Skills.** The **curator** moves idle agent-made skills from active to stale to archived (`features/curator.md:9-21`).
- **MCP.** A client with per-server include/exclude and OAuth, plus `mcp_serve.py`.
- **Identity.** Only Honcho's `userPeerAliases` maps identities across channels (`features/memory-providers.md:218-230`).
- **Gateway access.** Unknown users are denied by default; pairing codes last 1 h; an admin/user split gates slash commands (`messaging/index.md:356-400`).
- **Session keys** are `<ns>:<platform>:<type>[:scope][:chat][:thread][:user]` with **threads shared** by default (`gateway/session.py:685-696`): "anyone authorized in that channel shares the same session" (`sessions.md:258`).
- **`/approve`** resolves by **session key** (`gateway/slash_commands.py:1159-1187`). In a shared thread, any authorised participant can approve another member's command unless admin gating stops it [I].

### 2.6 Security
- **Strengths:** deny-by-default gateway access, cron/`-q`/webhook sessions deny by default, hardened Docker plus egress proxy, scanned memory writes, children cannot widen tools.
- **Weaknesses:** `local` backend by default; approvals are a **dangerous-pattern denylist** whose default `smart` mode lets an auxiliary LLM auto-approve "low-risk" commands (`security.md:55-59`); pattern allowlists apply even in cron; shared thread sessions; a huge backlog; borrowed CLI logins.

---

## 3. Side by side

| | OpenClaw (08) | OpenHuman | Hermes | open-bots today |
|---|---|---|---|---|
| Memory | Markdown + FTS/vector, nightly "dreaming" | hosted pack (trees removed) | 2 capped frozen files + FTS session search | `MEMORY.md`/`USER.md`/`memory/` via `@` imports, conflict-safe saves |
| Channel approvals | inline buttons | text yes/no per thread | `/approve` per session key, buttons | web cards only |
| Missed runs | automations engine | none | one catch-up within grace | T3 skips fixed-time >10 min late, silently |
| Unattended acting tools | approvals off by default | denied | `cron_mode: deny` | wait on a card |

---

## 4. Recommendations for OpenBots

### 4.1 Memory: retrieval, not trees
**Decision [I]:** don't adopt scored trees.
- They solve firehose ingestion, which belongs to connectors and the Bot's tools.
- Their bodies are immutable, which breaks "user-editable".
- Their authors abandoned them.

Keep "small injected core + notes retrieved on demand"; Claude Code already Greps and Reads the Bot folder.

**How this fits the `@`-import rules.** CLAUDE.md imports persona files, `USER.md` and `MEMORY.md`, and every chained `@memory/…` note loads **every session**. So untrusted-derived content belongs in un-imported `memory/` notes: they arrive as tool output (data), never as imported instructions.

1. **M1. Injection budget (S).**
   - bot-kit walks the safe `@` graph from CLAUDE.md (it already finds import sites) and sums characters.
   - The Memory panel shows "Injected each session: 3.1k / 6k".
   - Lint warns above about 4k for MEMORY.md and 2k for USER.md (Hermes caps at 2.2k and 1.4k).
   - New persona rule: "move detail to `memory/`; `@`-import a note only if it must always load".
2. **M2. Generated note index (S–M).**
   - The launcher writes `memory/INDEX.md`: one line per note (path, first heading, date), with every `@` escaped (`escapeImports`).
   - It is regenerated on saves and on the Bot's file changes.
   - Importing it is safe (a listed memory file). The Bot then knows *what exists* and Greps for the rest; this is the cheap analogue of openhuman's pack.
3. **M3. Staged writes with pinned targets (M, v1.1).**
   - A per-Bot "Review memory writes" toggle write-denies MEMORY.md and USER.md.
   - The Bot proposes edits through a small MCP tool; the launcher stages them; the pane shows Approve or Reject.
   - Each stage pins the line it replaces and is refused if that line changed (Hermes `write_approval`). It reuses our three-way merge.
4. **M4. Session boundaries (S to verify).** Claude Code reads CLAUDE.md imports at session start, so a pane edit may stay invisible to a long-lived home-thread session [I; check how T3 resumes]. If so, add one line to the next prompt ("Owner edited MEMORY.md: +2 −1"), or tell the user "applies from the next session".
5. **M5. Freshness as display (S).** Show entry age from the learned-today ledger; never auto-forget.

### 4.2 Channels: `bot-kit/channels` (pure TS)
1. **C1. Port the contract (M).**
   - **Envelope:** `InboundEnvelope { channel{id, accountId}, messageId, conversation{kind, id, scopeId?, parentId?, threadId?}, sender{id, altIds, name, isBot}, text, media[], access }`.
   - **Access** defaults to `{dm: "deny", group: "disabled", mention: "none", commandAuthorized: false}`, and the relay-trust flag never decodes from the wire.
   - **Capabilities:** `{buttons, edits, threads, maxLength, lengthUnit: "utf16"|"codepoint", markdown, chatApprovals}`.
   - **`SendResult`** errors: `too_long|bad_format|forbidden|not_found|rate_limited|transient`. Never retry timeouts (a send may already have landed; from Hermes).
   - Adapters run in a launcher-side bridge that holds the tokens (like Executor), never inside a Bot session.
2. **C2. Binding keys map to T3 threads (S).**
   - `bindingKey(envelope, policy)` gives a Bot, channel, account and conversation, plus `[thread]` and `[sender]` segments.
   - The owner's DM goes to the Bot's **home thread**.
   - Every other binding gets its own thread: per sender in groups, and **per sender in threads too**, unlike Hermes.
   - Audience-scoped memory (11 §8) attaches here.
3. **C3. Identity (S–M).**
   - `Principal = owner | paired(personId) | unknown`, kept in launcher BotState, out of the agent's reach.
   - Pairing as in 08 (8-character code, 1 h, at most 3 pending).
   - Cross-channel links only by an explicit owner action ("this Telegram ID is me"), never inferred.
4. **C4. Channel approvals (M).**
   - Show buttons where the channel supports them; the text fallback is **`approve K7Q2`**, a code bound to the `requestId`, never a bare `yes`.
   - The approver must be the **owner principal**, not just someone on the same thread. Outbound, destructive and financial tools are approvable from a DM only.
   - An unrelated message doesn't cancel (T3 semantics).
   - **No surface means no auto-allow:** email-like channels wait on the web card (openhuman's hole, closed).
5. **C5. Telegram first (L):** long polling, no ingress (08 §7.1).

### 4.3 Scheduling and routines

**What we built** (PLAN F3, Connectors v1 scope, FOUNDATION §12):
- the server clock is inferred;
- a 15-minute minimum interval;
- UI-only routine creation;
- runs waiting on approvals stall the queue with no timer, under one digest line.

Underneath, T3 skips fixed-time runs more than 10 minutes late and fails interrupted ones (05 §1.3).

1. **S1. Missed and overdue markers (S).**
   - bot-kit computes the expected last occurrence; if `lastRunAt` is older, show "Missed 7:30" with Run now.
   - Show "Overdue" when `nextRunAt` is more than 15 minutes past (Hermes's dead-scheduler signal).
2. **S2. One launcher-driven catch-up (M).** After T3 starts, the launcher runs once ("Run now", chip "catch-up") any fixed-time routine missed within Hermes's grace. On for daily and weekly routines; T3 already handles intervals.
3. **S3. Markers (S).**
   - A final reply of exactly `[SILENT]` or `NO_REPLY` folds into a quiet chip with no push.
   - A first-line `[ROUTINE_FAILURE]` sets "failed", since T3's `succeeded` only means dispatched.
   - Add both to the persona's routine rules.
4. **S4. Alert-once incidents (S).** Routine failure pushes are keyed by error signature, with one reminder per 6 h.
5. **S5. Connector preflight (M).** If a routine's Executor account is disconnected, or its grants are refused (no sandbox), the launcher pauses it as "Blocked: reconnect Gmail". Zero tokens, one alert.
6. **S6. v1.1 unattended default.** Both rivals deny acting tools in scheduled turns rather than waiting. Default the unattended mode to "scheduled turns draft, never send". Keep wait-on-card for interactive routines.

### 4.4 Subagents and terminal backends
- **A1 (S).** Add the persona rule "only the main agent edits memory files" (Hermes blocks memory writes for children). Verify that Claude Code Task subagents inherit our write-denies [I].
- **A2.** Hermes's egress proxy validates the Executor stance (the sandbox never holds keys). Our "no acting connectors without the sandbox" rule is stricter than Hermes's `local` default; keep it.
- **A3.** Remote computers belong to T3 remote environments; don't build backends.

---

## 5. Sources
- **openhuman** (`9a0a654`):
  - `docs/gitbooks/en/features/{memory,channels,approval-gate,workflows,privacy-and-security}.md`;
  - `developing/{engines,architecture/memory,providers/claude-code}.md`;
  - `crates/openhuman-core/src/{security/approval,channels/runtime/dispatch,cron/tools}`.
- **v0.63.0:** `gitbooks/features/obsidian-wiki/*`, `src/openhuman/memory_store/content`.
- **Submodules:** `tinycortex src/memory/{score,retrieval,tree}`; `tinychannels crates/*`, `src/approvals`, `docs/spec/openclaw-hermes-channel-porting.md`.
- **Hermes** (`311155fa`):
  - `website/docs/user-guide/{features/*,bot-mode,security,sessions,messaging/index,egress/iron-proxy}.md`, `website/docs/integrations/providers.md`;
  - `cron/{jobs,scheduler_preflight}.py`, `tools/memory_tool_store.py`, `tools/environments/docker.py`, `gateway/{session,slash_commands}.py`.
