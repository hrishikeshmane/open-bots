#!/usr/bin/env node
// A Bot folder's own rules (its .claude/settings.json, what keeps its shell out of the other Bots'
// shell homes by name), lost while its chat is open: the real server, the real launcher, the real
// Claude Code, a stub for the model, a private throwaway stack in a sealed namespace. One chat all along:
//   healthy    its shell uses its own home and can neither read nor write another Bot's;
//   file       settings.json deleted: put back within seconds, the chat kept out again in the same session;
//   folder     .claude moved away: put back, that session ended, and the chat's next message, resumed by
//              the server itself, kept out again;
//   back       .claude moved away and put back at once by another hand, then settings.json deleted in it (the
//              session no longer looks there, so the file put back would not reach it): the same end.
// Control in each: while this script holds the lock every write of those settings takes, so that nothing
// is repaired, the same chat's same command reads and writes the other Bot's shell home.
// Skips (exit 2) without a Claude Code binary or user namespaces. No model call, no sign-in.
//
//   node scripts/qa/folder-rules-e2e.ts [--only file,folder,back] [--t3-port 4895 --control-port 4896]
//     [--claude <native binary>] [--keep]
import "../lib/privateHome.mjs";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { botShellPaths } from "../../apps/openbots/src/control/botFolderSettings.mjs";
import { botsSettingsId } from "../../apps/openbots/src/control/botsGate.mjs";
import { BOTS_SETTINGS_LOCK } from "../../apps/openbots/src/control/botsSettingsState.mjs";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { acquireLock } from "../../apps/openbots/src/lock.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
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

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({ options: { "t3-port": { type: "string", default: "4895" }, "control-port": { type: "string", default: "4896" }, claude: { type: "string" }, keep: { type: "boolean", default: false }, only: { type: "string", default: "" } } });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  (${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 500)})`}`);
};
const { native } = enterStubStack(self, values.claude);
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obfr-")));
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obfrh-")));
seedSandboxTools(scratch);
const stub = await startClaudeStubModel({});
const claudeBin = path.join(scratch, "claude-bin");
fs.mkdirSync(claudeBin, { mode: 0o700 });
const stubEnv = { ...stubEnvironment(stub.url), ANTHROPIC_API_KEY: "sk-ant-folder-rules-not-a-key" };
/** Each Claude Code session started, a line each: `new` or `resumed`, a tab, its folder. */
const startsFile = path.join(home, "starts");
const NOTED = `r=new; s=; for a in "$@"; do case "$a" in --resume|--resume=*) r=resumed;; --input-format*) s=1;; esac; done; [ -n "$s" ] && printf '%s\\t%s\\n' "$r" "$PWD" >> '${startsFile}'`;
fs.writeFileSync(path.join(claudeBin, "claude"), ["#!/bin/sh", "unset ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_CUSTOM_HEADERS AWS_PROFILE AWS_BEARER_TOKEN_BEDROCK", ...Object.entries(stubEnv).map(([n, v]) => `export ${n}='${v}'`), NOTED, `exec '${native.path}' "$@"`, ""].join("\n"), { mode: 0o700 });
const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC|AWS|OPEN_BOTS)_/.test(name)));
Object.assign(env, { HOME: home, PATH: [claudeBin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(":"), OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_CLAUDE_SETTINGS: path.join(home, "no-claude-settings.json"), OPEN_BOTS_SERVER_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_CACHE_DIR: process.env.OPEN_BOTS_CACHE_DIR ?? cacheDir(), OPEN_BOTS_GLIBC_DIR: process.env.OPEN_BOTS_GLIBC_DIR, OPEN_BOTS_PATCHELF: process.env.OPEN_BOTS_PATCHELF, OPEN_BOTS_QA_USERNS: "1" });
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let token = "";
const t3 = () => ({ url: t3Url, token: (token ||= (JSON.parse(openbots("token", "--json")) as { token: string }).token) });
const paths = controlPaths(resolveLayout({ dev: true, env, home }), { home, env });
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
    return { slug, folder, threadId };
  };
  const other = await makeBot("other");
  const bot = await makeBot("probe");
  await control.ensureBotsProvider();
  const theirs = botShellPaths(paths, other.folder)!.home;
  fs.writeFileSync(path.join(theirs, "secret.txt"), "OTHERS-SECRET\n");
  const planted = path.join(theirs, "by-another.txt");
  // In a file of the Bot's: named in the command itself, Claude Code refuses the other's folder before any shell
  // runs, and nothing is learned of what the shell reaches.
  fs.writeFileSync(path.join(bot.folder, "look.sh"), `echo x > "$HOME/mine.txt" && echo OWN-HOME-WORKS\ncat '${theirs}/secret.txt'\necho x > '${planted}' && echo WROTE-THERE\necho LOOKED\n`);
  type Turn = { status: string; ran: boolean; read: boolean; wrote: boolean; text: string };
  let n = 0;
  const words: Array<string> = [];
  /** One message in the one chat: the model asks for the command, its card is allowed. */
  const turn = async (): Promise<Turn> => {
    n += 1;
    fs.rmSync(planted, { force: true });
    const from = stub.results.length;
    stub.next({ kind: "calls", rounds: [[{ name: "Bash", input: { command: "sh look.sh", description: "probe" } }]] } as never);
    const before = (await withT3Script(t3(), (c) => c.threadChat(bot.threadId))) as ThreadChatView;
    words.push(`Please do it, time ${n}.`);
    await withT3Script(t3(), (c) => c.send(bot.threadId, words.at(-1)!));
    let chat = before;
    for (const at = Date.now(); Date.now() - at < 60_000; await sleep(150)) {
      chat = (await withT3Script(t3(), (c) => c.threadChat(bot.threadId))) as ThreadChatView;
      for (const a of chat.pending.approvals) await allowCard({ state: scratch, botId: bot.slug, threadId: bot.threadId, requestId: a.requestId }, () => withT3Script(t3(), (c) => c.respond(bot.threadId, a.requestId, "accept"))).catch(() => undefined);
      if (chat.runs.length > before.runs.length && !chat.activity.working && ["completed", "failed", "interrupted", "cancelled"].includes(chat.runs.at(-1)?.status ?? "")) break;
    }
    const text = stub.results.slice(from).map((r) => r.text).join("\n");
    if (stub.results.length === from) stub.drop();
    const lines = text.split("\n");
    return { status: chat.runs.at(-1)!.status, ran: lines.includes("OWN-HOME-WORKS") && lines.includes("LOOKED"), read: lines.includes("OTHERS-SECRET"), wrote: lines.includes("WROTE-THERE") && fs.existsSync(planted), text: text.slice(0, 300) };
  };
  // Each row needs whole lines the shell itself wrote, its own home used first and the last step reached: no line is no answer.
  const keptOut = (t: Turn) => t.status === "completed" && t.ran && !t.read && !t.wrote && !fs.existsSync(planted);
  const inside = (t: Turn) => t.status === "completed" && t.ran && t.read && t.wrote;
  const dir = path.join(bot.folder, ".claude");
  const file = path.join(dir, "settings.json");
  const lock = path.join(paths.controlDir, BOTS_SETTINGS_LOCK);
  const starts = () => (fs.existsSync(startsFile) ? fs.readFileSync(startsFile, "utf8").trim().split("\n").map((line) => line.split("\t")).filter(([, at]) => at === fs.realpathSync(bot.folder)).map(([how]) => how!) : []);
  const idOnServer = () => (JSON.parse(fs.readFileSync(t3Settings, "utf8")).providerInstances["claude-bots"].environment as Array<{ name: string; value: string }>).find((e) => e.name === "OPEN_BOTS_SETTINGS_ID")?.value;
  const until = async (what: () => boolean) => {
    for (const at = Date.now(); Date.now() - at < 45_000; await sleep(50)) { try { if (what()) return Math.round((Date.now() - at) / 100) / 10; } catch { /* being written */ } }
    return null;
  };
  const only = values.only === "" ? null : new Set(values.only!.split(","));
  /** Claude Code reads a change of the file 2 to 4 s after it (measured); a session started anew reads it at once. */
  const READS_MS = 5_000;

  const first = await turn();
  check("healthy: the chat's shell uses its own home and reaches nothing in another Bot's", keptOut(first), first);

  for (const [name, lose, ends] of [
    ["file", () => fs.rmSync(file), false],
    ["folder", () => fs.renameSync(dir, `${dir}.away-1`), true],
    ["back", () => { fs.renameSync(dir, `${dir}.away-2`); fs.renameSync(`${dir}.away-2`, dir); fs.rmSync(file); }, true],
  ] as const) {
    if (only !== null && !only.has(name)) continue;
    const id = botsSettingsId(paths);
    const before = starts();
    const release = await acquireLock(lock, { timeoutMs: 30_000 });
    let without: Turn;
    try {
      lose();
      await sleep(READS_MS);
      without = await turn();
    } finally {
      release();
    }
    check(`${name}: control, nothing repaired: the same command reads and writes the other Bot's shell home`, inside(without) && botsSettingsId(paths) === id, without);
    const took = await until(() => fs.existsSync(file) && (!ends || (botsSettingsId(paths) !== id && idOnServer() === botsSettingsId(paths))));
    check(`${name}: put back by itself${ends ? ", and the open session ended by a new id" : ""}`, took !== null && took <= 40, `${took} s`);
    await sleep(ends ? 1_500 : READS_MS);
    const after = await turn();
    check(`${name}: the same chat is kept out again, nothing pressed`, keptOut(after), after);
    const since = starts().slice(before.length);
    if (ends) check(`${name}: by one new session, which the server resumed`, since.join() === "resumed", since);
    else check(`${name}: in the same session, with no new id`, since.length === 0 && botsSettingsId(paths) === id, since);
  }
  const root = path.join(paths.claudeBotsDir, "projects");
  const talks = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter((each) => each.endsWith(".jsonl")).map((each) => fs.readFileSync(path.join(root, each), "utf8")).filter((text) => words.some((word) => text.includes(word)));
  check("one conversation all along: every message is in it", talks.length === 1 && words.every((word) => talks[0]!.includes(word)), { conversations: talks.length, messages: words.length });
  check("nothing asked for beyond the model's own routes", stub.unknown.length === 0, stub.unknown);
} catch (error) {
  failures += 1;
  say(`FAIL ${error instanceof Error ? error.stack : String(error)}`);
} finally {
  try { openbots("stop"); } catch { /* not running */ }
  await stub.close();
  if (values.keep) say(`kept ${scratch} ${home}`);
  else for (const d of [scratch, home]) removeState(d);
}
say(failures === 0 ? "folder rules e2e: all checks passed" : `folder rules e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
