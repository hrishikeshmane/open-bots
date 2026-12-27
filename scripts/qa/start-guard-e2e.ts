#!/usr/bin/env node
// What `openbots start` and a running OpenBots do when something else wants the same place, on REAL
// servers (this checkout's launcher in dev: the pinned server, the fake agent, no model call), each
// in a scratch state of its own, with a scratch HOME and its own two ports. test/serverGuard.test.mjs,
// test/lock.test.mjs and test/cli.test.mjs hold the parts; this holds that `start` and the workers use them.
//
//   mid-start  another program takes the server's port after the start's port checks passed, and
//              answers as a server would: the start fails and names it, everything it began is
//              stopped, no ports are recorded, and that program got no credential (an older launcher's
//              server log is removed too);
//   running    the server is killed and another program takes its port: no worker sends it a bearer,
//              a ticket or an upgrade, the launcher's session is withdrawn, and once the port is free
//              the server comes back with a new session;
//   gone       the server is killed, and another program takes its port and leaves again before anyone
//              looks: the session the launcher had is refused from the restarted server's first answer
//              on, however it was let out (this script reads it from the launcher's own file);
//   working    the server is killed while the launcher uses a short session of its own (it writes the
//              Bots' providers): that session is revoked too, and the log says no failure;
//   restart    the server ends by itself, killed and stopped: the launcher writes these lines and no other;
//   race       six `start`s at once on a fresh state leave one supervisor, and all six say it is up.
//
//   node scripts/qa/start-guard-e2e.ts [--t3-port 4981 --control-port 4982] [--only mid-start,running,gone,working,restart,race] [--keep]
//
// It signals only what it started, by a pid it captured: its own children, the supervisors it saw
// its own `start`s spawn, and the server its own state records; `openbots stop` does the rest.
// Linux only (/proc).
import "../lib/privateHome.mjs";

import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { QUIET_WAIT_MS } from "../../apps/openbots/src/limits/sessionRevoker.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { removeState } from "./removeState.mjs";
import { realHome } from "../lib/ownHome.mjs";
import { ownFolder, ownProcess, signalEach, type Seen } from "../lib/ownProcesses.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4981" },
    "control-port": { type: "string", default: "4982" },
    only: { type: "string", default: "mid-start,running,gone,working,restart,race" },
    keep: { type: "boolean", default: false },
  },
});
const t3Port = Number(values["t3-port"]);
const controlPort = Number(values["control-port"]);
for (const port of [t3Port, controlPort]) {
  if (!Number.isInteger(port) || [3773, 3774, 4773, 4779, 5174].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}
const CASES = ["mid-start", "running", "gone", "working", "restart", "race"];
const only = values.only.split(",");
for (const name of only) if (!CASES.includes(name)) throw new Error(`no case named ${name} (${CASES.join(", ")})`);

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 1500)}`}`);
};
async function until<T>(what: string, read: () => T | null | false | Promise<T | null | false>, ms: number): Promise<T> {
  for (const deadline = Date.now() + ms; ; await sleep(50)) {
    const value = await read();
    if (value !== null && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
  }
}
const readText = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
};
function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}
const portFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false)).listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });

if (!fs.existsSync("/proc/self/cmdline")) {
  say("SKIP this check reads /proc: Linux only");
  process.exit(2);
}
for (const port of [t3Port, controlPort]) {
  if (!(await portFree(port))) {
    say(`FAIL port ${port} is in use: pick others (--t3-port, --control-port)`);
    process.exit(1);
  }
}

// ---- the scratch machine ------------------------------------------------------------------------------
const root = ownFolder(path.join(os.tmpdir(), "start-guard-"));
const home = path.join(root, "home");
const tmp = path.join(root, "tmp");
for (const dir of [home, tmp]) fs.mkdirSync(dir);
// Stand-ins first on PATH: what the server probes at start (`codex --version`) never reaches the host's own.
const standIns = path.join(root, "stand-ins");
fs.mkdirSync(standIns);
for (const [name, version] of [["claude", "2.1.296 (Claude Code)"], ["codex", "codex-cli 0.200.0"]] as const) {
  fs.writeFileSync(path.join(standIns, name), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo ${JSON.stringify(version)}; exit 0; fi\nexit 1\n`, { mode: 0o755 });
}
// The compat glibc and patchelf the dev state already has (read only): the launcher would look for them under the scratch HOME.
const realLayout = resolveLayout({ dev: true, home: realHome() });
const glibc = path.join(realLayout.compatDir, "glibc-bookworm-x64");
const patchelfDir = fs.existsSync(realLayout.toolsDir) ? fs.readdirSync(realLayout.toolsDir).find((name) => name.startsWith("patchelf-")) : undefined;
const patchelf = patchelfDir === undefined ? null : path.join(realLayout.toolsDir, patchelfDir, "bin", "patchelf");
const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("OPEN_BOTS_") && name !== "CLAUDE_CONFIG_DIR" && name !== "CODEX_HOME"));
const envFor = (state: string): NodeJS.ProcessEnv => ({
  ...inherited,
  PATH: `${standIns}:${process.env.PATH ?? "/usr/bin:/bin"}`,
  HOME: home,
  // A server killed mid-run leaves its temp folders: they go with the scratch.
  TMPDIR: tmp,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: state,
  OPEN_BOTS_CACHE_DIR: cacheDir(),
  ...(fs.existsSync(path.join(glibc, "ld-linux-x86-64.so.2")) ? { OPEN_BOTS_GLIBC_DIR: glibc } : {}),
  ...(patchelf !== null && fs.existsSync(patchelf) ? { OPEN_BOTS_PATCHELF: patchelf } : {}),
});
const PORTS = ["--port", String(t3Port), "--control-port", String(controlPort)];

const children = new Set<ChildProcess>();
function started(child: ChildProcess): ChildProcess {
  children.add(child);
  child.once("exit", () => children.delete(child));
  return child;
}
/** Runs the launcher to its end; `code` is null when it was stopped at `timeoutMs`. */
const openbots = (state: string, args: ReadonlyArray<string>, timeoutMs = 300_000) =>
  new Promise<{ readonly code: number | null; readonly out: string; readonly err: string }>((resolve) => {
    const child = started(spawn(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { env: envFor(state), cwd: root, stdio: ["ignore", "pipe", "pipe"] }));
    let out = "";
    let err = "";
    child.stdout?.on("data", (chunk) => (out += String(chunk)));
    child.stderr?.on("data", (chunk) => (err += String(chunk)));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    // The supervisor outlives the `start` that spawned it, so its pid is noted while that is its parent.
    const look = setInterval(() => {
      for (const pid of readText(`/proc/${child.pid}/task/${child.pid}/children`).split(" ").filter(Boolean).map(Number)) {
        const seen = isSupervisorOf(state, pid) ? ownProcess(root, pid) : null;
        if (seen !== null) spawned.set(state, (spawned.get(state) ?? new Map()).set(pid, seen));
      }
    }, 25);
    child.once("close", (code) => {
      clearTimeout(timer);
      clearInterval(look);
      resolve({ code, out, err });
    });
  });

/** Whether `pid` is a supervisor of `state`: its command line names that state's supervisor.json, a path only this run has. */
const isSupervisorOf = (state: string, pid: number): boolean => commandOf(pid).includes(path.join(state, "run", "supervisor.json"));
const commandOf = (pid: number): ReadonlyArray<string> => readText(`/proc/${pid}/cmdline`).split("\0");
/** The supervisors each state's own `start`s spawned, seen as their children while they ran (`openbots`). */
const spawned = new Map<string, Map<number, Seen>>();
/** The supervisors running for `state`, whoever started them: to count, never to signal. */
const supervisorsOf = (state: string): ReadonlyArray<number> => fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number).filter((pid) => isSupervisorOf(state, pid));
/** The server `state` recorded, when that pid still runs on this state's own folder. */
const serverOf = (state: string): Seen | null => {
  const pid = readJson<{ readonly t3Pid?: number | null }>(path.join(state, "run", "state.json"))?.t3Pid ?? null;
  return pid !== null && commandOf(pid).some((arg) => arg.startsWith(`${state}/`)) ? ownProcess(root, pid) : null;
};

/**
 * Another program that wants the server's port, in a process of its own: once told to `take`, it
 * listens (retrying while the port is busy), answers the server's descriptor as a server would, and
 * logs every request with whether it carried a credential.
 */
const SQUATTER = `
const fs = require("node:fs");
const http = require("node:http");
const [port, log] = process.argv.slice(2);
const record = (request, upgrade) => fs.appendFileSync(log, JSON.stringify({ method: request.method, url: request.url, upgrade, credential: Boolean(request.headers.authorization || request.headers.cookie || /token|ticket/i.test(request.url)) }) + "\\n");
const server = http.createServer((request, response) => {
  record(request, false);
  const known = request.url.startsWith("/.well-known/t3/environment");
  response.writeHead(known ? 200 : 404, { "content-type": "application/json" });
  response.end(known ? JSON.stringify({ environmentId: "squatter", serverVersion: "0.0.0" }) : "{}");
});
server.on("upgrade", (request, socket) => (record(request, true), socket.destroy()));
const take = () => server.listen(Number(port), "127.0.0.1");
server.once("listening", () => process.send("listening"));
server.on("error", () => setTimeout(take, 2));
process.once("message", take);
process.send("ready");
`;
type Asked = { readonly method: string; readonly url: string; readonly upgrade: boolean; readonly credential: boolean };
async function squatter(dir: string) {
  const script = path.join(dir, "squatter.cjs");
  const log = path.join(dir, "squatter.jsonl");
  fs.writeFileSync(script, SQUATTER);
  fs.writeFileSync(log, "");
  const child = started(spawn(process.execPath, [script, String(t3Port), log], { stdio: ["ignore", "ignore", "inherit", "ipc"] }));
  const said: Array<unknown> = [];
  child.on("message", (message) => said.push(message));
  await until("the other program to start", () => said.includes("ready"), 20_000);
  const asked = () => readText(log).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Asked);
  return {
    pid: child.pid,
    take: () => void child.send("take"),
    listening: () => until("the other program to get the port", () => said.includes("listening"), 60_000),
    asked,
    /** What it must never get: a credential, an upgrade, or anything but a read. */
    leaked: () => asked().filter((entry) => entry.credential || entry.upgrade || entry.method !== "GET"),
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const gone = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGKILL");
      await gone;
    },
  };
}

/** Stops `state`'s OpenBots, then any supervisor its starts spawned that `stop` doesn't know (a lost race's). */
async function stopState(state: string): Promise<void> {
  const known = [...(spawned.get(state)?.values() ?? [])];
  await openbots(state, ["stop", ...PORTS], 90_000);
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    if (signalEach(known, signal).length > 0) await sleep(10_000);
  }
  const others = supervisorsOf(state);
  if (others.length > 0) throw new Error(`supervisors of ${state} this run never saw start are left running: ${others.join(", ")}`);
  await until("both ports to be free again", async () => (await portFree(t3Port)) && (await portFree(controlPort)), 30_000);
}

async function midStart(state: string, dir: string): Promise<void> {
  const other = await squatter(dir);
  // An older launcher's server log beside the current one: server logs hold secrets, so a start removes it.
  const logs = path.join(state, "logs");
  fs.mkdirSync(logs, { recursive: true, mode: 0o700 });
  for (const name of ["t3.log", "server.log"]) fs.writeFileSync(path.join(logs, name), "");
  try {
    const run = openbots(state, ["start", "--no-web", ...PORTS]);
    // The start's own port checks have passed once it wrote the supervisor's config.
    await until("the supervisor's config", () => fs.existsSync(path.join(state, "run", "supervisor.json")), 240_000);
    const began = Date.now();
    other.take();
    await other.listening();
    const result = await run;
    check("mid-start: the start fails", result.code === 1, result);
    check("mid-start: it says the port was taken while it started, and by which program", result.err.includes(`Port ${t3Port} (the server; pid ${other.pid}, node squatter.cjs) was taken by another program while OpenBots started. Everything this start began is stopped.`), result.err);
    check("mid-start: it never says OpenBots is up", !/is up|pairing code|open: /.test(result.out), result.out);
    check("mid-start: well before the start's own time limit", Date.now() - began < 60_000, `${Date.now() - began} ms`);
    check("mid-start: no supervisor is left", supervisorsOf(state).length === 0, supervisorsOf(state));
    check("mid-start: the launcher API's port is free again", await portFree(controlPort));
    check("mid-start: a first start that failed records no ports", !fs.existsSync(path.join(state, "run", "ports.json")));
    check("mid-start: an older launcher's server log is gone", !fs.existsSync(path.join(logs, "t3.log")));
    check("mid-start: the other program got no credential", other.leaked().length === 0, other.leaked());
  } finally {
    await other.stop();
  }
}

async function whileRunning(state: string, dir: string): Promise<void> {
  const other = await squatter(dir);
  const session = () => readJson<{ readonly sessionId?: string }>(path.join(state, "run", "launcher-t3-session.json"))?.sessionId ?? null;
  const log = () => readText(path.join(state, "logs", "supervisor.log"));
  try {
    const up = await openbots(state, ["start", "--no-web", ...PORTS]);
    if (up.code !== 0) throw new Error(`OpenBots did not start: ${up.out}${up.err}`);
    // The workers connect with the launcher's session once the server is up.
    const first = await until("the launcher's server session", session, 60_000);
    const server = serverOf(state);
    if (server === null) throw new Error("no server of this state is recorded");
    const before = log().length;
    other.take();
    signalEach([server], "SIGKILL");
    await other.listening();
    // Dropped as the server ended: before any worker looks at the port, so whether or not one did.
    check("running: the session the other program might have seen is withdrawn", await until("the session to be dropped", () => session() !== first, 1_000).catch(() => false));
    // The saved rules' answerer and the handoff worker hold a watch open, so both reconnect meanwhile.
    const refused = (worker: string) => log().slice(before).includes(`${worker}: shell watch failed: nothing sent to the server's port: `);
    for (const worker of ["rules", "handoffs"]) {
      const turnedAway = await until(`the ${worker} worker to be turned away`, () => refused(worker), 60_000).catch(() => false);
      check(`running: the ${worker} worker is turned away before it sends anything`, turnedAway, log().slice(before).slice(-900));
    }
    // Longer than the workers' retries, so each has tried again.
    await sleep(15_000);
    check("running: the other program got no credential, ticket or upgrade", other.leaked().length === 0, other.leaked());
    check("running: the old session is gone", session() !== first);
    // The witness: the log above would have shown a bearer.
    await fetch(`http://127.0.0.1:${t3Port}/witness`, { headers: { authorization: "Bearer made-up" } });
    check("running: (witness) a bearer sent to it is seen", other.leaked().some((entry) => entry.url === "/witness"), other.asked().slice(-5));
    await other.stop();
    const second = await until("a new launcher session", () => { const now = session(); return now !== first && now; }, 90_000).catch(() => null);
    check("running: once the port is free the server is back, with a new session", second !== null && serverOf(state) !== null, { second, server: serverOf(state) });
    const status = await openbots(state, ["status", "--json", ...PORTS], 60_000);
    check("running: status says it is running", (JSON.parse(status.out) as { readonly running?: boolean }).running === true, status);
  } finally {
    await other.stop();
  }
}

async function goneBeforeAnyoneLooks(state: string, dir: string): Promise<void> {
  const other = await squatter(dir);
  const held = () => readJson<{ readonly sessionId?: string; readonly token?: string }>(path.join(state, "run", "launcher-t3-session.json"));
  const log = () => readText(path.join(state, "logs", "supervisor.log"));
  /** Whether the server takes `token`: null while it doesn't answer, or says it is still starting. */
  const takes = async (token: string): Promise<boolean | null> => {
    try {
      const response = await fetch(`http://127.0.0.1:${t3Port}/api/auth/session`, { headers: { authorization: `Bearer ${token}`, connection: "close" }, signal: AbortSignal.timeout(2_000) });
      const text = await response.text();
      return response.status === 503 ? null : response.status === 200 && (JSON.parse(text) as { readonly authenticated?: boolean }).authenticated === true;
    } catch {
      return null;
    }
  };
  try {
    const up = await openbots(state, ["start", "--no-web", ...PORTS]);
    if (up.code !== 0) throw new Error(`OpenBots did not start: ${up.out}${up.err}`);
    const first = await until("the launcher's server session", () => (held()?.token === undefined ? null : held()), 60_000);
    const old = first?.token ?? "";
    check("gone: (witness) the server takes the launcher's session", (await takes(old)) === true);
    const server = serverOf(state);
    if (server === null) throw new Error("no server of this state is recorded");
    const before = log().length;
    other.take();
    signalEach([server], "SIGKILL");
    await other.listening();
    await sleep(300);
    await other.stop();
    const answers: Array<boolean> = [];
    for (const end = Date.now() + 60_000; Date.now() < end && answers.length < 100; await sleep(20)) {
      const answer = await takes(old);
      if (answer !== null) answers.push(answer);
    }
    check("gone: the old session is refused from the server's first answer on", answers.length === 100 && answers.every((taken) => !taken), { answers: answers.length, taken: answers.filter(Boolean).length });
    const next = await until("a new launcher session", () => { const now = held(); return now?.token !== undefined && now.token !== old && now; }, 60_000).catch(() => null);
    check("gone: the launcher goes on with a new one, which the server takes", next !== null && (await takes(next.token ?? "")) === true);
    const said = log().slice(before).split("\n").filter((line) => /could not be revoked|before its old session/.test(line));
    check("gone: the log says nothing about it", said.length === 0, timedSince(state, before));
  } finally {
    await other.stop();
  }
}

/** What the launcher said since `from`, each line without its time and with numbers as N. */
const saidSince = (state: string, from: number): ReadonlyArray<string> =>
  readText(path.join(state, "logs", "supervisor.log")).slice(from).split("\n").filter(Boolean).map((line) => line.replace(/^\[[^\]]+\] (?:supervisor: )?/, "").replace(/\d+/g, "N"));

/** The same lines with their times, for a check that fails. */
const timedSince = (state: string, from: number): ReadonlyArray<string> => readText(path.join(state, "logs", "supervisor.log")).slice(from).split("\n").filter(Boolean).map((line) => line.slice(0, 240));

async function killedAtWork(state: string): Promise<void> {
  // Looked for from before `start` returns: the launcher makes this session once, some seconds after it
  // is up, and a `start` that takes longer would return when it is over.
  const start: { up: Awaited<ReturnType<typeof openbots>> | null; at: number } = { up: null, at: 0 };
  const starting = openbots(state, ["start", "--no-web", ...PORTS]).then((up) => Object.assign(start, { up, at: Date.now() }));
  const failed = () => start.up !== null && start.up.code !== 0;
  const notStarted = () => new Error(`OpenBots did not start: ${start.up?.out}${start.up?.err}`);
  // The run of the server's CLI that makes that session: a child of this state's supervisor.
  const making = () => {
    const supervisor = [...(spawned.get(state)?.keys() ?? [])].at(-1);
    return readText(`/proc/${supervisor}/task/${supervisor}/children`).split(" ").filter(Boolean).map(Number).find((pid) => commandOf(pid).includes("openbots-providers")) ?? null;
  };
  let cli = making();
  for (; cli === null; await sleep(50), cli = making()) {
    if (failed()) throw notStarted();
    if (start.up !== null && Date.now() > start.at + 60_000) throw new Error("timed out waiting for the launcher to make its short session");
  }
  while (fs.existsSync(`/proc/${cli}`)) await sleep(2);
  const from = readText(path.join(state, "logs", "supervisor.log")).length;
  const server = serverOf(state);
  if (server === null) throw new Error("no server of this state is recorded");
  signalEach([server], "SIGKILL");
  await until("the server to start again", () => saidSince(state, from).some((line) => line.startsWith("server started")) || null, 30_000);
  const back = Date.now();
  // Killed before `start` was done, it waits for the server that comes back.
  await starting;
  if (failed()) throw notStarted();
  await sleep(8_000);
  // While the server starts again the launcher tries a revoke at growing intervals, and calls it a
  // failure only after QUIET_WAIT_MS: until then an id still in its file is a wait.
  const toRevoke = path.join(state, "run", "sessions-to-revoke.json");
  while (fs.existsSync(toRevoke) && Date.now() < back + QUIET_WAIT_MS) await sleep(50);
  const said = saidSince(state, from);
  check("working: the log says no failure to revoke", !said.some((line) => /could not be revoked|before its old session/.test(line)), timedSince(state, from));
  check("working: nothing is left to revoke", !fs.existsSync(toRevoke), { left: readText(toRevoke), log: timedSince(state, from) });
}

/** The launcher's words when its server ends: its exit, the restart, and each open watch that broke (killed only: a stop closes them). */
const RESTART_LINES = { SIGKILL: { exit: "server exited (code null, signal SIGKILL)", watches: 6 }, SIGTERM: { exit: /^server exited \(code \S+, signal (?:null|SIGTERM)\)$/, watches: 0 } } as const;

async function ordinaryRestart(state: string): Promise<void> {
  const up = await openbots(state, ["start", "--no-web", ...PORTS]);
  if (up.code !== 0) throw new Error(`OpenBots did not start: ${up.out}${up.err}`);
  await sleep(15_000);
  for (const signal of ["SIGKILL", "SIGTERM"] as const) {
    const from = readText(path.join(state, "logs", "supervisor.log")).length;
    const server = serverOf(state);
    if (server === null) throw new Error("no server of this state is recorded");
    signalEach([server], signal);
    await sleep(20_000);
    const said = saidSince(state, from);
    const { exit, watches } = RESTART_LINES[signal];
    const broken = said.filter((line) => /^(?:(?:rules|handoffs|rooms|channels): shell watch failed|sign-ins: could not follow who is signed in): Socket(?:Close|Read)Error/.test(line));
    const rest = said.filter((line) => !broken.includes(line));
    const expected = rest.length === 3 && (typeof exit === "string" ? rest[0] === exit : exit.test(rest[0] ?? "")) && rest[1] === "restarting in Nms" && rest[2] === "server started (pid N)";
    say(`     restart: ${said.length} lines after ${signal}`);
    check(`restart: after ${signal} the log has its ${3 + watches} usual lines and no other`, broken.length === watches && expected, timedSince(state, from));
  }
}

async function race(state: string): Promise<void> {
  const runs = await Promise.all(Array.from({ length: 6 }, () => openbots(state, ["start", "--no-web", ...PORTS])));
  check("race: all six starts succeed", runs.every((run) => run.code === 0), runs.map((run) => ({ code: run.code, err: run.err.slice(-300) })));
  const said = (words: RegExp) => runs.filter((run) => words.test(run.out)).length;
  check("race: one started it, five found it running", said(/ is up: /) === 1 && said(/already running: /) === 5, runs.map((run) => run.out.slice(-300)));
  const supervisors = supervisorsOf(state);
  check("race: one supervisor", supervisors.length === 1, supervisors);
  check("race: this run saw it start", supervisors.every((pid) => spawned.get(state)?.has(pid) === true), [...(spawned.get(state)?.keys() ?? [])]);
  check("race: it is the one the state names", readJson<{ readonly supervisorPid?: number }>(path.join(state, "run", "state.json"))?.supervisorPid === supervisors[0], supervisors);
}

let crashed = false;
for (const name of only) {
  const dir = path.join(root, name);
  const state = path.join(dir, "state");
  fs.mkdirSync(dir);
  const began = Date.now();
  try {
    await (name === "mid-start" ? midStart(state, dir) : name === "running" ? whileRunning(state, dir) : name === "gone" ? goneBeforeAnyoneLooks(state, dir) : name === "working" ? killedAtWork(state) : name === "restart" ? ordinaryRestart(state) : race(state));
  } catch (error) {
    crashed = true;
    say(`FAIL ${name}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  }
  try {
    await stopState(state);
  } catch (error) {
    crashed = true;
    say(`FAIL ${name}: its OpenBots did not stop: ${String(error)}`);
    break;
  }
  say(`     ${name}: ${Math.round((Date.now() - began) / 1000)} s`);
}
for (const child of children) child.kill("SIGKILL");
if (values.keep) say(`kept ${root}`);
else removeState(root);
const failed = checks.filter((entry) => !entry.ok);
say(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(crashed || failed.length > 0 ? 1 : 0);
