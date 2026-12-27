#!/usr/bin/env node
// A Claude chat whose first run failed before Claude saved its first prompt recovers on its own
// (formerly CP-05), end to end through REAL T3 with a STUB model (no model call, no credentials).
// A private throwaway T3 (this checkout's launcher, a scratch state dir, T3 on --t3-port, its
// control API on --control-port; never 3773/3774 or the shared 4773/4779) runs a claude-bots Bot on
// the native Claude binary, its model a local Anthropic Messages stub.
//   1. no sandbox tools on the Bot's PATH (the launcher's own, which has none until step 2; a host's
//      own bwrap and socat are hidden from it): the first turn fails at start for the sandbox, and
//      Claude saved no transcript for the session T3 recorded;
//      The pinned server starts such a turn again by itself, for ever (v0.1.18): the launcher ends
//      that after three (control/startLoops.mjs), and the chat still says why it failed;
//   2. the tools installed, the next send just goes: it replies, and the chat's earlier message
//      reaches the model, because the pinned server starts a fresh session with a context handoff
//      when the one it resumes has no conversation (T3 #37610, in every server since 0.1.15). The
//      launcher used to write an empty transcript first for this (its claude-session repair);
//      that is gone, so this script is the check that the server still recovers by itself;
//   3. the session after that resumes normally: a third turn replies on the saved transcript.
// The launcher looks at the Bots' instance 5 s after it starts and every 30 s after that, and T3 ends
// every turn of an instance it rewrites ("The provider event stream closed unexpectedly"). So no turn
// is sent while the launcher has anything left to write: each change is waited for until its log says
// it wrote it, and the instance then holds what the launcher wants. Only a host with its own bwrap and
// socat needs a PATH that isn't the launcher's (`--hide`: as such a host, anywhere): that turn goes
// right after a look, with the next one 30 s away.
//
//   node scripts/qa/claude-stale-session-e2e.ts [--t3-port 4881 --control-port 4882] [--claude <native binary>] [--hide] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { findNativeClaude, nativeClaudeBin } from "../lib/nativeClaude.mjs";
import { sandboxToolsSource, seedSandboxTools } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4881" },
    "control-port": { type: "string", default: "4882" },
    claude: { type: "string" },
    hide: { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779 the shared server)`);
}
const native = findNativeClaude(values.claude) as { path?: string; version?: string; error?: string };
if (!native.path) {
  console.log(`no native Claude here (${native.error}): nothing to check`);
  process.exit(2);
}
const SANDBOX_BINARIES = ["bwrap", "socat"];
const SYSTEM_DIRS = ["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
const isProgram = (file: string) => {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};
// Step 2 installs the tools: the launcher's own copies (a lane's, else the dev root's), else this host's.
const toolsSource = sandboxToolsSource() as string | null;
if (toolsSource === null && !SANDBOX_BINARIES.every((binary) => SYSTEM_DIRS.some((dir) => isProgram(path.join(dir, binary))))) {
  console.log("no sandbox tools to install (run `npm run openbots -- tools install`) and no system bwrap and socat: nothing to check");
  process.exit(2);
}
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
/** Why this host can't run the rest (exit 2), once found. */
let cannotRun: string | null = null;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 700)})` : ""}`);
};

// ---- the stub model: every turn replies "done" -------------------------------------------------
let requests = 0;
/** Each model request's text (the messages Claude sent), in order. */
const bodies: Array<string> = [];
const stub = http.createServer((req, res) => {
  const chunks: Array<Buffer> = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json", connection: "close" }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    requests += 1;
    try {
      bodies.push(JSON.stringify((JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages?: unknown }).messages ?? []));
    } catch {
      bodies.push("");
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "close" });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    send("message_start", { type: "message_start", message: { id: `msg_stub_${requests}`, type: "message", role: "assistant", model: "claude-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
    send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "done" } });
    send("content_block_stop", { type: "content_block_stop", index: 0 });
    send("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
    send("message_stop", { type: "message_stop" });
    res.end();
  });
});
// Every answer closes its connection: Claude must never reuse a socket the stub's keep-alive timer
// (5 s) is closing, which it reads as "Connection dropped (ECONNRESET)" and, with no retries, ends the turn.
const stubUrl = await new Promise<string>((resolve) => stub.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(stub.address() as { port: number }).port}`)));
const STUB_ENV: Record<string, string> = {
  ANTHROPIC_BASE_URL: stubUrl,
  ANTHROPIC_API_KEY: "sk-ant-stale-session-e2e-not-a-key",
  CLAUDE_CODE_USE_BEDROCK: "0",
  CLAUDE_CODE_USE_VERTEX: "0",
  CLAUDE_CODE_MAX_RETRIES: "0",
  DISABLE_TELEMETRY: "1",
  DISABLE_AUTOUPDATER: "1",
  DISABLE_ERROR_REPORTING: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
};

// ---- a private launcher and T3, without the sandbox tools at first ----------------------------
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-stale-session-e2e-")));
fs.chmodSync(scratch, 0o700);
/**
 * The launcher's PATH for the Bots, as it is. Refused unless the `claude` it finds is the native
 * binary (never a wrapper that may reach a real provider).
 */
function launcherClaudePath(value: string): string {
  const found = spawnSync("sh", ["-c", "command -v claude"], { encoding: "utf8", env: { PATH: value } }).stdout.trim();
  const real = (file: string) => {
    try {
      return fs.realpathSync(file);
    } catch {
      return null;
    }
  };
  if (found === "" || real(found) !== real(native.path!)) throw new Error(`\`claude\` on the launcher's PATH for the Bots is ${found || "missing"}, not the native ${native.path}: refusing`);
  return value;
}

const claudeBin = nativeClaudeBin(native.path, path.join(scratch, "claude-bin"), process.env.PATH ?? "");
const env: Record<string, string | undefined> = {
  ...process.env,
  ...STUB_ENV,
  PATH: `${claudeBin}${path.delimiter}${process.env.PATH ?? ""}`,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  // Never the owner's own Claude Code settings (their provider variables would join the Bots'
  // instance at the pickup's next look, and that rewrite ends a turn under way): a file that isn't there.
  OPEN_BOTS_CLAUDE_SETTINGS: path.join(scratch, "no-owner-claude-settings.json"),
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
};
delete env.OPEN_BOTS_T3_HOME;
delete env.OPEN_BOTS_SERVER_HOME;
delete env.OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
/**
 * `pathValue` without bwrap or socat: each dir that has one is replaced by a scratch dir of links to
 * everything else in it. Claude finds them on its own PATH, so a host's own are hidden this way.
 */
const withoutSandbox = (pathValue: string) => {
  const hidden: Array<string> = [];
  const dirs = pathValue.split(path.delimiter).map((dir, index) => {
    if (!dir || !SANDBOX_BINARIES.some((binary) => isProgram(path.join(dir, binary)))) return dir;
    const copy = path.join(scratch, "no-sandbox", String(index));
    fs.mkdirSync(copy, { recursive: true });
    for (const name of fs.readdirSync(dir)) if (!SANDBOX_BINARIES.includes(name)) fs.symlinkSync(path.join(dir, name), path.join(copy, name));
    hidden.push(dir);
    return copy;
  });
  return { value: dirs.join(path.delimiter), hidden, left: SANDBOX_BINARIES.filter((binary) => dirs.some((dir) => dir && isProgram(path.join(dir, binary)))) };
};
/** What the private T3 logged since `from` (its server log's length then). */
const serverLog = (from = 0) => {
  try {
    return fs.readFileSync(path.join(scratch, "logs", "server.log"), "utf8").slice(from);
  } catch {
    return "";
  }
};
/** The chats' database with its journal, in bytes. */
const databaseSize = () => {
  const dir = path.join(scratch, "t3home", "userdata");
  return fs.readdirSync(dir).filter((name) => name.startsWith("statev2.sqlite")).reduce((sum, name) => sum + (fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.size ?? 0), 0);
};
/** What the launcher's looks wrote to claude-bots so far, a log line each, said once the write is done. */
const launcherWrites = () => {
  try {
    return fs.readFileSync(path.join(scratch, "logs", "supervisor.log"), "utf8").split("\n").filter((line) => /providers: (registered|updated) claude-bots/.test(line)).length;
  } catch {
    return 0;
  }
};
/** The PATH T3 has for claude-bots now. */
const instancePath = () => {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(scratch, "t3home", "userdata", "settings.json"), "utf8")) as { providerInstances?: Record<string, { environment?: Array<{ name: string; value?: string }> }> };
    return settings.providerInstances?.["claude-bots"]?.environment?.find((entry) => entry.name === "PATH")?.value ?? null;
  } catch {
    return null; // mid-write: read again
  }
};
/** Waits (three looks at most) for a look's write after the first `since` ones, and for T3 to hold `wanted` as the PATH. */
const launcherWrote = async (since: number, wanted?: string) => {
  for (const until = Date.now() + 100_000; Date.now() < until; await sleep(100)) if (launcherWrites() > since && (wanted === undefined || instancePath() === wanted)) return true;
  return false;
};
/** Every Claude transcript in the private claude-bots dir. */
const transcripts = () => {
  const root = path.join(scratch, "claude-bots", "projects");
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).flatMap((dir) => fs.readdirSync(path.join(root, dir)).filter((name) => name.endsWith(".jsonl")).map((name) => ({ name, size: fs.statSync(path.join(root, dir, name)).size })));
};

try {
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, stub model ${stubUrl}, Claude ${native.version} (${native.path}); state ${scratch}`);
  openbots("start", "--no-web", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  // The launcher's first look registers claude-bots itself; its write must not land on a turn, nor over the registration below.
  check("setup: the launcher's first look registered claude-bots", await launcherWrote(0));
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  const settingsFile = path.join(ensured.value.configDir, "settings.json");
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { env?: Record<string, string> };
  settings.env = { ...(settings.env ?? {}), ...STUB_ENV };
  fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  const info = await control.ensureBotsProvider();
  if (!info.ok) throw new Error(`ensure: ${info.error}`);
  // The Bot's PATH: the launcher's own, which has no tools yet (none in the scratch state). A host whose own
  // are on it has them hidden instead.
  const launcherPath = info.value.providerEnvironment.find((entry) => entry.name === "PATH")?.value ?? "";
  const onIt = (value: string) => SANDBOX_BINARIES.filter((binary) => value.split(path.delimiter).some((dir) => dir !== "" && isProgram(path.join(dir, binary))));
  const hide = values.hide === true || onIt(launcherPath).length === SANDBOX_BINARIES.length;
  const bare = hide ? withoutSandbox(launcherPath) : { value: launcherPath, hidden: [] as Array<string>, left: onIt(launcherPath) };
  const barePath = hide ? `${nativeClaudeBin(native.path, claudeBin, bare.value)}${path.delimiter}${bare.value}` : launcherClaudePath(bare.value);
  check(`setup: no sandbox on the Bot's PATH yet (${hide ? "a host's own tools are hidden from it" : "the launcher's own PATH"})`, launcherPath !== "" && bare.left.length < SANDBOX_BINARIES.length && (!hide || bare.left.length === 0), { launcher: info.value.sandbox, hidden: bare.hidden, left: bare.left });
  const register = async () => {
    const environment = [...info.value.providerEnvironment.map((entry) => (entry.name === "PATH" ? { name: "PATH", value: barePath } : entry)), ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))];
    await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(info.value.configDir, environment, true)));
    await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.refreshProvider("claude-bots"));
  };
  await register();

  const slug = "stale-qa";
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const folder = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const MODEL = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Stale QA", description: "QA Bot for a Claude session that never started.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa claude-stale-session-e2e" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: MODEL, runtimeMode: "approval-required" }));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: MODEL, now: new Date().toISOString() })), { create: true });
  check("setup: BotState saved", saved.ok, saved.ok ? undefined : saved.error);
  await control.ensureBotsProvider();

  const chatNow = () => withT3Script(t3(), (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
  /** Sends `text` and waits for its run to end: the chat then. */
  const turn = async (text: string) => {
    const before = (await chatNow()).runs.length;
    await withT3Script(t3(), (client) => client.send(threadId, text));
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const chat = await chatNow();
      const run = chat.runs.at(-1);
      if (chat.runs.length > before && run && ["completed", "failed", "interrupted", "cancelled"].includes(run.status) && !chat.activity.working) return chat;
      await sleep(500);
    }
    throw new Error(`no end for the turn "${text}"`);
  };
  const errorsOf = (chat: ThreadChatView) => chat.items.filter((item) => item.kind === "error" && item.runId === chat.runs.at(-1)?.id).map((item) => (item.kind === "error" ? item.message : ""));
  const repliesOf = (chat: ThreadChatView) => chat.items.filter((item) => item.kind === "assistant" && item.runId === chat.runs.at(-1)?.id).map((item) => (item.kind === "assistant" ? item.text : ""));

  // 1. The first turn fails at start: the sandbox is required and its tools are missing. The pinned
  // server shows its own words for a turn that could not start ("The provider could not start this
  // turn…") and logs Claude's reason; the Bot's setup page says the sandbox is unavailable.
  if (hide) {
    // The look puts the launcher's PATH back: ours again right after, 30 s before the next one.
    const since = launcherWrites();
    check("setup: a look put the launcher's PATH back", await launcherWrote(since, launcherPath));
    await register();
  }
  const written = launcherWrites();
  const logFrom = serverLog().length;
  const databaseBefore = databaseSize();
  const first = await turn("hello STALE-ONE");
  const why = /Sandbox required but unavailable[^\n'"]{0,160}/.exec(serverLog(logFrom))?.[0] ?? null;
  check("1: the first turn fails before Claude starts (the sandbox is unavailable)", first.runs.at(-1)?.status === "failed" && (why !== null || errorsOf(first).some((text) => /sandbox/i.test(text))), { status: first.runs.at(-1)?.status, errors: errorsOf(first), logged: why });
  check("1: the Bot's PATH was the one without a sandbox all along (no look wrote during the turn)", launcherWrites() === written && instancePath() === barePath, { writes: launcherWrites() - written, path: instancePath() });
  check("1: Claude saved no transcript for the session T3 started", transcripts().length === 0, transcripts());

  // The server's own starts end, and stay ended, on the failure the first turn had.
  await sleep(8_000);
  const quiet = await chatNow();
  const grew = databaseSize() - databaseBefore;
  check("1: the server's own starts of the failed turn ended within four, on the same failure", quiet.runs.length >= 2 && quiet.runs.length <= 6 && !quiet.activity.working && quiet.runs.every((run) => run.status === "failed") && errorsOf(quiet).join() === errorsOf({ ...quiet, runs: quiet.runs.slice(0, 1) }).join(), { runs: quiet.runs.map((run) => run.status), last: errorsOf(quiet) });
  check("1: they added little to the chats' database", grew < 20 * 1024 * 1024, `${(grew / 1024 / 1024).toFixed(1)} MB`);

  // 2. The tools arrive (the launcher's own copies, else this host's on the launcher's PATH).
  const beforeTools = launcherWrites();
  if (toolsSource !== null) seedSandboxTools(scratch);
  const withTools = await control.ensureBotsProvider();
  if (toolsSource === null && !(withTools.ok && withTools.value.sandbox.available)) {
    cannotRun = `this host's own bwrap and socat don't work for the sandbox (${JSON.stringify(withTools.ok ? withTools.value.sandbox.missing : withTools.error)}) and there are no tools to install: nothing more to check`;
    throw new Error(cannotRun);
  }
  check("2: the sandbox tools are installed", withTools.ok && withTools.value.sandbox.available === true, withTools.ok ? withTools.value.sandbox : withTools.error);
  // The launcher's next look gives the instance its PATH with the tools, as on a person's computer.
  const toolsPath = withTools.ok ? launcherClaudePath(withTools.value.providerEnvironment.find((entry) => entry.name === "PATH")?.value ?? "") : "";
  check("2: the launcher gave the Bots the PATH with the tools", await launcherWrote(beforeTools, toolsPath), { writes: launcherWrites() - beforeTools, path: instancePath(), wanted: toolsPath });
  const settled = launcherWrites();
  // The thread's session restarts (bot-web's restart after a settings change), so the next turn runs with the tools on PATH.
  const restarted = await withT3Script(t3("orchestration:operate", "orchestration:read"), (client) => client.restartIdleSession(threadId));
  check("2: the chat's quiet session restarts onto the new PATH", restarted === "restarted" || restarted === "none", restarted);
  const asked = requests;
  const second = await turn("again STALE-TWO");
  check("2: the next turn replies (no \"No conversation found with session ID\")", second.runs.at(-1)?.status === "completed" && repliesOf(second).includes("done") && requests > asked, { status: second.runs.at(-1)?.status, replies: repliesOf(second), errors: errorsOf(second), requests });
  const sent = bodies.slice(asked).join("\n");
  check("2: the fresh session's request carries the failed turn's message and the new one (T3's handoff reached the model)", sent.includes("STALE-ONE") && sent.includes("STALE-TWO"), { one: sent.includes("STALE-ONE"), two: sent.includes("STALE-TWO") });
  check("2: Claude saved the fresh session's transcript", transcripts().some((entry) => entry.size > 0), transcripts());

  // 3. Settled: the next turn resumes the saved session.
  const before3 = requests;
  const third = await turn("and STALE-THREE");
  const sent3 = bodies.slice(before3).join("\n");
  check("3: a third turn replies on the same session (its request carries STALE-TWO, no new handoff needed)", third.runs.at(-1)?.status === "completed" && repliesOf(third).includes("done") && sent3.includes("STALE-TWO") && sent3.includes("STALE-THREE"), { status: third.runs.at(-1)?.status, replies: repliesOf(third), errors: errorsOf(third) });
  const ended = fs.readFileSync(path.join(scratch, "logs", "supervisor.log"), "utf8").split("\n").filter((line) => line.includes("the agent never started"));
  check("the launcher ended the server's own starts once, and no turn of the person's", ended.length === 1, ended);
  check("the launcher had nothing left to write: no look wrote during the later turns", launcherWrites() === settled, launcherWrites() - settled);
  say(`stub model requests: ${requests} (no other model was reachable)`);
} catch (error) {
  if (cannotRun === null) {
    failures += 1;
    say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  } else say(cannotRun);
} finally {
  try {
    openbots("stop");
  } catch {
    // not running
  }
  stub.close();
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
if (cannotRun !== null && failures === 0) process.exit(2);
say(failures === 0 ? "claude stale session e2e: all checks passed" : `claude stale session e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
