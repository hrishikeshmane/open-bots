# 22 — Executor's local API, end to end, for apps as OpenBots' own

Research date: 2026-10-20. Follows `03-executor-connectors.md` (first pass) and answers `docs/design/apps-v2.md` Appendix A.

> **2026-11-09:** OpenBots pins Executor 2.0.0-beta.37, not beta.18. The launcher does most of §11: its own OAuth return, the catalog on by default, icons from its own origin, the key dry run, the owner's sign-in keys, the live feed and MCP import. So the TL;DR's "today we leak Executor" line is out of date; see `docs/build/CONNECTORS.md` (bumping Executor) and `docs/dev/connectors.md`.
Sources:
- Executor v2 source, tag `executor@2.0.0-beta.18` (what we pin), compared with `executor@2.0.0-beta.25` (newest, 2026-10-18). `S` = `apps/local/server/src`, `SDK` = `packages/sdk/src`, `CAT` = `packages/catalog/src`.
- The live binary on :4412, through GET only, including its `/openapi.json`.
- The public feed `catalog.executor.sh/index.json` (1,839 apps), the source of all 503 apps that offer OAuth, and a GET of each OAuth discovery URL's public metadata (247 URLs).

Nothing was added, connected or called. Labels: **[C]** read in source or seen live, **[I]** inferred, **[E]** outside knowledge, not re-checked.

## TL;DR

- **Everything a product needs is reachable server-side with the bearer key, and nothing needs an Executor page.** `/v1/*` refuses any request with a browser `Origin` (403, `S/implementation/server.ts:256-288`). `/dashboard/api/*` accepts the bearer too, except four "a person's own decision" routes. So the launcher stays the only client, which is what we do today. [C, live]
- **OAuth can return to OpenBots.** On `POST /v1/account-connections/oauth/start` the caller picks `redirectUri`, any path. Only the dashboard and connect-link flows force Executor's `/api/oauth/callback` (`S/implementation/dashboard.ts:220`). Our sidecar sets `EXECUTOR_URL_ALLOW_LOOPBACK_HTTP=false`, so an `http://127.0.0.1` return address must also be listed in `EXECUTOR_URL_ALLOW_HTTP_ORIGINS`. [C]
- **Without a broker,** 222 of the 503 OAuth apps sign in with no client of ours, through DCR (202 of them wrap a vendor's MCP server). 226 need a client the user creates: all of Google and Microsoft, Slack, GitHub, and Notion/Linear REST. 143 of those 226 also take a token or key. [C, probed]
- **One stored Google client serves Gmail, Calendar, Drive, Docs, Sheets and the rest.** Clients are keyed by owner and authorization-server issuer, not by app (`SDK/contracts/oauth-clients.ts:6,25-27`). The sign-in must name the client (`client:{id}`); automatic mode never picks a manual one. [C]
- **Icons:** each installed app carries its own icons as `data:` URIs. Catalog icons are content-hashed and immutable on `catalog.executor.sh/icons/<hash>`. The launcher can cache them and serve them from our origin. [C, live]
- **There is a push feed:** SSE on `/dashboard/api/live/overview` (apps, links, accounts with sign-in state and health), bearer OK. It can replace our 2 s polling. [C]
- **The dashboard can't be framed** (`X-Frame-Options: DENY`, `frame-ancestors 'none'`, live). Nothing we need requires it.
- **Today we leak Executor in three places:** the connect page, the dashboard links, and raw error text. The catalog is also empty by default because one-tap setup doesn't set `EXECUTOR_CATALOG_URL`, and we drop real icons.

## 1. Auth and mounting

| Kind | Where | Rule |
|---|---|---|
| Bearer API key | `/v1/*`, `/openapi.json` | Any `Origin` header → 403. Non-GET on the managed `executor` app → 403. Scheduled-run approvals blocked (`server.ts:256-288,380`) |
| Bearer **or** paired cookie | `/dashboard/api/*`, `/api/apps*`, `/api/framework/*` | Host must be `127.0.0.1:port`, `localhost:port` or `EXECUTOR_BROWSER_ORIGIN`; `sec-fetch-site: cross-site` refused (`S/implementation/dashboard.ts:94-105`, `auth.ts:159-180`) |
| Cookie only, no `Authorization` | dashboard tool runs and their approvals, scheduled-run approvals, `/dashboard/api/mcp/approvals/:id`, `/webhook-setup/api/*` | "A person's own decisions come from their paired browser" (`dashboard.ts:75-87`) |
| Signed link (`#token=` HMAC) | `/account-connect/api/*` | What our connect link uses today (`S/implementation/account-connections.ts:51-82`) |

`/openapi.json` documents most of `/v1`. It omits the catalog, imports, OAuth clients, connection create/start/complete, `tools/call`/`resume` and the live streams. The SDK contracts are the full list. [C]

## 2. Capability → route (beta.18; ✓ = our launcher or connectors-mcp calls it today)

| Capability | Route | Request → response (key fields) | ✓ |
|---|---|---|---|
| Catalog list | `GET /dashboard/api/catalog` | → `[{id, package, name, description, auth[{method, kind: secrets\|oauth2, label?}], category?, icons[{src (absolute), mimeType?, theme?}]}]`, feed order, no paging, no search (`S/contracts/dashboard.ts:697-701`) | ✓ |
| Catalog install | `POST /dashboard/api/catalog/import` | `{entry, name}` → deployed `App`; `copiedFrom.name = @executor.sh/<id>`; `AppNameTaken` 409, `CatalogImportFailed` 422 | ✓ |
| Add from URL (MCP only) | `POST /dashboard/api/apps/import` | `{source:{kind:"mcp", name, url}}` → `App`. The probe is part of the import: `CatalogImportFailed{code: agent_setup_required\|mcp_probe\|mcp_timeout\|mcp_url\|destination_blocked…, reason, detection?, recovery?}` (`CAT/contracts/imports.ts:19-23`, `catalog.ts:78-106`) | ✓ |
| Add OpenAPI / GraphQL | `POST /v1/apps/deploy` or `POST /v1/apps` | `{owner, name, files}`. We write the source, a ~20-line `index.ts` over `apps/openapi` (`liveOpenapiRouter`) or `apps/graphql` (`graphqlRouter`), plus `package.json` | — |
| List apps | `GET /v1/apps?owner=local` | `App{id, slug, name, activeDeployment\|null, copiedFrom, requirements{accounts{<slot>{scope, provider, definition{name, auth, hosts}, cardinality: one\|many, health}}, icons}}`. No status field | ✓ |
| Overview (one call) | `GET /dashboard/api/overview` | `{apps, links[{app, account}], accounts[Account + providerName, providerUrl, signIn{state: saved\|reconnect\|unavailable}, health?]}` | — |
| Remove app | `DELETE /v1/apps/:app` (or `/dashboard/api/apps/:app`) | idempotent; keeps accounts | ✓ |
| Rename app | `PATCH /v1/apps/:app/name` | `{name}` | — |
| Accounts | `GET /v1/accounts?owner=local[&provider]`; `GET\|PATCH\|DELETE /v1/accounts/:id` | `Account{id, provider, method, label, description, createdAt}`; PATCH `{label?, description?}`; DELETE revokes (RFC 7009) when it can | ✓ list, delete |
| Revocation kind | `GET /v1/accounts/:id/revocation` | `{revocation: automatic\|manual}` | ✓ |
| Sign-in state | `GET /v1/accounts/:id/sign-in` | `{state: saved, reconnectAt}\|{state: reconnect\|unavailable}` | — |
| Health | `GET /v1/account-health?links=<json [{account, app}]>`; `GET\|POST /v1/accounts/:id/health` | `{apps[{app, checkable, check{status: healthy\|credentials_rejected\|forbidden\|upstream_unavailable\|check_failed, checkedAt}}]}` | — |
| Requirement's accounts | `GET /dashboard/api/apps/:app/accounts/{app\|user}/:req` | `{provider, cardinality, accounts[{account, linked}]}`: other accounts of the same provider | — |
| Link / unlink | `PUT\|DELETE /dashboard/api/apps/:app/accounts/{scope}/:req/:account` | "one" replaces, "many" adds | ✓ unlink |
| Connection | `POST /v1/account-connections`; `GET /:id`; `POST /:id/cancel` | `{owner, target{app, requirement, scope?}, account?}` (`account` = reconnect that account) → `{id, provider, expiresAt (30 min), state: pending\|completed{account}\|expired\|cancelled}` | ✓ get, cancel |
| OAuth options | `POST /v1/account-connections/oauth/setup` | `{owner, provider, method, redirectUri?}` → `{mode: automatic\|client-required, issuer, scopes, tokenEndpointAuthMethod?}` | — |
| OAuth start | `POST /v1/account-connections/oauth/start` | `{connection, method, label?, redirectUri, client?: {id}\|{clientId, clientSecret?, save?}\|{automatic:true}}` → `{status: redirect, authorizationUrl, redirectUri, expiresAt (≤10 min, SDK/implementation/oauth.ts:1689), oauthClient?}` or `{status: completed, account}` | — |
| OAuth complete | `POST /v1/account-connections/oauth/complete` (`/oauth/find` if context was lost) | `{connection, callbackUrl}` → `Account`, linked automatically | — |
| Key / credentials form | `POST /v1/account-connections/submit` | `{connection, method, label?, fields}` → `Account`; dry run `POST /v1/apps/:app/credential-checks {provider, method, fields}` | — |
| OAuth clients | `GET\|POST /v1/oauth-clients`, `GET\|PATCH\|DELETE /:id`, `GET /v1/oauth-client-issuers?provider=` | `{owner, issuer, clientId, clientSecret?}` → `{id: oac_…, issuer, clientId, source: manual\|registered, hasSecret}`. Live: Gmail → `https://accounts.google.com` | — |
| Signed connect link | `POST /account-connect/api/apps/:app/accounts/{scope}/:req/connections` | → `{connection, url: <executor>/account-connect/<id>#token=…}` (Executor's page) | ✓ (to drop) |
| Live feed | `GET /dashboard/api/live/{overview, apps/:app, accounts/:id, apps/:app/tools}` | SSE `{type: snapshot, revision, value}\|{type: failure}`, a heartbeat every 15 s, pushed on DB change (`S/implementation/dashboard.ts:354-399`) | — |
| Tools | `GET /v1/tools?app=&limit&cursor`, `/v1/tools/index`, `/v1/tools/get?app&tool` | `{deployment, accounts, items[{name, description, inputSchema, readOnly, annotations}], routers}`; never pass `accounts` | ✓ |
| Call / approve | `POST /v1/tools/call`, `POST /v1/tools/resume` | `{status: approval-required, requestId, invocation, elicitation, expiresAt (15 min)}`; resume `{requestId, response{action: accept\|decline\|cancel}}` | ✓ |
| Scoped MCP | `/dashboard/api/mcp/connections` CRUD; `/mcp?connection=` | needs MCP OAuth grants | — |
| Pairing | `POST /auth/pair` | one-use 5-min dashboard link | ✓ (to drop) |

No device code exists anywhere: provider grants are `authorization_code` and `client_credentials` only (`packages/apps/src/contracts/provider.ts:122,164`), and MCP OAuth sets `deviceAuthorization: false` (`S/implementation/mcp-oauth.ts:100`). Several accounts per provider: yes. A requirement is `cardinality: many` (Gmail is), and every connect makes a new account unless `account` is given. [C]

## 3. Catalog and "Recommended"

- Local has **no default feed** (`CAT/implementation/catalog.ts:189-194`). Our managed sidecar passes `EXECUTOR_CATALOG_URL` only after `executor setup --catalog-url`, so a one-tap user sees only our three presets. Hosted Executor hardcodes `https://catalog.executor.sh/index.json`. [C]
- The feed has **no popularity, rank or recommended field**, and v2 has no recommended set in source. The order is curated, though: its first 45 entries are a hand-picked head (Gmail, Calendar, Drive, Outlook, X, Sheets, Supabase, Notion, Slack, Airtable, Docs, …, LinkedIn), followed by a mostly A–Z tail with popular apps interleaved. Our "Recommended" should be our own list, drawn from that head and the DCR set (§4). [C]
- `category` is free text: 397 entries have none, and there are 40+ distinct values ("developer tools" 176, "artificial intelligence" 77, "email" 39 …). Chips need our own mapping. [C]
- App detail before install is only `auth[]`. Tools, scopes and hosts arrive after install: `requirements` from `GET /v1/apps`, tools from `/v1/tools`. A pre-install tool count would mean fetching `apps/<id>.json` (the README states counts in prose). [C]
- In beta.25, `CatalogIcon.theme` (light/dark) is present and the catalog is unchanged. [C]

## 4. OAuth without a broker: the answer

Executor picks a client in this order (`SDK/implementation/oauth-protocol.ts:846-858`, `oauth.ts:1341-1418`):
1. the reconnected grant's client;
2. a DCR client it registered before for the same issuer, callback, scopes and auth method;
3. **CIMD**, when the server advertises `client_id_metadata_document_supported` and `EXECUTOR_OAUTH_CLIENT_METADATA_URL` is a public https URL;
4. **DCR**, when the server advertises `registration_endpoint`;
5. otherwise `client-required`.

Local configures no first-party client, and "there is no hosted Executor OAuth broker in the local app."

**By catalog app** (all 503 OAuth-offering apps, sources classified, discovery metadata probed):

| Outcome | Apps | Examples (catalog rank) |
|---|---:|---|
| Works with no client (DCR) | 222 (202 wrap a vendor MCP) | Airtable (10), PostHog (43), 21risk, 2chat, Typeform, Canva, Neon, Sentry (MCP method), Amplitude, Contentful, Hugging Face, Brex, Rootly |
| Needs a user client, but a token/key method exists | 143 | X (5), Supabase (7), Notion (8), Slack (9), HubSpot, Gong, Asana, Pipedrive, Linear (19), GitHub (20), Jira, ClickUp, Monday, Figma, Attio, Facebook, Todoist, Discord, Dropbox |
| Needs a user client, OAuth only | 83 | Gmail (1), Google Calendar (2), Drive (3), Outlook (4), Sheets (6), Docs (11), Google (12), Tasks (18), Teams (21), Excel, Reddit, LinkedIn, Zoom |
| client_credentials (the id/secret is the credential) | 39 | Xero machine, Ramp, Greenhouse |
| Undetermined by the script | 16 | URL built at runtime; Salesforce (24) is one, and its source says it needs the org's External Client App |

Key-only apps in the head (no OAuth question): Stripe, Ashby, Firecrawl, Tavily, Exa, SerpAPI, Perplexity, Apollo, People Data Labs, Snowflake. 22 apps need no sign-in at all. 26 apps discover `accounts.google.com` and 5 `login.microsoftonline.com/common/v2.0`; neither advertises DCR or CIMD.

Vendor MCP servers outside the catalog: Notion, Linear and Atlassian (`mcp.atlassian.com/v2/mcp`, our presets) advertise DCR **and** CIMD. GitHub's (`api.githubcopilot.com/mcp`) and Slack's (`mcp.slack.com`) advertise neither. 58 of the probed servers accept CIMD. That buys nothing locally, because the metadata URL has to be public https.

**Supplying a client.** `POST /v1/oauth-clients {owner, issuer, clientId, clientSecret}` stores it encrypted. Find the issuer with `GET /v1/oauth-client-issuers?provider=<prv_…>`. Then pass `client: {id: "oac_…"}` on every `oauth/start`, or `{clientId, clientSecret, save: true}` the first time. Because clients are keyed by issuer, **one Google client covers every Google app**. Each Google app is still its own provider (different scopes give a different provider hash), so each app signs in once. The user must enable each API in their Cloud project. Google's "Testing" publishing status expires refresh tokens after about 7 days [E].

**The return address.** `oauth/start` takes any `redirectUri` that passes `parseEndpoint` (`packages/utils/src/url-policy.ts:77-89`): https anywhere, http on loopback only when `EXECUTOR_URL_ALLOW_LOOPBACK_HTTP` is true, or an origin listed in `EXECUTOR_URL_ALLOW_HTTP_ORIGINS`. It must carry no `code`, `state` or `error` (`SDK/implementation/oauth.ts:769-780`). The managed sidecar sets `ALLOW_LOOPBACK_HTTP=false` (`apps/openbots/src/control/executorSidecar.mjs`). We add bot-web's fixed origin to `ALLOW_HTTP_ORIGINS`, as `allowLocalOrigin` already does for local MCP apps. The path is ours to choose (`/apps/callback`, not `/api/oauth/callback`).

Keep the address fixed. DCR clients are registered per callback, and a user's Google client lists it exactly. Google accepts `http://localhost`/`127.0.0.1` redirects on Web clients [E, test].

## 5. Status, health and events

- Per app there is no status field. Derive one: `activeDeployment` null means not deployed. Otherwise, per requirement, a link exists → the account's `signIn.state` (`reconnect` = signed out) → `health.apps[].check.status` (`credentials_rejected`/`forbidden` = sign in again; `upstream_unavailable` = server down). `routers[].error` on `/v1/tools` means the app failed to load. [C]
- **Subscribe instead of polling:** `GET /dashboard/api/live/overview` (SSE) carries apps, links and accounts with sign-in and health. The launcher holds one stream and fans it out to bot-web. A completed connection shows up as a new link. Auth is re-checked on each frame. [C]
- App events (an app's own webhook/schedule events) reach hosts only as signed webhooks, subscribed through MCP. There is no `/v1/events` (404 live), and that's not needed for inventory. [C]

## 6. Tools, MCP and approvals

- connectors-mcp already uses the right four routes (`/v1/apps`, `/v1/tools`, `/v1/tools/call`, `/v1/tools/resume`). `/v1/tools/call` stores no approval issuer, so `/v1/tools/resume` can answer it. A dashboard-started run (issuer `dashboard`) could only be answered by cookie (`SDK/implementation/tool-approvals.ts:161-165`). **OpenBots stays the one that asks**, as long as nothing runs tools from Executor's dashboard. [C]
- Approval policy is declared in each app's source (`withApprovals`). Catalog OpenAPI apps ask for every mutation, and MCP-backed apps ask unless `readOnlyHint`. A host can't tighten or loosen it per tool; our grants layer (classes, ask rules) sits on top. [C]
- `/mcp` with the bearer key is a full admin grant. Don't hand it to agents (unchanged from 03). [C]

## 7. The dashboard

It is served at `/` on the API's origin. Every document sends `frame-ancestors 'none'` and `X-Frame-Options: DENY` "applied last" (`packages/dashboard-start/src/implementation/document.ts:20-30`, and seen live). Its cookie is SameSite=Strict. No iframe without a rewriting proxy, and no reason to build one: every screen in apps-v2 maps to a bearer route (§2). Headless driving is unnecessary. [C]

## 8. Icons

- **Installed apps:** `App.requirements.icons` holds the app's own `defineApp` icons. Catalog apps ship them as `data:image/svg+xml` (live: Gmail), at most 8 and 32 KB. They are already ours to serve. [C]
- **Catalog:** `icons[].src` is `https://catalog.executor.sh/icons/<16-hex>.{svg,png,webp}`: 2,398 unique files, `cache-control: public, max-age=31536000, immutable`, no CORS header. The launcher can fetch each on first view, keyed by hash, under `$OPEN_BOTS_CACHE_DIR/app-icons/`, and serve it from our origin with `Content-Type` from `mimeType`. SVGs go into an `<img>`, never inline, and get a `Content-Security-Policy: default-src 'none'` header. [C/I]
- **Fallback** in Executor's own UI: `https://integrations.sh/logo/<domain>` (a third-party service). We'd use our `AppTile` instead. [C]
- **Licence:** the feed's repo `UsefulSoftwareCo/integrations` is MIT [C]. The logos are the vendors' trademarks, which MIT can't license. Showing a vendor's logo next to its own name to connect it is ordinary nominative use [E]. Keep the credit in About.

## 9. Gaps, and the smallest upstream ask for each (not posted)

| Gap | Today's workaround | Smallest ask |
|---|---|---|
| No catalog without `EXECUTOR_CATALOG_URL` | set it in `managedCommand` | default local to the official feed, as hosted does |
| No probe-without-adding for a URL | import, then delete on reject | `POST /dashboard/api/apps/import/check` returning the `McpDetection` |
| Custom import is MCP only | generate an OpenAPI/GraphQL app ourselves and `POST /v1/apps/deploy` | `kind: "openapi"\|"graphql"` on `CustomAppInput` (the generators exist) |
| No rank or recommended set in the feed | our own list | an optional `featured`/`rank` in `CatalogEntry` |
| No pre-install OAuth mode (DCR vs client) | ship our classified table (§4), refresh at pin bumps | a `registration: dynamic\|manual` hint per `auth[]` entry in the feed |
| Manual client not auto-picked | pass `client:{id}` on each start | let `automatic` use the owner's single manual client for that issuer |
| Live streams and app linking only under `/dashboard/api` | call them with the bearer (works) | document them in `/openapi.json` or mirror them on `/v1` |
| No per-app status | derive it (§5) | `status` on `DashboardOverview.apps[]` |
| Health needs a links JSON | build it from the overview | `GET /v1/account-health` with no `links` = all |
| No device code | none needed (no catalog app uses it) | — |

## 10. beta.18 → beta.25

The main change is a rename from "deployment" to "version". `App.activeVersion` arrives, `activeDeployment` stays as a legacy key, and `/v1/apps/:app/version(s)` is added next to `/deployment(s)`. The dashboard renamed `deployments/:deployment` to `versions/:version`; we don't call those. The catalog, imports, OAuth, account and connection contracts are unchanged. A bump touches only `connectors-mcp/src/backend/executor.ts:139`, which reads `activeDeployment` (still sent). [C, `git diff` of the contracts]

## 11. The 8 highest-impact integration steps (ranked)

1. **Our own OAuth return page** (no Executor page, works for every OAuth app):
   - `POST /v1/account-connections {owner:"local", target{app, requirement}, account?}`
   - then `POST /v1/account-connections/oauth/setup`, to pick the popup or the Google key card;
   - then `POST /v1/account-connections/oauth/start {connection, method, redirectUri: <bot-web>/apps/callback, client?}` → popup to `authorizationUrl`;
   - the callback page posts its URL to the launcher, which calls `POST /v1/account-connections/oauth/complete {connection, callbackUrl}`;
   - sidecar env: add bot-web's origin to `EXECUTOR_URL_ALLOW_HTTP_ORIGINS`.

   This replaces `account-connect/.../connections` and `/auth/pair`.
2. **Turn the catalog on:** `EXECUTOR_CATALOG_URL=https://catalog.executor.sh/index.json` in `managedCommand`. Read it with `GET /dashboard/api/catalog` and install with `POST /dashboard/api/catalog/import`. That takes the catalog from 3 presets to 1,839 apps.
3. **Icons from our origin:**
   - a launcher route `GET /v1/executor/icons/:hash` caching the `catalog.executor.sh/icons/*` files;
   - installed apps' `requirements.icons` `data:` URIs passed through `/v1/executor/catalog`;
   - drop the `entryView` strip.
4. **API-key and credentials form:**
   - the method's `fields` JSON schema from `GET /v1/apps` `requirements.accounts[*].definition.auth[method]`;
   - a dry run with `POST /v1/apps/:app/credential-checks`;
   - save with `POST /v1/account-connections` then `POST /v1/account-connections/submit {connection, method, fields}`.

   This unlocks the 1,356 key apps and the 143 "client or key" apps without OAuth.
5. **The Google (and Microsoft) sign-in key:**
   - `GET /v1/oauth-client-issuers?provider=`;
   - `POST /v1/oauth-clients {owner:"local", issuer:"https://accounts.google.com", clientId, clientSecret}`;
   - then `client:{id}` on each start;
   - Replace/Remove via `PATCH`/`DELETE /v1/oauth-clients/:id`.

   This covers the 26 Google apps (Gmail, Calendar, Drive… ranks 1–3) with one card. Microsoft is two issuers: apps that discover `login.microsoftonline.com/common/v2.0` (Outlook, Excel, OneDrive) and apps that declare endpoints (Teams, SharePoint), whose issuer is the token URL. So the Microsoft key card saves the client under both.
6. **Live status instead of polling:** one launcher-held SSE on `GET /dashboard/api/live/overview`, fanned out to bot-web; state derived as in §5. Poll `GET /v1/account-connections/:id` only as the fallback.
7. **Accounts:**
   - Sign in again: step 1 with `account: <id>`, after `GET /v1/accounts/:id/sign-in`.
   - Rename: `PATCH /v1/accounts/:id {label}`.
   - Add another account: step 1 without `account`.
   - Disconnect: `DELETE /dashboard/api/apps/:app/accounts/{scope}/:req/:account`, then `GET /v1/accounts/:id/revocation`, then `DELETE /v1/accounts/:id`.
   - Choose accounts: `GET /dashboard/api/apps/:app/accounts/user/:req`.
8. **Add from a URL with the three kinds:**
   - MCP: `POST /dashboard/api/apps/import` (map `CatalogImportFailed.code` to §4 lines of apps-v2);
   - OpenAPI/GraphQL: our generated source through `POST /v1/apps/deploy {owner, name, files}`;
   - reject: `DELETE /v1/apps/:app`.

   Plus **plain errors**: map every `_tag`/`code` in our launcher instead of passing "Executor: <Tag>: …" through.
