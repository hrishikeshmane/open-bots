// The two pinned safety lookups that run in the launcher look names up on the event loop
// (boundedLookup.mjs boundedLookupAll): the Bot's computer proxy (computer/proxy.mjs) and an ntfy
// push (notify/ntfy.mjs, through egress.mjs resolveServer and pinnedRequest). Each checks every
// address the lookup answers and connects only to one it checked, so the lookup changes what is
// asked, never what a check lets through: with either lookup the address checked is the address
// connected to. And one in flight no longer holds the launcher's exit.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as dgram from "node:dgram";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { boundedLookupAll } from "../src/boundedLookup.mjs";
import { publishNtfy } from "../src/notify/ntfy.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const src = (file) => JSON.stringify(pathToFileURL(path.join(here, "../src", file)).href);

/** The names and the one A record each answers (no AAAA). */
const ANSWERS = { "public.test": "203.0.113.7", "local.test": "127.0.0.1", "meta.test": "169.254.169.254" };

/** A DNS server on 127.0.0.1 answering ANSWERS (A only), NXDOMAIN for other names, or nothing when `drop`. */
async function dnsServer({ drop = false } = {}) {
  const socket = dgram.createSocket("udp4");
  const asked = [];
  socket.on("message", (query, from) => {
    const labels = [];
    let at = 12;
    while (query[at] !== 0) {
      labels.push(query.subarray(at + 1, at + 1 + query[at]).toString());
      at += query[at] + 1;
    }
    const type = query.readUInt16BE(at + 1) === 1 ? "A" : "other";
    const name = labels.join(".");
    asked.push(`${type} ${name}`);
    if (drop) return;
    const address = ANSWERS[name] ?? null;
    const records = address !== null && type === "A" ? [address] : [];
    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    header.writeUInt16BE(address === null ? 0x8183 : 0x8180, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(records.length, 6);
    const bodies = records.map((one) => Buffer.concat([Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]), Buffer.from(one.split(".").map(Number))]));
    socket.send(Buffer.concat([header, query.subarray(12, at + 5), ...bodies]), from.port, from.address);
  });
  await new Promise((resolve) => socket.bind(0, "127.0.0.1", resolve));
  return { server: `127.0.0.1:${socket.address().port}`, asked, close: () => new Promise((resolve) => socket.close(resolve)) };
}

const noSystemLookup = (host, _options, callback) => callback(Object.assign(new Error(`the system lookup was asked for ${host}`), { code: "SYSTEM_ASKED" }));
/** The system lookup's shape (dns.promises.lookup, all), answering ANSWERS. */
const systemStyle = async (host) => {
  if (!(host in ANSWERS)) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
  return [{ address: ANSWERS[host], family: 4 }];
};

function runChild(root, name, body) {
  const script = path.join(root, `${name}.mjs`);
  fs.writeFileSync(script, body);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("the address a pinned check passes is the address connected to, with either lookup", () => {
  let dns;
  let root;
  before(async () => {
    dns = await dnsServer();
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obl-")));
  });
  after(async () => {
    await dns.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  for (const kind of ["bounded", "system"]) {
    it(`the computer proxy (${kind} lookup): CONNECT goes to the checked address, a local one is refused`, { timeout: 20_000 }, async () => {
      // In a child: net.connect is recorded (and fails at once), so no packet leaves this machine.
      const run = await runChild(
        root,
        `proxy-${kind}`,
        `import { createRequire, syncBuiltinESMExports } from "node:module";
import * as http from "node:http";
import * as path from "node:path";
const require = createRequire(import.meta.url);
const net = require("node:net");
const real = net.connect;
const seen = [];
net.connect = (...args) => {
  if (typeof args[0] !== "number") return real(...args);
  seen.push(args[1]);
  const socket = new net.Socket();
  process.nextTick(() => socket.destroy(new Error("no upstream in this test")));
  return socket;
};
syncBuiltinESMExports();
const { createProxy } = await import(${src("computer/proxy.mjs")});
const { boundedLookupAll } = await import(${src("boundedLookup.mjs")});
const ANSWERS = ${JSON.stringify(ANSWERS)};
const lookup = ${kind === "bounded" ? `boundedLookupAll({ servers: [${JSON.stringify(dns.server)}], systemLookup: (host, _o, cb) => cb(Object.assign(new Error("system asked"), { code: "SYSTEM_ASKED" })) })` : "async (host) => [{ address: ANSWERS[host], family: 4 }]"};
const sockPath = path.join(${JSON.stringify(root)}, "${kind}.sock");
const proxy = createProxy({ sockPath, lookup, interfaces: {} });
await proxy.listen();
const connect = (authority) => new Promise((resolve) => {
  const req = http.request({ socketPath: sockPath, method: "CONNECT", path: authority });
  req.on("connect", (res, socket) => { socket.destroy(); resolve(res.statusCode); });
  req.on("response", (res) => resolve(res.statusCode));
  req.on("error", (error) => resolve(error.code));
  req.end();
});
const out = {};
for (const name of ["public.test", "local.test", "meta.test"]) out[name] = { status: await connect(name + ":443"), connectedTo: seen.splice(0) };
await proxy.close();
process.stdout.write(JSON.stringify(out));
`,
      );
      assert.equal(run.code, 0, run.stderr);
      const out = JSON.parse(run.stdout);
      assert.deepEqual(out["public.test"].connectedTo, ["203.0.113.7"], "connected to the address the check passed");
      assert.deepEqual(out["local.test"], { status: 403, connectedTo: [] });
      assert.deepEqual(out["meta.test"], { status: 403, connectedTo: [] });
    });

    it(`an ntfy push (${kind} lookup): sent to the checked address, a metadata one refused`, { timeout: 20_000 }, async () => {
      const lookup = kind === "bounded" ? boundedLookupAll({ servers: [dns.server], systemLookup: noSystemLookup }) : systemStyle;
      const got = [];
      const server = http.createServer((req, res) => {
        got.push({ host: req.headers.host, address: req.socket.localAddress });
        req.resume();
        res.end("{}");
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = server.address().port;
      try {
        const sent = await publishNtfy({ server: `http://local.test:${port}`, topic: "t", allowPrivateNetwork: true }, null, { title: "x", message: "y" }, { lookup, loopbackPorts: new Set() });
        assert.equal(sent.status, 200);
        assert.deepEqual(got, [{ host: `local.test:${port}`, address: "127.0.0.1" }], "the request reached the address the check passed");
        await assert.rejects(publishNtfy({ server: `http://meta.test:${port}`, topic: "t", allowPrivateNetwork: true }, null, { title: "x", message: "y" }, { lookup, loopbackPorts: new Set() }), (error) => error.code === "blocked_address");
        assert.equal(got.length, 1, "nothing was sent to a refused address");
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });
  }
});

describe("a pinned lookup in flight can't hold the launcher's exit", () => {
  let dns;
  let root;
  before(async () => {
    dns = await dnsServer({ drop: true });
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oblx-")));
  });
  after(async () => {
    await dns.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /**
   * A child on a network whose DNS never answers (its servers: a socket that drops every query) and
   * whose system lookup is a thread pool job that does not end (a fifo nobody writes). It starts
   * `start` (a push or a CONNECT through the proxy), then exits; `held` when it is still there 2.5 s
   * after its process.exit.
   */
  async function exitAfter(name, start) {
    const fifo = path.join(root, `${name}.fifo`);
    assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
    const script = path.join(root, `${name}.mjs`);
    fs.writeFileSync(
      script,
      `import { createRequire, syncBuiltinESMExports } from "node:module";
import * as http from "node:http";
import * as path from "node:path";
const require = createRequire(import.meta.url);
const dns = require("node:dns");
const dnsPromises = require("node:dns/promises");
const fs = require("node:fs");
dns.setServers([${JSON.stringify(dns.server)}]);
const hang = () => void fs.open(${JSON.stringify(fifo)}, "r", () => {});
dns.lookup = hang;
dnsPromises.lookup = () => new Promise(() => hang());
dns.promises.lookup = dnsPromises.lookup;
syncBuiltinESMExports();
const systemLookup = (host) => dnsPromises.lookup(host, { all: true, verbatim: true });
${start}
setTimeout(() => { process.stdout.write("exiting\\n"); process.exit(0); }, 300);
`,
    );
    const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
    const exited = new Promise((resolve) => child.on("exit", () => resolve(Date.now())));
    const saidAt = await Promise.race([new Promise((resolve) => child.stdout.on("data", (chunk) => chunk.toString().includes("exiting") && resolve(Date.now()))), exited]);
    const first = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve(null), 2500))]);
    // Held: end its thread pool job (a reader waits on the fifo), then it exits.
    if (first === null) fs.closeSync(fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK));
    const at = await exited;
    return { exitMs: at - saidAt, held: first === null };
  }

  const push = (lookup) => `const { publishNtfy } = await import(${src("notify/ntfy.mjs")});
publishNtfy({ server: "https://push.example.test", topic: "t" }, null, { title: "x", message: "y" }${lookup ? `, { lookup: ${lookup} }` : ""}).catch(() => {});`;
  const proxied = (lookup) => `const { createProxy } = await import(${src("computer/proxy.mjs")});
const sockPath = path.join(${JSON.stringify(root)}, "x" + Math.random().toString(36).slice(2, 8) + ".sock");
const proxy = createProxy({ sockPath${lookup ? `, lookup: ${lookup}` : ""} });
await proxy.listen();
const req = http.request({ socketPath: sockPath, method: "CONNECT", path: "site.example.test:443" });
req.on("error", () => {});
req.end();`;

  it("control: a push with the system's lookup holds the exit", { timeout: 20_000 }, async () => {
    const run = await exitAfter("push-system", push("systemLookup"));
    assert.equal(run.held, true, `exited ${run.exitMs} ms after process.exit: this check can't see a held exit`);
  });
  it("an ntfy push: the child exits as soon as it asks", { timeout: 20_000 }, async () => {
    const run = await exitAfter("push-bounded", push(null));
    assert.equal(run.held, false, "process.exit waited for a lookup in the thread pool");
    assert.ok(dns.asked.includes("A push.example.test"), "the name went to the DNS servers, not the system's lookup");
  });
  it("control: the proxy with the system's lookup holds the exit", { timeout: 20_000 }, async () => {
    const run = await exitAfter("proxy-system", proxied("systemLookup"));
    assert.equal(run.held, true, `exited ${run.exitMs} ms after process.exit: this check can't see a held exit`);
  });
  it("the computer proxy: the child exits as soon as it asks", { timeout: 20_000 }, async () => {
    const run = await exitAfter("proxy-bounded", proxied(null));
    assert.equal(run.held, false, "process.exit waited for a lookup in the thread pool");
    assert.ok(dns.asked.includes("A site.example.test"), "the name went to the DNS servers, not the system's lookup");
  });
});
