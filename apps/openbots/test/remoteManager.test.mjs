// The supervisor's remote access (src/remote/manager.mjs): the gate only while on, re-verified,
// off on drift; and a phone's server session (src/remote/deviceSessions.mjs).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import * as net from "node:net";

import { activeRemote, readRemote, STALE_AFTER_MS, updateRemote, VERIFY_EVERY_MS } from "../src/remote/config.mjs";
import { createDeviceSessions, devicePairingArgs, DEVICE_SERVER_SCOPES } from "../src/remote/deviceSessions.mjs";
import { createRemoteManager, STOPPED_AT } from "../src/remote/manager.mjs";

const HOST = "box.tail1234.ts.net";
const PORTS = { web: 443, server: 8443, launcher: 9443 };
const TARGETS = { web: 5174, server: 4776, launcher: 4779 };
const status = { BackendState: "Running", Self: { DNSName: `${HOST}.`, UserID: 1 }, User: { 1: { LoginName: "you@example.com" } }, CertDomains: [HOST] };
const serveOf = (extra = {}) => ({
  TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true }, 9443: { HTTPS: true } },
  Web: Object.fromEntries(Object.entries(PORTS).map(([key, port]) => [`${HOST}:${port}`, { Handlers: { "/": { Proxy: `http://127.0.0.1:${TARGETS[key]}` } } }])),
  ...extra,
});

function setup({ verifiedAt } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-manager-"));
  let clock = Date.parse("2026-10-16T12:00:00Z");
  updateRemote(dir, () => ({ version: 1, provider: "tailscale-serve", state: "on", host: HOST, ports: PORTS, targets: TARGETS, owner: { login: "you@example.com" }, hostHeader: "preserved", verifiedAt: new Date(verifiedAt ?? clock).toISOString() }));
  const tailscale = { status, serve: serveOf(), fail: false };
  const gates = [];
  const offs = [];
  const manager = createRemoteManager({
    controlDir: dir,
    ports: { t3: 4773, web: 5174, control: 4779 },
    forbidden: [4773],
    run: async (args) => (tailscale.fail ? { ok: false, stderr: "tailscaled not running", missing: false } : { ok: true, stdout: JSON.stringify(args[0] === "status" ? tailscale.status : tailscale.serve) }),
    now: () => clock,
    onOff: (reason) => offs.push(reason),
    startGateImpl: async (options) => {
      const gate = { options, closed: false, dropped: 0, closeEverything() { this.closed = true; }, dropConnections() { this.dropped += 1; } };
      gates.push(gate);
      return gate;
    },
  });
  return { dir, manager, tailscale, gates, offs, advance: (ms) => (clock += ms), now: () => clock };
}

describe("remote manager", () => {
  it("runs the gate on remote.json's port in front of the server while remote is on, and re-verifies", async () => {
    const box = setup({ verifiedAt: Date.parse("2026-10-16T11:50:00Z") });
    await box.manager.tick();
    assert.equal(box.manager.gateRunning(), true);
    assert.equal(box.gates[0].options.port, 4776);
    assert.equal(box.gates[0].options.upstreamPort, 4773);
    assert.equal(readRemote(box.dir).verifiedAt, new Date(box.now()).toISOString(), "verified at the first tick");
    box.advance(VERIFY_EVERY_MS + 1);
    await box.manager.tick();
    assert.equal(readRemote(box.dir).verifiedAt, new Date(box.now()).toISOString(), "and again 10 minutes later");
  });

  it("Funnel switched on later turns remote off: the gate stops, remote.json says why", async () => {
    const box = setup();
    await box.manager.tick();
    box.tailscale.serve = serveOf({ AllowFunnel: { [`${HOST}:443`]: true } });
    box.advance(VERIFY_EVERY_MS + 1);
    await box.manager.tick();
    // The gate keeps the port (answering 503 while off) and cuts every connection.
    assert.equal(box.manager.gateRunning(), true);
    assert.equal(box.gates[0].closed, false);
    assert.equal(box.gates[0].dropped, 1);
    const record = readRemote(box.dir);
    assert.equal(record.state, "off");
    assert.match(record.off.reason, /Funnel is on for port 443/);
    assert.equal(box.offs.length, 1);
    assert.equal(box.offs[0].automatic, true);
  });

  it("can't read Tailscale: no refresh, a problem noted, and off once stale; back by itself after", async () => {
    const box = setup();
    await box.manager.tick();
    box.tailscale.fail = true;
    box.advance(VERIFY_EVERY_MS + 1);
    await box.manager.tick();
    assert.match(readRemote(box.dir).problem, /tailscaled not running/);
    assert.equal(activeRemote(box.dir, box.now()).state, "on", "still within 25 minutes");
    box.advance(STALE_AFTER_MS);
    await box.manager.tick();
    assert.equal(activeRemote(box.dir, box.now()).state, "off", "stale: off");
    assert.equal(box.gates[0].dropped, 1, "connections cut");
    assert.equal(readRemote(box.dir).state, "on", "not turned off: it reads as off");
    box.tailscale.fail = false;
    box.advance(60_001);
    await box.manager.tick();
    assert.equal(activeRemote(box.dir, box.now()).state, "on");
    assert.equal(readRemote(box.dir).problem, null);
  });

  it("turned off by a person: codes void, no push; gone stale: a push", async () => {
    const box = setup();
    await box.manager.tick();
    updateRemote(box.dir, (current) => ({ ...current, state: "off", off: { at: new Date(box.now()).toISOString(), reason: "Turned off with `openbots remote off`." } }));
    await box.manager.tick();
    assert.deepEqual(box.offs, [{ reason: "Turned off with `openbots remote off`.", automatic: false }]);
    const stale = setup();
    await stale.manager.tick();
    stale.tailscale.fail = true;
    stale.advance(STALE_AFTER_MS + 1);
    await stale.manager.tick();
    assert.equal(stale.offs.length, 1);
    assert.equal(stale.offs[0].automatic, true);
  });

  it("a record for another launcher's ports is drift", async () => {
    const box = setup();
    updateRemote(box.dir, (current) => ({ ...current, targets: { ...TARGETS, launcher: 4842 } }));
    await box.manager.tick();
    assert.equal(readRemote(box.dir).state, "off");
  });

  it("another program on the gate's port: remote turns off and is never refreshed (security review)", async () => {
    const squatter = net.createServer((socket) => socket.destroy());
    await new Promise((resolve) => squatter.listen(0, "127.0.0.1", resolve));
    const port = squatter.address().port;
    try {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-squat-"));
      const verifiedAt = new Date(Date.now() - 11 * 60_000).toISOString();
      updateRemote(dir, () => ({ version: 1, provider: "tailscale-serve", state: "on", host: HOST, ports: PORTS, targets: { ...TARGETS, server: port }, owner: { login: "you@example.com" }, hostHeader: "preserved", verifiedAt }));
      const serve = serveOf([[443, 5174], [8443, port], [9443, 4779]]);
      const offs = [];
      const manager = createRemoteManager({ controlDir: dir, ports: { t3: 4773, web: 5174, control: 4779 }, forbidden: [4773], run: async (args) => ({ ok: true, stdout: JSON.stringify(args[0] === "status" ? status : serve) }), onOff: (change) => offs.push(change) });
      await manager.tick();
      await manager.tick();
      const record = readRemote(dir);
      assert.equal(manager.gateRunning(), false);
      assert.equal(record.state, "off");
      assert.match(record.off.reason, /isn't listening on 127\.0\.0\.1:\d+ \(EADDRINUSE: another program holds that port\)/);
      assert.equal(record.verifiedAt, verifiedAt, "never refreshed while the gate isn't listening");
      assert.equal(offs.length, 1);
      assert.equal(manager.gateStatus().error.code, "EADDRINUSE");
      await manager.stop();
    } finally {
      squatter.close();
    }
  });

  it("holds the gate's port while off (503), and a stop marks an on record unverified", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-hold-"));
    const probe = net.createServer();
    await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    updateRemote(dir, () => ({ version: 1, provider: "tailscale-serve", state: "on", host: HOST, ports: PORTS, targets: { ...TARGETS, server: port }, owner: { login: "you@example.com" }, hostHeader: "preserved", verifiedAt: new Date().toISOString() }));
    const serve = serveOf([[443, 5174], [8443, port], [9443, 4779]]);
    const manager = createRemoteManager({ controlDir: dir, ports: { t3: 4773, web: 5174, control: 4779 }, forbidden: [4773], run: async (args) => ({ ok: true, stdout: JSON.stringify(args[0] === "status" ? status : serve) }) });
    await manager.tick();
    assert.equal(manager.gateRunning(), true);
    updateRemote(dir, (current) => ({ ...current, state: "off", off: { at: new Date().toISOString(), reason: "Turned off on this computer." } }));
    await manager.tick();
    assert.equal(manager.gateRunning(), true, "the port stays ours");
    const answer = await fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`).then((response) => response.status);
    assert.equal(answer, 503);
    updateRemote(dir, (current) => ({ ...current, state: "on", off: null, verifiedAt: new Date().toISOString() }));
    await manager.stop();
    assert.equal(readRemote(dir).verifiedAt, STOPPED_AT);
    assert.equal(activeRemote(dir).state, "off", "unverified until the next start checks it");
  });
});

describe("remote manager, one origin (v0.4 M4)", () => {
  const ONE = { ports: { web: 443, server: 443, launcher: 443 }, targets: { ...TARGETS, router: 4778 } };
  const routerServe = (extra = {}) => ({ TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:4778" } } } }, ...extra });
  function oneOrigin({ startRouterImpl } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-one-"));
    let clock = Date.parse("2026-10-16T12:00:00Z");
    updateRemote(dir, () => ({ version: 1, provider: "tailscale-serve", layout: "one-origin", state: "on", host: HOST, ...ONE, owner: { login: "you@example.com" }, hostHeader: "preserved", verifiedAt: new Date(clock - 60_000).toISOString() }));
    const tailscale = { serve: routerServe() };
    const routers = [];
    const offs = [];
    const manager = createRemoteManager({
      controlDir: dir,
      ports: { t3: 4773, web: 5174, control: 4779 },
      forbidden: [4773],
      run: async (args) => ({ ok: true, stdout: JSON.stringify(args[0] === "status" ? status : tailscale.serve) }),
      now: () => clock,
      onOff: (change) => offs.push(change),
      startGateImpl: async (options) => ({ options, closeEverything() {}, dropConnections() {} }),
      startRouterImpl:
        startRouterImpl ??
        (async (options) => {
          const router = { options, closed: false, dropped: 0, closeEverything() { this.closed = true; }, dropConnections() { this.dropped += 1; } };
          routers.push(router);
          return router;
        }),
      destinations: { launcher: () => "launcher", web: () => "web" },
    });
    return { dir, manager, tailscale, routers, offs, advance: (ms) => (clock += ms), now: () => clock };
  }

  it("holds the router on remote.json's port beside the gate, hands it the three listeners, and verifies the one mapping", async () => {
    const box = oneOrigin();
    await box.manager.tick();
    assert.equal(box.manager.routerRunning(), true);
    assert.equal(box.routers[0].options.port, 4778);
    const { destinations } = box.routers[0].options;
    assert.deepEqual([destinations.launcher(), destinations.web(), typeof destinations.gate()], ["launcher", "web", "object"]);
    assert.equal(readRemote(box.dir).verifiedAt, new Date(box.now()).toISOString());
    assert.deepEqual(box.manager.routerStatus(), { listening: true, port: 4778, error: null });
  });

  it("drift turns it off and cuts the router's connections; the user's own T3 on another port doesn't", async () => {
    const box = oneOrigin();
    await box.manager.tick();
    box.tailscale.serve = routerServe({ TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:4778" } } }, [`${HOST}:8443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3773" } } } } });
    box.advance(VERIFY_EVERY_MS + 1);
    await box.manager.tick();
    assert.equal(readRemote(box.dir).state, "on", "beside the user's own T3: still on");
    box.tailscale.serve = routerServe({ AllowFunnel: { [`${HOST}:443`]: true } });
    box.advance(VERIFY_EVERY_MS + 1);
    await box.manager.tick();
    assert.equal(readRemote(box.dir).state, "off");
    assert.equal(box.routers[0].dropped, 1);
    assert.equal(box.routers[0].closed, false, "it keeps the port (503 while off)");
    assert.equal(box.offs.length, 1);
  });

  it("a router that can't listen turns remote off, never refreshed (as the gate)", async () => {
    const box = oneOrigin({ startRouterImpl: async () => Promise.reject(Object.assign(new Error("in use"), { code: "EADDRINUSE" })) });
    const before = readRemote(box.dir).verifiedAt;
    await box.manager.tick();
    const record = readRemote(box.dir);
    assert.equal(record.state, "off");
    assert.match(record.off.reason, /router isn't listening on 127\.0\.0\.1:4778 \(EADDRINUSE: another program holds that port\)/);
    assert.equal(record.verifiedAt, before);
    assert.equal(box.manager.routerStatus().error.code, "EADDRINUSE");
  });

  it("a three-origin record holds no router; a stop closes it", async () => {
    const box = oneOrigin();
    await box.manager.tick();
    updateRemote(box.dir, (current) => ({ ...current, layout: "three-origin", ports: PORTS, targets: TARGETS }));
    await box.manager.tick();
    assert.equal(box.manager.routerRunning(), false);
    assert.equal(box.routers[0].closed, true);
    const again = oneOrigin();
    await again.manager.tick();
    await again.manager.stop();
    assert.equal(again.routers[0].closed, true);
  });
});

describe("a phone's server session", () => {
  it("is a 2-minute pairing with orchestration read and operate only: no filesystem:read (Fable change 3)", () => {
    const args = devicePairingArgs("dev_0123456789abcdef");
    assert.deepEqual(args, ["auth", "pairing", "create", "--json", "--ttl", "2m", "--label", "openbots-device:dev_0123456789abcdef", "--scope", "orchestration:read", "--scope", "orchestration:operate"]);
    assert.deepEqual(DEVICE_SERVER_SCOPES, ["orchestration:read", "orchestration:operate"]);
    for (const scope of ["filesystem:read", "filesystem:write", "terminal:operate", "providers:manage", "settings:write", "source-control:write", "preview:operate", "environment:maintain"]) assert.ok(!args.includes(scope), scope);
  });

  it("a revoke takes the device's open pairings too; reconcile revokes what no device owns (security review)", () => {
    const calls = [];
    const sessions = [
      { sessionId: "s-mine", issuedAt: "2026-10-01T00:00:00Z", client: { label: "openbots-device:dev_0123456789abcdef" } },
      { sessionId: "s-orphan", issuedAt: "2026-10-01T00:00:00Z", client: { label: "openbots-device:dev_ffffffffffffffff" } },
      { sessionId: "s-browser", issuedAt: "2026-10-01T00:00:00Z", client: { label: "bot-web" } },
    ];
    const pairings = [
      { id: "p-mine", label: "openbots-device:dev_0123456789abcdef", createdAt: "2026-10-16T12:00:00Z" },
      { id: "p-orphan", label: "openbots-device:dev_ffffffffffffffff", createdAt: "2026-10-16T12:00:00Z" },
      { id: "p-cli", label: "bot-web", createdAt: "2026-10-16T12:00:00Z" },
    ];
    const runCli = (_t3, args) => {
      calls.push(args);
      if (args.join(" ") === "auth session list --json") return { status: 0, stdout: JSON.stringify(sessions) };
      if (args.join(" ") === "auth pairing list --json") return { status: 0, stdout: JSON.stringify(pairings) };
      return { status: 0, stdout: "" };
    };
    const device = createDeviceSessions({ command: "t3", t3Home: "/x" }, { runCli });
    assert.equal(device.revokeSessions("dev_0123456789abcdef"), 1);
    const revokedNow = () => calls.filter((args) => args[2] === "revoke").map((args) => `${args[1]}:${args[3]}`);
    assert.deepEqual(revokedNow(), ["session:s-mine", "pairing:p-mine"]);
    calls.length = 0;
    assert.equal(device.reconcile(["dev_0123456789abcdef"]), 2);
    assert.deepEqual(revokedNow(), ["session:s-orphan", "pairing:p-orphan"]);
    // The known devices are read after the lists: one claimed meanwhile isn't an orphan.
    calls.length = 0;
    let asked = 0;
    assert.equal(device.reconcile(() => (asked += 1, ["dev_0123456789abcdef", "dev_ffffffffffffffff"])), 0);
    assert.equal(asked, 1);
    assert.ok(calls.findIndex((args) => args.join(" ") === "auth pairing list --json") >= 0);
  });

  it("a revoke takes the sessions first, so a failing pairing list leaves none alive", () => {
    const calls = [];
    const runCli = (_t3, args) => {
      calls.push(args.join(" "));
      if (args.join(" ") === "auth session list --json") return { status: 0, stdout: JSON.stringify([{ sessionId: "s1", client: { label: "openbots-device:dev_0123456789abcdef" } }]) };
      if (args.join(" ") === "auth pairing list --json") return { status: 1, stderr: "database locked" };
      return { status: 0, stdout: "" };
    };
    const device = createDeviceSessions({ command: "t3", t3Home: "/x" }, { runCli });
    assert.throws(() => device.revokeSessions("dev_0123456789abcdef"), /auth pairing list/);
    assert.ok(calls.includes("auth session revoke s1"));
  });

  it("revokes the device's sessions by label, only those from before a renewal once a newer one exists", () => {
    const calls = [];
    const sessions = [
      { sessionId: "s1", issuedAt: "2026-10-01T00:00:00Z", client: { label: "openbots-device:dev_0123456789abcdef" } },
      { sessionId: "s2", issuedAt: "2026-10-16T12:00:00Z", client: { label: "openbots-device:dev_0123456789abcdef" } },
      { sessionId: "s3", issuedAt: "2026-10-01T00:00:00Z", client: { label: "bot-web" } },
      { sessionId: "s4", issuedAt: "2026-10-01T00:00:00Z", revokedAt: "x", client: { label: "openbots-device:dev_0123456789abcdef" } },
    ];
    const runCli = (_t3, args) => {
      calls.push(args);
      if (args[1] === "session" && args[2] === "list") return { status: 0, stdout: JSON.stringify(sessions) };
      if (args[1] === "pairing") return { status: 0, stdout: 'Pairing created\n{"credential":"PAIR-1"}' };
      return { status: 0, stdout: "" };
    };
    const device = createDeviceSessions({ command: "t3", t3Home: "/x" }, { runCli });
    assert.deepEqual(device.mintPairing("dev_0123456789abcdef"), { credential: "PAIR-1" });
    assert.equal(device.revokeSessions("dev_0123456789abcdef", { before: Date.parse("2026-10-10T00:00:00Z") }), 1);
    assert.deepEqual(calls.filter((args) => args[2] === "revoke").map((args) => args[3]), ["s1"]);
    calls.length = 0;
    assert.equal(device.revokeSessions("dev_0123456789abcdef", { before: Date.parse("2026-10-20T00:00:00Z") }), 0, "no newer session yet: nothing revoked");
    assert.equal(device.revokeSessions("dev_0123456789abcdef"), 2);
  });
});
