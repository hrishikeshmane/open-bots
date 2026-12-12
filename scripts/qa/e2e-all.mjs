#!/usr/bin/env node
// Runs the end-to-end scripts in this folder one after another on private port lanes and writes
// which pass, so "which e2e scripts fail on this commit, and why" is one command.
//
//   node scripts/qa/e2e-all.mjs --out DIR --lane <devDir>:<t3>,<control>[,<web>[,<extra>…]] [--lane …]
//     [--only a,b] [--skip a,b] [--timeout-min 15] [--focus-pulse] [--list]
// --focus-pulse runs every script's pages with a window focus event every 2.5 s
// (OPEN_BOTS_QA_FOCUS_PULSE, see browser.mjs): a second run with it shows which scripts fail only
// because a page load's failed reads are never read again until the tab is refocused.
// More lanes can join a run: add a line to DIR/lanes.txt (read whenever a script finishes).
//
// A lane is a state dir ($OPEN_BOTS_DEV_DIR for the script: its scratch stacks and sandbox tools
// live there; run `openbots tools install` in it once) and the ports that lane may use. Each lane
// runs one script at a time; a script runs on the first free lane with enough ports (a lane with
// no web port takes only the scripts that need none). Never ports 3773/3774.
// Build the web app first (`node scripts/ws.mjs build @open-bots/bot-web`).
//
// DIR/<script>.log is the script's output, DIR/<script>/ its screenshots, DIR/results.json and
// DIR/results.md the table: pass (exit 0), fail (its FAIL lines), skip (exit 2: something the
// script needs is missing on this host) or timeout. A script that leaves its private stack up is
// followed by `openbots stop` on the state dirs its own log names; a lane whose ports are still
// busy after that (or are held by something this run did not start) is retired, never freed by
// stopping whatever listens there.
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    lane: { type: "string", multiple: true },
    only: { type: "string" },
    skip: { type: "string" },
    "timeout-min": { type: "string", default: "15" },
    list: { type: "boolean", default: false },
    "focus-pulse": { type: "boolean", default: false },
  },
});

// What each script takes beyond `--t3-port --control-port --web-port`. `out`: the flag for its
// screenshots dir. `web: false`: no web port. `extra`: more port flags. `serve`: a bot-web the
// script wants running first ("preview" the built app, "dev" Vite), pointed at its T3.
// `notRun`: why this runner leaves it out.
const SPECIAL = {
  "bot-settings-e2e.ts": { out: "out" },
  "chat-claude-fixes-e2e.ts": { out: "out", extra: ["dev-port"], serve: "preview" },
  "chat-polish-e2e.ts": { out: "out" },
  "claude-stale-session-e2e.ts": { web: false },
  "codex-bots-stub-e2e.ts": { serve: "preview" },
  "codex-computer-e2e.ts": { web: false },
  "codex-honesty-e2e.ts": { serve: "preview" },
  "computer-e2e.ts": { extra: ["fixture-port"] },
  "connect-e2e.mjs": { ports: ["server-port", "control-port", "web-port"] },
  "connectors-e2e.ts": { web: false },
  "dock-e2e.ts": { out: "out" },
  "edited-draft-e2e.ts": { extra: ["recorder-port"] },
  "env-pointers-e2e.ts": { serve: "preview" },
  "files-e2e.ts": { out: "out" },
  "fresh-install-app-e2e.ts": { out: "out", serve: "dev" },
  "fresh-start-e2e.ts": { out: "out" },
  "honest-routines-e2e.ts": { out: "out" },
  "missed-run-e2e.ts": { out: "out", minutes: 20 },
  "package-e2e.mjs": { notRun: "packs and installs the release file: run it by hand (`--ports`)" },
  "primary-e2e.ts": { out: "out" },
  "push-e2e.ts": { web: false },
  "quiet-e2e.ts": { out: "out", minutes: 25 },
  "quiet-hours-e2e.ts": { out: "out" },
  "redirect-e2e.ts": { out: "out" },
  "remote-e2e.ts": { notRun: "its fake Serve listens on fixed ports 18651/18652, outside any lane" },
  "routine-calendar-e2e.ts": { out: "out", minutes: 20 },
  "routine-proposals-e2e.ts": { out: "out" },
  "rules-e2e.ts": { web: false },
  "rules-scope-e2e.ts": { web: false },
  "search-e2e.ts": { out: "out" },
  "server-offline-e2e.ts": { ports: [], minutes: 20 },
  "server-primitives-e2e.ts": { notRun: "runs against a stack that is already up: `--t3-port` of yours, by hand" },
  "settings-modal-e2e.ts": { out: "out" },
  "sharing-e2e.ts": { out: "shots" },
  "side-chats-e2e.ts": { out: "out" },
  "t3-builtins-e2e.ts": { web: false },
  "t3-dedicated-home-e2e.ts": { notRun: "needs six ports in a row (`--port-base`): run it by hand" },
  "worst-case-e2e.ts": { notRun: "drives a stack that is already up (`--web-port`, `--out`): run it by hand" },
};

const all = fs.readdirSync(here).filter((name) => /-e2e\.(ts|mjs)$/.test(name)).sort();
const listed = (text) => (text ? text.split(",").map((name) => name.trim()).filter(Boolean) : null);
const matches = (names, script) => names.some((name) => script === name || script.replace(/-e2e\.(ts|mjs)$/, "") === name.replace(/-e2e(\.(ts|mjs))?$/, ""));
const only = listed(values.only);
const skip = listed(values.skip) ?? [];
const scripts = all.filter((script) => (!only || matches(only, script)) && !matches(skip, script));

if (values.list) {
  for (const script of scripts) process.stdout.write(`${script}${SPECIAL[script]?.notRun ? `  (not run: ${SPECIAL[script].notRun})` : ""}\n`);
  process.exit(0);
}
if (!values.out || !values.lane?.length) {
  process.stderr.write("usage: node scripts/qa/e2e-all.mjs --out DIR --lane <devDir>:<t3>,<control>[,<web>[,<extra>…]] [--lane …] [--only a,b] [--skip a,b]\n");
  process.exit(2);
}

const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });
function parseLane(text) {
  const at = text.lastIndexOf(":");
  const ports = text.slice(at + 1).split(",").map(Number);
  if (at < 1 || ports.length < 2 || ports.some((port) => !Number.isInteger(port))) throw new Error(`bad lane ${text}`);
  if (ports.some((port) => port === 3773 || port === 3774)) throw new Error("ports 3773/3774 belong to the user's live server");
  return { text, devDir: path.resolve(text.slice(0, at)), ports, busy: false };
}
const lanes = values.lane.map(parseLane);
/** Lanes added while it runs: one per line in DIR/lanes.txt, read whenever a script finishes. */
function moreLanes() {
  let lines = [];
  try {
    lines = fs.readFileSync(path.join(out, "lanes.txt"), "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  } catch {
    return;
  }
  for (const line of lines) if (!lanes.some((lane) => lane.text === line)) lanes.push(parseLane(line));
}

const needs = (script) => {
  const special = SPECIAL[script] ?? {};
  if (special.ports) return special.ports.length;
  return 2 + (special.web === false ? 0 : 1) + (special.extra?.length ?? 0);
};

function argsFor(script, lane, shots) {
  const special = SPECIAL[script] ?? {};
  const names = special.ports ?? ["t3-port", "control-port", ...(special.web === false ? [] : ["web-port"]), ...(special.extra ?? [])];
  const args = names.flatMap((name, index) => [`--${name}`, String(lane.ports[index])]);
  if (special.out) args.push(`--${special.out}`, shots);
  return args;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const portBusy = (port) =>
  new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });

const busyPorts = async (lane) => {
  const busy = [];
  for (const port of lane.ports) if (await portBusy(port)) busy.push(port);
  return busy;
};

/**
 * A script that timed out or crashed can leave its private stack up. Its own log names that
 * stack's state dir: each one (a directory with the launcher's `.openbots-state` marker) is
 * stopped with `openbots stop`, which stops the supervisor that state dir recorded. Never a
 * process found by its port or its name: a port something else holds retires the lane instead.
 */
async function stopStacksOf(logFile, env, lane) {
  let text = "";
  try {
    text = fs.readFileSync(logFile, "utf8");
  } catch {
    return [];
  }
  // Only a stack recorded on this lane's own ports: a log can name a state dir the script never
  // started (the lane's own dev dir, the shared dev root), and that one is not ours to stop.
  const onThisLane = (dir) => {
    if (path.resolve(dir) === lane.devDir || !fs.existsSync(path.join(dir, ".openbots-state"))) return false;
    try {
      const ports = JSON.parse(fs.readFileSync(path.join(dir, "run", "ports.json"), "utf8"));
      return Number.isInteger(ports.t3) && lane.ports.includes(ports.t3);
    } catch {
      return false;
    }
  };
  const dirs = [...new Set([...text.matchAll(/\/[^\s"'()]+/g)].map((match) => match[0].replace(/[.,;:]+$/, "")))].filter(onThisLane);
  for (const dir of dirs) {
    try {
      execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", "stop"], { env: { ...env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: dir }, stdio: "ignore", timeout: 60_000 });
    } catch {
      // already stopped
    }
  }
  return dirs;
}

/** The lane's ports that are still busy after up to `ms`. */
async function settled(lane, ms = 20_000) {
  for (let waited = 0; waited < ms; waited += 1000) {
    if ((await busyPorts(lane)).length === 0) return [];
    await sleep(1000);
  }
  return busyPorts(lane);
}

/**
 * Stops a child this run started and everything that child started, one PID at a time, children
 * first. Never a process group: a group can hold more than this run started.
 */
function stopTree(pid) {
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

const results = [];
function writeResults() {
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 2));
  const rows = [...results].sort((a, b) => a.script.localeCompare(b.script)).map((row) => `| ${row.script} | ${row.status} | ${row.checks ?? ""} | ${row.failed ?? ""} | ${row.seconds ?? ""} | ${(row.why ?? "").replaceAll("|", "\\|").replaceAll("\n", " ")} |`);
  fs.writeFileSync(path.join(out, "results.md"), ["| script | result | checks | failed | seconds | why |", "| --- | --- | --- | --- | --- | --- |", ...rows, ""].join("\n"));
}

function run(command, args, options, logFile, minutes) {
  return new Promise((resolve) => {
    const log = fs.openSync(logFile, "w");
    const child = spawn(command, args, { ...options, stdio: ["ignore", log, log], detached: true });
    const timer = setTimeout(() => {
      try {
        stopTree(child.pid);
      } catch {
        // gone already
      }
      resolve({ code: null, timedOut: true });
    }, minutes * 60_000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      fs.closeSync(log);
      resolve({ code, timedOut: false });
    });
  });
}

async function runOne(script, lane) {
  const special = SPECIAL[script] ?? {};
  const name = script.replace(/\.(ts|mjs)$/, "");
  const shots = path.join(out, name);
  const logFile = path.join(out, `${name}.log`);
  const [t3, control, web] = lane.ports;
  const env = { ...process.env, OPEN_BOTS_DEV_DIR: lane.devDir, OPEN_BOTS_T3_PORT: String(t3), OPEN_BOTS_SERVER_PORT: String(t3), OPEN_BOTS_CONTROL_PORT: String(control) };
  if (values["focus-pulse"]) env.OPEN_BOTS_QA_FOCUS_PULSE = "1";
  if (special.web === false || web === undefined) delete env.OPEN_BOTS_WEB_PORT;
  else env.OPEN_BOTS_WEB_PORT = String(web);
  const held = await settled(lane, 5000);
  if (held.length > 0) return { script, retry: true, why: `port ${held.join(", ")} is in use by something this run did not start` };
  let server = null;
  if (special.serve) {
    const serveLog = fs.openSync(path.join(out, `${name}.web.log`), "w");
    server = spawn(process.execPath, [path.join(repo, "scripts/ws.mjs"), special.serve, "@open-bots/bot-web"], { cwd: repo, env: { ...env, OPEN_BOTS_DEFAULT_SERVER_URL: `http://127.0.0.1:${t3}` }, stdio: ["ignore", serveLog, serveLog], detached: true });
    for (let waited = 0; waited < 60 && !(await portBusy(web)); waited += 1) await sleep(500);
  }
  const started = Date.now();
  const { code, timedOut } = await run(process.execPath, [path.join(here, script), ...argsFor(script, lane, shots)], { cwd: repo, env }, logFile, special.minutes ?? Number(values["timeout-min"]));
  if (server) {
    try {
      stopTree(server.pid);
    } catch {
      // gone already
    }
  }
  let stopped = [];
  if ((await busyPorts(lane)).length > 0) stopped = await stopStacksOf(logFile, env, lane);
  const left = await settled(lane);
  const text = fs.readFileSync(logFile, "utf8");
  const fails = text.split("\n").filter((line) => /^\s*FAIL\b/.test(line));
  const summary = [...text.matchAll(/\{"checks":\s*(\d+),\s*"failed":\s*(\d+)\}/g)].at(-1);
  const status = timedOut ? "timeout" : code === 0 ? "pass" : code === 2 ? "skip" : "fail";
  const tail = text.trim().split("\n").slice(-3).join(" / ").slice(-400);
  const why = status === "pass" ? "" : fails.length > 0 ? fails.slice(0, 6).map((line) => line.trim().slice(0, 260)).join(" ;; ") : tail;
  return { script, status, exit: code, seconds: Math.round((Date.now() - started) / 1000), checks: summary ? Number(summary[1]) : text.split("\n").filter((line) => /^\s*ok\b/.test(line)).length + fails.length || undefined, failed: summary ? Number(summary[2]) : fails.length || undefined, why, ...(stopped.length > 0 ? { stoppedStacks: stopped } : {}), ...(left.length > 0 ? { laneLeftBusy: left } : {}) };
}

const queue = [];
for (const script of scripts) {
  if (SPECIAL[script]?.notRun) results.push({ script, status: "not run", why: SPECIAL[script].notRun });
  else queue.push(script);
}
writeResults();

await new Promise((resolve) => {
  const pump = () => {
    moreLanes();
    for (const lane of lanes) {
      if (lane.busy) continue;
      // The narrowest lane takes what only needs it: keep wide lanes for scripts that need them.
      const fits = queue.filter((script) => needs(script) <= lane.ports.length);
      const pick = fits.find((script) => !lanes.some((other) => other !== lane && !other.busy && other.ports.length < lane.ports.length && other.ports.length >= needs(script)));
      if (!pick) continue;
      queue.splice(queue.indexOf(pick), 1);
      lane.busy = true;
      process.stdout.write(`start ${pick} on ${lane.ports.join(",")}\n`);
      runOne(pick, lane)
        .catch((error) => ({ script: pick, status: "fail", why: `runner: ${String(error?.message ?? error)}` }))
        .then((result) => {
          if (result.retry) {
            // The lane stays out of the run; the script goes back for another lane.
            lane.retired = result.why;
            queue.unshift(pick);
            process.stdout.write(`lane ${lane.ports.join(",")} retired: ${result.why}\n`);
            pump();
            return;
          }
          results.push(result);
          writeResults();
          process.stdout.write(`${result.status.padEnd(7)} ${pick} ${result.seconds ?? ""}s ${result.failed ? `(${result.failed} failed)` : ""}\n`);
          if (result.laneLeftBusy) lane.retired = `port ${result.laneLeftBusy.join(", ")} stayed busy after ${pick}`;
          else lane.busy = false;
          pump();
        });
    }
    const live = lanes.filter((lane) => lane.retired === undefined);
    if (live.every((lane) => !lane.busy) && (queue.length === 0 || !queue.some((script) => live.some((lane) => lane.ports.length >= needs(script))))) resolve();
  };
  pump();
});

for (const script of queue) results.push({ script, status: "not run", why: `needs ${needs(script)} ports; no lane left had that many${lanes.some((lane) => lane.retired) ? ` (retired: ${lanes.filter((lane) => lane.retired).map((lane) => lane.retired).join("; ")})` : ""}` });
writeResults();
const count = (status) => results.filter((row) => row.status === status).length;
process.stdout.write(`${JSON.stringify({ pass: count("pass"), fail: count("fail"), timeout: count("timeout"), skip: count("skip"), notRun: count("not run") })}\n`);
process.exit(count("fail") + count("timeout") > 0 ? 1 : 0);
