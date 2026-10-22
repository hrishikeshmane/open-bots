#!/usr/bin/env node
// CP-05 end to end through REAL T3 with a STUB model (no model call, no credentials): a Claude
// Bot's first run fails before Claude saved its first prompt (the sandbox tools are missing, so
// the CLI stops at start), which leaves T3's provider thread on a native session with no
// transcript. A private throwaway T3 (this checkout's launcher, a scratch state dir, T3 on
// --t3-port, its control API on --control-port; never 3773/3774 or the shared 4773/4779) runs a
// claude-bots Bot on the native Claude binary, its model a local Anthropic Messages stub.
//   1. no sandbox tools: the first turn fails at start, and Claude saved no transcript;
//   2. the tools installed, the next turn still fails: T3 resumes the session Claude never made
//      ("No conversation found with session ID …") (control: why the repair is needed);
//   3. the launcher's repair (POST /v1/bots/:bot/chats/:thread/claude-session, what bot-web calls
//      before such a send) writes an empty transcript for it and restarts the chat's session, and
//      the next turn replies: T3's own recovery (resume refused, a fresh native session with a
//      context handoff); a second repair finds nothing to do. (Measured: without the restart the
//      repair alone does not help, T3 skips the transcript check while the failed query names the id.)
//
//   node scripts/qa/claude-stale-session-e2e.ts [--t3-port 4881 --control-port 4882] [--claude <native binary>] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { claudeSessionMayBeStale } from "../../packages/bot-kit/src/chat/providerErrors.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
// @ts-ignore: plain JS helpers
import { findNativeClaude, nativeClaudeBin } from "../lib/nativeClaude.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4881" },
    "control-port": { type: "string", default: "4882" },
    claude: { type: "string" },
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
const devTools = path.join(os.homedir(), "opne-bots-dev", "tools");
if (!fs.existsSync(path.join(devTools, "sandbox-tools.json"))) {
  console.log(`no sandbox tools in ${devTools} (run \`npm run openbots -- tools install\`): nothing to check`);
  process.exit(2);
}
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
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
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    requests += 1;
    try {
      bodies.push(JSON.stringify((JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages?: unknown }).messages ?? []));
    } catch {
      bodies.push("");
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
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
const claudeBin = nativeClaudeBin(native.path, path.join(scratch, "claude-bin"), process.env.PATH ?? "");
const env: Record<string, string | undefined> = {
  ...process.env,
  ...STUB_ENV,
  PATH: `${claudeBin}${path.delimiter}${process.env.PATH ?? ""}`,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_T3_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
};
delete env.OPEN_BOTS_T3_HOME;
delete env.OPEN_BOTS_SERVER_HOME;
delete env.OPEN_BOTS_SERVER_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
/** Every Claude transcript in the private claude-bots dir. */
const transcripts = () => {
  const root = path.join(scratch, "claude-bots", "projects");
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).flatMap((dir) => fs.readdirSync(path.join(root, dir)).filter((name) => name.endsWith(".jsonl")).map((name) => ({ name, size: fs.statSync(path.join(root, dir, name)).size })));
};

try {
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, stub model ${stubUrl}, Claude ${native.version} (${native.path}); state ${scratch}`);
  openbots("start", "--no-web", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  const settingsFile = path.join(ensured.value.configDir, "settings.json");
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { env?: Record<string, string> };
  settings.env = { ...(settings.env ?? {}), ...STUB_ENV };
  fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  const info = await control.ensureBotsProvider();
  if (!info.ok) throw new Error(`ensure: ${info.error}`);
  check("setup: no sandbox tools yet (the QA host's state)", info.value.sandbox.available === false, info.value.sandbox);
  const environment = [...info.value.providerEnvironment.map((entry) => (entry.name === "PATH" ? { name: "PATH", value: `${nativeClaudeBin(native.path, claudeBin, entry.value)}${path.delimiter}${entry.value}` } : entry)), ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))];
  const register = async (environment: ReadonlyArray<{ readonly name: string; readonly value: string }>) => {
    await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(info.value.configDir, environment, true)));
    await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.refreshProvider("claude-bots"));
  };
  await register(environment);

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

  // 1. The first turn fails at start: the sandbox is required and its tools are missing.
  const first = await turn("hello STALE-ONE");
  check("1: the first turn fails before Claude starts (the sandbox is unavailable)", first.runs.at(-1)?.status === "failed" && errorsOf(first).some((text) => /sandbox/i.test(text)), { status: first.runs.at(-1)?.status, errors: errorsOf(first) });
  check("1: Claude saved no transcript for the session T3 started", transcripts().length === 0, transcripts());
  check("1: bot-web's predicate asks for the repair before the next send", claudeSessionMayBeStale(first, "claude-bots"));

  // 2. The tools arrive; T3 still resumes the session Claude never made.
  fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
  const withTools = await control.ensureBotsProvider();
  check("2: the sandbox tools are installed", withTools.ok && withTools.value.sandbox.available === true, withTools.ok ? withTools.value.sandbox : withTools.error);
  if (withTools.ok) await register([...withTools.value.providerEnvironment.map((entry) => (entry.name === "PATH" ? { name: "PATH", value: `${nativeClaudeBin(native.path, claudeBin, entry.value)}${path.delimiter}${entry.value}` } : entry)), ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))]);
  // The thread's session restarts (bot-web's restart after a settings change), so the next turn runs with the tools on PATH.
  const restarted = await withT3Script(t3("orchestration:operate", "orchestration:read"), (client) => client.restartIdleSession(threadId));
  check("2: the chat's quiet session restarts onto the new PATH", restarted === "restarted" || restarted === "none", restarted);
  const second = await turn("again STALE-TWO");
  check('2 control: without the repair the next turn fails with "No conversation found with session ID"', second.runs.at(-1)?.status === "failed" && errorsOf(second).some((text) => /No conversation found with session ID/.test(text)), { status: second.runs.at(-1)?.status, errors: errorsOf(second), requests });

  // 3. The repair, then a turn that replies.
  const repaired = await control.repairClaudeSession(slug, threadId);
  check("3: the launcher repairs the one session Claude never saved (an empty transcript) and restarts the chat's session", repaired.ok && repaired.value.repaired.length === 1 && repaired.value.restarted === "restarted" && transcripts().some((entry) => entry.size === 0 && entry.name === `${repaired.value.repaired[0]}.jsonl`), repaired.ok ? { repaired: repaired.value.repaired, transcripts: transcripts() } : repaired.error);
  const asked = requests;
  const third = await turn("third time STALE-THREE");
  check("3: the next turn replies (T3 starts a fresh session with the chat's context)", third.runs.at(-1)?.status === "completed" && repliesOf(third).includes("done") && requests > asked, { status: third.runs.at(-1)?.status, replies: repliesOf(third), errors: errorsOf(third) });
  // T3's fallback hands the chat's earlier messages to the fresh session (a context handoff): they reach the model.
  const handed = bodies.slice(asked).join("\n");
  const markers = { one: handed.includes("STALE-ONE"), two: handed.includes("STALE-TWO"), three: handed.includes("STALE-THREE") };
  check("3: the fresh session's request carries both earlier messages and the new one (T3's handoff reached the model)", markers.one && markers.two && markers.three, markers);
  check("3: and bot-web's predicate no longer asks", !claudeSessionMayBeStale(third, "claude-bots"));
  const again = await control.repairClaudeSession(slug, threadId);
  check("3: a second repair finds nothing to do (the fresh session has its transcript)", again.ok && again.value.repaired.length === 0 && transcripts().some((entry) => entry.size > 0), again.ok ? { again: again.value, transcripts: transcripts() } : again.error);
  say(`stub model requests: ${requests} (no other model was reachable)`);
} catch (error) {
  failures += 1;
  say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  try {
    openbots("stop");
  } catch {
    // not running
  }
  stub.close();
  if (values.keep) say(`kept ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
say(failures === 0 ? "claude stale session e2e: all checks passed" : `claude stale session e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
