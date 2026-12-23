// Signing in to an app inside OpenBots (docs/design/apps-v2.md §2, research 22 §11 steps 1, 4, 5, 7).
// No Executor page: the launcher drives Executor's account-connection API with its key, and the
// browser only ever sees the service's own sign-in page and OpenBots' return page.
//
//   POST /v1/account-connections                 a connection for one app requirement (`account`: sign in again)
//   POST /v1/account-connections/oauth/setup     the method's mode: `automatic` (DCR) or `client-required`
//   POST /v1/account-connections/oauth/start     → the service's authorizationUrl, returning to
//                                                  <bot-web origin>/apps/callback (our page)
//   POST /v1/account-connections/oauth/find      the connection a callback's `state` belongs to
//   POST /v1/account-connections/oauth/complete  the callback URL → the account, linked
//   POST /v1/apps/:app/credential-checks         a key's dry run (does the service accept it?)
//   POST /v1/account-connections/submit          a key or credentials → the account, linked
//   GET|POST|PATCH|DELETE /v1/oauth-clients      the owner's own sign-in keys (Google, Microsoft), by issuer
//   PATCH /v1/accounts/:id                       rename an account
//
// Every refusal is a GuardError with a `code` the page puts in plain words (bot-kit
// `signInErrorText`); Executor's own words go only into `detail.raw` (Settings › Diagnostics,
// "Copy details"). Nothing here grants an app to a Bot.
import * as crypto from "node:crypto";

import { cancelledHere, executorRequest, invalidateCatalog, readFakeFixture, readPrior, rememberPrior, validateLocalOrigin, writeFakeFixture } from "./executor.mjs";
import { GOOGLE_ISSUER, keyFamily, MICROSOFT_ISSUERS, requirementView } from "./executorShape.mjs";
import { allowedHttpOrigins, restartSidecar, updateManagedConfig } from "./executorSidecar.mjs";
import { GuardError } from "./fsguard.mjs";

export const CALLBACK_PATH = "/apps/callback";
const OWNER = "local";
const APP_ID = /^[A-Za-z0-9_-]{1,128}$/;
const NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_FIELD = 8 * 1024;
const MAX_CALLBACK = 8 * 1024;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const refuse = (status, message, code, raw) => {
  const error = new GuardError(status, message, code);
  if (raw) error.detail = { raw: String(raw).slice(0, 600) };
  return error;
};

function idOf(value, pattern, what) {
  if (typeof value !== "string" || !pattern.test(value)) throw new GuardError(400, `invalid ${what}`);
  return value;
}

// ---- where the sign-in comes back --------------------------------------------------------

/**
 * The bot-web origin a sign-in returns to: the tab's own (so the return page shares its storage and
 * its BroadcastChannel), only a loopback http origin this launcher allows. A phone can't be the
 * return address (the service would send the browser to the computer's loopback): 409 `phone`.
 */
export function returnOrigin({ origin, remote = false, allowed = () => false }) {
  if (remote) throw new GuardError(409, "Sign in from your computer.", "phone");
  if (typeof origin !== "string") throw new GuardError(400, "a sign-in starts from the OpenBots web app on this computer", "no_return");
  let valid;
  try {
    valid = validateLocalOrigin(origin);
  } catch {
    throw new GuardError(400, "a sign-in returns only to OpenBots on this computer (http://127.0.0.1 or localhost)", "no_return");
  }
  if (!allowed(valid)) throw new GuardError(403, "origin not allowed", "no_return");
  return valid;
}

/** The return address for an origin: `<origin>/apps/callback`. Fixed: a stored Google key lists it exactly. */
export const redirectUriFor = (origin) => `${origin}${CALLBACK_PATH}`;

/**
 * A managed Executor sends a browser only to http origins it was told about
 * (`EXECUTOR_URL_ALLOW_HTTP_ORIGINS`); one it wasn't started with is recorded and Executor restarts
 * once (the launcher's own origins are there from the start). An external Executor's environment is
 * its owner's: `openbots executor setup --external` says what to add.
 */
export async function allowReturnOrigin(paths, config, origin, { restart = defaultRestart } = {}) {
  if (config.mode !== "managed" || allowedHttpOrigins(paths, config).includes(origin)) return config;
  // From executor.json as it is now (updateManagedConfig): apps turned off since the request read it stay off.
  const next = await updateManagedConfig(paths, (now) => (allowedHttpOrigins(paths, now).includes(origin) ? now : { ...now, callbackOrigins: [...(now.callbackOrigins ?? []), origin] }));
  await restart(paths, next);
  return next;
}

async function defaultRestart(paths, config) {
  const { probeExecutor } = await import("./executor.mjs");
  await restartSidecar(paths, { probe: () => probeExecutor(config), timeoutMs: 60_000 });
}

// ---- Executor's refusals in codes --------------------------------------------------------

/** An OAuthCompletionFailed/OAuthSetupFailed reason, or an OAuth `error` parameter, as a code. */
export function reasonCode(reason) {
  switch (reason) {
    case "denied":
    case "access_denied":
      return "cancelled";
    case "redirect_mismatch":
    case "invalid_redirect":
    case "redirect_uri_mismatch":
    case "invalid_redirect_uri":
      return "redirect_mismatch";
    case "sign_in_expired":
    case "sign_in_not_found":
    case "sign_in_replaced":
    case "sign_in_used":
      return "expired";
    case "invalid_scope":
    case "scope_exceeded":
      return "missing_permission";
    case "client_unavailable":
    case "client_registration_required":
    case "client_not_approved":
      return "client_required";
    case "invalid_client":
    case "registered_client_rejected":
      return "client_rejected";
    case "service_unavailable":
    case "rate_limited":
      return "down";
    default:
      return "failed";
  }
}

/** Executor's error as a GuardError with a plain code (its own words kept for Diagnostics). */
export function signInFailure(error) {
  if (!(error instanceof GuardError) || error.code !== undefined) return error;
  const tag = error.executor?.tag ?? error.tag ?? null;
  const fields = error.executor?.fields ?? {};
  const raw = error.message;
  if (tag === "unreachable") return refuse(503, "Apps aren't running.", "apps_down", raw);
  if (tag === "OAuthCompletionFailed" || tag === "OAuthSetupFailed") {
    const code = reasonCode(fields.reason);
    return refuse(code === "failed" ? 502 : 409, `sign-in failed (${fields.reason ?? "unknown"})`, code, raw);
  }
  if (tag === "OAuthClientUnavailable") return refuse(409, "this sign-in needs your own sign-in key", "client_required", raw);
  if (tag === "OAuthClientNotFound") return refuse(409, "that sign-in key is gone", "client_required", raw);
  if (tag === "AccountConnectionNotFound" || tag === "AccountConnectionClosed") return refuse(409, "this sign-in is over", "expired", raw);
  if (tag === "AccountConnectionTargetChanged") return refuse(409, "the app changed; start again", "expired", raw);
  if (tag === "AccountConnectionRefused") return refuse(403, "this account can't be connected here", "refused", raw);
  if (tag === "AccountFieldsInvalid") return refuse(422, "these fields don't match the app's", "fields_invalid", raw);
  // beta.87: the app's own check of the account refused it while saving (submit, or an OAuth completion).
  if (tag === "AccountCheckRefused") return refuse(422, "the service didn't accept this key", "key_rejected", fields.appMessage ?? raw);
  if (/redirect/i.test(raw)) return refuse(409, "the return address was refused", "return_refused", raw);
  return refuse(error.status >= 500 ? 502 : 409, "the sign-in didn't work", "failed", raw);
}

const executor = async (config, method, route, options) => {
  try {
    return await executorRequest(config, method, route, options);
  } catch (error) {
    throw signInFailure(error);
  }
};

// ---- starting a sign-in ------------------------------------------------------------------

/** The app's requirement as Executor declares it: `{ provider, scope, view }`. */
async function requirementOf(config, appId, requirement) {
  const apps = await executor(config, "GET", "/v1/apps?owner=local");
  const app = (Array.isArray(apps) ? apps : []).find((candidate) => candidate?.id === appId);
  if (!app) throw new GuardError(404, "That app isn't added any more.", "app_missing");
  const declared = app.requirements?.accounts?.[requirement];
  if (!isRecord(declared)) throw new GuardError(404, "That app doesn't sign in this way any more.", "app_missing");
  return { provider: declared.provider, scope: declared.scope === "app" ? "app" : "user", view: requirementView(requirement, declared), name: app.name };
}

/** A sign-in page OpenBots may open: https, or http on loopback (a local stand-in). */
function safeAuthorizationUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new GuardError(502, "the sign-in page address didn't read", "failed");
  }
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new GuardError(502, "the sign-in page isn't https", "failed");
  if (url.username || url.password) throw new GuardError(502, "the sign-in page address carries credentials", "failed");
  return url.href;
}

/** The owner's stored manual sign-in keys for an issuer (`oac_…`), newest first. */
async function storedClients(config, issuer = null) {
  const listed = await executor(config, "GET", `/v1/oauth-clients?owner=${OWNER}${issuer ? `&issuer=${encodeURIComponent(issuer)}` : ""}`);
  return (Array.isArray(listed) ? listed : []).filter((client) => isRecord(client) && typeof client.id === "string" && client.source !== "registered");
}

/**
 * POST /v1/executor/sign-in { app, requirement, method?, account?, label?, client? }: starts
 * signing in to one app requirement. Answers one of:
 *   { kind: "redirect", connection, authorizationUrl, expiresAt, redirectUri }   open it (the popup)
 *   { kind: "completed", connection, account }                                    done already
 *   { kind: "fields", connection, method, fields, providerName }                  the key form
 *   { kind: "client-required", connection, family, issuer, redirectUri, method }  the sign-in key card (§2.2)
 * `account`: sign that account in again (grants naming it keep working). `client: { id }` uses a
 * stored key; none given, a stored manual key for the method's issuer is used when there is one.
 */
export async function startSignIn(paths, config, body, { origin }) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  if (!isRecord(body)) throw new GuardError(400, "body must be { app, requirement }");
  const app = idOf(body.app, APP_ID, "app id");
  const requirement = idOf(body.requirement, NAME, "requirement");
  const account = body.account === undefined ? undefined : idOf(body.account, ID, "account id");
  const label = typeof body.label === "string" && body.label.trim().length > 0 ? body.label.trim().slice(0, 120) : undefined;
  if (config.mode === "fake") return fakeStart(config, { app, requirement, account, method: body.method });
  const redirectUri = redirectUriFor(origin);
  config = await allowReturnOrigin(paths, config, origin);
  const declared = await requirementOf(config, app, requirement);
  const methods = declared.view.methods;
  const asked = typeof body.method === "string" ? methods.find((candidate) => candidate.method === body.method) : null;
  if (typeof body.method === "string" && !asked) throw new GuardError(400, "that app doesn't sign in that way", "bad_method");
  // A browser sign-in first (apps-v2 §2), unless a key was asked for.
  const method = asked ?? methods.find((candidate) => candidate.type === "oauth2" && candidate.grant !== "client_credentials") ?? methods[0];
  if (!method) throw new GuardError(409, "this app has no way to sign in", "failed");
  const connection = await executor(config, "POST", "/v1/account-connections", { body: { owner: OWNER, target: { app, requirement, scope: declared.scope }, ...(account ? { account } : {}) } });
  if (!isRecord(connection) || typeof connection.id !== "string") throw new GuardError(502, "no connection was made", "failed");
  if (method.type !== "oauth2" || method.grant === "client_credentials") {
    return { kind: "fields", connection: connection.id, method: method.method, label: method.label, fields: method.fields ?? [], providerName: declared.view.providerName, expiresAt: connection.expiresAt ?? null };
  }
  let client = isRecord(body.client) && typeof body.client.id === "string" && ID.test(body.client.id) ? { id: body.client.id } : undefined;
  if (client === undefined) {
    const setup = await executor(config, "POST", "/v1/account-connections/oauth/setup", { body: { owner: OWNER, provider: declared.provider, method: method.method, redirectUri } });
    if (setup?.mode === "client-required") {
      const issuer = typeof setup.issuer === "string" ? setup.issuer : (method.issuer ?? null);
      const stored = await storedClients(config, issuer).catch(() => []);
      if (stored.length > 0) client = { id: stored[0].id };
      else return { kind: "client-required", connection: connection.id, method: method.method, family: keyFamily(issuer) ?? method.family ?? null, issuer, redirectUri, providerName: declared.view.providerName };
    }
  }
  const started = await executor(config, "POST", "/v1/account-connections/oauth/start", { body: { connection: connection.id, owner: OWNER, method: method.method, redirectUri, ...(label ? { label } : {}), ...(client ? { client } : {}) } });
  if (started?.status === "completed" && isRecord(started.account)) {
    invalidateCatalog();
    return { kind: "completed", connection: connection.id, account: { id: started.account.id, label: started.account.label ?? started.account.id } };
  }
  if (started?.status !== "redirect") throw new GuardError(502, "the sign-in didn't start", "failed");
  return { kind: "redirect", connection: connection.id, authorizationUrl: safeAuthorizationUrl(started.authorizationUrl), expiresAt: started.expiresAt ?? null, redirectUri: started.redirectUri ?? redirectUri };
}

// ---- finishing it on our return page -----------------------------------------------------

/** The return page's own URL, as a browser landed on it: our path on an allowed origin, with the service's answer. */
export function parseCallbackUrl(raw, { allowed = () => false } = {}) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_CALLBACK) throw new GuardError(400, "callbackUrl must be the return page's URL", "bad_callback");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new GuardError(400, "callbackUrl must be the return page's URL", "bad_callback");
  }
  if (url.pathname !== CALLBACK_PATH || url.username || url.password) throw new GuardError(400, "callbackUrl must be the return page's URL", "bad_callback");
  let origin;
  try {
    origin = validateLocalOrigin(url.origin);
  } catch {
    throw new GuardError(400, "callbackUrl must be the return page's URL", "bad_callback");
  }
  if (!allowed(origin)) throw new GuardError(403, "origin not allowed", "bad_callback");
  return url;
}

/** A sign-in cancelled in OpenBots (or timed out there), whatever its window said later. */
function overHere(why, target = {}) {
  const error = refuse(409, why === "cancelled" ? "this sign-in was cancelled" : "this sign-in is over", why);
  error.detail = target;
  return error;
}

/**
 * POST /v1/executor/sign-in/complete { callbackUrl }: our return page posts the URL it landed on.
 * The service said no (`error=`): its code, and the sign-in is cancelled. Otherwise Executor finds
 * the connection by its `state` and completes it: `{ account, app, appName, connection }`. One cancelled in
 * OpenBots meanwhile (its window was left open) is `cancelled`, never finished.
 */
export async function completeSignIn(paths, config, body, { allowed }) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  const url = parseCallbackUrl(body?.callbackUrl, { allowed });
  if (config.mode === "fake") throw new GuardError(409, "the fake Executor signs in by itself", "failed");
  const found = await executor(config, "POST", "/v1/account-connections/oauth/find", { body: { owner: OWNER, callbackUrl: url.href } });
  if (!isRecord(found) || typeof found.id !== "string") throw new GuardError(409, "this sign-in is over", "expired");
  const target = { app: found.target?.app ?? null, appName: found.target?.name ?? null, connection: found.id };
  const over = async () => {
    const why = await cancelledHere(found.id);
    if (why !== null) throw overHere(why, target);
  };
  await over();
  if (found.state?.status === "cancelled") throw overHere("cancelled", target);
  const said = url.searchParams.get("error");
  if (said) {
    await executor(config, "POST", `/v1/account-connections/${encodeURIComponent(found.id)}/cancel?owner=${OWNER}`, { body: {} }).catch(() => null);
    const error = refuse(409, `the service said ${said}`, reasonCode(said), `${said}: ${url.searchParams.get("error_description") ?? ""}`);
    error.detail = { ...error.detail, ...target };
    throw error;
  }
  // While it still waits (its page loaded twice finds it finished: the account is no longer new).
  if (found.state?.status === "pending") rememberPrior(found.id, await readPrior(config));
  try {
    const account = await executor(config, "POST", "/v1/account-connections/oauth/complete", { body: { connection: found.id, owner: OWNER, callbackUrl: url.href } });
    invalidateCatalog();
    // Cancelled as it finished: the account is gone again.
    await over();
    return { ...target, account: { id: String(account?.id ?? ""), label: String(account?.label ?? account?.id ?? "") } };
  } catch (error) {
    if (error instanceof GuardError && error.code === "expired") await over();
    if (error instanceof GuardError) error.detail = { ...(error.detail ?? {}), ...target };
    throw error;
  }
}

// ---- a key or credentials ----------------------------------------------------------------

function fieldsOf(value) {
  if (!isRecord(value)) throw new GuardError(400, "fields must be an object", "fields_invalid");
  const entries = Object.entries(value).slice(0, 16);
  for (const [name, field] of entries) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(name) || typeof field !== "string" || field.length > MAX_FIELD) throw new GuardError(400, "fields must be short strings", "fields_invalid");
  }
  return Object.fromEntries(entries.map(([name, field]) => [name, field.trim()]));
}

/**
 * POST /v1/executor/sign-in/submit { connection, method, fields, label?, check? }: a key or
 * credentials. With `check` (the default) the service is asked first, where the app can: a key it
 * refuses is 422 `key_rejected`; one it couldn't check is 409 `check_failed` (the form offers
 * Connect anyway: `check: false`). Then Executor saves it: `{ account }`.
 */
export async function submitSignIn(paths, config, body) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  if (!isRecord(body)) throw new GuardError(400, "body must be { connection, method, fields }");
  const connection = idOf(body.connection, ID, "connection id");
  const method = idOf(body.method, NAME, "method");
  const fields = fieldsOf(body.fields);
  const label = typeof body.label === "string" && body.label.trim().length > 0 ? body.label.trim().slice(0, 120) : undefined;
  if (config.mode === "fake") return fakeSubmit(config, { connection, fields, check: body.check !== false });
  if (body.check !== false) {
    const current = await executor(config, "GET", `/v1/account-connections/${encodeURIComponent(connection)}?owner=${OWNER}`);
    const app = current?.target?.app;
    if (typeof app === "string" && APP_ID.test(app)) {
      let checked = null;
      try {
        // beta.37 answers a connection's provider as `{ id, definition }`; the check takes the id.
        const provider = typeof current.provider === "string" ? current.provider : current.provider?.id;
        checked = await executorRequest(config, "POST", `/v1/apps/${encodeURIComponent(app)}/credential-checks?owner=${OWNER}`, { body: { provider, method, fields } });
      } catch (error) {
        // An app that can't check keys is no refusal; anything else is "couldn't check".
        if (!/Unsupported|NotCheckable|not checkable|HealthUnavailable/i.test(String(error?.message ?? ""))) throw refuse(409, "couldn't check the key", "check_failed", error?.message);
      }
      if (checked?.status === "credentials_rejected" || checked?.status === "forbidden") throw refuse(422, "the service didn't accept this key", "key_rejected", checked.message ?? checked.status);
      if (checked?.status === "upstream_unavailable" || checked?.status === "check_failed") throw refuse(409, "couldn't check the key", "check_failed", checked.message ?? checked.status);
    }
  }
  const prior = await readPrior(config);
  // One already finished is refused below, and what is there now is no longer from before it.
  const waiting = await executor(config, "GET", `/v1/account-connections/${encodeURIComponent(connection)}?owner=${OWNER}`);
  if (waiting?.state?.status === "pending") rememberPrior(connection, prior);
  const account = await executor(config, "POST", "/v1/account-connections/submit", { body: { connection, owner: OWNER, method, fields, ...(label ? { label } : {}) } });
  invalidateCatalog();
  // Cancelled as it was saved: the account is gone again.
  const why = await cancelledHere(connection);
  if (why !== null) throw overHere(why);
  return { account: { id: String(account?.id ?? ""), label: String(account?.label ?? account?.id ?? "") } };
}

// ---- the owner's sign-in keys (Google, Microsoft) ----------------------------------------

/** Which issuers a key family's one key is stored under (research 22 §11 step 5: Microsoft is two). */
export const familyIssuers = (family) => (family === "google" ? [GOOGLE_ISSUER] : family === "microsoft" ? [...MICROSOFT_ISSUERS] : []);

const keyView = (client) => ({ id: client.id, issuer: client.issuer ?? null, clientId: client.clientId, hasSecret: client.hasSecret === true, family: keyFamily(client.issuer), createdAt: client.createdAt ?? null });

/** GET /v1/executor/sign-in-keys: `{ keys: [{ family, clientId, issuers, ids }] }`, one per family. Never a secret. */
export async function listSignInKeys(config) {
  if (config === null) return { keys: [] };
  const clients = config.mode === "fake" ? (readFakeFixture(config).oauthClients ?? []) : await storedClients(config);
  const byFamily = new Map();
  for (const client of clients.map(keyView)) {
    if (client.family === null) continue;
    const entry = byFamily.get(client.family) ?? { family: client.family, clientId: client.clientId, issuers: [], ids: [], hasSecret: client.hasSecret, createdAt: client.createdAt };
    entry.issuers.push(client.issuer);
    entry.ids.push(client.id);
    byFamily.set(client.family, entry);
  }
  return { keys: [...byFamily.values()] };
}

/**
 * PUT /v1/executor/sign-in-keys/:family { clientId, clientSecret }: saves (or replaces) the one
 * key for Google or Microsoft under each of its issuers, so every app of that family signs in with
 * it. The secret goes to Executor (encrypted there) and is never returned.
 */
export async function saveSignInKey(config, family, body) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  const issuers = familyIssuers(family);
  if (issuers.length === 0) throw new GuardError(404, "no such sign-in key");
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : "";
  const clientSecret = typeof body?.clientSecret === "string" ? body.clientSecret.trim() : "";
  if (!/^[\x21-\x7e]{4,512}$/.test(clientId)) throw new GuardError(400, "Paste the Client ID.", "client_id");
  if (clientSecret.length > 0 && !/^[\x21-\x7e]{4,512}$/.test(clientSecret)) throw new GuardError(400, "Paste the Client secret.", "client_secret");
  if (family === "google" && clientSecret.length === 0) throw new GuardError(400, "Paste the Client secret.", "client_secret");
  if (config.mode === "fake") {
    const fixture = readFakeFixture(config);
    fixture.oauthClients = [...(fixture.oauthClients ?? []).filter((client) => !issuers.includes(client.issuer)), ...issuers.map((issuer) => ({ id: `oac_fake_${crypto.randomBytes(4).toString("hex")}`, issuer, clientId, hasSecret: clientSecret.length > 0, source: "manual", createdAt: new Date().toISOString() }))];
    writeFakeFixture(config, fixture);
    return listSignInKeys(config);
  }
  const existing = await storedClients(config);
  for (const issuer of issuers) {
    const current = existing.find((client) => client.issuer === issuer);
    const secret = clientSecret.length > 0 ? { clientSecret } : {};
    if (current) await executor(config, "PATCH", `/v1/oauth-clients/${encodeURIComponent(current.id)}`, { body: { owner: OWNER, clientId, ...secret } });
    else await executor(config, "POST", "/v1/oauth-clients", { body: { owner: OWNER, issuer, clientId, ...secret } });
  }
  invalidateCatalog();
  return listSignInKeys(config);
}

/** DELETE /v1/executor/sign-in-keys/:family: removes the key (accounts already signed in keep working until they need to sign in again). */
export async function removeSignInKey(config, family) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  const issuers = familyIssuers(family);
  if (issuers.length === 0) throw new GuardError(404, "no such sign-in key");
  if (config.mode === "fake") {
    const fixture = readFakeFixture(config);
    fixture.oauthClients = (fixture.oauthClients ?? []).filter((client) => !issuers.includes(client.issuer));
    writeFakeFixture(config, fixture);
    return listSignInKeys(config);
  }
  for (const client of (await storedClients(config)).filter((candidate) => issuers.includes(candidate.issuer))) {
    await executor(config, "DELETE", `/v1/oauth-clients/${encodeURIComponent(client.id)}?owner=${OWNER}`);
  }
  invalidateCatalog();
  return listSignInKeys(config);
}

// ---- accounts ----------------------------------------------------------------------------

/** POST /v1/executor/accounts/:id/rename { label }: what OpenBots calls the account ("Work", "you@gmail.com"). */
export async function renameAccount(config, id, body) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  const account = idOf(id, ID, "account id");
  const label = typeof body?.label === "string" ? body.label.trim() : "";
  if (label.length === 0 || label.length > 120 || /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(label)) throw new GuardError(400, "A name is one line, up to 120 characters.", "bad_label");
  if (config.mode === "fake") {
    const fixture = readFakeFixture(config);
    if (!fixture.accountInfo?.[account]) throw new GuardError(404, "no such account");
    fixture.accountInfo[account] = { ...fixture.accountInfo[account], label };
    writeFakeFixture(config, fixture);
    return { account: { id: account, label } };
  }
  const updated = await executor(config, "PATCH", `/v1/accounts/${encodeURIComponent(account)}?owner=${OWNER}`, { body: { label } });
  invalidateCatalog();
  return { account: { id: account, label: String(updated?.label ?? label) } };
}

// ---- the fake Executor (dev QA) ----------------------------------------------------------

/** The fake signs in at once (a browser method), or asks for its fields (a key method): no page, no service. */
function fakeStart(config, { app, requirement, account, method }) {
  const fixture = readFakeFixture(config);
  const target = fixture.apps.find((candidate) => (candidate.id ?? `app_${candidate.slug}`) === app);
  if (!target) throw new GuardError(404, "That app isn't added any more.", "app_missing");
  const req = (target.requirements ?? []).find((candidate) => candidate.name === requirement);
  if (!req) throw new GuardError(404, "That app doesn't sign in this way any more.", "app_missing");
  const methods = Array.isArray(req.methods) ? req.methods : [{ method: "oauth", type: "oauth2", label: `Sign in with ${target.name}` }];
  const chosen = methods.find((candidate) => candidate.method === method) ?? methods.find((candidate) => candidate.type === "oauth2") ?? methods[0];
  const connection = `con_fake_${crypto.randomBytes(6).toString("hex")}`;
  fixture.signIns = [...(fixture.signIns ?? []).slice(-30), { connection, app, requirement, ...(account ? { account } : {}) }];
  writeFakeFixture(config, fixture);
  if (chosen.type !== "oauth2") return { kind: "fields", connection, method: chosen.method, label: chosen.label, fields: chosen.fields ?? [{ name: "token", label: chosen.label ?? "Key", secret: true, required: true, hint: null }], providerName: req.providerName ?? target.name, expiresAt: null };
  return { kind: "completed", connection, account: fakeLink(config, connection) };
}

function fakeLink(config, connection) {
  const fixture = readFakeFixture(config);
  const record = (fixture.signIns ?? []).find((entry) => entry.connection === connection);
  if (!record || record.linked) throw new GuardError(409, "this sign-in is over", "expired");
  const app = fixture.apps.find((candidate) => (candidate.id ?? `app_${candidate.slug}`) === record.app);
  const accountId = record.account ?? `acc_fake_${crypto.randomBytes(4).toString("hex")}`;
  const linked = app.accounts?.[record.requirement] ?? [];
  fixture.accountInfo = { ...(fixture.accountInfo ?? {}), [accountId]: fixture.accountInfo?.[accountId] ?? { label: linked.length === 0 ? `${app.name ?? app.slug} (fake)` : `Account ${linked.length + 1}`, provider: `prv_fake_${app.slug}`, method: "fake", createdAt: new Date().toISOString() } };
  app.accounts = { ...(app.accounts ?? {}), [record.requirement]: [...new Set([...linked, accountId])] };
  if (app.failWith === "AccountRequired" || /OAuth|Credentials|AccountNotFound|Reconnect/.test(app.failWith ?? "")) delete app.failWith;
  // Kept: a Cancel that comes just after it undoes it (executor.mjs fakeCancel).
  record.linked = accountId;
  writeFakeFixture(config, fixture);
  return { id: accountId, label: fixture.accountInfo[accountId].label };
}

function fakeSubmit(config, { connection, fields, check }) {
  if (check && Object.values(fields).some((value) => value === "bad-key")) throw refuse(422, "the service didn't accept this key", "key_rejected", "fake: bad-key");
  if (check && Object.values(fields).some((value) => value === "unchecked-key")) throw refuse(409, "couldn't check the key", "check_failed", "fake: unchecked-key");
  return { account: fakeLink(config, connection) };
}
