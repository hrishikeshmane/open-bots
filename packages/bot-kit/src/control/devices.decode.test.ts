import { describe, expect, it } from "vite-plus/test";

import { checkDecodeCase, REFUSAL, type DecodeCase, without } from "./decode.fixtures.ts";
import { askToConnectBrowser, claimDevice, collectBrowserLink, withdrawBrowserRequest } from "./devices.ts";

const device = { id: "d1", label: "iPhone", createdAt: "2026-12-14T00:00:00Z", lastSeenAt: "2026-12-14T00:00:00Z", kind: "native", origin: null, scopes: ["read", "approve"], renewedAt: null, codeId: null };
const urls = { web: "https://h.ts.net", server: "https://h.ts.net:8443", launcher: "https://h.ts.net:9443" };
const browser = { id: "b1", label: "Chrome", createdAt: "2026-12-14T00:00:00Z", lastSeenAt: "2026-12-14T00:00:00Z", origin: "http://127.0.0.1:5174", current: true };
const request = { id: "r1", origin: "http://127.0.0.1:5174", agent: "Chrome", createdAt: "2026-12-14T00:00:00Z", expiresAt: "2026-12-14T00:10:00Z" };
const listener = { listening: true, port: 8443, error: null };
const remote = {
  state: "on",
  host: "h.ts.net",
  ports: { web: 443, server: 8443, launcher: 9443 },
  owner: "me",
  urls,
  verifiedAt: "2026-12-14T00:00:00Z",
  off: null,
  problem: null,
  devices: 1,
  gate: listener,
  router: null,
  layout: "three-origin",
  turnOn: { state: "idle", phase: null, startedAt: null, endedAt: null, error: null, warning: null },
};
const setup = { ready: false, code: "logged_out", problem: "Log in to Tailscale.", host: null, owner: null, others: 0 };
const claim = { device, controlToken: "obd_1.x", server: { url: urls.server, pairingCode: "pc" } };

const cases: ReadonlyArray<DecodeCase> = [
  { route: "GET /v1/devices/self", run: (c) => c.devices.self(), good: { device, scopes: ["read"], local: false, remote: urls, renewDueAt: "2026-12-20T00:00:00Z" }, bad: [{ device: null, scopes: ["read"], local: true }, { device: null, scopes: ["root"], local: true, remote: null }, { device: without(device, "scopes"), scopes: [], local: false, remote: null }] },
  { route: "DELETE /v1/devices/self", run: (c) => c.devices.signOut(), good: { revoked: true, sessionsRevoked: 2, sessionsProblem: null }, bad: [{ sessionsRevoked: 2 }, { revoked: true, sessionsRevoked: "2" }] },
  { route: "POST /v1/devices/self/renew", run: (c) => c.devices.renew(), good: { controlToken: "obd_1.y", server: { url: urls.server, pairingCode: "pc" } }, bad: [{ controlToken: "t" }, { controlToken: "t", server: { url: urls.server } }] },
  { route: "POST /v1/devices/self/renewed", run: (c) => c.devices.renewed(), good: { revoked: 1 }, bad: [{ revoked: true }] },
  { route: "GET /v1/devices", run: (c) => c.devices.list(), good: { devices: [device], openCodes: 0 }, bad: [{ devices: [device] }, { devices: [{ ...device, kind: "watch" }], openCodes: 0 }] },
  { route: "POST /v1/devices/codes", run: (c) => c.devices.code("iPhone"), good: { id: "c1", code: "ABCD-EFGH-JKLM", expiresAt: "x", link: "https://h.ts.net/pair/phone#code=ABCD-EFGH-JKLM" }, bad: [{ code: "ABCD", expiresAt: "x" }] },
  { route: "DELETE /v1/devices/:id", run: (c) => c.devices.revoke("d1"), good: { revoked: true }, bad: [{}] },
  { route: "DELETE /v1/devices", run: (c) => c.devices.revokeAll(), good: { revoked: [{ id: "d1", revoked: true, sessionsRevoked: 1, sessionsProblem: null }] }, bad: [{ revoked: [{ revoked: true }] }, { revoked: 2 }] },
  { route: "GET /v1/browsers", run: (c) => c.browsers.list(), good: { browsers: [browser], legacyUntil: null }, bad: [{ browsers: [browser] }, { browsers: [without(browser, "current")], legacyUntil: null }] },
  { route: "DELETE /v1/browsers", run: (c) => c.browsers.signOutOthers(), good: { revoked: 2, legacyEnded: true }, bad: [{ revoked: 2 }] },
  { route: "DELETE /v1/browsers/self", run: (c) => c.browsers.signOut(), good: { revoked: true }, bad: [{ revoked: 1 }] },
  { route: "DELETE /v1/browsers/:id", run: (c) => c.browsers.revoke("b1"), good: { revoked: true }, bad: [{}] },
  { route: "GET /v1/pairing/browser-requests", run: (c) => c.browserRequests.list(), good: { requests: [request] }, bad: [{ requests: [without(request, "agent")] }] },
  { route: "POST /v1/pairing/browser-requests/approve", run: (c) => c.browserRequests.approve("ABC"), good: { approved: request }, bad: [{ approved: true }] },
  { route: "DELETE /v1/pairing/browser-requests", run: (c) => c.browserRequests.declineAll(), good: { declined: 2 }, bad: [{ declined: [] }] },
  { route: "GET /v1/remote", run: (c) => c.remote.status(), good: remote, bad: [without(remote, "devices"), { ...remote, state: "maybe" }, { ...remote, ports: { web: 443 } }, { ...remote, gate: { listening: true } }, { ...remote, turnOn: { state: "idle" } }] },
  { route: "GET /v1/remote/setup", run: (c) => c.remote.setup(), good: setup, bad: [without(setup, "others"), { ...setup, code: "no_wifi" }] },
  { route: "POST /v1/remote/on", run: (c) => c.remote.on(), good: { ...remote, state: "pending" }, bad: [{ state: "pending" }] },
  { route: "POST /v1/remote/check", run: (c) => c.remote.check(), good: remote, bad: [{ ...remote, urls: { web: "x" } }] },
  { route: "POST /v1/remote/off", run: (c) => c.remote.off(), good: { ...remote, state: "off", urls: null, off: { at: null, reason: "Turned off on this computer." } }, bad: [{ ...remote, off: { at: null } }] },
];

const answering = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof globalThis.fetch;
const ask = { id: "r1", secret: "s" };

describe("phones, browsers and remote access: every answer decoded", () => {
  for (const c of cases) it(c.route, () => checkDecodeCase(c));

  it("the calls without a bearer decode too: a claim, an ask, a collect and a withdraw", async () => {
    expect(await claimDevice("https://h.ts.net:9443", { code: "ABCD-EFGH-JKLM", label: "iPhone" }, answering(200, claim))).toEqual({ ok: true, value: claim });
    expect(await claimDevice("https://h.ts.net:9443", { code: "ABCD-EFGH-JKLM", label: "iPhone" }, answering(200, without(claim, "controlToken")))).toEqual(REFUSAL);
    const asked = { id: "r1", secret: "s", code: "AB12", expiresAt: "x" };
    expect(await askToConnectBrowser("http://127.0.0.1:4779", answering(200, asked))).toEqual({ ok: true, value: asked });
    expect(await askToConnectBrowser("http://127.0.0.1:4779", answering(200, without(asked, "secret")))).toEqual(REFUSAL);
    expect(await collectBrowserLink("http://127.0.0.1:4779", ask, answering(202, { state: "waiting", expiresAt: "x" }))).toEqual({ ok: true, value: { state: "waiting", expiresAt: "x" } });
    expect(await collectBrowserLink("http://127.0.0.1:4779", ask, answering(200, { state: "approved", link: "/pair#x" }))).toEqual({ ok: true, value: { state: "approved", link: "/pair#x" } });
    expect(await collectBrowserLink("http://127.0.0.1:4779", ask, answering(200, { state: "approved" }))).toEqual(REFUSAL);
    expect(await withdrawBrowserRequest("http://127.0.0.1:4779", ask, answering(200, { withdrawn: "yes" }))).toEqual(REFUSAL);
    // A refusal stays the launcher's own words.
    expect(await claimDevice("https://h.ts.net:9443", { code: "x", label: "y" }, answering(401, { error: "That code didn't work.", code: "bad_code" }))).toEqual({ ok: false, status: 401, error: "That code didn't work.", code: "bad_code" });
  });
});
