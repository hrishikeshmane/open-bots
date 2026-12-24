#!/usr/bin/env node
// `npm run verify:handoff-real`: a handoff into a REAL Claude Bot whose home chat already has a
// finished turn (the as-built rooms finding: after a detach T3 resumes a chat's native conversation,
// and the delivery's start check refuses a run in a conversation the chat already had). Two real
// Haiku turns at most: T1, the owner's turn in B's home chat; T2, the handoff run. A runs on the fake
// agent (no model call) and writes the block. On a PRIVATE server (this checkout's launcher,
// --with-claude, a scratch state under ~/opne-bots-dev/scratch, its own ports; never 4773/4779/5174
// or 3773/3774). Push stays off (nothing leaves). Every card in B is declined.
// Pass: the record reaches `answer-awaiting-owner` (the run started fresh: its own agent conversation,
// not T1's, and it never saw T1's words), never "couldn't give … a clean start".
//
//   node scripts/qa/handoff-real.ts [--t3-port 4991 --control-port 4992] [--dry-run] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { readHostEnv } from "../../apps/openbots/src/serviceEnv.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import type { HandoffRecord } from "../../packages/bot-kit/src/handoffs/record.ts";
import { botsProviderInstanceConfig, cheapestClaudeModel } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { devRoot, realHome } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// `--home-turn fake`: B's earlier home-chat turn runs on the fake agent (no model call), then B's home chat
// moves to claude-bots: one real turn (the handoff run). The fix never runs a delivery in the home chat, so
// this confirms it on real Claude; `real` (the default) reproduces the original finding (two real turns).
const { values } = parseArgs({ options: { "t3-port": { type: "string", default: "4991" }, "control-port": { type: "string", default: "4992" }, "home-turn": { type: "string", default: "real" }, "dry-run": { type: "boolean", default: false }, keep: { type: "boolean", default: false } } });
for (const port of [values["t3-port"], values["control-port"]]) if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's`);
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail).slice(0, 1500)}`}`);
};
const MARK = `T1-WORDS-${Date.now().toString(36)}`;
const scratchRoot = path.join(devRoot(), "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "handoff-real-")));
fs.chmodSync(scratch, 0o700);
const devTools = path.join(devRoot(), "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const host = readHostEnv(resolveLayout({ dev: true, home: realHome() }));
const env: Record<string, string | undefined> = { ...process.env, ...host, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "CODEX_HOME"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let cached: { token: string; at: number } | null = null;
const t3 = () => {
  if (cached === null || Date.now() - cached.at > 10 * 60_000) {
    const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
    cached = { token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
  }
  return { url: t3Url, token: cached.token };
};
type Projection = { runs: Array<{ id: string; status: string; userMessageId: string }>; attempts: Array<{ runId: string; nativeThreadId?: string }>; messages: Array<{ id: string; role: string; text: string }> };

let exit = 1;
let turns = 0;
try {
  say(`private server :${values["t3-port"]} (control :${values["control-port"]}), state ${scratch}`);
  openbots("start", "--no-web", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
  const provider = await control.ensureBotsProvider();
  if (!provider.ok) throw new Error(`bots provider: ${provider.error}`);
  await withT3Script(t3(), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(provider.value.configDir, provider.value.providerEnvironment, true)));
  await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  let haiku: string | null = null;
  const deadline = Date.now() + 480_000;
  for (;;) {
    const list = await withT3Script(t3(), (client) => client.providers);
    const claude = list.find((entry) => entry.instanceId === "claude-bots");
    if (claude?.authStatus === "authenticated") {
      const info = await control.botsProvider();
      const allowed = info.ok && info.value.models?.restricted ? info.value.models.available : null;
      haiku = (info.ok ? info.value.models?.hostHaiku : null) ?? cheapestClaudeModel(claude.models.filter((candidate) => allowed === null || allowed.includes(candidate.slug)));
      break;
    }
    if (Date.now() > deadline) {
      exit = 2;
      throw new Error(`not ready: claude-bots ${claude?.authStatus ?? "missing"}`);
    }
    await sleep(15_000);
    await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  }
  if (haiku === null) throw new Error("no Haiku on claude-bots");
  say(`model: ${haiku}`);
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(listing.error);
  const makeBot = async (slug: string, model: { instanceId: string; model: string }) => {
    const folder = path.join(listing.value.root, slug);
    if (!(await control.createBotFolder(slug)).ok) throw new Error(`folder ${slug}`);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name: slug === "a" ? "Sender" : "Receiver", description: "Checks a real handoff.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Do exactly what you are asked, nothing more." }, provenance: { createdWith: "open-bots qa handoff-real" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
    await withT3Script(t3(), (client) => client.writeFile(folder, "AGENTS.md", "# Probe\n\nDo exactly what you are asked, nothing more. Never use tools. Answer in one short line.\n"));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })), { create: true });
    if (!saved.ok) throw new Error(`state ${slug}: ${saved.error}`);
    return threadId;
  };
  const a = await makeBot("a", { instanceId: "fake", model: "default" });
  const fakeHome = values["home-turn"] === "fake";
  const b = await makeBot("b", fakeHome ? { instanceId: "fake", model: "default" } : { instanceId: "claude-bots", model: haiku });
  await control.ensureBotsProvider();
  const settings = path.join(scratch, "control", "handoffs", "settings.json");
  for (let tries = 0; tries < 60 && !fs.existsSync(settings); tries += 1) await sleep(500);
  if (values["dry-run"]) {
    exit = 2;
    throw new Error("dry run: no model call made");
  }
  const projection = async (thread: string) => (await withT3Script(t3(), (client) => client.threadProjectionJson(thread))) as Projection;
  const idle = async (thread: string, ms = 240_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const chat = await withT3Script(t3(), (client) => client.threadChat(thread));
      for (const approval of chat.pending.approvals) if (approval.live) await withT3Script(t3(), (client) => client.respond(thread, approval.requestId, "decline"));
      if (chat.runs.length > 0 && chat.runs.every((run) => ["completed", "failed", "interrupted", "cancelled"].includes(run.status))) return chat;
      if (Date.now() > end) throw new Error(`${thread} not idle`);
      await sleep(1500);
    }
  };

  // T1: the owner's turn in B's home chat (a real turn, or the fake agent's with --home-turn fake).
  if (!fakeHome) turns += 1;
  say(`---- ${fakeHome ? "fake" : "real"} turn 1: the owner in B's home chat`);
  await withT3Script(t3(), (client) => client.send(b, `Remember this word for later: ${MARK}. Reply OK.`));
  await idle(b);
  if (fakeHome) {
    // B is a Claude Bot from here: its home chat (and so a chat made for a delivery) is on claude-bots.
    await withT3Script(t3(), (client) => client.setThreadModel(b, { instanceId: "claude-bots", model: haiku! }));
    await sleep(1000);
  }
  const before = await projection(b);
  const t1Native = before.attempts.filter((attempt) => attempt.runId === before.runs.at(-1)?.id).at(-1)?.nativeThreadId ?? null;
  say(`  T1 native conversation: ${t1Native}`);

  // A's block (fake agent: no model call), the owner's tap, the delivery: T2 (a real turn, if it starts).
  const block = JSON.stringify({ to: "b", task: "Reply with one line: the word the owner asked you to remember, or NONE if you don't know one." });
  await withT3Script(t3(), (client) => client.send(a, `/script ${JSON.stringify({ steps: [{ say: `Over to Receiver.\n\n\`\`\`openbots-handoff\n${block}\n\`\`\`` }] })}`));
  let record: HandoffRecord | null = null;
  for (let tries = 0; tries < 60 && record === null; tries += 1) {
    await sleep(1000);
    const list = await control.handoffs.list("a");
    record = list.ok ? (list.value.records.find((candidate) => candidate.state === "awaiting-owner") ?? null) : null;
  }
  if (record === null) throw new Error("no handoff record");
  turns += 1;
  say("---- real turn 2: the handoff run");
  const sent = await control.handoffs.send(record.id);
  if (!sent.ok) throw new Error(`send: ${sent.error}`);
  let final: HandoffRecord | null = null;
  const end = Date.now() + 300_000;
  for (;;) {
    const list = await control.handoffs.list("a");
    const now = list.ok ? list.value.records.find((candidate) => candidate.id === record!.id) : undefined;
    const chat = await withT3Script(t3(), (client) => client.threadChat(b));
    for (const approval of chat.pending.approvals) if (approval.live) await withT3Script(t3(), (client) => client.respond(b, approval.requestId, "decline"));
    if (now && ["answer-awaiting-owner", "refused", "kept", "stopped", "answered"].includes(now.state)) {
      final = now;
      break;
    }
    if (Date.now() > end) break;
    await sleep(2000);
  }
  const into = (final?.delivery as { threadId?: string } | null)?.threadId ?? b;
  const after = await projection(into);
  const handoffRun = final?.delivery?.runId ?? null;
  const ranOn = handoffRun === null ? null : ((await withT3Script(t3(), (client) => client.threadChat(into))).runs.find((run) => run.id === handoffRun)?.instanceId ?? null);
  say(`  delivered into ${into === b ? "B's home chat" : `a new chat of B (${into})`}, on ${ranOn}`);
  const t2Native = handoffRun === null ? null : (after.attempts.filter((attempt) => attempt.runId === handoffRun).at(-1)?.nativeThreadId ?? null);
  say(`  record: ${final?.state} ${final?.reason ?? ""}`);
  say(`  handoff run's native conversation: ${t2Native}; answer: ${(final?.answer as { text?: string } | null)?.text ?? "(none)"}`);
  check("the handoff into a real Claude Bot whose home chat has a finished turn is delivered (not refused \"couldn't give … a clean start\")", final?.state === "answer-awaiting-owner", { state: final?.state, reason: final?.reason });
  check("the handoff run ran in an agent conversation the home chat didn't have", t2Native !== null && t2Native !== t1Native, { t1Native, t2Native });
  check("the handoff run ran on real Claude (claude-bots)", ranOn === "claude-bots", ranOn);
  check("it went into a new chat of B, not B's home chat", into !== b, into);
  check("it never saw the owner's earlier words in the home chat (no native resume of T1)", !JSON.stringify(final?.answer ?? "").includes(MARK), final?.answer);
  exit = failures === 0 ? 0 : 1;
} catch (error) {
  if (exit !== 2) {
    exit = 1;
    check("the run", false, String((error as Error)?.stack ?? error));
  } else say(String((error as Error).message));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
say(JSON.stringify({ realTurns: turns, failures, exit }));
process.exit(exit);
