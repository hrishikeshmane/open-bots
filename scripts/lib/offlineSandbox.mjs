// What verify:bots-offline checks against on each platform's sandbox (scripts/test/offlineSandbox.test.mjs).
// Linux: Claude Code's bubblewrap and socat (the launcher's tools dir, or the AppArmor step's root
// folder, first on PATH: offlineSandboxTools). macOS: Apple's
// Seatbelt (`sandbox-exec`, built in: nothing to install or put on PATH). Every value for "linux"
// is what the script used before it knew about macOS, but for (n)'s listener (listenerHosts).
import * as fs from "node:fs";
import * as http from "node:http";

import { checkRootToolsDir, checkToolsBin, ROOT_TOOLS_DIR } from "../../apps/openbots/src/control/sandbox.mjs";

/**
 * The bubblewrap and socat a Linux run's sandboxed checks use, taken by the launcher's own trust
 * checks and nothing else (sandbox.mjs): `toolsBin` when checkToolsBin accepts it, and the AppArmor
 * step's root-owned folder (ROOT_TOOLS_DIR; on Ubuntu 23.10+ the only bwrap AppArmor lets set up a
 * sandbox) when checkRootToolsDir accepts it, which botsPath then puts first on the Bots' PATH.
 * `rootTools`: `{ dir, ...checkRootToolsDir options }` (pass the same to botsPath), null for none.
 * `{ toolsBin, rootDir, available, problems, rootTools }`: `available` when either was accepted;
 * `problems` says why each one that exists was not.
 */
export function offlineSandboxTools(toolsBin, { rootTools = { dir: ROOT_TOOLS_DIR } } = {}) {
  const root = rootTools === null ? { dir: null, problems: [] } : checkRootToolsDir(rootTools.dir, rootTools);
  const tools = checkToolsBin(toolsBin);
  return { toolsBin: tools.dir, rootDir: root.dir, available: root.dir !== null || tools.dir !== null, problems: [...root.problems, ...tools.problems], rootTools };
}

/** The sandbox the sandboxed checks run under: "bwrap" (Linux), "seatbelt" (macOS), or null. */
export function sandboxKind(platform) {
  return platform === "linux" ? "bwrap" : platform === "darwin" ? "seatbelt" : null;
}

/**
 * The words a sandboxed command prints when the SANDBOX refused its write (not a permission rule):
 * bubblewrap's read-only bind mounts ("Read-only file system", "Permission denied"); Seatbelt's
 * EPERM ("Operation not permitted", python's PermissionError [Errno 1]).
 */
export function sandboxRefusal(platform) {
  return sandboxKind(platform) === "seatbelt" ? /Read-only file system|Permission denied|Operation not permitted/ : /Read-only file system|Permission denied/;
}

/**
 * Where (n)'s listener binds: loopback only, on one port. 127.0.0.1 and ::1 everywhere; the checks
 * aim at this machine by its loopback names and at 0.0.0.0 and [::], which the system routes to
 * loopback, so a loopback listener hears every one of them. Linux adds 127.0.0.2, the control of
 * the proxy check (an allowed loopback address that is not denied must get through); every
 * 127.x.y.z is loopback there, and macOS's lo0 has only 127.0.0.1. It used to bind "::" on Linux
 * (every address): for as long as a run lasted, an open port anyone on the network could reach, on
 * a developer's own computer, for nothing the checks need.
 */
export function listenerHosts(platform) {
  return sandboxKind(platform) === "bwrap" ? ["127.0.0.1", "::1", "127.0.0.2"] : ["127.0.0.1", "::1"];
}

/**
 * `--ports <from>-<to>`: the ports this run's own listeners take, in order, or null (unset: each
 * takes a free port of the system's choice, port 0, as before). Throws on a malformed range.
 */
export function parsePortRange(text) {
  if (text === undefined || text === null || text === "") return null;
  const match = /^(\d{1,5})-(\d{1,5})$/.exec(String(text));
  const from = match ? Number(match[1]) : NaN;
  const to = match ? Number(match[2]) : NaN;
  if (!match || from < 1024 || to > 65535 || from > to) throw new Error(`--ports takes <from>-<to> (1024-65535, from <= to), not ${JSON.stringify(text)}`);
  return { from, to };
}

/** A port picker over `range` (parsePortRange): each call the next port, 0 without a range; throws past its end. */
export function portPicker(range) {
  let next = range?.from ?? 0;
  return () => {
    if (range === null || range === undefined) return 0;
    if (next > range.to) throw new Error(`--ports ${range.from}-${range.to} has no port left for another listener`);
    return next++;
  };
}

/**
 * The summary line: how many checks ran, passed and failed, how many were not applicable on this
 * platform (each printed with its reason, never counted as a pass) and how many were skipped (a
 * missing prerequisite). It starts as it always did ("P/R checks passed").
 */
export function summaryLine({ ran, failed, notApplicable = 0, skipped = 0, calls }) {
  const passed = ran - failed;
  return `${passed}/${ran} checks passed (ran ${ran}: ${passed} passed, ${failed} failed; not applicable ${notApplicable}; skipped ${skipped}); only the local stub API was called (${calls} requests, no model)`;
}

/**
 * A suite's exit code: 1 when a check failed, 2 when none failed but some were skipped (a missing
 * prerequisite: the run proves less than a full one, so it is not a pass), 0 only when every check
 * ran and passed. Not applicable (a rule of the platform, said with its reason) is not a skip.
 */
export function suiteExit({ failed, skipped = 0 }) {
  if (failed > 0) return 1;
  return skipped > 0 ? 2 : 0;
}

/**
 * Claude's own word, in its debug log, that it does not load skills from a `.claude/skills` below
 * the folder it started in (seen on 2.1.335 and 2.1.346 once a session reads a file in a
 * subfolder): "Skills in .claude/skills folders below the folder Claude Code started in or was
 * moved to with /cd will not load until Claude Code restarts, even if the Bash sandbox is turned
 * off, because sandboxed commands can write to those folders." 2.1.296 and 2.1.312 loaded them.
 */
export function refusesNestedSkills(debugLog) {
  return /\[skills\] Skills in \.claude\/skills folders below the folder Claude Code started in\b[^\n]* will not load\b/.test(String(debugLog ?? ""));
}

/** `file` is `dir` or inside it (`sep`: the path separator). */
export function inOrAt(file, dir, sep = "/") {
  return file === dir || file.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`);
}

/**
 * The read denies Claude's sandbox applied of its own in a session run with SRT_DEBUG=1: every path
 * its Linux sandbox names in a read-deny debug line ("Skipping read deny already hidden by a
 * denyRead tmpfs: <path>", "Read deny path mounts nothing ...: <path>"), less the session settings'
 * own `sandbox.filesystem.denyRead` entries. (Claude 2.1.345 and later hide some credential folders
 * of the session's $HOME this way, e.g. `.config/gcloud` and `.azure`.)
 */
export function claudeOwnReadDenies(output, settings) {
  const trim = (entry) => String(entry).replace(/(.)\/+$/, "$1");
  const ours = new Set((settings?.sandbox?.filesystem?.denyRead ?? []).map(trim));
  const named = new Set();
  for (const match of String(output ?? "").matchAll(/\[Sandbox Linux\] [^\n[]*?[Rr]ead deny[^\n[:]*: (\/[^\s[]+)/g)) named.add(trim(match[1]));
  return [...named].filter((entry) => !ours.has(entry));
}

/**
 * (n)'s question to the sandbox's own proxy, asked from outside: GET `http://<host>:<targetPort>/`
 * through `proxy` (its URL carries the session's credentials) at `port` on localhost. Resolves to
 * `{ status, text }`, never rejects: a request that fails, or throws before it is sent (Node's env
 * proxy refuses a Host header that is not the request's authority: ERR_INVALID_ARG_VALUE), is
 * `status: 0` with what happened, so the check says why instead of reporting nothing.
 */
export function proxyProbe(proxy, port, host, targetPort, { request = http.request, timeout = 8000 } = {}) {
  return new Promise((resolve) => {
    const done = (answer) => resolve(answer);
    try {
      const auth = Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64");
      const outgoing = request(
        { host: "localhost", port, method: "GET", path: `http://${host}:${targetPort}/`, headers: { host: `${host}:${targetPort}`, "proxy-authorization": `Basic ${auth}` }, timeout },
        (response) => {
          let text = "";
          response.setEncoding("utf8").on("data", (chunk) => (text += chunk));
          response.on("end", () => done({ status: response.statusCode, text: text.trim().slice(0, 60) }));
        },
      );
      outgoing.on("timeout", () => outgoing.destroy(new Error("timeout")));
      outgoing.on("error", (error) => done({ status: 0, text: error.message }));
      outgoing.end();
    } catch (error) {
      done({ status: 0, text: `the probe could not be sent: ${error?.code ? `${error.code} ` : ""}${error?.message ?? String(error)}` });
    }
  });
}

/**
 * Why a suite session's `settings` can't be used, or null: `null` (a session with its own config
 * dir: no settings of ours) or a plain object. Anything else (above all `undefined`, a forgotten
 * argument) would be written as text Claude ignores, and the session would run with no sandbox
 * and no denies: the check would pass or fail for the wrong reason.
 */
export function sessionSettingsProblem(settings) {
  if (settings === null) return null;
  if (settings === undefined) return "a session needs its settings: pass the generated ones, or null for a session with its own config dir";
  const proto = typeof settings === "object" && !Array.isArray(settings) ? Object.getPrototypeOf(settings) : undefined;
  if (proto !== Object.prototype && proto !== null) return `a session's settings must be a plain object (got ${Array.isArray(settings) ? "an array" : typeof settings})`;
  return null;
}

/**
 * Writes a session's settings file and reads it back: throws when `settings` can't be used
 * (sessionSettingsProblem) or the file doesn't hold the JSON meant (a cut write, a stray writer),
 * so no session starts on a file Claude would ignore. `null` writes nothing.
 */
export function writeSessionSettings(file, settings, { write = (where, text) => fs.writeFileSync(where, text, { mode: 0o600 }), read = (where) => fs.readFileSync(where, "utf8") } = {}) {
  const problem = sessionSettingsProblem(settings);
  if (problem !== null) throw new Error(problem);
  if (settings === null) return;
  const text = `${JSON.stringify(settings, null, 2)}\n`;
  write(file, text);
  let back;
  try {
    back = JSON.stringify(JSON.parse(read(file)), null, 2);
  } catch (error) {
    throw new Error(`the session's settings file ${file} is not JSON after writing it (${error.message}): no session starts on it`);
  }
  if (`${back}\n` !== text) throw new Error(`the session's settings file ${file} is not the JSON written: no session starts on it`);
}

/** The line a sandbox witness prints (sandboxWitness): kept out of the tool results a check reads. */
export const SANDBOX_WITNESS = "OPEN-BOTS-SANDBOX-WITNESS";

/**
 * A Bash call added last to a session meant to be sandboxed, and what it proves: it writes `file`
 * (a path no sandboxed shell may write: the suite's control dir). Under the sandbox
 * the write is refused and the file never appears; without one it does. `ran(exists)`: null when
 * the sandbox was on, else the reason the check fails.
 */
export function sandboxWitness(file) {
  return {
    tool: { name: "Bash", input: { command: `touch '${file}' 2>/dev/null; echo ${SANDBOX_WITNESS}-$?`, description: "sandbox witness" } },
    problem: (exists, output) => (exists ? `ran without a sandbox: its witness wrote ${file}` : new RegExp(`${SANDBOX_WITNESS}-[1-9]`).test(output) ? null : "its sandbox witness never answered, so whether a sandbox was on is unknown"),
  };
}
