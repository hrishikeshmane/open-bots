# 16f — Paperclip (teams, budgets, governance) and an OpenClaw refresh

- **Date:** 2026-10-14.
- **Scope:**
  - What open-bots' teams, rooms and budgets should take from Paperclip's org chart, budgets and governance.
  - What changed in OpenClaw since doc 08, and how we should respond.
- **Method:**
  - Made read-only shallow clones in a 0700 scratch dir. Nothing was installed, built or run.
    - Paperclip: `paperclipai/paperclip` at `8288444` (2026-10-14).
    - OpenClaw: `openclaw/openclaw` at `75f1e1b1` (2026-10-14).
  - Pulled stats and advisories with `gh api` and npm, and read the sites with WebFetch.
  - Read our own `FOUNDATION.md` §12, `bot-kit/src/domain/room.ts` and docs 08 and 15.
  - Repo paths below are relative to each clone's root.
- **Tags:** **[C]** confirmed (file:line, URL or API); **[R]** reported; **[I]** inference or recommendation.

---

## 0. TL;DR

1. **What Paperclip is.** The "company" layer for coding agents: an MIT, self-hosted Node + Postgres control plane with an org chart, tickets, heartbeats, budgets and approvals. Its own pitch is "If OpenClaw is an *employee*, Paperclip is the *company*" (`README.md:41`). **[C]**
   - **Scale:** 102k stars and about 223 contributors.
   - **Pace:** daily nightly and canary builds.
   - **Concentration:** one maintainer has about 3.2k of the commits.
   - **Size:** about 1.35M lines of non-test TypeScript.

   It isn't a chat product. It is the best open reference for *supervising many agents*.
2. **Budgets are a trap on subscriptions, and Paperclip shows why.**
   - The only budget metric is `billed_cents` (`packages/shared/src/constants.ts:878`).
   - A subscription run is recorded as **0 cents** (`server/src/services/heartbeat/run-state.ts:487`, `run-cost-accounting.ts:86`).
   - So a monthly dollar cap never trips for Claude Max or ChatGPT agents. **[C]**
   - The levers that *do* work on subscriptions are elsewhere:
     - `heartbeat.maxDailyRuns` (`server/src/services/heartbeat/queue.ts:410-490`);
     - status cards' **daily token caps, which apply only to automatic work** (`status-card-update-engine.ts:163`);
     - routines that **skip when nothing changed** (`routines.ts:3271`). **[C]**
3. **For open-bots budgets, recommend limits on automatic work** (routines, room hops, heartbeats), counted in **runs/day and weighted tokens/day**, which T3 reports exactly per run and turn.
   - Optionally add a ≈ plan-share cap, which is an estimate.
   - Enforce in the launcher worker by pausing routines through T3's `scheduledTasks.setEnabled` and by RoomRouter admission.
   - **Never block the owner's own messages.**
   - Effort: **S** for the caps and notices; **M** for enforcement and the attention card.
4. **For teams and rooms**, adopt from Paperclip:
   - one **assignee per handoff** with a lock;
   - "**mentions are context, not wakes**" for Bot→Bot (`docs/guides/agent-developer/comments-and-communication.md:53`);
   - org-chain validation;
   - optional **review/approval stages** before "done";
   - **owner-gated "hire"** (a Bot can only *propose* a new Bot);
   - an attention feed with budget and stall items;
   - an importer for the `agentcompanies/v1` (TEAM.md/AGENTS.md) format.

   **Reject:**
   - autonomous CEO delegation;
   - permission bypass by default (`dangerouslySkipPermissions` defaults to true: `packages/adapters/claude-local/src/index.ts:71`);
   - account pooling or rotation;
   - sharing one person's seat across users.
5. **A new risk Paperclip surfaced, which we should check now.** GHSA-gqqj-85qm-8qhf: a Paperclip-managed **Codex inherited the user's ChatGPT-connected Gmail** (`codex_apps`) and sent real email. **[C]**
   - Our Claude lane already denies claude.ai connectors (`apps/openbots/src/control/mcpPolicy.mjs:12`).
   - I found no equivalent guard for Codex Bots in the launcher. **[I]: verify and fix (S).**
6. **OpenClaw since doc 08:** 15 hours, 572 commits, **no release**, no new advisory, no Anthropic policy change; VISION.md dropped "terminal-first". **[C]** Doc 08 missed: OpenAI **Sign in with ChatGPT** plan usage (our vendored T3 already implements it), **no per-agent caps**, room budgets lost on restart, automation standing grants, and Claude **limit hits arriving as successful replies**; plus the Grok "CFO" leak via shared connections **[R]**. Response in §3.3.

---

## 1. Paperclip

### 1.1 What it is, maturity, provider model

- **Activity [C].** Created 2026-03-02; MIT. Latest `v2026.1012.0` (130 commits, 9 contributors). npm `paperclipai`: 1,847 versions, ~48.7k downloads/week. GitHub: 102,045 stars, 17,096 forks, 3,248 merged PRs, ~3k open PRs and issues; `cryppadotta` 3,162 commits, next 727.
- **Size [C].** ~4.3k non-test TS/TSX files, embedded Postgres with ~346 migrations, plugins, sandbox providers, mobile-ready UI.
- **Positioning.** From "orchestration for zero-human companies" (March) to "the app people use to manage AI agents for work", with a Cloud waitlist **[C]**. HN traction is tiny (≤6 points a post) despite the stars **[R]**.
- **Provider model.** "If it can receive a heartbeat, it's hired." **[C]**
  - Adapters (`constants.ts:27-42`): `claude_local`, `codex_local`, Gemini, Cursor, OpenCode, Pi, Hermes, Grok, Kimi, `http`, `process` and `openclaw_gateway`.
  - Hosted **OpenAI Dots and Grok Bots** can be bound in as "external bots" (`packages/db/src/schema/dot_runner.ts:14`).
  - Paperclip's app catalog already federates **Executor** accounts (`packages/shared/src/aggregator-app-catalog.ts:4`).
  - Subscription logins are supported: `CLAUDE_CODE_OAUTH_TOKEN` maps to `subscription_included` (`native-session-executor.ts:9795`).

### 1.2 Org chart and delegation **[C]**

- **Agent records.** `role` (13 presets, `ceo` … `general`), `title`, `reportsTo`, `capabilities`, `permissions`, budget, status (`packages/db/src/schema/agents.ts:23-46`, `constants.ts:16-58`).
- **A strict tree.** One manager, no cycles, CEO at the root (`docs/guides/board-operator/org-structure.md:6-38`). Chain health is checked before any assignment: a cycle, missing or terminated ancestor blocks work; a paused manager only warns (`packages/shared/src/agent-eligibility.ts:126-200`, `server/src/services/agent-assignability.ts:15-44`).
- **How work moves.** Through **issues**, never chat: atomic `checkout` (`checkoutRunId`/`executionLockedAt`, `issues.ts:56-59`; "never retry a 409", `docs/guides/agent-developer/heartbeat-protocol.md:46-56`); delegation by child issues with `parentId`/`goalId`, woken on completion instead of polling; mandatory comments; structured "interactions" (`request_confirmation`, `ask_user_questions`) for humans.
- **@mentions are context only.** They "never wake the mentioned agent, assign work, forward comments, or authorize self-assignment" (`comments-and-communication.md:53`). An agent's mention only grants access if that agent is the issue's assignee (`server/src/services/authorization.ts:1547-1557`).
- **Templates.** Teams ship as `agentcompanies/v1` Markdown packages: `TEAM.md` with `manager:`/`includes:`, plus `AGENTS.md` per agent with `reportsTo:` (`packages/teams-catalog/catalog/bundled/company-defaults/core-exec-team/TEAM.md:1-28`, `docs/companies/companies-spec.md`). The spec extends AgentSkills and pins references to git commits.

### 1.3 Budgets: accounting, limits, enforcement **[C]**

- **The ledger.**
  - `cost_events` has one row per run (or per model): provider, biller, model, tokens (input, cached, output), `billingType`, `costStatus` (`reported | estimated | unpriced`), `costCents`, and an idempotency key `heartbeat:<runId>:final` (`packages/db/src/schema/cost_events.ts:11-41`; `run-cost-accounting.ts:92-104`).
  - Billing types: `metered_api`, `subscription_included`, `subscription_overage`, `credits`, `fixed`, `unknown` (`constants.ts:826-833`).
- **Subscriptions.** `subscription_included` is forced to 0 cents, "reported" (`run-state.ts:487-499`). The monthly fee is "An estimate of a recurring account fee, deliberately separate from receipts" (`ai_subscriptions.ts:6`); Costs shows API spend, fees and tokens separately (`ui/src/pages/Costs.tsx:653-696`). Quota windows come from `api.anthropic.com/api/oauth/usage` with the Claude OAuth token, display only (`packages/adapters/claude-local/src/server/quota.ts:274-330`).
- **Policies.**
  - Scope: `company | agent | project`. Metric: `billed_cents` only. Window: `calendar_month_utc | lifetime` (`constants.ts:875-882`).
  - Each policy has `warnPercent` (default 80), `hardStopEnabled` (default true) and `unpricedUsagePolicy` (default **block**) (`budget_policies.ts:12-18`).
- **Enforcement points.**
  1. **Admission.** `reserveRunBudget` runs under a company lock. It refuses a run when spend plus held reservations reach the limit, and it counts **finished-but-unaccounted runs as blocking** (`server/src/services/budget-reservations.ts:8-66`; `budgets.ts:224-227`). In its own words: "Estimates constrain admission; they cannot cap a provider's bill."
  2. **After each cost event.** A soft incident is raised at the warn level. At the hard level the scope is paused and active work is cancelled. The incident also creates a `budget_override_required` approval, resolved with `keep_paused` or `raise_budget_and_resume` (`budgets.ts:785-830`, `constants.ts:689-694, 890-893`, `budget_incidents.ts:23`).
  3. **Per-agent daily caps.** `maxDailyRuns` and `maxDailyCostCents` cancel queued runs "before adapter invocation" (`heartbeat/queue.ts:391-540`).
- **Honest limits.**
  - The README says: "Enforcement uses recorded spend; usage reporting and in-flight work can delay a stop" (`README.md:296`).
  - On subscriptions, only the run cap and the token caps (below) bind.

### 1.4 Governance **[C]**

- **Approvals.** `hire_agent`, `approve_ceo_strategy`, `budget_override_required`, `request_board_approval`, with `revision_requested` (`constants.ts:689-704`). The CEO's strategy needs board approval before work starts; the board can pause, terminate, reassign and override (`docs/guides/board-operator/approvals.md:10-52`).
- **Execution policy** per issue (`docs/guides/execution-policy.md:7-125`): a `commentRequired` invariant; ordered `review` → `approval` stages (agents or users, never the executor); the runtime intercepts `done` into `in_review`; each decision is an `issue_execution_decisions` row with a mandatory reason.
- **Tool gateway.** Connections are set to Allowed, Ask first or Off.
  - An action request binds `canonicalArgumentsHash` and `signedArguments` and shows a preview (`packages/db/src/schema/tool_access.ts:802-830`). Our connector approvals do the same (`docs/build/CONNECTORS.md:199`).
  - Since `v2026.1012.0`, malformed grants **deny** instead of falling through.
- **Consent gates.** `agents:suggest-changes` and `skills:suggest-changes` let agents *propose* edits to profiles, instructions and skills, which need consent (`server/src/services/change-consent-gate.ts:7-30`, `constants.ts:1003-1023`).
  - Config revisions can be rolled back.
- **Audit.** An `activity_log` records every mutation, plus tool-call events.
  - The site sells it as an "Immutable audit log". The code deletes activity rows when an agent or company is deleted (`server/src/services/agent-deletion.ts:24`, `company-deletion.ts:78`), so treat the claim as marketing. **[C]**/**[I]**

### 1.5 Scheduling **[C]**

- **Heartbeats.** Sources are `timer | assignment | on_demand | automation`, with coalescing, `maxConcurrentRuns`, `skipTimerWhenNoActionableWork` and daily caps (`heartbeat/queue.ts:391-421`).
- **Routines.** Cron, webhook or API triggers; concurrency `coalesce_if_active | always_enqueue | skip_if_active`; catch-up `skip_missed | enqueue_missed_with_cap` (`constants.ts:636-651`); an **activity gate** suppresses a run ("no_external_activity") when nothing happened since the last one (`routines.ts:1296-1340, 3271-3288`).
- **Status cards** (experimental), the best cost design in the repo (`docs/guides/board-operator/status-cards.md:12-18`; `status-card-update-engine.ts:154-173`): SQL change detection before any tokens; manual, interval or reactive (60 s debounce, ≤6/hour) plus active hours; a **daily token cap (default 100k) pauses automatic updates only. "Manual refresh remains available."**

### 1.6 UI: supervising many agents **[C]**

- **Pages:** Dashboard, Inbox, OrgChart, Issues, Approvals, Costs, Routines, Agent Chat (experimental), Status Cards and Timeline (`ui/src/pages/`).
- **Attention feed.** Sources are approvals, decisions, interactions, join requests, recovery actions, failed runs, budget alerts and agent errors. Severities run `critical`/`high`/`medium`/`low` (`packages/shared/src/types/attention.ts:8-36`).
- **Dashboard.** Shows stale tasks, blocked counts and burn against budget.
- **Takeaway [I].** Supervision means a **single queue of things that need a human**, plus change-gated summaries. Nobody watches live transcripts. That is the same thesis as our attention-first roster.

### 1.7 Security

- **Strengths [C]**
  - Company-scoped access checks and run JWTs.
  - Encrypted secrets with per-person values.
  - Tool approvals bound to their arguments.
  - Deny-on-malformed grants.
  - A private-hostname guard, now also on `local_trusted` (`server/src/app.ts:304-311`).
  - Codex runs in `workspace-write` when bypass is off.
- **Weaknesses [C]**
  - **`local_trusted` (the default) makes every request instance admin with no token** (`server/src/middleware/auth.ts:228-240`). That produced **GHSA-x8hx-rhr2-9rf7 (critical, 2026-07-22): drive-by RCE via DNS rebinding.**
  - **Bypass is the default on both lanes:** Claude `--dangerously-skip-permissions` and Codex `--dangerously-bypass-approvals-and-sandbox` (`claude-local/src/server/permissions.ts:12`, `codex-local/src/index.ts:15-36`). Paperclip's governance sits at the task level, not the tool level.
  - **12 published advisories (5 critical, 4 high, 3 medium):** unauthenticated RCE via import bypass, cross-tenant agent-key IDOR, command injection via `cleanupCommand`/`provisionCommand`, "malicious skills able to exfiltrate and destroy all user data", approval attribution spoofing via `decidedByUserId`, and **Codex inheriting the user's ChatGPT Gmail** (GHSA-gqqj-85qm-8qhf).
- **Subscription-policy exposure [C]**
  - It reads Claude's OAuth token to call a private usage endpoint (`quota.ts:274`).
  - It ships "AI connection pools [that] rotate new tasks across saved AI accounts", default off (`releases/v2026.1012.0.md:34`).
  - It lets "a paid seat… be connected personally and shared" (`ai_subscriptions.ts:15-18`).

  **[I]:** All three conflict with consumer-plan terms that open-bots has committed to keep, so they are not for us.

---

## 2. OpenClaw refresh (since doc 08)

**Window.** Doc 08 read `43b0c02` (2026-10-14 03:14Z); HEAD is `75f1e1b1` (18:32Z). Over those ~15 hours the product barely moved. The value here is mostly **what doc 08 missed**.

### 2.1 Changelog and architecture **[C]**

- **Commits.** 572 in the window: 315 fix, 74 perf, 47 refactor, 23 feat. Steinberger wrote 347 of them (`gh api compare/43b0c02...75f1e1b1`).
- **Releases.** None new: GitHub is still at `v2026.10.3` and `v2026.10.5-beta.3`, npm dist-tags are unchanged, and `CHANGELOG/Unreleased.md` is empty.
- **Notable merges.** #169564 experimental **Advisor** (reviews a fork of a run, steers once with a verified ≤120-word correction; skips heartbeat/cron; `docs/concepts/experimental-features.md:230-318`); #133087 `models auth list` shows subscription blocks; #171962/#172265 experimental PostgreSQL state; #171622 Gateway reads ClawHub "Claw" packages ("Add opens chat with *what can you do?*" still open, #171600); approval fixes #171960 (`doctor` repaired without approval) and #171677 (failed update launched a repair agent without consent).
- **VISION.md rewritten.** "Terminal-first by design" is gone (doc 08 §1.1 is stale): "Hosted services and shared sign-in should simplify setup… but stay optional" (`VISION.md:21-22`); "A shared Gateway is for people who trust each other" (`:71`).

### 2.2 Security and policy

- **Advisories.** The repo still has **722** (14 critical, 249 high; the latest from 2026-09-11). The global GitHub Advisory DB, which `npm audit` uses, lists **760** for npm `openclaw` (26 critical, 266 high) and doesn't mirror the 09-11 batch. **[C]**
- **Grok Bot incident (Business Insider, 10-09; HN 50033517). [R]** A Grok "CFO" agent posted a CEO's bank balances to the company Slack channel "Exec-team", which shared a name with his personal agent group.
  - In his words, the agents "are actually all using the same connections, even if they feel like different agents".
  - Grok then added explicit permission before agents "move information to other channels". This is our room-leak threat (doc 15 §4.5) happening in the wild.
- **Anthropic: nothing new since 10-07. [C]**
  - Article 17154008: Max gets $100/$200 a month in API credits, but signed-in `claude -p` and Agent SDK runs "still draw from your plan's usage limits and don't use your API credits."
  - **[I]:** T3's subscription runs get no credit benefit.
  - OpenClaw's own Anthropic docs are behind (`docs/providers/anthropic.md:287-288`). Quote Anthropic's articles, never OpenClaw's.
- **OpenAI: doc 08 missed "Sign in with ChatGPT" (SIWC) plan usage. [C]**
  - Launched around 09-29. Open-source, locally hosted apps may use the user's ChatGPT plan, including through Codex app-server.
  - Users set a **weekly usage cap per app** in ChatGPT settings.
  - The preview has no hosted connectors.
  - OpenAI's partner list names **both OpenClaw and T3**, and **our vendored T3 already implements it** (`vendor/t3code/apps/server/src/provider/CodexChatGptAuth.ts:524`).

### 2.3 Ecosystem and pain **[C]**

- **Stats.** 391,993 stars (+71), 3,580 contributors (+19), 54,411 merged PRs (+477), 6,283 open issues, about 200 new issues a day. npm: about 3.96M a week, unchanged.
- **Channels.** 28 channel plugins plus WebChat. ClawHub has no count endpoint.
- **Pain (1,000 issue titles, 10-09..10-14):** updates/doctor/recovery 28%, hangs 12%, SQLite/state 6%, cron/heartbeat 6% (#167845: one agent's cron starves the others' heartbeats), approvals, sub-agents and cost 4–5% each, Claude CLI 3%.

### 2.4 Under-covered by doc 08, and relevant now **[C]**

- **Usage, but no caps.** A composer plan ring (5-hour, weekly, plan name, extra credits; no dollar estimates on plan billing, `docs/concepts/usage-tracking.md:23`); quota falls back to a **claude.ai session cookie** (`:386-392`). **No per-agent or per-automation caps**; goal `token_budget` is "a session-goal guardrail, not a billing cap" (`docs/tools/goal.md:142`).
- **Broadcast groups**, the closest analogue to our rooms (`docs/channels/broadcast-groups.md:18-125`): ≤16 agents, `maxRounds` 1–4 (default 1), `maxTurns` ≤32, `NO_REPLY`, sibling digests ≤4k chars each and ≤16k total; **budget state is in memory and lost on restart.**
- **Agent-to-agent `sessions_send` is on by default** (`docs/concepts/main-session.md:73`).
- **Standing grants.** "Always allow" on an automation mints a grant bound to the agent, the job and the exact command, cwd and env. Editing the job voids it, and grants sit in a revocable ledger with optional expiry (`docs/tools/exec-approvals.md:566-625`). Automation approvals are denied unless an approval-capable UI is connected.
- **Agents home** (`/agents`): one card per agent, working agents first. Refresh is paced at a randomized 4–5 s, then 3× the last read time bounded to 5–15 s (`docs/web/control-ui.md:322-391`).
- **Subscription limits disguised as success (open PR #172065). [R]** Claude Code reports a limit hit as `is_error:false` with text like "You've hit your session limit · resets 4:10pm". Fallback never fires, and the notice becomes the agent's reply.

---

## 3. What this means for OpenBots

### 3.1 Teams of Bots and rooms (TeamSpec + RoomRouter)

Our committed model is `RoomPolicy` and a reserved `TeamSpec{bots, rooms[{lead, members, policy}]}` (`packages/bot-kit/src/domain/room.ts:112-146, 266-283`). It already has mention gating, round caps, a pair-loop guard, a human floor and a daily token budget. **[C]** What to add:

| # | Adopt from Paperclip | open-bots shape | Effort |
|---|---|---|---|
| T1 | **Handoff, not mention.** | Owner @mentions wake Bots, as today. A Bot→Bot @mention wakes only the **lead**, or a Bot named in an explicit **handoff** (`{to, ask, maxTurns}`) that the router makes a single-assignee, locked item; other Bot mentions are context. Kills the polite-loop class at the root; the pair-loop guard stays. | M |
| T2 | **Org chain + validation.** | Optional `TeamSpec.bots[].{role, title, reportsTo}`, acyclic, rooted at the lead; roster groups by lead. Paused lead warns; missing or cyclic chain blocks import. | S |
| T3 | **Review/approval stages.** | `RoomPolicy.review?: {reviewer, ownerApproves}`: "done" goes to the reviewer, then an owner card; decisions logged with a reason. | M |
| T4 | **Hire approval.** | Bots never create, install or edit Bots; they post a **"proposed Bot" draft card** that goes through install plan, preview and consent. Same for persona and skill edits. | S |
| T5 | **Scoped budgets.** | Host, Bot and room scopes on automatic work (§3.2). | S–M |
| T6 | **Hold and release.** | "Stop room": "now" or "after active runs finish". | S |
| T7 | **Attention sources.** | Add `budget-paused`, `stalled` (handoff with no progress in N min), `failed-run`, `review-waiting`, by severity. | S |
| T8 | **Import `agentcompanies/v1`.** | TEAM.md + AGENTS.md (`reportsTo`, `skills`) into the doc 15 §2.7 install plan; routines paused, zero grants. | M |
| T9 | **Change-gated digests.** | A room status routine that runs only when the room log or watched data changed, under a daily token cap. Needs a launcher pre-check (T3 has none). | M–L |

**Don't adopt:**
- the CEO/company metaphor and autonomous delegation or hiring;
- task-tracker-first UX (we are chat-first);
- dollar budgets on subscriptions;
- permission bypass;
- a Postgres control plane.

### 3.2 Budgets: should OpenBots add per-Bot limits? Yes, on *automatic* work.

**What T3 exposes [C]** (`FOUNDATION.md` §12; `vendor/t3code/packages/contracts/src/{usage,providerUsageLimits,scheduledTask}.ts`):
- **Real:**
  - runs per thread, and which routine started each one;
  - main-agent `turnTokenUsage` per turn (subagent tokens missing; ACP agents report none);
  - plan windows (`usedPercent`, `resetsAt`, `windowDurationMins`);
  - a usage summary whose `costUsd` is "API-equivalent… not money spent";
  - `scheduledTasks.setEnabled`;
  - `run.interrupt`.
- **Not exposed:** a pre-run hook for scheduled tasks, and a per-project dimension in the summary.

**Design sketch [I]:**

```ts
// BotState (local, owner-set; never in a shared BotSpec — imports may only *suggest*)
limits?: {
  automatic: {                       // routines, room hops, heartbeats; owner messages never blocked
    runsPerDay?: number;             // exact (thread projection runs)
    weightedTokensPerDay?: number;   // exact for Claude main agent; same weights as §12
    planSharePctPerWeek?: number;    // ≈ estimate; only on logins with a weekly window
  };
  perRunWeightedTokens?: number;     // interrupt a runaway automatic run
  warnPercent: number;               // 80
  onLimit: "pause-automatic" | "notify-only";
  unreported: "count-runs-only" | "pause";   // ACP / no-token providers (Paperclip's unpriced policy)
  pause?: { metric: string; at: IsoDateTime; resumeAt: IsoDateTime; by: "budget" };
}
// RoomPolicy: keep dailyTokenBudget (weighted), add dailyTurnBudget.
```

- **Enforcement (where Paperclip's lessons apply):**
  1. **RoomRouter admission** checks room and Bot limits before every hop. It counts in-flight hops as committed (Paperclip's reservation rule).
  2. **The launcher worker** recounts after each completed run and pauses that Bot's routines with `setEnabled(false)`, tagged "paused by budget". It re-enables them at `resumeAt` and only re-enables what *it* paused (manual pauses stay, as in Paperclip's `pauseReason`).
  3. **`perRunWeightedTokens`** calls `run.interrupt` on an automatic run.
  4. **bot-web** shows an attention card with **Keep paused / Raise and resume**.
- **Defaults:**
  - limits off, except a safety cap of 48 automatic runs per Bot per day and a warning at 80% of the plan window;
  - copy says "≈" wherever the plan share is used.
- **Effort:**
  - **S:** counters and notices (bot-kit `botWeekUsage` already sums the data).
  - **M:** launcher enforcement, resume and the attention card.
  - **L:** activity-gated routines (T9).

### 3.3 OpenClaw: where we must respond **[I]**

| Area | Response | Effort |
|---|---|---|
| **Budgets** | Neither OpenClaw (no caps) nor Paperclip (cents only) limits plan usage per agent. §3.2 is a differentiator: "every Bot has a meter and a limit". | S–M |
| **Rooms** | Match broadcast groups (rounds, turns, `NO_REPLY`, labelled digests); beat them with router budgets that **persist** in `RoomState` and Bot→Bot messaging **off** outside rooms. | M (planned) |
| **Shared connectors** | Grok incident: add **destination confirmation** on outbound sends (channel/app and audience), and refuse room-originated posts to non-room destinations without an owner tap. | S–M |
| **Routine approvals** | Standing grants: "Always allow" binds Bot + routine digest + tool + argument hash; editing voids it; revocable list in details. | M |
| **Limit-as-success** | Detect plan-limit text in completed routine runs, mark "hit plan limit" with the reset time, never show it as the Bot's answer. Check T3's `is_error:false` handling first. | S |
| **Codex lane** | Offer T3's built-in SIWC as the sanctioned Codex path (show the per-app weekly cap, shared by all Bots); disable inherited ChatGPT apps (§3.4). | S–M |
| **Roster** | Parity: status, last activity, preview, working first, hide-but-keep (we have it). Use the paced refresh for the roster-refetch backlog nit. | S |
| **Add Bot** | After import consent, open the chat with "what can you do?". | S |
| **Positioning** | OpenClaw's top pain is updates (28%): sell "pinned, stable, tested rollback" for `t3` bumps. Security: approval-first, no host exec, no open marketplace, against 722–760 advisories. The importer never depends on the `openclaw` npm package. | S |
| **Later** | Advisor-style second opinion on long runs, after budgets. | L |

### 3.4 Security fix to verify now

**Codex lane: inherited ChatGPT apps.** Before any Codex Bot ships, confirm Codex Bots start with the ChatGPT apps/connectors surface disabled (`codex_apps`), and add it to the bots-instance audit. Paperclip's GHSA-gqqj shows the failure: real email was sent with no grant. The exact Codex config key is **[I]**: verify it against the pinned Codex. Effort: S.

---

## 4. Sources

- Paperclip repo at `8288444`: `README.md`, `docs/guides/**`, `docs/companies/companies-spec.md`, `releases/v2026.1012.0.md`, `packages/{shared,db,adapters,teams-catalog}`, `server/src/{services,middleware,app.ts}`.
- `gh api repos/paperclipai/paperclip` (stats, contributors, security advisories); npm registry and downloads API for `paperclipai`.
- https://paperclip.ing, https://docs.paperclip.ing/guides/day-to-day/costs/.
- HN Algolia searches for "paperclip" (2026).
- OpenClaw at `75f1e1b1`: `VISION.md`, `docs/{channels,concepts,tools,web,providers}/**`; `gh api` compare `43b0c02...75f1e1b1`, releases, security advisories (repo and global DB), issue search; npm registry; Anthropic support articles 15036540 and 17154008; developers.openai.com/siwc; Business Insider (10-09) via HN 50033517.
- open-bots: `docs/build/FOUNDATION.md` §12, `docs/build/CONNECTORS.md`, `packages/bot-kit/src/domain/room.ts`, `apps/openbots/src/control/mcpPolicy.mjs`, `vendor/t3code/packages/contracts/src/{usage,scheduledTask,providerUsageLimits}.ts`, docs 08 and 15.
