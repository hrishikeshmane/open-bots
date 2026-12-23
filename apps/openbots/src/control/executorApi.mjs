// Control API routes for apps (Executor): its status, its catalog, getting it ready, adding and
// removing apps, signing in inside OpenBots, and the connect flow. The table, and every check before
// a handler, are server.mjs's; the scopes are scopes.mjs's.
//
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
//   POST   /v1/executor/connections/:id/cancel {keep?} → cancelled, or completed with its account when it can't be undone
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
import * as Executor from "./executor.mjs";
import * as ExecutorApps from "./executorApps.mjs";
import { iconReply } from "./executorIcons.mjs";
import { liveStream } from "./executorLive.mjs";
import * as ExecutorRemote from "./executorRemote.mjs";
import { sidecarStatus } from "./executorSidecar.mjs";
import * as SignIn from "./executorSignIn.mjs";
import { GuardError } from "./fsguard.mjs";
import * as Grants from "./grants.mjs";

/**
 * `executorConfig()`: the Executor config, read per request; `executorLive`: the one live feed
 * (executorLive.mjs); `allowedOrigin(origin)`: a bot-web origin a sign-in may return to;
 * `startTurnOn()` gets apps ready in the background, `turnOnState()` is how far that got;
 * `devHostProblem()`: a dev launcher's stand-in for this computer's Executor problem.
 */
export function executorRoutes({ paths, readJson, query, executorConfig, executorLive, allowedOrigin, devHostProblem, startTurnOn, turnOnState }) {
  /** Connections whose completion already refreshed the Bots granted their app. */
  const refreshedConnections = new Set();
  return [
    // Executor (executor.mjs): status, the grantable catalog, the connect flow, disconnect.
    // A dev launcher whose apps step starts the fake Executor (QA) has no glibc to need.
    ["GET", ["v1", "executor"], async () => ({ ...(await Executor.executorStatus(paths, { dev: paths.dev, sidecar: (config) => sidecarStatus(paths, config), ...devHostProblem() })), turnOn: turnOnState(), heldApps: ExecutorApps.heldApps(paths) })],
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
      const body = await readJson(request, 1024);
      const ended = await Executor.cancelConnection(paths, executorConfig(), params.id, { keep: body?.keep === true });
      // Undone, or finished after all: Bots granted the app follow, as after a Disconnect or a sign-in.
      if (ended.state === "completed" || ended.undone) ended.refreshed = await Grants.refreshGrants(paths, {}, { dev: paths.dev });
      return ended;
    }],
    ["POST", ["v1", "executor", "disconnect"], async (request) => {
      const result = await Executor.disconnect(paths, executorConfig(), await readJson(request));
      return { ...result, refreshed: await Grants.refreshGrants(paths, {}, { dev: paths.dev }) };
    }],
  ];
}
