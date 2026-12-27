#!/usr/bin/env node
// `openbots connect` end to end (docs/hld/connect-like-t3.md §6), OFFLINE: the "remote computer" is a
// network namespace on this machine (`unshare -Urn`: its own loopback, no network, no way to the
// user's servers) running a throwaway install of this checkout's launcher on private ports; the
// system ssh is a stand-in on PATH (scripts/qa/fake-ssh.mjs: it runs commands in the namespace and
// holds real local forwards into it); the browser opener is a stand-in that hands the link to a
// headless Chrome (scripts/qa/cdp.mjs). Checks: a taken local port is refused before any tunnel;
// connect starts the stopped install, pairs a browser through the tunnel (the link only in the
// browser, never in the output or an ssh argv), comes back after the tunnel drops (the browser stays
// paired), Ctrl-C closes the forwards and leaves the remote running; then the one-file build
// (.cache/pack/openbots-connect.mjs, `npm run pack`) with --remote-home does the same pairing.
//
//   node scripts/qa/connect-e2e.mjs [--web-port 5395 --server-port 4995 --control-port 4996]
//        [--connect-file FILE] [--keep]
// Needs the built web app (apps/bot-web/dist), the chat server `npm run setup` cached, unshare and
// nsenter. About two minutes.
import "../lib/privateHome.mjs";

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { busyLocalPorts } from "../../apps/openbots/src/connect.mjs";
import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";
import { signalEach, signalGroup, treeOf } from "../lib/ownProcesses.mjs";
import { onInterrupt } from "../lib/onInterrupt.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5395" },
    "server-port": { type: "string", default: "4995" },
    "control-port": { type: "string", default: "4996" },
    "connect-file": { type: "string", default: path.join(repo, ".cache", "pack", "openbots-connect.mjs") },
    keep: { type: "boolean", default: false },
  },
});
const ports = { web: Number(values["web-port"]), server: Number(values["server-port"]), control: Number(values["control-port"]) };
// The user's servers, the shared dev stack and the owner's test install: never.
const NEVER = new Set([3773, 3774, 4773, 4779, 5174, 4883, 4889, 5284]);
for (const port of Object.values(ports)) if (NEVER.has(port)) throw new Error(`port ${port} is not a private port; pick others`);

const say = (message) => process.stdout.write(`[connect-e2e] ${message}\n`);
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `: ${detail}` : ""}`);
};

if (spawnSync("unshare", ["-Urn", "true"]).status !== 0) {
  say("SKIP: `unshare -Urn` does not work here (the remote computer is a network namespace)");
  process.exit(2);
}
if (!fs.existsSync(path.join(repo, "apps", "bot-web", "dist", "index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const busyNow = await busyLocalPorts(ports);
if (busyNow.length > 0) throw new Error(`port ${busyNow.join(", ")} is taken here; pick others`);

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-connect-e2e-")));
const remoteHome = path.join(scratch, "remote");
const binDir = path.join(scratch, "bin");
const openedFile = path.join(scratch, "opened");
const fakeSsh = path.join(repo, "scripts", "qa", "fake-ssh.mjs");
const launcher = path.join(repo, "apps", "openbots", "bin", "openbots.mjs");
fs.mkdirSync(path.join(remoteHome, ".local", "bin"), { recursive: true });
fs.mkdirSync(binDir);
const q = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;
/** The remote's `openbots`: what `openbots setup` writes (its own state dir unless OPEN_BOTS_HOME is set), or without that default. */
const writeShim = (withHome) =>
  fs.writeFileSync(
    path.join(remoteHome, ".local", "bin", "openbots"),
    ["#!/bin/sh", ...(withHome ? [`[ -n "\${OPEN_BOTS_HOME:-}" ] || OPEN_BOTS_HOME=${q(path.join(remoteHome, "state"))}`, "export OPEN_BOTS_HOME"] : []), `exec ${q(process.execPath)} ${q(launcher)} "$@"`, ""].join("\n"),
    { mode: 0o755 },
  );
writeShim(true);
fs.writeFileSync(path.join(binDir, "ssh"), `#!/bin/sh\nexec ${q(process.execPath)} ${q(fakeSsh)} "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(binDir, "xdg-open"), `#!/bin/sh\nprintf '%s\\n' "$1" >> ${q(openedFile)}\n`, { mode: 0o755 });

// The remote computer.
const relay = spawn("unshare", ["-Urn", "sh", "-c", 'ip link set lo up 2>/dev/null || /sbin/ip link set lo up; exec "$0" "$@"', process.execPath, fakeSsh, "--relay", scratch], { stdio: ["ignore", "inherit", "inherit"], detached: true });
const relayPidFile = path.join(scratch, "relay.pid");
for (let i = 0; i < 100 && !fs.existsSync(relayPidFile); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
const relayPid = fs.readFileSync(relayPidFile, "utf8").trim();
const remoteEnv = { PATH: process.env.PATH, HOME: remoteHome, LANG: process.env.LANG ?? "C.UTF-8", OPEN_BOTS_CACHE_DIR: cacheDir() };
const remote = (args) => spawnSync("nsenter", ["-t", relayPid, "-U", "-n", "--preserve-credentials", "--", path.join(remoteHome, ".local", "bin", "openbots"), ...args], { encoding: "utf8", env: remoteEnv, cwd: remoteHome });
// This computer: the stand-in ssh and browser opener first on PATH, a desktop session, not over SSH.
const localEnv = { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH}`, DISPLAY: ":99", FAKE_SSH_DIR: scratch, FAKE_SSH_HOME: remoteHome, OPEN_BOTS_CACHE_DIR: remoteEnv.OPEN_BOTS_CACHE_DIR };
for (const name of ["SSH_CONNECTION", "SSH_TTY", "WAYLAND_DISPLAY", "OPEN_BOTS_DEV", "OPEN_BOTS_HOME"]) delete localEnv[name];

let chrome = null;
const running = new Set();
function cleanup() {
  for (const child of running) child.kill("SIGTERM");
  const stopped = remote(["stop"]);
  if (stopped.status !== 0) say(`remote stop: ${stopped.stderr.trim()}`);
  signalGroup(relay);
  if (values.keep || stopped.status !== 0) say(`kept ${scratch}`);
  else removeState(scratch);
}

onInterrupt(cleanup);

/** `connect` as a child: its output, a promise of its exit, and waiting for a line. */
function connect(command, args) {
  const child = spawn(process.execPath, [...command, ...args], { env: localEnv, stdio: ["ignore", "pipe", "pipe"] });
  running.add(child);
  const run = { out: "", err: "", child };
  child.stdout.on("data", (chunk) => (run.out += chunk));
  child.stderr.on("data", (chunk) => (run.err += chunk));
  run.exit = new Promise((resolve) => child.on("exit", (code) => {
    running.delete(child);
    resolve(code);
  }));
  run.until = async (pattern, timeoutMs = 240_000) => {
    const deadline = Date.now() + timeoutMs;
    while (!pattern.test(run.out)) {
      if (Date.now() > deadline || child.exitCode !== null) throw new Error(`no ${pattern} in connect's output:\n${run.out}\n${run.err}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  return run;
}
/** Whole lines only: the last piece is empty, or a link still being written. */
const openedLinks = () => (fs.existsSync(openedFile) ? fs.readFileSync(openedFile, "utf8").split("\n").slice(0, -1) : []);
/** The links opened so far, once there are `count`: connect goes on when the opener has started, and that one writes the link a moment later. */
async function linksOpened(count) {
  for (const deadline = Date.now() + 20_000; openedLinks().length < count; ) {
    if (Date.now() > deadline) throw new Error(`the browser opener got ${openedLinks().length} links, not ${count}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return openedLinks();
}
const sshCalls = () => fs.readFileSync(path.join(scratch, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
const tunnels = () => (fs.existsSync(path.join(scratch, "tunnels.jsonl")) ? fs.readFileSync(path.join(scratch, "tunnels.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
const secretsOf = (link) => {
  const fragment = new URLSearchParams(new URL(link).hash.slice(1));
  return [fragment.get("token"), fragment.get("controlTicket"), fragment.get("controlToken")].filter(Boolean);
};

try {
  // A first start records the install's ports there; then it is stopped, so connect has to start it.
  say("starting the remote install once (records its ports), then stopping it …");
  const first = remote(["start", "--quiet", "--port", String(ports.server), "--web-port", String(ports.web), "--control-port", String(ports.control)]);
  if (first.status !== 0) throw new Error(`the remote install did not start:\n${first.stdout}\n${first.stderr}`);
  const stop = remote(["stop"]);
  if (stop.status !== 0) throw new Error(`the remote install did not stop: ${stop.stderr}`);
  check("the remote's ports are not reachable from here before connect", (await busyLocalPorts(ports)).length === 0);

  // 1. A taken local port: one line, no tunnel.
  const net = await import("node:net");
  const holder = net.createServer();
  await new Promise((resolve) => holder.listen(ports.web, "127.0.0.1", resolve));
  const refused = connect([launcher, "connect"], ["me@box"]);
  const refusedCode = await refused.exit;
  holder.close();
  check("a local port another program holds is refused with one line", refusedCode === 1 && new RegExp(`error: port ${ports.web} on this computer is taken`).test(refused.err) && refused.err.trim().split("\n").length === 1, refused.err);
  check("… before any tunnel", tunnels().length === 0);

  // 2. Connect, pair a browser through the tunnel.
  const run = connect([launcher, "connect"], ["me@box"]);
  await run.until(/connected\. Ctrl-C disconnects/);
  check("connect reports the remote's real ports", run.out.includes(`web app :${ports.web}, server :${ports.server}, launcher API :${ports.control}`), run.out);
  const [link] = await linksOpened(1);
  check("the browser got one loopback pairing link on the remote's web port", openedLinks().length === 1 && link.startsWith(`http://127.0.0.1:${ports.web}/pair?host=`) && link.includes("#token="), link.split("#")[0]);
  chrome = await launchChrome();
  const page = await chrome.newPage();
  await page.goto(link);
  await page.waitFor("[data-testid=connection-status][data-state=connected]", { timeout: 60_000 });
  check("the browser paired through the tunnel (connected)", true);
  check("the page dropped the secrets from its URL", !(await page.evaluate("location.href")).includes("token=") && !(await page.evaluate("location.href")).includes("controlTicket="));
  // The opener's argv (the link) is readable by any local user: a one-time ticket, never the token.
  const masterToken = fs.readFileSync(path.join(remoteHome, "state", "control", "token"), "utf8").trim();
  check("the link carries a one-time launcher ticket, never the launcher token", link.includes("&controlTicket=") && !link.includes("controlToken") && !link.includes(masterToken));
  const replay = await chrome.newPage();
  await replay.goto(link);
  await replay.waitFor("[data-testid=pair-route] [role=alert]", { timeout: 30_000 });
  const replayed = String(await replay.evaluate(`document.querySelector("[data-testid=pair-route] [role=alert]").textContent`));
  // The way to a new link is the command in the block under the sentence (qa-fresh Q-26), with Copy.
  const replayCommand = String(await replay.evaluate(`document.querySelector("[data-testid=pair-route] [data-testid=command-line] code")?.textContent ?? ""`));
  check("the same link a second time is refused: its ticket was used", /already used/.test(replayed) && /command below/.test(replayed) && /openbots/.test(replayCommand) && / pair\b/.test(replayCommand), JSON.stringify({ replayed, replayCommand }));
  await replay.close?.();
  const calls = sshCalls();
  const execs = calls.filter((args) => !args.includes("-N"));
  const tunnelCalls = calls.filter((args) => args.includes("-N"));
  check("the remote exec is `sh -l -s` behind `--`", execs.every((args) => args.slice(-5).join(" ") === "-- me@box sh -l -s"), JSON.stringify(execs));
  check("the tunnel has T3's flags and the same port on both ends", tunnelCalls.length === 1 && ["ExitOnForwardFailure=yes", "ControlMaster=no", "ServerAliveInterval=15", "ServerAliveCountMax=3"].every((flag) => tunnelCalls[0].includes(flag)) && Object.values(ports).every((port) => tunnelCalls[0].includes(`127.0.0.1:${port}:127.0.0.1:${port}`)), JSON.stringify(tunnelCalls));

  // 3. The tunnel drops (ssh dies); connect brings it back, the browser stays paired.
  const [tunnel] = tunnels();
  signalEach(treeOf(run.child).filter((seen) => seen.pid === tunnel.pid), "SIGKILL");
  await run.until(/reconnected/, 60_000);
  check("a dropped tunnel comes back (with the backoff line)", /connection lost.*reconnecting in 1 s/.test(run.out), run.out);
  check("… through a new tunnel, and no new link", tunnels().length === 2 && openedLinks().length === 1);
  await page.goto(`http://127.0.0.1:${ports.web}/`);
  await page.waitFor("[data-testid=connection-status][data-state=connected]", { timeout: 60_000 });
  check("the browser is still paired after the reconnect", true);

  // 4. Ctrl-C.
  run.child.kill("SIGINT");
  const code = await run.exit;
  check("Ctrl-C ends connect cleanly", code === 0 && /disconnected; OpenBots keeps running on me@box/.test(run.out), `${code} ${run.err}`);
  check("… and closes the forwards here", (await busyLocalPorts(ports)).length === 0);
  const status = remote(["status", "--json"]);
  check("… and leaves the remote install running", status.status === 0 && JSON.parse(status.stdout).running === true, status.stderr);
  const everything = run.out + run.err + refused.out + refused.err + JSON.stringify(sshCalls());
  check("no pairing code, ticket or launcher token in connect's output or any ssh argv", [...secretsOf(link), masterToken].every((secret) => !everything.includes(secret)));

  // 5. The one-file build, with --remote-home (the remote's command doesn't name the install).
  if (fs.existsSync(values["connect-file"])) {
    writeShim(false);
    const file = path.join(scratch, "openbots-connect.mjs");
    fs.copyFileSync(values["connect-file"], file);
    const single = connect([file], ["me@box", "--remote-home", "~/state"]);
    await single.until(/connected\. Ctrl-C disconnects/);
    const [, second] = await linksOpened(2);
    check("the one file finds the install by --remote-home and opens a link", openedLinks().length === 2 && single.out.includes(path.join(remoteHome, "state")), single.out);
    const fresh = await chrome.newPage();
    await fresh.goto(second);
    await fresh.waitFor("[data-testid=connection-status][data-state=connected]", { timeout: 60_000 });
    check("… that pairs through its tunnel", true);
    single.child.kill("SIGINT");
    check("… and Ctrl-C ends it", (await single.exit) === 0 && (await busyLocalPorts(ports)).length === 0);
    check("… with no secret in its output", secretsOf(second).every((secret) => !(single.out + single.err).includes(secret)));
    // Any other folder there is not an install: refused before anything starts in it.
    const plain = connect([file], ["me@box", "--remote-home", "~"]);
    check("--remote-home on a folder that is no install is refused", (await plain.exit) === 1 && /no OpenBots install at /.test(plain.err) && !fs.existsSync(path.join(remoteHome, "run")), plain.err);
    writeShim(true);
  } else {
    say(`SKIP the one-file build: no ${values["connect-file"]} (npm run pack writes it)`);
  }
} catch (error) {
  check("the run finished", false, error.stack ?? String(error));
} finally {
  await chrome?.close();
  cleanup();
}
const failed = results.filter((result) => !result.ok);
say(`${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
