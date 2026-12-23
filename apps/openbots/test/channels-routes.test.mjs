// Channels: the route-completeness suite (docs/hld/channels.md §4.1, modelled on the phase-C route
// tests) and the channel routes themselves. Phase 1 answers no approval from a channel; four
// standing layers prove it:
//   1. the closed event list: one handled Slack event type (bot-kit's table test lists the rest);
//   2. the import graph: nothing under src/channels/ reaches the rules store, its answerer or API,
//      grants, the handoff ledger, worker or API, the edit grant, the control server or the device
//      registry, and no channel source names an approval command; every control route is
//      classified app-only or channel-safe, and an unclassified one fails here;
//   3. the credential: the gateway's config names only paths and switches (no T3 or control
//      credential), and its IPC carries none (the host's allowlist of one is channels-host.test.mjs);
//   4. end to end: scripts/qa/channels-e2e.ts (a stub Slack, the fake agent, a private server).
// The routes: no token ever comes back (fingerprints only), the scopes are what a phone may do
// (read and re-arm), a session re-arms only with a valid unused link or from this computer, and
// Disconnect wipes the surface's state and names the steps at Slack.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { controlPaths } from "../src/control/config.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { CHANNEL_ROUTE_SCOPES, channelsRoutes } from "../src/channels/api.mjs";
import { readChannelsConfig } from "../src/channels/config.mjs";
import { GATEWAY_KEYS } from "../src/channels/gateway.mjs";
import { loadChannelsKit } from "../src/channels/kit.mjs";
import { readPairing } from "../src/channels/pairing.mjs";
import { ownerOf, writeOwner } from "../src/channels/principals.mjs";
import { GATEWAY_CONFIG_KEYS } from "../src/channels/service.mjs";
import { mintLink, readSession } from "../src/channels/session.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, "..", "src");
const CHANNELS = path.join(SRC, "channels");
const kit = await loadChannelsKit();
const { startSlackStub } = await import(pathToFileURL(path.resolve(here, "../../../scripts/qa/stubs/slack.mjs")).href);

// ---- layer 1 -----------------------------------------------------------------------------------

describe("route completeness, layer 1: the closed event list", () => {
  it("handles exactly one Slack event type, the owner's DM", () => {
    assert.deepEqual([...kit.SLACK_HANDLED], ["message.im"]);
  });

  it("classifies every other kind of envelope as not a message: acked and dropped", () => {
    const base = { type: "event_callback", team_id: "T1", event_id: "Ev1", event_time: 1 };
    const event = (fields) => kit.slackEnvelope({ ...base, event: { channel: "D1", user: "U1", ts: "1.000001", text: "yes", ...fields } }, { botUserId: "UBOT" });
    for (const fields of [{ type: "reaction_added" }, { type: "message", channel_type: "im", subtype: "message_changed" }, { type: "app_mention" }, { type: "message", channel_type: "channel" }, { type: "message", channel_type: "im", bot_id: "B1" }]) {
      assert.notEqual(event(fields).kind, "message", JSON.stringify(fields));
    }
    assert.equal(event({ type: "message", channel_type: "im" }).kind, "message");
  });
});

// ---- layer 2 -----------------------------------------------------------------------------------

/** Every module a file reaches through relative static and dynamic imports. */
function closure(entry) {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file) || !fs.existsSync(file)) return;
    seen.add(file);
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^"'`;]*?\bfrom\s*["'](\.[^"']+)["']/g)) walk(path.resolve(path.dirname(file), match[1]));
    for (const match of text.matchAll(/(?:^|\n)\s*import\s*["'](\.[^"']+)["']/g)) walk(path.resolve(path.dirname(file), match[1]));
    for (const match of text.matchAll(/import\(\s*["'](\.[^"']+)["']\s*\)/g)) walk(path.resolve(path.dirname(file), match[1]));
  };
  walk(entry);
  return seen;
}

/** Modules the channel path must never reach: approvals, rules, grants, handoffs, the control server and its routes. */
const FORBIDDEN = [
  "control/rules.mjs",
  "control/rulesAnswerer.mjs",
  "control/rulesApi.mjs",
  "control/ruleClaims.mjs",
  "control/ruleDestination.mjs",
  "control/grants.mjs",
  "control/connectors.mjs",
  "control/editGrant.mjs",
  "control/handAllows.mjs",
  "control/handoffs.mjs",
  "control/handoffWorker.mjs",
  "control/handoffBots.mjs",
  "control/handoffsApi.mjs",
  "control/roomHost.mjs",
  "control/roomsApi.mjs",
  "control/server.mjs",
  "control/devices.mjs",
  "control/token.mjs",
  "control/chatsApi.mjs",
  "limits/service.mjs",
  "limits/api.mjs",
  "limits/clock.mjs",
  "events/service.mjs",
  "notify/control.mjs",
].map((file) => path.join(SRC, file));

/** What no channel source may name: the approval and routine commands of the adapter and T3. */
const FORBIDDEN_CALLS = /\b(respondToApproval|respond|answer|acceptForSession|interruptRun|releasePreparedRun|cancelQueuedRun|detachSessions|setEnabled|runNow|upsertRoutine|upsertWebhookRoutine|addRule|recordRuleUse|applyGrant)\s*\(/;

describe("route completeness, layer 2: the import graph", () => {
  const files = fs.readdirSync(CHANNELS).filter((name) => name.endsWith(".mjs"));

  it("reaches no rule, grant, handoff, approval or control-route module from any channel file", () => {
    assert.ok(files.length >= 10, files.join(", "));
    for (const file of files) {
      const reached = closure(path.join(CHANNELS, file));
      const bad = FORBIDDEN.filter((forbidden) => reached.has(forbidden));
      assert.deepEqual(bad.map((entry) => path.relative(SRC, entry)), [], `${file} reaches them`);
    }
  });

  it("names no approval, routine or rule command in any channel source", () => {
    for (const file of files) {
      const text = fs.readFileSync(path.join(CHANNELS, file), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
      assert.doesNotMatch(text, FORBIDDEN_CALLS, file);
    }
  });

  it("classifies every control route: a new one fails here until it is", () => {
    const keys = Object.keys(ROUTE_SCOPES);
    const unclassified = keys.filter((key) => ROUTE_CLASS[key] === undefined);
    assert.deepEqual(unclassified, [], "classify each new route below as app-only or channel-safe");
    assert.deepEqual([...APP_ONLY_KEYS()].filter((key) => !keys.includes(key)), [], "a classified route the server no longer has");
    // Channel-safe = what the channel path may cause: only the channels' own read and re-arm.
    const safe = Object.entries(ROUTE_CLASS).filter(([, kind]) => kind === "channel-safe").map(([key]) => key);
    assert.deepEqual(safe.sort(), ["GET /v1/channels", "GET /v1/channels/:surface/held", "GET /v1/channels/:surface/manifest", "GET /v1/channels/:surface/messages", "POST /v1/channels/:surface/session"]);
    for (const key of safe) assert.ok(CHANNEL_ROUTE_SCOPES[key] === "read" || CHANNEL_ROUTE_SCOPES[key] === "approve", key);
  });

  it("gives phones read and re-arm only; connecting, pairing, changing and disconnecting stay on the computer", () => {
    for (const [key, scope] of Object.entries(CHANNEL_ROUTE_SCOPES)) {
      assert.equal(ROUTE_SCOPES[key], scope, key);
      if (key.startsWith("GET ") && !key.endsWith("/pairing") && !key.endsWith("/held")) assert.equal(scope, "read", key);
      else if (key === "POST /v1/channels/:surface/session" || key === "GET /v1/channels/:surface/held") assert.equal(scope, "approve");
      else assert.equal(scope, "admin", key);
    }
  });
});

// ---- layer 3 -----------------------------------------------------------------------------------

describe("route completeness, layer 3: the gateway holds no server credential", () => {
  it("its config names only paths and switches", () => {
    assert.deepEqual([...GATEWAY_CONFIG_KEYS].sort(), [...GATEWAY_KEYS].sort());
    for (const key of GATEWAY_CONFIG_KEYS) assert.doesNotMatch(key, /token|bearer|secret|session|auth|password|key$/i, key);
  });

  it("the service's gateway config and its IPC carry no bearer, whatever is configured", async () => {
    const text = fs.readFileSync(path.join(CHANNELS, "service.mjs"), "utf8");
    // What the service sends the gateway: reload, send (an outbox item), stop, redact (no payload: redact.json). Nothing else.
    const sent = [...text.matchAll(/send\(\{\s*type:\s*"([a-z-]+)"/g)].map((match) => match[1]);
    assert.deepEqual([...new Set(sent)].sort(), ["redact", "reload", "send", "stop"]);
    assert.doesNotMatch(text, /session\.token\(\)|controlToken|readControlToken/);
  });
});

// ---- the routes ----------------------------------------------------------------------------------

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-channels-routes-"));
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return { root, paths: controlPaths(layout, { home: root }) };
}

/** A route table caller: `call(method, "/v1/…", body, context)`. */
function router(routes) {
  return async (method, url, body = undefined, context = { remote: false, device: null }) => {
    const pathname = new URL(url, "http://127.0.0.1").pathname.split("/").filter(Boolean);
    for (const [routeMethod, pattern, handler] of routes) {
      if (routeMethod !== method || pattern.length !== pathname.length) continue;
      const params = {};
      if (pattern.every((part, index) => (part.startsWith(":") ? ((params[part.slice(1)] = pathname[index]), true) : part === pathname[index]))) {
        try {
          return { status: 200, body: await handler({ url, method }, params, context) };
        } catch (error) {
          return { status: error.status ?? 500, body: { error: error.message, code: error.code ?? null } };
        }
      }
    }
    return { status: 404, body: null };
  };
}

const stubs = [];
after(() => Promise.all(stubs.map((stub) => stub.close().catch(() => {}))));

describe("channel routes", () => {
  const APP = "xapp-1-A0STUB-1-abcdefghijklmnop3f9a";
  const BOT = "xoxb-1-2-abcdefghijklmnopqrst7c21";

  async function setup() {
    const m = machine();
    const slack = await startSlackStub({ teamId: "T1", teamName: "Acme", botUserId: "UBOT", appToken: APP, botToken: BOT });
    const paths = { ...m.paths, slackTestService: slack.url };
    const reloads = [];
    const posted = [];
    const heldNow = [];
    const released = [];
    const service = {
      reload: async () => reloads.push(Date.now()),
      status: () => ({ state: "off", detail: null, since: null, other: null }),
      host: { status: () => ({ held: heldNow.length, counts: { dropped: 0, delivered: 0, repliedToday: 0 } }), channelChats: () => [], postLine: async (text) => posted.push(text), held: () => heldNow, release: async (choice, keys = null) => { const moving = heldNow.filter((entry) => keys === null || keys.includes(entry.key)); const kept = heldNow.filter((entry) => !moving.includes(entry)); heldNow.length = 0; heldNow.push(...kept); released.push(keys === null ? choice : [choice, keys]); const n = moving.length; return choice === "send" ? { released: n, discarded: 0, remaining: kept.length } : { released: 0, discarded: n, remaining: kept.length }; }, nudge: () => {}, messages: () => ({ threadId: null, messages: [] }) },
      takeover: async () => {},
      disconnect: async () => ({ revoked: "ok", wiped: [], steps: [] }),
    };
    // Each call gets its own table, whose readJson answers that call's body.
    const send = (method, url, body, context) => router(channelsRoutes({ paths, service, readJson: async () => body }))(method, url, body, context);
    stubs.push(slack);
    return { ...m, paths, slack, service, reloads, posted, send, heldNow, released };
  }

  it("never returns a token: fingerprints only, everywhere", async () => {
    const s = await setup();
    const saved = await s.send("PUT", "/v1/channels/slack/tokens", { appToken: APP, botToken: BOT });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body.tokens, { app: "xapp-…3f9a", bot: "xoxb-…7c21", teamId: "T1", teamName: "Acme", botUserId: "UBOT", appId: saved.body.tokens.appId });
    const listed = await s.send("GET", "/v1/channels");
    for (const body of [saved.body, listed.body]) {
      const text = JSON.stringify(body);
      assert.ok(!text.includes(APP) && !text.includes(BOT), "a token came back");
      assert.doesNotMatch(text, /xox[bp]-[0-9]|xapp-1/);
    }
    const secret = path.join(s.paths.channelsDir, "secrets", "slack.json");
    assert.equal(fs.statSync(secret).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(secret)).mode & 0o777, 0o700);
    assert.ok(!fs.readFileSync(path.join(s.paths.channelsDir, "config.json"), "utf8").includes(BOT));
    await s.slack.close();
  });

  it("refuses bad tokens in plain words", async () => {
    const s = await setup();
    const bad = await s.send("PUT", "/v1/channels/slack/tokens", { appToken: "nope", botToken: BOT });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.code, "bad_app_token");
    const wrong = await s.send("PUT", "/v1/channels/slack/tokens", { appToken: APP, botToken: "xoxb-1-2-wrongwrongwrongwrongxxxx" });
    assert.equal(wrong.status, 422);
    assert.equal(wrong.body.code, "bad_bot_token");
    await s.slack.close();
  });

  it("serves both manifests, the locked-down one by default", async () => {
    const s = await setup();
    const locked = await s.send("GET", "/v1/channels/slack/manifest?name=Research%20Analyst");
    assert.equal(locked.body.profile, "locked-down");
    assert.deepEqual(locked.body.manifest.oauth_config.scopes.bot, [...kit.LOCKED_DOWN_SCOPES]);
    assert.equal(locked.body.manifest.display_information.name, "Research Analyst");
    assert.equal(JSON.parse(locked.body.json).settings.socket_mode_enabled, true);
    const full = await s.send("GET", "/v1/channels/slack/manifest?profile=full");
    assert.ok(full.body.manifest.oauth_config.scopes.bot.includes("commands"));
    assert.equal((await s.send("GET", "/v1/channels/telegram/manifest")).status, 404);
    await s.slack.close();
  });

  it("pairs only through the app: a code, a candidate, Confirm; turning on needs every step", async () => {
    const s = await setup();
    assert.equal((await s.send("POST", "/v1/channels/slack/pairing", {})).body.code, "no_tokens");
    await s.send("PUT", "/v1/channels/slack/tokens", { appToken: APP, botToken: BOT });
    assert.equal((await s.send("PUT", "/v1/channels/slack", { enabled: true })).body.code, "transit_required");
    const started = await s.send("POST", "/v1/channels/slack/pairing", {});
    assert.match(started.body.code, /^\d{6}$/);
    const local = await s.send("GET", "/v1/channels/slack/pairing", undefined, { remote: false, device: null });
    assert.equal(local.body.code, undefined, "the code is in the POST's answer only");
    assert.equal(local.body.state, "open");
    const stored = fs.readFileSync(path.join(s.paths.channelsDir, "pairing.json"), "utf8");
    assert.ok(!stored.includes(started.body.code), "only the salted hash is stored, never the code");
    assert.equal((await s.send("POST", "/v1/channels/slack/pairing/confirm", { userId: "U1" })).body.code, "no_candidate");
    // The gateway's code line, as the host applies it.
    const pairing = readPairing(s.paths);
    fs.writeFileSync(path.join(s.paths.channelsDir, "pairing.json"), JSON.stringify({ version: 1, slack: { ...pairing, state: "candidate", candidate: { teamId: "T1", teamName: "Acme", userId: "U1", convId: "D1", at: new Date().toISOString() } } }));
    assert.equal((await s.send("POST", "/v1/channels/slack/pairing/confirm", { userId: "U2" })).body.code, "wrong_candidate");
    const confirmed = await s.send("POST", "/v1/channels/slack/pairing/confirm", { userId: "U1" });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.deepEqual({ userId: confirmed.body.principal.userId, convId: confirmed.body.principal.convId }, { userId: "U1", convId: "D1" });
    assert.equal(confirmed.body.session.armed, true, "pairing arms the session");
    assert.equal(readPairing(s.paths), null, "the code is spent");
    assert.equal((await s.send("PUT", "/v1/channels/slack", { enabled: true })).body.code, "transit_required");
    await s.send("PUT", "/v1/channels/slack", { transitAccepted: true });
    assert.equal((await s.send("PUT", "/v1/channels/slack", { enabled: true })).body.code, "no_bot");
    await s.slack.close();
  });

  it("keeps Never expire out of the locked-down profile and the disclaimer on there", async () => {
    const s = await setup();
    assert.equal((await s.send("PUT", "/v1/channels/slack", { session: { never: true } })).body.code, "never_locked_down");
    assert.equal((await s.send("PUT", "/v1/channels/slack", { disclaimer: false })).body.disclaimer, true);
    const full = await s.send("PUT", "/v1/channels/slack", { profile: "full" });
    assert.equal(full.body.session.limits.idleMs, 12 * 60 * 60_000);
    assert.equal((await s.send("PUT", "/v1/channels/slack", { session: { never: true }, disclaimer: false })).body.disclaimer, false);
    assert.equal((await s.send("PUT", "/v1/channels/slack", { bogus: 1 })).status, 400);
    await s.slack.close();
  });

  it("re-arms only with a valid, unused link, or from this computer; a link opened without a pairing re-arms nothing", async () => {
    const s = await setup();
    const owner = { surface: "slack", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() };
    writeOwner(s.paths, "slack", owner);
    const phone = { remote: true, device: { id: "phone-1" } };
    assert.equal((await s.send("POST", "/v1/channels/slack/session", {}, phone)).body.code, "link_required");
    assert.equal((await s.send("POST", "/v1/channels/slack/session", { link: "slack.zz" }, phone)).body.code, "bad_link");
    const link = await mintLink(s.paths, "slack", owner);
    const tampered = `${link.slice(0, -1)}${link.endsWith("0") ? "1" : "0"}`;
    assert.equal((await s.send("POST", "/v1/channels/slack/session", { link: tampered }, phone)).body.code, "bad_link");
    const armed = await s.send("POST", "/v1/channels/slack/session", { link }, phone);
    assert.equal(armed.status, 200, JSON.stringify(armed.body));
    assert.equal(armed.body.armed, true);
    assert.equal((await s.send("POST", "/v1/channels/slack/session", { link }, phone)).body.code, "bad_link", "one use");
    // A link for another owner (a re-pair since) re-arms nothing.
    const other = await mintLink(s.paths, "slack", owner);
    writeOwner(s.paths, "slack", { ...owner, userId: "U2" });
    assert.equal((await s.send("POST", "/v1/channels/slack/session", { link: other }, phone)).body.code, "bad_link");
    // Settings › Continue on the computer: no link needed.
    assert.equal((await s.send("POST", "/v1/channels/slack/session", {}, { remote: false, device: null })).body.armed, true);
    assert.ok(readSession(s.paths, "slack").armedAt !== null);
    await s.slack.close();
  });

  it("Disconnect wipes the surface's state and names the steps at Slack", async () => {
    const m = machine();
    const slack = await startSlackStub({ teamId: "T1", teamName: "Acme", botUserId: "UBOT", appToken: APP, botToken: BOT });
    const paths = { ...m.paths, slackTestService: slack.url };
    const { createChannelsService } = await import("../src/channels/service.mjs");
    const runDir = path.join(m.root, "run");
    fs.mkdirSync(runDir, { recursive: true });
    const service = createChannelsService({ paths, runDir, logFile: path.join(runDir, "channels.log"), t3Url: "http://127.0.0.1:1", session: { token: () => "t" }, connect: async () => null, saveToInbox: () => ({}), readModels: () => null, hostOptions: { watch: async (_o, { signal }) => new Promise((resolve) => signal.addEventListener("abort", resolve)) } });
    const send = (method, url, body, context) => router(channelsRoutes({ paths, service, readJson: async () => body }))(method, url, body, context);
    await send("PUT", "/v1/channels/slack/tokens", { appToken: APP, botToken: BOT });
    writeOwner(paths, "slack", { surface: "slack", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() });
    await send("POST", "/v1/channels/slack/session", {});
    fs.mkdirSync(path.join(paths.channelsDir, "journal"), { recursive: true });
    fs.writeFileSync(path.join(paths.channelsDir, "journal", "slack.jsonl"), '{"v":1,"seq":1,"kind":"dropped"}\n');
    const result = await send("DELETE", "/v1/channels/slack");
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.revoked, "ok");
    assert.ok(slack.revoked > 0 || slack.calls.some((entry) => entry.method === "auth.revoke"), "auth.revoke was called");
    assert.deepEqual(result.body.steps, [...kit.SLACK_REVOKE_STEPS]);
    for (const gone of ["secrets/slack.json", "principals.json", "session.json", "journal"]) assert.ok(!fs.existsSync(path.join(paths.channelsDir, gone)), gone);
    assert.ok(fs.existsSync(path.join(paths.channelsDir, "audit.jsonl")), "the audit tail stays");
    assert.equal(ownerOf(paths, "slack"), null);
    const config = (await readChannelsConfig(paths)).surfaces.slack;
    assert.equal(config.enabled, false);
    assert.equal(config.fingerprints, null);
    await service.stop();
    await slack.close();
  });

  it("shows what waited before re-arming, and never runs it unseen: locked-down discards without a choice, full asks", async () => {
    const s = await setup();
    const owner = { surface: "slack", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() };
    writeOwner(s.paths, "slack", owner);
    const phone = { remote: true, device: { id: "phone-1" } };
    s.heldNow.push({ key: "k1", text: "summarize my inbox", at: new Date().toISOString(), files: [] });
    assert.equal((await s.send("GET", "/v1/channels/slack/held", undefined, phone)).body.code, "link_required");
    const link = await mintLink(s.paths, "slack", owner);
    const listed = await s.send("GET", `/v1/channels/slack/held?link=${link}`, undefined, phone);
    assert.deepEqual(listed.body.messages.map((entry) => entry.text), ["summarize my inbox"]);
    assert.equal(listed.body.defaultChoice, "discard");
    // Listing doesn't spend the link; arming without a choice (locked-down) discards.
    const armed = await s.send("POST", "/v1/channels/slack/session", { link }, phone);
    assert.deepEqual({ released: armed.body.released, discarded: armed.body.discarded }, { released: 0, discarded: 1 });
    assert.deepEqual(s.released, ["discard"]);
    // The full profile asks.
    await s.send("PUT", "/v1/channels/slack", { profile: "full" });
    s.heldNow.push({ key: "k2", text: "and this", at: new Date().toISOString(), files: [] });
    assert.equal((await s.send("POST", "/v1/channels/slack/session", {}, { remote: false, device: null })).body.code, "held_choice_required");
    const sent = await s.send("POST", "/v1/channels/slack/session", { held: "send", keys: ["k2"] }, { remote: false, device: null });
    assert.equal(sent.body.released, 1);
    assert.equal((await s.send("POST", "/v1/channels/slack/session", { held: "maybe" })).status, 400);
  });

  it("moves only the held messages the owner was shown (sec2: one held since stays listed)", async () => {
    const s = await setup();
    writeOwner(s.paths, "slack", { surface: "slack", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() });
    await s.send("PUT", "/v1/channels/slack", { profile: "full" });
    s.heldNow.push({ key: "k1", text: "shown", at: new Date().toISOString(), files: [] }, { key: "k2", text: "came in since", at: new Date().toISOString(), files: [] });
    const armed = await s.send("POST", "/v1/channels/slack/session", { held: "send", keys: ["k1"] });
    assert.deepEqual(armed.body, { armed: true, released: 1, discarded: 0, remaining: 1 });
    assert.deepEqual(s.released, [["send", ["k1"]]]);
    assert.deepEqual(s.heldNow.map((entry) => entry.key), ["k2"]);
    assert.equal((await s.send("POST", "/v1/channels/slack/session", { held: "send", keys: "k1" })).status, 400);
    assert.equal((await s.send("POST", "/v1/channels/slack/session", { held: "send", keys: [1] })).status, 400);
    // Send without the shown keys would release everything held, one never shown too: refused, nothing moves.
    const bare = await s.send("POST", "/v1/channels/slack/session", { held: "send" });
    assert.deepEqual([bare.status, bare.body.code], [400, "keys_required"]);
    assert.deepEqual(s.heldNow.map((entry) => entry.key), ["k2"]);
    assert.equal(s.released.length, 1);
  });

  it("says the bound Bot is gone, by the name it had, and won't turn on for it (QA P2-2)", async () => {
    const s = await setup();
    await s.send("PUT", "/v1/channels/slack/tokens", { appToken: APP, botToken: BOT });
    const stored = await readChannelsConfig(s.paths);
    stored.surfaces.slack = { ...stored.surfaces.slack, botId: "bo", botIdentity: "id-bo", botName: "Bo", transitAccepted: true };
    fs.writeFileSync(path.join(s.paths.channelsDir, "config.json"), JSON.stringify({ version: 1, surfaces: stored.surfaces }));
    writeOwner(s.paths, "slack", { surface: "slack", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() });
    const view = (await s.send("GET", "/v1/channels")).body.surfaces[0];
    assert.deepEqual(view.bot, { botId: "bo", name: "Bo", gone: true });
    assert.ok(!view.problems.some((problem) => /gone/.test(problem)), "said on the row, not in a line under Tokens");
    assert.equal((await s.send("PUT", "/v1/channels/slack", { enabled: true })).body.code, "no_bot");
  });

  it("names a workspace mismatch: paired in one, tokens for another (security review 1, residual)", async () => {
    const s = await setup();
    await s.send("PUT", "/v1/channels/slack/tokens", { appToken: APP, botToken: BOT });
    writeOwner(s.paths, "slack", { surface: "slack", kind: "owner", teamId: "T_OLD", teamName: "Globex", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() });
    assert.deepEqual((await s.send("GET", "/v1/channels")).body.surfaces[0].workspaceMismatch, { pairedIn: "Globex", tokensFor: "Acme" });
    writeOwner(s.paths, "slack", { surface: "slack", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() });
    assert.equal((await s.send("GET", "/v1/channels")).body.surfaces[0].workspaceMismatch, null);
  });

  it("voids every unused link when the session is re-armed", async () => {
    const s = await setup();
    const owner = { surface: "slack", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() };
    writeOwner(s.paths, "slack", owner);
    const first = await mintLink(s.paths, "slack", owner);
    const second = await mintLink(s.paths, "slack", owner);
    assert.equal((await s.send("POST", "/v1/channels/slack/session", { link: first }, { remote: true, device: { id: "p" } })).status, 200);
    assert.equal((await s.send("POST", "/v1/channels/slack/session", { link: second }, { remote: true, device: { id: "p" } })).body.code, "bad_link");
  });

  it("rotating the tokens restarts the gateway on the new pair and revokes the old bot token", async () => {
    const s = await setup();
    const rotations = [];
    s.service.rotateTokens = async (save, options) => {
      rotations.push(options);
      await save();
    };
    await s.send("PUT", "/v1/channels/slack/tokens", { appToken: APP, botToken: BOT });
    assert.equal(rotations.length, 0, "the first save is no rotation");
    await s.send("PUT", "/v1/channels/slack/tokens", { appToken: APP, botToken: BOT });
    assert.equal(rotations.length, 0, "the same pair again changes nothing");
    const BOT2 = "xoxb-1-2-abcdefghijklmnopqrst9999";
    const slack2 = await startSlackStub({ port: 0, teamId: "T1", teamName: "Acme", botUserId: "UBOT", appToken: APP, botToken: BOT2 });
    stubs.push(slack2);
    const send2 = (method, url, body) => router(channelsRoutes({ paths: { ...s.paths, slackTestService: slack2.url }, service: s.service, readJson: async () => body }))(method, url, body);
    const rotated = await send2("PUT", "/v1/channels/slack/tokens", { appToken: APP, botToken: BOT2 });
    assert.equal(rotated.status, 200, JSON.stringify(rotated.body));
    assert.deepEqual(rotations, [{ revokeOld: true }]);
    assert.equal(rotated.body.tokens.bot, "xoxb-…9999");
  });
});

/**
 * Every control route, classified (§4.1 layer 2): `app-only` (only the app's own requests reach
 * it; nothing on the channel path calls a control route at all) or `channel-safe` (the channels'
 * reads and the re-arm, which a channel's link leads to). A new route fails the suite until it is here.
 */
const ROUTE_CLASS = Object.freeze({
  ...Object.fromEntries(Object.keys(ROUTE_SCOPES).filter((key) => !key.includes("/v1/channels")).map((key) => [key, APP_ONLY_KEYS().has(key) ? "app-only" : undefined])),
  "GET /v1/channels": "channel-safe",
  "GET /v1/channels/:surface/manifest": "channel-safe",
  "PUT /v1/channels/:surface/tokens": "app-only",
  "PUT /v1/channels/:surface": "app-only",
  "POST /v1/channels/:surface/pairing": "app-only",
  "GET /v1/channels/:surface/pairing": "app-only",
  "POST /v1/channels/:surface/pairing/confirm": "app-only",
  "DELETE /v1/channels/:surface/pairing": "app-only",
  "POST /v1/channels/:surface/session": "channel-safe",
  "GET /v1/channels/:surface/held": "channel-safe",
  "POST /v1/channels/:surface/test": "app-only",
  "POST /v1/channels/:surface/takeover": "app-only",
  "DELETE /v1/channels/:surface": "app-only",
  "GET /v1/channels/:surface/messages": "channel-safe",
});

/** The control routes as of channels M1, every one app-only: a route added later must be added here by a reviewer. */
function APP_ONLY_KEYS() {
  return new Set(JSON.parse(fs.readFileSync(path.join(here, "fixtures", "channels-app-only-routes.json"), "utf8")));
}
