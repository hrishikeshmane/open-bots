import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import {
  expandScopes,
  clearCachedSession,
  formatPairedSessions,
  pairedSessions,
  parseIssuedSession,
  readCachedSession,
  REUSE_MARGIN_MS,
  SCRIPT_LABEL,
  SCRIPT_SCOPES,
  scriptSessionsToPrune,
  writeCachedSession,
  TOKEN_SCOPES,
  tokenOptionsProblem,
} from "../src/scriptToken.mjs";
import { scratchDir } from "./scratch.mjs";

const file = () => path.join(scratchDir("openbots-token-"), "script-token.json");
const session = (expiresInMs, extra = {}) => ({
  token: "t",
  sessionId: "s1",
  expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
  scopes: [...SCRIPT_SCOPES],
  ...extra,
});

describe("script token cache", () => {
  it("reuses a session with time left and drops one about to expire", () => {
    const cache = file();
    writeCachedSession(cache, session(10 * 60_000));
    assert.equal(readCachedSession(cache)?.sessionId, "s1");
    writeCachedSession(cache, session(REUSE_MARGIN_MS - 1000));
    assert.equal(readCachedSession(cache), null);
    assert.equal(fs.statSync(cache).mode & 0o777, 0o600);
  });

  it("drops sessions missing a needed scope or with garbage content", () => {
    const cache = file();
    writeCachedSession(cache, session(10 * 60_000, { scopes: ["orchestration:read"] }));
    assert.equal(readCachedSession(cache), null);
    fs.writeFileSync(cache, "{nope");
    assert.equal(readCachedSession(cache), null);
  });

  it("clears only the matching session id", () => {
    const cache = file();
    writeCachedSession(cache, session(10 * 60_000));
    clearCachedSession(cache, "other");
    assert.ok(fs.existsSync(cache));
    clearCachedSession(cache, "s1");
    assert.equal(fs.existsSync(cache), false);
  });

  it("parses `auth session issue --json` output", () => {
    const parsed = parseIssuedSession('log line\n{"sessionId":"abc","token":"tok","expiresAt":"2026-10-14T09:00:00.000Z","scopes":["orchestration:read"]}');
    assert.deepEqual(parsed, { token: "tok", sessionId: "abc", expiresAt: "2026-10-14T09:00:00.000Z", scopes: ["orchestration:read"] });
    assert.throws(() => parseIssuedSession("no json"));
  });
});

describe("scriptSessionsToPrune", () => {
  it("selects only openbots-scripts sessions, keeping the cached one", () => {
    const list = [
      { sessionId: "a", client: { label: SCRIPT_LABEL } },
      { sessionId: "b", client: { label: "bot-web" } },
      { sessionId: "c", client: { label: SCRIPT_LABEL } },
      { sessionId: "d" },
      { sessionId: "e", client: { label: "openbots-scripts-not-really" } },
    ];
    assert.deepEqual(scriptSessionsToPrune(list, "c"), ["a"]);
    assert.deepEqual(scriptSessionsToPrune({ sessions: list }), ["a", "c"]);
  });
});

describe("pairedSessions (openbots sessions)", () => {
  // As `auth session list --json` prints them.
  const listed = [
    { sessionId: "s-phone", method: "browser-session-cookie", client: { label: "bot-web", deviceType: "mobile", os: "iOS", browser: "Safari" }, issuedAt: "2026-10-15T08:00:00.000Z", expiresAt: "2026-11-14T08:00:00.000Z", lastConnectedAt: "2026-10-16T07:00:00.000Z", connected: false },
    { sessionId: "s-laptop", method: "browser-session-cookie", client: { label: "bot-web", deviceType: "desktop", os: "Linux", browser: "Chrome" }, issuedAt: "2026-10-16T05:00:00.000Z", expiresAt: "2026-11-15T05:00:00.000Z", lastConnectedAt: "2026-10-16T09:30:00.000Z", connected: true },
    { sessionId: "s-new", method: "browser-session-cookie", client: { deviceType: "unknown" }, issuedAt: "2026-10-16T09:40:00.000Z", expiresAt: "2026-11-15T09:40:00.000Z", lastConnectedAt: null, connected: false },
    // The launcher's own: never listed, never revoked through `sessions`.
    { sessionId: "s-scripts", method: "bearer-access-token", client: { label: SCRIPT_LABEL, deviceType: "unknown" }, issuedAt: "2026-10-16T09:00:00.000Z", expiresAt: "2026-10-16T09:15:00.000Z", lastConnectedAt: null, connected: false },
    { sessionId: "s-limits", method: "bearer-access-token", client: { label: "openbots-launcher", deviceType: "unknown" }, issuedAt: "2026-10-16T05:00:00.000Z", lastConnectedAt: "2026-10-16T09:31:00.000Z", connected: true },
    { sessionId: "s-push", method: "bearer-access-token", client: { label: "openbots-notifier", deviceType: "unknown" }, issuedAt: "2026-10-16T05:00:00.000Z", lastConnectedAt: null, connected: false },
    { sessionId: "s-gone", client: { label: "bot-web" }, revokedAt: "2026-10-16T01:00:00.000Z" },
    // A phone paired over remote access: listed and marked, revoked with `openbots devices`.
    { sessionId: "s-device", method: "bearer-access-token", client: { label: "openbots-device:dev_0123456789abcdef", deviceType: "mobile" }, issuedAt: "2026-10-13T09:00:00.000Z", lastConnectedAt: null, connected: false },
    // A token someone issued by hand on the server's command line.
    { sessionId: "s-cli", method: "bearer-access-token", client: { label: "my-script", deviceType: "bot" }, issuedAt: "2026-10-14T09:00:00.000Z", expiresAt: "2026-10-17T09:00:00.000Z", lastConnectedAt: null, connected: false },
  ];

  it("lists the paired browsers, last seen first, without the launcher's own sessions", () => {
    const paired = pairedSessions(listed);
    assert.deepEqual(paired.map((entry) => entry.sessionId), ["s-new", "s-laptop", "s-phone", "s-cli", "s-device"]);
    assert.equal(paired[3].device, "access token");
    assert.equal(paired[4].phone, "dev_0123456789abcdef");
    assert.deepEqual(paired[1], { sessionId: "s-laptop", label: "bot-web", device: "desktop, Linux, Chrome", issuedAt: "2026-10-16T05:00:00.000Z", lastSeenAt: "2026-10-16T09:30:00.000Z", connected: true, expiresAt: "2026-11-15T05:00:00.000Z" });
    assert.equal(paired[0].device, null);
    assert.equal(pairedSessions({ sessions: listed }).length, 5);
    assert.deepEqual(pairedSessions(null), []);
  });

  it("lists a paired client that calls itself one of the launcher's own", () => {
    const named = (subject) => pairedSessions([{ sessionId: "s-x", subject, method: "bearer-access-token", client: { label: "openbots-launcher", deviceType: "desktop" }, issuedAt: "2026-12-13T09:00:00.000Z" }]).length;
    assert.equal(named("one-time-token"), 1);
    assert.equal(named("cli-issued-session"), 0);
  });

  it("marks a browser paired with a link with its launcher token, so `--revoke` ends that token too", () => {
    const [browser] = pairedSessions([{ sessionId: "s-b", method: "browser-session-cookie", client: { label: "bot-web:brw_0123456789abcdef", deviceType: "desktop", os: "Linux", browser: "Chrome" }, issuedAt: "2026-12-13T09:00:00.000Z", connected: true }]);
    assert.equal(browser.browser, "brw_0123456789abcdef");
    assert.match(formatPairedSessions([browser]), /s-b \(connected now\)\n {2}browser · desktop, Linux, Chrome/);
    // A link's browser holds an access token: still said by its device, never "access token".
    const [linked] = pairedSessions([{ sessionId: "s-t", method: "bearer-access-token", client: { label: "bot-web:brw_0123456789abcdef", deviceType: "mobile", os: "iOS", browser: "Safari" }, issuedAt: "2026-12-13T09:00:00.000Z" }]);
    assert.equal(linked.device, "mobile, iOS, Safari");
  });

  it("prints them with how to revoke one, in the CLI's own name", () => {
    // In this computer's zone, as a person reads it, never raw UTC.
    const text = formatPairedSessions(pairedSessions(listed), { cli: "openbots", now: Date.parse("2026-10-16T09:42:00.000Z"), timeZone: "UTC" });
    assert.match(text, /^s-new\n {2}unlabeled\n {2}paired 2 min ago · last seen never · expires Nov 15\n/);
    assert.match(text, /s-laptop \(connected now\)\n {2}browser · desktop, Linux, Chrome\n {2}paired Oct 16, 5:00\sAM · last seen 12 min ago · expires Nov 15\n/u);
    assert.doesNotMatch(text, /\d{4}-\d\d-\d\dT/);
    assert.match(text, /Revoke one: openbots sessions --revoke <id>/);
    assert.doesNotMatch(text, /s-scripts|s-limits|s-push|s-gone/);
    assert.match(text, /s-device\n {2}phone dev_0123456789abcdef: `openbots devices` lists it and signs it out/);
    assert.equal(formatPairedSessions([]), "No paired browsers.");
    assert.match(formatPairedSessions(pairedSessions(listed), { cli: "npm run t3 --" }), /Revoke one: npm run t3 -- sessions --revoke <id>/);
  });
});

describe("openbots token --scope read|operate (the skill pack's words)", () => {
  it("reads read as orchestration:read and operate as read and operate; other scopes pass as they are", () => {
    assert.deepEqual(expandScopes(["read"]), ["orchestration:read"]);
    assert.deepEqual(expandScopes(["operate"]), ["orchestration:read", "orchestration:operate"]);
    assert.deepEqual(expandScopes(["read", "operate", "providers:manage"]), ["orchestration:read", "orchestration:operate", "providers:manage"]);
  });

  it("takes durations the server reads and the scopes the docs name, and nothing wider", () => {
    for (const ttl of ["15m", "1h", "30d", "90s", "2w", "15 minutes", "1 hour", " 1h "]) assert.equal(tokenOptionsProblem({ ttl }), null, ttl);
    for (const ttl of ["abc", "0", "0m", "", "1.5h", "-1h", "15"]) assert.notEqual(tokenOptionsProblem({ ttl }), null, ttl);
    for (const scope of TOKEN_SCOPES) assert.equal(tokenOptionsProblem({ scope: [scope] }), null, scope);
    assert.deepEqual(TOKEN_SCOPES, ["read", "operate", "orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write", "providers:manage"]);
    for (const scope of ["admin", "relay:configure", "environment:maintain", "READ"]) assert.match(tokenOptionsProblem({ scope: ["read", scope] }), new RegExp(`not "${scope}"$`), scope);
    assert.equal(tokenOptionsProblem({}), null);
  });
});
