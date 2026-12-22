// The control routes for Telegram and the router (docs/hld/channels.md §5.1, §2.4, M2): the token
// checked with getMe and stored like Slack's (fingerprint only back), the pairing code with its
// one-tap t.me link, Confirm carrying the @username, `reachable` set in the app only (saved Bots),
// `files` Telegram's own switch, the hub's two surfaces in GET /v1/channels, and Disconnect wiping
// only its own surface (BotFather's steps named: Telegram can't revoke a token over the API).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { EventEmitter } from "node:events";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import * as Bots from "../src/control/bots.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { channelsRoutes } from "../src/channels/api.mjs";
import { readChannelsConfig } from "../src/channels/config.mjs";
import { loadChannelsKit } from "../src/channels/kit.mjs";
import { readPairing } from "../src/channels/pairing.mjs";
import { ownerOf, writeOwner } from "../src/channels/principals.mjs";
import { armSession, readSession } from "../src/channels/session.mjs";
import { createChannelsHub } from "../src/channels/service.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const { startTelegramStub } = await import(pathToFileURL(path.resolve(HERE, "..", "..", "..", "scripts", "qa", "stubs", "telegram.mjs")).href);
const kit = await loadChannelsKit();
const BOT_ID = "7000000042";
const TOKEN = `${BOT_ID}:AAstubTelegramSecret_0123456789abcdefXY`;
const stubs = [];
after(() => Promise.all(stubs.map((stub) => stub.close().catch(() => {}))));

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-telegram-routes-"));
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: root });
  fs.mkdirSync(paths.botsStateDir, { recursive: true });
  for (const slug of ["ana", "ben"]) {
    const folder = path.join(layout.projectsDir, slug);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), JSON.stringify({ name: slug === "ana" ? "Ana" : "Ben" }));
    Bots.putBotState(paths, slug, { stateVersion: 1, slug, environmentId: "env-1", projectId: `project-${slug}`, workspaceRoot: folder, homeThreadId: `home-${slug}`, previousThreadIds: [], placement: { section: null, pinned: true, hidden: false, label: slug }, primary: false, providerInstanceId: "claude-bots", model: null, install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: "2026-10-01T00:00:00.000Z", baseFiles: {} }, trust: { origin: "authored" }, routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], usage: { windowStartedAt: "2026-10-01T00:00:00.000Z", runs: 0 }, createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z" });
  }
  return { root, paths };
}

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

async function setup() {
  const m = machine();
  const tg = await startTelegramStub({ botToken: TOKEN, username: "ana_test_bot" });
  stubs.push(tg);
  const paths = { ...m.paths, telegramTestService: tg.url };
  const runDir = path.join(m.root, "run");
  fs.mkdirSync(runDir, { recursive: true });
  const hub = createChannelsHub({
    paths,
    runDir,
    logFile: path.join(runDir, "channels.log"),
    t3Url: "http://127.0.0.1:1",
    session: { token: () => "t" },
    connect: async () => null,
    saveToInbox: () => ({}),
    readModels: () => null,
    // No gateway child in these tests: a probe that exits at once (the service restarts it; nothing listens).
    spawnGateway: () => {
      const child = new EventEmitter();
      child.exitCode = 0;
      child.signalCode = null;
      child.send = () => {};
      child.kill = () => {};
      return child;
    },
    hostOptions: { watch: async (_o, { signal }) => new Promise((resolve) => signal.addEventListener("abort", resolve)) },
  });
  const send = (method, url, body, context) => router(channelsRoutes({ paths, service: hub, readJson: async () => body }))(method, url, body, context);
  return { ...m, paths, tg, hub, send };
}
describe("telegram routes", () => {
  it("lists Slack and Telegram; Telegram has no manifest", async () => {
    const s = await setup();
    const listed = await s.send("GET", "/v1/channels");
    assert.deepEqual(listed.body.surfaces.map((view) => view.surface), ["slack", "telegram"]);
    const telegram = listed.body.surfaces[1];
    assert.equal(telegram.connected, false);
    assert.equal(telegram.profile, "full", "Telegram is always the full profile");
    assert.equal(telegram.session.limits.idleMs, 12 * 60 * 60_000);
    assert.equal(telegram.files, false, "files out are off until the owner turns them on");
    assert.deepEqual(telegram.reachable, []);
    assert.equal((await s.send("GET", "/v1/channels/telegram/manifest")).status, 404);
    assert.equal((await s.send("GET", "/v1/channels/whatsapp/manifest")).status, 404);
  });

  it("checks the token with Telegram and keeps only a fingerprint, the bot's id and @username", async () => {
    const s = await setup();
    const bad = await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: `${BOT_ID}:AAwrongwrongwrongwrongwrongwrong0000` });
    assert.deepEqual([bad.status, bad.body.code], [422, "bad_bot_token"]);
    assert.equal((await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: "nope" })).body.code, "bad_bot_token");
    assert.equal((await s.send("PUT", "/v1/channels/telegram/tokens", { appToken: "x" })).status, 400);
    const saved = await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: ` ${TOKEN} ` });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body.tokens, { bot: `${BOT_ID}:…${TOKEN.slice(-4)}`, botId: BOT_ID, username: "@ana_test_bot", botName: "Test Bot" });
    assert.equal(saved.body.startLink, "https://t.me/ana_test_bot");
    for (const body of [saved.body, (await s.send("GET", "/v1/channels")).body]) assert.ok(!JSON.stringify(body).includes("stubTelegramSecret"), "a token came back");
    const secret = path.join(s.paths.channelsDir, "secrets", "telegram.json");
    assert.equal(fs.statSync(secret).mode & 0o777, 0o600);
    assert.ok(!fs.readFileSync(path.join(s.paths.channelsDir, "config.json"), "utf8").includes("stubTelegramSecret"));
    assert.equal((await readChannelsConfig(s.paths)).surfaces.telegram.team.id, BOT_ID, "the pairing is bound to this bot's id");
  });

  it("pairs with a code and a one-tap t.me link; Confirm keeps the @username; Telegram has one profile", async () => {
    const s = await setup();
    assert.equal((await s.send("POST", "/v1/channels/telegram/pairing", {})).body.code, "no_tokens");
    await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: TOKEN });
    const started = await s.send("POST", "/v1/channels/telegram/pairing", {});
    assert.match(started.body.code, /^\d{6}$/);
    assert.equal(started.body.startLink, `https://t.me/ana_test_bot?start=${started.body.code}`);
    const pairing = readPairing(s.paths, "telegram");
    fs.writeFileSync(path.join(s.paths.channelsDir, "pairing.json"), JSON.stringify({ version: 1, telegram: { ...pairing, state: "candidate", candidate: { teamId: BOT_ID, teamName: "@ana_test_bot", userId: "4242", convId: "4242", userName: "@the_owner", at: new Date().toISOString() } } }));
    const shown = await s.send("GET", "/v1/channels/telegram/pairing");
    assert.equal(shown.body.candidate.userName, "@the_owner");
    const confirmed = await s.send("POST", "/v1/channels/telegram/pairing/confirm", { userId: "4242" });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.deepEqual({ userId: confirmed.body.principal.userId, teamId: confirmed.body.principal.teamId, userName: confirmed.body.principal.userName }, { userId: "4242", teamId: BOT_ID, userName: "@the_owner" });
    assert.equal(confirmed.body.session.armed, true);
    assert.equal((await s.send("PUT", "/v1/channels/telegram", { profile: "locked-down" })).body.code, "one_profile");
    // A token for another bot later: the pairing (bound to the old bot) no longer matches, and Settings says so.
    writeOwner(s.paths, "telegram", { ...ownerOf(s.paths, "telegram"), teamId: "7000000099" });
    assert.ok((await s.send("GET", "/v1/channels")).body.surfaces[1].problems.includes("This token is for another bot than the one you paired with. Pair again."));
    assert.equal((await s.send("PUT", "/v1/channels/telegram", { enabled: true })).body.code, "transit_required");
  });

  it("sets the reachable Bots in the app only (saved Bots), and files out on Telegram only", async () => {
    const s = await setup();
    assert.equal((await s.send("PUT", "/v1/channels/telegram", { reachable: ["mallory"] })).body.code, "no_bot");
    assert.equal((await s.send("PUT", "/v1/channels/telegram", { reachable: "ben" })).status, 400);
    assert.equal((await s.send("PUT", "/v1/channels/telegram", { reachable: Array.from({ length: 21 }, (_, index) => `b${index}`) })).status, 400);
    await s.send("PUT", "/v1/channels/telegram", { botId: "ana" });
    const set = await s.send("PUT", "/v1/channels/telegram", { reachable: ["ben", "ben", "ana"] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual(set.body.reachable, [{ botId: "ben", name: "Ben" }], "the bound Bot isn't listed as another");
    assert.equal((await s.send("PUT", "/v1/channels/slack", { reachable: ["ben"] })).body.reachable[0].botId, "ben", "Slack's router list too");
    assert.equal((await s.send("PUT", "/v1/channels/telegram", { files: true })).body.files, true);
    assert.equal((await s.send("PUT", "/v1/channels/telegram", { files: "yes" })).status, 400);
    assert.equal((await s.send("PUT", "/v1/channels/slack", { files: true })).status, 400, "Slack keeps the app line");
  });

  it("Disconnect says a token it couldn't delete is still here, never that it's gone", async () => {
    const s = await setup();
    await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: TOKEN });
    const secret = path.join(s.paths.channelsDir, "secrets", "telegram.json");
    // A folder in the file's place: removing a file there fails, whoever runs this.
    fs.rmSync(secret);
    fs.mkdirSync(path.join(secret, "kept"), { recursive: true });
    const stuck = await s.send("DELETE", "/v1/channels/telegram");
    assert.equal(stuck.status, 500, JSON.stringify(stuck.body));
    assert.equal(stuck.body.code, "not_wiped");
    assert.match(stuck.body.error, /couldn't be deleted from this computer\. Disconnect again/);
    fs.rmSync(secret, { recursive: true });
    assert.equal((await s.send("DELETE", "/v1/channels/telegram")).status, 200, "pressed again, it finishes");
  });

  it("disconnects Telegram alone: its token, principal, pairing and session go; Slack's stay; BotFather's steps named", async () => {
    const s = await setup();
    await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: TOKEN });
    const slackOwner = { surface: "slack", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() };
    const telegramOwner = { surface: "telegram", kind: "owner", teamId: BOT_ID, userId: "4242", convId: "4242", pairedAt: new Date().toISOString() };
    writeOwner(s.paths, "slack", slackOwner);
    writeOwner(s.paths, "telegram", telegramOwner);
    armSession(s.paths, "slack", slackOwner);
    armSession(s.paths, "telegram", telegramOwner);
    fs.mkdirSync(path.join(s.paths.channelsDir, "journal"), { recursive: true });
    fs.writeFileSync(path.join(s.paths.channelsDir, "journal", "slack.jsonl"), '{"v":1,"seq":1,"kind":"dropped"}\n');
    fs.writeFileSync(path.join(s.paths.channelsDir, "journal", "telegram.jsonl"), '{"v":1,"seq":1,"kind":"dropped"}\n');
    fs.mkdirSync(path.join(s.paths.channelsDir, "incoming", "telegram-4242-9"), { recursive: true });
    fs.mkdirSync(path.join(s.paths.channelsDir, "incoming", "D1-1.2"), { recursive: true });
    const result = await s.send("DELETE", "/v1/channels/telegram");
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.revoked, "skipped", "Telegram has no revoke call");
    assert.deepEqual(result.body.steps, [...kit.TELEGRAM_REVOKE_STEPS]);
    assert.match(result.body.steps[0], /@BotFather.*\/revoke/);
    assert.ok(!fs.existsSync(path.join(s.paths.channelsDir, "secrets", "telegram.json")));
    assert.equal(ownerOf(s.paths, "telegram"), null);
    assert.deepEqual(ownerOf(s.paths, "slack"), slackOwner, "Slack's owner stays");
    assert.equal(readSession(s.paths, "telegram").armedAt, null);
    assert.ok(readSession(s.paths, "slack").armedAt !== null, "Slack's session stays");
    assert.ok(fs.existsSync(path.join(s.paths.channelsDir, "journal", "slack.jsonl")));
    assert.ok(!fs.existsSync(path.join(s.paths.channelsDir, "journal", "telegram.jsonl")));
    assert.ok(fs.existsSync(path.join(s.paths.channelsDir, "incoming", "D1-1.2")));
    assert.ok(!fs.existsSync(path.join(s.paths.channelsDir, "incoming", "telegram-4242-9")));
    const config = (await readChannelsConfig(s.paths)).surfaces.telegram;
    assert.deepEqual([config.enabled, config.fingerprints, config.team], [false, null, null]);
    await s.hub.stop();
  });

  it("a token for another bot starts the surface over; a new token for the same bot keeps everything (review)", async () => {
    const s = await setup();
    await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: TOKEN });
    const owner = { surface: "telegram", kind: "owner", teamId: BOT_ID, userId: "4242", convId: "4242", pairedAt: new Date().toISOString() };
    writeOwner(s.paths, "telegram", owner);
    const dir = s.paths.channelsDir;
    const stale = { "cursors-telegram.json": { version: 1, telegram: { lastTs: null, lastSeenAt: new Date().toISOString(), offset: 900_000 } }, "seen-telegram.json": { version: 1, keys: { "telegram:update:899999": Date.now() } }, "host-telegram.json": { version: 1, cursors: { telegram: 40 }, records: [], deliveries: [] } };
    const plant = () => {
      for (const [name, value] of Object.entries(stale)) fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
      fs.mkdirSync(path.join(dir, "journal"), { recursive: true });
      fs.writeFileSync(path.join(dir, "journal", "telegram.jsonl"), '{"v":1,"seq":40,"kind":"ignored"}\n');
    };
    plant();
    // BotFather's /revoke: a new token, the same bot. Its offset and history still hold.
    const sameBot = await startTelegramStub({ botToken: `${BOT_ID}:AAnewTokenSameBot_0123456789abcdefXY`, username: "ana_test_bot" });
    stubs.push(sameBot);
    s.paths.telegramTestService = sameBot.url;
    assert.equal((await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: `${BOT_ID}:AAnewTokenSameBot_0123456789abcdefXY` })).status, 200);
    for (const name of Object.keys(stale)) assert.ok(fs.existsSync(path.join(dir, name)), `${name} kept for the same bot`);
    assert.deepEqual(ownerOf(s.paths, "telegram"), owner);
    // Another bot: its update and message ids start over and the owner paired with the old one.
    const otherBot = await startTelegramStub({ botToken: "7000000077:AAanotherBotToken_0123456789abcdefXY", username: "other_test_bot" });
    stubs.push(otherBot);
    s.paths.telegramTestService = otherBot.url;
    const swapped = await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: "7000000077:AAanotherBotToken_0123456789abcdefXY" });
    assert.equal(swapped.status, 200, JSON.stringify(swapped.body));
    for (const name of Object.keys(stale)) assert.ok(!fs.existsSync(path.join(dir, name)), `${name} wiped for another bot`);
    assert.ok(!fs.existsSync(path.join(dir, "journal", "telegram.jsonl")));
    assert.equal(ownerOf(s.paths, "telegram"), null, "pair again with the new bot");
    assert.ok(fs.existsSync(path.join(dir, "secrets", "telegram.json")), "the new token is saved");
    assert.equal((await readChannelsConfig(s.paths)).surfaces.telegram.team.id, "7000000077");
    await s.hub.stop();
  });

  it("refuses Confirm on a contested pairing: someone else sent the code (sec R1)", async () => {
    const s = await setup();
    await s.send("PUT", "/v1/channels/telegram/tokens", { botToken: TOKEN });
    await s.send("POST", "/v1/channels/telegram/pairing", {});
    const pairing = readPairing(s.paths, "telegram");
    fs.writeFileSync(path.join(s.paths.channelsDir, "pairing.json"), JSON.stringify({ version: 1, telegram: { ...pairing, state: "contested", candidate: null } }));
    assert.equal((await s.send("GET", "/v1/channels/telegram/pairing")).body.state, "contested");
    const refused = await s.send("POST", "/v1/channels/telegram/pairing/confirm", { userId: "4242" });
    assert.deepEqual([refused.status, refused.body.code, refused.body.error], [409, "pairing_contested", "Someone else sent this code; start over."]);
    assert.equal(ownerOf(s.paths, "telegram"), null);
    // Start over: a new code, open again.
    assert.match((await s.send("POST", "/v1/channels/telegram/pairing", {})).body.code, /^\d{6}$/);
    assert.equal(readPairing(s.paths, "telegram").state, "open");
    await s.hub.stop();
  });

  it("a deleted Bot leaves every surface's reachable list, and its Telegram host's words go (product R2, fix-forward)", async () => {
    const s = await setup();
    await s.send("PUT", "/v1/channels/telegram", { botId: "ana", reachable: ["ben"] });
    await s.send("PUT", "/v1/channels/slack", { reachable: ["ben"] });
    fs.writeFileSync(path.join(s.paths.channelsDir, "host-telegram.json"), JSON.stringify({ version: 1, cursors: { telegram: 1 }, records: [{ key: "telegram:7:4242:9", state: "replied", text: "secret plan", quoted: [], files: [], botId: "ben", deliveryId: "chd_1" }], deliveries: [{ id: "chd_1", keys: ["telegram:7:4242:9"], botId: "ben", text: "<channel-…>secret plan", state: "replied" }] }));
    await s.hub.host.botDeleted("ben");
    const config = await readChannelsConfig(s.paths);
    assert.deepEqual([config.surfaces.telegram.reachable, config.surfaces.slack.reachable], [[], []]);
    assert.ok(!fs.readFileSync(path.join(s.paths.channelsDir, "host-telegram.json"), "utf8").includes("secret plan"), "host-telegram.json redacted");
    const redact = path.join(s.paths.channelsDir, "redact-telegram.json");
    assert.ok(!fs.existsSync(path.join(s.paths.channelsDir, "redact.json")) || !JSON.parse(fs.readFileSync(path.join(s.paths.channelsDir, "redact.json"), "utf8")).telegram, "Telegram's keys never in Slack's file");
    assert.ok(fs.existsSync(redact) ? !JSON.stringify(JSON.parse(fs.readFileSync(redact, "utf8"))).includes("secret") : true);
    await s.hub.stop();
  });

  it("the hub's notification sink is on while any surface's is, at the most private setting", async () => {
    const services = { slack: { pushSink: () => ({ on: true, privacy: "full" }) }, telegram: { pushSink: () => ({ on: true, privacy: "summary" }) } };
    const hub = createChannelsHub({}, { makeService: ({ surface }) => ({ pushSink: () => services[surface].pushSink(), host: { automaticRuns: async (botId) => [{ key: `${surface}:${botId}` }] }, push: async () => surface === "telegram" }) });
    assert.deepEqual(hub.pushSink(), { on: true, privacy: "summary" });
    services.slack.pushSink = () => ({ on: false, privacy: "title-only" });
    assert.deepEqual(hub.pushSink(), { on: true, privacy: "summary" });
    services.telegram.pushSink = () => ({ on: false, privacy: "full" });
    assert.deepEqual(hub.pushSink(), { on: false, privacy: "title-only" });
    assert.deepEqual((await hub.host.automaticRuns("ana")).map((run) => run.key), ["slack:ana", "telegram:ana"], "every surface's channel turns count against the cap");
    assert.equal(await hub.push({ title: null, message: "m", click: null }), true);
  });
});
