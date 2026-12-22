// The box's proxy (computer/proxy.mjs): the deny table (T3's, publicProxy.ts), DNS checked before
// the connect, and the test-only allow that only a dev launcher with the env switch takes.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { checkHost, createProxy, effectiveTestAllow, isLocalAddress, parseAuthority, TEST_ALLOW_ENV } from "../src/computer/proxy.mjs";
import { scratchDir } from "./scratch.mjs";
import { until } from "./until.mjs";

const NO_INTERFACES = {};

describe("the deny table", () => {
  const refused = {
    "this network": ["0.0.0.0", "0.1.2.3"],
    loopback: ["127.0.0.1", "127.255.0.9", "::1"],
    rfc1918: ["10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.254", "192.168.1.1"],
    cgnat: ["100.64.0.1", "100.127.255.254"],
    "link-local and IMDS": ["169.254.169.254", "169.254.0.1", "fe80::1", "fe80::1%eth0"],
    benchmarking: ["198.18.0.1", "198.19.255.255"],
    multicast: ["224.0.0.1", "239.255.255.250", "ff02::1"],
    "240/4 and broadcast": ["240.0.0.1", "255.255.255.255"],
    ula: ["fc00::1", "fd12:3456::1"],
    "ipv4-mapped": ["::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "::ffff:169.254.169.254"],
    "ipv4-compatible": ["::127.0.0.1", "::a00:1"],
    "nat64 and 6to4 of local": ["64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::1", "2002:c0a8:101::1"],
    teredo: ["2001::1"],
    "not an address": ["", "example.com", "1.2.3", "::gg"],
  };
  for (const [kind, addresses] of Object.entries(refused)) {
    it(`refuses ${kind}`, () => {
      for (const address of addresses) assert.equal(isLocalAddress(address, { interfaces: NO_INTERFACES }), true, address);
    });
  }

  it("lets public addresses through (controls)", () => {
    for (const address of ["93.184.216.34", "1.1.1.1", "8.8.8.8", "172.32.0.1", "100.128.0.1", "198.20.0.1", "11.0.0.1", "2606:4700::1111", "2a00:1450:4001:80b::200e", "64:ff9b::808:808", "2002:808:808::1", "::ffff:8.8.8.8"]) {
      assert.equal(isLocalAddress(address, { interfaces: NO_INTERFACES }), false, address);
    }
  });

  it("refuses this computer's own interface addresses", () => {
    const interfaces = { eth0: [{ address: "203.0.113.7", family: "IPv4" }, { address: "2001:4860::7", family: "IPv6" }] };
    assert.equal(isLocalAddress("203.0.113.7", { interfaces }), true);
    assert.equal(isLocalAddress("2001:4860::7", { interfaces }), true);
    assert.equal(isLocalAddress("::ffff:203.0.113.7", { interfaces }), true);
    assert.equal(isLocalAddress("203.0.113.8", { interfaces }), false, "control: a neighbour address is public here");
  });

  it("checks every address a name resolves to, and connects to the one it checked", async () => {
    const lookup = (records) => async () => records;
    assert.deepEqual(await checkHost("public.test", { lookup: lookup([{ address: "93.184.216.34", family: 4 }]), interfaces: NO_INTERFACES }), { ok: true, address: "93.184.216.34", family: 4 });
    // A name with any local address is refused whole (rebinding to loopback).
    assert.equal((await checkHost("rebind.test", { lookup: lookup([{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }]), interfaces: NO_INTERFACES })).ok, false);
    assert.deepEqual(await checkHost("nowhere.test", { lookup: async () => Promise.reject(new Error("ENOTFOUND")) }), { ok: false, why: "dns" });
    assert.equal((await checkHost("[::1]", { interfaces: NO_INTERFACES })).ok, false);
    assert.equal((await checkHost("169.254.169.254.", { interfaces: NO_INTERFACES })).ok, false);
  });

  it("parses CONNECT authorities", () => {
    assert.deepEqual(parseAuthority("example.com:443"), { host: "example.com", port: 443 });
    assert.deepEqual(parseAuthority("[::1]:8443"), { host: "::1", port: 8443 });
    assert.equal(parseAuthority("example.com"), null);
    assert.equal(parseAuthority("example.com:0"), null);
    assert.equal(parseAuthority("example.com:99999"), null);
  });
});

describe("the test allow", () => {
  const testAllow = [{ host: "fixture.test", port: 80, to: "127.0.0.1:4533" }];
  it("is off by default", () => {
    assert.equal(effectiveTestAllow({ testAllow, env: {} }).size, 0);
    assert.equal(effectiveTestAllow({ testAllow, dev: true, env: {} }).size, 0, "a dev launcher without the env switch");
  });
  it("is refused in a launcher that isn't a dev one, whatever the env says", () => {
    assert.equal(effectiveTestAllow({ testAllow, dev: false, env: { [TEST_ALLOW_ENV]: "1" } }).size, 0);
    assert.equal(effectiveTestAllow({ testAllow, dev: "true", env: { [TEST_ALLOW_ENV]: "1" } }).size, 0);
  });
  it("takes only loopback targets, in a dev launcher with the switch", () => {
    const allow = effectiveTestAllow({ testAllow: [...testAllow, { host: "evil.test", port: 80, to: "10.0.0.1:80" }], dev: true, env: { [TEST_ALLOW_ENV]: "1" } });
    assert.deepEqual([...allow.keys()], ["fixture.test:80"]);
  });
});

describe("the proxy on its socket", () => {
  const dir = scratchDir("obpx-");
  let fixture;
  // The fixture's port is the system's pick: a fixed one can be another program's.
  let fixturePort;
  before(async () => {
    fixture = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/plain" }).end("fixture page"));
    await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
    fixturePort = fixture.address().port;
  });
  after(() => fixture.close());

  const get = (sockPath, url) =>
    new Promise((resolve, reject) => {
      const req = http.request({ socketPath: sockPath, path: url, method: "GET", headers: { host: new URL(url).host } }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      });
      req.on("error", reject);
      req.end();
    });
  const connect = (sockPath, authority) =>
    new Promise((resolve, reject) => {
      const req = http.request({ socketPath: sockPath, method: "CONNECT", path: authority });
      req.on("connect", (res, socket) => {
        socket.destroy();
        resolve(res.statusCode);
      });
      req.on("response", (res) => resolve(res.statusCode));
      req.on("error", reject);
      req.end();
    });

  async function withProxy(options, fn) {
    const sockPath = path.join(dir, `p${Math.random().toString(36).slice(2, 8)}.sock`);
    const rows = [];
    const proxy = createProxy({ sockPath, logFile: path.join(dir, "proxy.jsonl"), log: (row) => rows.push(row), ...options });
    await proxy.listen();
    try {
      assert.equal(fs.statSync(sockPath).mode & 0o777, 0o600);
      await fn(sockPath, rows, proxy);
    } finally {
      await proxy.close();
    }
    assert.equal(fs.existsSync(sockPath), false);
  }

  it("refuses loopback and metadata (403) over GET and CONNECT, and logs each", async () => {
    await withProxy({ interfaces: NO_INTERFACES }, async (sockPath, rows) => {
      assert.equal((await get(sockPath, `http://127.0.0.1:${fixturePort}/`)).status, 403);
      assert.equal((await get(sockPath, "http://169.254.169.254/latest/meta-data/")).status, 403);
      assert.equal((await get(sockPath, `http://[::ffff:127.0.0.1]:${fixturePort}/`)).status, 403);
      assert.equal(await connect(sockPath, `127.0.0.1:${fixturePort}`), 403);
      assert.equal(await connect(sockPath, `localhost:${fixturePort}`), 403);
      assert.equal(await connect(sockPath, `[::1]:${fixturePort}`), 403);
      assert.equal((await get(sockPath, "http://fixture.test/")).status, 403, "the test allow is off without its switch");
      assert.ok(rows.length >= 7 && rows.every((row) => row.decision === "refused"));
    });
  });

  it("takes the test allow in a dev launcher with the switch: the fixture answers, the bytes are logged", async () => {
    await withProxy({ dev: true, env: { [TEST_ALLOW_ENV]: "1" }, testAllow: [{ host: "fixture.test", port: 80, to: `127.0.0.1:${fixturePort}` }, { host: "fixture.test", port: 443, to: `127.0.0.1:${fixturePort}` }] }, async (sockPath, rows, proxy) => {
      assert.equal(proxy.testAllowActive, true);
      assert.deepEqual(await get(sockPath, "http://fixture.test/"), { status: 200, body: "fixture page" });
      assert.equal(await connect(sockPath, "fixture.test:443"), 200);
      assert.equal((await get(sockPath, `http://127.0.0.1:${fixturePort}/`)).status, 403, "control: loopback itself stays refused");
      await until("the fixture's answer is logged with its bytes", () => rows.some((row) => row.decision === "allowed" && row.host === "fixture.test" && row.down > 0));
      const allowed = rows.filter((row) => row.decision === "allowed");
      assert.ok(allowed.some((row) => row.host === "fixture.test" && row.down > 0));
      const logged = fs.readFileSync(path.join(dir, "proxy.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
      assert.ok(logged.some((row) => row.host === "fixture.test" && row.decision === "allowed"));
      assert.equal(fs.statSync(path.join(dir, "proxy.jsonl")).mode & 0o777, 0o600);
    });
  });

  it("refuses the test allow in a launcher that isn't a dev one", async () => {
    await withProxy({ dev: false, env: { [TEST_ALLOW_ENV]: "1" }, testAllow: [{ host: "fixture.test", port: 80, to: `127.0.0.1:${fixturePort}` }] }, async (sockPath, _rows, proxy) => {
      assert.equal(proxy.testAllowActive, false);
      assert.equal((await get(sockPath, "http://fixture.test/")).status, 403);
    });
  });
});
