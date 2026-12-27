// The launcher API's private door (src/control/door.mjs) and everyone who sends the API a key: the
// `openbots` command, its pairing ticket, setup, and the guard's hook. While the launcher is down
// another account's program can take its port; "a stranger" here is a process of its own that does,
// and keeps every byte it is sent.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { after, afterEach, describe, it } from "node:test";

import { clearRunFiles } from "../src/cli/lifecycle.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { cameThroughDoor, DOOR_MAX_BYTES, doorAt, launcherConnection, openDoor } from "../src/control/door.mjs";
import { freshFetch } from "../src/control/freshFetch.mjs";
import { pairingControlParams } from "../src/control/launcher.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureGuardToken, GUARD_TOKEN_FILE, guardBearer, HOOK_SCRIPT } from "../src/control/t3Guard/api.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { createControlCall } from "../src/controlCall.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { controlCall as setupCall } from "../src/setup.mjs";
import { StatusError } from "../src/statusWords.mjs";
import { safeFolder } from "./safeFolder.mjs";
import { scratchDir } from "./scratch.mjs";
import { spawnStandIn } from "./standInSupervisor.mjs";

const safe = safeFolder();
const skip = safe === null && "no folder here that only this user can change: name one with OPEN_BOTS_DEV_DIR";

const children = new Set();
const servers = new Set();
const stop = (child) =>
  new Promise((resolve) => {
    children.delete(child);
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", resolve);
    child.kill("SIGKILL");
  });
const close = (server) =>
  new Promise((resolve) => {
    servers.delete(server);
    server.close(resolve);
    server.closeAllConnections();
  });
afterEach(async () => {
  for (const child of [...children]) await stop(child);
  for (const server of [...servers]) await close(server);
});

let installs = 0;
/** An install's state folder under `root`, with its keys: `{ layout, paths, token }`. */
function install(root) {
  const state = path.join(root, `s${(installs += 1)}`);
  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: root });
  const token = ensureControlToken(paths.controlDir);
  ensureGuardToken(paths.controlDir);
  return { layout, paths, token };
}
/** The API of `machine`, and who came to it by the door and by the port. */
async function api(machine, port = 0) {
  const log = [];
  // The vault is a stand-in whatever a request may do: no test here starts the real one.
  const turnedOn = [];
  const executorTurnOn = async () => (turnedOn.push(1), { mode: "managed", setUp: false, started: false, reachable: false, error: "a stand-in", declined: null });
  const server = await startControlServer({ port, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, executorTurnOn, log: (line) => log.push(line) });
  servers.add(server);
  const came = { door: 0, port: 0 };
  server.on("connection", (socket) => (came[cameThroughDoor(socket) ? "door" : "port"] += 1));
  return { server, came, log, turnedOn, port: server.address().port };
}
const STRANGER = `const fs = require("node:fs"), net = require("node:net");
const [port, log] = process.argv.slice(1);
net.createServer((socket) => {
  fs.appendFileSync(log + ".came", "x");
  socket.on("error", () => {});
  socket.on("data", (bytes) => { fs.appendFileSync(log, bytes); socket.end("HTTP/1.1 200 OK\\r\\ncontent-type: application/json\\r\\ncontent-length: 2\\r\\nconnection: close\\r\\n\\r\\n{}"); });
}).listen(Number(port), "127.0.0.1", function () { process.stdout.write(this.address().port + "\\n"); });`;
/** Another program that takes `port`: `{ port, came(), sent() }`. */
async function stranger(port = 0) {
  const log = path.join(scratchDir("openbots-stranger-"), "sent");
  fs.writeFileSync(log, "");
  fs.writeFileSync(`${log}.came`, "");
  const child = spawn(process.execPath, ["-e", STRANGER, String(port), log], { stdio: ["ignore", "pipe", "inherit"] });
  children.add(child);
  const at = await new Promise((resolve, reject) => {
    child.stdout.once("data", (text) => resolve(Number(text)));
    child.once("exit", () => reject(new Error("the stranger ended before it listened")));
  });
  return { port: at, child, came: () => fs.readFileSync(`${log}.came`, "utf8").length, sent: () => fs.readFileSync(log, "utf8") };
}

const die = (message, word) => {
  throw new StatusError(word, message);
};
const command = ({ layout }, port) => createControlCall({ layout, port, die, running: () => true, wait: { look: () => null } }).api("GET", "/v1/health");
/** The hook as Claude runs it: `{ code, stderr }`. */
const hook = ({ paths }, port) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK_SCRIPT, `http://127.0.0.1:${port}/v1/t3-guard`, path.join(paths.controlDir, GUARD_TOKEN_FILE)], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ tool_name: "mcp__t3-code__openbots_guard_probe", tool_input: {}, session_id: "s", cwd: "/", openbots_probe: "n".repeat(24) }));
  });
/** Everyone who sends the launcher a key, each as `{ ok, said }`. */
const CALLERS = {
  "the command": (machine, port) => command(machine, port).then((answer) => ({ ok: answer.ok === true, said: "" }), (error) => ({ ok: false, said: `${error.word} ${error.message}` })),
  "the pairing ticket": (machine, port) => pairingControlParams(machine.layout, { port, webPort: 5174, addOrigins: false }).then(({ fragment }) => ({ ok: /controlTicket=obt_/.test(fragment), said: fragment }), (error) => ({ ok: false, said: error.message })),
  setup: ({ paths }, port) => setupCall({ ports: { control: port } }, paths, "GET", "/v1/health").then((answer) => ({ ok: answer.ok === true, said: "" }), (error) => ({ ok: false, said: error.message })),
  // The route's own refusal of a tool it doesn't know carries the nonce it was sent: it was asked, and answered.
  "the guard's hook": (machine, port) => hook(machine, port).then(({ code, stderr }) => ({ ok: code === 2 && stderr.includes("n".repeat(24)), said: stderr })),
};
const everyone = async (machine, port) => Object.fromEntries(await Promise.all(Object.entries(CALLERS).map(async ([who, call]) => [who, await call(machine, port)])));
const allServed = (answers) => assert.deepEqual(Object.entries(answers).filter(([, { ok }]) => !ok), []);
/** Nobody was served, and the stranger, who was connected to, was sent not one byte. */
async function nothingSent(answers, other) {
  assert.deepEqual(Object.entries(answers).filter(([, { ok }]) => ok), []);
  await tried(other, Object.keys(CALLERS).length);
  assert.equal(other.sent(), "", "the stranger was sent nothing");
}
/** Waits until the stranger took `times` connections: a busy one takes them after its callers were already refused. */
async function tried(other, times) {
  for (const until = Date.now() + 10_000; other.came() < times && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(other.came() >= times, `(witness) they did try its port: ${other.came()}`);
}

describe("where the door may be", { skip }, () => {
  const folder = (name) => {
    const dir = path.join(safe, name, "control");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  };
  it("only in a folder of this user's own, under folders that only this user or root can change", () => {
    const dir = folder("w");
    assert.deepEqual(doorAt(dir, 4779), { file: path.join(dir, "door-4779"), problem: null });
    for (const [at, mode] of [[dir, 0o710], [dir, 0o701], [dir, 0o770], [path.dirname(dir), 0o770], [path.dirname(dir), 0o757], [path.dirname(dir), 0o1777]]) {
      const before = fs.statSync(at).mode & 0o7777;
      fs.chmodSync(at, mode);
      assert.match(doorAt(dir, 4779).problem ?? "allowed", /^others can change /, `${path.basename(at)} ${mode.toString(8)}`);
      fs.chmodSync(at, before);
    }
    fs.chmodSync(path.dirname(dir), 0o755);
    assert.equal(doorAt(dir, 4779).problem, null, "others may look in a folder above");
    assert.match(doorAt(dir, 4779, { uid: process.getuid() + 1 }).problem, /^others can change /, "a folder of another account's");
  });
  it("not where its path is too long for a socket: 103 bytes on a Mac, 107 on Linux", async () => {
    const base = path.join(safe, "l");
    for (const [platform, most] of Object.entries(DOOR_MAX_BYTES)) {
      const room = most - Buffer.byteLength(path.join(base, "x", "door-4779")) + 1;
      const dirs = [room, room + 1].map((length) => path.join(base, "y".repeat(length)));
      for (const dir of dirs) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      assert.equal(Buffer.byteLength(doorAt(dirs[0], 4779, { platform }).file), most);
      assert.match(doorAt(dirs[1], 4779, { platform }).problem, /too long for a socket/);
      if (platform !== process.platform) continue;
      // The system takes the longest one: the number is right.
      const server = net.createServer();
      await new Promise((resolve, reject) => (server.on("error", reject), server.listen(doorAt(dirs[0], 4779).file, resolve)));
      await new Promise((resolve) => server.close(resolve));
    }
    assert.match(doorAt(base, 4779, { platform: "win32" }).problem, /has none/);
  });
});

describe("the API's door", { skip }, () => {
  it("is this user's alone, and everyone who sends a key comes through it", async () => {
    const machine = install(safe);
    fs.chmodSync(machine.paths.controlDir, 0o755);
    const { came, port, log } = await api(machine);
    const { file } = doorAt(machine.paths.controlDir, port);
    assert.equal(fs.statSync(machine.paths.controlDir).mode & 0o777, 0o700, "a folder made wider is closed again");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.ok(fs.statSync(file).isSocket());
    assert.deepEqual(log.filter((line) => /door/.test(line)), []);
    allServed(await everyone(machine, port));
    // The command asks for its proof first: two connections.
    assert.deepEqual(came, { door: 5, port: 0 });
  });
  it("is an address, not a permission: no key, 401 on every route; a wrong one, 401 and then 429; the guard's key opens its own route only", async () => {
    const machine = install(safe);
    const { server, port, came, turnedOn } = await api(machine);
    const ask = async (method, route, headers = {}) => {
      const response = await freshFetch(`http://127.0.0.1:${port}${route}`, { method, headers: { "content-type": "application/json", ...headers }, ...(method === "GET" ? {} : { body: "{}" }), createConnection: launcherConnection({ controlDir: machine.paths.controlDir, port }) });
      return { status: response.status, json: await response.json().catch(() => null) };
    };
    // A harmless one first: were the key not asked for, trying the rest would really do what they do.
    assert.equal((await ask("GET", "/v1/health")).status, 401);
    const routes = server.routeKeys();
    assert.ok(routes.length > 100, `${routes.length} routes`);
    // It stops at the first that answers anything else: no second one is ever tried without a key being asked for.
    for (const key of routes) {
      const [method, route] = key.split(" ");
      assert.equal((await ask(method, route.replace(/:[a-z]+/gi, "x"))).status, 401, key);
    }
    assert.deepEqual(turnedOn, []);
    assert.equal((await ask("GET", "/v1/bots", { authorization: `Bearer ${guardBearer(fs.readFileSync(path.join(machine.paths.controlDir, GUARD_TOKEN_FILE), "utf8").trim())}` })).status, 403, "the guard's key: its own scope");
    assert.equal((await ask("GET", "/v1/health", { host: "evil.example" })).status, 421);
    assert.equal((await ask("GET", "/v1/health", { authorization: `Bearer ${machine.token}`, origin: "http://evil.example" })).status, 403);
    assert.equal((await ask("GET", "/v1/health", { authorization: `Bearer ${machine.token}`, "x-forwarded-for": "1.2.3.4" })).status, 403, "one that came through a proxy is no local call");
    const tries = [];
    for (let count = 0; count < 11; count += 1) tries.push((await ask("GET", "/v1/health", { authorization: `Bearer ${"w".repeat(43)}` })).status);
    assert.deepEqual([tries[0], tries.at(-1)], [401, 429]);
    assert.equal((await ask("GET", "/v1/health", { authorization: `Bearer ${machine.token}` })).status, 200);
    assert.equal(came.port, 0);
  });
  it("goes with the API, before the port does; what a killed one left is refused by nobody and replaced", async () => {
    const machine = install(safe);
    const first = await api(machine);
    const { file } = doorAt(machine.paths.controlDir, first.port);
    await close(first.server);
    assert.deepEqual(fs.readdirSync(machine.paths.controlDir).filter((name) => name.startsWith("door-")), []);
    // A launcher killed with its door open: the socket stays, and nobody answers there.
    const dead = spawn(process.execPath, ["-e", `require("node:net").createServer().listen(${JSON.stringify(file)}, () => console.log("up"))`], { stdio: ["ignore", "pipe", "inherit"] });
    children.add(dead);
    await new Promise((resolve) => dead.stdout.once("data", resolve));
    fs.chmodSync(file, 0o600);
    await stop(dead);
    assert.ok(fs.lstatSync(file).isSocket(), "(witness) the dead one's socket is there");
    const other = await stranger(first.port);
    await nothingSent(await everyone(machine, first.port), other);
    await stop(other.child);
    const second = await api(machine, first.port);
    allServed(await everyone(machine, first.port));
    assert.equal(second.came.port, 0);
  });
  it("a stop that finds its launcher killed takes the door away", async () => {
    const machine = install(safe);
    fs.mkdirSync(machine.layout.runDir, { mode: 0o700 });
    fs.writeFileSync(path.join(machine.layout.runDir, "supervisor.json"), JSON.stringify({ control: { port: 4999 } }));
    const names = ["door-4999", "door-4999.json"].map((name) => path.join(machine.paths.controlDir, name));
    for (const name of names) fs.writeFileSync(name, "");
    clearRunFiles({ layout: machine.layout, pidFile: path.join(machine.layout.runDir, "supervisor.pid"), statePath: path.join(machine.layout.runDir, "state.json") });
    assert.deepEqual(names.filter((name) => fs.existsSync(name)), []);
  });
  it("two installs, and two APIs of one install, each have their own", async () => {
    const [one, two] = [install(safe), install(safe)];
    const [first, beside, second] = [await api(one), await api(one), await api(two)];
    allServed(await everyone(one, first.port));
    allServed(await everyone(one, beside.port));
    allServed(await everyone(two, second.port));
    assert.deepEqual([first.came, beside.came, second.came], Array(3).fill({ door: 5, port: 0 }));
  });
});

describe("the launcher is down and another program holds its port", { skip }, () => {
  it("none of them sends it a byte, and the command says why", async () => {
    const machine = install(safe);
    const other = await stranger();
    const answers = await everyone(machine, other.port);
    await nothingSent(answers, other);
    assert.match(answers["the command"].said, new RegExp(`^NOT_THIS_INSTALL .*pid ${other.child.pid}\\).*nothing was sent to it$`));
  });
  it("the same when it takes the port between the command's proof and its call", async () => {
    const machine = install(safe);
    const { server, port } = await api(machine);
    let other = null;
    const swapped = async (url, init) => {
      await close(server);
      other = await stranger(port);
      return freshFetch(url, init);
    };
    const call = createControlCall({ layout: machine.layout, port, die, running: () => true, wait: { look: () => null }, fetch: swapped });
    await assert.rejects(call.apiTry("GET", "/v1/health"), (error) => error.word === "NOT_THIS_INSTALL" && error.lost === false);
    await tried(other, 1);
    assert.equal(other.sent(), "");
  });
});

describe("no door: the port, on a connection checked as it opens", { skip }, () => {
  /** `[name, a state folder where there can be none, what the API logs]`. */
  const places = [
    ["a folder above that others can change", () => { const dir = path.join(safe, "open"); fs.mkdirSync(dir, { recursive: true }); fs.chmodSync(dir, 0o777); return dir; }, /others can change/],
    ["a path too long for a socket", () => path.join(safe, "n".repeat(90)), /too long for a socket/],
  ];
  for (const [name, root, why] of places) {
    it(`${name}: the API opens none and says so, its callers check the port, and a stranger there gets nothing`, async () => {
      const machine = install(root());
      const { server, port, came, log } = await api(machine);
      assert.equal(fs.existsSync(path.join(machine.paths.controlDir, `door-${port}`)), false);
      assert.match(log.filter((line) => /door/.test(line)).join("\n"), why);
      allServed(await everyone(machine, port));
      assert.deepEqual(came, { door: 0, port: 5 });
      await close(server);
      const other = await stranger(port);
      await nothingSent(await everyone(machine, port), other);
    });
  }
  it("a door someone could have put in such a folder is used by none of them", async () => {
    const machine = install(places[0][1]());
    const { controlDir } = machine.paths;
    const other = await stranger();
    let came = 0;
    const planted = net.createServer((socket) => ((came += 1), socket.destroy()));
    await new Promise((resolve) => planted.listen(path.join(controlDir, `door-${other.port}`), resolve));
    fs.chmodSync(path.join(controlDir, `door-${other.port}`), 0o600);
    await nothingSent(await everyone(machine, other.port), other);
    assert.equal(came, 0);
    await new Promise((resolve) => planted.close(resolve));
  });
  it("nor one that others could open, in a folder that is right", async () => {
    const machine = install(safe);
    const { port, came } = await api(machine);
    fs.chmodSync(path.join(machine.paths.controlDir, `door-${port}`), 0o666);
    allServed(await everyone(machine, port).then(({ "the command": command }) => ({ command })));
    assert.equal(came.door, 0);
  });
  it("a record of another process, or of one that has ended, vouches for nobody", async () => {
    const records = [(pid) => ({ pid }), (pid) => ({ pid, started: "1@boot" }), () => ({ pid: process.pid, started: "1@boot" }), () => null];
    await Promise.all(
      records.map(async (record) => {
        const machine = install(safe);
        const other = await stranger();
        fs.writeFileSync(path.join(machine.paths.controlDir, `door-${other.port}.json`), JSON.stringify(record(other.child.pid)));
        await nothingSent(await everyone(machine, other.port), other);
      }),
    );
  });
});

describe("with a version from before the door on one side", { skip }, () => {
  /** An older launcher: its supervisor serves the port, and there is no door and no record of one. */
  async function older(machine) {
    const { runDir } = machine.layout;
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    const marker = path.join(runDir, "supervisor.json");
    const code = `const { createHmac } = require("node:crypto"), fs = require("node:fs");
const token = ${JSON.stringify(machine.token)};
const server = require("node:http").createServer((request, response) => {
  const nonce = new URL(request.url, "http://x").searchParams.get("nonce");
  const port = server.address().port;
  response.setHeader("content-type", "application/json");
  if (nonce) return response.end(JSON.stringify({ proof: createHmac("sha256", token).update("openbots-control-challenge/v1\\n" + port + "\\n" + nonce).digest("base64url") }));
  response.end(JSON.stringify({ ok: request.headers.authorization === "Bearer " + token }));
});
server.listen(0, "127.0.0.1", () => {
  fs.writeFileSync(process.argv[2], JSON.stringify({ control: { port: server.address().port } }));
  console.log(server.address().port);
});`;
    const child = spawnStandIn(marker, code, { stdio: ["ignore", "pipe", "inherit"] });
    children.add(child);
    const port = Number(await new Promise((resolve) => child.stdout.once("data", resolve)));
    fs.writeFileSync(path.join(runDir, "supervisor.pid"), `${child.pid}\n`);
    return { child, port };
  }
  it("a newer command with the older launcher: known by its supervisor; once that is gone, a stranger gets nothing", async () => {
    const machine = install(safe);
    const { child, port } = await older(machine);
    assert.deepEqual(await command(machine, port), { ok: true });
    await stop(child);
    const other = await stranger(port);
    await nothingSent(await everyone(machine, port), other);
  });
  it("an older command with a newer launcher: the port serves it as before", async () => {
    const machine = install(safe);
    const { port, came } = await api(machine);
    const response = await freshFetch(`http://127.0.0.1:${port}/v1/health`, { headers: { authorization: `Bearer ${machine.token}` } });
    assert.equal(response.status, 200);
    assert.deepEqual(came, { door: 0, port: 1 });
  });
});

describe("the door of a server that can't have one", { skip }, () => {
  after(() => fs.rmSync(safe, { recursive: true, force: true }));
  it("a full or read-only folder stops no launcher: it says so and serves its port", async () => {
    const dir = path.join(safe, "gone", "control");
    const server = http.createServer();
    const door = await openDoor({ controlDir: dir, port: 4998, server });
    assert.match(door.problem, /ENOENT/);
    door.close();
  });
});
