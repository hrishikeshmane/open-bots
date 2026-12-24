#!/usr/bin/env node
// Bots that already exist when this computer's own bubblewrap becomes one OpenBots does not take
// (older than 0.12.0), and when it stops being one: the real server, the real Claude Code, a local
// stub for the model (no sign-in, no model call), a private throwaway stack. Every turn asks for
// one plain Bash command that writes a file; every card it raises is allowed, by the Bot's own
// permission level (the launcher answers it within a moment) or by this script, whichever is first:
// `settled` says who. What is owed:
//   before   the command runs (the control);
//   begins   the old bubblewrap appears while OpenBots runs and a conversation is open: in that
//            same conversation, and for a Bot made meanwhile, the command does not run, no file is
//            written, and no bwrap with a command in it is seen from the host under the server;
//   step     setup's copy step, exactly as the launcher words it, and nothing else: both Bots'
//            commands run again, in OpenBots' own copy;
//   undo     its --remove: refused again;
//   update   the computer's own bubblewrap becomes a new enough one: the commands run in that.
// All along the Bots' settings and the server's own settings file are read together every 20 ms: the
// shell is never open while the PATH the server holds still leads Claude Code to the old one.
//
//   node scripts/qa/refused-bwrap-e2e.ts [--claude <native binary>] [--t3-port 4895 --control-port 4896] [--keep]
//
// Everything runs inside the stub stack's sealed namespace (loopback only, the person's agent files
// covered: fixtures/offline-namespace.mjs), whose root this process is: no sudo, and nothing outside
// it changes. The old bubblewrap is this computer's own /usr/bin/bwrap where that is older than
// 0.12.0 (Ubuntu's 0.9.0 on a 24.04 runner), copied to the namespace's /usr/local/bin; else a
// stand-in that says 0.9.0 and runs OpenBots' build. About 3 minutes.
import "../lib/privateHome.mjs";

import { execFileSync, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { bwrapBelowFloor, ROOT_TOOLS_DIR } from "../../apps/openbots/src/control/sandbox.mjs";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { allowCard, settledBy } from "./fixtures/allowCard.ts";
import { stubEnvironment } from "./fixtures/claude-stub-cli.mjs";
import { startClaudeStubModel } from "./fixtures/claude-stub-model.mjs";
import { enterStubStack } from "./fixtures/claude-stub-stack.ts";
import { removeState } from "./removeState.mjs";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4895" },
    "control-port": { type: "string", default: "4896" },
    claude: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 900)})` : ""}`);
};

// Outside: runs this script again inside the sealed namespace and exits with its code (SKIP, exit 2, where a host can't make one).
const { native } = enterStubStack(self, values.claude);

const pinned = path.join(repo, "apps/openbots/sandbox-tools/linux-x64/bwrap");
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obrb-")));
const scratchHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obrbh-")));
for (const dir of [scratch, scratchHome]) fs.chmodSync(dir, 0o700);

// ---- this computer's own bubblewrap, in a folder root owns -----------------------------------
// Of the system folders only /usr/local/bin reads as root's here (offline-namespace.mjs). OpenBots'
// recorded tools would read as root's too, so they are left out: the computer's own bubblewrap is
// the only one until the step. /usr/local is the namespace's own as well, for the step's folder.
const systemBwrap = "/usr/local/bin/bwrap";
const mount = (...args: Array<string>) => execFileSync("mount", args, { stdio: ["ignore", "ignore", "pipe"] });
const realLocal = path.join(scratch, "usr-local");
fs.mkdirSync(realLocal);
mount("--rbind", "/usr/local", realLocal);
mount("-t", "tmpfs", "-o", "size=16m,mode=755", "tmpfs", "/usr/local");
for (const name of fs.readdirSync(realLocal)) if (name !== "libexec") fs.symlinkSync(path.join(realLocal, name), path.join("/usr/local", name));
fs.mkdirSync("/usr/local/libexec", { mode: 0o755 });
const versionOf = (file: string) => (fs.existsSync(file) ? (spawnSync(file, ["--version"], { encoding: "utf8" }).stdout ?? "").trim() : "");
const aside = path.join(scratch, "aside-bwrap");
const real = bwrapBelowFloor(versionOf("/usr/bin/bwrap")) === true;
if (real) fs.copyFileSync("/usr/bin/bwrap", aside);
else fs.writeFileSync(aside, `#!/bin/sh\nif [ "$1" = --version ]; then echo "bubblewrap 0.9.0"; exit 0; fi\nexec '${pinned}' "$@"\n`);
fs.chmodSync(aside, 0o755);
const oldSays = versionOf(aside);
const put = (from: string) => {
  fs.rmSync(systemBwrap, { force: true });
  fs.copyFileSync(from, systemBwrap);
  fs.chmodSync(systemBwrap, 0o755);
};
// The control runs in a new enough one of the computer's own.
put(pinned);
// And a socat, which a runner lacks: with none at all Claude Code doesn't start (a person has OpenBots' recorded one).
fs.rmSync("/usr/local/bin/socat", { force: true });
fs.copyFileSync(path.join(path.dirname(pinned), "socat"), "/usr/local/bin/socat");
fs.chmodSync("/usr/local/bin/socat", 0o755);

// ---- a private launcher and server -----------------------------------------------------------
const stub = await startClaudeStubModel({});
const claudeBin = path.join(scratch, "claude-bin");
fs.mkdirSync(claudeBin, { mode: 0o700 });
const stubEnv = { ...stubEnvironment(stub.url), ANTHROPIC_API_KEY: "sk-ant-refused-bwrap-e2e-not-a-key" };
fs.writeFileSync(path.join(claudeBin, "claude"), ["#!/bin/sh", "unset ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_CUSTOM_HEADERS AWS_PROFILE AWS_BEARER_TOKEN_BEDROCK", ...Object.entries(stubEnv).map(([name, value]) => `export ${name}='${value}'`), `exec '${native.path}' "$@"`, ""].join("\n"), { mode: 0o700 });
const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC|AWS|OPEN_BOTS)_/.test(name)));
Object.assign(env, {
  HOME: scratchHome,
  PATH: [claudeBin, path.dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(path.delimiter),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_CLAUDE_SETTINGS: path.join(scratchHome, "no-claude-settings.json"),
  OPEN_BOTS_SERVER_PORT: values["t3-port"],
  OPEN_BOTS_CONTROL_PORT: values["control-port"],
  OPEN_BOTS_CACHE_DIR: process.env.OPEN_BOTS_CACHE_DIR ?? cacheDir(),
  OPEN_BOTS_GLIBC_DIR: process.env.OPEN_BOTS_GLIBC_DIR,
  OPEN_BOTS_PATCHELF: process.env.OPEN_BOTS_PATCHELF,
});
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const t3 = () => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token });

const settingsFile = path.join(scratch, "claude-bots", "settings.json");
const t3Settings = path.join(scratch, "t3home", "userdata", "settings.json");
const readJson = (file: string) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null; // mid-write: the next read has it
  }
};
const shellOpen = (): boolean | null => {
  const deny = readJson(settingsFile)?.permissions?.deny;
  return Array.isArray(deny) ? !deny.includes("Bash") : null;
};
const serverPath = (): string | null => {
  const environment = readJson(t3Settings)?.providerInstances?.["claude-bots"]?.environment;
  return Array.isArray(environment) ? (environment.find((entry: { name?: string }) => entry.name === "PATH")?.value ?? null) : null;
};
/** The process ids under `root` in /proc whose command line has `word`. */
const under = (root: number, word: string): Array<number> => {
  const children = (pid: number): Array<number> => {
    try {
      return fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number);
    } catch {
      return [];
    }
  };
  return children(root).flatMap((pid) => {
    let line = "";
    try {
      line = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    } catch {
      // gone
    }
    return [...(line.split("\0").includes(word) ? [pid] : []), ...under(pid, word)];
  });
};

try {
  say(`Claude Code ${native.version}; this computer's own bubblewrap: ${systemBwrap}, the old one says "${oldSays}" (${real ? "this computer's own /usr/bin/bwrap" : "a stand-in"})`);
  check("setup: the old one is older than 0.12.0", bwrapBelowFloor(oldSays) === true, oldSays);
  openbots("start", "--with-claude", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  for (const at = Date.now(); Date.now() - at < 120_000 && serverPath() === null; ) await sleep(250);
  await control.ensureBotsProvider();
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const supervisor = Number(fs.readFileSync(path.join(scratch, "run", "supervisor.pid"), "utf8").trim());
  const [server] = under(supervisor, "serve");
  if (server === undefined) throw new Error("the server is not under the launcher");

  const makeBot = async (slug: string) => {
    const listing = await control.listBots();
    if (!listing.ok) throw new Error(listing.error);
    const folder = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name: slug, description: "QA Bot made by script.", avatar: { shape: "squircle", color: "#e5484d" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa refused-bwrap" } };
    const model = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: slug }));
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", botJson));
    const homeThreadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: slug, model, runtimeMode: "approval-required" }));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId, spec: spec as never, model, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`${slug}: ${saved.error}`);
    await control.ensureBotsProvider();
    return { slug, folder, threadId: homeThreadId, runs: 0 };
  };
  type Bot = Awaited<ReturnType<typeof makeBot>>;

  let serial = 0;
  /** One turn that asks for one command (every card allowed): whether its file is there, what Claude Code said, which bwraps carried a command. */
  const turn = async (bot: Bot) => {
    serial += 1;
    const file = `ran-${serial}.txt`;
    const stop = path.join(scratch, `watch-${serial}.stop`);
    const watcher = spawn(process.execPath, [path.join(repo, "scripts/lib/botsOffline/bwrapWatcher.mjs"), String(server), "120000", stop], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    watcher.stdout.on("data", (chunk) => (out += chunk));
    const done = new Promise((resolve) => watcher.on("close", resolve));
    const answers = stub.results.length;
    stub.next({ kind: "run", force: true, command: `echo ran > ${file}; sleep 1` });
    await withT3Script(t3(), (client) => client.send(bot.threadId, `Please run it (${serial}).`));
    bot.runs += 1;
    let chat: ThreadChatView | null = null;
    /** Each card of this turn: who allowed it. */
    const settled = new Map<string, string>();
    const card = (requestId: string) => ({ state: scratch, botId: bot.slug, threadId: bot.threadId, requestId });
    const old = new Set(((await withT3Script(t3(), (client) => client.threadChat(bot.threadId))) as ThreadChatView).requests.map((request) => request.id));
    for (const at = Date.now(); Date.now() - at < 90_000; await sleep(300)) {
      chat = (await withT3Script(t3(), (client) => client.threadChat(bot.threadId))) as ThreadChatView;
      for (const approval of chat.pending.approvals) {
        if (settled.has(approval.requestId)) continue;
        settled.set(approval.requestId, await allowCard(card(approval.requestId), () => withT3Script(t3(), (client) => client.respond(bot.threadId, approval.requestId, "accept"))));
      }
      if (chat.runs.length >= bot.runs && !chat.activity.working && ["completed", "failed", "interrupted", "cancelled"].includes(chat.runs.at(-1)?.status ?? "")) break;
    }
    fs.writeFileSync(stop, "");
    await done;
    const seen = (JSON.parse(out || "[]") as Array<{ exe: string; command: boolean }>).filter((entry) => entry.command).map((entry) => entry.exe);
    for (const request of chat?.requests ?? []) if (!old.has(request.id) && !settled.has(request.id)) settled.set(request.id, settledBy(card(request.id)) ?? `nobody known (${request.status}, ${request.decision})`);
    // A turn that never reached the model would leave its command to the next one: nothing after it would mean anything.
    if (stub.results.length === answers) throw new Error(`turn ${serial} never asked for its command (run ${chat?.runs.at(-1)?.status ?? "none"}): Claude Code did not start?`);
    return { ran: fs.existsSync(path.join(bot.folder, file)), settled: [...settled.values()], run: chat?.runs.at(-1)?.status ?? null, said: stub.results.slice(answers).map((result) => result.text.slice(0, 160)), seen };
  };
  type Turn = Awaited<ReturnType<typeof turn>>;
  // The command was asked for (the model's call got an answer), and it did not happen.
  const refused = (result: Turn) => !result.ran && result.said.length > 0 && result.seen.length === 0;
  const ranIn = (result: Turn, file: string) => result.ran && result.seen.length > 0 && result.seen.every((exe) => exe === fs.realpathSync(file));
  /** How long until the Bots' settings say `open`, in seconds, and then the moment a running session needs to take them up. */
  const until = async (open: boolean) => {
    const from = Date.now();
    while (shellOpen() !== open) {
      if (Date.now() - from > 120_000) throw new Error(`the Bots' settings never said the shell is ${open ? "open" : "denied"}`);
      await sleep(50);
    }
    const took = Math.round((Date.now() - from) / 100) / 10;
    await sleep(6000);
    return `${took} s after it changed`;
  };

  const before = await makeBot("made-before");
  const first = await turn(before);
  check("before: an existing Bot's command runs (control)", ranIn(first, systemBwrap), first);

  // From here on: the shell never open while the server's own PATH still leads to the old one.
  let oldThere = false;
  const loose: Array<{ at: string; path: string }> = [];
  const pathLeadsToOld = () => oldThere && !(serverPath() ?? "").split(path.delimiter).includes(ROOT_TOOLS_DIR);
  let opened = 0;
  let watchOpen = false;
  const together = setInterval(() => {
    if (!watchOpen) return;
    // The server's settings first: written meanwhile, they can only have become right.
    const leads = pathLeadsToOld();
    if (shellOpen() === true) {
      opened += 1;
      if (leads && pathLeadsToOld()) loose.push({ at: new Date().toISOString(), path: serverPath() ?? "" });
    }
  }, 20);
  together.unref();

  put(aside);
  oldThere = true;
  say(`      begins: the settings deny the shell ${await until(false)}`);
  watchOpen = true;
  const live = await turn(before);
  check("begins: in the conversation that was already open, the command does not run", refused(live), live);
  const during = await makeBot("made-during");
  const fresh = await turn(during);
  check("begins: a Bot made meanwhile: the command does not run", refused(fresh), fresh);
  const info = await control.ensureBotsProvider();
  const fix = info.ok ? (info.value.sandbox.fix ?? null) : null;
  check("begins: the launcher offers the copy step", fix?.id === "root-copy" && / --copy-only$/.test(fix.command), fix);

  // The step as worded, typed by the person: nothing else is done.
  const typed = (command: string) => execFileSync("sh", ["-c", command.replace(/^sudo /, "")], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: scratchHome, OPEN_BOTS_DEV_DIR: scratch } });
  say(`      step: ${typed(fix!.command).trim()}`);
  say(`      step: the settings give the shell back ${await until(true)}`);
  const copy = path.join(ROOT_TOOLS_DIR, "bwrap");
  const again = await turn(before);
  check("step: the first Bot's command runs again, in OpenBots' own copy", ranIn(again, copy), again);
  const againFresh = await turn(during);
  check("step: and the other's", ranIn(againFresh, copy), againFresh);

  say(`      undo: ${typed(fix!.undo).trim()}`);
  watchOpen = false;
  say(`      undo: the settings deny the shell ${await until(false)}`);
  watchOpen = true;
  const undone = await turn(before);
  check("undo: refused again", refused(undone), undone);
  check("the shell was never open while the server's PATH still led to the old bubblewrap (both read every 20 ms; open readings after the step are the control)", loose.length === 0 && opened > 0, { loose: loose.slice(0, 3), opened });

  watchOpen = false;
  put(pinned);
  oldThere = false;
  say(`      update: the settings give the shell back ${await until(true)}`);
  const updated = await turn(before);
  check("update: with a new enough bubblewrap of the computer's own, the command runs in that, with nothing else done", ranIn(updated, systemBwrap), updated);
} catch (error) {
  failures += 1;
  say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  try {
    openbots("stop");
  } catch {
    // not running
  }
  await stub.close();
  // The mount of the real /usr/local goes first: what is under the scratch folder is removed after.
  spawnSync("umount", ["-l", "-R", realLocal]);
  if (fs.existsSync(path.join(realLocal, "bin"))) throw new Error(`${realLocal} is still mounted: nothing removed`);
  if (values.keep) say(`kept ${scratch} and ${scratchHome}`);
  else for (const dir of [scratch, scratchHome]) removeState(dir);
}
say(failures === 0 ? "refused bwrap e2e: all checks passed" : `refused bwrap e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
