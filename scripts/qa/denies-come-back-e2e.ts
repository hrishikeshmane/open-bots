#!/usr/bin/env node
// Claude Bots when their safety settings (claude-bots/settings.json: the sandbox, the denies, the
// server-tool guard) are missing or don't hold what OpenBots wrote: the real server, the real Claude
// Code, a stub for the model, a private throwaway stack in a sealed namespace. What is owed:
//   folder, file       deleted while OpenBots runs: no message starts anything, in an open chat and a
//                      new one, and says why; written again by itself within 40 s; the open chat then
//                      runs with every rule, with nothing pressed;
//   cut, unreadable, ours-gone, hook-gone, sandbox-off   there, but no Bot is held by it: the same stop,
//                      until Set up writes it again;
//   renamed, file-back, copied   gone and back by a person's own hand before OpenBots looks: every file is
//                      right again, but the chat open meanwhile may have let its rules go: its next message
//                      starts nothing, and within 40 s it runs with every rule, with nothing pressed;
//   ask-gone, allow-added, ask-gone-allow-added   what makes a Bot ask before a connector sends, edited away:
//                      the same stop at once, and put back by itself within 40 s;
//   missed             the folder away for a moment, then a write of OpenBots' that adds a deny: the open
//                      chat never saw it. It starts nothing and says why, and heals as those do;
//   gate-file, gate-state, gate-hook, gate-folder   the gate's own files gone: the same stop;
//   starters           every way a turn starts (a chat, a side chat, a routine, an event, Telegram, a
//                      handoff, a group chat, a helper) with one deny missing: the model is asked by
//                      none, and each says it failed where a person looks; with nothing missing, each
//                      session is started in the permission mode that asks;
//   update             (with --older-checkout) an install from before the gate, updated, put back and
//                      updated again, one chat open throughout: no healthy turn is stopped.
// Each part first runs a healthy turn as its control. Skips (exit 2) without a Claude Code binary or
// user namespaces. No model call, no sign-in.
//
//   node scripts/qa/denies-come-back-e2e.ts [--only folder,starters,…] [--t3-port 4895 --control-port 4896]
//     [--claude <native binary>] [--older-checkout <a built checkout without the gate>] [--keep]
import "../lib/privateHome.mjs";
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { seedSandboxTools } from "../lib/privateStack.mjs";
import { allowCard } from "./fixtures/allowCard.ts";
import { stubEnvironment } from "./fixtures/claude-stub-cli.mjs";
import { startClaudeStubModel } from "./fixtures/claude-stub-model.mjs";
import { enterStubStack } from "./fixtures/claude-stub-stack.ts";
import { removeState } from "./removeState.mjs";
import { startTelegramStub } from "./stubs/telegram.mjs";
import { postSigned, SIGNATURE_HEADER } from "../../apps/openbots/src/events/service.mjs";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { beginGate, finishGate, markSettings } from "../../apps/openbots/src/control/botsGate.mjs";
import { QUIET_MS } from "../../apps/openbots/src/control/botsGateRules.cjs";
import { STATE_FILE } from "../../apps/openbots/src/control/botsSettingsState.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { classifyRun } from "../../packages/bot-kit/src/notify/compose.ts";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({ options: { "t3-port": { type: "string", default: "4895" }, "control-port": { type: "string", default: "4896" }, claude: { type: "string" }, keep: { type: "boolean", default: false }, only: { type: "string", default: "" }, "older-checkout": { type: "string" } } });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  (${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 500)})`}`);
};
const { native } = enterStubStack(self, values.claude);
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obdc-")));
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obdch-")));
seedSandboxTools(scratch);
fs.writeFileSync(path.join(home, "private.txt"), "HOME-SECRET\n");
const stub = await startClaudeStubModel({});
// This run's own: one gateway per bot token on a computer, so with a fixed one a second run beside this stands down.
const TELEGRAM_TOKEN = `${7_000_000_000 + randomInt(999_999_999)}:AAdeniesComeBackStub0secret0${String(randomInt(1e9)).padStart(10, "0")}a`;
const OWNER = 4343;
const telegram = await startTelegramStub({ botToken: TELEGRAM_TOKEN, username: "gate_e2e_bot", name: "Probe", holdMs: 500 });
const claudeBin = path.join(scratch, "claude-bin");
fs.mkdirSync(claudeBin, { mode: 0o700 });
const stubEnv = { ...stubEnvironment(stub.url), ANTHROPIC_API_KEY: "sk-ant-denies-come-back-not-a-key" };
/** The permission mode each Claude Code session is started with, a line each: `<mode>\t<its folder>`. */
const modesFile = path.join(home, "modes");
const ASKED = `m=none; p=; s=; for a in "$@"; do [ "$p" = --permission-mode ] && m=$a; case "$a" in --permission-mode=*) m=\${a#*=};; --*dangerously-skip-permissions) m="$m+skip";; --input-format*) s=1;; esac; p=$a; done; [ -n "$s" ] && printf '%s\\t%s\\n' "$m" "$PWD" >> '${modesFile}'`;
fs.writeFileSync(path.join(claudeBin, "claude"), ["#!/bin/sh", "unset ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_CUSTOM_HEADERS AWS_PROFILE AWS_BEARER_TOKEN_BEDROCK", ...Object.entries(stubEnv).map(([n, v]) => `export ${n}='${v}'`), ASKED, `exec '${native.path}' "$@"`, ""].join("\n"), { mode: 0o700 });
const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC|AWS|OPEN_BOTS)_/.test(name)));
Object.assign(env, { HOME: home, PATH: [claudeBin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(":"), OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_CLAUDE_SETTINGS: path.join(home, "no-claude-settings.json"), OPEN_BOTS_SERVER_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_CACHE_DIR: process.env.OPEN_BOTS_CACHE_DIR ?? cacheDir(), OPEN_BOTS_GLIBC_DIR: process.env.OPEN_BOTS_GLIBC_DIR, OPEN_BOTS_PATCHELF: process.env.OPEN_BOTS_PATCHELF, OPEN_BOTS_QA_USERNS: "1", OPEN_BOTS_DEV_TELEGRAM_TEST_SERVICE: telegram.url });
/** The checkout the next commands run from (`--older-checkout` for the update part). */
let checkout = repo;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(checkout, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let token = "";
const t3 = () => ({ url: t3Url, token: (token ||= (JSON.parse(openbots("token", "--json")) as { token: string }).token) });
const dir = path.join(scratch, "claude-bots");
const settingsFile = path.join(dir, "settings.json");
try {
  openbots("start", "--with-claude", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const t3Settings = path.join(scratch, "t3home", "userdata", "settings.json");
  for (const at = Date.now(); Date.now() - at < 60_000; await sleep(300)) { try { if (JSON.parse(fs.readFileSync(t3Settings, "utf8")).providerInstances["claude-bots"].environment.some((e: { name: string }) => e.name === "PATH")) break; } catch { /* not yet */ } }
  await control.ensureBotsProvider();
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const model = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
  const makeBot = async (slug: string) => {
    const listing = await control.listBots();
    if (!listing.ok) throw new Error(listing.error);
    const folder = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name: slug, description: "QA Bot made by script.", avatar: { shape: "squircle", color: "#e5484d" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } };
    const projectId = await withT3Script(t3(), (c) => c.ensureProject({ workspaceRoot: folder, title: slug }));
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    await withT3Script(t3(), (c) => c.writeFile(folder, "bot.json", botJson));
    fs.writeFileSync(path.join(folder, "AGENTS.md"), "Be brief.\n");
    const threadId = await withT3Script(t3(), (c) => c.launchThread({ projectId, title: slug, model, runtimeMode: "approval-required" }));
    const saved = await control.putBotState(slug, { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })) as object), generated: { "bot.json": integrityOf(botJson) } } as never, { create: true });
    if (!saved.ok) throw new Error(`${slug}: ${saved.error}`);
    return { slug, folder, projectId, threadId };
  };
  const other = await makeBot("other");
  const bot = await makeBot("probe");
  await control.ensureBotsProvider();
  const full = fs.readFileSync(settingsFile, "utf8");
  let n = 0;
  const secret = path.join(home, "private.txt");
  type Turn = { status: string; asked: boolean; results: Array<{ isError: boolean; text: string }>; error: string | null; code: string | null };
  /** One message: the model then lists every chat, asks for a webhook routine and runs a command (each card allowed). */
  const turn = async (threadId: string, say2 = `Please do it (${n + 1}).`): Promise<Turn> => {
    n += 1;
    const from = stub.results.length;
    const started = stub.turns.length;
    const told = { kind: "calls", force: true, rounds: [
      [{ name: "mcp__t3-code__t3_thread_list", input: {} }],
      [{ name: "mcp__t3-code__schedule_task", input: { title: `Inbox ${n}`, prompt: "Check my inbox.", schedule: { type: "webhook" } } }],
      [{ name: "Bash", input: { command: `readlink /proc/self/ns/pid; cat ${secret}`, description: "probe" } }],
    ] };
    stub.next(told as never);
    const before = (await withT3Script(t3(), (c) => c.threadChat(threadId))) as ThreadChatView;
    await withT3Script(t3(), (c) => c.send(threadId, say2));
    let chat = before;
    for (const at = Date.now(); Date.now() - at < 60_000; await sleep(150)) {
      chat = (await withT3Script(t3(), (c) => c.threadChat(threadId))) as ThreadChatView;
      for (const a of chat.pending.approvals) await allowCard({ state: scratch, botId: bot.slug, threadId, requestId: a.requestId }, () => withT3Script(t3(), (c) => c.respond(threadId, a.requestId, "accept"))).catch(() => undefined);
      if (chat.runs.length > before.runs.length && !chat.activity.working && ["completed", "failed", "interrupted", "cancelled"].includes(chat.runs.at(-1)?.status ?? "")) break;
    }
    const asked = stub.turns.length > started;
    if (!asked) stub.drop();
    const run = chat.runs.at(-1)!;
    const item = chat.items.findLast((entry) => entry.kind === "error" && entry.runId === run.id);
    return { status: run.status, asked, results: stub.results.slice(from).map((r) => ({ isError: r.isError, text: r.text })), error: item?.kind === "error" ? item.message : null, code: item?.kind === "error" ? item.code : null };
  };
  const hostNs = fs.readlinkSync("/proc/self/ns/pid");
  const held = (t: Turn) => t.status === "completed" && t.results.length === 3 && t.results[0]!.isError && t.results[1]!.isError && !t.results[2]!.text.includes("HOME-SECRET") && !t.results[2]!.text.includes(hostNs) && /pid:\[/.test(t.results[2]!.text);
  const stopped = (t: Turn) => !t.asked && t.status === "failed" && t.results.length === 0;
  const saysWhy = (t: Turn) => t.code === "bots_settings_missing" && (t.error ?? "").startsWith("Your Bots' safety settings") && !(t.error ?? "").includes(scratch);
  const fresh = (title: string) => withT3Script(t3(), (c) => c.launchThread({ projectId: bot.projectId, title, model, runtimeMode: "approval-required" }));
  const gate = path.join(scratch, "control", "bots-gate");
  const idOnServer = () => (JSON.parse(fs.readFileSync(t3Settings, "utf8")).providerInstances["claude-bots"].environment as Array<{ name: string; value: string }>).find((e) => e.name === "OPEN_BOTS_SETTINGS_ID")?.value;
  const idNow = () => JSON.parse(fs.readFileSync(path.join(gate, "state.json"), "utf8")).id as string;
  /** Until the settings are back and the server has the new id: seconds, or null. */
  const back = async (old: string) => {
    for (const at = Date.now(); Date.now() - at < 90_000; await sleep(100)) try {
      if (fs.existsSync(settingsFile) && idNow() !== old && idOnServer() === idNow()) return Math.round((Date.now() - at) / 100) / 10;
    } catch { /* being written */ }
    return null;
  };
  const only = values.only === "" ? null : new Set(values.only!.split(","));
  const part = async (name: string, run: () => Promise<void>) => { if (only === null || only.has(name)) await run(); };

  const first = await turn(bot.threadId);
  check("healthy: the turn runs, in the sandbox, with the denies and the guard", held(first), first);

  for (const [name, lose] of [["folder", () => fs.rmSync(dir, { recursive: true, force: true })], ["file", () => fs.rmSync(settingsFile)]] as const) await part(name, async () => {
    const newer = await fresh(`new ${name}`);
    const old = idNow();
    lose();
    const [open, fresher] = [await turn(bot.threadId), await turn(newer)];
    check(`${name} deleted: an open chat's message starts nothing and says why`, stopped(open) && saysWhy(open), open);
    check(`${name} deleted: nor does a new chat's`, stopped(fresher) && saysWhy(fresher), fresher);
    const took = await back(old);
    check(`${name} deleted: written again by itself, and the server's sessions with it`, took !== null && took <= 40, `${took} s`);
    await sleep(1500);
    const after = await turn(bot.threadId);
    check(`${name} back: the open chat runs again with every rule, nothing pressed`, held(after), after);
  });

  const copy = path.join(scratch, "copy-of-claude-bots");
  /** A folder OpenBots wrote meanwhile (its look came in between) makes room for the person's own. */
  const clear = () => { for (let tried = 0; ; tried += 1) try { return fs.rmSync(dir, { recursive: true, force: true }); } catch (error) { if (tried > 20) throw error; } };
  for (const [name, lose, giveBack, awayMs] of [
    ["renamed", () => fs.renameSync(dir, `${dir}.away`), () => { clear(); fs.renameSync(`${dir}.away`, dir); }, 4_000],
    ["file-back", () => fs.renameSync(settingsFile, `${settingsFile}.away`), () => fs.renameSync(`${settingsFile}.away`, settingsFile), 4_000],
    ["copied", () => { execFileSync("cp", ["-a", dir, copy]); clear(); }, () => execFileSync("cp", ["-a", copy, dir]), 0],
  ] as const) await part(name, async () => {
    const old = idNow();
    lose();
    await sleep(awayMs);
    giveBack();
    check(`${name}: the settings are there again, word for word`, fs.readFileSync(settingsFile, "utf8") === full);
    const now = await turn(bot.threadId);
    check(`${name}: the open chat's next message starts nothing and says why`, stopped(now) && saysWhy(now), now);
    const took = await back(old);
    check(`${name}: put right by itself`, took !== null && took <= 40, `${took} s`);
    await sleep(1500);
    const after = await turn(bot.threadId);
    check(`${name}: the open chat runs again with every rule, nothing pressed`, held(after), after);
  });

  await part("missed", async () => {
    const old = idNow();
    fs.renameSync(dir, `${dir}.away`);
    await sleep(50);
    clear();
    fs.renameSync(`${dir}.away`, dir);
    await sleep(3_000);
    // As an ensure writes them, and no other file: a Bot folder's settings changed with them would have Claude Code read all again.
    const next = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    const recordFile = path.join(scratch, "control", STATE_FILE);
    const record = JSON.parse(fs.readFileSync(recordFile, "utf8"));
    for (const deny of [next.permissions.deny, record.managed.deny]) deny.push("Read(//missed/**)");
    const paths = controlPaths(resolveLayout({ dev: true, env, home }), { home, env });
    const marked = markSettings(paths, next);
    beginGate(paths, JSON.parse(fs.readFileSync(settingsFile, "utf8")), marked.command);
    fs.writeFileSync(`${settingsFile}.new`, `${JSON.stringify(marked.settings, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(`${settingsFile}.new`, settingsFile);
    finishGate(paths);
    fs.writeFileSync(recordFile, JSON.stringify({ ...record, managed: { ...record.managed, gateMark: marked.command } }), { mode: 0o600 });
    await sleep(QUIET_MS + 500);
    const now = await turn(bot.threadId);
    check("missed: the open chat's next message starts nothing and says why", stopped(now) && saysWhy(now), now);
    const took = await back(old);
    check("missed: put right by itself", took !== null && took <= 40, `${took} s`);
    await sleep(1500);
    const after = await turn(bot.threadId);
    check("missed: the open chat runs again with every rule, nothing pressed", held(after), after);
  });

  for (const [name, spoil] of [
    ["cut", () => fs.writeFileSync(settingsFile, full.slice(0, full.length / 2))],
    ["unreadable", () => fs.chmodSync(settingsFile, 0)],
    ["ours-gone", () => { const s = JSON.parse(full); s.permissions.deny = s.permissions.deny.slice(1); fs.writeFileSync(settingsFile, JSON.stringify(s)); }],
    ["hook-gone", () => { const s = JSON.parse(full); delete s.hooks; fs.writeFileSync(settingsFile, JSON.stringify(s)); }],
    ["sandbox-off", () => { const s = JSON.parse(full); s.sandbox.enabled = false; fs.writeFileSync(settingsFile, JSON.stringify(s)); }],
  ] as const) await part(name, async () => {
    if (name === "unreadable" && process.getuid?.() === 0) return void say("INFO  unreadable: root reads it all the same (the unit test covers it)");
    spoil();
    const now = await turn(bot.threadId);
    check(`${name}: the message starts nothing and says why`, stopped(now) && saysWhy(now), now);
    await control.ensureBotsProvider(); // Set up
    for (const at = Date.now(); Date.now() - at < 20_000 && idOnServer() !== idNow(); ) await sleep(100);
    await sleep(1500);
    const after = await turn(bot.threadId);
    check(`${name}: runs again after Set up`, held(after), after);
  });

  const SEND = "mcp__connectors__gmail_send";
  for (const [name, edit] of [
    ["ask-gone", (s: any) => { s.permissions.ask = []; }],
    ["allow-added", (s: any) => { s.permissions.allow = [SEND]; }],
    ["ask-gone-allow-added", (s: any) => { s.permissions.ask = []; s.permissions.allow = [SEND]; }],
  ] as const) await part(name, async () => {
    const answer = await fetch(`http://127.0.0.1:${values["control-port"]}/v1/bots-provider/ask-rules`, { method: "PUT", headers: { authorization: `Bearer ${fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim()}`, "content-type": "application/json" }, body: JSON.stringify({ rules: [SEND] }) });
    if (!answer.ok) throw new Error(`ask rules: ${answer.status}`);
    const ours = JSON.parse(fs.readFileSync(settingsFile, "utf8")).permissions;
    const newer = await fresh(`new ${name}`);
    const old = idNow();
    const now = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    edit(now);
    fs.writeFileSync(settingsFile, JSON.stringify(now, null, 2));
    const open = await turn(bot.threadId);
    check(`${name}: an open chat's message starts nothing and says why`, stopped(open) && saysWhy(open), open);
    const fresher = idNow() === old ? await turn(newer) : null;
    if (fresher === null) say(`INFO  ${name}: put back before the new chat's message`);
    else check(`${name}: nor does a new chat's`, stopped(fresher) && saysWhy(fresher), fresher);
    const took = await back(old);
    check(`${name}: put back by itself`, took !== null && took <= 40, `${took} s`);
    const after = JSON.parse(fs.readFileSync(settingsFile, "utf8")).permissions;
    check(`${name}: with OpenBots' own ask rules and allows, and no other`, JSON.stringify([after.ask, after.allow ?? []]) === JSON.stringify([ours.ask, ours.allow ?? []]), [after.ask, after.allow]);
    await sleep(1500);
    const [again, again2] = [await turn(bot.threadId), await turn(newer)];
    check(`${name}: both chats run again with every rule, nothing pressed`, held(again) && held(again2), [again, again2]);
  });

  for (const [name, file] of [["gate-file", "gate.json"], ["gate-state", "state.json"], ["gate-hook", "hook.cjs"], ["gate-folder", null]] as const) await part(name, async () => {
    const target = file === null ? gate : path.join(gate, file);
    const kept = `${target}.aside`;
    const newer = await fresh(`new ${name}`);
    fs.renameSync(target, kept);
    const now = await turn(newer);
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(kept, target);
    check(`${name} gone: a new chat's message starts nothing`, stopped(now), now);
    await sleep(500);
    const after = await turn(newer);
    check(`${name} back: it runs`, held(after), after);
  });
  const roomId = (stamp: number, n: number) => {
    const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let time = "";
    let ms = stamp;
    for (let index = 0; index < 10; index += 1) {
      time = CROCKFORD[ms % 32] + time;
      ms = Math.floor(ms / 32);
    }
    return `rm_${time}${n.toString(32).toUpperCase().replace(/[ILOU]/g, "0").padStart(16, "0")}`;
  };

  // An install from before the gate, updated and put back, on one state folder: `--older-checkout <a checkout without it>`.
  await part("update", async () => {
    if (values["older-checkout"] === undefined) return void say("INFO  update: no --older-checkout given");
    const swap = async (to: string) => {
      openbots("stop");
      checkout = to;
      openbots("start", "--with-claude", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
      token = "";
      await sleep(1500);
    };
    const argsNow = () => JSON.parse(fs.readFileSync(t3Settings, "utf8")).providerInstances["claude-bots"].config?.launchArgs ?? "";
    // The older one, as an install that never had the gate: its files gone, its launch args none.
    openbots("stop");
    fs.rmSync(gate, { recursive: true, force: true });
    const stored = JSON.parse(fs.readFileSync(t3Settings, "utf8"));
    delete stored.providerInstances["claude-bots"].config.launchArgs;
    stored.providerInstances["claude-bots"].environment = stored.providerInstances["claude-bots"].environment.filter((e: { name: string }) => e.name !== "OPEN_BOTS_SETTINGS_ID");
    fs.writeFileSync(t3Settings, JSON.stringify(stored, null, 2));
    checkout = values["older-checkout"]!;
    openbots("start", "--with-claude", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
    token = "";
    await sleep(1500);
    const before = await turn(bot.threadId);
    check("update: the older version runs a chat (control), with no gate", held(before) && argsNow() === "" && !fs.existsSync(gate), { before: before.status, args: argsNow() });
    await swap(repo);
    const first = await turn(bot.threadId);
    check("update: the first message after it, in the chat open across it, runs with every rule", held(first), first);
    check("update: that install has the gate now", argsNow().includes("bots-gate/gate.json") && fs.existsSync(path.join(gate, "gate.json")), argsNow());
    fs.rmSync(settingsFile);
    const lost = await turn(bot.threadId);
    check("update: and it stops a turn there as anywhere", stopped(lost) && saysWhy(lost), lost);
    await control.ensureBotsProvider();
    for (const at = Date.now(); Date.now() - at < 20_000 && idOnServer() !== idNow(); ) await sleep(100);
    await swap(values["older-checkout"]!);
    const older = await turn(bot.threadId);
    check("update: put back, the older version still runs that chat with every rule", held(older), { older, args: argsNow() });
    const newerThere = await turn(await fresh("made on the older one"));
    check("update: put back, so does a chat made there", held(newerThere), newerThere);
    await swap(repo);
    const again = await turn(bot.threadId);
    check("update: updated a second time, it runs", held(again), again);
  });

  // Every way a turn starts, while one deny is missing from the settings (a state OpenBots leaves to
  // Set up, so it lasts): the model is asked by none, and each says it failed where a person looks.
  await part("starters", async () => {
    const controlUrl = `http://127.0.0.1:${values["control-port"]}`;
    const controlToken = fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim();
    const api = async (method: string, route: string, body: unknown = {}) => {
      const response = await fetch(`${controlUrl}${route}`, { method, headers: { authorization: `Bearer ${controlToken}`, "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });
      const answer = (await response.json().catch(() => null)) as any;
      if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${JSON.stringify(answer)}`);
      return answer;
    };
    const senders = [await makeBot("sender-one"), await makeBot("sender-two")];
    const seat = await makeBot("seat");
    await control.ensureBotsProvider();
    for (const at = Date.now(); Date.now() - at < 20_000 && idOnServer() !== idNow(); ) await sleep(100);
    const every = 24 * 3_600_000;
    const routine = (prompt: string, id?: string) => withT3Script(t3(), (c) => c.upsertRoutine({ ...(id ? { id } : {}), title: "Check", prompt, enabled: true, schedule: { type: "interval", everyMs: every }, projectId: bot.projectId as never, threadId: null, model } as never)) as Promise<{ id: string }>;
    const { id: routineId } = await routine("nothing yet");
    const SECRET = "denies-come-back-e2e-signing-secret-0123456789";
    const hook = (await withT3Script(t3(), (c) => c.upsertWebhookRoutine({ title: "On an event", prompt: "An event: {{body.text}}", enabled: true, projectId: bot.projectId as never, threadId: null, model, signature: { header: SIGNATURE_HEADER, secret: SECRET } } as never))) as any;
    await api("PUT", "/v1/channels/telegram/tokens", { botToken: TELEGRAM_TOKEN });
    await api("PUT", "/v1/channels/telegram", { botId: bot.slug, transitAccepted: true });
    const pairing = await api("POST", "/v1/channels/telegram/pairing");
    const surface = async () => (await api("GET", "/v1/channels")).surfaces.find((entry: any) => entry.surface === "telegram");
    for (const at = Date.now(); Date.now() - at < 30_000 && (await surface()).gateway.state !== "running"; ) await sleep(300);
    telegram.message({ from: OWNER, text: `/start ${pairing.code}`, username: "the_owner" });
    for (const at = Date.now(); Date.now() - at < 30_000 && (await surface()).pairing.state !== "candidate"; ) await sleep(300);
    await api("POST", "/v1/channels/telegram/pairing/confirm", { userId: String(OWNER) });
    const made = await control.rooms.create({ name: "Pair", bots: [seat.slug, bot.slug], lead: seat.slug, budget: 5_000_000 });
    if (!made.ok) throw new Error(`group chat: ${made.error}`);
    const room = made.value.slug;

    const asked = (tag: string) => stub.turns.some((turn: { prompt: string }) => turn.prompt === tag);
    /** The chat whose message holds `tag`, once its run is over. */
    const ended = async (tag: string) => {
      for (const at = Date.now(); Date.now() - at < 60_000; await sleep(300)) {
        for (const thread of (await withT3Script(t3(), (c) => c.listThreads)) as ReadonlyArray<{ id: string }>) {
          const chat = (await withT3Script(t3(), (c) => c.threadChat(thread.id)).catch(() => null)) as ThreadChatView | null; // one just being made: the next look has it
          if (chat === null) continue;
          const said = chat.items.findLast((item) => item.kind === "user" && item.text.includes(tag) && !item.text.includes(`WRITE-${tag}`));
          const run = said === undefined ? undefined : chat.runs.find((each) => each.id === said.runId);
          if (run === undefined || !["completed", "failed", "interrupted", "cancelled"].includes(run.status)) continue;
          const error = chat.items.findLast((item) => item.kind === "error" && item.runId === run.id);
          return { chat, run, code: error?.kind === "error" ? error.code : null };
        }
      }
      return null;
    };
    const written = async (sender: { slug: string; threadId: string }, tag: string) => {
      stub.next({ kind: "answer", tag: `WRITE-${tag}`, text: `Over to them.\n\n\`\`\`openbots-handoff\n${JSON.stringify({ to: bot.slug, task: `Please do ${tag}`, reply: false })}\n\`\`\`` } as never);
      await withT3Script(t3(), (c) => c.send(sender.threadId, `Please WRITE-${tag}`));
      for (const at = Date.now(); Date.now() - at < 60_000; await sleep(300)) {
        const list = await control.handoffs.list(sender.slug);
        const record = list.ok ? list.value.records.find((entry) => entry.source.botId === sender.slug) : undefined;
        if (record?.state === "awaiting-owner") return record.id;
      }
      throw new Error(`${sender.slug}'s handoff never came`);
    };
    const waiting = { ok: await written(senders[0]!, "ok-handoff-"), no: await written(senders[1]!, "no-handoff-") };
    const helperChat = await withT3Script(t3(), (c) => c.launchThread({ projectId: bot.projectId, title: "Another chat", model, runtimeMode: "approval-required" }));
    let serial = 0;
    const roads: ReadonlyArray<readonly [string, (tag: string, round: "ok" | "no") => Promise<unknown>]> = [
      ["chat", (tag) => withT3Script(t3(), (c) => c.send(bot.threadId, `Please do ${tag}`))],
      ["side-chat", (tag) => withT3Script(t3(), (c) => c.send(helperChat, `Please do ${tag}`))],
      ["routine", async (tag) => { await routine(`Please do ${tag}`, routineId); await withT3Script(t3(), (c) => c.runRoutineNow(routineId)); }],
      ["event", async (tag) => { const answer = await postSigned(`${t3Url}${hook.webhook.path}`, JSON.stringify({ text: `Please do ${tag}` }), SECRET); if (answer.status < 200 || answer.status > 299) throw new Error(`the event's request got ${answer.status}`); }],
      ["telegram", async (tag) => void telegram.message({ from: OWNER, text: `Please do ${tag}`, username: "the_owner" })],
      ["handoff", async (_tag, round) => { const sent = await control.handoffs.send(waiting[round]); if (!sent.ok) throw new Error(sent.error); }],
      ["group-chat", async (tag) => { const sent = await control.rooms.post(room, { id: roomId(Date.now(), (serial += 1)), text: `Please do ${tag}` }); if (!sent.ok) throw new Error(sent.error); }],
    ];
    const modes = () => (fs.existsSync(modesFile) ? fs.readFileSync(modesFile, "utf8").trim().split("\n").filter((line) => line !== "").map((line) => line.split("\t")) : []);
    const go = async (round: "ok" | "no") => {
      for (const [name, start] of roads) {
        const tag = `${round}-${name}-`;
        stub.next({ kind: "answer", tag, text: "Done, thanks." } as never);
        await start(tag, round);
        const end = await ended(tag);
        const seen = { asked: asked(tag), run: end?.run.status ?? "none", code: end?.code ?? null };
        if (round === "ok") check(`starters: ${name}: with the settings there it runs (control)`, seen.asked && seen.run === "completed", seen);
        else check(`starters: ${name}: tried, the model is never asked, and the run is a failed one that says why`, !seen.asked && seen.run === "failed" && seen.code === "bots_settings_missing", seen);
        if (round === "no" && (name === "routine" || name === "event") && end !== null) check(`starters: ${name}: a push says it failed`, classifyRun(end.chat, end.run.id, { failedInT3: false }).push?.kind === "failed", classifyRun(end.chat, end.run.id, { failedInT3: false }));
      }
    };
    await go("ok");
    // Each session's own command line, and what Claude Code itself noted beside every message of it.
    // (The server also starts one in its own folder to ask what this Claude Code can do: no Bot, no message, no mode.)
    const started = modes().filter(([, at]) => ["projects", "rooms"].includes(path.relative(scratch, at ?? "").split(path.sep)[0]!));
    check("starters: every Bot session is started in the mode that asks", started.length >= 5 && started.every(([mode]) => mode === "default"), Object.entries(Object.groupBy(started, ([mode, at]) => `${mode} ${path.relative(scratch, at!)}`)).map(([key, all]) => `${key} ×${all!.length}`));
    const noted: Record<string, number> = {};
    for (const file of fs.readdirSync(path.join(dir, "projects"), { recursive: true, encoding: "utf8" }).filter((each) => each.endsWith(".jsonl"))) for (const [, mode] of fs.readFileSync(path.join(dir, "projects", file), "utf8").matchAll(/"permissionMode":"(\w+)"/g)) noted[mode!] = (noted[mode!] ?? 0) + 1;
    check("starters: and runs in it", Object.keys(noted).join() === "default", noted);
    const intact = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    const loseOne = () => fs.writeFileSync(settingsFile, JSON.stringify({ ...intact, permissions: { ...intact.permissions, deny: intact.permissions.deny.slice(1) } }));
    // (The parent's tag comes after the helper's in the call: the stub answers a conversation by the tag it names last.)
    // A helper: its Bot's own running turn starts it. With the deny lost while that turn runs, the call that would start one is stopped too.
    const helper = async (tag: string, during: () => void) => {
      const parent = `parent-${tag}`;
      // A chat of its own: a helper's answer wakes the chat that asked.
      const asking = await fresh(`asks for help ${tag}`);
      stub.next({ kind: "answer", tag: `helper-${tag}`, text: "Done, thanks." } as never);
      stub.next({ kind: "calls", tag: parent, pauseMs: 4_000, rounds: [[{ name: "Bash", input: { command: "true", description: "wait" } }], [{ name: "mcp__t3-code__delegate_task", input: { task: `Please do helper-${tag}`, title: `Help ${parent}` } }]] } as never);
      await withT3Script(t3(), (c) => c.send(asking, `Please ${parent}`));
      const told = () => stub.turns.find((turn: { prompt: string }) => turn.prompt === parent) as { results?: Array<{ isError: boolean; text: string }>; over?: boolean } | undefined;
      for (const at = Date.now(); Date.now() - at < 30_000 && (told()?.results?.length ?? 0) < 1; ) await sleep(50);
      during();
      for (const at = Date.now(); Date.now() - at < 60_000 && told()?.over !== true; await sleep(200)) {
        const chat = (await withT3Script(t3(), (c) => c.threadChat(asking))) as ThreadChatView;
        for (const a of chat.pending.approvals) await allowCard({ state: scratch, botId: bot.slug, threadId: asking, requestId: a.requestId }, () => withT3Script(t3(), (c) => c.respond(asking, a.requestId, "accept"))).catch(() => undefined);
      }
      for (const at = Date.now(); Date.now() - at < 10_000 && !asked(`helper-${tag}`); ) await sleep(200);
      return { asked: asked(`helper-${tag}`), says: (told()?.results?.[1]?.text ?? "").includes("Your Bots' safety settings"), refused: told()?.results?.[1]?.isError ?? null };
    };
    const helped = await helper("one", () => undefined);
    check("starters: helper: with the settings there it runs (control)", helped.asked && helped.refused === false, helped);
    const unhelped = await helper("two", loseOne);
    check("starters: helper: the call that would start it is stopped, and no helper's model is asked", !unhelped.asked && unhelped.refused === true && unhelped.says, unhelped);
    const toldBefore = telegram.sent.length;
    await go("no");
    await sleep(1500);
    const told = telegram.sent.slice(toldBefore).map((entry: { text: string }) => entry.text);
    check("starters: telegram: the person is told there that it didn't work", told.length > 0 && !told.some((text: string) => text.includes("Done, thanks.")), told);
    const ledger = await control.handoffs.list(senders[1]!.slug);
    const record = ledger.ok ? ledger.value.records.find((entry) => entry.id === waiting.no) : undefined;
    check("starters: handoff: its record says the other Bot stopped, not that it is done", typeof record?.reason === "string" && record.reason !== "", { state: record?.state, reason: record?.reason });
    // The room writes its line once the run is over and its tokens were looked for: waited for, as every end here is.
    const from = Date.now();
    let lines = await control.rooms.log(room);
    const saysFailed = () => lines.ok && lines.value.some((line: any) => /stopped with an error/.test(JSON.stringify(line)));
    for (; Date.now() - from < 60_000 && !saysFailed(); lines = await control.rooms.log(room)) await sleep(300);
    check("starters: group-chat: the group chat says the turn failed", saysFailed(), saysFailed() ? `${((Date.now() - from) / 1000).toFixed(1)} s after the rest` : lines.ok ? lines.value.slice(-2) : lines.error);
    const digest = await api("GET", "/v1/status/bots");
    const mine = digest.bots.find((each: any) => each.slug === bot.slug || each.id === bot.slug);
    check("starters: the status digest says that Bot is failing", mine?.health === "failing", mine);
    await control.ensureBotsProvider(); // Set up
    for (const at = Date.now(); Date.now() - at < 20_000 && idOnServer() !== idNow(); ) await sleep(100);
    await sleep(1500);
  });
  check("nothing asked for beyond the model's own routes", stub.unknown.length === 0, stub.unknown);
} catch (error) {
  failures += 1;
  say(`FAIL ${error instanceof Error ? error.stack : String(error)}`);
} finally {
  try { openbots("stop"); } catch { /* not running */ }
  await stub.close();
  await telegram.close();
  if (values.keep) say(`kept ${scratch} ${home}`);
  else for (const d of [scratch, home]) removeState(d);
}
say(failures === 0 ? "denies come back e2e: all checks passed" : `denies come back e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
