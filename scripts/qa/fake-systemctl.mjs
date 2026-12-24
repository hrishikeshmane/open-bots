#!/usr/bin/env node
// A stand-in for `systemctl --user`, for a QA run that must see what a service install does without
// touching the machine's own service manager (first-run-journey.mjs --service-default puts it first
// on PATH). Its state is files in $FAKE_SYSTEMD_DIR: every call in `calls.log`, `enabled-<unit>`,
// `pid-<unit>` for a unit it started, and `process-<unit>`: which process that is (its start time
// too), so a later call never signals another one that got its pid.
//
// `start` runs the unit's ExecStart as systemd would: the unit's Environment=, its log file, the
// home folder as the working directory, a session of its own. `stop` sends that ONE process SIGTERM
// (after writing what `ps` says it is to calls.log, and refusing anything that isn't the unit's
// command) and waits up to 30 s, as `systemctl stop` does. It never restarts a unit that exits:
// Restart= is not modelled, so a stop that sticks here is the launcher's own doing.
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { rememberChild, rememberedChild, signalEach, stillRuns } from "../lib/ownProcesses.mjs";

const dir = process.env.FAKE_SYSTEMD_DIR;
const fail = (message, code = 1) => {
  process.stderr.write(`fake systemctl: ${message}\n`);
  process.exit(code);
};
if (!dir) fail("FAKE_SYSTEMD_DIR is not set");
fs.mkdirSync(dir, { recursive: true });
const args = process.argv.slice(2);
const note = (line) => fs.appendFileSync(path.join(dir, "calls.log"), `${line}\n`);
note(`systemctl ${args.join(" ")}`);
if (args[0] !== "--user") fail("only --user in this run");
const [verb, ...rest] = args.slice(1);
const now = rest[0] === "--now";
const unit = now ? rest[1] : rest[0];
const enabledFile = () => path.join(dir, `enabled-${unit}`);
const pidFile = () => path.join(dir, `pid-${unit}`);
const processFile = () => path.join(dir, `process-${unit}`);
const forget = () => [pidFile(), processFile()].forEach((file) => fs.rmSync(file, { force: true }));

/** A unit value's words: bare, or "quoted" with \\ and \" inside; `%%` is a literal percent. */
function words(text) {
  const out = [];
  let word = "";
  let quoted = false;
  let open = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === "\\" && index + 1 < text.length) word += text[(index += 1)];
      else if (char === '"') quoted = false;
      else word += char;
    } else if (char === '"') {
      quoted = true;
      open = true;
    } else if (/\s/.test(char)) {
      if (word !== "" || open) out.push(word);
      word = "";
      open = false;
    } else word += char;
  }
  if (word !== "" || open) out.push(word);
  return out.map((each) => each.replaceAll("%%", "%"));
}

function readUnit() {
  const file = path.join(os.homedir(), ".config", "systemd", "user", unit);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    fail(`Unit ${unit} not found.`, 5);
  }
  const values = (key) => text.split("\n").filter((line) => line.startsWith(`${key}=`)).map((line) => line.slice(key.length + 1));
  const program = words(values("ExecStart")[0] ?? "");
  if (program.length === 0) fail(`${unit} has no ExecStart`);
  const env = Object.fromEntries(values("Environment").flatMap(words).map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]));
  const log = /^append:(.*)$/.exec(values("StandardOutput")[0] ?? "")?.[1]?.replaceAll("%%", "%") ?? path.join(dir, `${unit}.log`);
  return { program, env, log };
}

/** The unit's process while it runs, else null. */
const unitProcess = () => rememberedChild(processFile());

function start() {
  if (unitProcess() !== null) return;
  const { program, env, log } = readUnit();
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const out = fs.openSync(log, "a");
  const base = Object.fromEntries(["HOME", "USER", "LOGNAME", "PATH", "LANG"].filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]));
  const child = spawn(program[0], program.slice(1), { detached: true, stdio: ["ignore", out, out], cwd: os.homedir(), env: { ...base, ...env } });
  child.unref();
  forget();
  fs.writeFileSync(pidFile(), `${child.pid}\n`);
  rememberChild(child, processFile());
  note(`  started ${unit}: pid ${child.pid}`);
}

function stop() {
  const seen = unitProcess();
  if (seen === null) return forget();
  const { pid } = seen;
  // Only the process this stand-in started for this unit, and only that one process.
  const shown = spawnSync("ps", ["-o", "pid=", "-o", "ppid=", "-o", "pgid=", "-o", "args=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
  note(`  stopping ${unit}: ${shown}`);
  if (!readUnit().program.every((word) => shown.includes(word))) fail(`pid ${pid} is not ${unit}'s process, so it was left alone: ${shown}`);
  signalEach([seen], "SIGTERM");
  const nap = new Int32Array(new SharedArrayBuffer(4));
  for (const deadline = Date.now() + 30_000; stillRuns(seen) && Date.now() < deadline; ) Atomics.wait(nap, 0, 0, 200);
  if (stillRuns(seen)) fail(`${unit} did not stop in 30 s (pid ${pid})`);
  forget();
}

switch (verb) {
  case "show-environment":
    process.stdout.write(`HOME=${os.homedir()}\n`);
    break;
  case "daemon-reload":
    break;
  case "enable":
    fs.writeFileSync(enabledFile(), "");
    if (now) start();
    break;
  case "disable":
    fs.rmSync(enabledFile(), { force: true });
    if (now) stop();
    break;
  case "start":
    start();
    break;
  case "stop":
    stop();
    break;
  case "restart":
    stop();
    start();
    break;
  case "is-enabled":
    process.stdout.write(fs.existsSync(enabledFile()) ? "enabled\n" : "disabled\n");
    process.exit(fs.existsSync(enabledFile()) ? 0 : 1);
    break;
  case "is-active":
    process.stdout.write(unitProcess() !== null ? "active\n" : "inactive\n");
    process.exit(unitProcess() !== null ? 0 : 3);
    break;
  default:
    fail(`${verb} is not part of this run`);
}
