// The offline safety suites run against listeners on this machine only, so the caller's proxy
// settings have nothing to do with what they check. With Node's own proxy switch on
// (NODE_USE_ENV_PROXY=1 or --use-env-proxy) and a proxy set but no loopback in NO_PROXY, Node routes
// the suites' own probes to that proxy: a request with its own Host header then throws
// ERR_INVALID_ARG_VALUE before it is sent, and a check had nothing to judge. Node reads the switch
// once at start (http.setGlobalProxyFromEnv({}) does not turn it off again: measured on Node 26), so
// a suite started that way runs itself again without them, once.
import { spawnSync } from "node:child_process";
import * as os from "node:os";

/** The variables that send a Node, curl or agent request through a proxy. */
export const CALLER_PROXY_VARS = Object.freeze(["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy", "NODE_USE_ENV_PROXY"]);
const PROXY_FLAG = /^--use-env-proxy(?:=.*)?$/u;
/** Set on the second run: it never runs itself again, whatever its env says (no chain of reruns). */
export const RERUN_MARK = "OPEN_BOTS_CALLER_PROXY_RERUN";

/** What of the caller's proxy settings a process has: the variable names set, and Node flags in NODE_OPTIONS or execArgv. */
export function callerProxySettings(env = process.env, execArgv = process.execArgv) {
  const names = CALLER_PROXY_VARS.filter((name) => typeof env[name] === "string");
  const nodeOptions = String(env.NODE_OPTIONS ?? "").split(/\s+/u).some((part) => PROXY_FLAG.test(part));
  const flag = execArgv.some((part) => PROXY_FLAG.test(part));
  return { names, nodeOptions, flag, any: names.length > 0 || nodeOptions || flag };
}

/** `env` without the caller's proxy settings (NODE_OPTIONS keeps every other option). */
export function withoutCallerProxy(env = process.env) {
  const out = { ...env };
  for (const name of CALLER_PROXY_VARS) delete out[name];
  if (typeof out.NODE_OPTIONS === "string") {
    const rest = out.NODE_OPTIONS.split(/\s+/u).filter((part) => part !== "" && !PROXY_FLAG.test(part)).join(" ");
    if (rest === "") delete out.NODE_OPTIONS;
    else out.NODE_OPTIONS = rest;
  }
  return out;
}

/** The header line that says which settings a suite dropped, or null when there were none. */
export function callerProxyLine(settings) {
  if (!settings.any) return null;
  const what = [...settings.names, ...(settings.nodeOptions ? ["--use-env-proxy in NODE_OPTIONS"] : []), ...(settings.flag ? ["--use-env-proxy"] : [])];
  return `your shell's proxy settings are not used by this suite (it only reaches listeners on this machine): removed ${what.join(", ")}`;
}

/**
 * Run this script again without the caller's proxy settings, when it has any: says so first (on
 * `say`), waits for the second run and returns its exit code for the caller to exit with. Returns
 * null when there is nothing to remove (the second run itself always gets null).
 */
export function rerunWithoutCallerProxy({ env = process.env, execArgv = process.execArgv, argv = process.argv, execPath = process.execPath, say = (line) => process.stderr.write(`[openbots] ${line}\n`), run = spawnSync } = {}) {
  const settings = callerProxySettings(env, execArgv);
  if (!settings.any) return null;
  if (env[RERUN_MARK] === "1") {
    say(`still set after the rerun, so this run may route its own probes to your proxy: ${callerProxyLine(settings)}`);
    return null;
  }
  say(callerProxyLine(settings));
  const result = run(execPath, [...execArgv.filter((part) => !PROXY_FLAG.test(part)), ...argv.slice(1)], { stdio: "inherit", env: { ...withoutCallerProxy(env), [RERUN_MARK]: "1" } });
  if (result.error) {
    say(`could not run the suite again without them: ${result.error.message}`);
    return 2;
  }
  if (typeof result.status === "number") return result.status;
  return result.signal ? 128 + (os.constants.signals[result.signal] ?? 0) : 1;
}
