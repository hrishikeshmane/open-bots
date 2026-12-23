// A custom app's URL keeps the system's answer: Executor (or the app's code in its runtime) reaches
// the name later by itself through the system's resolver, so control/executorApps.mjs
// validateSourceUrl and control/customApps.mjs checkRemoteUrl can't take DNS's answer first
// (boundedLookup.mjs) and must see what the hosts file says. The same getaddrinfo now runs in a
// short-lived child process (childLookup.mjs): what is checked is unchanged, a lookup in flight
// no longer holds the exit, the child is killed at its deadline and at the exit (and ends by itself
// when this process is killed outright), and no answer in time is refused (never read as "no such name").
import assert from "node:assert/strict";
import { spawn as nodeSpawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { boundedLookupAll } from "../src/boundedLookup.mjs";
import { LOOKUP_UNANSWERED, systemLookupInChild } from "../src/childLookup.mjs";
import { checkRemoteUrl } from "../src/control/customApps.mjs";
import { validateSourceUrl } from "../src/control/executorApps.mjs";
import { dnsServer, exitHeld, noSystemLookup, systemStyle } from "./stubDns.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const src = (file) => JSON.stringify(pathToFileURL(path.join(here, "../src", file)).href);

/** What the system answers (its hosts file included). `hosts.test`: the hosts file says metadata; DNS says public. */
const SYSTEM = { "public.test": "93.184.215.14", "meta.test": "169.254.169.254", "local.test": "127.0.0.1", "hosts.test": "169.254.169.254" };
const DNS = { ...SYSTEM, "hosts.test": "93.184.215.14" };

let root;
before(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oblc-")));
  fs.mkdirSync(path.join(root, "pids"));
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

/**
 * A preload for the lookup child: its dns.lookup answers from SYSTEM (or, `hang`, never: a fifo
 * nobody writes), refuses any call that is not `{ all: true, verbatim: true }`, and writes its pid
 * into pids/. In a process started with a script (a test's own child) dns.lookup throws: the
 * default must not look up in that process.
 */
function preload(name, { hang = false } = {}) {
  const file = path.join(root, `${name}.mjs`);
  const fifo = path.join(root, `${name}.fifo`);
  if (hang) assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  fs.writeFileSync(
    file,
    `const dns = process.getBuiltinModule("node:dns");
const fs = process.getBuiltinModule("node:fs");
const lookupChild = !(process.argv[1] ?? "").endsWith(".mjs");
if (lookupChild) fs.writeFileSync(${JSON.stringify(path.join(root, "pids"))} + "/" + process.pid, "");
const answers = ${JSON.stringify(SYSTEM)};
dns.lookup = (host, options, callback) => {
  if (!lookupChild) return callback(Object.assign(new Error("looked up in the checking process"), { code: "IN_PROCESS" }));
  if (options?.all !== true || options?.verbatim !== true) return callback(Object.assign(new Error("not all + verbatim"), { code: "BAD_OPTIONS" }));
  if (${hang}) return void fs.open(${JSON.stringify(fifo)}, "r", () => {});
  if (!Object.hasOwn(answers, host)) return callback(Object.assign(new Error("getaddrinfo ENOTFOUND " + host), { code: "ENOTFOUND" }));
  callback(null, [{ address: answers[host], family: 4 }]);
};
`,
  );
  return pathToFileURL(file).href;
}

/** `spawn` for systemLookupInChild: the real child, with `preloadUrl` loaded first. */
const withPreload = (preloadUrl) => (execPath, args, options) => nodeSpawn(execPath, ["--import", preloadUrl, ...args], options);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** The lookup children that wrote a pid, waiting up to 3 s for each to be gone. */
async function leftRunning() {
  const pids = fs.readdirSync(path.join(root, "pids")).map(Number);
  for (let waited = 0; waited < 3000 && pids.some(alive); waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  for (const pid of pids) fs.rmSync(path.join(root, "pids", String(pid)), { force: true });
  return pids.filter(alive);
}

const outcome = (promise) => promise.then((value) => ({ ok: true, value: typeof value === "string" ? value : { host: value.host, address: value.address, private: value.private } }), (error) => ({ ok: false, status: error.status ?? null, code: error.code }));

describe("the system's lookup in a child process", () => {
  it("answers as dns.lookup(host, { all: true, verbatim: true }) does, error codes included", { timeout: 20_000 }, async () => {
    const lookup = systemLookupInChild({ spawn: withPreload(preload("answers")) });
    assert.deepEqual(await lookup("public.test"), [{ address: "93.184.215.14", family: 4 }]);
    await assert.rejects(lookup("nowhere.test"), (error) => error.code === "ENOTFOUND");
    assert.deepEqual(await lookup("192.0.2.1"), [{ address: "192.0.2.1", family: 4 }], "an address is never looked up");
    assert.deepEqual(await leftRunning(), []);
  });

  it("no answer in time: rejected as unanswered and the child killed", { timeout: 20_000 }, async () => {
    const lookup = systemLookupInChild({ spawn: withPreload(preload("hang", { hang: true })), timeoutMs: 1500 });
    const started = Date.now();
    await assert.rejects(lookup("public.test"), (error) => error.code === LOOKUP_UNANSWERED);
    assert.ok(Date.now() - started < 10_000);
    assert.deepEqual(await leftRunning(), [], "the lookup child was killed at the deadline");
  });

  it("an answer that is not a list of addresses, or too long, is unanswered", { timeout: 20_000 }, async () => {
    const printing = (text) => (execPath, _args, options) => nodeSpawn(execPath, ["-e", `process.stdout.write(${JSON.stringify(text)})`], options);
    for (const text of [JSON.stringify({ list: [{ address: "not-an-address", family: 4 }] }), JSON.stringify({ list: [{ address: "93.184.215.14", family: 4 }] }) + " ".repeat(70 * 1024), "garbled"]) {
      await assert.rejects(systemLookupInChild({ spawn: printing(text) })("public.test"), (error) => error.code === LOOKUP_UNANSWERED, text.slice(0, 40));
    }
  });

  it("a child that can't start is unanswered, never a name that does not exist", { timeout: 20_000 }, async () => {
    await assert.rejects(systemLookupInChild({ execPath: path.join(root, "no-such-node") })("public.test"), (error) => error.code === LOOKUP_UNANSWERED);
  });
});

describe("a launcher killed outright (SIGKILL: no exit hook, no deadline)", () => {
  it("its lookup child, held in getaddrinfo, ends by itself", { timeout: 20_000 }, async () => {
    const script = path.join(root, "killed.mjs");
    fs.writeFileSync(script, `const { systemLookupInChild } = await import(${src("childLookup.mjs")});\nsystemLookupInChild()("slow.test").catch(() => {});\n`);
    // The child's lookup is a fifo nobody writes, so nothing but its own end of the pipe can end it.
    const parent = nodeSpawn(process.execPath, [script], { stdio: "ignore", env: { ...process.env, NODE_OPTIONS: `--import ${preload("orphan", { hang: true })}` } });
    const pids = () => fs.readdirSync(path.join(root, "pids"));
    let child = null;
    try {
      for (let waited = 0; waited < 10_000 && pids().length === 0; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
      child = Number(pids()[0]);
      assert.ok(child > 0, "the lookup child started");
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal(alive(child), true, "it is still asking");
      parent.kill("SIGKILL");
      assert.deepEqual(await leftRunning(), [], "gone with its parent");
    } finally {
      parent.kill("SIGKILL");
      if (child !== null && alive(child)) process.kill(child, "SIGKILL");
    }
  });
});

describe("what a custom app's URL check lets through is unchanged", () => {
  const SOURCE_URLS = ["https://public.test/mcp", "https://meta.test/mcp", "https://local.test/mcp", "http://local.test:8080/mcp", "https://nowhere.test/mcp", "https://hosts.test/mcp"];
  const REMOTE_URLS = ["https://public.test/spec.json", "https://meta.test/spec.json", "https://local.test/spec.json", "https://nowhere.test/spec.json", "https://hosts.test/spec.json"];

  it("validateSourceUrl: the child's answers give the old default's outcomes, a hosts-file answer included", { timeout: 30_000 }, async () => {
    const child = systemLookupInChild({ spawn: withPreload(preload("answers2")) });
    const before = [];
    const now = [];
    for (const url of SOURCE_URLS) {
      before.push(await outcome(validateSourceUrl(url, { lookup: systemStyle(SYSTEM) })));
      now.push(await outcome(validateSourceUrl(url, { lookup: child })));
    }
    assert.deepEqual(now, before);
    assert.deepEqual(now, [
      { ok: true, value: "https://public.test/mcp" },
      { ok: false, status: 400, code: "blocked_address" },
      { ok: false, status: 400, code: "https_required" },
      { ok: false, status: 400, code: "https_required" },
      { ok: true, value: "https://nowhere.test/mcp" },
      { ok: false, status: 400, code: "blocked_address" },
    ]);
    assert.deepEqual(await leftRunning(), []);
  });

  it("why not boundedLookup: DNS first misses the hosts file's metadata answer", { timeout: 20_000 }, async () => {
    const dns = await dnsServer(DNS);
    try {
      const passed = await outcome(validateSourceUrl("https://hosts.test/mcp", { lookup: boundedLookupAll({ servers: [dns.server], systemLookup: noSystemLookup }) }));
      assert.deepEqual(passed, { ok: true, value: "https://hosts.test/mcp" }, "DNS's answer passes an address the system (and so Executor) never uses");
    } finally {
      await dns.close();
    }
  });

  it("validateSourceUrl: no answer in time is refused (dns_failed), not passed as an unknown name", { timeout: 20_000 }, async () => {
    const lookup = systemLookupInChild({ spawn: withPreload(preload("hang2", { hang: true })), timeoutMs: 1500 });
    assert.deepEqual(await outcome(validateSourceUrl("https://public.test/mcp", { lookup })), { ok: false, status: 400, code: "dns_failed" });
    assert.deepEqual(await leftRunning(), []);
  });

  it("checkRemoteUrl: the child's answers give the old default's outcomes; no answer in time is refused", { timeout: 30_000 }, async () => {
    const child = systemLookupInChild({ spawn: withPreload(preload("answers3")) });
    const before = [];
    const now = [];
    for (const url of REMOTE_URLS) {
      before.push(await outcome(checkRemoteUrl(url, { lookup: systemStyle(SYSTEM) })));
      now.push(await outcome(checkRemoteUrl(url, { lookup: child })));
    }
    assert.deepEqual(now, before);
    assert.deepEqual(now, [
      { ok: true, value: { host: "public.test", address: "93.184.215.14", private: false } },
      { ok: false, status: 400, code: "blocked_address" },
      { ok: false, status: 400, code: "private_address" },
      { ok: false, status: 400, code: "dns_failed" },
      { ok: false, status: 400, code: "blocked_address" },
    ]);
    const hung = systemLookupInChild({ spawn: withPreload(preload("hang3", { hang: true })), timeoutMs: 1500 });
    assert.deepEqual(await outcome(checkRemoteUrl("https://public.test/spec.json", { lookup: hung })), { ok: false, status: 400, code: "dns_failed" });
    assert.deepEqual(await leftRunning(), []);
  });

  it("the defaults ask the system in a child process, never in the checking process", { timeout: 20_000 }, async () => {
    const script = path.join(root, "defaults.mjs");
    fs.writeFileSync(
      script,
      `const { validateSourceUrl } = await import(${src("control/executorApps.mjs")});
const { checkRemoteUrl } = await import(${src("control/customApps.mjs")});
const code = (p) => p.then(() => "passed", (e) => e.code);
process.stdout.write(JSON.stringify({ source: await code(validateSourceUrl("https://hosts.test/mcp")), remote: await code(checkRemoteUrl("https://meta.test/spec.json")), sourceOk: await code(validateSourceUrl("https://public.test/mcp")) }));
`,
    );
    const run = await new Promise((resolve) => {
      const child = nodeSpawn(process.execPath, [script], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_OPTIONS: `--import ${preload("answers4")}` } });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
      child.once("close", (code) => resolve({ code, stdout, stderr }));
    });
    assert.equal(run.code, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), { source: "blocked_address", remote: "blocked_address", sourceOk: "passed" });
    assert.equal(fs.readdirSync(path.join(root, "pids")).length, 3, "each lookup ran in its own child");
    assert.deepEqual(await leftRunning(), []);
  });
});

describe("a custom app's URL check in flight can't hold the exit", () => {
  let dns;
  before(async () => {
    dns = await dnsServer({}, { drop: true });
  });
  after(() => dns.close());

  const CALLERS = {
    "an MCP server's URL (validateSourceUrl)": (lookup) => `const { validateSourceUrl } = await import(${src("control/executorApps.mjs")});
validateSourceUrl("https://app.example.test/mcp"${lookup ? `, { lookup: ${lookup} }` : ""}).catch(() => {});`,
    "a deployed app's address (checkRemoteUrl)": (lookup) => `const { checkRemoteUrl } = await import(${src("control/customApps.mjs")});
checkRemoteUrl("https://api.example.test/spec.json"${lookup ? `, { lookup: ${lookup} }` : ""}).catch(() => {});`,
  };

  let n = 0;
  for (const [caller, start] of Object.entries(CALLERS)) {
    it(`control: ${caller} with the system's lookup in the process holds the exit`, { timeout: 20_000 }, async () => {
      const run = await exitHeld(root, `xc${(n += 1)}`, { dnsServerAddress: dns.server, start: start("systemLookup"), asked: () => false });
      assert.equal(run.held, true, `exited ${run.exitMs} ms after process.exit: this check can't see a held exit`);
    });
    it(`${caller}: the process exits as soon as it asks, and its lookup child is killed`, { timeout: 20_000 }, async () => {
      // The lookup child's getaddrinfo never ends either (a fifo): only the exit's kill ends it.
      const run = await exitHeld(root, `xd${(n += 1)}`, { dnsServerAddress: dns.server, start: start(null), asked: () => fs.readdirSync(path.join(root, "pids")).length > 0, env: { NODE_OPTIONS: `--import ${preload(`xh${n}`, { hang: true })}` } });
      assert.equal(run.held, false, "process.exit waited for the lookup");
      const pids = fs.readdirSync(path.join(root, "pids"));
      assert.equal(pids.length, 1, "the lookup ran in a child");
      assert.deepEqual(await leftRunning(), [], "the lookup child was killed when its parent exited");
    });
  }
});
