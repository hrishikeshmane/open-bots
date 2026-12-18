#!/usr/bin/env node
// Runs the end-to-end scripts in this folder one after another on private port lanes and writes
// which pass, so "which e2e scripts fail on this commit, and why" is one command.
//
//   node scripts/qa/e2e-all.mjs --out DIR (--lanes N --port-base P | --lane <devDir>:<t3>,<control>[,<web>[,<extra>…]] …)
//     [--only a,b] [--skip a,b] [--rerun PREVIOUS_DIR] [--shard K/N] [--timeout-min 15] [--focus-pulse] [--with-real-home] [--list]
// --lanes N --port-base P makes N lanes itself: lane i is DIR/lanes/<i> (the sandbox tools copied
// in from $OPEN_BOTS_DEV_DIR/tools, else the dev root's) on the six ports P+6i … P+6i+5, so N lanes
// take ports P … P+6N-1.
// --rerun runs only the scripts that failed or timed out in PREVIOUS_DIR/results.json.
// --shard K/N runs the K-th of N parts of the chosen scripts (every N-th, by name, from the K-th),
// so N machines together run each script once (.github/workflows/e2e-nightly.yml).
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
// script needs is missing on this host), timeout, or quarantined (it failed only on checks
// e2eQuarantine.mjs names, each with its cause and fix: reported, not failing the run). What a script
// leaves in its own temp dir once it exited and its stack was stopped is a LEFT line naming the script
// (every script removes its scratch with removeState.mjs): it fails the run, never the script's row. A script that leaves its private stack up is
// followed by `openbots stop` on the state dirs its own log names; a lane whose ports are still
// busy after that (or are held by something this run did not start) is retired, never freed by
// stopping whatever listens there. A script that never ran because every lane that could take it was
// retired fails the run too: a run of nothing is never a pass.
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { seedSandboxTools } from "../lib/privateStack.mjs";

import { QUARANTINE, applyQuarantine, quarantineProblems } from "./e2eQuarantine.mjs";
import { scratchLeftOf, suiteLeftLine } from "./removeState.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    lane: { type: "string", multiple: true },
    lanes: { type: "string" },
    "port-base": { type: "string" },
    only: { type: "string" },
    skip: { type: "string" },
    rerun: { type: "string" },
    shard: { type: "string" },
    "timeout-min": { type: "string", default: "15" },
    list: { type: "boolean", default: false },
    "focus-pulse": { type: "boolean", default: false },
    "with-real-home": { type: "boolean", default: false },
  },
});

// Each script's port flags and screenshots flag are read from its own `parseArgs` options: the T3
// port (`--t3-port`, `--server-port` or `--port`) first, then `--control-port`, `--web-port` and any
// other `--*-port` in the order the script declares them; `--out`, else `--shots`, gets DIR/<script>/.
// SPECIAL holds only what the source can't say. `ports`: the port flags, when they are not the
// lane's (server-offline runs in a network namespace with its own). `serve`: a bot-web the script
// wants running first ("preview" the built app, "dev" Vite), pointed at its T3. `minutes`: its
// timeout. `portRun`: it takes `--port-base` and that many ports in a row from it. `notRun`: why this
// runner leaves it out.
const SPECIAL = {
  "chat-claude-fixes-e2e.ts": { serve: "preview" },
  "codex-bots-stub-e2e.ts": { serve: "preview" },
  "codex-honesty-e2e.ts": { serve: "preview" },
  "env-pointers-e2e.ts": { serve: "preview" },
  "fresh-install-app-e2e.ts": { serve: "dev" },
  "missed-run-e2e.ts": { minutes: 20 },
  "package-e2e.mjs": { notRun: "packs and installs the release file: run it by hand (`--ports`)" },
  // About 5 minutes when it passes (measured 288-303 s at load 1-29); the limit is left as it was.
  "quiet-e2e.ts": { minutes: 35 },
  "remote-e2e.ts": { notRun: "takes seven ports (its fake Serve two more than a lane has): run it by hand (`--serve-port`, `--user-serve-port`)" },
  "restart-mid-reply-e2e.ts": { notRun: "restarts a stack that is already up (`--root`, `--port`): run it by hand" },
  "routine-calendar-e2e.ts": { minutes: 20 },
  "server-offline-e2e.ts": { ports: [], minutes: 20 },
  "server-primitives-e2e.ts": { notRun: "runs against a stack that is already up: `--t3-port` of yours, by hand" },
  // Six ports in a row from --port-base (a lane of `--lanes` has them), but it reads the real home
  // and, where the host has them, signs in with the owner's own Claude login and cloud credentials:
  // only when asked (`--with-real-home`).
  "t3-dedicated-home-e2e.ts": { portRun: 6, realHome: true },
  "wsl-e2e.mjs": { notRun: "runs inside WSL 2 on Windows with a release file (`--tarball`): the windows-wsl workflow runs it, or by hand" },
  "worst-case-e2e.ts": { notRun: "drives a stack that is already up (`--web-port`, `--out`): run it by hand" },
};

/** The flags a script declares in its `parseArgs` options (`"web-port": { type: "string" }`). */
function declaredFlags(script) {
  const source = fs.readFileSync(path.join(here, script), "utf8");
  return [...source.matchAll(/["']?([a-z][a-z0-9-]*)["']?\s*:\s*\{\s*type:\s*"string"/g)].map((match) => match[1]);
}
const T3_FLAGS = ["t3-port", "server-port", "port"];
/** `{ ports: [flag…], out: flag | null }` for one script. */
function flagsOf(script) {
  const special = SPECIAL[script] ?? {};
  const declared = [...new Set(declaredFlags(script))];
  const t3 = T3_FLAGS.find((flag) => declared.includes(flag));
  const rest = declared.filter((flag) => flag.endsWith("-port") && !T3_FLAGS.includes(flag) && flag !== "control-port" && flag !== "web-port");
  const ports = special.ports ?? [...(t3 ? [t3] : []), ...(declared.includes("control-port") ? ["control-port"] : []), ...(declared.includes("web-port") ? ["web-port"] : []), ...rest];
  const out = declared.includes("out") ? "out" : declared.includes("shots") ? "shots" : null;
  return { ports, out };
}

const all = fs.readdirSync(here).filter((name) => /-e2e\.(ts|mjs)$/.test(name)).sort();
const listed = (text) => (text ? text.split(",").map((name) => name.trim()).filter(Boolean) : null);
const matches = (names, script) => names.some((name) => script === name || script.replace(/-e2e\.(ts|mjs)$/, "") === name.replace(/-e2e(\.(ts|mjs))?$/, ""));
const only = listed(values.only);
const skip = listed(values.skip) ?? [];
let rerun = null;
if (values.rerun) {
  const previous = JSON.parse(fs.readFileSync(path.join(path.resolve(values.rerun), "results.json"), "utf8"));
  rerun = previous.filter((row) => row.status === "fail" || row.status === "timeout").map((row) => row.script);
}
const chosen = all.filter((script) => (!only || matches(only, script)) && !matches(skip, script) && (!rerun || rerun.includes(script)));
const shard = values.shard === undefined ? null : /^(\d+)\/(\d+)$/.exec(values.shard);
if (values.shard !== undefined && (shard === null || Number(shard[1]) < 1 || Number(shard[1]) > Number(shard[2]))) {
  process.stderr.write(`--shard takes K/N with 1 <= K <= N (got ${values.shard})\n`);
  process.exit(2);
}
const scripts = shard === null ? chosen : chosen.filter((_script, index) => index % Number(shard[2]) === Number(shard[1]) - 1);

if (values.list) {
  for (const script of scripts) {
    const { ports, out: outFlag } = flagsOf(script);
    process.stdout.write(`${script.padEnd(32)} ${SPECIAL[script]?.notRun ? `not run: ${SPECIAL[script].notRun}` : [...(SPECIAL[script]?.portRun ? [`--port-base (${SPECIAL[script].portRun} ports in a row)`] : ports.map((flag) => `--${flag}`)), ...(outFlag ? [`--${outFlag}`] : []), ...(SPECIAL[script]?.serve ? [`(serves ${SPECIAL[script].serve})`] : [])].join(" ")}\n`);
  }
  process.exit(0);
}
if (!values.out || (!values.lane?.length && !(values.lanes && values["port-base"]))) {
  process.stderr.write("usage: node scripts/qa/e2e-all.mjs --out DIR (--lanes N --port-base P | --lane <devDir>:<t3>,<control>[,<web>[,<extra>…]] …) [--only a,b] [--skip a,b] [--rerun DIR]\n");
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
/**
 * Lane i of `--lanes N --port-base P`: DIR/lanes/<i>, with the sandbox tools (bwrap, socat and their
 * manifest) copied from the caller's state dir or the dev root, on the six ports P+6i … P+6i+5.
 */
function madeLane(index) {
  const base = Number(values["port-base"]) + 6 * index;
  const devDir = path.join(out, "lanes", String(index));
  fs.mkdirSync(devDir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(path.join(devDir, "tools", "sandbox-tools.json"))) seedSandboxTools(devDir);
  return parseLane(`${devDir}:${[0, 1, 2, 3, 4, 5].map((offset) => base + offset).join(",")}`);
}
const lanes = [...(values.lane ?? []).map(parseLane), ...Array.from({ length: Number(values.lanes ?? 0) }, (_, index) => madeLane(index))];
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

const needs = (script) => SPECIAL[script]?.portRun ?? flagsOf(script).ports.length;
/** Whether a lane can run a script: enough ports, and in a row from the first when it takes `--port-base`. */
const fitsLane = (script, lane) => needs(script) <= lane.ports.length && (!SPECIAL[script]?.portRun || lane.ports.slice(0, SPECIAL[script].portRun).every((port, index) => port === lane.ports[0] + index));

function argsFor(script, lane, shots) {
  const { ports, out: outFlag } = flagsOf(script);
  if (SPECIAL[script]?.portRun) return ["--port-base", String(lane.ports[0])];
  const args = ports.flatMap((name, index) => [`--${name}`, String(lane.ports[index])]);
  if (outFlag) args.push(`--${outFlag}`, shots);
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

/** Removes a script's temp dir; the launcher leaves parts of a runtime read-only, so they are made writable first. */
function removeTree(dir) {
  try {
    execFileSync("chmod", ["-R", "u+w", dir], { stdio: "ignore" });
  } catch {
    // nothing left to make writable
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
  } catch {
    // a file still held open: the temp dir stays (scratchLeft, read before this, names what was in it)
  }
}

/** State dirs (the launcher's `.openbots-state` marker) up to three levels under `root`. */
function stateDirsUnder(root, depth = 3) {
  if (!root || depth < 0) return [];
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const here = entries.some((entry) => entry.name === ".openbots-state") ? [root] : [];
  return [...here, ...entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).flatMap((entry) => stateDirsUnder(path.join(root, entry.name), depth - 1))];
}

/**
 * A script that timed out or crashed can leave its private stack up. Its log, or the temp dir the
 * runner gave it (TMPDIR: scripts make their scratch state under it), names that stack's state
 * dir: each one (a directory with the launcher's `.openbots-state` marker) is
 * stopped with `openbots stop`, which stops the supervisor that state dir recorded. Never a
 * process found by its port or its name: a port something else holds retires the lane instead.
 */
async function stopStacksOf(logFile, env, lane, scriptTmp) {
  let text = "";
  try {
    text = fs.readFileSync(logFile, "utf8");
  } catch {
    // no log: the script's temp dir can still name its stack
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
  const named = [...text.matchAll(/\/[^\s"'()]+/g)].map((match) => match[0].replace(/[.,;:]+$/, ""));
  const dirs = [...new Set([...named, ...stateDirsUnder(scriptTmp)])].filter(onThisLane);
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
const leftLine = (row) => suiteLeftLine(row.script, row.scratchLeft);
/** One line per script: `FAIL    dock-e2e.ts  312s  4 of 103 failed  load 9→14`. */
const rowLine = (row) =>
  [row.status.toUpperCase().padEnd(7), row.script.padEnd(32), row.seconds === undefined ? "" : `${row.seconds}s`.padStart(6), row.status === "pass" ? (row.checks ? `${row.checks} checks` : "") : row.failed ? `${row.failed} of ${row.checks ?? "?"} failed` : "", row.load ? `load ${row.load.join("→")}` : "", row.status === "pass" ? "" : (row.why ?? "").slice(0, 160)].filter(Boolean).join("  ");
function writeResults() {
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 2));
  const rows = [...results].sort((a, b) => a.script.localeCompare(b.script)).map((row) => `| ${row.script} | ${row.status} | ${row.checks ?? ""} | ${row.failed ?? ""} | ${row.seconds ?? ""} | ${row.load?.join("→") ?? ""} | ${(row.why ?? "").replaceAll("|", "\\|").replaceAll("\n", " ")} |`);
  const left = [...results].filter((row) => row.scratchLeft).sort((a, b) => a.script.localeCompare(b.script)).map((row) => `- ${leftLine(row).replace(/^LEFT\s+/, "")}`);
  fs.writeFileSync(path.join(out, "results.md"), ["| script | result | checks | failed | seconds | load | why |", "| --- | --- | --- | --- | --- | --- | --- |", ...rows, "", ...(left.length > 0 ? ["Left in their temp folders after they exited and their stacks were stopped:", "", ...left, ""] : [])].join("\n"));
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
  // Its own temp dir (short: a state dir's sockets live under it), so a stack it leaves can be found.
  const scriptTmp = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-"));
  const env = { ...process.env, TMPDIR: scriptTmp, OPEN_BOTS_DEV_DIR: lane.devDir, OPEN_BOTS_SERVER_PORT: String(t3), OPEN_BOTS_CONTROL_PORT: String(control) };
  // The port under its current name only: the old one (OPEN_BOTS_T3_PORT) from a shell would disagree.
  delete env.OPEN_BOTS_T3_PORT;
  if (values["focus-pulse"]) env.OPEN_BOTS_QA_FOCUS_PULSE = "1";
  if (!flagsOf(script).ports.includes("web-port") || web === undefined) delete env.OPEN_BOTS_WEB_PORT;
  else env.OPEN_BOTS_WEB_PORT = String(web);
  const held = await settled(lane, 5000);
  if (held.length > 0) return { script, retry: true, why: `port ${held.join(", ")} is in use by something this run did not start` };
  let server = null;
  if (special.serve) {
    const serveLog = fs.openSync(path.join(out, `${name}.web.log`), "w");
    // --bypass-lock: vite-plus refuses a second preview or dev server of one project ("Found another
    // Vite preview process"), and other lanes run theirs on their own ports.
    server = spawn(process.execPath, [path.join(repo, "scripts/ws.mjs"), special.serve, "@open-bots/bot-web", "--", "--bypass-lock"], { cwd: repo, env: { ...env, OPEN_BOTS_DEFAULT_SERVER_URL: `http://127.0.0.1:${t3}` }, stdio: ["ignore", serveLog, serveLog], detached: true });
    for (let waited = 0; waited < 60 && !(await portBusy(web)); waited += 1) await sleep(500);
  }
  const started = Date.now();
  const loadAtStart = os.loadavg()[0];
  const { code, timedOut } = await run(process.execPath, [path.join(here, script), ...argsFor(script, lane, shots)], { cwd: repo, env }, logFile, special.minutes ?? Number(values["timeout-min"]));
  if (server) {
    try {
      stopTree(server.pid);
    } catch {
      // gone already
    }
  }
  let stopped = [];
  if ((await busyPorts(lane)).length > 0) stopped = await stopStacksOf(logFile, env, lane, scriptTmp);
  const left = await settled(lane);
  const text = fs.readFileSync(logFile, "utf8");
  const scratchLeft = scratchLeftOf(scriptTmp, text);
  if (left.length === 0) removeTree(scriptTmp);
  const fails = text.split("\n").filter((line) => /^\s*FAIL\b/.test(line));
  const summary = [...text.matchAll(/\{"checks":\s*(\d+),\s*"failed":\s*(\d+)\}/g)].at(-1);
  const status = timedOut ? "timeout" : code === 0 ? "pass" : code === 2 ? "skip" : "fail";
  const tail = text.trim().split("\n").slice(-3).join(" / ").slice(-400);
  const why = status === "pass" ? "" : fails.length > 0 ? fails.slice(0, 6).map((line) => line.trim().slice(0, 260)).join(" ;; ") : tail;
  return applyQuarantine({ script, status, exit: code, seconds: Math.round((Date.now() - started) / 1000), checks: summary ? Number(summary[1]) : text.split("\n").filter((line) => /^\s*ok\b/.test(line)).length + fails.length || undefined, failed: summary ? Number(summary[2]) : fails.length || undefined, why, load: [Math.round(loadAtStart), Math.round(os.loadavg()[0])], ...(stopped.length > 0 ? { stoppedStacks: stopped } : {}), ...(left.length > 0 ? { laneLeftBusy: left } : {}), ...(scratchLeft ? { scratchLeft } : {}) }, fails);
}

// A quarantined script runs after the others (e2eQuarantine.mjs); a list with a nameless entry stops the run.
const listProblems = quarantineProblems(QUARANTINE, all);
if (listProblems.length > 0) {
  process.stderr.write(`e2eQuarantine.mjs: ${listProblems.join("; ")}\n`);
  process.exit(2);
}
const quarantined = (script) => QUARANTINE.some((entry) => entry.script === script);
const queue = [];
for (const script of [...scripts.filter((script) => !quarantined(script)), ...scripts.filter(quarantined)]) {
  if (SPECIAL[script]?.notRun) results.push({ script, status: "not run", why: SPECIAL[script].notRun });
  else if (SPECIAL[script]?.realHome && !values["with-real-home"]) results.push({ script, status: "not run", why: "reads the real home and the owner's own sign-ins: add --with-real-home" });
  else queue.push(script);
}
writeResults();

await new Promise((resolve) => {
  const pump = () => {
    moreLanes();
    for (const lane of lanes) {
      if (lane.busy || lane.retired !== undefined) continue;
      // A wide lane first takes what no narrower free lane can run; with none queued, anything.
      const fits = queue.filter((script) => fitsLane(script, lane));
      const pick = fits.find((script) => !lanes.some((other) => other !== lane && !other.busy && other.retired === undefined && other.ports.length < lane.ports.length && fitsLane(script, other))) ?? fits[0];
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
          process.stdout.write(`${rowLine(result)}\n`);
          if (result.scratchLeft) process.stdout.write(`${leftLine(result)}\n`);
          if (result.laneLeftBusy) lane.retired = `port ${result.laneLeftBusy.join(", ")} stayed busy after ${pick}`;
          else lane.busy = false;
          pump();
        });
    }
    const live = lanes.filter((lane) => lane.retired === undefined);
    if (live.every((lane) => !lane.busy) && (queue.length === 0 || !queue.some((script) => live.some((lane) => fitsLane(script, lane))))) resolve();
  };
  pump();
});

// A script left in the queue because its lanes were retired (a port held by something else) could
// have run: the run proved nothing about it, so it fails the run (never a pass by running nothing).
const retiredAll = lanes.some((lane) => lane.retired !== undefined);
for (const script of queue) results.push({ script, status: "not run", ...(retiredAll ? { laneRetired: true } : {}), why: `needs ${needs(script)} ports${SPECIAL[script]?.portRun ? " in a row" : ""}; no lane left had them${retiredAll ? ` (retired: ${lanes.filter((lane) => lane.retired).map((lane) => lane.retired).join("; ")})` : ""}` });
writeResults();
const count = (status) => results.filter((row) => row.status === status).length;
process.stdout.write(`\n${[...results].sort((a, b) => a.script.localeCompare(b.script)).map(rowLine).join("\n")}\n\n`);
const leftBy = results.filter((row) => row.scratchLeft);
process.stdout.write(`${JSON.stringify({ pass: count("pass"), fail: count("fail"), timeout: count("timeout"), skip: count("skip"), notRun: count("not run"), quarantined: count("quarantined"), scratchLeft: leftBy.length })}\n`);
// A leftover fails the run, never the script's own result: its checks passed, what it left is said by name.
if (leftBy.length > 0) process.stdout.write(`scratch left by ${leftBy.length} ${leftBy.length === 1 ? "script" : "scripts"} (their temp folders after they exited and their stacks were stopped):\n${leftBy.map(leftLine).join("\n")}\n`);
if (count("quarantined") > 0) process.stdout.write(`quarantined (failed only on named checks, e2eQuarantine.mjs): ${results.filter((row) => row.status === "quarantined").map((row) => row.script).join(", ")}\n`);
if (count("fail") + count("timeout") > 0) process.stdout.write(`re-run the failures: node scripts/qa/e2e-all.mjs --out <new dir> --rerun ${out} <the same lanes>\n`);
const unrun = results.filter((row) => row.laneRetired === true);
if (unrun.length > 0) process.stdout.write(`not run because their lanes were retired (the run fails: re-run them on free ports): ${unrun.map((row) => row.script).join(", ")}\n`);
process.exit(count("fail") + count("timeout") + leftBy.length + unrun.length > 0 ? 1 : 0);
