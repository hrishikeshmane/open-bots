#!/usr/bin/env node
// Saved approval rules end to end through REAL T3 with a STUB model (step 3 review, item 4): no
// model call, no credentials. A private throwaway T3 (this checkout's launcher, a scratch state dir,
// T3 on --t3-port, its control API on --control-port; never 3773/3774 or the shared 4773/4779) runs
// a claude-bots Bot on the native Claude binary, its model a local Anthropic Messages stub this
// script serves (the instance's environment and the bots settings point Claude at it; Bedrock and
// Vertex off). In the Bot's home chat:
//   edit: Claude writes notes/a.md (a card): "Always allow" on it (the launcher reads the card from
//         T3, checks Claude's own record of the call, saves the rule, answers Allow once); then it
//         reads the file and writes it again (a second card): the launcher's rules answerer answers
//         it by the rule, through T3, with no one touching it;
//   cmd:  the same for `touch notes/c.txt`;
//   web:  the same for WebFetch from docs.rules-e2e.invalid (T3 keeps no URL: the launcher reads it
//         from Claude's record), a second page of that host answered by the rule;
//   and a write to another file, or a fetch from another host, still waits for the user;
//   next: a card a Stop closes (interrupt, then `cancel`, as bot-web's Stop does) is offered "Allow
//         next time" (read back from T3, the raw call checked), Always allow on it is refused, Allow
//         next time saves the rule and answers nothing, and the same command next turn is answered
//         by the rule (QA RQ-02);
//   restart: a card the server's restart closes is offered "Allow next time" too, and saves it, and
//         its audit line says so (`nextTime: true`);
//   search: a WebSearch for a URL-shaped query, which T3 shows exactly like a WebFetch: the launcher
//         names it from Claude's record (`tool`), no rule is offered, and the card reads "Search the
//         web?" (without the tool, "Use the web?"; never "Fetch a web page?").
//
//   node scripts/qa/rules-e2e.ts [--t3-port 4851 --control-port 4852] [--claude <native binary>] [--keep]
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { createBotFeedDeriver } from "../../packages/bot-kit/src/chat/feed.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
// @ts-ignore: plain JS helpers
import { findNativeClaude, nativeClaudeBin } from "../lib/nativeClaude.mjs";
// @ts-ignore: plain JS helpers
import { seedSandboxTools } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4851" },
    "control-port": { type: "string", default: "4852" },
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
let folder = "";
type Step = { readonly name: string; readonly input: Record<string, unknown> };
const SCRIPTS: Record<string, () => ReadonlyArray<Step>> = {
  edit: () => [
    { name: "Write", input: { file_path: path.join(folder, "notes", "a.md"), content: "one\n" } },
    { name: "Read", input: { file_path: path.join(folder, "notes", "a.md") } },
    { name: "Write", input: { file_path: path.join(folder, "notes", "a.md"), content: "two\n" } },
    { name: "Write", input: { file_path: path.join(folder, "notes", "other.md"), content: "no rule\n" } },
  ],
  cmd: () => [
    { name: "Bash", input: { command: "touch notes/c.txt", description: "make c" } },
    { name: "Bash", input: { command: "touch notes/c.txt", description: "make c again" } },
  ],
  // `.invalid` never resolves (RFC 6761): each allowed fetch fails at once, and nothing leaves the machine.
  web: () => [
    { name: "WebFetch", input: { url: "https://docs.rules-e2e.invalid/guide", prompt: "Summarize it." } },
    { name: "WebFetch", input: { url: "https://docs.rules-e2e.invalid/other/page?q=2", prompt: "Summarize it." } },
    { name: "WebFetch", input: { url: "https://elsewhere.rules-e2e.invalid/", prompt: "Summarize it." } },
  ],
  // Allow next time (QA RQ-02): a card a Stop closes, then the same command in the next turn; and one a restart closes.
  next: () => [{ name: "Bash", input: { command: "touch notes/next.txt", description: "make next" } }],
  restart: () => [{ name: "Bash", input: { command: "mkdir -p notes/after-restart", description: "make a folder" } }],
  // A WebSearch whose query reads like a URL (QA-2 item 4): it must never read as a page fetch.
  search: () => [{ name: "WebSearch", input: { query: "https://docs.rules-e2e.invalid/looks-like-a-url" } }],
};

/** The text of a message's own text blocks (a user turn may carry the last turn's tool_result in the same message). */
const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((block) => (block && typeof block === "object" && (block as { type?: unknown }).type === "text" ? String((block as { text?: unknown }).text ?? "") : "")).join("\n") : "";
const toolResults = (content: unknown): number => (Array.isArray(content) ? content.filter((block) => block && typeof block === "object" && (block as { type?: unknown }).type === "tool_result").length : 0);
let requests = 0;
const stub = http.createServer((req, res) => {
  const chunks: Array<Buffer> = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    requests += 1;
    if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json", connection: "close" }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    let body: { messages?: Array<{ role: string; content: unknown }>; tools?: Array<unknown> } = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      // not JSON
    }
    const messages = body.messages ?? [];
    // The newest user turn that names a script, by its own text (after a Stop, Claude may send the
    // interrupted call's tool_result in the same message); its steps are the tool_results after it.
    const at = messages.findLastIndex((message) => message.role === "user" && /SCRIPT-(\w+)/.test(textOf(message.content)));
    const name = at < 0 ? null : /SCRIPT-(\w+)/.exec(textOf(messages[at]!.content))![1]!;
    const steps = name !== null && SCRIPTS[name] && Array.isArray(body.tools) && body.tools.length > 0 ? SCRIPTS[name]!() : [];
    const step = at < 0 ? 0 : messages.slice(at + 1).reduce((count, message) => count + toolResults(message.content), 0);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "close" });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    send("message_start", { type: "message_start", message: { id: `msg_stub_${requests}`, type: "message", role: "assistant", model: "claude-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
    const next = steps[step];
    if (next) {
      send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `toolu_stub_${name}_${step}_${requests}`, name: next.name, input: {} } });
      send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(next.input) } });
    } else {
      send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "done" } });
    }
    send("content_block_stop", { type: "content_block_stop", index: 0 });
    send("message_delta", { type: "message_delta", delta: { stop_reason: next ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
    send("message_stop", { type: "message_stop" });
    res.end();
  });
});
// Every answer closes its connection: Claude must never reuse a socket the stub's keep-alive timer
// (5 s) is closing, which it reads as "Connection dropped (ECONNRESET)" and, with no retries, ends the turn.
const stubUrl = await new Promise<string>((resolve) => stub.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(stub.address() as { port: number }).port}`)));
/** Claude at the stub, nothing else: what both the instance environment and the bots settings say. */
const STUB_ENV: Record<string, string> = {
  ANTHROPIC_BASE_URL: stubUrl,
  ANTHROPIC_API_KEY: "sk-ant-rules-e2e-not-a-key",
  CLAUDE_CODE_USE_BEDROCK: "0",
  CLAUDE_CODE_USE_VERTEX: "0",
  CLAUDE_CODE_MAX_RETRIES: "0",
  DISABLE_TELEMETRY: "1",
  DISABLE_AUTOUPDATER: "1",
  DISABLE_ERROR_REPORTING: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
};

// ---- a private launcher and T3 ---------------------------------------------------------------
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-rules-e2e-")));
fs.chmodSync(scratch, 0o700);
// The sandbox tools (bwrap, socat and their manifest), writable as the launcher keeps them: the
// sandbox is required. None on a host with a system bwrap.
seedSandboxTools(scratch);
// `claude` on every PATH below is the native binary itself (nativeClaudeBin refuses otherwise): never a wrapper.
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

try {
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, stub model ${stubUrl}, Claude ${native.version} (${native.path}); state ${scratch}`);
  openbots("start", "--no-web", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  // The stub in the bots settings' env too (an ensure keeps keys it does not own).
  const settingsFile = path.join(ensured.value.configDir, "settings.json");
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { env?: Record<string, string> };
  settings.env = { ...(settings.env ?? {}), ...STUB_ENV };
  // No WebFetch preflight (its domain check calls api.anthropic.com): this run reaches no outside host.
  (settings as Record<string, unknown>).skipWebFetchPreflight = true;
  fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  const info = await control.ensureBotsProvider();
  if (!info.ok) throw new Error(`ensure: ${info.error}`);
  const kept = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { env?: Record<string, string> };
  check("setup: the bots settings point Claude at the stub (and nothing else)", kept.env?.ANTHROPIC_BASE_URL === stubUrl && kept.env?.CLAUDE_CODE_USE_BEDROCK === "0", kept.env);
  // claude-bots in the private T3, the way bot-web's Set up registers it, plus the stub env and this native binary first on PATH.
  // The launcher's own environment, PATH included (its pickup rewrites any other, and that rewrite
  // ends the turn under way: launcherClaudePath), plus the stub's.
  const environment = [...info.value.providerEnvironment.map((entry) => (entry.name === "PATH" ? { name: "PATH", value: launcherClaudePath(entry.value) } : entry)), ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))];
  // From our registration on, the launcher's pickup has nothing to rewrite (checked at the end).
  const supervisorLog = path.join(scratch, "logs", "supervisor.log");
  const pickupFrom = fs.existsSync(supervisorLog) ? fs.statSync(supervisorLog).size : 0;
  const pickupRewrites = () => (fs.existsSync(supervisorLog) ? fs.readFileSync(supervisorLog, "utf8").slice(pickupFrom).split("\n").filter((line) => /providers: updated claude-bots/.test(line)) : []);
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(info.value.configDir, environment, true)));
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.refreshProvider("claude-bots"));

  // ---- a Bot on claude-bots ----------------------------------------------------------------------
  const slug = "rules-qa";
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  folder = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  fs.mkdirSync(path.join(folder, "notes"), { recursive: true });
  const MODEL = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Rules QA", description: "QA Bot for saved approval rules.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa rules-e2e" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: MODEL, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: MODEL, now: new Date().toISOString() })), { create: true });
  check("setup: BotState saved", saved.ok, saved.ok ? undefined : saved.error);
  // The Bot asks for everything (permission level "ask"): a saved rule is then the only thing that
  // answers a card for it. At the default ("important") its level would allow these edits, commands
  // and fetches itself before any card waited (docs/design/permissions-v07.md).
  const asks = await control.permissions.setBot(slug, "ask");
  check('setup: the Bot\'s permission level is "ask"', asks.ok && asks.value.bots[slug] === "ask", asks.ok ? asks.value : asks.error);
  // The Bot folder's own settings and shell (an ensure after the folder exists).
  await control.ensureBotsProvider();

  const chatNow = () => withT3Script(t3(), (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
  /** The next open approval card not seen yet, or null after `ms`. */
  const nextCard = async (seen: Set<string>, ms = 60_000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const chat = await chatNow();
      const card = chat.pending.approvals.find((approval) => approval.live && !seen.has(approval.requestId));
      if (card) {
        seen.add(card.requestId);
        return { chat, card };
      }
      await sleep(400);
    }
    return null;
  };
  /** Whether `requestId` is answered (no longer open) within `ms`, with no one but the launcher answering. */
  const closedWithin = async (requestId: string, ms: number) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (!(await chatNow()).pending.approvals.some((approval) => approval.requestId === requestId)) return true;
      await sleep(250);
    }
    return false;
  };
  /**
   * When no card came: what the turn did (its run record, the error the server recorded, the
   * stub's requests since the send and Claude's transcript of the session), so a failure names its cause.
   */
  const whyNoCard = async (label: string, askedBefore: number) => {
    const chat = await chatNow();
    const run = chat.runs.at(-1);
    say(`      ${label} no card: the turn's run ${JSON.stringify(run ?? null)}; stub requests since the send ${requests - askedBefore}`);
    say(`      ${label} its items: ${JSON.stringify(chat.items.filter((item) => item.runId === run?.id).map((item) => (item.kind === "error" ? { kind: "error", code: item.code, failureClass: item.failureClass, message: item.message } : { kind: item.kind, text: "text" in item ? String(item.text).slice(0, 200) : undefined, status: "status" in item ? item.status : undefined })))}`);
    const projects = path.join(scratch, "claude-bots", "projects");
    const transcripts = fs.existsSync(projects) ? fs.readdirSync(projects, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".jsonl")).map((name) => path.join(projects, name)) : [];
    const newest = transcripts.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (newest !== undefined) for (const line of fs.readFileSync(newest, "utf8").trim().split("\n").slice(-8)) say(`      ${label} transcript entry: …${line.slice(-400)}`);
    // Why a turn could not start is only in the server's log (T3 keeps the cause out of the chat):
    // its warnings and errors, and the launcher's, never a pairing or token line.
    for (const [name, file] of [["server", "server.log"], ["launcher", "supervisor.log"]] as const) {
      const log = path.join(scratch, "logs", file);
      const all = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n") : [];
      // Each warning or error with the lines after it (T3 prints its fields below the message).
      const picked = new Set<number>();
      all.forEach((line, index) => {
        const header = name === "server" ? /^\[[\d:.]+\] (WARN|ERROR|FATAL)\b/.test(line) : /error|fail|couldn't|can't/i.test(line);
        if (header && !/keep-awake|OTEL/.test(line)) for (let at = index; at < Math.min(all.length, index + (name === "server" ? 12 : 1)); at += 1) picked.add(at);
      });
      const lines = [...picked].sort((a, b) => a - b).map((index) => all[index]!).filter((line) => !/token|pair/i.test(line));
      for (const line of lines.slice(-120)) say(`      ${label} ${name} log: ${line.slice(0, 500)}`);
    }
  };
  const seen = new Set<string>();
  /** Sends `prompt` once the last turn has ended, as a person does after its reply (a send into a turn still ending is queued behind it). */
  const sendWhenIdle = async (prompt: string) => {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline && (await chatNow()).activity.working) await sleep(300);
    await withT3Script(t3(), (client) => client.send(threadId, prompt));
  };
  const ruleFlow = async (label: string, prompt: string, expectKind: string) => {
    const asked = requests;
    await sendWhenIdle(prompt);
    const first = await nextCard(seen);
    check(`${label}: the first card arrives (${expectKind})`, first?.card.requestKind === expectKind, first?.card ?? "no card");
    if (!first) {
      await whyNoCard(label, asked);
      return null;
    }
    // The launcher's answerer may still be connecting to the private T3 (it backs off while T3 starts).
    let offer = await control.rules.check(slug, { threadId, requestId: first.card.requestId });
    for (let tries = 0; tries < 30 && offer.ok && !offer.value.offered && /not connected/.test(offer.value.reason ?? ""); tries += 1) {
      await sleep(1000);
      offer = await control.rules.check(slug, { threadId, requestId: first.card.requestId });
    }
    check(`${label}: the launcher offers "Always allow" for it, with the exact bytes`, offer.ok && offer.value.offered && offer.value.exact !== null, offer.ok ? offer.value : offer.error);
    if (!offer.ok || offer.value.exact === null) return null;
    const created = await control.rules.create(slug, { threadId, requestId: first.card.requestId }, offer.value.exact);
    check(`${label}: "Always allow" saves the rule and answers the card Allow once`, created.ok && created.value.answered && (await closedWithin(first.card.requestId, 10_000)), created.ok ? { rule: created.value.rule?.match, answered: created.value.answered } : created.error);
    if (!created.ok) return null;
    // The second matching card: the launcher's answerer takes it (often before this script sees it open).
    const deadline = Date.now() + 20_000;
    let use = null as null | { requestId: string; ruleId: string };
    while (Date.now() < deadline && use === null) {
      const uses = await control.rules.uses(slug, threadId);
      use = uses.ok ? (uses.value.find((entry) => entry.ruleId === created.value?.rule?.id && entry.requestId !== first.card.requestId) ?? null) : null;
      if (use === null) await sleep(300);
    }
    check(`${label}: the rules answerer answers the second matching card by the rule (in the audit), with no one touching it`, use !== null, use ?? "no use");
    if (use === null) return null;
    seen.add(use.requestId);
    check(`${label}: that card is closed in T3 (answered through T3)`, await closedWithin(use.requestId, 10_000));
    return use;
  };

  await ruleFlow("edit", "SCRIPT-edit", "file-change");
  const other = await nextCard(seen, 30_000);
  check("edit: a write to another file waits for the user (no rule for it)", other !== null && !(await closedWithin(other.card.requestId, 4_000)), other?.card ?? "no card");
  if (other) await withT3Script(t3(), (client) => client.respond(threadId, other.card.requestId, "decline"));
  check("edit: notes/a.md holds the second write (the rule's)", fs.existsSync(path.join(folder, "notes", "a.md")) && fs.readFileSync(path.join(folder, "notes", "a.md"), "utf8") === "two\n");
  check("edit: notes/other.md was never written", !fs.existsSync(path.join(folder, "notes", "other.md")));

  await ruleFlow("cmd", "SCRIPT-cmd", "command");
  check("cmd: notes/c.txt exists", fs.existsSync(path.join(folder, "notes", "c.txt")));

  // WebFetch: T3 shows it as a `command` card with no URL; the launcher reads it from Claude's own record.
  const webOffer = async (requestId: string) => control.rules.check(slug, { threadId, requestId });
  const webUse = await ruleFlow("web", "SCRIPT-web", "command");
  const elsewhere = await nextCard(seen, 30_000);
  check("web: a fetch from another host (a sibling subdomain) waits for the user", elsewhere !== null && !(await closedWithin(elsewhere.card.requestId, 4_000)), elsewhere?.card ?? "no card");
  if (elsewhere) {
    const offered = await webOffer(elsewhere.card.requestId);
    check("web: that card is offered as its own host, not the rule's (and named a WebFetch from Claude's record)", offered.ok && offered.value.exact === "elsewhere.rules-e2e.invalid" && offered.value.tool === "WebFetch", offered.ok ? offered.value : offered.error);
    await withT3Script(t3(), (client) => client.respond(threadId, elsewhere.card.requestId, "decline"));
  }
  const listed = await control.rules.list(slug);
  const webRule = listed.ok ? listed.value.rules.find((rule) => rule.kind === "web-host") : undefined;
  check("web: the rule names the host and port alone (no path)", webUse !== null && JSON.stringify(webRule?.match) === JSON.stringify({ host: "docs.rules-e2e.invalid", port: 443 }), webRule?.match ?? "no web-host rule");
  check("the Rules section lists the three rules, each used once", listed.ok && listed.value.rules.length === 3 && listed.value.rules.every((rule) => rule.uses === 1), listed.ok ? listed.value.rules.map((rule) => [rule.kind, rule.match, rule.uses]) : listed.error);

  // ---- Allow next time (QA RQ-02): cards the server closed with nobody's answer ------------------
  /** The launcher's offer for a card, asked again while its answerer (re)connects to T3. */
  const offerFor = async (requestId: string) => {
    let offer = await control.rules.check(slug, { threadId, requestId });
    for (let tries = 0; tries < 40 && offer.ok && !offer.value.offered && /not connected/.test(offer.value.reason ?? ""); tries += 1) {
      await sleep(1000);
      offer = await control.rules.check(slug, { threadId, requestId });
    }
    return offer;
  };
  /** Whether the run that asked has ended (stopped or interrupted) within `ms`. */
  const runEnded = async (ms: number) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const chat = await chatNow();
      if (!chat.activity.working) return chat;
      await sleep(300);
    }
    return null;
  };
  const rulesNow = async () => {
    const result = await control.rules.list(slug);
    return result.ok ? result.value.rules : [];
  };

  // A Stop while the card waits, the way bot-web's Stop does it (interrupt, then `cancel` to the card T3 leaves open).
  await sendWhenIdle("SCRIPT-next");
  const stopped = await nextCard(seen);
  check("next: the card arrives (command)", stopped?.card.requestKind === "command", stopped?.card ?? "no card");
  if (stopped) {
    await withT3Script(t3(), (client) => client.interrupt(threadId));
    await withT3Script(t3(), (client) => client.respond(threadId, stopped.card.requestId, "cancel")).catch(() => undefined);
    const after = await runEnded(20_000);
    check("next: the Stop closes the card (no longer pending)", after !== null && !after.pending.approvals.some((approval) => approval.requestId === stopped.card.requestId), after?.requests.find((request) => request.id === stopped.card.requestId) ?? "still working");
    const offer = await offerFor(stopped.card.requestId);
    check('next: the launcher offers "Allow next time" for the stopped card (read back from T3, raw call checked)', offer.ok && offer.value.offered && offer.value.next && offer.value.exact === "touch notes/next.txt" && !offer.value.saved, offer.ok ? offer.value : offer.error);
    const always = offer.ok && offer.value.exact !== null ? await control.rules.create(slug, { threadId, requestId: stopped.card.requestId }, offer.value.exact) : null;
    check('next: "Always allow" on the closed card is refused', always !== null && !always.ok, always?.ok ? always.value : always?.error);
    const saved = offer.ok && offer.value.exact !== null ? await control.rules.create(slug, { threadId, requestId: stopped.card.requestId }, offer.value.exact, { nextTime: true }) : null;
    check("next: Allow next time saves the rule and answers nothing", saved?.ok === true && saved.value.answered === false && saved.value.rule?.kind === "command", saved?.ok ? { answered: saved.value.answered, match: saved.value.rule?.match } : saved?.error);
    const again = await offerFor(stopped.card.requestId);
    check("next: the stopped card now says its rule is saved", again.ok && again.value.saved, again.ok ? again.value : again.error);
    check("next: notes/next.txt was not made by the Stopped card", !fs.existsSync(path.join(folder, "notes", "next.txt")));
    // The same command next turn: the rule answers it, with no one touching it.
    const ruleId = saved?.ok ? saved.value.rule?.id : undefined;
    await sendWhenIdle("SCRIPT-next");
    const deadline = Date.now() + 30_000;
    let use = null as null | { requestId: string };
    while (Date.now() < deadline && use === null) {
      const uses = await control.rules.uses(slug, threadId);
      use = uses.ok ? (uses.value.find((entry) => entry.ruleId === ruleId) ?? null) : null;
      if (use === null) await sleep(300);
    }
    check("next: the next turn's same command is answered by the rule", use !== null, use ?? "no use");
    if (use) seen.add(use.requestId);
    const made = Date.now() + 15_000;
    while (Date.now() < made && !fs.existsSync(path.join(folder, "notes", "next.txt"))) await sleep(300);
    check("next: notes/next.txt exists (the rule's)", fs.existsSync(path.join(folder, "notes", "next.txt")));
    await runEnded(20_000);
  }

  // A server restart while the card waits: T3 closes it ("the server restarted").
  await sendWhenIdle("SCRIPT-restart");
  const cut = await nextCard(seen);
  check("restart: the card arrives (command)", cut?.card.requestKind === "command", cut?.card ?? "no card");
  if (cut) {
    openbots("restart", "--no-web", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
    let closed = null as null | ThreadChatView["requests"][number];
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && closed === null) {
      try {
        const chat = await chatNow();
        const request = chat.requests.find((entry) => entry.id === cut.card.requestId) ?? null;
        if (request !== null && request.status !== "pending" && !chat.pending.approvals.some((approval) => approval.requestId === cut.card.requestId)) closed = request;
      } catch {
        // T3 is still starting
      }
      if (closed === null) await sleep(1000);
    }
    check("restart: the server closed the card with nobody's answer", closed !== null && closed.decision === null, closed ?? "still open");
    const offer = await offerFor(cut.card.requestId);
    check('restart: the launcher offers "Allow next time" for it', offer.ok && offer.value.offered && offer.value.next && offer.value.exact === "mkdir -p notes/after-restart", offer.ok ? offer.value : offer.error);
    const saved = offer.ok && offer.value.exact !== null ? await control.rules.create(slug, { threadId, requestId: cut.card.requestId }, offer.value.exact, { nextTime: true }) : null;
    check("restart: Allow next time saves its rule and answers nothing", saved?.ok === true && saved.value.answered === false, saved?.ok ? saved.value.rule?.match : saved?.error);
    check("restart: notes/after-restart was not made", !fs.existsSync(path.join(folder, "notes", "after-restart")));
    // The audit's `created` line says the rule came from "Allow next time" (an Always allow rule's doesn't).
    const auditLines = fs.readFileSync(path.join(scratch, "rules", `${slug}.audit.jsonl`), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { event?: string; requestId?: string; nextTime?: boolean; kind?: string });
    const createdLines = auditLines.filter((line) => line.event === "created");
    check(
      "restart: the audit's created line says nextTime (Always allow's lines don't)",
      createdLines.find((line) => line.requestId === cut.card.requestId)?.nextTime === true && createdLines.filter((line) => line.nextTime === true).length === 2,
      createdLines.map((line) => [line.kind, line.nextTime ?? false]),
    );
  }
  // A WebSearch whose query reads like a URL (QA-2 item 4): T3 shows it exactly like a WebFetch
  // (prompt and pattern are the query, no tool name), so only Claude's own record tells them apart.
  await sendWhenIdle("SCRIPT-search");
  let searched = await nextCard(seen, 45_000);
  check("search: the WebSearch card arrives (command)", searched?.card.requestKind === "command", searched?.card ?? "no card");
  if (searched) {
    // The card can show before T3 has filled in its prompt (a runner saw it empty twice in 24): read it again until it has one.
    const shownAt = Date.now();
    while (searched.card.prompt == null && Date.now() - shownAt < 10_000) {
      await sleep(200);
      const chat = await chatNow();
      const again = chat.pending.approvals.find((approval) => approval.requestId === searched!.card.requestId);
      if (again) searched = { chat, card: again };
    }
    say(`      search: the card's prompt was there ${Date.now() - shownAt} ms after the card`);
    const item = searched.chat.items.find((entry) => entry.kind === "web_search" && entry.nativeId === searched.card.nativeId) ?? null;
    check("search: T3 shows it like a fetch (its prompt and pattern are the URL-shaped query)", item?.kind === "web_search" && item.patterns[0] === searched.card.prompt && /^https:/.test(searched.card.prompt ?? ""), { prompt: searched.card.prompt, item });
    const offer = await offerFor(searched.card.requestId);
    check("search: the launcher names the tool from Claude's record (WebSearch) and offers no rule", offer.ok && !offer.value.offered && offer.value.tool === "WebSearch", offer.ok ? offer.value : offer.error);
    const titleOf = (tool: string | null) =>
      createBotFeedDeriver()(searched.chat, { expandedRunIds: new Set(), now: Date.now(), ...(tool === null ? {} : { webTools: { [searched.card.requestId]: tool } }) }).find((row) => row.kind === "approval" && row.approval.requestId === searched.card.requestId);
    const withTool = titleOf(offer.ok ? offer.value.tool : null);
    check('search: its card reads "Search the web?", never "Fetch a web page?"', withTool?.kind === "approval" && withTool.title === "Search the web?", withTool?.kind === "approval" ? withTool.title : withTool);
    const without = titleOf(null);
    check('search: without the recorded tool it reads "Use the web?" (no guess from the URL)', without?.kind === "approval" && without.title === "Use the web?", without?.kind === "approval" ? without.title : without);
    await withT3Script(t3(), (client) => client.respond(threadId, searched.card.requestId, "decline"));
  }
  const finalRules = await rulesNow();
  check("the Rules section lists five rules (the two from closed cards included)", finalRules.length === 5, finalRules.map((rule) => [rule.kind, rule.match, rule.uses]));
  say(`stub model requests: ${requests} (no other model was reachable)`);
  // What the pickup changed: each entry whose value differs from what this script registered.
  const t3Instance = (() => {
    try {
      return (JSON.parse(fs.readFileSync(path.join(scratch, "t3home", "userdata", "settings.json"), "utf8")) as { providerInstances?: Record<string, { environment?: Array<{ name: string; value?: string }> }> }).providerInstances?.["claude-bots"]?.environment ?? [];
    } catch {
      return [];
    }
  })();
  const changed = [...new Set([...environment.map((entry) => entry.name), ...t3Instance.map((entry) => entry.name)])].filter((name) => environment.find((entry) => entry.name === name)?.value !== t3Instance.find((entry) => entry.name === name)?.value);
  check("setup: the launcher's provider pickup never rewrote the instance under the turns (a rewrite ends every turn under way)", pickupRewrites().length === 0, { rewrites: pickupRewrites(), changed });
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
  else removeState(scratch);
}
say(failures === 0 ? "rules e2e: all checks passed" : `rules e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
