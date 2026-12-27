#!/usr/bin/env node
// The launcher's provider pickup and a Bot's reply, end to end through REAL T3 and the native
// Claude binary with a STUB model (no model call, no credentials), on a private throwaway stack
// (this checkout's launcher, a scratch state dir, its own ports; never 3773/3774 or the shared
// 4773/4779/5174). The server ends every turn of an instance it rewrites, and the pickup
// (apps/openbots/src/control/providerPickup.mjs) rewrites the Bots' instance when what it reads
// changes, every 30 s. The owner's Claude Code settings are a file in the scratch state
// (OPEN_BOTS_CLAUDE_SETTINGS), never the real one. It runs inside the stub stack's sealed namespace
// (loopback only, the person's agent files covered: fixtures/offline-namespace.mjs) with a scratch HOME.
// What the app owes, read from the server's own settings file (every write of the instance, timed):
//   hold     a reply the stub holds for 45 s; the owner's settings GAIN a provider variable while
//            it runs: nothing is written to the instance while the reply runs, the reply finishes,
//            and the update lands once after it, with the variable. The launcher's first look
//            (which registers claude-bots) is waited for before the reply, so the pickup's next look
//            (every 30 s) falls inside the reply; whether one did is read from the file that look
//            writes (control/owner-provider-env.json), and then it must have said it is holding;
//   removal  a second held reply; the owner's settings LOSE it: the pickup writes that at once,
//            while the reply runs (a new turn must never keep an old value), which ends the reply;
//            its card reads in plain words with Try again;
//   setup    a third held reply; the owner's settings gain the variable again and setup's own step
//            for the Bots (setup.mjs setUpBots, what `openbots setup` runs) runs meanwhile, against
//            this stack: it writes nothing, the reply finishes, and the pickup writes it after;
//   button   a fourth; Claude Code moves out of node's folder into ~/.local/bin (npm's copy, then its
//            own installer's), so the Bots' PATH gains a folder at its end and the pickup holds that;
//            one deny is out of the Bots' settings file too (what OpenBots leaves to Set up: a file that
//            is gone it writes again by itself), so Settings offers Set up, and a person presses it:
//            the deny is back, nothing is written to the instance, the reply finishes, and the
//            pickup writes the PATH after.
//
//   node scripts/qa/pickup-hold-e2e.ts [--t3-port 4895 --control-port 4896 --web-port 4897] [--claude <native binary>] [--keep]
//
// About 7 minutes. Needs the built web app (node scripts/ws.mjs build @open-bots/bot-web).
import "../lib/privateHome.mjs";

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { createBotFeedDeriver } from "../../packages/bot-kit/src/chat/feed.ts";
import type { BotFeedRow } from "../../packages/bot-kit/src/chat/feedRows.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { setUpBots } from "../../apps/openbots/src/setup.mjs";
import { launchChrome } from "./cdp.mjs";
import { nativeClaudeBin } from "../lib/nativeClaude.mjs";
import { seedSandboxTools } from "../lib/privateStack.mjs";
import { enterStubStack } from "./fixtures/claude-stub-stack.ts";
import { removeState } from "./removeState.mjs";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4895" },
    "control-port": { type: "string", default: "4896" },
    "web-port": { type: "string", default: "4897" },
    claude: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"], values["web-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared stack)`);
}
// Outside: runs this script again inside the sealed namespace and exits with its code (SKIP, exit 2, where a host can't make one).
const { sealed, native } = enterStubStack(self, values.claude);
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 700)})` : ""}`);
};

/**
 * The launcher's PATH for the Bots, as it is: its provider pickup (control/providerPickup.mjs) looks
 * every 30 s and rewrites an instance whose environment is not the launcher's, and T3 ends every
 * turn of an instance it rewrites ("The provider event stream closed unexpectedly"), so a PATH of
 * our own was put back a few seconds in and could cut a turn off. Refused unless the `claude` it
 * finds is the native binary (never a wrapper that may reach a real provider).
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

// ---- the stub model (Anthropic Messages, streamed) -------------------------------------------
/** A model id the stub's "API" doesn't have (as the Anthropic API answers an unknown one). */
const MISSING_MODEL = "claude-nope-9";
const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((block) => (block && typeof block === "object" && (block as { type?: unknown }).type === "text" ? String((block as { text?: unknown }).text ?? "") : "")).join("\n") : "";
let requests = 0;
/** The held replies already started (one per SCRIPT-slow<n>). */
const slowStarted = new Set<string>();
/** Lets the fourth held reply go: it ends when the script says, not after a time. */
let endFourth = () => {};
const modelsAsked: Array<string> = [];
const stub = http.createServer((req, res) => {
  const chunks: Array<Buffer> = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    requests += 1;
    if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    let body: { model?: string; messages?: Array<{ role: string; content: unknown }> } = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      // not JSON
    }
    modelsAsked.push(String(body.model ?? ""));
    const last = [...(body.messages ?? [])].reverse().find((message) => message.role === "user");
    // The newest script only: after a failed turn Claude sends its message again with the next one.
    const blocks = last ? (typeof last.content === "string" ? [last.content] : Array.isArray(last.content) ? last.content.map((block) => textOf([block])).filter((text) => text !== "") : []) : [];
    const prompt = blocks.findLast((text) => /SCRIPT-\w+/.test(text)) ?? "";
    const fail = (status: number, type: string, message: string) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type, message } }));
    if (String(body.model ?? "").includes(MISSING_MODEL)) return fail(404, "not_found_error", `model: ${body.model}`);
    if (prompt.includes("SCRIPT-badreq")) return fail(400, "invalid_request_error", "messages: the request is malformed in a way a retry can't fix");
    if (prompt.includes("SCRIPT-down")) return fail(500, "api_error", "Internal server error");
    const slow = /SCRIPT-slow\d+/.exec(prompt)?.[0];
    if (slow !== undefined && !slowStarted.has(slow)) {
      slowStarted.add(slow);
      const reply = () => {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
        send("message_start", { type: "message_start", message: { id: `msg_slow_${requests}`, type: "message", role: "assistant", model: "claude-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
        send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
        send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "slow done" } });
        send("content_block_stop", { type: "content_block_stop", index: 0 });
        send("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
        send("message_stop", { type: "message_stop" });
        res.end();
      };
      if (slow === "SCRIPT-slow4") endFourth = reply;
      else setTimeout(reply, 45_000);
      return;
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
  ANTHROPIC_API_KEY: "sk-ant-runtime-e2e-not-a-key",
  CLAUDE_CODE_USE_BEDROCK: "0",
  CLAUDE_CODE_USE_VERTEX: "0",
  CLAUDE_CODE_MAX_RETRIES: "0",
  DISABLE_TELEMETRY: "1",
  DISABLE_AUTOUPDATER: "1",
  DISABLE_ERROR_REPORTING: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
};

// ---- a private launcher and T3 ---------------------------------------------------------------
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pickup-hold-e2e-")));
fs.chmodSync(scratch, 0o700);
// The sandbox tools (a host without a system bwrap), writable as the launcher keeps them, so the
// scratch dir can be removed after (a plain copy kept the read-only modes: rm failed with EACCES).
seedSandboxTools(scratch);
// A scratch HOME beside the state (the launcher refuses a state folder that holds a server's home).
const scratchHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pickup-hold-home-")));
fs.chmodSync(scratchHome, 0o700);
// node's folder as npm fills it: `node`, and Claude Code beside it (moved mid-run by the last part).
// Only this and the system's folders are on the launcher's PATH, so no other `claude` is ever found.
const nodeBin = path.join(scratch, "node", "bin");
fs.mkdirSync(nodeBin, { recursive: true, mode: 0o755 });
fs.symlinkSync(process.execPath, path.join(nodeBin, "node"));
// The host's own provider variables never reach the launcher (only the stub's below).
const hostEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC|AWS)_/.test(name)));
const env: Record<string, string | undefined> = {
  ...hostEnv,
  ...STUB_ENV,
  HOME: scratchHome,
  // `claude` is the native binary itself (nativeClaudeBin refuses otherwise): never a wrapper on PATH.
  PATH: [nativeClaudeBin(native.path!, nodeBin, "/usr/bin:/bin"), "/usr/bin", "/bin"].join(path.delimiter),
  OPEN_BOTS_NODE: path.join(nodeBin, "node"),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  // The owner's Claude Code settings: a file in the scratch state this script writes (never the real one).
  OPEN_BOTS_CLAUDE_SETTINGS: path.join(scratch, "owner-claude-settings.json"),
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
};
delete env.OPEN_BOTS_T3_HOME;
delete env.OPEN_BOTS_SERVER_HOME;
delete env.OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });

let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;

const rowsOf = (chat: ThreadChatView): ReadonlyArray<BotFeedRow> => createBotFeedDeriver()(chat, { expandedRunIds: new Set(), now: Date.now(), locale: "en-US", timeZone: "UTC" });

try {
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, stub model ${stubUrl}, Claude ${native.version} (${native.path}); namespace: loopback only, resolvers masked ${JSON.stringify(sealed.resolvers)}, covered ${JSON.stringify(sealed.covered)}; state ${scratch}`);
  const supervisorLog = path.join(scratch, "logs", "supervisor.log");
  const providerLines = (from = 0) => (fs.existsSync(supervisorLog) ? fs.readFileSync(supervisorLog, "utf8").slice(from).split("\n").filter((line) => /providers: .*claude-bots/.test(line)) : []);
  const startedAt = Date.now();
  openbots("start", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  say(`      looks: the launcher started ${new Date(startedAt).toISOString()}, up ${new Date().toISOString()}`);
  // The launcher's first look registers claude-bots itself (its CLI is on the launcher's PATH). Waited
  // for, so the script's own registration below is never overwritten by it mid-reply, and the
  // pickup's next look is a short one that falls inside the reply.
  for (let waited = 0; waited < 120_000 && !providerLines().some((line) => /registered claude-bots/.test(line)); waited += 250) await sleep(250);
  const registered = providerLines().find((line) => /registered claude-bots/.test(line));
  say(`      looks: the launcher's first look: ${JSON.stringify(registered ?? null)}`);
  check("setup: the launcher's first look registered claude-bots", registered !== undefined, providerLines());
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  const settingsFile = path.join(ensured.value.configDir, "settings.json");
  const editSettings = (change: (settings: Record<string, unknown>) => void) => {
    const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
    change(settings);
    fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  };
  editSettings((settings) => {
    settings.env = { ...((settings.env as Record<string, string> | undefined) ?? {}), ...STUB_ENV };
  });
  const info = await control.ensureBotsProvider();
  if (!info.ok) throw new Error(`ensure: ${info.error}`);
  // The launcher's own environment (its pickup would rewrite any other), plus the stub's.
  const environment = [...info.value.providerEnvironment.map((entry) => (entry.name === "PATH" ? { name: "PATH", value: launcherClaudePath(entry.value) } : entry)), ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))];
  // The launcher's log from our registration on: what its pickup holds and writes.
  const pickupFrom = fs.existsSync(supervisorLog) ? fs.statSync(supervisorLog).size : 0;
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(info.value.configDir, environment, true)));
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.refreshProvider("claude-bots"));
  say(`      looks: the script registered its own claude-bots (the launcher's environment and the stub's) ${new Date().toISOString()}`);
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  /** A Bot on claude-bots as OpenBots makes one: folder, project, bot.json (its digest recorded), pinned home thread, stored state. */
  const makeBot = async (slug: string, name: string, model: { instanceId: string; model: string }, extra: Record<string, unknown> = {}) => {
    const folder = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "QA Bot made by script.", avatar: { shape: "squircle", color: "#e5484d" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa runtime-fixes" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: name }));
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", botJson));
    const homeThreadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(homeThreadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId, spec: spec as never, model, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) }, ...extra };
    const saved = await control.putBotState(slug, state as never, { create: true });
    check(`setup: ${slug}'s BotState saved`, saved.ok, saved.ok ? undefined : saved.error);
    await control.ensureBotsProvider();
    return { slug, folder, projectId, homeThreadId };
  };
  const chatNow = (threadId: string) => withT3Script(t3(), (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
  const settled = async (threadId: string, runs: number, ms = 60_000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const chat = await chatNow(threadId);
      if (chat.runs.length >= runs && !chat.activity.working && ["completed", "failed", "interrupted", "cancelled"].includes(chat.runs.at(-1)?.status ?? "")) return chat;
      await sleep(400);
    }
    return chatNow(threadId);
  };
  const HAIKU = { instanceId: "claude-bots", model: "claude-haiku-4-5" };

  const ownerFile = path.join(scratch, "owner-claude-settings.json");
  const owner = (vars: Record<string, string>) => fs.writeFileSync(ownerFile, JSON.stringify({ env: vars }), { mode: 0o600 });
  const launcherLines = () => providerLines(pickupFrom);
  const stampOf = (line: string) => Date.parse(/^\[([^\]]+)\]/.exec(line)?.[1] ?? "");
  const t3Settings = path.join(scratch, "t3home", "userdata", "settings.json");
  const instanceNow = () => {
    try {
      return (JSON.parse(fs.readFileSync(t3Settings, "utf8")) as { providerInstances?: Record<string, { environment?: Array<{ name: string; value?: string }> }> }).providerInstances?.["claude-bots"] ?? null;
    } catch {
      return undefined; // mid-write: read again next time
    }
  };
  const instanceValue = (name: string) => (instanceNow()?.environment ?? []).find((entry) => entry.name === name)?.value ?? null;
  // Every write of the instance as the server's settings file shows it (read every 100 ms): when, and what it named.
  const writes: Array<{ at: number; names: Array<string> }> = [];
  let lastDigest = createHash("sha256").update(JSON.stringify(instanceNow() ?? null)).digest("hex");
  const watcher = setInterval(() => {
    const instance = instanceNow();
    if (instance === undefined) return;
    const digest = createHash("sha256").update(JSON.stringify(instance)).digest("hex");
    if (digest === lastDigest) return;
    lastDigest = digest;
    writes.push({ at: Date.now(), names: (instance?.environment ?? []).map((entry) => entry.name).toSorted() });
  }, 100);
  watcher.unref();
  const writesIn = (from: number, to: number) => writes.filter((write) => write.at >= from && write.at <= to);
  const iso = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString() : String(ms));
  // A look that reads the owner's settings records their provider names here when they changed
  // (sandboxProviderEnv.mjs writeOwnerProviderNames, at the end of every look): its time is when the
  // first look after the change finished, held or not.
  const ownerNamesFile = path.join(scratch, "control", "owner-provider-env.json");
  const ownerNamesAt = () => (fs.existsSync(ownerNamesFile) ? fs.statSync(ownerNamesFile).mtimeMs : null);
  /** Sends `prompt` (a reply the stub holds) and resolves once its run is running. */
  const slowReply = async (threadId: string, prompt: string) => {
    await withT3Script(t3(), (client) => client.send(threadId, prompt));
    for (let tries = 0; tries < 120 && (await chatNow(threadId)).runs.at(-1)?.status !== "running"; tries += 1) await sleep(250);
  };
  const bot = await makeBot("hold-qa", "Hold QA", HAIKU);

  // ---- hold: the owner's settings gain a provider variable while a reply runs -------------------
  await slowReply(bot.homeThreadId, "SCRIPT-slow1 please");
  owner({ AWS_REGION: "eu-west-1" });
  const gainedAt = Date.now();
  say(`      hold: the owner's settings gained AWS_REGION while the reply runs (${new Date(gainedAt).toISOString()})`);
  const first = await settled(bot.homeThreadId, 1, 120_000);
  const firstRun = first.runs.at(-1);
  const firstStart = Date.parse(firstRun?.startedAt ?? "");
  const firstEnd = Date.parse(firstRun?.completedAt ?? "");
  const lookAt = ownerNamesAt();
  check("hold: the reply finished (the owner's change did not cut it off)", firstRun?.status === "completed", firstRun);
  // The pickup writes a held update at its first look after the reply (every 30 s); it says so once its sync is done.
  for (let waited = 0; waited < 60_000 && !launcherLines().some((line) => /updated claude-bots/.test(line)); waited += 500) await sleep(500);
  const held = launcherLines();
  say(`      hold: the launcher said: ${JSON.stringify(held)}`);
  say(`      looks: the reply ran ${iso(firstStart)} to ${iso(firstEnd)}; the first look after the owner's change ended ${lookAt === null ? "never" : iso(lookAt)}; the instance was written at ${JSON.stringify(writes.map((write) => iso(write.at)))}`);
  const holding = held.find((line) => /holding the update of claude-bots/.test(line));
  const written = held.filter((line) => /updated claude-bots/.test(line));
  // What the app owes: the instance untouched while the reply runs (a write ends the reply's turn) ...
  check("hold: nothing was written to the instance while the reply ran", writesIn(firstStart, firstEnd).length === 0, writesIn(firstStart, firstEnd).map((write) => ({ at: iso(write.at), names: write.names })));
  // ... and a look provably ran inside it (the first look after the change ended before the reply did), so the hold was exercised and said so.
  const looked = lookAt !== null && lookAt >= gainedAt && lookAt < firstEnd;
  check("hold: a look ran while the reply ran, and said it was holding the update", looked && holding !== undefined && stampOf(holding) < firstEnd, { lookEnded: lookAt === null ? null : iso(lookAt), replyEnded: iso(firstEnd), held });
  const after = writes.filter((write) => write.at > firstEnd);
  check("hold: it wrote the update once, after the reply, with the new variable", written.length === 1 && stampOf(written[0]!) >= firstEnd && after.length === 1 && after[0]!.names.includes("AWS_REGION") && instanceValue("AWS_REGION") === "eu-west-1", { written, after: after.map((write) => ({ at: iso(write.at), names: write.names })), region: instanceValue("AWS_REGION") });

  // ---- removal: the owner's settings lose it while a reply runs: written at once ----------------
  const before = launcherLines().length;
  await slowReply(bot.homeThreadId, "SCRIPT-slow2 please");
  owner({});
  say(`      removal: the owner's settings lost AWS_REGION while the reply runs (${new Date().toISOString()})`);
  const second = await settled(bot.homeThreadId, 2, 120_000);
  const secondRun = second.runs.at(-1);
  const secondEnd = Date.parse(secondRun?.completedAt ?? "");
  for (let waited = 0; waited < 30_000 && !launcherLines().slice(before).some((line) => /updated claude-bots/.test(line)); waited += 500) await sleep(500);
  const removal = launcherLines().slice(before);
  say(`      removal: the launcher said: ${JSON.stringify(removal)}; the instance was written at ${JSON.stringify(writes.filter((write) => write.at > firstEnd).map((write) => iso(write.at)))}; the reply's run ${JSON.stringify({ status: secondRun?.status, startedAt: secondRun?.startedAt, completedAt: secondRun?.completedAt })}`);
  const removedAt = removal.find((line) => /updated claude-bots/.test(line));
  // The reply ends early only because the instance was written under it (its 45 s hold was not up);
  // the launcher logs the write once its sync (the write, then a probe) is done, a moment later.
  const secondMs = secondEnd - Date.parse(secondRun?.startedAt ?? "");
  check("removal: not held: the launcher wrote it while the reply still ran", removedAt !== undefined && !removal.some((line) => /holding/.test(line)) && secondMs < 44_000 && instanceValue("AWS_REGION") === null, { removal, ms: secondMs, region: instanceValue("AWS_REGION") });
  const card = rowsOf(second).filter((row) => row.kind === "error").at(-1);
  say(`      removal: what the chat shows: ${JSON.stringify(card ?? null)}`);
  check("removal: the reply it ended reads in plain words, with Try again", secondRun?.status !== "completed" && card?.kind === "error" && card.title === "Something went wrong" && card.message === "It stopped before it finished. Trying again usually works." && card.canRetry === true, card ?? secondRun);

  // ---- setup: run again while a reply runs, with a variable to add -------------------------------
  const beforeSetup = launcherLines().length;
  await slowReply(bot.homeThreadId, "SCRIPT-slow3 please");
  owner({ AWS_REGION: "eu-west-1" });
  const layout = resolveLayout({ dev: true, env });
  const setupChanges: Array<string> = [];
  // Setup reads the owner's Claude Code settings itself, from its own environment.
  process.env.OPEN_BOTS_CLAUDE_SETTINGS = ownerFile;
  const setupFrom = Date.now();
  const setUp = (await setUpBots(
    {
      layout: { ...layout, userHome: scratchHome },
      ports: { control: Number(values["control-port"]) },
      t3Url,
      verifyTargets: async () => {},
      t3Cli: (args: Array<string>) => (args[2] === "issue" ? openbots("token", "--json", ...args.slice(args.indexOf("--scope"))) : ""),
    },
    controlPaths(layout, { env }),
    { changes: setupChanges },
  )) as { problem: string | null };
  const setupTo = Date.now();
  const third = await settled(bot.homeThreadId, 3, 120_000);
  const thirdRun = third.runs.at(-1);
  const thirdStart = Date.parse(thirdRun?.startedAt ?? "");
  const thirdEnd = Date.parse(thirdRun?.completedAt ?? "");
  say(`      setup: ran ${iso(setupFrom)} to ${iso(setupTo)}, changed ${JSON.stringify(setupChanges)}, problem ${JSON.stringify(setUp.problem)}; the reply ran ${iso(thirdStart)} to ${iso(thirdEnd)}`);
  check("setup: its step for the Bots ran while the reply did, and wrote nothing", setUp.problem === null && setupChanges.length === 0 && setupTo < thirdEnd && writesIn(thirdStart, thirdEnd).length === 0, { setUp, setupChanges, writes: writesIn(thirdStart, thirdEnd).map((write) => ({ at: iso(write.at), names: write.names })) });
  check("setup: the reply finished", thirdRun?.status === "completed", thirdRun);
  // The write itself as the watcher times it: the value can be there a moment before the watcher's next read.
  const afterSetup = () => writes.filter((write) => write.at > thirdEnd);
  for (let waited = 0; waited < 60_000 && afterSetup().length === 0; waited += 500) await sleep(500);
  check("setup: the launcher wrote the variable once the reply was done", instanceValue("AWS_REGION") === "eu-west-1" && afterSetup()[0]?.names.includes("AWS_REGION") === true, { said: launcherLines().slice(beforeSetup), region: instanceValue("AWS_REGION"), writes: afterSetup().map((write) => ({ at: iso(write.at), names: write.names })) });

  // ---- button: Set up pressed in Settings while a reply runs and the pickup holds a PATH ---------
  const beforeButton = launcherLines().length;
  chrome = await launchChrome({ args: ["--no-sandbox"] });
  const page = await chrome.newPage({ width: 1440, height: 900 });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  await page.goto(link);
  await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  await slowReply(bot.homeThreadId, "SCRIPT-slow4 please");
  const installed = path.join(scratchHome, ".local", "bin");
  const pathWas = instanceValue("PATH");
  fs.rmSync(path.join(nodeBin, "claude"));
  nativeClaudeBin(native.path!, installed, "/usr/bin:/bin");
  const movedAt = Date.now();
  const holdingNow = () => launcherLines().slice(beforeButton).find((line) => /holding the update of claude-bots/.test(line));
  for (let waited = 0; waited < 45_000 && holdingNow() === undefined; waited += 250) await sleep(250);
  say(`      button: Claude Code moved ${iso(movedAt)}; the launcher said ${JSON.stringify(holdingNow() ?? null)}`);
  type Rules = { permissions: { deny: Array<string> } };
  const denies = () => (JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Rules).permissions.deny;
  const [lost] = denies();
  const takeOut = () =>
    editSettings((settings) => {
      const { permissions } = settings as Rules;
      permissions.deny = permissions.deny.filter((rule) => rule !== lost);
    });
  takeOut();
  await page.goto(`http://127.0.0.1:${values["web-port"]}/settings#claude`);
  // A look that read the settings right before the edit writes them again: the deny is taken out once more then.
  for (let again = 0; ; again += 1) {
    const offered = await page.waitFor("[data-testid=readiness-setup-bots]:not([disabled])", { timeout: 10_000 }).then(() => true, () => false);
    if (offered) break;
    if (again === 2 || !denies().includes(lost!)) throw new Error(`Settings doesn't offer Set up; the deny is ${denies().includes(lost!) ? "back by itself" : "still out"}`);
    say(`      button: a look put the deny back (${iso(fs.statSync(settingsFile).mtimeMs)}): taken out again`);
    takeOut();
  }
  const stillLost = !denies().includes(lost!);
  const pressedAt = Date.now();
  await page.click("[data-testid=readiness-setup-bots]");
  // Done: the row no longer offers it.
  await page.waitFor(new Function("return !document.querySelector('[data-testid=readiness-setup-bots]');") as () => boolean, { timeout: 30_000 });
  const doneAt = Date.now();
  const restored = denies().includes(lost!);
  // Long enough for a few looks (every 2 s now: Set up gave the settings a new id), and well inside the
  // minute that id waits for a reply at most (providerPickup.mjs PICKUP_ID_HOLD_MAX_MS).
  await sleep(10_000);
  endFourth();
  const fourth = await settled(bot.homeThreadId, 4, 120_000);
  const fourthRun = fourth.runs.at(-1);
  const fourthStart = Date.parse(fourthRun?.startedAt ?? "");
  const fourthEnd = Date.parse(fourthRun?.completedAt ?? "");
  say(`      button: pressed ${iso(pressedAt)}, done ${iso(doneAt)}; the reply ran ${iso(fourthStart)} to ${iso(fourthEnd)} (${fourthRun?.status}); writes since: ${JSON.stringify(writes.filter((write) => write.at >= fourthStart).map((write) => iso(write.at)))}`);
  check("button: the launcher was holding the PATH, and Set up was pressed and done inside the reply", holdingNow() !== undefined && pressedAt > fourthStart && doneAt < fourthEnd, { said: launcherLines().slice(beforeButton) });
  check("button: the deny was out until Set up was pressed, and Set up put it back", stillLost && restored, { lost, stillLost, restored });
  check("button: it wrote nothing to the instance while the reply ran, and the reply finished", writesIn(fourthStart, fourthEnd).length === 0 && fourthRun?.status === "completed", { writes: writesIn(fourthStart, fourthEnd).map((write) => iso(write.at)), run: fourthRun });
  for (let waited = 0; waited < 60_000 && !writes.some((write) => write.at > fourthEnd); waited += 500) await sleep(500);
  check("button: the launcher wrote the PATH once the reply was done", writes.some((write) => write.at > fourthEnd) && instanceValue("PATH") === `${pathWas}${path.delimiter}${installed}`, { said: launcherLines().slice(beforeButton), was: pathWas?.split(path.delimiter).length, now: instanceValue("PATH")?.split(path.delimiter).length });
} catch (error) {
  if ((error as { notReady?: boolean }).notReady) {
    say(`NOT READY  ${(error as Error).message}`);
    failures = -1;
  } else {
    failures += 1;
    say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  }
} finally {
  await Promise.resolve(chrome?.close()).catch(() => undefined);
  try {
    openbots("stop");
  } catch {
    // not running
  }
  stub.close();
  if (values.keep) say(`kept ${scratch} and ${scratchHome}`);
  else {
    removeState(scratch);
    removeState(scratchHome);
  }
}
say(`stub model requests: ${requests} (models asked: ${[...new Set(modelsAsked)].join(", ")})`);
say(failures === 0 ? "pickup hold e2e: all checks passed" : failures < 0 ? "pickup hold e2e: not ready" : `pickup hold e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : failures < 0 ? 2 : 1);
