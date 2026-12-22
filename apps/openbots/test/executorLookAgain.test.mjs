// An external Executor that didn't answer the launcher's look as it started gets a few more looks
// over about a minute (control/executorLookAgain.mjs), then the same failure as before. The waits
// are given to each launcher here (`executorLookAgainMs`), and every check waits on the thing itself
// (a look made, a state reached), never on a count of milliseconds.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { readExecutorConfig, writeExecutorConfig } from "../src/control/executor.mjs";
import { LOOK_ONLY, lookAgain, START_LOOK_AGAIN_MS } from "../src/control/executorLookAgain.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { setUpExecutor, turnOnExecutor } from "../src/executorCli.mjs";
import { resolveLayout } from "../src/paths.mjs";

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** An install's state (not dev: a launcher that starts gets apps ready) with an external Executor at `url`. */
function machine(url = "http://127.0.0.1:9") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-look-again-")));
  roots.push(root);
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
  const paths = controlPaths(layout, { home: root });
  const keyFile = path.join(paths.executorDir, "secrets", "api.key");
  fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
  fs.writeFileSync(keyFile, "k".repeat(40), { mode: 0o600 });
  if (url !== null) writeExecutorConfig(paths, { version: 1, mode: "external", url, keyFile });
  return { root, layout, paths, keyFile };
}

function request(port, token, { method = "GET", url, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, "content-type": "application/json" } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/** Waits until `check()` is true, failing by `what` if it never is. */
async function until(what, check, ms = 20_000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const UNREACHABLE = (url) => ({ mode: "external", setUp: false, started: false, reachable: false, error: `Executor is not reachable at ${url} (TimeoutError)`, declined: null });
const TODAY = (url) => `apps: not started (Executor is not reachable at ${url} (TimeoutError)); the next start, Connect apps or \`openbots executor start\` tries again`;

/** A launcher's control API as it starts, with a stand-in turn-on: each call waits until the test answers it. */
async function launcher(m, { lookAgainMs = [1, 1, 1], atStart = true, wait } = {}) {
  const token = ensureControlToken(m.paths.controlDir);
  const calls = [];
  const lines = [];
  const server = await startControlServer({
    port: 0,
    paths: m.paths,
    launcherVersion: "0.0.1",
    t3Version: "test",
    dev: false,
    ensureOnStart: false,
    appsOnStart: atStart,
    executorLookAgainMs: lookAgainMs,
    ...(wait === undefined ? {} : { executorLookAgainWait: wait }),
    log: (line) => lines.push(line),
    executorTurnOn: (paths, options) =>
      new Promise((resolve, reject) => {
        calls.push({ options, resolve, reject });
      }),
  });
  const port = server.address().port;
  const get = async () => (await request(port, token, { url: "/v1/executor" })).json;
  return {
    server,
    calls,
    lines,
    get,
    post: (url) => request(port, token, { method: "POST", url, body: "{}" }),
    /** The `n`th turn-on call (1-based), once it has been made. */
    call: async (n) => (await until(`turn-on call ${n}`, () => calls.length >= n), calls[n - 1]),
    state: async (want) => until(`turnOn ${want}`, async () => (await get()).turnOn.state === want),
  };
}

describe("the launcher's look at an external Executor as it starts, again", () => {
  it("an Executor slow at the first look and answering the next leaves apps on, and the page says getting ready meanwhile", async () => {
    const url = "http://127.0.0.1:9";
    const api = await launcher(machine(url));
    try {
      (await api.call(1)).resolve(UNREACHABLE(url));
      const second = await api.call(2);
      // A look again only asks: it can never set up or start an Executor (LOOK_ONLY), nor the fake.
      assert.equal(second.options.hostProblem, LOOK_ONLY);
      assert.equal(second.options.fake, false);
      const meanwhile = await api.get();
      assert.equal(meanwhile.turnOn.state, "starting", "the page reads Getting apps ready…, never off or failed, while it looks again");
      second.resolve({ ...UNREACHABLE(url), reachable: true, error: null });
      await api.state("on");
      const said = api.lines.filter((line) => line.startsWith("apps:"));
      assert.deepEqual(said, ["apps: getting them ready", `apps: Executor didn't answer yet (Executor is not reachable at ${url} (TimeoutError)); looking again for about a minute`, "apps: on"]);
    } finally {
      api.server.close();
    }
  });

  it("after the last look it says what it said before and stops looking", async () => {
    const url = "http://127.0.0.1:9";
    const api = await launcher(machine(url), { lookAgainMs: [1, 1] });
    try {
      for (let n = 1; n <= 3; n += 1) {
        const call = await api.call(n);
        if (n > 1) assert.equal((await api.get()).turnOn.state, "starting");
        call.resolve(UNREACHABLE(url));
      }
      await api.state("failed");
      const status = await api.get();
      assert.deepEqual([status.turnOn.reason, status.turnOn.error], ["start", `Executor is not reachable at ${url} (TimeoutError)`]);
      assert.equal(api.lines.at(-1), TODAY(url));
      assert.equal(api.lines.filter((line) => line.startsWith("apps: not started")).length, 1, "said once");
      assert.equal(api.calls.length, 3, "1 + the two looks again, no more");
    } finally {
      api.server.close();
    }
  });

  it("the waits are about a minute, a few looks", () => {
    const total = START_LOOK_AGAIN_MS.reduce((sum, ms) => sum + ms, 0);
    assert.ok(START_LOOK_AGAIN_MS.length >= 3 && START_LOOK_AGAIN_MS.length <= 6, String(START_LOOK_AGAIN_MS));
    assert.ok(total >= 45_000 && total <= 90_000, `${total} ms`);
  });

  it("a managed Executor that didn't answer is not looked at again: as before, at once", async () => {
    const m = machine(null);
    setUpExecutor(m.paths, { port: 4790 });
    const api = await launcher(m);
    try {
      (await api.call(1)).resolve({ mode: "managed", setUp: false, started: true, reachable: false, error: "Executor isn't answering yet", declined: null });
      await api.state("failed");
      assert.equal(api.calls.length, 1);
      assert.ok(!api.lines.some((line) => line.includes("looking again")), api.lines.join("\n"));
    } finally {
      api.server.close();
    }
  });

  it("stops looking when the owner changes what is set up meanwhile (apps off, another address), and says what it said before", async () => {
    const url = "http://127.0.0.1:9";
    const m = machine(url);
    const api = await launcher(m, { lookAgainMs: [1, 1, 1] });
    try {
      (await api.call(1)).resolve(UNREACHABLE(url));
      const second = await api.call(2);
      writeExecutorConfig(m.paths, { version: 1, mode: "external", url: "http://127.0.0.1:8", keyFile: m.keyFile });
      second.resolve(UNREACHABLE(url));
      await api.state("failed");
      assert.equal(api.calls.length, 2, "no look at a setup the start didn't find");
      assert.equal(api.lines.at(-1), TODAY(url));
    } finally {
      api.server.close();
    }
  });

  it("a Turn on while it waits between looks runs now, as a person's (not a look again), and only it is said", async () => {
    const url = "http://127.0.0.1:9";
    // The wait's clock is the test's: it ends when the test says, or when its signal aborts.
    const waits = [];
    const wait = (ms, signal) =>
      new Promise((resolve) => {
        waits.push({ ms, signal, end: () => resolve(true) });
        signal.addEventListener("abort", () => resolve(false), { once: true });
      });
    const api = await launcher(machine(url), { lookAgainMs: [5_000, 10_000], wait });
    try {
      (await api.call(1)).resolve(UNREACHABLE(url));
      await until("the look again's wait", () => waits.length === 1);
      assert.equal(waits[0].ms, 5_000);
      assert.equal(waits[0].signal.aborted, false);
      assert.equal((await api.post("/v1/executor/turn-on")).json.state, "starting");
      assert.equal(waits[0].signal.aborted, true, "the start's wait ends with the person's turn-on, not up to 30 s later");
      const pressed = await api.call(2);
      assert.equal(pressed.options.hostProblem, undefined, "a person's turn-on is the full one");
      pressed.resolve({ ...UNREACHABLE(url), reachable: true, error: null });
      await api.state("on");
      // The old wait's timer firing now changes nothing: that run gave way.
      waits[0].end();
      for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
      assert.equal(api.calls.length, 2, "no look after the person's turn-on");
      assert.equal(waits.length, 1);
      assert.equal((await api.get()).turnOn.state, "on");
      assert.deepEqual(api.lines.filter((line) => line.startsWith("apps: on") || line.startsWith("apps: not")), ["apps: on"]);
    } finally {
      api.server.close();
    }
  });

  it("a wait that ended just as a person pressed Turn on changes nothing of theirs: no look, no failure said", async () => {
    const url = "http://127.0.0.1:9";
    // A wait whose time was up as the turn-on came: it says so, whatever its signal does after.
    const waits = [];
    const wait = (_ms, signal) => new Promise((resolve) => waits.push({ signal, end: () => resolve(true) }));
    const api = await launcher(machine(url), { lookAgainMs: [5_000, 10_000], wait });
    try {
      (await api.call(1)).resolve(UNREACHABLE(url));
      await until("the look again's wait", () => waits.length === 1);
      await api.post("/v1/executor/turn-on");
      const pressed = await api.call(2);
      waits[0].end();
      for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
      assert.equal(api.calls.length, 2, "the run that gave way looks no more");
      assert.equal((await api.get()).turnOn.state, "starting", "the person's turn-on is still what the page reads");
      assert.ok(!api.lines.some((line) => line.startsWith("apps: not started")), api.lines.join("\n"));
      pressed.resolve({ ...UNREACHABLE(url), reachable: true, error: null });
      await api.state("on");
    } finally {
      api.server.close();
    }
  });

  it("only the start's look is looked at again: a person's Turn on that finds no answer says so at once", async () => {
    const url = "http://127.0.0.1:9";
    const api = await launcher(machine(url), { atStart: false });
    try {
      assert.equal(api.calls.length, 0);
      await api.post("/v1/executor/turn-on");
      (await api.call(1)).resolve(UNREACHABLE(url));
      await api.state("failed");
      assert.equal(api.calls.length, 1);
      assert.equal(api.lines.at(-1), TODAY(url));
    } finally {
      api.server.close();
    }
  });

  it("a launcher that stops while it waits holds nothing open", async () => {
    const url = "http://127.0.0.1:9";
    const api = await launcher(machine(url), { lookAgainMs: [60_000] });
    (await api.call(1)).resolve(UNREACHABLE(url));
    await until("the look again's wait", () => api.lines.some((line) => line.includes("looking again")));
    await new Promise((resolve) => api.server.close(resolve));
    assert.equal(api.calls.length, 1);
  });
});

describe("a look again with the launcher's real turn-on", () => {
  it("a probe that times out once and then answers leaves apps on", async () => {
    // The first look waits out the probe's own 3 s bound (unchanged); the next is answered.
    let looks = 0;
    const held = [];
    const executor = http.createServer((req, res) => {
      if (new URL(req.url, "http://x").pathname !== "/v1/apps") return res.writeHead(404).end();
      looks += 1;
      if (looks === 1) return void held.push(res);
      res.writeHead(200, { "content-type": "application/json" }).end("[]");
    });
    await new Promise((resolve) => executor.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${executor.address().port}`;
    const m = machine(url);
    ensureControlToken(m.paths.controlDir);
    const lines = [];
    let server = null;
    try {
      server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: false, ensureOnStart: false, appsOnStart: true, executorLookAgainMs: [1, 1, 1], log: (line) => lines.push(line) });
      await until("apps on", () => lines.includes("apps: on"), 30_000);
      assert.ok(lines.some((line) => /^apps: Executor didn't answer yet \(Executor is not reachable at .* \(TimeoutError\)\); looking again/.test(line)), lines.join("\n"));
      assert.ok(!lines.some((line) => line.startsWith("apps: not started")), lines.join("\n"));
      assert.equal(readExecutorConfig(m.paths).config.url, url, "the same address, nothing else set up");
    } finally {
      for (const res of held) res.destroy();
      if (server !== null) await new Promise((resolve) => server.close(resolve));
      await new Promise((resolve) => executor.close(resolve));
    }
  });

  it("LOOK_ONLY: with nothing set up, or a managed Executor, the turn-on writes, downloads and starts nothing", async () => {
    const empty = machine(null);
    let fetched = 0;
    await assert.rejects(turnOnExecutor(empty.paths, { hostProblem: LOOK_ONLY, ensureRuntime: async () => (fetched += 1) }), (error) => error.reason === "host");
    assert.equal(readExecutorConfig(empty.paths).config, null, "nothing set up");
    const managed = machine(null);
    setUpExecutor(managed.paths, { port: 4790 });
    await assert.rejects(turnOnExecutor(managed.paths, { hostProblem: LOOK_ONLY, ensureRuntime: async () => (fetched += 1) }), (error) => error.reason === "host");
    assert.equal(fetched, 0, "no download, no start");
  });

  it("the look's waits end on their own or on the signal", async () => {
    const controller = new AbortController();
    const order = [];
    const done = lookAgain({
      delays: [1, 60_000],
      signal: controller.signal,
      same: () => true,
      look: async () => (order.push("look"), controller.abort(), { reachable: false, error: "x" }),
    });
    assert.deepEqual(await done, { outcome: "stopped" });
    assert.deepEqual(order, ["look"]);
  });
});
