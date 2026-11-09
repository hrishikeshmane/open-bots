// Adding apps to Executor from OpenBots (v0.4 M10), through Executor's own API as its dashboard
// uses it (executor@2.0.0-beta.37, read from its bundled dashboard and checked against a real one):
//   GET  /dashboard/api/catalog            Executor's catalog: { id, package, name, description,
//                                          category?, auth: [{ method, kind, label? }], icons }.
//                                          Executor reads it from EXECUTOR_CATALOG_URL; without
//                                          one it is empty (a state, said so on the page)
//   POST /dashboard/api/catalog/import     { entry, name } → the new app (CatalogImportFailed 422,
//                                          AppNameTaken 409)
//   POST /dashboard/api/apps/import        { source: { kind: "mcp", name, url } }: a custom app from
//                                          an MCP server URL. Executor probes it (anonymous or
//                                          OAuth) before it saves anything. OpenAPI and GraphQL are
//                                          not sources Executor imports: its own page sends those
//                                          to an agent that writes the app.
//   DELETE /v1/apps/:id?owner=local         removes an app (Remove in its tile's "⋯")
// Nothing here touches a grant: an added app reaches no Bot until the owner grants it on the
// Bot's Apps page. One guard keeps it so: a grant names apps by slug, so a new app whose slug a
// Bot's saved grant already names (an app removed and added back, a look-alike name) is refused
// before it is made, and removed again if Executor slugged it onto one anyway.
import * as crypto from "node:crypto";
import * as dns from "node:dns/promises";
import * as net from "node:net";

import { quarantineSlug, readQuarantine, releaseSlug } from "./appQuarantine.mjs";
import { connectorBotIds, getAllowlist, installedApps, readInstalled } from "./connectors.mjs";
import { applyGrants, refreshGrants } from "./grants.mjs";
import { launcherPorts } from "./endpoints.mjs";
import { executorRequest, invalidateCatalog, probeExecutor, readFakeFixture, writeExecutorConfig, writeFakeFixture } from "./executor.mjs";
import { catalogIcons } from "./executorIcons.mjs";
import { startSidecar, stopSidecar } from "./executorSidecar.mjs";
import { GuardError, removeManaged } from "./fsguard.mjs";

export const MAX_SOURCE_URL = 2048;
export const MAX_APP_NAME = 120;
/** The router (one origin) and the remote gate's defaults: never an app's address. */
const OTHER_LAUNCHER_PORTS = [4778, 3773, 3774];
const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const BLOCKED_NAMES = new Set(["metadata.google.internal", "metadata", "instance-data", "instance-data.ec2.internal"]);

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : null);
// Control characters, bidi controls and other invisible marks never go into a name.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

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
 * itself later, so this is a check of what the owner typed, not a pin.
 */
export async function validateSourceUrl(raw, { paths, executorUrl = null, lookup = (host) => dns.lookup(host, { all: true, verbatim: true }) } = {}) {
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
  if (BLOCKED_NAMES.has(host) || (host.startsWith("metadata.") && host.endsWith(".internal"))) throw new GuardError(400, "that address is a cloud metadata service", "blocked_address");
  let addresses;
  if (net.isIP(bare)) addresses = [bare];
  else if (host === "localhost") addresses = ["127.0.0.1"];
  else {
    try {
      addresses = (await lookup(host)).map((entry) => entry.address);
    } catch {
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
 * GET /v1/executor/available: Executor's catalog, each entry with `added` (an app copied from its
 * package is in Executor already), and which custom sources Executor takes (`["mcp"]`).
 * `{ configured, mode, entries, custom, at }`; without Executor `configured: false`, no entries.
 */
export async function availableApps(config) {
  const at = new Date().toISOString();
  if (config === null) return { version: 1, configured: false, mode: null, entries: [], custom: [], at };
  let listed;
  let installed;
  if (config.mode === "fake") {
    const fixture = readFakeFixture(config);
    listed = Array.isArray(fixture.catalog) ? fixture.catalog : [];
    installed = fixture.apps.map((app) => ({ copiedFrom: app.copiedFrom ?? null }));
  } else {
    [listed, installed] = await Promise.all([executorRequest(config, "GET", "/dashboard/api/catalog"), executorRequest(config, "GET", "/v1/apps?owner=local").catch(() => [])]);
  }
  const added = new Set((Array.isArray(installed) ? installed : []).map((app) => app?.copiedFrom?.name).filter((name) => typeof name === "string"));
  const entries = (Array.isArray(listed) ? listed : [])
    .slice(0, MAX_FEED_ENTRIES)
    .map((entry, index) => entryView(entry, index))
    .filter(Boolean)
    .map((entry) => ({ ...entry, added: added.has(entry.package) }));
  return { version: 1, configured: true, mode: config.mode, entries, custom: ["mcp"], at };
}

/** CatalogImportFailed's codes (research 22 §2) as the page's: apps-v2 §4's lines under the URL field. */
const IMPORT_CODES = { mcp_probe: "url_unreachable", mcp_url: "not_an_app", mcp_timeout: "timeout", destination_blocked: "blocked_address", agent_setup_required: "needs_key" };

/** What Executor answered, in OpenBots' words, keeping a code for the page and its own words for Diagnostics. */
function importFailure(error) {
  const raw = typeof error?.message === "string" ? error.message.slice(0, 600) : null;
  const tagged = (status, message, code) => Object.assign(new GuardError(status, message, code), raw ? { detail: { raw } } : {});
  if (error?.tag === "AppNameTaken") return tagged(409, "An app with this name is already added: choose another name.", "name_taken");
  if (error?.tag === "CatalogImportFailed") {
    const code = IMPORT_CODES[error.executor?.fields?.code] ?? "import_failed";
    return tagged(422, error.message.replace(/^Executor: CatalogImportFailed: /, "").replace(/ \[[a-z_]+\]$/, ""), code);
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
  if (config === null) throw new GuardError(409, "Turn on apps first", "executor_off");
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
 * POST /v1/executor/apps/custom { name, url }: a custom app from an MCP server URL
 * (`validateSourceUrl`); Executor checks the server before it saves anything.
 */
/**
 * Lets the managed Executor reach one origin on this computer (config `localOrigins`, its
 * `EXECUTOR_URL_ALLOW_HTTP_ORIGINS`), restarting it when the list changed. An external Executor's
 * environment is its owner's; the fake has none.
 */
async function allowLocalOrigin(paths, config, origin) {
  if (config.mode !== "managed" || (config.localOrigins ?? []).includes(origin)) return config;
  const next = writeExecutorConfig(paths, { ...config, localOrigins: [...(config.localOrigins ?? []), origin] }, { dev: paths.dev === true });
  await stopSidecar(paths);
  await startSidecar(paths, next, { probe: () => probeExecutor(next), timeoutMs: 60_000 });
  return next;
}

export async function addCustomApp(paths, config, body, { lookup, refresh } = {}) {
  if (config === null) throw new GuardError(409, "Turn on apps first", "executor_off");
  if (!isRecord(body) || Object.keys(body).some((key) => !["name", "url", "kind"].includes(key))) throw new GuardError(400, "body must be { name, url }");
  if (body.kind !== undefined && body.kind !== "mcp") throw new GuardError(400, "Custom apps come from an MCP server URL only", "kind_unsupported");
  const name = validateAppName(body.name);
  const url = await validateSourceUrl(body.url, { paths, executorUrl: config.url ?? null, ...(lookup ? { lookup } : {}) });
  refuseGrantedSlug(paths, slugOfName(name));
  // A server on this computer: the managed Executor is let reach that exact origin, nothing else here.
  const parsed = new URL(url);
  const localOrigin = parsed.protocol === "http:" ? parsed.origin : null;
  if (localOrigin !== null) config = await allowLocalOrigin(paths, config, localOrigin);
  const local = localOrigin === null ? {} : { localOrigin };
  if (config.mode === "fake") return { ...(await settle(paths, config, fakeImport(config, { name, url }), { dev: paths.dev === true, ...(refresh ? { refresh } : {}) })), ...local };
  let app;
  try {
    app = await executorRequest(config, "POST", "/dashboard/api/apps/import", { body: { source: { kind: "mcp", name, url } }, timeoutMs: 60_000 });
  } catch (error) {
    throw importFailure(error);
  }
  if (!isRecord(app) || typeof app.id !== "string" || typeof app.slug !== "string") throw new GuardError(502, "Executor added no app");
  return { ...(await settle(paths, config, app, { dev: paths.dev === true, ...(refresh ? { refresh } : {}) })), ...local };
}

/**
 * POST /v1/executor/apps/remove { id }: removes an app from Executor (QA MVP: a custom app had no
 * way out). Every Bot granted it loses it first (its grant is applied without the app, or revoked
 * when it was the last), so no adapter keeps a grant to an app that is gone; a Bot whose grant
 * couldn't be applied keeps no manifest (its adapter refuses every call) until it is. Then the delete.
 * `{ removed: { id, slug, name }, bots, failed }`; a failed delete is a 502 `delete_failed` whose
 * `detail` is `{ app, bots, failed }`. Grants name apps by slug: another app on the same slug (two in
 * Executor under one name) loses its Bots too (the page says so before).
 */
export async function removeApp(paths, config, body, { apply = applyGrants } = {}) {
  if (config === null) throw new GuardError(409, "Turn on apps first", "executor_off");
  const id = isRecord(body) && typeof body.id === "string" && body.id.length > 0 && body.id.length <= 200 ? body.id : null;
  if (id === null) throw new GuardError(400, "body must be { id }");
  const listed = config.mode === "fake" ? readFakeFixture(config).apps : await executorRequest(config, "GET", "/v1/apps?owner=local");
  if (!Array.isArray(listed)) throw new GuardError(502, "The apps vault didn't list its apps: nothing was removed.", "no_listing");
  const app = listed.find((candidate) => isRecord(candidate) && candidate.id === id);
  if (app === undefined) throw new GuardError(404, "That app isn't added any more: refresh the list.", "app_missing");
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
  return { removed: { id, slug: app.slug, name: app.name }, bots, failed };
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
  if (config === null) throw new GuardError(409, "Turn on apps first", "executor_off");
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
    id: fixture.apps.some((other) => other.id === `app_fake_${slug.replace(/-/g, "_")}`) ? `app_fake_${slug.replace(/-/g, "_")}_${crypto.randomBytes(3).toString("hex")}` : `app_fake_${slug.replace(/-/g, "_")}`,
    slug,
    name,
    ...(template ? { copiedFrom: { name: template.package ?? template.id } } : { source: { kind: "mcp", url } }),
  };
  fixture.apps.push(app);
  writeFakeFixture(config, fixture);
  return { ...app, requirements: { accounts: Object.fromEntries((app.requirements ?? []).map((req) => [req.name, {}])) } };
}

function removeFakeApp(config, id) {
  const fixture = readFakeFixture(config);
  fixture.apps = fixture.apps.filter((app) => app.id !== id);
  writeFakeFixture(config, fixture);
}
