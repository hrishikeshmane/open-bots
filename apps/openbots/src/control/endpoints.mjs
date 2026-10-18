// Where this launcher's T3 server and control API listen, recorded by `openbots start`
// (prepareControl) in <state>/control/endpoints.json, so code that runs without the launcher's
// flags (ensure from any route, executor setup, QA scripts) can still name them:
//   - the bots settings pin remote MCP servers by URL while connectors are installed, and
//     T3 registers its own `t3-code` server as http at `<t3>/mcp` (its McpSessionRegistry:
//     `http://<bound host>:<port>/mcp`; the launcher binds 127.0.0.1);
//   - an external Executor must not sit on the T3 server's or the control API's port.
// Missing or unreadable: the defaults (T3 on 4773, the control API on 4779).
import { DEFAULT_CONTROL_PORT } from "./config.mjs";
import { GuardError, readManaged, writeManaged } from "./fsguard.mjs";

export const ENDPOINTS_FILE = "endpoints.json";
export const DEFAULT_T3_PORT = 4773;

const loopbackOrigin = (raw) => {
  try {
    const url = new URL(String(raw));
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
};

const defaults = () => ({ t3: `http://127.0.0.1:${DEFAULT_T3_PORT}`, control: `http://127.0.0.1:${DEFAULT_CONTROL_PORT}`, recorded: false });

/** `{ t3, control, recorded }`: origins (http://127.0.0.1:<port>), the defaults when nothing was recorded. */
export function readEndpoints(paths) {
  let raw;
  try {
    raw = readManaged(paths.controlDir, [ENDPOINTS_FILE], { maxBytes: 4096 });
  } catch (error) {
    if (error instanceof GuardError) return defaults();
    throw error;
  }
  if (raw === null) return defaults();
  try {
    const value = JSON.parse(raw.toString("utf8"));
    const t3 = loopbackOrigin(value?.t3);
    const control = loopbackOrigin(value?.control);
    if (value?.version !== 1 || t3 === null || control === null) return defaults();
    return { t3, control, recorded: true };
  } catch {
    return defaults();
  }
}

export function writeEndpoints(paths, { t3, control }) {
  const value = { version: 1, t3: loopbackOrigin(t3), control: loopbackOrigin(control) };
  if (value.t3 === null || value.control === null) throw new Error("endpoints must be http://127.0.0.1:<port> origins");
  writeManaged(paths.controlDir, [ENDPOINTS_FILE], `${JSON.stringify(value, null, 2)}\n`);
  return value;
}

/** T3's own MCP endpoint for Bot sessions (the `t3-code` server). */
export const t3McpUrl = (endpoints) => `${endpoints.t3}/mcp`;

/**
 * Does `origin` answer as a T3 server? One unauthenticated GET of `/.well-known/t3/environment`
 * (never an MCP initialize): `{ origin, ok, detail, at }`. The bots settings pin `t3-code` to this
 * origin, so a T3 elsewhere would lose it in every Bot session.
 */
export async function probeT3(origin, { timeoutMs = 1500, fetchImpl = globalThis.fetch } = {}) {
  const at = new Date().toISOString();
  try {
    const response = await fetchImpl(`${origin}/.well-known/t3/environment`, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
    if (!response.ok) return { origin, ok: false, detail: `HTTP ${response.status}`, at };
    const body = await response.json().catch(() => null);
    return typeof body?.environmentId === "string" ? { origin, ok: true, detail: null, at } : { origin, ok: false, detail: "it answered, but not as the OpenBots server", at };
  } catch (error) {
    return { origin, ok: false, detail: error?.cause?.code ?? error?.name ?? "unreachable", at };
  }
}

/**
 * `probeT3` until it answers as T3, for at most `deadlineMs` (the launcher starts T3 a moment
 * before its control API, so the first tries are refused while T3 boots): the first good probe,
 * else the last failed one. Stops early when `closed()` (the API shut down).
 */
export async function probeWhenUp(origin, { deadlineMs = 120_000, intervalMs = 1000, closed = () => false, probe = probeT3 } = {}) {
  const end = Date.now() + deadlineMs;
  for (;;) {
    const result = await probe(origin);
    if (result.ok || closed() || Date.now() >= end) return result;
    await new Promise((resolve) => setTimeout(resolve, intervalMs).unref?.());
  }
}

/** The problems the recorded T3 address raises (none when it is recorded and answers as T3). */
export function endpointProblems(endpoints, probe) {
  const problems = [];
  if (!endpoints.recorded) {
    problems.push(
      `The server's address is not recorded (control/endpoints.json, written by \`openbots start\`): the pin for OpenBots tools assumes ${endpoints.t3}; if the server runs elsewhere, Bots lose OpenBots tools while connectors are installed. Restart the launcher.`,
    );
  }
  if (probe && probe.origin === endpoints.t3 && !probe.ok) {
    problems.push(`${endpoints.t3} does not answer as the OpenBots server (${probe.detail}): while connectors are installed, Bots' OpenBots tools are pinned to ${t3McpUrl(endpoints)} and would be blocked. Restart the launcher so it records where the server runs.`);
  }
  return problems;
}

/** Ports nothing else of ours may take: the T3 server's and the control API's (recorded and default). */
export function launcherPorts(paths) {
  const recorded = readEndpoints(paths);
  const port = (origin) => Number(new URL(origin).port);
  return new Set([port(recorded.t3), port(recorded.control), DEFAULT_T3_PORT, DEFAULT_CONTROL_PORT]);
}
