/**
 * Add your own API (Connect apps, docs/design/apps-v2.md §1.2): an OpenAPI spec or an MCP server by
 * its address, with its key if it needs one. The key goes to the apps vault on the computer and
 * never reaches a Bot. Pure: the kind an address looks like, the address and the key as typed, the
 * launcher's refusals as one line under the field each is about, and what the form says once the
 * API is added. The launcher checks all of it again (executorApps.mjs) and decides alone.
 *
 *   guessApiKind("https://api.example.com/openapi.json", "mcp")   "openapi"
 *   customApiUrlProblem("http://example.com/spec.json", "openapi") "Use https://. …"
 *   customApiRefusal({ code: "key_rejected", error }, { name: "Petstore", kind: "openapi" })
 *     { field: "key", line: "Petstore didn't accept this key." }
 */
import type { AddedCustomApp, CatalogApp, CustomApiKind } from "../control/index.ts";
import { signInErrorLine, urlErrorLine } from "./appsCopy.ts";
import { addAppErrorText, localOriginLine } from "./appsSetup.ts";

/** The key field's hint, by kind: when to leave it empty. */
export const KEY_HINT: Readonly<Record<CustomApiKind, string>> = {
  openapi: "Leave it empty for a public API.",
  mcp: "Leave it empty if the server signs in with a browser.",
};
/** Where the key goes, under its field (SIGN_INS_LINE's voice). */
export const KEY_TRUST_LINE = "Saved in your apps vault on this computer. Your Bots never see it.";
/** The safety model for an API you added (APPS_SAFETY_LINE's voice). */
export const CUSTOM_API_SAFETY_LINE = "Reads run. Writes, sends and deletes follow each Bot's permission level.";
/** The longest key the launcher takes. */
export const KEY_MAX_LENGTH = 4096;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
const CREDENTIALS_LINE = "Leave the user name and password out of the URL. Paste a key under API key or token.";
const NOUN: Readonly<Record<CustomApiKind, string>> = { openapi: "API", mcp: "server" };

/**
 * The kind an address looks like: a spec (`.json`, `openapi` or `swagger` in its path) is OpenAPI,
 * an `/mcp` or `/sse` path an MCP server. Anything else keeps `current`, the kind picked so far.
 */
export function guessApiKind(raw: string, current: CustomApiKind): CustomApiKind {
  let path: string;
  let host: string;
  try {
    const url = new URL(raw.trim());
    path = url.pathname.toLowerCase();
    host = url.hostname.toLowerCase();
  } catch {
    return current;
  }
  if (/\.json$|openapi|swagger/u.test(path)) return "openapi";
  if (host.startsWith("mcp.")) return "mcp";
  if (/(?:^|\/)(?:mcp|sse)(?:\/|$)/u.test(path)) return "mcp";
  return current;
}

/** The address as typed, parsed, or what every kind refuses in it. */
function typedUrl(raw: string, empty: string): URL | string {
  const value = raw.trim();
  if (value.length === 0) return empty;
  if (value.length > 2048) return "That URL is too long.";
  if (/\s|[{}]/u.test(value) || HIDDEN.test(value)) return "That URL has spaces, hidden characters or placeholders.";
  try {
    return new URL(value);
  } catch {
    return "That isn't a URL. It starts with https://.";
  }
}

/**
 * What's wrong with an MCP server's URL as typed (null: it can be sent; the launcher checks it
 * again, resolves it and refuses its own ports): https, or http on this computer, with no user
 * name, password, query or fragment.
 */
export function customAppUrlProblem(raw: string): string | null {
  const url = typedUrl(raw, "Paste the MCP server's URL.");
  if (typeof url === "string") return url;
  if (url.protocol !== "https:" && url.protocol !== "http:") return "Use an https:// address.";
  if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) return "Use https://. Plain http:// works only for a server on this computer.";
  if (url.protocol === "https:" && LOOPBACK.has(url.hostname)) return "For a server on this computer use http://127.0.0.1:<port>.";
  return extrasProblem(url);
}

/** A user name, password, query or fragment in the URL: no kind takes one. */
function extrasProblem(url: URL): string | null {
  if (url.username || url.password) return CREDENTIALS_LINE;
  if (url.search || url.hash) return "Leave the query and fragment (after ? or #) out of the URL.";
  return null;
}

/**
 * What's wrong with the address as typed for `kind` (null: it can be sent). An OpenAPI spec needs
 * https, or http on this computer (which the launcher may still refuse).
 */
export function customApiUrlProblem(raw: string, kind: CustomApiKind): string | null {
  if (kind === "mcp") return customAppUrlProblem(raw);
  const url = typedUrl(raw, "Paste the address of the API's OpenAPI spec.");
  if (typeof url === "string") return url;
  if (url.protocol !== "https:" && url.protocol !== "http:") return "Use an https:// address.";
  if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) return "Use https://. Plain http:// works only for an API on this computer.";
  return extrasProblem(url);
}

/** The address field's hint: http:// only where the owner lets apps reach this computer (`allowLocal`; unknown on an older launcher). */
export function addressHint(allowLocal: boolean | undefined): string {
  return allowLocal === false ? "Use an https:// address." : "Use https://, or http:// for an app on this computer.";
}

/** What's wrong with a key as typed (null: none given, or it can be sent once trimmed). */
export function customApiKeyProblem(raw: string): string | null {
  const key = raw.trim();
  if (key.length > KEY_MAX_LENGTH) return "That key is too long.";
  if (/\s/u.test(key) || HIDDEN.test(key)) return "That key has spaces or hidden characters. Paste the key alone.";
  return null;
}

export type CustomApiField = "url" | "name" | "key";

export interface CustomApiRefusal {
  readonly field: CustomApiField;
  readonly line: string;
  /** `key_host`: the host the spec sends the key to; adding again with it is the owner's yes. */
  readonly keyHost?: string;
}

interface RefusalContext {
  readonly name: string;
  readonly noun: string;
  /** The launcher's `reason`: for `key_host`, the host the spec sends the key to. */
  readonly reason: string;
}

/**
 * The refusals about the name or the key, and those the form says in its own words. Every other
 * code is the address's, in addAppErrorText's words. A Map: a code is the launcher's string.
 */
const FORM_REFUSALS: ReadonlyMap<string, { readonly field: CustomApiField; readonly line?: (context: RefusalContext) => string }> = new Map([
  ["name_taken", { field: "name", line: ({ name }: RefusalContext) => urlErrorLine("name_taken", { name }) }],
  ["slug_granted", { field: "name" }],
  ["key_required", { field: "key", line: ({ noun }: RefusalContext) => `This ${noun} needs a key.` }],
  // An older launcher's word for key_required.
  ["needs_key", { field: "key", line: ({ noun }: RefusalContext) => `This ${noun} needs a key.` }],
  ["key_invalid", { field: "key" }],
  ["key_host", { field: "key", line: ({ reason }: RefusalContext) => `This spec sends your key to ${reason || "another address"}, not the address above. Continue only if that's the service the key is for.` }],
  ["key_rejected", { field: "key", line: ({ name }: RefusalContext) => signInErrorLine("key_rejected", { app: name || "The service" }).line }],
]);

/** The launcher's refusal of an API you add: one line, under the field it is about. */
export function customApiRefusal(
  error: { readonly code?: string | undefined; readonly error: string; readonly reason?: string | undefined },
  { name, kind }: { readonly name: string; readonly kind: CustomApiKind },
): CustomApiRefusal {
  const known = error.code === undefined ? undefined : FORM_REFUSALS.get(error.code);
  const line = known?.line?.({ name: name.trim(), noun: NOUN[kind], reason: error.reason ?? "" }) ?? addAppErrorText(error);
  return { field: known?.field ?? "url", line, ...(error.code === "key_host" && error.reason ? { keyHost: error.reason } : {}) };
}

/** What the form says once the API is added (`custom-found`). */
export interface CustomApiFound {
  /** "Added Petstore." */
  readonly added: string;
  /** "Found 12 tools.", or null while nothing says how many. */
  readonly found: string | null;
  /** "Your key goes in the X-API-Key header." (or query parameter), or null without a key. */
  readonly keySent: string | null;
  /** A key given that the service couldn't confirm yet. */
  readonly unchecked: string | null;
  /** A server on this computer: the one address apps may now reach there. */
  readonly local: string | null;
}

/**
 * The found state's lines. "Found N tools." counts the list under it (`listed`: the app as the
 * catalog has it now), or the launcher's count while the catalog has no tools for it yet.
 */
export function customApiFound(added: AddedCustomApp, { listed, keyGiven }: { readonly listed: Pick<CatalogApp, "tools"> | null; readonly keyGiven: boolean }): CustomApiFound {
  const count = listed !== null && listed.tools.length > 0 ? listed.tools.length : (added.tools ?? null);
  const sent = added.keySent ?? null;
  return {
    added: `Added ${added.app.name}.`,
    found: count === null ? null : `Found ${count} ${count === 1 ? "tool" : "tools"}.`,
    keySent: sent === null ? null : `Your key goes ${sent.host ? `to ${sent.host} ` : ""}in the ${sent.name} ${sent.in === "query" ? "query parameter" : "header"}.`,
    unchecked: keyGiven && added.keyChecked !== true ? "OpenBots can check this key the first time a Bot uses it." : null,
    local: added.localOrigin ? localOriginLine(added.localOrigin) : null,
  };
}
