// Adding apps to Executor from OpenBots, through Executor's own API as its dashboard
// uses it (read from executor@2.0.0-beta.37's bundled dashboard; checked against a real beta.87):
//   GET  /dashboard/api/catalog            Executor's catalog: { apps: [{ id, package, name,
//                                          description, category?, auth: [{ method, kind, label? }],
//                                          icons }], feed: { status } } (the array alone before
//                                          beta.44; catalogEntries reads both). Executor reads it
//                                          from EXECUTOR_CATALOG_URL; a feed it can't read is
//                                          feed.status "unavailable", not a 502
//   POST /dashboard/api/catalog/import     { entry, name } → the new app (CatalogImportFailed 422,
//                                          AppNameTaken 409)
//   POST /dashboard/api/apps/import        { source: { kind: "mcp", name, url } }: a custom app from
//                                          an MCP server URL. Executor probes it (anonymous or
//                                          OAuth) before it saves anything. OpenAPI and GraphQL are
//                                          not sources Executor imports: its own page sends those
//                                          to an agent that writes the app.
//   POST /v1/apps/deploy                   { owner, name, files }: makes and deploys an app from
//                                          source (customApps.mjs SOURCES): an OpenAPI spec, or an
//                                          MCP server that wants a key. A failed build leaves none.
//   POST /v1/account-connections, POST /v1/apps/:app/credential-checks,
//   POST /v1/account-connections/submit    a deployed app's key into the vault (as executorSignIn.mjs)
//   GET  /v1/tools?app=…                   what the new app lists (none: it is taken out again)
//   DELETE /v1/apps/:id?owner=local         removes an app (Remove in its tile's "⋯"); its accounts stay
//   GET|DELETE /v1/accounts[/:id]?owner=local  a custom app's accounts (its keys) go with it
// Nothing here touches a grant: an added app reaches no Bot until the owner grants it on the
// Bot's Apps page. One guard keeps it so: a grant names apps by slug, so a new app whose slug a
// Bot's saved grant already names (an app removed and added back, a look-alike name) is refused
// before it is made, and removed again if Executor slugged it onto one anyway.
import * as crypto from "node:crypto";
import * as net from "node:net";

import { LOOKUP_UNANSWERED, systemLookupInChild } from "../childLookup.mjs";
import { LAUNCHER_DEFAULT_PORTS } from "../notify/egress.mjs";
import { quarantineSlug, readQuarantine, releaseSlug } from "./appQuarantine.mjs";
import { connectorBotIds, getAllowlist, installedApps, readInstalled } from "./connectors.mjs";
import { appFiles, blockedName, checkRemoteUrl, CUSTOM_KINDS, customAppOf, fetchSpec, forgetCustomApp, HIDDEN, KEY_METHOD, MAX_SOURCE_URL, parseKey, recordCustomApp, REQUIREMENT, scrubKey, specFacts, specOperations } from "./customApps.mjs";
import { applyGrants, refreshGrants } from "./grants.mjs";
import { launcherPorts } from "./endpoints.mjs";
import { ExecutorError, executorRequest, invalidateCatalog, probeExecutor, readFakeFixture, writeFakeFixture } from "./executor.mjs";
import { catalogIcons } from "./executorIcons.mjs";
import { restartSidecar, updateManagedConfig } from "./executorSidecar.mjs";
import { GuardError, removeManaged } from "./fsguard.mjs";

export { localAppsAllowed, MAX_SOURCE_URL } from "./customApps.mjs";
export const MAX_APP_NAME = 120;
/** The router (one origin) and the remote gate's defaults: never an app's address. */
const OTHER_LAUNCHER_PORTS = [4778, 3773, 3774];
const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const OWNER = "local";

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : null);
/** A refusal with a code for the page and Executor's own words (`raw`) for Diagnostics. */
const refuse = (status, message, code, raw) => Object.assign(new GuardError(status, message, code), raw ? { detail: { raw: String(raw).slice(0, 600) } } : {});

/** A plain one-line app name, 1-120 characters, no hidden characters. */
export function validateAppName(value) {
  if (typeof value !== "string") throw new GuardError(400, "name must be a string");
  const name = value.trim();
  if (name.length === 0 || name.length > MAX_APP_NAME) throw new GuardError(400, `name must be 1-${MAX_APP_NAME} characters`);
  if (HIDDEN.test(name)) throw new GuardError(400, "name has hidden or control characters");
  return name;
}

/** Executor's slug of a name as its apps show it ("Loop Notes" → "loop-notes"); a guess, checked again after. */
export function slugOfName(name) {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const v4 = (address) => address.split(".").map(Number);
/** The IPv4 address inside an IPv4-mapped IPv6 one, either spelling (`::ffff:1.2.3.4`, `::ffff:102:304`). */
function mappedV4(lower) {
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (!hex) return null;
  const [high, low] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}
/** Addresses an app may never live at: link-local (cloud metadata), unspecified, multicast, broadcast. */
function blockedAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = v4(address);
    return a === 0 || (a === 169 && b === 254) || a >= 224 || (a === 100 && b === 100 && address === "100.100.100.200");
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    if (lower === "::" || lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb") || lower.startsWith("ff")) return true;
    const mapped = mappedV4(lower);
    return mapped ? blockedAddress(mapped) : false;
  }
  return false;
}

function loopbackAddress(address) {
  if (net.isIPv4(address)) return v4(address)[0] === 127;
  const lower = address.toLowerCase();
  if (lower === "::1") return true;
  const mapped = mappedV4(lower);
  return mapped ? loopbackAddress(mapped) : false;
}

const portOf = (url) => Number(url.port || (url.protocol === "https:" ? 443 : 80));

/**
 * A custom app's MCP server URL: https, or http on this computer only (127.0.0.1, localhost,
 * [::1]); no credentials, query, fragment or placeholders (Executor's own rule); at most 2 KiB;
 * never a link-local, metadata or unspecified address, and on this computer never one of
 * OpenBots' own ports, the user's other app server (3773/3774) or Executor itself. A name is
 * resolved once (`lookup`) and its addresses held to the same rules; Executor connects by
 * itself later, so this is a check of what the owner typed, not a pin: hence the system's own
 * answer (Executor's resolver), asked in a child process so it never holds the launcher's stop (childLookup.mjs).
 */
export async function validateSourceUrl(raw, { paths, executorUrl = null, lookup = systemLookupInChild() } = {}) {
  if (typeof raw !== "string") throw new GuardError(400, "url must be a string", "bad_url");
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_SOURCE_URL) throw new GuardError(400, `the URL must be 1-${MAX_SOURCE_URL} characters`, "bad_url");
  if (HIDDEN.test(value) || /\s|[{}]/.test(value)) throw new GuardError(400, "the URL has spaces, hidden characters or placeholders", "bad_url");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new GuardError(400, "that is not a URL", "bad_url");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new GuardError(400, "the URL must start with https:// (http:// only on this computer)", "https_required");
  if (url.username || url.password || url.search || url.hash) throw new GuardError(400, "the URL must not carry a user name, password, query or fragment", "bad_url");
  const host = url.hostname.toLowerCase();
  const bare = host.replace(/^\[|\]$/g, "");
  if (blockedName(host)) throw new GuardError(400, "that address is a cloud metadata service", "blocked_address");
  let addresses;
  if (net.isIP(bare)) addresses = [bare];
  else if (host === "localhost") addresses = ["127.0.0.1"];
  else {
    try {
      addresses = (await lookup(host)).map((entry) => entry.address);
    } catch (error) {
      // No answer in time is not "no such name": refused, so an address nobody checked never passes.
      if (error?.code === LOOKUP_UNANSWERED) throw new GuardError(400, `couldn't look up ${host} in time`, "dns_failed");
      // Executor resolves it again; an unknown name is its "can't reach" (the probe), not ours.
      addresses = [];
    }
  }
  if (addresses.some(blockedAddress)) throw new GuardError(400, "that address is link-local, unspecified or a metadata service", "blocked_address");
  const local = LOOPBACK_NAMES.has(host) || addresses.some(loopbackAddress);
  if (url.protocol === "http:" && !(LOOPBACK_NAMES.has(host) || (net.isIP(bare) && loopbackAddress(bare)))) {
    throw new GuardError(400, "the URL must start with https:// (http:// only on this computer: 127.0.0.1, localhost or [::1])", "https_required");
  }
  if (local) {
    const port = portOf(url);
    const taken = new Set([...(paths ? launcherPorts(paths) : []), ...OTHER_LAUNCHER_PORTS]);
    if (executorUrl) taken.add(portOf(new URL(executorUrl)));
    if (taken.has(port)) throw new GuardError(400, `port ${port} on this computer belongs to OpenBots or another app server, not an app`, "launcher_port");
  }
  if (local && url.protocol === "https:") {
    // Executor reaches this computer only at an exact http:// origin the owner added (allowLocalOrigin).
    throw new GuardError(400, "For a server on this computer use http://127.0.0.1:<port> (apps may reach it by that exact address).", "https_required");
  }
  return url.href;
}

/** Every slug a Bot's saved grant names: an added app must not land on one of them. */
export function grantedSlugs(paths) {
  const slugs = new Set();
  for (const botId of connectorBotIds(paths.connectorsDir)) {
    let allowlist = null;
    try {
      allowlist = getAllowlist(paths.connectorsDir, botId);
    } catch {
      allowlist = null;
    }
    for (const app of Array.isArray(allowlist?.apps) ? allowlist.apps : []) if (typeof app?.slug === "string") slugs.add(app.slug);
  }
  return slugs;
}

function refuseGrantedSlug(paths, slug) {
  if (slug === "executor") throw new GuardError(409, "that name is the apps vault's own app: choose another", "name_taken");
  if (grantedSlugs(paths).has(slug)) {
    throw new GuardError(409, `a Bot's saved grant already names "${slug}": an app added under it would reach that Bot without your say. Choose another name, or remove ${slug} from that Bot's apps first.`, "slug_granted");
  }
}

/** Executor's public feed lists 1,839 apps (2026-10-20); a little room past that. */
export const MAX_FEED_ENTRIES = 3000;

/**
 * Maps one catalog entry as OpenBots shows it: its feed position (`rank`: the feed's first 45 are
 * hand-picked, research 22 §3), its free-text category, its sign-in methods, and its icons as
 * OpenBots' own icon route (executorIcons.mjs: only catalog.executor.sh's content-hashed files; any
 * other address is dropped, so no page loads a remote image).
 */
function entryView(entry, rank) {
  if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") return null;
  return {
    id: entry.id.slice(0, 200),
    package: text(entry.package, 200) ?? entry.id,
    name: entry.name.slice(0, MAX_APP_NAME),
    description: text(entry.description, 300) ?? "",
    category: text(entry.category, 60),
    rank,
    auth: (Array.isArray(entry.auth) ? entry.auth : []).filter(isRecord).slice(0, 12).map((auth) => ({ method: text(auth.method, 80) ?? "", kind: auth.kind === "oauth2" ? "oauth2" : "secrets", label: text(auth.label, 80) })),
    icons: catalogIcons(entry.icons),
  };
}

/**
 * The entries of Executor's `GET /dashboard/api/catalog`: `{ apps, feed }` since 2.0.0-beta.44, the
 * array itself before. A feed Executor couldn't read used to be its 502; now it is
 * `feed.status: "unavailable"` beside no apps, which stays an error here (the page says the list
 * couldn't load, never "nothing to add").
 */
export function catalogEntries(catalog) {
  if (Array.isArray(catalog)) return catalog;
  const apps = Array.isArray(catalog?.apps) ? catalog.apps : [];
  if (apps.length === 0 && catalog?.feed?.status === "unavailable") {
    const said = [catalog.feed.message, catalog.feed.description, catalog.feed.error?.description].find((value) => typeof value === "string" && value !== "");
    throw new ExecutorError(502, `Executor: its catalog is unavailable${said ? ` (${said.slice(0, 300)})` : ""}`, "CatalogFeedUnavailable");
  }
  return apps;
}

/**
 * GET /v1/executor/available: Executor's catalog, each entry with `added` (an app copied from its
 * package is in Executor already), which custom sources OpenBots adds (`["mcp", "openapi"]`), and
 * whether apps on this computer or a private network may be added (`allowLocal`).
 * `{ configured, mode, entries, custom, allowLocal, at }`; without Executor `configured: false`, no entries.
 */
export async function availableApps(config, { allowLocal = false } = {}) {
  const at = new Date().toISOString();
  if (config === null) return { version: 1, configured: false, mode: null, entries: [], custom: [], allowLocal, at };
  let listed;
  let installed;
  if (config.mode === "fake") {
    const fixture = readFakeFixture(config);
    listed = Array.isArray(fixture.catalog) ? fixture.catalog : [];
    installed = fixture.apps.map((app) => ({ copiedFrom: app.copiedFrom ?? null }));
  } else {
    let catalog;
    [catalog, installed] = await Promise.all([executorRequest(config, "GET", "/dashboard/api/catalog"), executorRequest(config, "GET", "/v1/apps?owner=local").catch(() => [])]);
    listed = catalogEntries(catalog);
  }
  const added = new Set((Array.isArray(installed) ? installed : []).map((app) => app?.copiedFrom?.name).filter((name) => typeof name === "string"));
  const entries = (Array.isArray(listed) ? listed : [])
    .slice(0, MAX_FEED_ENTRIES)
    .map((entry, index) => entryView(entry, index))
    .filter(Boolean)
    .map((entry) => ({ ...entry, added: added.has(entry.package) }));
  return { version: 1, configured: true, mode: config.mode, entries, custom: Object.keys(CUSTOM_KINDS), allowLocal, at };
}

/** CatalogImportFailed's codes (research 22 §2) as the page's: apps-v2 §4's lines under the URL field. */
const IMPORT_CODES = { mcp_probe: "url_unreachable", mcp_url: "not_an_app", mcp_timeout: "timeout", destination_blocked: "blocked_address", agent_setup_required: "not_an_app" };

/** What Executor answered, in OpenBots' words, keeping a code for the page and its own words for Diagnostics. */
function importFailure(error) {
  const raw = typeof error?.message === "string" ? error.message : null;
  if (error?.tag === "AppNameTaken" || error?.tag === "AppSlugTaken") return refuse(409, "An app with this name is already added: choose another name.", "name_taken", raw);
  if (error?.tag === "unreachable") return refuse(503, "Apps aren't running.", "apps_down", raw);
  if (error?.tag === "CatalogImportFailed") {
    const fields = error.executor?.fields ?? {};
    // A server that wants a static key: the page asks for it and adds the app again with it (deployed).
    const code = fields.code === "agent_setup_required" && fields.detection?._tag === "CredentialsRequired" ? "key_required" : (IMPORT_CODES[fields.code] ?? "import_failed");
    return refuse(422, error.message.replace(/^Executor: CatalogImportFailed: /, "").replace(/ \[[a-z_]+\]$/, ""), code, raw);
  }
  return error;
}

const appView = (app) => ({
  id: String(app.id),
  slug: String(app.slug),
  name: String(app.name),
  /** It asks for an account before its tools work: the page offers Connect next. */
  needsAccount: isRecord(app.requirements?.accounts) && Object.keys(app.requirements.accounts).length > 0,
});

/** Bots whose installed grant carries `slug` (what their running adapters may reach). */
function botsCarrying(paths, slug) {
  return connectorBotIds(paths.connectorsDir).filter((botId) => {
    try {
      const record = readInstalled(paths.connectorsDir, botId);
      return record !== null && installedApps(record.entry).some((entry) => entry.slug === slug);
    } catch {
      return true; // can't tell: treat it as carrying the slug
    }
  });
}

/** A Bot's adapter refuses every call, reads included, while its bundle has no manifest (connectors-mcp manifestWatcher). */
function dropManifest(paths, botId) {
  try {
    removeManaged(paths.connectorsDir, [botId, "bundle", "manifest.json"]);
  } catch {
    // already gone
  }
}

/** Deletes an app from Executor; the fake's `failDelete` (QA) stands for a delete Executor refused. */
async function deleteApp(config, appId) {
  if (config.mode !== "fake") return void (await executorRequest(config, "DELETE", `/v1/apps/${encodeURIComponent(appId)}?owner=local`));
  if (readFakeFixture(config).failDelete === true) throw new GuardError(502, "Executor: the fake refused the delete");
  removeFakeApp(config, appId);
}

/**
 * After Executor made it: an app slugged onto a granted name is removed again (and refused). If
 * the removal fails, the app would reach every Bot whose grant names that slug, so the slug is
 * held back from all of them (appQuarantine.mjs: their grants are reinstalled without it, and an
 * ensure pauses any that still carry it) until the owner removes it in Executor (`releaseHeldApp`).
 */
async function settle(paths, config, app, { dev = false, refresh = refreshGrants } = {}) {
  try {
    refuseGrantedSlug(paths, app.slug);
  } catch (error) {
    try {
      await deleteApp(config, app.id);
    } catch {
      // Running sessions first (review r-m10 round 2): an adapter rechecks only its manifest, so
      // each Bot that carries the slug loses it now, and its adapter refuses every call until
      // its grant is installed again without the slug.
      const carriers = botsCarrying(paths, app.slug);
      for (const botId of carriers) dropManifest(paths, botId);
      let recorded = true;
      // The apps already on that slug before this one (the one the grant meant): release lets
      // only those remain. A listing that fails records none (strictest).
      const listed = await (config.mode === "fake" ? Promise.resolve(readFakeFixture(config).apps) : executorRequest(config, "GET", "/v1/apps?owner=local")).catch(() => []);
      const known = (Array.isArray(listed) ? listed : []).filter((other) => other?.slug === app.slug && other?.id !== app.id).map((other) => String(other.id));
      try {
        quarantineSlug(paths, app.slug, { appId: app.id, name: app.name, known });
      } catch {
        // An unreadable quarantine already holds back every slug (appQuarantine.mjs); keep going.
        recorded = false;
      }
      invalidateCatalog();
      const refreshed = recorded ? await refresh(paths, { app: app.slug }, { dev }).catch(() => ({ refreshed: [], failed: carriers.map((botId) => ({ botId })) })) : { refreshed: [], failed: carriers.map((botId) => ({ botId })) };
      // A failed reinstall puts the previous bundle (its manifest too) back: drop it again.
      for (const { botId } of refreshed.failed) dropManifest(paths, botId);
      const held = new GuardError(502, `Another app was added under "${app.slug}", which a Bot's grant names, and OpenBots couldn't remove it: remove "${app.name}" in Connect apps (its detail, Remove). Until then no Bot gets ${app.slug}.`, "app_held");
      held.reason = refreshed.failed.length > 0 ? "paused" : "held";
      throw held;
    }
    throw error;
  }
  invalidateCatalog();
  return { app: appView(app), granted: [] };
}

/**
 * POST /v1/executor/apps { entry, name? }: adds an app from Executor's catalog (an entry the
 * catalog lists now; its own name unless another is given). `{ app: { id, slug, name,
 * needsAccount }, granted: [] }`: no Bot gets it until a grant names it.
 */
export async function addCatalogApp(paths, config, body) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  if (!isRecord(body) || typeof body.entry !== "string" || body.entry.length === 0 || body.entry.length > 200) throw new GuardError(400, "body must be { entry, name? }");
  const listing = await availableApps(config);
  const entry = listing.entries.find((candidate) => candidate.id === body.entry);
  if (!entry) throw new GuardError(404, "That app isn't in the catalog any more: refresh the list.", "entry_missing");
  const name = validateAppName(body.name ?? entry.name);
  refuseGrantedSlug(paths, slugOfName(name));
  if (config.mode === "fake") return settle(paths, config, fakeImport(config, { name, entry: body.entry }), { dev: paths.dev === true });
  let app;
  try {
    app = await executorRequest(config, "POST", "/dashboard/api/catalog/import", { body: { entry: body.entry, name } });
  } catch (error) {
    throw importFailure(error);
  }
  if (!isRecord(app) || typeof app.id !== "string" || typeof app.slug !== "string") throw new GuardError(502, "Executor added no app");
  return settle(paths, config, app, { dev: paths.dev === true });
}

/**
 * Lets the managed Executor reach one origin on this computer (config `localOrigins`, its
 * `EXECUTOR_URL_ALLOW_HTTP_ORIGINS`), restarting it when the list changed. An external Executor's
 * environment is its owner's; the fake has none.
 */
export async function allowLocalOrigin(paths, config, origin, { restart = (next) => restartSidecar(paths, { probe: () => probeExecutor(next), timeoutMs: 60_000 }) } = {}) {
  if (config.mode !== "managed" || (config.localOrigins ?? []).includes(origin)) return config;
  // From executor.json as it is now, never the copy read when the request came in: apps turned off
  // since then stay off (409 executor_off), and another origin added meanwhile is kept.
  const next = await updateManagedConfig(paths, (now) => ((now.localOrigins ?? []).includes(origin) ? now : { ...now, localOrigins: [...(now.localOrigins ?? []), origin] }));
  await restart(next);
  return next;
}

const CUSTOM_FIELDS = ["name", "url", "kind", "key", "keyHost"];

/**
 * A custom app as the page asks for it, `{ kind, name, url, key }`: `kind` "mcp" (the default) or
 * "openapi", `key` the trimmed key or null (none). Its plan is `CUSTOM_KINDS[kind][key ? "key" : "none"]`.
 */
export function parseCustomRequest(body) {
  if (!isRecord(body) || Object.keys(body).some((field) => !CUSTOM_FIELDS.includes(field))) throw new GuardError(400, "body must be { name, url, kind?, key?, keyHost? }");
  const kind = body.kind ?? "mcp";
  if (typeof kind !== "string" || !Object.hasOwn(CUSTOM_KINDS, kind)) throw new GuardError(400, "Custom apps come from an MCP server URL or an OpenAPI spec URL", "kind_unsupported");
  if (body.keyHost !== undefined && (typeof body.keyHost !== "string" || body.keyHost.length > 255)) throw new GuardError(400, "keyHost must be a host");
  return { kind, name: validateAppName(body.name), url: body.url, key: parseKey(body.key), keyHost: body.keyHost ?? null };
}

/**
 * POST /v1/executor/apps/custom { name, url, kind?, key? }: a custom app. An MCP server without a
 * key is Executor's own import (`importMcpApp`); an OpenAPI spec, or an MCP server with a key, is a
 * source OpenBots deploys (`deployCustomApp`). `{ app, granted: [], kind, tools, keySent,
 * keyChecked, localOrigin? }`; no error that leaves carries the key (`scrubKey`).
 */
export async function addCustomApp(paths, config, body, { lookup, refresh, allowLocal = false, serverPort = null } = {}) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  const asked = parseCustomRequest(body);
  const plan = CUSTOM_KINDS[asked.kind][asked.key === null ? "none" : "key"];
  try {
    if (plan === "import") return await importMcpApp(paths, config, asked, { lookup, refresh });
    return await deployCustomApp(paths, config, asked, plan, { lookup, refresh, allowLocal, serverPort });
  } catch (error) {
    throw scrubKey(error, asked.key);
  }
}

/** An MCP server with no key, through Executor's import (`validateSourceUrl`; Executor checks the server before it saves anything). */
async function importMcpApp(paths, config, { name, url: raw }, { lookup, refresh }) {
  const url = await validateSourceUrl(raw, { paths, executorUrl: config.url ?? null, ...(lookup ? { lookup } : {}) });
  refuseGrantedSlug(paths, slugOfName(name));
  // A server on this computer: the managed Executor is let reach that exact origin, nothing else here.
  const parsed = new URL(url);
  const localOrigin = parsed.protocol === "http:" ? parsed.origin : null;
  if (localOrigin !== null) config = await allowLocalOrigin(paths, config, localOrigin);
  let app;
  if (config.mode === "fake") app = fakeImport(config, { name, url });
  else {
    try {
      app = await executorRequest(config, "POST", "/dashboard/api/apps/import", { body: { source: { kind: "mcp", name, url } }, timeoutMs: 60_000 });
    } catch (error) {
      throw importFailure(error);
    }
    if (!isRecord(app) || typeof app.id !== "string" || typeof app.slug !== "string") throw new GuardError(502, "Executor added no app");
  }
  // Not recorded: Executor's own import keeps its sign-ins after a Remove, as a catalog app does, so adding it back is one tap.
  const settled = await settle(paths, config, app, { dev: paths.dev === true, ...(refresh ? { refresh } : {}) });
  return { ...settled, kind: "mcp", tools: null, keySent: null, keyChecked: false, ...(localOrigin === null ? {} : { localOrigin }) };
}

/**
 * A custom app OpenBots deploys (`variant`: an OpenAPI spec, or an MCP server with a key): the
 * address rules and the spec first, then Executor builds it, the key goes into its vault, and the
 * app must list a tool. Anything failing after the build takes out what it made.
 */
async function deployCustomApp(paths, config, asked, variant, { lookup, refresh, allowLocal, serverPort }) {
  const source = await customSource(asked, { allowLocal, ownPorts: appPorts(paths, config, serverPort), ...(lookup ? { lookup } : {}) });
  refuseGrantedSlug(paths, slugOfName(asked.name));
  const vault = vaultOf(config);
  let app;
  try {
    app = await vault.deploy(asked.name, appFiles(variant, source.input));
  } catch (error) {
    throw vaultFailure(error);
  }
  if (!isRecord(app) || typeof app.id !== "string" || typeof app.slug !== "string") throw new GuardError(502, "Executor added no app", "import_failed");
  const made = { app: app.id, account: null };
  try {
    await settle(paths, config, app, { dev: paths.dev === true, ...(refresh ? { refresh } : {}) });
    const linked = asked.key === null ? { provider: null, keyChecked: false, account: null } : await linkKey(vault, app, asked.key);
    made.account = linked.account;
    const tools = await listedTools(vault, app.id);
    recordOrRefuse(paths, app.id, { slug: app.slug, name: app.name, kind: asked.kind, address: source.address, provider: linked.provider, keySent: source.keySent });
    invalidateCatalog();
    return { app: { id: app.id, slug: app.slug, name: app.name, needsAccount: false }, granted: [], kind: asked.kind, tools, keySent: source.keySent, keyChecked: linked.keyChecked };
  } catch (error) {
    throw await rolledBack(vault, made, vaultFailure(error));
  }
}

/**
 * What a request deploys: the variant's input, where the key goes (`keySent`) and the address
 * recorded. A spec is fetched from its checked address, and its API's server is checked too.
 */
async function customSource({ kind, name, url, key, keyHost }, rules) {
  const target = await checkRemoteUrl(url, rules);
  const slug = slugOfName(name);
  if (kind === "mcp") return { address: target.url.href, input: { name, slug, host: target.url.host, mcpUrl: target.url.href }, keySent: { in: "header", name: "Authorization", host: target.url.host } };
  const document = await fetchSpec(target);
  const facts = specFacts(document, target.url.href);
  const api = await checkRemoteUrl(facts.apiUrl, rules);
  if (facts.needsKey && key === null) throw new GuardError(400, "This API asks for a key: add it with the spec.", "key_required");
  // The spec, not the owner, names where the key goes: another host than the spec's needs the owner's yes to that host (`keyHost`).
  if (key !== null && api.url.host !== target.url.host && keyHost !== api.url.host) {
    const error = new GuardError(409, "This spec sends the key to another address than its own.", "key_host");
    error.reason = api.url.host;
    throw error;
  }
  return {
    address: target.url.href,
    input: { name, slug, host: api.url.host, openapi: { document, allowedOrigin: api.url.origin, baseUrl: `${api.url.origin}${api.url.pathname.replace(/\/+$/, "")}`, placement: facts.placement } },
    keySent: key === null ? null : { in: facts.placement.in, name: facts.placement.name, host: api.url.host },
  };
}

/**
 * Ports no app may use on this computer: OpenBots' own (recorded and default), the router's, the
 * other app server's, Executor's, and this control API's (`serverPort`: a sidecar's is recorded nowhere).
 */
function appPorts(paths, config, serverPort) {
  const ports = new Set([...launcherPorts(paths), ...LAUNCHER_DEFAULT_PORTS, ...OTHER_LAUNCHER_PORTS]);
  if (typeof config.url === "string") ports.add(portOf(new URL(config.url)));
  if (Number.isInteger(serverPort)) ports.add(serverPort);
  return ports;
}

/** A provider as Executor names it: an id, or `{ id, definition }` (a connection's). */
const providerId = (value) => (typeof value === "string" ? value : isRecord(value) && typeof value.id === "string" ? value.id : null);

/** The providers an app's requirements name (Executor's `requirements.accounts`, or the fake fixture's list). */
const providersOf = (app) => (Array.isArray(app?.requirements) ? app.requirements : Object.values(isRecord(app?.requirements?.accounts) ? app.requirements.accounts : {})).map((requirement) => providerId(requirement?.provider)).filter((id) => id !== null);

/**
 * A deployed app's key into the vault: a connection for its one requirement, the service's check
 * where the app can do one (an OpenAPI app answers null: it can't), then the account.
 */
async function linkKey(vault, app, key) {
  const connection = await vault.connect(app.id);
  if (!isRecord(connection) || typeof connection.id !== "string") throw new GuardError(502, "Executor made no connection", "import_failed");
  const provider = providerId(connection.provider) ?? providerId(app.requirements?.accounts?.[REQUIREMENT]?.provider);
  // A check that fails is "couldn't check", never a refusal.
  const checked = await vault.check(app.id, provider, key).catch(() => null);
  if (checked?.status === "credentials_rejected" || checked?.status === "forbidden") throw refuse(422, "The service didn't accept this key.", "key_rejected", checked.message ?? checked.status);
  const account = await vault.submit(connection.id, key);
  return { provider, keyChecked: checked?.status === "healthy", account: isRecord(account) && typeof account.id === "string" ? account.id : null };
}

/** How many tools the new app lists. None is `no_tools`, with Executor's routers' errors in `raw`. */
async function listedTools(vault, appId) {
  let listed;
  try {
    listed = await vault.tools(appId);
  } catch (error) {
    if (error?.tag === "unreachable") throw error;
    throw refuse(422, "The app was built, but its tools didn't load, so it was taken out again.", "no_tools", error?.message);
  }
  const items = Array.isArray(listed?.items) ? listed.items : [];
  if (items.length > 0) return items.length;
  const said = (Array.isArray(listed?.routers) ? listed.routers : []).map((router) => (typeof router?.error === "string" ? router.error : isRecord(router?.error) ? `${router.error._tag ?? "error"}: ${router.error.message ?? ""}` : null)).filter((line) => line !== null);
  throw refuse(422, "The app was built, but it lists no tools, so it was taken out again.", "no_tools", said.length > 0 ? said.join("; ") : "no tools listed");
}

/** The record Remove reads to delete the app's keys; one that can't be written refuses the add. */
function recordOrRefuse(paths, appId, entry) {
  try {
    recordCustomApp(paths, appId, entry);
  } catch (error) {
    throw new GuardError(500, `${error.message}: OpenBots couldn't record the app, so it was taken out again.`, "record_failed");
  }
}

/** Executor's refusals of a build or a key, in the page's codes; Executor's own words in `raw`. */
const VAULT_REFUSALS = {
  AppNameTaken: [409, "An app with this name is already added: choose another name.", "name_taken"],
  AppSlugTaken: [409, "An app with this name is already added: choose another name.", "name_taken"],
  VersionBuildFailed: [422, "The apps vault couldn't build this app.", "build_failed"],
  BuildMemoryExceeded: [422, "The apps vault ran out of memory building this app.", "build_failed"],
  unreachable: [503, "Apps aren't running.", "apps_down"],
};

function vaultFailure(error) {
  if (!(error instanceof GuardError) || error.code !== undefined) return error;
  const [status, message, code] = VAULT_REFUSALS[error.tag] ?? [502, "The apps vault didn't add this app.", "import_failed"];
  return refuse(status, message, code, error.message);
}

/** Takes out what an add made, the account (the key) first, best effort; what stayed is named in `detail.leftover`. */
async function rolledBack(vault, made, error) {
  const leftover = {};
  if (made.account !== null) await vault.deleteAccount(made.account).catch(() => (leftover.account = made.account));
  await vault.deleteApp(made.app).catch(() => (leftover.app = made.app));
  invalidateCatalog();
  if (Object.keys(leftover).length > 0 && error instanceof GuardError) error.detail = { ...(error.detail ?? {}), leftover };
  return error;
}

/**
 * Executor's routes for a custom app's build, key and accounts, or the fake fixture standing in
 * for them (dev QA): the add and Remove run the same steps either way.
 */
function vaultOf(config) {
  if (config.mode === "fake") return fakeVault(config);
  const call = (method, route, body, timeoutMs) => executorRequest(config, method, route, { ...(body === undefined ? {} : { body }), ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  return {
    deploy: async (name, files) => (await call("POST", "/v1/apps/deploy", { owner: OWNER, name, files }, 120_000))?.app,
    connect: (app) => call("POST", "/v1/account-connections", { owner: OWNER, target: { app, requirement: REQUIREMENT, scope: "user" } }),
    check: (app, provider, key) => call("POST", `/v1/apps/${encodeURIComponent(app)}/credential-checks?owner=${OWNER}`, { provider, method: KEY_METHOD, fields: { token: key } }),
    submit: (connection, key) => call("POST", "/v1/account-connections/submit", { connection, owner: OWNER, method: KEY_METHOD, fields: { token: key } }),
    tools: (app) => call("GET", `/v1/tools?app=${encodeURIComponent(app)}&limit=500`),
    accounts: () => call("GET", `/v1/accounts?owner=${OWNER}`),
    deleteAccount: (id) => call("DELETE", `/v1/accounts/${encodeURIComponent(id)}?owner=${OWNER}`),
    deleteApp: (id) => deleteApp(config, id),
  };
}

/**
 * POST /v1/executor/apps/remove { id }: removes an app from Executor (QA MVP: a custom app had no
 * way out). Every Bot granted it loses it first (its grant is applied without the app, or revoked
 * when it was the last), so no adapter keeps a grant to an app that is gone; a Bot whose grant
 * couldn't be applied keeps no manifest (its adapter refuses every call) until it is. Then the delete.
 * `{ removed: { id, slug, name }, bots, failed, accounts }`; a failed delete is a 502 `delete_failed` whose
 * `detail` is `{ app, bots, failed }`. Grants name apps by slug: another app on the same slug (two in
 * Executor under one name) loses its Bots too (the page says so before). A custom app's accounts
 * go with it (`removeCustomAccounts`; `accounts`: how many, 0 for any other app).
 */
export async function removeApp(paths, config, body, { apply = applyGrants } = {}) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  const id = isRecord(body) && typeof body.id === "string" && body.id.length > 0 && body.id.length <= 200 ? body.id : null;
  if (id === null) throw new GuardError(400, "body must be { id }");
  const listed = config.mode === "fake" ? readFakeFixture(config).apps : await executorRequest(config, "GET", "/v1/apps?owner=local");
  if (!Array.isArray(listed)) throw new GuardError(502, "The apps vault didn't list its apps: nothing was removed.", "no_listing");
  const app = listed.find((candidate) => isRecord(candidate) && candidate.id === id);
  const recorded = customAppOf(paths, id);
  if (app === undefined && recorded === null) throw new GuardError(404, "That app isn't added any more: refresh the list.", "app_missing");
  if (app === undefined) {
    // Executor has the app no more (removed there, or an earlier Remove left its keys): only its accounts are left.
    const answer = { removed: { id, slug: recorded.slug, name: recorded.name }, bots: [], failed: [] };
    return { ...answer, accounts: await removeCustomAccounts(paths, config, recorded, listed, answer) };
  }
  const bots = [];
  const failed = [];
  // What a Bot's grant names, and what its running adapter was installed with (`botsCarrying`: can't tell counts as carrying it).
  const carrying = new Set(botsCarrying(paths, app.slug));
  for (const botId of connectorBotIds(paths.connectorsDir)) {
    let allowlist;
    try {
      allowlist = getAllowlist(paths.connectorsDir, botId);
      if (allowlist !== null && !Array.isArray(allowlist?.apps)) allowlist = undefined;
    } catch {
      allowlist = undefined; // can't tell what it names: no manifest until it is applied again
    }
    const named = allowlist !== null && allowlist !== undefined && allowlist.apps.some((entry) => entry?.slug === app.slug);
    if (!named && !carrying.has(botId) && allowlist !== undefined) continue;
    try {
      if (allowlist === undefined) throw new Error("its grant can't be read");
      if (allowlist === null) throw new Error("its installed grant has the app but no saved grant");
      await apply(paths, botId, { ...allowlist, apps: allowlist.apps.filter((entry) => entry.slug !== app.slug) }, { dev: paths.dev === true });
      bots.push(botId);
    } catch (error) {
      dropManifest(paths, botId);
      failed.push({ botId, error: error?.message ?? String(error) });
    }
  }
  try {
    await deleteApp(config, id);
  } catch (error) {
    // The Bots already lost it (fail closed): the answer still names them, and the app stays in Executor.
    invalidateCatalog();
    const refused = new GuardError(502, `${app.name} wasn't removed. Bots granted it lost it already; try again.`, "delete_failed");
    refused.detail = { app: { id, slug: app.slug, name: app.name }, bots, failed, raw: String(error?.message ?? error).slice(0, 600) };
    throw refused;
  }
  invalidateCatalog();
  const answer = { removed: { id, slug: app.slug, name: app.name }, bots, failed };
  return { ...answer, accounts: await removeCustomAccounts(paths, config, recorded, listed, answer) };
}

/**
 * A recorded custom app's accounts after the app (Executor keeps them): every account it lists for
 * the app's provider, so a key added later with Add another account goes too, unless another app
 * still names that provider. Then the record goes. Any left is a 502 `accounts_left` whose detail is
 * the answer so far with `left` (the app is gone already); Remove again retries.
 */
async function removeCustomAccounts(paths, config, recorded, listed, answer) {
  if (recorded === null) return 0;
  const appId = answer.removed.id;
  const shared = listed.some((other) => isRecord(other) && other.id !== appId && providersOf(other).includes(recorded.provider));
  const vault = vaultOf(config);
  let removed = 0;
  const left = [];
  let raw = null;
  if (recorded.provider !== null && !shared) {
    try {
      const accounts = await vault.accounts();
      for (const account of (Array.isArray(accounts) ? accounts : []).filter((entry) => isRecord(entry) && typeof entry.id === "string" && providerId(entry.provider) === recorded.provider)) {
        try {
          await vault.deleteAccount(account.id);
          removed += 1;
        } catch (error) {
          left.push(account.id);
          raw = error?.message ?? String(error);
        }
      }
    } catch (error) {
      raw = `the accounts weren't listed: ${error?.message ?? error}`;
    }
  }
  invalidateCatalog();
  if (raw !== null) {
    const refused = refuse(502, `${recorded.name} was removed, but its saved key couldn't be deleted from the apps vault.`, "accounts_left", raw);
    refused.detail = { ...answer, accounts: removed, left, raw: refused.detail.raw };
    throw refused;
  }
  forgetCustomApp(paths, appId);
  return removed;
}

/** Held-back apps for the page: `[{ slug, appId, name, at }]` (GET /v1/executor `heldApps`). */
export function heldApps(paths) {
  try {
    return Object.entries(readQuarantine(paths)).map(([slug, entry]) => ({ slug, ...entry }));
  } catch (error) {
    return [{ slug: "*", appId: "", name: `app-quarantine.json can't be read (${error.message}): every app is held back`, at: null }];
  }
}

/**
 * POST /v1/executor/held/release { slug }: the owner removed the app in Executor. Released only
 * when Executor no longer lists that app; then the Bots that name the slug get it back.
 */
export async function releaseHeldApp(paths, config, body) {
  if (config === null) throw new GuardError(409, "Apps aren't running", "executor_off");
  const slug = isRecord(body) && typeof body.slug === "string" ? body.slug : null;
  const held = slug === null ? undefined : readQuarantine(paths)[slug];
  if (held === undefined) throw new GuardError(404, "That app isn't held back.");
  const apps = config.mode === "fake" ? readFakeFixture(config).apps : await executorRequest(config, "GET", "/v1/apps?owner=local");
  // Only a real listing can say it's gone (round 2): anything but an array releases nothing.
  if (!Array.isArray(apps)) throw new GuardError(502, "The apps vault didn't list its apps: nothing was released.", "no_listing");
  // Neither the held app nor another app on that slug (a second shadow) may remain; only the ones
  // that held it before (`known`) may.
  const known = new Set(Array.isArray(held.known) ? held.known : []);
  const still = apps.find((app) => !isRecord(app) || app.id === held.appId || (app.slug === slug && !known.has(app.id)));
  if (still !== undefined) throw new GuardError(409, `"${still?.name ?? held.name}" is still added under ${slug}: remove it in Connect apps first.`, "still_there");
  releaseSlug(paths, slug);
  invalidateCatalog();
  return { released: slug, refreshed: await refreshGrants(paths, { app: slug }, { dev: paths.dev === true }) };
}

// ---- the fake Executor (dev/QA) -----------------------------------------------------------

/** The fake's import: a catalog entry's `app` template, or a custom app with one read and one write tool. */
function fakeImport(config, { name, entry, url }) {
  const fixture = readFakeFixture(config);
  if (fixture.apps.some((app) => app.name === name)) throw new GuardError(409, "An app with this name is already added: choose another name.", "name_taken");
  if (url !== undefined && /unreachable|\.invalid$/.test(new URL(url).hostname)) throw new GuardError(422, "Could not reach this MCP server. Check the URL and try again.", "url_unreachable");
  // `slugAs` (QA): Executor slugging a new app onto a name of its own choosing.
  const slug = (typeof fixture.slugAs === "string" ? fixture.slugAs : slugOfName(name)) || `app-${crypto.randomBytes(3).toString("hex")}`;
  const template = entry === undefined ? null : (fixture.catalog ?? []).find((candidate) => candidate.id === entry);
  const app = {
    ...(template?.app ?? {
      tools: [
        { name: "items.list", description: "List items.", readOnly: true },
        { name: "items.create", description: "Create an item.", readOnly: false, approval: "always" },
      ],
    }),
    id: fakeAppId(fixture, slug),
    slug,
    name,
    ...(template ? { copiedFrom: { name: template.package ?? template.id } } : { source: { kind: "mcp", url } }),
  };
  fixture.apps.push(app);
  writeFakeFixture(config, fixture);
  return { ...app, requirements: { accounts: Object.fromEntries((app.requirements ?? []).map((req) => [req.name, {}])) } };
}

function fakeAppId(fixture, slug) {
  const id = `app_fake_${slug.replace(/-/g, "_")}`;
  return fixture.apps.some((other) => other.id === id) ? `${id}_${crypto.randomBytes(3).toString("hex")}` : id;
}

function removeFakeApp(config, id) {
  const fixture = readFakeFixture(config);
  fixture.apps = fixture.apps.filter((app) => app.id !== id);
  writeFakeFixture(config, fixture);
}

/** A keyed MCP app's tools on the fake: one read, one write. */
const FAKE_MCP_TOOLS = [
  { name: "list_items", description: "List items.", readOnly: true },
  { name: "add_item", description: "Add an item.", readOnly: false, approval: "always" },
];

/** An OpenAPI operation as the fake lists it: `<first tag or "default">.<operationId>`, GET and HEAD read-only. */
const fakeOperationTool = (operation) => ({
  name: `${operation.tag ?? "default"}.${operation.operationId ?? `${operation.method}${operation.path.replace(/[^A-Za-z0-9]+/g, "_")}`}`,
  description: operation.summary ?? `${operation.method.toUpperCase()} ${operation.path}`,
  readOnly: operation.readOnly,
  ...(operation.readOnly ? {} : { approval: "always" }),
});

/**
 * The fake's stand-in for Executor's build, key and accounts routes: an app whose tools come from
 * the deployed spec (or the MCP pair), an account per key (the key itself is never stored), the
 * MCP check refusing `bad-key`, and no tools listed until a keyed app has its account.
 */
function fakeVault(config) {
  const change = (edit) => {
    const fixture = readFakeFixture(config);
    const value = edit(fixture);
    writeFakeFixture(config, fixture);
    return value;
  };
  const appIn = (fixture, id) => fixture.apps.find((app) => app.id === id) ?? null;
  return {
    deploy: async (name, files) =>
      change((fixture) => {
        if (fixture.apps.some((app) => app.name === name)) throw new GuardError(409, "An app with this name is already added: choose another name.", "name_taken");
        const spec = files.find((file) => file.path === "openapi.json");
        const keyed = files.some((file) => file.path === "provider.ts");
        const slug = slugOfName(name) || `app-${crypto.randomBytes(3).toString("hex")}`;
        const provider = `prv_fake_${crypto.randomBytes(4).toString("hex")}`;
        const app = {
          id: fakeAppId(fixture, slug),
          slug,
          name,
          source: { kind: spec === undefined ? "mcp" : "openapi" },
          tools: spec === undefined ? FAKE_MCP_TOOLS : specOperations(JSON.parse(spec.content).source.document).map(fakeOperationTool),
          requirements: keyed ? [{ name: REQUIREMENT, scope: "user", provider, providerName: name, methods: [{ method: KEY_METHOD, type: "secrets", label: "API key", fields: [{ name: "token", label: "API key", secret: true, required: true, hint: null }] }] }] : [],
          accounts: keyed ? { [REQUIREMENT]: [] } : {},
        };
        fixture.apps.push(app);
        return { id: app.id, slug, name, requirements: { accounts: keyed ? { [REQUIREMENT]: { provider } } : {} } };
      }),
    connect: async (appId) => ({ id: `con_fake_${appId}`, provider: { id: appIn(readFakeFixture(config), appId)?.requirements?.[0]?.provider ?? null } }),
    check: async (appId, _provider, key) => (appIn(readFakeFixture(config), appId)?.source?.kind === "mcp" ? { status: key === "bad-key" ? "credentials_rejected" : "healthy" } : null),
    submit: async (connection) =>
      change((fixture) => {
        const app = appIn(fixture, connection.slice("con_fake_".length));
        if (app === null) throw new GuardError(404, "Executor: AppNotFound: the app is gone");
        const id = `acc_fake_${crypto.randomBytes(4).toString("hex")}`;
        fixture.accountInfo = { ...(fixture.accountInfo ?? {}), [id]: { label: "Default", provider: app.requirements[0].provider, method: KEY_METHOD, createdAt: new Date().toISOString() } };
        app.accounts = { ...app.accounts, [REQUIREMENT]: [...(app.accounts[REQUIREMENT] ?? []), id] };
        return { id, label: "Default" };
      }),
    tools: async (appId) => {
      const app = appIn(readFakeFixture(config), appId);
      const waiting = app === null || (app.requirements ?? []).some((req) => (app.accounts?.[req.name] ?? []).length === 0);
      return { items: waiting ? [] : app.tools, routers: [] };
    },
    accounts: async () => Object.entries(readFakeFixture(config).accountInfo ?? {}).map(([id, info]) => ({ id, provider: info?.provider ?? null })),
    deleteAccount: async (id) =>
      change((fixture) => {
        if (fixture.accountInfo) delete fixture.accountInfo[id];
        for (const app of fixture.apps) for (const req of Object.keys(app.accounts ?? {})) app.accounts[req] = app.accounts[req].filter((other) => other !== id);
      }),
    deleteApp: (id) => deleteApp(config, id),
  };
}
