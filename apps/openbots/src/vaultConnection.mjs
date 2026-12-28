// Requests to the managed Executor (the vault for connected apps) that carry its key: each goes out on a
// connection whose other end is the very process the launcher's sidecar started (serverGuard.mjs
// checkedConnection), so a program that took the port while the vault was down gets nothing. Used by
// the launcher (control/executor.mjs) and, the same file, by every Bot's adapter
// (packages/connectors-mcp/src/cli.ts, bundled into it). An external Executor is started by its
// owner, who names its address: nothing here can tell which process that is.
import * as fs from "node:fs";
import * as path from "node:path";

import { freshFetch } from "./control/freshFetch.mjs";
import { isRecorded, lookAt } from "./ownProcess.mjs";
import { ourProcess, readPidFile } from "./pidFile.mjs";
import { checkedConnection, createServerGuard } from "./serverGuard.mjs";

/**
 * The vault's process, from the sidecar's records in `runDir` (<state>/executor/run), as `[pid]` or []: the pid
 * the sidecar recorded, while that very process has it. A sidecar from before it recorded a start
 * (it outlives an update) still runs, and is the process's parent.
 */
export function vaultPids(runDir) {
  let state;
  try {
    state = JSON.parse(fs.readFileSync(path.join(runDir, "state.json"), "utf8"));
  } catch {
    return [];
  }
  const vault = lookAt(state?.childPid);
  if (vault === null) return [];
  if (typeof state.childStarted === "string") return isRecorded(vault, state.childStarted) ? [vault.pid] : [];
  const sidecar = ourProcess(readPidFile(path.join(runDir, "sidecar.pid")), path.join(runDir, "sidecar.json"));
  return sidecar !== null && vault.ppid === sidecar.pid ? [vault.pid] : [];
}

/** Where the managed vault keeps its key: `<state>/executor/secrets/api.key` (control/executor.mjs executorDirs). */
const MANAGED_KEY = path.join("executor", "secrets", "api.key");

/**
 * Whether the key in `keyFile` is for a vault the launcher runs. Any other file is an external one's. The
 * managed key's own place is too when the owner set up an external Executor with that very key: only the
 * launcher's record of it (<state>/control/executor.json, this address) says so, and without it the
 * vault counts as managed, so its process must be known.
 */
export function isManagedVault(keyFile, url) {
  const file = path.resolve(keyFile);
  if (!file.endsWith(`${path.sep}${MANAGED_KEY}`)) return false;
  try {
    const config = JSON.parse(fs.readFileSync(path.join(file.slice(0, -MANAGED_KEY.length), "control", "executor.json"), "utf8"));
    return !(config?.mode === "external" && new URL(config.url).origin === new URL(url).origin);
  } catch {
    return true;
  }
}

/**
 * `fetch` for the managed vault whose key is in `keyFile`: its answers and failures are fetch's own (a
 * redirect fails, an abort gives its reason). `stream`: the body as it comes.
 */
export function vaultFetch(keyFile) {
  const runDir = path.join(path.dirname(path.dirname(path.resolve(keyFile))), "run");
  return async (url, { signal, ...init } = {}) => {
    const port = Number(new URL(url).port);
    // Looked up once for this connection: a vault that ends meanwhile is refused, never replaced.
    const pids = vaultPids(runDir);
    signal?.throwIfAborted();
    const aborted = new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
    const answer = freshFetch(url, { ...init, ...(signal ? { signal } : {}), createConnection: checkedConnection(createServerGuard({ port, pids: () => pids })) });
    const response = await (signal ? Promise.race([answer, aborted]) : answer);
    if (response.status >= 300 && response.status < 400) throw new TypeError("the vault answered with a redirect");
    return response;
  };
}
