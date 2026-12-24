#!/usr/bin/env node
// How long the launcher goes without answering while it writes the Bots' settings: a real launcher
// and server on a scratch state, `--folders` Bot folders made by hand, and GET /v1/health and
// the web app's page asked every 20 ms, each from a thread of its own. The longest answer is the
// longest silence: every Bot's permission check and every page waits that long. The two ports differ
// at a start: the web app's opens before the first pass, the API's after it. Enough folders and the settings pass what Claude
// reads, so the launcher writes the lock-down instead (docs/dev/bots.md); the output says which.
//
//   node scripts/qa/launcher-silence.ts [--folders 1,300,1355] [--runs 3]
//     [--t3-port 4965] [--control-port 4966] [--web-port 4967] [--max-silence MS]
//
// For each count, per run: the launcher restarted with that many folders and probed until it has
// written nothing for 20 s (its own ensures at a start), then through one ensure asked for (as a Bot
// made or deleted runs one). `--max-silence`: exit 1 when any silence is longer. Beside it, asked the
// same way at the same time, a server that does nothing else: its longest answer is the computer's own share.
// Fake agent, stand-in `claude` and `codex` (`--version` only), a scratch HOME: no model, no sign-in.
import "../lib/privateHome.mjs";

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";

import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { removeState } from "./removeState.mjs";
import { realHome } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    folders: { type: "string", default: "1,300,1355" },
    runs: { type: "string", default: "3" },
    "t3-port": { type: "string", default: "4965" },
    "control-port": { type: "string", default: "4966" },
    "web-port": { type: "string", default: "4967" },
    "max-silence": { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const counts = values.folders.split(",").map(Number);
const runs = Number(values.runs);
const t3Port = Number(values["t3-port"]);
const controlPort = Number(values["control-port"]);
const webPort = Number(values["web-port"]);
for (const port of [t3Port, controlPort, webPort]) if (!Number.isInteger(port) || [3773, 3774, 4773, 4779, 5174].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
if (!counts.every((count, index) => Number.isInteger(count) && count > 0 && count > (counts[index - 1] ?? 0))) throw new Error("--folders: rising counts, for example 1,300,1355");

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The probe, a thread of its own so nothing this script does shows up as the launcher's silence. */
const PROBE = `
const { parentPort, workerData } = require("node:worker_threads");
const http = require("node:http");
let slow = [], answers = 0, longest = 0, stopping = false, since = null;
parentPort.on("message", (message) => {
  if (message === "stop") return void (stopping = true);
  parentPort.postMessage({ slow, answers, longest });
  slow = []; answers = 0; longest = 0;
});
// A connection each: a kept one is closed by the launcher after 5 s idle, so a longer silence would read as an error.
const ask = () => new Promise((resolve) => {
  const request = http.get(workerData.url, { agent: false, headers: { authorization: "Bearer " + workerData.token } }, (response) => { response.resume(); response.once("end", () => resolve("answered")); response.once("error", () => resolve("silent")); });
  request.once("error", (error) => resolve(error.code === "ECONNREFUSED" ? "down" : "silent"));
});
(async () => {
  while (!stopping) {
    const at = performance.now();
    const got = await ask();
    // Not listening is a restart, not a silence; anything else unanswered goes on until the next answer.
    if (got === "down") since = null;
    else if (got === "silent") since ??= at;
    else {
      const ms = performance.now() - (since ?? at);
      since = null; answers += 1; longest = Math.max(longest, ms);
      if (ms > 50) slow.push(Math.round(ms));
    }
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, 20 - (performance.now() - at))));
  }
})();`;
type Seen = { readonly slow: ReadonlyArray<number>; readonly answers: number; readonly longest: number };

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "launcher-silence-")));
const state = path.join(root, "s");
const home = path.join(root, "h");
const standIns = path.join(root, "bin");
for (const dir of [state, home, standIns, path.join(root, "tmp")]) fs.mkdirSync(dir, { mode: 0o700 });
for (const [name, version] of [["claude", "2.1.296 (Claude Code)"], ["codex", "codex-cli 0.200.0"]] as const) {
  fs.writeFileSync(path.join(standIns, name), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo ${JSON.stringify(version)}; exit 0; fi\nexit 1\n`, { mode: 0o755 });
}
const real = resolveLayout({ dev: true, home: realHome() });
const glibc = path.join(real.compatDir, "glibc-bookworm-x64");
const patchelfDir = fs.existsSync(real.toolsDir) ? fs.readdirSync(real.toolsDir).find((name) => name.startsWith("patchelf-")) : undefined;
const env: NodeJS.ProcessEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(OPEN_BOTS_|CLAUDE|CODEX|ANTHROPIC)/.test(name))),
  PATH: `${standIns}:${process.env.PATH ?? "/usr/bin:/bin"}`,
  HOME: home,
  TMPDIR: path.join(root, "tmp"),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: state,
  OPEN_BOTS_CACHE_DIR: cacheDir(),
  ...(fs.existsSync(path.join(glibc, "ld-linux-x86-64.so.2")) ? { OPEN_BOTS_GLIBC_DIR: glibc } : {}),
  ...(patchelfDir === undefined ? {} : { OPEN_BOTS_PATCHELF: path.join(real.toolsDir, patchelfDir, "bin", "patchelf") }),
};
/** Runs the launcher's command to its end, off this thread. */
const openbots = (...args: ReadonlyArray<string>) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { env, cwd: root, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (chunk) => (err += String(chunk)));
    child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`openbots ${args[0]}: exit ${code}: ${err.slice(-600)}`))));
  });
/** A page of its own: the launcher's web server is what is asked, whatever it serves, so no build is needed. */
const webRoot = path.join(root, "web");
fs.mkdirSync(webRoot);
fs.writeFileSync(path.join(webRoot, "index.html"), "<!doctype html><title>page</title>\n");
const started = ["--web-root", webRoot, "--web-port", String(webPort), "--port", String(t3Port), "--control-port", String(controlPort), "--with-claude"];
const url = `http://127.0.0.1:${controlPort}`;
const token = () => fs.readFileSync(path.join(state, "control", "token"), "utf8").trim();
type Size = { readonly bytes: number; readonly folders: number; readonly locked?: boolean };
const record = () => (JSON.parse(fs.readFileSync(path.join(state, "control", "bots-settings.state.json"), "utf8")) as { settingsSize: Size }).settingsSize;
const ensure = async () => {
  const at = performance.now();
  const response = await fetch(`${url}/v1/bots-provider/ensure`, { method: "POST", headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" }, body: "{}" });
  if (!response.ok) throw new Error(`the ensure answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  await response.arrayBuffer();
  return Math.round(performance.now() - at);
};
/**
 * Until the launcher has counted `count` folders, writes nothing now, and has written nothing for 20 s.
 * By when the record was written, never by the time in it: that is when its pass began, so a pass of
 * 20 s would end the watch at once and leave the start's next pass to be counted as the ensure's.
 */
const quiet = async (count: number) => {
  const control = path.join(state, "control");
  for (const deadline = Date.now() + 600_000; Date.now() < deadline; await sleep(500)) {
    if (fs.existsSync(path.join(control, "bots-settings.lock"))) continue;
    if (record().folders === count && Date.now() - fs.statSync(path.join(control, "bots-settings.state.json")).mtimeMs > 20_000) return;
  }
  throw new Error(`the launcher never settled on ${count} folders`);
};
/** Every answer over 50 ms, added up. */
const inAll = (seen: Seen) => seen.slow.reduce((sum, ms) => sum + ms, 0);
const load = () => os.loadavg()[0]!.toFixed(1);

/** A process that only answers, for the computer's own share of a silence. */
const idle = spawn(process.execPath, ["-e", `require("node:http").createServer((_q, r) => r.end("{}")).listen(0, "127.0.0.1", function () { console.log(this.address().port); })`], { stdio: ["ignore", "pipe", "ignore"] });
const idlePort = await new Promise<number>((resolve) => idle.stdout.once("data", (chunk) => resolve(Number(String(chunk)))));

let longest = 0;
let failed = false;
// The install's own command: it knows what it started.
const stop = () => spawnSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", "stop"], { env, cwd: root, stdio: "ignore" });
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => (idle.kill(), stop(), removeState(root), process.exit(1)));
try {
  say("| Bot folders | run | written | silence after a start, longest (ms) | in all (ms) | over 50 ms | silence in an ensure asked for, longest (ms) | in all (ms) | the web page: after a start, longest (ms) | in all (ms) | in the ensure, longest (ms) | that ensure (ms) | an idle server, longest (ms): after the start, in the ensure | load |");
  say("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  await openbots("start", ...started);
  await ensure();
  for (let run = 1; run <= runs; run += 1) {
    fs.rmSync(path.join(state, "projects"), { recursive: true, force: true });
    for (const count of counts) {
      for (let index = 0; index < count; index += 1) fs.mkdirSync(path.join(state, "projects", `filler-bot-${String(index).padStart(4, "0")}`), { recursive: true });
      const probe = new Worker(PROBE, { eval: true, workerData: { url: `${url}/v1/health`, token: token() } });
      const page = new Worker(PROBE, { eval: true, workerData: { url: `http://127.0.0.1:${webPort}/`, token: "none" } });
      const beside = new Worker(PROBE, { eval: true, workerData: { url: `http://127.0.0.1:${idlePort}/`, token: "none" } });
      const ask = (of: Worker) => new Promise<Seen>((resolve) => (of.once("message", resolve), of.postMessage("take")));
      const take = () => Promise.all([ask(probe), ask(page), ask(beside)]);
      await openbots("restart", ...started);
      await quiet(count);
      const [start, startPage, startBeside] = await take();
      const took = await ensure();
      await sleep(500);
      const [asked, askedPage, askedBeside] = await take();
      probe.postMessage("stop");
      page.postMessage("stop");
      beside.postMessage("stop");
      const size = record();
      if (start.answers === 0 || startPage.answers === 0 || size.folders !== count) throw new Error(`the launcher answered ${start.answers} times, its web page ${startPage.answers} times, and counted ${size.folders} of ${count} folders`);
      longest = Math.max(longest, start.longest, asked.longest, startPage.longest, askedPage.longest);
      say(`| ${count} | ${run} | ${size.locked === true ? "lock-down" : "in full"}, ${size.bytes} bytes in full | ${Math.round(start.longest)} | ${inAll(start)} | ${start.slow.join(", ") || "none"} | ${Math.round(asked.longest)} | ${inAll(asked)} | ${Math.round(startPage.longest)} | ${inAll(startPage)} | ${Math.round(askedPage.longest)} | ${took} | ${Math.round(startBeside.longest)}, ${Math.round(askedBeside.longest)} | ${load()} |`);
    }
  }
} catch (error) {
  failed = true;
  say(`FAIL ${(error as Error).stack}`);
} finally {
  idle.kill();
  const stopped = stop().status === 0;
  if (!stopped) {
    failed = true;
    say("FAIL its OpenBots did not stop");
  }
  if (values.keep || !stopped) say(`kept: ${root}`);
  else removeState(root);
}
say(`longest silence: ${Math.round(longest)} ms`);
process.exit(failed || (values["max-silence"] !== undefined && longest > Number(values["max-silence"])) ? 1 : 0);
