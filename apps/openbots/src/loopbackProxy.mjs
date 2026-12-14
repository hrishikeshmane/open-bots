// Loopback never goes through a proxy. Node sends HTTP(S)_PROXY traffic through the proxy only when
// its own switch is on (`NODE_USE_ENV_PROXY=1`, or `--use-env-proxy`), and then it sends requests
// to 127.0.0.1 there too unless NO_PROXY names it: every launcher call to its own server, launcher
// API and Executor, with their bearer tokens, would reach the proxy (usually another machine) in
// clear text, and the start would fail (qa-4 s-01, measured on Node 26). So before any request the
// launcher adds the loopback names to NO_PROXY and no_proxy, for itself and for every program it
// starts (they inherit its environment), and has Node read the proxy settings again. Nothing else
// about a proxy changes: with the switch off, Node uses none, as before.
import http from "node:http";
import https from "node:https";

/** The names a loopback URL can carry (`[::1]` as Node compares an IPv6 host). */
export const LOOPBACK_NO_PROXY = Object.freeze(["127.0.0.1", "localhost", "::1", "[::1]"]);

const PROXY_NAMES = ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"];

/** Node's proxy switch is on for this process: the variable, or the flag (in NODE_OPTIONS or on its own command line). */
export function envProxyOn(env = process.env, execArgv = process.execArgv) {
  if (env.NODE_USE_ENV_PROXY !== undefined && !["", "0", "false"].includes(env.NODE_USE_ENV_PROXY)) return true;
  return [...execArgv, ...(env.NODE_OPTIONS ?? "").split(/\s+/)].includes("--use-env-proxy");
}

/**
 * Adds every name in LOOPBACK_NO_PROXY to `env.NO_PROXY` and `env.no_proxy` (both spellings, the
 * person's own entries kept first; one list for both when they differ), when a proxy variable is
 * set or Node's switch is on. With the switch on, this process's `http`, `https` and `fetch` read
 * it again: `setGlobalProxyFromEnv(env)` where Node has it, else new global agents built from `env`
 * (`fetch` reads NO_PROXY per request). Returns the names it added (none: nothing changed).
 */
export function keepLoopbackOffProxy({ env = process.env, execArgv = process.execArgv, setGlobalProxyFromEnv = http.setGlobalProxyFromEnv } = {}) {
  const on = envProxyOn(env, execArgv);
  if (!on && !PROXY_NAMES.some((name) => (env[name] ?? "") !== "")) return [];
  const entries = [env.NO_PROXY, env.no_proxy]
    .flatMap((value) => (value ?? "").split(","))
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  const kept = [...new Set(entries)];
  // `*` already sends nothing through a proxy.
  const added = kept.includes("*") ? [] : LOOPBACK_NO_PROXY.filter((name) => !kept.includes(name));
  const list = [...kept, ...added].join(",");
  if (env.NO_PROXY !== list || env.no_proxy !== list) {
    env.NO_PROXY = list;
    env.no_proxy = list;
  }
  if (on) {
    if (typeof setGlobalProxyFromEnv === "function") setGlobalProxyFromEnv(env);
    else {
      http.globalAgent = new http.Agent({ ...agentDefaults(http.globalAgent), proxyEnv: { ...env } });
      https.globalAgent = new https.Agent({ ...agentDefaults(https.globalAgent), proxyEnv: { ...env } });
    }
  }
  return added;
}

/** What a replaced global agent kept (Node's defaults: keep-alive on since Node 19). */
const agentDefaults = (agent) => ({ keepAlive: agent?.keepAlive ?? true, ...(agent?.options?.timeout === undefined ? {} : { timeout: agent.options.timeout }) });
