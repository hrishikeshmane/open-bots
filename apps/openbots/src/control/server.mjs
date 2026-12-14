// The launcher control API: a tiny loopback HTTP server, started by the
// supervisor, for the writes bot-web cannot do through T3 because they live
// outside project roots. Typed client: packages/bot-kit/src/control.
//
//   GET    /v1/health                                  { ok, api, launcher, t3Version, dev, t3StartedAt, stopping }
//   GET    /v1/health/challenge?nonce=N                { proof, api }: HMAC of N under the token, bound to this
//                                                     port; no bearer, no browsers (challenge.mjs: the CLI checks
//                                                     a port is this install's without sending the token)
//   GET    /v1/stream?topic=<GET path>&topic=…         SSE: the watched GETs' answers, then each change (launcherEvents.mjs)
//   GET    /v1/bots-provider                           BotsProviderInfo
//   POST   /v1/t3-guard                                one T3 tool call of a Claude Bot session, from the T3 guard's
//                                                     hook with its own token (t3Guard/api.mjs): { decision, reason, mac }
//   POST   /v1/bots-provider/ensure                    create the bots CLAUDE_CONFIG_DIR, (re)write settings.json;
//                                                     then untouched Bots' AGENTS.md brought up to date (personaRefresh.mjs)
//   PUT    /v1/bots-provider/ask-rules   {rules}       managed connector ask rules (user rules stay)
//   PUT    /v1/bots-provider/options     {sandbox?, userMcpServers?}  super-user opt-outs/opt-ins
//   GET    /v1/codex-bots                              CodexBotsInfo (docs/hld/codex-bots.md)
//   POST   /v1/codex-bots/ensure                       create CODEX_HOME, (re)write its config.toml (before the instance is registered);
//                                                     then the AGENTS.md refresh, as above; {retrySandbox:true} reruns the sandbox trial
//   GET    /v1/codex-bots/folder/:bot                  { botId, names }: what in the Bot folder Codex would load by itself
//   POST   /v1/bots/edit-check {folder,files}         may a Claude session's edit grant allow this file edit: { allowed, reason, paths }
//   GET|POST|DELETE /v1/bots/:bot/rules…, /v1/rules/claims, GET|PUT /v1/permissions   saved approval rules ("Always allow")
//                                                     and permission levels: rulesApi.mjs
//   GET|POST|PUT /v1/handoffs…                    handoffs between Bots (the ledger, the owner's taps, settings): handoffsApi.mjs
//   POST   /v1/codex-bots/call-result {callId|callIds,folder}  what a Codex Bot's call(s) did, from the rollout: a patch's files,
//                                                     a command's exit code and output's end (codexRollout.mjs codexCallResult)
//   POST   /v1/codex-bots/approval-check {callId,kind,folder,prepare?} what a Codex approval would do: { verdict, reason, paths?, sessionAllowed }
//                                                     (prepare: an accept; an allowed file change's missing folders are made, RC4-01)
//   GET    /v1/executor                                Executor status (mode, reachable, key file, protection, sidecar, findings)
//   GET    /v1/executor/catalog[?fresh=1]              grantable apps: requirements, linked accounts, tools with classes
//   POST   /v1/executor/sign-in {app,requirement,method?,account?}  sign in inside OpenBots (executorSignIn.mjs):
//                                                     { kind: redirect|completed|fields|client-required, connection, … }
//   POST   /v1/executor/sign-in/complete {callbackUrl} our return page's URL (/apps/callback) → { account, app }
//   POST   /v1/executor/sign-in/submit {connection,method,fields,check?}  a key or credentials (checked first) → { account }
//   GET|PUT|DELETE /v1/executor/sign-in-keys[/:family] the owner's Google / Microsoft sign-in key (never its secret)
//   POST   /v1/executor/accounts/:id/rename {label}
//   GET    /v1/executor/icons/:file                    an app icon from our origin (cached)
//   GET    /v1/executor/live                           SSE: apps' status as Executor pushes it, and OpenBots' own changes
//   GET    /v1/executor/connections/:id                { state: pending|completed|expired|cancelled } (completed refreshes Bots)
//   POST   /v1/executor/connections/:id/cancel
//   POST   /v1/executor/disconnect {app,requirement,account}  unlink (and delete when unused); refreshes Bots
//   POST   /v1/executor/turn-on {}                     get apps ready: set up (managed), install the pinned release and start Executor, in the background
//                                                     (`turnOn.progress`); the launcher's start runs the same step unless apps are off
//   POST   /v1/executor/remote {host}                  apps on another computer (user@host): coming soon (`{ state: "coming_soon" }`)
//   GET    /v1/executor/available                      Executor's own catalog of apps to add, each with `added`; the custom
//                                                     kinds (`custom`) and `allowLocal` (OPEN_BOTS_APPS_ALLOW_LOCAL=1)
//   POST   /v1/executor/apps {entry,name?}             add an app from that catalog (grants nothing to any Bot)
//   POST   /v1/executor/apps/custom {name,url,kind?,key?}  add a custom app from an MCP server URL or an OpenAPI spec URL,
//                                                     with its key straight into the vault (never returned or written here;
//                                                     executorApps.mjs, customApps.mjs; grants nothing)
//   POST   /v1/executor/apps/remove {id}               remove an app from Executor (its Bots lose it first; a custom app's keys go too)
//   POST   /v1/executor/held/release {slug}            a held-back slug (appQuarantine.mjs) back, once Executor no longer has that app
//   GET    /v1/connectors                              every Bot's grant and install state
//   POST   /v1/connectors/refresh {app?}               regenerate installed Bots (grants.mjs)
//   PUT    /v1/connectors/tools-off {slug,off}         an app's tools off for every Bot; its Bots regenerated
//   GET    /v1/connectors/:botId                       { allowlist, manifest, bundle: [{name,size}] }
//   DELETE /v1/connectors/:botId                       revoke: .mcp.json entry, bundle, state; rules recomputed
//   PUT    /v1/connectors/:botId/grants  {version:1,apps}  apply a grant end to end (PUT …/allowlist is the same)
//   GET    /v1/connectors/:botId/audit?limit=N         the adapter's audit lines, newest first
//   GET    /v1/connectors/:botId/allowlist|manifest    (PUT manifest / PUT bundle: 405, the launcher generates them)
//   GET|DELETE /v1/connectors/:botId/bundle/:file      raw bytes
//   POST|DELETE /v1/connectors/:botId/edits {tool,input,fields}  an owner's edit before its Allow (draftEdits.mjs)
//   GET    /v1/bots                                    { root, taken, bots: [{ botId, folder, state, problem, deleting? }], creating };
//                                                      first finishes a delete cut off after its folder went
//   GET|PUT|DELETE /v1/bots/:botId/state               BotState (<state>/bots-state/<botId>/state.json), ETag;
//                                                      PUT honours If-Match / If-None-Match: *
//   GET|POST|DELETE /v1/bots/:botId/folder             folder info / create it exclusively / delete it
//                                                      (bot.json or made here; no .git anywhere; no symlink),
//                                                      and with it the Bot's connectors, caps and state
//   DELETE /v1/bots/:botId/chats/:threadId              delete a side chat and what it left outside the folder (chatsApi.mjs)
//   POST   /v1/bots/:botId/chats/:threadId/claude-session  before a send to a Claude chat with a failed run: an empty transcript for a
//                                                     native session T3 resumes but Claude never saved, so T3 starts a fresh one (chatsApi.mjs, CP-05)
//   POST   /v1/bots/:botId/chats/capture               right before a Bot's delete: every thread of its project, kept for the
//                                                     folder delete's sweeps (chatsApi.mjs)
//   POST   /v1/drafts {text}                           "Describe a Bot": one model turn on the server's text generation
//                                                     in a throwaway chat → { reply, model } (draftsApi.mjs)
//   GET    /v1/bots/:botId/spec, GET /v1/bots/:botId/memory   bot.json and the memory files' list (a phone reads them here)
//   GET|PUT /v1/bots/:botId/memory/<path>              a memory file (MEMORY.md, USER.md, memory/**/*.md): never
//                                                      through a symlink, atomic, If-Match on its revision
//   PUT    /v1/bots/:botId/files/inbox/:name          an upload (octet-stream, 25 MB) into the Bot's inbox/, named by
//                                                     the server; GET …/files/inbox|out[/<path>] lists (one work budget,
//                                                     `truncated`; `?path=` looks files up) or downloads (an attachment,
//                                                     nosniff); DELETE …/files/inbox/:name (files.mjs)
//   GET    /v1/bots/:botId/pages, POST …/pages/:page/view   a Bot's html_render Pages and a one-page view link;
//                                                     GET /v1/page-view/<ticket> (no bearer) shows it with no network (pages.mjs)
//   GET|PUT /v1/bots/:botId/computer {enabled}        a Bot's own browser: status (the site, who holds control, signed-in
//                                                     sites, pending asks without tokens, the last steps) / On-Off (admin)
//   GET    /v1/bots/:botId/computer/frame?after=N     a ≤25 s long-poll: 200 image/jpeg (x-frame-seq/-width/-height,
//                                                     x-controller), 204 nothing newer; POST …/computer/input (Take over);
//                                                     GET …/computer/shots/:name (a chat screenshot); POST …/computer/downloads/:id/save,
//                                                     DELETE …/computer/downloads/:id (the downloads quarantine); DELETE …/computer/profile
//                                                     (Sign out of every site): computerApi.mjs
//   GET|PUT /v1/notifications                          push via ntfy: config (never the token), worker state;
//                                                      PUT patches (SSRF-checked server), the notifier reloads
//   POST   /v1/notifications/test                      one test push with the saved config (5 a minute)
//   POST   /v1/notifications/webpush/key               the Web Push (VAPID) public key, minted on first use
//   PUT    /v1/notifications/webpush/subscriptions     a browser's push subscription (allowlisted push services only)
//   DELETE /v1/notifications/webpush/subscriptions/:id revoke one device's pushes
//   POST   /v1/notifications/webpush/subscriptions/:id/test  one test push to that device (5 a minute)
//   PUT    /v1/presence {clientId,view,visible,focused,idleMs}  a tab's view (bearer, an allowed Origin, 45 s TTL):
//                                                     no push about a Bot while it is watched, no reminder once seen
//   GET|PUT /v1/limits, GET|PUT|DELETE /v1/bots/:botId/limits  the cap on automatic work (../limits/api.mjs)
//   GET|PUT /v1/routines/clock, POST /v1/routines/clock/claims[/release], PUT|DELETE /v1/routines/clock/:taskId
//                                                     routines' zones and once reminders (../limits/clock.mjs)
//   GET|PUT /v1/owner                                  the owner's name, and whether the first Bot was ever made (ownerApi.mjs)
//   GET /v1/providers/claude, POST …/install, …/sign-in, …/sign-in/code, …/sign-in/cancel
//                                                     Connect Claude: install it into <state>/cli, sign the Bots in (providerSetupApi.mjs)
//   GET    /v1/service                                 whether OpenBots starts by itself after a restart (admin; serviceApi.mjs)
//   PUT    /v1/service { on }                          Settings' switch: on or off for restarts, nothing stopped (admin)
//   POST   /v1/import/scan {}                          Bring in from Claude Code and Codex: the agent homes read once, read-only
//                                                     (importReader.mjs) → an ImportScan, never a raw file (importApi.mjs)
//   GET    /v1/import/ledger, POST /v1/import/runs {id,at,made}, DELETE /v1/import/runs/:id[/made {keys}]
//                                                     what each bring-in run made, for "already" and Undo (importApi.mjs)
//   POST   /v1/import/notes {slug,path,contents,line}, POST /v1/import/notes/remove {slug,path,integrity,line}
//                                                     a brought-in memory note written into a Bot's folder / taken back (importApi.mjs)
//   GET|POST /v1/rooms…, PUT|DELETE /v1/rooms/:room, POST|DELETE …/members    rooms (roomsApi.mjs)
//   GET    /v1/status/bots                             the status and waiting digest (statusDigest.mjs)
//   GET    /v1/events/sources, GET|PUT|DELETE /v1/bots/:botId/events…   event triggers (../events/api.mjs)
//   GET|PUT|POST|DELETE /v1/channels…                  Slack and Telegram (../channels/api.mjs)
//   POST   /v1/pairing/tickets {}                      a one-time ticket for a pairing link { ticket, expiresAt, browserId } (the
//                                                     computer's token, local only; 60 s, memory only: tickets.mjs)
//   POST   /v1/pairing/redeem {ticket}                 no bearer: the ticket, once, within its minute; a local request, an allowed
//                                                     Origin (or none), JSON. { controlToken, browser }: that browser's own token
//                                                     (browsers.mjs), never the master token; 410 ticket_used / ticket_expired, 401 bad_ticket
//   POST   /v1/browsers/upgrade {}                     the bearer is a token from before per-browser tokens: the same browser's own
//                                                     { controlToken, browser }; a local browser request; 401 upgrade_refused
//   GET|DELETE /v1/browsers, DELETE /v1/browsers/self|:id   this computer's browsers (admin, local only): list (`current`: the caller),
//                                                     Sign out others (all but the caller; ends the old shared token), this one, one
//   POST   /v1/pairing/browser-requests {}             no bearer: a browser on this computer asks to connect { id, secret, code,
//                                                     expiresAt }; a local request, an allowed Origin, JSON (pairingRequests.mjs)
//   POST   /v1/pairing/browser-requests/collect {id, secret}  no bearer: 202 waiting, or once approved { state, link } (a /pair link:
//                                                     a 2-minute server pairing and a ticket); 401 request_unknown, 410 expired, 403 declined
//   POST   /v1/pairing/browser-requests/withdraw {id, secret}  no bearer: the asker takes its own request back (the same proof
//                                                     as collect) { withdrawn }; 401 request_unknown
//   GET|DELETE /v1/pairing/browser-requests            the waiting requests (never a code) / Not now (master token, local only)
//   POST   /v1/pairing/browser-requests/approve {code} the code the asking browser shows, typed on this computer (master token, local only)
//   POST   /v1/devices/codes {label?}                  a phone claim code { code, expiresAt, link } (master token, local only)
//   POST   /v1/devices/claim {code, label}             no bearer: the code; the remote web Origin; JSON. { device, controlToken,
//                                                     server: { url, pairingCode } } (a narrowed server pairing, 2 min)
//   GET|DELETE /v1/devices, DELETE /v1/devices/:id      the phones (admin): list, Revoke all phones, Revoke
//   GET|DELETE /v1/devices/self                        this credential's scopes and device / Sign out this phone
//   POST   /v1/devices/self/renew, …/renewed           a fresh narrowed pairing and a rotated token; then the old sessions go
//   GET    /v1/remote, POST /v1/remote/check|off       remote access status, a check now, turn it off (admin)
//   GET    /v1/remote/setup                            what Tailscale still needs before remote access can be on (admin; read-only)
//   POST   /v1/remote/on {}                            turn it on: the CLI's own flow in the background, `turnOn` in GET /v1/remote
//                                                     (master token, local only: ../remote/turnOn.mjs)
//
// Security: bound to 127.0.0.1 only; loopback peers only; Host must be this
// loopback address (DNS rebinding); every request but a CORS preflight, the
// challenge, a phone's claim, a pairing ticket's redeem, a browser's request to connect (and its collect) and a Page's view link
// needs `Authorization: Bearer <token>`: the computer's master token (CLI and scripts), a browser's own
// (browsers.mjs, bound to its Origin) or a phone's (devices.mjs). Wrong bearers are rate-limited per
// credential (bearerLimit.mjs). CORS answers only bot-web origins the
// launcher registered (`start`, `pair --web-port`). Remote access (docs/hld/phone-loop.md §7.5):
// while remote.json is on, the remote launcher Host and exactly one remote web Origin (from
// remote.json, never a request) are honoured too; a remote request (../remote/requests.mjs)
// needs the owner's tailnet login (absent fails closed), never takes the master token (403
// `local_only`) and only a device token bound to its Origin (devices.mjs), whose scopes every
// route checks (scopes.mjs; fail closed for a route with none). One origin (the router):
// the app's calls here are same-origin, and a browser sends no Origin on a same-origin GET; there,
// and only there, the browser's own `Sec-Fetch-Site: same-origin` on the remote name stands for
// that origin (`sameOriginRead`). Writes go only inside the
// managed roots (fsguard: validated segments, no symlinks, atomic renames). In
// the projects dir it only creates a Bot folder (exclusively) and deletes one on request
// (bots.mjs).
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import * as Bots from "./bots.mjs";
import { storedThreadIds } from "./transcripts.mjs";
import { codexBotsInfo, codexBotsVerify, ensureCodexBotsConfig, scanCodexFolders } from "./codexBotsConfig.mjs";
import { createProviderPickup, PICKUP_EVERY_MS } from "./providerPickup.mjs";
import { codexApprovalCheck, codexCallResult, codexCallResults } from "./codexRollout.mjs";
import { editGrantCheck } from "./editGrant.mjs";

/** codex-bots' config is ensured again this often while the launcher runs (new credentials get denied). */
export const CODEX_ENSURE_EVERY_MS = 12 * 60 * 1000;
import { botsProviderInfo, ensureBotsSettings, lastProbeFailed, T3_ALLOWED_TOOLS, uncoveredBotFolders } from "./botsSettings.mjs";
import { createT3Guard, ensureGuardToken, GUARD_SCOPES, guardBearer, MAX_HOOK_INPUT_BYTES, NONCE_HEADER, probeT3Guard, signVerdict, t3GuardInstall } from "./t3Guard/api.mjs";
import { loadPersonaKit } from "../limits/kit.mjs";
import { refreshAgentsFiles } from "./personaRefresh.mjs";
import { assertManagedRoots } from "./config.mjs";
import { probeT3, probeWhenUp, readEndpoints } from "./endpoints.mjs";
import * as Connectors from "./connectors.mjs";
import * as Executor from "./executor.mjs";
import { sidecarStatus } from "./executorSidecar.mjs";
import * as ExecutorApps from "./executorApps.mjs";
import * as ExecutorRemote from "./executorRemote.mjs";
import { iconReply } from "./executorIcons.mjs";
import * as SignIn from "./executorSignIn.mjs";
import { createExecutorLive, EventStream, liveStream } from "./executorLive.mjs";
import { createEventHub, eventsStream, MAX_TOPICS, parseTopics, WATCHABLE } from "./launcherEvents.mjs";
import { appsStartPlan, turnOnExecutor } from "../executorCli.mjs";
import * as Grants from "./grants.mjs";
import { fdChecksAvailable, fdWritesAvailable, GuardError } from "./fsguard.mjs";
import * as Files from "./files.mjs";
import { createPages, PAGE_VIEW_PREFIX } from "./pages.mjs";
import * as Memory from "./memory.mjs";
import { CHALLENGE_NONCE, CHALLENGE_PATH, challengeProof } from "./challenge.mjs";
import { readAllowedOrigins, readControlToken, tokenMatches } from "./token.mjs";
import { limitsRoutes } from "../limits/api.mjs";
import { clockRoutes } from "../limits/clock.mjs";
import { createClaims } from "./ruleClaims.mjs";
import { forgetBotLevel } from "./permissions.mjs";
import { rulesRoutes } from "./rulesApi.mjs";
import { forgetSiteRules } from "./rules.mjs";
import { handoffsRoutes } from "./handoffsApi.mjs";
import { roomsRoutes } from "./roomsApi.mjs";
import { chatsRoutes } from "./chatsApi.mjs";
import { computerRoutes } from "./computerApi.mjs";
import { draftsRoutes } from "./draftsApi.mjs";
import { draftEditRoutes } from "./draftEdits.mjs";
import { statusRoutes } from "./statusDigest.mjs";
import { ownerRoutes } from "./ownerApi.mjs";
import { providerSetupRoutes } from "./providerSetupApi.mjs";
import { serviceRoutes } from "./serviceApi.mjs";
import { cliSearchPath, findOnPath, useOwnedStateRoot } from "./sandbox.mjs";
import { createClaudeSignIn } from "./claudeSignIn.mjs";
import { claudePlatform, createClaudeInstaller, releaseBase } from "../providerInstall.mjs";
import { importRoutes } from "./importApi.mjs";
import { createLimitsService } from "../limits/service.mjs";
import { MAX_NOTIFICATIONS_BODY, readNotificationsConfig } from "../notify/config.mjs";
import { MAX_SUBSCRIBE_BODY, notificationsRoutes } from "../notify/control.mjs";
import { createPresence, MAX_PRESENCE_BODY } from "../notify/presence.mjs";
import { removeDeviceSubscriptions } from "../notify/subscriptions.mjs";
import { activeRemote, remoteUrls, turnRemoteOff } from "../remote/config.mjs";
import { isRemoteRequest, ownerRefusal, remoteAuthority } from "../remote/requests.mjs";
import { createDevices, deviceMayCall, isNativeClient } from "./devices.mjs";
import { browserMayCall, browserView, createBrowsers } from "./browsers.mjs";
import { bearerBucket, createBearerLimiter } from "./bearerLimit.mjs";
import { createTickets, TICKET_REFUSALS } from "./tickets.mjs";
import { createPairingRequests, REQUEST_REFUSALS } from "./pairingRequests.mjs";
import { createTurnOnJob } from "../remote/turnOn.mjs";
import { LOCAL_ONLY_MESSAGE, MASTER_SCOPES, routeKey, scopeOf } from "./scopes.mjs";
import { assertDeviceStateChange } from "./stateScope.mjs";
import { eventsRoutes } from "../events/api.mjs";
import { proactiveRoutes } from "../proactive/api.mjs";
import { channelsRoutes } from "../channels/api.mjs";
import { forgetChannelBot } from "../channels/host.mjs";
import { httpWord } from "../statusWords.mjs";

export const CONTROL_API_VERSION = 1;
const LOOPBACK_PEERS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
/** A phone renews its server session this long after pairing or its last renewal (sessions last 30 days; < 7 left). */
export const DEVICE_RENEW_AFTER_MS = 23 * 24 * 3_600_000;
/** Renewals a device may make in a day (a due one, plus retries of a lost answer). */
const RENEWS_PER_DAY = 3;
/** After a revoke: orphaned device sessions and pairings are looked for again at these delays. */
export const RECONCILE_AFTER_REVOKE_MS = Object.freeze([5_000, 30_000, 120_000, 300_000]);
/** Devices unseen for 60 days are dropped at start and this often. */
const PRUNE_EVERY_MS = 6 * 3_600_000;
/** The no-bearer path a browser on this computer asks to connect on (POST), and collects its link at (`…/collect`). */
const BROWSER_REQUESTS = "/v1/pairing/browser-requests";
/** A refused collect's HTTP status, by code (pairingRequests.mjs). */
const COLLECT_STATUS = Object.freeze({ request_unknown: 401, request_expired: 410, request_declined: 403 });
/** The pairing family's routes, and turning remote access on: the computer's own master token only, never a phone or a remote request. */
function assertComputer(context) {
  if (context.remote || context.device !== null) throw new GuardError(403, LOCAL_ONLY_MESSAGE, "local_only");
}
/** POST /v1/devices/claim, in total (every remote peer is loopback). */
const NO_FD_CHECKS_FOR_PHONES = "This computer can't check files inside a Bot's folder safely for a phone: open them on the computer.";
const NO_FD_WRITES_FOR_PHONES = "This computer can't add files to a Bot's folder safely for a phone: add them on the computer.";
/** Refuses a phone's files request where a folder swap could redirect it (fsguard fdChecksAvailable, fdWritesAvailable for a write); undefined otherwise. */
function phoneNeedsFdChecks(context, { write = false } = {}) {
  if (context.device !== null && !(write ? fdWritesAvailable() : fdChecksAvailable())) throw new GuardError(409, write ? NO_FD_WRITES_FOR_PHONES : NO_FD_CHECKS_FOR_PHONES, "no_fd_check");
  return undefined;
}
const CLAIMS_PER_MINUTE = 10;

/**
 * A phone's notifications patch (`push:self`): quieter or saying less only, against `current`:
 * events turned off, more Bots muted, quiet hours switched on while off, `privacy: "title-only"`,
 * `enabled: false`; never the server, topic, token, click origin or the hourly cap, and nothing
 * that would send more (403 `local_only` otherwise).
 */
export function assertQuieterOnly(body, current) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return;
  const refuse = (what) => {
    throw new GuardError(403, `${LOCAL_ONLY_MESSAGE} (${what})`, "local_only");
  };
  for (const key of Object.keys(body)) {
    const value = body[key];
    if (key === "privacy" && value === "title-only") continue;
    if (key === "enabled" && value === false) continue;
    // Events only turned off (security review: turning one on sends more).
    if (key === "events" && value !== null && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((on) => on === false)) continue;
    // Muting more Bots, never fewer.
    if (key === "mutedBots" && Array.isArray(value) && (current?.mutedBots ?? []).every((slug) => value.includes(slug))) continue;
    // Quiet hours only switched on (with any window) while they are off: a window moved or switched off could send more.
    if (key === "quietHours" && value !== null && typeof value === "object" && current?.quietHours?.enabled !== true && value.enabled === true) continue;
    refuse(key);
  }
}

/** Sign out's "Also forget the sites this Bot may use": the Bot's browser-site rules revoked (rules.mjs), how many. */
export function forgetBrowserSites(paths, botId) {
  Bots.assertBotId(botId);
  const identity = Bots.botIdentity(paths, botId);
  return identity === null ? 0 : forgetSiteRules(paths, botId, { identity });
}

function send(response, status, body, headers = {}) {
  // A body refused before it was read is drained, so a kept-alive connection stays usable.
  if (response.req && !response.req.complete) response.req.resume();
  const isBytes = body instanceof Uint8Array;
  // Every error says its status word (statusWords.mjs): its own, a known code's, else its status's.
  if (status >= 400 && !isBytes && typeof body?.error === "string") body = { ...body, word: httpWord(status, body) };
  const payload = body === undefined ? "" : isBytes ? body : JSON.stringify(body);
  response.writeHead(status, {
    "content-type": isBytes ? "application/octet-stream" : "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-length": Buffer.byteLength(payload),
    ...headers,
  });
  response.end(payload);
}

/** The body, up to `maxBytes`. A larger body is drained (bounded by requestTimeout) and refused with 413. */
function readBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = Number(request.headers["content-length"] ?? 0) > maxBytes;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) tooLarge = true;
      if (!tooLarge) chunks.push(chunk);
    });
    request.on("end", () => (tooLarge ? reject(new GuardError(413, "request body too large")) : resolve(Buffer.concat(chunks))));
    request.on("error", reject);
  });
}

/** Raw bytes (application/octet-stream), up to `maxBytes`. */
async function readBytes(request, maxBytes) {
  const type = String(request.headers["content-type"] ?? "");
  if (!type.startsWith("application/octet-stream")) throw new GuardError(415, "expected application/octet-stream");
  return readBody(request, maxBytes);
}

async function readJson(request, maxBytes = Connectors.MAX_JSON_BYTES) {
  const type = String(request.headers["content-type"] ?? "");
  if (!type.startsWith("application/json")) throw new GuardError(415, "expected application/json");
  const raw = await readBody(request, maxBytes);
  try {
    return raw.length === 0 ? {} : JSON.parse(raw.toString("utf8"));
  } catch {
    throw new GuardError(400, "invalid JSON");
  }
}

/** Path segments, percent-decoded; dot-segments, empty segments and bad escapes are refused. */
function splitPath(rawUrl) {
  const pathname = String(rawUrl ?? "/").split("?")[0];
  if (!pathname.startsWith("/")) throw new GuardError(400, "bad path");
  const segments = pathname.slice(1).split("/");
  return segments.map((segment) => {
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new GuardError(400, "bad path encoding");
    }
    if (decoded === "" || decoded === "." || decoded === ".." || /[/\\\0]/.test(decoded)) throw new GuardError(400, "bad path segment");
    return decoded;
  });
}

/**
 * Starts the API. `paths` comes from controlPaths(layout); the token is read
 * from <controlDir>/token at start (minted by `openbots start`). `ensureOnStart: false` skips
 * the startup ensureBotsSettings (a dev sidecar next to the shared server, scripts/qa/control-sidecar.mjs).
 */
/**
 * `extraOrigins`: browser origins allowed for this process only, on top of origins.json (a
 * sidecar's own bot-web), so a QA sidecar never writes the shared file.
 * `limits`: the automatic-work limits service (../limits/service.mjs) whose worker the caller
 * runs; without one the routes serve the stored limits and refuse resumes (503).
 */
/**
 * Push notifications: `notifier` is the supervisor's (notify/notifier.mjs; null in a sidecar, which
 * only saves the config), `defaultClickOrigin` its bot-web, `notifyLookup` a DNS stub for tests.
 * `t3StartupMs`: how long the startup ensure waits for T3 to answer before judging its address;
 * `resweepMs`: when a deleted Bot's conversation is swept again (tests shorten the first), and
 * `scheduleSweep(run, ms)` what runs those sweeps then (an unref'd timer; tests run them by hand).
 */
/**
 * When a deleted Bot's conversation is swept again. T3 logs a closing thread's provider session
 * late: QA round 3 (RC3-05) saw a deleted Codex chat's `events.<thread>.log` come back just after
 * the 60 s sweep, so later sweeps follow (3 and 10 minutes; one sweep is a few stats). A Claude
 * session the delete closes writes its transcript again within a second (QA-2 B2): the first
 * sweep again is at 3 s.
 */
export const RESWEEP_MS = Object.freeze([3_000, 10_000, 60_000, 180_000, 600_000]);

export async function startControlServer({
  host = "127.0.0.1",
  port,
  paths,
  launcherVersion,
  t3Version,
  dev,
  ensureOnStart = true,
  extraOrigins = [],
  onError = () => {},
  notifier = null,
  defaultClickOrigin = null,
  notifyLookup,
  t3StartedAt = () => null,
  /**
   * Whether the launcher is stopping, and why: `{ for: "restart" | "stop", at }` (ISO), else null.
   * In /v1/health, so a browser keeps it after the launcher is gone and says "Restarting…" only
   * when it is (qa-fresh Q-05).
   */
  stopping = () => null,
  /** How often codex-bots' config is ensured again while the launcher runs (0: never). */
  codexEnsureEveryMs = CODEX_ENSURE_EVERY_MS,
  limits = null,
  /** The event triggers' worker (../events/service.mjs, the supervisor's); null: its routes answer 503. */
  events = null,
  /** The morning brief and check-ins' worker (../proactive/service.mjs, the supervisor's); null: its routes answer 503. */
  proactive = null,
  /** Channels (../channels/service.mjs, the supervisor's: the gateway child and the host); null: the reads answer, the rest 503. */
  channels = null,
  t3StartupMs = 120_000,
  /** Gets apps ready (executorCli.mjs `turnOnExecutor`: set up and start Executor); tests pass a stand-in. */
  executorTurnOn = turnOnExecutor,
  /** Get apps ready as this API starts (executorCli.mjs `appsStartPlan`): the supervisor's; off for tests and other servers. */
  appsOnStart = false,
  resweepMs = RESWEEP_MS,
  scheduleSweep = (run, ms) => void setTimeout(run, ms).unref(),
  /**
   * Restarts a Bot's sessions after the ensure rewrote its AGENTS.md (sessionRestarts.mjs, with
   * the launcher's T3 session); null: no restart (tests, a sidecar).
   */
  sessionRestarter = null,
  /** The saved-rules answerer (rulesAnswerer.mjs, with the launcher's T3 session); null: no rules are created or answered. */
  rulesAnswerer = null,
  /** The claim registry shared with that answerer (ruleClaims.mjs): who answers a card. */
  ruleClaims = createClaims(),
  /** The handoff worker (handoffWorker.mjs, with the launcher's T3 session); null: handoffs are off (503). */
  handoffWorker = null,
  /** The room host (roomHost.mjs, with the launcher's T3 session); null: rooms are off (503). */
  roomHost = null,
  /** Settings' always-on switch (serviceApi.mjs createServiceSwitch; tests pass one on a fake manager); null: the computer's own. */
  serviceSwitch = null,
  /** The computer host (../computer/host.mjs, the supervisor's); null: the computer routes answer 503. */
  computerHost = null,
  /** ../computer/enable.mjs `setComputerEnabled` (tests pass a stand-in); null: loaded on first use. */
  computerSetEnabled = null,
  /** The launcher's T3 session (limits/t3.mjs t3Connector), for a side chat's delete; null: none here. */
  t3Connect = null,
  /** One line per "Describe a Bot" draft (draftsApi.mjs; never the text); by default as an onError note. */
  log = (line) => onError(new Error(line)),
  /** Phones' credentials (devices.mjs); one is made on the control dir when not given. */
  devices = null,
  /** Browsers' own credentials (browsers.mjs); one is made on the control dir when not given (tests pass a fake clock). */
  browsers = null,
  /** Wrong bearers (bearerLimit.mjs); one with the real clock when not given. */
  bearerLimiter = null,
  /**
   * The server side of a phone (the supervisor's, with the pinned server's CLI): `mintPairing(id)`
   * → `{ credential }` (a narrowed 2-minute pairing labeled for the device), `revokeSessions(id,
   * { before })` → how many it revoked. null: phones can't be paired (503).
   */
  deviceSessions = null,
  /** `async () => verifyRemote result`: the supervisor's remote re-verification, run on demand (POST /v1/remote/check). */
  remoteVerifier = null,
  /** Called after this API turned remote access off (the supervisor stops the gate at once). */
  onRemoteOff = () => {},
  /** The supervisor's gate (remote/manager.mjs `gateStatus`): `{ listening, port, error }`, or null (no gate here). */
  gateStatus = () => null,
  /** The supervisor's one-origin router (remote/manager.mjs `routerStatus`), the same shape, or null. */
  routerStatus = () => null,
  /** POST /v1/devices/claim, at most this many a minute in total (tests raise it). */
  claimsPerMinute = CLAIMS_PER_MINUTE,
  /** Pairing links' one-time tickets (tickets.mjs); one with the real clock when not given (tests pass a fake clock). */
  tickets = createTickets(),
  /** Browsers on this computer asking to connect (pairingRequests.mjs); tests pass one with a fake clock. */
  browserRequests = createPairingRequests(),
  /**
   * The server pairing an approved browser collects (the supervisor's, with the pinned server's
   * CLI, behind its server guard): `{ serverUrl, mint: () => pairingCode }`. null: 503.
   */
  browserPairing = null,
  /**
   * Turns remote access on (the supervisor's: remoteCli.mjs `turnOn` in process), `({ progress,
   * warn }) => Promise`. null: POST /v1/remote/on answers 503 (a sidecar, tests).
   */
  remoteEnable = null,
  /** `async () => tailscaleReadiness`: what Tailscale still needs (GET /v1/remote/setup); null: 503. */
  remoteSetup = null,
  /**
   * T3's RPC for Claude Code and Codex picked up while the launcher runs (providerPickup.mjs
   * createProviderSync, the supervisor's); null: no pickup (tests, a sidecar).
   */
  providerSync = null,
  pickupEveryMs = PICKUP_EVERY_MS,
  /** Connect Claude's install (../providerInstall.mjs createClaudeInstaller); one into `paths.cliDir` when not given. */
  claudeInstaller = null,
  /** Connect Claude's sign-in (claudeSignIn.mjs createClaudeSignIn); one with the Bots' own store when not given. */
  claudeSignIn = null,
}) {
  assertManagedRoots(paths);
  // The supervisor gets `paths` already built (serialized): OpenBots' own Claude Code folder and app sign-in join here (sandbox.mjs).
  useOwnedStateRoot(paths.root);
  // This API's own port (known once listening): a sidecar or test server is in no endpoints.json.
  let boundPort = null;
  const notifications = notificationsRoutes(paths, {
    notifier,
    defaultClickOrigin,
    extraOrigins,
    ownPorts: () => (boundPort === null ? [] : [boundPort]),
    ...(notifyLookup ? { lookup: notifyLookup } : {}),
  });
  // Which Bot chats a signed-in tab shows right now (memory only): the notifier holds pushes and
  // reminders for them (notify/presence.mjs).
  // The proactive worker holds a brief or check-in while the owner is typing in the Bot's chat (a pause first).
  const presence = createPresence({ onChange: (watching) => { notifier?.presence?.(watching); proactive?.presence?.(watching); }, ...(Number.isInteger(paths.devPresenceIdleMs) ? { idleLimitMs: paths.devPresenceIdleMs } : {}) });
  const token = readControlToken(paths.controlDir);
  if (!token) throw new Error(`no control token in ${paths.controlDir}; run \`openbots start\``);
  // The T3 guard's hook presents its own token, as `guardBearer` (t3Guard/api.mjs): the `t3-guard` scope and nothing else.
  const guardToken = ensureGuardToken(paths.controlDir);
  const guardCredential = guardBearer(guardToken);
  const t3Guard = createT3Guard({ paths, shell: () => rulesAnswerer?.shell?.() ?? null, allowed: T3_ALLOWED_TOOLS.map((rule) => rule.replace("mcp__t3-code__", "")), log });
  const pages = createPages({ paths, shell: () => rulesAnswerer?.shell?.() ?? null });
  /** A device's push subscriptions and server sessions go with it (revoke, or 60 days unseen). */
  const forgetDevice = (device) => {
    try {
      removeDeviceSubscriptions(paths, device.id);
      notifier?.reload();
    } catch (error) {
      onError(error);
    }
    if (deviceSessions === null) return { sessionsRevoked: 0, sessionsProblem: "the launcher's server CLI isn't connected" };
    reconcileLater();
    try {
      return { sessionsRevoked: deviceSessions.revokeSessions(device.id), sessionsProblem: null };
    } catch (error) {
      onError(error);
      return { sessionsRevoked: 0, sessionsProblem: String(error?.message ?? error) };
    }
  };
  /** Revokes device-labelled sessions and pairings no registered device owns (never fails a request). */
  const reconcileDevices = () => {
    if (deviceSessions === null || typeof deviceSessions.reconcile !== "function" || closed) return;
    try {
      // The device list is read after the server's lists (deviceSessions.reconcile asks then).
      const revoked = deviceSessions.reconcile(() => registry.list().map((device) => device.id));
      if (revoked > 0) onError(new Error(`revoked ${revoked} server session(s) or pairing(s) of phones that are no longer paired`));
    } catch (error) {
      onError(error);
    }
  };
  const reconcileLater = () => {
    if (typeof deviceSessions?.reconcile !== "function") return;
    for (const delay of RECONCILE_AFTER_REVOKE_MS) scheduleSweep(reconcileDevices, delay);
  };
  const registry = devices ?? createDevices({ controlDir: paths.controlDir, onDropped: (dropped) => dropped.forEach(forgetDevice) });
  const browserRegistry = browsers ?? createBrowsers({ controlDir: paths.controlDir });
  const limiter = bearerLimiter ?? createBearerLimiter();
  const bucketOf = (presented) => bearerBucket(presented, (kind, id) => (kind === "obb" ? browserRegistry.knows(id) : registry.get(id) !== null));
  /** The browser routes: the computer's own, never a phone or a remote request. */
  const assertLocalBrowser = (context) => {
    if (context.remote || context.device !== null) throw new GuardError(403, LOCAL_ONLY_MESSAGE, "local_only");
  };
  /** When each device last asked to renew (memory): `renewed` revokes its sessions from before then. */
  const renewals = new Map();
  /** Each device's renewals in the last day (memory). */
  const renewTimes = new Map();
  /** POST /v1/devices/claim: the one call without a bearer, at most this many a minute in total. */
  const claimTimes = [];
  /**
   * An ensure that first checks the recorded T3 origin answers as T3 (the t3-code URL pin depends
   * on it). `probe: null` skips the check (no stale verdict is kept either): T3 is still starting.
   */
  const ensure = async (options = {}, { probe } = {}) =>
    ensureBotsSettings(paths, { ...options, t3Probe: probe === null ? null : (probe ?? (await probeT3(readEndpoints(paths).t3))), t3GuardProbe: await guardProbe() });
  /**
   * The T3 guard's check (t3Guard/api.mjs probeT3Guard), once this API listens: null before (no
   * guarded tool opens); undefined (the last verdict kept) when the hook names another control API
   * than this one (a sidecar, a test server), so only the API the hook reaches judges it.
   */
  const guardProbe = async () => {
    if (boundPort === null) return null;
    if (readEndpoints(paths).control !== `http://127.0.0.1:${boundPort}`) return undefined;
    return probeT3Guard(t3GuardInstall(paths).hook);
  };
  /**
   * On ensure: every untouched Bot's AGENTS.md brought up to date with this launcher's rules
   * (personaRefresh.mjs), then its quiet sessions restarted so the next turn reads it. `restart:
   * false` at start: T3 starts with this API, so no session predates the new files. Never fails
   * the ensure.
   */
  const refreshPersonas = async ({ restart = true } = {}) => {
    try {
      const result = refreshAgentsFiles(paths, { kit: await loadPersonaKit() });
      for (const failure of result.failed) onError(new Error(`AGENTS.md refresh (${failure.botId}): ${failure.error}`));
      if (restart && sessionRestarter !== null) {
        for (const bot of result.refreshed) void sessionRestarter.request(bot).catch(onError);
      }
      return result;
    } catch (error) {
      onError(error);
      return null;
    }
  };
  let closed = false;
  /** Aborted when the API closes: open long-polls answer at once instead of holding the close. */
  const closing = new AbortController();
  const limitsService = limits ?? createLimitsService({ paths });
  /**
   * A Bot's stored state (DELETE …/state, a delete's last step) and what is keyed by its slug
   * with it: its own permission level (a Bot made again on the slug starts on the default, never
   * on a looser level it never chose), and its Slack chat's binding and the owner's words in it
   * (the delete dialog lists them; what waited in the DM stays held for the next Bot).
   */
  const removeBotRecord = async (botId) => {
    const removed = Bots.removeBotState(paths, botId);
    await forgetBotLevel(paths, botId);
    try {
      await (channels?.host ? channels.host.botDeleted(botId) : forgetChannelBot(paths, botId));
    } catch (error) {
      onError(error);
    }
    return removed;
  };
  /**
   * Once a deleted Bot's folder is gone: the steps bot-web's delete takes after it, in its order
   * (connector settings and their audit first, which read the stored state; the caps and counts;
   * the stored state last). Each is a no-op when already done; a failure is logged and the next
   * listing tries again (the Bot isn't listed meanwhile).
   */
  const finishBotDelete = async (botId) => {
    try {
      await Grants.revokeAll(paths, botId);
      await limitsService.removeBot(botId);
      await removeBotRecord(botId);
    } catch (error) {
      onError(new Error(`finishing the delete of ${botId}: ${error?.message ?? error}`));
    }
  };
  /**
   * After a Bot's folder delete: its conversation is swept again at each of `resweepMs` (T3 logs
   * closing the deleted threads' sessions to their files later; bots.mjs sweepDeletedBot, RC3-05).
   * In memory only: a launcher restart in between leaves those few lines to T3's 14-day retention.
   */
  const sweepLater = (botId, threads) => {
    for (const delay of resweepMs) {
      scheduleSweep(() => {
        if (closed) return;
        const swept = Bots.sweepDeletedBot(paths, botId, threads);
        if (swept.kept.length > 0) onError(new Error(`a deleted Bot's transcripts (${botId}): ${swept.kept.join("; ")}`));
      }, delay);
    }
  };
  /**
   * After a Bot folder is created or deleted: the bots settings list every Bot folder's persona
   * files as literal sandbox write denies (Linux skips the globs), so a new Bot is covered before
   * its first session. Never fails the request that changed the folder.
   */
  const afterFolderChange = async (result) => {
    if (fs.existsSync(paths.claudeBotsDir)) {
      try {
        await ensure();
      } catch (error) {
        onError(error);
      }
    }
    // codex-bots trusts each Bot folder by name (and scans it for .codex/ and the like).
    if (fs.existsSync(paths.codexBotsDir)) {
      try {
        ensureCodexBotsConfig(paths);
      } catch (error) {
        onError(error);
      }
    }
    return result;
  };
  /**
   * After a Bot's Computer is turned on or off: both providers follow, claude-bots' settings (the
   * pins and rules) and codex-bots' config.toml (its `[mcp_servers.computer]`, one per instance;
   * CP-01: it had stayed as the launcher's start left it).
   */
  const ensureComputer = async () => {
    await ensure();
    if (fs.existsSync(paths.codexBotsDir)) ensureCodexBotsConfig(paths, { trial: false });
  };
  /**
   * Then the Bot's quiet sessions restart, so its next turn starts (or drops) the computer server:
   * a running session keeps the MCP servers it started with (Claude's `.mcp.json`; Codex keeps one
   * app-server per instance and a loaded thread keeps its set, while T3's restart path, unsubscribe
   * then resume, reads config.toml again: verify:computer-offline h-late). Never fails the switch.
   */
  const restartComputerSessions = (botId) => {
    if (sessionRestarter === null) return;
    try {
      const state = Bots.storedBotState(paths, botId);
      if (state === null) return;
      const projectId = typeof state.projectId === "string" ? state.projectId : null;
      void sessionRestarter.request({ projectId, threadIds: storedThreadIds(state) }).catch(onError);
    } catch (error) {
      onError(error);
    }
  };
  // An existing bots dir gets this launcher's rules (e.g. the MCP allowlist) before any new
  // Bot session reads them, and its transcripts are audited; never fatal. The supervisor starts
  // T3 a moment before this API, so T3 does not answer yet (ECONNREFUSED): its address is judged
  // once it does (or after `t3StartupMs` without an answer), never from that first refusal (RC-12).
  if (ensureOnStart && fs.existsSync(paths.claudeBotsDir)) {
    try {
      await ensure({}, { probe: null });
    } catch (error) {
      onError(error);
    }
    void (async () => {
      const probe = await probeWhenUp(readEndpoints(paths).t3, { deadlineMs: t3StartupMs, closed: () => closed });
      if (closed) return;
      try {
        await ensure({}, { probe });
      } catch (error) {
        onError(error);
      }
    })();
  }
  if (ensureOnStart && fs.existsSync(paths.codexBotsDir)) {
    try {
      ensureCodexBotsConfig(paths);
    } catch (error) {
      onError(error);
    }
  }
  if (ensureOnStart) await refreshPersonas({ restart: false });
  // Again every few minutes while the launcher runs: a deny names only paths that exist (a
  // missing one would become a bwrap mount point), so a credential created since the last ensure
  // is denied from the next one (security review: shrink that window). New sessions read it.
  const codexTimer =
    codexEnsureEveryMs > 0
      ? setInterval(() => {
          if (closed || !fs.existsSync(paths.codexBotsDir)) return;
          try {
            ensureCodexBotsConfig(paths, { trial: false });
          } catch (error) {
            onError(error);
          }
        }, codexEnsureEveryMs)
      : null;
  codexTimer?.unref();
  // Claude Code and Codex installed, updated or moved while this runs: the Bots instances follow (providerPickup.mjs).
  const pickup =
    providerSync === null
      ? null
      : createProviderPickup({ paths, ensureBots: () => ensure(), ensureCodex: () => ensureCodexBotsConfig(paths), sync: providerSync, everyMs: pickupEveryMs, log });
  pickup?.start();
  // Connect Claude (providerSetupApi.mjs): the CLI as the Bots' PATH finds it, OpenBots' own folder included.
  const claudePath = () => findOnPath("claude", cliSearchPath(process.env.PATH ?? "", paths.homes?.[0]));
  let claudeReleases = null;
  try {
    claudeReleases = releaseBase({ dev: paths.dev === true });
  } catch (error) {
    onError(error);
  }
  const installer =
    claudeInstaller ??
    createClaudeInstaller({
      cliDir: paths.cliDir,
      ...(claudeReleases === null ? {} : { base: claudeReleases }),
      platform: claudePlatform(),
      // Found at once: the Bots' settings name its folder and T3 registers or probes the instance.
      onReady: () => void pickup?.tick(),
      log: (line) => log(line),
    });
  const signIn =
    claudeSignIn ??
    createClaudeSignIn({
      configDir: paths.claudeBotsDir,
      home: paths.serverHome ?? paths.homes?.[0],
      claudePath,
      // The Bots now read the app's sign-in (sandbox.mjs ownerLoginStore): their instance follows at once.
      onConnected: () => void pickup?.tick(),
      log: (line) => log(line),
    });
  // Set once listening (port 0 picks a free port in tests).
  let allowedHosts = new Set();
  /** The Executor config, read per request (`openbots executor setup` may change it while we run). */
  const executorConfig = () => Executor.readExecutorConfig(paths, { dev: paths.dev }).config;
  const refreshedConnections = new Set();
  /** One live feed from Executor, shared by every tab (executorLive.mjs). */
  /** A bot-web origin this API answers (origins.json or this process's own): where a sign-in may return. */
  const allowedOrigin = (origin) => extraOrigins.includes(origin) || readAllowedOrigins(paths.controlDir).includes(origin);
  const executorLive = createExecutorLive({ paths, dev: paths.dev === true, onError, invalidate: () => Executor.invalidateCatalog() });
  /**
   * Getting apps ready (as the launcher starts, and POST /v1/executor/turn-on): one at a time, in the background (a first start
   * downloads Executor); GET /v1/executor reports it as `turnOn` so the page can wait for it.
   */
  let turnOn = { state: "idle", error: null, at: null, progress: null, reason: null };
  // A dev launcher's QA turns on the fake Executor instead (never a prod launcher);
  // `unsupported` is the fake as a computer that can't run Executor (an old glibc) sees it.
  const devExecutor = () => (paths.dev === true ? (process.env.OPEN_BOTS_DEV_EXECUTOR ?? null) : null);
  const fakeTurnOn = () => devExecutor() === "fake";
  const devHostProblem = () => (devExecutor() === "fake" ? { hostProblem: null } : devExecutor() === "unsupported" ? { hostProblem: Executor.executorHostProblem({ glibc: "2.26", compat: false }) } : {});
  const startTurnOn = () => {
    if (turnOn.state === "starting") return turnOn;
    const fake = fakeTurnOn();
    const at = new Date().toISOString();
    turnOn = { state: "starting", error: null, at, progress: 0, reason: null };
    const onProgress = (percent) => {
      if (turnOn.state === "starting" && turnOn.at === at) turnOn = { ...turnOn, progress: Math.max(turnOn.progress ?? 0, Math.min(99, Math.round(percent))) };
    };
    // The fake has nothing to download: a dev launcher walks its progress so the page shows it (QA).
    const fakeSetup = async () => {
      const ms = Number(process.env.OPEN_BOTS_DEV_EXECUTOR_SETUP_MS ?? 2400);
      for (let step = 1; step <= 4; step += 1) {
        await new Promise((resolve) => setTimeout(resolve, ms / 4));
        onProgress(step * 24);
      }
    };
    const hostProblem = devHostProblem().hostProblem;
    void Promise.resolve()
      .then(() => (fake ? fakeSetup() : null))
      .then(() => executorTurnOn(paths, { dev: paths.dev === true, fake, onProgress, ...(hostProblem === undefined ? {} : { hostProblem }) }))
      .then(
        (result) => {
          Executor.invalidateCatalog();
          // `off`: apps were turned off while this got Executor ready, so it started nothing.
          if (result.declined === "off") turnOn = { state: "idle", error: null, at: new Date().toISOString(), progress: null, reason: null };
          else turnOn = { state: result.reachable ? "on" : "failed", error: result.reachable ? null : (result.error ?? "Executor isn't answering yet"), at: new Date().toISOString(), progress: result.reachable ? 100 : null, reason: result.reachable ? null : "start" };
        },
        (error) => {
          // `host`: this computer can't run Executor; `install`: its download or check failed.
          const reason = error?.reason ?? "start";
          turnOn = { state: "failed", error: String(error?.message ?? error).slice(0, 500), at: new Date().toISOString(), progress: null, reason };
        },
      )
      .then(() => log(`apps: ${turnOn.state === "on" ? "on" : turnOn.state === "idle" ? "not started: they were turned off meanwhile (`openbots executor setup` turns them on)" : `${turnOn.reason === "install" ? "not installed" : "not started"} (${turnOn.error}); the next start, Connect apps or \`openbots executor start\` tries again`}`));
    return turnOn;
  };
  // Apps are on by default: a launcher that starts gets them ready in the background, unless the
  // owner turned them off (the web app shows "Getting apps ready…" from `turnOn` meanwhile).
  if (appsOnStart) {
    const plan = appsStartPlan(paths, { dev: paths.dev === true, ...devHostProblem() });
    log(plan.ensure ? "apps: getting them ready" : `apps: not started: ${plan.why}`);
    if (plan.ensure) startTurnOn();
  }
  /** codex-bots approval lookups since start: how many found the model's call, the last that did not. */
  const codexChecks = { read: 0, unread: 0, lastReadAt: null, lastUnread: null };
  const query = (request) => new URL(String(request.url ?? "/"), "http://control.invalid").searchParams;
  // The room host rewrites the bots settings after it makes or changes a seat (its denies come first).
  roomHost?.bindEnsure(() => ensure());

  const routes = [
    // One stream of watched GET paths (launcherEvents.mjs): a snapshot, then each change.
    ["GET", ["v1", "stream"], (request, _params, context) => {
      const topics = parseTopics(request.url);
      if (topics === null) throw new GuardError(400, `topic: 1 to ${MAX_TOPICS} GET paths under /v1/`);
      return eventsStream(launcherStream, topics, context, { alive: context.alive });
    }],
    // The T3 guard (t3Guard/api.mjs): a Claude Bot session's PreToolUse hook asks about one T3 tool call. t3-copy-ok: a route path, never shown
    ["POST", ["v1", "t3-guard"], async (request) => signVerdict(guardToken, request.headers[NONCE_HEADER], await t3Guard.handle(await readJson(request, MAX_HOOK_INPUT_BYTES)))],
    // t3StartedAt: when the supervisor last started T3 (ISO), so bot-web can tell requests a
    // restart cut off (T3 cancels them as its sessions close, just before) from other ends.
    ["GET", ["v1", "health"], () => ({ ok: true, api: CONTROL_API_VERSION, launcher: launcherVersion, t3Version: t3Version ?? null, dev: Boolean(dev), t3StartedAt: t3StartedAt() ?? null, stopping: stopping() ?? null })],
    ["GET", ["v1", "bots-provider"], async () => {
      // A failed check of T3's address is looked at again (readiness' Re-check): once T3 answers,
      // an ensure records it and the problem goes; while it still fails, nothing is rewritten.
      if (lastProbeFailed(paths) && fs.existsSync(paths.claudeBotsDir)) {
        const probe = await probeT3(readEndpoints(paths).t3);
        if (probe.ok) return ensure({}, { probe });
      }
      return botsProviderInfo(paths);
    }],
    ["POST", ["v1", "bots-provider", "ensure"], async (request) => {
      await readJson(request);
      const info = await ensure();
      await refreshPersonas();
      return info;
    }],
    ["PUT", ["v1", "bots-provider", "ask-rules"], async (request) => {
      const body = await readJson(request);
      return ensure({ askRules: body?.rules });
    }],
    ["PUT", ["v1", "bots-provider", "options"], async (request) => ensure({ options: await readJson(request) })],
    // codex-bots (codexBotsConfig.mjs, codexRollout.mjs): its CODEX_HOME, and the escalation gate's facts.
    ["GET", ["v1", "codex-bots"], () => ({ ...codexBotsInfo(paths), approvalChecks: { ...codexChecks } })],
    ["POST", ["v1", "codex-bots", "ensure"], async (request) => {
      // `retrySandbox` (Re-check, RC3-04): run the sandbox trial again even if one just failed.
      const body = await readJson(request);
      const info = ensureCodexBotsConfig(paths, { freshTrial: body?.retrySandbox === true });
      await refreshPersonas();
      return info;
    }],
    // Before a send to a Codex Bot (Fable round 1 should-fix): does its folder hold what Codex would
    // load by itself? One lstat per name, never a read.
    ["GET", ["v1", "codex-bots", "folder", ":bot"], (_request, params) => {
      Bots.assertBotId(params.bot);
      const folder = path.join(path.resolve(paths.projectsDir), params.bot);
      const found = scanCodexFolders([folder]);
      return { botId: params.bot, names: found[0]?.names ?? [] };
    }],
    // May the thread's Claude session grant allow this file edit (RC3-08, editGrant.mjs)? Resolved inside a
    // known Bot folder, never a persona or protected path. Fails closed.
    ["POST", ["v1", "bots", "edit-check"], async (request) => {
      const body = await readJson(request);
      return editGrantCheck({ folder: body?.folder, files: body?.files }, { botFolders: Bots.botFolderPaths(paths).map(canonicalPath) });
    }],
    ["POST", ["v1", "codex-bots", "approval-check"], async (request) => {
      const body = await readJson(request);
      const result = codexApprovalCheck(paths, { callId: body?.callId, kind: body?.kind, folder: body?.folder, prepare: body?.prepare === true }, { botFolders: Bots.botFolderPaths(paths).map(canonicalPath) });
      // Lookups that could not read the model's call (Fable round 1 item 4: refused AND surfaced):
      // a Codex whose rollout format changed would leave Codex Bots able only to deny.
      const now = new Date().toISOString();
      if (result.verdict === "unknown" && /no such call|could not be read|carries no patch|session's folder is not known/.test(result.reason)) {
        codexChecks.unread += 1;
        codexChecks.lastUnread = { at: now, kind: String(body?.kind ?? ""), reason: result.reason };
      } else {
        codexChecks.read += 1;
        codexChecks.lastReadAt = now;
      }
      // "Allow this session" on a command only while the installed Codex is the one the offline
      // suite last passed on (e2: its session cache keeps the escalation bit). Fable round 2, change 2.
      return { ...result, sessionAllowed: result.verdict === "sandboxed" ? codexBotsVerify(paths).state === "verified" : result.verdict === "allowed" };
    }],
    // What a Codex Bot's call did, for the chat's rows T3 leaves short (every file of a patch, a
    // refused command's exit code): read from the rollout, bound to the asking folder.
    ["POST", ["v1", "codex-bots", "call-result"], async (request) => {
      const body = await readJson(request);
      const botFolders = Bots.botFolderPaths(paths).map(canonicalPath);
      // `callIds`: a batch on one scan budget (bot-web's); `callId`: one call.
      if (Array.isArray(body?.callIds)) return codexCallResults(paths, { callIds: body.callIds, folder: body?.folder }, { botFolders });
      return codexCallResult(paths, { callId: body?.callId, folder: body?.folder }, { botFolders });
    }],
    // Executor (executor.mjs): status, the grantable catalog, the connect flow, disconnect.
    // A dev launcher whose apps step starts the fake Executor (QA) has no glibc to need.
    ["GET", ["v1", "executor"], async () => ({ ...(await Executor.executorStatus(paths, { dev: paths.dev, sidecar: (config) => sidecarStatus(paths, config), ...devHostProblem() })), turnOn, heldApps: ExecutorApps.heldApps(paths) })],
    // Apps made ready on request (the web app's Turn on, Start apps or Try again, `openbots setup`): `openbots executor setup` + `start` as one step (computer only).
    ["POST", ["v1", "executor", "turn-on"], async (request) => {
      await readJson(request, 1024);
      return startTurnOn();
    }],
    // Apps on another computer (`Use another computer`, user@host): not built yet; the dialog says so.
    ["POST", ["v1", "executor", "remote"], async (request) => ExecutorRemote.remoteExecutor(await readJson(request, 1024))],
    // Adding apps inside OpenBots (executorApps.mjs): Executor's catalog, an entry from it, a custom MCP server.
    ["GET", ["v1", "executor", "available"], () => ExecutorApps.availableApps(executorConfig(), { allowLocal: ExecutorApps.localAppsAllowed() })],
    // App icons from our own origin (executorIcons.mjs), and the live status feed (executorLive.mjs).
    ["GET", ["v1", "executor", "icons", ":file"], (_request, params) => iconReply(paths, params.file)],
    ["GET", ["v1", "executor", "live"], (_request, _params, context) => liveStream(executorLive, context.cors)],
    ["POST", ["v1", "executor", "apps"], async (request) => ExecutorApps.addCatalogApp(paths, executorConfig(), await readJson(request, 4096))],
    // The switch is the launcher's environment, read per request so a test sets it around its own server.
    ["POST", ["v1", "executor", "apps", "custom"], async (request) => ExecutorApps.addCustomApp(paths, executorConfig(), await readJson(request, 8192), { allowLocal: ExecutorApps.localAppsAllowed(), serverPort: request.socket.localPort })],
    ["POST", ["v1", "executor", "apps", "remove"], async (request) => ExecutorApps.removeApp(paths, executorConfig(), await readJson(request, 1024))],
    ["POST", ["v1", "executor", "held", "release"], async (request) => ExecutorApps.releaseHeldApp(paths, executorConfig(), await readJson(request, 1024))],
    ["GET", ["v1", "executor", "catalog"], (request) => Executor.executorCatalog(paths, executorConfig(), { fresh: query(request).get("fresh") === "1" })],
    // Signing in inside OpenBots (executorSignIn.mjs): a browser sign-in returning to our own page, a key form, the owner's sign-in keys.
    ["POST", ["v1", "executor", "sign-in"], async (request, _params, context) => {
      const body = await readJson(request, 4096);
      if (executorConfig() === null) throw new GuardError(409, "Apps aren't running", "executor_off");
      const origin = SignIn.returnOrigin({ origin: context.origin ?? body?.origin, remote: context.remote, allowed: allowedOrigin });
      const started = await SignIn.startSignIn(paths, executorConfig(), body, { origin });
      if (started.kind === "completed") started.refreshed = await Grants.refreshGrants(paths, {}, { dev: paths.dev });
      return started;
    }],
    ["POST", ["v1", "executor", "sign-in", "complete"], async (request) => {
      const done = await SignIn.completeSignIn(paths, executorConfig(), await readJson(request, 16 * 1024), { allowed: allowedOrigin });
      return { ...done, refreshed: await Grants.refreshGrants(paths, {}, { dev: paths.dev }) };
    }],
    ["POST", ["v1", "executor", "sign-in", "submit"], async (request) => {
      const done = await SignIn.submitSignIn(paths, executorConfig(), await readJson(request, 64 * 1024));
      return { ...done, refreshed: await Grants.refreshGrants(paths, {}, { dev: paths.dev }) };
    }],
    ["GET", ["v1", "executor", "sign-in-keys"], () => SignIn.listSignInKeys(executorConfig())],
    ["PUT", ["v1", "executor", "sign-in-keys", ":family"], async (request, params) => SignIn.saveSignInKey(executorConfig(), params.family, await readJson(request, 4096))],
    ["DELETE", ["v1", "executor", "sign-in-keys", ":family"], (_request, params) => SignIn.removeSignInKey(executorConfig(), params.family)],
    ["POST", ["v1", "executor", "accounts", ":id", "rename"], async (request, params) => SignIn.renameAccount(executorConfig(), params.id, await readJson(request, 1024))],
    ["GET", ["v1", "executor", "connections", ":id"], async (_request, params) => {
      const state = await Executor.connectionState(paths, executorConfig(), params.id);
      // A newly connected account: Bots granted its app get their tools now, not at the next save.
      if (state.state === "completed" && !refreshedConnections.has(params.id)) {
        refreshedConnections.add(params.id);
        state.refreshed = await Grants.refreshGrants(paths, {}, { dev: paths.dev });
      }
      return state;
    }],
    ["POST", ["v1", "executor", "connections", ":id", "cancel"], async (request, params) => {
      await readJson(request);
      return Executor.cancelConnection(paths, executorConfig(), params.id);
    }],
    ["POST", ["v1", "executor", "disconnect"], async (request) => {
      const result = await Executor.disconnect(paths, executorConfig(), await readJson(request));
      return { ...result, refreshed: await Grants.refreshGrants(paths, {}, { dev: paths.dev }) };
    }],
    // Per-Bot grants (grants.mjs): one request applies a grant end to end; DELETE revokes all.
    ["GET", ["v1", "connectors"], () => Grants.connectorsOverview(paths)],
    ["POST", ["v1", "connectors", "refresh"], async (request) => {
      const body = await readJson(request);
      return Grants.refreshGrants(paths, typeof body?.app === "string" ? { app: body.app } : {}, { dev: paths.dev });
    }],
    ["PUT", ["v1", "connectors", "tools-off"], async (request) => Grants.setToolsOff(paths, await readJson(request), { dev: paths.dev })],
    ["GET", ["v1", "connectors", ":bot"], (_request, params) => Connectors.connectorsState(paths.connectorsDir, params.bot)],
    ["DELETE", ["v1", "connectors", ":bot"], (_request, params) => Grants.revokeAll(paths, params.bot)],
    ["PUT", ["v1", "connectors", ":bot", "grants"], async (request, params) => {
      Connectors.assertBotId(params.bot);
      return Grants.applyGrants(paths, params.bot, await readJson(request), { dev: paths.dev });
    }],
    ["GET", ["v1", "connectors", ":bot", "audit"], (request, params) => {
      const limit = Number(query(request).get("limit") ?? 50);
      return Grants.readAudit(paths, params.bot, { limit: Number.isInteger(limit) ? limit : 50 });
    }],
    ["GET", ["v1", "connectors", ":bot", "allowlist"], (_request, params) => found(Connectors.getAllowlist(paths.connectorsDir, params.bot))],
    // The allowlist, manifest and bundle are the launcher's own output (PUT …/grants): a
    // client never supplies the files a Bot's adapter is installed from.
    ["PUT", ["v1", "connectors", ":bot", "allowlist"], async (request, params) => {
      Connectors.assertBotId(params.bot);
      return Grants.applyGrants(paths, params.bot, await readJson(request), { dev: paths.dev });
    }],
    ["GET", ["v1", "connectors", ":bot", "manifest"], (_request, params) => found(Connectors.getManifest(paths.connectorsDir, params.bot))],
    ["PUT", ["v1", "connectors", ":bot", "manifest"], () => {
      throw new GuardError(405, "the manifest is generated by the launcher: PUT /v1/connectors/:botId/grants");
    }],
    ["GET", ["v1", "connectors", ":bot", "bundle", ":file"], (_request, params) =>
      found(Connectors.getBundleFile(paths.connectorsDir, params.bot, params.file))],
    ["PUT", ["v1", "connectors", ":bot", "bundle", ":file"], (_request, params) => {
      Connectors.assertBotId(params.bot);
      Connectors.assertBundleFileName(params.file);
      throw new GuardError(405, "the rules bundle is generated by the launcher: PUT /v1/connectors/:botId/grants");
    }],
    ["DELETE", ["v1", "connectors", ":bot", "bundle", ":file"], (_request, params) => ({
      deleted: Connectors.removeBundleFile(paths.connectorsDir, params.bot, params.file),
    })],
    // Push notifications (ntfy; notify/): config, worker state, a test push. A phone (no admin) sees
    // neither the ntfy server nor its topic (Fable r1: a revoked phone must not keep listening), and
    // only its own Web Push subscription.
    ["GET", ["v1", "notifications"], (_request, _params, context) => phoneView(notifications.info(), context)],
    ["PUT", ["v1", "notifications"], async (request, _params, context) => {
      const body = await readJson(request, MAX_NOTIFICATIONS_BODY);
      if (!context.can("admin")) assertQuieterOnly(body, readNotificationsConfig(paths).config);
      return phoneView(await notifications.update(body), context);
    }],
    ["POST", ["v1", "notifications", "test"], async (request) => {
      await readJson(request);
      return notifications.test();
    }],
    // Web Push (notify/webpush.mjs): the VAPID key, each browser's subscription, revoke, a test. A
    // phone's subscription carries its device id: it may remove or test only its own.
    ["POST", ["v1", "notifications", "webpush", "key"], async (request) => {
      await readJson(request);
      return notifications.webPushKey();
    }],
    ["PUT", ["v1", "notifications", "webpush", "subscriptions"], async (request, _params, context) => notifications.subscribe(await readJson(request, MAX_SUBSCRIBE_BODY), { deviceId: context.deviceId })],
    ["DELETE", ["v1", "notifications", "webpush", "subscriptions", ":id"], (_request, params, context) => {
      notifications.assertOwnSubscription(params.id, context.deviceId);
      return notifications.unsubscribe(params.id);
    }],
    ["POST", ["v1", "notifications", "webpush", "subscriptions", ":id", "test"], async (request, params, context) => {
      await readJson(request);
      notifications.assertOwnSubscription(params.id, context.deviceId);
      return notifications.testWebPush(params.id);
    }],
    // Presence (notify/presence.mjs): an OpenBots tab says which Bot's chat it shows. The bearer is
    // the control; the route also wants an allowed Origin, which keeps our own scripts out (anyone
    // with the token could send one). A phone's report holds back the push of the moment but never
    // marks a card seen (Fable r1: a device could otherwise silence reminders for everyone).
    ["PUT", ["v1", "presence"], async (request, _params, context) => {
      // The OpenBots app (a native client, devices.mjs) reports too: no Origin, by its own header.
      if (request.headers.origin === undefined && !isNativeClient(request.headers)) throw new GuardError(403, "presence comes only from the OpenBots web app or the OpenBots app", "browser_only");
      return presence.update(await readJson(request, MAX_PRESENCE_BODY), { source: context.deviceId ?? "computer", remote: context.deviceId !== null });
    }],
    ["GET", ["v1", "bots"], async () => {
      // A delete cut off after its folder went (the page reloaded or closed between its steps):
      // finished here, so the Bot never lingers as a row nothing can open or delete.
      for (const botId of Bots.unfinishedDeletes(paths)) await finishBotDelete(botId);
      const listing = Bots.listBots(paths);
      // A folder the bots settings don't list yet (made through T3 directly, or renamed): cover it now.
      if (uncoveredBotFolders(paths).length > 0) await afterFolderChange();
      return listing;
    }],
    ["GET", ["v1", "bots", ":bot", "state"], (_request, params) => Bots.getBotState(paths, params.bot)],
    ["PUT", ["v1", "bots", ":bot", "state"], async (request, params, context) => {
      Bots.assertBotId(params.bot);
      const conditions = {
        ...(request.headers["if-match"] === undefined ? {} : { ifMatch: String(request.headers["if-match"]) }),
        ...(request.headers["if-none-match"] === undefined ? {} : { ifNoneMatch: String(request.headers["if-none-match"]) }),
      };
      const body = await readJson(request, Bots.MAX_BOT_STATE_BYTES);
      // A phone changes placement, the intro, its chats and the known destinations (appended) only.
      if (!context.can("admin")) assertDeviceStateChange(Bots.storedBotState(paths, params.bot), body);
      return Bots.putBotState(paths, params.bot, body, conditions);
    }],
    ["DELETE", ["v1", "bots", ":bot", "state"], async (_request, params) => removeBotRecord(params.bot)],
    ["GET", ["v1", "bots", ":bot", "folder"], (_request, params) => Bots.folderInfo(paths, params.bot)],
    ["POST", ["v1", "bots", ":bot", "folder"], async (request, params) => {
      Bots.assertBotId(params.bot);
      await readJson(request);
      return afterFolderChange(Bots.createBotFolder(paths, params.bot));
    }],
    ["DELETE", ["v1", "bots", ":bot", "folder"], async (_request, params) => {
      // The threads come from the stored state, which goes right after the folder.
      const threads = Bots.botThreadIds(paths, params.bot);
      // The sessions this sweep finds the Bot's: a later sweep takes their transcripts again even
      // when a closing session wrote one back without its folder (QA-2 B2).
      const knownSessions = new Set();
      const result = Bots.removeBotFolder(paths, params.bot, { knownSessions, computerHost });
      sweepLater(params.bot, { ...threads, knownSessions });
      // The rest of the delete goes with the folder, in this request: a page that reloads or
      // closes before its own next steps leaves no Bot behind (bot-web's repeats find nothing).
      if (result.deleted) await finishBotDelete(params.bot);
      // Its room seats go with it (folders, chats, transcripts), and rooms left short pause (R2).
      if (roomHost !== null) void roomHost.botDeleted(params.bot).catch((error) => onError(error));
      return afterFolderChange(result);
    }],
    // A phone's server session can't read files (no filesystem:read): bot.json and the memory list come from here.
    // `strict`: a phone's read or write; off Linux it reaches root-level files only (fsguard strictFolders).
    ["GET", ["v1", "bots", ":bot", "spec"], (_request, params) => Memory.readSpec(paths, params.bot)],
    ["GET", ["v1", "bots", ":bot", "memory"], (_request, params, context) => Memory.listMemory(paths, params.bot, { strict: context.device !== null })],
    ["GET", ["v1", "bots", ":bot", "memory", "*path"], (_request, params, context) => Memory.readMemory(paths, params.bot, params.path, Bots.Reply, { strict: context.device !== null })],
    ["PUT", ["v1", "bots", ":bot", "memory", "*path"], async (request, params, context) => {
      Memory.memorySegments(params.path);
      const conditions = {
        ...(request.headers["if-match"] === undefined ? {} : { ifMatch: String(request.headers["if-match"]) }),
        ...(request.headers["if-none-match"] === undefined ? {} : { ifNoneMatch: String(request.headers["if-none-match"]) }),
        strict: context.device !== null,
      };
      return Memory.writeMemory(paths, params.bot, params.path, await readJson(request, Memory.MAX_MEMORY_BODY_BYTES), conditions, Bots.Reply);
    }],
    // Files in and out (files.mjs; phone scopes: Files.FILE_ROUTE_SCOPES). Where files.mjs would
    // reach inside a folder by a path a swap could redirect, a phone gets none of them (security
    // review of phase C, round 3): reads need Linux's fd paths or macOS's O_NOFOLLOW_ANY, an upload Linux's.
    ["PUT", ["v1", "bots", ":bot", "files", "inbox", ":name"], async (request, params, context) => {
      phoneNeedsFdChecks(context, { write: true });
      Memory.botRoot(paths, params.bot);
      return Files.uploadFile(paths, params.bot, params.name, await readBytes(request, Files.MAX_UPLOAD_BYTES));
    }],
    ["GET", ["v1", "bots", ":bot", "files", "inbox"], (request, params) => Files.listFiles(paths, params.bot, Files.INBOX, { only: Files.lookupsOf(request.url, Files.INBOX) })],
    ["GET", ["v1", "bots", ":bot", "files", "out"], (request, params, context) => phoneNeedsFdChecks(context) ?? Files.listFiles(paths, params.bot, Files.OUT, { only: Files.lookupsOf(request.url, Files.OUT) })],
    ["GET", ["v1", "bots", ":bot", "files", "inbox", "*path"], (_request, params) => Files.readFile(paths, params.bot, Files.INBOX, params.path, Bots.Reply)],
    ["GET", ["v1", "bots", ":bot", "files", "out", "*path"], (_request, params, context) => phoneNeedsFdChecks(context) ?? Files.readFile(paths, params.bot, Files.OUT, params.path, Bots.Reply)],
    ["DELETE", ["v1", "bots", ":bot", "files", "inbox", ":name"], (_request, params) => Files.removeUpload(paths, params.bot, params.name)],
    ["GET", ["v1", "bots", ":bot", "pages"], (_request, params) => pages.list(params.bot)],
    ["POST", ["v1", "bots", ":bot", "pages", ":page", "view"], (_request, params) => pages.view(params.bot, params.page)],
    ...limitsRoutes({ service: limitsService, readJson }),
    ...clockRoutes({ paths, readJson, serverZone: (limits ?? { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" }).timeZone }),
    ...rulesRoutes({ paths, answerer: rulesAnswerer, claims: ruleClaims, readJson }),
    ...handoffsRoutes({ worker: handoffWorker, readJson }),
    // The owner's name (ownerApi.mjs): one for the install, so the phone and the computer agree.
    ...ownerRoutes({ paths, readJson }),
    ...providerSetupRoutes({ installer, signIn, claudePath, readJson }),
    ...serviceRoutes({ root: paths.root, dev: paths.dev, readJson, ...(serviceSwitch === null ? {} : { service: serviceSwitch }) }),
    // Bring in from Claude Code and Codex (importApi.mjs): the computer's only.
    ...importRoutes({ paths, readJson }),
    ...roomsRoutes({ host: roomHost, readJson }),
    // A Bot's computer (computerApi.mjs). Its frame long-poll ends when the client goes or this API closes.
    // Sign out's "Also forget the sites this Bot may use" (`?sites=forget`): every browser-site rule revoked, audited.
    ...computerRoutes({ host: computerHost ?? null, ensure: ensureComputer, paths, readJson, setEnabled: computerSetEnabled, signal: closing.signal, forgetSiteRules: (botId) => forgetBrowserSites(paths, botId), restartSessions: restartComputerSessions }),
    ...draftsRoutes({ paths, connect: t3Connect, readJson, schedule: (run, ms) => scheduleSweep(() => (closed ? undefined : run()), ms), log }),
    // The status and waiting digest (`openbots status --bots`), through the launcher's own session.
    ...statusRoutes({ paths, connect: t3Connect, limits }),
    // A draft's text edited in place, handed over before its Allow (draftEdits.mjs).
    ...draftEditRoutes({ paths, readJson }),
    // Event triggers (../events/api.mjs): routines that run when something happens in a connected app.
    ...eventsRoutes({ service: events, readJson }),
    // The morning brief and check-ins (../proactive/api.mjs): the switches, today, one look now.
    ...proactiveRoutes({ service: proactive, readJson, dev: paths.dev === true }),
    ...channelsRoutes({ paths, service: channels, readJson, log: (message) => onError(new Error(message)), onChange: () => notifier?.reload() }),
    ...chatsRoutes({ paths, connect: t3Connect, inUse: handoffWorker === null ? null : (botId, threadId) => handoffWorker.chatInUse(botId, threadId), schedule: (run, ms) => scheduleSweep(() => (closed ? undefined : run()), ms), log: (message) => onError(new Error(message)) }),
    // A pairing link's one-time ticket (tickets.mjs): `openbots pair`/`open` mint one with the
    // master token; the web app redeems it (no bearer) before the bearer check, below. `browserId`
    // names the browser it will sign in: the server pairing minted beside it carries that name.
    ["POST", ["v1", "pairing", "tickets"], async (request, _params, context) => {
      await readJson(request);
      if (context.remote || context.device !== null) throw new GuardError(403, LOCAL_ONLY_MESSAGE, "local_only");
      return tickets.mint();
    }],
    // Browsers on this computer asking to connect (pairingRequests.mjs): the computer's prompt reads
    // them, and the owner types the code one of them shows. The ask and its collect (no bearer) are
    // answered before the bearer check, below.
    ["GET", ["v1", "pairing", "browser-requests"], (_request, _params, context) => {
      assertComputer(context);
      return { requests: browserRequests.waiting() };
    }],
    ["POST", ["v1", "pairing", "browser-requests", "approve"], async (request, _params, context) => {
      const body = await readJson(request, 1024);
      assertComputer(context);
      const approved = browserRequests.approve(body?.code);
      if (!approved.ok) throw new GuardError(409, REQUEST_REFUSALS[approved.code], approved.code);
      return { approved: approved.request };
    }],
    ["DELETE", ["v1", "pairing", "browser-requests"], (_request, _params, context) => {
      assertComputer(context);
      return { declined: browserRequests.declineAll() };
    }],
    // Phones (devices.mjs; docs/hld/phone-loop.md §7.6 to §7.8). The claim itself (no bearer) is
    // answered before the bearer check, below.
    ["POST", ["v1", "devices", "codes"], async (request, _params, context) => {
      const body = await readJson(request);
      if (context.remote) throw new GuardError(403, LOCAL_ONLY_MESSAGE, "local_only");
      const { record } = activeRemote(paths.controlDir);
      if (record === null || record.state !== "on") throw new GuardError(409, "Turn on remote access first: run `openbots remote enable` on this computer.", "remote_off");
      const minted = registry.mintCode(body?.label === undefined ? {} : { label: body.label });
      return { ...minted, link: `${remoteUrls(record).web}/pair/phone#code=${minted.code}` };
    }],
    ["GET", ["v1", "devices"], () => ({ devices: registry.list(), openCodes: registry.openCodes() })],
    // Browsers on this computer (browsers.mjs): each its own token from a pairing link. The list
    // (`current`: the caller), "Sign out others" (every browser but the caller, and the old shared
    // token for good), this browser's own sign-out, and one browser's.
    ["GET", ["v1", "browsers"], (_request, _params, context) => {
      assertLocalBrowser(context);
      return { browsers: browserRegistry.list(context.browser?.id ?? null), legacyUntil: browserRegistry.legacyUntil() };
    }],
    ["DELETE", ["v1", "browsers"], (_request, _params, context) => {
      assertLocalBrowser(context);
      return browserRegistry.revokeOthers(context.browser?.id ?? null);
    }],
    ["DELETE", ["v1", "browsers", "self"], (_request, _params, context) => {
      assertLocalBrowser(context);
      if (context.browser === null) throw new GuardError(400, "the computer's own token is not a browser's", "not_a_browser");
      return { revoked: browserRegistry.revoke(context.browser.id) !== null };
    }],
    ["DELETE", ["v1", "browsers", ":id"], (_request, params, context) => {
      assertLocalBrowser(context);
      if (browserRegistry.revoke(params.id) === null) throw new GuardError(404, "no such browser");
      return { revoked: true };
    }],
    ["DELETE", ["v1", "devices"], () => {
      const revoked = registry.revokeAll();
      const results = revoked.map((device) => ({ id: device.id, ...forgetDevice(device) }));
      return { revoked: results };
    }],
    ["GET", ["v1", "devices", "self"], (_request, _params, context) => {
      const { record } = activeRemote(paths.controlDir);
      if (context.device === null) return { device: null, scopes: [...MASTER_SCOPES], local: !context.remote, remote: record === null ? null : remoteUrls(record) };
      const since = Date.parse(context.device.renewedAt ?? context.device.createdAt);
      return { device: context.device, scopes: context.device.scopes, local: false, remote: record === null ? null : remoteUrls(record), renewDueAt: new Date(since + DEVICE_RENEW_AFTER_MS).toISOString() };
    }],
    ["DELETE", ["v1", "devices", "self"], (_request, _params, context) => {
      if (context.device === null) throw new GuardError(400, "the computer's own token is not a device", "not_a_device");
      const revoked = registry.revoke(context.device.id);
      return { revoked: revoked !== null, ...(revoked === null ? {} : forgetDevice(revoked)) };
    }],
    ["POST", ["v1", "devices", "self", "renew"], async (request, _params, context) => {
      await readJson(request);
      if (context.device === null) throw new GuardError(400, "the computer's own token is not a device", "not_a_device");
      const { record } = activeRemote(paths.controlDir);
      if (record === null) throw new GuardError(409, "remote access is off", "remote_off");
      // Security review: only when due (or a retry with the token a lost answer left), a few a day,
      // so a stolen phone can't keep a fresh 2-minute pairing in hand to use after a revoke.
      const due = Date.now() >= Date.parse(context.device.renewedAt ?? context.device.createdAt) + DEVICE_RENEW_AFTER_MS;
      if (!due && context.device.via !== "previous") throw new GuardError(409, "not due yet", "not_due");
      const recent = (renewTimes.get(context.device.id) ?? []).filter((at) => Date.now() - at < 86_400_000);
      if (recent.length >= RENEWS_PER_DAY) throw new GuardError(429, "too many renewals today", "rate_limited");
      renewTimes.set(context.device.id, [...recent, Date.now()]);
      const pairing = mintDevicePairing(context.device.id);
      renewals.set(context.device.id, Date.now());
      const controlToken = registry.rotate(context.device.id);
      return { controlToken, server: { url: remoteUrls(record).server, pairingCode: pairing.credential } };
    }],
    ["POST", ["v1", "devices", "self", "renewed"], async (request, _params, context) => {
      await readJson(request);
      if (context.device === null) throw new GuardError(400, "the computer's own token is not a device", "not_a_device");
      const since = renewals.get(context.device.id);
      if (since === undefined) throw new GuardError(409, "no renewal is waiting", "no_renewal");
      if (deviceSessions === null) throw new GuardError(503, "the launcher's server CLI isn't connected");
      const revoked = deviceSessions.revokeSessions(context.device.id, { before: since });
      renewals.delete(context.device.id);
      return { revoked };
    }],
    ["DELETE", ["v1", "devices", ":id"], (_request, params) => {
      const revoked = registry.revoke(params.id);
      if (revoked === null) throw new GuardError(404, "no such phone");
      return { revoked: true, ...forgetDevice(revoked) };
    }],
    // Remote access (../remote/): the status, what Tailscale still needs, a check now, off, and on:
    // the CLI's own flow, started by the computer's master token only (never a phone).
    ["GET", ["v1", "remote"], () => remoteStatus()],
    ["GET", ["v1", "remote", "setup"], async () => {
      if (remoteSetup === null) throw new GuardError(503, "this launcher can't read Tailscale", "unavailable");
      return remoteSetup();
    }],
    ["POST", ["v1", "remote", "on"], async (request, _params, context) => {
      await readJson(request);
      assertComputer(context);
      if (activeRemote(paths.controlDir).state === "on") return remoteStatus();
      if (remoteTurnOn === null) throw new GuardError(503, "This OpenBots can't turn remote access on from the app.", "unavailable");
      if (!remoteTurnOn.start()) throw new GuardError(409, "Remote access is being turned on already.", "turning_on");
      return remoteStatus();
    }],
    ["POST", ["v1", "remote", "check"], async (request) => {
      await readJson(request);
      if (remoteVerifier === null) throw new GuardError(503, "this launcher doesn't verify remote access");
      await remoteVerifier();
      return remoteStatus();
    }],
    ["POST", ["v1", "remote", "off"], async (request) => {
      await readJson(request);
      turnRemoteOff(paths.controlDir, "Turned off on this computer.");
      registry.voidCodes();
      onRemoteOff();
      return remoteStatus();
    }],
  ];
  /** The narrowed server pairing a phone exchanges at /oauth/token through the gate (2 minutes). */
  const mintDevicePairing = (deviceId) => {
    if (deviceSessions === null) throw new GuardError(503, "this launcher can't pair a phone with its server", "no_server_cli");
    try {
      return deviceSessions.mintPairing(deviceId);
    } catch (error) {
      onError(error);
      throw new GuardError(503, "the server didn't make a pairing for the phone; try again", "pairing_failed");
    }
  };
  /** The web app's switch turning remote access on (../remote/turnOn.mjs); every step re-reads the remote topic. */
  const remoteTurnOn = remoteEnable === null ? null : createTurnOnJob({ enable: remoteEnable, onChange: () => launcherStream.invalidate(["v1", "remote"]) });
  /**
   * An approved browser's link, made only when it collects: its own origin's /pair with a 2-minute
   * server pairing and a 60-second launcher ticket (redeemed as a printed link's is).
   */
  const browserLink = () => {
    if (browserPairing === null) throw new GuardError(503, "this launcher can't pair a browser with its server", "no_server_cli");
    const { ticket, browserId } = tickets.mint();
    let pairingCode;
    try {
      pairingCode = browserPairing.mint(browserId);
    } catch (error) {
      onError(error);
      throw new GuardError(503, "OpenBots' server didn't make a pairing for this browser; try again", "pairing_failed");
    }
    return `/pair?host=${encodeURIComponent(browserPairing.serverUrl)}&control=${encodeURIComponent(`http://127.0.0.1:${boundPort}`)}#token=${encodeURIComponent(pairingCode)}&controlTicket=${ticket}`;
  };
  const remoteStatus = () => {
    const { record, state, stored } = activeRemote(paths.controlDir);
    return {
      state,
      host: stored?.host ?? null,
      ports: stored?.ports ?? null,
      owner: stored?.owner?.login ?? null,
      urls: record === null ? null : remoteUrls(record),
      verifiedAt: stored?.verifiedAt ?? null,
      off: stored?.state === "off" ? stored.off : state === "off" && stored?.state === "on" ? { at: null, reason: "Not verified for over 25 minutes: Tailscale may be logged out or stopped." } : null,
      problem: stored?.problem ?? null,
      devices: registry.list().length,
      gate: gateStatus(),
      router: routerStatus(),
      layout: stored?.layout ?? null,
      turnOn: remoteTurnOn?.status() ?? null,
    };
  };
  /** A non-admin's view of the notifications info: no ntfy server or topic, only its own subscription. */
  const phoneView = (info, context) => {
    if (context.can("admin")) return info;
    return {
      ...info,
      config: { ...info.config, server: null, topic: null, clickOrigin: null },
      server: null,
      defaultClickOrigin: null,
      webPush: { ...info.webPush, subscriptions: info.webPush.subscriptions.filter((entry) => notifications.subscriptionOwner(entry.id) === context.deviceId) },
    };
  };

  function match(method, segments) {
    let pathMatched = false;
    for (const [routeMethod, pattern, handler] of routes) {
      // A trailing "*name" takes the rest of the path (at least one segment) as an array.
      const rest = pattern.at(-1).startsWith("*");
      if (rest ? segments.length < pattern.length : pattern.length !== segments.length) continue;
      const params = {};
      const ok = pattern.every((part, index) => {
        if (part.startsWith("*")) {
          params[part.slice(1)] = segments.slice(index);
          return true;
        }
        if (part.startsWith(":")) {
          params[part.slice(1)] = segments[index];
          return true;
        }
        return part === segments[index];
      });
      if (!ok) continue;
      pathMatched = true;
      if (routeMethod === method) return { handler, params, scope: scopeOf(routeMethod, pattern), key: routeKey(routeMethod, pattern) };
    }
    return pathMatched ? "method" : null;
  }

  /** A topic's GET route (`{ route }`), or what the stream answers instead (`{ refused }`: what its GET would get, or not watchable). */
  const topicRoute = (topic) => {
    let segments;
    try {
      segments = splitPath(topic);
    } catch {
      return { refused: { ok: false, status: 400, error: "bad path" } };
    }
    const route = match("GET", segments);
    if (route === null) return { refused: { ok: false, status: 404, error: "not found" } };
    if (route === "method") return { refused: { ok: false, status: 405, error: "method not allowed" } };
    return route.key in WATCHABLE ? { route } : { refused: { ok: false, status: 400, error: "not a path a stream can watch", code: "not_watchable" } };
  };
  /** A topic's result for one caller: what its GET would answer, through the route's own handler and scope. */
  const readTopic = async (topic, context) => {
    const { route, refused } = topicRoute(topic);
    if (refused) return refused;
    if (route.scope === null || !context.can(route.scope)) return { ok: false, status: 403, error: LOCAL_ONLY_MESSAGE, code: "local_only" };
    try {
      const result = await route.handler({ method: "GET", url: topic, headers: {}, on: () => {} }, route.params, context);
      if (result instanceof Bots.Reply) return (result.status ?? 200) < 400 ? { ok: true, value: result.body } : { ok: false, status: result.status, error: String(result.body?.error ?? "refused") };
      return { ok: true, value: result };
    } catch (error) {
      if (error instanceof GuardError) return { ok: false, status: error.status, error: error.message, ...(typeof error.code === "string" ? { code: error.code } : {}), ...(typeof error.reason === "string" ? { reason: error.reason } : {}) };
      if (error?.code === "EACCES" || error?.code === "EPERM") return { ok: false, status: 403, error: "permission denied: the launcher can't read a file it manages" };
      throw error;
    }
  };
  const launcherStream = createEventHub({ read: readTopic, intervalOf: (topic) => WATCHABLE[topicRoute(topic).route?.key] ?? null, onError });
  // OpenBots' own Executor changes (a sign-in completed on the return page, an add): a waiting sign-in reads its connection now.
  const offExecutorChange = Executor.onExecutorChange(() => launcherStream.invalidate(["v1", "executor"]));

  const server = http.createServer(async (request, response) => {
    let cors = {};
    try {
      if (!LOOPBACK_PEERS.has(request.socket.remoteAddress ?? "")) return send(response, 403, { error: "loopback only" });
      // Remote access (§7.5): the remote record is read per request, as origins.json is.
      const { record: remote } = activeRemote(paths.controlDir);
      const isRemote = isRemoteRequest(request, remote, "launcher");
      const host = String(request.headers.host ?? "");
      if (!allowedHosts.has(host) && !(remote !== null && host.toLowerCase() === remoteAuthority(remote, "launcher"))) return send(response, 421, { error: "unexpected Host" });
      if (isRemote) {
        const refusal = ownerRefusal(request, remote);
        if (refusal !== null) return send(response, refusal.status, { error: refusal.error, code: refusal.code });
      }
      const origin = request.headers.origin;
      const pathname = String(request.url ?? "").split("?")[0];
      // The CLI's identity check (challenge.mjs): no bearer, so no browser either. `host`: the Host
      // it saw (the remote self-test learns whether Serve passes the name through).
      if (pathname === CHALLENGE_PATH) {
        if (origin !== undefined) return send(response, 403, { error: "not for browsers" });
        if (request.method !== "GET") return send(response, 405, { error: "method not allowed" });
        const nonce = new URL(request.url, "http://127.0.0.1").searchParams.get("nonce") ?? "";
        if (!CHALLENGE_NONCE.test(nonce)) return send(response, 400, { error: "nonce: 32 to 128 base64url characters" });
        return send(response, 200, { proof: challengeProof(token, { port: boundPort, nonce }), api: CONTROL_API_VERSION, host });
      }
      // While remote access is only being checked (pending), the challenge is all a remote request gets.
      if (isRemote && remote.state !== "on") return send(response, 503, { error: "remote access is being checked", code: "remote_pending" });
      if (origin !== undefined) {
        const allowed = isRemote ? origin === remoteUrls(remote).web : extraOrigins.includes(origin) || readAllowedOrigins(paths.controlDir).includes(origin);
        if (!allowed) return send(response, 403, { error: "origin not allowed" });
        // ETag carries a BotState revision for If-Match.
        cors = { "access-control-allow-origin": origin, "access-control-expose-headers": "etag", vary: "Origin" };
      }
      if (request.method === "OPTIONS") {
        if (origin === undefined) return send(response, 400, { error: "not a preflight" });
        response.writeHead(204, {
          ...cors,
          "access-control-allow-methods": "GET, PUT, POST, DELETE",
          "access-control-allow-headers": "authorization, content-type, if-match, if-none-match",
          "access-control-max-age": "600",
        });
        return response.end();
      }
      // A phone's claim: the one call without a bearer. JSON (so a cross-origin call is preflighted,
      // and CORS answers only the pinned origin), the remote web Origin, a few a minute in total.
      if (pathname === "/v1/devices/claim") {
        if (request.method !== "POST") return send(response, 405, { error: "method not allowed" }, cors);
        // The OpenBots app claims with no Origin, as a native client (devices.mjs isNativeClient).
        const native = isNativeClient(request.headers);
        if (!isRemote || (origin === undefined && !native)) return send(response, 403, { error: "a phone claims a code through remote access, from the OpenBots web app or the OpenBots app", code: "remote_only" }, cors);
        const at = Date.now();
        while (claimTimes.length > 0 && at - claimTimes[0] > 60_000) claimTimes.shift();
        if (claimTimes.length >= claimsPerMinute) return send(response, 429, { error: "too many tries; wait a minute", code: "rate_limited" }, cors);
        claimTimes.push(at);
        const body = await readJson(request);
        const claimed = registry.claim({ code: body?.code, label: body?.label, origin, native });
        let pairing;
        try {
          pairing = mintDevicePairing(claimed.device.id);
        } catch (error) {
          registry.revoke(claimed.device.id);
          throw error;
        }
        launcherStream.invalidate(["v1", "devices"]);
        return send(response, 200, { device: claimed.device, controlToken: claimed.token, server: { url: remoteUrls(remote).server, pairingCode: pairing.credential } }, cors);
      }
      // A pairing link's ticket (tickets.mjs): swapped once, within a minute, for the token the web app
      // keeps. No bearer; a local request only; JSON (a cross-origin call is preflighted), and an
      // Origin, when sent, already passed the allowed-origins check above.
      if (pathname === "/v1/pairing/redeem") {
        if (request.method !== "POST") return send(response, 405, { error: "method not allowed" }, cors);
        if (isRemote) return send(response, 403, { error: "This link works only on your computer.", code: "local_only" }, cors);
        const body = await readJson(request, 4096);
        const redeemed = tickets.redeem(body?.ticket);
        if (!redeemed.ok) return send(response, redeemed.code === "bad_ticket" ? 401 : 410, { error: TICKET_REFUSALS[redeemed.code], code: redeemed.code }, cors);
        // This browser's own token (browsers.mjs), bound to the Origin it redeemed from: never the master token.
        const issued = browserRegistry.issue({ id: redeemed.browserId, agent: request.headers["user-agent"], origin });
        launcherStream.invalidate(["v1", "browsers"]);
        return send(response, 200, { controlToken: issued.token, browser: issued.browser }, cors);
      }
      // A browser that holds a token from before per-browser tokens (the old shared one, while it may
      // still be swapped, or the computer's own) swaps it for a token of its own. A local browser
      // request (an Origin, already allowed above), JSON; the bearer is the proof, under the rate limit.
      if (pathname === "/v1/browsers/upgrade") {
        if (request.method !== "POST") return send(response, 405, { error: "method not allowed" }, cors);
        if (isRemote) return send(response, 403, { error: "This works only on your computer.", code: "local_only" }, cors);
        if (origin === undefined) return send(response, 403, { error: "only the OpenBots web app swaps its token", code: "browser_only" }, cors);
        const auth = String(request.headers.authorization ?? "");
        const presented = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        // Its own bucket: a signed-out tab still holding an ended old token, reloading, must not lock the master out.
        const wait = presented === "" ? 0 : limiter.retryAfter("upgrade");
        if (wait > 0) return send(response, 429, { error: "too many wrong tries; wait a minute", code: "rate_limited" }, { ...cors, "retry-after": String(Math.ceil(wait / 1000)) });
        await readJson(request, 1024);
        const agent = request.headers["user-agent"];
        const upgraded = browserRegistry.upgrade(presented, { agent, origin }) ?? (tokenMatches(token, presented) ? browserRegistry.issue({ agent, origin }) : null);
        if (upgraded === null) {
          if (presented !== "") limiter.fail("upgrade");
          return send(response, 401, { error: "OpenBots on your computer doesn't take this browser's old key any more. Connect it again.", code: "upgrade_refused" }, { ...cors, "www-authenticate": "Bearer" });
        }
        launcherStream.invalidate(["v1", "browsers"]);
        return send(response, 200, { controlToken: upgraded.token, browser: upgraded.browser }, cors);
      }
      // A browser on this computer asks to connect (pairingRequests.mjs). No bearer, so it grants
      // nothing by itself: only the code typed on the computer approves it. A local request from an
      // allowed browser Origin (another site's page was refused above), JSON (so it is preflighted).
      if (pathname === BROWSER_REQUESTS && request.method === "POST") {
        if (isRemote) return send(response, 403, { error: "This works only on your computer.", code: "local_only" }, cors);
        if (origin === undefined) return send(response, 403, { error: "only the OpenBots web app asks to connect a browser", code: "browser_only" }, cors);
        await readJson(request, 1024);
        const opened = browserRequests.open({ origin, agent: request.headers["user-agent"] });
        if (!opened.ok) return send(response, 429, { error: REQUEST_REFUSALS[opened.code], code: opened.code }, cors);
        launcherStream.invalidate(["v1", "pairing", "browser-requests"]);
        return send(response, 200, opened.value, cors);
      }
      // The asking browser collects its link once approved: the request's secret, from the Origin it asked from.
      if (pathname === `${BROWSER_REQUESTS}/collect`) {
        if (request.method !== "POST") return send(response, 405, { error: "method not allowed" }, cors);
        if (isRemote) return send(response, 403, { error: "This works only on your computer.", code: "local_only" }, cors);
        if (origin === undefined) return send(response, 403, { error: "only the OpenBots web app asks to connect a browser", code: "browser_only" }, cors);
        const body = await readJson(request, 4096);
        const collected = browserRequests.collect({ id: body?.id, secret: body?.secret, origin });
        if (collected.state === "refused") return send(response, COLLECT_STATUS[collected.code], { error: REQUEST_REFUSALS[collected.code], code: collected.code }, cors);
        if (collected.state === "waiting") {
          // Its page shows the code now: the computer's prompt may ask for it.
          if (collected.shown) launcherStream.invalidate(["v1", "pairing", "browser-requests"]);
          return send(response, 202, { state: "waiting", expiresAt: collected.expiresAt }, cors);
        }
        const link = browserLink();
        collected.done();
        launcherStream.invalidate(["v1", "pairing", "browser-requests"]);
        return send(response, 200, { state: "approved", link }, cors);
      }
      // The asking browser takes its own request back: signed in another way, or its screen went
      // away. The same proof as collect (the secret, the Origin it asked from): never another's.
      if (pathname === `${BROWSER_REQUESTS}/withdraw`) {
        if (request.method !== "POST") return send(response, 405, { error: "method not allowed" }, cors);
        if (isRemote) return send(response, 403, { error: "This works only on your computer.", code: "local_only" }, cors);
        if (origin === undefined) return send(response, 403, { error: "only the OpenBots web app asks to connect a browser", code: "browser_only" }, cors);
        const body = await readJson(request, 4096);
        const withdrawn = browserRequests.withdraw({ id: body?.id, secret: body?.secret, origin });
        if (!withdrawn.ok) return send(response, COLLECT_STATUS[withdrawn.code], { error: REQUEST_REFUSALS[withdrawn.code], code: withdrawn.code }, cors);
        if (withdrawn.withdrawn) launcherStream.invalidate(["v1", "pairing", "browser-requests"]);
        return send(response, 200, { withdrawn: withdrawn.withdrawn }, cors);
      }
      // A Page's view link (pages.mjs): no bearer, since a browser tab opens it; the ticket names one page.
      if (pathname.startsWith(PAGE_VIEW_PREFIX)) {
        if (request.method !== "GET") return send(response, 405, { error: "method not allowed" }, cors);
        const page = pages.serve(pathname.slice(PAGE_VIEW_PREFIX.length));
        return send(response, page.status, page.body, page.headers);
      }
      const auth = String(request.headers.authorization ?? "");
      const presented = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      let device = null;
      let browser = null;
      let guardCaller = false;
      // A guess at a credential (bearerLimit.mjs): a bucket with too many wrong tries refuses its bearers unchecked for a while.
      const bucket = presented === "" ? null : bucketOf(presented);
      // The computer's own token and the guard's are 256-bit random and compared in constant time: no
      // number of tries guesses one, so the right one is always taken. Refusing it while the shared
      // bucket is full would let any wrong bearer (a signed-out tab that keeps calling, any local
      // process) lock out the CLI and the guard's hook, which fails closed: every Bot's tools would stop.
      const own = bucket === "shared" && (tokenMatches(token, presented) || tokenMatches(guardCredential, presented));
      const wait = bucket === null || own ? 0 : limiter.retryAfter(bucket);
      if (wait > 0) return send(response, 429, { error: "too many wrong tries; wait a minute", code: "rate_limited" }, { ...cors, "retry-after": String(Math.ceil(wait / 1000)) });
      const refuse = (code = undefined) => {
        if (bucket !== null) limiter.fail(bucket);
        return send(response, 401, { error: "missing or wrong bearer token", ...(code ? { code } : {}) }, { ...cors, "www-authenticate": "Bearer" });
      };
      if (presented.startsWith("obd_")) {
        device = registry.authenticate(presented);
        // One origin (the router): a same-origin GET carries no Origin. The browser's own
        // Sec-Fetch-Site (a page can't set it) on the one remote name stands for that name's origin;
        // nothing else does (a POST, PUT or DELETE always carries Origin, same-origin too).
        const sameOriginRead =
          isRemote &&
          origin === undefined &&
          request.method === "GET" &&
          request.headers["sec-fetch-site"] === "same-origin" &&
          remote.layout === "one-origin" &&
          host === remoteAuthority(remote, "web");
        const requestOrigin = sameOriginRead ? remoteUrls(remote).web : origin;
        // A device token works only from the Origin it was claimed from (a native one: only from a
        // native client), through remote access.
        if (device === null || !isRemote || !deviceMayCall(device, { origin: requestOrigin, native: isNativeClient(request.headers) })) return refuse();
        registry.touch(device.id);
      } else if (presented.startsWith("obb_")) {
        // A browser's own token (browsers.mjs): on this computer only, from the Origin it redeemed from.
        if (isRemote) return send(response, 403, { error: "This token works only on your computer.", code: "local_only" }, cors);
        browser = browserRegistry.authenticate(presented);
        if (browser === null || !browserMayCall(browser, origin)) return refuse();
        browserRegistry.touch(browser.id);
      } else {
        if (isRemote) return send(response, 403, { error: "This token works only on your computer.", code: "local_only" }, cors);
        guardCaller = tokenMatches(guardCredential, presented);
        if (!guardCaller && !tokenMatches(token, presented)) {
          // The old shared token swaps itself at /v1/browsers/upgrade and nowhere else: say so, without counting it as a guess.
          if (browserRegistry.isLegacy(presented)) return send(response, 401, { error: "this browser's key was replaced; it swaps it for its own", code: "token_replaced" }, { ...cors, "www-authenticate": "Bearer" });
          return refuse();
        }
        if (guardCaller && origin !== undefined) return send(response, 403, { error: "not for browsers" });
      }
      const segments = splitPath(request.url);
      const route = match(request.method, segments);
      if (route === null) return send(response, 404, { error: "not found" }, cors);
      if (route === "method") return send(response, 405, { error: "method not allowed" }, cors);
      const scopes = device !== null ? device.scopes : guardCaller ? GUARD_SCOPES : MASTER_SCOPES;
      // Every route has a scope (scopes.mjs); none means refused (fail closed).
      if (route.scope === null || !scopes.includes(route.scope)) return send(response, 403, { error: LOCAL_ONLY_MESSAGE, code: "local_only", scope: route.scope }, cors);
      // `alive`: whether this credential still signs in (a stream ends once a phone or a browser is revoked).
      const alive = device !== null ? () => registry.authenticate(presented)?.id === device.id : browser !== null ? () => browserRegistry.authenticate(presented)?.id === browser.id : () => true;
      const context = { device, deviceId: device?.id ?? null, browser: browser === null ? null : browserView(browser, browser.id), remote: isRemote, can: (scope) => scopes.includes(scope), cors, origin: origin ?? null, alive };
      const result = await route.handler(request, route.params, context);
      // A write: every stream watching what it may have changed reads it again now.
      if (request.method !== "GET") {
        launcherStream.invalidate(segments);
        if (segments[1] === "devices" || segments[1] === "browsers") launcherStream.reauth();
      }
      if (result instanceof EventStream) return result.start(request, response);
      // A Reply may carry its own status (the computer's 204: no newer frame).
      if (result instanceof Bots.Reply) return send(response, result.status ?? 200, result.body, { ...cors, ...result.headers });
      return send(response, 200, result, cors);
    } catch (error) {
      // With CORS headers, so bot-web can read why (a 409 or 412 is an answer, not an outage).
      if (error instanceof GuardError) {
        // `reason` says which refusal a `code` is (push notifications: notify/egress.mjs), for the UI's sentence.
        const extra = {
          ...(typeof error.code === "string" ? { code: error.code } : {}),
          ...(typeof error.word === "string" ? { word: error.word } : {}),
          ...(typeof error.reason === "string" ? { reason: error.reason } : {}),
          // `detail`: what was done before the refusal (Remove's Bots that lost an app), for the page.
          ...(error.detail !== null && typeof error.detail === "object" && !Array.isArray(error.detail) ? { detail: error.detail } : {}),
        };
        return send(response, error.status, { error: error.message, ...extra }, cors);
      }
      // A file or folder the launcher may not read (a Bot folder chmod'ed by hand): say so.
      if (error?.code === "EACCES" || error?.code === "EPERM") {
        return send(response, 403, { error: `permission denied: the launcher can't read or change ${error.path ? `“${String(error.path).split(/[\\/]/).slice(-2).join("/")}”` : "a file it manages"}` }, cors);
      }
      onError(error);
      return send(response, 500, { error: "internal error" });
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  // Phones unseen for 60 days go (their sessions, pairings and pushes with them), at start and every 6 hours.
  const prune = () => {
    try {
      registry.prune();
    } catch (error) {
      onError(error);
    }
  };
  prune();
  const pruneTimer = setInterval(prune, PRUNE_EVERY_MS);
  pruneTimer.unref();
  // At start: any device-labelled session or pairing no registered phone owns is revoked.
  if (typeof deviceSessions?.reconcile === "function") scheduleSweep(reconcileDevices, 3_000);
  /** Every stream watching /v1/health reads it again now (the supervisor's last word before it stops). */
  server.announceHealth = () => launcherStream.invalidate(["v1", "health"]);
  const close = server.close.bind(server);
  server.close = (callback) => {
    closing.abort();
    return close(callback);
  };
  server.on("close", () => {
    closed = true;
    closing.abort();
    executorLive.close();
    offExecutorChange();
    launcherStream.close();
    if (codexTimer !== null) clearInterval(codexTimer);
    pickup?.stop();
    signIn.close?.();
    clearInterval(pruneTimer);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const bound = server.address().port;
  boundPort = bound;
  allowedHosts = new Set([`127.0.0.1:${bound}`, `localhost:${bound}`, `[::1]:${bound}`]);
  // The T3 guard can be checked only now that this API answers: its tools open on a pass (T3's verdict kept as it is).
  if (ensureOnStart && fs.existsSync(paths.claudeBotsDir)) {
    void (async () => {
      try {
        ensureBotsSettings(paths, { t3GuardProbe: await guardProbe() });
      } catch (error) {
        onError(error);
      }
    })();
  }
  /** Every route's scope-table key (test/devices.test.mjs checks each has a scope). */
  server.routeKeys = () => routes.map(([method, pattern]) => routeKey(method, pattern));
  /**
   * The supervisor saw remote access go off: open claim codes are void; when it turned itself off
   * (drift, not verified), one push says so (notify/control.mjs `remoteOffPush`).
   */
  server.remoteOff = ({ reason = null, automatic = false } = {}) => {
    registry.voidCodes();
    if (automatic) void notifications.remoteOffPush(reason).catch(onError);
  };
  server.devices = registry;
  return server;
}

function found(value) {
  if (value === null || value === undefined) throw new GuardError(404, "not found");
  return value;
}
