#!/usr/bin/env node
// What is still running after OpenBots' chat server went, where the server puts each agent in a systemd
// scope of its own (Linux with a user systemd): real Claude Code and Codex against local stub models
// (no sign-in, no model call) and the fake agent, each in the middle of a command, on a private
// throwaway stack. It runs on a throwaway GitHub runner only (.github/workflows/always-on.yml).
//
//   node scripts/qa/agent-scopes-e2e.ts [--rounds stop,open-crash-stop] [--t3-port 4931 --control-port 4932]
//
// Each round starts one chat per agent and waits until its command runs, then:
//   stop          `openbots stop`
//   restart       `openbots restart`
//   server        the server alone is killed (SIGKILL); its supervisor starts the next one
//   crash-stop    supervisor and server are killed; then `openbots stop`
//   crash-start   the same; then `openbots start`
//   open-…        the same five where the person made the sandbox optional and its tools are missing, so
//                 Claude's commands run in none (Codex Bots don't run then)
// and follows every process of the server's until it is gone. Nothing may be left, with one known limit, said as
// "KNOWN" and never as a pass: in the two open-crash rounds a command, which no sandbox ends with its agent, outlives
// the killed server and `openbots stop`, and so does the holder beside it. The next start must clear them. `--without-systemd` tries the script itself on a
// computer without a user systemd: no scopes there, so nothing is said about them.
import "../lib/privateHome.mjs";

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { execCall, findNativeCodex, startResponsesStub } from "../lib/codexOffline.mjs";
import { findNativeClaude, nativeClaudeBin } from "../lib/nativeClaude.mjs";
import { ownFolder, ownProcess, reapOwnProcesses, signalEach } from "../lib/ownProcesses.mjs";
import { seedSandboxTools } from "../lib/privateStack.mjs";
import { stubEnvironment } from "./fixtures/claude-stub-cli.mjs";
import { startClaudeStubModel } from "./fixtures/claude-stub-model.mjs";
import { scrub } from "./e2e-artifacts.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ROUNDS = ["stop", "restart", "server", "crash-stop", "crash-start", "open-stop", "open-restart", "open-server", "open-crash-stop", "open-crash-start"] as const;
const { values } = parseArgs({
  options: {
    rounds: { type: "string", default: ROUNDS.join(",") },
    "t3-port": { type: "string", default: "4931" },
    "control-port": { type: "string", default: "4932" },
    "without-systemd": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
const scopesOff = values["without-systemd"]!;
if (!scopesOff && process.env.GITHUB_ACTIONS !== "true") {
  console.error("agent-scopes-e2e: refusing: it uses this computer's own user systemd, so it runs only on a throwaway GitHub runner");
  process.exit(2);
}
if (scopesOff) delete process.env.XDG_RUNTIME_DIR;
for (const port of [values["t3-port"], values["control-port"]]) if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's`);

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 1500)})` : ""}`);
};
const known: Array<string> = [];
/** What is not right and is left as it is: said, and counted apart from the checks. */
const limit = (name: string, detail: unknown) => {
  known.push(name);
  say(`KNOWN ${name}  (${JSON.stringify(detail)})`);
};
/** What a launcher command said, its one-time links masked: the log of a run is public. */
const told = (text: string) => say(scrub(text).trim().split("\n").map((line) => `      ${line}`).join("\n"));
const until = async <T>(what: string, look: () => Promise<T | null | false> | T | null | false, ms = 60_000): Promise<T> => {
  for (const at = Date.now(); Date.now() - at < ms; await sleep(250)) {
    const found = await look();
    if (found) return found as T;
  }
  throw new Error(`waited ${ms / 1000} s for ${what}`);
};

const claude = findNativeClaude(undefined) as { path?: string; version?: string; error?: string };
const codex = findNativeCodex({}) as { bin: string; version: string } | null;
if (!claude.path || codex === null) {
  say(`SKIP no native Claude Code and Codex here (${claude.error ?? "no Codex"})`);
  process.exit(2);
}

// ---- the stub models: each turn asks for one command -------------------------------------------
/** A command that stays, and carries its name in its arguments wherever it ends up. */
const stays = (mark: string) => `perl -e 'select(undef, undef, undef, 1800)' ${mark}`;
const claudeModel = await startClaudeStubModel();
type Body = { input?: ReadonlyArray<Record<string, unknown>> };
const codexModel = await startResponsesStub({
  turns: Array.from({ length: 400 }, () => (body: Body) => {
    const said = JSON.stringify((body.input ?? []).filter((item) => item.type === "message" && item.role === "user"));
    const mark = [...said.matchAll(/CMD-codex-\w+/g)].at(-1)?.[0];
    const asked = (body.input ?? []).some((item) => item.call_id === `call_${mark}` && /output$/.test(String(item.type)));
    return mark === undefined || asked ? [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] }] : [execCall(`call_${mark}`, stays(mark), { yield_time_ms: 30_000 })];
  }),
});

// ---- a private launcher and server ---------------------------------------------------------------
const scratch = ownFolder(path.join(fs.realpathSync(os.tmpdir()), "obsc-"));
fs.chmodSync(scratch, 0o700);
seedSandboxTools(scratch);
const codexHome = path.join(scratch, "codex-bots");
fs.mkdirSync(codexHome, { mode: 0o700 });
fs.writeFileSync(path.join(codexHome, "config.toml"), `model_provider = "stub"\n\n[model_providers.stub]\nname = "stub"\nbase_url = "http://127.0.0.1:${codexModel.port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`, { mode: 0o600 });
const codexBin = path.join(scratch, "codex-bin");
fs.mkdirSync(codexBin, { mode: 0o700 });
fs.symlinkSync(codex.bin, path.join(codexBin, "codex"));
const STUB_ENV: Record<string, string> = { ...stubEnvironment(claudeModel.url), ANTHROPIC_API_KEY: "sk-ant-agent-scopes-e2e-not-a-key" };
const claudeBin = nativeClaudeBin(claude.path, path.join(scratch, "claude-bin"), process.env.PATH ?? "");
const env: Record<string, string | undefined> = {
  ...process.env,
  ...STUB_ENV,
  PATH: [claudeBin, codexBin, process.env.PATH ?? ""].join(path.delimiter),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_CLAUDE_SETTINGS: path.join(scratch, "no-owner-claude-settings.json"),
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
};
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "CODEX_HOME"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const UP = ["--no-web", "--with-claude", "--with-codex", "--port", values["t3-port"]!, "--control-port", values["control-port"]!];
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let access: { url: string; token: string } | null = null;
const t3 = () => (access ??= { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...["providers:manage", "orchestration:operate", "orchestration:read", "filesystem:read", "filesystem:write"].flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
const readJson = (file: string) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

// ---- what runs --------------------------------------------------------------------------------------
type Proc = { pid: number; start: string; kind: string; unit: string; marked: boolean; what: string };
const read = (pid: number, name: string) => {
  try {
    return fs.readFileSync(`/proc/${pid}/${name}`, "utf8");
  } catch {
    return "";
  }
};
/** In every command's name: this run's alone. */
const NONCE = `n${process.pid}x${Date.now().toString(36)}`;
const HOLDER = "sleep\0" + "2147483647\0";
/**
 * Every process in one of the server's agent scopes, or that carries a mark this stack's supervisors gave
 * their server, or that is a command of this run; the server itself left out.
 */
function agents(marks: ReadonlySet<string>): Array<Proc> {
  const found: Array<Proc> = [];
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    const stat = read(pid, "stat");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    if (stat === "" || fields[0] === "Z" || fields[0] === "X") continue;
    const cgroup = read(pid, "cgroup");
    const unit = /\/app-t3code-agents[^/\n]*\.slice\/([^\n]+)/.exec(cgroup)?.[1]?.replace(/^.*\.slice\//, "") ?? "";
    const mark = /(?:^|\0)OPEN_BOTS_SERVER_MARK=([^\0]*)/.exec(read(pid, "environ"))?.[1];
    const marked = mark !== undefined && marks.has(mark);
    const args = read(pid, "cmdline");
    const words = args.split("\0").slice(0, -1);
    // A sandbox may clear the environment: a command is known by this run's own name in it as well.
    if ((unit === "" && !marked && !args.includes(NONCE)) || (words.includes("serve") && words.includes("--base-dir"))) continue;
    const program = path.basename(words[0] ?? "");
    const kind = args === HOLDER ? "holder" : program === "perl" && /CMD-/.test(args) ? "command" : /^(claude|codex)$/.test(program) || /fake-agent/.test(args) ? "agent" : /CMD-/.test(args) ? "command's shell or sandbox" : "other";
    found.push({ pid, start: fields[19]!, kind, unit, marked, what: words.join(" ").replaceAll(scratch, "<state>").replaceAll(repo, "<repo>").replace(/\s+/g, " ").replace(/^\/\S*\/node /, "node ").slice(0, 110) });
  }
  return found;
}
/** The marks of the supervisors so far: a stop removes their file once nothing of theirs is left. */
const marks = new Set<string>();
/** A command of a Bot's, or the shell it runs in. */
const ofCommand = (each: Proc) => each.kind === "command" || each.kind === "command's shell or sandbox";
const noteMarks = () => {
  for (const mark of (readJson(path.join(scratch, "run", "server-marks.json")) ?? []) as Array<string>) marks.add(mark);
};
const count = (list: ReadonlyArray<Proc>) => {
  const kinds: Record<string, number> = {};
  for (const each of list) kinds[each.kind] = (kinds[each.kind] ?? 0) + 1;
  return kinds;
};
const print = (label: string, list: ReadonlyArray<Proc>) => {
  say(`      ${label}: ${JSON.stringify(count(list))}`);
  for (const each of list) say(`        ${each.pid} ${each.kind}${each.marked ? "" : " UNMARKED"} [${each.unit || "no scope"}] ${each.what}`);
};
/** Follows `before` for `ms` (or until all is gone): says when each kind went, and gives what is left of them. */
async function follow(label: string, before: ReadonlyArray<Proc>, ms: number): Promise<Array<Proc>> {
  const from = Date.now();
  const gone = new Map<Proc, number>();
  let left = [...before];
  while (left.length > 0 && Date.now() - from < ms) {
    const now = new Set(agents(marks).map((each) => `${each.pid}:${each.start}`));
    for (const each of left) if (!now.has(`${each.pid}:${each.start}`)) gone.set(each, Date.now() - from);
    left = left.filter((each) => !gone.has(each));
    await sleep(100);
  }
  const latest: Record<string, string> = {};
  for (const kind of new Set(before.map((each) => each.kind))) {
    const of = before.filter((each) => each.kind === kind);
    const stayed = of.filter((each) => !gone.has(each)).length;
    latest[kind] = stayed > 0 ? `${stayed} of ${of.length} STILL THERE after ${ms / 1000} s` : `all ${of.length} gone by ${(Math.max(...of.map((each) => gone.get(each)!)) / 1000).toFixed(1)} s`;
  }
  say(`      ${label}: ${JSON.stringify(latest)}`);
  if (left.length > 0) print(`${label}, left`, left);
  return left;
}

const state = () => readJson(path.join(scratch, "run", "state.json")) as { t3Pid?: number; supervisorPid?: number } | null;
/** SIGKILL to a process of this stack's own, by the pid its state names. */
const killed = (pid: number | undefined) => {
  const seen = pid === undefined ? null : ownProcess(scratch, pid);
  return seen !== null && signalEach([seen], "SIGKILL").length === 1;
};

try {
  say(`Claude Code ${claude.version}, Codex ${codex.version}; ${spawnSync("systemctl", ["--version"], { encoding: "utf8" }).stdout?.split("\n")[0]}; state ${scratch}`);
  openbots("start", ...UP);
  noteMarks();
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  const settingsFile = path.join(ensured.value.configDir, "settings.json");
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { env?: Record<string, string> };
  settings.env = { ...(settings.env ?? {}), ...STUB_ENV };
  fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  const info = await control.ensureBotsProvider();
  if (!info.ok) throw new Error(`ensure: ${info.error}`);
  const environment = [...info.value.providerEnvironment, ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))];
  await withT3Script(t3(), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(info.value.configDir, environment, true)));
  await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts"), "--resume"] }));
  const instances = () => (readJson(path.join(scratch, "t3home", "userdata", "settings.json"))?.providerInstances ?? {}) as Record<string, unknown>;
  await until("the codex-bots instance", () => instances()["codex-bots"] !== undefined, 120_000);

  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const makeBot = async (slug: string, model: { instanceId: string; model: string }) => {
    const made = await control.createBotFolder(slug);
    if (!made.ok) throw new Error(made.error);
    const folder = made.value.path;
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name: slug, description: "QA Bot made by script.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa agent-scopes-e2e" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: slug }));
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", botJson));
    const homeThreadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: slug, model, runtimeMode: "approval-required" }));
    const saved = await control.putBotState(slug, { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId, spec: spec as never, model, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } } as never, { create: true });
    if (!saved.ok) throw new Error(`${slug}: ${saved.error}`);
    return { slug, projectId, model };
  };
  // Two Bots, and never two sandboxes starting at once (`busy`): Claude Code 2.1.352 makes empty files for its sandbox
  // to mount over, in the Bot's folder and in the temp folder all Bots share, and takes them away after a command.
  // Another Claude that saw one a moment before then fails: "bwrap: Can't find source path …".
  const claudeBot = await makeBot("claude-one", { instanceId: "claude-bots", model: "claude-haiku-4-5" });
  const looseBot = await makeBot("claude-two", { instanceId: "claude-bots", model: "claude-haiku-4-5" });
  const codexBot = await makeBot("codex-one", { instanceId: "codex-bots", model: "gpt-5.5" });
  const fakeBot = await makeBot("fake-one", { instanceId: "fake", model: "default" });
  await control.ensureBotsProvider();
  const gate = async (input: Parameters<typeof control.codexApprovalCheck>[0]) => {
    const result = await control.codexApprovalCheck(input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  /** Set once the sandbox is optional and missing: Claude's commands then run in none. */
  let bare = false;
  const withoutSandbox = async () => {
    const token = fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim();
    const saved = await fetch(`http://127.0.0.1:${values["control-port"]}/v1/bots-provider/options`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ sandbox: "optional" }) });
    if (saved.status !== 200) throw new Error(`the sandbox could not be made optional: ${saved.status}`);
    for (const name of ["bwrap", "socat"]) fs.rmSync(path.join(scratch, "tools", "bin", name), { force: true });
    openbots("restart", ...UP);
    noteMarks();
    access = null;
    // The launcher's first look at the instance (5 s after its start) may rewrite it, which ends a turn under way.
    await sleep(8_000);
    bare = true;
  };

  /** Starts one chat per agent, each in the middle of a command it was allowed; gives what then runs. */
  const busy = async (round: string): Promise<Array<Proc>> => {
    const tag = `${round.replace(/\W/g, "")}${NONCE}`;
    const open = async (bot: typeof claudeBot, text: string) => {
      const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId: bot.projectId, title: text.slice(0, 40), model: bot.model, runtimeMode: "approval-required" }));
      await withT3Script(t3(), (client) => client.send(threadId, text));
      return { threadId, text };
    };
    // `loose`: put out of the shell's reach by the command itself. (Claude's own background commands are off for Bots.)
    const calls = { front: { command: stays(`CMD-claude-front-${tag}`), description: "Stay", timeout: 600_000 }, loose: { command: `setsid ${stays(`CMD-claude-loose-${tag}`)} >/dev/null 2>&1 & sleep 1; ${stays(`CMD-claude-beside-${tag}`)}`, description: "Stay", timeout: 600_000 } };
    for (const [name, input] of Object.entries(calls)) claudeModel.next({ kind: "calls", tag: `please-${name}-${tag}`, rounds: [[{ name: "Bash", input }]] });
    const chats: Array<{ threadId: string; text: string }> = [];
    const answered = new Set<string>();
    let seen: Array<Proc> = [];
    let last: Array<unknown> = [];
    /** Answers the chats' cards until each of these commands runs. */
    const run = async (...names: Array<string>) => {
      const wanted = names.map((name) => `CMD-${name}-${tag}`);
      const before = claudeModel.results.length;
      await until(names.join(" and "), async () => {
        last = [];
        for (const { threadId } of chats) {
          const chat = (await withT3Script(t3(), (client) => client.threadChat(threadId))) as ThreadChatView;
          last.push({ run: chat.runs.at(-1)?.status, pending: chat.pending.approvals.length, items: chat.items.map((item) => (item.kind === "error" ? item.message : item.kind)).slice(-4) });
          for (const approval of chat.pending.approvals) {
            if (answered.has(approval.requestId)) continue;
            answered.add(approval.requestId);
            await withT3Script({ ...t3(), codexApprovalCheck: gate as never }, (client) => client.respond(threadId, approval.requestId, "accept")).catch((error: unknown) => {
              if (!/is resolved/.test(String(error))) say(`      the answer to a card: ${String(error).slice(0, 300)}`);
            });
          }
        }
        seen = agents(marks);
        // These commands stay: one that has a result didn't run.
        const ended = claudeModel.results[before];
        if (ended !== undefined) throw new Error(`${names[0]} ended at once: ${ended.text.slice(0, 300)}`);
        return wanted.every((mark) => seen.some((each) => each.kind === "command" && each.what.includes(mark)));
      });
    };
    try {
      chats.push(await open(claudeBot, `please-front-${tag}`));
      await run("claude-front");
      chats.push(await open(looseBot, `please-loose-${tag}`));
      await run("claude-loose", "claude-beside");
      chats.push(await open(fakeBot, '/script {"steps":[{"say":"working"},{"wait":1500000}]}'));
      if (!bare) {
        chats.push(await open(codexBot, `Run CMD-codex-${tag}`));
        await run("codex");
      }
      await until("the fake agent", () => (seen = agents(marks)).some((each) => each.kind === "agent" && /fake-agent/.test(each.what)));
    } catch (error) {
      print("seen", seen);
      say(`      chats: ${JSON.stringify(last)}; the model's results: ${JSON.stringify(claudeModel.results.slice(-3))}`);
      throw error;
    }
    return seen;
  };

  for (const name of values.rounds!.split(",")) {
    say(`\n== ${name}`);
    const round = name.replace(/^open-/, "");
    if (round !== name && !bare) await withoutSandbox();
    const before = await busy(name);
    noteMarks();
    print("running", before);
    if (bare) check(`${name}: (witness) no command runs in a sandbox`, !before.some((each) => /^(\S*\/)?bwrap /.test(each.what)));
    if (!scopesOff) check(`${name}: every agent runs in a scope of the server's, with a holder beside it`, before.filter((each) => each.kind === "agent").every((each) => each.unit !== "") && before.some((each) => each.kind === "holder"));
    const from = Date.now();
    let left: Array<Proc> = [];
    if (round === "stop" || round === "restart") {
      told(openbots(round, ...(round === "restart" ? UP : [])));
      say(`      openbots ${round} took ${((Date.now() - from) / 1000).toFixed(1)} s`);
      left = await follow(`after ${round}`, before, 15_000);
    } else if (round === "server") {
      const pid = state()?.t3Pid;
      check(`${name}: the server is killed`, killed(pid), pid);
      const early = await follow("the first second", before, 1_000);
      await until("the next server", async () => state()?.t3Pid !== pid && (await fetch(`${t3Url}/.well-known/t3/environment`).then((response) => response.ok, () => false)), 60_000);
      say(`      the next server answers ${((Date.now() - from) / 1000).toFixed(1)} s after the kill`);
      left = await follow("once the next server is up", early, 20_000);
    } else {
      const now = state();
      check(`${name}: the supervisor and the server are killed`, killed(now?.supervisorPid) && (killed(now?.t3Pid) || ownProcess(scratch, now!.t3Pid!) === null), now);
      const early = await follow("with nothing of OpenBots running", before, 20_000);
      if (bare) {
        check(`${name}: no agent outlives a killed server by 20 s`, early.every((each) => each.kind === "holder" || ofCommand(each)), count(early));
        if (early.some(ofCommand)) limit(`${name}: a command outlives a killed server when no sandbox ends it`, count(early.filter(ofCommand)));
      } else check(`${name}: no agent and no command outlives a killed server by 20 s`, early.every((each) => each.kind === "holder"), count(early));
      const args = round === "crash-stop" ? ["stop"] : ["start", ...UP];
      told(openbots(...args));
      left = await follow(`after openbots ${args[0]}`, early, 10_000);
    }
    if (bare && round === "crash-stop" && left.some(ofCommand)) {
      const live = new Set(left.filter(ofCommand).map((each) => each.unit));
      limit(`${name}: openbots stop leaves those commands, and the next start has to clear them`, count(left));
      check(`${name}: nothing else is left but the holder beside a live command (by design: one is ended only when alone in its scope)`, left.every((each) => ofCommand(each) || (each.kind === "holder" && live.has(each.unit))), count(left));
    } else {
      check(`${name}: no agent and no command is left`, left.every((each) => each.kind === "holder"), count(left));
      check(`${name}: nothing is left`, left.length === 0, count(left));
    }
    if (state()?.t3Pid === undefined || round === "stop" || round === "crash-stop") {
      openbots("start", ...UP);
      if (left.length > 0) check(`${name}: the next start clears what was left`, (await follow("after the next start", left, 15_000)).length === 0);
    }
    noteMarks();
    access = null;
  }
} catch (error) {
  failures += 1;
  say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  const log = path.join(scratch, "logs", "server.log");
  if (fs.existsSync(log)) say(fs.readFileSync(log, "utf8").split("\n").filter((line) => /WARN|ERROR|scope/i.test(line) && !/token|pair/i.test(line)).slice(-30).join("\n"));
} finally {
  try {
    openbots("stop");
  } catch {
    // not running
  }
  // A round that failed left commands of this run: they end with it.
  reapOwnProcesses(scratch, { signal: "SIGKILL", sandboxes: true });
  await claudeModel.close();
  await codexModel.close();
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
const limits = known.length === 0 ? "" : `; ${known.length} known limit${known.length === 1 ? "" : "s"}, not passed: ${known.join("; ")}`;
say(`agent scopes e2e: ${failures === 0 ? "all checks passed" : `${failures} failed`}${limits}`);
process.exit(failures === 0 ? 0 : 1);
