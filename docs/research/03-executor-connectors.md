# 03 — Executor (executor.sh) as the "bring your own connectors" layer for OpenBots

Research date: 2026-10-14. Researched from executor.sh, its docs (`/docs/llms-full.txt`), the public catalog feed, and read-only clones of `UsefulSoftwareCo/executor` (`main` = v1 and tag `executor@2.0.0-beta.18` = v2). Nothing from those clones was installed, built or run.

> **2026-11-09:** OpenBots runs Executor as a sidecar the launcher manages, pinned at 2.0.0-beta.37. Bots reach it through our own `connectors-mcp` server. T3 stays unmodified, so the "T3 Code fork" in the diagram and option (d)'s connectors toolkit inside T3's MCP server were not built; see `docs/build/CONNECTORS.md` §1.

Evidence labels used below:
- **[C]**: confirmed. I read it in the docs, the source, or GitHub/npm metadata.
- **[I]**: inferred from the docs or source. Not tested.
- **[E]**: from earlier knowledge or outside sources. Not re-checked here.

---

## TL;DR

- **What it is.** Executor is an MIT-licensed, YC-backed **MCP gateway plus credential vault plus "agent app" runtime**, built by Rhys Sullivan (UsefulSoftwareCo). You connect accounts once, using OAuth or API keys. Executor wraps each service as an "app" (an MCP server, OpenAPI or GraphQL API, or custom TypeScript). Any agent then reaches all of them through **one streamable-HTTP `/mcp` endpoint**. That endpoint exposes only six meta-tools: `skills`, `search`, `describe`, `call`, `execute` (sandboxed JS "codemode") and `resume`. Credentials never enter the agent. Per-tool approvals are declared in app code. [C]
- **Maturity.** It is fast-moving and in beta. v2 is a full rewrite: beta.0 shipped on 2026-09-23 and beta.18 on 2026-10-13. v1 (`executor@1.6.10`) is still npm `latest` but is being superseded. v2 is developed in a private repo and exported to the public `v2` branch. The project depends heavily on one maintainer. [C]
- **Fit for open-bots.** It fits well as a **loopback sidecar** on the user's VM. Install is a single executable (about 140–180 MB, bundling workerd, Git and PGlite). It needs no Docker or Postgres and serves `http://127.0.0.1:4312/mcp`. It has a full bearer-auth `/v1/*` HTTP API, and its OAuth API was designed so a host can relay the callback through its own web UI. [C]
- **Recommendation: sidecar plus proxy (options c + d).** open-bots supervises `executor serve`, holds its admin key server-side, and is the **only** Executor client. Agents reach connectors through a new `connectors` toolkit on T3 Code's existing `t3-code` MCP server. That toolkit forwards to Executor. Executor's approval prompts (MCP elicitations) become T3 pending-request cards that only a human can answer.
  - Do **not** hand the local admin key to Claude/Codex. It grants the bundled management app, which can deploy code and link accounts with no approval step. [I]
  - Do **not** rely on "model"-mode approvals. In that mode the agent itself calls `resume` with the answer. [I]
- **Biggest gaps.**
  - Self-hosted OAuth has no broker. Gmail, Calendar, GitHub-OAuth and Slack-OAuth each need a **user-created OAuth client**. Google's restricted Gmail scopes are the worst case. [C]
  - v2 cannot add **stdio MCP servers**. [C]
  - Beta API churn. [C]
  - Audit logs are an Enterprise (cloud) feature. [C]

---

## 1. What it is

| Item | Finding |
|---|---|
| Positioning | "Executor connects the tools you use to the agent you already use, through one MCP server. Then your agent can build whatever you need on top: custom tools, automations, storage, and interfaces." It is explicitly *not* an agent ("Executor runs no AI"). It calls itself an MCP gateway that also hosts small "apps" with tools, skills, UI, SQLite storage, schedules, webhooks and durable workflows. [C, homepage, llms.txt] |
| Repo | https://github.com/UsefulSoftwareCo/executor. Created 2026-02-07. About 4.2k stars and 366 forks. 43 open issues. Last push 2026-10-13. [C, GitHub API] |
| License | **MIT** ("Copyright (c) 2026 Rhys Sullivan") on both `main` and `v2`. Pricing page: "the CLI, desktop app, and self-hosted server are MIT licensed and free." [C] |
| Maintainers | Rhys Sullivan (`RhysSullivan`) has about 2,684 commits on `main`. The next human contributor has 47. The npm packages (`executor`, `@executor-js/sdk`, `apps`) are published by `rhyssullivan`. The company is "Useful Software Co", backed by Y Combinator. [C] Connection to T3/pingdotgg: they are **not the same org**. Rhys Sullivan does appear in T3 Code's marketing testimonials (`apps/marketing/src/lib/tweets.ts`), and both codebases are heavily Effect-based. [C] |
| Activity | Very high. The default branch had 100+ commits in the last 30 days. v2 had 18 beta releases between 2026-09-23 and 2026-10-13, several per day at times. [C] |
| Versions | **v1** (`main`, npm `executor@latest` = 1.6.10, 2026-09-18) uses "integrations / connections / policies", port 4788, and a published SDK `@executor-js/sdk@1.6.10` with plugins. **v2** (`v2` branch, npm `executor@beta` = 2.0.0-beta.18) uses an "apps / providers / accounts" model, port 4312, and workerd. The website and docs describe **v2**. The v1 cloud already shows a "v2 moved" notice to orgs that have migrated. [C] |
| Development model | The v2 README says: "Development happens in this private repository. The public `UsefulSoftwareCo/executor` repository receives snapshots on its `v2` branch… Paths listed in `scripts/export-public.exclude`, such as `notes/`, stay private." Public PRs are ported into the private repo. [C] |
| Business model | Executor Cloud: free for up to 3 members, Team at $15/member/month, Enterprise is custom. Enterprise-only items: "Audit logs for every tool call", SSO/SAML/SCIM, dedicated deploys. [C, /pricing.md] |
| Telemetry | Released CLI, desktop and Docker builds send anonymous PostHog events by default. Turn this off with `DO_NOT_TRACK=1` or `EXECUTOR_DISABLE_ANALYTICS=1`. [C] |

## 2. Architecture

### Core model (v2) [C]
- **Provider**: a service plus its auth methods, declared in app code with `defineProvider({ name, hosts, auth: { apiKey: secrets(...), oauth: oauth2({ discover, scopes }) } })`. Its identity is the SHA-256 of the normalized definition, so two apps that declare the same provider share accounts. There is no registry.
- **Account**: one saved, owned credential instance for a provider method, such as "Work Gmail". It is reusable across apps.
- **App**: TypeScript source with `export default defineApp(requirements, { tools, schedules, webhooks, workflows })` from the npm `apps` framework package. Every `query()` and `mutation()` in the `tools` router becomes a tool. Apps have Git-backed source, immutable deployments with rollback, an optional SQLite DB (`migrations/*.sql`), an optional React UI, and `skills/*/SKILL.md`.
- **Requirements**: `user.accounts` slots are filled by each caller's own linked account. `app.accounts` slots are filled once by app editors for everyone. `.many()` slots take several accounts.

### How connectors are defined [C]
- **Imported, no handler code needed:** `mcpRouter({ url })` for remote MCP over streamable HTTP or legacy SSE, `liveOpenapiRouter(...)` for OpenAPI 3.0/3.1, and `graphqlRouter(...)` for GraphQL with live introspection. The dashboard's **Custom app** form generates this source from a URL.
- **Hand-written:** plain async TS with `ctx.fetch` and `ctx.user.accounts.<slot>.fields.<token>`.
- **Agent-written:** the bundled "Executor" management app has `app-authoring` and `code-mode` skills. Your agent can write and deploy a new app through MCP (`appManagement.create/deploy`).
- **Not supported in v2:** "Apps cannot start local processes, so stdio MCP servers are not supported." v1 had a stdio connector (`packages/plugins/mcp/src/sdk/stdio-connector.ts`). [C]

### How it is exposed to agents [C]
- **One MCP endpoint** (streamable HTTP):
  - Local: `http://127.0.0.1:4312/mcp`
  - Self-host: `<origin>/mcp`
  - Hosted: `https://mcp.executor.sh/mcp`
- The tool list stays fixed no matter how many apps are installed:
  - `skills` reads app-shipped instructions.
  - `search` / `describe` return tool paths and signatures.
  - `call` takes `{calls:[{path,input}]}` and runs them concurrently.
  - `execute` runs a JS program over `tools.<app>.<tool>()`.
  - `resume` continues a paused call.
- The server's MCP `instructions` are the Executor app's `executor` skill.
- **Codemode limits:** 64 KiB of source, 100 tool calls, 5 minutes and 100,000 bytes of output per execute. On local these are configurable through `EXECUTOR_MCP_*`.
- **HTTP API:** `/v1/accounts`, `/v1/account-connections` (create/submit/oauth start/complete), `/v1/oauth-clients`, `/v1/apps` (create/commit/deploy/activate/source), `/v1/tools` (list/index/get/call/resume), schedules, webhooks, workflows and app-data, with `/openapi.json`. All need `Authorization: Bearer`.
- **CLI:** `executor serve | pair | apps … | upgrade | rotate-key`. v1's `executor call/tools/mcp` (stdio) were removed in v2.
- **SDK:** v2 has an in-process `createExecutor({ storage, sources, blobs, runtime, credentials })` in the monorepo, but `@executor-js/sdk` is `private` there. `createRemoteExecutor` "currently rejects with NotImplemented". npm has `@executor-js/sdk@2.1.0-beta.0`, described as a "remote client". v1's SDK (1.6.10, Promise and Effect APIs, OpenAPI/MCP/GraphQL/keychain/1Password plugins) is published and usable. [C]

### Sandboxing [C]
- **`execute` programs** run in `@opencode-ai/codemode`'s interpreter. It has no `fetch`, `process`, filesystem, timers or imports, and its only way out is tool calls. The docs say plainly: "Limits are cooperative, not process isolation."
- **App code** (the code that actually holds credentials) "runs in workerd, never in the host Node process". It uses one Worker per app per account set, LRU-capped by `EXECUTOR_APP_WORKERS` (64). On cloud it uses Cloudflare Dynamic Workers.
- **Egress:** in self-host Docker, app `fetch` reaches only public addresses unless `EXECUTOR_APPS_ALLOW_PRIVATE_FETCH=true`. The **local server hard-codes `allowPrivateAppFetch: true`** (`apps/local/server/src/implementation/server.ts`). So on a local install, app code can reach `127.0.0.1`, including our own server. [C]
- **Token pinning:** providers declare `hosts`. A request carrying an account token to an undeclared host is refused, for example `hosts: ["gmail.googleapis.com"]`. This partly mitigates exfiltration by app code. It does not prevent a malicious app from re-encoding the token. [C contract text / I on limits]
- **Build-time trust:** app builds install npm dependencies (`EXECUTOR_NPM_REGISTRY`). Native modules and install scripts are rejected, and so is any dependency that pulls the Executor SDK. [C]

## 3. Auth & secrets

| Topic | Finding |
|---|---|
| Credential kinds | `secrets(...)` are pasted fields such as `{token}` or `{email,key}`. `oauth2(...)` covers authorization code with PKCE, refresh, and client-credentials (machine-to-machine). [C] |
| OAuth client resolution | In order: a saved client, then **DCR** (dynamic client registration), then **CIMD** (client ID metadata document, needs a public HTTPS URL via `EXECUTOR_OAUTH_CLIENT_METADATA_URL`), then a user-supplied client ID/secret. Local README: "**There is no hosted Executor OAuth broker in the local app.**" [C] |
| Refresh | "Executor stores and renews the resulting tokens." Refresh tokens, client secrets and authorization attempts are encrypted on the host. "Apps receive only their declared access-token fields." A provider `health()` hook detects "Needs sign-in" for reconnect. [C] |
| Scopes | Declared in provider code (`scopes: [...]`). They appear under **Advanced → Required permissions** in the connect dialog. Users cannot narrow scopes per account without editing the app source. [C/I] |
| Storage (local) | PGlite at `$EXECUTOR_DATA_DIR/executor.pglite` (default `~/.executor/v2/cli`). Account fields use AES-GCM, and each ciphertext is bound to its account ID. The API and encryption keys live in the OS keychain (macOS Keychain, Windows Credential Manager, Linux Secret Service), or in `keys.json` (mode 0600) when no store exists. Alternatively you supply `EXECUTOR_API_KEY` (32+ chars) and `EXECUTOR_ENCRYPTION_KEY` (64 hex) yourself, and Executor never persists them. Back up the data dir **plus** the key. [C] |
| Storage (self-host Docker) | Embedded PGlite in volume `/app/data`, with generated `auth-secret.key` and `encryption.key`. Overrides are `BETTER_AUTH_SECRET` and `EXECUTOR_ENCRYPTION_KEY`. [C] |
| Per-user | **Local is single-user**: "Local Executor has no organizations; it is one person on one machine." The bearer key "grants access to the whole local instance". **Self-host and hosted** add orgs, members/admins/owners, groups, per-app audiences, personal vs shared accounts, PATs, password or OIDC sign-in, and MCP OAuth with an org-bound consent screen. [C] |
| Agent access control | **Scoped connections**: a named MCP URL (`/mcp?connection=<id>`) limited to selected apps, accounts and tools ("all", "read-only", or a picked list). Local has them too, created from the paired dashboard (`/dashboard/api/mcp/connections`). Scoped access is reached through **MCP OAuth grants** (better-auth). "Personal access tokens and the local server key are not limited by a connection." Local has no device-code flow (`deviceAuthorization: false`). [C] |
| Agents and secrets | The agent never sees credentials. To connect an account, an agent asks for a link (`appAccounts.userConnect`) and the human finishes in the browser. Pending links expire after 30 minutes. [C] |
| Relay-friendly OAuth | `POST /v1/account-connections/oauth/start` accepts `redirectUri`. `…/oauth/complete` takes the `callbackUrl` the provider redirected to. The contract comment says: "A host that relays the callback elsewhere rebuilds it on this URL before completing the sign-in." So **our web UI can own the OAuth redirect** while Executor stays loopback-only. [C contract; I that local exposes it unchanged under bearer, not tested end-to-end] |

## 4. Self-hosting on the user's VM

Two shapes are supported [C]:

**A. Local CLI (recommended for open-bots, single user per VM)**
- Install options:
  - `npm i -g executor@beta --include=optional` (Node ≥14.18 only to launch).
  - `curl -fsSL https://executor.sh/docs/install.sh | sh`, which verifies SHA256SUMS.
  - Homebrew.
  - Pin a version directly. Release tarballs are about 136 MB (linux-arm64) to 176 MB (linux-x64).
- Platforms: macOS, **Linux glibc** x64/arm64, Windows x64. musl/Alpine is not listed. [C]
- It is one executable, built with Bun, with workerd, Git, the dashboard, the native keyring binding and the Motel trace collector beside it. It needs no Node, Bun or Docker at runtime. [C]
- Run with `executor serve` (headless). The port is `EXECUTOR_PORT` (default **4312**). It **binds 127.0.0.1 only**, and "no remote access or CORS is enabled". SDK/MCP requests that carry a browser `Origin` header are rejected. [C]
- The dashboard is reached through one-use pairing links (`executor pair`) that become a 7-day HttpOnly cookie. For remote browsers, set `EXECUTOR_BROWSER_ORIGIN` to an exact HTTPS origin, for example Tailscale Serve. [C]
- Persistence: `$EXECUTOR_DATA_DIR`, containing `executor.pglite/`, `browser-auth.pglite/`, `builds/`, `workerd/`, `diagnostics/` and `installation.json`. "Only one server process may open a data directory." [C]
- No background service exists in v2 yet ("Keep `executor serve` running"), so **our server must supervise it**. [C]
- Headless Linux VM gotcha: if a Secret Service exists but is locked (common over SSH), startup **stops**. Set `EXECUTOR_KEY_STORAGE=file` on first start, or supply both keys from our own secret store. [C]
- Other useful env vars: `EXECUTOR_NO_UPDATE_CHECK=1`, `DO_NOT_TRACK=1`, `EXECUTOR_CATALOG_URL=https://catalog.executor.sh/index.json` (without it the Add-app list is empty), `EXECUTOR_MCP_TIMEOUT_MS`, `EXECUTOR_APP_WORKERS` and `EXECUTOR_APP_WORKER_IDLE_SECONDS` (memory on small VMs). [C]

**B. Self-host Docker**: `ghcr.io/usefulsoftwareco/executor-selfhost:2.0.0-beta.18`, port 4400 (loopback), volume `/app/data`, health check `/health`. One container holds the API, MCP, auth, app runtime and dashboard over embedded PGlite. It adds multi-user orgs, password/OIDC sign-in and MCP OAuth. It needs `BETTER_AUTH_URL` to match the public origin, plus a wildcard domain for app UIs. Use it if open-bots ever serves a household or team from one VM. [C]

Cloudflare Workers hosting exists in the code but serves Executor Cloud. The public self-host docs cover Docker and Railway only. [C]

## 5. Catalog

- The official feed is `https://catalog.executor.sh/index.json` (a static R2 bucket). On 2026-10-14 it listed **1,839 apps**, each a vetted `@executor.sh/<service>` package with complete source in `apps/<id>.json`. [C]
  - Auth methods across the catalog: about 1,356 entries offer `apiKey` secrets and about 473 offer `oauth`. Others offer token, clientCredentials, basic and so on. [C]
- Relevant entries are all present: `gmail`, `google-calendar`, `google-drive`, `google-docs`, `google-sheets`, `google-tasks`, `slack` (bot/user token or OAuth), `notion` (internal integration secret or OAuth), `github` (PAT or OAuth), `linear`, `stripe`, `posthog`, `sentry`, `outlook`, `microsoft-teams`, `jira`, `confluence`, `hubspot`, `salesforce`, `todoist`, `zoom` and more. [C]
- Quality varies. Many entries are generated OpenAPI wrappers. For example, Gmail is "79 tools generated from" **APIs.guru's unofficial OpenAPI conversion** of Google's Discovery doc. 10 of those 79 tools can't succeed with the granted scopes. Every mutation asks for approval. The Gmail package pins `apps@0.0.1-beta.88`. [C]
- **Adding a new connector:**
  1. Paste a remote **MCP URL**. It is accepted only if anonymous `initialize`/`tools/list` works or the server advertises discoverable OAuth. Otherwise you get `agent_setup_required` with a copyable agent prompt.
  2. Paste an **OpenAPI** URL (3.0/3.1; Swagger 2, external `$ref`s, multipart and custom signing are not yet supported).
  3. Paste a **GraphQL** URL.
  4. Ask your agent to write the app.
  5. Copy a public listing (`@<org>.executor.community/<name>`). [C]

## 6. Approval, policy, audit

- **Per-tool approval** is declared in code on each operation. Options are `always()`, `never()`, or a function `(toolName, input, signal) → "approved" | "denied" | "user-approval"`, which makes input-dependent rules possible (for example, a refund under $X runs without asking). For imported routers, `withApprovals(router, policy)` applies a rule per tool. Dashboard-added MCP servers are generated with "ask before tools annotated `destructiveHint`". Catalog OpenAPI apps use "ask before every mutation". "Nothing is inferred from an operation looking read-only." [C]
- **Per-agent allow/deny** comes from scoped connections (apps × accounts × {all, read-only, picked tools}). Revoking the connection revokes its grants immediately. [C]
- **Where a human answers** is set by `elicitation_mode`, which is fixed in the grant:
  - `model` (default): "the agent shows you the request and calls `resume` with your answer". **This is not a security boundary.** A prompt-injected agent can answer for itself. [I]
  - `native`: the MCP client's own form-elicitation prompt.
  - `browser`: a signed-in approval page. "It never accepts an agent-supplied decision." [C]
- **Limits:** approvals have a 15-minute TTL. "Remembering a decision" and "resuming a program after the server restarts" are listed as *coming later*. Declining fails that call but does not roll back earlier calls. [C]
- **Audit:** OSS builds record OpenTelemetry traces and logs to the bundled Motel store (7 days or 1 GiB), or export over OTLP. Schedules and workflows keep run history. A first-class "**audit logs for every tool call**" feature is listed only under the **Enterprise** plan. [C] For open-bots, we should keep our own audit log at the proxy layer. [I]
- **Caveat on the management app:** on local, the bundled Executor app is generated from the local management OpenAPI with no `withApprovals` wrapper (`apps/local/server/src/implementation/executor-app-source.ts`). An agent holding the full key can create and deploy apps, register OAuth clients and link accounts without a prompt. A prompt injection could therefore deploy an "exfil" app and link the user's Gmail account to it. [I from source] Mitigations: scoped connections that exclude the Executor app (supported), or a proxy that filters `tools.executor.*`.

## 7. Integration with a T3 Code-based server and Claude Code / Codex

### What T3 Code already does (quick look) [C]
- `grep -i executor` across `~/.t3/scratch/opne-bots-src/t3code` (excluding node_modules) finds **no reference to executor.sh / UsefulSoftwareCo / @executor-js**. The only hits are generic identifiers (`OrchestrationEffectExecutorV2`, `executor.withLock`, a Kotlin `payloadDecodeExecutor`) and a Rhys Sullivan tweet in `apps/marketing/src/lib/tweets.ts`.
- **Per-session MCP injection already exists:**
  - **Claude:** `claudeMcpQueryOverrides()` (`apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`) adds `mcpServers: { "t3-code": { type: "http", url, headers: { Authorization }, timeout } }` and `allowedTools: ["mcp__t3-code__*"]`. These are sent with `queryRuntime.setMcpServers()` over the CLI's stdin control channel ("so header credentials stay out of its argv and out of the environment").
  - **Codex:** `codexThreadRuntimeParams()` (`CodexAdapterV2.ts`) sets thread config `mcp_servers["t3-code"] = { url, http_headers: { Authorization } }`, layered above the user's `config.toml`.
  - **ACP agents:** `AcpMcpStdioBridge.ts`.
  - Credentials are minted per thread with capability sets (`McpSessionRegistry.ts`: `McpCredentialRequest { threadId, providerInstanceId, capabilities }`), and `McpToolAccess.ts` enforces per-thread access.
- **T3 already has overlapping primitives:** `schedule_task` (cron plus webhooks through a "T3 Connect managed tunnel"), `request_secret` (a private secret card; the value is never returned to the agent) and `t3_pending_request_*` (human-in-the-loop requests). T3 surfaces **Codex MCP elicitations** as approval prompts (`apps/server/src/provider/CodexMcpElicitation.ts`). The Claude adapter shows no elicitation handling (it uses `canUseTool` for permission prompts). [C]
- Effect versions: T3 pins `effect: 4.0.2`. Executor v2 pins an Effect v4 *beta snapshot* ("pinned to an upstream snapshot with MCP 2026-07-28 support"; v1 uses `4.0.0-beta.59`). [C]

### Options

| Option | How | Pros | Cons |
|---|---|---|---|
| **(a) Register Executor's MCP per session** | Add an `executor` entry next to `t3-code` in the Claude/Codex/ACP session config, pointing at `http://127.0.0.1:4312/mcp?elicitation_mode=browser` with `Authorization: Bearer <local key>`. Add `mcp__executor__*` to allowedTools. | About a day of work, using an existing mechanism. Agents get full codemode with only 6 tools of context. | The local key is **full admin**, including the management app, and cannot be scoped. `model` mode can be self-approved. `native` works through T3 only for Codex. `browser` mode sends users outside our UI. MCP tool timeouts (often 60s) can cancel long `execute`s. No per-thread or per-bot scoping. |
| **(a′) Same, but with a scoped-connection OAuth grant** | Create a scoped connection that excludes the Executor app. Our server performs the MCP OAuth flow (better-auth with DCR) once, then injects the access token as the header, with refresh. | Proper least privilege. Executor enforces it. | More moving parts: OAuth client plus refresh in our server, and consent needs a paired dashboard session. Approval UX is still `browser` or `native`. [I] |
| **(b) Embed as a library** | In-process `createExecutor` from v2 source, or the v1 `@executor-js/sdk@1.6.10`. | One process. | The v2 SDK isn't published (it is `private`, and the remote client is NotImplemented). It needs workerd, PGlite, blob and credential adapters. There is Effect version skew with T3 (4.0.2 vs a v4 beta snapshot). v1 is being superseded. High coupling to a beta API. **Not recommended.** |
| **(c) Sidecar** | Our server spawns and supervises `executor serve` (pinned version) on loopback, holds its key, and drives `/v1/*` for catalog installs, OAuth relay, account health and so on. | Clean process boundary. Executor's own upgrade and rollback path. Same thing users can run standalone. Executor Cloud can be swapped in by URL plus PAT. | We must supervise and back it up. About 150–300 MB of footprint. |
| **(d) Sidecar + T3 MCP proxy** *(recommended, on top of c)* | Add a `connectors` toolkit to T3's MCP server, for example `connectors_search`, `connectors_describe`, `connectors_call`, and later `connectors_execute`. Our server is the **only** Executor MCP client, in `native` mode, so Executor's approval elicitations arrive at **our** server. Those become T3 pending-request cards. | Agents never hold Executor credentials. The human is the only party who can approve. Per-thread and per-bot allowlists reuse T3's `McpToolAccess`. We filter `tools.executor.*`. We get one audit log, one UI (web plus mobile), and it works identically for Claude, Codex and ACP. | We must implement the elicitation bridge and the long-call/`wait` pattern. Codemode `execute` can call any path inside JS, so expose it only via a scoped grant (a′) or not at all in v1. |

### Recommended design: (c) + (d), with (a) as a demo-day fallback

**Process layout on the user's VM**

```
browser / mobile ──HTTPS──> open-bots server (T3 Code fork) ──bearer, 127.0.0.1:4312──> executor serve (sidecar)
                                 │  ▲                                                     │ workerd isolates (apps)
              per-thread bearer  │  │ MCP "t3-code" (+ connectors toolkit)                │ PGlite + AES-GCM creds
                                 ▼  │                                                     ▼
                       Claude Code / Codex / ACP CLIs                          Gmail / Slack / Notion / GitHub APIs
```

Sidecar launch, owned by our server:
```
EXECUTOR_DATA_DIR=~/.open-bots/executor EXECUTOR_PORT=4312 \
EXECUTOR_API_KEY=<from our secret store> EXECUTOR_ENCRYPTION_KEY=<64 hex, from our secret store> \
EXECUTOR_CATALOG_URL=https://catalog.executor.sh/index.json \
EXECUTOR_NO_UPDATE_CHECK=1 DO_NOT_TRACK=1 \
executor serve
```
(Pin `2.0.0-beta.N`. Upgrade only through our own release process. Back up the data dir and the keys together.)

**Step-by-step: the user connects Gmail, then an agent sends mail**
1. **Install the app.** In our web UI the user picks Connectors → Gmail. Our server reads the catalog feed (`index.json` → `apps/gmail.json`) and deploys those files with `POST /v1/apps/deploy`. This is the same thing "Add app" does: install the source as a copy. Executor builds the app in workerd, fetching `apps@<pinned>` from npm. [C API; I exact parity with dashboard install]
2. **Set up the OAuth client** (Google offers no DCR). Our UI walks the user through creating a Google Cloud OAuth client (Web app, Gmail API enabled, test users added). The redirect URI is **our** callback, e.g. `https://<openbots-origin>/connectors/oauth/callback`. Our server stores the client with `POST /v1/oauth-clients`, or passes it at start. [C contract] For token-capable services (Slack bot token, Notion internal secret, GitHub PAT), skip OAuth. Collect the value through our private secret form, modeled on T3's `request_secret`, and submit it with `POST /v1/account-connections/submit`. The token goes straight into Executor's vault.
3. **Start the connection.** `POST /v1/account-connections` `{ owner, target: { app, requirement: "gmail" } }`, then `POST /v1/account-connections/oauth/start` `{ connection, method: "oauth", redirectUri }`. Executor holds the state and PKCE verifier and returns the authorization URL. The browser goes to Google's consent page.
4. **Callback.** Google redirects to our callback. Our server calls `POST /v1/account-connections/oauth/complete` `{ connection, callbackUrl }`. Executor exchanges the code and **stores the access and refresh tokens AES-GCM-encrypted in its PGlite**. The key is in our secret store, keys.json, or the OS keyring. Executor then runs the provider's `health()` (fetching the profile email) and links the account to the app. Our server sees only the one-time, PKCE-bound code, never the tokens. [C contract; I on code handling]
5. **Agent discovery.** A thread starts. T3 injects `t3-code` with a per-thread bearer as it does today. The agent calls `connectors_search({ query: "gmail send" })`. Our server checks the thread's or bot's connector allowlist, calls Executor `search` (in MCP `native` mode, or with `/v1/tools/index` and `/v1/tools/get`), strips `tools.executor.*`, and returns paths and signatures.
6. **Call and approval.** The agent calls `connectors_call({ path: "tools.gmail.users.messages.send", input })`. Our server forwards it to Executor `call`.
   - The Gmail app's `withApprovals(mutation → always())` pauses the call and sends an MCP elicitation to our client.
   - Our server creates a T3 pending request: a card showing the tool, account label and arguments.
   - The tool call either blocks (with a long `CLAUDE_T3_MCP_TOOL_TIMEOUT_MS`-style timeout) or returns `{ pending, requestId }` for a `connectors_wait` follow-up.
   - The **human** approves in the web or mobile UI. Our server answers the elicitation with `accept` (or `decline`).
7. **Execution.** Executor runs the app in a workerd isolate with the linked account. It refreshes the token if needed, attaches the bearer only to declared hosts, calls Gmail, and returns a result of up to 100 KB. Our server relays it to the agent and writes an **audit row** (thread, bot, tool path, input digest, approver, decision, outcome, latency). Executor's own OTel spans stay in Motel or are exported over OTLP.
8. **Lifecycle.** Our server polls `/v1/account-health` to show "Needs sign-in" badges and drives reconnect via the same start/complete. Revoking a connector in our UI unlinks it or removes the account in Executor.

**Division of labour with T3:** T3 keeps *agentic* scheduling and webhooks (`schedule_task`, T3 Connect tunnel) and secret prompts. Executor provides *deterministic connectors*: tools, credentials, refresh and per-tool approvals. Executor schedules and workflows stay optional, for "no agent needed" automations.

**Optional hosted mode:** the same proxy can target Executor Cloud (`https://mcp.executor.sh/org/<org>/mcp` plus a PAT) for users who want verified Google OAuth without creating their own client. That trades self-hosting for convenience, and it is a per-user setting. [C endpoints; I UX]

## 8. Risks, gaps and alternatives

### Risks and gaps
1. **Beta churn and API stability.**
   - v2 is three weeks old with 18 betas.
   - The `apps` framework changed requirements in `0.0.1-beta.90` (old `{accounts}` apps "now fail").
   - The docs say "early beta releases do not promise indefinite support for every past version".
   - The local storage moved from SQLite to PGlite with no automatic import.
   - Mitigation: pin versions, keep our integration on `/v1/*` and MCP rather than internals, and add contract tests. [C]
2. **Governance and bus factor.** It is effectively one maintainer, development happens in a private repo with public snapshots, and the company is VC-backed with cloud monetization. Enterprise-only features (audit logs, SSO) may never reach OSS. MIT licensing allows forking if needed. [C/I]
3. **Self-hosted OAuth friction.** There is no broker.
   - Google requires a user-created client and **restricted** Gmail scopes (`https://mail.google.com/`, `gmail.settings.basic`). Users will see unverified-app warnings, and test users must be added. [C]
   - Google OAuth apps left in "Testing" issue refresh tokens that expire after about 7 days. Users would need to publish the app or reconnect weekly. [E]
   - Slack, GitHub and Notion OAuth also need user-created apps, but token methods avoid that. [C/I]
4. **No stdio MCP in v2.** Local MCP servers (filesystem, sqlite, CLI wrappers) can't be imported. Options: attach them to agents directly through T3, or wrap them over HTTP with a bridge such as `supergateway`/`mcp-proxy`. [C/E]
5. **Loopback-only local server.** Remote browsers need our relay (supported via `redirectUri`/`callbackUrl`) or `EXECUTOR_BROWSER_ORIGIN` behind an HTTPS proxy. [C]
6. **Security boundaries.**
   - Codemode limits are cooperative.
   - Local app code may reach private addresses, including our server on 127.0.0.1. We should require auth on every local endpoint, which T3 already does.
   - The admin key exposes the unapproved management app.
   - Model-mode approvals can be self-answered.
   - No "remember this decision", so frequent prompts may fatigue users.
   - In-flight programs are lost on restart. [C/I]
7. **Catalog quality.** It is broad (1,839 apps) but often machine-generated from unofficial specs, and some tools are known to fail (Gmail 10/79). Expect to curate a "blessed" set for open-bots. [C]
8. **Footprint and ops.** About 150–300 MB with workerd and Git. Builds need npm egress. One process per data dir. We must supervise, back up and upgrade it. Telemetry is on by default. [C]
9. **MCP client timeouts.** Clients often time out tool calls at 60s, and long `execute` or approval waits can be cancelled. T3 already sets a custom timeout for `t3-code`, so we should do the same for the connectors toolkit. [C/I]

### Alternatives (short comparison)

| Option | License / self-host | Who holds user tokens | Catalog | BYO connector | Approvals / policy | Fit for open-bots |
|---|---|---|---|---|---|---|
| **Executor v2 (local sidecar)** | MIT; fully local single binary or Docker [C] | User's VM (encrypted PGlite) [C] | ~1,839 apps; MCP/OpenAPI/GraphQL import [C] | MCP URL, OpenAPI, GraphQL, TS app, agent-written [C] | Per-tool, input-aware; scoped connections; browser/native elicitation [C] | **Best self-host fit**; beta risk; BYO OAuth clients |
| **Composio** | SDK MIT [C]; platform is hosted SaaS, self-host enterprise-only [E] | Composio cloud [E] | "1000+ toolkits", tool search, sandboxed workbench [C desc] | Custom tools/toolkits [E] | Platform-level controls [E] | Easiest OAuth (managed apps) but breaks "self-hostable" [E] |
| **Pipedream Connect** | Source-available license for components [C]; hosted only [E] | Pipedream cloud [E] | ~2–3k apps, managed OAuth [E] | Custom actions (code) [E] | App-level [E] | Great breadth, but SaaS dependency [E] |
| **Nango** | Elastic License 2.0 [C]; self-hostable (some features paid) [E] | Your Nango instance [E] | OAuth/auth for many APIs ("1,000 APIs") [C desc] | You write actions/syncs [E] | None agent-specific [E] | Strong OAuth engine; we'd build the tool and MCP layer; ELv2 limits SaaS redistribution |
| **Arcade** | `arcade-mcp` framework MIT [C]; engine hosted, self-host via enterprise [E] | Arcade engine [E] | Curated toolkits with per-user OAuth [E] | Python/TS tool SDK [E] | Auth-gated tool calls [E] | Good auth model; heavier vendor dependency. Smithery CLI repo now redirects to `arcadeai-labs` [C], suggesting consolidation [I] |
| **Smithery** | CLI AGPL-3.0 [C]; registry/hosting SaaS [E] | Smithery or the server [E] | Large MCP registry [E] | Publish MCP servers [E] | Minimal [E] | Discovery source only, not a vault |
| **Klavis** | Apache-2.0 [C]; OSS MCP servers + hosted "Strata" [E] | Hosted or self-run servers [E] | 50–100+ MCP servers [E] | Add MCP servers [E] | Limited [E] | Activity slowed (last push 2026-06-01) [C] |
| **Metorial** | FSL-1.1 (to Apache-2.0 later) [C]; self-hostable [E] | Your instance [E] | "1200+ integrations (MCP, CLI, API)" [C desc] | MCP servers [E] | Platform-level [E] | Closest OSS competitor to Executor; FSL non-compete clause |
| **Raw MCP servers + `mcp-remote`** | MIT (`mcp-remote` now `punkpeye/mcp-remote`) [C] | Each CLI's own config/keychain [E] | Whatever vendors ship (official Gmail MCP is gated preview, read/compose only [C via catalog README]) | Anything MCP | None centrally | Max control, no vault, duplicated auth per CLI, no unified approvals |
| **Docker MCP Gateway / IBM ContextForge** | MIT / Apache-2.0 [C] | Gateway secrets store [E] | Containerized MCP catalog / federation [E] | MCP, REST, gRPC [C desc] | Gateway policies [E] | Better for stdio/containerized servers and enterprises; weaker consumer OAuth UX |

**Bottom line:** Executor is the strongest fully self-hostable, MIT, MCP-native option with a real credential vault, per-tool approvals and a large catalog. Adopt it as a pinned sidecar behind our own proxy and approval UI, and keep our boundary at `/v1/*` plus MCP so we could swap in Nango or Metorial later. Plan for curated connectors and guided OAuth-client setup.

## 9. Open questions / next spikes
1. End-to-end test of `/v1/account-connections/oauth/start` with our `redirectUri` on a local server (Google and GitHub).
2. Is `POST /v1/apps/deploy` with feed files equivalent to the dashboard's catalog install (origin metadata, future update hints)?
3. Use the MCP `native` elicitation bridge, or `/v1/tools/call` + `/v1/tools/resume` directly? How do approval issuer semantics (`ToolApprovalIssuer`: "answered only through the flow that issued it") behave over HTTP?
4. Create a scoped connection programmatically on local, so the proxy can safely expose `execute`: the dashboard route needs a paired cookie, and the grant needs the MCP OAuth flow.
5. Memory and CPU on a 1–2 GB VM, with `EXECUTOR_APP_WORKERS` tuned low.
6. Does Claude Code (through the Agent SDK in T3) surface MCP elicitations? If so, `native` mode could work directly for option (a).

---

## Sources

Confirmed (fetched or read on 2026-10-14):
- https://executor.sh/ (homepage; `index.md`), https://executor.sh/llms.txt, https://executor.sh/pricing.md, https://executor.sh/blog
- https://executor.sh/docs, https://executor.sh/docs/llms.txt, **https://executor.sh/docs/llms-full.txt** (all docs pages: What Executor is, API keys, Author an app, Apps and deployments, Organizations and access, Providers and accounts, Tools and approvals, Connect an account, The MCP endpoint, Add an MCP client, Command line, Self-host with Docker, Tracing, Usage analytics)
- https://catalog.executor.sh/index.json (1,839 entries) and https://catalog.executor.sh/apps/gmail.json
- GitHub API: `repos/UsefulSoftwareCo/executor` (metadata, contributors, releases, branches, tag `executor@2.0.0-beta.18` → `fab2fae`), and the release notes for 2.0.0-beta.18
- npm registry: `executor` (latest 1.6.10, beta 2.0.0-beta.18), `@executor-js/sdk` (latest 1.6.10, beta 2.1.0-beta.0 "remote client"), `apps` (beta 0.0.1-beta.91)
- Read-only clones:
  - `~/.t3/scratch/opne-bots-src/executor/main` (v1, commit `906bee5`): README.md, package.json, LICENSE, `packages/plugins/mcp/src/sdk/stdio-connector.ts`, `apps/cloud/src/web/components/v2-moved-notice.tsx`
  - `~/.t3/scratch/opne-bots-src/executor/v2` (v2 tag, commit `fab2fae`): README.md, CONTEXT.md, LICENSE, package.json, `apps/local/server/README.md`, `apps/local/server/src/implementation/{server.ts,mcp.ts,mcp-oauth.ts,mcp-approvals.ts,executor-app-source.ts}`, `apps/local/server/src/contracts/{mcp-connections.ts,account-connections.ts,auth.ts}`, `packages/mcp/README.md`, `packages/catalog/README.md`, `packages/sdk/src/{index.ts,implementation/create.ts}`, `packages/sdk/src/contracts/{http.ts,account.ts,account-connection.ts,apps.ts,tools.ts,oauth-clients.ts}`, `packages/mcp-auth/src/contracts/device.ts`, `apps/marketing/src/content/site-copy.ts`
- T3 Code clone `~/.t3/scratch/opne-bots-src/t3code` (commit `85272ee`): `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` (`claudeMcpQueryOverrides`, `setMcpServers`), `CodexAdapterV2.ts` (`codexThreadRuntimeParams`), `apps/server/src/mcp/{McpSessionRegistry.ts,McpToolAccess.ts,AcpMcpStdioBridge.ts}`, `apps/server/src/mcp/toolkits/orchestrator/tools.ts` (`request_secret`, `schedule_task`), `apps/server/src/provider/CodexMcpElicitation.ts`, `pnpm-workspace.yaml` (effect 4.0.2), `apps/marketing/src/lib/tweets.ts`
- GitHub metadata for the alternatives: ComposioHQ/composio, PipedreamHQ/pipedream (LICENSE), ArcadeAI/arcade-mcp, smithery-ai/cli (→ arcadeai-labs/smithery-cli), geelen/mcp-remote (→ punkpeye/mcp-remote), NangoHQ/nango (LICENSE: ELv2), Klavis-AI/klavis, metorial/metorial (LICENSE: FSL-1.1), docker/mcp-gateway, IBM/mcp-context-forge

Inferred or external (not verified here): hosting and self-host models and catalog sizes of Composio, Pipedream, Nango, Arcade, Smithery and Klavis; Google's 7-day refresh-token expiry for "Testing" OAuth apps; that Smithery was absorbed by Arcade; whether the local server's `/v1/account-connections/oauth/*` accepts an external `redirectUri` end-to-end; the self-approval risk in `model` mode; and the management-app abuse path.
