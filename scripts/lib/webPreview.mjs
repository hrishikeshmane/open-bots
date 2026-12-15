// This checkout's built bot-web on a browser script's --web-port, whoever runs the script: e2e-all
// serves it first (`serve: "preview"`), a person in their own shell may not have. Without it the
// script's pairing link opens on nothing and the run reads as "timed out waiting for app-shell"
// plus every check after it (follow-ups-3: six checks of env-pointers-e2e, measured).
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { withoutCallerProxy } from "./callerProxy.mjs";

/** The build id `vp build` stamped in apps/bot-web/dist/openbots-build.json, or null when not built. */
export function builtWebId(repo) {
  try {
    const id = JSON.parse(fs.readFileSync(path.join(repo, "apps/bot-web/dist/openbots-build.json"), "utf8")).buildId;
    return typeof id === "string" && id !== "" ? id : null;
  } catch {
    return null;
  }
}

/**
 * What answers on `webUrl`: `{ kind: "ours" }` when its /openbots.json names `buildId`,
 * `{ kind: "other", detail }` when something else answers, `{ kind: "none" }` when nothing does.
 */
export async function webOnPort(webUrl, buildId, { fetchImpl = fetch, timeoutMs = 5_000 } = {}) {
  let response;
  try {
    response = await fetchImpl(`${webUrl}/openbots.json`, { signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return { kind: "none" };
  }
  let body = null;
  try {
    body = await response.json();
  } catch {
    // not JSON: not bot-web
  }
  if (response.ok && body !== null && body.buildId === buildId) return { kind: "ours" };
  return { kind: "other", detail: `HTTP ${response.status}, build ${body?.buildId ?? "none"}` };
}

/**
 * The preview's environment: the caller's minus its `OPEN_BOTS_*` and proxy settings, plus this
 * run's ports (vite.config.ts reads the web port, the server it suggests and the launcher API).
 */
export function previewEnv(base, { webPort, t3Url, controlPort }) {
  const env = withoutCallerProxy(base);
  for (const name of Object.keys(env)) if (name.startsWith("OPEN_BOTS_")) delete env[name];
  return { ...env, OPEN_BOTS_WEB_PORT: String(webPort), OPEN_BOTS_DEFAULT_SERVER_URL: t3Url, OPEN_BOTS_CONTROL_PORT: String(controlPort) };
}

/** Stops `pid` and everything under it, deepest first, one PID at a time. */
export function stopTree(pid) {
  let table = "";
  try {
    table = execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" });
  } catch {
    // no listing: stop the child alone
  }
  const children = new Map();
  for (const line of table.split("\n")) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    if (Number.isInteger(child) && Number.isInteger(parent)) children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const order = [];
  const walk = (id) => {
    for (const child of children.get(id) ?? []) walk(child);
    order.push(id);
  };
  walk(pid);
  for (const id of order) {
    try {
      process.kill(id, "SIGTERM");
    } catch {
      // gone already
    }
  }
}

/**
 * Makes `http://127.0.0.1:<webPort>` serve this checkout's built bot-web: kept when it already does,
 * else started (`vp preview --bypass-lock`, previewEnv) and waited for. Refused, with the reason,
 * when bot-web isn't built or something else holds the port. Returns
 * `{ ok: true, started, stop }` (`stop` ends only what this call started) or `{ ok: false, reason }`.
 */
export async function ensureWebPreview({ repo, webPort, t3Url, controlPort, base = process.env, logFile, waitMs = 180_000 }) {
  const buildId = builtWebId(repo);
  if (buildId === null) return { ok: false, reason: "bot-web isn't built in this checkout: run `node scripts/ws.mjs build @open-bots/bot-web` first" };
  const url = `http://127.0.0.1:${webPort}`;
  const found = await webOnPort(url, buildId);
  if (found.kind === "ours") return { ok: true, started: false, stop: () => {} };
  if (found.kind === "other") return { ok: false, reason: `${url} answers, but not with this checkout's bot-web build ${buildId} (${found.detail}): stop that server, rebuild, or pick another --web-port` };
  const log = fs.openSync(logFile, "a");
  const child = spawn(process.execPath, [path.join(repo, "scripts/ws.mjs"), "preview", "@open-bots/bot-web", "--", "--bypass-lock"], { cwd: repo, env: previewEnv(base, { webPort, t3Url, controlPort }), stdio: ["ignore", log, log] });
  fs.closeSync(log);
  let exited = null;
  child.on("exit", (code, signal) => {
    exited = signal ?? code;
  });
  const stop = () => {
    if (exited === null && child.pid !== undefined) stopTree(child.pid);
  };
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline && exited === null) {
    if ((await webOnPort(url, buildId)).kind === "ours") return { ok: true, started: true, stop };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  stop();
  const tail = fs.readFileSync(logFile, "utf8").trim().split("\n").slice(-3).join(" | ");
  return { ok: false, reason: `bot-web's preview did not serve ${url} (${exited === null ? `not up in ${waitMs / 1000} s` : `exited ${exited}`}): ${tail}` };
}
