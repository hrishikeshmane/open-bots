# 16d — OpenBot (CopilotKit) and Buzz (Block): gateways, signed logs, and what OpenBots should borrow

- **Date:** 2026-10-14.
- **Scope:** two projects next to ours, and what our safety model and our rooms should take from them.
- **Method:**
  - Shallow, read-only clones; nothing was installed, built or run.
    - `CopilotKit/OpenBot` @ `8c9ad4c`.
    - `block/buzz` @ `e68977f`.
  - Their docs, the CopilotKit and Block posts, and our 15, `CONNECTORS.md` and `connectors-mcp`.
- **Citations:** `openbot:` and `buzz:` prefix paths in each clone. Unprefixed paths are in this repo.
- **Tags:** **[C]** confirmed. **[I]** inference or recommendation.

---

## 0. TL;DR

1. **OpenBot's best idea is ordering: decide, write the audit row, then act.** **[C]**
   - One gateway covers browser, file, shell and MCP calls.
   - CEL rules are checked deny-before-allow. A broken rule refuses; no policy permits nothing.
   - A failed audit insert means the action never runs.

   But the defaults it ships are open (`allow: ["true"]`, network `allow_all`), and audit integrity is only a Postgres trigger. **[C]**
2. **Its per-Bot containers are well hardened, but all of them share one `COMPUTER_TOKEN` and run as root.** **[C]**
   - The hardening: `CapDrop ALL`, `no-new-privileges`, a pids cap, a loopback port, optional gVisor.
   - Raw sockets bypass its egress proxy. **[C]**
   - So a Bot's shell can plausibly drive a sibling Bot's computer around the gateway. **[I]**
3. **Buzz's best idea is identity.**
   - Every action is a BIP-340-signed Nostr event, and each agent has its own key.
   - The owner signs a narrow attestation (NIP-OA): "authorization does not erase authorship". **[C]**
   - Agents get relay access through their owner's membership (NIP-AA), so revoking the owner revokes the agent. **[C]**
4. **Buzz's "tamper-evident log" is weaker than advertised.** **[C]**
   - The hash-chained `audit_log` is a separate table, written fire-and-forget.
   - Write errors are dropped, and `verify_chain` is called only from tests.
   - Events are mutable and unchained, so signatures prove authorship, not completeness. **[I]**
5. **Safety for us (§3):**
   - **Audit-before-act** for non-read calls. **S**
   - A **hash chain plus launcher anchors** on the connector audit JSONL. **S**
   - An **initiator/context** field. **S**
   - **Boundary rules inside `connectors-mcp`**, not a second gateway in front of Executor. **M**
   - Containers per Bot as a v1.1 **spike** (**M**), then an option (**L**).
6. **Rooms for us (§4):**
   - Content-addressed, router-chained messages.
   - Edits and deletes as events; router-only system events.
   - Owner-plus-sibling author gating.
   - Batching of mid-run mentions.
   - Buzz's no-bare-ack rule.
   - Per-Bot keys in NIP-OA format, via `@noble/curves`, which is already in T3's lockfile.
7. **Verdicts:** neither is a dependency. **OpenBot is a reference design.** **Buzz is a good bridged-room interop partner.**

---

## 1. OpenBot (CopilotKit)

### 1.1 What, maturity, license

- **What:** "AI coworkers that each get a computer of their own… every action decided before it happens and recorded after."
- **A template, not a product:** "nothing here is published as a package to depend on". **[C]** `openbot:README.md:32`
- **Licence and status:** MIT, alpha.
- **Age and activity:**
  - Created 2026-08-17; v0.2.0 on 2026-10-12.
  - About 6.5k stars and ~540 commits (214 in the last 30 days); 40 contributors; 597 test files. **[C]** GitHub API, clone.
- **Inspiration:** openly modelled on Grok Bot and Dots. The approvals are "Modelled on… Dot's custom rules… Grok Bot's auto-review", and the egress modes are "the same four modes Grok Bot's Network Controls offer". **[C]** `openbot:server/src/approvals/policy.ts:12-21`, `openbot:agent-computer/src/egress.ts:166-170`

### 1.2 Architecture

**Runtime.** **[C]** `openbot:README.md:308-320`
- A Bun/Hono API and a React/Vite app.
- PostgreSQL with pgvector, a routines worker, and a supervisor holding the Docker socket.
- One `agent-computer` container per Bot: Chromium, `/workspace` and a shell.
- **CopilotKit Intelligence** for threads and memory. The server refuses to start without `INTELLIGENCE_API_KEY`. **[C]** `openbot:README.md:271-277`

**Agents and models.**
- A Bot is any **AG-UI** endpoint (built-in, LangGraph, Mastra, CrewAI…).
- Admins supply API keys; there is no subscription-CLI model.

**Groups** give each Bot its own thread (`group_bot_threads`) plus one attributed transcript (`group_messages`). That is our rooms Option A (15 §4.2), reached independently. **[C]** `openbot:docs/architecture.md:171`, `openbot:server/src/db/schema/group.ts`

**Bot→Bot hops.**
- `message_bot` hops are typed and grant-gated.
- A signed run assertion fixes who asks, where the answer lands, and the chain depth.
- Defaults: depth 1, three hops per run. Both refuse rather than truncate. **[C]** `openbot:docs/architecture.md:211-270`, `openbot:server/src/config.ts:407-408`

### 1.3 Per-Bot containers

**What `hostConfig` applies to every computer.** **[C]** `openbot:supervisor/src/docker.ts:417-459`
- Per-Bot `profiles` and `workspace` volumes.
- A loopback-only port.
- `no-new-privileges`, `CapDrop: ["ALL"]`.
- `PidsLimit` 512 and an optional memory cap.
- An optional `Runtime: runsc` (gVisor).

**What the processes get.**
- The child environment is allowlisted. **[C]** `openbot:supervisor/src/environment.ts:8-40`
- Shell commands get only PATH, locale and proxy variables, and `BASH_ENV` is refused. **[C]** `openbot:agent-computer/src/shell.ts:50-139`

**Egress.**
- A filter proxy with four modes: `allow_all`, `defaults_plus_allowlist`, `allowlist_only`, `deny_all`.
- **Nothing leaves until the server pushes a policy.** **[C]** `openbot:agent-computer/src/egress.ts:493-531`
- Metadata addresses are always denied.
- Raw sockets are "a Kubernetes NetworkPolicy's job". **[C]** `openbot:docs/architecture.md:83`

**Identity.** An optional SPIFFE SVID per computer, through SPIRE. **[C]** `openbot:supervisor/src/identity.ts`

**Gaps.**
- `COMPUTER_TOKEN` is **one deployment-wide value**, passed to every container. **[C]** `openbot:supervisor/src/environment.ts:15,33`, `openbot:agent-computer/src/index.ts:107,746`
- Computers **run as root**: "`rm -rf`, as root". **[C]** `openbot:agent-computer/src/bot-id.ts:7`
- The shell runs as the server's uid, so it can plausibly read `/proc/1/environ`. On a shared compose network it could then call a sibling's computer and skip policy and audit. **[I]**

### 1.4 The policy gateway and "fail closed"

**What it intercepts.** Tool calls, not packets: browser actions, workspace files, shell commands and MCP calls. **[C]** `openbot:docs/architecture.md:39-73,314`

**Order of operations.** **[C]** `openbot:server/src/computer/gateway.ts:540-631`
1. Resolve the target from the **server-held snapshot**, never from the caller's claim.
2. Bind every field, with neutral `""` for fields the action lacks.
3. Evaluate the policy.
4. `await` the audit insert.
5. Throw unless `forward`.
6. Act, then add a failure or stop row if needed.

**MCP calls:** grant → same policy with `mcp.{server, tool, effect}` → audit. Unknown tools count as writes. **[C]** `openbot:server/src/plugins/plugin-store/calls.ts:80-245`

**Fail-closed rules.** **[C]** `openbot:server/src/computer/policy.ts:251-388`
- Deny is evaluated first.
- A thrown or **non-boolean** deny expression denies.
- A broken allow expression doesn't permit.
- An empty policy refuses.
- An enterprise overlay that throws refuses.
- A malformed policy stops startup.

**What it ships with:** `deny: []`, `allow: ["true"]` (`openbot:docs/architecture.md:70-73`), and network `allow_all` when no row is set (`openbot:server/src/computer/policy-network.ts:33`). **[C]**

**Approvals** are a second layer: allow / pre-approved / ask / hand-off, strictest wins, plus a model auto-review. **[C]** `approvals/policy.ts:24-60`

**Dry-run** decides and records without blocking, and can replay the trail. **[C]** `policy.ts:20-30`, `policy-dry-run.ts`

### 1.5 Policy language

- **CEL** via `cel-js`, plus case-insensitive `contains()`/`matches()` globals. **[C]** `policy.ts:209-233`
- It mirrors "CopilotKit's enterprise agent gateway". **[C]** `policy.ts:4`
- Fields:
  - `tool.name`;
  - `intent` (an effect: `activate` covers a click, Enter or Space);
  - `bot`, `actor`, `initiator`, `page`, `element`, `key`, `command`, `file.*`, `mcp.*`. **[C]** `policy.ts:45-175`
- The comments are honest that command matching "is a filter, not a boundary". **[C]** `policy.ts:151-153`

### 1.6 Audit format and integrity

**Format.** **[C]** `openbot:server/src/db/schema/core.ts:431-450`
- An `audit_events` row: actor, `initiator_kind/id`, event type, target, a redacted jsonb payload.
- Commands are recorded in full; file bodies and outputs never are.

**Integrity.**
- A trigger refuses UPDATE, TRUNCATE and in-window DELETE. **[C]** `openbot:server/drizzle/0000_schema.sql:394-406`, `0012_*.sql`
- **There is no hash chain or signature.** **[C]** grep. A DB owner can drop the trigger or rewrite rows undetected. **[I]**

**Initiator.**
- Each row records what started the run (`person`, `routine`, `handoff`…), and the UI has a **"Nobody watching"** filter. **[C]** `openbot:docs/architecture.md:89-127`
- The initiator rides an HMAC-signed run assertion with a 10-minute TTL, so "a Bot cannot relabel its own run". **[C]** `openbot:server/src/agents/callback-token.ts:45,130`, `openbot:server/src/auth/signed-value.ts:20-47`

### 1.7 Secrets

- Credentials are AES-256-GCM under one `KEY_ENCRYPTION_KEY`, write-only, and redacted from audit. **[C]** `openbot:server/src/credentials.ts:144-193`
- Browser secrets are audited as a length only. **[C]** `openbot:docs/architecture.md:141-153`
- Outside content is wrapped in a fixed `<untrusted_data>` tag. **[C]** `openbot:server/src/untrusted-content.ts:23-44` Our nonce-tagged room envelope (15 §4.4) is stronger.
- Dev fallbacks: a fixed token and a public example key. **[C]** `openbot:README.md:112,292`

### 1.8 Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| Audit before act; no row means no action | Open shipped defaults |
| Server-resolved targets; neutral bindings; dry-run | Trigger-only audit integrity |
| Signed initiator; hop caps | Shared token + root + raw sockets → lateral path **[I]** |
| Container hardening; egress closed until a policy is pushed | Supervisor holds the Docker socket |
| Length-only secrets | Needs CopilotKit Intelligence |

---

## 2. Buzz (Block)

### 2.1 What, maturity, license

- **What:** "A workspace where humans and agents build together, on a relay you own… every message, reaction, workflow step, review approval, and git event is a signed event in one log." **[C]** `buzz:README.md:4,37`
- **Licence:** Apache-2.0.
- **Age and activity:**
  - Created 2026-03-06; desktop v0.5.28.
  - About 36k stars and ~2.9k commits (246 in the last 30 days); 3,628 open issues. **[C]** GitHub API.
- **Status:** the README splits "Works today / Being wired up / Strong opinions, pending code". **[C]** `buzz:README.md:98-109`
- **At Block:** used internally. **[C]** `buzz:README.md:143-147`

### 2.2 Architecture

- **The relay:** a Rust (Axum) WebSocket and REST server, `deny(unsafe_code)`.
- **Storage:** Postgres for events and search, Redis for pub/sub, S3 for media.
- **One source of truth:** "no peer-to-peer event exchange, no gossip, no replication". **[C]** `buzz:ARCHITECTURE.md:5-7`
- **Clients:**
  - A Tauri desktop app on React 19, TanStack Router and Tailwind 4: bot-web's stack.
  - Flutter mobile.
  - `buzz-cli`.
- **Agents:** **`buzz-acp`**, an ACP harness, spawns Goose, Codex or Claude Code. **[C]** `buzz:ARCHITECTURE.md:762-790`

### 2.3 The event-log data model

**One NIP-01 shape.**
- `id` = sha256 of the canonical serialization;
- `pubkey`, `kind`, `tags`, `content`;
- `sig` = a Schnorr signature. **[C]** `buzz:ARCHITECTURE.md:156-166`

**Kinds.** `kind` is the only dispatch switch. The **ephemeral range (20000–29999) is never stored or audited**. **[C]** `ARCHITECTURE.md:169-195`

**Tags:** `h` = channel, `e` = parent (NIP-10 markers), `p` = mention.

**What the relay derives instead of trusting.** **[C]** `buzz:NOSTR.md:47-76,152-158`
- A reaction's channel comes from its target.
- Edits are new events (`40003`); deletions are kind 5 or 9005.
- Membership events are **relay-signed**, and client-submitted ones are rejected.

**Storage:** events are partitioned by month, with soft and hard deletes. **[C]** `buzz:migrations/0001_initial_schema.sql:190-235`, `buzz:crates/buzz-db/src/store/replaceable.rs:278-281`

### 2.4 Signing and tamper evidence

**Signatures.** BIP-340 secp256k1. The relay verifies the id, the signature, and that `event.pubkey` is the authenticated key, before storing. **[C]** `ARCHITECTURE.md:273-293`

**Agent identity.**
- **NIP-OA:** the owner signs `SHA256("nostr:agent-auth:" ‖ agent_pubkey ‖ ":" ‖ conditions)`, with optional `kind=` and `created_at<` limits. **[C]** `buzz:docs/nips/NIP-OA.md:32-44`
- The agent stays the author; clients show "authorized by \<owner\>". **[C]** `NIP-OA.md:84-87`
- Time clauses rest on the self-declared `created_at`. **[C]** `NIP-OA.md:98-100`
- **NIP-AA:** virtual relay membership for an agent whose owner is a member. **[C]** `buzz:docs/nips/NIP-AA.md`
- **NIP-AP:** shareable persona and team definitions, plus an append-only history of instruction versions. **[C]** `buzz:docs/nips/NIP-AP.md`

**The audit chain.** **[C]** `buzz:ARCHITECTURE.md:591-605`, `buzz:crates/buzz-audit/src/hash.rs:43-71`, `buzz:crates/buzz-audit/src/service.rs:54-80`
- A separate `audit_log` table with `prev_hash`.
- Version 2 hashes a domain-separated TLV, because version 1 "retains its original ambiguity".
- A per-community advisory lock keeps one writer; 10 actions are recorded.

**Its gaps.**
- **Appends are fire-and-forget, and non-lock errors are dropped.** **[C]** `ARCHITECTURE.md:291`, `buzz:crates/buzz-relay/src/state.rs:2394-2420`
- `verify_chain` runs only in tests. **[C]** `buzz:crates/buzz-relay/src/handlers/event.rs:1467,2924`
- No head is anchored and no events are chained, so an operator can omit or rewrite history undetected. **[I]**

### 2.5 Posting, reading, permissions and transport

**Transport.** **[C]** `ARCHITECTURE.md:198-322`
- WebSocket with a NIP-42 challenge.
- `EVENT`/`REQ`/`CLOSE`.
- Redis fan-out; HTTP requests signed with NIP-98.

**Agents** post with `buzz-cli` and `BUZZ_PRIVATE_KEY`.

**Permissions.**
- "Channel membership is the only gate". **[C]** `ARCHITECTURE.md:883-889`
- Roles are owner, admin and member.
- NIP-42 grants all 14 scopes.
- An agent's `channel_add_policy` (who may add it) defaults to `anyone`. **[C]** `migrations/0001_initial_schema.sql:169`
- **Rate limiting is not implemented.** **[C]** `ARCHITECTURE.md:952`

### 2.6 Many agents, and moderation

**How `buzz-acp` takes turns.**
- Mention gating.
- **`respond_to = owner-only` by default**, admitting the owner plus **sibling agents proven by their NIP-OA tag**. **[C]** `buzz:crates/buzz-acp/src/config.rs:480-486`, `lib.rs:375-391,584-591`
- **One prompt in flight per channel**, with queued mentions **batched**. **[C]** `ARCHITECTURE.md:762-790`
- A mention that arrives mid-turn steers (the default), queues or interrupts. **[C]** `config.rs:370-383`

**Loop control is prompt-only.** **[C]** `buzz:crates/buzz-acp/src/base_prompt.md:53-75`
- "silence is usually correct";
- "Never publish a bare acknowledgement… it re-triggers everyone you mention";
- "@mention the delegator" when you report back.
- I found no hard hop cap. **[I]**

**Risky defaults.**
- `permission_mode` defaults to **`bypass-permissions`**. **[C]** `config.rs:470-476`
- The agent's nsec goes into the MCP server and git environments. **[C]** `lib.rs:6455-6480`, `git.rs:99`

**Moderation.** **[C]** `buzz:VISION_MODERATION.md`
- Private report queues.
- Signed ban and timeout commands, enforced at authentication.
- Honest tombstones; no automod.

### 2.7 The UI

A Slack-shaped app: channels, threads, DMs, canvases, media comments, huddles and a forge. Agents are added like people and created as owner-reviewed drafts. **[C]** `buzz:README.md:55-74`, `base_prompt.md:35-39`

### 2.8 Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| Every event signed; author must match the authenticated key | Best-effort, unverified, unanchored audit chain |
| NIP-OA/AA: authorship ≠ authorization; owner revocation | Signatures prove authorship, not completeness |
| Relay-derived channels; relay-only membership events | No rate limits; `bypass-permissions`; nsec in tool env |
| Domain-separated, versioned audit hashing | Adds open to `anyone`; approval gates unwired (`ARCHITECTURE.md:955`) |
| Owner-only gate; batching; anti-ack rules | Heavy stack; no channel E2EE |

---

## 3. Safety model: what to adopt from OpenBot

`connectors-mcp` already is the gateway OpenBot describes. It has a server-held manifest, class ceilings, installed-rule checks and an audit line per call. **[C]** `docs/build/CONNECTORS.md` §1. Add to it rather than putting something in front of it.

| # | Adopt | Concretely | Effort |
|---|---|---|---|
| S1 | **Audit-before-act** | Today `finish()` audits *after* `backend.callTool` (`packages/connectors-mcp/src/gateway.ts:385-399,431`), and `FileAuditSink.write` swallows errors (`audit.ts:101-107`). For classes above `read`: write a `started` line first. If that write throws, refuse with `audit_unavailable`, like the existing `proposal_store_failed` (`gateway.ts:369`). Then write the result line. | S |
| S2 | **A hash chain** | Each line gains `seq`, `seg` and `prev`, and `h = sha256("openbots:audit:v1\0" ‖ canonicalJson(line − h))` (`canonicalJson` is at `audit.ts:11-18`). Several adapters can append to one file and Node has no `flock`, so each process opens a **segment** line recording the tail head it saw. Add `connectors-mcp audit verify`. | S |
| S3 | **Launcher anchors** | On grant, revoke, audit read and every 15 min, the launcher appends heads to `<state>/audit-anchors.jsonl`, HMAC'd with a key Bots can't read. bot-web shows "verified through #N". *Limit:* the same Unix user can rewrite both, so this catches agent-driven or accidental edits and makes exports checkable. Off-box anchors (phone, git remote) are v1.1. | S (M off-box) |
| S4 | **`initiator`/`context`** | Room-member adapters get `--context room:<slug>` and stamp it on every line, which gives OpenBot's "Nobody watching". Telling a routine from a person needs T3 run metadata (§6). | S + spike |
| S5 | **Boundary rules in `connectors-mcp`** | An optional `boundaries.json`. Deny-first matchers over bot, app, account, tool, class and context, plus **adapter-resolved argument facts** (e.g. outbound recipient domains). Unknown fields and malformed rules deny; absent fields bind neutral; `dry-run` audits `would_refuse`. Use JSON plus globs, **not CEL**: `cel-js` isn't in T3's lockfile. Don't add a hop in front of Executor: it's already reachable only through the adapter. | M |
| S6 | **Per-Bot containers** | v1.1 **spike**: can a T3 provider instance launch Claude through a rootless-Podman wrapper while MCP pinning holds? (`verify:mcp-pins` refuses wrappers today.) If yes, copy OpenBot's `hostConfig` and its fail-closed egress, but use a **per-container token and a non-root user**. Meanwhile: per-Bot `network.allowedDomains` (15 T2) and Executor as its own user. | M spike, L build |
| S7 | Keep ours | Input hashes only (OpenBot logs commands and URLs); nonce envelopes; Codex refused next to a vault. | — |

---

## 4. Rooms: what to adopt from Buzz

These are read against 15 §4 (per-member threads plus `RoomRouter`), which OpenBot's group model independently confirms.

| # | Adopt | Change | Effort |
|---|---|---|---|
| R1 | **Content-addressed, chained log** | `RoomMessage` gains `hash = sha256("openbots:room:v1\0" ‖ JCS(msg − hash, sig))` and `prev`. The router is the single writer, so this gives the ordering and completeness evidence Buzz lacks. `sig` is reserved. | S |
| R2 | **Ephemeral stays out** | Typing, "working…" and presence never enter the log. | S |
| R3 | **Edits and deletes as events** | `type: "edit"|"tombstone"` plus `target`; never rewrite a line. | S |
| R4 | **Router-only system events** | Membership, policy and stop lines are `author: system`; members can't produce them. | S |
| R5 | **Resolved mentions** | Keep `mentions: BotSlug[]`. The router refuses an ambiguous `@Name` rather than guessing (Buzz's CLI does the same). | S |
| R6 | **Batching + owner interrupt** | One run per (room, Bot). Mentions that arrive mid-run are batched into one envelope section, and an owner message supersedes queued hops. This sits under our hard caps, which Buzz lacks. | S–M |
| R7 | **Owner + siblings** | The owner commands. Same-install Bots may trigger each other through the router. Remote principals are context only. | S |
| R8 | **Etiquette** | Add "no bare acknowledgements: they re-trigger everyone you mention" and "@mention whoever handed you work when you report back" next to `NO_REPLY`. | S |
| R9 | **Per-Bot keys + owner attestation** | `InstallId` becomes an owner key, each Bot gets its own key, and the attestation uses NIP-OA's format. The **launcher holds the keys; agents never do** (unlike Buzz). Use BIP-340 via `@noble/curves@1.9.1`, already in T3's lockfile (`vendor/t3code/pnpm-lock.yaml:4374`). Message signatures complement 15 §2.6's SSH bundle signatures. | M |
| R10 | **Moderation later** | Private reports, signed moderation commands and tombstones, for bridged rooms with people. | — |

**Could rooms be built on Buzz?**
- **Local rooms: no. [I]**
  - A Rust relay plus Postgres, Redis and S3 breaks "no backend".
  - `buzz-acp` would drive Claude directly, bypassing T3 threads, approval cards, member-folder isolation and `connectors-mcp`, with `bypass-permissions` as the default.
- **Bridged rooms: yes, as a fourth ChannelHost after Slack, Discord and Matrix (15 §4.9). [I]**
  - Add `BridgeRef.kind: "nostr"`.
  - Each Bot connects with its own key plus NIP-AA, so only the owner needs relay membership.
  - It posts `kind:9` with an `h` tag, reads by `#h` and `#p`, and runs under the same router policy and outbound checks.
  - Self-hosted relays avoid Slack's cross-org ToS problem; on the other hand there is no channel E2EE.
  - **Effort:** M, after a local-relay spike.

---

## 5. Dependency or partner?

- **OpenBot: not a dependency; a reference design.**
  - It's a template that requires CopilotKit Intelligence. **[C]**
  - It targets companies on API keys, while we target super users on subscriptions.
  - Exposing our Bots over AG-UI to others would clash with the subscription rules (15 §4.9). **[I]**
- **Buzz: not a dependency; a credible interop partner.**
  - Apache-2.0, open protocol, ACP-native, already runs Claude Code and Codex. **[C]**
  - NIP-OA/AA/AP address the problem we have with shareable Bot identity.
  - Adopt NIP-OA verbatim now (R9). Approach Block once a bridge prototype works, possibly to co-propose room-envelope or loop-guard conventions. **[I]**

## 6. Open questions

1. Verify OpenBot's lateral path (`/proc/1/environ` → sibling computer) in a lab before claiming it, with disclosure. **[I]**
2. Can T3 run metadata distinguish a routine from a person, for S4?
3. Does a T3 provider instance accept a wrapper binary with MCP pins intact (S6)?
4. Do Buzz agents' Bash tools see `BUZZ_PRIVATE_KEY` (interop threat model)?
5. What is NIP-OA/AA's status upstream before we freeze the wire format?

## 7. Sources

- **OpenBot:** <https://github.com/CopilotKit/OpenBot> @ `8c9ad4c`.
  - Docs: `README.md`, `docs/architecture.md`.
  - Policy, gateway and audit: `server/src/computer/{policy,gateway,policy-network}.ts`, `server/src/{audit,credentials,untrusted-content}.ts`, `server/drizzle/{0000_schema,0012_*}.sql`.
  - Signing: `server/src/agents/callback-token.ts`, `server/src/auth/signed-value.ts`.
  - Containers: `supervisor/src/{docker,environment,identity}.ts`, `agent-computer/src/{egress,shell,bot-id,index}.ts`.
  - Web: <https://www.copilotkit.ai/openbot>, <https://www.copilotkit.ai/blog/openbot-updates-v0.0.5>.
- **Buzz:** <https://github.com/block/buzz> @ `e68977f`.
  - Docs: `README.md`, `ARCHITECTURE.md`, `NOSTR.md`, `SECURITY.md`, `VISION_{AGENT,MODERATION,REMOTE_AGENTS}.md`.
  - NIPs: `docs/nips/NIP-{OA,AA,AP,AO}.md`.
  - Audit: `crates/buzz-audit/src/{hash,service}.rs`, `crates/buzz-relay/src/state.rs`.
  - Agent harness: `crates/buzz-acp/src/{config.rs,lib.rs,base_prompt.md}`.
  - Schema: `migrations/0001_initial_schema.sql`.
  - Web: <https://engineering.block.xyz/blog/buzz> (2026-07-21), <https://engineering.block.xyz/blog/run-your-own-buzz-relay> (2026-07-31).
- **Ours:** `docs/research/15-bot-sharing-and-rooms.md`, `docs/build/CONNECTORS.md`, `packages/connectors-mcp/src/{audit,gateway}.ts`, `vendor/t3code/pnpm-lock.yaml`.
