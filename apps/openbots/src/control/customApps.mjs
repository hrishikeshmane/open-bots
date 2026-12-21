// "Add your own API": a custom app from an OpenAPI spec URL or an MCP server URL, with or
// without a key, that Executor doesn't have in its catalog. executorApps.mjs drives Executor;
// this module holds what it decides with:
//
//   - the kinds and their plans (CUSTOM_KINDS: kind × key → Executor's own import, or a source
//     variant OpenBots deploys with POST /v1/apps/deploy);
//   - the address rules for anything OpenBots deploys (`checkRemoteUrl`). A deployed app's code
//     isn't held to Executor's URL policy (executor@2.0.0-beta.37 reached loopback and private
//     addresses with no allow-list), so these checks are the only guard: every address the name
//     resolves to is judged by notify/egress.mjs, and loopback or private ones only with
//     OPEN_BOTS_APPS_ALLOW_LOCAL=1 (a local or dev API);
//   - one pinned GET of the spec (`fetchSpec`: the checked address, no redirects, 10 s, 4 MiB,
//     JSON only, never a credential) and what OpenBots reads from it (`specFacts`);
//   - the source each variant deploys (SOURCES, `appFiles`: one table, no key in any file);
//   - the record of custom apps (<control>/custom-apps.json), so Remove deletes their keys too:
//     { version: 1, apps: { <appId>: { slug, name, kind, address, provider, keySent, at } } }.
// The key itself is in memory only: Executor's credential check and submit bodies, nowhere else
// (`scrubKey` takes it out of any error before it leaves).
import { systemLookupInChild } from "../childLookup.mjs";
import { EgressError, pinnedRequest, resolveServer } from "../notify/egress.mjs";
import { GuardError, readManaged, removeManaged, writeManaged } from "./fsguard.mjs";

export const MAX_SOURCE_URL = 2048;
export const MAX_KEY = 4096;
export const MAX_SPEC_BYTES = 4 * 1024 * 1024;
export const SPEC_TIMEOUT_MS = 10_000;
export const CUSTOM_APPS_FILE = "custom-apps.json";
/**
 * The app framework the pinned Executor carries (its runtime-packages.txt `apps@…` line) and the MCP
 * SDK its MCP router needs. Executor builds an app with its own copy only when the app asks for
 * exactly that version; any other is installed from npm at build time. `npm run executor:bump`
 * rewrites APPS_FRAMEWORK from the runtime it downloads.
 */
export const APPS_FRAMEWORK = "0.0.1-beta.151";
export const MCP_SDK = "1.32.1";
/** The one account requirement a keyed custom app declares, and its key method. */
export const REQUIREMENT = "service";
export const KEY_METHOD = "apiKey";
/** A spec with no scheme OpenBots can bind gets this one: Executor sends `Authorization: Bearer <key>`. */
export const FALLBACK_SCHEME = "openbots_key";
/** The user's other app server: never an app's address, on any host. */
const RESERVED_PORTS = new Set([3773, 3774]);
const BLOCKED_NAMES = new Set(["metadata.google.internal", "metadata", "instance-data", "instance-data.ec2.internal"]);

// Control characters, bidi controls and other invisible marks never go into a name or a URL.
export const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * What each kind does with and without a key: "import" is Executor's own MCP import (it probes the
 * server itself); the others are SOURCES variants OpenBots deploys.
 */
export const CUSTOM_KINDS = Object.freeze({
  mcp: Object.freeze({ none: "import", key: "mcp-key" }),
  openapi: Object.freeze({ none: "openapi-public", key: "openapi-key" }),
});

/** The switch for apps on this computer or a private network (off unless the launcher starts with it). */
export const localAppsAllowed = (env = process.env) => env.OPEN_BOTS_APPS_ALLOW_LOCAL === "1";

/** A cloud metadata service's name (an app may never live there, whatever it resolves to). */
export const blockedName = (host) => BLOCKED_NAMES.has(host) || (host.startsWith("metadata.") && host.endsWith(".internal"));

/** The key as given: trimmed; none when absent or empty; 1-4096 characters with no whitespace, control or invisible characters. */
export function parseKey(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new GuardError(400, "the key must be a string", "key_invalid");
  const key = value.trim();
  if (key.length === 0) return null;
  if (key.length > MAX_KEY || /[\s\p{Cc}\p{Cf}]/u.test(key)) throw new GuardError(400, `the key must be 1-${MAX_KEY} characters with no spaces or hidden characters`, "key_invalid");
  return key;
}

// ---- the address rules ----------------------------------------------------------------------

const REMOTE_REFUSALS = {
  bad_url: "That isn't a URL OpenBots can use: https://, no user name, password, query, fragment or placeholders.",
  https_required: "The URL must start with https://.",
  blocked_address: "That address is link-local, reserved or a cloud metadata service.",
  private_address: "That address is on this computer or a private network. Start OpenBots with OPEN_BOTS_APPS_ALLOW_LOCAL=1 to add an app from there.",
  launcher_port: "That port belongs to OpenBots or another app server, not an app.",
  dns_failed: "That name doesn't resolve to an address.",
};

function remoteRefusal(code, reason = null) {
  const error = new GuardError(400, REMOTE_REFUSALS[code], code);
  if (reason !== null) error.reason = reason;
  return error;
}

/** egress.mjs' refusal in an app's words: its port refusals are `launcher_port`; `reason` only where it says which address. */
function fromEgress(error) {
  if (!(error instanceof EgressError)) return error;
  if (error.code === "blocked_address" && /port$/.test(error.reason ?? "")) return remoteRefusal("launcher_port");
  if (!Object.hasOwn(REMOTE_REFUSALS, error.code)) return remoteRefusal("bad_url");
  return remoteRefusal(error.code, error.code === "blocked_address" || error.code === "private_address" ? error.reason : null);
}

function parseAppUrl(raw) {
  if (typeof raw !== "string") throw remoteRefusal("bad_url");
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_SOURCE_URL || HIDDEN.test(value) || /\s|[{}]/.test(value)) throw remoteRefusal("bad_url");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw remoteRefusal("bad_url");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw remoteRefusal("https_required");
  if (url.username || url.password || url.search || url.hash || url.hostname === "") throw remoteRefusal("bad_url");
  return url;
}

/**
 * An address OpenBots deploys an app against (a spec URL, its API's server, a keyed MCP server),
 * resolved once with every address judged (egress.mjs `resolveServer`): https only; link-local,
 * metadata and reserved addresses never; loopback and private ones only with `allowLocal`, and
 * then http too, but never one of `ownPorts` on this computer; ports 3773/3774 on no host.
 * Resolves the pinned target `{ url, host, port, address, family, private }`.
 */
// The system's answer (an app reaches this name by itself later, through the system's resolver),
// asked in a child process so a lookup in flight never holds the launcher's stop (childLookup.mjs).
export async function checkRemoteUrl(raw, { allowLocal = false, ownPorts = new Set(), lookup = systemLookupInChild() } = {}) {
  const url = parseAppUrl(raw);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (blockedName(host)) throw remoteRefusal("blocked_address", "metadata");
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  if (RESERVED_PORTS.has(port)) throw remoteRefusal("launcher_port");
  try {
    return await resolveServer({ url, host, port, path: url.pathname }, { allowPrivate: allowLocal, loopbackPorts: ownPorts, ...(lookup ? { lookup } : {}) });
  } catch (error) {
    throw fromEgress(error);
  }
}

// ---- the spec -------------------------------------------------------------------------------

const SPEC_REFUSALS = {
  spec_unreachable: "Couldn't fetch the spec from that address (OpenBots follows no redirects).",
  spec_too_large: "The spec is larger than 4 MiB.",
  spec_not_json: "The spec isn't JSON: OpenBots reads OpenAPI specs in JSON only.",
  spec_unsupported: "That isn't an OpenAPI 3 spec OpenBots can read (Swagger 2 isn't supported).",
  no_operations: "The spec lists no operations.",
};

function specRefusal(code, reason = null, raw = null) {
  const error = new GuardError(422, SPEC_REFUSALS[code], code);
  if (reason !== null) error.reason = reason;
  if (raw !== null) error.detail = { raw: String(raw).slice(0, 600) };
  return error;
}

/** One GET of the spec at the checked address only (no redirects, 10 s, 4 MiB, no credential), parsed as JSON. */
export async function fetchSpec(target) {
  let answer;
  try {
    answer = await pinnedRequest(target, { method: "GET", path: target.url.pathname, headers: { accept: "application/json" }, timeoutMs: SPEC_TIMEOUT_MS, maxResponseBytes: MAX_SPEC_BYTES, collect: true });
  } catch (error) {
    throw specRefusal("spec_unreachable", error?.code === "timeout" ? "timeout" : "network", error?.message ?? null);
  }
  if (answer.status < 200 || answer.status >= 300) throw specRefusal("spec_unreachable", answer.status >= 300 && answer.status < 400 ? "redirect" : "status", `HTTP ${answer.status}`);
  if (answer.overflow) throw specRefusal("spec_too_large");
  if (!answer.complete) throw specRefusal("spec_unreachable", "network", "the answer was cut off");
  const text = answer.body.toString("utf8");
  let document;
  try {
    document = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    throw specRefusal("spec_not_json");
  }
  if (!isRecord(document)) throw specRefusal("spec_not_json");
  return document;
}

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
const READ_METHODS = new Set(["get", "head"]);

/** Every operation of a spec: `{ method, path, operationId, tag, summary, readOnly, security }`, `security` the one that applies. */
export function specOperations(document) {
  const top = Array.isArray(document.security) ? document.security : [];
  return Object.entries(isRecord(document.paths) ? document.paths : {}).flatMap(([route, item]) =>
    isRecord(item)
      ? METHODS.filter((method) => isRecord(item[method])).map((method) => {
          const operation = item[method];
          return {
            method,
            path: route,
            operationId: typeof operation.operationId === "string" ? operation.operationId : null,
            tag: Array.isArray(operation.tags) && typeof operation.tags[0] === "string" ? operation.tags[0] : null,
            summary: typeof operation.summary === "string" ? operation.summary : null,
            readOnly: READ_METHODS.has(method),
            security: Array.isArray(operation.security) ? operation.security : top,
          };
        })
      : [],
  );
}

/** The API's server as an absolute URL: `servers[0].url` against the spec URL, its `{variables}` at their defaults; none, the spec's origin. */
function apiUrlOf(document, specUrl) {
  const server = Array.isArray(document.servers) ? document.servers[0] : undefined;
  if (!isRecord(server) || typeof server.url !== "string") return new URL("/", specUrl).href;
  const variables = isRecord(server.variables) ? server.variables : {};
  const filled = server.url.replace(/\{([^}]*)\}/g, (_, name) => {
    const fallback = isRecord(variables[name]) ? variables[name].default : undefined;
    if (typeof fallback !== "string") throw specRefusal("spec_unsupported", "server_variable", `the server's {${name}} has no default`);
    return fallback;
  });
  try {
    return new URL(filled, specUrl).href;
  } catch {
    throw specRefusal("spec_unsupported", "server_url", server.url);
  }
}

/** Where a spec's own scheme puts a key, when Executor can bind one to it: an API key in a header or the query, or a bearer token. */
function placementOf(scheme) {
  if (!isRecord(scheme)) return null;
  if (scheme.type === "apiKey" && (scheme.in === "header" || scheme.in === "query") && typeof scheme.name === "string" && scheme.name.length > 0) return { in: scheme.in, name: scheme.name };
  if (scheme.type === "http" && typeof scheme.scheme === "string" && scheme.scheme.toLowerCase() === "bearer") return { in: "header", name: "Authorization" };
  return null;
}

/**
 * The key's placement `{ scheme, in, name, own }`: the first scheme the spec requires that Executor
 * can bind (then any it declares), else OpenBots' own bearer scheme (`own: false`).
 */
function keyPlacement(document, operations) {
  const schemes = isRecord(document.components?.securitySchemes) ? document.components.securitySchemes : {};
  const required = [...(Array.isArray(document.security) ? document.security : []), ...operations.flatMap((operation) => operation.security)].filter(isRecord).flatMap((requirement) => Object.keys(requirement));
  const scheme = [...required, ...Object.keys(schemes)].find((name) => placementOf(schemes[name]) !== null);
  return scheme === undefined ? { scheme: FALLBACK_SCHEME, in: "header", name: "Authorization", own: false } : { scheme, ...placementOf(schemes[scheme]), own: true };
}

/** An operation's security asks for a key unless it is empty or offers `{}` (optional). */
const asksKey = (security) => security.length > 0 && !security.some((requirement) => isRecord(requirement) && Object.keys(requirement).length === 0);

/**
 * A spec may name one address, the top-level server the address rules check (`apiUrlOf`). Anything
 * else that could send a request, or the key, elsewhere is refused: `servers` on a path or an
 * operation, a path that isn't `/…` (`//host/…` is another host once joined to a base), and a
 * `$ref` outside the document.
 */
function refuseOtherAddresses(document) {
  for (const [route, item] of Object.entries(isRecord(document.paths) ? document.paths : {})) {
    if (!/^\/(?!\/)/.test(route)) throw specRefusal("spec_unsupported", "path", route);
    if (!isRecord(item)) continue;
    if (item.servers !== undefined) throw specRefusal("spec_unsupported", "path_servers", route);
    for (const method of METHODS) if (isRecord(item[method]) && item[method].servers !== undefined) throw specRefusal("spec_unsupported", "operation_servers", `${method} ${route}`);
  }
  const pending = [document];
  for (let seen = 0; pending.length > 0; seen += 1) {
    if (seen > 200_000) throw specRefusal("spec_too_large");
    const value = pending.pop();
    if (Array.isArray(value)) pending.push(...value.filter((each) => each !== null && typeof each === "object"));
    else if (isRecord(value)) {
      if (typeof value.$ref === "string" && !value.$ref.startsWith("#")) throw specRefusal("spec_unsupported", "external_ref", value.$ref);
      pending.push(...Object.values(value).filter((each) => each !== null && typeof each === "object"));
    }
  }
}

/**
 * What OpenBots reads from an OpenAPI 3 document: `{ apiUrl, operations, placement, needsKey }`.
 * `apiUrl` still has to pass the address rules; `needsKey`: some operation requires security.
 */
export function specFacts(document, specUrl) {
  if (document.swagger !== undefined || typeof document.openapi !== "string" || !/^3\.\d+/.test(document.openapi)) throw specRefusal("spec_unsupported", document.swagger !== undefined ? "swagger" : "not_openapi");
  refuseOtherAddresses(document);
  const operations = specOperations(document);
  if (operations.length === 0) throw specRefusal("no_operations");
  return { apiUrl: apiUrlOf(document, specUrl), operations, placement: keyPlacement(document, operations), needsKey: operations.some((operation) => asksKey(operation.security)) };
}

// ---- the source each variant deploys --------------------------------------------------------

const lines = (...rows) => `${rows.join("\n")}\n`;
const KEY_AUTH = `  auth: { apiKey: secrets({ label: "API key", fields: object({ token: string({ minLength: 1 }) }) }) },`;
const APPROVE_MUTATIONS = `(tool) => (tool.kind === "mutation" ? always() : undefined)`;
const SIGNAL = "...(signal === undefined ? {} : { signal })";

/** openapi.json: the fetched document and where the key goes (`keyed`), as Executor's liveOpenapiRouter reads it. */
function openapiConfig({ openapi: { document, allowedOrigin, baseUrl, placement } }, keyed) {
  const own = keyed && placement.own;
  return {
    source: { document },
    allowedOrigin,
    baseUrl,
    securitySchemes: !keyed ? {} : own ? document.components.securitySchemes : { [FALLBACK_SCHEME]: { type: "http", scheme: "bearer" } },
    methods: keyed ? { [KEY_METHOD]: [{ scheme: placement.scheme, field: "token", part: "value", prefix: "" }] } : {},
    oauth: [],
    ...(keyed && !own ? { fallbackSecurity: [{ [FALLBACK_SCHEME]: [] }] } : {}),
  };
}

/**
 * Every variant's files, rendered from one input `{ name, slug, host, mcpUrl?, openapi? }`
 * (`openapi`: `{ document, allowedOrigin, baseUrl, placement }`); package.json is added by
 * `appFiles`. The key is never an input: Executor's vault gives it to the app at run time.
 */
export const SOURCES = Object.freeze({
  "openapi-key": {
    dependencies: { apps: APPS_FRAMEWORK },
    files: {
      "index.ts": () =>
        lines(
          `import { accountRouter, defineApp, withApprovals } from "apps"`,
          `import { liveOpenapiRouter } from "apps/openapi"`,
          `import { always } from "apps/operations/approval"`,
          `import { provider } from "./provider.ts"`,
          `import configuration from "./openapi.json"`,
          "",
          "export default defineApp({ user: { accounts: { service: provider.many() } } }, async ({ user, cache, fetch, signal }) => ({",
          "  tools: await accountRouter(",
          "    user?.accounts.service ?? [],",
          `    (account) => withApprovals(liveOpenapiRouter({ ...configuration, account: { method: account.method, fields: { token: account.fields.token } }, cache, fetch, ${SIGNAL} }), ${APPROVE_MUTATIONS}),`,
          "    { signal },",
          "  ),",
          "}))",
        ),
      "provider.ts": ({ name, host }) => lines(`import { defineProvider, object, secrets, string } from "apps"`, "", "export const provider = defineProvider({", `  name: ${JSON.stringify(name)},`, `  hosts: [${JSON.stringify(host)}],`, KEY_AUTH, "})"),
      "openapi.json": (input) => `${JSON.stringify(openapiConfig(input, true))}\n`,
    },
  },
  "openapi-public": {
    dependencies: { apps: APPS_FRAMEWORK },
    files: {
      "index.ts": () =>
        lines(
          `import { defineApp, withApprovals } from "apps"`,
          `import { liveOpenapiRouter } from "apps/openapi"`,
          `import { always } from "apps/operations/approval"`,
          `import configuration from "./openapi.json"`,
          "",
          "export default defineApp({}, async ({ cache, fetch, signal }) => ({",
          `  tools: withApprovals(liveOpenapiRouter({ ...configuration, cache, fetch, ${SIGNAL} }), ${APPROVE_MUTATIONS}),`,
          "}))",
        ),
      "openapi.json": (input) => `${JSON.stringify(openapiConfig(input, false))}\n`,
    },
  },
  "mcp-key": {
    dependencies: { apps: APPS_FRAMEWORK, "@modelcontextprotocol/sdk": MCP_SDK },
    files: {
      "index.ts": () =>
        lines(
          `import { accountRouter, defineApp, toolAnnotations, withApprovals } from "apps"`,
          `import { mcpRouter } from "apps/mcp"`,
          `import { always } from "apps/operations/approval"`,
          `import { headers, provider, url } from "./provider.ts"`,
          "",
          "export default defineApp({ user: { accounts: { service: provider.many() } } }, async ({ user, signal, cache }) => ({",
          "  tools: await accountRouter(",
          "    user?.accounts.service ?? [],",
          "    async (account) => withApprovals(await mcpRouter({ url, account, cache, headers: headers(account), signal }), (tool) => (toolAnnotations(tool)?.destructiveHint === true ? always() : undefined)),",
          "    { signal },",
          "  ),",
          "}))",
        ),
      "provider.ts": ({ name, host, mcpUrl }) =>
        lines(
          `import { defineProvider, object, secrets, string } from "apps"`,
          `import { mcpHealth } from "apps/mcp"`,
          "",
          `export const url = ${JSON.stringify(mcpUrl)}`,
          `export const headers = (account: { fields: { token: string } }) => ({ Authorization: "Bearer " + account.fields.token })`,
          "export const provider = defineProvider({",
          `  name: ${JSON.stringify(name)},`,
          `  hosts: [${JSON.stringify(host)}],`,
          KEY_AUTH,
          "  health: (check) => mcpHealth(check, { url, headers: headers(check.account) }),",
          "})",
        ),
    },
  },
});

/** A package name npm takes: the app's slug, or "custom-app". */
const packageName = (slug) => (/^[a-z0-9][a-z0-9-]{0,213}$/.test(slug) ? slug : "custom-app");

/** The files POST /v1/apps/deploy takes for a variant: `[{ path, content }]`. */
export function appFiles(variant, input) {
  const source = SOURCES[variant];
  return [
    ...Object.entries(source.files).map(([path, render]) => ({ path, content: render(input) })),
    { path: "package.json", content: `${JSON.stringify({ name: packageName(input.slug), private: true, type: "module", dependencies: source.dependencies }, null, 2)}\n` },
  ];
}

// ---- the record -----------------------------------------------------------------------------

/** Custom apps by Executor app id. A file that can't be read is an error, so a write never drops the others. */
export function readCustomApps(paths) {
  const raw = readManaged(paths.controlDir, [CUSTOM_APPS_FILE], { maxBytes: 1024 * 1024 });
  if (raw === null) return {};
  const value = JSON.parse(raw.toString("utf8"));
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.apps)) throw new Error(`${CUSTOM_APPS_FILE} is not { version: 1, apps }`);
  return value.apps;
}

const writeCustomApps = (paths, apps) =>
  Object.keys(apps).length === 0 ? removeManaged(paths.controlDir, [CUSTOM_APPS_FILE]) : writeManaged(paths.controlDir, [CUSTOM_APPS_FILE], `${JSON.stringify({ version: 1, apps }, null, 2)}\n`);

/** Records one custom app `{ slug, name, kind, address, provider, keySent }` (never its key). */
export function recordCustomApp(paths, appId, { slug, name, kind, address, provider, keySent }) {
  const apps = readCustomApps(paths);
  apps[appId] = { slug, name, kind, address, provider, keySent, at: new Date().toISOString() };
  writeCustomApps(paths, apps);
}

export function forgetCustomApp(paths, appId) {
  const apps = readCustomApps(paths);
  if (!Object.hasOwn(apps, appId)) return;
  delete apps[appId];
  writeCustomApps(paths, apps);
}

/** A recorded custom app, or null (none, or a record that can't be read: then it's removed as any app). */
export function customAppOf(paths, appId) {
  try {
    const apps = readCustomApps(paths);
    return Object.hasOwn(apps, appId) ? apps[appId] : null;
  } catch {
    return null;
  }
}

// ---- the key never leaves -------------------------------------------------------------------

/** The error with the key taken out of its message, stack, detail and Executor's words (as typed, JSON-escaped or URL-encoded). */
export function scrubKey(error, key) {
  if (key === null || !(error instanceof Error)) return error;
  const spellings = [...new Set([key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key)])];
  const clean = (value) => {
    if (typeof value === "string") return spellings.reduce((text, spelling) => text.split(spelling).join("[key]"), value);
    if (Array.isArray(value)) return value.map(clean);
    if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, clean(inner)]));
    return value;
  };
  error.message = clean(error.message);
  if (typeof error.stack === "string") error.stack = clean(error.stack);
  for (const field of ["detail", "executor", "reason"]) if (error[field] !== undefined) error[field] = clean(error[field]);
  return error;
}
