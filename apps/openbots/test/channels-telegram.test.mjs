// Telegram (docs/hld/channels.md §2.2, §3.2, §3.3, M2) against the stub Bot API
// (scripts/qa/stubs/telegram.mjs): the egress allowlist, the Bot API client, and the real gateway
// child (gateway.mjs with `surface: "telegram"`), forked with IPC, a temp state dir and lock dir.
// Journal first, offset second; the offset survives a restart and a crash; strangers get silence;
// /start + the code pairs; 409 three times stands down; retry_after is waited; files in; sends to
// the owner's chat only, HTML with a plain-text fallback, typing, documents; no token anywhere.
import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { writeManaged } from "../src/control/fsguard.mjs";
import { checkTelegramUrl, parseTestOrigin } from "../src/channels/egress.mjs";
import { readCursors, readJournal, surfaceFile } from "../src/channels/journal.mjs";
import { createTelegramApi, MAX_RETRY_AFTER_MS, redactTelegramTokens, retryAfterOf, TELEGRAM_TOKEN, TelegramError, validateTelegramToken } from "../src/channels/telegram.mjs";
import { telegramDroppedKey } from "../src/channels/telegramGateway.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATEWAY = path.resolve(HERE, "..", "src", "channels", "gateway.mjs");
const { startTelegramStub, telegramHtmlOk } = await import(pathToFileURL(path.resolve(HERE, "..", "..", "..", "scripts", "qa", "stubs", "telegram.mjs")).href);

const BOT_ID = "7000000042";
const TOKEN = `${BOT_ID}:AAstubTelegramSecret_0123456789abcdefXY`;
const OWNER = 4242;
const STRANGER = 9999;
const LEAK = /stubTelegramSecret/;

const cleanups = [];
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, what, timeoutMs = 15_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

async function stub(options = {}) {
  const tg = await startTelegramStub({ botToken: TOKEN, username: "ana_test_bot", holdMs: 300, ...options });
  cleanups.push(() => tg.close());
  return tg;
}

/** A state root with the token, the owner paired (unless `principal: false`), and its gateway.json. */
function stateRoot(tg, { principal = true, pairing = null, cursors = null, ...gateway } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-telegram-gw-"));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const channelsDir = path.join(root, "channels");
  const write = (segments, value) => writeManaged(channelsDir, segments, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  write(["secrets", "telegram.json"], { botToken: TOKEN, botId: BOT_ID, username: "ana_test_bot", savedAt: new Date().toISOString() });
  write(["principals.json"], { version: 1, slack: null, telegram: principal ? { surface: "telegram", kind: "owner", teamId: BOT_ID, userId: String(OWNER), convId: String(OWNER), pairedAt: new Date().toISOString() } : null, tombstones: [] });
  if (pairing) write(["pairing.json"], { version: 1, telegram: pairing });
  if (cursors) write([surfaceFile("cursors.json", "telegram")], { version: 1, telegram: cursors });
  write(["config.json"], { version: 1, surfaces: { telegram: { enabled: true, profile: "full", team: { id: BOT_ID, name: "@ana_test_bot" } } } });
  const locks = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-telegram-locks-"));
  cleanups.push(() => fs.rmSync(locks, { recursive: true, force: true }));
  const runDir = path.join(root, "run");
  fs.mkdirSync(runDir, { mode: 0o700 });
  const config = { channelsDir, surface: "telegram", runtimeLockDir: path.join(locks, "channels"), nonce: crypto.randomBytes(8).toString("hex"), takeover: false, slackApi: null, telegramApi: tg.url, gapFillAfterMs: 60_000, postFloorMs: 20, dev: true, faults: [], ...gateway };
  const configFile = path.join(runDir, "gateway.json");
  fs.writeFileSync(configFile, JSON.stringify(config), { mode: 0o600 });
  return { root, channelsDir, configFile, config, journal: (afterSeq = 0) => readJournal(channelsDir, "telegram", { afterSeq }), cursors: () => readCursors(channelsDir, "telegram") };
}

function startGateway(state) {
  const child = fork(GATEWAY, [state.configFile], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
  const messages = [];
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  child.on("message", (message) => messages.push(message));
  const exit = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  let exited = false;
  void exit.then(() => {
    exited = true;
  });
  const gateway = {
    child,
    messages,
    exit,
    get output() {
      return output;
    },
    message: (predicate, what, timeoutMs) => waitFor(() => messages.find(predicate), what, timeoutMs),
    running: () => waitFor(() => messages.find((message) => message.type === "status" && message.state === "running"), "the gateway running"),
    send: (item) => child.send({ type: "send", item }),
    sent: (id) => waitFor(() => messages.find((message) => message.type === "sent" && message.id === id), `sent ${id}`),
    async stop() {
      if (exited) return;
      child.send({ type: "stop" });
      await Promise.race([exit, sleep(3000)]);
      if (!exited) child.kill("SIGKILL");
      await exit;
    },
  };
  cleanups.push(() => gateway.stop());
  return gateway;
}

const ownerLines = (state) => state.journal().filter((line) => line.kind === "owner");

describe("telegram egress: exactly api.telegram.org", () => {
  it("takes https://api.telegram.org on 443 only", () => {
    assert.equal(checkTelegramUrl("https://api.telegram.org/bot1:x/getMe").kind, "telegram");
    assert.equal(checkTelegramUrl("https://API.TELEGRAM.ORG:443/x").host, "api.telegram.org");
    for (const [bad, code] of [
      ["http://api.telegram.org/x", "https_required"],
      ["https://api.telegram.org:8443/x", "not_telegram"],
      ["https://telegram.org/x", "not_telegram"],
      ["https://evil.api.telegram.org/x", "not_telegram"],
      ["https://api.telegram.org.evil.com/x", "not_telegram"],
      ["https://user:pw@api.telegram.org/x", "bad_url"],
      ["https://slack.com/api/x", "not_telegram"],
      ["https://127.0.0.1/x", "not_telegram"],
      ["not a url", "bad_url"],
    ]) assert.throws(() => checkTelegramUrl(bad), (error) => error.code === code, bad);
  });

  it("takes the dev test origin only when one is configured, and never a launcher port", () => {
    const origin = parseTestOrigin("http://127.0.0.1:4555");
    assert.equal(checkTelegramUrl("http://127.0.0.1:4555/bot1:x/getMe", { testOrigin: origin }).kind, "test");
    assert.throws(() => checkTelegramUrl("http://127.0.0.1:4555/x"), (error) => error.code === "not_telegram");
    assert.throws(() => checkTelegramUrl("http://127.0.0.1:4556/x", { testOrigin: origin }), (error) => error.code === "not_telegram");
    assert.throws(() => parseTestOrigin("http://127.0.0.1:3773"), (error) => error.code === "bad_test_origin");
  });
});

describe("telegram: the Bot API client", () => {
  it("knows a bot token's shape and never logs one", () => {
    assert.ok(TELEGRAM_TOKEN.test(TOKEN));
    assert.ok(!TELEGRAM_TOKEN.test("xoxb-1-2-3"));
    const text = redactTelegramTokens(`GET https://api.telegram.org/bot${TOKEN}/getMe failed`);
    assert.ok(!LEAK.test(text), text);
    assert.match(text, new RegExp(`${BOT_ID}:\\[redacted\\]`));
  });

  it("honours retry_after, capped at five minutes", () => {
    assert.equal(retryAfterOf({ retry_after: 3 }), 3000);
    assert.equal(retryAfterOf({ retry_after: 0 }), 1000);
    assert.equal(retryAfterOf({ retry_after: 86_400 }), MAX_RETRY_AFTER_MS);
    assert.equal(retryAfterOf(undefined), 1000);
  });

  it("maps Telegram's errors: 401 unauthorized (fatal), 409 conflict, 429 with its wait, 400 with its words", async () => {
    const tg = await stub();
    const api = createTelegramApi({ botToken: TOKEN, testOrigin: parseTestOrigin(tg.url) });
    tg.rateLimit("sendMessage", 7, 1);
    await assert.rejects(api.sendMessage({ chatId: "1", html: "hi" }), (error) => error instanceof TelegramError && error.code === "ratelimited" && error.retryAfterMs === 7000);
    tg.conflict(1);
    await assert.rejects(api.getUpdates({ timeout: 0 }), (error) => error.code === "conflict");
    await assert.rejects(api.sendMessage({ chatId: "1", html: "<b>open" }), (error) => error.code === "bad_request" && /parse entities/.test(error.description) && error.permanent === true);
    const wrong = createTelegramApi({ botToken: `${BOT_ID}:AAwrongwrongwrongwrongwrongwrong0000`, testOrigin: parseTestOrigin(tg.url) });
    await assert.rejects(wrong.getMe(), (error) => error.code === "unauthorized" && error.permanent === true && !LEAK.test(error.message));
  });

  it("validates a pasted token with getMe (the token's own bot), in plain words", async () => {
    const tg = await stub();
    const checked = await validateTelegramToken(TOKEN, { telegramApi: tg.url });
    assert.deepEqual(checked, { ok: true, botId: BOT_ID, username: "ana_test_bot", name: "Test Bot" });
    await assert.rejects(validateTelegramToken("not-a-token", { telegramApi: tg.url }), (error) => error.code === "bad_bot_token");
    await assert.rejects(validateTelegramToken(`${BOT_ID}:AAwrongwrongwrongwrongwrongwrong0000`, { telegramApi: tg.url }), (error) => error.code === "bad_bot_token");
    // A token whose id isn't the bot getMe names.
    const other = await startTelegramStub({ botToken: `7000000043:AAstubTelegramSecret_0123456789abcdefXY` });
    cleanups.push(() => other.close());
    await assert.rejects(validateTelegramToken(TOKEN.replace(BOT_ID, "7000000043"), { telegramApi: other.url }).then(() => validateTelegramToken(TOKEN, { telegramApi: other.url })), (error) => error.code === "bad_bot_token");
    // Nothing listening: network, never "bad token".
    const closed = await startTelegramStub({ botToken: TOKEN });
    const deadUrl = closed.url;
    await closed.close();
    await assert.rejects(validateTelegramToken(TOKEN, { telegramApi: deadUrl }), (error) => error.code === "network");
  });

  it("the stub's HTML check is Telegram's (balanced known tags, known entities)", () => {
    assert.ok(telegramHtmlOk('<b>a</b> <a href="https://x">y</a> &lt;&amp;&quot;'));
    for (const bad of ["<b>open", "<script>x</script>", "a < b", "&nbsp;", "<b><i>x</b></i>"]) assert.ok(!telegramHtmlOk(bad), bad);
  });
});

describe("telegram gateway: inbound", () => {
  it("deletes any webhook first, journals the owner's message before the offset moves, and posts nothing on its own", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    const gateway = startGateway(state);
    await gateway.running();
    assert.ok(tg.webhookDeletes >= 1, "deleteWebhook at start");
    assert.ok(tg.calls.findIndex((call) => call.method === "deleteWebhook") < tg.calls.findIndex((call) => call.method === "getUpdates"));
    const update = tg.message({ from: OWNER, text: "summarize yesterday" });
    await waitFor(() => ownerLines(state).length === 1, "the owner line");
    const [line] = ownerLines(state);
    assert.equal(line.key, `telegram:${BOT_ID}:${OWNER}:${update.message.message_id}`);
    assert.equal(line.eventId, `telegram:update:${update.update_id}`);
    assert.equal(line.envelope.text, "summarize yesterday");
    assert.equal(line.envelope.teamId, BOT_ID);
    await waitFor(() => state.cursors().offset === update.update_id + 1, "the offset past it");
    // The next poll confirms it to Telegram.
    await waitFor(() => tg.confirmed === update.update_id + 1, "Telegram confirmed");
    assert.deepEqual(tg.sent, []);
    assert.equal(tg.polls.at(-1).timeout, 30, "the long poll's timeout is 30 s");
    await gateway.stop();
  });

  it("keeps the offset across a restart: nothing is journaled twice", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    let gateway = startGateway(state);
    await gateway.running();
    tg.message({ from: OWNER, text: "one" });
    await waitFor(() => ownerLines(state).length === 1, "one");
    await gateway.stop();
    tg.message({ from: OWNER, text: "two (while down)" });
    gateway = startGateway(state);
    await gateway.running();
    await waitFor(() => ownerLines(state).length === 2, "two");
    await sleep(500);
    assert.deepEqual(ownerLines(state).map((entry) => entry.envelope.text), ["one", "two (while down)"]);
    await gateway.stop();
  });

  it("a crash after the journal write and before the offset: Telegram sends it again, dedup keeps one line", async () => {
    const tg = await stub();
    const state = stateRoot(tg, { faults: ["crash-before-ack"] });
    let gateway = startGateway(state);
    await gateway.running();
    const update = tg.message({ from: OWNER, text: "crash after me" });
    assert.equal(await gateway.exit, 70);
    assert.equal(ownerLines(state).length, 1);
    assert.ok((state.cursors().offset ?? 0) <= update.update_id, "the offset didn't move");
    gateway = startGateway(state);
    await gateway.running();
    await waitFor(() => state.cursors().offset === update.update_id + 1, "the offset after the redelivery");
    assert.equal(ownerLines(state).length, 1);
    await gateway.stop();
  });

  it("gives strangers silence: counted, no text, no id, nothing sent; groups and other updates ignored", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    const gateway = startGateway(state);
    await gateway.running();
    tg.message({ from: STRANGER, text: "/start" });
    tg.message({ from: STRANGER, text: "who are you?" });
    tg.message({ from: OWNER, chat: -100, chatType: "group", text: "in a group" });
    tg.update({ callback_query: { id: "c", from: { id: OWNER }, data: "approve" } });
    await waitFor(() => state.journal().length >= 4, "four lines");
    const lines = state.journal();
    assert.deepEqual(lines.map((entry) => entry.kind), ["dropped", "dropped", "ignored", "ignored"]);
    assert.equal(lines[0].key, telegramDroppedKey({ channel: String(STRANGER), ts: lines[0].key.split(":").at(-1) }));
    const text = fs.readFileSync(path.join(state.channelsDir, "journal", "telegram.jsonl"), "utf8");
    assert.ok(!text.includes("who are you") && !text.includes(String(STRANGER)), "no stranger's words or id");
    // A send to the stranger's chat is refused.
    gateway.send({ id: "x", op: "post", channel: String(STRANGER), html: "hi" });
    assert.equal((await gateway.sent("x")).error, "not_principal_channel");
    assert.deepEqual(tg.sent, []);
    await gateway.stop();
  });

  it("pairs by /start <code> or the code alone, bound to this bot: the code's hash only, the @username for the card", async () => {
    const tg = await stub();
    const salt = "s4lt";
    const codeHash = crypto.createHash("sha256").update(`${salt}482913`).digest("hex");
    const state = stateRoot(tg, { principal: false, pairing: { state: "open", codeHash, salt, expiresAt: new Date(Date.now() + 600_000).toISOString(), attempts: 0, candidate: null } });
    const gateway = startGateway(state);
    await gateway.running();
    tg.message({ from: STRANGER, text: "111111" });
    tg.message({ from: OWNER, text: "/start 482913", username: "the_owner" });
    tg.message({ from: OWNER, text: "482 913" });
    await waitFor(() => state.journal().length >= 3, "three lines");
    const lines = state.journal();
    assert.deepEqual(lines.map((entry) => [entry.kind, entry.pairing?.codeOk]), [["pairing", false], ["pairing", true], ["pairing", true]]);
    assert.deepEqual(lines[1].pairing, { codeOk: true, teamId: BOT_ID, userId: String(OWNER), convId: String(OWNER), userName: "@the_owner" });
    assert.ok(!fs.readFileSync(path.join(state.channelsDir, "journal", "telegram.jsonl"), "utf8").includes("482913"), "never the code");
    assert.deepEqual(tg.sent, []);
    await gateway.stop();
  });

  it("fetches files with getFile into incoming/telegram-… (25 MB cap, Telegram's own refusal is too_large)", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    const gateway = startGateway(state);
    await gateway.running();
    const doc = tg.addFile({ name: "agenda notes.pdf", content: "PDF-BYTES", mime: "application/pdf" });
    const huge = tg.addFile({ name: "huge.mov", content: "x", size: 21 * 1024 * 1024 });
    const update = tg.message({ from: OWNER, caption: "see", document: doc });
    tg.message({ from: OWNER, caption: "and this", document: huge });
    await waitFor(() => ownerLines(state).length === 2, "two owner lines");
    const [first, second] = ownerLines(state);
    assert.equal(first.envelope.text, "see");
    const file = first.envelope.files[0];
    assert.equal(file.path, `incoming/telegram-${OWNER}-${update.message.message_id}/1-agenda_notes.pdf`);
    assert.equal(fs.readFileSync(path.join(state.channelsDir, ...file.path.split("/")), "utf8"), "PDF-BYTES");
    assert.equal(second.envelope.files[0].error, "too_large");
    await gateway.stop();
  });

  it("after a gap, labels what Telegram kept as history and writes one gap line after it", async () => {
    const tg = await stub();
    const lastSeenAt = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
    const state = stateRoot(tg, { cursors: { lastTs: null, lastSeenAt, offset: null } });
    tg.message({ from: OWNER, text: "missed one", date: Math.floor(Date.now() / 1000) - 3 * 3600 });
    tg.message({ from: OWNER, text: "missed two", date: Math.floor(Date.now() / 1000) - 3 * 3600 + 60 });
    const gateway = startGateway(state);
    await waitFor(() => state.journal().some((entry) => entry.kind === "gap"), "the gap line");
    const lines = state.journal();
    assert.deepEqual(lines.map((entry) => [entry.kind, entry.source]), [["owner", "history"], ["owner", "history"], ["gap", "history"]]);
    assert.equal(lines[2].gap.from, lastSeenAt);
    assert.equal(lines[2].gap.found, 2);
    await gateway.stop();
  });
});

describe("telegram gateway: review round 2", () => {
  it("after more than 6 days without an update, polls without the old offset: ids that start anew still arrive (review R3)", async () => {
    const tg = await stub();
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
    // An offset far above anything the stub hands out: Telegram's ids started anew after the idle week.
    const state = stateRoot(tg, { cursors: { lastTs: null, lastSeenAt: new Date().toISOString(), offset: 900_000_000, lastUpdateAt: weekAgo } });
    const gateway = startGateway(state);
    await gateway.running();
    const update = tg.message({ from: OWNER, text: "back from holiday" });
    await waitFor(() => ownerLines(state).length === 1, "the message after the idle week");
    assert.equal(tg.polls[0].offset, 0, "the first poll asked without the old offset");
    await waitFor(() => state.cursors().offset === update.update_id + 1, "the offset set anew, below the old one");
    // Repeats from an offset-less poll are dropped by the message key.
    await sleep(800);
    assert.equal(ownerLines(state).length, 1);
    await gateway.stop();
  });

  it("brings a photo in as the largest size, a .jpg (review D)", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    const gateway = startGateway(state);
    await gateway.running();
    const small = tg.addFile({ name: "small", content: "S" });
    const big = tg.addFile({ name: "big", content: "BIG-PHOTO" });
    tg.message({ from: OWNER, caption: "look", photo: [{ file_id: small.file_id, file_unique_id: "s1", file_size: 1, width: 90 }, { file_id: big.file_id, file_unique_id: "b1", file_size: 9, width: 1280 }] });
    await waitFor(() => ownerLines(state).length === 1, "the photo");
    const [file] = ownerLines(state)[0].envelope.files;
    assert.match(file.path, /\/1-photo-b1\.jpg$/);
    assert.equal(fs.readFileSync(path.join(state.channelsDir, ...file.path.split("/")), "utf8"), "BIG-PHOTO");
    await gateway.stop();
  });

  it("refuses a file over Telegram's 20 MB bot limit without asking for it (review D)", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    const gateway = startGateway(state);
    await gateway.running();
    tg.message({ from: OWNER, caption: "huge", document: { file_id: "Fhuge", file_unique_id: "h", file_name: "movie.mp4", mime_type: "video/mp4", file_size: 20 * 1024 * 1024 + 1 } });
    await waitFor(() => ownerLines(state).length === 1, "the line");
    assert.equal(ownerLines(state)[0].envelope.files[0].error, "too_large");
    assert.ok(!tg.calls.some((call) => call.method === "getFile"), "never fetched");
    await gateway.stop();
  });

  it("still reads codes while a candidate waits, so a second account's right code can contest it (sec R1)", async () => {
    const tg = await stub();
    const salt = "s4lt";
    const codeHash = crypto.createHash("sha256").update(`${salt}482913`).digest("hex");
    const state = stateRoot(tg, { principal: false, pairing: { state: "candidate", codeHash, salt, expiresAt: new Date(Date.now() + 600_000).toISOString(), attempts: 0, candidate: { teamId: BOT_ID, teamName: null, userId: String(STRANGER), convId: String(STRANGER), at: new Date().toISOString() } } });
    const gateway = startGateway(state);
    await gateway.running();
    tg.message({ from: OWNER, text: "/start 482913" });
    await waitFor(() => state.journal().length === 1, "the line");
    assert.deepEqual([state.journal()[0].kind, state.journal()[0].pairing.codeOk, state.journal()[0].pairing.userId], ["pairing", true, String(OWNER)]);
    await gateway.stop();
  });
});

describe("telegram gateway: one poller per token", () => {
  it("stands down after three 409s in a row (another poller), says so, and exits 0", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    tg.conflict(3);
    const gateway = startGateway(state);
    const down = await gateway.message((message) => message.type === "stand-down", "the stand-down");
    assert.deepEqual(down, { type: "stand-down", reason: "conflict", other: "other-host" });
    assert.equal(await gateway.exit, 0);
    const status = JSON.parse(fs.readFileSync(path.join(state.channelsDir, surfaceFile("status.json", "telegram")), "utf8"));
    assert.equal(status.state, "stood-down");
  });

  it("rides out one or two 409s (Telegram's own handover) and keeps polling", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    tg.conflict(2);
    const gateway = startGateway(state);
    await gateway.running();
    tg.message({ from: OWNER, text: "still here" });
    await waitFor(() => ownerLines(state).length === 1, "the message");
    assert.ok(!gateway.messages.some((message) => message.type === "stand-down"));
    await gateway.stop();
  });

  it("with takeover, keeps polling through 409s while the other side stands down", async () => {
    const tg = await stub();
    const state = stateRoot(tg, { takeover: true });
    tg.conflict(5);
    const gateway = startGateway(state);
    // Each 409 is followed by the gateway's own 1.5 s pause: 7.5 s of them overran one 15 s wait for
    // "running" on a starved machine. So each poll is waited for in turn, then the running one.
    for (let n = 1; n <= 6; n += 1) await waitFor(() => tg.polls.length >= n, `poll ${n}`);
    await gateway.running();
    assert.ok(!gateway.messages.some((message) => message.type === "stand-down"));
    await gateway.stop();
  });

  it("waits a 429's retry_after before polling again", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    tg.rateLimit("getUpdates", 2, 1);
    const gateway = startGateway(state);
    await gateway.running();
    const [limited, next] = tg.calls.filter((call) => call.method === "getUpdates");
    assert.ok(next.at - limited.at >= 1900, `waited ${next.at - limited.at} ms`);
    await gateway.stop();
  });

  it("a second state root on this computer with the same token stands down (another-root) before any poll", async () => {
    const tg = await stub();
    const first = stateRoot(tg);
    const gateway = startGateway(first);
    await gateway.running();
    const second = stateRoot(tg, { runtimeLockDir: first.config.runtimeLockDir });
    const other = startGateway(second);
    const down = await other.message((message) => message.type === "stand-down", "the second's stand-down");
    assert.equal(down.other, "another-root");
    assert.equal(await other.exit, 0);
    assert.ok(!other.messages.some((message) => message.type === "status" && message.state === "running"), "the second never polled");
    await gateway.stop();
  });
});

describe("telegram gateway: out", () => {
  it("sends HTML to the owner's chat once per item, falls back to plain text when Telegram refuses it, and types while working", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    const gateway = startGateway(state);
    await gateway.running();
    gateway.send({ id: "p1", op: "post", channel: String(OWNER), html: "<b>Done.</b>", text: "Done." });
    assert.equal((await gateway.sent("p1")).ok, true);
    gateway.send({ id: "p1", op: "post", channel: String(OWNER), html: "<b>Done.</b>" });
    await waitFor(() => gateway.messages.filter((message) => message.id === "p1").length === 2, "the duplicate's answer");
    assert.equal(tg.sent.length, 1, "once per item id");
    assert.deepEqual([tg.sent[0].text, tg.sent[0].parseMode], ["<b>Done.</b>", "HTML"]);
    tg.refuseHtml(1);
    gateway.send({ id: "p2", op: "post", channel: String(OWNER), html: "<b>a &amp; b</b>" });
    assert.equal((await gateway.sent("p2")).ok, true);
    assert.deepEqual([tg.sent.at(-1).text, tg.sent.at(-1).parseMode], ["a & b", null]);
    gateway.send({ id: "r1", op: "react", channel: String(OWNER), ts: "1", name: "hourglass_flowing_sand" });
    await waitFor(() => tg.actions.length >= 1, "typing");
    assert.deepEqual([tg.actions[0].chatId, tg.actions[0].action], [String(OWNER), "typing"]);
    gateway.send({ id: "u1", op: "unreact", channel: String(OWNER), ts: "1", name: "hourglass_flowing_sand" });
    await gateway.sent("u1");
    const typed = tg.actions.length;
    await sleep(5000);
    assert.equal(tg.actions.length, typed, "no typing after unreact");
    tg.rateLimit("sendMessage", 9, 1);
    gateway.send({ id: "p3", op: "post", channel: String(OWNER), html: "later" });
    const limited = await gateway.sent("p3");
    assert.deepEqual([limited.ok, limited.error, limited.retryAfterMs], [false, "ratelimited", 9000]);
    await gateway.stop();
  });

  it("sends a staged document from outgoing/ only, then removes it", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    writeManaged(state.channelsDir, ["outgoing", "doc_1", "report.pdf"], Buffer.from("REPORT"), { mode: 0o600 });
    writeManaged(state.channelsDir, ["secrets", "link-key"], "k\n", { mode: 0o600 });
    const gateway = startGateway(state);
    await gateway.running();
    gateway.send({ id: "d1", op: "document", channel: String(OWNER), path: "outgoing/doc_1/report.pdf", name: "report.pdf" });
    assert.equal((await gateway.sent("d1")).ok, true);
    assert.deepEqual([tg.documents[0].filename, tg.documents[0].bytes.toString()], ["report.pdf", "REPORT"]);
    assert.ok(!fs.existsSync(path.join(state.channelsDir, "outgoing", "doc_1")));
    for (const bad of ["secrets/link-key", "outgoing/../secrets/link-key", "incoming/x/y", "outgoing/a"]) {
      const id = `bad-${bad}`;
      gateway.send({ id, op: "document", channel: String(OWNER), path: bad, name: "x" });
      assert.equal((await gateway.sent(id)).error, "bad_item", bad);
    }
    assert.equal(tg.documents.length, 1);
    await gateway.stop();
  });
});

describe("telegram gateway: credentials", () => {
  it("never carries the token in gateway.json, IPC, its output, status or journal, and refuses a gateway.json that holds one", async () => {
    const tg = await stub();
    const state = stateRoot(tg);
    for (const value of Object.values(state.config)) assert.ok(!LEAK.test(JSON.stringify(value)));
    const gateway = startGateway(state);
    await gateway.running();
    tg.message({ from: OWNER, text: "hi" });
    await waitFor(() => ownerLines(state).length === 1, "the line");
    gateway.send({ id: "p", op: "post", channel: String(OWNER), html: "hello" });
    await gateway.sent("p");
    await gateway.stop();
    assert.ok(!LEAK.test(JSON.stringify(gateway.messages)), "IPC");
    assert.ok(!LEAK.test(gateway.output), "output");
    assert.ok(!LEAK.test(fs.readFileSync(path.join(state.channelsDir, surfaceFile("status.json", "telegram")), "utf8")), "status");
    assert.ok(!LEAK.test(fs.readFileSync(path.join(state.channelsDir, "journal", "telegram.jsonl"), "utf8")), "journal");
    const leaky = stateRoot(tg);
    fs.writeFileSync(leaky.configFile, JSON.stringify({ ...leaky.config, extra: TOKEN }));
    const refused = startGateway(leaky);
    assert.equal(await refused.exit, 2);
    assert.ok(!LEAK.test(refused.output));
  });

  it("a rejected token is an error it stays in (no restart loop), never a stand-down", async () => {
    const tg = await startTelegramStub({ botToken: `${BOT_ID}:AAotherOtherOtherOtherOtherOther0000`, holdMs: 200 });
    cleanups.push(() => tg.close());
    const state = stateRoot(tg);
    const gateway = startGateway(state);
    const error = await gateway.message((message) => message.type === "status" && message.state === "error", "the error");
    assert.equal(error.detail, "token_rejected");
    await sleep(300);
    assert.ok(!gateway.messages.some((message) => message.type === "stand-down"));
    await gateway.stop();
  });
});

describe("channels-real.ts's flags (QA M2 P3-7)", () => {
  const script = fileURLToPath(new URL("../../../scripts/qa/channels-real.ts", import.meta.url));
  const run = (...args) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("OPEN_BOTS_QA_")));
    return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env, timeout: 30_000 });
  };

  it("--help (with or without --surface) prints the usage and exits 0, starting nothing (review r2)", () => {
    for (const args of [["--help"], ["--surface", "telegram", "--help"], ["-h"]]) {
      const done = run(...args);
      assert.equal(done.status, 0, args.join(" "));
      assert.match(done.stdout, /^usage: node scripts\/qa\/channels-real\.ts \[--surface slack\|telegram\]/u);
      assert.doesNotMatch(done.stderr, /ERR_PARSE_ARGS/u);
    }
  });

  it("an unknown flag says so with the usage, never a stack trace", () => {
    const done = run("--bogus");
    assert.equal(done.status, 2);
    assert.match(done.stdout, /Unknown option '--bogus'[\s\S]*usage:/u);
    assert.equal(done.stderr, "");
  });
});
