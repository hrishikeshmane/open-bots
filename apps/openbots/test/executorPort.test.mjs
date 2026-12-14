// A managed Executor's port. A first setup takes the default or the next free port up; a port asked
// for wins or fails loudly; a recorded port someone else took is refused with who holds it and the
// fix, never moved silently (every Bot's apps carry its address). A move the owner asks for reaches
// the Bots at the launcher's next start. Taken ports are real listeners this test opens; nothing is
// downloaded, and the one "Executor" is a stand-in that answers its API.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { DEFAULT_EXECUTOR_PORT, executorFirstPort, executorPortUser, freeExecutorPort, readExecutorConfig, writeExecutorConfig } from "../src/control/executor.mjs";
import { sidecarStatus, stopSidecar } from "../src/control/executorSidecar.mjs";
import { writeEndpoints } from "../src/control/endpoints.mjs";
import { applyGrants } from "../src/control/grants.mjs";
import { executorCommand, managedExecutorTrouble, setUpExecutor, turnOnExecutor } from "../src/executorCli.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { portBindError } from "../src/ports.mjs";
import { freePorts } from "./freePorts.mjs";

const PROD = DEFAULT_EXECUTOR_PORT.prod;
const roots = [];
const listeners = [];
after(async () => {
  for (const server of listeners) await new Promise((resolve) => server.close(resolve));
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A fresh install's state (`dev: true`: a contributor's dev launcher). */
function machine({ dev = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-executor-port-")));
  roots.push(root);
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev, env: dev ? { OPEN_BOTS_DEV_DIR: state } : { OPEN_BOTS_HOME: state } });
  return { root, layout, paths: controlPaths(layout, { home: root }) };
}

const listen = async (port) => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return server;
};

/** A port another program holds: a listener of this test's, open until `release()`. */
async function heldPort() {
  const server = await listen(0);
  listeners.push(server);
  return { port: server.address().port, release: () => new Promise((resolve) => server.close(resolve)) };
}

/** A bind check that says `busy` ports are taken (EADDRINUSE) and the rest free, recording every port it was asked about. */
function binds(busy = () => false) {
  const asked = new Set();
  const bindError = async (port) => (asked.add(port), busy(port) ? "EADDRINUSE" : null);
  return { asked, bindError };
}

/** The real bind check for `port` only: no other port (the defaults among them) is touched. */
const onlyReal = (port) => (candidate, host) => (candidate === port ? portBindError(candidate, host) : null);

/** `say` and `die` as the CLI has them; `die` throws `{ message, word }`. */
function cli() {
  const said = [];
  return {
    said,
    say: (line) => said.push(line),
    die: (message, word) => {
      throw Object.assign(new Error(message), { word });
    },
  };
}

const noDownload = async () => {
  throw new Error("no download in this test");
};

describe("a first managed setup picks its port", () => {
  it("the default, when it is free; nothing said about another", async () => {
    const m = machine();
    const io = cli();
    await executorCommand("setup", {}, m.layout, { ...io, bindError: binds().bindError });
    assert.equal(readExecutorConfig(m.paths).config.url, `http://127.0.0.1:${PROD}`);
    assert.ok(!io.said.some((line) => /in use/.test(line)), io.said.join("\n"));
  });

  it("the default taken: the next free one up is recorded and said, by `executor setup` and by the launcher's start", async () => {
    const m = machine();
    const io = cli();
    await executorCommand("setup", {}, m.layout, { ...io, bindError: binds((port) => port === PROD || port === PROD + 1).bindError });
    assert.equal(readExecutorConfig(m.paths).config.url, `http://127.0.0.1:${PROD + 2}`);
    assert.ok(io.said.includes(`port ${PROD} is in use on this computer, so Executor uses port ${PROD + 2}`), io.said.join("\n"));

    const dev = machine({ dev: true });
    await assert.rejects(turnOnExecutor(dev.paths, { dev: true, hostProblem: null, bindError: binds((port) => port === DEFAULT_EXECUTOR_PORT.dev).bindError, ensureRuntime: noDownload }), (error) => error.reason === "install");
    assert.equal(readExecutorConfig(dev.paths, { dev: true }).config.url, `http://127.0.0.1:${DEFAULT_EXECUTOR_PORT.dev + 1}`, "recorded before the download, so every later start uses it");
  });

  it("never tries a port browsers refuse, the user's T3 ports, this launcher's or another OpenBots default", async () => {
    const m = machine();
    const pick = async (from, { dev = false } = {}) => {
      const check = binds((port) => port === from);
      return { port: await freeExecutorPort(m.paths, { dev, from, bindError: check.bindError }), asked: [...check.asked] };
    };
    assert.deepEqual(await pick(3772), { port: 3775, asked: [3772, 3775] }, "3773 and 3774 are the user's T3");
    assert.deepEqual(await pick(6664), { port: 6670, asked: [6664, 6670] }, "6665-6669 are browser-blocked");
    assert.deepEqual(await pick(4772), { port: 4774, asked: [4772, 4774] }, "4773 is this launcher's server");
    assert.deepEqual(await pick(4398), { port: 4400, asked: [4398, 4400] }, "4399 is a dev launcher's Executor");
    assert.deepEqual(await pick(4398, { dev: true }), { port: 4399, asked: [4398, 4399] }, "a dev launcher's own default is its first choice");
  });

  it("sees a real listener: the port after it is picked", async () => {
    const m = machine();
    const taken = await heldPort();
    const port = await freeExecutorPort(m.paths, { from: taken.port });
    assert.ok(port > taken.port && port < taken.port + 40, `${port} after ${taken.port}`);
  });

  it("none free: a clear error, and nothing recorded", async () => {
    const m = machine();
    const { bindError } = binds(() => true);
    await assert.rejects(freeExecutorPort(m.paths, { bindError }), (error) => error.reason === "port" && error.message === `no port from ${PROD} to ${PROD + 39} is free on this computer`);
    const io = cli();
    await assert.rejects(executorCommand("setup", {}, m.layout, { ...io, bindError }), (error) => error.word === "EXECUTOR_FAILED" && /pick a port with --executor-port/.test(error.message));
    assert.equal(readExecutorConfig(m.paths).config, null);
  });
});

describe("a stack on its own ports picks its Executor's port from them (qa-2 e-06)", () => {
  /** A launcher that started on `server` and `control` (control/launcher.mjs records them). */
  const started = (m, server, control = server + 1) => writeEndpoints(m.paths, { t3: `http://127.0.0.1:${server}`, control: `http://127.0.0.1:${control}` });
  const recordedPort = (m, dev) => Number(new URL(readExecutorConfig(m.paths, { dev }).config.url).port);

  it("the default ports keep the documented defaults; other ports move it as far as the server port moved", () => {
    const dev = machine({ dev: true });
    assert.equal(executorFirstPort(dev.paths, { dev: true }), DEFAULT_EXECUTOR_PORT.dev, "nothing recorded yet: 4773");
    started(dev, 4773, 4779);
    assert.equal(executorFirstPort(dev.paths, { dev: true }), DEFAULT_EXECUTOR_PORT.dev);
    started(dev, 6175, 6176);
    assert.equal(executorFirstPort(dev.paths, { dev: true }), DEFAULT_EXECUTOR_PORT.dev + 6175 - 4773);
    const prod = machine();
    started(prod, 5000, 5001);
    assert.equal(executorFirstPort(prod.paths), PROD + 5000 - 4773);
    started(prod, 1100, 1101);
    assert.equal(executorFirstPort(prod.paths), PROD, "a move below 1024 keeps the default");
  });

  it("two dev stacks on different ports, neither running apps yet, record different ports, neither the shared default", async () => {
    const ports = [];
    for (const server of [6175, 6478]) {
      const m = machine({ dev: true });
      started(m, server);
      await assert.rejects(turnOnExecutor(m.paths, { dev: true, env: {}, hostProblem: null, bindError: binds().bindError, ensureRuntime: noDownload }), (error) => error.reason === "install");
      ports.push(recordedPort(m, true));
    }
    assert.deepEqual(ports, [DEFAULT_EXECUTOR_PORT.dev + 6175 - 4773, DEFAULT_EXECUTOR_PORT.dev + 6478 - 4773]);
    assert.ok(!ports.includes(DEFAULT_EXECUTOR_PORT.dev), ports.join(", "));
  });

  it("a moved first choice that is taken goes up from there, and never lands on a default another install wants", async () => {
    const m = machine({ dev: true });
    started(m, 4774, 4790);
    const check = binds((port) => port === DEFAULT_EXECUTOR_PORT.dev + 1);
    assert.equal(await freeExecutorPort(m.paths, { dev: true, bindError: check.bindError }), DEFAULT_EXECUTOR_PORT.dev + 2);
    const back = machine({ dev: true });
    started(back, 4772, 4790);
    assert.equal(await freeExecutorPort(back.paths, { dev: true, bindError: binds((port) => port === DEFAULT_EXECUTOR_PORT.dev - 1).bindError }), DEFAULT_EXECUTOR_PORT.dev + 1, "4399 is the default stack's");
  });

  it("OPEN_BOTS_EXECUTOR_PORT names it: the launcher's start and `executor setup` record exactly that port", async () => {
    const m = machine({ dev: true });
    started(m, 6175);
    await assert.rejects(turnOnExecutor(m.paths, { dev: true, env: { OPEN_BOTS_EXECUTOR_PORT: "5432" }, hostProblem: null, bindError: binds().bindError, ensureRuntime: noDownload }), (error) => error.reason === "install");
    assert.equal(recordedPort(m, true), 5432);
    const prod = machine();
    await executorCommand("setup", {}, prod.layout, { ...cli(), env: { OPEN_BOTS_EXECUTOR_PORT: "5433" }, bindError: binds().bindError });
    assert.equal(recordedPort(prod, false), 5433);
    const flag = machine();
    await executorCommand("setup", { "executor-port": "5434" }, flag.layout, { ...cli(), env: { OPEN_BOTS_EXECUTOR_PORT: "5433" }, bindError: binds().bindError });
    assert.equal(recordedPort(flag, false), 5434, "--executor-port wins");
  });

  it("OPEN_BOTS_EXECUTOR_PORT is never another port: a taken one or no port is refused, nothing recorded; a recorded port stays", async () => {
    const m = machine({ dev: true });
    await assert.rejects(turnOnExecutor(m.paths, { dev: true, env: { OPEN_BOTS_EXECUTOR_PORT: "5432" }, hostProblem: null, bindError: binds((port) => port === 5432).bindError, ensureRuntime: noDownload }), (error) => error.reason === "port");
    await assert.rejects(turnOnExecutor(m.paths, { dev: true, env: { OPEN_BOTS_EXECUTOR_PORT: "apps" }, hostProblem: null, bindError: binds().bindError, ensureRuntime: noDownload }), /OPEN_BOTS_EXECUTOR_PORT takes a port/);
    assert.equal(readExecutorConfig(m.paths, { dev: true }).config, null);
    await executorCommand("setup", {}, m.layout, { ...cli(), env: {}, bindError: binds().bindError });
    const kept = recordedPort(m, true);
    await executorCommand("setup", {}, m.layout, { ...cli(), env: { OPEN_BOTS_EXECUTOR_PORT: "5435" }, bindError: binds().bindError });
    assert.equal(recordedPort(m, true), kept, "every Bot's apps carry the recorded address: only --executor-port moves it");
  });
});

describe("a port asked for wins, or fails loudly", () => {
  it("`executor setup --executor-port` on a taken port names who holds it and another to pick; nothing is recorded", async () => {
    const m = machine();
    const taken = await heldPort();
    await assert.rejects(executorCommand("setup", { "executor-port": String(taken.port) }, m.layout, { ...cli(), bindError: onlyReal(taken.port) }), (error) => {
      assert.equal(error.word, "EXECUTOR_FAILED");
      assert.match(error.message, new RegExp(`^port ${taken.port} on this computer is in use by another program \\(pid ${process.pid}, [^)]+\\); nothing changed: pick another with --executor-port, such as ${PROD}$`));
      return true;
    });
    assert.equal(readExecutorConfig(m.paths).config, null);
  });

  it("turnOnExecutor's `port`: refused before anything is written or downloaded, in words with no command and no Executor", async () => {
    const m = machine();
    const taken = await heldPort();
    await assert.rejects(turnOnExecutor(m.paths, { port: taken.port, hostProblem: null, ensureRuntime: () => assert.fail("downloaded") }), (error) => {
      assert.equal(error.reason, "port");
      assert.match(error.message, new RegExp(`^port ${taken.port} on this computer is in use by another program \\(pid ${process.pid}\\b`));
      assert.doesNotMatch(error.message, /Executor|`|openbots /);
      return true;
    });
    assert.equal(readExecutorConfig(m.paths).config, null);
  });

  it("a port no adapter could reach is refused as asked: browser-blocked, the user's T3", async () => {
    const m = machine();
    for (const [port, words] of [["6000", /browsers and Node refuse/], ["3773", /reserved/], ["eighty", /takes a port/]]) {
      await assert.rejects(executorCommand("setup", { "executor-port": port }, m.layout, cli()), (error) => error.word === "USAGE" && words.test(error.message));
    }
    assert.equal(readExecutorConfig(m.paths).config, null);
  });
});

describe("a recorded port someone else took", () => {
  it("the launcher's start refuses it (`reason: port`): no download, no sidecar, the address kept; the words have no command and no Executor", async () => {
    const m = machine();
    const taken = await heldPort();
    setUpExecutor(m.paths, { port: taken.port });
    let downloads = 0;
    await assert.rejects(turnOnExecutor(m.paths, { hostProblem: null, portSettleMs: 0, ensureRuntime: async () => (downloads += 1, noDownload()) }), (error) => {
      assert.equal(error.reason, "port");
      assert.match(error.message, new RegExp(`^port ${taken.port} on this computer is in use by another program \\(pid ${process.pid}\\b`));
      assert.doesNotMatch(error.message, /Executor|`|openbots /);
      return true;
    });
    assert.equal(downloads, 0);
    assert.equal(sidecarStatus(m.paths).running, false);
    assert.equal(readExecutorConfig(m.paths).config.url, `http://127.0.0.1:${taken.port}`, "never re-pointed by itself");
  });

  it("`openbots executor start` and `openbots status` name the holder and the fix", async () => {
    const m = machine();
    const taken = await heldPort();
    setUpExecutor(m.paths, { port: taken.port });
    await assert.rejects(executorCommand("start", {}, m.layout, { ...cli(), bindError: onlyReal(taken.port) }), (error) => {
      assert.equal(error.word, "EXECUTOR_FAILED");
      assert.match(
        error.message,
        new RegExp(`^port ${taken.port} on this computer is in use by another program \\(pid ${process.pid}, [^)]+\\), so Executor can't start there: stop that program, or move apps with \`openbots executor setup --executor-port ${PROD}\`, then \`openbots executor start\`$`),
      );
      return true;
    });
    assert.match(
      managedExecutorTrouble(m.layout),
      new RegExp(`^port ${taken.port} on this computer is in use by another program \\(pid ${process.pid}, [^)]+\\), so Executor can't start there: stop that program, or move apps with \`openbots executor setup --executor-port <a free port>\`, then \`openbots executor start\`$`),
    );
  });

  it("once that program is gone, the same start goes ahead, and status has nothing to say about the port", async () => {
    const m = machine();
    const taken = await heldPort();
    setUpExecutor(m.paths, { port: taken.port });
    await taken.release();
    await assert.rejects(turnOnExecutor(m.paths, { hostProblem: null, portSettleMs: 0, ensureRuntime: noDownload }), (error) => error.reason === "install", "past the port, on to the download");
    assert.doesNotMatch(managedExecutorTrouble(m.layout) ?? "", /in use/);
  });

  it("another OpenBots install's apps are named for what they are, never by their binary", () => {
    const m = machine();
    const executorAt = (exe) => executorPortUser(m.paths, 4312, { holder: () => "pid 4242, executor", info: () => ({ argv: [exe, "serve"] }) });
    assert.equal(executorAt("/home/pat/.openbots/executor/runtime/2.0.0-beta.37-linux-x64/executor"), "another OpenBots install's apps (pid 4242)");
    assert.equal(executorAt(path.join(m.paths.executorDir, "runtime", "2.0.0-beta.37-linux-x64", "executor")), "this install's apps, still running from an earlier start (pid 4242)");
    assert.equal(executorAt("/usr/local/bin/executor"), "another program (pid 4242, executor)");
    assert.equal(executorPortUser(m.paths, 4312, { holder: () => "pid 7, python3 http.server" }), "another program (pid 7, python3 http.server)");
    assert.equal(executorPortUser(m.paths, 4312, { holder: () => null }), null);
  });
});

describe("setting apps up again", () => {
  it("`executor setup` with no flag keeps a managed Executor's port, data dir, catalog and the origins the web app added", async () => {
    const m = machine();
    const [port] = await freePorts(1);
    const vault = path.join(m.root, "vault");
    const { config } = setUpExecutor(m.paths, { port, dataDir: vault, catalogUrl: "https://catalog.example.com/index.json" });
    writeExecutorConfig(m.paths, { ...config, localOrigins: ["http://127.0.0.1:8123"], callbackOrigins: ["http://127.0.0.1:5199"] });
    const io = cli();
    await executorCommand("setup", {}, m.layout, { ...io, bindError: binds(() => true).bindError });
    const again = readExecutorConfig(m.paths).config;
    assert.deepEqual(
      [again.url, again.dataDir, again.catalogUrl, again.localOrigins, again.callbackOrigins],
      [`http://127.0.0.1:${port}`, vault, "https://catalog.example.com/index.json", ["http://127.0.0.1:8123"], ["http://127.0.0.1:5199"]],
    );
    assert.ok(!io.said.some((line) => /moved|in use/.test(line)), io.said.join("\n"));
  });
});

// ---- moving it, with a stand-in Executor run by the real sidecar ----------------------------

/** The stand-in (`<runtime>/executor serve`, run by the sidecar): Executor's API for one app, Mail, behind the key the launcher minted. */
function standInExecutor() {
  const fs = require("node:fs");
  const http = require("node:http");
  const path = require("node:path");
  const key = JSON.parse(fs.readFileSync(path.join(process.env.EXECUTOR_DATA_DIR, "keys.json"), "utf8")).apiKey;
  const routes = {
    "/v1/apps": [{ id: "app_mail", slug: "mail", name: "Mail", owner: "local", activeDeployment: "dpl_1", requirements: { accounts: { mail: { scope: "user", provider: "prv_g", definition: { name: "Google", auth: { oauth: { type: "oauth2" } } } } } } }],
    "/v1/tools": { deployment: "dpl_1", accounts: { user: { mail: ["acc_1"] } }, items: [{ app: "app_mail", name: "messages.list", description: "List", inputSchema: { type: "object" }, readOnly: true }], routers: [] },
    "/v1/accounts": [{ id: "acc_1", provider: "prv_g", method: "oauth", label: "pat@example.com", description: null, owner: "local", createdAt: "2026-11-14T00:00:00Z" }],
  };
  http
    .createServer((req, res) => {
      const ok = req.headers.authorization === `Bearer ${key}`;
      const value = ok ? routes[new URL(req.url, "http://stand-in").pathname] : undefined;
      res.writeHead(!ok ? 401 : value === undefined ? 404 : 200, { "content-type": "application/json" }).end(JSON.stringify(value ?? { _tag: "NotFound", message: "no route" }));
    })
    .listen(Number(process.env.EXECUTOR_PORT), "127.0.0.1");
}

/** A runtime whose `executor` is the stand-in, as ensureExecutorRuntime would hand one over. */
function standInRuntime(m) {
  const dir = path.join(m.root, "runtime");
  fs.mkdirSync(dir, { recursive: true });
  const script = path.join(dir, "stand-in.cjs");
  fs.writeFileSync(script, `(${standInExecutor})();\n`);
  const binary = path.join(dir, "executor");
  fs.writeFileSync(binary, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)}\n`, { mode: 0o755 });
  return { dir, binary, version: "test", compat: null };
}

const T = "2026-11-14T07:30:00Z";

/** A saved Bot on the bots instance (its folder, bot.json and stored state), as creating one leaves it. */
function makeBot(m, slug) {
  const folder = path.join(m.paths.projectsDir, slug);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "bot.json"), JSON.stringify({ name: slug }));
  fs.mkdirSync(path.join(m.paths.botsStateDir, slug), { recursive: true });
  const state = {
    stateVersion: 1,
    slug,
    environmentId: "env-1",
    projectId: `project-${slug}`,
    workspaceRoot: folder,
    homeThreadId: "thread-1",
    previousThreadIds: [],
    placement: { section: null, pinned: false, hidden: false },
    primary: false,
    providerInstanceId: "claude-bots",
    model: null,
    install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: T, baseFiles: {} },
    trust: { origin: "authored" },
    routines: {},
    grants: [],
    generated: {},
    memory: { audiences: {} },
    rooms: [],
    createdAt: T,
    updatedAt: T,
  };
  fs.writeFileSync(path.join(m.paths.botsStateDir, slug, "state.json"), JSON.stringify(state));
  return folder;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

describe("a move the owner asks for", () => {
  it("`executor setup --executor-port` stops the one on the old port and says what starts it there; the launcher's start runs it on the new one", { timeout: 60_000 }, async () => {
    const m = machine();
    const [from, to] = await freePorts(2);
    setUpExecutor(m.paths, { port: from });
    const runtime = standInRuntime(m);
    try {
      const first = await turnOnExecutor(m.paths, { hostProblem: null, timeoutMs: 15_000, ensureRuntime: async () => runtime });
      assert.deepEqual([first.reachable, first.port], [true, from], first.error ?? "");
      const io = cli();
      await executorCommand("setup", { "executor-port": String(to) }, m.layout, io);
      assert.equal(readExecutorConfig(m.paths).config.url, `http://127.0.0.1:${to}`);
      assert.equal(sidecarStatus(m.paths).running, false, "the one serving the old port is stopped");
      assert.ok(io.said.some((line) => /^stopped Executor on port \d+ \(sidecar pid \d+\)$/.test(line)), io.said.join("\n"));
      assert.ok(io.said.includes(`apps moved from port ${from} to ${to}: \`openbots executor start\` starts them there, and every Bot's apps follow`), io.said.join("\n"));
      const moved = await turnOnExecutor(m.paths, { hostProblem: null, timeoutMs: 15_000, ensureRuntime: async () => runtime });
      assert.deepEqual([moved.started, moved.reachable, moved.port], [true, true, to], moved.error ?? "");
    } finally {
      await stopSidecar(m.paths);
    }
  });

  it("every Bot's apps follow once it answers on the new port: `openbots executor start` and the launcher's start (and only after a move)", { timeout: 90_000 }, async () => {
    const m = machine();
    // The CLI's paths come from $HOME: this machine's, so its Bot settings never name the real one.
    const home = process.env.HOME;
    process.env.HOME = m.root;
    const [from, to, again] = await freePorts(3);
    setUpExecutor(m.paths, { port: from });
    const runtime = standInRuntime(m);
    const turnOn = () => turnOnExecutor(m.paths, { hostProblem: null, timeoutMs: 15_000, ensureRuntime: async () => runtime });
    const folder = makeBot(m, "mailbot");
    const executorUrl = () => readJson(path.join(folder, ".mcp.json")).mcpServers.connectors.env.CONNECTORS_EXECUTOR_URL;
    const tools = () => readJson(path.join(m.paths.connectorsDir, "mailbot", "manifest.json")).servers.connectors.tools.map((tool) => tool.qualifiedName);
    try {
      assert.equal((await turnOn()).reachable, true);
      await applyGrants(m.paths, "mailbot", { version: 1, apps: [{ slug: "mail", classes: ["read"] }] });
      assert.equal(executorUrl(), `http://127.0.0.1:${from}`);
      const joined = await turnOn();
      assert.deepEqual([joined.started, joined.reachable, joined.refreshed], [false, true, null], "its own running Executor on the port is no one else's; no Bot to rewrite");

      const io = cli();
      await executorCommand("setup", { "executor-port": String(to) }, m.layout, io);
      assert.equal(executorUrl(), `http://127.0.0.1:${from}`, "a setup alone leaves the Bots as they were: nothing answers on the new port yet");
      await executorCommand("start", {}, m.layout, { ...io, ensureRuntime: async () => runtime });
      assert.equal(executorUrl(), `http://127.0.0.1:${to}`);
      assert.ok(io.said.includes(`Bots' apps now reach it at http://127.0.0.1:${to}: mailbot`), io.said.join("\n"));
      assert.ok(tools().includes("mcp__connectors__mail_messages_list"), `rebuilt from the Executor answering on the new port: ${tools()}`);

      await stopSidecar(m.paths);
      setUpExecutor(m.paths, { port: again });
      const moved = await turnOn();
      assert.equal(moved.reachable, true, moved.error ?? "");
      assert.deepEqual(moved.refreshed, { refreshed: ["mailbot"], failed: [] });
      assert.equal(executorUrl(), `http://127.0.0.1:${again}`);
      assert.ok(tools().includes("mcp__connectors__mail_messages_list"), `${tools()}`);
    } finally {
      process.env.HOME = home;
      await stopSidecar(m.paths);
    }
  });
});
