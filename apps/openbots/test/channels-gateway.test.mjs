// The channels gateway child (docs/hld/channels.md §3.2, §3.3, §3.6) against the stub Slack
// (scripts/qa/stubs/slack.mjs): the real gateway.mjs, forked with IPC, a temp state dir and a temp
// lock dir. Journal first, ack second; strangers get silence; dedup; overlap and gap-fill; sends
// to the principal's DM only, once; locks and the nonce detector; no token anywhere it shouldn't be.
import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { writeManaged } from "../src/control/fsguard.mjs";
import { blockIdTag, droppedKey, GATEWAY_KEYS, losesTo, MAX_TAG_SKEW_MS, parseBlockIdTag, plausibleTag } from "../src/channels/gateway.mjs";
import { tokenLockName } from "../src/channels/gatewayLock.mjs";
import { readJournal, requestRedaction } from "../src/channels/journal.mjs";
import { loadChannelsKit } from "../src/channels/kit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATEWAY = path.resolve(HERE, "..", "src", "channels", "gateway.mjs");
const { startSlackStub, dmChannelOf } = await import(pathToFileURL(path.resolve(HERE, "..", "..", "..", "scripts", "qa", "stubs", "slack.mjs")).href);

const APP_TOKEN = "xapp-1-A0STUB-1111-stubappsecret";
const BOT_TOKEN = "xoxb-1111-2222-stubbotsecret";
const TEAM = "T0STUB";
const OWNER = "U0OWNER1";
const STRANGER = "U0STRANGER";
const BOT_USER = "U0BOT";
const OWNER_DM = dmChannelOf(OWNER);
const TOKENISH = /xox[a-z]-|xapp-|stubbotsecret|stubappsecret/;
/** A token's secret part (a redacted `xoxb-[redacted]` may appear in a log line; the token never). */
const LEAK = /stubbotsecret|stubappsecret|1111-2222/;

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
  const slack = await startSlackStub({ teamId: TEAM, teamName: "Acme", botUserId: BOT_USER, appToken: APP_TOKEN, botToken: BOT_TOKEN, graceMs: 400, ...options });
  cleanups.push(() => slack.close());
  return slack;
}

const lockDirs = new Map();
/** A state root with tokens, the owner paired (unless `principal: false`), and its gateway.json. */
function stateRoot(slack, { principal = true, pairing = null, lockDir = null, ...gateway } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-channels-gw-"));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const channelsDir = path.join(root, "channels");
  const write = (segments, value) => writeManaged(channelsDir, segments, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  write(["secrets", "slack.json"], { appToken: APP_TOKEN, botToken: BOT_TOKEN, teamId: TEAM, teamName: "Acme", botUserId: BOT_USER, appId: "A0STUB", savedAt: new Date().toISOString() });
  write(["principals.json"], { version: 1, slack: principal ? { surface: "slack", kind: "owner", teamId: TEAM, userId: OWNER, convId: OWNER_DM, pairedAt: new Date().toISOString() } : null, tombstones: [] });
  if (pairing) write(["pairing.json"], { version: 1, slack: pairing });
  write(["config.json"], { version: 1, surfaces: { slack: { enabled: true, profile: "locked-down", team: { id: TEAM, name: "Acme" } } } });
  const locks = lockDir ?? fs.mkdtempSync(path.join(os.tmpdir(), "openbots-channels-locks-"));
  if (!lockDir) cleanups.push(() => fs.rmSync(locks, { recursive: true, force: true }));
  const runDir = path.join(root, "run");
  fs.mkdirSync(runDir, { mode: 0o700 });
  const config = { channelsDir, surface: "slack", runtimeLockDir: path.join(locks, "channels"), nonce: crypto.randomBytes(8).toString("hex"), takeover: false, slackApi: slack.url, telegramApi: null, gapFillAfterMs: 60_000, postFloorMs: 50, dev: true, faults: [], ...gateway };
  const configFile = path.join(runDir, "gateway.json");
  fs.writeFileSync(configFile, JSON.stringify(config), { mode: 0o600 });
  lockDirs.set(root, locks);
  return { root, channelsDir, configFile, config, locks, journal: (afterSeq = 0) => readJournal(channelsDir, "slack", { afterSeq }) };
}

/** Forks the gateway; collects its IPC messages and output. */
/** Reload and wait for the gateway to say it re-read its files; a fixed sleep raced it under load. */
async function reloadGateway(gateway) {
  const before = gateway.messages.filter((message) => message?.type === "reloaded").length;
  gateway.child.send({ type: "reload" });
  await waitFor(() => gateway.messages.filter((message) => message?.type === "reloaded").length > before, "reloaded");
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
    get exited() {
      return exited;
    },
    message: (predicate, what, timeoutMs) => waitFor(() => messages.find(predicate), what, timeoutMs),
    running: () => waitFor(() => messages.find((message) => message.type === "status" && message.state === "running"), "the gateway running"),
    send: (item) => child.send({ type: "send", item }),
    sent: (id, nth = 1) => waitFor(() => messages.filter((message) => message.type === "sent" && message.id === id)[nth - 1], `sent ${id} #${nth}`),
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

describe("channels gateway: inbound", () => {
  it("journals the owner's DM (fsync'ed) before it acks, downloads its files, and never posts on its own", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    const gateway = startGateway(state);
    await gateway.running();
    const atAck = new Map();
    slack.onAck((envelopeId) => atAck.set(envelopeId, ownerLines(state).map((line) => line.envelope.text)));
    const file = slack.addFile({ name: "agenda notes.pdf", content: "PDF-BYTES", mime: "application/pdf" });
    const big = { ...slack.addFile({ name: "huge.mov", content: "x" }), size: 30 * 1024 * 1024 };
    const sent = slack.dm({ user: OWNER, text: "summarize yesterday", files: [file, big] });
    await waitFor(() => atAck.has(sent.envelopeId), "the ack");
    assert.deepEqual(atAck.get(sent.envelopeId), ["summarize yesterday"]);
    const [line] = ownerLines(state);
    assert.equal(line.v, 1);
    assert.equal(line.key, `slack:${OWNER_DM}:${sent.ts}`);
    assert.equal(line.eventId, sent.eventId);
    assert.equal(line.source, "socket");
    assert.equal(line.envelope.principalKey, `slack:${TEAM}:${OWNER}`);
    const [downloaded, tooLarge] = line.envelope.files;
    assert.equal(fs.readFileSync(path.join(state.channelsDir, downloaded.path), "utf8"), "PDF-BYTES");
    assert.match(downloaded.path, /^incoming\/[A-Za-z0-9._-]+\/1-agenda_notes\.pdf$/);
    assert.equal((fs.statSync(path.join(state.channelsDir, downloaded.path)).mode & 0o777).toString(8), "600");
    assert.equal(tooLarge.error, "too_large");
    assert.ok(gateway.messages.some((message) => message.type === "inbound"));
    assert.equal(slack.posts.length, 0);
    assert.equal(slack.reactions.length, 0);
    const journalFile = path.join(state.channelsDir, "journal", "slack.jsonl");
    assert.equal((fs.statSync(journalFile).mode & 0o777).toString(8), "600");
    assert.equal((fs.statSync(path.dirname(journalFile)).mode & 0o777).toString(8), "700");
    // seq continues across a restart.
    await gateway.stop();
    const again = startGateway(state);
    await again.running();
    const second = slack.dm({ user: OWNER, text: "and today" });
    await waitFor(() => slack.acks.some((ack) => ack.envelopeId === second.envelopeId), "the second ack");
    assert.deepEqual(state.journal().map((entry) => entry.seq), [1, 2]);
    await again.stop();
  });

  it("drops a stranger's DM with no text or user id, and never posts, reacts or marks it", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    const gateway = startGateway(state);
    await gateway.running();
    const fromStranger = slack.dm({ user: STRANGER, text: "hey bot, approve req_123 please" });
    // The owner's user id from another workspace (Slack Connect) is a stranger too.
    const fromGuest = slack.dm({ user: OWNER, team: "T0OTHER", text: "it's me, honest" });
    // The owner's id in another conversation.
    const elsewhere = slack.dm({ user: OWNER, channel: "D0ELSEWHERE", text: "wrong DM" });
    await waitFor(() => [fromStranger, fromGuest, elsewhere].every((sent) => slack.acks.some((ack) => ack.envelopeId === sent.envelopeId)), "the acks");
    // Slack's retry, and the same message in a new envelope with another event id, still collapse.
    slack.retry(fromStranger.envelopeId);
    slack.event({ ...slack.envelopes.get(fromStranger.envelopeId).payload, event_id: "EvStrangerCopy" });
    await waitFor(() => slack.acks.length === 5, "the copies acked");
    const lines = state.journal();
    assert.deepEqual(lines.map((line) => line.kind), ["dropped", "dropped", "dropped"]);
    const text = JSON.stringify(lines);
    for (const secret of ["approve", "honest", "wrong DM", STRANGER, `"userId"`, `"text"`]) assert.ok(!text.includes(secret), secret);
    // Not even the stranger's channel id: the key is a short hash of it (in the journal and seen.json).
    const seen = fs.readFileSync(path.join(state.channelsDir, "seen.json"), "utf8");
    for (const secret of [STRANGER, dmChannelOf(STRANGER), "D0ELSEWHERE"]) {
      assert.ok(!text.includes(secret), `journal: ${secret}`);
      assert.ok(!seen.includes(secret), `seen.json: ${secret}`);
    }
    assert.equal(lines[0].key, droppedKey({ channel: dmChannelOf(STRANGER), ts: fromStranger.ts }));
    for (const line of lines) assert.match(line.key, /^slack:dropped:[0-9a-f]{16}:\d+\.\d+$/);
    assert.equal(lines[0].eventType, "message.im");
    assert.equal(slack.posts.length, 0);
    assert.equal(slack.reactions.length, 0);
    assert.ok(!slack.calls.some((call) => /^(chat\.|reactions\.|conversations\.mark)/.test(call.method)));
    // And the gateway refuses to send there even when asked.
    gateway.send({ id: "out-1", op: "post", channel: dmChannelOf(STRANGER), text: "hello stranger" });
    gateway.send({ id: "out-2", op: "react", channel: dmChannelOf(STRANGER), name: "eyes", ts: fromStranger.ts });
    assert.deepEqual(await gateway.sent("out-1"), { type: "sent", id: "out-1", ok: false, error: "not_principal_channel", permanent: true });
    assert.equal((await gateway.sent("out-2")).error, "not_principal_channel");
    assert.equal(slack.posts.length + slack.reactions.length, 0);
    await gateway.stop();
  });

  it("labels a code DM while pairing is open as a pairing line, with no text", async () => {
    const slack = await stub();
    const salt = crypto.randomBytes(16).toString("hex");
    const codeHash = crypto.createHash("sha256").update(`${salt}482913`).digest("hex");
    const state = stateRoot(slack, { principal: false, pairing: { state: "open", codeHash, salt, expiresAt: new Date(Date.now() + 600_000).toISOString(), attempts: 0, candidate: null } });
    const gateway = startGateway(state);
    await gateway.running();
    slack.dm({ user: STRANGER, text: "111111" });
    slack.dm({ user: OWNER, text: "482 913" });
    slack.dm({ user: OWNER, text: "hello?" });
    await waitFor(() => state.journal().length === 3, "three lines");
    const lines = state.journal();
    assert.deepEqual(lines.map((line) => line.kind), ["pairing", "pairing", "dropped"]);
    assert.deepEqual(lines[0].pairing, { codeOk: false, teamId: TEAM, userId: STRANGER, convId: dmChannelOf(STRANGER) });
    assert.deepEqual(lines[1].pairing, { codeOk: true, teamId: TEAM, userId: OWNER, convId: OWNER_DM });
    // The code itself, never a random id or time that happens to hold "482".
    assert.ok(!/482 ?913/u.test(JSON.stringify(lines)));
    assert.ok(!JSON.stringify(lines).includes("111111"));
    assert.equal(slack.posts.length, 0);
    await gateway.stop();
  });

  it("counts a code as pairing only from the configured workspace (or its Grid organization); another workspace's is a foreign-code line, never counted", async () => {
    const slack = await stub();
    const salt = crypto.randomBytes(16).toString("hex");
    const codeHash = crypto.createHash("sha256").update(`${salt}482913`).digest("hex");
    const state = stateRoot(slack, { principal: false, pairing: { state: "open", codeHash, salt, expiresAt: new Date(Date.now() + 600_000).toISOString(), attempts: 0, candidate: null } });
    const gateway = startGateway(state);
    await gateway.running();
    slack.dm({ user: "U0EVIL", team: "T0OTHER", text: "482913" });
    slack.dm({ user: OWNER, team: "T0OTHER", text: "482913" });
    slack.dm({ user: "U0EVIL", team: "T0OTHER", text: "not a code" });
    await waitFor(() => state.journal().length === 3, "three lines");
    // The app hears a code came from another workspace (so a pairing that never matches isn't silent); who and what never.
    assert.deepEqual(state.journal().map((line) => line.kind), ["foreign-code", "foreign-code", "dropped"]);
    assert.ok(!JSON.stringify(state.journal()).includes("U0EVIL"));
    assert.ok(!JSON.stringify(state.journal()).includes("482913"));
    // The workspace is config.json's (re-read on reload): with T0OTHER configured, T0OTHER's code counts.
    writeManaged(state.channelsDir, ["config.json"], `${JSON.stringify({ version: 1, surfaces: { slack: { enabled: true, profile: "locked-down", team: { id: "T0OTHER", name: "Other" } } } })}\n`, { mode: 0o600 });
    await reloadGateway(gateway);
    slack.dm({ user: "U0EVIL", team: "T0OTHER", text: "482913" });
    slack.dm({ user: OWNER, text: "482913" });
    await waitFor(() => state.journal().length === 5, "five lines");
    const [, , , other, ours] = state.journal();
    assert.deepEqual([other.kind, other.pairing], ["pairing", { codeOk: true, teamId: "T0OTHER", userId: "U0EVIL", convId: dmChannelOf("U0EVIL") }]);
    assert.equal(ours.kind, "foreign-code");
    // A WORKSPACE install on a Grid workspace: every payload's outer enterprise_id is our organization (the
    // installation's, whoever sent it), so a Slack Connect DM from another workspace carries it too. Team only.
    slack.grid({ enterpriseId: "E0ORG", install: false, users: { [OWNER]: "E0ORG" } });
    writeManaged(state.channelsDir, ["config.json"], `${JSON.stringify({ version: 1, surfaces: { slack: { enabled: true, profile: "locked-down", team: { id: "T0ACME", name: "Acme", enterpriseId: "E0ORG", enterpriseInstall: false } } } })}\n`, { mode: 0o600 });
    await reloadGateway(gateway);
    slack.dm({ user: "U0EVIL", team: "T0THEIRS", text: "482913" });
    slack.dm({ user: OWNER, team: "T0HOME", text: "482913" });
    await waitFor(() => state.journal().length === 7, "seven lines");
    assert.deepEqual(state.journal().slice(5).map((line) => line.kind), ["foreign-code", "foreign-code"]);
    assert.ok(!slack.calls.some((entry) => entry.method === "users.info"), "a workspace install never asks who a sender is");
    // An org-wide install: the organization counts, but the SENDER's (users.info), never the payload's.
    slack.grid({ enterpriseId: "E0ORG", install: true, users: { [OWNER]: "E0ORG", U0EVIL: "E0ELSE" } });
    writeManaged(state.channelsDir, ["config.json"], `${JSON.stringify({ version: 1, surfaces: { slack: { enabled: true, profile: "locked-down", team: { id: "T0ACME", name: "Acme", enterpriseId: "E0ORG", enterpriseInstall: true } } } })}\n`, { mode: 0o600 });
    await reloadGateway(gateway);
    // Slack answers who OWNER is last: the lines still come in the order the DMs did.
    slack.slow("users.info", 300, (params) => params.user === OWNER);
    slack.dm({ user: OWNER, team: "T0HOME", text: "482913" });
    slack.dm({ user: "U0EVIL", team: "T0THEIRS", text: "482913" });
    slack.dm({ user: "U0NOBODY", team: "T0THEIRS", text: "482913" });
    await waitFor(() => state.journal().length === 10, "ten lines");
    const [grid, connect, unknown] = state.journal().slice(7);
    assert.deepEqual([grid.kind, grid.pairing], ["pairing", { codeOk: true, teamId: "T0HOME", enterpriseId: "E0ORG", userId: OWNER, convId: dmChannelOf(OWNER) }]);
    assert.equal(connect.kind, "foreign-code", "a Slack Connect sender from another organization");
    assert.equal(unknown.kind, "foreign-code", "Slack names no organization for the sender");
    await gateway.stop();
  });

  it("journals DMs in the order they came, whatever one of them waits on (a sender's organization, a file)", async () => {
    // A pairing: OWNER's right code from another team of the organization (an org-wide install asks
    // users.info who OWNER is, and Slack answers late), then five wrong codes from the workspace's own
    // team (asked nothing). Applied in that order the code is OWNER's; with the wrong codes first it burns.
    const slack = await stub();
    const salt = crypto.randomBytes(16).toString("hex");
    const codeHash = crypto.createHash("sha256").update(`${salt}482913`).digest("hex");
    const pairing = { state: "open", codeHash, salt, expiresAt: new Date(Date.now() + 600_000).toISOString(), attempts: 0, candidate: null };
    const state = stateRoot(slack, { principal: false, pairing });
    slack.grid({ enterpriseId: "E0ORG", install: true, users: { [OWNER]: "E0ORG" } });
    writeManaged(state.channelsDir, ["config.json"], `${JSON.stringify({ version: 1, surfaces: { slack: { enabled: true, profile: "locked-down", team: { id: TEAM, name: "Acme", enterpriseId: "E0ORG", enterpriseInstall: true } } } })}\n`, { mode: 0o600 });
    const gateway = startGateway(state);
    await gateway.running();
    slack.slow("users.info", 300, (params) => params.user === OWNER);
    slack.dm({ user: OWNER, team: "T0HOME", text: "482913" });
    for (let index = 0; index < 5; index += 1) slack.dm({ user: `U0GUESS${index}`, text: `11111${index}` });
    await waitFor(() => state.journal().length === 6, "six lines");
    assert.deepEqual(state.journal().map((line) => [line.kind, line.pairing.userId, line.pairing.codeOk]), [["pairing", OWNER, true], ...[0, 1, 2, 3, 4].map((index) => ["pairing", `U0GUESS${index}`, false])]);
    const kit = await loadChannelsKit();
    const applied = state.journal().reduce((at, line) => kit.applyCodeAttempt(at, { ...line.pairing, teamName: null }, Date.now(), { teamId: TEAM, enterpriseId: "E0ORG" }), pairing);
    assert.deepEqual([applied.state, applied.candidate?.userId], ["candidate", OWNER]);
    await gateway.stop();

    // The owner's DM with a file, then one without: the second never overtakes the first's download.
    const owned = await stub();
    const ownerState = stateRoot(owned);
    const ownerGateway = startGateway(ownerState);
    await ownerGateway.running();
    owned.slow("files", 300);
    owned.dm({ user: OWNER, text: "the agenda", files: [owned.addFile({ name: "agenda.pdf", content: "PDF", mime: "application/pdf" })] });
    owned.dm({ user: OWNER, text: "and summarize it" });
    await waitFor(() => ownerLines(ownerState).length === 2, "two owner lines");
    assert.deepEqual(ownerLines(ownerState).map((line) => line.envelope.text), ["the agenda", "and summarize it"]);
    assert.equal(ownerLines(ownerState)[0].envelope.files[0].error, undefined, "its file downloaded");
    await ownerGateway.stop();
  });

  it("redacts the lines the host names (a deleted Bot's) as the journal's one writer: keys kept, words gone, appends go on", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    const gateway = startGateway(state);
    await gateway.running();
    const first = slack.dm({ user: OWNER, text: "for the deleted bot" });
    slack.dm({ user: OWNER, text: "kept" });
    await waitFor(() => ownerLines(state).length === 2, "two owner lines");
    requestRedaction(state.channelsDir, "slack", [ownerLines(state)[0].key]);
    gateway.child.send({ type: "redact" });
    await waitFor(() => state.journal().some((line) => line.kind === "redacted"), "the redaction");
    const raw = fs.readFileSync(path.join(state.channelsDir, "journal", "slack.jsonl"), "utf8");
    assert.doesNotMatch(raw, /for the deleted bot/);
    assert.match(raw, /kept/);
    slack.dm({ user: OWNER, text: "after" });
    await waitFor(() => ownerLines(state).length === 2 && state.journal().length === 3, "the next line, appended to the rewritten file");
    assert.deepEqual(state.journal().map((line) => line.seq), [1, 2, 3]);
    // Slack's redelivery of the redacted one is still a duplicate.
    slack.retry(first.envelopeId);
    await sleep(300);
    assert.equal(state.journal().length, 3);
    await gateway.stop();
  });

  it("collapses a retry, a second link's copy and a different envelope of the same event into one line", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    const gateway = startGateway(state);
    await gateway.running();
    const sent = slack.dm({ user: OWNER, text: "once" });
    await waitFor(() => slack.acks.length === 1, "the first ack");
    slack.retry(sent.envelopeId);
    // The same event in a new envelope (another socket's copy).
    slack.event(slack.envelopes.get(sent.envelopeId).payload);
    await waitFor(() => slack.acks.length === 3, "every copy acked");
    assert.equal(ownerLines(state).length, 1);
    assert.equal(state.journal().length, 1);
    // Ignored types are journaled once each, without a payload.
    slack.event({ type: "event_callback", team_id: TEAM, event_id: "EvReaction1", event: { type: "reaction_added", user: OWNER, reaction: "white_check_mark", item: { type: "message", channel: OWNER_DM, ts: sent.ts } } });
    slack.event({ type: "block_actions", user: { id: OWNER }, actions: [{ action_id: "approve", value: "req_1" }] }, { type: "interactive" });
    await waitFor(() => state.journal().length === 3, "the ignored lines");
    assert.deepEqual(state.journal().slice(1).map((line) => [line.kind, line.eventType]), [["ignored", "reaction_added"], ["ignored", "block_actions"]]);
    assert.ok(!JSON.stringify(state.journal().slice(1)).includes("req_1"));
    await gateway.stop();
  });

  it("opens a second link on a disconnect warning and closes the old one after its hello: nothing lost", async () => {
    // Slack's own close of the warned link is ~10 s off: with the stub's 400 ms it came first under
    // load, and "overlap" went to no link at all (the stub drops it; Slack would redeliver). The
    // old link closing first is the next test's.
    const slack = await stub({ graceMs: 60_000 });
    const state = stateRoot(slack);
    const gateway = startGateway(state);
    await gateway.running();
    const delivered = [];
    const dm = (text) => delivered.push(slack.dm({ user: OWNER, text }).delivered);
    dm("before");
    await waitFor(() => slack.acks.length === 1, "the first ack");
    slack.disconnectWarning();
    dm("during");
    await waitFor(() => slack.opens === 2, "a second connections.open");
    dm("overlap");
    await waitFor(() => slack.connections === 1 && slack.opens === 2, "the old link closed");
    dm("after");
    assert.deepEqual(delivered, [true, true, true, true], "each went out on a live link");
    await waitFor(() => ownerLines(state).length === 4, "four owner lines");
    assert.deepEqual(ownerLines(state).map((line) => line.envelope.text), ["before", "during", "overlap", "after"]);
    assert.ok(!gateway.messages.some((message) => message.type === "status" && message.state === "reconnecting"));
    await gateway.stop();
  });

  it("opens one link, not two, when the old one closes before the replacement's hello", async () => {
    // Under load the stub's grace ran out before the new link's hello: the close then started a
    // second connect beside the replacement already opening (two live links, opens 3).
    const slack = await stub({ graceMs: 0 });
    const state = stateRoot(slack);
    const gateway = startGateway(state);
    await gateway.running();
    slack.disconnectWarning();
    await waitFor(() => slack.opens === 2 && slack.connections === 1, "the replacement link");
    const sent = slack.dm({ user: OWNER, text: "after" });
    await waitFor(() => slack.acks.some((ack) => ack.envelopeId === sent.envelopeId), "the ack on the new link");
    assert.equal(slack.opens, 2);
    assert.equal(slack.connections, 1);
    assert.ok(!gateway.messages.some((message) => message.type === "status" && message.state === "reconnecting"));
    await gateway.stop();
  });

  it("gap-fills after an outage: the message sent while down is journaled from history, then a gap line", { timeout: 240_000 }, async () => {
    const slack = await stub();
    const state = stateRoot(slack, { gapFillAfterMs: 300 });
    const AFTER_OUTAGE_MS = 60_000;
    const gateway = startGateway(state);
    // On a failure: the gateway's notes and what the stub saw (review of fix/tots-qa, required 4).
    const diagnose = (error) => {
      process.stderr.write(`--- gap-fills diagnostics ---\ngateway notes:\n${gateway.output}\nacks: ${JSON.stringify(slack.acks)}\nconnections: ${slack.connections}, opens: ${slack.opens}\nmessages: ${JSON.stringify(gateway.messages.filter((message) => message.type !== "inbound"))}\njournal: ${JSON.stringify(state.journal().map((line) => [line.seq, line.kind, line.source, line.key]))}\n---\n`);
      throw error;
    };
    try {
      await gateway.running();
      const first = slack.dm({ user: OWNER, text: "first" });
      await waitFor(() => ownerLines(state).length === 1, "the first line");
      // The flake (review of fix/tots-qa) wasn't reproduced in 5 full-suite runs. A race that fits its
      // symptom: the ack follows the journal's fsync, so under load it may not have gone out when the
      // outage dropped the link 200 ms later; lost, the count of 2 acks never comes. So each ack is
      // waited for by its own envelope id, and a failure prints the diagnostics above.
      await waitFor(() => slack.acks.some((ack) => ack.envelopeId === first.envelopeId), "the first message acked");
      slack.outage(600);
      await waitFor(() => slack.connections === 0, "the link gone", AFTER_OUTAGE_MS);
      const missed = slack.dm({ user: OWNER, text: "sent while you were away" });
      assert.equal(missed.delivered, false);
      await gateway.message((message) => message.type === "status" && message.state === "reconnecting", "reconnecting", AFTER_OUTAGE_MS);
      await waitFor(() => state.journal().some((line) => line.kind === "gap"), "the gap line", AFTER_OUTAGE_MS);
      const lines = state.journal();
      const recovered = lines.find((line) => line.kind === "owner" && line.envelope.text === "sent while you were away");
      assert.equal(recovered.source, "history");
      assert.equal(recovered.eventId, null);
      assert.equal(recovered.key, `slack:${OWNER_DM}:${missed.ts}`);
      const gap = lines.find((line) => line.kind === "gap");
      assert.equal(gap.gap.found, 1);
      assert.ok(Date.parse(gap.gap.from) < Date.parse(gap.gap.to));
      assert.ok(gap.seq > recovered.seq);
      // Slack's late redelivery of the same message (it has an event id) collapses on channel:ts.
      const redelivered = slack.event(slack.envelopes.get(missed.envelopeId).payload);
      assert.equal(redelivered.delivered, true);
      await waitFor(() => slack.acks.some((ack) => ack.envelopeId === redelivered.envelopeId), "the redelivery acked", AFTER_OUTAGE_MS);
      assert.equal(ownerLines(state).length, 2);
      const history = slack.calls.find((call) => call.method === "conversations.history");
      assert.equal(history.params.channel, OWNER_DM);
      assert.equal(history.params.oldest, ownerLines(state)[0].envelope.ts);
    } catch (error) {
      diagnose(error);
    }
    await gateway.stop();
  });

  it("crash-before-ack: the line is journaled, the gateway exits 70 unacked, and Slack's redelivery after a restart is journaled once", async () => {
    const slack = await stub();
    const state = stateRoot(slack, { faults: ["crash-before-ack"] });
    const gateway = startGateway(state);
    await gateway.running();
    const sent = slack.dm({ user: OWNER, text: "don't lose me" });
    assert.equal(await gateway.exit, 70);
    assert.equal(slack.acks.length, 0);
    assert.equal(ownerLines(state).length, 1);
    const again = startGateway(state);
    await again.running();
    slack.retry(sent.envelopeId);
    await waitFor(() => slack.acks.some((ack) => ack.envelopeId === sent.envelopeId), "the redelivery acked");
    // The fault fires once per state root.
    slack.dm({ user: OWNER, text: "still here" });
    await waitFor(() => ownerLines(state).length === 2, "the next line");
    assert.deepEqual(ownerLines(state).map((line) => line.envelope.text), ["don't lose me", "still here"]);
    assert.equal(again.exited, false);
    await again.stop();
  });
});

describe("channels gateway: sending", () => {
  it("reports a 429 with its Retry-After, then posts once with the nonce in every block_id", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    const gateway = startGateway(state);
    await gateway.running();
    slack.rateLimit("chat.postMessage", 2, 1);
    const item = { id: "reply-1", op: "post", channel: OWNER_DM, text: "Here is the summary.", blocks: [{ type: "markdown", text: "Here is the summary." }, { type: "context", elements: [{ type: "mrkdwn", text: "AI-generated" }] }] };
    gateway.send(item);
    assert.deepEqual(await gateway.sent("reply-1"), { type: "sent", id: "reply-1", ok: false, error: "ratelimited", retryAfterMs: 2000 });
    gateway.send(item);
    const ok = await gateway.sent("reply-1", 2);
    assert.equal(ok.ok, true);
    assert.equal(slack.posts.length, 1);
    const [post] = slack.posts;
    assert.equal(post.channel, OWNER_DM);
    assert.equal(post.ts, ok.ts);
    const tags = post.blocks.map((block) => parseBlockIdTag(block.block_id));
    assert.deepEqual(tags.map((tag) => [tag.nonce, tag.n]), [[state.config.nonce, 1], [state.config.nonce, 2]]);
    // The echo of its own post is never journaled, and doesn't stand it down.
    await sleep(200);
    assert.equal(state.journal().length, 0);
    assert.equal(gateway.exited, false);
    // Reactions, to the owner's DM only.
    gateway.send({ id: "ack-1", op: "react", channel: OWNER_DM, name: "hourglass_flowing_sand", ts: "1.000001" });
    gateway.send({ id: "ack-2", op: "unreact", channel: OWNER_DM, name: "hourglass_flowing_sand", ts: "1.000001" });
    assert.equal((await gateway.sent("ack-2")).ok, true);
    assert.deepEqual(slack.reactions.map((reaction) => [reaction.op, reaction.channel, reaction.name]), [["add", OWNER_DM, "hourglass_flowing_sand"], ["remove", OWNER_DM, "hourglass_flowing_sand"]]);
    await gateway.stop();
  });

  it("posts an item once across a restart (sent.json), and keeps the post floor", async () => {
    const slack = await stub();
    const state = stateRoot(slack, { postFloorMs: 300 });
    const gateway = startGateway(state);
    await gateway.running();
    gateway.send({ id: "a", op: "post", channel: OWNER_DM, text: "one" });
    gateway.send({ id: "b", op: "post", channel: OWNER_DM, text: "two" });
    const [one, two] = [await gateway.sent("a"), await gateway.sent("b")];
    assert.equal(slack.calls.filter((call) => call.method === "chat.postMessage").length, 2);
    // On the gateway's own clock, the one its floor counts on: the stub stamps a call when its
    // request has arrived, so a late first request made the gap look shorter than the floor.
    // A timer may wake within its last millisecond: 299.
    assert.ok(two.postedAt - one.postedAt >= 299, `posts ${two.postedAt - one.postedAt} ms apart`);
    await gateway.stop();
    const again = startGateway(state);
    await again.running();
    again.send({ id: "a", op: "post", channel: OWNER_DM, text: "one" });
    const resent = await again.sent("a");
    assert.equal(resent.ok, true);
    assert.equal(resent.duplicate, true);
    assert.equal(resent.ts, slack.posts[0].ts);
    assert.equal(slack.posts.length, 2);
    await again.stop();
  });
});

describe("channels gateway: one consumer per token", () => {
  it("stands a second gateway down on the same root, leaving the first running", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    const first = startGateway(state);
    await first.running();
    const second = startGateway(state);
    const down = await second.message((message) => message.type === "stand-down", "the stand-down");
    assert.equal(down.other, "same-root");
    assert.equal(await second.exit, 0);
    assert.equal(slack.opens, 1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(state.channelsDir, "status.json"), "utf8")).state, "running");
    slack.dm({ user: OWNER, text: "still answered" });
    await waitFor(() => ownerLines(state).length === 1, "the first gateway journals");
    await first.stop();
  });

  it("stands a second state root with the same token down (another-root)", async () => {
    const slack = await stub();
    const first = stateRoot(slack);
    const second = stateRoot(slack, { lockDir: first.locks });
    const a = startGateway(first);
    await a.running();
    assert.ok(fs.existsSync(path.join(first.config.runtimeLockDir, tokenLockName(BOT_TOKEN))));
    assert.equal((fs.statSync(first.config.runtimeLockDir).mode & 0o777).toString(8), "700");
    const lock = JSON.parse(fs.readFileSync(path.join(first.config.runtimeLockDir, tokenLockName(BOT_TOKEN)), "utf8"));
    assert.deepEqual(Object.keys(lock).toSorted(), ["nonce", "pid", "root", "startedAt"]);
    const b = startGateway(second);
    const down = await b.message((message) => message.type === "stand-down", "the stand-down");
    assert.equal(down.other, "another-root");
    assert.equal(await b.exit, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(second.channelsDir, "status.json"), "utf8")).state, "stood-down");
    assert.equal(slack.opens, 1);
    // Once the first is gone (its lock released), the second root may run.
    await a.stop();
    const c = startGateway(second);
    await c.running();
    await c.stop();
  });

  it("takes over a stale lock (a dead pid)", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    fs.writeFileSync(path.join(state.channelsDir, "instance.lock"), JSON.stringify({ pid: 2 ** 22 + 12345, startedAt: "2026-01-01T00:00:00.000Z", root: state.channelsDir, nonce: "deadbeef" }), { mode: 0o600 });
    const gateway = startGateway(state);
    await gateway.running();
    await gateway.stop();
  });

  it("the nonce detector: a foreign, older gateway's echo stands this one down; a younger one's doesn't; takeover wins", () => {
    const self = { nonce: "aaaaaaaa", startedMs: 2000, takeoverAt: 0 };
    assert.equal(losesTo(self, { nonce: "bbbbbbbb", startedMs: 1000, takeoverAt: 0 }), true);
    assert.equal(losesTo(self, { nonce: "bbbbbbbb", startedMs: 3000, takeoverAt: 0 }), false);
    assert.equal(losesTo(self, { nonce: "bbbbbbbb", startedMs: 3000, takeoverAt: 3000 }), true);
    assert.equal(losesTo({ ...self, takeoverAt: 2000 }, { nonce: "bbbbbbbb", startedMs: 1000, takeoverAt: 0 }), false);
    assert.equal(losesTo({ ...self, takeoverAt: 2000 }, { nonce: "bbbbbbbb", startedMs: 1000, takeoverAt: 2500 }), true);
    const tag = blockIdTag({ nonce: "0123abcd", startedMs: 1729600443000, takeoverAt: 0 }, 7);
    assert.match(tag, /^ob1\.0123abcd\.[0-9a-z]+\.0\.7$/);
    assert.deepEqual(parseBlockIdTag(tag), { nonce: "0123abcd", startedMs: 1729600443000, takeoverAt: 0, n: 7 });
    for (const bad of ["ob2.0123abcd.1.0.1", "ob1.short.1.0.1", "ob1.0123abcd.1.0", "x", null]) assert.equal(parseBlockIdTag(bad), null);
  });

  it("stands down on an older foreign nonce, stays up on a younger one, and wins with takeover", async () => {
    const slack = await stub();
    const foreign = (startedMs, takeoverAt = 0) => [{ type: "section", text: { type: "mrkdwn", text: "from another computer" }, block_id: blockIdTag({ nonce: "f0f0f0f0", startedMs, takeoverAt }, 1) }];

    const stays = stateRoot(slack);
    const younger = startGateway(stays);
    await younger.running();
    slack.botMessage({ channel: OWNER_DM, blocks: foreign(Date.now() + 60_000) });
    await sleep(300);
    assert.equal(younger.exited, false);
    slack.botMessage({ channel: OWNER_DM, blocks: foreign(Date.now() - 60_000) });
    const down = await younger.message((message) => message.type === "stand-down", "the stand-down");
    assert.deepEqual(down, { type: "stand-down", reason: "nonce", other: "other-host" });
    assert.equal(await younger.exit, 0);
    const status = JSON.parse(fs.readFileSync(path.join(stays.channelsDir, "status.json"), "utf8"));
    assert.equal(status.state, "stood-down");
    assert.equal(status.other, "other-host");

    const takes = stateRoot(slack, { takeover: true });
    const taker = startGateway(takes);
    await taker.running();
    slack.botMessage({ channel: OWNER_DM, blocks: foreign(Date.now() - 3_600_000) });
    await sleep(300);
    assert.equal(taker.exited, false);
    // A later takeover elsewhere beats this one.
    slack.botMessage({ channel: OWNER_DM, blocks: foreign(Date.now() - 3_600_000, Date.now() + 1000) });
    assert.equal((await taker.message((message) => message.type === "stand-down", "the stand-down")).other, "other-host");
    await taker.exit;
  });
});

describe("channels gateway: forged echoes (sec R1)", () => {
  it("refuses a tag with a time later than now + 5 min", () => {
    const now = 1_800_000_000_000;
    assert.equal(plausibleTag({ nonce: "f0f0f0f0", startedMs: now - 1000, takeoverAt: now + MAX_TAG_SKEW_MS }, now), true);
    assert.equal(plausibleTag({ nonce: "f0f0f0f0", startedMs: now - 1000, takeoverAt: now + MAX_TAG_SKEW_MS + 1 }, now), false);
    assert.equal(plausibleTag({ nonce: "f0f0f0f0", startedMs: now + MAX_TAG_SKEW_MS + 1, takeoverAt: 0 }, now), false);
    assert.equal(plausibleTag(parseBlockIdTag(`ob1.f0f0f0f0.${now.toString(36)}.zzzzzzzzzzzz.1`), now), false);
    assert.equal(plausibleTag(null, now), false);
  });

  it("never stands down on another bot's post, our post outside our DM, or a future takeoverAt; a real older tag still does", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    const gateway = startGateway(state);
    await gateway.running();
    const now36 = Date.now().toString(36);
    const block = (tag) => [{ type: "section", text: { type: "mrkdwn", text: "from another computer" }, block_id: tag }];
    // The reviewer's probe: a foreign bot, a stranger's DM, takeoverAt "forever".
    const forged = block(`ob1.f0f0f0f0.${now36}.zzzzzzzzzzzz.1`);
    const older = block(blockIdTag({ nonce: "f0f0f0f0", startedMs: Date.now() - 60_000, takeoverAt: 0 }, 1));
    const sent = [
      slack.foreignBotMessage({ channel: dmChannelOf(STRANGER), blocks: forged }),
      // A foreign bot in our DM, even with a believable older tag; one with only bot_message.
      slack.foreignBotMessage({ channel: OWNER_DM, blocks: older }),
      slack.foreignBotMessage({ channel: OWNER_DM, blocks: older, user: null, subtype: "bot_message", profile: false }),
      // Our own bot user, but in a stranger's DM (our gateway never posts there).
      slack.botMessage({ channel: dmChannelOf(STRANGER), blocks: older }),
      // Our own bot user in our DM, but a takeoverAt past now + 5 min.
      slack.botMessage({ channel: OWNER_DM, blocks: block(blockIdTag({ nonce: "f0f0f0f0", startedMs: Date.now() - 60_000, takeoverAt: Date.now() + MAX_TAG_SKEW_MS + 60_000 }, 1)) }),
      slack.botMessage({ channel: OWNER_DM, blocks: forged }),
    ];
    await waitFor(() => sent.every((message) => slack.acks.some((ack) => ack.envelopeId === message.envelopeId)), "the acks");
    await sleep(300);
    assert.equal(gateway.exited, false);
    assert.ok(!gateway.messages.some((message) => message.type === "stand-down"));
    assert.deepEqual(state.journal().map((line) => [line.kind, line.eventType]), [["ignored", "bot_message"], ["ignored", "bot_message"], ["ignored", "bot_message"], ["ignored", "bot_message"]]);
    assert.ok(!JSON.stringify(state.journal()).includes("f0f0f0f0"));
    // A valid, older foreign tag from our bot user in our DM is another gateway: this one stands down.
    slack.botMessage({ channel: OWNER_DM, blocks: older });
    const down = await gateway.message((message) => message.type === "stand-down", "the stand-down");
    assert.deepEqual(down, { type: "stand-down", reason: "nonce", other: "other-host" });
    assert.equal(await gateway.exit, 0);
  });
});

describe("channels gateway: credentials", () => {
  it("never carries a token in gateway.json, IPC, its output or status.json, and refuses a gateway.json that holds one", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    const config = JSON.parse(fs.readFileSync(state.configFile, "utf8"));
    assert.deepEqual(Object.keys(config).toSorted(), [...GATEWAY_KEYS].toSorted());
    for (const value of Object.values(config)) assert.ok(!TOKENISH.test(JSON.stringify(value)) && !/Bearer/i.test(JSON.stringify(value)));
    const gateway = startGateway(state);
    await gateway.running();
    slack.dm({ user: OWNER, text: "hi" });
    gateway.send({ id: "p", op: "post", channel: OWNER_DM, text: "hello" });
    await gateway.sent("p");
    await gateway.stop();
    assert.ok(!LEAK.test(JSON.stringify(gateway.messages)), "IPC");
    assert.ok(!LEAK.test(gateway.output), "output");
    assert.ok(!LEAK.test(fs.readFileSync(path.join(state.channelsDir, "status.json"), "utf8")), "status.json");
    assert.ok(!LEAK.test(fs.readFileSync(path.join(state.channelsDir, "journal", "slack.jsonl"), "utf8")), "journal");

    const leaky = stateRoot(slack);
    fs.writeFileSync(leaky.configFile, JSON.stringify({ ...leaky.config, nonce: "abcdefgh12", extra: `Bearer ${BOT_TOKEN}` }));
    const refused = startGateway(leaky);
    assert.equal(await refused.exit, 2);
    assert.ok(!LEAK.test(refused.output));
  });

  it("refuses a test origin on the user's ports", async () => {
    const slack = await stub();
    const state = stateRoot(slack, { slackApi: "http://127.0.0.1:3773" });
    const gateway = startGateway(state);
    assert.equal(await gateway.exit, 2);
    assert.equal(slack.opens, 0);
  });

  it("--revoke calls auth.revoke and prints { ok }", async () => {
    const slack = await stub();
    const state = stateRoot(slack);
    const child = spawn(process.execPath, [GATEWAY, "--revoke", state.configFile], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    const code = await new Promise((resolve) => child.on("exit", resolve));
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(out.trim().split("\n").at(-1)), { ok: true });
    assert.equal(slack.revoked.length, 1);
    assert.equal(slack.calls.at(-1).method, "auth.revoke");
  });
});
