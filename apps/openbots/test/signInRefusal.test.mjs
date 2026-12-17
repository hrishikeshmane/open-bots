// A sign-in Claude refused, remembered from the turn that ended on it (Claude Code's own
// `authentication_failed`, as T3's native provider log keeps it), until a turn works or the Bots
// sign in again; and what `openbots status` and the launcher's report say meanwhile.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { onChanged } from "../src/control/changed.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { APP_SIGN_IN_MARKER } from "../src/control/sandbox.mjs";
import { createSignInRefusalWatch, currentSignInRefusal, readRefusalMemory, refusalInText, refusedInLog, REFUSAL_FILE } from "../src/control/signInRefusal.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { SIGN_IN_ENDED_BLOCKER, statusBlockers } from "../src/statusBlockers.mjs";

const THREAD = "d0402432-747a-4297-ba28-ecd0b0163369";

/** One line of T3's native provider log, as EventNdjsonLogger writes it. */
const logLine = (at, payload) => `[${new Date(at).toISOString()}] NTIVE: ${JSON.stringify({ provider: "claudeAgent", protocol: "claude-agent-sdk.query", kind: "protocol", providerSessionId: "provider-session:x", event: { direction: "incoming", stage: "decoded", payload } })}`;
/** Claude Code's assistant message for a failed API call: `error` is its code, the text its words. */
const apiError = (error, text) => ({ type: "assistant", message: { model: "<synthetic>", role: "assistant", content: [{ type: "text", text }] }, error, is_api_error_message: true });
const REFUSED = apiError("authentication_failed", "Failed to authenticate. API Error: 401 OAuth token has expired. Please obtain a new token or refresh your existing token.");

/** A shell thread summary of a claude-bots chat whose latest run is over. */
const summary = ({ runId, status, startedAt, endedAt, instance = "claude-bots", active = null, id = THREAD }) => ({ id, providerInstanceId: instance, activeRunId: active, latestRunId: runId, status, latestRunStartedAt: new Date(startedAt).toISOString(), latestRunCompletedAt: new Date(endedAt).toISOString() });

/** Waits for `test` (each turn of the event loop) up to a second; fails by `name`. */
async function until(test, name) {
  for (let turn = 0; turn < 200; turn += 1) {
    if (test()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`never: ${name}`);
}

describe("a sign-in Claude refused", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-refusal-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
  const paths = controlPaths(layout, { home: path.join(root, "home") });
  fs.mkdirSync(paths.controlDir, { recursive: true, mode: 0o700 });
  // The Bots' login store (never the real ~/.claude here): its file's time is "when they signed in".
  const store = path.join(root, "owner-claude");
  fs.mkdirSync(store, { recursive: true });
  const login = path.join(store, ".credentials.json");
  const env = { CLAUDE_CONFIG_DIR: store };
  const signIn = (at) => {
    fs.writeFileSync(login, "{}");
    fs.utimesSync(login, at / 1000, at / 1000);
  };
  const forget = () => fs.rmSync(path.join(paths.controlDir, REFUSAL_FILE), { force: true });
  const current = () => currentSignInRefusal(paths, { env, platform: "linux" });
  /** A watch whose log read answers from `frames` (thread id → found or null), counting reads. */
  const watchWith = (answer, options = {}) => {
    const reads = [];
    const watch = createSignInRefusalWatch({
      paths,
      readRefusal: async (threadId, window) => {
        reads.push({ threadId, window });
        return answer(threadId, window, reads.length);
      },
      lookAgainMs: [],
      ...options,
    });
    return { watch, reads };
  };

  it("reads Claude Code's code from the log, never its words: a network failure is no refusal", () => {
    const t = Date.parse("2026-12-17T20:01:04.601Z");
    assert.deepEqual(refusalInText([logLine(t - 5000, { type: "system", subtype: "init" }), logLine(t, REFUSED), logLine(t + 50, { type: "result", subtype: "success", is_error: true })].join("\n"), { from: t - 10_000, to: t + 100 }), { at: t });
    // The network: Claude Code's own code for it is not authentication_failed, whatever the sentence says.
    for (const network of [apiError("unknown", "API Error: Connection error."), apiError("unknown", "authentication_failed: the proxy could not reach the API"), apiError("server_error", "Failed to authenticate. API Error: 401 OAuth token has expired."), apiError(undefined, "Failed to authenticate.")]) {
      assert.equal(refusalInText(logLine(t, network), { from: t - 10_000, to: t + 100 }), null, JSON.stringify(network.error));
    }
    // Claude's retry notices carry the code too, but only the turn's end (its assistant message) says how it ended.
    assert.equal(refusalInText(logLine(t, { type: "system", subtype: "api_retry", error_status: 401, error: "authentication_failed" }), { from: t - 10_000, to: t + 100 }), null);
    // Only inside the run: an earlier run's refusal, or one long after, is not this run's.
    assert.equal(refusalInText(logLine(t, REFUSED), { from: t + 10_000, to: t + 20_000 }), null);
    assert.equal(refusalInText(logLine(t, REFUSED), { from: t - 600_000, to: t - 300_000 }), null);
    // Another provider's frame, a line that isn't T3's, a cut line: nothing.
    assert.equal(refusalInText(logLine(t, REFUSED).replace('"provider":"claudeAgent"', '"provider":"codex"'), { from: t - 10_000, to: t + 100 }), null);
    assert.equal(refusalInText(`{"error":"authentication_failed","type":"assistant"}`, {}), null);
    assert.equal(refusalInText(logLine(t, REFUSED).slice(0, -20), { from: t - 10_000, to: t + 100 }), null);
  });

  it("finds the refused turn in the chat's own log file (or its last rotated part); never through a link", async () => {
    const t3Home = path.join(root, "t3home");
    const dir = path.join(t3Home, "userdata", "logs", "provider");
    fs.mkdirSync(dir, { recursive: true });
    const t = Date.now();
    const file = path.join(dir, `events.${THREAD}.log`);
    const window = { from: t - 10_000, to: t + 100 };
    fs.writeFileSync(file, `${"x".repeat(4096)}\n${logLine(t, REFUSED)}\n${logLine(t + 50, { type: "result" })}\n`);
    assert.deepEqual(await refusedInLog(t3Home, THREAD, window), { at: t });
    assert.equal(await refusedInLog(t3Home, "another-thread", window), null);
    // The tail is what is read: a refusal further back than it is not seen.
    assert.equal(await refusedInLog(t3Home, THREAD, { ...window, tailBytes: 200 }), null);
    fs.renameSync(file, `${file}.1`);
    fs.writeFileSync(file, `${logLine(t + 80, { type: "system", subtype: "init" })}\n`);
    assert.deepEqual(await refusedInLog(t3Home, THREAD, window), { at: t });
    fs.rmSync(file);
    fs.rmSync(`${file}.1`);
    const elsewhere = path.join(root, "elsewhere.log");
    fs.writeFileSync(elsewhere, `${logLine(t, REFUSED)}\n`);
    fs.symlinkSync(elsewhere, file);
    assert.equal(await refusedInLog(t3Home, THREAD, window), null);
    fs.rmSync(file);
  });

  it("one refused turn is enough; a failed turn that isn't one remembers nothing", async () => {
    forget();
    const t = Date.now();
    signIn(t - 60_000);
    const network = watchWith(async () => null);
    network.watch.observe(summary({ runId: "run:1", status: "failed", startedAt: t - 20_000, endedAt: t - 1000 }));
    await until(() => network.reads.length === 1, "the failed run's log read");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fs.existsSync(path.join(paths.controlDir, REFUSAL_FILE)), false);
    assert.equal(current(), null);
    const marks = [];
    const stopMarks = onChanged((segments) => marks.push(segments.join("/")));
    const { watch, reads } = watchWith(async () => ({ at: t - 1000 }));
    watch.observe(summary({ runId: "run:2", status: "failed", startedAt: t - 20_000, endedAt: t - 1000 }));
    await until(() => current() !== null, "the refusal remembered");
    // The app's streams read the launcher's report again at once.
    assert.deepEqual(marks, ["v1/bots-provider"]);
    stopMarks();
    assert.deepEqual(current(), { at: new Date(t - 1000).toISOString() });
    assert.deepEqual(reads, [{ threadId: THREAD, window: { from: t - 20_000, to: t - 1000 } }]);
    // The same run seen again (every shell update repeats it) is not read again.
    watch.observe(summary({ runId: "run:2", status: "failed", startedAt: t - 20_000, endedAt: t - 1000 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(reads.length, 1);
    watch.stop();
  });

  it("a newer refusal stands: an older one seen later never replaces it", async () => {
    forget();
    const t = Date.now();
    signIn(t - 600_000);
    const { watch } = watchWith(async (threadId) => ({ at: threadId === "newer" ? t - 1000 : t - 400_000 }));
    watch.observe(summary({ id: "newer", runId: "run:n", status: "failed", startedAt: t - 2000, endedAt: t - 1000 }));
    await until(() => current() !== null, "the newer one");
    watch.observe(summary({ id: "older", runId: "run:o", status: "failed", startedAt: t - 401_000, endedAt: t - 400_000 }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(current(), { at: new Date(t - 1000).toISOString() });
    // The older one alone would be from before this sign-in: nothing.
    signIn(t - 300_000);
    assert.notEqual(current(), null);
    watch.stop();
  });

  it("only the Bots' own Claude, and only a run that is over", async () => {
    forget();
    const t = Date.now();
    const { watch, reads } = watchWith(async () => ({ at: t }));
    watch.observe(summary({ runId: "run:c", status: "failed", startedAt: t - 5000, endedAt: t, instance: "codex-bots" }));
    watch.observe(summary({ runId: "run:a", status: "failed", startedAt: t - 5000, endedAt: t, active: "run:b" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(reads, []);
    watch.stop();
  });

  it("looks again while T3's log batch lands, then gives up", async () => {
    forget();
    const t = Date.now();
    signIn(t - 60_000);
    const { watch, reads } = watchWith(async (_thread, _window, count) => (count === 3 ? { at: t } : null), { lookAgainMs: [1, 1] });
    watch.observe(summary({ runId: "run:late", status: "failed", startedAt: t - 5000, endedAt: t }));
    await until(() => current() !== null, "found on the third look");
    assert.equal(reads.length, 3);
    forget();
    const never = watchWith(async () => null, { lookAgainMs: [1, 1] });
    never.watch.observe(summary({ runId: "run:never", status: "failed", startedAt: t - 5000, endedAt: t }));
    await until(() => never.reads.length === 3, "three looks");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(never.reads.length, 3);
    watch.stop();
    never.watch.stop();
  });

  it("clears on the next turn that works, not on one that ended before the refusal", async () => {
    forget();
    const t = Date.now();
    signIn(t - 600_000);
    const logs = [];
    const { watch } = watchWith(async () => ({ at: t - 10_000 }), { log: (line) => logs.push(line) });
    watch.observe(summary({ runId: "run:refused", status: "failed", startedAt: t - 20_000, endedAt: t - 10_000 }));
    await until(() => current() !== null, "remembered");
    // Another chat's turn that worked before the refusal changes nothing, and says nothing.
    const marks = [];
    const stopMarks = onChanged((segments) => marks.push(segments.join("/")));
    watch.observe(summary({ id: "other", runId: "run:old-ok", status: "completed", startedAt: t - 40_000, endedAt: t - 30_000 }));
    assert.notEqual(current(), null);
    assert.deepEqual(marks, []);
    assert.equal(logs.some((line) => /cleared/.test(line)), false);
    stopMarks();
    watch.observe(summary({ id: "other", runId: "run:ok", status: "completed", startedAt: t - 2000, endedAt: t - 1000 }));
    assert.equal(current(), null);
    assert.equal(readRefusalMemory(paths).clearedAt, t - 1000);
    // A launcher started later sees the old failed run again in the shell's snapshot: cleared stays cleared.
    const again = watchWith(async () => ({ at: t - 10_000 }));
    again.watch.observe(summary({ runId: "run:refused", status: "failed", startedAt: t - 20_000, endedAt: t - 10_000 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(current(), null);
    watch.stop();
    again.watch.stop();
  });

  it("a refusal from before a new sign-in never shows after it, the app's sign-in (its marker) included, and not after a restart", async () => {
    forget();
    const t = Date.now();
    signIn(t - 600_000);
    const { watch } = watchWith(async () => ({ at: t - 60_000 }));
    watch.observe(summary({ runId: "run:before", status: "failed", startedAt: t - 70_000, endedAt: t - 60_000 }));
    await until(() => current() !== null, "remembered");
    signIn(t - 30_000);
    assert.equal(current(), null, "signed in again in a terminal (the login file is newer)");
    // A new launcher (a restart) reads the same memory and the same old failed run: still nothing.
    const restarted = watchWith(async () => ({ at: t - 60_000 }));
    restarted.watch.observe(summary({ runId: "run:before", status: "failed", startedAt: t - 70_000, endedAt: t - 60_000 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(current(), null);
    // The app's own sign-in writes its marker beside the login (macOS keeps the login in the keychain).
    signIn(t - 600_000);
    assert.notEqual(current(), null);
    const marker = path.join(store, APP_SIGN_IN_MARKER);
    fs.writeFileSync(marker, "{}");
    fs.utimesSync(marker, (t - 30_000) / 1000, (t - 30_000) / 1000);
    assert.equal(current(), null, "signed in again in the app");
    fs.rmSync(marker);
    // A refused turn AFTER the new sign-in counts again.
    signIn(t - 30_000);
    const later = watchWith(async () => ({ at: t - 5000 }));
    later.watch.observe(summary({ runId: "run:after", status: "failed", startedAt: t - 8000, endedAt: t - 5000 }));
    await until(() => current() !== null, "a refusal after the sign-in");
    for (const w of [watch, restarted.watch, later.watch]) w.stop();
  });

  it("status says the sign-in ended while the server's probe still says signed in (a dev stack too); the launcher's report carries it", async () => {
    forget();
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    const cache = path.join(layout.t3Home, "caches", "claude-bots.json");
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    fs.writeFileSync(cache, JSON.stringify({ instanceId: "claude-bots", driver: "claudeAgent", auth: { status: "authenticated" } }));
    const t = Date.now();
    signIn(t - 600_000);
    const blockers = (options = {}) => statusBlockers(layout, { env, platform: "linux", sandbox: { available: true, missing: [] }, executorTrouble: () => null, serviceEnv: {}, devTools: () => ({ state: "ok" }), codexTooOld: () => null, ...options });
    assert.deepEqual(blockers(), []);
    assert.equal(botsProviderInfo(paths, { env }).signInRefused, null);
    const { watch } = watchWith(async () => ({ at: t - 10_000 }));
    watch.observe(summary({ runId: "run:status", status: "failed", startedAt: t - 20_000, endedAt: t - 10_000 }));
    await until(() => current() !== null, "remembered");
    assert.deepEqual(blockers(), [{ id: "sign-in", text: SIGN_IN_ENDED_BLOCKER }]);
    assert.deepEqual(statusBlockers({ ...layout, dev: true }, { env, platform: "linux", sandbox: { available: true, missing: [] }, executorTrouble: () => null, serviceEnv: {}, devTools: () => ({ state: "ok" }), codexTooOld: () => null }).filter((blocker) => blocker.id === "sign-in"), [{ id: "sign-in", text: SIGN_IN_ENDED_BLOCKER }], "a dev stack");
    assert.deepEqual(botsProviderInfo(paths, { env }).signInRefused, { at: new Date(t - 10_000).toISOString() });
    // Not signed in at all (no login file, the probe says so): that one line, never a second.
    fs.rmSync(login);
    fs.writeFileSync(cache, JSON.stringify({ instanceId: "claude-bots", driver: "claudeAgent", auth: { status: "unauthenticated" } }));
    assert.deepEqual(blockers().filter((blocker) => blocker.id === "sign-in").length, 1);
    fs.writeFileSync(cache, JSON.stringify({ instanceId: "claude-bots", driver: "claudeAgent", auth: { status: "authenticated" } }));
    signIn(t - 1000);
    assert.deepEqual(blockers(), []);
    assert.equal(botsProviderInfo(paths, { env }).signInRefused, null);
    fs.rmSync(cache);
    watch.stop();
  });
});
