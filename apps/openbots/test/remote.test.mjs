// Remote access's record and what it reads from Tailscale (src/remote/{config,tailscale}.mjs).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { activeRemote, parseRemote, readRemote, remoteState, remoteUrls, STALE_AFTER_MS, turnRemoteOff, updateRemote } from "../src/remote/config.mjs";
import { checkServe, ownerAclRule, proxyPort, readTailnet, serveCommands, serveExpectations, serveMappings, serveOffCommands, stderrLabel, verifyRemote } from "../src/remote/tailscale.mjs";
import { scratchDir } from "./scratch.mjs";

const HOST = "box.tail1234.ts.net";
const PORTS = { web: 443, server: 8443, launcher: 9443 };
const TARGETS = { web: 5174, server: 4776, launcher: 4779 };
const NOW = Date.parse("2026-10-16T12:00:00Z");
const record = (extra = {}) => ({ version: 1, provider: "tailscale-serve", state: "on", host: HOST, ports: PORTS, targets: TARGETS, owner: { login: "you@example.com" }, hostHeader: "preserved", enabledAt: new Date(NOW).toISOString(), verifiedAt: new Date(NOW).toISOString(), ...extra });

const status = (extra = {}) => ({
  BackendState: "Running",
  Self: { DNSName: `${HOST}.`, UserID: 1, Online: true },
  User: { 1: { ID: 1, LoginName: "you@example.com" }, 2: { ID: 2, LoginName: "them@example.com" } },
  Peer: { a: { UserID: 1, DNSName: "phone.tail1234.ts.net." } },
  CurrentTailnet: { Name: "you@example.com", MagicDNSSuffix: "tail1234.ts.net", MagicDNSEnabled: true },
  CertDomains: [HOST],
  ...extra,
});
const serveOf = (entries, extra = {}) => ({
  TCP: Object.fromEntries(entries.map(([port]) => [String(port), { HTTPS: true }])),
  Web: Object.fromEntries(entries.map(([port, target]) => [`${HOST}:${port}`, { Handlers: { "/": { Proxy: `http://127.0.0.1:${target}` } } }])),
  ...extra,
});
const OURS = serveOf([[443, 5174], [8443, 4776], [9443, 4779]]);

describe("remote.json", () => {
  it("validates strictly: anything off-spec reads as off", () => {
    assert.ok(parseRemote(record()));
    assert.equal(parseRemote(record({ host: "box.example.com" })), null);
    assert.equal(parseRemote(record({ host: "BOX.tail1234.ts.net" })), null);
    assert.equal(parseRemote(record({ ports: { web: 443, server: 443, launcher: 9443 } })), null);
    assert.equal(parseRemote(record({ owner: { login: "" } })), null);
    assert.equal(parseRemote(record({ owner: { login: "a b" } })), null);
    assert.equal(parseRemote(record({ hostHeader: null })), null, "on needs the measured Host handling");
    assert.equal(parseRemote(record({ verifiedAt: "never" })), null);
    assert.equal(parseRemote(record({ provider: "cloudflare" })), null);
    assert.equal(parseRemote({ ...record(), version: 2 }), null);
  });

  it("is on only while verified recently, pending only in its window", () => {
    assert.equal(remoteState(parseRemote(record()), NOW + 60_000), "on");
    assert.equal(remoteState(parseRemote(record()), NOW + STALE_AFTER_MS + 1), "off");
    const pending = parseRemote(record({ state: "pending", hostHeader: null, verifiedAt: null, pendingSince: new Date(NOW).toISOString() }));
    assert.equal(remoteState(pending, NOW + 1000), "pending");
    assert.equal(remoteState(pending, NOW + 3 * 60_000), "off");
    assert.equal(remoteState(null, NOW), "off");
    assert.deepEqual(remoteUrls(parseRemote(record())), { web: `https://${HOST}`, server: `https://${HOST}:8443`, launcher: `https://${HOST}:9443` });
  });

  it("is written 0600 under a lock, and turning off keeps the host and owner", () => {
    const dir = scratchDir("openbots-remote-");
    updateRemote(dir, () => record());
    assert.equal(fs.statSync(path.join(dir, "remote.json")).mode & 0o777, 0o600);
    assert.equal(activeRemote(dir, NOW).state, "on");
    turnRemoteOff(dir, "Funnel was turned on for port 443", { now: () => new Date(NOW) });
    const off = readRemote(dir);
    assert.equal(off.state, "off");
    assert.equal(off.host, HOST);
    assert.equal(off.off.reason, "Funnel was turned on for port 443");
    assert.equal(activeRemote(dir, NOW).record, null);
    assert.throws(() => updateRemote(dir, () => ({ ...record(), host: "evil.example.com" })), /invalid remote.json/);
    fs.writeFileSync(path.join(dir, "remote.json"), "{not json");
    assert.equal(readRemote(dir), null);
  });
});

describe("tailscale status", () => {
  it("names the host and the owner, and counts other people's devices", () => {
    const tailnet = readTailnet(JSON.stringify(status({ Peer: { a: { UserID: 1 }, b: { UserID: 2 }, c: { UserID: 1, Tags: ["tag:server"] } } })));
    assert.deepEqual({ ok: tailnet.ok, host: tailnet.host, owner: tailnet.owner, others: tailnet.others }, { ok: true, host: HOST, owner: "you@example.com", others: 2 });
  });

  it("refuses without an owner it can name (Fable change 4), logged out, without MagicDNS or HTTPS", () => {
    assert.match(readTailnet(status({ Self: { DNSName: `${HOST}.`, UserID: 1, Tags: ["tag:server"] } })).problem, /tagged device/);
    assert.match(readTailnet(status({ User: {} })).problem, /doesn't name the user/);
    assert.match(readTailnet(status({ BackendState: "NeedsLogin" })).problem, /logged out/);
    assert.match(readTailnet(status({ Self: { DNSName: "box.example.com.", UserID: 1 } })).problem, /MagicDNS/);
    assert.match(readTailnet(status({ CertDomains: [] })).problem, /HTTPS certificates/);
    assert.equal(readTailnet("not json").ok, false);
  });
});

describe("tailscale serve status", () => {
  it("sees free ports, our exact mappings and someone else's", () => {
    assert.deepEqual(checkServe("{}", { host: HOST, ports: PORTS, targets: TARGETS }).free, { web: true, server: true, launcher: true });
    const ours = checkServe(JSON.stringify(OURS), { host: HOST, ports: PORTS, targets: TARGETS });
    assert.equal(ours.ok, true);
    assert.deepEqual(ours.mapped, { web: true, server: true, launcher: true });
    const taken = checkServe(serveOf([[443, 3773]]), { host: HOST, ports: PORTS, targets: TARGETS });
    assert.deepEqual(taken.conflicts, [{ key: "web", port: 443 }]);
    // v0.4 M4 (research 20 §7.5): the user's own T3 behind its own Tailscale HTTPS is someone else's
    // mapping, a conflict on that port, not drift. This assertion was `problems` naming 3773 before.
    assert.deepEqual(taken.problems, []);
    assert.deepEqual(taken.others, [{ port: 443, target: 3773, userServer: true }]);
  });

  it("lives next to the user's own T3's Tailscale HTTPS (research 20 §7.5): a conflict on its port, never drift", () => {
    const beside = checkServe(serveOf([[443, 3773], [8443, 4776], [9443, 4779], [10443, 5174]]), { host: HOST, ports: { web: 10443, server: 8443, launcher: 9443 }, targets: TARGETS, forbidden: [4773] });
    assert.equal(beside.ok, true);
    assert.deepEqual(beside.mapped, { web: true, server: true, launcher: true });
    assert.equal(checkServe(serveOf([[443, 3774]]), { host: HOST, ports: PORTS, targets: TARGETS }).ok, true);
    // Still refused: our own server directly, Executor, and raw TCP forwards to anything of ours or 3773.
    assert.match(checkServe(serveOf([[443, 5174], [8443, 4776], [9443, 4779], [10443, 4773]]), { host: HOST, ports: PORTS, targets: TARGETS, forbidden: [4773, 4312] }).problems[0], /around the gate/);
    assert.match(checkServe({ ...OURS, TCP: { ...OURS.TCP, 2222: { TCPForward: "127.0.0.1:3773" } } }, { host: HOST, ports: PORTS, targets: TARGETS }).problems[0], /raw TCP/);
    // Funnel on one of our ports stays drift whatever else is mapped.
    assert.match(checkServe({ ...serveOf([[443, 3773], [8443, 4776], [9443, 4779]]), AllowFunnel: { [`${HOST}:8443`]: true } }, { host: HOST, ports: PORTS, targets: TARGETS }).problems.join(" "), /Funnel is on for port 8443/);
  });

  it("refuses Funnel on any of our ports, in a foreground session too", () => {
    const main = checkServe({ ...OURS, AllowFunnel: { [`${HOST}:443`]: true } }, { host: HOST, ports: PORTS, targets: TARGETS });
    assert.equal(main.ok, false);
    assert.match(main.problems.join(" "), /Funnel is on for port 443/);
    const foreground = checkServe({ ...OURS, Foreground: { s1: { AllowFunnel: { [`${HOST}:9443`]: true } } } }, { host: HOST, ports: PORTS, targets: TARGETS });
    assert.equal(foreground.ok, false);
    // Funnel on another port that reaches one of our targets.
    const side = checkServe(serveOf([[443, 5174], [8443, 4776], [9443, 4779], [10000, 4779]], { AllowFunnel: { [`${HOST}:10000`]: true } }), { host: HOST, ports: PORTS, targets: TARGETS });
    assert.equal(side.ok, false);
  });

  it("refuses a mapping straight to the server, Executor or 3773/3774, plain HTTP and raw TCP forwards", () => {
    const direct = checkServe(serveOf([[443, 5174], [8443, 4776], [9443, 4779], [10443, 4773]]), { host: HOST, ports: PORTS, targets: TARGETS, forbidden: [4773, 4312] });
    assert.match(direct.problems[0], /around the gate/);
    const http = checkServe({ ...OURS, TCP: { ...OURS.TCP, 443: { HTTP: true } } }, { host: HOST, ports: PORTS, targets: TARGETS });
    assert.equal(http.mapped.web, false);
    assert.match(http.problems.join(" "), /plain HTTP/);
    const tcp = checkServe({ ...OURS, TCP: { ...OURS.TCP, 2222: { TCPForward: "127.0.0.1:4776" } } }, { host: HOST, ports: PORTS, targets: TARGETS });
    assert.match(tcp.problems[0], /raw TCP/);
  });

  it("matches a mapping by port whatever its host (security review: 0.0.0.0, [::ffff:127.0.0.1], 127.0.0.2, localhost.)", () => {
    for (const host of ["0.0.0.0", "[::ffff:127.0.0.1]", "127.0.0.2", "localhost."]) {
      const sneaky = { ...OURS, TCP: { ...OURS.TCP, 10443: { HTTPS: true } }, Web: { ...OURS.Web, [`${HOST}:10443`]: { Handlers: { "/": { Proxy: `http://${host}:4773` } } } } };
      assert.match(checkServe(sneaky, { host: HOST, ports: PORTS, targets: TARGETS, forbidden: [4773] }).problems.join(" "), /around the gate/, host);
      // Our own mapping must be exactly 127.0.0.1 (or localhost).
      const moved = { ...OURS, Web: { ...OURS.Web, [`${HOST}:8443`]: { Handlers: { "/": { Proxy: `http://${host}:4776` } } } } };
      assert.equal(checkServe(moved, { host: HOST, ports: PORTS, targets: TARGETS }).mapped.server, false, host);
    }
    assert.match(checkServe({ ...OURS, TCP: { ...OURS.TCP, 2222: { TCPForward: "0.0.0.0:4773" } } }, { host: HOST, ports: PORTS, targets: TARGETS, forbidden: [4773] }).problems[0], /raw TCP/);
  });

  it("reads proxy targets and prints the commands and the owner rule", () => {
    assert.deepEqual(proxyPort("http://127.0.0.1:4776"), { port: 4776, scheme: "http", path: "/", loopback: true });
    assert.equal(proxyPort("http://example.com:4776").loopback, false);
    assert.equal(proxyPort("127.0.0.1:4779").port, 4779);
    assert.deepEqual(serveCommands({ ports: PORTS, targets: TARGETS })[1], ["tailscale", "serve", "--bg", "--https=8443", "http://127.0.0.1:4776"]);
    assert.match(ownerAclRule({ owner: "you@example.com", ports: PORTS }), /you@example.com:443,8443,9443/);
  });
});

describe("re-verification", () => {
  const runner = (statusValue, serveValue, { serveFails = false } = {}) => async (args) =>
    args[0] === "status" ? { ok: true, stdout: JSON.stringify(statusValue) } : serveFails ? { ok: false, stderr: "access denied" } : { ok: true, stdout: JSON.stringify(serveValue) };
  const current = parseRemote(record());

  it("passes while everything still matches", async () => {
    assert.equal((await verifyRemote(current, { run: runner(status(), OURS) })).ok, true);
  });

  it("turns off on drift: Funnel, a moved mapping, another login, another name", async () => {
    for (const [statusValue, serveValue, pattern] of [
      [status(), { ...OURS, AllowFunnel: { [`${HOST}:8443`]: true } }, /Funnel/],
      [status(), serveOf([[443, 5174], [8443, 4773], [9443, 4779]]), /around the gate/],
      [status(), serveOf([[443, 5174], [9443, 4779]]), /no longer maps server/],
      [status({ User: { 1: { LoginName: "them@example.com" } } }), OURS, /logged in as them@example.com/],
      [status({ Self: { DNSName: "other.tail1234.ts.net.", UserID: 1 }, CertDomains: ["other.tail1234.ts.net"] }), OURS, /tailnet name is now/],
    ]) {
      const result = await verifyRemote(current, { run: runner(statusValue, serveValue), forbidden: [4773] });
      assert.equal(result.ok, false);
      assert.equal(result.transient, false, String(pattern));
      assert.match(result.reason, pattern);
    }
  });

  it("is transient (no refresh, so stale reads as off) when Tailscale can't be read", async () => {
    const loggedOut = await verifyRemote(current, { run: runner(status({ BackendState: "NeedsLogin" }), OURS) });
    assert.deepEqual([loggedOut.ok, loggedOut.transient], [false, true]);
    const noServe = await verifyRemote(current, { run: runner(status(), OURS, { serveFails: true }) });
    assert.deepEqual([noServe.ok, noServe.transient], [false, true]);
    assert.match(noServe.reason, /can't be verified/);
  });
});

describe("remote enable's self-test (src/remoteCli.mjs)", async () => {
  const { parseRemotePorts, selfTest } = await import("../src/remoteCli.mjs");
  const { challengeProof } = await import("../src/control/challenge.mjs");
  const TOKEN = "t".repeat(43);
  const pending = parseRemote(record({ state: "pending", hostHeader: null, verifiedAt: null, pendingSince: new Date(NOW).toISOString() }));
  /** The tailnet as the self-test sees it: each URL's answer. */
  const tailnet = ({ seenHost = `${HOST}:9443`, environmentId = "env-1", server = `https://${HOST}:8443`, buildId = "build-1", proofPort = 4779 } = {}) => async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname === "/v1/health/challenge") return { status: 200, json: { proof: challengeProof(TOKEN, { port: proofPort, nonce: parsed.searchParams.get("nonce") }), api: 1, host: seenHost } };
    if (parsed.pathname === "/.well-known/t3/environment") return { status: 200, json: { environmentId } };
    if (parsed.pathname === "/openbots.json") return { status: 200, json: { buildId, remote: { server } } };
    return { status: 404, json: null };
  };
  const local = { environmentId: "env-1", buildId: "build-1" };

  it("parses --ports over the defaults", () => {
    assert.deepEqual(parseRemotePorts(undefined), PORTS);
    assert.deepEqual(parseRemotePorts("web=10443"), { ...PORTS, web: 10443 });
    assert.throws(() => parseRemotePorts("web=443,server=443"), /must differ/);
    assert.throws(() => parseRemotePorts("funnel=443"), /web=N/);
  });

  it("proves all three through the tailnet name and measures how Serve treats the Host", async () => {
    const preserved = await selfTest(pending, { token: TOKEN, controlPort: 4779, local, get: tailnet() });
    assert.equal(preserved.ok, true);
    assert.equal(preserved.hostHeader, "preserved");
    const rewritten = await selfTest(pending, { token: TOKEN, controlPort: 4779, local, get: tailnet({ seenHost: "127.0.0.1:4779" }) });
    assert.equal(rewritten.hostHeader, "rewritten");
  });

  it("fails on another launcher, server, web app or build behind a port", async () => {
    for (const [overrides, step] of [[{ proofPort: 4842 }, "launcher"], [{ seenHost: "evil.example" }, "launcher"], [{ environmentId: "env-2" }, "server"], [{ server: "https://other.tail1234.ts.net:8443" }, "web"], [{ buildId: "build-2" }, "web"]]) {
      const result = await selfTest(pending, { token: TOKEN, controlPort: 4779, local, get: tailnet(overrides) });
      assert.equal(result.ok, false, JSON.stringify(overrides));
      assert.equal(result.steps.at(-1).step, step);
    }
  });
});

describe("one origin (v0.4 M4: one Serve mapping to the router)", () => {
  const ONE_PORTS = { web: 443, server: 443, launcher: 443 };
  const ONE_TARGETS = { web: 5174, server: 4776, launcher: 4779, router: 4778 };
  const one = (extra = {}) => record({ layout: "one-origin", ports: ONE_PORTS, targets: ONE_TARGETS, ...extra });
  const ROUTER_ONLY = serveOf([[443, 4778]]);
  const runner = (serveValue) => async (args) => ({ ok: true, stdout: JSON.stringify(args[0] === "status" ? status() : serveValue) });

  it("validates the layout: one port for all three, four distinct targets with the router's", () => {
    const parsed = parseRemote(one());
    assert.equal(parsed.layout, "one-origin");
    assert.deepEqual(parsed.targets, ONE_TARGETS);
    assert.deepEqual(remoteUrls(parsed), { web: `https://${HOST}`, server: `https://${HOST}`, launcher: `https://${HOST}` });
    assert.equal(parseRemote(one({ ports: PORTS })), null, "one origin needs one port");
    assert.equal(parseRemote(one({ targets: TARGETS })), null, "and the router's target");
    assert.equal(parseRemote(one({ targets: { ...ONE_TARGETS, router: 4776 } })), null, "the router isn't the gate");
    assert.equal(parseRemote(record({ layout: "funnel" })), null);
    assert.equal(parseRemote(record()).layout, "three-origin", "a phase C record (no layout) is three origins");
    assert.equal(parseRemote(record({ ports: ONE_PORTS })), null, "three origins still need three ports");
  });

  it("maps one port to the router, and prints the one line to make or remove it", () => {
    const parsed = parseRemote(one());
    assert.deepEqual(serveMappings(parsed), [{ key: "router", port: 443, target: 4778 }]);
    assert.deepEqual(serveCommands(parsed), [["tailscale", "serve", "--bg", "--https=443", "http://127.0.0.1:4778"]]);
    assert.deepEqual(serveOffCommands(parsed), [["tailscale", "serve", "--https=443", "off"]]);
    assert.match(ownerAclRule({ owner: "you@example.com", ports: ONE_PORTS }), /you@example.com:443"/);
    const checked = checkServe(ROUTER_ONLY, { ...serveExpectations(parsed), forbidden: [4773] });
    assert.deepEqual([checked.ok, checked.mapped], [true, { router: true }]);
    assert.equal(checkServe(serveOf([[443, 5174]]), serveExpectations(parsed)).mapped.router, false, "the old web mapping isn't the router's");
  });

  it("re-verifies: on while the router's mapping stands, beside the user's own T3 on another port", async () => {
    const parsed = parseRemote(one({ ports: { web: 8443, server: 8443, launcher: 8443 } }));
    assert.equal((await verifyRemote(parsed, { run: runner(serveOf([[443, 3773], [8443, 4778]])), forbidden: [4773] })).ok, true);
  });

  it("turns off on drift, saying which port to change when another app took ours", async () => {
    const parsed = parseRemote(one());
    for (const [serveValue, pattern] of [
      [{ ...ROUTER_ONLY, AllowFunnel: { [`${HOST}:443`]: true } }, /Funnel is on for port 443/],
      [serveOf([[443, 3773]]), /now sends port 443 to another app on this computer \(127\.0\.0\.1:3773, most likely another server's own Tailscale HTTPS\).*openbots url/],
      [serveOf([[443, 5174]]), /now sends port 443 to another app on this computer \(127\.0\.0\.1:5174\)/],
      [{}, /no longer maps port 443/],
      [serveOf([[443, 4778], [10443, 4773]]), /around the gate/],
    ]) {
      const result = await verifyRemote(parsed, { run: runner(serveValue), forbidden: [4773] });
      assert.deepEqual([result.ok, result.transient], [false, false], String(pattern));
      assert.match(result.reason, pattern);
      assert.ok(!/\bT3\b/.test(result.reason), "user-facing words never name the server's product");
    }
  });

  it("names a failed tailscale call by a label, never by its stderr (T3's habit)", () => {
    assert.equal(stderrLabel("Access denied: serve config denied"), "permission-denied");
    assert.equal(stderrLabel("error: not logged in"), "not-logged-in");
    assert.equal(stderrLabel("weird tskey-abc123 failure"), "unknown");
    assert.equal(stderrLabel(""), "unknown");
  });
});
