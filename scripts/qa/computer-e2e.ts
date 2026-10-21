#!/usr/bin/env node
// Computer use phase 1 end to end through REAL T3 with a STUB model (docs/hld/computer-use.md): no
// model call, no credentials. A private throwaway stack (this checkout's launcher, a scratch state
// dir under ~/opne-bots-dev/scratch, T3 on --t3-port, its control API on --control-port, the BUILT
// bot-web on --web-port; never 3773/3774 or the shared 4773/4779/5174) runs a claude-bots Bot on the
// native Claude binary, its model a local Anthropic Messages stub this script serves. The stub reads
// the last tool results from each request to build its next call (the token and summary of a
// needs_approval answer go back verbatim in preview_confirm).
//
// The Bot's own browser opens two fixture sites, `news.test` and `shop.test`, served by one
// loopback server on --fixture-port. They are reachable only through the computer proxy's explicit
// test allow (a dev launcher with OPEN_BOTS_COMPUTER_TEST_ALLOW set, for this private launcher only;
// computer/proxy.mjs). In order:
//   on:       Computer on through PUT /v1/bots/:bot/computer; the settings pin and allow the server;
//   open:     preview_navigate http://news.test/ → needs_approval → preview_confirm {token, summary} →
//             the card "Allow this in the browser?" with the summary, the token nowhere in the page →
//             Allow once in bot-web → the navigation replays → preview_snapshot {includeImage} → the
//             chat's step rows (bot-kit computerStepText) and the thumbnail (shots/<nativeId>.jpg);
//   page:     Details › Computer: the live page (a painted frame), the site, the steps;
//   held:     Take over → controller "you", "You're using the computer"; the Bot's preview_click
//             answers owner_has_control; Give back → the next click works;
//   shop:     a second site asks again; it sets a cookie → "Signed in to shop.test";
//             Sign out of every site empties it;
//   off:      the UI switch turns it off → the tool answers "off"; the settings no longer allow it.
// With --shots DIR: the Computer page on / held / off / phone (390), dark and light, the card and
// the chat with its thumbnail.
//
//   node scripts/ws.mjs build @open-bots/bot-web                    # the production build (B1)
//   node scripts/qa/computer-e2e.ts [--t3-port 4551 --control-port 4552 --web-port 5551 --fixture-port 4553]
//        [--out DIR] [--shots DIR] [--claude <native binary>] [--keep]
//
// About 3 minutes. Stops the private launcher (its browsers with it), the stub, the fixture server
// and Chrome; deletes the state unless --keep.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { computerStepText } from "../../packages/bot-kit/src/chat/computer.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
// @ts-ignore: plain JS helpers
import { findNativeClaude, nativeClaudeBin } from "../lib/nativeClaude.mjs";
// @ts-ignore: plain JS helpers
import { launchChrome } from "./cdp.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4551" },
    "control-port": { type: "string", default: "4552" },
    "web-port": { type: "string", default: "5551" },
    "fixture-port": { type: "string", default: "4553" },
    out: { type: "string" },
    shots: { type: "string" },
    claude: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"], values["web-port"], values["fixture-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared server)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const native = findNativeClaude(values.claude) as { path?: string; version?: string; error?: string };
if (!native.path) {
  console.log(`no native Claude here (${native.error}): nothing to check`);
  process.exit(2);
}
const startedAt = Date.now();
const out = values.out ? path.resolve(values.out) : null;
if (out) fs.mkdirSync(out, { recursive: true });
const logLines: Array<string> = [];
const say = (text: string) => {
  logLines.push(text);
  process.stdout.write(`${text}\n`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail));
  results.push({ name, ok, detail: text.slice(0, 700) });
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 700)})` : ""}`);
};
const web = `http://127.0.0.1:${values["web-port"]}`;

// ---- the fixture sites (loopback only; the proxy's test allow maps news.test/shop.test here) ------
const PAGE = (title: string, color: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font:18px system-ui,sans-serif;margin:0;background:${color};color:#111}main{padding:48px}h1{font-size:44px;margin:0 0 16px}a{display:inline-block;margin-top:24px;padding:12px 20px;background:#111;color:#fff;border-radius:8px;text-decoration:none}</style></head><body><main>${body}</main></body></html>`;
const fixtureHits: Array<string> = [];
const fixture = http.createServer((req, res) => {
  const host = String(req.headers.host ?? "").split(":")[0]!.toLowerCase();
  fixtureHits.push(`${req.method} ${host}${req.url}`);
  if (host === "news.test") {
    const more = req.url?.startsWith("/more");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE(more ? "More news" : "Morning news", "#fde68a", more ? `<h1>More news</h1><p>The second page.</p>` : `<h1>Morning news</h1><p>Three stories for today.</p><a id="more" href="/more">More stories</a>`));
    return;
  }
  if (host === "shop.test") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "cart=e2e; Path=/; Max-Age=86400" }).end(PAGE("Corner shop", "#bbf7d0", `<h1>Corner shop</h1><p>Your cart is ready.</p>`));
    return;
  }
  res.writeHead(404).end("no such fixture");
});
await new Promise<void>((resolve, reject) => {
  fixture.once("error", reject);
  fixture.listen(Number(values["fixture-port"]), "127.0.0.1", () => resolve());
});
const TEST_ALLOW = JSON.stringify(["news.test", "shop.test"].map((host) => ({ host, port: 80, to: `127.0.0.1:${values["fixture-port"]}` })));

// ---- the stub model (Anthropic Messages, streamed) -----------------------------------------------
type Step = { readonly name: string; readonly input: Record<string, unknown> } | null;
const confirmOf = (text: string): Step => {
  const token = /token "(cu_[A-Za-z0-9_-]{22})"/.exec(text)?.[1];
  const summary = /summary "([\s\S]*?)" exactly as given/.exec(text)?.[1];
  return token && summary ? { name: "mcp__computer__preview_confirm", input: { token, summary } } : null;
};
const nav = (url: string): Step => ({ name: "mcp__computer__preview_navigate", input: { url } });
/** Each script: its next call from the tool results so far (oldest first), or null to end the turn. */
const SCRIPTS: Record<string, (seen: ReadonlyArray<string>) => Step> = {
  open: (seen) => {
    if (seen.length === 0) return nav("http://news.test/");
    if (seen.length === 1) return confirmOf(seen[0]!) ?? { name: "mcp__computer__preview_snapshot", input: { includeImage: true } };
    if (seen.length === 2) return { name: "mcp__computer__preview_snapshot", input: { includeImage: true } };
    return null;
  },
  held: (seen) => (seen.length === 0 ? { name: "mcp__computer__preview_click", input: { selector: "#more" } } : null),
  click: (seen) => (seen.length === 0 ? { name: "mcp__computer__preview_click", input: { selector: "#more" } } : null),
  shop: (seen) => (seen.length === 0 ? nav("http://shop.test/") : seen.length === 1 ? confirmOf(seen[0]!) : null),
  status: (seen) => (seen.length === 0 ? { name: "mcp__computer__preview_status", input: {} } : null),
};
const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((block) => (block && typeof block === "object" && (block as { type?: unknown }).type === "text" ? String((block as { text?: unknown }).text ?? "") : "")).join("\n") : "";
/** The tool results in a message, as text. */
const toolResultsOf = (content: unknown): Array<string> =>
  Array.isArray(content) ? content.filter((block) => block && typeof block === "object" && (block as { type?: unknown }).type === "tool_result").map((block) => textOf((block as { content?: unknown }).content)) : [];
let requests = 0;
/** What each script's turn saw back (the tool results, in order) and the tools Claude offered. */
const stubSeen: Record<string, Array<string>> = {};
const stubTools: Record<string, Array<string>> = {};
const stub = http.createServer((req, res) => {
  const chunks: Array<Buffer> = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    requests += 1;
    if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    let body: { messages?: Array<{ role: string; content: unknown }>; tools?: Array<{ name?: string }> } = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      // not JSON
    }
    const messages = body.messages ?? [];
    const at = messages.findLastIndex((message) => message.role === "user" && /SCRIPT-(\w+)/.test(textOf(message.content)));
    const name = at < 0 ? null : /SCRIPT-(\w+)/.exec(textOf(messages[at]!.content))![1]!;
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    const seen = at < 0 ? [] : messages.slice(at + 1).flatMap((message) => (message.role === "user" ? toolResultsOf(message.content) : []));
    let next: Step = null;
    if (name !== null && SCRIPTS[name] && hasTools) {
      stubSeen[name] = seen;
      stubTools[name] = (body.tools ?? []).map((tool) => String(tool.name ?? "")).filter((tool) => tool.startsWith("mcp__computer__"));
      next = SCRIPTS[name]!(seen);
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    send("message_start", { type: "message_start", message: { id: `msg_stub_${requests}`, type: "message", role: "assistant", model: "claude-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
    if (next) {
      send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `toolu_stub_${name}_${seen.length}_${requests}`, name: next.name, input: {} } });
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
const stubUrl = await new Promise<string>((resolve) => stub.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(stub.address() as { port: number }).port}`)));
const STUB_ENV: Record<string, string> = {
  ANTHROPIC_BASE_URL: stubUrl,
  ANTHROPIC_API_KEY: "sk-ant-computer-e2e-not-a-key",
  CLAUDE_CODE_USE_BEDROCK: "0",
  CLAUDE_CODE_USE_VERTEX: "0",
  CLAUDE_CODE_MAX_RETRIES: "0",
  DISABLE_TELEMETRY: "1",
  DISABLE_AUTOUPDATER: "1",
  DISABLE_ERROR_REPORTING: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
};

// ---- a private launcher, T3 and web app ----------------------------------------------------------
const scratchRoot = path.join(os.homedir(), "opne-bots-dev", "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "computer-e2e-")));
fs.chmodSync(scratch, 0o700);
const devTools = path.join(os.homedir(), "opne-bots-dev", "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const claudeBin = nativeClaudeBin(native.path, path.join(scratch, "claude-bin"), process.env.PATH ?? "");
const env: Record<string, string | undefined> = {
  ...process.env,
  ...STUB_ENV,
  PATH: `${claudeBin}${path.delimiter}${process.env.PATH ?? ""}`,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_T3_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
  // This private launcher only (a dev one): the fixture sites through the proxy.
  OPEN_BOTS_COMPUTER_TEST_ALLOW: TEST_ALLOW,
};
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_SERVER_PORT"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
const chrome = await launchChrome();
const shotsDir = values.shots ? path.resolve(values.shots) : null;
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (!shotsDir) return;
  await sleep(500);
  await page.screenshot(path.join(shotsDir, `${name}.png`));
  say(`SHOT  ${path.join(shotsDir, `${name}.png`)}`);
};
const waitTrue = async (page: Page, expression: string, ms = 20_000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate(expression)) return true;
    } catch {
      // the page is navigating
    }
    await sleep(200);
  }
  return false;
};

const slug = "computer-qa";
try {
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, web :${values["web-port"]}, fixtures :${values["fixture-port"]}, stub model ${stubUrl}, Claude ${native.version}; state ${scratch}`);
  openbots("start", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  const settingsFile = path.join(ensured.value.configDir, "settings.json");
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { env?: Record<string, string> };
  settings.env = { ...(settings.env ?? {}), ...STUB_ENV };
  (settings as Record<string, unknown>).skipWebFetchPreflight = true;
  fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  const info = await control.ensureBotsProvider();
  if (!info.ok) throw new Error(`ensure: ${info.error}`);
  const environment = [...info.value.providerEnvironment.map((entry) => (entry.name === "PATH" ? { name: "PATH", value: `${nativeClaudeBin(native.path, claudeBin, entry.value)}${path.delimiter}${entry.value}` } : entry)), ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))];
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(info.value.configDir, environment, true)));
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.refreshProvider("claude-bots"));

  // ---- a Bot on claude-bots ------------------------------------------------------------------------
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const folder = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const MODEL = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Scout", description: "QA Bot for the computer.", avatar: { shape: "squircle", color: "#3b82f6" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa computer-e2e" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: MODEL, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: MODEL, now: new Date().toISOString() })), { create: true });
  check("setup: BotState saved", saved.ok, saved.ok ? undefined : saved.error);
  await control.ensureBotsProvider();

  // ---- on: through the control API --------------------------------------------------------------
  const before = await control.computer.status(slug);
  check("on: the computer starts off for a new Bot", before.ok && before.value.enabled === false, before.ok ? before.value : before.error);
  const turnedOn = await control.computer.setEnabled(slug, true);
  check("on: PUT {enabled:true} answers enabled", turnedOn.ok && turnedOn.value.enabled === true, turnedOn.ok ? turnedOn.value : turnedOn.error);
  const mcpJson = () => JSON.parse(fs.existsSync(path.join(folder, ".mcp.json")) ? fs.readFileSync(path.join(folder, ".mcp.json"), "utf8") : "{}") as { mcpServers?: Record<string, { command?: string; args?: Array<string> }> };
  const onEntry = mcpJson().mcpServers?.computer;
  check("on: the Bot folder's .mcp.json has the computer server (node …/computer/mcp.mjs --socket …)", onEntry?.args?.[0]?.endsWith("computer/mcp.mjs") === true && onEntry.args.includes("--socket"), onEntry);
  const settingsNow = () => JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { enabledMcpjsonServers?: Array<string>; allowedMcpServers?: Array<{ serverName?: string }>; permissions?: { allow?: Array<string>; ask?: Array<string>; deny?: Array<string> } };
  const onSettings = settingsNow();
  check(
    "on: the bots settings allow and pin the computer server, allow its tools, ask on preview_confirm",
    onSettings.enabledMcpjsonServers?.includes("computer") === true &&
      onSettings.allowedMcpServers?.some((entry) => entry.serverName === "computer") === true &&
      onSettings.permissions?.allow?.includes("mcp__computer__preview_navigate") === true &&
      onSettings.permissions?.ask?.includes("mcp__computer__preview_confirm") === true &&
      JSON.stringify(onSettings).includes("computer/mcp.mjs"),
    { enabled: onSettings.enabledMcpjsonServers, allowed: onSettings.allowedMcpServers, ask: onSettings.permissions?.ask },
  );
  check("on: <state>/computer is denied to the Bots", (onSettings.permissions?.deny ?? []).some((rule) => rule.includes(path.join(scratch, "computer"))), (onSettings.permissions?.deny ?? []).filter((rule) => rule.includes(path.join(scratch, "computer"))).slice(0, 4));

  // ---- bot-web, paired ------------------------------------------------------------------------------
  const pairLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!pairLink) throw new Error("no pairing link");
  const chat = await chrome.newPage({ width: 1440, height: 900 });
  await chat.goto(pairLink);
  await chat.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await sleep(2500);
  await chat.goto(`${web}/bots/${slug}`);
  await chat.waitFor("[data-testid=app-shell]", { timeout: 30_000 });

  const chatNow = () => withT3Script(t3(), (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
  /** Waits for the turn to end (not working, no card open). */
  const turnDone = async (ms = 60_000) => {
    await sleep(1500);
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const view = await chatNow();
      if (!view.activity.working && view.pending.approvals.length === 0) return true;
      await sleep(400);
    }
    return false;
  };
  const send = (text: string) => withT3Script(t3(), (client) => client.send(threadId, text));
  const CARD = `[...document.querySelectorAll('[data-testid=approval-card]')].find((card) => card.innerText.includes('Allow this in the browser?'))`;
  const cardInfo = () => chat.evaluate(`(() => { const card = ${CARD}; if (!card) return null; return { text: card.innerText, actions: [...card.querySelectorAll('[data-decision]')].map((button) => button.dataset.decision) }; })()`) as Promise<{ text: string; actions: Array<string> } | null>;
  /** The card, approved through bot-web: its summary checked, the token nowhere in the page. */
  const approveCard = async (label: string, summary: string, token: () => string | null, shotName?: string) => {
    const shown = await waitTrue(chat, `!!(${CARD})`, 60_000);
    const card = shown ? await cardInfo() : null;
    check(`${label}: the card reads "Allow this in the browser?" with the host's summary`, card !== null && card.text.includes(summary), card ?? "no card");
    check(`${label}: it offers Allow once and Deny only`, card !== null && card.actions.includes("accept") && card.actions.includes("decline") && !card.actions.includes("always"), card?.actions);
    const value = token();
    const page = (await chat.evaluate(`({ text: document.body.innerText, html: document.documentElement.outerHTML })`)) as { text: string; html: string };
    check(`${label}: the token is nowhere in the page (text or markup)`, value !== null && !page.text.includes(value) && !page.html.includes(value) && !/"token"\s*:\s*"cu_/.test(page.text), value ?? "no token seen by the stub");
    // "View full request" too (CONTRACT M3), when the card has it.
    const opened = (await chat.evaluate(`(() => { const button = (${CARD})?.querySelector('[data-testid=approval-view-request]'); if (!button) return false; button.click(); return true; })()`)) as boolean;
    if (opened) {
      await sleep(600);
      const full = (await chat.evaluate(`document.body.innerText + document.documentElement.outerHTML`)) as string;
      check(`${label}: "View full request" doesn't show the token either`, value !== null && !full.includes(value), opened);
      await chat.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await sleep(300);
    }
    if (shotName) await shot(chat, shotName);
    const clicked = (await chat.evaluate(`(() => { const button = (${CARD})?.querySelector('[data-decision=accept]'); if (!button) return false; button.click(); return true; })()`)) as boolean;
    check(`${label}: Allow once pressed in bot-web`, clicked);
  };
  const tokenSeen = (script: string) => () => /token "(cu_[A-Za-z0-9_-]{22})"/.exec(stubSeen[script]?.[0] ?? "")?.[1] ?? null;

  // ---- open: gate, card, replay, snapshot with a thumbnail -----------------------------------------
  await send("SCRIPT-open");
  await approveCard("open", "Open news.test? http://news.test/", tokenSeen("open"), "confirm-card");
  check("open: the turn finishes", await turnDone(90_000));
  check("open: Claude offered the computer's tools (and no preview_open)", (stubTools.open ?? []).includes("mcp__computer__preview_navigate") && (stubTools.open ?? []).includes("mcp__computer__preview_confirm") && !(stubTools.open ?? []).includes("mcp__computer__preview_open"), stubTools.open);
  const openSeen = stubSeen.open ?? [];
  check("open: the navigate answered needs_approval with a token and the summary", /needs the owner's approval/.test(openSeen[0] ?? "") && /token "cu_/.test(openSeen[0] ?? "") && (openSeen[0] ?? "").includes('summary "Open news.test? http://news.test/"'), openSeen[0]);
  check("open: after Allow, the confirm replayed the navigation", /^Allowed by the owner\. Opened http:\/\/news\.test\//.test(openSeen[1] ?? ""), openSeen[1]);
  check("open: the snapshot answered with the page and a screenshot name", (openSeen[2] ?? "").includes("Morning news") && /Screenshot: toolu_stub_open_2_\d+\.jpg/.test(openSeen[2] ?? ""), (openSeen[2] ?? "").slice(-300));
  check("open: the fixture site was reached through the proxy", fixtureHits.some((hit) => hit.startsWith("GET news.test/")), fixtureHits);
  const shotName = /Screenshot: (toolu_stub_open_2_\d+\.jpg)/.exec(openSeen[2] ?? "")?.[1] ?? null;
  const shotFile = shotName ? path.join(scratch, "computer", slug, "shots", shotName) : null;
  check("open: shots/<nativeId>.jpg is on disk (a JPEG)", shotFile !== null && fs.existsSync(shotFile) && fs.readFileSync(shotFile).subarray(0, 2).toString("hex") === "ffd8", shotFile);
  // The chat: expand the run's folds, then the step rows and the thumbnail.
  const expand = `(() => { for (const button of document.querySelectorAll('[data-testid=worked-toggle][aria-expanded=false], [data-testid=step-group][aria-expanded=false]')) button.click(); return true; })()`;
  await chat.evaluate(expand);
  await sleep(600);
  await chat.evaluate(expand);
  const expected = [computerStepText("mcp__computer__preview_navigate", { url: "http://news.test/" }), computerStepText("mcp__computer__preview_snapshot", { includeImage: true })].filter((text): text is string => text !== null);
  const stepsShown = await waitTrue(chat, `(() => { const text = [...document.querySelectorAll('[data-testid=step-list]')].map((list) => list.innerText).join('\\n'); return ${JSON.stringify(expected)}.every((label) => text.includes(label)); })()`, 15_000);
  const stepText = (await chat.evaluate(`[...document.querySelectorAll('[data-testid=step-list]')].map((list) => list.innerText).join(' | ')`)) as string;
  check(`open: the chat shows the step rows (${expected.join(", ")})`, stepsShown, stepText.slice(0, 400));
  const thumb = await waitTrue(chat, `(() => { const img = document.querySelector('[data-testid=computer-shot] img'); return !!img && img.complete && img.naturalWidth > 0; })()`, 15_000);
  const thumbInfo = await chat.evaluate(`(() => { const img = document.querySelector('[data-testid=computer-shot] img'); return img ? { w: img.naturalWidth, h: img.naturalHeight, alt: img.alt } : null; })()`);
  check("open: the snapshot's tool row has its thumbnail (loaded, naturalWidth > 0)", thumb, thumbInfo);
  if (thumb) {
    await chat.evaluate(`document.querySelector('[data-testid=computer-shot]')?.scrollIntoView({ block: 'center' })`);
    await shot(chat, "chat-thumbnail");
  }
  const noToken = (await chat.evaluate(`!/cu_[A-Za-z0-9_-]{22}/.test(document.body.innerText + document.documentElement.outerHTML)`)) as boolean;
  check("open: no token anywhere in the chat after the run", noToken);

  // ---- page: Details › Computer ------------------------------------------------------------------
  const computerUrl = `${web}/bots/${slug}/computer`;
  const page = await chrome.newPage({ width: 1440, height: 900 });
  await page.goto(computerUrl);
  await page.waitFor("[data-testid=computer-view]", { timeout: 30_000 });
  const painted = `(() => { const canvas = document.querySelector('[data-testid=computer-screen]'); if (!canvas || canvas.width < 10 || canvas.classList.contains('opacity-0')) return false; const blank = document.createElement('canvas'); blank.width = canvas.width; blank.height = canvas.height; return canvas.toDataURL() !== blank.toDataURL(); })()`;
  check("page: the live page is visible (a painted frame)", await waitTrue(page, painted, 25_000), await page.evaluate(`document.querySelector('[data-testid=computer-view]')?.dataset.state`));
  const view = (await page.evaluate(`(() => ({ state: document.querySelector('[data-testid=computer-view]')?.dataset.state, caption: document.querySelector('[data-testid=computer-caption]')?.innerText ?? null, log: document.querySelector('[data-testid=computer-log]')?.innerText ?? null, chip: document.querySelector('[data-testid=computer-chip]')?.innerText ?? null, help: document.querySelector('[data-testid=computer-help]')?.innerText ?? null, text: document.querySelector('[data-testid=computer-view]')?.innerText ?? '' }))()`)) as { state?: string; caption: string | null; log: string | null; chip: string | null; help: string | null; text: string };
  check("page: watching, with the site's address shown (news.test)", view.state === "watching" && (view.caption ?? "").includes("news.test"), view);
  check("page: the steps are listed (the open and the screenshot)", (view.log ?? "").includes("Opened http://news.test/") && (view.log ?? "").includes("Took a screenshot"), view.log);
  check("page: the help line, word for word", view.help === "Runs on this computer, apart from your own browser and your other Bots.", view.help);
  check("page: no jargon (CDP, sandbox, profile, T3, MCP)", !/\b(CDP|sandbox|profile|T3|MCP)\b/i.test(view.text), view.text.slice(0, 300));
  const layout = (await page.evaluate(`(() => { const r = (s) => document.querySelector(s)?.getBoundingClientRect() ?? null; const close = r('[data-testid=computer-close]'), screen = r('[data-testid=computer-screen]'), log = r('[data-testid=computer-log]'); return close && screen && log ? { headerBottom: close.bottom, screenTop: screen.top, screenBottom: screen.bottom, logTop: log.top } : null; })()`)) as { headerBottom: number; screenTop: number; screenBottom: number; logTop: number } | null;
  check("page: the screen overlaps neither the header nor the steps", layout !== null && layout.screenTop >= layout.headerBottom && layout.logTop >= layout.screenBottom, layout);
  check('page: the chip says "Idle" once the turn is over (it agrees with the caption)', view.chip === "Idle", view.chip);
  const frame = await control.computer.frame(slug, 0);
  check("page: GET …/computer/frame answers a JPEG", frame.ok && frame.value !== null, frame.ok ? (frame.value === null ? "204" : "frame") : frame.error);
  if (shotsDir) {
    for (const dark of [true, false]) {
      const themed = await chrome.newPage({ width: 1440, height: 900, dark });
      await themed.goto(computerUrl);
      await waitTrue(themed, painted, 25_000);
      await shot(themed, `computer-on-${dark ? "dark" : "light"}`);
      await themed.close();
      const phone = await chrome.newPage({ width: 390, height: 844, dark });
      await phone.goto(computerUrl);
      await waitTrue(phone, painted, 25_000);
      await shot(phone, `computer-phone-${dark ? "dark" : "light"}`);
      await phone.close();
    }
  }

  // ---- held: Take over, the Bot pauses, Give back ---------------------------------------------
  await waitTrue(page, `!!document.querySelector('[data-testid=computer-take]:not([disabled])')`, 15_000);
  await page.click("[data-testid=computer-take]");
  const held = await waitTrue(page, `document.querySelector('[data-testid=computer-view]')?.dataset.state === 'control'`, 15_000);
  const heldStatus = await control.computer.status(slug);
  check("held: Take over gives the controller to you", held && heldStatus.ok && heldStatus.value.controller === "you", heldStatus.ok ? heldStatus.value.controller : heldStatus.error);
  const heldCaption = (await page.evaluate(`document.querySelector('[data-testid=computer-caption]')?.innerText ?? ''`)) as string;
  check(`held: the page says "You're using the computer"`, heldCaption.startsWith("You're using the computer"), heldCaption);
  await send("SCRIPT-held");
  check("held: the turn finishes", await turnDone());
  check("held: the Bot's preview_click answered owner_has_control (it waits)", (stubSeen.held?.[0] ?? "").includes("The owner is using the computer. Wait, then try again."), stubSeen.held?.[0]);
  check("held: the page did not change while held", !fixtureHits.some((hit) => hit.includes("news.test/more")), fixtureHits);
  if (shotsDir) {
    for (const dark of [true, false]) {
      const themed = await chrome.newPage({ width: 1440, height: 900, dark });
      await themed.goto(computerUrl);
      await waitTrue(themed, `document.querySelector('[data-testid=computer-view]')?.dataset.state === 'control'`, 15_000);
      await waitTrue(themed, painted, 25_000);
      await shot(themed, `computer-takeover-${dark ? "dark" : "light"}`);
      await themed.close();
    }
  }
  await waitTrue(page, `!!document.querySelector('[data-testid=computer-release]')`, 10_000);
  await page.click("[data-testid=computer-release]");
  const released = await waitTrue(page, `document.querySelector('[data-testid=computer-view]')?.dataset.state === 'watching'`, 15_000);
  const backStatus = await control.computer.status(slug);
  check("held: Give back hands it to the Bot again", released && backStatus.ok && backStatus.value.controller === "agent", backStatus.ok ? backStatus.value.controller : backStatus.error);
  await send("SCRIPT-click");
  check("held: the turn after Give back finishes", await turnDone());
  check("held: the next act works (Clicked, now at news.test/more)", /^Clicked "More stories"\..*news\.test\/more/.test(stubSeen.click?.[0] ?? ""), stubSeen.click?.[0]);

  // ---- shop: a second site asks again; its cookie shows as Signed in to; Sign out -------------
  await send("SCRIPT-shop");
  await approveCard("shop", "Open shop.test? http://shop.test/", tokenSeen("shop"));
  check("shop: the turn finishes", await turnDone(90_000));
  check("shop: a site not granted yet asked again, then opened after Allow", /needs the owner's approval/.test(stubSeen.shop?.[0] ?? "") && /^Allowed by the owner\. Opened http:\/\/shop\.test\//.test(stubSeen.shop?.[1] ?? ""), stubSeen.shop);
  let signedIn: ReadonlyArray<string> = [];
  for (let tries = 0; tries < 20; tries += 1) {
    const status = await control.computer.status(slug);
    signedIn = status.ok ? status.value.signedIn : [];
    if (signedIn.length > 0) break;
    await sleep(500);
  }
  check("shop: the API lists shop.test as signed in (the site set a cookie; news.test set none)", JSON.stringify(signedIn) === JSON.stringify(["shop.test"]), signedIn);
  const signedText = await waitTrue(page, `(document.querySelector('[data-testid=computer-signed-in]')?.innerText ?? '').includes('Signed in to shop.test')`, 15_000);
  check(`shop: the page says "Signed in to shop.test"`, signedText, await page.evaluate(`document.querySelector('[data-testid=computer-settings]')?.innerText ?? null`));
  await page.click("[data-testid=computer-sign-out]");
  await waitTrue(page, `!!document.querySelector('[data-testid=computer-sign-out-confirm]')`, 5_000);
  await page.click("[data-testid=computer-sign-out-confirm]");
  const gone = await waitTrue(page, `!document.querySelector('[data-testid=computer-signed-in]')`, 15_000);
  const afterSignOut = await control.computer.status(slug);
  check("sign out: Sign out of every site empties Signed in to (page and API)", gone && afterSignOut.ok && afterSignOut.value.signedIn.length === 0, afterSignOut.ok ? afterSignOut.value.signedIn : afterSignOut.error);
  check("sign out: the browser's cookies are gone from disk (the profile was wiped)", !fs.existsSync(path.join(scratch, "computer", slug, "profile", "Default", "Cookies")), fs.readdirSync(path.join(scratch, "computer", slug, "profile")));

  // ---- off: the UI switch, then the tool and the settings ---------------------------------------
  await page.click("[data-testid=computer-switch]");
  const off = await waitTrue(page, `document.querySelector('[data-testid=computer-view]')?.dataset.state === 'off'`, 15_000);
  const offStatus = await control.computer.status(slug);
  check("off: the UI switch turns the computer off (page and API)", off && offStatus.ok && offStatus.value.enabled === false, offStatus.ok ? offStatus.value.enabled : offStatus.error);
  const offEmpty = (await page.evaluate(`document.querySelector('[data-testid=computer-empty]')?.innerText ?? ''`)) as string;
  check("off: the page says it is off and how to turn it on", offEmpty.startsWith("The computer is off for Scout."), offEmpty);
  if (shotsDir) {
    for (const dark of [true, false]) {
      const themed = await chrome.newPage({ width: 1440, height: 900, dark });
      await themed.goto(computerUrl);
      await waitTrue(themed, `document.querySelector('[data-testid=computer-view]')?.dataset.state === 'off'`, 15_000);
      await shot(themed, `computer-off-${dark ? "dark" : "light"}`);
      await themed.close();
    }
  }
  // The session started while it was on, so its computer server still runs: the call must not wait on a card.
  const folderDeny = () => (JSON.parse(fs.readFileSync(path.join(folder, ".claude", "settings.json"), "utf8")) as { permissions?: { deny?: Array<string> } }).permissions?.deny ?? [];
  check("off: the Bot's folder settings deny every computer tool", folderDeny().includes("mcp__computer"), folderDeny().filter((rule) => rule.startsWith("mcp__")));
  await send("SCRIPT-status");
  let offCard: unknown = null;
  const offDeadline = Date.now() + 8_000;
  while (Date.now() < offDeadline && offCard === null) {
    const pending = (await chatNow()).pending.approvals;
    if (pending.length > 0) offCard = pending.map((approval) => ({ kind: approval.requestKind, prompt: approval.prompt }));
    else await sleep(300);
  }
  check("off: no card asks about a computer that is off", offCard === null, offCard);
  if (offCard !== null) {
    for (const approval of (await chatNow()).pending.approvals) await withT3Script(t3(), (client) => client.respond(threadId, approval.requestId, "decline")).catch(() => undefined);
  }
  check("off: the turn finishes", await turnDone());
  const offAnswer = stubSeen.status?.[0] ?? "";
  check("off: the tool answers that the computer is off (off, denied, or gone)", /The computer is off for this Bot\.|denied|No such tool available/i.test(offAnswer), offAnswer);
  const offSettings = settingsNow();
  check(
    "off: the settings no longer allow, enable, pin or permit the computer server",
    !(offSettings.enabledMcpjsonServers ?? []).includes("computer") &&
      !(offSettings.allowedMcpServers ?? []).some((entry) => entry.serverName === "computer") &&
      !JSON.stringify(offSettings.permissions?.allow ?? []).includes("mcp__computer__") &&
      !JSON.stringify(offSettings.permissions?.ask ?? []).includes("mcp__computer__") &&
      !JSON.stringify(offSettings).includes("computer/mcp.mjs"),
    { enabled: offSettings.enabledMcpjsonServers, allowed: offSettings.allowedMcpServers },
  );
  check("off: the denies on <state>/computer stay", (offSettings.permissions?.deny ?? []).some((rule) => rule.includes(path.join(scratch, "computer"))));
  check("off: the Bot folder's .mcp.json has no computer server", mcpJson().mcpServers?.computer === undefined, Object.keys(mcpJson().mcpServers ?? {}));
  check("off: the socket is gone", !fs.existsSync(path.join(scratch, "computer", slug, "host.sock")));
  check("chat page: no page errors", chat.consoleErrors.length === 0, chat.consoleErrors);
  check("computer page: no page errors", page.consoleErrors.length === 0, page.consoleErrors);
  await page.close();
  await chat.close();
  say(`stub model requests: ${requests}; fixture hits: ${fixtureHits.length}`);
} catch (error) {
  check("the run finished", false, String((error as Error)?.stack ?? error));
} finally {
  await chrome.close();
  try {
    openbots("stop");
  } catch (error) {
    say(`WARN  stop: ${String(error).slice(0, 200)}`);
  }
  stub.close();
  fixture.close();
  if (values.keep) say(`kept ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
const seconds = Math.round((Date.now() - startedAt) / 1000);
say(failures === 0 ? `computer e2e: all ${results.length} checks passed in ${seconds} s` : `computer e2e: ${failures} of ${results.length} failed (${seconds} s)`);
if (out) {
  fs.writeFileSync(path.join(out, "computer-e2e.log"), `${logLines.join("\n")}\n`);
  fs.writeFileSync(path.join(out, "computer-e2e.json"), `${JSON.stringify({ seconds, failures, results }, null, 2)}\n`);
}
process.exit(failures === 0 ? 0 : 1);
