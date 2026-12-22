# Connectors: `packages/connectors-mcp`

The connectors adapter is a small stdio MCP server the agent CLI launches per Bot from the Bot's `.mcp.json`. It sits in front of Executor v2, which holds the OAuth tokens and API keys, and makes Executor safe to hand to an agent:

- **Per-Bot tools.** Each Bot sees only the apps on its own allowlist, as one MCP tool per app tool, named `<app>_<tool>` (for example `gmail_users_messages_send`).
- **Classes.** Each tool is classified as `read`, `write`, `outbound`, `destructive` or `financial`.
- **Ceilings.** Each app has a class ceiling. The default is read-only, and `financial` must be named explicitly. Tools above the ceiling are hidden and denied.
- **One-snapshot bundle.** `connectors-mcp rules --out <dir>` renders the Claude permission rules, the `.mcp.json` entry and the adapter's manifest from one catalog snapshot.
  - Read tools run. Every other class asks.
  - T3 shows the ask as an approval card, or as a draft card for outbound tools.
- **Startup checks.** At startup and on every non-read call, the adapter checks the rules actually installed (the bots settings and the Bot folder's Claude settings), not just the bundle.
- **Audit.** Every call is written to a JSONL audit log outside the Bot folder; an acting call is written before it is sent, and refused when it can't be.

**v1 scope:**

- **Claude only.** Connectors go to Claude Bots only. Codex Bots (the hardened `codex-bots` instance) may sit next to Executor but get no apps (§5, caveat 1).
- **Interactive entry only.** Routines run in the Bot's own chats under Supervised mode. The unattended entry (`--with-unattended`, which returns proposals) is v1.1 and opt-in (§4).

Status: built, tested and wired (F5). There are 123 unit tests (no network), a 23-check end-to-end run against a real Executor (`executor-pin.json`, 2.0.0-beta.87 since 2026-12-11) with a local mock OpenAPI app, and the launcher's 21-check e2e (`scripts/qa/connectors-e2e.ts`: fake backend and mock API through the control API, a QA Bot on the isolated T3).

---

## 1. Architecture

```
 Claude Code (one process per Bot thread, cwd = bots/<slug>/)                     Supervised mode only
   │  permission gate: the bots settings.json (every installed Bot's connector rules, §6 item 4)
   │  sandbox: the shell goes out only through Claude Code's proxy (loopback denied, other hosts
   │           ask; FOUNDATION §5a "Network") and cannot read the key or Executor's data dir
   │
   │ stdio (JSON-RPC, MCP 2024-11-05 … 2025-11-25)
   ▼
 connectors-mcp serve --bot <id> --apps gmail:read+outbound --mode interactive
   ├─ McpStdioServer      src/mcp/server.ts        initialize, tools/list, tools/call, ping, cancel
   ├─ ConnectorGateway    src/gateway.ts           manifest + installed-rules gate, approvals, audit
   ├─ installed rules     src/installed-rules.ts   reads .claude/settings*.json, checks .mcp.json keys
   ├─ buildCatalog        src/catalog.ts           allowlist + ceilings, management-app block, naming
   ├─ classifyTool        src/classify.ts          policy + HTTP + name hints, overrides file
   ├─ rules               src/rules.ts             one-snapshot bundle: settings, .mcp.json, manifest
   ├─ check-host          src/host-check.ts        warns about Codex Bots next to an Executor vault
   └─ ConnectorBackend    src/backend/*.ts         ExecutorBackend (HTTP) | FakeBackend (tests)
   │
   │ HTTP, loopback, Authorization: Bearer <key read from a file>
   │ only GET /v1/apps, GET /v1/tools, POST /v1/tools/call, POST /v1/tools/resume
   ▼
 executor serve  (127.0.0.1:4312, PGlite vault, workerd app isolates)  ──►  Gmail / Slack / …
```

**Framework-agnostic core.** `ConnectorGateway` takes:

- a backend;
- a `BotScope`;
- an audit sink;
- a `RulesGate` (the manifest);
- an `InstalledRules` checker and its server key.

It returns transport-neutral results and never reads the environment. Other surfaces can drive it directly, as long as they supply their own `InstalledRules` for their own gate. Only `cli.ts`, `config.ts` and `installed-rules.ts` are specific to the Node CLI or Claude.

**No runtime dependencies.** Node 24 runs the TypeScript directly, so the adapter needs no install, which keeps the security-sensitive process small. MCP features beyond tools are not implemented, and batch requests get `-32600`.

**Backend seam.** `ConnectorBackend` has four methods: `listApps`, `listTools`, `callTool` and `resolveApproval`. It has no management operations. `ExecutorBackend` hard-codes the four endpoints it may call, and a test fails if any other `/v1/...` path appears in the source.

### Startup (`serve`)

`serve` refuses to start (exit 2) unless all of the following hold:

1. **Bundle inputs present.** `CONNECTORS_RULES_SNAPSHOT` and `--rules-manifest` are set, and both are outside the Bot folder.
2. **Snapshot match.** The manifest is from that snapshot.
3. **Allowlist match.** The allowlist in the launch arguments matches the one the bundle was generated for.
4. **Mode match.** The manifest entry for this server key has this mode.
5. **`.mcp.json` keys and exact argv.** Exactly one entry in the Bot's `.mcp.json` launches this process: the same interpreter (by resolved path), interpreter flags, script (by resolved path), every argument verbatim, and an `env` this process got. It must sit under the key this process enforces, and every other entry that runs the adapter for this Bot (this script, or any `connectors-mcp/src/cli.ts`) under the key its own mode implies: `connectors` for interactive, `connectors-unattended` for unattended. No such entry may repeat a value flag (`--bot`, `--apps`, `--bot-dir`, `--mode`, `--server-name`), and the CLI itself refuses a repeated single-value option (parseArgs keeps the last one). Otherwise the CLI would prefix tools with, and apply the rules of, a different key than the one the adapter enforces, or run it with arguments nobody reviewed.
   The entry's `env` may set only the variables `rules` generates (`LAUNCH_ENV_KEYS`: backend, fixture, Executor URL and key-file path, audit, manifest, snapshot, owner, proposals, overrides, HMAC key file, connect URL, Claude settings). `NODE_OPTIONS`, `CONNECTORS_ALLOW_REMOTE_EXECUTOR` or a `CONNECTORS_PROTECTED_PATHS` override is refused. A preload in `NODE_OPTIONS` has already run by then, so the launcher also checks every installed entry before Claude starts it (§6, item 5).
6. **Its own Bot folder.** The session's cwd is `--bot-dir` (Claude starts stdio servers in the session's cwd, checked on 2.1.296), so another Bot's entry reached through a parent folder's `.mcp.json` serves nothing.
7. **Its own Claude config.** `CLAUDE_CONFIG_DIR` is set, and it resolves to the directory of every `--claude-settings` file. Claude passes its config dir to stdio servers (checked on 2.1.296, `npm run verify:mcp-pins`). Otherwise another Claude session in the Bot folder (T3's own `claudeAgent`, the user's T3, a terminal `claude` in auto mode) would run connectors under its own permission mode and rules, and a send could go out without a card. `serve` without `--claude-settings` is refused.
8. **Proposals file (unattended only).** Unattended mode also needs `--proposals-file`.

While it runs, the adapter watches its manifest (one `stat` per call): once the bundle is regenerated for another grant or removed (a revoke), `tools/list` shows only `connectors_status` and every call is refused as `rules_changed`, reads included.

### Call flow

1. `tools/list` builds the catalog (allowlist, management-app block, classification, overrides, ceilings, names) and caches it for 60 s. The first tool is always `connectors_status`.
2. `tools/call <name>` goes through these checks in order:
   1. **Unknown name.** The call fails with JSON-RPC `-32602`, and is still audited.
   2. **Covered by the rules.** The tool and its app must be in the manifest (reads included), and the tool may not do more now than the class it has there: what answers a card (the Bot's permission level) goes by that class. Otherwise the call fails with `rules_stale`.
   3. **Interactive, non-read.** The manifest must say `ask`, **and** the installed Claude settings must have `mcp__connectors__<tool>` (or `mcp__connectors__*`) on `permissions.ask`. The settings are re-read on every call: `.claude/settings.json`, `.claude/settings.local.json`, and any `--claude-settings` file. Otherwise the call fails with `rules_stale`.
   4. **Unattended (v1.1), non-read.** The call returns a `proposal`. It is refused if no proposals file is set, above 64 KiB, or after 25 proposals per session.
   5. **Account pin (`slug@account`).** The pin is re-checked against a fresh listing.
   6. **The call.** `POST /v1/tools/call {app, tool, kind, input}` either completes, or returns `approval-required` (§4).
3. One audit line is written per call, including refusals. An acting (non-read) call writes an **intent** line first (`phase: "intent"`, `callId`, class, tool, input hash, the MCP client) and is refused (`audit_unavailable`, nothing sent) if that line can't be written; its **outcome** line follows under the same `callId`. Reads and refusals are written after; a failed write is counted and reported by `connectors_status` (`audit.failures`) and on stderr, never swallowed. The launcher shows a call once: an intent with no outcome stays, as `pending` ("no outcome recorded": it may have been sent).
   The log is **hash-chained** per adapter process: each line carries `seg` (that process's random segment), `seq` (0, 1, 2… in it) and `prev` (the SHA-256 of the segment's previous line; null for its first). Adapters share the file with no lock, so each chains only its own lines. Every launcher `ensure` records each segment's latest head (`<state>/control/audit-heads.json`; on revoke they follow the archive), and `GET …/audit` verifies the whole file against the chain and those heads (`chain.status`: `verified`, `altered` with what broke, `unchained` for lines from before chaining). The activity page shows "Verified: no recorded line was changed" or "Log altered". Heads are also recorded each time the log is read (after the check), so lines logged since the last `ensure` can't be cut unnoticed once the log was viewed. The launcher and the CLI beside it (`openbots executor setup`, `off`, `start`) both write the heads: each write holds `<state>/control/audit-heads.lock` while it reads, merges and writes the file (the audits are read before it), a head only moves forward, and a segment recorded for an archive never gets a live head again, so a revoke racing another process's record neither loses the archive's heads nor leaves a stale head that would show the Bot's next log as altered (`test/auditHeadsWriters.test.mjs`). This catches edits by an agent or by accident, not by a process of the same Unix user, which could rewrite the log and the heads alike.

---

## 2. Configuration

Options win over environment variables.

The Executor key is read only from a file that holds nothing but the key. Executor's `keys.json` is refused, because it also holds the vault encryption key. A key passed as a value is rejected and not echoed.

| Option | Env | Notes |
|---|---|---|
| `--bot <id>` | `CONNECTORS_BOT_ID` | Required. `[a-z0-9][a-z0-9_-]{0,63}` |
| `--apps <list>` | `CONNECTORS_APPS` | Comma-separated `slug[@accountId][:classes]`. Classes are `+`-joined (`gmail:read+write+outbound`), or bare class names after an entry (`gmail:read,write,outbound`). No classes means read-only. `financial` is never implied. Empty means no app tools. No wildcards. |
| `--bot-dir <path>` | `CONNECTORS_BOT_DIR` | Default is the cwd. Secret, policy and log paths inside it are refused (symlinks resolved). |
| `--mode` | `CONNECTORS_MODE` | Set by the generated entry: `interactive`, or `unattended` (v1.1). |
| `--executor-url` | `CONNECTORS_EXECUTOR_URL` | Default `http://127.0.0.1:4312`. Loopback only, unless `--allow-remote-executor` plus https. |
| `--executor-key-file` | `CONNECTORS_EXECUTOR_KEY_FILE` | Required. Raw key only, mode 0600, outside the Bot folder. |
| `--executor-data-dir` | `CONNECTORS_EXECUTOR_DATA_DIR` | Default `~/.executor`. Always denied to the agent, for read and edit. |
| `--audit-file` | `CONNECTORS_AUDIT_FILE` | Required for `serve` and `rules`. Outside the Bot folder. Opened `O_APPEND`, `O_NOFOLLOW`, mode 0600. |
| `--audit-hmac-key-file` | `CONNECTORS_AUDIT_HMAC_KEY_FILE` | Optional, 32 bytes or more. Hashes become `hmac-sha256:`. |
| `--proposals-file` | `CONNECTORS_PROPOSALS_FILE` | Required for unattended `serve`. Outside the Bot folder, `O_NOFOLLOW`, mode 0600. |
| `--overrides` | `CONNECTORS_OVERRIDES_FILE` | Classification overrides (§3). Outside the Bot folder. |
| `--rules-manifest` | `CONNECTORS_RULES_MANIFEST` | Required for `serve`: the bundle's `manifest.json`. Outside the Bot folder. |
| — | `CONNECTORS_RULES_SNAPSHOT` | Required for `serve`. Set by the generated `.mcp.json`. |
| `--claude-settings <file>` | `CONNECTORS_CLAUDE_SETTINGS` (`:`-separated) | Extra Claude settings files whose `permissions.ask` counts, for example the Bot provider instance's user settings. Repeatable. Passed through into the generated launch config. |
| `--out <dir>` | — | `rules`: the bundle directory, outside the Bot folder. |
| `--with-unattended` | — | `rules`: also emit the `connectors-unattended` entry (v1.1, off by default). |
| `--server-name` | `CONNECTORS_SERVER_NAME` | Base key, default `connectors`. |
| `--connect-url`, `--protect`, `--owner`, `--timeout-ms` | … | Status links, extra read-denied paths, Executor owner, request timeout. |
| `--backend fake --fixture f.json` | … | Tests and demos only. |
| `--codex` | — | `rules`: always refused in v1 (§5). |

Commands:

- `serve` is the default.
- `rules --out <dir>` writes the bundle and prints `{out, snapshot, files}`.
- `catalog` prints every app the user could grant (the owner's apps; the management app, apps needing its credentials and ambiguous slugs left out), each with the tool names, classes and filtering a Bot granted that app alone would get (`--bot` not needed). The launcher's `GET /v1/executor/catalog` is this.
- `status` prints JSON.
- `check-host [--executor-data-dir D] [--executor-key-file K] [--bots-root B] [--t3-settings F]` prints `{findings}` and exits 1 on any warning.
- `help`.

---

## 3. Naming, classification and ceilings

**Names.** A tool's name is `snake(<app slug>)_snake(<Executor tool name>)`, using only `[a-z0-9_]`. Executor names OpenAPI tools `<group>.<leaf>` (the first tag, then the operationId), and generated Google specs repeat the service and the group in every operationId (`users.gmailUsersMessagesSend`): read as `<group> <app words…> <group> <rest>`, the app words and the repeated group are dropped, so that is `gmail_users_messages_send`, not a cut and hashed name.

- **Length.** Names are sized so that even `mcp__connectors-unattended__<tool>` stays at 64 characters or fewer.
- **Over-long names** are truncated and given an 8-hex hash of the original identity.
- **Colliding names** all get a hash suffix.
- **Reserved prefix.** App tools cannot claim `connectors_`.

**Classes.** The primary class is the most severe tag: read < write < outbound < destructive < financial. Hints can only raise a class; only an explicit override can lower it. Words are taken from the **whole name**, all segments split on snake_case and camelCase.

| Signal | Effect |
|---|---|
| Overrides file (first match wins) | Sets the class, or `deny: true` (hidden and denied). |
| **Executor policy** | `readOnly: true` (a query) gives `read`. Anything else is a mutation (`write`). Executor's catalog convention is that mutations ask. If Executor still asks for approval on a read tool, the adapter declines (§4). |
| MCP annotations | `destructiveHint` gives `destructive`. `readOnlyHint: false` on a query gives `write`. |
| HTTP method hints | `_meta.method` POST/PUT/PATCH gives `write`. DELETE gives `destructive`. |
| Strong words anywhere in the name, queries too | outbound: send, reply, forward, publish, notify, invite, trigger, dispatch, dm, sms… destructive: delete, remove, purge, trash, revoke, merge, rollback… financial: pay, refund, payout, purchase, checkout, withdraw, buy. |
| Verb-position words (first word of the last segment) | Words that are also nouns. Outbound: email, message, comment, share, `post`+message. Destructive: drop, cancel, disable, reset, clear, close, lock. Financial: charge, transfer, order, invoice, capture. |
| Mutations only | **financial:** money nouns, and payments apps (stripe, paypal, plaid…). **outbound:** exfiltration set-ups (forwarding, delegates, permissions/acl, sharing, invites, attendees, webhooks, members, grants, tokens, visibility, deploy); public objects (comments, issues, discussions, reviews, replies, posts, releases, gists); calendar event changes; automation apps (ifttt, zapier, n8n…); messaging and code-hosting apps (gmail, slack, teams, twilio, github…), except private changes (drafts, labels, mark read, archive, modify, insert). **Settings and filters are not private.** |

Examples, all tested:

- **outbound:**
  - Gmail `forwardingAddresses.create`, `updateAutoForwarding`, `filters.create`, `delegates.create`, `updateVacation`;
  - Drive `permissions.create`;
  - Calendar `events.insert`;
  - GitHub `create_issue` and `add_issue_comment`;
  - queries named `messages_send`, `webhook.trigger` or `trigger_event`.
- **destructive:** GitHub `merge_pull_request`.
- **read:** `users.messages.get`, `listEmails`, `charges.list`.

On real Executor with the mock OpenAPI app:

| Endpoint | Class |
|---|---|
| `GET /notes` | read |
| `POST /notes` | write |
| `DELETE /notes/{id}` | destructive |
| `POST /messages/send` | outbound |

**Ceilings.**

- `--apps gmail` exposes only Gmail's read tools.
- `gmail:read+write+outbound` adds drafts and sending, but not trash.
- `stripe:read+financial` is needed for any money-moving Stripe tool.

Hidden tools are reported as `class_not_allowed:<class>` and denied. Widening a ceiling means regenerating the bundle.

Overrides (`--overrides`, kept outside the Bot folder because they can lower a class):

```json
{ "version": 1, "rules": [
  { "match": "notes/notes.search", "class": "read", "note": "POST search has no side effects" },
  { "match": "github/repos.delete", "deny": true }
] }
```

**Tools turned off** are deny rules in this file. The launcher writes one per Bot, `<state>/connectors/<botId>/overrides.json`, at every grant save and refresh, and passes it to `rules` and `serve` (`--overrides`, `CONNECTORS_OVERRIDES_FILE`). It holds a rule for each tool turned off on the app's page, for every Bot (`<state>/connectors/tools-off.json`, `PUT /v1/connectors/tools-off`), and for each in the Bot's own grant (`apps[].off`). A denied tool is filtered from the catalog (`override:deny`), so it is not listed, a call to it is `unknown_tool`, and its name is in no allow or ask rule. The class ceiling still applies on top: a tool whose class the grant leaves off is hidden either way.

Why not Executor's own switch: Executor's per-tool on/off is a scoped MCP connection (`ToolScope` `all` / `readOnly` / `selected`, `/dashboard/api/mcp/connections`, `/mcp?connection=<id>`). It only binds MCP OAuth grants on `/mcp`: the `@executor-js/authorization` policy is read by `packages/mcp-auth` alone, `/v1/tools` takes no connection (`ToolInputs.list` is `app, accounts, version, cursor, limit`), and the API key "is full access on the plain URL only; it never enters a connection" (`apps/local/server/src/implementation/mcp.ts:206`, beta.37). Bots never use `/mcp` (§5), so the switch lives in this overrides layer.

---

## 4. Approvals, and what the adapter can and cannot know

There are two gates.

1. **The CLI permission gate.** Read tools are in `permissions.allow`, and every other class is in `permissions.ask`. The CLI pauses before the MCP call leaves it. T3 turns the pause into a runtime request, and bot-web shows an approval card or a draft card. Only `runtime-request.respond` from a human UI or the launcher answers it. T3's agent-facing `t3_pending_request` (its `respond` action) cannot answer permission requests, and Bots are denied it (`T3_DENIED_TOOLS`).
2. **Executor's own policy.** When an app's policy asks, `/v1/tools/call` returns `approval-required`. The adapter resumes with `accept` only when all of these hold:
   - the manifest **and the installed settings** put the tool on the ask list;
   - the saved invocation names the same app ID and tool, with every sent argument unchanged (backend defaults are allowed);
   - for a pinned app, the pinned account matches.

   Otherwise it declines (`approval_required_ungated`, `approval_mismatch` or `account_mismatch`). The real e2e proves this: a read tool whose app policy is `always()` is declined, and the mock service never sees it.

**The adapter cannot observe the CLI gate.** A call reaching the adapter does not prove a human approved it. The adapter relies on the conditions below. Each one is either enforced here or a hard requirement on the app.

| Condition | How it holds |
|---|---|
| The installed rules put the tool on `ask` under this server's key | **Enforced on every non-read call** by reading the installed settings files by content, so the app's own merges survive. |
| The CLI registers the adapter under the key the adapter enforces | **Enforced at startup**: `.mcp.json` key/mode check. |
| The bundle in use is the one generated for this Bot and allowlist | **Enforced**: snapshot, manifest and allowlist checks. |
| Tool classes have not changed since generation | **Enforced**: tools and apps not in the manifest are refused, reads included, and so are non-read tools not on its ask list. |
| Bot threads run in T3's **Supervised** (`approval-required`) mode | **Hard requirement on the app.** `full-access` maps to `bypassPermissions`, which skips ask rules. The bots settings (the Bot provider instance's *user* settings) also set `permissions.disableBypassPermissionsMode: "disable"`, because project settings cannot set it. |
| No session-wide or permanent allows for non-read connector tools | **Hard requirement on the app.** For a non-read tool, bot-web offers **Allow once** and **Deny** only, never `acceptForSession` or `acceptAlways`. Claude evaluates deny, then ask, then allow, so the project `ask` rule should keep prompting. This is unverified for session-scoped allows, so don't rely on it. The launcher may answer such a card Allow once for the owner (`rulesAnswerer.mjs`): from a saved `destination` rule (docs/hld/saved-rules.md §5.4), or from the Bot's permission level (bot-kit `permissions`, `connectorAction`). Payments always ask. |
| The agent can't pre-approve tools itself | The rules deny `Edit(/.claude/**)`, which covers settings, skills and commands (whose `allowed-tools` frontmatter could pre-approve tools), and `Edit(/.mcp.json)`. These are also merged into the sandbox's `denyWrite`. Verify in M2 (§9). |

**Executor's approval modes.**

- **`model`** (the default): the agent answers Executor's `resume`, so it can self-approve. Never used.
- **`native`**: Executor trusts the client to have confirmed. The adapter is a stricter HTTP equivalent: it answers only for calls the manifest and the installed rules gate.
- **`browser`**: an Executor dashboard page. A possible second approval for `financial` later.

The agent never sees approval request IDs, no tool resumes approvals, and the agent has no key or network path to Executor (§5).

### Edited drafts (research 25 §5 row 7)

The owner can change a send's or a write's text on its card before allowing it. T3 answers
Claude's permission request with a decision only (its Claude adapter sends the tool's own input
back as `updatedInput`), so the edit can't ride the Allow. It goes through this adapter instead,
still ONE call:

1. bot-web shows what may be edited (bot-kit `draftEditable`): the body, and an email's subject.
   Never a destination. Not for a preview (the input was cut on the wire), a Gmail `raw` message
   (its body is inside base64 MIME), base64 file content or a joined list: those cards stay as before.
2. On Send or Allow once with an edit, bot-web first calls the launcher:
   `POST /v1/connectors/:bot/edits {tool, input, fields}` (`approve` scope, control/draftEdits.mjs).
   The launcher accepts only a write or outbound tool of the Bot's installed manifest. Each field
   must be in `EDITABLE_FIELDS` and be a string in the Bot's own call. It writes one record,
   `<state>/connectors/<bot>/edits/<sha256(bot, tool, inputHash)>.json` (0600, read- and
   write-denied to Bots, expiring in 2 minutes). `inputHash` is the SHA-256 of the canonical JSON
   of the ORIGINAL arguments. If this fails, nothing is allowed: the card shows a quiet error.
   Then bot-web answers Allow. If the Allow fails, it deletes the record again (`DELETE …/edits`).
3. The call arrives with the Bot's original arguments. For a CLI-gated interactive call, the
   gateway looks for a record keyed by (this Bot, this tool, `editInputHash(args)`):
   `<dir of the audit file>/edits/`, `FileEditStore`.
   - Found: the record is removed first (one-shot), and only its text fields are substituted.
   - Then the backend is called once with the edited arguments. Executor's own approval check
     compares against what was sent, so it still holds.
   - The intent and outcome lines carry `inputHash` (what went) and `editedFrom` (the Bot's original).
   - The tool result starts with `ownerEditNote`: the owner edited it, and this is what was sent.
     The Bot's next words then match.
   - No record, or an expired one: the original arguments, as before.
   - A record that can't be read, is for another call, or names a field that isn't editable
     refuses the call (`edit_unavailable` / `edit_mismatch`). Nothing is sent.

Claude's built-in Write card can't be edited this way. Nothing between T3's answer and the tool
can substitute its input, and a PreToolUse hook runs before the card. It keeps its card as it is.

### Routines in v1, and the unattended entry (v1.1)

**v1:** routines run in the Bot's own chats (its home chat by default, a fresh chat each run when the owner picks that, or, for a routine the Bot saved, the chat it saved it from: `t3Guard/routines.mjs`), using the interactive `connectors` entry under Supervised mode. The default bundle has no other entry.

- Reads run.
- A non-read call stops on an approval card. The launcher answers it Allow once when a saved rule or the Bot's permission level covers it (the table above). Otherwise, after the routine wait (`awayDeclineMinutes`, 10 by default), the launcher declines it and tells the run to carry on (`awayDecline.mjs`).
- Routine prompts should say so: gather and draft, and leave sends for the user to approve.

**v1.1 (opt-in, `rules --with-unattended`):** this adds a `connectors-unattended` entry, whose non-read calls return a `proposal` and never run. Its tools are on the allow list, because there is nothing to approve. It also emits `mcp.unattended.json`, which holds that entry alone.

How to use it:

- Run routines in a **routine workspace**: a sibling folder `bots/<slug>/routines/`, as its own T3 project.
  - Its `.mcp.json` is `mcp.unattended.json`, and its `.claude/settings.json` is the same `claude-settings.json`.
  - Bind the scheduled task to a thread there, so a routine cannot reach the interactive entry.
- Don't install both entries in the home thread's `.mcp.json`. The model would see every tool twice, and the allow-all key would sit next to the gated one.
- Without `--with-unattended`, the rules deny the whole `mcp__connectors-unattended` server key. If someone adds that entry by hand, it gets no tools.

Proposal shape:

```json
{ "status": "proposal", "proposalId": "prop_…", "bot": "chief", "tool": "gmail_users_messages_send", "app": "gmail",
  "appTool": "users.messages.send", "class": "outbound", "input": { … }, "inputHash": "sha256:…",
  "createdAt": "…", "expiresAt": "… (+24h)", "message": "Unattended run: this outbound action was NOT performed …" }
```

Unattended `serve` needs `--proposals-file`, and without a store the gateway refuses rather than claim a save. Inputs over 64 KiB are refused, and so are proposals after 25 per session. A proposal is replayed later in an interactive turn, where the CLI asks as usual.

---

## 5. Security model

| Threat | Mitigation |
|---|---|
| The agent answers Executor approvals itself (`model` mode) | Executor's MCP endpoint is never used. The adapter answers over HTTP, only for calls gated by the manifest and the installed rules (§4). |
| The agent calls Executor directly (curl to `127.0.0.1:4312`) | **Sandbox network rule:** `sandbox.enabled: true`, `allowUnsandboxedCommands: false`, `network.deniedDomains` (`127.0.0.1`/`localhost`/`::1`), plus `WebFetch(domain:127.0.0.1)` deny rules. MCP servers run outside the sandbox. Executor listens on loopback only and rejects requests with a browser `Origin`. This holds only while Bash runs in the sandbox; without it, see the next row and §6, item 6. |
| The agent reads the key or the vault | The key file is raw-key-only, 0600, outside the Bot folder (enforced, symlinks resolved), and never in args, `.mcp.json`, logs or results; the adapter's env carries only its path. The managed Executor reads its own keys from `<data>/keys.json` (0600, `EXECUTOR_KEY_STORAGE=file`), so no process environment holds them (`/proc/<pid>/environ`; checked on executor 2.0.0-beta.18). A data dir an earlier build made with env keys (`installation.json` `external`) keeps them, and says so in `GET /v1/executor` `problems`, `openbots executor status|start` and the readiness row (move: `executor stop`, `executor setup --data-dir <new>`, `executor start`, connect the accounts again). The rules deny `Read(//<key file>)`, `Read(//<data dir>/**)` and `Read(//<home>/.executor/**)` and also deny edits to them. **Every Read/Edit deny is emitted for each spelling of the path**, as typed and as resolved, because on some hosts `$HOME` (say `/home/u`) is a symlink to another path. Claude merges these into the sandbox's `denyRead`/`denyWrite`. **What a process can see.** A *sandboxed* shell command cannot read the key file, the data dir, `keys.json` or the control token (`denyRead`), and cannot reach loopback. An *unsandboxed* one (no working sandbox, or the sandbox opted out) runs as the user: once approved it can read every file the user can, including the key file, `keys.json` and the control token, and Executor's memory (`ptrace_scope` 0 here). The deny rules bind Claude's file tools, not it. Hence acting grants need the sandbox or an explicit opt-in (§6). Executor as its own Unix user (`openbots executor setup --external`, caveat 1) keeps its data dir out of such a command's reach; the adapter's key file is then the one shared secret. |
| A Claude session under another config runs the adapter | `serve` refuses unless `CLAUDE_CONFIG_DIR` is the config dir it was installed for (§1, Startup, item 7). |
| An edited `.mcp.json` env (`NODE_OPTIONS=--require …`) runs code while the pin still matches | Claude's `serverCommand` match ignores `env`. So every launcher `ensure` compares each Bot's entry with `installed.json` (command, args and env) and drops that Bot's pin on any difference, while staying in pin mode so nothing starts by name. `serve` also refuses env keys it never generates. Edits to `.mcp.json` are denied to the agent. |
| A remote (http) server named `connectors` | While connectors are installed, `allowedMcpServers` also lists `serverUrl` entries: T3's own `t3-code` endpoint (`http://127.0.0.1:<t3 port>/mcp`) and opted-in remote servers. Claude then matches remote servers by URL, so an impostor does not connect and `t3-code` does (checked offline on 2.1.296, `npm run verify:mcp-pins`). A `deniedMcpServers` `serverUrl: "*"` would block `t3-code` too. |
| The agent uses Executor's management app | It is always blocked (owner `executor-local`, slug `executor`, or any app that needs its provider). The backend cannot call management endpoints. |
| The agent widens its own scope or rewrites policy | The allowlist and ceilings live in `.mcp.json` args, and `serve` refuses an allowlist that differs from the bundle's. Edits are denied to `.mcp.json`, all of `.claude/**`, the bundle, audit, proposals, overrides and HMAC key. Settings are re-checked on every non-read call. |
| A mismatched `.mcp.json` (an allow-all key running the interactive adapter) | Refused at startup by the key/mode check. In v1 the unattended key is denied outright. |
| Classification drift / new tools | Tools, apps and classes not covered by the manifest are refused. Unknown MCP tools ask by default in Claude. |
| Exfiltration set-ups (forwarding, delegation, sharing, webhooks) | Classed `outbound`: they ask, and are hidden unless the ceiling includes outbound. |
| Bot A uses Bot B's apps through the adapter | One adapter per Bot entry, with its own allowlist and manifest (Bot ID checked). `slug@account` pins are checked against the listing and the pending invocation. |
| Message bodies leaking through logs | The audit holds only SHA-256 or HMAC hashes. Diagnostics never include inputs or results. |

**Caveats.**

1. **Codex and the Executor vault: connectors are Claude-only; Codex Bots run only on `codex-bots`.**
   - **The exposure.** A default Codex instance's `workspace-write` sandbox restricts writes and network, **not reads**. *Any* thread on such an instance (running as the T3 user) can read `~/.executor/**`, not just Codex Bots. With `EXECUTOR_KEY_STORAGE=file` that includes `keys.json` (the API key and the vault encryption key) and the PGlite vault: every connected account's tokens.
   - **The hardened instance** (docs/hld/codex-bots.md). `codex-bots` has its own `CODEX_HOME` whose permission profile read-denies Executor's data dir and the adapter's key file, so its sandboxed commands cannot read them. An escalated command (one the model asks to run outside the sandbox) keeps those read denies too (verify e1), and OpenBots refuses every escalation anyway. That gate lives in OpenBots, not Codex: T3's own web UI could approve one. So Codex Bots still get **no connectors** (the grant API answers 409).
   - **Decision.** When connectors (Executor) are configured on an install, connector grants go to **Claude Bots only**, and Codex Bots run only on `codex-bots`. This adapter fails closed for Codex in three ways:
     - `rules --codex` is refused;
     - a `codex-mcp-client` gets only `connectors_status`;
     - the key file must be a raw key.
   - **`connectors-mcp check-host`.** It warns when enabled Codex provider instances (a T3 settings file passed in read-only) exist next to an Executor data dir, except a hardened `codex-bots`: one whose `config.toml` selects the `openbots` profile and whose filesystem table denies the data dir and `--executor-key-file` (judged by the file, never by the name). Codex Bots (`bots/*/bot.json` or `.codex/`) warn only when no hardened instance exists. It also warns when `keys.json` is readable by the T3 user. The launcher runs it for `GET /v1/executor`.
   - **Optional hardening.** Run `executor serve` as its own Unix user, so no agent process can read its data dir. The adapter's raw key file then becomes the only shared secret.
   - **Connectors for Codex Bots** later need an upstream way to refuse escalations (T3 or Codex, docs/hld/codex-bots.md U2/U3), or Executor as its own Unix user plus a key broker (the adapter talking over a socket to a process owned by another user). Codex's read denies themselves are verified now (`verify:codex-bots-offline` r1, e1). The `codexToml` renderer is kept and tested for then.
2. **Egress that bypasses the shell sandbox.** The sandbox only covers the shell. These channels are outside it:
   - a Bot's computer, the launcher's own browser in a box (`apps/openbots/src/computer/`, docs/hld/computer-use.md), whose proxy refuses every address on this computer;
   - Claude `WebFetch` and `WebSearch`, and Codex `web_search`;
   - connector read tools whose arguments reach third parties.

   An injected agent can push data it legitimately read out through these. The key cannot leak this way for Claude Bots, because it is read-denied. To reduce the risk:
   - T3's preview browser (`mcp__t3-code__preview_*`) is denied to every Bot (`T3_BROWSER_TOOLS`, FOUNDATION §11e);
   - keep `WebFetch` on ask, or on a domain allowlist;
   - treat `WebSearch` as outbound for sensitive Bots.
3. **Cross-Bot paths through T3's own toolkit.** Every Claude thread gets `mcp__t3-code__*`, and several of those tools cross Bot boundaries:
   - `t3_thread_launch` and `create_threads` can start a thread in another Bot's project. That thread uses the other Bot's connectors, and its approval card would look like the other Bot is acting.
   - `t3_thread_send` can instruct another Bot's thread.
   - `t3_thread_read`, `t3_thread_search` and `t3_thread_list` can read other Bots' conversations.
   - `t3_project_*` manages projects.
   - `delegate_task` spawns children with the caller's tools.

   The bots settings deny all of these (`T3_DENIED_TOOLS` in `control/botsSettings.mjs`); deny wins over the SDK's `allowedTools`. `delegate_task` opens only through the T3 guard, which keeps a helper on the Bot's own instance and folder, one level deep (`t3Guard/helpers.mjs`, FOUNDATION §11m). Other same-Bot uses need an upstream per-project scope.
4. Claude project settings may be gated by workspace trust. So the bots settings (the Bot provider instance's user settings) carry `enabledMcpjsonServers` and the sandbox block, and the launcher passes that file with `--claude-settings` so its `ask` rules count (§6, item 4).
5. Account pins are a pre-call check plus a check on the pending invocation. Per-account app copies are the robust way to separate accounts.
6. `deniedDomains` matching IP literals and `::1`: no longer an assumption. Claude Code's sandboxing docs say IP literals are matched against the domain lists, and in a deny list an unbracketed IPv6 entry such as `::1` is denied under every reading. The namespace alone doesn't protect loopback: the sandbox proxy runs on the host, so `deniedDomains` is what keeps it from 127.0.0.1. See FOUNDATION §5a "Network". The bots settings also deny `0.0.0.0`, `::` and `[::]`, which reach the local host too (`LOCAL_HOSTS` in `control/botsSettings.mjs`).
7. The bundle directory is swapped by two renames. An adapter starting in that instant finds no manifest and refuses to start.

---

## 6. How the app wires a Bot (Claude)

The launcher does it (`apps/openbots/src/control/grants.mjs`, `PUT /v1/connectors/:botId/grants`); bot-web only sends the grant. One request, server-side:

1. **Checks.** A Bot folder (`<projects>/<botId>`, a plain dir with a `bot.json`) with a stored BotState on a Claude provider instance (`claude-bots`; a dev launcher also takes the fake agent): Codex Bots get 409 "Connectors need a Claude Bot for now: …". Executor set up. Classes a subset of read/write/outbound/destructive with read; financial is refused in v1. **A grant that writes, sends or deletes needs Bash in the sandbox** (required and available), or the explicit opt-in; otherwise 409 `sandbox_required`: "Without the sandbox, approving any shell command can give this Bot full access to every connected app." Read-only grants always work.
2. `rules` writes the bundle (the previous bundle is kept in memory and put back if anything up to step 3 fails; a first save that fails leaves nothing):

   ```sh
   node …/packages/connectors-mcp/src/cli.ts rules \
     --bot chief --apps gmail:read+outbound --bot-dir <projects>/chief \
     --executor-url http://127.0.0.1:4312 --executor-key-file <state>/executor/secrets/api.key --executor-data-dir <state>/executor/data \
     --audit-file <state>/connectors/chief/audit.jsonl \
     --claude-settings <state>/claude-bots/settings.json \
     --out <state>/connectors/chief/bundle
   ```

3. **The bundle is checked**: every file against `bundle.json`'s hashes, one Bot and one snapshot, and its `connectors` entry must be exactly the command line the launcher would generate (its own node, this checkout's `cli.ts`, `serve --bot <id> --apps <grant> --bot-dir <folder> --mode interactive`, the expected env, no `$`). Only that entry is written into the Bot folder's `.mcp.json` (atomic rename, never through a symlink; other servers in the file are kept, `connectors-unattended` is dropped in v1). The Bot's agent may not edit that file. Only then is `<state>/connectors/<botId>/allowlist.json` written (the grant a refresh re-applies, so a failed save is never installed later), the manifest copied to `<state>/connectors/<botId>/manifest.json` for bot-web, and `installed.json` written with the entry and snapshot. A client can no longer write the manifest or bundle files (`PUT` answers 405).
4. **The rules are global, in the bots settings**, recomputed by every `ensure` from every installed Bot (never in a Bot folder's `.claude/settings.json`, which holds only that Bot's denies on the other Bots' data and its shell `env`: `botFolderSettings.mjs`): `permissions.ask` gets each non-read tool, `permissions.allow` each read tool and `connectors_status` by exact name, and every other `mcp__connectors…` allow (a hand-added send, a wildcard, the unattended key) is dropped. Names are app-scoped, so the union is safe: where two Bots disagree, ask wins. The adapter checks the ask rules in that file (`--claude-settings`) on every non-read call. Everything else the bundle's `claude-settings.json` denies (the Executor key file and data dir, the audit, bundle and connector state, `.mcp.json` and `.claude/**` edits, loopback WebFetch, the sandbox's loopback deny) the bots settings already deny; the grant response lists any path they would not (`uncoveredDenies`, empty in the tests and the e2e).
5. **Pins: `serverCommand` and `serverUrl`.** With any Bot installed, Claude's `allowedMcpServers` also lists:
   - each installed `connectors` command line (`{ serverCommand: [command, ...args] }`). Claude 2.1.296 then starts a stdio server only when its exact command line is listed (a name-allowed stdio server with another command, and a `connectors` in a parent folder's `.mcp.json`, are refused), so the read allows can never reach an impostor `connectors`;
   - T3's own MCP endpoint, `{ serverUrl: "http://127.0.0.1:<t3 port>/mcp" }` (the port from `<state>/control/endpoints.json`, which `openbots start` writes), plus opted-in remote servers' URLs. Claude then matches remote servers by URL: `t3-code` (which T3 passes as `type: "http"`) connects, and a remote `connectors` does not. A wrong origin would block `t3-code` in every Bot session, so `ensure` reports it: when nothing is recorded (it assumes `:4773`), and when the recorded origin does not answer as T3. The control API's ensure routes check that with one unauthenticated GET of `/.well-known/t3/environment` (never an MCP initialize); other ensures reuse the last result.

   Opted-in stdio servers get their configured command lines pinned too (bots `.claude.json`, ancestor and Bot-folder `.mcp.json`). A pin covers command and args only, not `env`, so every `ensure` compares each Bot's `.mcp.json` entry with its `installed.json` (command, args **and** env) and leaves out the pin of any Bot whose entry differs, reporting it (`connectorRules.mismatched`; the Bot's apps don't start until they are saved again). While any Bot is installed, pin mode stays on even when no pin is left (`["openbots-no-stdio-server-is-pinned"]`), so nothing falls back to name matching. `npm run verify:mcp-pins` checks all of this offline against the native Claude binary (never a vendor wrapper around `claude`, which may route to Bedrock; Bedrock and Vertex forced off; a scratch config dir; a local stub instead of the Anthropic API).
6. **Without the sandbox.** The sandbox counts as on only when it is required, it is available (on Linux, bwrap and socat on the instance PATH pass the launcher's trial; on macOS, Seatbelt passes it: `sandboxSupport` in `control/sandbox.mjs`), and the bots `settings.json` keeps nothing that runs commands outside it: `sandbox.excludedCommands`, `allowUnixSockets` or `allowAllUnixSockets` (under `sandbox` or `sandbox.network`), `sandbox.enableWeakerNestedSandbox`. Those keys are the user's and are kept; while any is there, `ensure` reports it and the connector rule treats the sandbox as off (an excluded `docker` could read the key), `policy.escapes` names them, and the remedy shown is removing them. Every `ensure` pauses a Bot whose installed grant can act (write, outbound, destructive) while Bash runs unsandboxed and there is no opt-in. It gets no pin and no ask or allow rules, so a running adapter loses the ask rules its sends need, and new sessions start without its apps (`connectorRules.suspended`, overview `paused: "sandbox"`). It starts again at the next `ensure` once the sandbox is back, the opt-in is set, or its grant is saved read-only. The opt-in is `PUT /v1/bots-provider/options { unsandboxedConnectors: true, confirm: "full-access-to-every-connected-app" }`; without `confirm` the launcher answers 409 `confirm_required`. bot-web asks through its own dialog, and turning it off needs no confirm.
7. **Above an imported Bot's cap.** An imported Bot (not promoted) gets at most what its `bot.json` `requiredConnectors` asks for: a save or refresh beyond it is refused (409 `above_ceiling`), and every `ensure` holds what is *installed* to the cap as it is now (read from the installed entry's own `--apps`), so a lowered cap or a grant from before the cap is paused the same way as item 6: no pin, no rules, `paused: "above_ceiling"`, until it is saved within the cap.

**Revoke** (`DELETE /v1/connectors/:botId`, or an empty grant) removes the `.mcp.json` entry (the file when nothing else is in it), the bundle, allowlist, manifest and install record, and recomputes the rules and pins. The audit moves to `<state>/connectors-archive/<botId>/<timestamp>--<identity>.jsonl` (0600, read- and write-denied to Bots; the identity hashes the BotState's project id and creation time, since a deleted Bot's slug is reused when it is made again). `GET /v1/connectors/:botId/audit` serves the newest archive of that same Bot while it has no live audit (`archived: true`, `archivedAt`); a new Bot with the same slug starts empty, and the old archives are kept, never served. New sessions get no connectors. A session that is already running keeps its MCP process, but the adapter sees its manifest change and refuses every call from the next one (`rules_changed`); T3 restarts a session after 30 idle minutes (or a server restart), which picks up the new grant. **Connecting or disconnecting** an account regenerates every installed Bot (`POST /v1/connectors/refresh`), so a granted app gets its tools once it is connected.

**Executor** (`apps/openbots/src/control/executor.mjs`, `openbots executor …`): managed, external (a URL and a raw key file; e.g. Executor as its own Unix user) or fake (dev QA).
- **Managed.** The launcher mints `api.key` and `encryption.key` in `<state>/executor/secrets`, raw and 0600, and writes them once into a new data dir's `keys.json`. Executor reads them there (`EXECUTOR_KEY_STORAGE=file`), never from its environment. The launcher supervises `executor serve` of the pinned release on loopback (dev 4399, prod 4312) with its own restart/backoff process beside T3.
- **External.** Its URL may not be one of the user's T3 ports, nor this launcher's T3 or control API port.
- **On by default** (owner, 2026-11-09). As the launcher starts, its control API gets apps ready in the background (`executorCli.mjs` `appsStartPlan`, then `turnOnExecutor`: set up managed if nothing is, download and check the pinned release, start it), reported as `GET /v1/executor` `turnOn`. It leaves apps alone when the owner turned them off (`<control>/apps-off.json`, written by `openbots executor off` and `openbots setup --no-apps`, removed by any set up; one it can't read counts as off), when this computer can't run a managed Executor (`hostProblem`), and when the sidecar gave up after 5 quick crashes (its crash limit holds across launcher starts; `openbots executor start` or Start apps tries again). A dev launcher starts the Executor it has and never sets one up by itself. A failure is a log line and `turnOn.state: failed`, never a failed start. An external Executor that doesn't answer the start's look (a 3 s probe) is asked again 4 times over about a minute (`control/executorLookAgain.mjs`, timers only, `turnOn` stays `starting` meanwhile), then fails as before; a look again passes the turn-on a `hostProblem`, so it can never set up or start an Executor, and a person's Turn on while it waits runs at once. `openbots setup` asks nothing.

Connect and dashboard links must open Executor itself: the same scheme and port, on a loopback host. The control API fronts it: status, the grantable catalog (`connectors-mcp catalog` plus Executor's provider names and account labels), a one-use connect link (Executor's own `/account-connect/<con_…>` page, no dashboard pairing; bot-web opens it and polls), disconnect (unlink; delete the account when nothing else uses it), and a dashboard pairing link to add apps from Executor's catalog.

`mcp.json`, abbreviated (paths and switches only, never the key):

```json
{ "mcpServers": { "connectors": { "type": "stdio", "command": "/usr/bin/node",
  "args": ["…/cli.ts", "serve", "--bot", "chief", "--apps", "gmail:read+write+outbound,notes:read", "--bot-dir", "…/bots/chief", "--mode", "interactive"],
  "env": { "CONNECTORS_EXECUTOR_URL": "http://127.0.0.1:4312", "CONNECTORS_EXECUTOR_KEY_FILE": "…/executor/api.key",
           "CONNECTORS_AUDIT_FILE": "…/audit/chief.jsonl", "CONNECTORS_RULES_MANIFEST": "…/connectors/chief/manifest.json",
           "CONNECTORS_RULES_SNAPSHOT": "sha256:…", "CONNECTORS_CLAUDE_SETTINGS": "…/claude-bot/settings.json" } } } }
```

`claude-settings.json`, abbreviated:

```json
{ "permissions": {
    "allow": ["mcp__connectors__connectors_status", "mcp__connectors__gmail_users_messages_list", "…"],
    "ask":   ["mcp__connectors__gmail_users_messages_send", "mcp__connectors__gmail_users_drafts_create", "…"],
    "deny":  ["mcp__connectors-unattended", "mcp__connectors__gmail_users_messages_trash",
              "Read(//home/u/.executor/**)",
              "Read(//home/u/.open-bots/executor/api.key)",
              "Edit(/.mcp.json)", "Edit(/.claude/**)", "WebFetch(domain:127.0.0.1)", "…"] },
  "enabledMcpjsonServers": ["connectors"],
  "sandbox": { "enabled": true, "allowUnsandboxedCommands": false,
               "network": { "deniedDomains": ["127.0.0.1", "localhost", "::1"], "allowLocalBinding": false } } }
```

**Draft cards.** The manifest maps each qualified tool name to its class; it is also in `_meta["open-bots/class"]`. bot-web passes the Bot's manifest to the chat feed (`connectorCatalogFromManifest`), so the card follows connectors-mcp's own class and the label the backend's tool name. For an `outbound` approval it renders a draft: To, Subject and body from the input, with Send = accept and Discard = decline. Without the manifest (no launcher token) a name-only fallback is used that never drafts a cut or noun-named tool. For any non-read tool it sends T3 only **Allow once** or **Deny**. A clean send to the owner's own side may also offer **Always allow**, which saves a launcher `destination` rule, not a T3 grant (docs/hld/saved-rules.md §5.4). `packages/bot-kit/src/chat/catalogSync.test.ts` runs the real CLI over Executor-shaped catalogs (Gmail's 79 methods, Calendar, Slack, GitHub) and the fake Executor and checks both.

**Connect hints.** `connectors_status` reports each app as `connected`, `not_connected`, `unhealthy`, `not_installed` or `blocked`, with a hint (and `connectUrl` when set).

**Audit line** (JSONL, one per call including refusals):

```json
{"ts":"2026-10-14T12:00:00.000Z","bot":"chief","mode":"interactive","tool":"gmail_users_messages_send","app":"gmail",
 "appTool":"users.messages.send","class":"outbound","inputHash":"sha256:…","decision":"approved","result":"ok",
 "backendApproval":"accepted","durationMs":412}
```

- `decision`: `auto` (read), `approved` (gated by the manifest and installed rules), `proposed` or `refused`.
- `result`: `ok`, `tool_error`, `error`, `denied`, `proposal` or `refused`.

---

## 7. Tests

```sh
node scripts/ws.mjs test @open-bots/connectors-mcp        # 123 tests, no network
node scripts/ws.mjs typecheck @open-bots/connectors-mcp   # effect-tsgo (TypeScript 7) from the T3 workspace
```

The suite covers:

- **Classification:** naming; every-word queries, exfiltration set-ups and GitHub; overrides.
- **Catalog:** default deny, the management app, owners, account pins, ceilings, financial opt-in.
- **Gateway:**
  - a required manifest and installed rules;
  - mode match;
  - stale rules;
  - a forged allow-all entry;
  - a removed ask rule;
  - apps and tools not covered by the rules;
  - gated and ungated approvals;
  - app-ID and argument mismatch;
  - proposals: store missing, size and count caps;
  - the Codex client block;
  - HMAC hashes.
- **Audit file:** `O_NOFOLLOW`.
- **Executor client:** URL policy, raw key only, the endpoint guard, error mapping.
- **Config:**
  - the key never accepted as a value;
  - files outside the Bot folder;
  - the required manifest, snapshot and `--out`;
  - unattended needing a proposals file;
  - `--codex` refused;
  - `pathForms` with a symlinked home.
- **Rules:**
  - v1 interactive-only by default, opt-in unattended;
  - `Edit(/.claude/**)`;
  - both path spellings;
  - one snapshot, hashes, an atomic 0600 bundle.
- **MCP stdio:** `-32602` for unknown tools, batches refused.
- **The real CLI**, with the bundle installed into the Bot folder:
  - interactive calls, and opt-in unattended proposals;
  - a refusal once the ask rule is removed (app merges, `settings.local.json` and user settings honoured);
  - the unattended key launched in interactive mode;
  - a missing snapshot, a forged mode, an edited allowlist;
  - a Codex client;
  - `check-host`.

**Real integration:**

- `integration/executor-dev.sh` starts the pinned Executor (`executor-pin.json`; `EXECUTOR_VERSION` names another) on `127.0.0.1:4399`, with everything under `$DEV_ROOT` (default `~/opne-bots-dev/executor`), telemetry and update checks off. `EXECUTOR_BIN=<path>/executor` runs that release binary instead of `npx` (one the launcher installed, already patched for an old glibc: `<state>/executor/runtime/<version>-<platform>-glibc-compat/executor`). Give it its own `DEV_ROOT` (e.g. `~/opne-bots-dev/executor/dev-e2e`) when the dev launcher's managed Executor uses `~/opne-bots-dev/executor`.
- `node integration/e2e.ts` deploys two mock OpenAPI apps (`apps@0.0.1-beta.151`, `APPS_VERSION`: the framework the pinned Executor carries), runs `rules --out`, installs the bundle into the Bot folder, and drives it over stdio. It includes the installed-rules refusal and a separate `--with-unattended` bundle. Result: 23/23 on 2.0.0-beta.87 (2026-12-11) on a fresh data dir, and 23/23 on beta.54 on the data dir that was then opened under beta.87 (below); 23/23 on 2.0.0-beta.54 (2026-11-15) on a fresh data dir; before that 23/23 on 2.0.0-beta.37 (2026-11-08), on a fresh data dir and on one beta.18 wrote.

**Bumping Executor** (§9, item 7): download the release's `SHA256SUMS` and archives, check them, write the pin with `executorPinFromSums` (`apps/openbots/src/executorFetch.mjs`, sizes added from the archives), move `EXECUTOR_VERSION` (`control/executor.mjs`, a test keeps them together), diff the contracts of the routes in research 22 §2 between the two tags, and rerun the e2e above. beta.18 → beta.37: "deployment" became "version" (`App.activeVersion`, `version` on tool pages and invocations), and Executor still sends every renamed field under its old key too (`withLegacyKeys`), so both are read. Every route OpenBots calls kept its path; the rest is additive (catalog `search`/`limit`, a background `executor service`, which the managed sidecar does not use: it runs `executor serve` in the foreground). An existing data dir upgrades in place on first start (beta.18 → beta.37 tested: its apps and their tools list as before); there is no way back on that dir (beta.18 started on it stops with `StartupFailed` at `storage`), so back up `<state>/executor/data` before a bump if you may need to roll back. Executor's npm launcher (beta.37) unpacks itself in `~/.executor/v2/launcher`, so `executor-dev.sh` gives it `HOME=$DEV_ROOT/home`; the managed sidecar runs the release archive itself and never uses the npm launcher. beta.37 → beta.54 (2026-11-15): `GET /dashboard/api/catalog` answers `{ apps, feed }` since beta.44 (the array before; `catalogEntries` in `control/executorApps.mjs` reads both, and a feed Executor can't read is `feed.status: "unavailable"` where it was a 502); the bundled app framework moved from `apps@0.0.1-beta.120` to `0.0.1-beta.138`, and an app that asks for another version is built from npm, so `executor:bump` rewrites `APPS_FRAMEWORK` (`control/customApps.mjs`) from the runtime's `runtime-packages.txt`; the storage schema moved (4.0.16 → 4.0.17), again one-way. No route, CLI flag, environment variable or asset name OpenBots uses changed. Executor's release notes are its README repeated, so the facts came from its source at each tag and its `.changeset` files. `node scripts/qa/executor-shapes-real.mjs [--data <dir>]` starts the pinned runtime with its feed off and checks the shapes above, on a fresh data dir or on a copy of an older one: a data dir beta.37 wrote with three custom apps opened under beta.54 with all three listed. beta.54 → beta.87 (2026-12-11, 33 releases): every route OpenBots calls is still served (beta.87's checked-in `surface/http/local/routes.txt` lists them), and every environment variable and `serve` flag the sidecar passes is still read (`surface/config/local.txt`, `surface/cli/executor.txt`); the port default is still 4312. The shapes OpenBots reads changed only by addition: `GET /dashboard/api/overview` adds `appLinks` (the app-scoped links, which `links` has always left out: `executorShape.mjs` `overviewLinks` reads both, and the stand-in answers both) and an optional `setup`; a completed account connection may carry `check` (a warning), and a credential the app's own check refuses while it is saved is a 422 `AccountCheckRefused` (`executorSignIn.mjs` `signInFailure` maps it to `key_rejected`, the line a refused key already had); `/v1/apps/deploy` answers optional `address`, `settings`, `warnings` and `accountChanges`, and can answer 503 `AppHostUnavailable` or 429 `DeployLimitReached` for new-format apps only (OpenBots deploys today's format); the tool list, call and resume shapes are the same. The bundled app framework moved from `apps@0.0.1-beta.138` to `0.0.1-beta.151` (`APPS_FRAMEWORK`). The `.changeset` directory is gone; the release notes are now `apps/docs/reference/release.json`, and the CLI changelog says only "Beta of the Executor local runtime" for each version. `executor serve` starts a local telemetry collector, `packages/telemetry/dist/collector/executor-collector` (Rust, loopback, needs glibc 2.34; beta.54 shipped it too), and stops with `StartupFailed` at `runtime` when it can't run: on an old glibc only the compat path's copy starts (it patches every interpreter-bearing program, the same 6 in both releases), so `executor-shapes-real.mjs`, which ran the release unpatched, failed there until it installed through the launcher. Measured on Linux with glibc 2.26 through the compat glibc: `executor-shapes-real.mjs` 8/8 on a fresh data dir, and 10/10 on a copy of a data dir beta.54 wrote with two deployed apps, both listed under beta.87; the e2e above 23/23. `executor-shapes-real.mjs` now installs through the launcher's own `managedRuntime` (compat included) and takes `--port`. Not run: `custom-api-real.ts` (bot-web didn't build in that checkout, on unrelated work) and a real Connect.
- A Linux with glibc older than 2.35 needs `integration/patch-elf.mjs`, which uses a private glibc 2.36 for Executor's workerd and VCS binaries, plus `SSL_CERT_FILE` for workerd; or `EXECUTOR_BIN` pointing at a runtime the launcher patched (Executor's telemetry collector needs it too).

---

## 8. Root wiring (done in F5)

- **Overlay:** nothing to add; the root `test`/`typecheck` run this package's `node --test` and `tsc`.
- **Server-side step:** the launcher's grants (§6): `rules --out`, the checked `.mcp.json` entry, global ask/allow rules and `serverCommand` pins, revoke, refresh after account changes.
- **bot-web:** `features/connectors` (Connect apps, a Bot's Apps editor, the Apps details section with the audit, the activity log), `~/lib/connectors`; draft cards from the manifest; Allow once / Deny for non-read connector tools; Bot threads Supervised; cross-Bot T3 tools denied in the bots settings.
- **Install/doctor:** apps on by default (§ Executor, "On by default"); `openbots executor setup|start|stop|status|off` (`off` records the owner's choice); readiness row "Apps" (`executor`: configured, reachable, raw 0600 key file, key and data dir denied to Bots, `check-host` findings such as Codex next to the vault); Codex Bots get no apps (409, and bot-kit `CODEX_NO_APPS` in bot-web). Optional hardening: Executor as its own Unix user (`--external`).

## 9. Open questions

1. **Codex comes back** with which of these: Executor as its own Unix user plus a key broker, or a verified Codex `deny_read`? Who builds it?
2. ~~**Per-class "Always allow"** (`--auto app:class` plus a manifest `auto` permission): build it, or keep Allow once only?~~ Answered by the permission levels (owner, 2026-11-08; docs/design/permissions-v07.md): the launcher answers a card Allow once when the Bot's level runs its class (bot-kit `permissions` `connectorAction`). `--auto` is not built.
3. **v1.1 routine workspace:** a sibling `routines/` project, scheduled tasks bound to its thread, and memory shared through `additionalDirectories`?
4. ~~**Writing outside the Bot folder.**~~ Done: the launcher's control API writes the bundle, audit path and `.mcp.json` (§6).
5. **Verify in M2, with one real Claude turn each:**
   - ask rules prompt under Supervised mode;
   - `.mcp.json` servers load from project settings;
   - an `acceptForSession` does not suppress later asks;
   - **an agent-written skill or slash command with `allowed-tools` (or one shipped in a plugin) does not suppress connector asks.** `Edit(/.claude/**)` should stop the agent writing one in the project, and the sandbox's default `denyWrite` covers `~/.claude`. Update 2026-10-15 (FOUNDATION §11c): an explicit `ask` rule does beat a skill's `allowed-tools` (reviewer, confirmed), but a shell could still write a skill in a subfolder and use it in the same session, so Bot sessions deny the Skill tool outright;
   - the shell sandbox blocks `curl 127.0.0.1:4312` while the MCP server still reaches it.
6. **Upstream T3:** scope a thread's `t3-code` MCP credential to its own project.
7. **Executor v2 beta churn:** pin the version, and re-run the e2e on every bump.
