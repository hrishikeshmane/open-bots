// Every launcher API route's scope (docs/hld/phone-loop.md §7.6, Appendix B). The master token
// holds every scope but `t3-guard` (MASTER_SCOPES, on a local request only); a phone's device token
// holds DEVICE_SCOPES (devices.mjs): all but `admin`, `device:mint` and `t3-guard`. test/devices.test.mjs fails when a route of the
// running server has no entry here, or an entry names no route.
//
// The rule behind the table: a phone may use Bots and answer them; it may make pushes quieter or
// say less; it may narrow (revoke or suspend a saved rule, sign itself out). It may never widen
// what a Bot can do, where pushes go, or who else gets in. Three routes also check fields, in
// their handlers: PUT /v1/bots/:bot/state (placement, the intro, chats, `knownDestinations`
// appended only: stateScope.mjs; anything else needs `admin`), PUT /v1/notifications (quieter
// only against the current config: notifyApi.mjs `assertQuieterOnly`), PUT /v1/bots/:bot/limits
// (`{ acknowledge }` or `{ resume }` alone: limits/api.mjs). Web Push routes act only on the
// phone's own subscription (notify/control.mjs `assertOwnSubscription`), and a renewal only when
// it is due (server.mjs).
import { CHAT_ROUTE_SCOPES } from "./chatsApi.mjs";
import { COMPUTER_ROUTE_SCOPES } from "./computerApi.mjs";
import { DRAFT_ROUTE_SCOPES } from "./draftsApi.mjs";
import { DRAFT_EDIT_ROUTE_SCOPES } from "./draftEdits.mjs";
import { FILE_ROUTE_SCOPES } from "./files.mjs";
import { PAGE_ROUTE_SCOPES } from "./pages.mjs";
import { STATUS_ROUTE_SCOPES } from "./statusDigest.mjs";
import { HANDOFF_ROUTE_SCOPES } from "./handoffsApi.mjs";
import { OWNER_ROUTE_SCOPES } from "./ownerApi.mjs";
import { PROVIDER_SETUP_ROUTE_SCOPES } from "./providerSetupApi.mjs";
import { SERVICE_ROUTE_SCOPES } from "./serviceApi.mjs";
import { IMPORT_ROUTE_SCOPES } from "./importApi.mjs";
import { ROOM_ROUTE_SCOPES } from "./roomsApi.mjs";
import { EVENT_ROUTE_SCOPES } from "../events/api.mjs";
import { PROACTIVE_ROUTE_SCOPES } from "../proactive/api.mjs";
import { CHANNEL_ROUTE_SCOPES } from "../channels/api.mjs";
import { GUARD_ROUTE_SCOPES, GUARD_SCOPE } from "./t3Guard/api.mjs";

export const ALL_SCOPES = Object.freeze(["read", "approve", "state", "memory", "limits", "push:self", "presence", "device:self", "files", "upload", "computer", "admin", "device:mint", GUARD_SCOPE]);
/**
 * The master token's: every scope but the T3 guard's, which only the guard's own token holds
 * (t3Guard/api.mjs). That token holds nothing else, and no phone or device ever holds it.
 */
export const MASTER_SCOPES = Object.freeze(ALL_SCOPES.filter((scope) => scope !== GUARD_SCOPE));

export const ROUTE_SCOPES = Object.freeze({
  // Files in and out of a Bot folder (files.mjs FILE_ROUTE_SCOPES): a phone reads what a Bot put in
  // `out/` (`files`) and adds to `inbox/` (`upload`: what a message attachment would carry, under the
  // inbox's quota); listing, reading or removing `inbox/` stays on the computer (`admin`).
  ...FILE_ROUTE_SCOPES,
  // A Bot's Pages (pages.mjs): what it rendered for you, like out/, so a phone reads them too.
  ...PAGE_ROUTE_SCOPES,
  // Side chats (chatsApi.mjs CHAT_ROUTE_SCOPES): a phone starts, renames and archives one through
  // its own server session; deleting one, and listing a Bot's chats for its delete, stay on the computer.
  ...CHAT_ROUTE_SCOPES,
  // The status digest (statusDigest.mjs): a read, so a phone may see it too.
  ...STATUS_ROUTE_SCOPES,
  // Rooms (roomsApi.mjs): a phone reads them, writes in them and stops them; making, changing and deleting stay on the computer.
  ...ROOM_ROUTE_SCOPES,
  // A Bot's computer (computerApi.mjs): a phone watches it, takes over (to sign in, solve a check or
  // pay) and signs it out of every site (`computer`); turning it on or off stays on the computer.
  ...COMPUTER_ROUTE_SCOPES,
  // "Describe a Bot" (draftsApi.mjs): a model turn on the computer's server, so it stays on the computer.
  ...DRAFT_ROUTE_SCOPES,
  "GET /v1/health": "read",
  // One stream of watched GET paths (launcherEvents.mjs): each topic is checked against its own
  // route's scope here, so a phone sees on the stream only what its GETs would show.
  "GET /v1/stream": "read",
  "GET /v1/bots-provider": "read",
  "POST /v1/bots-provider/ensure": "admin",
  "PUT /v1/bots-provider/ask-rules": "admin",
  "PUT /v1/bots-provider/options": "admin",
  "GET /v1/codex-bots": "read",
  "POST /v1/codex-bots/ensure": "admin",
  "GET /v1/codex-bots/folder/:bot": "read",
  "POST /v1/bots/edit-check": "approve",
  "POST /v1/codex-bots/approval-check": "approve",
  "POST /v1/codex-bots/call-result": "read",
  "GET /v1/executor": "admin",
  "GET /v1/executor/catalog": "admin",
  "POST /v1/executor/sign-in": "admin",
  "POST /v1/executor/sign-in/complete": "admin",
  "POST /v1/executor/sign-in/submit": "admin",
  "GET /v1/executor/sign-in-keys": "admin",
  "PUT /v1/executor/sign-in-keys/:family": "admin",
  "DELETE /v1/executor/sign-in-keys/:family": "admin",
  "POST /v1/executor/accounts/:id/rename": "admin",
  "GET /v1/executor/connections/:id": "admin",
  "POST /v1/executor/connections/:id/cancel": "admin",
  "POST /v1/executor/disconnect": "admin",
  "POST /v1/executor/turn-on": "admin",
  "POST /v1/executor/remote": "admin",
  "GET /v1/executor/available": "admin",
  "GET /v1/executor/icons/:file": "read",
  "GET /v1/executor/live": "read",
  "POST /v1/executor/apps": "admin",
  "POST /v1/executor/apps/custom": "admin",
  "POST /v1/executor/apps/remove": "admin",
  "POST /v1/executor/held/release": "admin",
  "GET /v1/connectors": "read",
  "POST /v1/connectors/refresh": "admin",
  // Turning a tool back on widens what Bots can do: on the computer only, like a grant.
  "PUT /v1/connectors/tools-off": "admin",
  "GET /v1/connectors/:bot": "read",
  "DELETE /v1/connectors/:bot": "admin",
  "PUT /v1/connectors/:bot/grants": "admin",
  "GET /v1/connectors/:bot/audit": "read",
  "GET /v1/connectors/:bot/allowlist": "read",
  "PUT /v1/connectors/:bot/allowlist": "admin",
  "GET /v1/connectors/:bot/manifest": "read",
  "PUT /v1/connectors/:bot/manifest": "admin",
  "GET /v1/connectors/:bot/bundle/:file": "admin",
  "PUT /v1/connectors/:bot/bundle/:file": "admin",
  "DELETE /v1/connectors/:bot/bundle/:file": "admin",
  "GET /v1/notifications": "read",
  "PUT /v1/notifications": "push:self",
  "POST /v1/notifications/test": "admin",
  "POST /v1/notifications/webpush/key": "push:self",
  "PUT /v1/notifications/webpush/subscriptions": "push:self",
  "DELETE /v1/notifications/webpush/subscriptions/:id": "push:self",
  "POST /v1/notifications/webpush/subscriptions/:id/test": "push:self",
  "PUT /v1/presence": "presence",
  "GET /v1/bots": "read",
  "GET /v1/bots/:bot/state": "read",
  "PUT /v1/bots/:bot/state": "state",
  "DELETE /v1/bots/:bot/state": "admin",
  // What deleting the folder would remove (names of checkouts and unreadable paths, walked by
  // path): the delete dialog's, on the computer (round 4: a phone has no use for it).
  "GET /v1/bots/:bot/folder": "admin",
  "POST /v1/bots/:bot/folder": "admin",
  "DELETE /v1/bots/:bot/folder": "admin",
  "GET /v1/bots/:bot/spec": "read",
  "GET /v1/bots/:bot/memory": "read",
  "GET /v1/bots/:bot/memory/*path": "read",
  "PUT /v1/bots/:bot/memory/*path": "memory",
  "GET /v1/limits": "read",
  "PUT /v1/limits": "admin",
  "GET /v1/bots/:bot/limits": "read",
  "PUT /v1/bots/:bot/limits": "limits",
  "DELETE /v1/bots/:bot/limits": "admin",
  "POST /v1/bots/:bot/allow-edit": "approve",
  "GET /v1/bots/:bot/edit-grant": "read",
  "DELETE /v1/bots/:bot/edit-grant": "approve",
  "GET /v1/bots/:bot/rules": "read",
  "POST /v1/bots/:bot/rules/check": "read",
  "POST /v1/bots/:bot/rules": "admin",
  "DELETE /v1/bots/:bot/rules/:rule": "approve",
  "POST /v1/bots/:bot/rules/:rule/suspend": "approve",
  "POST /v1/bots/:bot/rules/:rule/resume": "admin",
  "GET /v1/bots/:bot/rules/uses": "read",
  "GET /v1/bots/:bot/rules/closers": "read",
  "POST /v1/rules/claims": "approve",
  "GET /v1/permissions": "read",
  "PUT /v1/permissions": "admin",
  "DELETE /v1/rules/claims": "approve",
  // Routines' clock (../limits/clock.mjs): reading is `read`; making or changing a routine binds
  // automatic work to a Bot, which stays on the computer.
  "GET /v1/routines/clock": "read",
  "PUT /v1/routines/clock": "admin",
  "PUT /v1/routines/clock/:task": "admin",
  "DELETE /v1/routines/clock/:task": "admin",
  "POST /v1/routines/clock/claims": "admin",
  "POST /v1/routines/clock/claims/release": "admin",
  "POST /v1/devices/codes": "device:mint",
  // A pairing link's one-time ticket for the master token: the computer only.
  "POST /v1/pairing/tickets": "device:mint",
  // Browsers on this computer asking to connect (pairingRequests.mjs): only the computer's own
  // token sees them, approves one by its code or says Not now. The ask and its collect carry no
  // bearer and are answered before this table (server.mjs), like the ticket's redeem.
  "GET /v1/pairing/browser-requests": "device:mint",
  "POST /v1/pairing/browser-requests/approve": "device:mint",
  "DELETE /v1/pairing/browser-requests": "device:mint",
  "GET /v1/devices": "admin",
  "DELETE /v1/devices": "admin",
  "GET /v1/devices/self": "device:self",
  "DELETE /v1/devices/self": "device:self",
  "POST /v1/devices/self/renew": "device:self",
  "POST /v1/devices/self/renewed": "device:self",
  "DELETE /v1/devices/:id": "admin",
  // This computer's browsers (browsers.mjs): a phone never lists or signs out a browser.
  "GET /v1/browsers": "admin",
  "DELETE /v1/browsers": "admin",
  "DELETE /v1/browsers/self": "admin",
  "DELETE /v1/browsers/:id": "admin",
  "GET /v1/remote": "admin",
  "GET /v1/remote/setup": "admin",
  "POST /v1/remote/check": "admin",
  "POST /v1/remote/off": "admin",
  // Turning it on widens who can reach this computer: the computer's own token only, as Add a phone.
  "POST /v1/remote/on": "device:mint",
  // Handoffs (handoffsApi.mjs): a phone reads the ledger (peer bubbles and cards come only from it);
  // every tap, Always allow included, stays on the computer in phase 1.
  ...HANDOFF_ROUTE_SCOPES,
  // The owner's name (ownerApi.mjs): a phone shows it; changing it stays on the computer.
  ...OWNER_ROUTE_SCOPES,
  // Connect Claude (providerSetupApi.mjs): installing a program and signing the Bots in change the computer.
  ...PROVIDER_SETUP_ROUTE_SCOPES,
  ...SERVICE_ROUTE_SCOPES,
  // Bring in from Claude Code and Codex (importApi.mjs): reads the owner's agent homes, so the computer's only.
  ...IMPORT_ROUTE_SCOPES,
  // A draft edited in place (draftEdits.mjs): handed over before its Allow, so a phone that may answer a card may edit it.
  ...DRAFT_EDIT_ROUTE_SCOPES,
  // Event triggers (../events/api.mjs): reading is `read`; making, changing or removing one binds
  // automatic work to a Bot, which stays on the computer.
  ...EVENT_ROUTE_SCOPES,
  // The morning brief and check-ins (../proactive/api.mjs): reading is `read`; a phone may turn them
  // off (`limits`, the handler refuses turning one on without `admin`); a look now is the computer's.
  ...PROACTIVE_ROUTE_SCOPES,
  // Channels (../channels/api.mjs): a phone reads them and re-arms a channel's session with the
  // link it posted; connecting, pairing, changing and disconnecting stay on the computer.
  ...CHANNEL_ROUTE_SCOPES,
  // The T3 guard (t3Guard/api.mjs): a Claude Bot session's PreToolUse hook, with the guard's own token only.
  ...GUARD_ROUTE_SCOPES,
});

/** The table key of a route: `METHOD /v1/a/:b/*c`. */
export const routeKey = (method, pattern) => `${method} /${pattern.join("/")}`;

/** A route's scope, or null (no entry: the server refuses the request, fail closed). */
export const scopeOf = (method, pattern) => ROUTE_SCOPES[routeKey(method, pattern)] ?? null;

/** The message a phone sees for a route it may not use. */
export const LOCAL_ONLY_MESSAGE = "Change this on your computer.";
