#!/usr/bin/env node
// QA pass 2's runtime fixes end to end through REAL T3 and the native Claude binary with a STUB
// model (no model call, no credentials; the stub approach of rules-e2e.ts). A private throwaway
// stack (this checkout's launcher, a scratch state dir, its own ports; never 3773/3774 or the
// shared 4773/4779/5174):
//   B2  a side chat's delete after one turn: Claude's closing session writes the deleted
//       transcript again (its last prompt, no working folder); the launcher's re-sweep removes it,
//       since the server's record names that session as the chat's;
//   B4  a model the API doesn't have (the stub answers 404 not_found_error, as the Anthropic API
//       does): the feed shows no reply of the Bot's, one "isn't available" card with the switch
//       and no Try again on that model; another 4xx is a card with no Try again; a 5xx keeps it;
//   B3  a host whose models are restricted (the bots settings' modelOverrides, as on Bedrock), a
//       Bot stored on a model outside them: its chat shows the calm card, a message sends nothing,
//       readiness flags the Bot, and the card's switch moves it to a model that runs here, after
//       which the message goes (in headless Chrome, against the web app this launcher serves:
//       `node scripts/ws.mjs build @open-bots/bot-web` first); a pending intro waits and then goes
//       on the new model; and a routine of another Bot on its own unavailable model, due a minute
//       after it is made: the launcher's model guard pauses it before it falls due, it never runs,
//       its row says "Paused: <model> isn't available on this computer", Resume refuses, readiness
//       names it.
//
//   node scripts/qa/runtime-fixes-e2e.ts [--t3-port 4893 --control-port 4894 --web-port 5293] [--claude <native binary>] [--out DIR] [--keep] [--only b2,b3,b4]
//   node scripts/qa/runtime-fixes-e2e.ts --real    B2 with ONE real turn on the host's own Haiku (only when asked)
import "../lib/privateHome.mjs";

import { execFileSync, spawn, spawnSync } from "node:child_process";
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
import { findNativeClaude, nativeClaudeBin } from "../lib/nativeClaude.mjs";
import { seedSandboxTools } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4893" },
    "control-port": { type: "string", default: "4894" },
    "web-port": { type: "string", default: "5293" },
    claude: { type: "string" },
    out: { type: "string", default: path.join(os.tmpdir(), "runtime-fixes-shots") },
    keep: { type: "boolean", default: false },
    /** Which parts to run: b2, b3, b4 (comma-separated; default all). */
    only: { type: "string", default: "b2,b3,b4" },
    /**
     * B2 only, on the REAL provider (ONE real turn, the host's own Haiku: the launcher's
     * environment, no stub); stops before any model call unless the server reports the instance
     * authenticated. Only when asked.
     */
    real: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"], values["web-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared stack)`);
}
const native = findNativeClaude(values.claude) as { path?: string; version?: string; error?: string };
if (!native.path) {
  console.log(`no native Claude here (${native.error}): nothing to check`);
  process.exit(2);
}
const real = values.real === true;
const parts = real ? new Set(["b2"]) : new Set(values.only!.split(",").map((part) => part.trim().toLowerCase()));
const withWeb = fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"));
if (parts.has("b3") && !withWeb) throw new Error("b3 drives the web app: build it first (node scripts/ws.mjs build @open-bots/bot-web)");
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 700)})` : ""}`);
};
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });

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
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-runtime-e2e-")));
fs.chmodSync(scratch, 0o700);
// The sandbox tools (a host without a system bwrap), writable as the launcher keeps them, so the
// scratch dir can be removed after (a plain copy kept the read-only modes: rm failed with EACCES).
seedSandboxTools(scratch);
const env: Record<string, string | undefined> = {
  ...process.env,
  ...(real ? {} : STUB_ENV),
  // Real: the server's own `claude` (the host's wrapper, its routing), as an install runs it.
  // `claude` is the native binary itself (nativeClaudeBin refuses otherwise): never a wrapper on PATH.
  PATH: real ? process.env.PATH : `${nativeClaudeBin(native.path!, path.join(scratch, "claude-bin"), process.env.PATH ?? "")}${path.delimiter}${process.env.PATH ?? ""}`,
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

type Step = Record<string, unknown>;
const json = (label: string, body: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
const until = (expression: string, ms = 20_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { if (${expression} || Date.now() - t0 > ${ms}) resolve('noop'); else setTimeout(tick, 200); }; tick(); })`,
});
async function browse(name: string, steps: ReadonlyArray<Step>): Promise<Map<string, unknown>> {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const file = path.join(scratch, `steps-${name}.json`);
  fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1_500 }, { dark: true }, ...steps]), { mode: 0o600 });
  const stdout = await new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "90000"], { stdio: ["ignore", "pipe", "inherit"] });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.on("close", () => resolve(text));
  });
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> } = {};
  try {
    report = JSON.parse(stdout);
  } catch {
    report = { error: `unreadable browser report: ${stdout.slice(0, 400)}` };
  }
  check(`browser session ${name} finished`, !report.error, report.error);
  check(`browser session ${name}: no page errors`, (report.pageErrors ?? []).length === 0, report.pageErrors);
  return new Map(
    (report.evals ?? [])
      .filter((value) => value !== "noop")
      .flatMap((value) => {
        try {
          const parsed = JSON.parse(value) as { label: string; value: unknown };
          return [[parsed.label, parsed.value] as const];
        } catch {
          return [];
        }
      }),
  );
}

const rowsOf = (chat: ThreadChatView): ReadonlyArray<BotFeedRow> => createBotFeedDeriver()(chat, { expandedRunIds: new Set(), now: Date.now(), locale: "en-US", timeZone: "UTC" });
const only = <K extends BotFeedRow["kind"]>(rows: ReadonlyArray<BotFeedRow>, kind: K) => rows.filter((row): row is Extract<BotFeedRow, { kind: K }> => row.kind === kind);

try {
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, stub model ${stubUrl}, Claude ${native.version} (${native.path}); state ${scratch}`);
  openbots("start", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, ...(withWeb ? ["--web-port", values["web-port"]!] : ["--no-web"]));
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  const settingsFile = path.join(ensured.value.configDir, "settings.json");
  const editSettings = (change: (settings: Record<string, unknown>) => void) => {
    const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
    change(settings);
    fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  };
  if (!real) {
    editSettings((settings) => {
      settings.env = { ...((settings.env as Record<string, string> | undefined) ?? {}), ...STUB_ENV };
    });
  }
  const info = await control.ensureBotsProvider();
  if (!info.ok) throw new Error(`ensure: ${info.error}`);
  // Real: the launcher-managed environment as it is (bot-web's Set up); stub: the native binary first, the stub's env.
  const environment = real
    ? [...info.value.providerEnvironment]
    : [...info.value.providerEnvironment.map((entry) => (entry.name === "PATH" ? { name: "PATH", value: launcherClaudePath(entry.value) } : entry)), ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))];
  // From our registration on, the launcher's pickup has nothing to rewrite (checked at the end).
  const supervisorLog = path.join(scratch, "logs", "supervisor.log");
  const pickupFrom = fs.existsSync(supervisorLog) ? fs.statSync(supervisorLog).size : 0;
  const pickupRewrites = () => (fs.existsSync(supervisorLog) ? fs.readFileSync(supervisorLog, "utf8").slice(pickupFrom).split("\n").filter((line) => /providers: updated claude-bots/.test(line)) : []);
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(info.value.configDir, environment, true)));
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.refreshProvider("claude-bots"));
  let realModel: { instanceId: string; model: string } | null = null;
  if (real) {
    // Readiness is the server's call: no model call unless it reports the instance logged in.
    let auth: string | null = null;
    for (let tries = 0; tries < 40 && auth !== "authenticated"; tries += 1) {
      const providers = await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.providers);
      auth = providers.find((provider) => provider.instanceId === "claude-bots")?.authStatus ?? null;
      if (auth !== "authenticated") await sleep(1_500);
    }
    if (auth !== "authenticated") throw Object.assign(new Error(`claude-bots isn't logged in on this host (${auth ?? "not listed"}): no model call made`), { notReady: true });
    const models = info.value.models;
    const slug = models?.hostHaiku ?? models?.available.find((entry) => /haiku/.test(entry)) ?? "claude-haiku-5-5";
    realModel = { instanceId: "claude-bots", model: slug };
    say(`REAL provider: one turn on ${slug} (logged in: ${auth})`);
  }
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

  // ---- B2: a side chat's delete, and the transcript its closing session writes again --------------
  if (parts.has("b2")) {
    const B2_MODEL = realModel ?? HAIKU;
    const bot = await makeBot("delete-check", "Delete Check", B2_MODEL);
    const projects = path.join(scratch, "claude-bots", "projects");
    const sessionsNow = () =>
      fs.existsSync(projects)
        ? fs.readdirSync(projects).flatMap((key) => (fs.statSync(path.join(projects, key)).isDirectory() ? fs.readdirSync(path.join(projects, key)).filter((name) => name.endsWith(".jsonl")).map((name) => path.join(projects, key, name)) : []))
        : [];
    const before = new Set(sessionsNow());
    const side = await withT3Script(t3(), (client) => client.launchThread({ projectId: bot.projectId, title: "New chat", model: B2_MODEL, runtimeMode: "approval-required" }));
    const asked = modelsAsked.length;
    await withT3Script(t3(), (client) => client.send(side, real ? "Reply with just the word: ok" : "hello from a side chat"));
    const chat = await settled(side, 1, real ? 120_000 : 60_000);
    const transcripts = sessionsNow().filter((file) => !before.has(file));
    // What the turn did, every run: the stub's requests for it, and when the run failed, what the
    // server recorded and what Claude wrote (the transcript and T3's log are removed just after).
    say(`      B2 the turn: run ${chat.runs.at(-1)?.status}; stub requests ${modelsAsked.length - asked} (${modelsAsked.slice(asked).join(", ")})`);
    if (chat.runs.at(-1)?.status !== "completed") {
      say(`      B2 items: ${JSON.stringify(chat.items.map((item) => (item.kind === "error" ? { kind: "error", code: item.code, failureClass: item.failureClass, message: item.message, detail: (item as { detail?: unknown }).detail ?? null } : { kind: item.kind, text: "text" in item ? String(item.text).slice(0, 300) : undefined })))}`);
      for (const file of transcripts) {
        const lines = fs.readFileSync(file, "utf8").trim().split("\n");
        say(`      B2 transcript ${path.basename(file)}: ${lines.length} entries: ${lines.map((line) => { try { const entry = JSON.parse(line) as { type?: string; subtype?: string }; return [entry.type, entry.subtype].filter(Boolean).join("/"); } catch { return "?"; } }).join(" ")}`);
        for (const line of lines.slice(-6)) say(`      B2 transcript entry: …${line.slice(-500)}`);
      }
      // T3 writes its provider log of the chat a moment after the turn: wait for it (5 s at most).
      const providerLogs = path.join(scratch, "t3home", "userdata", "logs", "provider");
      const providerLog = async () => {
        for (let waited = 0; waited <= 5_000; waited += 250) {
          const name = fs.existsSync(providerLogs) ? fs.readdirSync(providerLogs).find((entry) => entry.includes(side)) : undefined;
          if (name !== undefined) return path.join(providerLogs, name);
          await sleep(250);
        }
        return null;
      };
      const logFile = await providerLog();
      const logged = logFile === null ? [] : fs.readFileSync(logFile, "utf8").trim().split("\n");
      say(`      B2 T3's provider log of the chat: ${logFile === null ? `none in ${providerLogs} after 5 s` : `${logged.length} lines`}`);
      for (const line of logged.slice(-30)) say(`      B2 log: ${line.slice(0, 32)} …${line.slice(-500)}`);
      // The server's own log: only its warnings and errors (never its pairing lines).
      const server = path.join(scratch, "logs", "server.log");
      const serverLines = fs.existsSync(server) ? fs.readFileSync(server, "utf8").split("\n").filter((line) => /error|warn|fail|claude/i.test(line) && !/token|pair/i.test(line)) : [];
      for (const line of serverLines.slice(-20)) say(`      B2 server log: ${line.slice(0, 400)}`);
    }
    check(`B2: the side chat's turn completed (${real ? "real model" : "stub reply"})`, chat.runs.at(-1)?.status === "completed", chat.runs.at(-1));
    check("B2: the turn left one Claude transcript in the Bot's project dir", transcripts.length === 1, transcripts);
    const transcript = transcripts[0] ?? "";
    const deleted = await control.deleteBotChat(bot.slug, side);
    check("B2: the launcher deletes the chat and its transcript", deleted.ok && deleted.value.deleted && deleted.value.transcripts.sessions === 1, deleted.ok ? deleted.value : deleted.error);
    // Watch the file: the closing session writes it again; the re-sweeps (3 s, 15 s) must take it.
    const seen: Array<{ readonly ms: number; readonly bytes: number | null }> = [];
    const t0 = Date.now();
    let rewritten: string | null = null;
    while (Date.now() - t0 < 20_000) {
      const bytes = fs.existsSync(transcript) ? fs.statSync(transcript).size : null;
      if (bytes !== null && rewritten === null) rewritten = fs.readFileSync(transcript, "utf8");
      if (seen.length === 0 || seen.at(-1)!.bytes !== bytes) seen.push({ ms: Date.now() - t0, bytes });
      await sleep(100);
    }
    say(`      B2 transcript after the delete: ${JSON.stringify(seen)}`);
    if (rewritten !== null) say(`      B2 the rewritten file's entries: ${rewritten.trim().split("\n").map((line) => Object.keys(JSON.parse(line) as object).join(",")).join(" | ")}`);
    check("B2: the deleted chat's transcript is gone 20 s after the delete (whatever the closing session wrote)", !fs.existsSync(transcript), seen);
    const log = fs.existsSync(path.join(scratch, "logs", "supervisor.log")) ? fs.readFileSync(path.join(scratch, "logs", "supervisor.log"), "utf8") : "";
    check("B2: no re-sweep kept it (no \"records no working folder\" in the launcher's log)", !/records no working folder/.test(log), log.split("\n").filter((line) => /deleted chat/.test(line)).slice(-3));
  }

  // ---- B4: a turn the provider fails: the server's failure, never the Bot's words ----------------
  if (parts.has("b4")) {
    const bot = await makeBot("nope-api", "Nope API", { instanceId: "claude-bots", model: MISSING_MODEL });
    await withT3Script(t3(), (client) => client.send(bot.homeThreadId, "Hello, what can you do?"));
    const chat = await settled(bot.homeThreadId, 1);
    const run = chat.runs.at(-1);
    const error = chat.items.find((item) => item.kind === "error" && item.status === "failed");
    const said = chat.items.filter((item) => item.kind === "assistant").map((item) => (item.kind === "assistant" ? item.text : ""));
    say(`      B4 Claude recorded: run ${run?.status}; reply ${JSON.stringify(said)}; error ${JSON.stringify(error?.kind === "error" ? { code: error.code, failureClass: error.failureClass, message: error.message, retryable: error.retryable } : null)}`);
    check("B4: an unknown model fails the turn (the stub answers 404 not_found_error)", run?.status === "failed" && error !== undefined, run);
    const rows = rowsOf(chat);
    check("B4: the feed shows no reply of the Bot's (Claude's own words for the failure are folded into the card)", only(rows, "assistant").length === 0, only(rows, "assistant").map((row) => row.text));
    const card = only(rows, "error");
    check(
      "B4: one card says the model isn't available, with the raw error folded and the switch (action switch-model)",
      card.length === 1 && card[0]!.action === "switch-model" && card[0]!.title === "This model isn't available on your account" && card[0]!.details !== null && card[0]!.model === MISSING_MODEL,
      card,
    );

    // Other failures on a model that exists: a 4xx a retry can't fix offers no Try again; a 5xx does.
    const good = await makeBot("api-errors", "API Errors", HAIKU);
    await withT3Script(t3(), (client) => client.send(good.homeThreadId, "SCRIPT-badreq please"));
    const bad = rowsOf(await settled(good.homeThreadId, 1));
    const badCard = only(bad, "error");
    check("B4: a 400 the request can't get past: a card, no reply of the Bot's, no Try again", badCard.length === 1 && only(bad, "assistant").length === 0 && badCard[0]!.canRetry === false && badCard[0]!.action === null, { badCard, replies: only(bad, "assistant").map((row) => row.text) });
    await withT3Script(t3(), (client) => client.send(good.homeThreadId, "SCRIPT-down please"));
    const downChat = await settled(good.homeThreadId, 2);
    say(`      B4 the 4xx/5xx chat: runs ${JSON.stringify(downChat.runs.map((run) => [run.id.slice(-10), run.status]))}; items ${JSON.stringify(downChat.items.map((item) => [item.kind, item.runId?.slice(-10) ?? null, item.kind === "assistant" ? item.text.slice(0, 60) : item.kind === "error" ? `${item.code} ${item.status}` : item.kind === "user" ? item.text.slice(0, 30) : ""]))}`);
    const down = rowsOf(downChat);
    const downCards = only(down, "error");
    check("B4: a 500: a card with Try again, still no reply of the Bot's", downCards.length === 2 && downCards[1]!.canRetry === true && only(down, "assistant").length === 0, downCards.map((row) => ({ title: row.title, canRetry: row.canRetry, details: row.details })));

    if (withWeb) {
      const web = `http://127.0.0.1:${values["web-port"]}`;
      const cards = `return [...document.querySelectorAll('[data-testid=error-card]')].map((card) => ({ action: card.getAttribute('data-action'), text: card.textContent, retry: [...card.querySelectorAll('button')].some((button) => button.textContent.includes('Try again')), switchTo: card.querySelector('[data-testid=model-switch]')?.textContent ?? null, pick: Boolean(card.querySelector('[data-testid=model-pick]')) }));`;
      const seen = await browse("b4", [
        { goto: `${web}/bots/${bot.slug}` },
        { waitFor: "[data-testid=error-card]" },
        { sleep: 1_500 },
        json("model", `${cards.replace("return ", "const cards = ")} return { cards, said: [...document.querySelectorAll('[data-row=assistant]')].map((row) => row.textContent) };`),
        { screenshot: path.join(out, "b4-model-card-1440-dark.png") },
        { goto: `${web}/bots/${good.slug}` },
        { waitFor: "[data-testid=error-card]" },
        { sleep: 1_500 },
        json("errors", cards),
        { screenshot: path.join(out, "b4-api-errors-1440-dark.png") },
      ]);
      const model = seen.get("model") as { cards: Array<{ action: string | null; text: string; retry: boolean; switchTo: string | null; pick: boolean }>; said: Array<string> } | undefined;
      check(
        "B4 (web): the model card says it plainly, offers Switch and Pick another, no Try again, and no reply bubble of the Bot's",
        model?.cards.length === 1 && model.cards[0]!.action === "switch-model" && /isn't available/.test(model.cards[0]!.text) && model.cards[0]!.switchTo !== null && model.cards[0]!.pick && !model.cards[0]!.retry && model.said.length === 0,
        model,
      );
      const errors = seen.get("errors") as Array<{ action: string | null; text: string; retry: boolean }> | undefined;
      check("B4 (web): the 400 card reads as a refusal with no Try again; the 500 card keeps it", errors?.length === 2 && /refused this message/.test(errors[0]!.text) && !errors[0]!.retry && errors[1]!.retry, errors);
    }
  }

  // ---- B3: a host whose models are restricted, a Bot stored on a model outside them -----------------
  if (parts.has("b3")) {
    // As on Bedrock: the bots settings' modelOverrides name the models that resolve here (an ensure keeps them).
    editSettings((settings) => {
      settings.modelOverrides = { "claude-haiku-5-5": "claude-haiku-5-5", "claude-haiku-4-5": "claude-haiku-4-5" };
    });
    await control.ensureBotsProvider();
    const provider = await control.botsProvider();
    check("B3 setup: the launcher reports the host's models as restricted", provider.ok && provider.value.models?.restricted === true && provider.value.models.available.includes("claude-haiku-5-5"), provider.ok ? provider.value.models : provider.error);
    const STORED = "us.anthropic.claude-nope-9-v1:0";
    // Made in the create form, its intro still "pending": since D54 a new Bot opens on OpenBots' own
    // hello (bot-kit introHello) and sends no intro turn, on this model or any other.
    const bot = await makeBot("bad-model", "Bad Model", { instanceId: "claude-bots", model: STORED }, { intro: { status: "pending" } });
    // Another Bot on a model that works here, with a routine of its own on one this host lacks (review item 3).
    const other = await makeBot("chief-ok", "Chief OK", { instanceId: "claude-bots", model: "claude-haiku-5-5" });
    // Due a minute from now (T3's shortest interval), so it falls due during this run: the launcher's
    // model guard (limits worker, every 30 s) must pause it first (the coordinator's decision).
    const routineMadeAt = Date.now();
    const routine = await withT3Script(t3(), (client) =>
      client.upsertRoutine({ title: "Digest", prompt: "SCRIPT-digest", enabled: true, schedule: { type: "interval", everyMs: 60_000 }, projectId: other.projectId as never, threadId: other.homeThreadId as never, model: { instanceId: "claude-bots", model: "claude-opus-4-1" } }),
    );
    const routineRow = async () => (await withT3Script(t3(), (client) => client.listScheduledTasks)).find((row) => row.id === routine.id) ?? null;
    let guarded = await routineRow();
    while (guarded?.enabled === true && Date.now() - routineMadeAt < 50_000) {
      await sleep(1_000);
      guarded = await routineRow();
    }
    check("B3: the launcher pauses a routine on a model this host lacks before it falls due (within 50 s of a 60 s interval)", guarded?.enabled === false && guarded.runCount === 0, guarded === null ? "gone" : { enabled: guarded.enabled, runCount: guarded.runCount, after: Date.now() - routineMadeAt });
    const askedBefore = modelsAsked.length;
    const web = `http://127.0.0.1:${values["web-port"]}`;
    const seen = await browse("b3", [
      // The desktop Bot panel (its Routines) is closed at rest (simplify-v04 change 1); a stored open opens it.
      { eval: "localStorage.setItem('openbots:details-open', 'true'), 'noop'" },
      { goto: `${web}/bots/${bot.slug}` },
      { waitFor: "[data-testid=model-blocked]" },
      { sleep: 800 },
      json(
        "blocked",
        `const card = document.querySelector('[data-testid=model-blocked]'); const input = document.querySelector('[data-testid=composer-input]'); return { title: card?.querySelector('[data-testid=model-blocked-title]')?.textContent ?? null, text: card?.textContent ?? null, switchText: card?.querySelector('[data-testid=model-blocked-switch]')?.textContent ?? null, pick: Boolean(card?.querySelector('[data-testid=model-blocked-pick]')), disabled: input?.disabled ?? null, placeholder: input?.getAttribute('placeholder') ?? null, send: document.querySelector('[data-testid=composer-send]')?.disabled ?? null };`,
      ),
      { screenshot: path.join(out, "b3-blocked-1440-dark.png") },
      { viewport: [390, 844] },
      { sleep: 600 },
      { screenshot: path.join(out, "b3-blocked-390-dark.png") },
      { viewport: [1440, 900] },
      // A new routine saved on this Bot (its model this host lacks) stays paused, with a toast (review LOW).
      { sleep: 800 },
      { click: "[data-testid=routine-new]" },
      { waitFor: "[data-testid=routine-title]" },
      { type: ["[data-testid=routine-title]", "Weekly"] },
      { type: ["[data-testid=routine-prompt]", "SCRIPT-weekly"] },
      json("draft", `return { enabled: document.querySelector('[data-testid=routine-enabled]')?.getAttribute('aria-checked') ?? document.querySelector('[data-testid=routine-enabled]')?.getAttribute('data-checked') ?? null };`),
      { click: "[data-testid=routine-save]" },
      until("document.body.textContent.includes('Saved paused:')", 15_000),
      json("savedPaused", `return { toast: [...document.querySelectorAll('[data-slot=toast-viewport] > [data-position], [role=status], [role=alert]')].map((node) => node.textContent).find((text) => text.includes('Saved paused:')) ?? null, error: document.querySelector('[data-testid=routine-error]')?.textContent ?? null };`),
      { screenshot: path.join(out, "b3-routine-saved-paused-1440-dark.png") },
      // The full checklist is Settings › Advanced › Diagnostics (v0.4 M5 B; /welcome is the setup wizard).
      { goto: `${web}/settings#diagnostics` },
      { waitFor: "[data-testid=check-first-bot]" },
      until("document.querySelector('[data-testid=check-first-bot]')?.getAttribute('data-status') === 'warning'", 15_000),
      // Open the row (a click while the page still settles can be lost: try until it is open).
      {
        eval: `new Promise((resolve) => { let tries = 0; const tick = () => { const row = document.querySelector('[data-testid=check-first-bot]'); const toggle = row?.querySelector('[data-check-toggle]'); row?.scrollIntoView({ block: 'center' }); if (toggle?.getAttribute('aria-expanded') === 'true' || tries > 10) return resolve('noop'); tries += 1; toggle?.click(); setTimeout(tick, 400); }; tick(); })`,
      },
      // The routines list loads on its own: wait until the row has read it (it names the routine), at most 15 s.
      until("/Digest/.test(document.querySelector('[data-testid=check-first-bot]')?.textContent ?? '')", 15_000),
      json("readiness", `const row = document.querySelector('[data-testid=check-first-bot]'); return { status: row?.getAttribute('data-status') ?? null, text: row?.textContent ?? null };`),
      { screenshot: path.join(out, "b3-readiness-1440-dark.png") },
      // The other Bot's routine row says its model isn't here, and Run now starts nothing: the panel's
      // full Routines sub-page (shell-s3: `?section=routines`), whose rows say the reason in words.
      { goto: `${web}/bots/${other.slug}/edit?section=routines` },
      { waitFor: "[data-testid=routine-row]" },
      { sleep: 800 },
      json("routine", `const row = document.querySelector('[data-testid=routine-row]'); return { flagged: row?.hasAttribute('data-model-unavailable') ?? false, text: row?.textContent ?? null };`),
      { screenshot: path.join(out, "b3-routine-row-1440-dark.png") },
      // Resume refuses until the routine is on a model that works here.
      { click: "[data-testid=routine-row]" },
      { waitFor: "[data-testid=routine-pause]" },
      { sleep: 500 },
      { click: "[data-testid=routine-pause]" },
      until("Boolean(document.querySelector('[data-testid=routine-error]'))", 10_000),
      json("resume", `return { label: document.querySelector('[data-testid=routine-pause]')?.textContent ?? null, error: document.querySelector('[data-testid=routine-error]')?.textContent ?? null };`),
      { screenshot: path.join(out, "b3-routine-resume-refused-1440-dark.png") },
      { press: "Escape" },
      { goto: `${web}/bots/${bot.slug}` },
      { waitFor: "[data-testid=model-blocked-switch]" },
      { click: "[data-testid=model-blocked-switch]" },
      until("!document.querySelector('[data-testid=model-blocked]')", 30_000),
      // Nothing goes out by itself once the Bot is on a model that works here (no intro turn since D54).
      { sleep: 2_500 },
      json("switched", `const input = document.querySelector('[data-testid=composer-input]'); return { blocked: Boolean(document.querySelector('[data-testid=model-blocked]')), disabled: input?.disabled ?? null, chip: document.querySelector('[data-testid=composer]')?.getAttribute('data-model') ?? null };`),
      { type: ["[data-testid=composer-input]", "Hello from a model that runs here"] },
      { press: "Enter" },
      until("[...document.querySelectorAll('[data-row=assistant]')].filter((row) => row.textContent.includes('done')).length >= 1", 30_000),
      { sleep: 1_000 },
      { screenshot: path.join(out, "b3-switched-1440-dark.png") },
    ]);
    const blocked = seen.get("blocked") as { title: string | null; text: string | null; switchText: string | null; pick: boolean; disabled: boolean | null; placeholder: string | null } | undefined;
    check(`B3: the chat shows the calm card "${STORED} isn't available on this computer"`, blocked?.title === `${STORED} isn't available on this computer`, blocked);
    check("B3: it says nothing is sent, and offers the switch to a model that runs here and Pick another", /nothing is sent until Bad Model is on one that works here/.test(blocked?.text ?? "") && blocked?.switchText === "Switch to Claude Haiku 5.5" && blocked?.pick === true, blocked);
    check("B3: the composer sends nothing while it shows (disabled, with the reason)", blocked?.disabled === true && blocked?.placeholder === "Switch to a model that works here", blocked);
    const readiness = seen.get("readiness") as { status: string | null; text: string | null } | undefined;
    check("B3: readiness flags the Bot (Your Bots: a warning naming it, and what to do)", readiness?.status === "warning" && /isn't available on this computer|aren't available on this computer|this computer doesn't have/.test(readiness.text ?? "") && /Bad Model/.test(readiness.text ?? "") && /switch models/.test(readiness.text ?? ""), readiness);
    const switched = seen.get("switched") as { blocked: boolean; disabled: boolean | null; chip: string | null } | undefined;
    // A Bot's chat has no model chip (calm-ui §1.6): the composer's data-model names the model it sends on.
    check("B3: the switch moves the Bot; the card goes and the composer takes messages", switched?.blocked === false && switched.disabled === false && /Haiku 5\.5/.test(switched.chip ?? ""), switched);
    const chat = await settled(bot.homeThreadId, 1, 30_000);
    const firstMessage = chat.items.find((item) => item.kind === "user");
    check(
      "B3: nothing went out while the model was blocked, nor by itself after the switch: the chat's first message is the owner's (no intro turn since D54)",
      firstMessage?.kind === "user" && firstMessage.text.startsWith("Hello from a model that runs here") && chat.runs.length === 1,
      { first: firstMessage?.kind === "user" ? firstMessage.text.slice(0, 40) : firstMessage, runs: chat.runs.map((run) => [run.model, run.status]) },
    );
    check("B3: the message after the switch ran on the model it moved to", chat.runs.length === 1 && chat.runs.every((run) => run.status === "completed" && run.model === "claude-haiku-5-5"), chat.runs);
    check("B3: no turn ever reached the provider on the stored model (no request named it)", !modelsAsked.slice(askedBefore).some((model) => model.includes("nope")), modelsAsked.slice(askedBefore));
    const routineSeen = seen.get("routine") as { flagged: boolean; text: string | null } | undefined;
    check("B3: the paused routine's row gives the reason: \"Paused: claude-opus-4-1 isn't available on this computer\"", routineSeen?.flagged === true && /Paused: claude-opus-4-1 isn't available on this computer/.test(routineSeen.text ?? ""), routineSeen);
    const resume = seen.get("resume") as { label: string | null; error: string | null } | undefined;
    check("B3: Resume refuses until it's switched, and says how", resume?.label === "Resume" && /claude-opus-4-1 isn't available on this computer/.test(resume.error ?? ""), resume);
    check("B3: readiness names that routine too", /Digest/.test(readiness?.text ?? ""), readiness);
    // Past its first due time (and the next): it never fired, and nothing asked for its model.
    const dueBy = routineMadeAt + 75_000;
    if (Date.now() < dueBy) await sleep(dueBy - Date.now());
    const ranRoutine = await withT3Script(t3(), (client) => client.routineRuns(other.homeThreadId));
    const after = await routineRow();
    check("B3: the routine never ran though it fell due, and stays paused (never resumed by the launcher)", ranRoutine.length === 0 && after?.enabled === false && after.runCount === 0 && !modelsAsked.some((model) => model.includes("opus")), { runs: ranRoutine.length, enabled: after?.enabled, runCount: after?.runCount });
    const launcherLog = fs.existsSync(path.join(scratch, "logs", "supervisor.log")) ? fs.readFileSync(path.join(scratch, "logs", "supervisor.log"), "utf8") : "";
    check("B3: the launcher says why it paused it", launcherLog.includes(`routines: paused ${routine.id} of chief-ok: its model claude-opus-4-1 isn't available on this computer`), launcherLog.split("\n").filter((line) => line.includes("routines:")).slice(-3));
    const savedPaused = seen.get("savedPaused") as { toast: string | null; error: string | null } | undefined;
    check("B3: Save on a Bot whose model this host lacks says the routine is saved paused (review LOW)", /Saved paused: us\.anthropic\.claude-nope-9-v1:0 isn't available on this computer/.test(savedPaused?.toast ?? ""), { savedPaused, draft: seen.get("draft") });
    const weekly = (await withT3Script(t3(), (client) => client.listScheduledTasks)).find((row) => row.projectId === bot.projectId && row.title === "Weekly") ?? null;
    const guardLog = fs.existsSync(path.join(scratch, "logs", "supervisor.log")) ? fs.readFileSync(path.join(scratch, "logs", "supervisor.log"), "utf8") : "";
    check("B3: …and it was never turned on (paused, and the launcher never had to pause it)", weekly !== null && weekly.enabled === false && weekly.runCount === 0 && !guardLog.includes(`routines: paused ${weekly.id} `), weekly === null ? "no routine" : { enabled: weekly.enabled, runCount: weekly.runCount });
    const state = await control.botState(bot.slug);
    const storedModel = state.ok ? ((state.value as { model?: string | null }).model ?? null) : null;
    check("B3: the Bot's stored model moved too (its routines follow)", storedModel === "claude-haiku-5-5", state.ok ? storedModel : state.error);
    const introState = state.ok ? ((state.value as { intro?: { status?: string } }).intro?.status ?? null) : null;
    // D54: the hello is OpenBots' own (nothing stored or sent), so the intro stays "pending".
    check("B3: no intro turn was recorded (it stays pending: the hello is OpenBots' own)", introState === "pending", introState);
  }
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
  if ((error as { notReady?: boolean }).notReady) {
    say(`NOT READY  ${(error as Error).message}`);
    failures = -1;
  } else {
    failures += 1;
    say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  }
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
say(`stub model requests: ${requests} (models asked: ${[...new Set(modelsAsked)].join(", ")})`);
say(failures === 0 ? "runtime fixes e2e: all checks passed" : failures < 0 ? "runtime fixes e2e: not ready (no model call)" : `runtime fixes e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : failures < 0 ? 2 : 1);
